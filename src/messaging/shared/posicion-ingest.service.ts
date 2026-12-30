import { NotificacionesAppService } from 'src/notificaciones-app/notificaciones-app.service';
import { alertaIaNotificable, EstadoIgnicion, transicionesNotificables, TipoNotificacion } from 'src/notificaciones-app/notificaciones-app.util';
import { clasificarEventoIa } from 'src/monitoreo/eventos-ia.util';
import { nombreEventoDe } from 'src/monitoreo/monitoreo.mapper';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { EstatusEnum, TIPOS_DISPOSITIVO_TIEMPO_DETENIDO } from 'src/common/estatus.enum';
import { Dispositivos } from 'src/entities/Dispositivos';
import { Instalaciones } from 'src/entities/Instalaciones';
import { EstatusRecurso } from 'src/motor-activos/estatus-recurso';
import { Fotos } from 'src/entities/Fotos';
import { Geocercas } from 'src/entities/Geocercas';
import { PuntosInteresAvisosService } from './puntos-interes-avisos.service';
import { GeocercasAvisosService } from './geocercas-avisos.service';
import { ProductosGeocerca } from 'src/entities/ProductosGeocerca';
import { Posiciones } from 'src/entities/Posiciones';
import { TelemetryIngestLog } from 'src/entities/TelemetryIngestLog';
import { UltimaPosicion } from 'src/entities/UltimaPosicion';
import { Videos } from 'src/entities/Videos';
import { IncidentesAutoService } from 'src/incidentes/auto/incidentes-auto.service';
import {
  esEstadoAlertaConsola,
  esSosPorPulsacion,
  iniciaAlertaConsola,
} from 'src/incidentes/incidentes-alerta.util';
import { MonitoreoGateway } from 'src/monitoreo/monitoreo.gateway';
import { isDuplicateKeyError } from '../core/db-errors.util';
import {
  debeEvaluarGeocerca,
  estaFueraDeAlgunaGeocerca,
  ESTADO_FUERA_GEOCERCA,
} from './estado-geocerca.util';
import { marchaConVelocidadMaxima } from 'src/instalaciones/velocidad/velocidad-maxima.util';
import {
  debeAplicarTiempoDetenido,
  estadoPorMinutosDetenido,
  inicioConteoDetenido,
  minutosEntre,
  PuntoTramoDetenido,
  VELOCIDAD_EN_MOVIMIENTO_MIN,
} from './estado-tiempo-detenido.util';
import { isPublicHttpUrl } from './media-url.util';
import {
  PosicionIngestAlarmRequest,
  PosicionIngestMedia,
  PosicionIngestPositionRequest,
  PosicionIngestResult,
  PosicionIngestSinUbicacionRequest,
} from './posicion-ingest.types';
import { FuentePosicion } from 'src/common/fuente-posicion';

/**
 * Núcleo compartido: cualquier gateway GPS/dashcam inserta aquí.
 *
 * - position/photo → TelemetryIngestLog + media + Posiciones + WS
 * - alarm → solo TelemetryIngestLog (NO Posiciones; evita GPS duplicado)
 * - sin ubicación medida → TelemetryIngestLog + media; si es alerta, incidente sin ubicación
 * - Geocerca (Estado=8): RASTREADOR/AVL/TELEFONO/TRACKCAM/TRACKGAS; geocercas ligadas al vehículo (ProductosGeocerca)
 * - Tiempo detenido (4/5/6): AVL/TRACKCAM/TRACKGAS si Estado=0 y Velocidad=0
 *
 * Cada protocolo: cola AMQP propia + mapper → este servicio.
 * Ver: docs/CHECKLIST-NUEVO-GATEWAY-TELEMETRIA.md
 */
/** Tope del tramo detenido (~3 días a una posición cada 3 min). */
const TRAMO_DETENIDO_MAX_POSICIONES = 1500;

@Injectable()
export class PosicionIngestService {
  private readonly logger = new Logger(PosicionIngestService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly monitoreoGateway: MonitoreoGateway,
    private readonly incidentesAuto: IncidentesAutoService,
    private readonly puntosInteres: PuntosInteresAvisosService,
    private readonly geocercas: GeocercasAvisosService,
    @Optional() private readonly notificaciones?: NotificacionesAppService,
  ) {}

  /**
   * Whitelist / push / auditoría — sin INSERT Posiciones.
   */
  async ingestAlarm(
    req: PosicionIngestAlarmRequest,
  ): Promise<PosicionIngestResult> {
    const result = await this.dataSource.transaction(async (manager) => {
      const logged = await this.tryInsertIngestLog(manager, req);
      if (logged.duplicate) return logged;

      this.logger.debug(
        `[PosicionIngest] alarm protocol=${req.protocol} eventId=${req.eventId} deviceId=${req.deviceId} imei=${req.imei} rk=${req.routingKey} (sin Posiciones)`,
      );
      return { audited: true as const };
    });

    return result;
  }

  /**
   * Trama sin ubicación medida: un socket nunca manda la última posición ni
   * coordenadas de relleno (regla 9 de springSocketKit; 6/11/2026 el reloj
   * salió en Cuernavaca estando en CDMX). No va a Posiciones (Lat/Lng son
   * obligatorias y UltimaPosicion perdería la última ubicación real): queda la
   * auditoría y las fotos/videos. Si es una alerta de Consola en una
   * instalación activa, se abre (o sigue) el incidente sin ubicación; la
   * siguiente posición medida de esa alerta se liga a él.
   */
  async ingestSinUbicacion(
    req: PosicionIngestSinUbicacionRequest,
  ): Promise<PosicionIngestResult> {
    const result = await this.dataSource.transaction(async (manager) => {
      const logged = await this.tryInsertIngestLog(manager, req);
      if (logged.duplicate) return logged;
      if (req.media) {
        // Solo Fotos/Videos: no hay fila de Posiciones a la cual ligarlos.
        await this.attachMediaIds(manager, req.imei, req.media, {
          fechaHora: req.alerta.fechaHora,
        });
      }
      this.logger.debug(
        `[PosicionIngest] ${req.kind} sin ubicación protocol=${req.protocol} eventId=${req.eventId} imei=${req.imei} Estado=${req.alerta.estado ?? 'NULL'}`,
      );
      return { audited: true as const };
    });

    if (
      !result.duplicate &&
      !req.historico &&
      esEstadoAlertaConsola(req.alerta.estado) &&
      (req.idInstalacion != null ||
        (await this.instalacionActiva(this.dataSource.manager, req.imei)))
    ) {
      void this.incidentesAuto.registrarSinUbicacion({
        imei: req.imei,
        estado: Number(req.alerta.estado),
        idEvento: req.alerta.idEvento,
        fechaHora: req.alerta.fechaHora,
        protocolo: req.protocol,
      });
    }
    return result;
  }

  /**
   * GPS / ACC / media / evento dominante → Posiciones + UltimaPosicion (trigger) + WS.
   */
  async ingestPosition(
    req: PosicionIngestPositionRequest,
  ): Promise<PosicionIngestResult> {
    const posicionData: Partial<Posiciones> = { ...req.posicion, imei: req.imei };
    /** true si esta posición inicia una alerta de Consola (se abre incidente). */
    let abreIncidente = false;
    /** Avisos de NextApp por cambio de la última posición (detenido, exceso, ignición). */
    let avisos: TipoNotificacion[] = [];
    const conAvisos = !req.historico && this.notificaciones?.activo === true;

    const result = await this.dataSource.transaction(async (manager) => {
      const logged = await this.tryInsertIngestLog(manager, req);
      if (logged.duplicate) return logged;

      await this.attachMediaIds(
        manager,
        req.imei,
        req.media,
        posicionData,
      );

      await this.aplicarVelocidadMaximaSiCorresponde(manager, req.imei, req.idInstalacion, posicionData);

      await this.aplicarGeocercaSiCorresponde(
        manager,
        req.idTipoDispositivo,
        req.idInstalacion,
        posicionData,
      );

      const detenidoDesde = await this.aplicarTiempoDetenidoSiCorresponde(
        manager,
        req.imei,
        req.idTipoDispositivo,
        posicionData,
      );

      // Antes del INSERT: el trigger actualiza UltimaPosicion con esta fila.
      // Sin instalación activa la posición es evidencia (almacén, taller):
      // no le abre incidentes a ningún cliente (docs/motor-activos.md §7).
      abreIncidente =
        // Un SOS por pulsación se registra aunque la unidad siga en 2/5.
        (esSosPorPulsacion(posicionData.estado, posicionData.idEvento, req.protocol) ||
          (await this.iniciaAlerta(manager, req.imei, posicionData))) &&
        (req.idInstalacion != null || (await this.instalacionActiva(manager, req.imei)));

      const previo = conAvisos ? await this.estadoIgnicion(manager, req.imei) : null;
      const insertResult = await manager.insert(Posiciones, posicionData);
      const posicionId = Number(insertResult.identifiers[0]?.id);
      // El trigger ya actualizó UltimaPosicion: el cambio contra lo anterior es lo que se avisa.
      if (previo) avisos = transicionesNotificables(previo, await this.estadoIgnicion(manager, req.imei));
      await this.guardarDetenidoDesde(manager, req.imei, req.idTipoDispositivo, posicionData.fechaHora, detenidoDesde);

      await manager.update(
        TelemetryIngestLog,
        { eventId: req.eventId },
        { posicionId },
      );

      this.logger.debug(
        `[PosicionIngest] ${req.kind} protocol=${req.protocol} eventId=${req.eventId} → PosicionId=${posicionId} Estado=${posicionData.estado ?? 'NULL'}`,
      );

      return { posicionId };
    });

    if (!result.duplicate && result.posicionId != null) {
      void this.monitoreoGateway.notificarImei(req.imei);
      const conMedia = [posicionData.idFoto1, posicionData.idFoto2, posicionData.idFoto3,
        posicionData.idVideo1, posicionData.idVideo2, posicionData.idVideo3].some((x) => x != null);
      if (conMedia && !req.historico) {
        const trigger = (req.auditPayload as { trigger?: string } | null | undefined)?.trigger ?? null;
        void this.monitoreoGateway.notificarMedia(req.imei, result.posicionId, trigger);
      }
      if (req.historico) return result;
      if (req.idInstalacion != null) {
        // Llegada/salida de puntos de interés y entrada/salida de geocercas
        // ligadas: fuera de la transacción y sin esperar.
        const posicionLigada = {
          idInstalacion: Number(req.idInstalacion),
          idPosicion: result.posicionId,
          idTipoDispositivo: req.idTipoDispositivo,
          lat: posicionData.lat,
          lng: posicionData.lng,
          fechaHora: posicionData.fechaHora,
        };
        void this.puntosInteres.evaluar(posicionLigada);
        void this.geocercas.evaluar(posicionLigada);
      }
      if (Number(req.estatusDispositivo) === EstatusRecurso.INSERVIBLE) {
        // Un equipo dado por inservible no debería transmitir: posible robo o
        // vandalismo. Fuera de la transacción y sin esperar, como las alertas.
        void this.incidentesAuto.registrarInservibleTransmite(result.posicionId, req.imei);
      }
      if (avisos.length) {
        void this.notificaciones?.publicarVarios(avisos, {
          idInstalacion: req.idInstalacion ?? null,
          imei: req.imei,
          position: { lat: posicionData.lat ?? null, lng: posicionData.lng ?? null, velocidad: posicionData.velocidad ?? null },
          data: { idPosicion: result.posicionId, estado: posicionData.estado ?? null },
        });
      }
      const ia = conAvisos ? alertaIaNotificable(clasificarEventoIa(posicionData.idEvento ?? null)) : null;
      if (ia) {
        // El gateway ya agrupa los episodios (primera de cada 60 s), así que llega una por alerta real.
        void this.notificaciones?.publicar({
          type: 'alerta.ia',
          idInstalacion: req.idInstalacion ?? null,
          imei: req.imei,
          position: { lat: posicionData.lat ?? null, lng: posicionData.lng ?? null, velocidad: posicionData.velocidad ?? null },
          data: {
            idPosicion: result.posicionId,
            idEvento: posicionData.idEvento ?? null,
            nombreEvento: nombreEventoDe(posicionData.idEvento ?? null),
            categoria: ia.categoria,
            nivel: ia.nivel,
          },
        });
      }
      if (abreIncidente) {
        // Fuera de la transacción y sin esperar: nunca frena el ingest.
        void this.incidentesAuto.registrarDesdePosicion(
          result.posicionId,
          req.imei,
          Number(posicionData.estado),
          posicionData.idEvento ?? null,
          req.protocol,
        );
      }
    }

    return result;
  }

  private async estadoIgnicion(manager: EntityManager, imei: string): Promise<EstadoIgnicion | null> {
    const [f]: Array<{ estado: number | null; ignicion: number | null }> = await manager.query(
      'SELECT Estado AS estado, Ignicion AS ignicion FROM UltimaPosicion WHERE Imei = ? LIMIT 1',
      [imei],
    );
    return f ? { estado: f.estado, ignicion: f.ignicion } : null;
  }

  /**
   * Ubicación que llegó después para una alarma sin GPS (relojes FA100S):
   * corrige Lat/Lng de la posición de esa alarma (mismo Imei, FechaHora e
   * IdEvento) sin crear otra fila ni abrir otro incidente. Si la alarma no
   * llegó a Posiciones (no había posición previa), se inserta como posición.
   */
  async ingestAlarmLocation(
    req: PosicionIngestPositionRequest,
  ): Promise<PosicionIngestResult> {
    const { fechaHora, idEvento, lat, lng } = req.posicion;
    if (fechaHora == null || idEvento == null) {
      return this.ingestPosition(req);
    }
    const original = await this.dataSource.getRepository(Posiciones).findOne({
      select: { id: true, fuentePosicion: true },
      where: { imei: req.imei, fechaHora, idEvento },
      order: { id: 'DESC' },
    });
    if (!original) {
      return this.ingestPosition(req);
    }

    const result = await this.dataSource.transaction(async (manager) => {
      const logged = await this.tryInsertIngestLog(manager, req);
      if (logged.duplicate) return logged;

      // También corrige el origen y el radio (aproximada → GPS).
      const ubicacion = {
        lat,
        lng,
        fuentePosicion: req.posicion.fuentePosicion ?? FuentePosicion.GPS,
        radioM: req.posicion.radioM ?? null,
      };
      await manager.update(Posiciones, { id: original.id }, ubicacion);
      // Solo si la alarma sigue siendo la última posición del equipo.
      await manager.update(UltimaPosicion, { imei: req.imei, fechaHora }, ubicacion);
      await manager.update(
        TelemetryIngestLog,
        { eventId: req.eventId },
        { posicionId: original.id },
      );
      this.logger.debug(
        `[PosicionIngest] alarm_location protocol=${req.protocol} eventId=${req.eventId} → PosicionId=${original.id} corregida`,
      );
      return { posicionId: original.id };
    });

    if (!result.duplicate) {
      void this.monitoreoGateway.notificarImei(req.imei);
      const antes = original.fuentePosicion != null ? Number(original.fuentePosicion) : null;
      const ahora = req.posicion.fuentePosicion ?? FuentePosicion.GPS;
      if (!req.historico && (antes === FuentePosicion.WIFI || antes === FuentePosicion.ANTENA) && ahora === FuentePosicion.GPS) {
        void this.incidentesAuto.ubicacionGpsDeAlerta(Number(original.id));
      }
    }
    return result;
  }

  /**
   * La búsqueda del equipo tiene caché: un equipo recién instalado puede
   * llegar como "sin instalación" unos minutos. Solo se consulta cuando la
   * posición abriría un incidente.
   */
  private async instalacionActiva(manager: EntityManager, imei: string): Promise<boolean> {
    const fila = await manager
      .createQueryBuilder(Instalaciones, 'i')
      .innerJoin(Dispositivos, 'd', 'd.id = i.idDispositivo')
      .select('i.id', 'id')
      .where('d.imei = :imei AND i.estatus = :activa', { imei, activa: EstatusEnum.ACTIVO })
      .getRawOne<{ id: string | number }>();
    return fila != null;
  }

  /**
   * Solo consulta UltimaPosicion cuando el estado nuevo es de alerta (2, 3, 8 o 10,
   * ESTADOS_ALERTA_CONSOLA). Si falla la lectura no se abre incidente y el ingest sigue.
   */
  private async iniciaAlerta(
    manager: EntityManager,
    imei: string,
    posicionData: Partial<Posiciones>,
  ): Promise<boolean> {
    if (!esEstadoAlertaConsola(posicionData.estado)) return false;
    try {
      const previo = await manager
        .createQueryBuilder(UltimaPosicion, 'u')
        .select('u.estado', 'estado')
        .addSelect('u.idEvento', 'idEvento')
        .where('u.imei = :imei', { imei })
        .getRawOne<{
          estado: number | string | null;
          idEvento: number | string | null;
        }>();
      return iniciaAlertaConsola(
        posicionData.estado,
        previo?.estado ?? null,
        posicionData.idEvento,
        previo?.idEvento ?? null,
      );
    } catch (error) {
      this.logger.warn(
        `[PosicionIngest] no se pudo leer estado previo imei=${imei}: ${(error as Error)?.message}`,
      );
      return false;
    }
  }

  /**
   * Velocidad máxima de la instalación (8/12/2026): arriba del límite → Estado 7;
   * en o abajo, el exceso que marcó el equipo con su propio umbral se quita.
   * Va antes que la geocerca (Estado 8 sigue mandando). Sin límite propio no
   * cambia nada (`marchaConVelocidadMaxima`).
   */
  private async aplicarVelocidadMaximaSiCorresponde(
    manager: EntityManager,
    imei: string,
    idInstalacion: number | null | undefined,
    posicionData: Partial<Posiciones>,
  ): Promise<void> {
    const id = Number(idInstalacion);
    const [fila]: Array<{ limite: number | null }> =
      Number.isFinite(id) && id > 0
        ? await manager.query('SELECT VelocidadMaxima AS limite FROM Instalaciones WHERE Id = ? AND Estatus = 1', [id])
        : await manager.query(
            `SELECT i.VelocidadMaxima AS limite FROM Instalaciones i JOIN Dispositivos d ON d.Id = i.IdDispositivo
              WHERE d.Imei = ? AND i.Estatus = 1 ORDER BY i.Id DESC LIMIT 1`,
            [imei],
          );
    if (fila?.limite == null) return;
    const antes = { estado: posicionData.estado ?? null, idEvento: posicionData.idEvento ?? null };
    const marcha = marchaConVelocidadMaxima({ ...antes, velocidad: posicionData.velocidad, limite: fila.limite });
    if (marcha.estado === antes.estado && marcha.idEvento === antes.idEvento) return;
    this.logger.debug(
      `[PosicionIngest] velocidad imei=${imei} ${posicionData.velocidad ?? 0}/${fila.limite} km/h → Estado ${antes.estado ?? 'NULL'}→${marcha.estado ?? 'NULL'}, IdEvento ${antes.idEvento ?? 'NULL'}→${marcha.idEvento ?? 'NULL'}`,
    );
    posicionData.estado = marcha.estado as Posiciones['estado'];
    posicionData.idEvento = marcha.idEvento as Posiciones['idEvento'];
  }

  /**
   * Prioridad 3 Sion: fuera de alguna geocerca ligada al vehículo de la
   * instalación (`ProductosGeocerca`) → Estado=8. No pisa botón (2/3) ni energía
   * (10). Geocercas sin vehículos no aplican.
   */
  private async aplicarGeocercaSiCorresponde(
    manager: EntityManager,
    idTipoDispositivo: number | null | undefined,
    idInstalacion: number | null | undefined,
    posicionData: Partial<Posiciones>,
  ): Promise<void> {
    if (
      !debeEvaluarGeocerca({
        idTipoDispositivo,
        idInstalacion,
        estado: posicionData.estado,
        lat: posicionData.lat,
        lng: posicionData.lng,
      })
    ) {
      return;
    }

    // Las del vehículo: siguen aunque cambie el equipo, y aplican a cada equipo del vehículo.
    const geocercas = await manager
      .createQueryBuilder(Geocercas, 'g')
      // Las geocercas ligadas al vehículo de la instalación (pueden ser de un cliente padre).
      .innerJoin(ProductosGeocerca, 'pg', 'pg.idGeocerca = g.id AND pg.estatus = :activo')
      .innerJoin(Instalaciones, 'i', 'i.idProducto = pg.idProducto')
      .where('i.id = :idInstalacion', {
        idInstalacion: Number(idInstalacion),
      })
      .andWhere('g.estatus = :activo', { activo: EstatusEnum.ACTIVO })
      .getMany();

    if (geocercas.length === 0) {
      return;
    }

    const fuera = estaFueraDeAlgunaGeocerca(
      Number(posicionData.lat),
      Number(posicionData.lng),
      geocercas.map((g) => g.geocerca),
    );

    if (!fuera) {
      return;
    }

    this.logger.debug(
      `[PosicionIngest] geocerca fuera idInstalacion=${idInstalacion} → Estado=${ESTADO_FUERA_GEOCERCA}`,
    );
    posicionData.estado = ESTADO_FUERA_GEOCERCA;
  }

  /**
   * Prioridad Sion: solo si ya quedó Estado=0 y Velocidad ≤ 5 (AVL/TRACKCAM/TRACKGAS).
   * Otros estados (alertas / geocerca) se conservan.
   * Los minutos se cuentan desde el último movimiento (velocidad o llegada a
   * más de 200 m), con el motor encendido o apagado; sin movimiento en el
   * historial, desde la posición más antigua del tramo. Ver
   * `inicioConteoDetenido`. Devuelve ese inicio (o null si no aplica) para
   * `UltimaPosicion.DetenidoDesde`: con él el proceso de cada minuto avanza
   * el color sin esperar la siguiente posición.
   */
  private async aplicarTiempoDetenidoSiCorresponde(
    manager: EntityManager,
    imei: string,
    idTipoDispositivo: number | null | undefined,
    posicionData: Partial<Posiciones>,
  ): Promise<Date | string | null> {
    if (
      !debeAplicarTiempoDetenido({
        idTipoDispositivo,
        estado: posicionData.estado,
        velocidad: posicionData.velocidad,
      })
    ) {
      return null;
    }

    const fechaActual = posicionData.fechaHora;
    if (fechaActual == null) {
      return null;
    }

    const ultimaMovimiento = await this.buscarUltimaFechaEnMovimiento(
      manager,
      imei,
      fechaActual,
    );

    const tramo = await this.buscarTramoDetenido(
      manager,
      imei,
      ultimaMovimiento,
      fechaActual,
    );
    const inicioConteo = inicioConteoDetenido([
      ...tramo,
      {
        fechaHora: fechaActual,
        lat: posicionData.lat ?? null,
        lng: posicionData.lng ?? null,
      },
    ]);
    if (!inicioConteo) {
      return null;
    }

    const minutos = minutosEntre(inicioConteo, fechaActual);
    if (minutos == null) {
      return null;
    }

    const estadoNuevo = estadoPorMinutosDetenido(minutos);
    if (estadoNuevo !== Number(posicionData.estado)) {
      this.logger.debug(
        `[PosicionIngest] tiempoDetenido imei=${imei} minutos=${minutos.toFixed(1)} → Estado=${estadoNuevo}`,
      );
      posicionData.estado = estadoNuevo;
    }
    return inicioConteo;
  }

  /**
   * Inicio del conteo en la última posición del equipo (null si esta posición
   * es de movimiento o alerta). Solo si esta posición quedó como la última:
   * una atrasada no toca `UltimaPosicion` (trigger trg_pos_after_ins_ult).
   */
  private async guardarDetenidoDesde(
    manager: EntityManager,
    imei: string,
    idTipoDispositivo: number | null | undefined,
    fechaHora: Date | string | null | undefined,
    detenidoDesde: Date | string | null,
  ): Promise<void> {
    if (fechaHora == null || !TIPOS_DISPOSITIVO_TIEMPO_DETENIDO.includes(Number(idTipoDispositivo))) return;
    await manager.update(UltimaPosicion, { imei, fechaHora }, { detenidoDesde: detenidoDesde as Date | null });
  }

  /** Última posición del IMEI en movimiento (Velocidad > 5 o Estado = 1) antes de fechaActual. */
  private async buscarUltimaFechaEnMovimiento(
    manager: EntityManager,
    imei: string,
    fechaActual: Date | string,
  ): Promise<Date | string | null> {
    const row = await manager
      .createQueryBuilder(Posiciones, 'p')
      .select('p.fechaHora', 'fechaHora')
      .where('p.imei = :imei', { imei })
      .andWhere('p.fechaHora < :fechaActual', { fechaActual })
      .andWhere('(p.velocidad > :velMin OR p.estado = :estadoMov)', {
        velMin: VELOCIDAD_EN_MOVIMIENTO_MIN,
        estadoMov: 1,
      })
      .orderBy('p.fechaHora', 'DESC')
      .limit(1)
      .getRawOne<{ fechaHora: Date | string }>();

    return row?.fechaHora ?? null;
  }

  /**
   * Posiciones guardadas después del último movimiento con velocidad y antes
   * de la actual, en orden (las más recientes si son muchas). Sin movimiento
   * en el historial (`desde` null: unidad que no se ha movido desde que
   * transmite), las más recientes. Solo lectura; usa IMEI + FechaHora.
   */
  private async buscarTramoDetenido(
    manager: EntityManager,
    imei: string,
    desde: Date | string | null,
    fechaActual: Date | string,
  ): Promise<PuntoTramoDetenido[]> {
    const query = manager
      .createQueryBuilder(Posiciones, 'p')
      .select('p.fechaHora', 'fechaHora')
      .addSelect('p.lat', 'lat')
      .addSelect('p.lng', 'lng')
      .where('p.imei = :imei', { imei })
      .andWhere('p.fechaHora < :fechaActual', { fechaActual });
    if (desde != null) query.andWhere('p.fechaHora > :desde', { desde });
    const rows = await query
      .orderBy('p.fechaHora', 'DESC')
      .limit(TRAMO_DETENIDO_MAX_POSICIONES)
      .getRawMany<{
        fechaHora: Date | string;
        lat: number | string | null;
        lng: number | string | null;
      }>();

    return rows.reverse().map((r) => ({
      fechaHora: r.fechaHora,
      lat: r.lat == null ? null : Number(r.lat),
      lng: r.lng == null ? null : Number(r.lng),
    }));
  }

  private async tryInsertIngestLog(
    manager: EntityManager,
    req: Pick<
      PosicionIngestAlarmRequest,
      | 'eventId'
      | 'protocol'
      | 'kind'
      | 'deviceId'
      | 'routingKey'
      | 'auditPayload'
    >,
  ): Promise<PosicionIngestResult> {
    try {
      await manager.insert(TelemetryIngestLog, {
        eventId: req.eventId,
        protocol: req.protocol,
        kind: String(req.kind),
        deviceId: req.deviceId,
        routingKey: req.routingKey,
        payloadJson: req.auditPayload ?? undefined,
      });
      return {};
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        return { duplicate: true };
      }
      throw error;
    }
  }

  private async attachMediaIds(
    manager: EntityManager,
    imei: string,
    media: PosicionIngestMedia | undefined,
    posicionData: Partial<Posiciones>,
  ): Promise<void> {
    if (!media) {
      posicionData.idFoto = null;
      posicionData.idFoto1 = null;
      posicionData.idFoto2 = null;
      posicionData.idFoto3 = null;
      posicionData.idVideo1 = null;
      posicionData.idVideo2 = null;
      posicionData.idVideo3 = null;
      return;
    }

    const fechaHora = posicionData.fechaHora ?? null;
    const multimediaId =
      media.multimediaId != null ? Number(media.multimediaId) : null;

    posicionData.idFoto1 = await this.insertFotoIfUrl(manager, {
      imei,
      url: media.Foto1,
      fechaHora,
      idFotoJt808: multimediaId,
    });
    posicionData.idFoto2 = await this.insertFotoIfUrl(manager, {
      imei,
      url: media.Foto2,
      fechaHora,
      idFotoJt808: null,
    });
    posicionData.idFoto3 = await this.insertFotoIfUrl(manager, {
      imei,
      url: media.Foto3,
      fechaHora,
      idFotoJt808: null,
    });
    posicionData.idVideo1 = await this.insertVideoIfUrl(manager, {
      imei,
      url: media.Video1,
      fechaHora,
    });
    posicionData.idVideo2 = await this.insertVideoIfUrl(manager, {
      imei,
      url: media.Video2,
      fechaHora,
    });
    posicionData.idVideo3 = await this.insertVideoIfUrl(manager, {
      imei,
      url: media.Video3,
      fechaHora,
    });
    posicionData.idFoto = null;
  }

  private async insertFotoIfUrl(
    manager: EntityManager,
    args: {
      imei: string;
      url: string | null | undefined;
      fechaHora: Date | null;
      idFotoJt808: number | null;
    },
  ): Promise<number | null> {
    if (!isPublicHttpUrl(args.url)) return null;
    const ruta = args.url!.trim();
    const result = await manager.insert(Fotos, {
      imei: args.imei,
      idFoto: args.idFotoJt808,
      ruta,
      rutaServidor: null,
      fechaHora: args.fechaHora,
    });
    return Number(result.identifiers[0]?.id);
  }

  private async insertVideoIfUrl(
    manager: EntityManager,
    args: {
      imei: string;
      url: string | null | undefined;
      fechaHora: Date | null;
    },
  ): Promise<number | null> {
    if (!isPublicHttpUrl(args.url)) return null;
    const ruta = args.url!.trim();
    const result = await manager.insert(Videos, {
      imei: args.imei,
      ruta,
      rutaServidor: null,
      fechaHora: args.fechaHora,
    });
    return Number(result.identifiers[0]?.id);
  }
}
