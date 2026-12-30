import { PosicionIngestService } from './posicion-ingest.service';

jest.mock('src/monitoreo/monitoreo.gateway', () => ({ MonitoreoGateway: class {} }));
jest.mock('src/incidentes/auto/incidentes-auto.service', () => ({ IncidentesAutoService: class {} }));

/** Llega una posición con la unidad ya en `previo` (UltimaPosicion). */
async function registra(
  protocol: string, estado: number, idEvento: number,
  previo: { estado: number; idEvento: number },
  extra: { idInstalacion?: number | null; historico?: boolean } = {},
): Promise<boolean> {
  const qb: Record<string, unknown> = { getRawOne: () => Promise.resolve(previo) };
  for (const m of ['select', 'addSelect', 'where']) qb[m] = () => qb;
  const manager = {
    insert: jest.fn(() => Promise.resolve({ identifiers: [{ id: 9 }] })),
    update: jest.fn(() => Promise.resolve({})),
    query: jest.fn(() => Promise.resolve([])),
    createQueryBuilder: () => qb,
  };
  const registrarDesdePosicion = jest.fn(() => Promise.resolve());
  const service = new PosicionIngestService(
    { transaction: (cb: (m: unknown) => unknown) => cb(manager) } as never,
    { notificarImei: jest.fn() } as never,
    { registrarDesdePosicion } as never,
    { evaluar: jest.fn() } as never,
    { evaluar: jest.fn() } as never,
  );
  const interno = service as unknown as Record<string, unknown>;
  interno.aplicarGeocercaSiCorresponde = () => Promise.resolve();
  interno.instalacionActiva = () => Promise.resolve(false);
  await service.ingestPosition({
    eventId: 'a'.repeat(64), protocol, kind: 'position', deviceId: '1', routingKey: 'x', imei: '1',
    idInstalacion: 7, ...extra,
    posicion: { estado, idEvento, fechaHora: new Date('2026-12-21T20:10:49Z'), lat: 19, lng: -99, velocidad: 0 },
  } as never);
  if (registrarDesdePosicion.mock.calls.length) {
    expect(registrarDesdePosicion).toHaveBeenCalledWith(9, '1', estado, idEvento, protocol);
  }
  return registrarDesdePosicion.mock.calls.length > 0;
}

describe('PosicionIngestService: SOS con la unidad ya en 2/5', () => {
  const enSos = { estado: 2, idEvento: 5 };

  it.each(['suntech', 'legado', 'jimi', 'fa100s'])('%s: cada SOS se registra', async (p) => {
    await expect(registra(p, 2, 5, enSos)).resolves.toBe(true);
  });

  it('TrackCam: el pánico retenido no se registra en cada posición', async () => {
    await expect(registra('jt808', 2, 5, enSos)).resolves.toBe(false);
    await expect(registra('jt808', 2, 5, { estado: 1, idEvento: 9 })).resolves.toBe(true);
  });

  it('antena y caída siguen la regla por cambio de estado', async () => {
    await expect(registra('suntech', 3, 40, { estado: 3, idEvento: 40 })).resolves.toBe(false);
    await expect(registra('fa100s', 2, 35, { estado: 2, idEvento: 35 })).resolves.toBe(false);
  });

  it('sin instalación activa o reprocesado no registra', async () => {
    await expect(registra('suntech', 2, 5, enSos, { idInstalacion: null })).resolves.toBe(false);
    await expect(registra('suntech', 2, 5, enSos, { historico: true })).resolves.toBe(false);
  });
});
