/**
 * Fechas de NextAPI: la base guarda hora de pared de México y la conexión se
 * lee con DB_TZ=-00:00, así que los `Date` y los ISO que salen con `Z` traen en
 * realidad la hora de México, no UTC. El web ya los muestra así (no se toca).
 *
 * Para NextApp (sesión `cliente=nextapp`) se emiten con su zona real:
 * `2026-12-04T15:26:02.000Z` → `2026-12-04T15:26:02.000-06:00`. Mismos dígitos,
 * zona correcta: cualquier cliente que respete ISO 8601 muestra la hora bien.
 * México no tiene horario de verano desde 2022; `ZONA_PARED_OFFSET` por si cambia.
 */
const ISO_Z = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?)Z$/;

export function offsetPared(): string {
  const v = process.env.ZONA_PARED_OFFSET ?? '-06:00';
  return /^[+-]\d{2}:\d{2}$/.test(v) ? v : '-06:00';
}

/** Copia profunda con cada fecha (Date o ISO con Z) en hora de pared con su offset. */
export function aZonaPared<T>(valor: T, offset = offsetPared(), profundidad = 0): T {
  if (valor == null || profundidad > 20) return valor;
  if (valor instanceof Date) {
    return (Number.isFinite(valor.getTime()) ? valor.toISOString().replace(/Z$/, offset) : valor) as T;
  }
  if (typeof valor === 'string') {
    const m = ISO_Z.exec(valor);
    return (m ? m[1] + offset : valor) as T;
  }
  if (Array.isArray(valor)) return valor.map((v) => aZonaPared(v, offset, profundidad + 1)) as T;
  if (typeof valor === 'object' && !Buffer.isBuffer(valor)) {
    const salida: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(valor as Record<string, unknown>)) salida[k] = aZonaPared(v, offset, profundidad + 1);
    return salida as T;
  }
  return valor;
}
