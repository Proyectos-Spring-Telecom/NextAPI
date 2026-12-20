import { BadRequestException } from '@nestjs/common';
import { ETIQUETAS_ESTADO_POSICION } from 'src/incidentes/incidentes-alerta.util';

/**
 * Reporte de posiciones por páginas (docs/reporte-posiciones.md): fila ligera,
 * cursor, conteos para la gráfica y renglón del CSV.
 */

/** Tamaño de página por defecto y máximo. */
export const LIMITE_POSICIONES_DEFECTO = 500;
export const LIMITE_POSICIONES_MAX = 1000;

/**
 * Con más posiciones que esto en el periodo, la página se lee por el índice de
 * fecha (la selección es densa y se llena rápido); con menos, por el de IMEI.
 * Medido el 19/12/2026: un mes de 400 equipos (2.1 M) da la página en 10 ms por
 * fecha y en 3.2 s por IMEI; una unidad con 995 posiciones, 1.5 ms por IMEI y
 * 2 s por fecha.
 */
export const UMBRAL_INDICE_FECHA = 50_000;

export type IndicePosiciones = 'fecha' | 'imei';

/** Etiqueta de la unidad (la del tramo: tras un cambio de vehículo, la de ese producto). */
export type EtiquetaUnidad = {
  idInstalacion: number;
  placas: string | null;
  economico: string | null;
  descripcion: string | null;
};

/** Fila del reporte por páginas: solo lo que usan la tabla y la gráfica del front. */
export type PosicionLigera = EtiquetaUnidad & {
  id: number;
  imei: string;
  /** null sin GPS válido (solo coordenadas medidas). */
  lat: number | null;
  lng: number | null;
  velocidad: number | null;
  estado: number | null;
  ignicion: number | null;
  /** `YYYY-MM-DDTHH:mm:ss`, hora de pared. */
  fechaHora: string;
};

/** Conteo por unidad, IMEI y estado (gráfica sobre todo el periodo). */
export type ConteoUnidadEstado = EtiquetaUnidad & {
  imei: string;
  estado: number | null;
  total: number;
};

export type PaginacionPosiciones = {
  limite: number;
  devueltas: number;
  hayMas: boolean;
  cursorSiguiente: string | null;
};

type Cursor = { f: string; id: number; i: IndicePosiciones };

/** Cursor opaco: última posición devuelta (fecha + id) y el índice elegido en la página 1. */
export function codificarCursorPosiciones(c: Cursor): string {
  return Buffer.from(JSON.stringify(c)).toString('base64url');
}

export function decodificarCursorPosiciones(raw: string): Cursor {
  try {
    const c = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Partial<Cursor>;
    if (
      typeof c.f === 'string' &&
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(c.f) &&
      Number.isInteger(c.id) &&
      (c.i === 'fecha' || c.i === 'imei')
    ) {
      return { f: c.f, id: c.id as number, i: c.i };
    }
  } catch {
    // cae al error de abajo
  }
  throw new BadRequestException('cursor de paginación inválido');
}

export function indiceParaTotal(total: number): IndicePosiciones {
  return total > UMBRAL_INDICE_FECHA ? 'fecha' : 'imei';
}

/** Une los conteos por (instalación, IMEI, estado) y los ordena para la gráfica. */
export function agruparConteos(filas: readonly ConteoUnidadEstado[]): ConteoUnidadEstado[] {
  const porClave = new Map<string, ConteoUnidadEstado>();
  for (const f of filas) {
    const clave = `${f.idInstalacion}|${f.imei}|${f.estado ?? ''}`;
    const previo = porClave.get(clave);
    if (previo) previo.total += f.total;
    else porClave.set(clave, { ...f });
  }
  return [...porClave.values()].sort(
    (a, b) =>
      a.idInstalacion - b.idInstalacion ||
      a.imei.localeCompare(b.imei) ||
      (a.estado ?? -1) - (b.estado ?? -1),
  );
}

export const ENCABEZADOS_CSV_POSICIONES = [
  'Fecha y hora',
  'Placas',
  'Económico',
  'Descripción',
  'IMEI',
  'Latitud',
  'Longitud',
  'Velocidad (km/h)',
  'Estado',
  'Ignición',
] as const;

function campoCsv(v: string | number | null | undefined): string {
  if (v == null) return '';
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function lineaCsv(valores: ReadonlyArray<string | number | null | undefined>): string {
  return `${valores.map(campoCsv).join(',')}\r\n`;
}

/** Renglón del CSV de una posición. */
export function lineaCsvPosicion(p: PosicionLigera): string {
  return lineaCsv([
    p.fechaHora.replace('T', ' '),
    p.placas,
    p.economico,
    p.descripcion,
    p.imei,
    p.lat,
    p.lng,
    p.velocidad,
    p.estado == null ? null : (ETIQUETAS_ESTADO_POSICION[p.estado] ?? String(p.estado)),
    p.ignicion === 1 ? 'Encendida' : p.ignicion === 0 ? 'Apagada' : null,
  ]);
}
