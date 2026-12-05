import { MonitoreoGateway, origenMedia } from './monitoreo.gateway';
import { nombreEventoDe } from './monitoreo.mapper';

describe('nombreEventoDe', () => {
  it('nombre del catálogo, "Evento N" si no está y null sin id', () => {
    expect(typeof nombreEventoDe(1)).toBe('string');
    expect(nombreEventoDe(9999)).toBe('Evento 9999');
    expect(nombreEventoDe(null)).toBeNull();
  });
});

describe('monitoreo:media', () => {
  it('origen: alarma con estado de alerta, otra en lo demás', () => {
    expect(origenMedia(2)).toBe('alarma');
    expect(origenMedia(10)).toBe('alarma');
    expect(origenMedia(0)).toBe('otra');
    expect(origenMedia(null)).toBe('otra');
    expect(origenMedia(0, 'manual')).toBe('solicitud');
    expect(origenMedia(0, 'scheduled')).toBe('politica');
    expect(origenMedia(0, 'panic')).toBe('alarma');
  });

  it('emite a la sala de la instalación con URLs y fecha; sin media no emite', async () => {
    const emitidos: Array<[string, string, unknown]> = [];
    const servicio = {
      mediaDePosicion: jest.fn().mockResolvedValueOnce({
        idPosicion: 55, fechaHora: new Date('2026-12-04T15:00:00.000Z'), estado: 2, idEvento: 1,
        fotos: [{ canal: 2, url: 'https://springtelecom.mx/trackcam/data/a.jpg' }], videos: [],
      }).mockResolvedValueOnce(null),
      obtenerPorImei: jest.fn().mockResolvedValue({ idInstalacion: 7 }),
    };
    const g = new MonitoreoGateway({} as never, servicio as never, {} as never);
    (g as unknown as { server: unknown }).server = {
      adapter: { rooms: new Map() },
      to: (sala: string) => ({ emit: (ev: string, p: unknown) => emitidos.push([sala, ev, p]) }),
    };
    await g.notificarMedia('123', 55);
    expect(emitidos).toEqual([[
      'instalacion:7', 'monitoreo:media',
      expect.objectContaining({ idInstalacion: 7, idPosicion: 55, origen: 'alarma', fotos: [{ canal: 2, url: 'https://springtelecom.mx/trackcam/data/a.jpg' }], fechaHora: '2026-12-04T15:00:00.000Z' }),
    ]]);
    emitidos.length = 0;
    await g.notificarMedia('123', 56);
    expect(emitidos).toEqual([]);
  });
});
