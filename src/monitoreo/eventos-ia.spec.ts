import { clasificarEventoIa, IDS_EVENTOS_IA } from './eventos-ia.util';
import { nombreEventoDe } from './monitoreo.mapper';

describe('eventos de IA', () => {
  it('clasifica conductor, entorno, conducción y técnicos', () => {
    expect(clasificarEventoIa(21)).toEqual({ categoria: 'conductor', nivel: 'aviso' });
    expect(clasificarEventoIa(20)).toEqual({ categoria: 'conductor', nivel: 'urgente' });
    expect(clasificarEventoIa(12)).toEqual({ categoria: 'entorno', nivel: 'aviso' });
    expect(clasificarEventoIa(52)).toEqual({ categoria: 'conduccion', nivel: 'aviso' });
    expect(clasificarEventoIa(27)).toEqual({ categoria: 'tecnico', nivel: 'tecnico' });
  });

  it('posiciones normales, ignición y cámara no son IA', () => {
    for (const id of [0, 1, 2, 9, 10, 35, null]) expect(clasificarEventoIa(id as number)).toBeNull();
  });

  it('todo evento de IA tiene nombre de catálogo', () => {
    for (const id of IDS_EVENTOS_IA) expect(nombreEventoDe(id)).not.toBe(`Evento ${id}`);
  });
});
