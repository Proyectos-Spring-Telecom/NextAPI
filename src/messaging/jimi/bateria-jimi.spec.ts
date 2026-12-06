import { normalizarBateriaJimi } from './jimi-envelope.mapper';

describe('normalizarBateriaJimi (Concox: voltios en Bateria)', () => {
  it('voltaje del vehículo (12.4 V) pasa a alimentacion y la batería queda null', () => {
    expect(normalizarBateriaJimi(12.4, null)).toEqual({ bateria: null, alimentacion: 12.4 });
  });

  it('si ya viene alimentacion, no la pisa', () => {
    expect(normalizarBateriaJimi(12.4, 13.1)).toEqual({ bateria: null, alimentacion: 13.1 });
  });

  it('batería interna Li-ion: 3.4 V = 0 %, 3.8 V = 50 %, 4.2 V = 100 %, acotado', () => {
    expect(normalizarBateriaJimi(3.4, null).bateria).toBe(0);
    expect(normalizarBateriaJimi(3.8, null).bateria).toBe(50);
    expect(normalizarBateriaJimi(4.2, null).bateria).toBe(100);
    expect(normalizarBateriaJimi(4.4, null).bateria).toBe(100);
    expect(normalizarBateriaJimi(3.1, null).bateria).toBe(0);
  });

  it('sin dato o valor fuera de rango: null, nunca inventado', () => {
    expect(normalizarBateriaJimi(null, null)).toEqual({ bateria: null, alimentacion: null });
    expect(normalizarBateriaJimi(0, null)).toEqual({ bateria: null, alimentacion: null });
    expect(normalizarBateriaJimi(75, 12)).toEqual({ bateria: null, alimentacion: 12 });
  });
});
