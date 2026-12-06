/**
 * Reglas puras de la supervisión de monitoreo (Telegram). Todas las fechas van
 * en la convención de NextAPI: Date cuya hora UTC es la hora de pared de México
 * (nowMexicoCityAsUtcDate, columnas DATETIME leídas con DB_TZ = +00:00).
 */

/** Cambios de turno de monitoreo (Israel, 6/12/2026): 07:30 y 19:30. */
export const CAMBIOS_TURNO_MIN = [7 * 60 + 30, 19 * 60 + 30] as const;
/** Hora del resumen diario (últimas 24 h). */
export const RESUMEN_DIARIO_MIN = 8 * 60;

export interface Turno {
  inicio: Date;
  fin: Date;
  /** «Día» (07:30–19:30) o «Noche» (19:30–07:30). */
  nombre: 'Día' | 'Noche';
}

const DIA_MS = 86_400_000;

function inicioDelDia(d: Date): number {
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/** Turno que contiene `ahora`. */
export function turnoDe(ahora: Date): Turno {
  const base = inicioDelDia(ahora);
  const min = ahora.getUTCHours() * 60 + ahora.getUTCMinutes();
  const [dia, noche] = CAMBIOS_TURNO_MIN;
  if (min >= dia && min < noche) {
    return { inicio: new Date(base + dia * 60_000), fin: new Date(base + noche * 60_000), nombre: 'Día' };
  }
  if (min >= noche) {
    return { inicio: new Date(base + noche * 60_000), fin: new Date(base + DIA_MS + dia * 60_000), nombre: 'Noche' };
  }
  return { inicio: new Date(base - DIA_MS + noche * 60_000), fin: new Date(base + dia * 60_000), nombre: 'Noche' };
}

/** Turno inmediato anterior a `ahora` (el que acaba de terminar en un cambio). */
export function turnoAnterior(ahora: Date): Turno {
  return turnoDe(new Date(turnoDe(ahora).inicio.getTime() - 60_000));
}

/**
 * ¿Toca mandar el resumen de turno? Sí si el último turno cerrado no se ha
 * resumido. `ultimoFin` = fin del último turno ya enviado (persistido).
 */
export function turnoPorResumir(ahora: Date, ultimoFin: Date | null): Turno | null {
  const t = turnoAnterior(ahora);
  if (ultimoFin && ultimoFin.getTime() >= t.fin.getTime()) return null;
  // Tolerancia: solo dentro de las 2 h siguientes al cambio (un reinicio largo no manda resúmenes viejos).
  if (ahora.getTime() - t.fin.getTime() > 2 * 3_600_000) return null;
  return t;
}

/** Inicio del día (fecha pared) del resumen diario pendiente, o null. */
export function diarioPorEnviar(ahora: Date, ultimoDia: string | null): string | null {
  const min = ahora.getUTCHours() * 60 + ahora.getUTCMinutes();
  if (min < RESUMEN_DIARIO_MIN || min > RESUMEN_DIARIO_MIN + 120) return null;
  const dia = new Date(inicioDelDia(ahora)).toISOString().slice(0, 10);
  return dia === ultimoDia ? null : dia;
}

export function escaparHtml(s: unknown): string {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const dos = (n: number) => String(n).padStart(2, '0');

/** dd/mm hh:mm */
export function fechaCorta(d: Date | string | null | undefined): string {
  if (d == null) return '—';
  const f = new Date(d);
  if (!Number.isFinite(f.getTime())) return '—';
  return `${dos(f.getUTCDate())}/${dos(f.getUTCMonth() + 1)} ${dos(f.getUTCHours())}:${dos(f.getUTCMinutes())}`;
}

/** hh:mm */
export function horaCorta(d: Date | string | null | undefined): string {
  if (d == null) return '—';
  const f = new Date(d);
  return Number.isFinite(f.getTime()) ? `${dos(f.getUTCHours())}:${dos(f.getUTCMinutes())}` : '—';
}

/** Minutos legibles: «4 min», «1 h 20 min», «2 d 3 h». */
export function duracion(min: number): string {
  if (!Number.isFinite(min) || min < 0) return '—';
  const m = Math.round(min);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d} d ${h % 24} h` : `${d} d`;
}

export interface Respuesta {
  operador: string | null;
  minutos: number;
}

/** Promedio de respuesta por operador, de mayor a menor número de atenciones. */
export function porOperador(respuestas: readonly Respuesta[]): Array<{ operador: string; atendidas: number; promedioMin: number }> {
  const m = new Map<string, { n: number; suma: number }>();
  for (const r of respuestas) {
    if (!Number.isFinite(r.minutos) || r.minutos < 0) continue;
    const k = (r.operador ?? '').trim() || 'Sin usuario';
    const a = m.get(k) ?? { n: 0, suma: 0 };
    a.n += 1;
    a.suma += r.minutos;
    m.set(k, a);
  }
  return [...m.entries()]
    .map(([operador, a]) => ({ operador, atendidas: a.n, promedioMin: a.suma / a.n }))
    .sort((x, y) => y.atendidas - x.atendidas || x.promedioMin - y.promedioMin);
}

/** Clave de un episodio de alerta (un aviso por episodio). */
export function claveEpisodio(idInstalacion: number, estado: number, inicio: number | string): string {
  return `alerta:${idInstalacion}:${estado}:${inicio}`;
}

/** ¿El episodio ya cumplió el plazo sin atender? */
export function venceSinAtender(inicio: Date, ahora: Date, minutos: number): boolean {
  return ahora.getTime() - inicio.getTime() >= minutos * 60_000;
}

/** Comando del chat: «/operador@bot Juan» → { cmd: 'operador', arg: 'Juan' }. */
export function leerComando(texto: unknown): { cmd: string; arg: string } | null {
  const m = String(texto ?? '').trim().match(/^\/([a-zA-ZáéíóúñÑ_]+)(?:@\w+)?(?:\s+([\s\S]*))?$/);
  if (!m) return null;
  return { cmd: m[1].toLowerCase(), arg: (m[2] ?? '').trim() };
}
