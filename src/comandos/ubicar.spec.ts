import { protocoloUbicar } from './ubicar';

describe('protocoloUbicar', () => {
  it('por tipo y marca', () => {
    expect(protocoloUbicar({ idTipoDispositivo: 5 })).toBe('jt808');
    expect(protocoloUbicar({ idTipoDispositivo: 3, marca: 'Suntech', modelo: 'ST4315' })).toBe('suntech');
    expect(protocoloUbicar({ idTipoDispositivo: 7, marca: 'i365-tech', modelo: 'FA100S' })).toBe('fa100s');
    expect(protocoloUbicar({ idTipoDispositivo: 4, marca: 'OPPO', modelo: 'A5' })).toBe('phone');
    expect(protocoloUbicar({ idTipoDispositivo: 3, marca: 'DCT', modelo: 'Syrus' })).toBe('legado');
  });
  it('sin socket que lo sepa pedir: null', () => {
    expect(protocoloUbicar({ idTipoDispositivo: 3, marca: 'Star911', modelo: 'Stepp' })).toBeNull();
    expect(protocoloUbicar({ idTipoDispositivo: 4, marca: 'Star911', modelo: 'App' })).toBeNull();
    expect(protocoloUbicar({ idTipoDispositivo: 3, marca: 'Volkswagen', modelo: 'Amarok Pick Up' })).toBeNull();
    expect(protocoloUbicar({ idTipoDispositivo: 7, modelo: 'S18' })).toBeNull();
    expect(protocoloUbicar({})).toBeNull();
  });
});
