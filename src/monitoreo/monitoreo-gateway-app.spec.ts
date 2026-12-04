import { MonitoreoGateway } from './monitoreo.gateway';

describe('MonitoreoGateway: salas de NextApp', () => {
  it('la web recibe la fecha como siempre y la app con su zona, solo si hay app escuchando', () => {
    const emitidos: Array<[string, string, unknown]> = [];
    const rooms = new Map<string, Set<string>>([['app:instalacion:7', new Set(['s1'])]]);
    const server = {
      adapter: { rooms },
      to: (sala: string) => ({ emit: (ev: string, p: unknown) => emitidos.push([sala, ev, p]) }),
    };
    const g = new MonitoreoGateway({} as never, {} as never, {} as never);
    (g as unknown as { server: unknown }).server = server;
    g.emitActualizacion(7, { idInstalacion: 7, fechaHora: '2026-12-04T15:26:02.000Z' } as never);
    expect(emitidos).toEqual([
      ['instalacion:7', 'monitoreo:actualizacion', { idInstalacion: 7, fechaHora: '2026-12-04T15:26:02.000Z' }],
      ['app:instalacion:7', 'monitoreo:actualizacion', { idInstalacion: 7, fechaHora: '2026-12-04T15:26:02.000-06:00' }],
    ]);
    emitidos.length = 0;
    g.emitActualizacion(8, { idInstalacion: 8 } as never);
    expect(emitidos.map((e) => e[0])).toEqual(['instalacion:8']);
    emitidos.length = 0;
    g.emitConsolaActualizacion(7, { idInstalacion: 7 } as never);
    expect(emitidos.map((e) => e[0])).toEqual(['instalacion:7']);
  });
});
