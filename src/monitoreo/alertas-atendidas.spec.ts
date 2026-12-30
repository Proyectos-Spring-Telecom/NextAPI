import { AlertasAtendidasService } from './alertas-atendidas.service';
import { MonitoreoGateway } from './monitoreo.gateway';

type Resp = Record<string, unknown> | undefined;

/** Base falsa: cada consulta se reconoce por su tabla principal. */
function armar(opts: {
  gps?: Resp;
  panel?: Resp;
  revisadas?: Array<Record<string, unknown>>;
  inicio?: number | null;
  actual?: Resp;
  fallaRevisadas?: boolean;
  recordarHoras?: number;
}) {
  const inserts: unknown[][] = [];
  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.includes('FROM UltimaPosicion up\n         JOIN Incidentes')) return opts.gps ? [opts.gps] : [];
    if (sql.includes('JOIN EventoAlarma ea')) return opts.panel ? [opts.panel] : [];
    if (sql.includes('FROM AlertasRevisadas r')) {
      if (opts.fallaRevisadas) throw new Error("Table 'Next.AlertasRevisadas' doesn't exist");
      return opts.revisadas ?? [];
    }
    if (sql.includes('JOIN Posiciones p ON p.Imei = up.Imei')) return opts.inicio == null ? [] : [{ id: opts.inicio }];
    if (sql.includes('JOIN UltimaPosicion up ON up.Imei = d.Imei')) return opts.actual ? [opts.actual] : [];
    if (sql.startsWith('INSERT IGNORE INTO AlertasRevisadas')) {
      inserts.push(params);
      return {};
    }
    throw new Error(`SQL inesperado: ${sql.slice(0, 80)}`);
  });
  const svc = new AlertasAtendidasService(
    { query } as never,
    { get: (k: string) => (k === 'ALERTAS_REVISADAS_RECORDAR_HORAS' ? opts.recordarHoras : undefined) } as never,
  );
  return { svc, query, inserts };
}

const gps = (estado: number, extra: Record<string, unknown> = {}) =>
  ({ idInstalacion: 10, idTipoProducto: 1, imei: '2300000858', estado, idEvento: null, ...extra }) as never;
const panel = (ev: number | null) =>
  ({ idInstalacion: 20, idTipoProducto: 3, ultimoEventoAlarma: ev ? { id: ev } : null }) as never;

describe('AlertasAtendidasService.marcar — Caso A (Consola)', () => {
  it('alerta primaria con incidente cerrado y sin otro episodio → atendida', async () => {
    const t = armar({ gps: { id: 145, estatus: 0, fechaCierre: new Date('2026-12-01T10:00:00Z'), otroEpisodio: 0 } });
    const [item] = await t.svc.marcar([gps(2)]);
    expect(item).toMatchObject({ alertaAtendida: true, idIncidenteAlerta: 145, alertaAtendidaEn: '2026-12-01T10:00:00.000Z' });
  });

  it('incidente abierto → sigue contando', async () => {
    const t = armar({ gps: { id: 145, estatus: 1, fechaCierre: null, otroEpisodio: 0 } });
    expect((await t.svc.marcar([gps(2)]))[0]).toMatchObject({ alertaAtendida: false, idIncidenteAlerta: null });
  });

  it('cerrado pero la unidad salió del estado y volvió (otra alerta) → sigue contando', async () => {
    const t = armar({ gps: { id: 145, estatus: 0, fechaCierre: new Date(), otroEpisodio: 1 } });
    expect((await t.svc.marcar([gps(8)]))[0]).toMatchObject({ alertaAtendida: false });
  });

  it('alerta con evento propio (SOS, caída) busca el incidente de ese evento', async () => {
    const t = armar({ gps: { id: 9, estatus: 0, fechaCierre: new Date(), otroEpisodio: 0 } });
    await t.svc.marcar([gps(2, { idEvento: 5 })]);
    const [sql, params] = t.query.mock.calls[0];
    expect(sql).toContain("$.idEvento");
    expect(params).toEqual([5, '2300000858']);
  });

  it('panel: pánico con incidente cerrado después del evento → atendido; si no lo cubre, cuenta', async () => {
    const t = armar({ panel: { id: 122, estatus: 0, fechaCierre: new Date('2026-11-30T14:31:51Z'), cubre: 1 } });
    expect((await t.svc.marcar([panel(4688)]))[0]).toMatchObject({ alertaAtendida: true, idIncidenteAlerta: 122 });
    const u = armar({ panel: { id: 122, estatus: 0, fechaCierre: new Date(), cubre: 0 } });
    expect((await u.svc.marcar([panel(4700)]))[0]).toMatchObject({ alertaAtendida: false });
  });

  it('estados que no son alerta y paneles sin evento no consultan nada', async () => {
    const t = armar({});
    const items = await t.svc.marcar([gps(1), gps(4), panel(null)]);
    expect(t.query).not.toHaveBeenCalled();
    expect(items.every((i) => (i as { alertaAtendida: boolean }).alertaAtendida === false)).toBe(true);
  });
});

describe('AlertasAtendidasService.marcar — Caso B (Enterado)', () => {
  const revisada = { idInstalacion: 10, estado: 9, inicio: 777, comentario: 'Unidad en taller', fecha: new Date('2026-12-03T12:00:00Z'), usuario: 'Ana Pérez' };

  it('Enterado del episodio actual → atendida con quién y comentario', async () => {
    const t = armar({ revisadas: [revisada], inicio: 777 });
    expect((await t.svc.marcar([gps(9)]))[0]).toMatchObject({
      alertaAtendida: true,
      alertaAtendidaPor: 'Ana Pérez',
      alertaComentario: 'Unidad en taller',
    });
  });

  it('la unidad salió del estado y volvió (otro episodio) → cuenta', async () => {
    const t = armar({ revisadas: [revisada], inicio: 999 });
    expect((await t.svc.marcar([gps(9)]))[0]).toMatchObject({ alertaAtendida: false });
  });

  it('Enterado de otro estado no aplica', async () => {
    const t = armar({ revisadas: [revisada], inicio: 777 });
    expect((await t.svc.marcar([gps(11)]))[0]).toMatchObject({ alertaAtendida: false });
  });

  it('recordatorio: pasadas las horas configuradas vuelve a contar', async () => {
    const t = armar({ revisadas: [{ ...revisada, fecha: new Date('2020-01-01T00:00:00Z') }], inicio: 777, recordarHoras: 72 });
    expect((await t.svc.marcar([gps(9)]))[0]).toMatchObject({ alertaAtendida: false });
  });

  it('si falla el Caso B (falta la tabla) el Caso A sigue y nada se oculta por error', async () => {
    const t = armar({ fallaRevisadas: true, panel: { id: 122, estatus: 0, fechaCierre: new Date(), cubre: 1 } });
    const [p, g] = await t.svc.marcar([panel(4688), gps(9)]);
    expect(p).toMatchObject({ alertaAtendida: true });
    expect(g).toMatchObject({ alertaAtendida: false });
  });
});

describe('AlertasAtendidasService.enterado', () => {
  const visible = jest.fn().mockResolvedValue(undefined);

  it('guarda el episodio actual; idempotente por la llave única', async () => {
    const t = armar({ actual: { imei: '2300000858', estado: 9 }, inicio: 777 });
    const r = await t.svc.enterado([{ idInstalacion: 10, estado: 9 }], 'Se llamó al cliente', 7, visible);
    expect(r).toEqual([{ idInstalacion: 10, estado: 9, ok: true }]);
    expect(t.inserts[0].slice(0, 5)).toEqual([10, 9, 777, 7, 'Se llamó al cliente']);
    expect(visible).toHaveBeenCalledWith(10);
  });

  it('si la unidad ya cambió de estado no marca nada (la alerta nueva debe contar)', async () => {
    const t = armar({ actual: { imei: '2300000858', estado: 1 }, inicio: 777 });
    const [r] = await t.svc.enterado([{ idInstalacion: 10, estado: 9 }], null, 7, visible);
    expect(r).toMatchObject({ ok: false });
    expect(t.inserts).toEqual([]);
  });

  it('2 y 8 no se marcan por aquí (se atienden en Consola)', async () => {
    const t = armar({});
    const [r] = await t.svc.enterado([{ idInstalacion: 10, estado: 2 }], null, 7, visible);
    expect(r).toMatchObject({ ok: false });
    expect(t.query).not.toHaveBeenCalled();
  });
});

describe('MonitoreoGateway.notificarAlertaAtendida', () => {
  function gw(item: Record<string, unknown> | null) {
    const servicio = { obtenerPorInstalacion: jest.fn().mockResolvedValue(item) };
    const g = new MonitoreoGateway({} as never, servicio as never, {} as never);
    const emit = jest.fn();
    (g as unknown as { server: unknown }).server = { to: () => ({ emit }) };
    return { g, emit };
  }

  it('atendida → monitoreo:alerta-atendida', async () => {
    const t = gw({ idInstalacion: 20, idTipoProducto: 3, alertaAtendida: true, idIncidenteAlerta: 122, ultimoEventoAlarma: { id: 4688 } });
    await t.g.notificarAlertaAtendida(20);
    expect(t.emit).toHaveBeenCalledWith('monitoreo:alerta-atendida', expect.objectContaining({ idInstalacion: 20, idIncidenteAlerta: 122, idEventoAlarma: 4688 }));
  });

  it('no atendida (otra alerta llegó o se reabrió) → monitoreo:actualizacion con el ítem', async () => {
    const t = gw({ idInstalacion: 20, idTipoProducto: 1, alertaAtendida: false });
    await t.g.notificarAlertaAtendida(20);
    expect(t.emit).toHaveBeenCalledWith('monitoreo:actualizacion', expect.objectContaining({ idInstalacion: 20 }));
  });
});

describe('Falta de energía (10): pasa del Enterado a Consola', () => {
  const previa = { idInstalacion: 10, estado: 10, inicio: 777, comentario: null, fecha: new Date('2026-12-30T12:00:00Z'), usuario: 'Ana Pérez' };

  it('incidente cerrado del episodio → atendida', async () => {
    const t = armar({ gps: { id: 400, estatus: 0, fechaCierre: new Date(), otroEpisodio: 0 } });
    expect((await t.svc.marcar([gps(10)]))[0]).toMatchObject({ alertaAtendida: true, idIncidenteAlerta: 400 });
  });

  it('incidente viejo de otro episodio no la marca como atendida', async () => {
    const t = armar({ gps: { id: 97, estatus: 0, fechaCierre: new Date('2026-11-21T13:37:10Z'), otroEpisodio: 1 }, inicio: 999 });
    expect((await t.svc.marcar([gps(10)]))[0]).toMatchObject({ alertaAtendida: false, idIncidenteAlerta: null });
  });

  it('el Enterado dado antes del cambio vale solo para ese episodio', async () => {
    const t = armar({ revisadas: [previa], inicio: 777 });
    expect((await t.svc.marcar([gps(10)]))[0]).toMatchObject({ alertaAtendida: true, alertaAtendidaPor: 'Ana Pérez' });
    const u = armar({ revisadas: [previa], inicio: 999 });
    expect((await u.svc.marcar([gps(10)]))[0]).toMatchObject({ alertaAtendida: false });
  });

  it('ya no acepta Enterado: ok false con el motivo, sin escribir', async () => {
    const t = armar({ actual: { imei: '1', estado: 10 }, inicio: 5 });
    const [r] = await t.svc.enterado([{ idInstalacion: 10, estado: 10 }], null, 7, async () => undefined);
    expect(r).toMatchObject({ ok: false, motivo: expect.stringContaining('Consola') });
    expect(t.inserts).toHaveLength(0);
  });
});
