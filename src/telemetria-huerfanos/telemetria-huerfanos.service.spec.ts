import { DataSource, Repository } from 'typeorm';
import { TelemetryHuerfanos } from 'src/entities/TelemetryHuerfanos';
import { TelemetriaHuerfanosService } from './telemetria-huerfanos.service';

describe('TelemetriaHuerfanosService.registrar', () => {
  const crear = (query: jest.Mock) =>
    new TelemetriaHuerfanosService(
      { query } as unknown as DataSource,
      {} as Repository<TelemetryHuerfanos>,
    );

  it('fila nueva (affectedRows=1) → nuevo', async () => {
    const query = jest.fn().mockResolvedValue({ affectedRows: 1 });
    const r = await crear(query).registrar({
      protocol: 'jimi',
      deviceId: ' 2300007797 ',
      motivo: 'no_registrado',
      routingKey: 'jimi.position',
      lat: 19.4,
      lng: -99.1,
    });
    expect(r).toEqual({ nuevo: true });
    expect(query.mock.calls[0][1]).toEqual([
      'jimi',
      '2300007797',
      'no_registrado',
      'jimi.position',
      19.4,
      -99.1,
    ]);
  });

  it('repetido (affectedRows=2) → no nuevo; lat/lng inválidos → null', async () => {
    const query = jest.fn().mockResolvedValue({ affectedRows: 2 });
    const r = await crear(query).registrar({
      protocol: 'jt808',
      deviceId: 'AE123',
      motivo: 'sin_imei',
      lat: undefined,
      lng: Number.NaN,
    });
    expect(r).toEqual({ nuevo: false });
    expect(query.mock.calls[0][1].slice(3)).toEqual([null, null, null]);
  });

  it('un error de base no frena la cola', async () => {
    const query = jest.fn().mockRejectedValue(new Error('ER_NO_SUCH_TABLE'));
    await expect(
      crear(query).registrar({ protocol: 'axpro', deviceId: '1234', motivo: 'no_registrado' }),
    ).resolves.toEqual({ nuevo: false });
  });

  it('sin deviceId no escribe', async () => {
    const query = jest.fn();
    await crear(query).registrar({ protocol: 'axpro', deviceId: '  ', motivo: 'no_registrado' });
    expect(query).not.toHaveBeenCalled();
  });

  it('equipo sin alta con su mensaje → lo guarda en espera para el alta', async () => {
    const query = jest.fn().mockResolvedValue({ affectedRows: 1 });
    const envelope = { eventId: 'ev-1', protocol: 'fa100s', kind: 'position', payload: { Lat: 18.9 } };
    await crear(query).registrar({
      protocol: 'fa100s',
      deviceId: '868017036944515',
      motivo: 'no_registrado',
      routingKey: 'fa100s.position',
      envelope,
    });
    expect(query).toHaveBeenCalledTimes(2);
    expect(String(query.mock.calls[1][0])).toContain('INSERT IGNORE INTO TelemetryPendiente');
    expect(query.mock.calls[1][1]).toEqual([
      'fa100s',
      '868017036944515',
      'ev-1',
      'fa100s.position',
      JSON.stringify(envelope),
    ]);
  });

  it('no guarda en espera: sin IMEI, paneles o mensaje sin eventId', async () => {
    const query = jest.fn().mockResolvedValue({ affectedRows: 1 });
    const svc = crear(query);
    await svc.registrar({ protocol: 'jimi', deviceId: '1', motivo: 'sin_imei', envelope: { eventId: 'a' } });
    await svc.registrar({ protocol: 'axpro', deviceId: '2', motivo: 'no_registrado', envelope: { eventId: 'b' } });
    await svc.registrar({ protocol: 'jimi', deviceId: '3', motivo: 'no_registrado', envelope: {} });
    expect(query).toHaveBeenCalledTimes(3);
  });

  it('si falla el guardado en espera, el equipo sí queda contado', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce({ affectedRows: 1 })
      .mockRejectedValueOnce(new Error('ER_NO_SUCH_TABLE'));
    await expect(
      crear(query).registrar({
        protocol: 'legado',
        deviceId: '359339075801411',
        motivo: 'no_registrado',
        envelope: { eventId: 'x' },
      }),
    ).resolves.toEqual({ nuevo: true });
  });
});
