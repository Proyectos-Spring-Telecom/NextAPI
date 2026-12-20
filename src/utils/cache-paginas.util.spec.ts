import { CachePaginas, claveConsulta } from './cache-paginas.util';

describe('CachePaginas', () => {
  let t = 0;
  const nueva = (o: Partial<{ vigenciaMs: number; maxEntradas: number; maxRenglones: number }> = {}) =>
    new CachePaginas<string>({ vigenciaMs: 1000, maxEntradas: 3, maxRenglones: 100, ...o }, () => t);
  beforeEach(() => (t = 0));

  it('reusa dentro de la vigencia y olvida después', () => {
    const c = nueva();
    c.guardar('a', 'A', 10);
    t = 999;
    expect(c.obtener('a')).toBe('A');
    t = 1000;
    expect(c.obtener('a')).toBeUndefined();
  });

  it('saca la más vieja al pasar de entradas o renglones', () => {
    const c = nueva();
    c.guardar('a', 'A', 10);
    c.guardar('b', 'B', 10);
    c.guardar('c', 'C', 10);
    c.guardar('d', 'D', 10);
    expect(c.obtener('a')).toBeUndefined();
    expect(c.tamano).toBe(3);
    c.guardar('e', 'E', 85);
    expect([c.obtener('b'), c.obtener('c'), c.obtener('d'), c.obtener('e')]).toEqual([undefined, undefined, 'D', 'E']);
  });

  it('no guarda una consulta más grande que el tope', () => {
    const c = nueva();
    c.guardar('a', 'A', 10);
    c.guardar('g', 'G', 101);
    expect(c.obtener('g')).toBeUndefined();
    expect(c.obtener('a')).toBe('A');
  });

  it('guardar de nuevo reemplaza y renueva', () => {
    const c = nueva();
    c.guardar('a', 'A', 10);
    t = 900;
    c.guardar('a', 'A2', 10);
    t = 1500;
    expect(c.obtener('a')).toBe('A2');
  });

  it('clave estable sin importar el orden', () => {
    expect(claveConsulta({ b: 1, a: { y: 2, x: [1, 2] } })).toBe(claveConsulta({ a: { x: [1, 2], y: 2 }, b: 1 }));
    expect(claveConsulta({ a: [1, 2] })).not.toBe(claveConsulta({ a: [2, 1] }));
  });
});
