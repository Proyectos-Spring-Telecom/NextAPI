/**
 * Índice espacial de puntos de interés para Paso por punto: las posiciones se
 * leen una vez y cada una se compara solo con los puntos de su celda.
 */

export type PoiRadio = { id: number; lat: number; lng: number; radioMetros: number };

/** Lado de la celda en grados (~1.1 km de latitud). */
const CELDA_GRADOS = 0.01;
const METROS_POR_GRADO_LAT = 111_320;
const RADIO_TIERRA_M = 6_371_000;

/**
 * Distancia en metros con la ley esférica de los cosenos, la misma fórmula que
 * usaba la consulta SQL (`6371000 * ACOS(...)`), para que el borde del radio
 * no cambie.
 */
export function distanciaPoiMetros(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const r = Math.PI / 180;
  const c =
    Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.cos(lng2 * r - lng1 * r) +
    Math.sin(lat1 * r) * Math.sin(lat2 * r);
  return RADIO_TIERRA_M * Math.acos(Math.min(1, Math.max(-1, c)));
}

const celda = (grados: number) => Math.floor(grados / CELDA_GRADOS);

export class IndicePoi<T extends PoiRadio> {
  private readonly celdas = new Map<string, T[]>();

  constructor(pois: readonly T[]) {
    for (const p of pois) {
      if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng) || !(p.radioMetros >= 0)) continue;
      // Mismo recuadro que filtraba la consulta SQL antes de la distancia.
      const dLat = p.radioMetros / METROS_POR_GRADO_LAT;
      const dLng =
        p.radioMetros / Math.max(METROS_POR_GRADO_LAT * Math.abs(Math.cos((p.lat * Math.PI) / 180)), 1);
      for (let x = celda(p.lat - dLat); x <= celda(p.lat + dLat); x++) {
        for (let y = celda(p.lng - dLng); y <= celda(p.lng + dLng); y++) {
          const k = `${x}|${y}`;
          const lista = this.celdas.get(k);
          if (lista) lista.push(p);
          else this.celdas.set(k, [p]);
        }
      }
    }
  }

  /** Puntos cuyo radio contiene la coordenada. */
  dentro(lat: number, lng: number): T[] {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return [];
    const candidatos = this.celdas.get(`${celda(lat)}|${celda(lng)}`);
    if (!candidatos) return [];
    return candidatos.filter((p) => distanciaPoiMetros(p.lat, p.lng, lat, lng) <= p.radioMetros);
  }
}
