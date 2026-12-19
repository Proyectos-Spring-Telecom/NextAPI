import { avisaAMonitoreo } from './notificaciones-app.util';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ModuleRef } from '@nestjs/core';
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import { RabbitMqConnectionService } from 'src/messaging/core/rabbitmq.connection.service';
import { MonitoreoGateway } from 'src/monitoreo/monitoreo.gateway';
import { kindDeProducto, soloMonitoreo, TipoNotificacion } from './notificaciones-app.util';

export type AvisoNotificacion = {
  type: TipoNotificacion;
  /** Instalación del aviso; si no viene, se busca la activa del IMEI. */
  idInstalacion?: number | null;
  imei?: string | null;
  position?: { lat: number | null; lng: number | null; velocidad?: number | null } | null;
  data?: Record<string, unknown>;
  /** Id estable del aviso (p. ej. por transición) para que push y socket se dedupliquen; si no viene, UUID. */
  eventId?: string;
};

type Contexto = {
  idInstalacion: number;
  idProducto: number;
  idCliente: number;
  idTipoProducto: number;
  codigoTipoDispositivo: string | null;
  label: string | null;
};

/**
 * Publica los avisos para el motor de push de NextApp en `telemetry.notificaciones`
 * (routing key `notificacion.<type>`), con los destinatarios ya calculados:
 * usuarios activos rol 6 del cliente de la instalación o de sus padres, y rol 9
 * con la instalación asignada (los mismos permisos de /monitoreo/list).
 * Apagado salvo `NOTIFICACIONES_APP_ENABLED=true`. Nunca lanza: un aviso perdido
 * no debe frenar la ingesta, un incidente ni el scheduler.
 */
@Injectable()
export class NotificacionesAppService {
  private readonly logger = new Logger(NotificacionesAppService.name);
  private rabbit: RabbitMqConnectionService | null | undefined;
  private gateway: MonitoreoGateway | null | undefined;

  constructor(
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
    private readonly moduleRef: ModuleRef,
  ) {}

  get activo(): boolean {
    return String(this.config.get('NOTIFICACIONES_APP_ENABLED') ?? 'false').toLowerCase() === 'true';
  }

  async publicar(aviso: AvisoNotificacion): Promise<boolean> {
    if (!this.activo) return false;
    const quien = `instalacion=${aviso.idInstalacion ?? '-'} imei=${aviso.imei ?? '-'}`;
    try {
      const ctx = await this.contexto(aviso);
      if (!ctx) {
        this.logger.log(`Aviso ${aviso.type} ${quien}: sin instalación activa, no se publica`);
        return false;
      }
      const kind = kindDeProducto(ctx.idTipoProducto);
      if (!kind) {
        this.logger.log(`Aviso ${aviso.type} ${quien}: tipo de producto ${ctx.idTipoProducto} sin avisos, no se publica`);
        return false;
      }
      const recipients = soloMonitoreo(aviso.type)
        ? await this.monitoreo()
        : await this.destinatarios(ctx, avisaAMonitoreo(aviso));
      if (!recipients.length) {
        this.logger.log(`Aviso ${aviso.type} ${quien}: sin destinatarios, no se publica`);
        return false;
      }
      const evento = {
        eventId: aviso.eventId ?? randomUUID(),
        occurredAt: new Date().toISOString(),
        type: aviso.type,
        recipients,
        device: {
          idInstalacion: ctx.idInstalacion,
          idProducto: ctx.idProducto,
          kind,
          codigoTipoDispositivo: ctx.codigoTipoDispositivo,
          label: ctx.label,
        },
        // Alerta de IA: directo a la pestaña «Alertas IA» de la cámara; el resto, al detalle de la unidad.
        deepLink:
          aviso.type === 'alerta.ia'
            ? `/camara/${ctx.idInstalacion}?tab=alertas`
            : aviso.type === 'alarma.panel' || aviso.type === 'panel.fuera-horario'
              ? `/panel/${ctx.idInstalacion}`
              : `/vehicle/${ctx.idInstalacion}`,
        position: aviso.position ?? null,
        data: aviso.data ?? {},
      };
      // App abierta: por Socket.IO a la sala de cada destinatario. App cerrada: Web Push (RabbitMQ → motor).
      this.socket()?.emitNotificacion(recipients, evento);
      const ok = this.canal()?.publicarNotificacion(`notificacion.${aviso.type}`, evento) ?? false;
      if (!ok) this.logger.warn(`Aviso ${aviso.type} instalacion=${ctx.idInstalacion} sin publicar (RabbitMQ no disponible)`);
      else this.logger.log(`Aviso ${aviso.type} instalacion=${ctx.idInstalacion} publicado a usuarios ${recipients.join(',')} (${evento.eventId})`);
      return ok;
    } catch (error) {
      this.logger.warn(`Aviso ${aviso.type} no publicado: ${(error as Error)?.message}`);
      return false;
    }
  }

  /** Varios avisos de la misma unidad (p. ej. detenido y apagado en la misma posición). */
  async publicarVarios(tipos: TipoNotificacion[], base: Omit<AvisoNotificacion, 'type'>): Promise<void> {
    for (const type of tipos) await this.publicar({ ...base, type });
  }

  private socket(): MonitoreoGateway | null {
    if (this.gateway === undefined) {
      try {
        this.gateway = this.moduleRef.get(MonitoreoGateway, { strict: false });
      } catch {
        this.gateway = null;
      }
    }
    return this.gateway ?? null;
  }

  private canal(): RabbitMqConnectionService | null {
    if (this.rabbit === undefined) {
      try {
        this.rabbit = this.moduleRef.get(RabbitMqConnectionService, { strict: false });
      } catch {
        this.rabbit = null;
      }
    }
    return this.rabbit ?? null;
  }

  private async contexto(aviso: AvisoNotificacion): Promise<Contexto | null> {
    const porInstalacion = aviso.idInstalacion != null;
    if (!porInstalacion && !aviso.imei) return null;
    const [fila]: Array<Record<string, unknown>> = await this.dataSource.query(
      `SELECT i.Id AS idInstalacion, i.IdProducto AS idProducto, i.IdCliente AS idCliente,
              p.IdTipoProducto AS idTipoProducto, td.Codigo AS codigo,
              -- Mismo nombre que muestra la app: vehículo = económico (o placa),
              -- persona = su nombre, activo = económico del equipo.
              COALESCE(NULLIF(v.NumeroEconomico, ''), NULLIF(v.Placa, ''), NULLIF(per.Nombre, ''),
                       NULLIF(inm.Inmueble, ''), NULLIF(d.Eco, ''), NULLIF(a.Nombre, ''), p.Nombre) AS label
         FROM Instalaciones i
         JOIN Productos p ON p.Id = i.IdProducto
         JOIN Dispositivos d ON d.Id = i.IdDispositivo
         LEFT JOIN CatTipoDispositivo td ON td.Id = d.IdTipoDispositivo
         LEFT JOIN Vehiculos v ON v.IdProducto = i.IdProducto AND v.IdCliente = i.IdCliente
         LEFT JOIN Personas per ON per.IdProducto = i.IdProducto AND per.IdCliente = i.IdCliente
         LEFT JOIN Activos a ON a.IdProducto = i.IdProducto AND a.IdCliente = i.IdCliente
         LEFT JOIN Inmuebles inm ON inm.IdProducto = i.IdProducto AND inm.IdCliente = i.IdCliente
        WHERE i.Estatus = 1 AND ${porInstalacion ? 'i.Id = ?' : 'd.Imei = ?'}
        ORDER BY i.Id DESC
        LIMIT 1`,
      [porInstalacion ? aviso.idInstalacion : aviso.imei],
    );
    if (!fila) return null;
    return {
      idInstalacion: Number(fila.idInstalacion),
      idProducto: Number(fila.idProducto),
      idCliente: Number(fila.idCliente),
      idTipoProducto: Number(fila.idTipoProducto),
      codigoTipoDispositivo: fila.codigo != null ? String(fila.codigo) : null,
      label: fila.label != null ? String(fila.label) : null,
    };
  }

  /** Monitoreo activo (roles 4 y 5). */
  private async monitoreo(): Promise<number[]> {
    const filas: Array<{ id: string | number }> = await this.dataSource.query(
      'SELECT Id AS id FROM Usuarios WHERE Estatus = 1 AND IdRol IN (4, 5)',
    );
    return filas.map((f) => Number(f.id));
  }

  /** Usuarios 6 (cliente de la instalación o sus padres) y 9 (asignados), activos; y monitoreo (4, 5) en los críticos. */
  private async destinatarios(ctx: Contexto, conMonitoreo = false): Promise<number[]> {
    const ancestros: number[] = [];
    let actual: number | null = ctx.idCliente;
    while (actual != null && actual > 0 && !ancestros.includes(actual) && ancestros.length < 50) {
      ancestros.push(actual);
      const [c]: Array<{ idPadre: string | number | null }> = await this.dataSource.query(
        'SELECT IdPadre AS idPadre FROM Clientes WHERE Id = ?',
        [actual],
      );
      actual = c?.idPadre != null ? Number(c.idPadre) : null;
    }
    const filas: Array<{ id: string | number }> = await this.dataSource.query(
      `SELECT u.Id AS id FROM Usuarios u
        WHERE u.Estatus = 1
          AND ((u.IdRol = 6 AND u.IdCliente IN (${ancestros.map(() => '?').join(',')}))
            OR (u.IdRol = 9 AND EXISTS (SELECT 1 FROM UsuariosInstalaciones ui
                                         WHERE ui.IdUsuario = u.Id AND ui.IdInstalacion = ? AND ui.Estatus = 1))
            ${conMonitoreo ? 'OR u.IdRol IN (4, 5)' : ''})`,
      [...ancestros, ctx.idInstalacion],
    );
    return [...new Set(filas.map((f) => Number(f.id)))];
  }
}
