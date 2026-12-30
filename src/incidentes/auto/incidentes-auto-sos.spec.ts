import { EstatusIncidente } from 'src/common/estatus.enum';
import { IncidentesAutoService } from './incidentes-auto.service';

jest.mock('src/monitoreo/monitoreo.gateway', () => ({ MonitoreoGateway: class {} }));
jest.mock('src/webhooks-cliente/webhooks-cliente.service', () => ({ WebhooksClienteService: class {} }));
jest.mock('src/notificaciones-app/notificaciones-app.service', () => ({ NotificacionesAppService: class {} }));

const IMEI = '860000000001710';
const hora = (hms: string) => new Date(`2026-12-21T${hms}Z`);

type Inc = { id: number; estatus: number; fechaInicio: Date; estado: number; idEvento: number | null };
type Seg = { idIncidente: number; fechaHora: Date; actividad: string };

/** Servicio con incidentes y seguimientos en memoria (las consultas SQL se sustituyen). */
function armar() {
  const incidentes: Inc[] = [];
  const seguimientos: Seg[] = [];
  const posiciones = new Map<number, Record<string, unknown>>();
  const emitConsolaIncidente = jest.fn();
  const update = {
    update: () => update, set: () => update, where: () => update,
    execute: () => Promise.resolve({ affected: 0 }),
  };
  const incidentesRepo = {
    create: (x: unknown) => x,
    save: (x: { fechaInicio: Date; estatus: number; datosOrigen: { estado: number; idEvento: number | null } }) => {
      const inc = { ...x, id: incidentes.length + 1, estado: x.datosOrigen.estado, idEvento: x.datosOrigen.idEvento };
      incidentes.push(inc);
      return Promise.resolve(inc);
    },
    createQueryBuilder: () => update,
  };
  const service = new IncidentesAutoService(
    incidentesRepo as never,
    { findOne: ({ where }: { where: { id: number } }) => Promise.resolve(posiciones.get(where.id) ?? null) } as never,
    {} as never,
    { create: (x: Seg) => x, save: (x: Seg) => Promise.resolve(void seguimientos.push(x)) } as never,
    { emitConsolaIncidente } as never,
  );
  const interno = service as unknown as Record<string, unknown>;
  interno.instalacionPorImei = () => Promise.resolve({ idCliente: 21, idInstalacion: 1 });
  interno.buscarAbierto = (_c: number, _i: string, estado: number, evento: number | null) =>
    Promise.resolve(
      incidentes.filter((i) => i.estatus === Number(EstatusIncidente.ABIERTO) && i.estado === estado && (evento == null || i.idEvento === evento)).pop()?.id ?? null,
    );
  interno.repetidaEnVentana = () => Promise.resolve(false);
  interno.mismoSos = (_c: number, _i: string, f: Date) =>
    Promise.resolve(
      [...incidentes.map((i) => i.fechaInicio), ...seguimientos.map((s) => s.fechaHora)].some(
        (x) => Math.abs(x.getTime() - f.getTime()) < 5_000,
      ),
    );
  let id = 0;
  const llega = (hms: string, protocolo = 'suntech', idEvento = 5) => {
    const posicion = { id: ++id, imei: IMEI, estado: 2, idEvento, fechaHora: hora(hms), lat: 19.4, lng: -99.1 };
    posiciones.set(id, posicion);
    return service.registrarDesdePosicion(id, IMEI, 2, idEvento, protocolo);
  };
  const cerrar = () => incidentes.forEach((i) => { i.estatus = -1; });
  return { incidentes, seguimientos, emitConsolaIncidente, llega, cerrar };
}

describe('IncidentesAutoService: SOS repetido', () => {
  it('incidente 284: los SOS de 20:10:49 y 20:10:56 quedan como seguimiento', async () => {
    const t = armar();
    await t.llega('20:10:37');
    await t.llega('20:10:49');
    await t.llega('20:10:56');
    expect(t.incidentes).toHaveLength(1);
    expect(t.seguimientos.map((s) => s.fechaHora)).toEqual([hora('20:10:49'), hora('20:10:56')]);
    expect(t.emitConsolaIncidente.mock.calls.map(([e]) => (e as { nuevo: boolean }).nuevo)).toEqual([true, false, false]);
  });

  it('SOS → cierre → SOS: abre otro incidente', async () => {
    const t = armar();
    await t.llega('20:10:37');
    t.cerrar();
    await t.llega('20:20:00');
    expect(t.incidentes).toHaveLength(2);
    expect(t.seguimientos).toHaveLength(0);
  });

  it('la misma pulsación reenviada (1 a 3 s) no agrega seguimiento ni reabre', async () => {
    const t = armar();
    await t.llega('10:23:28', 'jimi');
    await t.llega('10:23:29', 'jimi');
    t.cerrar();
    await t.llega('10:23:30', 'jimi');
    expect(t.incidentes).toHaveLength(1);
    expect(t.seguimientos).toHaveLength(0);
  });

  it('varios SOS que llegan a la vez se registran en orden, sin perder ninguno', async () => {
    const t = armar();
    await Promise.all([t.llega('14:38:40', 'jimi'), t.llega('14:38:54', 'jimi'), t.llega('14:39:43', 'jimi')]);
    expect(t.incidentes).toHaveLength(1);
    expect(t.seguimientos.map((s) => s.fechaHora)).toEqual([hora('14:38:54'), hora('14:39:43')]);
  });

  it('caída y cámara: si llegan a la vez sigue entrando una sola', async () => {
    for (const [protocolo, evento] of [['fa100s', 35], ['jt808', 5]] as const) {
      const t = armar();
      await Promise.all([t.llega('09:00:00', protocolo, evento), t.llega('09:00:20', protocolo, evento)]);
      expect(t.incidentes).toHaveLength(1);
      expect(t.seguimientos).toHaveLength(0);
    }
  });
});
