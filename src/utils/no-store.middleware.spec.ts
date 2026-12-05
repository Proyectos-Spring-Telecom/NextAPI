import { noStoreMiddleware, sinCacheBuster } from './no-store.middleware';

function correr(path: string) {
  const headers: Record<string, string> = {};
  const res = { setHeader: (k: string, v: string) => (headers[k] = v) };
  const next = jest.fn();
  noStoreMiddleware({ path, url: path } as never, res as never, next);
  return { headers, next };
}

describe('noStoreMiddleware', () => {
  it('rutas de la API: no-store (los datos dependen del usuario)', () => {
    const { headers, next } = correr('/api/monitoreo/list');
    expect(headers['Cache-Control']).toBe('no-store');
    expect(next).toHaveBeenCalled();
  });

  it('Swagger y lo demás: sin tocar', () => {
    const { headers, next } = correr('/docs');
    expect(headers['Cache-Control']).toBeUndefined();
    expect(next).toHaveBeenCalled();
  });

  it('quita el cache-buster ?_= de la URL (los DTO estrictos lo rechazaban con 400) y deja lo demás', () => {
    expect(sinCacheBuster('/api/monitoreo/1/historico?fechaInicio=2026-12-04%2000:00:00&_=1796433652285000')).toBe(
      '/api/monitoreo/1/historico?fechaInicio=2026-12-04+00%3A00%3A00',
    );
    expect(sinCacheBuster('/api/login/me?_=1')).toBe('/api/login/me');
    expect(sinCacheBuster('/api/monitoreo/list')).toBe('/api/monitoreo/list');
    expect(sinCacheBuster('/api/x?a=1')).toBe('/api/x?a=1');
  });
});
