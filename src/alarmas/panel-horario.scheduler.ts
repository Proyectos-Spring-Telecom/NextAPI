import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { nowMexicoCityAsUtcDate } from 'src/utils/datetime-mexico.util';
import { emitirSupervision, PanelHorarioEvento } from 'src/supervision/supervision.bus';
import { NotificacionesAppService } from 'src/notificaciones-app/notificaciones-app.service';
import { AlarmasGateway } from './alarmas.gateway';
import { calcularOnline, nombreClientePartes } from './alarmas-mapper';
import { SQL_PANELES_BASE } from './alarmas.service';
import { estadoPanel } from './panel-estado.util';

const TICK_MS = 60_000;
/** Al arrancar no se repiten avisos viejos: solo los que empezaron hace menos de esto. */
const AVISO_MAX_MIN = 30;

const hhmm = (d: Date) => `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;

/**
 * Horario esperado de los paneles (docs/paneles-gestion.md §6): cada minuto
 * evalúa los paneles con horario; al entrar o salir de «fuera de horario» avisa
 * en el socket `/alarmas` (`panel:fuera-horario`) y, al entrar, a la supervisión
 * de Telegram y push `panel.fuera-horario` a monitoreo (4 y 5), prioridad
 * normal. No abre incidente ni toca el panel (Israel, 10/12/2026). Al volver a
 * horario solo el socket. Un panel sin conexión no avisa: su estado no está al día.
 */
@Injectable()
export class PanelHorarioScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PanelHorarioScheduler.name);
  private timer?: NodeJS.Timeout;
  private enTick = false;
  /** Último estado por panel: «tipo|desde» o '' si está dentro de horario. */
  private readonly estado = new Map<number, string>();

  constructor(
    private readonly ds: DataSource,
    private readonly gateway: AlarmasGateway,
    private readonly config: ConfigService,
    @Optional() private readonly notificaciones?: NotificacionesAppService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(ahora: Date = nowMexicoCityAsUtcDate()): Promise<void> {
    if (this.enTick) return;
    this.enTick = true;
    try {
      const threshold = Number(this.config.get<number>('SIA_OFFLINE_THRESHOLD_MS') ?? 600_000);
      const filas = (await this.ds.query(
        `${SQL_PANELES_BASE} AND EXISTS (SELECT 1 FROM PanelHorarios ph WHERE ph.IdPanel = p.IdDispositivo)`,
      )) as any[];
      const vistos = new Set<number>();
      for (const f of filas) {
        const id = Number(f.IdDispositivo);
        vistos.add(id);
        const e = estadoPanel(f.EstadoArmado, null, ahora, f.Horario);
        const clave = e.fueraDeHorario ? `${e.fueraDeHorario.tipo}|${e.fueraDeHorario.desde}` : '';
        const previa = this.estado.get(id);
        this.estado.set(id, clave);
        if (clave === (previa ?? '')) continue;
        this.gateway.emitFueraDeHorario(id, e.fueraDeHorario);
        if (!e.fueraDeHorario || !calcularOnline(f.UltimoHeartbeat, threshold)) continue;
        const desde = new Date(e.fueraDeHorario.desde);
        if (ahora.getTime() - desde.getTime() > AVISO_MAX_MIN * 60_000) continue;
        const aviso: PanelHorarioEvento = {
          idPanel: id,
          tipo: e.fueraDeHorario.tipo,
          hora: hhmm(desde),
          horaArmado: e.fueraDeHorario.horaArmado,
          horaDesarmado: e.fueraDeHorario.horaDesarmado,
          toleranciaMin: e.fueraDeHorario.toleranciaMin,
          inmueble: f.Inmueble ?? f.Nombre ?? null,
          cliente: nombreClientePartes(f.ClienteNombre, f.ClienteApellidoPaterno, f.ClienteApellidoMaterno),
          armadoPor: e.armadoPor,
          armadoPorNombre: e.armadoPorNombre,
        };
        emitirSupervision('panel-horario', aviso);
        if (f.IdInstalacion != null) {
          const fh = e.fueraDeHorario;
          void this.notificaciones?.publicar({
            type: 'panel.fuera-horario',
            idInstalacion: Number(f.IdInstalacion),
            eventId: `fh:${id}:${fh.desde}`,
            data: {
              noArmado: fh.tipo === 'no_armado',
              tipo: fh.tipo,
              horaArmado: fh.horaArmado,
              horaDesarmado: fh.horaDesarmado,
              desde: fh.desde,
              toleranciaMin: fh.toleranciaMin,
              inmueble: aviso.inmueble,
            },
          });
        }
      }
      // Se quitó el horario: deja de contar como fuera de horario.
      for (const [id, clave] of this.estado) {
        if (vistos.has(id)) continue;
        this.estado.delete(id);
        if (clave) this.gateway.emitFueraDeHorario(id, null);
      }
    } catch (error) {
      this.logger.error(`Horario de paneles: ${(error as Error)?.message}`);
    } finally {
      this.enTick = false;
    }
  }
}
