import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { nowMexicoCityAsUtcDate } from 'src/utils/datetime-mexico.util';

/**
 * Estado del paro de motor (salida 1 de los Suntech) que reporta cada
 * posición en `Paro` (1 activo, 0 libre). Solo escribe cuando cambia; la
 * fecha es desde cuándo está así (hora del equipo). Un error aquí nunca
 * frena la ingesta: se registra una vez.
 */
@Injectable()
export class ParoEstadoService {
  private readonly logger = new Logger(ParoEstadoService.name);
  private readonly ultimo = new Map<string, number>();
  private ultimoError: string | null = null;

  constructor(private readonly dataSource: DataSource) {}

  async registrar(imei: string, paro: unknown, fechaHora: Date | null): Promise<void> {
    if ((paro !== 0 && paro !== 1) || !fechaHora || !Number.isFinite(fechaHora.getTime())) return;
    if (this.ultimo.get(imei) === paro) return;
    try {
      // FechaHora se mueve solo si el valor cambia con una trama más nueva; Activo la sigue.
      await this.dataSource.query(
        `INSERT INTO ParoMotorEstado (Imei, Activo, FechaHora, FechaActualizacion) VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           FechaHora = IF(VALUES(Activo) <> Activo AND VALUES(FechaHora) >= FechaHora, VALUES(FechaHora), FechaHora),
           Activo = IF(FechaHora = VALUES(FechaHora), VALUES(Activo), Activo),
           FechaActualizacion = VALUES(FechaActualizacion)`,
        [imei, paro, fechaHora, nowMexicoCityAsUtcDate()],
      );
      this.ultimo.set(imei, paro);
      this.ultimoError = null;
    } catch (error) {
      const msg = (error as Error)?.message ?? String(error);
      if (msg !== this.ultimoError) this.logger.warn(`Estado del paro de ${imei} sin guardar: ${msg}`);
      this.ultimoError = msg;
    }
  }
}
