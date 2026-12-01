import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import {
  DeviceImeiMissingError,
  DeviceLookupService,
  DeviceNotFoundByImeiError,
  DeviceNotFoundError,
} from '../shared/device-lookup.service';
import { IngestOpciones, PosicionIngestResult } from '../shared/posicion-ingest.types';
import { Fa100sIngestService } from '../fa100s/fa100s-ingest.service';
import { JimiIngestService } from '../jimi/jimi-ingest.service';
import { PhoneIngestService } from '../phone/phone-ingest.service';
import { SuntechIngestService } from '../suntech/suntech-ingest.service';

const LOTE = 200;

type Reproceso = (envelope: unknown, routingKey: string, opts: IngestOpciones) => Promise<PosicionIngestResult>;

interface Equipo {
  protocol: string;
  deviceId: string;
  n: number | string;
}

interface Fila {
  id: number | string;
  routingKey: string | null;
  envelope: string;
}

/**
 * Recorrido de los equipos que transmitieron antes de su alta en Next.
 *
 * El consumidor guarda en `TelemetryPendiente` cada mensaje de un equipo sin
 * alta (telemetria-huerfanos). Cada `TELEMETRY_PENDIENTE_INTERVAL_SEC` este
 * proceso busca los equipos que ya tienen alta y les pasa sus mensajes por el
 * ingest de su protocolo como históricos: van a Posiciones (y al trigger de
 * UltimaPosicion, que ignora las atrasadas), pero no abren incidentes ni avisan
 * geocercas o puntos de interés. Luego borra los mensajes y la fila del equipo
 * en TelemetryHuerfanos.
 *
 * Lo que no se da de alta se borra a los `TELEMETRY_PENDIENTE_DIAS` (15).
 * `TELEMETRY_PENDIENTE_ENABLED=false` lo apaga (los mensajes se siguen guardando).
 */
@Injectable()
export class TelemetriaPendienteScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TelemetriaPendienteScheduler.name);
  private timer?: NodeJS.Timeout;
  private enCurso = false;
  private ultimoError: string | null = null;
  private readonly reprocesos: Record<string, Reproceso>;

  constructor(
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
    private readonly deviceLookup: DeviceLookupService,
    fa100s: Fa100sIngestService,
    jimi: JimiIngestService,
    phone: PhoneIngestService,
    suntech: SuntechIngestService,
  ) {
    const suntechYLegado: Reproceso = (e, rk, o) => suntech.handleEnvelope(e as never, rk, o);
    this.reprocesos = {
      fa100s: (e, rk, o) => fa100s.handleEnvelope(e as never, rk, o),
      jimi: (e, rk, o) => jimi.handleEnvelope(e as never, rk, o),
      phone: (e, rk, o) => phone.handleEnvelope(e as never, rk, o),
      suntech: suntechYLegado,
      legado: suntechYLegado,
    };
  }

  onModuleInit() {
    if (String(this.config.get('TELEMETRY_PENDIENTE_ENABLED') ?? 'true').toLowerCase() === 'false') {
      this.logger.log('Recorrido previo al alta apagado (TELEMETRY_PENDIENTE_ENABLED=false)');
      return;
    }
    const seg = Number(this.config.get('TELEMETRY_PENDIENTE_INTERVAL_SEC') ?? 300) || 300;
    this.timer = setInterval(() => void this.tick(), seg * 1000);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private dias(): number {
    const d = Number(this.config.get('TELEMETRY_PENDIENTE_DIAS') ?? 15);
    return Number.isFinite(d) && d > 0 ? Math.floor(d) : 15;
  }

  async tick(): Promise<void> {
    if (this.enCurso) return;
    this.enCurso = true;
    try {
      await this.dataSource.query(
        'DELETE FROM TelemetryPendiente WHERE Recibido < NOW() - INTERVAL ? DAY',
        [this.dias()],
      );
      const equipos = (await this.dataSource.query(
        'SELECT Protocol AS protocol, DeviceId AS deviceId, COUNT(*) AS n FROM TelemetryPendiente GROUP BY Protocol, DeviceId',
      )) as Equipo[];
      for (const equipo of equipos) {
        await this.reprocesarSiTieneAlta(equipo);
      }
      this.ultimoError = null;
    } catch (error) {
      // Sin repetir el mismo error cada ciclo (p. ej. falta la tabla).
      const msg = (error as Error)?.message ?? String(error);
      if (msg !== this.ultimoError) this.logger.error(`Recorrido previo al alta: ${msg}`);
      this.ultimoError = msg;
    } finally {
      this.enCurso = false;
    }
  }

  private async reprocesarSiTieneAlta(equipo: Equipo): Promise<void> {
    const reproceso = this.reprocesos[equipo.protocol];
    if (!reproceso) return;
    try {
      await this.deviceLookup.resolveByImei(equipo.deviceId);
    } catch (error) {
      if (esSinAlta(error)) return;
      throw error;
    }

    let guardadas = 0;
    let descartadas = 0;
    for (;;) {
      const filas = (await this.dataSource.query(
        `SELECT Id AS id, RoutingKey AS routingKey, Envelope AS envelope FROM TelemetryPendiente
          WHERE Protocol = ? AND DeviceId = ? ORDER BY Id LIMIT ${LOTE}`,
        [equipo.protocol, equipo.deviceId],
      )) as Fila[];
      if (filas.length === 0) break;
      for (const fila of filas) {
        try {
          const envelope: unknown = JSON.parse(fila.envelope);
          const r = await reproceso(envelope, fila.routingKey ?? '', { historico: true });
          if (r.posicionId != null) guardadas += 1;
        } catch (error) {
          // Se dio de baja a media pasada: lo que falta espera la siguiente alta.
          if (esSinAlta(error)) return;
          descartadas += 1;
          this.logger.warn(
            `Mensaje en espera ${fila.id} de ${equipo.protocol} ${equipo.deviceId} descartado: ${(error as Error)?.message}`,
          );
        }
        await this.dataSource.query('DELETE FROM TelemetryPendiente WHERE Id = ?', [fila.id]);
      }
    }
    await this.dataSource.query('DELETE FROM TelemetryHuerfanos WHERE Protocol = ? AND DeviceId = ?', [
      equipo.protocol,
      equipo.deviceId,
    ]);
    this.logger.log(
      `Alta de ${equipo.protocol} ${equipo.deviceId}: ${guardadas} posiciones previas a Posiciones` +
        ` de ${Number(equipo.n)} mensajes en espera${descartadas ? ` (${descartadas} descartados)` : ''}`,
    );
  }
}

function esSinAlta(error: unknown): boolean {
  return (
    error instanceof DeviceNotFoundByImeiError ||
    error instanceof DeviceNotFoundError ||
    error instanceof DeviceImeiMissingError
  );
}
