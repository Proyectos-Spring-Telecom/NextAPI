import { EnumCatEventos } from 'src/common/cat-eventos.enum';

/**
 * Velocidad máxima por instalación (8/12/2026, Israel): no todos los clientes
 * operan con 90 km/h. Operación la fija desde el web; el cliente solo en las
 * instalaciones con `VelocidadApp` encendida (como `ParoMotor` para el paro).
 *
 * Sin límite propio (null) todo queda como antes: el Estado 7 lo marca el
 * equipo con su propio umbral y el tablero usa 90 km/h.
 */
export const VELOCIDAD_MAXIMA_MIN = 20;
export const VELOCIDAD_MAXIMA_MAX = 200;
/** Umbral del tablero cuando la instalación no tiene uno propio. */
export const VELOCIDAD_EXCESO_POR_OMISION = 90;

export const ESTADO_EXCESO_VELOCIDAD = 7;
/** Mismo corte que el trigger de Posiciones: arriba de 5 km/h va en movimiento. */
const VELOCIDAD_EN_MOVIMIENTO = 5;
/** Estados que la velocidad puede cambiar; las alertas (pánico, energía, geocerca…) se respetan. */
const ESTADOS_DE_MARCHA = new Set([0, 1, ESTADO_EXCESO_VELOCIDAD]);
/** Eventos de marcha: los demás (pánico, puerta, batería, ADAS…) definen su propio estado. */
const EVENTOS_DE_MARCHA = new Set<number>([
  EnumCatEventos.IGNICION_ON,
  EnumCatEventos.SPEED,
  EnumCatEventos.TRANSMISION,
  EnumCatEventos.CAMERA,
  EnumCatEventos.DISTANCIA,
]);

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Límite válido de la instalación o null. */
export function limiteVelocidad(v: unknown): number | null {
  const n = num(v);
  return n != null && n >= VELOCIDAD_MAXIMA_MIN && n <= VELOCIDAD_MAXIMA_MAX ? n : null;
}

/** El tablero: exceso con el límite de la unidad o, sin él, con 90. */
export function excedeVelocidad(velocidad: unknown, limite: unknown): boolean {
  const v = num(velocidad) ?? 0;
  return v > (limiteVelocidad(limite) ?? VELOCIDAD_EXCESO_POR_OMISION);
}

export type MarchaPosicion = { estado: number | null; idEvento: number | null };

/**
 * Estado e IdEvento de una posición con el límite de su instalación:
 * - arriba del límite → Estado 7 (y una transmisión periódica pasa a evento Speed);
 * - en o abajo del límite, un exceso que marcó el equipo con su propio umbral
 *   vuelve a movimiento (1) o detenido (0), y su evento Speed a transmisión.
 * Sin límite, o con un estado/evento de alerta, no cambia nada.
 */
export function marchaConVelocidadMaxima(args: {
  estado: unknown;
  idEvento: unknown;
  velocidad: unknown;
  limite: unknown;
}): MarchaPosicion {
  const estado = num(args.estado);
  const idEvento = num(args.idEvento);
  const sinCambio = { estado, idEvento };
  const limite = limiteVelocidad(args.limite);
  if (limite == null) return sinCambio;
  if (estado != null && !ESTADOS_DE_MARCHA.has(estado)) return sinCambio;
  if (idEvento != null && !EVENTOS_DE_MARCHA.has(idEvento)) return sinCambio;

  const velocidad = num(args.velocidad) ?? 0;
  if (velocidad > limite) {
    return {
      estado: ESTADO_EXCESO_VELOCIDAD,
      idEvento: idEvento == null || idEvento === EnumCatEventos.TRANSMISION ? EnumCatEventos.SPEED : idEvento,
    };
  }
  if (estado === ESTADO_EXCESO_VELOCIDAD || idEvento === EnumCatEventos.SPEED) {
    return {
      estado: velocidad > VELOCIDAD_EN_MOVIMIENTO ? 1 : 0,
      idEvento: idEvento === EnumCatEventos.SPEED ? EnumCatEventos.TRANSMISION : idEvento,
    };
  }
  return sinCambio;
}
