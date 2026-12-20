import {
  distanciaMetros,
  redondearKm,
} from '../../utils/recorrido.utils';
import {
  calcularKmRecorrido,
  contarDescartes,
  modoCalculoKm,
  type FuenteKm,
  type MotivoDescarteKm,
} from '../../utils/km-recorrido.util';

export type OpcionesDistanciaHistorico = {
  /** Puntos ya ordenados DESC por fecha (como viene de la BD). */
  yaOrdenadoDesc?: boolean;
  /** Sin él, el vigente de `KM_CALCULO` (`paralelo` responde con el legado). */
  calculo?: 'legado' | 'nuevo';
};

export type PuntoHistoricoDistancia = {
  id: number;
  lat: number;
  lng: number;
  fechaHora: Date | string;
  fuentePosicion?: number | null;
  radioM?: number | null;
  odometro?: number | null;
};

export type ResultadoDistanciaHistorico = {
  totalDistanciaKm: number;
  acumuladoKmPorId: Map<number, number | null>;
  /** Solo con el cálculo nuevo: de dónde salieron los km y qué no sumó. */
  calidad?: {
    fuente: FuenteKm;
    descartes: Record<MotivoDescarteKm, number>;
  };
};

function ordenarDescPorFecha(
  puntos: PuntoHistoricoDistancia[],
): PuntoHistoricoDistancia[] {
  return [...puntos].sort((a, b) => {
    const ta = new Date(a.fechaHora).getTime();
    const tb = new Date(b.fechaHora).getTime();
    if (ta !== tb) {
      return tb - ta;
    }
    return b.id - a.id;
  });
}

/**
 * Distancia total y acumulada por posición para histórico de monitoreo y el
 * reporte de distancia.
 *
 * - `nuevo`: `calcularKmRecorrido` (docs/calculo-km.md): sin WiFi/antena ni
 *   saltos imposibles y con el odómetro del equipo cuando cuadra.
 * - `legado`: suma Haversine entre **todos** los puntos consecutivos. Se
 *   retira al aprobar el cambio (docs/calculo-km.md §Retiro).
 *
 * Espera orden DESC (más reciente primero). Recorre de la posición más
 * antigua hacia la más reciente cuando `yaOrdenadoDesc` es true.
 */
export function calcularDistanciaHistoricoMonitoreo(
  puntos: PuntoHistoricoDistancia[],
  opciones: OpcionesDistanciaHistorico = {},
): ResultadoDistanciaHistorico {
  const ordenados = opciones.yaOrdenadoDesc
    ? puntos
    : ordenarDescPorFecha(puntos);
  const calculo =
    opciones.calculo ?? (modoCalculoKm() === 'nuevo' ? 'nuevo' : 'legado');
  return calculo === 'nuevo'
    ? distanciaNueva(ordenados)
    : distanciaLegada(ordenados);
}

function distanciaNueva(
  ordenados: readonly PuntoHistoricoDistancia[],
): ResultadoDistanciaHistorico {
  const asc = [...ordenados].reverse();
  const r = calcularKmRecorrido(
    asc.map((p) => ({
      id: p.id,
      ms: new Date(p.fechaHora).getTime(),
      lat: p.lat,
      lng: p.lng,
      fuentePosicion: p.fuentePosicion ?? null,
      radioM: p.radioM ?? null,
      odometro: p.odometro ?? null,
    })),
  );
  const acumuladoKmPorId = new Map<number, number | null>();
  let acumulado = 0;
  for (const p of asc) {
    acumulado += r.kmPorPunto.get(p.id) ?? 0;
    acumuladoKmPorId.set(p.id, redondearKm(acumulado));
  }
  return {
    totalDistanciaKm: redondearKm(r.totalKm),
    acumuladoKmPorId,
    calidad: { fuente: r.fuente, descartes: contarDescartes(r.descartados) },
  };
}

function distanciaLegada(
  ordenados: readonly PuntoHistoricoDistancia[],
): ResultadoDistanciaHistorico {
  const acumuladoKmPorId = new Map<number, number | null>();

  if (ordenados.length === 0) {
    return { totalDistanciaKm: 0, acumuladoKmPorId };
  }

  for (const p of ordenados) {
    acumuladoKmPorId.set(p.id, 0);
  }

  // ordenados[0] = más reciente, ordenados[n-1] = más antiguo
  acumuladoKmPorId.set(ordenados[ordenados.length - 1].id, 0);

  let acumuladoMetros = 0;
  for (let i = ordenados.length - 2; i >= 0; i--) {
    const older = ordenados[i + 1];
    const newer = ordenados[i];
    acumuladoMetros += distanciaMetros(
      { lat: older.lat, lng: older.lng },
      { lat: newer.lat, lng: newer.lng },
    );
    acumuladoKmPorId.set(newer.id, redondearKm(acumuladoMetros / 1000));
  }

  return {
    totalDistanciaKm: redondearKm(acumuladoMetros / 1000),
    acumuladoKmPorId,
  };
}
