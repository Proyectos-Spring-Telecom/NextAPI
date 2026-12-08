import { DOS_FACTOR_INACTIVO, estadoDosFactor, puedeVerDosFactor } from './usuarios-dos-factor';

describe('usuarios-dos-factor', () => {
  it('solo SA, Dev y Admin ven el doble factor', () => {
    for (const r of [1, 2, 3, '1']) expect(puedeVerDosFactor(r)).toBe(true);
    for (const r of [4, 5, 6, 7, 8, 9, null, undefined]) expect(puedeVerDosFactor(r)).toBe(false);
  });

  it('activo con su fecha', () => {
    const f = new Date('2026-12-05T18:20:00.000Z');
    expect(estadoDosFactor({ activo: 1, fechaActivacion: f })).toEqual({ activo: true, fechaActivacion: f });
    expect(estadoDosFactor({ activo: '1', fechaActivacion: null })).toEqual({ activo: true, fechaActivacion: null });
  });

  it('sin fila o con Activo = 0 queda inactivo', () => {
    expect(estadoDosFactor(undefined)).toEqual(DOS_FACTOR_INACTIVO);
    expect(estadoDosFactor(null)).toEqual(DOS_FACTOR_INACTIVO);
    expect(estadoDosFactor({ activo: 0, fechaActivacion: new Date() })).toEqual(DOS_FACTOR_INACTIVO);
  });

  it('no deja pasar el secreto ni los códigos', () => {
    const r = estadoDosFactor({ activo: 1, fechaActivacion: null, secretoCifrado: 'x', codigosRespaldo: '[]', fallos: 3 } as never);
    expect(Object.keys(r).sort()).toEqual(['activo', 'fechaActivacion']);
  });
});
