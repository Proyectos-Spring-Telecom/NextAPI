import { AlertasAtendidasService } from './alertas-atendidas.service';
import {
  ConflictException,
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, FindOptionsWhere, Repository, SelectQueryBuilder } from 'typeorm';
import { TenantFilterService, type UsuarioAlcance } from 'src/common/tenant-filter/tenant-filter.service';
import {
  EnumRoles,
  EnumTipoDispositivo,
  EnumTipoProducto,
  EstatusEnum,
} from 'src/common/estatus.enum';
import { imeiToString } from 'src/common/imei.util';
import { Instalaciones } from 'src/entities/Instalaciones';
import { Posiciones } from 'src/entities/Posiciones';
import { UltimaPosicion } from 'src/entities/UltimaPosicion';
import { Dispositivos } from 'src/entities/Dispositivos';
import { PuntosInteres } from 'src/entities/PuntosInteres';
import { Usuarios } from 'src/entities/Usuarios';
import { Fotos } from 'src/entities/Fotos';
import { errorFuncionCamara, filaFunciones, funcionesEquipo, type FuncionCamara } from 'src/instalaciones/funciones/funciones-instalacion.util';
import { TelemetryIngestLog } from 'src/entities/TelemetryIngestLog';
import { Videos } from 'src/entities/Videos';
import { UsuariosInstalaciones } from 'src/entities/UsuariosInstalaciones';
import { Activos } from 'src/entities/Activos';
import { Vehiculos } from 'src/entities/Vehiculos';
import { Personas } from 'src/entities/Personas';
import { CatMarcas } from 'src/entities/CatMarcas';
import { CatModelos } from 'src/entities/CatModelos';
import { CatTipoDispositivo } from 'src/entities/CatTipoDispositivo';
import { obtenerTipoTrackcam } from 'src/dispositivos/crear-dispositivo.util';
import {
  mapPuntoInteresPlano,
  RELACIONES_PUNTO_INTERES,
} from 'src/puntos-interes/map-puntos-interes.util';
import {
  applyMonitoreoListJoins,
  applyMonitoreoListSelect,
} from './helpers/monitoreo-sql.helpers';
import { calcularDistanciaHistoricoMonitoreo } from './helpers/monitoreo-distancia.helpers';
import {
  mapContextoDesdeRow,
  mapHistoricoPosicionItem,
  parseFechaHistorico,
  errorTopeHistorico,
  formatFechaPosicion,
  HistoricoMonitoreoResponse,
} from './helpers/monitoreo-historico.helpers';
import {
  mapMonitoreoPosicionItem,
  MonitoreoPosicionItem,
  num,
} from './monitoreo.mapper';
import {
  TrackcamGatewayClient,
  TrackcamGatewayPhotoResponse,
  TrackcamGatewayVideoResponse,
} from './trackcam-gateway.client';
import { TramosInstalacionService } from 'src/motor-activos/tramos-instalacion.service';
import { condicionTramos, recortarTramos } from 'src/motor-activos/tramos-instalacion';
import { clasificarEventoIa, IDS_EVENTOS_IA } from './eventos-ia.util';
import { origenMedia } from './origen-media.util';
import { nombreEventoDe } from './monitoreo.mapper';

type TrackcamInstalacionDevice = {
  idInstalacion: number;
  idDispositivo: number;
  terminalId: string;
  imei: string;
};

export type MonitoreoListadoResponse = {
  posicion: MonitoreoPosicionItem[];
  'puntos-interes': ReturnType<typeof mapPuntoInteresPlano>[];
};

/** Ítem plano de consola (`UltimaPosicion`). */
export type ConsolaUltimaPosicionItem = {
  id: number;
  imei: string | null;
  lat: number;
  lng: number;
  estado: number | null;
  fechaHora: string | null;
  velocidad: number | null;
  direccion: number | null;
  odometro: number | null;
  ignicion: number | null;
  alarma1: number | null;
  alarma2: number | null;
  energia: number | null;
  idEvento: number | null;
  idFoto: number | null;
  fhRegistro: string | null;
  bateria: number | null;
  alimentacion: number | null;
  gps: number | null;
  gsm: number | null;
  movimiento: number | null;
  combustible: number | null;
  idFoto1: number | null;
  idFoto2: number | null;
  idFoto3: number | null;
  idVideo1: number | null;
  idVideo2: number | null;
  idVideo3: number | null;
  /** 0 GPS, 1 WiFi, 2 antena, 3 última válida; null = no informado. */
  fuentePosicion: number | null;
  /** Radio (m) de una ubicación aproximada. */
  radioM: number | null;
  idInstalacion: number | null;
  idCliente: number | null;
  idDispositivo: number | null;
};

export type ConsolaMonitoreoResponse = {
  posicion: ConsolaUltimaPosicionItem[];
};

/** Mismo shape plano que `posicion[]` del listado (sin puntos-interes). */
export type MonitoreoInstalacionesUsuariosResponse = {
  posicion: MonitoreoPosicionItem[];
};

@Injectable()
export class MonitoreoService {
  constructor(
    @InjectRepository(Instalaciones)
    private readonly instalacionesRepo: Repository<Instalaciones>,
    @InjectRepository(Posiciones)
    private readonly posicionesRepo: Repository<Posiciones>,
    @InjectRepository(UltimaPosicion)
    private readonly ultimaPosicionRepo: Repository<UltimaPosicion>,
    @InjectRepository(PuntosInteres)
    private readonly puntosInteresRepo: Repository<PuntosInteres>,
    @InjectRepository(Usuarios)
    private readonly usuariosRepo: Repository<Usuarios>,
    private readonly tenantFilter: TenantFilterService,
    private readonly trackcamGateway: TrackcamGatewayClient,
    private readonly tramos: TramosInstalacionService,
    @Optional() private readonly atendidas?: AlertasAtendidasService,
  ) { }

  /** "Enterado" de alertas 3/9/10/11 (Caso B). Cada instalación debe estar en el alcance del usuario. */
  async alertasEnterado(alcance: UsuarioAlcance, items: Array<{ idInstalacion: number; estado: number }>, comentario: string | null) {
    if (!this.atendidas) throw new InternalServerErrorException('Alertas atendidas no disponible');
    return this.atendidas.enterado(items, comentario, Number(alcance.userId) || null, async (id) => {
      await this.tenantFilter.assertInstalacionVisible(alcance, id);
    });
  }

  /** Campos de alerta atendida (Caso A/B, docs/front-next.md §38); sin servicio, todo cuenta. */
  private async conAtendidas<T extends MonitoreoPosicionItem>(items: T[]): Promise<T[]> {
    return this.atendidas ? this.atendidas.marcar(items) : items;
  }

  /**
   * Consola: filas de `UltimaPosicion` visibles según rol/tenant,
   * ordenadas de la más reciente a la más antigua (`FechaHora` DESC).
   */
  async consola(
    idUsuario: number,
    idClienteToken: number,
    rol: number,
  ): Promise<ConsolaMonitoreoResponse> {
    try {
      const qb = this.createConsolaQueryBuilder();

      const visible = await this.applyVisibilidadInstalaciones(
        qb as unknown as SelectQueryBuilder<Instalaciones>,
        idUsuario,
        idClienteToken,
        rol,
      );
      if (!visible) {
        return { posicion: [] };
      }

      qb.orderBy('up.fechaHora', 'DESC').addOrderBy('up.id', 'DESC');

      const rows = await qb.getRawMany<Record<string, unknown>>();
      return {
        posicion: rows.map((row) => this.mapConsolaUltimaPosicion(row)),
      };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw new InternalServerErrorException({
        message: 'Error al obtener consola de última posición',
        error: (error as Error)?.message,
      });
    }
  }

  /** Ítem plano de consola por IMEI (mismo shape que GET /monitoreo/consola). */
  async obtenerConsolaPorImei(
    imei: string,
  ): Promise<ConsolaUltimaPosicionItem | null> {
    const qb = this.createConsolaQueryBuilder();
    qb.andWhere('up.imei = :imei', { imei });
    const row = await qb.getRawOne<Record<string, unknown>>();
    return row ? this.mapConsolaUltimaPosicion(row) : null;
  }

  async obtenerConsolaPorInstalacion(
    idInstalacion: number,
  ): Promise<ConsolaUltimaPosicionItem | null> {
    const qb = this.createConsolaQueryBuilder();
    qb.andWhere('i.id = :idInstalacion', { idInstalacion });
    const row = await qb.getRawOne<Record<string, unknown>>();
    return row ? this.mapConsolaUltimaPosicion(row) : null;
  }

  async obtenerConsolaPorDispositivo(
    idDispositivo: number,
  ): Promise<ConsolaUltimaPosicionItem | null> {
    const qb = this.createConsolaQueryBuilder();
    qb.andWhere('d.id = :idDispositivo', { idDispositivo });
    const row = await qb.getRawOne<Record<string, unknown>>();
    return row ? this.mapConsolaUltimaPosicion(row) : null;
  }

  private createConsolaQueryBuilder() {
    return this.ultimaPosicionRepo
      .createQueryBuilder('up')
      .innerJoin(Dispositivos, 'd', 'd.imei = up.imei')
      .innerJoin(
        Instalaciones,
        'i',
        // Una última posición anterior a la instalación es de otra vigencia (§6).
        'i.idDispositivo = d.id AND i.estatus = :instActivo AND up.fechaHora >= i.vigenteDesde',
        { instActivo: EstatusEnum.ACTIVO },
      )
      .select([
        'up.id AS id',
        'CAST(up.imei AS CHAR) AS imei',
        'up.lat AS lat',
        'up.lng AS lng',
        'up.estado AS estado',
        'up.fechaHora AS fechaHora',
        'up.velocidad AS velocidad',
        'up.direccion AS direccion',
        'up.odometro AS odometro',
        'up.ignicion AS ignicion',
        'up.alarma1 AS alarma1',
        'up.alarma2 AS alarma2',
        'up.energia AS energia',
        'up.idEvento AS idEvento',
        'up.idFoto AS idFoto',
        'up.fhRegistro AS fhRegistro',
        'up.bateria AS bateria',
        'up.alimentacion AS alimentacion',
        'up.gps AS gps',
        'up.gsm AS gsm',
        'up.movimiento AS movimiento',
        'up.combustible AS combustible',
        'up.idFoto1 AS idFoto1',
        'up.idFoto2 AS idFoto2',
        'up.idFoto3 AS idFoto3',
        'up.idVideo1 AS idVideo1',
        'up.idVideo2 AS idVideo2',
        'up.idVideo3 AS idVideo3',
        'up.fuentePosicion AS fuentePosicion',
        'up.radioM AS radioM',
        'i.id AS idInstalacion',
        'i.idCliente AS idCliente',
        'd.id AS idDispositivo',
      ]);
  }

  private mapConsolaUltimaPosicion(
    row: Record<string, unknown>,
  ): ConsolaUltimaPosicionItem {
    return {
      id: Number(row.id),
      imei: imeiToString(row.imei),
      lat: Number(row.lat),
      lng: Number(row.lng),
      estado: num(row.estado),
      fechaHora: formatFechaPosicion(
        row.fechaHora as string | Date | null | undefined,
      ),
      velocidad: num(row.velocidad),
      direccion: num(row.direccion),
      odometro: num(row.odometro),
      ignicion: num(row.ignicion),
      alarma1: num(row.alarma1),
      alarma2: num(row.alarma2),
      energia: num(row.energia),
      idEvento: num(row.idEvento),
      idFoto: num(row.idFoto),
      fhRegistro: formatFechaPosicion(
        row.fhRegistro as string | Date | null | undefined,
      ),
      bateria: num(row.bateria),
      alimentacion: num(row.alimentacion),
      gps: num(row.gps),
      gsm: num(row.gsm),
      movimiento: num(row.movimiento),
      combustible: num(row.combustible),
      idFoto1: num(row.idFoto1),
      idFoto2: num(row.idFoto2),
      idFoto3: num(row.idFoto3),
      idVideo1: num(row.idVideo1),
      idVideo2: num(row.idVideo2),
      idVideo3: num(row.idVideo3),
      fuentePosicion: num(row.fuentePosicion),
      radioM: num(row.radioM),
      idInstalacion: num(row.idInstalacion),
      idCliente: num(row.idCliente),
      idDispositivo: num(row.idDispositivo),
    };
  }

  /**
   * Proxy a springTrackCam POST /gateway/photo/start.
   * Persistencia de Fotos/Posiciones: vía AMQP `jt808.position` (no duplicar aquí).
   */
  async capturarFoto(
    idInstalacion: number,
    accessToken: string,
    channelId: number | undefined,
    alcance: UsuarioAlcance,
  ): Promise<TrackcamGatewayPhotoResponse> {
    await this.tenantFilter.assertInstalacionVisible(alcance, idInstalacion);
    await this.exigirFuncionCamara(idInstalacion, 'fotos');
    const device = await this.resolveTrackcamDevice(idInstalacion);
    return this.trackcamGateway.startPhoto({
      accessToken,
      terminalId: device.terminalId,
      imei: device.imei,
      channelId,
    });
  }

  /**
   * Proxy a springTrackCam POST /gateway/video/capture.
   * Persistencia de Videos/Posiciones: vía AMQP `jt808.position` (no duplicar aquí).
   */
  async capturarVideo(
    idInstalacion: number,
    accessToken: string,
    opts: { durationSeconds?: number; channelId?: number } | undefined,
    alcance: UsuarioAlcance,
  ): Promise<TrackcamGatewayVideoResponse> {
    await this.tenantFilter.assertInstalacionVisible(alcance, idInstalacion);
    await this.exigirFuncionCamara(idInstalacion, 'camaraEnVivo');
    const device = await this.resolveTrackcamDevice(idInstalacion);
    return this.trackcamGateway.captureVideo({
      accessToken,
      terminalId: device.terminalId,
      imei: device.imei,
      durationSeconds: opts?.durationSeconds,
      channelId: opts?.channelId,
    });
  }

  /**
   * Foto a petición exige `fotos`; clip exige `camaraEnVivo` (igual que el gateway TrackCam):
   * el modelo lo soporta y la instalación lo tiene encendido.
   */
  private async exigirFuncionCamara(idInstalacion: number, funcion: FuncionCamara): Promise<void> {
    const fila = await filaFunciones(this.instalacionesRepo.manager, idInstalacion);
    if (!fila || !funcionesEquipo(fila)[funcion]) {
      throw new ConflictException(errorFuncionCamara(funcion));
    }
  }

  private async resolveTrackcamDevice(
    idInstalacion: number,
  ): Promise<TrackcamInstalacionDevice> {
    const row = await this.instalacionesRepo
      .createQueryBuilder('i')
      .innerJoin('i.idDispositivo2', 'd')
      .select([
        'i.id AS idInstalacion',
        'd.id AS idDispositivo',
        'CAST(d.imei AS CHAR) AS imei',
        'd.numeroSerie AS numeroSerie',
        'd.idTipoDispositivo AS idTipoDispositivo',
      ])
      .where('i.id = :idInstalacion', { idInstalacion })
      .andWhere('i.estatus = :activo', { activo: EstatusEnum.ACTIVO })
      .getRawOne<Record<string, unknown>>();

    if (!row) {
      throw new NotFoundException(
        'Instalación no encontrada o sin dispositivo asignado',
      );
    }

    const tipoTrackcam = await obtenerTipoTrackcam(
      this.instalacionesRepo.manager,
    );
    const idTipo = Number(row.idTipoDispositivo);
    const esTrackcam =
      idTipo === Number(tipoTrackcam.id) ||
      idTipo === EnumTipoDispositivo.TRACKCAM;

    if (!esTrackcam) {
      throw new BadRequestException(
        `La instalación no tiene dispositivo TRACKCAM (IdTipoDispositivo=${idTipo}; se espera ${tipoTrackcam.id} / codigo TRACKCAM)`,
      );
    }

    const numeroSerie = String(row.numeroSerie ?? '').trim();
    if (!numeroSerie) {
      throw new BadRequestException(
        'El dispositivo TRACKCAM no tiene NumeroSerie (terminalId JT808)',
      );
    }

    const imei = imeiToString(row.imei);
    if (!imei) {
      throw new BadRequestException(
        'El dispositivo TRACKCAM no tiene IMEI válido',
      );
    }

    return {
      idInstalacion: Number(row.idInstalacion),
      idDispositivo: Number(row.idDispositivo),
      terminalId: toJt808TerminalId(numeroSerie),
      imei,
    };
  }

  async listado(
    idUsuario: number,
    idClienteToken: number,
    rol: number,
  ): Promise<MonitoreoListadoResponse> {
    try {
      const puntosInteres = await this.listarPuntosInteresVisibles(
        idClienteToken,
        rol,
      );

      const qb = this.createListadoQueryBuilder();
      const visible = await this.applyVisibilidadInstalaciones(
        qb,
        idUsuario,
        idClienteToken,
        rol,
      );
      if (!visible) {
        return { posicion: [], 'puntos-interes': puntosInteres };
      }

      qb.orderBy(
        'COALESCE(up.fechaHora, uea.recibidoEn, pa.ultimoHeartbeat)',
        'DESC',
      ).addOrderBy('i.id', 'ASC');

      const rows = await qb.getRawMany<Record<string, unknown>>();

      return {
        posicion: await this.conAtendidas(rows.map((row) => mapMonitoreoPosicionItem(row))),
        'puntos-interes': puntosInteres,
      };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw new InternalServerErrorException({
        message: 'Error al obtener listado de monitoreo',
        error: (error as Error)?.message,
      });
    }
  }

  /**
   * Instalaciones activas del cliente asignadas (UsuariosInstalaciones) a los usuarios dados.
   * Mismo mapeo plano que GET /monitoreo/list → `posicion[]` (sin JSON anidados).
   */
  async listadoPorUsuarios(
    idCliente: number,
    idUsuarios: number[],
    idClienteToken: number,
    rol: number,
  ): Promise<MonitoreoInstalacionesUsuariosResponse> {
    try {
      const idsUsuarios = [
        ...new Set(idUsuarios.map(Number).filter((n) => n > 0)),
      ];
      if (idsUsuarios.length === 0) {
        throw new BadRequestException(
          'idUsuarios debe incluir al menos un ID válido',
        );
      }

      const scope = await this.tenantFilter.idsClientePermitidos(
        rol,
        idClienteToken,
      );
      if (!this.tenantFilter.clienteVisibleEnScope(scope, idCliente)) {
        throw new ForbiddenException('Cliente fuera de alcance');
      }
      // El cliente y sus hijos (spGetClientes): sus usuarios y sus instalaciones.
      const familia = await this.tenantFilter.getClienteHijosIds(idCliente);

      const usuariosOk = await this.usuariosRepo.count({
        where: {
          id: In(idsUsuarios),
          idCliente: In(familia),
        },
      });
      if (usuariosOk !== idsUsuarios.length) {
        throw new BadRequestException(
          'Uno o más usuarios no existen o no pertenecen al cliente indicado',
        );
      }

      const idRows = await this.instalacionesRepo
        .createQueryBuilder('i')
        .innerJoin(
          UsuariosInstalaciones,
          'ui',
          'ui.idInstalacion = i.id AND ui.idUsuario IN (:...idsUsuarios) AND ui.estatus = :uiActivo',
          { idsUsuarios, uiActivo: EstatusEnum.ACTIVO },
        )
        .select('DISTINCT i.id', 'id')
        .where('i.idCliente IN (:...familia)', { familia })
        .andWhere('i.estatus = :activo', { activo: EstatusEnum.ACTIVO })
        .getRawMany<{ id: string | number }>();

      const idsInstalacion = [
        ...new Set(
          idRows
            .map((r) => Number(r.id))
            .filter((id) => Number.isFinite(id) && id > 0),
        ),
      ];
      if (idsInstalacion.length === 0) {
        return { posicion: [] };
      }

      const qb = this.createListadoQueryBuilder();
      qb.andWhere('i.id IN (:...idsInstalacion)', { idsInstalacion })
        .orderBy(
          'COALESCE(up.fechaHora, uea.recibidoEn, pa.ultimoHeartbeat)',
          'DESC',
        )
        .addOrderBy('i.id', 'ASC');

      const rows = await qb.getRawMany<Record<string, unknown>>();

      return {
        posicion: rows.map((row) => mapMonitoreoPosicionItem(row)),
      };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw new InternalServerErrorException({
        message: 'Error al obtener instalaciones por usuarios',
        error: (error as Error)?.message,
      });
    }
  }

  /** Puntos de interés activos con el mismo alcance tenant que el módulo Puntos. */
  private async listarPuntosInteresVisibles(
    idClienteToken: number,
    rol: number,
  ): Promise<ReturnType<typeof mapPuntoInteresPlano>[]> {
    const tenant = await this.tenantFilter.forTypeOrmIdCliente(
      rol,
      idClienteToken,
    );
    if (tenant.sinAcceso) {
      return [];
    }

    const where: FindOptionsWhere<PuntosInteres> = {
      estatus: EstatusEnum.ACTIVO,
      ...(tenant.idCliente !== undefined
        ? { idCliente: tenant.idCliente }
        : {}),
    };

    const rows = await this.puntosInteresRepo.find({
      where,
      relations: [...RELACIONES_PUNTO_INTERES],
      order: { id: 'ASC' },
    });

    return rows.map((item) => mapPuntoInteresPlano(item));
  }

  /**
   * Histórico de posiciones por instalación + rango de fechas.
   * Lee `Posiciones` de cada equipo de la instalación recortadas a su tramo de vigencia.
   */
  async reporteHistorico(
    idInstalacion: number,
    fechaInicioRaw: string,
    fechaFinalRaw: string,
    alcance: UsuarioAlcance,
  ): Promise<HistoricoMonitoreoResponse> {
    // Solo instalaciones del alcance del usuario (cliente según rol; 7/9 las asignadas),
    // y solo lo que transmitió cada equipo mientras estuvo instalado en ella
    // (tramos de vigencia, docs/motor-activos.md §6).
    await this.tenantFilter.assertInstalacionVisible(alcance, idInstalacion);
    try {
      let fechaInicio: string;
      let fechaFinal: string;
      try {
        fechaInicio = parseFechaHistorico(fechaInicioRaw);
        fechaFinal = parseFechaHistorico(fechaFinalRaw);
      } catch {
        throw new BadRequestException(
          'fechaInicio / fechaFinal tienen un formato inválido',
        );
      }

      if (fechaInicio > fechaFinal) {
        throw new BadRequestException(
          'fechaInicio no puede ser posterior a fechaFinal',
        );
      }
      const tope = errorTopeHistorico(alcance.rol, fechaInicio, fechaFinal);
      if (tope) throw new BadRequestException(tope);

      const ctxRow = await this.cargarContextoInstalacion(idInstalacion);
      if (!ctxRow) {
        throw new NotFoundException('Instalación no encontrada');
      }

      const idTipoProducto = Number(ctxRow.idTipoProducto);
      if (idTipoProducto === EnumTipoProducto.INMUEBLE) {
        throw new BadRequestException(
          'El histórico GPS no aplica a inmuebles / paneles',
        );
      }

      const imei = imeiToString(ctxRow.imei);
      if (!imei) {
        throw new BadRequestException(
          'La instalación no tiene un dispositivo con IMEI asignado',
        );
      }

      const ctx = mapContextoDesdeRow(ctxRow);

      const tramos = recortarTramos(
        await this.tramos.tramosDeInstalacion(idInstalacion),
        fechaInicio,
        fechaFinal,
      );
      if (!tramos.length) {
        return { totalDistancia: 0, posiciones: [] };
      }
      const enTramos = condicionTramos('p', tramos);

      const posicionesRows = await this.posicionesRepo
        .createQueryBuilder('p')
        .leftJoin(Fotos, 'f0', 'f0.id = p.idFoto')
        .leftJoin(Fotos, 'f1', 'f1.id = p.idFoto1')
        .leftJoin(Fotos, 'f2', 'f2.id = p.idFoto2')
        .leftJoin(Fotos, 'f3', 'f3.id = p.idFoto3')
        .leftJoin(Videos, 'vid1', 'vid1.id = p.idVideo1')
        .leftJoin(Videos, 'vid2', 'vid2.id = p.idVideo2')
        .leftJoin(Videos, 'vid3', 'vid3.id = p.idVideo3')
        // Origen de la foto/clip (trigger del gateway TrackCam) desde la bitácora de ingesta.
        .leftJoin(TelemetryIngestLog, 'til', 'til.posicionId = p.id AND (p.idFoto1 IS NOT NULL OR p.idVideo1 IS NOT NULL OR p.idFoto IS NOT NULL)')
        .select([
          'p.id AS id',
          'CAST(p.imei AS CHAR) AS imei',
          'p.lat AS lat',
          'p.lng AS lng',
          'p.estado AS estado',
          `DATE_FORMAT(p.fechaHora, '%Y-%m-%dT%H:%i:%s') AS fecha`,
          'p.fechaHora AS fechaHora',
          'p.velocidad AS velocidad',
          'p.direccion AS direccion',
          'p.odometro AS odometro',
          'p.ignicion AS ignicion',
          'p.alarma1 AS alarma1',
          'p.alarma2 AS alarma2',
          'p.energia AS energia',
          'p.idEvento AS idEvento',
          'p.idFoto AS idFoto',
          'p.fhRegistro AS fhRegistro',
          'p.bateria AS bateria',
          'p.alimentacion AS alimentacion',
          'p.gps AS gps',
          'p.gsm AS gsm',
          'p.movimiento AS movimiento',
          'p.combustible AS combustible',
          'p.idFoto1 AS idFoto1',
          'p.idFoto2 AS idFoto2',
          'p.idFoto3 AS idFoto3',
          'p.idVideo1 AS idVideo1',
          'p.idVideo2 AS idVideo2',
          'p.idVideo3 AS idVideo3',
          'p.fuentePosicion AS fuentePosicion',
          'p.radioM AS radioM',
          'f0.ruta AS rutaFoto',
          'f1.ruta AS rutaFoto1',
          'f2.ruta AS rutaFoto2',
          'f3.ruta AS rutaFoto3',
          'vid1.ruta AS rutaVideo1',
          'vid2.ruta AS rutaVideo2',
          'vid3.ruta AS rutaVideo3',
          "JSON_UNQUOTE(JSON_EXTRACT(til.payloadJson, '$.trigger')) AS triggerMedia",
        ])
        .where(enTramos.sql, enTramos.params)
        .orderBy('p.fechaHora', 'DESC')
        .addOrderBy('p.id', 'DESC')
        .getRawMany<Record<string, unknown>>();

      const distancia = calcularDistanciaHistoricoMonitoreo(
        posicionesRows.map((row) => ({
          id: Number(row.id),
          lat: Number(row.lat),
          lng: Number(row.lng),
          fechaHora: row.fechaHora as Date | string,
          fuentePosicion: row.fuentePosicion == null ? null : Number(row.fuentePosicion),
          radioM: row.radioM == null ? null : Number(row.radioM),
          odometro: row.odometro == null ? null : Number(row.odometro),
        })),
        { yaOrdenadoDesc: true },
      );

      const posiciones = posicionesRows.map((row) => {
        const item = mapHistoricoPosicionItem(row, ctx);
        // Solo las posiciones con foto o clip llevan origen (alarma|solicitud|politica|otra).
        item.origen = item.rutaFoto1 || item.rutaVideo1 || item.rutaFoto
          ? origenMedia(item.estado, (row.triggerMedia as string | null) ?? null)
          : null;
        item.totalDistancia =
          distancia.acumuladoKmPorId.get(item.idPosicion!) ?? null;
        return item;
      });

      return {
        totalDistancia: distancia.totalDistanciaKm,
        posiciones,
      };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw new InternalServerErrorException({
        message: 'Error al obtener histórico de posiciones',
        error: (error as Error)?.message,
      });
    }
  }

  /**
   * Histórico de un vehículo con varias instalaciones activas (fase C): el de
   * cada instalación visible, cada punto con su fuente (clase del equipo).
   */
  /**
   * Eventos de IA de una instalación (ADAS, DSM, conducción, técnicos) en un rango:
   * mismo alcance, tramos de vigencia y tope de 31 días (roles 6 y 9) que el histórico.
   * Más reciente primero, con su clasificación, posición y fotos (solo el sobrecupo trae).
   */
  async eventosIa(idInstalacion: number, fechaInicioRaw: string, fechaFinalRaw: string, alcance: UsuarioAlcance) {
    await this.tenantFilter.assertInstalacionVisible(alcance, idInstalacion);
    let inicio: string;
    let fin: string;
    try {
      inicio = parseFechaHistorico(fechaInicioRaw);
      fin = parseFechaHistorico(fechaFinalRaw);
    } catch {
      throw new BadRequestException('fechaInicio / fechaFinal tienen un formato inválido');
    }
    if (inicio > fin) throw new BadRequestException('fechaInicio no puede ser posterior a fechaFinal');
    const tope = errorTopeHistorico(alcance.rol, inicio, fin);
    if (tope) throw new BadRequestException(tope);
    const tramos = recortarTramos(await this.tramos.tramosDeInstalacion(idInstalacion), inicio, fin);
    if (!tramos.length) return { data: [], resumen: [] };
    const enTramos = condicionTramos('p', tramos);
    const filas = await this.posicionesRepo
      .createQueryBuilder('p')
      .leftJoin(Fotos, 'f1', 'f1.id = p.idFoto1')
      .leftJoin(Fotos, 'f2', 'f2.id = p.idFoto2')
      .leftJoin(Fotos, 'f3', 'f3.id = p.idFoto3')
      .select([
        'p.id AS id', 'p.fechaHora AS fechaHora', 'p.idEvento AS idEvento', 'p.estado AS estado',
        'p.lat AS lat', 'p.lng AS lng', 'p.velocidad AS velocidad',
        'f1.ruta AS f1', 'f2.ruta AS f2', 'f3.ruta AS f3',
      ])
      .where(enTramos.sql, enTramos.params)
      .andWhere('p.idEvento IN (:...ids)', { ids: [...IDS_EVENTOS_IA] })
      .orderBy('p.fechaHora', 'DESC')
      .addOrderBy('p.id', 'DESC')
      .limit(2000)
      .getRawMany<Record<string, unknown>>();
    const conteo = new Map<number, number>();
    const data = filas.map((r) => {
      const idEvento = Number(r.idEvento);
      conteo.set(idEvento, (conteo.get(idEvento) ?? 0) + 1);
      const clase = clasificarEventoIa(idEvento)!;
      const fotos = [[1, r.f1], [2, r.f2], [3, r.f3]]
        .filter(([, u]) => typeof u === 'string' && u !== '')
        .map(([canal, url]) => ({ canal: canal as number, url: url as string }));
      return {
        idPosicion: Number(r.id),
        fechaHora: r.fechaHora,
        idEvento,
        nombreEvento: nombreEventoDe(idEvento),
        categoria: clase.categoria,
        nivel: clase.nivel,
        estado: r.estado != null ? Number(r.estado) : null,
        lat: r.lat != null ? Number(r.lat) : null,
        lng: r.lng != null ? Number(r.lng) : null,
        velocidad: r.velocidad != null ? Number(r.velocidad) : null,
        fotos,
      };
    });
    const resumen = [...conteo.entries()]
      .map(([idEvento, total]) => ({ idEvento, nombreEvento: nombreEventoDe(idEvento), ...clasificarEventoIa(idEvento)!, total }))
      .sort((a, b) => b.total - a.total);
    return { data, resumen };
  }

  async historicoProducto(
    idProducto: number,
    fechaInicioRaw: string,
    fechaFinalRaw: string,
    alcance: UsuarioAlcance,
  ) {
    // Fechas inválidas son error del pedido (400), no "sin instalaciones" (404).
    let inicio: string;
    let fin: string;
    try {
      inicio = parseFechaHistorico(fechaInicioRaw);
      fin = parseFechaHistorico(fechaFinalRaw);
    } catch {
      throw new BadRequestException('fechaInicio / fechaFinal tienen un formato inválido');
    }
    if (inicio > fin) throw new BadRequestException('fechaInicio no puede ser posterior a fechaFinal');
    const tope = errorTopeHistorico(alcance.rol, inicio, fin);
    if (tope) throw new BadRequestException(tope);
    const activas = await this.instalacionesRepo.find({
      where: { idProducto, estatus: EstatusEnum.ACTIVO },
      select: { id: true, clase: true },
      order: { id: 'ASC' },
    });
    const porFuente: Array<{ idInstalacion: number; fuente: string; totalDistancia: number; total: number }> = [];
    const posiciones: Array<HistoricoMonitoreoResponse['posiciones'][number] & { fuente: string; idInstalacionFuente: number }> = [];
    for (const inst of activas) {
      const fuente = String(inst.clase || 'AVL').toLowerCase();
      let r: HistoricoMonitoreoResponse;
      try {
        r = await this.reporteHistorico(Number(inst.id), fechaInicioRaw, fechaFinalRaw, alcance);
      } catch (error) {
        // Fuera del alcance del usuario (7/9 sin asignar) o sin histórico GPS (panel): esa fuente no aplica.
        if (error instanceof NotFoundException || error instanceof BadRequestException) continue;
        throw error;
      }
      porFuente.push({ idInstalacion: Number(inst.id), fuente, totalDistancia: r.totalDistancia, total: r.posiciones.length });
      for (const p of r.posiciones) posiciones.push({ ...p, fuente, idInstalacionFuente: Number(inst.id) });
    }
    if (!porFuente.length) {
      throw new NotFoundException('El vehículo no tiene instalaciones activas visibles con histórico');
    }
    posiciones.sort((a, b) => String(b.fecha ?? '').localeCompare(String(a.fecha ?? '')));
    return { porFuente, posiciones };
  }

  async idsInstalacionesVisibles(
    idUsuario: number,
    idClienteToken: number,
    rol: number,
  ): Promise<number[]> {
    const qb = this.instalacionesRepo
      .createQueryBuilder('i')
      .select('i.id', 'id')
      .where('i.estatus = :activo', { activo: EstatusEnum.ACTIVO });

    const visible = await this.applyVisibilidadInstalaciones(
      qb,
      idUsuario,
      idClienteToken,
      rol,
    );
    if (!visible) {
      return [];
    }

    const rows = await qb.getRawMany<{ id: string | number }>();
    return rows
      .map((row) => Number(row.id))
      .filter((id) => Number.isFinite(id));
  }

  /**
   * Fotos y videos de una posición, para el aviso `monitoreo:media`.
   * URLs públicas y absolutas (Fotos.Ruta / Videos.Ruta, sin vencimiento) con su canal (1–3; null = cámara única); null si la posición no trae media.
   */
  async mediaDePosicion(idPosicion: number): Promise<{
    idPosicion: number;
    fechaHora: Date | string | null;
    estado: number | null;
    idEvento: number | null;
    fotos: Array<{ canal: number | null; url: string }>;
    videos: Array<{ canal: number | null; url: string }>;
  } | null> {
    const [p]: Array<Record<string, unknown>> = await this.posicionesRepo.query(
      `SELECT p.Id AS id, p.FechaHora AS fechaHora, p.Estado AS estado, p.IdEvento AS idEvento,
              f0.Ruta AS f0, f1.Ruta AS f1, f2.Ruta AS f2, f3.Ruta AS f3, v1.Ruta AS v1, v2.Ruta AS v2, v3.Ruta AS v3
         FROM Posiciones p
         LEFT JOIN Fotos f0 ON f0.Id = p.IdFoto
         LEFT JOIN Fotos f1 ON f1.Id = p.IdFoto1 LEFT JOIN Fotos f2 ON f2.Id = p.IdFoto2 LEFT JOIN Fotos f3 ON f3.Id = p.IdFoto3
         LEFT JOIN Videos v1 ON v1.Id = p.IdVideo1 LEFT JOIN Videos v2 ON v2.Id = p.IdVideo2 LEFT JOIN Videos v3 ON v3.Id = p.IdVideo3
        WHERE p.Id = ?`,
      [idPosicion],
    );
    if (!p) return null;
    const conCanal = (pares: Array<[number | null, unknown]>) =>
      pares
        .filter(([, url]) => typeof url === 'string' && url !== '')
        .map(([canal, url]) => ({ canal, url: url as string }));
    // Foto1..3 / Video1..3 = canal 1..3 del mismo instante; IdFoto (sin número) = equipo de una sola cámara.
    const numeradas = conCanal([[1, p.f1], [2, p.f2], [3, p.f3]]);
    const fotos = numeradas.length ? numeradas : conCanal([[null, p.f0]]);
    const videos = conCanal([[1, p.v1], [2, p.v2], [3, p.v3]]);
    if (!fotos.length && !videos.length) return null;
    return {
      idPosicion: Number(p.id),
      fechaHora: p.fechaHora as Date | string | null,
      estado: p.estado != null ? Number(p.estado) : null,
      idEvento: p.idEvento != null ? Number(p.idEvento) : null,
      fotos,
      videos,
    };
  }

  async obtenerPorInstalacion(
    idInstalacion: number,
  ): Promise<MonitoreoPosicionItem | null> {
    const qb = this.createListadoQueryBuilder();
    qb.andWhere('i.id = :idInstalacion', { idInstalacion });
    const row = await qb.getRawOne<Record<string, unknown>>();
    return row ? (await this.conAtendidas([mapMonitoreoPosicionItem(row)]))[0] : null;
  }

  async obtenerPorDispositivo(
    idDispositivo: number,
  ): Promise<MonitoreoPosicionItem | null> {
    const qb = this.createListadoQueryBuilder();
    qb.andWhere('d.id = :idDispositivo', { idDispositivo });
    const row = await qb.getRawOne<Record<string, unknown>>();
    return row ? (await this.conAtendidas([mapMonitoreoPosicionItem(row)]))[0] : null;
  }

  async obtenerPorImei(imei: string): Promise<MonitoreoPosicionItem | null> {
    const qb = this.createListadoQueryBuilder();
    qb.andWhere('d.imei = :imei', { imei });
    const row = await qb.getRawOne<Record<string, unknown>>();
    return row ? (await this.conAtendidas([mapMonitoreoPosicionItem(row)]))[0] : null;
  }

  private async cargarContextoInstalacion(
    idInstalacion: number,
  ): Promise<Record<string, unknown> | null> {
    const qb = this.instalacionesRepo
      .createQueryBuilder('i')
      .innerJoin('i.idCliente2', 'c')
      .innerJoin('i.idProducto2', 'p')
      .leftJoin('i.idDispositivo2', 'd')
      .leftJoin(CatTipoDispositivo, 'td', 'td.id = d.idTipoDispositivo')
      .leftJoin('d.idMarca2', 'marDisp')
      .leftJoin('d.idModelo2', 'modDisp')
      .leftJoin(
        Vehiculos,
        'v',
        'v.idProducto = i.idProducto AND v.idCliente = i.idCliente',
      )
      .leftJoin(CatMarcas, 'marVeh', 'marVeh.id = v.idMarcaVehiculo')
      .leftJoin(CatModelos, 'modVeh', 'modVeh.id = v.idModeloVehiculo')
      .leftJoin(
        Activos,
        'a',
        'a.idProducto = i.idProducto AND a.idCliente = i.idCliente',
      )
      .leftJoin(
        Personas,
        'per',
        'per.idProducto = i.idProducto AND per.idCliente = i.idCliente',
      )
      .select([
        'i.id AS idInstalacion',
        'i.idCliente AS idCliente',
        'i.idProducto AS idProducto',
        'p.idTipoProducto AS idTipoProducto',
        'p.nombre AS nombreProducto',
        'p.estatus AS estatusProducto',
        'CAST(d.imei AS CHAR) AS imei',
        'd.eco AS ecoDispositivo',
        'd.numeroSerie AS numeroSerieDispositivo',
        'd.idTipoDispositivo AS idTipoDispositivo',
        'td.codigo AS codigoTipoDispositivo',
        'td.nombre AS nombreTipoDispositivo',
        'marDisp.nombre AS marcaDispositivo',
        'modDisp.nombre AS modeloDispositivo',
        'v.anio AS anio',
        'v.placa AS placas',
        'v.numeroEconomico AS economico',
        'v.numeroSerie AS numeroSerieProducto',
        'v.color AS color',
        'v.foto AS imagen',
        'marVeh.nombre AS marca',
        'modVeh.nombre AS modelo',
        'COALESCE(a.descripcion, a.nombre, per.nombre, p.nombre) AS descripcion',
        "CONCAT_WS(' ', c.nombre, c.apellidoPaterno, c.apellidoMaterno) AS nombreCompletoCliente",
      ])
      .where('i.id = :idInstalacion', { idInstalacion })
      .andWhere('i.estatus = :activo', { activo: EstatusEnum.ACTIVO });

    return (await qb.getRawOne<Record<string, unknown>>()) ?? null;
  }

  private createListadoQueryBuilder(): SelectQueryBuilder<Instalaciones> {
    const qb = this.instalacionesRepo
      .createQueryBuilder('i')
      .where('i.estatus = :activo', { activo: EstatusEnum.ACTIVO });

    applyMonitoreoListJoins(qb);
    applyMonitoreoListSelect(qb);
    // Nombres de las geocercas activas ligadas al vehículo de la instalación ("A, B"); null si no tiene.
    qb.addSelect(
      `(SELECT GROUP_CONCAT(DISTINCT g.Nombre ORDER BY g.Nombre SEPARATOR ', ')
          FROM ProductosGeocerca pg
          JOIN Geocercas g ON g.Id = pg.IdGeocerca AND g.Estatus = 1
         WHERE pg.IdProducto = i.IdProducto AND pg.Estatus = 1)`,
      'geocercas',
    );
    // Episodio abierto de sin reporte, si no ha llegado nada desde que se abrió.
    qb.addSelect(
      `(SELECT e.UltimaFechaHora FROM SinReporteEpisodios e
         WHERE e.IdInstalacion = i.Id AND e.Abierto = 1 AND e.UltimoRegistro >= up.FHRegistro
         LIMIT 1)`,
      'sinReporteDesde',
    );
    return qb;
  }

  private async applyVisibilidadInstalaciones(
    qb: SelectQueryBuilder<Instalaciones>,
    idUsuario: number,
    idClienteToken: number,
    rol: number,
  ): Promise<boolean> {
    const rolNum = Number(rol);

    if (
      rolNum === EnumRoles.OPERADOR ||
      rolNum === EnumRoles.USUARIO
    ) {
      qb.innerJoin(
        UsuariosInstalaciones,
        'ui',
        'ui.idInstalacion = i.id AND ui.idUsuario = :idUsuario AND ui.estatus = :uiActivo',
        { idUsuario, uiActivo: EstatusEnum.ACTIVO },
      );
      return true;
    }

    const tenant = await this.tenantFilter.forTypeOrmIdCliente(
      rol,
      idClienteToken,
    );
    if (tenant.sinAcceso) {
      return false;
    }

    if (tenant.idCliente !== undefined) {
      if (typeof tenant.idCliente === 'number') {
        qb.andWhere('i.idCliente = :idCliente', {
          idCliente: tenant.idCliente,
        });
      } else {
        const ids = this.extractInValues(tenant.idCliente);
        if (ids.length === 0) {
          return false;
        }
        qb.andWhere('i.idCliente IN (:...idsCliente)', {
          idsCliente: ids,
        });
      }
    }

    return true;
  }

  private extractInValues(op: ReturnType<typeof In>): number[] {
    const anyOp = op as unknown as { value?: unknown };
    const raw = anyOp.value;
    if (Array.isArray(raw)) {
      return raw.map(Number).filter((id) => Number.isFinite(id));
    }
    return [];
  }
}

/** NumeroSerie JT808 → terminalId de 12 dígitos. */
function toJt808TerminalId(numeroSerie: string): string {
  const s = numeroSerie.trim();
  if (/^\d+$/.test(s) && s.length <= 12) {
    return s.padStart(12, '0');
  }
  return s;
}
