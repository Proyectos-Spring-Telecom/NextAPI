import { BadRequestException } from '@nestjs/common';
import { Posiciones } from '../../entities/Posiciones';
import { parseFechaHoraPared } from '../shared/fecha-hora-pared.util';
import { PosicionIngestMedia } from '../shared/posicion-ingest.types';
import { SuntechKind, SuntechPayload, SuntechProtocol, SuntechTelemetryEnvelope } from './suntech.types';

const EVENT_ID_RE = /^[a-fA-F0-9]{64}$/;
const KINDS: readonly SuntechKind[] = ['position', 'alarm'];
/** springLegado (Syrus, Stepp, Hope ZX) publica el mismo contrato que springSuntech. */
const PROTOCOLS: readonly SuntechProtocol[] = ['suntech', 'legado'];

export function parseSuntechEnvelope(raw: string): SuntechTelemetryEnvelope {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new BadRequestException('JSON inválido en mensaje Suntech');
  }
  return assertSuntechEnvelope(parsed);
}

export function assertSuntechEnvelope(value: unknown): SuntechTelemetryEnvelope {
  if (!value || typeof value !== 'object') {
    throw new BadRequestException('Envelope Suntech inválido');
  }
  const envelope = value as Record<string, unknown>;
  const eventId = String(envelope.eventId ?? '').toLowerCase();
  const kind = envelope.kind as SuntechKind;
  const deviceId = String(envelope.deviceId ?? '').trim();
  const receivedAt = String(envelope.receivedAt ?? '');
  const payload = envelope.payload as SuntechPayload | undefined;

  if (!EVENT_ID_RE.test(eventId)) {
    throw new BadRequestException('eventId inválido (se espera SHA-256 hex 64)');
  }
  const protocol = envelope.protocol as SuntechProtocol;
  if (!PROTOCOLS.includes(protocol)) {
    throw new BadRequestException('protocol debe ser suntech o legado');
  }
  if (!KINDS.includes(kind)) {
    throw new BadRequestException('kind debe ser position o alarm');
  }
  if (!deviceId) throw new BadRequestException('deviceId requerido');
  if (!receivedAt) throw new BadRequestException('receivedAt requerido');
  if (!payload || typeof payload !== 'object') {
    throw new BadRequestException('payload requerido');
  }
  if (!payload.FechaHora?.trim()) {
    throw new BadRequestException('payload FechaHora requerido');
  }
  if (typeof payload.IdEvento !== 'number') {
    throw new BadRequestException('payload IdEvento requerido');
  }
  // Solo coordenadas medidas: la posición siempre las trae; la alarma puede no.
  if (kind === 'position' && (typeof payload.Lat !== 'number' || typeof payload.Lng !== 'number')) {
    throw new BadRequestException('payload Lat/Lng requeridos en position');
  }
  return { eventId, protocol, kind, deviceId, receivedAt, payload };
}

/** DEV_ID del equipo: deviceId del envelope (o payload.Imei). */
export function resolveSuntechImei(envelope: SuntechTelemetryEnvelope): string {
  return String(envelope.deviceId || envelope.payload.Imei || '').trim();
}

/** Payload Suntech → fila de Posiciones (siempre GPS: FuentePosicion 0). */
export function mapSuntechToPosicion(imei: string, p: SuntechPayload): Partial<Posiciones> {
  const n = (v: unknown) => (v != null && Number.isFinite(Number(v)) ? Math.round(Number(v)) : null);
  return {
    imei,
    lat: Number(p.Lat),
    lng: Number(p.Lng),
    estado: p.Estado != null ? Number(p.Estado) : null,
    fechaHora: parseFechaHoraPared(String(p.FechaHora)),
    velocidad: n(p.Velocidad) ?? 0,
    direccion: n(p.Direccion) ?? 0,
    odometro: n(p.Odometro),
    // Sin dato (p. ej. la posición de la foto de un Syrus): NULL, y trg_pos_before_ins
    // hereda la del evento 1/2 o la de UltimaPosicion. Con 0 se veía "Apagado" en movimiento.
    ignicion: p.Ignicion ?? null,
    alarma1: p.Alarma1 ?? null,
    alarma2: null,
    energia: null,
    idEvento: p.IdEvento,
    idFoto: null,
    bateria: null,
    alimentacion: p.Alimentacion ?? null,
    gps: n(p.GPS),
    gsm: null,
    movimiento: p.Movimiento ?? null,
    combustible: null,
    idFoto1: null,
    idFoto2: null,
    idFoto3: null,
    idVideo1: null,
    idVideo2: null,
    idVideo3: null,
    fuentePosicion: 0,
    radioM: null,
  };
}

/** Fotos del payload (solo URLs públicas; el ingest ignora lo demás). */
export function extractSuntechMedia(p: SuntechPayload): PosicionIngestMedia | undefined {
  if (!p.Foto1 && !p.Foto2 && !p.Foto3) return undefined;
  return {
    Foto1: p.Foto1 ?? null,
    Foto2: p.Foto2 ?? null,
    Foto3: p.Foto3 ?? null,
    multimediaId: p.IdFoto != null && Number.isFinite(Number(p.IdFoto)) ? Number(p.IdFoto) : null,
  };
}

/** Auditoría para TelemetryIngestLog. */
export function extractSuntechAudit(p: SuntechPayload): unknown {
  return {
    IdEvento: p.IdEvento,
    Estado: p.Estado,
    Alarma1: p.Alarma1,
    positionValid: p.positionValid ?? null,
    suntech: p.suntech ?? null,
    ...(p.legado ? { legado: p.legado } : {}),
  };
}
