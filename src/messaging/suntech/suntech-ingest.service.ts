import { Injectable } from '@nestjs/common';
import {
  DeviceImeiMissingError,
  DeviceLookupService,
  DeviceNotFoundByImeiError,
  DeviceNotFoundError,
} from '../shared/device-lookup.service';
import { PosicionIngestService } from '../shared/posicion-ingest.service';
import { IngestOpciones, PosicionIngestResult } from '../shared/posicion-ingest.types';
import { TelemetriaHuerfanosService } from 'src/telemetria-huerfanos/telemetria-huerfanos.service';
import { parseFechaHoraPared } from '../shared/fecha-hora-pared.util';
import { extractSuntechAudit, extractSuntechMedia, mapSuntechToPosicion, resolveSuntechImei } from './suntech-envelope.mapper';
import { SuntechTelemetryEnvelope } from './suntech.types';
import { ParoEstadoService } from './paro-estado.service';

/**
 * Adapter Suntech (springSuntech) → PosicionIngestService. Lookup por
 * Dispositivos.Imei (= DEV_ID sin ceros a la izquierda, como los dio de alta el legacy).
 * - position → Posiciones (siempre con fix GPS).
 * - alarm con coordenadas → solo auditoría; la alarma se ve por la posición
 *   con su IdEvento (el socket publica la posición de la misma trama).
 * - alarm sin coordenadas (sin GPS en la trama) → incidente sin ubicación.
 */
@Injectable()
export class SuntechIngestService {
  constructor(
    private readonly deviceLookup: DeviceLookupService,
    private readonly posicionIngest: PosicionIngestService,
    private readonly huerfanos: TelemetriaHuerfanosService,
    private readonly paroEstado: ParoEstadoService,
  ) {}

  async handleEnvelope(envelope: SuntechTelemetryEnvelope, routingKey: string,
    opts: IngestOpciones = {},
  ): Promise<PosicionIngestResult> {
    const imeiKey = resolveSuntechImei(envelope);

    let imei: string;
    let idTipoDispositivo: number;
    let idInstalacion: number | null;
    let estatusDispositivo: number;
    try {
      ({ imei, idTipoDispositivo, idInstalacion, estatus: estatusDispositivo } =
        await this.deviceLookup.resolveByImei(imeiKey));
    } catch (error) {
      if (
        error instanceof DeviceNotFoundByImeiError ||
        error instanceof DeviceNotFoundError ||
        error instanceof DeviceImeiMissingError
      ) {
        // Al reprocesar, un equipo sin alta se queda en espera (no se cuenta otra vez).
        if (opts.historico) throw error;
        await this.huerfanos.registrar({
          protocol: envelope.protocol,
          deviceId: imeiKey,
          motivo: error instanceof DeviceImeiMissingError ? 'sin_imei' : 'no_registrado',
          routingKey,
          lat: envelope.payload?.Lat,
          lng: envelope.payload?.Lng,
          envelope,
        });
        return {};
      }
      throw error;
    }

    const base = {
      eventId: envelope.eventId,
      protocol: envelope.protocol,
      kind: envelope.kind,
      deviceId: envelope.deviceId,
      routingKey,
      imei,
      historico: opts.historico,
      idTipoDispositivo,
      idInstalacion,
      estatusDispositivo,
      auditPayload: extractSuntechAudit(envelope.payload),
    };

    if (envelope.kind === 'alarm') {
      const p = envelope.payload;
      if (typeof p.Lat !== 'number' || typeof p.Lng !== 'number') {
        return this.posicionIngest.ingestSinUbicacion({
          ...base,
          alerta: {
            estado: p.Estado != null ? Number(p.Estado) : null,
            idEvento: p.IdEvento != null ? Number(p.IdEvento) : null,
            fechaHora: parseFechaHoraPared(String(p.FechaHora)),
          },
        });
      }
      return this.posicionIngest.ingestAlarm(base);
    }

    const result = await this.posicionIngest.ingestPosition({
      ...base,
      posicion: mapSuntechToPosicion(imei, envelope.payload),
      media: extractSuntechMedia(envelope.payload),
    });
    // Paro de motor (salida 1): solo lo vivo; un recorrido previo al alta no lo toca.
    if (!opts.historico && envelope.payload?.Paro != null) {
      await this.paroEstado.registrar(imei, envelope.payload.Paro, parseFechaHoraPared(String(envelope.payload.FechaHora)));
    }
    return result;
  }
}
