import { BadRequestException, ForbiddenException } from '@nestjs/common';

/** Máximo de vértices por geocerca (todos los anillos de todos los polígonos). */
export const MAX_VERTICES_GEOCERCA = 200;

/** Roles de acceso del cliente que necesitan `Instalaciones.GeocercasApp` en las unidades para escribir geocercas. */
export const ROLES_GEOCERCAS_CON_PERMISO: readonly number[] = [6, 7, 9];

/** Solo operación borra geocercas; el resto las desactiva. */
export const ROLES_BORRAR_GEOCERCA: readonly number[] = [1, 2, 3, 4, 5];

export function requierePermisoGeocercas(rol: number): boolean {
  return ROLES_GEOCERCAS_CON_PERMISO.includes(Number(rol));
}

export function geocercasNoHabilitadas(
  message = 'Una o más unidades no tienen habilitadas las geocercas desde la App',
): ForbiddenException {
  return new ForbiddenException({ message, codigo: 'GEOCERCAS_NO_HABILITADAS' });
}

function invalida(detalle: string): BadRequestException {
  return new BadRequestException({ message: `Geometría inválida: ${detalle}`, codigo: 'GEOMETRIA_INVALIDA' });
}

function validarAnillo(anillo: unknown, donde: string): number {
  if (!Array.isArray(anillo)) throw invalida(`${donde} no es un arreglo de puntos`);
  const claves = new Set<string>();
  for (const [i, p] of anillo.entries()) {
    if (!Array.isArray(p) || p.length < 2 || typeof p[0] !== 'number' || typeof p[1] !== 'number') {
      throw invalida(`${donde}, punto ${i}: debe ser [lng, lat] numérico`);
    }
    const [lng, lat] = p as number[];
    if (!Number.isFinite(lng) || !Number.isFinite(lat) || lng < -180 || lng > 180 || lat < -90 || lat > 90) {
      throw invalida(`${donde}, punto ${i}: lng debe estar entre -180 y 180 y lat entre -90 y 90`);
    }
    claves.add(`${lng},${lat}`);
  }
  if (anillo.length < 4) throw invalida(`${donde}: se necesitan al menos 3 puntos y el cierre`);
  const [a, z] = [anillo[0] as number[], anillo[anillo.length - 1] as number[]];
  if (a[0] !== z[0] || a[1] !== z[1]) throw invalida(`${donde}: el anillo debe cerrar (último punto = primero)`);
  if (claves.size < 3) throw invalida(`${donde}: se necesitan al menos 3 puntos distintos`);
  return anillo.length;
}

function validarPoligono(coords: unknown, donde: string): number {
  if (!Array.isArray(coords) || !coords.length) throw invalida(`${donde} sin anillos`);
  return coords.reduce((n: number, anillo, i) => n + validarAnillo(anillo, `${donde}, anillo ${i}`), 0);
}

/**
 * Solo `Polygon` o `MultiPolygon` GeoJSON en [lng, lat]: anillos cerrados, al
 * menos 3 puntos distintos y máximo 200 vértices. Los círculos se mandan ya
 * como Polygon. Si no cumple: 400 `GEOMETRIA_INVALIDA`.
 */
export function validarGeometriaGeocerca(geo: unknown): void {
  if (geo == null || typeof geo !== 'object' || Array.isArray(geo)) {
    throw invalida('debe ser un objeto GeoJSON Polygon o MultiPolygon');
  }
  const { type, coordinates } = geo as { type?: unknown; coordinates?: unknown };
  let vertices: number;
  if (type === 'Polygon') {
    vertices = validarPoligono(coordinates, 'el polígono');
  } else if (type === 'MultiPolygon') {
    if (!Array.isArray(coordinates) || !coordinates.length) throw invalida('MultiPolygon sin polígonos');
    vertices = coordinates.reduce((n: number, poly, i) => n + validarPoligono(poly, `polígono ${i}`), 0);
  } else {
    throw invalida(`tipo «${String(type)}» no permitido; solo Polygon o MultiPolygon (un círculo se manda como Polygon)`);
  }
  if (vertices > MAX_VERTICES_GEOCERCA) {
    throw invalida(`tiene ${vertices} vértices; el máximo es ${MAX_VERTICES_GEOCERCA}`);
  }
}
