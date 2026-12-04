import { noStoreMiddleware } from './no-store.middleware';

function correr(path: string) {
  const headers: Record<string, string> = {};
  const res = { setHeader: (k: string, v: string) => (headers[k] = v) };
  const next = jest.fn();
  noStoreMiddleware({ path } as never, res as never, next);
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
});
