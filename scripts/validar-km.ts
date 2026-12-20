/**
 * Valida el cálculo de km (docs/calculo-km.md) con posiciones reales. Solo lectura.
 *
 *   set -a && . ./.env && set +a
 *   npx ts-node -T -r tsconfig-paths/register scripts/validar-km.ts '2026-12-12 00:00:00' '2026-12-18 23:59:59'
 *
 * Imprime, por tipo de dispositivo, los km legados y nuevos; por equipo con
 * odómetro, el avance del odómetro frente a ambos cálculos; y las series que
 * bajan más de 50 km.
 */
import * as mysql from 'mysql2/promise';
import { calcularKmRecorrido, contarDescartes } from '../src/utils/km-recorrido.util';
import { distanciaMetros } from '../src/utils/recorrido.utils';

const DESDE = process.argv[2] ?? '2026-12-12 00:00:00';
const HASTA = process.argv[3] ?? '2026-12-18 23:59:59';

(async () => {
  const c = await mysql.createConnection({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT ?? 3306),
    user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE,
  });
  const [tipos] = await c.query<any[]>('SELECT CAST(Imei AS CHAR) imei, MAX(IdTipoDispositivo) tipo FROM Dispositivos GROUP BY Imei');
  const tipoDe = new Map(tipos.map((t) => [String(t.imei), Number(t.tipo)]));
  const [rows] = await c.query<any[]>(
    `SELECT Id id, CAST(Imei AS CHAR) imei, FechaHora fh, Lat lat, Lng lng, RadioM radioM, FuentePosicion f, Odometro odometro
       FROM Posiciones WHERE FechaHora BETWEEN ? AND ? ORDER BY Imei, FechaHora, Id`, [DESDE, HASTA]);
  const porImei = new Map<string, any[]>();
  for (const r of rows) { const l = porImei.get(r.imei) ?? []; l.push(r); porImei.set(r.imei, l); }
  const porTipo = new Map<number, { legado: number; nuevo: number; odo: number; imeis: number; saltos: number; imprecisos: number }>();
  const odoFilas: string[] = [];
  const grandes: string[] = [];
  for (const [imei, l] of porImei) {
    const pts = l.map((r) => ({ id: Number(r.id), ms: new Date(r.fh).getTime(), lat: r.lat == null ? null : Number(r.lat), lng: r.lng == null ? null : Number(r.lng), radioM: r.radioM == null ? null : Number(r.radioM), fuentePosicion: r.f == null ? null : Number(r.f), odometro: r.odometro == null ? null : Number(r.odometro) }));
    let legado = 0; let prev: any = null;
    for (const p of pts) {
      if (p.lat == null || p.lng == null || (p.lat === 0 && p.lng === 0)) continue;
      if (prev) legado += distanciaMetros(prev, p) / 1000;
      prev = p;
    }
    const r = calcularKmRecorrido(pts);
    const d = contarDescartes(r.descartados);
    const tipo = tipoDe.get(imei) ?? 0;
    const t = porTipo.get(tipo) ?? { legado: 0, nuevo: 0, odo: 0, imeis: 0, saltos: 0, imprecisos: 0 };
    t.legado += legado; t.nuevo += r.totalKm; t.imeis++; t.saltos += d.salto; t.imprecisos += d.impreciso;
    if (r.fuente === 'odometro') t.odo++;
    porTipo.set(tipo, t);
    const odos = pts.filter((p) => p.odometro != null && p.odometro > 0);
    if (odos.length > 50) {
      const delta = odos[odos.length - 1].odometro! - odos[0].odometro!;
      odoFilas.push(`${tipo}\t${imei}\todoDelta=${delta.toFixed(1)}\tlegado=${legado.toFixed(1)}\tnuevo=${r.totalKm.toFixed(1)}\tfuente=${r.fuente}\tsaltos=${d.salto}`);
    }
    if (legado - r.totalKm > 50) grandes.push(`${tipo}\t${imei}\tlegado=${legado.toFixed(0)}\tnuevo=${r.totalKm.toFixed(0)}\tfuente=${r.fuente}\tsaltos=${d.salto}\timprecisos=${d.impreciso}`);
  }
  console.log('tipo\timeis\tlegado\tnuevo\tconOdometro\tsaltos\timprecisos');
  for (const [tipo, t] of [...porTipo].sort((a, b) => b[1].legado - a[1].legado))
    console.log(`${tipo}\t${t.imeis}\t${t.legado.toFixed(0)}\t${t.nuevo.toFixed(0)}\t${t.odo}\t${t.saltos}\t${t.imprecisos}`);
  console.log('\n--- equipos con odómetro');
  odoFilas.forEach((f) => console.log(f));
  console.log('\n--- diferencias > 50 km');
  grandes.forEach((f) => console.log(f));
  await c.end();
})().catch((e) => { console.error(e); process.exit(1); });
