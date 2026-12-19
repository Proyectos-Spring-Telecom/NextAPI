import { BadRequestException } from '@nestjs/common';
import { validarGeometriaGeocerca, requierePermisoGeocercas } from './geometria-geocerca.util';

const anillo = [[-99.14, 19.43], [-99.13, 19.43], [-99.13, 19.44], [-99.14, 19.43]];
const codigo = (f: () => void) => {
  try { f(); return null; } catch (e) { return ((e as BadRequestException).getResponse() as { codigo?: string }).codigo; }
};

describe('validarGeometriaGeocerca', () => {
  it('acepta Polygon y MultiPolygon', () => {
    expect(() => validarGeometriaGeocerca({ type: 'Polygon', coordinates: [anillo] })).not.toThrow();
    expect(() => validarGeometriaGeocerca({ type: 'MultiPolygon', coordinates: [[anillo], [anillo]] })).not.toThrow();
  });
  it('rechaza Circle, Point y basura', () => {
    expect(codigo(() => validarGeometriaGeocerca({ type: 'Circle', coordinates: [-99, 19], radius: 100 }))).toBe('GEOMETRIA_INVALIDA');
    expect(codigo(() => validarGeometriaGeocerca({ type: 'Point', coordinates: [-99, 19] }))).toBe('GEOMETRIA_INVALIDA');
    expect(codigo(() => validarGeometriaGeocerca([anillo]))).toBe('GEOMETRIA_INVALIDA');
  });
  it('anillo abierto, pocos puntos o fuera de rango', () => {
    expect(codigo(() => validarGeometriaGeocerca({ type: 'Polygon', coordinates: [anillo.slice(0, 3)] }))).toBe('GEOMETRIA_INVALIDA');
    expect(codigo(() => validarGeometriaGeocerca({ type: 'Polygon', coordinates: [[[-99, 19], [-99, 19], [-98, 19], [-99, 19]]] }))).toBe('GEOMETRIA_INVALIDA');
    expect(codigo(() => validarGeometriaGeocerca({ type: 'Polygon', coordinates: [[[-99, 19], [-98, 19], [-98, 20]]] }))).toBe('GEOMETRIA_INVALIDA');
    expect(codigo(() => validarGeometriaGeocerca({ type: 'Polygon', coordinates: [[[19, -99], [19, -98], [20, -98], [19, -99]]] }))).toBe('GEOMETRIA_INVALIDA');
  });
  it('máximo 200 vértices', () => {
    const muchos = Array.from({ length: 201 }, (_, i) => [-99 + Math.cos(i) / 100, 19 + Math.sin(i) / 100]);
    muchos.push(muchos[0]);
    expect(codigo(() => validarGeometriaGeocerca({ type: 'Polygon', coordinates: [muchos] }))).toBe('GEOMETRIA_INVALIDA');
  });
});

describe('permiso de geocercas', () => {
  it('solo 6, 7 y 9 necesitan el permiso del cliente', () => {
    expect([1, 2, 3, 4, 5, 8].some(requierePermisoGeocercas)).toBe(false);
    expect([6, 7, 9].every(requierePermisoGeocercas)).toBe(true);
  });
});
