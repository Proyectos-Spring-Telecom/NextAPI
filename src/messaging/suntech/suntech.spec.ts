import { readFileSync } from 'fs';
import { join } from 'path';
import { DeviceNotFoundByImeiError } from '../shared/device-lookup.service';
import { assertSuntechEnvelope, mapSuntechToPosicion } from './suntech-envelope.mapper';
import { SuntechIngestService } from './suntech-ingest.service';
import { SuntechTelemetryEnvelope } from './suntech.types';

jest.mock('../shared/posicion-ingest.service', () => ({
  PosicionIngestService: class {},
}));
jest.mock('src/telemetria-huerfanos/telemetria-huerfanos.service', () => ({
  TelemetriaHuerfanosService: class {},
}));

/**
 * Mensajes reales generados por springSuntech (buildEnvelopes), protocolo universal (ST4315B): STT con GPS,
 * pánico con GPS (posición + alarma) y pánico sin GPS (solo la alarma).
 */
const fixture = JSON.parse(
  readFileSync(join(__dirname, 'suntech-panico.fixture.json'), 'utf8'),
) as SuntechTelemetryEnvelope[];
const [stt, posicionPanico, alarmaPanico, panicoSinGps] = fixture;

describe('suntech envelope', () => {
  it('acepta los mensajes reales del socket', () => {
    expect(fixture.map((e) => assertSuntechEnvelope(e).kind)).toEqual(['position', 'position', 'alarm', 'alarm']);
    expect(panicoSinGps.payload.Lat).toBeNull();
  });

  it('la posición exige coordenadas; la alarma no', () => {
    const sin = (e: SuntechTelemetryEnvelope) => ({ ...e, payload: { ...e.payload, Lat: null, Lng: null } });
    expect(() => assertSuntechEnvelope(sin(stt))).toThrow('Lat/Lng');
    expect(() => assertSuntechEnvelope(sin(alarmaPanico))).not.toThrow();
    expect(() => assertSuntechEnvelope({ ...stt, protocol: 'jimi' })).toThrow('protocol');
  });

  it('mapea a Posiciones: hora de pared, ignición y GPS', () => {
    const p = mapSuntechToPosicion('2300000858', stt.payload);
    expect(p).toMatchObject({
      imei: '2300000858',
      lat: 19.432608,
      lng: -99.133209,
      velocidad: 46,
      ignicion: 1,
      idEvento: 9,
      estado: 1,
      gps: 9,
      alimentacion: null,
      fuentePosicion: 0,
    });
    expect(mapSuntechToPosicion('2300000858', posicionPanico.payload)).toMatchObject({ idEvento: 5, estado: 2 });
  });
});

/** Mensajes reales de springLegado (Syrus 3G): REV con GPS y pánico sin GPS. */
const legado = JSON.parse(
  readFileSync(join(__dirname, 'legado-syrus.fixture.json'), 'utf8'),
) as SuntechTelemetryEnvelope[];

describe('ignición sin dato', () => {
  it('llega NULL a Posiciones para que el trigger herede la anterior (no 0 = Apagado)', () => {
    const p = { ...stt.payload, Ignicion: null } as SuntechTelemetryEnvelope['payload'];
    expect(mapSuntechToPosicion('2300000858', p).ignicion).toBeNull();
    expect(mapSuntechToPosicion('2300000858', { ...p, Ignicion: 1 }).ignicion).toBe(1);
    expect(mapSuntechToPosicion('2300000858', { ...p, Ignicion: 0 }).ignicion).toBe(0);
  });
});

describe('legado envelope (springLegado: Syrus, Stepp, Hope ZX)', () => {
  it('mismo contrato que suntech, conserva el protocolo', () => {
    const [pos, alarma] = legado.map((e) => assertSuntechEnvelope(e));
    expect(pos).toMatchObject({ protocol: 'legado', kind: 'position', deviceId: '357042060000001' });
    expect(alarma).toMatchObject({ protocol: 'legado', kind: 'alarm' });
    expect(alarma.payload.Lat).toBeNull();
    const row = mapSuntechToPosicion('357042060000001', pos.payload);
    expect(row).toMatchObject({ lat: 19.4321, lng: -99.12345, idEvento: 9, fuentePosicion: 0 });
  });
});

describe('SuntechIngestService', () => {
  const lookup = {
    resolveByImei: jest.fn().mockResolvedValue({ imei: '2300000858', idTipoDispositivo: 3, idInstalacion: 10, estatus: 2 }),
  };
  const ingest = {
    ingestPosition: jest.fn().mockResolvedValue({}),
    ingestAlarm: jest.fn().mockResolvedValue({ audited: true }),
    ingestSinUbicacion: jest.fn().mockResolvedValue({}),
  };
  const huerfanos = { registrar: jest.fn().mockResolvedValue(undefined) };
  const paroEstado = { registrar: jest.fn().mockResolvedValue(undefined) };
  const service = new SuntechIngestService(lookup as never, ingest as never, huerfanos as never, paroEstado as never);

  beforeEach(() => jest.clearAllMocks());

  it('legado con foto (Syrus por FTP): Foto1/Foto2 e IdFoto pasan como media', async () => {
    const [pos] = legado;
    const conFoto = { ...pos, payload: { ...pos.payload, IdEvento: 10, Foto1: 'https://x/a.jpg', Foto2: 'https://x/b.jpg', IdFoto: 77 } };
    await service.handleEnvelope(conFoto as SuntechTelemetryEnvelope, 'legado.position');
    expect(ingest.ingestPosition).toHaveBeenCalledWith(
      expect.objectContaining({ media: { Foto1: 'https://x/a.jpg', Foto2: 'https://x/b.jpg', Foto3: null, multimediaId: 77 } }),
    );
    jest.clearAllMocks();
    await service.handleEnvelope(stt, 'suntech.position');
    expect(ingest.ingestPosition).toHaveBeenCalledWith(expect.objectContaining({ media: undefined }));
    jest.clearAllMocks();
  });

  it('posición → ingestPosition; alarma con GPS → auditoría; pánico sin GPS → incidente sin ubicación', async () => {
    await service.handleEnvelope(stt, 'suntech.position');
    expect(ingest.ingestPosition).toHaveBeenCalledWith(expect.objectContaining({ protocol: 'suntech', imei: '2300000858' }));

    await service.handleEnvelope(alarmaPanico, 'suntech.alarm.panico');
    expect(ingest.ingestAlarm).toHaveBeenCalledTimes(1);

    await service.handleEnvelope(panicoSinGps, 'suntech.alarm.panico');
    expect(ingest.ingestSinUbicacion).toHaveBeenCalledWith(
      expect.objectContaining({ alerta: expect.objectContaining({ estado: 2, idEvento: 5 }) }),
    );
  });

  it('Paro de la posición → estado del paro; el recorrido previo al alta no lo toca', async () => {
    const conParo = { ...stt, payload: { ...stt.payload, Paro: 1 } } as SuntechTelemetryEnvelope;
    await service.handleEnvelope(conParo, 'suntech.position');
    expect(paroEstado.registrar).toHaveBeenCalledWith('2300000858', 1, expect.any(Date));
    jest.clearAllMocks();
    await service.handleEnvelope(conParo, 'suntech.position', { historico: true });
    await service.handleEnvelope(stt, 'suntech.position');
    expect(paroEstado.registrar).not.toHaveBeenCalled();
  });

  it('equipo sin alta → huérfano con protocolo suntech', async () => {
    lookup.resolveByImei.mockRejectedValueOnce(new DeviceNotFoundByImeiError('2300000858'));
    await expect(service.handleEnvelope(stt, 'suntech.position')).resolves.toEqual({});
    expect(huerfanos.registrar).toHaveBeenCalledWith(expect.objectContaining({ protocol: 'suntech', motivo: 'no_registrado' }));
  });
});
