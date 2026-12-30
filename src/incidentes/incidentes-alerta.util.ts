import {
  EnumCatEventos,
  nombreCatEvento,
} from 'src/common/cat-eventos.enum';

/**
 * Estados de Posiciones que abren incidente en Consola: 2 alerta primaria,
 * 3 alerta secundaria (en la TrackCam: falla o antena GNSS y sobrecupo),
 * 8 fuera de geocerca y 10 falta de energía (los paneles van por su propio
 * camino, `EventosAlarma`).
 * 20/11/2026 se quitó la secundaria; 07/12/2026 se volvió a incluir para que
 * el monitorista la atienda; 30/12/2026 volvió la falta de energía. 9 batería
 * baja y 11 alerta de movimiento siguen sin abrir incidente (quedan en
 * Posiciones y el mapa).
 */
export const ESTADOS_ALERTA_CONSOLA: ReadonlySet<number> = new Set([2, 3, 8, 10]);

/** Catálogo de estados de Posiciones (mismo texto que Monitoreo). */
export const ETIQUETAS_ESTADO_POSICION: Readonly<Record<number, string>> = {
  0: 'Detenido',
  1: 'Movimiento',
  2: 'Alerta primaria',
  3: 'Alerta secundaria',
  4: 'Detenido más de 30 min',
  5: 'Detenido más de 60 min',
  6: 'Detenido más de 90 min',
  7: 'Exceso de velocidad',
  8: 'Fuera de geocerca',
  9: 'Batería baja',
  10: 'Falta de energía',
  11: 'Alerta de movimiento',
};

/**
 * Eventos con incidente propio: comparten el estado de alerta (2 o 3) pero el
 * monitorista debe distinguirlos, así que uno abierto no bloquea al otro.
 * Cámara: las mismas alertas que disparan la ráfaga de fotos, más robo,
 * encendido ilegal y desplazamiento ilegal.
 */
export const EVENTOS_INCIDENTE_PROPIO: ReadonlySet<number> = new Set([
  EnumCatEventos.HELP_ME,
  EnumCatEventos.RELOJ_CAIDA,
  EnumCatEventos.RELOJ_RITMO_CARDIACO,
  EnumCatEventos.COLISION,
  EnumCatEventos.VOLCADURA,
  EnumCatEventos.GNSS_FALLA_MODULO,
  EnumCatEventos.GNSS_ANTENA_DESCONECTADA,
  EnumCatEventos.GNSS_ANTENA_CORTO,
  EnumCatEventos.SOBRECUPO,
  EnumCatEventos.ROBO_VEHICULO,
  EnumCatEventos.ENCENDIDO_ILEGAL,
  EnumCatEventos.DESPLAZAMIENTO_ILEGAL,
]);

/** IdEvento si abre incidente propio; null para el resto (cuenta solo el estado). */
export function eventoIncidente(idEvento: unknown): number | null {
  const n = estadoEntero(idEvento);
  return n != null && EVENTOS_INCIDENTE_PROPIO.has(n) ? n : null;
}

function estadoEntero(estado: unknown): number | null {
  if (estado == null || estado === '') return null;
  const n = Number(estado);
  return Number.isInteger(n) ? n : null;
}

export function esEstadoAlertaConsola(estado: unknown): boolean {
  const n = estadoEntero(estado);
  return n != null && ESTADOS_ALERTA_CONSOLA.has(n);
}

/**
 * Hay que abrir incidente solo cuando la alerta empieza: el estado actual es
 * de alerta y es distinto al que tenía la unidad (UltimaPosicion) antes de
 * esta posición. Mientras la unidad siga reportando la misma alerta no se
 * crea otro (evita uno nuevo por cada posición y tras finalizar).
 */
export function iniciaAlertaConsola(
  estadoActual: unknown,
  estadoPrevio: unknown,
  idEventoActual?: unknown,
  idEventoPrevio?: unknown,
): boolean {
  if (!esEstadoAlertaConsola(estadoActual)) return false;
  if (estadoEntero(estadoActual) !== estadoEntero(estadoPrevio)) return true;
  // Mismo estado: solo inicia si pasa de un evento propio a otro (caída → SOS).
  const actual = eventoIncidente(idEventoActual);
  const previo = eventoIncidente(idEventoPrevio);
  return actual != null && previo != null && actual !== previo;
}

/**
 * Protocolos cuyo pánico es un bit retenido: el equipo lo repite en cada
 * posición hasta que se libera (TrackCam: 0x8203 tras 3 reportes, ~3 min entre
 * uno y otro si está detenida). Una repetición no es otro SOS: ahí manda el
 * cambio de estado (`iniciaAlertaConsola`).
 */
export const PROTOCOLOS_SOS_RETENIDO: ReadonlySet<string> = new Set(['jt808', 's18']);

/**
 * Dos SOS del mismo equipo a menos de esto (hora del equipo) son la misma
 * pulsación: Jimi y los legados la repiten 2 o 3 veces en 1 a 3 s.
 */
export const VENTANA_MISMO_SOS_MS = 5_000;

/**
 * SOS de un equipo que manda un mensaje por pulsación (Suntech, legados, Jimi,
 * FA100S): cada uno se registra aunque UltimaPosicion siga en 2/5 (21/12/2026:
 * dos SOS seguidos no quedaron en el incidente 284). Caída y antena siguen la
 * regla por cambio de estado.
 */
export function esSosPorPulsacion(estado: unknown, idEvento: unknown, protocolo: string): boolean {
  return (
    estadoEntero(estado) === 2 &&
    eventoIncidente(idEvento) === EnumCatEventos.HELP_ME &&
    !PROTOCOLOS_SOS_RETENIDO.has(protocolo)
  );
}

export function etiquetaEstadoPosicion(estado: unknown): string | null {
  const n = estadoEntero(estado);
  return n != null ? (ETIQUETAS_ESTADO_POSICION[n] ?? null) : null;
}

/**
 * Seguimiento que se agrega al incidente abierto cuando la misma alerta vuelve
 * a empezar (p. ej. otra caída antes de finalizar el reporte).
 */
export function seguimientoAlertaRepetida(
  estado: unknown,
  idEvento: unknown,
  posicion: { id: number | string; lat: unknown; lng: unknown; fuentePosicion?: unknown; radioM?: unknown },
): string {
  const etiqueta = descripcionAlertaAutomatica(estado, idEvento).replace(
    'Alerta automática: ',
    '',
  );
  const lat = Number(posicion.lat);
  const lng = Number(posicion.lng);
  const ubicacion =
    Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0)
      ? `ubicación ${lat.toFixed(6)}, ${lng.toFixed(6)}${aproximada(posicion.fuentePosicion, posicion.radioM)}`
      : 'sin ubicación';
  return `Nueva alerta: ${etiqueta} · ${ubicacion} · posición ${posicion.id}`;
}

/** Ubicación por WiFi, antena o teléfono: el monitorista ve que es aproximada y su radio. */
function aproximada(fuente: unknown, radioM: unknown): string {
  const origen = ({ 1: 'WiFi', 2: 'antena', 4: 'teléfono' } as Record<number, string>)[Number(fuente)];
  if (fuente == null || !origen) return '';
  const radio = Number(radioM);
  return ` (aproximada por ${origen}${radioM != null && Number.isFinite(radio) ? `, ±${Math.round(radio)} m` : ''})`;
}

/** Descripción del incidente creado automáticamente por una alerta. */
export function descripcionAlertaAutomatica(
  estado: unknown,
  idEvento?: unknown,
): string {
  const evento = eventoIncidente(idEvento);
  const etiqueta =
    (evento != null ? nombreCatEvento(evento) : null) ??
    etiquetaEstadoPosicion(estado) ??
    'Alerta';
  return `Alerta automática: ${etiqueta}`;
}
