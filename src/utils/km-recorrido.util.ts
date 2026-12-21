import { distanciaMetros } from './recorrido.utils';

/**
 * Km recorridos de una serie de posiciones de un equipo (docs/calculo-km.md).
 *
 * Tres capas, en este orden:
 * 1. Precisión: no suman las ubicaciones por WiFi o antena (su radio es fijo,
 *    no medido, y una red mal registrada manda a la unidad a otra ciudad) ni
 *    las aproximadas con radio mayor a `RADIO_MAXIMO_M`. Se siguen mostrando.
 * 2. Saltos: se quitan las excursiones imposibles de hasta `MAX_PUNTOS_SALTO`
 *    posiciones (la unidad "salta" lejos y regresa, ambos tramos a más de
 *    `VELOCIDAD_IMPOSIBLE_KMH`). Un traslado real sin regreso se conserva,
 *    aunque vaya en avión, salvo que un tramo de más de `TRASLADO_MINIMO_KM` supere
 *    `VELOCIDAD_TRASLADO_MAX_KMH`: eso no lo alcanza nada en que viaje un
 *    equipo, y el tramo no suma.
 * 3. Odómetro: si el equipo reporta odómetro y en el periodo cuadra con el GPS
 *    filtrado, los km salen del odómetro (cuenta curvas y huecos sin reporte).
 *
 * No hay recorte por velocidad fija: con el odómetro de referencia, recortar
 * tramos a 250 km/h quitó km reales en 4 de 21 equipos (análisis 19/12/2026).
 * No modifica posiciones: solo decide cuáles suman.
 */

/**
 * `FuentePosicion` que no suman km: 1 WiFi, 2 antena, 3 última válida (retirada).
 * 0 GPS, 4 ubicación del teléfono (con su radio medido) y NULL sí suman.
 */
export const FUENTES_SIN_KM: ReadonlySet<number> = new Set([1, 2, 3]);
/** Radio (m) desde el que una posición aproximada no suma km. */
export const RADIO_MAXIMO_M = 100;
/** Velocidad implícita (km/h) que ningún vehículo alcanza en un tramo. */
export const VELOCIDAD_IMPOSIBLE_KMH = 200;
/**
 * Tope de un traslado sin regreso (km/h): un avión comercial va a 800–950.
 * Un vehículo pasa de 200 solo si lo transportan (o un activo, reloj o teléfono
 * va en avión); por eso el tope de un traslado no es el de un vehículo.
 */
export const VELOCIDAD_TRASLADO_MAX_KMH = 1000;
/**
 * El tope de traslado solo aplica a tramos de más de esto (km): el equipo
 * «aparece» en otra ciudad. En tramos cortos la causa es la hora, no la
 * distancia: hay equipos que mandan posiciones guardadas con segundos de
 * diferencia y el odómetro confirma esos km (análisis 21/12/2026).
 */
export const TRASLADO_MINIMO_KM = 50;
/** Un tramo de salto mide al menos esto (km); evita ruido con fechas repetidas. */
export const SALTO_MINIMO_KM = 1;
/** Al regresar, la unidad queda a menos de esta fracción del salto. */
export const REGRESO_MAXIMO = 0.3;
/** Posiciones seguidas que puede durar una excursión imposible. */
export const MAX_PUNTOS_SALTO = 5;
/** Odómetro/GPS aceptado cuando el GPS filtrado suma al menos `ODOMETRO_KM_MINIMO`. */
export const ODOMETRO_RATIO_MIN = 0.8;
export const ODOMETRO_RATIO_MAX = 1.6;
export const ODOMETRO_KM_MINIMO = 5;
/** Con menos km de GPS, el odómetro vale si no pasa al GPS por más de esto. */
export const ODOMETRO_HOLGURA_KM = 2;
/** Parte de las posiciones válidas que debe traer odómetro para usarlo. */
export const ODOMETRO_COBERTURA_MIN = 0.9;

export type PuntoKm = {
  id: number;
  /** Hora de pared en ms (cualquier origen constante; solo se restan). */
  ms: number;
  lat: number | null;
  lng: number | null;
  fuentePosicion?: number | null;
  radioM?: number | null;
  odometro?: number | null;
};

export type FuenteKm = 'odometro' | 'gps';
export type MotivoDescarteKm = 'impreciso' | 'salto';

export type ResultadoKm = {
  /** Km del tramo que termina en cada posición que suma (las demás no aparecen). */
  kmPorPunto: Map<number, number>;
  totalKm: number;
  fuente: FuenteKm;
  descartados: Map<number, MotivoDescarteKm>;
};

function valida(p: PuntoKm): boolean {
  return (
    p.lat != null &&
    p.lng != null &&
    Number.isFinite(p.lat) &&
    Number.isFinite(p.lng) &&
    !(p.lat === 0 && p.lng === 0)
  );
}

function km(a: PuntoKm, b: PuntoKm): number {
  return (
    distanciaMetros(
      { lat: a.lat as number, lng: a.lng as number },
      { lat: b.lat as number, lng: b.lng as number },
    ) / 1000
  );
}

/** km/h implícitos; fechas iguales cuentan como 1 s. */
function velocidad(distKm: number, a: PuntoKm, b: PuntoKm): number {
  const seg = Math.max(1, (b.ms - a.ms) / 1000);
  return distKm / (seg / 3600);
}

function imposible(a: PuntoKm, b: PuntoKm): number | null {
  const d = km(a, b);
  return d > SALTO_MINIMO_KM && velocidad(d, a, b) > VELOCIDAD_IMPOSIBLE_KMH ? d : null;
}

/** Índices (de `serie`) que forman excursiones imposibles. */
function saltos(serie: readonly PuntoKm[]): Set<number> {
  const fuera = new Set<number>();
  let i = 1;
  while (i < serie.length - 1) {
    const entrada = imposible(serie[i - 1], serie[i]);
    let fin = -1;
    if (entrada != null) {
      const tope = Math.min(i + MAX_PUNTOS_SALTO - 1, serie.length - 2);
      for (let k = i; k <= tope; k++) {
        const salida = imposible(serie[k], serie[k + 1]);
        if (
          salida != null &&
          km(serie[i - 1], serie[k + 1]) < REGRESO_MAXIMO * Math.min(entrada, salida)
        ) {
          fin = k;
          break;
        }
      }
    }
    if (fin < 0) {
      i++;
      continue;
    }
    for (let k = i; k <= fin; k++) fuera.add(k);
    i = fin + 2;
  }
  return fuera;
}

function odometroDe(p: PuntoKm): number | null {
  const o = p.odometro;
  return o != null && Number.isFinite(o) && o > 0 ? o : null;
}

/** El odómetro del periodo es confiable frente al GPS filtrado. */
function odometroConfiable(serie: readonly PuntoKm[], gpsKm: number): boolean {
  const con = serie.filter((p) => odometroDe(p) != null);
  if (con.length < 2 || con.length < ODOMETRO_COBERTURA_MIN * serie.length) return false;
  let total = 0;
  for (let i = 1; i < con.length; i++) {
    const delta = (odometroDe(con[i]) as number) - (odometroDe(con[i - 1]) as number);
    // Reinicio o lecturas fuera de orden: no se usa.
    if (delta < -1) return false;
    total += Math.max(0, delta);
  }
  if (gpsKm >= ODOMETRO_KM_MINIMO) {
    const ratio = total / gpsKm;
    return ratio >= ODOMETRO_RATIO_MIN && ratio <= ODOMETRO_RATIO_MAX;
  }
  return total <= gpsKm + ODOMETRO_HOLGURA_KM;
}

/**
 * Km de la serie. `puntos` en orden ASC por fecha (y por id con la misma fecha),
 * todas del mismo equipo.
 */
export function calcularKmRecorrido(puntos: readonly PuntoKm[]): ResultadoKm {
  const descartados = new Map<number, MotivoDescarteKm>();
  const precisas: PuntoKm[] = [];
  for (const p of puntos) {
    if (!valida(p)) continue;
    if (
      (p.fuentePosicion != null && FUENTES_SIN_KM.has(p.fuentePosicion)) ||
      (p.radioM != null && Number.isFinite(p.radioM) && p.radioM > RADIO_MAXIMO_M)
    ) {
      descartados.set(p.id, 'impreciso');
      continue;
    }
    precisas.push(p);
  }

  const fuera = saltos(precisas);
  const serie: PuntoKm[] = [];
  precisas.forEach((p, i) => {
    if (fuera.has(i)) descartados.set(p.id, 'salto');
    else serie.push(p);
  });

  // Traslado sin regreso más rápido que un avión: el equipo "aparece" en otro
  // lado. La posición se queda (y es el inicio del tramo siguiente), pero no suma.
  const gps: number[] = [0];
  const masRapidoQueAvion = new Set<number>();
  let gpsKm = 0;
  for (let i = 1; i < serie.length; i++) {
    const d = km(serie[i - 1], serie[i]);
    const imposibleAunEnAvion =
      d > TRASLADO_MINIMO_KM &&
      velocidad(d, serie[i - 1], serie[i]) > VELOCIDAD_TRASLADO_MAX_KMH;
    if (imposibleAunEnAvion) masRapidoQueAvion.add(i);
    gps.push(imposibleAunEnAvion ? 0 : d);
    gpsKm += gps[i];
  }

  const usarOdometro = odometroConfiable(serie, gpsKm);
  const kmPorPunto = new Map<number, number>();
  let totalKm = 0;
  for (let i = 1; i < serie.length; i++) {
    let tramo = gps[i];
    let delOdometro = false;
    if (usarOdometro) {
      const a = odometroDe(serie[i - 1]);
      const b = odometroDe(serie[i]);
      if (a != null && b != null && b >= a) {
        const delta = b - a;
        // Una lectura imposible del odómetro no manda: se queda el GPS.
        if (velocidad(delta, serie[i - 1], serie[i]) <= VELOCIDAD_IMPOSIBLE_KMH) {
          tramo = delta;
          delOdometro = true;
        }
      }
    }
    if (!delOdometro && masRapidoQueAvion.has(i)) {
      descartados.set(serie[i].id, 'salto');
      continue;
    }
    kmPorPunto.set(serie[i].id, tramo);
    totalKm += tramo;
  }

  return {
    kmPorPunto,
    totalKm,
    fuente: usarOdometro ? 'odometro' : 'gps',
    descartados,
  };
}

/** Cuántas posiciones se descartaron por motivo. */
export function contarDescartes(
  descartados: ReadonlyMap<number, MotivoDescarteKm>,
): Record<MotivoDescarteKm, number> {
  const cuenta: Record<MotivoDescarteKm, number> = { impreciso: 0, salto: 0 };
  for (const m of descartados.values()) cuenta[m]++;
  return cuenta;
}

/**
 * Cálculo de km vigente (`KM_CALCULO`): `legado` (suma de todos los tramos),
 * `paralelo` (responde con el legado y registra la comparación con el nuevo)
 * o `nuevo`. Por defecto `paralelo` hasta aprobar el cambio.
 */
export type ModoCalculoKm = 'legado' | 'paralelo' | 'nuevo';

export function modoCalculoKm(valor = process.env.KM_CALCULO): ModoCalculoKm {
  const v = String(valor ?? '')
    .trim()
    .toLowerCase();
  return v === 'legado' || v === 'nuevo' ? v : 'paralelo';
}

/** Un renglón de la comparación legado/nuevo del modo `paralelo`. */
export type ComparacionKm = {
  clave: string;
  legado: number;
  nuevo: number;
  fuente: FuenteKm;
  descartes: Record<MotivoDescarteKm, number>;
};

/** Línea de log de la comparación: totales, uso del odómetro y las mayores diferencias. */
export function resumenComparacionKm(
  origen: string,
  filas: readonly ComparacionKm[],
  mayores = 5,
): string {
  const r = (n: number) => Math.round(n * 10) / 10;
  let legado = 0;
  let nuevo = 0;
  let odometro = 0;
  let saltos = 0;
  let imprecisos = 0;
  for (const f of filas) {
    legado += f.legado;
    nuevo += f.nuevo;
    if (f.fuente === 'odometro') odometro++;
    saltos += f.descartes.salto;
    imprecisos += f.descartes.impreciso;
  }
  const top = [...filas]
    .sort((a, b) => Math.abs(b.legado - b.nuevo) - Math.abs(a.legado - a.nuevo))
    .slice(0, mayores)
    .filter((f) => Math.abs(f.legado - f.nuevo) >= 0.5)
    .map((f) => `${f.clave} ${r(f.legado)}→${r(f.nuevo)} (${f.fuente})`)
    .join('; ');
  return (
    `[Km paralelo] ${origen}: ${filas.length} series, legado ${r(legado)} km, ` +
    `nuevo ${r(nuevo)} km; odómetro en ${odometro}; descartadas ${saltos} por salto ` +
    `y ${imprecisos} imprecisas` +
    (top ? `; mayores diferencias: ${top}` : '')
  );
}
