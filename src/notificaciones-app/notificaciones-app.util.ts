/**
 * Eventos de notificación para NextApp (contrato fase (a) §6.1).
 *
 * NextAPI solo decide QUÉ pasó y A QUIÉN le toca (usuarios 6 y 9 que ven la
 * instalación). El motor de push (servicio aparte) compone el texto, aplica las
 * preferencias de cada suscripción y envía.
 */
export type TipoNotificacion =
  | 'alerta.primaria'
  | 'alerta.ia'
  | 'geocerca.salida'
  | 'detenido.30'
  | 'detenido.60'
  | 'detenido.90'
  | 'exceso.velocidad'
  | 'ignicion.on'
  | 'ignicion.off'
  | 'alarma.panel'
  /** Panel sin armar a tiempo o desarmado antes de hora: solo a monitoreo, prioridad normal (Israel, 10/12/2026). */
  | 'panel.fuera-horario';

export type EstadoIgnicion = { estado: number | null; ignicion: number | null };

/**
 * Alerta de IA de la TrackCam que merece aviso: solo niveles urgente y aviso.
 * Las informativas y las técnicas se ven en el histórico (`/eventos-ia`), no
 * despiertan al teléfono. Devuelve null si no aplica.
 */
export function alertaIaNotificable(
  clasificacion: { categoria: string; nivel: string } | null,
): { categoria: string; nivel: string } | null {
  if (!clasificacion) return null;
  return clasificacion.nivel === 'urgente' || clasificacion.nivel === 'aviso' ? clasificacion : null;
}

const DETENIDO: Record<number, TipoNotificacion> = { 4: 'detenido.30', 5: 'detenido.60', 6: 'detenido.90' };

function n(v: unknown): number | null {
  if (v == null || v === '') return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
}

/**
 * Cambios de la última posición que se avisan: detenido 30/60/90 (al subir de
 * nivel), entrada a exceso de velocidad (7) y encendido/apagado. Solo por
 * transición; sin estado previo (primera posición) no se avisa nada. La alerta
 * primaria (2) y la salida de geocerca (8) salen de su propio punto (incidente y
 * EventosGeocerca), no de aquí. Una ignición null es "sin dato", no un cambio.
 */
export function transicionesNotificables(
  previo: EstadoIgnicion | null | undefined,
  nuevo: EstadoIgnicion | null | undefined,
): TipoNotificacion[] {
  if (!previo || !nuevo) return [];
  const tipos: TipoNotificacion[] = [];
  const eAnt = n(previo.estado);
  const eNvo = n(nuevo.estado);
  if (eNvo != null && eNvo !== eAnt) {
    if (DETENIDO[eNvo] && !(eAnt != null && DETENIDO[eAnt] && eAnt > eNvo)) tipos.push(DETENIDO[eNvo]);
    if (eNvo === 7) tipos.push('exceso.velocidad');
  }
  const iAnt = n(previo.ignicion);
  const iNvo = n(nuevo.ignicion);
  if (iAnt != null && iNvo != null && iAnt !== iNvo) tipos.push(iNvo === 1 ? 'ignicion.on' : 'ignicion.off');
  return tipos;
}

export type KindDispositivo = 'vehiculo' | 'activo' | 'persona' | 'inmueble';

/** Tipo de producto de Next → `device.kind`. Inmueble/panel (3) queda fuera de (a). */
export function kindDeProducto(idTipoProducto: unknown): KindDispositivo | null {
  const t = n(idTipoProducto);
  if (t === 1) return 'vehiculo';
  if (t === 2) return 'activo';
  if (t === 3) return 'inmueble';
  if (t === 4) return 'persona';
  return null;
}

export const EXCHANGE_NOTIFICACIONES = 'telemetry.notificaciones';
export const COLA_PUSH = 'telemetry.notificaciones.push';

/**
 * Monitoreo (roles 4 y 5) ve toda la flota: solo recibe lo que exige actuar ya
 * (pánico y alertas de IA urgentes), no encendidos, detenidos ni velocidad, que
 * serían cientos al día (Israel, 6/12/2026).
 */
/** Avisos que solo van a monitoreo (4 y 5), nunca al cliente (6) ni a los asignados (9). */
export function soloMonitoreo(type: string): boolean {
  return type === 'panel.fuera-horario';
}

export function avisaAMonitoreo(aviso: { type: string; data?: Record<string, unknown> | null }): boolean {
  if (aviso.type === 'alerta.primaria' || aviso.type === 'panel.fuera-horario') return true;
  // Paneles: a monitoreo solo el pánico (las intrusiones las trabaja en la consola).
  if (aviso.type === 'alarma.panel') return aviso.data?.tipoEvento === 'panico' || aviso.data?.tipoEvento === 'panico_asalto';
  return aviso.type === 'alerta.ia' && aviso.data?.nivel === 'urgente';
}
