import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { EnumTipoProducto, EstatusIncidente } from 'src/common/estatus.enum';
import { ESTADOS_ALERTA_CONSOLA, eventoIncidente } from 'src/incidentes/incidentes-alerta.util';
import { nowMexicoCityAsUtcDate } from 'src/utils/datetime-mexico.util';
import { toIso, type MonitoreoPosicionItem } from './monitoreo.mapper';

/** Caso A: alertas con incidente en Consola (se atienden al cerrar el incidente). Mismos estados que abren incidente. */
export const ESTADOS_ATENCION_CONSOLA: ReadonlySet<number> = ESTADOS_ALERTA_CONSOLA;
/** Caso B: alertas sin incidente (se atienden con "Enterado" por episodio). La secundaria (3) pasó a Consola el 07/12/2026 y la falta de energía (10) el 30/12/2026. */
export const ESTADOS_ENTERADO: ReadonlySet<number> = new Set([9, 11]);
/** Pasaron del Enterado a Consola: el Enterado dado antes sigue valiendo mientras dure ese episodio. */
const ESTADOS_ENTERADO_PREVIO: ReadonlySet<number> = new Set([10]);

/** Lo que se agrega a cada ítem de `monitoreo/list` y del socket. */
export type AlertaAtendida = {
  /** true solo si la alerta actual ya se atendió; false en cualquier otro caso (incluido error). */
  alertaAtendida: boolean;
  alertaAtendidaEn: string | null;
  /** Caso A: incidente cerrado de esa alerta. */
  idIncidenteAlerta: number | null;
  /** Caso B: quién dio el Enterado y su comentario. */
  alertaAtendidaPor: string | null;
  alertaComentario: string | null;
};

const SIN_ATENDER: AlertaAtendida = {
  alertaAtendida: false,
  alertaAtendidaEn: null,
  idIncidenteAlerta: null,
  alertaAtendidaPor: null,
  alertaComentario: null,
};

type ItemGps = MonitoreoPosicionItem & { imei: string | null; estado: number | null; idEvento?: number | null };
type ItemPanel = MonitoreoPosicionItem & { ultimoEventoAlarma: { id: number } | null };

export type EnteradoItem = { idInstalacion: number; estado: number };
export type EnteradoResultado = EnteradoItem & { ok: boolean; motivo?: string };

/**
 * Alertas atendidas: que dejen de contar en el header de Monitoreo sin perder
 * las nuevas (docs/front-next.md §38). Siempre por episodio: una alerta nueva
 * de la misma unidad o del mismo tipo vuelve a contar. Nunca oculta por
 * error: si algo falla, el ítem queda con `alertaAtendida: false`.
 * No toca estado, Posiciones, UltimaPosicion, triggers ni Consola.
 */
@Injectable()
export class AlertasAtendidasService {
  private readonly logger = new Logger(AlertasAtendidasService.name);
  private ultimoError: string | null = null;

  constructor(
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
  ) {}

  /** Horas después del Enterado en que la alerta vuelve a contar si sigue igual (0 = nunca). */
  private recordarHoras(): number {
    const h = Number(this.config.get('ALERTAS_REVISADAS_RECORDAR_HORAS') ?? 0);
    return Number.isFinite(h) && h > 0 ? h : 0;
  }

  /** Agrega los campos de atendida a cada ítem (muta y regresa los mismos). */
  async marcar<T extends MonitoreoPosicionItem>(items: T[]): Promise<T[]> {
    for (const item of items) Object.assign(item, SIN_ATENDER);
    try {
      const consola: Array<Promise<void>> = [];
      const enterado: ItemGps[] = [];
      for (const item of items) {
        if (Number(item.idTipoProducto) === EnumTipoProducto.INMUEBLE) {
          const evento = (item as ItemPanel).ultimoEventoAlarma;
          if (evento?.id) consola.push(this.panel(item, Number(evento.id)));
          continue;
        }
        const gps = item as ItemGps;
        if (!gps.imei || gps.estado == null) continue;
        if (ESTADOS_ATENCION_CONSOLA.has(Number(gps.estado))) consola.push(this.gpsConsolaOEnteradoPrevio(gps));
        else if (ESTADOS_ENTERADO.has(Number(gps.estado))) enterado.push(gps);
      }
      // Cada parte por su lado: si falla una (p. ej. falta AlertasRevisadas), las demás siguen;
      // lo que falló queda sin atender (cuenta como hoy).
      const errores: string[] = [];
      await Promise.all(
        [...consola, this.gpsEnterado(enterado)].map((p) =>
          p.catch((error: unknown) => {
            errores.push((error as Error)?.message ?? String(error));
          }),
        ),
      );
      if (errores.length) throw new Error(errores[0]);
      this.ultimoError = null;
    } catch (error) {
      const msg = (error as Error)?.message ?? String(error);
      if (msg !== this.ultimoError) this.logger.warn(`Alertas atendidas sin calcular (se cuentan todas): ${msg}`);
      this.ultimoError = msg;
    }
    return items;
  }

  private async gpsConsolaOEnteradoPrevio(item: ItemGps): Promise<void> {
    await this.gpsConsola(item);
    const { alertaAtendida } = item as unknown as AlertaAtendida;
    if (!alertaAtendida && ESTADOS_ENTERADO_PREVIO.has(Number(item.estado))) await this.gpsEnterado([item]);
  }

  /**
   * Caso A, GPS: el último incidente de esta alerta (IMEI + estado, y el
   * evento si es de los que tienen incidente propio) está cerrado y desde que
   * empezó la unidad no salió de ese estado (si salió y volvió, es otra alerta).
   */
  private async gpsConsola(item: ItemGps): Promise<void> {
    const evento = eventoIncidente(item.idEvento);
    const [fila] = (await this.dataSource.query(
      `SELECT i.Id AS id, i.Estatus AS estatus, i.FechaCierre AS fechaCierre,
              EXISTS(SELECT 1 FROM Posiciones q
                      WHERE q.Imei = up.Imei AND q.FechaHora > i.FechaInicio AND q.FechaHora <= up.FechaHora
                        AND q.Estado <> up.Estado) AS otroEpisodio
         FROM UltimaPosicion up
         JOIN Incidentes i
           ON i.TipoOrigen = 1
          AND JSON_UNQUOTE(JSON_EXTRACT(i.DatosOrigen, '$.imei')) = CAST(up.Imei AS CHAR)
          AND CAST(JSON_EXTRACT(i.DatosOrigen, '$.estado') AS SIGNED) = up.Estado
          AND JSON_EXTRACT(i.DatosOrigen, '$.alerta') IS NULL
          ${evento != null ? "AND CAST(JSON_EXTRACT(i.DatosOrigen, '$.idEvento') AS SIGNED) = ?" : ''}
        WHERE up.Imei = ? AND i.FechaInicio <= up.FechaHora
        ORDER BY i.Id DESC
        LIMIT 1`,
      evento != null ? [evento, item.imei] : [item.imei],
    )) as Array<{ id: number; estatus: number; fechaCierre: Date | null; otroEpisodio: number | string }>;
    if (!fila || Number(fila.estatus) !== EstatusIncidente.CERRADO || Number(fila.otroEpisodio) === 1) return;
    Object.assign(item, {
      alertaAtendida: true,
      alertaAtendidaEn: toIso(fila.fechaCierre),
      idIncidenteAlerta: Number(fila.id),
    });
  }

  /**
   * Caso A, panel: el último incidente de pánico del panel está cerrado y se
   * cerró después de que llegó su último evento (un pánico posterior abre otro).
   */
  private async panel(item: MonitoreoPosicionItem, idEventoAlarma: number): Promise<void> {
    const [fila] = (await this.dataSource.query(
      `SELECT i.Id AS id, i.Estatus AS estatus, i.FechaCierre AS fechaCierre,
              (i.FechaCierre IS NOT NULL AND i.FechaCierre >= ea.RecibidoEn) AS cubre
         FROM Instalaciones ins
         JOIN EventoAlarma ea ON ea.Id = ?
         JOIN Incidentes i
           ON i.TipoOrigen = 2
          AND CAST(JSON_EXTRACT(i.DatosOrigen, '$.idPanel') AS SIGNED) = ins.IdDispositivo
          AND JSON_EXTRACT(i.DatosOrigen, '$.alerta') IS NULL
        WHERE ins.Id = ?
        ORDER BY i.Id DESC
        LIMIT 1`,
      [idEventoAlarma, item.idInstalacion],
    )) as Array<{ id: number; estatus: number; fechaCierre: Date | null; cubre: number | string }>;
    if (!fila || Number(fila.estatus) !== EstatusIncidente.CERRADO || Number(fila.cubre) !== 1) return;
    Object.assign(item, {
      alertaAtendida: true,
      alertaAtendidaEn: toIso(fila.fechaCierre),
      idIncidenteAlerta: Number(fila.id),
    });
  }

  /** Caso B: el Enterado más reciente de ese estado es del episodio actual. */
  private async gpsEnterado(items: ItemGps[]): Promise<void> {
    if (!items.length) return;
    const ids = items.map((i) => Number(i.idInstalacion));
    const revisadas = (await this.dataSource.query(
      `SELECT r.IdInstalacion AS idInstalacion, r.Estado AS estado, r.IdPosicionInicio AS inicio,
              r.Comentario AS comentario, r.Fecha AS fecha,
              NULLIF(CONCAT_WS(' ', u.Nombre, u.ApellidoPaterno), '') AS usuario
         FROM AlertasRevisadas r
         LEFT JOIN Usuarios u ON u.Id = r.IdUsuario
        WHERE r.IdInstalacion IN (?)
        ORDER BY r.Id DESC`,
      [ids],
    )) as Array<{ idInstalacion: number; estado: number; inicio: number; comentario: string | null; fecha: Date; usuario: string | null }>;
    const horas = this.recordarHoras();
    const limite = horas ? nowMexicoCityAsUtcDate().getTime() - horas * 3_600_000 : null;
    await Promise.all(
      items.map(async (item) => {
        const r = revisadas.find((x) => Number(x.idInstalacion) === Number(item.idInstalacion) && Number(x.estado) === Number(item.estado));
        if (!r) return;
        if (limite != null && new Date(r.fecha).getTime() < limite) return; // recordatorio: vuelve a contar
        const inicio = await this.inicioEpisodio(String(item.imei));
        if (inicio == null || inicio !== Number(r.inicio)) return;
        Object.assign(item, {
          alertaAtendida: true,
          alertaAtendidaEn: toIso(r.fecha),
          alertaAtendidaPor: r.usuario ?? null,
          alertaComentario: r.comentario ?? null,
        });
      }),
    );
  }

  /**
   * Primera posición del estado actual de la unidad (UltimaPosicion): la que
   * sigue a la última con otro estado. Identifica el episodio.
   */
  async inicioEpisodio(imei: string): Promise<number | null> {
    const [fila] = (await this.dataSource.query(
      `SELECT p.Id AS id
         FROM UltimaPosicion up
         JOIN Posiciones p ON p.Imei = up.Imei
        WHERE up.Imei = ? AND p.Estado = up.Estado AND p.FechaHora <= up.FechaHora
          AND p.FechaHora > COALESCE(
                (SELECT q.FechaHora FROM Posiciones q
                  WHERE q.Imei = up.Imei AND q.FechaHora <= up.FechaHora AND q.Estado <> up.Estado
                  ORDER BY q.FechaHora DESC LIMIT 1),
                '1000-01-01')
        ORDER BY p.FechaHora ASC, p.Id ASC
        LIMIT 1`,
      [imei],
    )) as Array<{ id: number }>;
    return fila ? Number(fila.id) : null;
  }

  /**
   * "Enterado" de alertas sin incidente (9, 11) del episodio actual.
   * Idempotente. Cada ítem se valida contra el estado actual de la unidad:
   * si ya cambió, no se marca (la alerta nueva debe contar).
   */
  async enterado(
    items: EnteradoItem[],
    comentario: string | null,
    idUsuario: number | null,
    visible: (idInstalacion: number) => Promise<void>,
  ): Promise<EnteradoResultado[]> {
    const resultados: EnteradoResultado[] = [];
    for (const it of items) {
      const idInstalacion = Number(it.idInstalacion);
      const estado = Number(it.estado);
      if (!ESTADOS_ENTERADO.has(estado)) {
        resultados.push({ idInstalacion, estado, ok: false, motivo: 'Solo 9 y 11 se marcan como enterado; 2, 3, 8 y 10 se atienden cerrando su incidente en Consola' });
        continue;
      }
      await visible(idInstalacion);
      const [actual] = (await this.dataSource.query(
        `SELECT CAST(up.Imei AS CHAR) AS imei, up.Estado AS estado
           FROM Instalaciones ins
           JOIN Dispositivos d ON d.Id = ins.IdDispositivo
           JOIN UltimaPosicion up ON up.Imei = d.Imei
          WHERE ins.Id = ? AND ins.Estatus = 1`,
        [idInstalacion],
      )) as Array<{ imei: string; estado: number }>;
      if (!actual) {
        resultados.push({ idInstalacion, estado, ok: false, motivo: 'La instalación no tiene posición' });
        continue;
      }
      if (Number(actual.estado) !== estado) {
        resultados.push({ idInstalacion, estado, ok: false, motivo: `La unidad ya no está en ese estado (ahora ${actual.estado})` });
        continue;
      }
      const inicio = await this.inicioEpisodio(actual.imei);
      if (inicio == null) {
        resultados.push({ idInstalacion, estado, ok: false, motivo: 'No se encontró el inicio de la alerta' });
        continue;
      }
      await this.dataSource.query(
        `INSERT IGNORE INTO AlertasRevisadas (IdInstalacion, Estado, IdPosicionInicio, IdUsuario, Comentario, Fecha)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [idInstalacion, estado, inicio, idUsuario, comentario, nowMexicoCityAsUtcDate()],
      );
      resultados.push({ idInstalacion, estado, ok: true });
    }
    return resultados;
  }
}

export function validarComentario(c: unknown): string | null {
  if (c == null) return null;
  const s = String(c).trim();
  if (s.length > 500) throw new BadRequestException('El comentario va de 0 a 500 caracteres');
  return s || null;
}
