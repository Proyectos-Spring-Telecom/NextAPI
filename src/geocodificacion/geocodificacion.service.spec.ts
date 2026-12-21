import { ServiceUnavailableException } from '@nestjs/common';
import {
  direccionCorta,
  GeocodificacionService,
  MAX_EN_COLA,
} from './geocodificacion.service';

const ZOCALO = {
  display_name: 'Plaza de la Constitución, Centro, Ciudad de México, 06060, México',
  address: {
    road: 'Plaza de la Constitución',
    neighbourhood: 'Centro',
    city: 'Ciudad de México',
    state: 'Ciudad de México',
    postcode: '06060',
  },
};
const original = global.fetch;
function conFetch(fn: jest.Mock) {
  global.fetch = fn as unknown as typeof fetch;
  return new GeocodificacionService({
    get: (k: string) => (k === 'GEOCODIFICACION_INTERVALO_MS' ? 0 : undefined),
  } as never);
}
const ok = (data: unknown) => ({ ok: true, json: async () => data });
afterEach(() => {
  global.fetch = original;
});

describe('GeocodificacionService', () => {
  it('dirección corta igual que sionAPI', () => {
    expect(direccionCorta(ZOCALO.address, ZOCALO.display_name)).toBe(
      'Plaza de la Constitución, Centro, Ciudad de México',
    );
    expect(direccionCorta(undefined, 'completa')).toBe('completa');
  });

  it('reversa y reporte de flota comparten caché: una sola consulta', async () => {
    const f = jest.fn(async () => ok(ZOCALO));
    const svc = conFetch(f);
    expect(await svc.reversa(19.43261, -99.13321)).toEqual({
      address: 'Plaza de la Constitución, Centro, Ciudad de México',
      full: ZOCALO.display_name,
    });
    expect(await svc.direccion(19.43264, -99.13318)).toBe(
      'Plaza de la Constitución, Centro, Ciudad de México, Ciudad de México, 06060, México',
    );
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('buscar regresa hasta el límite (máximo 5)', async () => {
    const f = jest.fn(async (url: string) => {
      const n = Number(new URL(url).searchParams.get('limit'));
      return ok(
        Array.from({ length: n }, (_, i) => ({
          lat: String(19 + i),
          lon: '-99',
          display_name: `r${i}`,
        })),
      );
    });
    const svc = conFetch(f);
    expect(await svc.buscar('x', 9)).toHaveLength(5);
    expect(await svc.buscar('y')).toHaveLength(1);
  });

  it('fila llena o Nominatim caído → 503 en los endpoints; null en el reporte', async () => {
    const svc = conFetch(jest.fn(() => new Promise(() => undefined)));
    for (let i = 0; i < MAX_EN_COLA; i++) void svc.direccion(i, i);
    await expect(svc.reversa(50, 50)).rejects.toBeInstanceOf(ServiceUnavailableException);
    const caido = conFetch(jest.fn(async () => ({ ok: false, status: 502 })));
    await expect(caido.reversa(1, 1)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(await caido.direccion(2, 2)).toBeNull();
  });
});
