/**
 * Reglas puras de la supervisión de monitoreo (Telegram). Todas las fechas van
 * en la convención de NextAPI: Date cuya hora UTC es la hora de pared de México
 * (nowMexicoCityAsUtcDate, columnas DATETIME leídas con DB_TZ = +00:00).
 */

/** Cambios de turno de monitoreo (Israel, 6/12/2026): 07:30 y 19:30. */
export const CAMBIOS_TURNO_MIN = [7 * 60 + 30, 19 * 60 + 30] as const;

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
 * Periodo y texto de un comando de detalle: «/alertas» = turno en curso,
 * «/alertas anterior» = turno anterior completo; en «/unidad 247 anterior» el
 * resto del argumento es el texto a buscar.
 */
export function periodoDeComando(arg: string, ahora: Date): { desde: Date; hasta: Date; nombre: string; texto: string } {
  const partes = arg.trim().split(/\s+/).filter(Boolean);
  const ultima = (partes[partes.length - 1] ?? '').toLowerCase();
  if (ultima === 'anterior' || ultima === 'ayer') {
    const t = turnoAnterior(ahora);
    return { desde: t.inicio, hasta: t.fin, nombre: `turno de ${t.nombre.toLowerCase()} anterior`, texto: partes.slice(0, -1).join(' ') };
  }
  const t = turnoDe(ahora);
  return { desde: t.inicio, hasta: ahora, nombre: `turno de ${t.nombre.toLowerCase()} en curso`, texto: partes.join(' ') };
}

/** Rango máximo de las consultas de /supervision/* por fechas. */
export const MAX_DIAS_CONSULTA = 31;

/**
 * Periodo de la API /supervision/*: `turno=actual|anterior` (por omisión el
 * turno en curso) o `fechaInicio`/`fechaFin` (YYYY-MM-DD, días completos,
 * máx. 31). Lanza Error con mensaje para el 400.
 */
export function periodoDeConsulta(
  q: { turno?: string; fechaInicio?: string; fechaFin?: string },
  ahora: Date,
): { desde: Date; hasta: Date; nombre: string } {
  const dia = /^\d{4}-\d{2}-\d{2}$/;
  if (q.fechaInicio || q.fechaFin) {
    const ini = q.fechaInicio ?? q.fechaFin!;
    const fin = q.fechaFin ?? q.fechaInicio!;
    if (!dia.test(ini) || !dia.test(fin)) throw new Error('fechaInicio y fechaFin van como YYYY-MM-DD');
    const desde = new Date(`${ini}T00:00:00Z`);
    const hasta = new Date(new Date(`${fin}T00:00:00Z`).getTime() + DIA_MS);
    if (!Number.isFinite(desde.getTime()) || !Number.isFinite(hasta.getTime()) || hasta <= desde) throw new Error('Rango de fechas inválido');
    if (hasta.getTime() - desde.getTime() > MAX_DIAS_CONSULTA * DIA_MS) throw new Error(`El rango máximo es de ${MAX_DIAS_CONSULTA} días`);
    return { desde, hasta: hasta > ahora ? ahora : hasta, nombre: ini === fin ? `día ${ini}` : `del ${ini} al ${fin}` };
  }
  const turno = (q.turno ?? 'actual').toLowerCase();
  if (turno !== 'actual' && turno !== 'anterior') throw new Error('turno va como actual o anterior');
  return periodoDeComando(turno === 'anterior' ? 'anterior' : '', ahora);
}

/** Paginado `{ data, paginated }` (page desde 1, limit 1–200, 50 por omisión). */
export function paginar<T>(xs: readonly T[], page?: unknown, limit?: unknown): { data: T[]; paginated: { total: number; page: number; lastPage: number; limit: number } } {
  const l = Math.min(200, Math.max(1, Math.trunc(Number(limit) || 50)));
  const lastPage = Math.max(1, Math.ceil(xs.length / l));
  const p = Math.min(lastPage, Math.max(1, Math.trunc(Number(page) || 1)));
  return { data: xs.slice((p - 1) * l, p * l), paginated: { total: xs.length, page: p, lastPage, limit: l } };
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
