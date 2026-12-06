import { ComandosAcksConsumer } from './comandos-acks.consumer';

function armar(comando: Record<string, unknown>) {
  const query = jest.fn().mockResolvedValue({});
  const comandosRepo = {
    findOne: jest.fn().mockResolvedValue(comando),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    query,
    manager: { findOne: jest.fn().mockResolvedValue(null) },
  };
  const dispositivosRepo = { findOne: jest.fn().mockResolvedValue({ id: 1000199, imei: '2300000858', numeroSerie: null }) };
  const consumer = new ComandosAcksConsumer(comandosRepo as never, dispositivosRepo as never);
  return { consumer, query, comandosRepo };
}

const ack = (estado: string, resultado?: Record<string, unknown>) => ({
  kind: 'command_ack',
  idComando: 41,
  deviceId: '2300000858',
  estado,
  at: '2026-12-03T20:29:38.000Z',
  ...(resultado ? { resultado } : {}),
});

describe('ComandosAcksConsumer: paro de motor', () => {
  const paro = { id: 41, idDispositivo: 1000199, protocolo: 'suntech', tipo: 'PARO', contenido: 'PARO,1', estatus: 'enviado' };

  it('al confirmar, el estado del paro cambia sin esperar la siguiente posición', async () => {
    const t = armar(paro);
    expect(await t.consumer.aplicar(ack('confirmado', { paro: true, salida1: true }))).toBe('aplicado');
    const [sql, params] = t.query.mock.calls[0];
    expect(sql).toContain('INSERT INTO ParoMotorEstado');
    expect(params.slice(0, 2)).toEqual(['2300000858', 1]);
  });

  it('sin salida reportada usa la orden; enviado o fallido no tocan el estado', async () => {
    const t = armar(paro);
    await t.consumer.aplicar(ack('confirmado', { paro: false, salida1: null }));
    expect(t.query.mock.calls[0][1].slice(0, 2)).toEqual(['2300000858', 0]);

    const u = armar(paro);
    await u.consumer.aplicar(ack('fallido', { paro: true }));
    expect(u.query).not.toHaveBeenCalled();
  });

  it('un error al guardar el estado no tumba el ack', async () => {
    const t = armar(paro);
    t.query.mockRejectedValueOnce(new Error('falta la tabla'));
    expect(await t.consumer.aplicar(ack('confirmado', { paro: true, salida1: true }))).toBe('aplicado');
  });
});

describe('ComandosAcksConsumer: aviso de que el paro no llega', () => {
  const paro = { id: 41, idDispositivo: 1000199, protocolo: 'suntech', tipo: 'PARO', contenido: 'PARO,1', estatus: 'recibido' };

  it('SIN_CONEXION guarda el detalle sin cambiar el estatus y avisa a operación', async () => {
    const t = armar(paro);
    const gateway = { emitPorRoles: jest.fn(), emitComando: jest.fn() };
    const consumer = new ComandosAcksConsumer(t.comandosRepo as never, { findOne: jest.fn().mockResolvedValue({ id: 1000199, imei: '2300000858' }) } as never, gateway as never);
    expect(await consumer.aplicar({ ...ack('recibido'), detalle: 'SIN_CONEXION' })).toBe('aplicado');
    expect(t.comandosRepo.update).toHaveBeenCalledWith(expect.objectContaining({ id: 41 }), { detalle: 'SIN_CONEXION' });
    expect(gateway.emitPorRoles).toHaveBeenCalledWith('paro:sin-llegar', expect.objectContaining({ idComando: 41, aviso: 'SIN_CONEXION' }), [1, 2, 3, 4, 5]);
  });

  it('al confirmar se borra el aviso', async () => {
    const t = armar({ ...paro, estatus: 'enviado', detalle: 'SIN_RESPUESTA' });
    await t.consumer.aplicar(ack('confirmado', { paro: true }));
    expect(t.comandosRepo.update).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ estatus: 'confirmado', detalle: null }));
  });
});
