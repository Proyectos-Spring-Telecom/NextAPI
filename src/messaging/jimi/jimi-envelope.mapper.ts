import { BadRequestException } from '@nestjs/common';
import { EnumCatEventos } from '../../common/cat-eventos.enum';
import { Posiciones } from '../../entities/Posiciones';
import { imeiToString } from '../../common/imei.util';
import { parseFechaHoraPared } from '../shared/fecha-hora-pared.util';
import {
  JimiAcometidasPayload,
  JimiKind,
  JimiTelemetryEnvelope,
} from './jimi.types';

const EVENT_ID_RE = /^[a-fA-F0-9]{64}$/;

export function parseJimiEnvelope(raw: string): JimiTelemetryEnvelope {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new BadRequestException('JSON inválido en mensaje Jimi');
  }
  return assertJimiEnvelope(parsed);
}

export function assertJimiEnvelope(value: unknown): JimiTelemetryEnvelope {
  if (!value || typeof value !== 'object') {
    throw new BadRequestException('Envelope Jimi inválido');
  }
  const envelope = value as Record<string, unknown>;
  const eventId = String(envelope.eventId ?? '').toLowerCase();
  const protocol = envelope.protocol;
  const kind = envelope.kind;
  const deviceId = String(envelope.deviceId ?? '').trim();
  const receivedAt = String(envelope.receivedAt ?? '');
  const payload = envelope.payload;

  if (!EVENT_ID_RE.test(eventId)) {
    throw new BadRequestException('eventId inválido (se espera SHA-256 hex 64)');
  }
  if (protocol !== 'jimi') {
    throw new BadRequestException('protocol debe ser jimi');
  }
  if (kind !== 'position' && kind !== 'alarm') {
    throw new BadRequestException('kind debe ser position o alarm');
  }
  if (!deviceId) {
    throw new BadRequestException('deviceId requerido');
  }
  if (!receivedAt) {
    throw new BadRequestException('receivedAt requerido');
  }
  if (!payload || typeof payload !== 'object') {
    throw new BadRequestException('payload requerido');
  }

  assertJimiPayload(payload as JimiAcometidasPayload, kind as JimiKind);

  return {
    eventId,
    protocol: 'jimi',
    kind: kind as JimiKind,
    deviceId,
    receivedAt,
    payload: payload as JimiAcometidasPayload,
  };
}

function assertJimiPayload(payload: JimiAcometidasPayload, kind: JimiKind) {
  if (typeof payload.IdEvento !== 'number') {
    throw new BadRequestException('payload IdEvento requerido');
  }

  if (kind === 'position') {
    const sinGps = payload.Lat === null && payload.Lng === null;
    if (!sinGps && (typeof payload.Lat !== 'number' || typeof payload.Lng !== 'number')) {
      throw new BadRequestException('payload Lat/Lng requeridos (o ambos null sin GPS)');
    }
    if (!payload.FechaHora?.trim()) {
      throw new BadRequestException('payload FechaHora requerido');
    }
  }

  if (kind === 'alarm') {
    const code = String(payload.jimi?.code ?? '').toUpperCase();
    if (code !== 'SOS') {
      throw new BadRequestException(
        `jimi.alarm solo admite code=SOS (recibido: ${payload.jimi?.code ?? 'vacío'})`,
      );
    }
  }
}

/**
 * IMEI de negocio Jimi: preferir `payload.Imei`, fallback `deviceId` (mensajes legacy).
 */
export function resolveJimiImei(envelope: JimiTelemetryEnvelope): string {
  const fromPayload = imeiToString(envelope.payload?.Imei);
  if (fromPayload) {
    return fromPayload;
  }
  const fromDeviceId = String(envelope.deviceId ?? '').trim();
  if (fromDeviceId) {
    return fromDeviceId;
  }
  throw new BadRequestException('IMEI ausente en envelope jimi');
}

/**
 * Estado de alerta que exige cada IdEvento (misma regla que springTrackGas,
 * springTrackCam y los relojes). Server_Socket (AVL legacy) manda el SOS con
 * Estado 0/1 —la base legacy lo corrige con un trigger—; sin esto no se ve
 * como alerta ni abre incidente (28/10/2026: 5 SOS en 7 días).
 */
const ESTADO_POR_EVENTO: Readonly<Record<number, number>> = {
  [EnumCatEventos.HELP_ME]: 2,
  [EnumCatEventos.ENERGY_ALARM]: 10,
  [EnumCatEventos.BATERIA_BAJA]: 9,
};

/** Solo corrige estados de circulación (null, 0, 1); una alerta ya puesta se respeta. */
export function estadoJimi(
  estado: unknown,
  idEvento: unknown,
): number | null {
  const actual = estado != null ? Number(estado) : null;
  const exigido = ESTADO_POR_EVENTO[Number(idEvento)];
  if (exigido != null && (actual == null || actual === 0 || actual === 1)) {
    return exigido;
  }
  return actual;
}

/**
 * Batería de los Concox que llegan por `jimi.*`. springTrackGas manda `Bateria`
 * en null; el conector legado manda VOLTIOS en `Bateria` (medido en producción:
 * 12.4 = la batería del vehículo, no la interna). Posiciones.Bateria es
 * porcentaje, así que:
 * - 9–36 V: voltaje del vehículo → `alimentacion` (si no viene ya) y batería null;
 * - 3.0–4.5 V: batería interna Li-ion → % lineal entre 3.4 V (0 %) y 4.2 V (100 %);
 * - otro valor o sin dato: null (nunca un porcentaje inventado).
 */
export function normalizarBateriaJimi(
  bateria: unknown,
  alimentacion: unknown,
): { bateria: number | null; alimentacion: number | null } {
  const alim = alimentacion != null && Number.isFinite(Number(alimentacion)) ? Number(alimentacion) : null;
  const v = bateria != null && Number.isFinite(Number(bateria)) ? Number(bateria) : null;
  if (v == null) return { bateria: null, alimentacion: alim };
  if (v >= 9 && v <= 36) return { bateria: null, alimentacion: alim ?? Math.round(v * 100) / 100 };
  if (v >= 3 && v <= 4.5) {
    const pct = Math.round(((v - 3.4) / (4.2 - 3.4)) * 100);
    return { bateria: Math.min(100, Math.max(0, pct)), alimentacion: alim };
  }
  return { bateria: null, alimentacion: alim };
}

/**
 * Mapea payload Jimi → Posiciones.
 * Estado/Ignicion del gateway tal cual (no forzar NULL), salvo SOS, energía y
 * batería sin estado de alerta (estadoJimi).
 * Combustible: litros float (columna MySQL float).
 */
export function mapJimiToPosicion(
  imei: string,
  aco: JimiAcometidasPayload,
): Partial<Posiciones> {
  if (aco.Lat == null || aco.Lng == null) {
    throw new BadRequestException('posición sin coordenadas: va por ingestSinUbicacion');
  }
  const energiaBateria = normalizarBateriaJimi(aco.Bateria, aco.Alimentacion);
  return {
    imei,
    lat: aco.Lat,
    lng: aco.Lng,
    estado: estadoJimi(aco.Estado, aco.IdEvento),
    fechaHora: parseFechaHoraPared(String(aco.FechaHora)),
    velocidad: Math.round(Number(aco.Velocidad)) || 0,
    direccion: Math.round(Number(aco.Direccion)) || 0,
    odometro: aco.Odometro != null ? Math.round(Number(aco.Odometro)) : null,
    ignicion: aco.Ignicion,
    alarma1: aco.Alarma1,
    alarma2: aco.Alarma2,
    energia: aco.Energia,
    idEvento: aco.IdEvento,
    idFoto: null,
    bateria: energiaBateria.bateria,
    alimentacion: energiaBateria.alimentacion,
    gps: aco.GPS != null ? Math.round(Number(aco.GPS)) : null,
    gsm: aco.GSM != null ? Math.round(Number(aco.GSM)) : null,
    movimiento: aco.Movimiento,
    combustible:
      aco.Combustible != null && Number.isFinite(Number(aco.Combustible))
        ? Number(aco.Combustible)
        : null,
    idFoto1: null,
    idFoto2: null,
    idFoto3: null,
    idVideo1: null,
    idVideo2: null,
    idVideo3: null,
  };
}

export function extractJimiAudit(
  payload: JimiAcometidasPayload,
  kind?: JimiKind,
): unknown {
  if (kind === 'alarm') {
    return {
      IdEvento: payload.IdEvento,
      Estado: payload.Estado,
      Alarma1: payload.Alarma1,
      Ignicion: payload.Ignicion,
      Imei: payload.Imei,
      jimi: payload.jimi
        ? {
            source: payload.jimi.source,
            code: payload.jimi.code,
            label: payload.jimi.label,
            protocol: payload.jimi.protocol,
          }
        : null,
    };
  }

  return {
    jimi: payload.jimi ?? null,
    Combustible: payload.Combustible,
    Imei: payload.Imei,
  };
}
