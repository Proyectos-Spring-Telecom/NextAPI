import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { ComandosDispositivo } from 'src/entities/ComandosDispositivo';
import { Dispositivos } from 'src/entities/Dispositivos';
import { Instalaciones } from 'src/entities/Instalaciones';
import { EnumModulos, EnumRoles, EnumTipoDispositivo, EstatusEnum, TipoOrigenIncidente } from 'src/common/estatus.enum';
import { PARO_ACEPTACION_VERSION } from './paro-aceptacion';
import { IncidentesService } from 'src/incidentes/incidentes.service';
import { emitirSupervision } from 'src/supervision/supervision.bus';
import { BitacoraLoggerService } from 'src/bitacora/bitacora.service';
import { EstatusEnumBitcora } from 'src/common/ApiResponse';
import { TenantFilterService, type UsuarioAlcance } from 'src/common/tenant-filter/tenant-filter.service';
import { fechaPared, nowMexicoCityAsUtcDate } from 'src/utils/datetime-mexico.util';
import { ComandosService } from './comandos.service';
import { comandoParo, TIPO_PARO } from './comandos-suntech';
import { itemComando } from './item-comando';
import type { ParoMotorDto } from './dto/paro-motor.dto';
import { filaFunciones, funcionesEquipo } from 'src/instalaciones/funciones/funciones-instalacion.util';

const PROTOCOLO = 'suntech';
/** Marca de CatMarcas cuyos AVL atiende springSuntech. */
const MARCA_SUNTECH = 'suntech';
/** Una posición más vieja que esto no dice si el vehículo va en movimiento. */
const POSICION_RECIENTE_MS = 15 * 60_000;

type Equipo = { idDispositivo: number; imei: string };

const f = (d: unknown) => (d ? fechaPared(new Date(d as string)) : null);

/**
 * Paro de motor de los rastreadores Suntech desde Next (salida 1 del equipo).
 * El comando vence en minutos (PARO_MOTOR_VIGENCIA_MIN): un paro no debe
 * llegarle horas después a un vehículo que ya está en otra situación. Cada
 * solicitud guarda usuario y motivo en ParoMotorSolicitudes; el estado de la
 * salida lo reporta el equipo en cada posición (ParoMotorEstado), también
 * cuando el paro se mandó por SMS.
 */
@Injectable()
export class ParoMotorService {
  private readonly logger = new Logger(ParoMotorService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
    private readonly tenantFilter: TenantFilterService,
    private readonly comandos: ComandosService,
    @Optional() private readonly moduleRef?: ModuleRef,
    @Optional() private readonly bitacora?: BitacoraLoggerService,
  ) {}

  /** Rol Cliente: aceptó el texto de responsabilidad vigente (una vez). */
  private async exigirAceptacion(alcance: UsuarioAlcance): Promise<void> {
    if (Number(alcance.rol) !== EnumRoles.CLIENTE) return;
    const [fila] = (await this.dataSource.query(
      'SELECT 1 AS ok FROM ParoMotorAceptaciones WHERE IdUsuario = ? AND Version = ?',
      [alcance.userId, PARO_ACEPTACION_VERSION],
    )) as Array<{ ok: number }>;
    if (!fila) {
      throw new ConflictException({
        message: 'Antes del primer paro hay que aceptar el texto de responsabilidad.',
        codigo: 'ACEPTACION_REQUERIDA',
        version: PARO_ACEPTACION_VERSION,
      });
    }
  }

  /**
   * Paro activado por el cliente: incidente abierto para que monitoreo lo vea al
   * momento (avisarConsola). Si falla, el paro ya salió: solo se registra.
   */
  private async avisarMonitoreo(alcance: UsuarioAlcance, equipo: Equipo, motivo: string, enMovimiento: boolean): Promise<number | null> {
    try {
      const [pos] = (await this.dataSource.query(
        'SELECT Id AS id FROM Posiciones WHERE Imei = ? ORDER BY FechaHora DESC LIMIT 1',
        [equipo.imei],
      )) as Array<{ id: number }>;
      if (!pos) {
        this.logger.warn(`Paro del cliente sin posición para el incidente (imei=${equipo.imei})`);
        return null;
      }
      const incidentes = this.moduleRef?.get(IncidentesService, { strict: false });
      if (!incidentes) return null;
      const r = await incidentes.create(
        {
          tipoOrigen: TipoOrigenIncidente.POSICION,
          idPosicion: Number(pos.id),
          descripcion: `Paro de motor activado por el cliente desde NextApp${enMovimiento ? ' (en movimiento)' : ''}. Motivo: ${motivo}`,
        } as never,
        Number(alcance.idCliente),
        Number(alcance.rol),
        Number(alcance.userId),
      );
      return Number((r as { data?: { id?: number } })?.data?.id ?? null) || null;
    } catch (e) {
      this.logger.error(`No se pudo abrir el incidente del paro (imei=${equipo.imei}): ${(e as Error)?.message}`);
      return null;
    }
  }

  private vigenciaMs(): number {
    const min = Number(this.config.get('PARO_MOTOR_VIGENCIA_MIN') ?? 10);
    return (Number.isFinite(min) && min > 0 ? min : 10) * 60_000;
  }

  private velocidadMaxima(): number {
    const v = Number(this.config.get('PARO_MOTOR_VELOCIDAD_MAX_KMH') ?? 20);
    return Number.isFinite(v) && v >= 0 ? v : 20;
  }

  /** Instalación activa de un AVL Suntech, visible para el usuario. */
  private async equipoSuntech(alcance: UsuarioAlcance, idInstalacion: number): Promise<Equipo> {
    await this.tenantFilter.assertInstalacionVisible(alcance, idInstalacion);
    const inst = await this.dataSource.manager.findOne(Instalaciones, {
      where: { id: idInstalacion, estatus: EstatusEnum.ACTIVO },
      select: { id: true, idDispositivo: true },
    });
    if (!inst || inst.idDispositivo == null) throw new NotFoundException('Instalación no encontrada');
    const disp = await this.dataSource.manager.findOne(Dispositivos, {
      where: { id: inst.idDispositivo },
      select: { id: true, idTipoDispositivo: true, idModelo: true, imei: true },
    });
    if (!disp || Number(disp.idTipoDispositivo) !== EnumTipoDispositivo.AVL) {
      throw new BadRequestException('El paro de motor desde Next es solo para rastreadores Suntech');
    }
    const [marca] = (await this.dataSource.query(
      `SELECT ma.Nombre AS nombre FROM CatModelos mo JOIN CatMarcas ma ON ma.Id = mo.IdCatMarcas WHERE mo.Id = ?`,
      [disp.idModelo],
    )) as Array<{ nombre: string }>;
    if (String(marca?.nombre ?? '').trim().toLowerCase() !== MARCA_SUNTECH) {
      throw new BadRequestException('El paro de motor desde Next es solo para rastreadores Suntech');
    }
    const imei = String(disp.imei ?? '').trim();
    if (!imei) throw new BadRequestException('El equipo no tiene IMEI (DEV_ID)');
    return { idDispositivo: Number(disp.id), imei };
  }

  async enviar(alcance: UsuarioAlcance, idInstalacion: number, dto: ParoMotorDto) {
    const activar = dto.accion === 'activar';
    const motivo = String(dto.motivo ?? '').trim();
    if (motivo.length < 5) throw new BadRequestException('El motivo es obligatorio (mínimo 5 caracteres)');
    const equipo = await this.equipoSuntech(alcance, idInstalacion);
    await this.exigirAceptacion(alcance);
    const fila = await filaFunciones(this.dataSource, idInstalacion);
    if (!fila || !funcionesEquipo(fila).paroMotor) {
      throw new ConflictException({
        message: 'El paro de motor no está habilitado en esta instalación (modelo o instalación). Operación lo enciende en Funciones.',
        codigo: 'PARO_NO_HABILITADO',
      });
    }

    let enMovimiento = false;
    if (activar) {
      const [ultima] = (await this.dataSource.query(
        'SELECT Velocidad AS velocidad, FechaHora AS fechaHora FROM UltimaPosicion WHERE Imei = ?',
        [equipo.imei],
      )) as Array<{ velocidad: number | null; fechaHora: Date | string | null }>;
      const reciente =
        ultima?.fechaHora != null &&
        nowMexicoCityAsUtcDate().getTime() - new Date(ultima.fechaHora).getTime() <= POSICION_RECIENTE_MS;
      const velocidad = Number(ultima?.velocidad ?? 0);
      enMovimiento = reciente && velocidad > this.velocidadMaxima();
      if (enMovimiento && dto.confirmarEnMovimiento !== true) {
        throw new ConflictException({
          message: `El vehículo va a ${velocidad} km/h. Para activar el paro en movimiento, confírmalo con confirmarEnMovimiento: true.`,
          velocidad,
          codigo: 'EN_MOVIMIENTO',
        });
      }
    }

    const ids = await this.dataSource.transaction(async (m) => {
      const creados = await this.comandos.encolar(
        {
          idDispositivo: equipo.idDispositivo,
          protocolo: PROTOCOLO,
          comandos: [comandoParo(activar)],
          idUsuario: alcance.userId,
          vigenciaMs: this.vigenciaMs(),
        },
        m,
      );
      await m.query(
        `INSERT INTO ParoMotorSolicitudes (IdComando, IdInstalacion, IdDispositivo, Accion, Motivo, IdUsuario, EnMovimiento, FechaCreacion)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [creados[0], idInstalacion, equipo.idDispositivo, dto.accion, motivo, alcance.userId ?? null, enMovimiento ? 1 : 0, nowMexicoCityAsUtcDate()],
      );
      return creados;
    });
    await this.comandos.publicar(ids);
    const idIncidente =
      activar && Number(alcance.rol) === EnumRoles.CLIENTE ? await this.avisarMonitoreo(alcance, equipo, motivo, enMovimiento) : null;
    try {
      await this.bitacora?.logToBitacora(
        'Paro de motor',
        `${activar ? 'Paro de motor activado' : 'Paro de motor quitado'} en la instalación ID: ${idInstalacion} (comando ${ids[0]}). Motivo: ${motivo}`,
        activar ? 'PARO_ACTIVAR' : 'PARO_QUITAR',
        { idInstalacion, idDispositivo: equipo.idDispositivo, imei: equipo.imei, accion: dto.accion, motivo, enMovimiento, idComando: ids[0], idIncidente, rol: alcance.rol },
        Number(alcance.userId),
        EnumModulos.INSTALACIONES,
        EstatusEnumBitcora.SUCCESS,
      );
    } catch (e) {
      this.logger.error(`No se pudo escribir el paro en la bitácora: ${(e as Error)?.message}`);
    }
    emitirSupervision('paro', {
      idComando: ids[0],
      idInstalacion,
      accion: dto.accion,
      motivo,
      enMovimiento,
      idUsuario: alcance.userId != null ? Number(alcance.userId) : null,
      rol: alcance.rol != null ? Number(alcance.rol) : null,
      idIncidente,
    });
    return {
      status: 'success',
      message: activar
        ? 'Paro enviado; el equipo lo aplica en cuanto lo recibe (si está desconectado, al reconectarse antes de que venza).'
        : 'Se mandó quitar el paro; el equipo lo aplica en cuanto lo recibe.',
      data: { comando: ids[0], venceEnMinutos: this.vigenciaMs() / 60_000, idIncidente },
    };
  }

  /** Estado de la salida que reporta el equipo y los paros mandados desde Next. */
  async estado(alcance: UsuarioAlcance, idInstalacion: number) {
    const equipo = await this.equipoSuntech(alcance, idInstalacion);
    const [estado] = (await this.dataSource.query(
      'SELECT Activo AS activo, FechaHora AS desde, FechaActualizacion AS actualizado FROM ParoMotorEstado WHERE Imei = ?',
      [equipo.imei],
    )) as Array<{ activo: number; desde: Date; actualizado: Date }>;

    const comandos = await this.dataSource.getRepository(ComandosDispositivo).find({
      where: { idDispositivo: equipo.idDispositivo, tipo: TIPO_PARO },
      order: { id: 'DESC' },
      take: 50,
    });
    const solicitudes = comandos.length
      ? ((await this.dataSource.query(
          `SELECT s.IdComando AS idComando, s.Accion AS accion, s.Motivo AS motivo, s.EnMovimiento AS enMovimiento,
                  CONCAT_WS(' ', u.Nombre, u.ApellidoPaterno) AS usuario
             FROM ParoMotorSolicitudes s LEFT JOIN Usuarios u ON u.Id = s.IdUsuario
            WHERE s.IdComando IN (?)`,
          [comandos.map((c) => Number(c.id))],
        )) as Array<{ idComando: number; accion: string; motivo: string; enMovimiento: number; usuario: string | null }>)
      : [];
    const porId = new Map(solicitudes.map((s) => [Number(s.idComando), s]));

    // Para mandar el paro por SMS cuando el equipo no tiene conexión: solo operación (1–5).
    let sim: { numeroTelefono: string } | null = null;
    if (Number(alcance.rol) >= EnumRoles.SA && Number(alcance.rol) <= EnumRoles.MONITOREO) {
      const [r] = (await this.dataSource.query(
        `SELECT s.NumeroTelefono AS numeroTelefono FROM Instalaciones i JOIN Sims s ON s.Id = i.IdSim WHERE i.Id = ? AND i.Estatus = 1`,
        [idInstalacion],
      )) as Array<{ numeroTelefono: string | null }>;
      sim = r?.numeroTelefono ? { numeroTelefono: String(r.numeroTelefono) } : null;
    }
    return {
      data: {
        sim,
        // null = el equipo todavía no reporta su salida (socket sin el campo Paro o sin posición desde el despliegue).
        paro: estado ? { activo: Number(estado.activo) === 1, desde: f(estado.desde), actualizado: f(estado.actualizado) } : null,
        comandos: comandos.map((c) => {
          const s = porId.get(Number(c.id));
          return {
            ...itemComando(c),
            accion: s?.accion ?? (c.contenido === 'PARO,1' ? 'activar' : 'quitar'),
            motivo: s?.motivo ?? null,
            usuario: s?.usuario ?? null,
            enMovimiento: Number(s?.enMovimiento ?? 0) === 1,
          };
        }),
      },
    };
  }
}
