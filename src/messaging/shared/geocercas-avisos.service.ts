import { NotificacionesAppService } from 'src/notificaciones-app/notificaciones-app.service';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { TIPOS_DISPOSITIVO_GEOCERCA } from 'src/common/estatus.enum';
import { extractOuterRings } from './estado-geocerca.util';
import { dentroDeAlgunPoligono } from './geocercas-avisos.util';
import type { PosicionParaPuntos } from './puntos-interes-avisos.service';
import { WebhooksClienteService } from 'src/webhooks-cliente/webhooks-cliente.service';
import { fechaPared } from 'src/utils/datetime-mexico.util';

/**
 * Entrada y salida de las geocercas ligadas al vehículo (`ProductosGeocerca`),
 * para el reporte de entradas y salidas (docs/fis-fiber, ruta del back §3.3).
 * Lo llama el ingest FUERA de su transacción y sin esperar: un error se
 * registra y nunca afecta la llegada de datos. No toca el Estado 8 (eso lo
 * sigue haciendo el ingest) ni abre incidentes.
 *
 * El estado (dentro/fuera) es del vehículo en cada geocerca (`EstadoGeocerca`):
 * sus equipos lo comparten y una posición más vieja que la que fijó el estado
 * no lo cambia. La primera posición fija el estado; si da fuera, también es salida.
 */
@Injectable()
export class GeocercasAvisosService {
  private readonly logger = new Logger(GeocercasAvisosService.name);

  constructor(
    private readonly dataSource: DataSource,
    @Optional() private readonly webhooks?: WebhooksClienteService,
    @Optional() private readonly notificaciones?: NotificacionesAppService,
  ) {}

  async evaluar(p: PosicionParaPuntos): Promise<void> {
    try {
      const lat = Number(p.lat);
      const lng = Number(p.lng);
      if (!TIPOS_DISPOSITIVO_GEOCERCA.includes(Number(p.idTipoDispositivo))) return;
      if (p.lat == null || p.lng == null) return;
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0))
        return;
      if (Math.abs(lat) > 90 || Math.abs(lng) > 180 || !(p.fechaHora instanceof Date))
        return;

      const geocercas: Array<{ id: string; geocerca: unknown; idProducto: string }> =
        await this.dataSource.query(
          `SELECT g.Id AS id, g.Geocerca AS geocerca, i.IdProducto AS idProducto
           FROM Instalaciones i
           JOIN ProductosGeocerca pg ON pg.IdProducto = i.IdProducto AND pg.Estatus = 1
           JOIN Geocercas g ON g.Id = pg.IdGeocerca AND g.Estatus = 1
          WHERE i.Id = ?`,
          [p.idInstalacion],
        );
      for (const g of geocercas) {
        // Todos los polígonos de la geocerca (un MultiPolygon cuenta como una sola zona).
        const rings = extractOuterRings(
          typeof g.geocerca === 'string' ? JSON.parse(g.geocerca) : g.geocerca,
        );
        if (!rings.length) continue;
        const dentro = dentroDeAlgunPoligono(lng, lat, rings);
        if (dentro == null) continue;
        await this.aplicar(p, Number(g.idProducto), Number(g.id), dentro, lat, lng);
      }
    } catch (error) {
      this.logger.warn(
        `[Geocercas] no se pudo evaluar instalacion=${p.idInstalacion} posicion=${p.idPosicion}: ${(error as Error)?.message}`,
      );
    }
  }

  private async aplicar(
    p: PosicionParaPuntos,
    idProducto: number,
    idGeocerca: number,
    dentro: boolean,
    lat: number,
    lng: number,
  ): Promise<void> {
    const valor = dentro ? 1 : 0;
    const fecha = p.fechaHora as Date;
    // La primera vez fija el estado. Si ya está fuera (geocerca creada o
    // editada con la unidad afuera) cuenta como salida, igual que el Estado 8
    // y el incidente que esa misma posición abre: una vez por vehículo y geocerca.
    const nuevo = await this.dataSource.query(
      'INSERT IGNORE INTO EstadoGeocerca (IdProducto, IdGeocerca, Dentro, FechaHora) VALUES (?, ?, ?, ?)',
      [idProducto, idGeocerca, valor, fecha],
    );
    const primeraEvaluacion = Number(nuevo?.affectedRows) === 1;
    if (primeraEvaluacion && dentro) return;
    if (!primeraEvaluacion && !(await this.cambio(idProducto, idGeocerca, valor, fecha))) return;
    await this.registrarEvento(p, idProducto, idGeocerca, dentro, lat, lng, primeraEvaluacion);
  }

  /** true si esta posición cambió el estado guardado (dentro <-> fuera). */
  private async cambio(idProducto: number, idGeocerca: number, valor: number, fecha: Date): Promise<boolean> {
    // Cambió (y la posición es más nueva que la que fijó el estado): una sola
    // fila gana aunque lleguen a la vez posiciones de dos equipos del vehículo.
    const cambio = await this.dataSource.query(
      `UPDATE EstadoGeocerca SET Dentro = ?, FechaHora = ?
        WHERE IdProducto = ? AND IdGeocerca = ? AND Dentro <> ? AND FechaHora < ?`,
      [valor, fecha, idProducto, idGeocerca, valor, fecha],
    );
    if (Number(cambio?.affectedRows) !== 1) {
      await this.dataSource.query(
        'UPDATE EstadoGeocerca SET FechaHora = ? WHERE IdProducto = ? AND IdGeocerca = ? AND Dentro = ? AND FechaHora < ?',
        [fecha, idProducto, idGeocerca, valor, fecha],
      );
      return false;
    }
    return true;
  }

  private async registrarEvento(
    p: PosicionParaPuntos,
    idProducto: number,
    idGeocerca: number,
    dentro: boolean,
    lat: number,
    lng: number,
    primeraEvaluacion: boolean,
  ): Promise<void> {
    const fecha = p.fechaHora as Date;
    const tipo = dentro ? 'entrada' : 'salida';
    await this.dataSource.query(
      `INSERT INTO EventosGeocerca (IdGeocerca, IdProducto, IdInstalacion, IdPosicion, Tipo, FechaHora)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [idGeocerca, idProducto, p.idInstalacion, p.idPosicion, tipo, fecha],
    );
    if (this.webhooks) {
      const [inst]: Array<{ idCliente: number; nombre: string }> =
        await this.dataSource.query(
          'SELECT i.IdCliente AS idCliente, g.Nombre AS nombre FROM Instalaciones i, Geocercas g WHERE i.Id = ? AND g.Id = ?',
          [p.idInstalacion, idGeocerca],
        );
      void this.webhooks.encolar(
        dentro ? 'geocerca.entrada' : 'geocerca.salida',
        inst?.idCliente,
        {
          idGeocerca,
          nombreGeocerca: inst?.nombre ?? null,
          idProducto,
          idInstalacion: p.idInstalacion,
          idPosicion: p.idPosicion,
          fechaHora: fechaPared(fecha),
          lat,
          lng,
          ...(primeraEvaluacion ? { primeraEvaluacion: true } : {}),
        },
      );
    }
    if (!dentro) {
      void this.notificaciones?.publicar({
        type: 'geocerca.salida',
        idInstalacion: p.idInstalacion,
        position: { lat, lng },
        data: { idGeocerca, idPosicion: p.idPosicion, ...(primeraEvaluacion ? { primeraEvaluacion: true } : {}) },
      });
    }
    this.logger.log(
      `[Geocercas] ${tipo} producto=${idProducto} geocerca=${idGeocerca} instalacion=${p.idInstalacion} posicion=${p.idPosicion}${primeraEvaluacion ? ' (primera evaluación)' : ''}`,
    );
  }
}
