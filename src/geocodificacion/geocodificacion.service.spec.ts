import axios from 'axios';
import { ServiceUnavailableException } from '@nestjs/common';
import {
  direccionCorta,
  GeocodificacionService,
  MAX_EN_COLA,
} from './geocodificacion.service';

function servicio(get: jest.Mock) {
  jest.spyOn(axios, 'create').mockReturnValue({ get } as never);
  const config = {
    get: (k: string) => (k === 'NOMINATIM_MIN_INTERVAL_MS' ? 0 : undefined),
  };
  return new GeocodificacionService(config as never);
}

const ZOCALO = {
  display_name: 'Plaza de la Constitución, Centro, Ciudad de México, 06060, México',
  address: {
    road: 'Plaza de la Constitución',
    neighbourhood: 'Centro',
    city: 'Ciudad de México',
  },
};

afterEach(() => jest.restoreAllMocks());

describe('GeocodificacionService', () => {
  it('dirección corta igual que sionAPI', () => {
    expect(direccionCorta(ZOCALO.address, ZOCALO.display_name)).toBe(
      'Plaza de la Constitución, Centro, Ciudad de México',
    );
    expect(direccionCorta(undefined, 'completa')).toBe('completa');
  });

  it('reversa usa la caché por coordenada redondeada', async () => {
    const get = jest.fn(async () => ({ data: ZOCALO }));
    const svc = servicio(get);
    const a = await svc.reversa(19.43261, -99.13321);
    const b = await svc.reversa(19.43264, -99.13318);
    expect(a).toEqual({
      address: 'Plaza de la Constitución, Centro, Ciudad de México',
      full: ZOCALO.display_name,
    });
    expect(b).toBe(a);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('buscar regresa hasta el límite (máximo 5)', async () => {
    const get = jest.fn(async (_url: string, opts: { params: { limit: number } }) => ({
      data: Array.from({ length: opts.params.limit }, (_, i) => ({
        lat: String(19 + i),
        lon: '-99',
        display_name: `r${i}`,
      })),
    }));
    const svc = servicio(get);
    expect(await svc.buscar('x', 9)).toHaveLength(5);
    expect(await svc.buscar('y')).toHaveLength(1);
  });

  it('fila llena o Nominatim caído → 503', async () => {
    const svc = servicio(jest.fn(() => new Promise(() => undefined)));
    for (let i = 0; i < MAX_EN_COLA; i++) void svc.reversa(i, i).catch(() => undefined);
    await expect(svc.reversa(50, 50)).rejects.toBeInstanceOf(ServiceUnavailableException);
    const caido = servicio(
      jest.fn(async () => {
        throw new Error('timeout');
      }),
    );
    await expect(caido.reversa(1, 1)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
