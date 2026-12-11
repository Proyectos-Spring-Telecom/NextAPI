jest.mock('src/messaging/core/rabbitmq.connection.service', () => ({ RabbitMqConnectionService: class {} }));
jest.mock('src/monitoreo/monitoreo.gateway', () => ({ MonitoreoGateway: class {} }));
import { avisaAMonitoreo, soloMonitoreo } from './notificaciones-app.util';
import { NotificacionesAppService } from './notificaciones-app.service';
import { alertaIaNotificable, kindDeProducto, transicionesNotificables } from './notificaciones-app.util';
import { clasificarEventoIa } from '../monitoreo/eventos-ia.util';

describe('transicionesNotificables', () => {
  const t = (a: [number | null, number | null], b: [number | null, number | null]) =>
    transicionesNotificables({ estado: a[0], ignicion: a[1] }, { estado: b[0], ignicion: b[1] });

  it('encendido y apagado solo por cambio; null no es cambio', () => {
    expect(t([0, 0], [1, 1])).toEqual(['ignicion.on']);
    expect(t([1, 1], [0, 0])).toEqual(['ignicion.off']);
    expect(t([1, 1], [1, 1])).toEqual([]);
    expect(t([1, null], [1, 1])).toEqual([]);
    expect(t([1, 1], [1, null])).toEqual([]);
  });

  it('detenido sube de nivel 30 → 60 → 90; al bajar (se movió y volvió a parar) no repite', () => {
    expect(t([0, 0], [4, 0])).toEqual(['detenido.30']);
    expect(t([4, 0], [5, 0])).toEqual(['detenido.60']);
    expect(t([5, 0], [6, 0])).toEqual(['detenido.90']);
    expect(t([6, 0], [4, 0])).toEqual([]);
  });

  it('exceso de velocidad solo al entrar a 7', () => {
    expect(t([1, 1], [7, 1])).toEqual(['exceso.velocidad']);
    expect(t([7, 1], [7, 1])).toEqual([]);
  });

  it('2 y 8 no salen de aquí (los avisan el incidente y la geocerca)', () => {
    expect(t([1, 1], [2, 1])).toEqual([]);
    expect(t([1, 1], [8, 1])).toEqual([]);
  });

  it('sin posición previa (primera del equipo) no avisa', () => {
    expect(transicionesNotificables(null, { estado: 4, ignicion: 1 })).toEqual([]);
  });

  it('kind por tipo de producto (el inmueble entra por alarma.panel)', () => {
    expect([1, 2, 4, 3, 9].map(kindDeProducto)).toEqual(['vehiculo', 'activo', 'persona', 'inmueble', null]);
  });
});

describe('alertaIaNotificable', () => {
  it('avisa las urgentes y las de aviso', () => {
    expect(alertaIaNotificable(clasificarEventoIa(20))).toEqual({ categoria: 'conductor', nivel: 'urgente' });
    expect(alertaIaNotificable(clasificarEventoIa(21))?.nivel).toBe('aviso');
    expect(alertaIaNotificable(clasificarEventoIa(12))?.categoria).toBe('entorno');
  });
  it('no avisa las informativas ni las técnicas', () => {
    expect(alertaIaNotificable(clasificarEventoIa(28))).toBeNull();
    expect(alertaIaNotificable(clasificarEventoIa(27))).toBeNull();
    expect(alertaIaNotificable(clasificarEventoIa(31))).toBeNull();
  });
  it('un evento que no es de IA no avisa', () => {
    expect(alertaIaNotificable(clasificarEventoIa(1))).toBeNull();
    expect(alertaIaNotificable(clasificarEventoIa(null))).toBeNull();
  });
});

describe('NotificacionesAppService.publicar', () => {
  function armar(opts: { activo?: boolean; ctx?: Record<string, unknown> | null; usuarios?: number[]; padres?: Record<number, number | null> }) {
    const publicadas: Array<[string, Record<string, unknown>]> = [];
    const query = jest.fn(async (sql: string, params: unknown[]) => {
      if (sql.includes('FROM Instalaciones i')) return opts.ctx ? [opts.ctx] : [];
      if (sql.includes('FROM Clientes')) return [{ idPadre: opts.padres?.[Number(params[0])] ?? null }];
      if (sql.includes('FROM Usuarios u')) return (opts.usuarios ?? []).map((id) => ({ id }));
      throw new Error(sql);
    });
    const rabbit = { publicarNotificacion: (rk: string, body: Record<string, unknown>) => (publicadas.push([rk, body]), true) };
    const socketEmitidos: Array<[readonly number[], Record<string, unknown>]> = [];
    const gateway = { emitNotificacion: (r: readonly number[], e: Record<string, unknown>) => socketEmitidos.push([r, e]) };
    const svc = new NotificacionesAppService(
      { query } as never,
      { get: (k: string) => (k === 'NOTIFICACIONES_APP_ENABLED' ? String(opts.activo ?? true) : undefined) } as never,
      { get: (tipo: { name?: string }) => (tipo?.name === 'MonitoreoGateway' ? gateway : rabbit) } as never,
    );
    return { svc, query, publicadas, socketEmitidos };
  }
  const ctx = { idInstalacion: 1000192, idProducto: 1000177, idCliente: 33, idTipoProducto: 1, codigo: 'AVL', label: 'Barajas' };

  it('publica con destinatarios (cliente y sus padres) y la forma del contrato', async () => {
    const t = armar({ ctx, usuarios: [12, 13], padres: { 33: 2 } });
    expect(await t.svc.publicar({ type: 'ignicion.on', imei: '1380004011', position: { lat: 18.8, lng: -99.2, velocidad: 0 } })).toBe(true);
    const [rk, body] = t.publicadas[0];
    expect(rk).toBe('notificacion.ignicion.on');
    expect(t.socketEmitidos).toEqual([[[12, 13], body]]);
    expect(body).toMatchObject({
      type: 'ignicion.on',
      recipients: [12, 13],
      device: { idInstalacion: 1000192, idProducto: 1000177, kind: 'vehiculo', codigoTipoDispositivo: 'AVL', label: 'Barajas' },
      deepLink: '/vehicle/1000192',
    });
    expect(typeof body.eventId).toBe('string');
    const usuariosSql = t.query.mock.calls.find((c) => String(c[0]).includes('FROM Usuarios u'))!;
    expect(usuariosSql[1]).toEqual([33, 2, 1000192]);
  });

  it('alerta.ia lleva a la pestaña de alertas de la cámara y conserva su data', async () => {
    const t = armar({ ctx: { ...ctx, codigo: 'TRACKCAM' }, usuarios: [48] });
    const data = { idPosicion: 9, idEvento: 21, nombreEvento: 'Fatiga', categoria: 'conductor', nivel: 'aviso' };
    expect(await t.svc.publicar({ type: 'alerta.ia', imei: '1', data })).toBe(true);
    const [rk, body] = t.publicadas[0];
    expect(rk).toBe('notificacion.alerta.ia');
    expect(body).toMatchObject({ deepLink: '/camara/1000192?tab=alertas', data, device: { idInstalacion: 1000192 } });
  });

  it('sin destinatarios, sin instalación activa o apagado → no publica', async () => {
    expect(await armar({ ctx, usuarios: [] }).svc.publicar({ type: 'ignicion.on', imei: '1' })).toBe(false);
    expect(await armar({ ctx: null, usuarios: [1] }).svc.publicar({ type: 'ignicion.on', imei: '1' })).toBe(false);
    const off = armar({ activo: false, ctx, usuarios: [1] });
    expect(await off.svc.publicar({ type: 'ignicion.on', imei: '1' })).toBe(false);
    expect(off.query).not.toHaveBeenCalled();
  });

  it('un error de base no lanza (nunca frena la ingesta)', async () => {
    const t = armar({ ctx, usuarios: [1] });
    t.query.mockRejectedValueOnce(new Error('MySQL caído'));
    await expect(t.svc.publicar({ type: 'ignicion.on', imei: '1' })).resolves.toBe(false);
  });
});

describe('avisaAMonitoreo', () => {
  it('solo pánico y alertas de IA urgentes', () => {
    expect(avisaAMonitoreo({ type: 'alerta.primaria' })).toBe(true);
    expect(avisaAMonitoreo({ type: 'alerta.ia', data: { nivel: 'urgente' } })).toBe(true);
    expect(avisaAMonitoreo({ type: 'alerta.ia', data: { nivel: 'aviso' } })).toBe(false);
    for (const type of ['ignicion.on', 'ignicion.off', 'detenido.30', 'exceso.velocidad', 'geocerca.salida']) {
      expect(avisaAMonitoreo({ type })).toBe(false);
    }
  });
});

describe('panel fuera de horario', () => {
  it('va solo a monitoreo', () => {
    expect(soloMonitoreo('panel.fuera-horario')).toBe(true);
    expect(avisaAMonitoreo({ type: 'panel.fuera-horario' })).toBe(true);
    expect(soloMonitoreo('alarma.panel')).toBe(false);
  });
});
