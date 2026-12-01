import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { DeviceLookupService, DeviceNotFoundByImeiError } from '../shared/device-lookup.service';
import { TelemetriaPendienteScheduler } from './telemetria-pendiente.scheduler';

type Filas = Array<{ id: number; routingKey: string; envelope: string }>;

/** Base falsa: TelemetryPendiente en memoria. */
function armar(opts: {
  equipos: Array<{ protocol: string; deviceId: string; n: number }>;
  filas: Record<string, Filas>;
  conAlta: string[];
  fa100s?: jest.Mock;
}) {
  const borradas: number[] = [];
  const huerfanosBorrados: string[] = [];
  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.startsWith('DELETE FROM TelemetryPendiente WHERE Recibido')) return { affectedRows: 0 };
    if (sql.startsWith('SELECT Protocol')) return opts.equipos;
    if (sql.startsWith('DELETE FROM TelemetryPendiente WHERE Id')) {
      borradas.push(Number(params[0]));
      return { affectedRows: 1 };
    }
    if (sql.startsWith('SELECT Id')) {
      const key = `${params[0]}|${params[1]}`;
      const pendientes = (opts.filas[key] ?? []).filter((f) => !borradas.includes(f.id));
      return pendientes.slice(0, 200);
    }
    if (sql.startsWith('DELETE FROM TelemetryHuerfanos')) {
      huerfanosBorrados.push(`${params[0]}|${params[1]}`);
      return { affectedRows: 1 };
    }
    throw new Error(`SQL inesperado: ${sql}`);
  });
  const deviceLookup = {
    resolveByImei: jest.fn(async (imei: string) => {
      if (!opts.conAlta.includes(imei)) throw new DeviceNotFoundByImeiError(imei);
      return { imei, idCliente: 1, idTipoDispositivo: 7, idInstalacion: 10, estatus: 1 };
    }),
  };
  const fa100s = opts.fa100s ?? jest.fn().mockResolvedValue({ posicionId: 1 });
  const suntech = jest.fn().mockResolvedValue({ posicionId: 2 });
  const scheduler = new TelemetriaPendienteScheduler(
    { query } as unknown as DataSource,
    { get: () => undefined } as unknown as ConfigService,
    deviceLookup as unknown as DeviceLookupService,
    { handleEnvelope: fa100s } as never,
    { handleEnvelope: jest.fn() } as never,
    { handleEnvelope: jest.fn() } as never,
    { handleEnvelope: suntech } as never,
  );
  return { scheduler, query, borradas, huerfanosBorrados, fa100s, suntech };
}

const fila = (id: number, eventId: string, rk = 'fa100s.position') => ({
  id,
  routingKey: rk,
  envelope: JSON.stringify({ eventId, kind: 'position', payload: {} }),
});

describe('TelemetriaPendienteScheduler', () => {
  it('equipo ya dado de alta: pasa sus mensajes como históricos, en orden, y los borra', async () => {
    const t = armar({
      equipos: [{ protocol: 'fa100s', deviceId: '868017036944515', n: 2 }],
      filas: { 'fa100s|868017036944515': [fila(1, 'a'), fila(2, 'b')] },
      conAlta: ['868017036944515'],
    });
    await t.scheduler.tick();
    expect(t.fa100s.mock.calls.map((c) => c[0].eventId)).toEqual(['a', 'b']);
    expect(t.fa100s.mock.calls[0][1]).toBe('fa100s.position');
    expect(t.fa100s.mock.calls[0][2]).toEqual({ historico: true });
    expect(t.borradas).toEqual([1, 2]);
    expect(t.huerfanosBorrados).toEqual(['fa100s|868017036944515']);
  });

  it('equipo todavía sin alta: no toca sus mensajes', async () => {
    const t = armar({
      equipos: [{ protocol: 'fa100s', deviceId: '111', n: 1 }],
      filas: { 'fa100s|111': [fila(1, 'a')] },
      conAlta: [],
    });
    await t.scheduler.tick();
    expect(t.fa100s).not.toHaveBeenCalled();
    expect(t.borradas).toEqual([]);
    expect(t.huerfanosBorrados).toEqual([]);
  });

  it('legado se reprocesa con el ingest de Suntech', async () => {
    const t = armar({
      equipos: [{ protocol: 'legado', deviceId: '359339075801411', n: 1 }],
      filas: { 'legado|359339075801411': [fila(5, 'h', 'legado.position')] },
      conAlta: ['359339075801411'],
    });
    await t.scheduler.tick();
    expect(t.suntech).toHaveBeenCalledTimes(1);
    expect(t.borradas).toEqual([5]);
  });

  it('un mensaje que falla se descarta sin frenar a los demás', async () => {
    const fa100s = jest
      .fn()
      .mockRejectedValueOnce(new Error('payload inválido'))
      .mockResolvedValueOnce({ posicionId: 9 });
    const t = armar({
      equipos: [{ protocol: 'fa100s', deviceId: '868', n: 2 }],
      filas: { 'fa100s|868': [fila(1, 'a'), fila(2, 'b')] },
      conAlta: ['868'],
      fa100s,
    });
    await t.scheduler.tick();
    expect(fa100s).toHaveBeenCalledTimes(2);
    expect(t.borradas).toEqual([1, 2]);
  });

  it('si el equipo se da de baja a media pasada, lo que falta se queda en espera', async () => {
    const fa100s = jest
      .fn()
      .mockResolvedValueOnce({ posicionId: 1 })
      .mockRejectedValueOnce(new DeviceNotFoundByImeiError('868'));
    const t = armar({
      equipos: [{ protocol: 'fa100s', deviceId: '868', n: 3 }],
      filas: { 'fa100s|868': [fila(1, 'a'), fila(2, 'b'), fila(3, 'c')] },
      conAlta: ['868'],
      fa100s,
    });
    await t.scheduler.tick();
    expect(t.borradas).toEqual([1]);
    expect(t.huerfanosBorrados).toEqual([]);
  });

  it('borra lo que lleva más de 15 días en espera', async () => {
    const t = armar({ equipos: [], filas: {}, conAlta: [] });
    await t.scheduler.tick();
    expect(t.query.mock.calls[0]).toEqual([
      'DELETE FROM TelemetryPendiente WHERE Recibido < NOW() - INTERVAL ? DAY',
      [15],
    ]);
  });
});
