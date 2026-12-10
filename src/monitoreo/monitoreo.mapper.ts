import { calcularOnline } from 'src/alarmas/alarmas-mapper';
import { estadoPanel, type EstadoPanel } from 'src/alarmas/panel-estado.util';
import { nowMexicoCityAsUtcDate } from 'src/utils/datetime-mexico.util';
import { protocoloUbicar } from 'src/comandos/ubicar';
import { funcionesEquipo, type FuncionesEquipo } from 'src/instalaciones/funciones/funciones-instalacion.util';
import { EnumTipoProducto } from 'src/common/estatus.enum';
import { imeiToString } from 'src/common/imei.util';
import { mapUltimoEvento } from 'src/alarmas/alarmas-mapper';
import { nombreCatEvento } from 'src/common/cat-eventos.enum';
import { clasificarEventoIa, type CategoriaIa, type NivelIa } from './eventos-ia.util';

export function num(value: unknown): number | null {
  if (value == null || value === '') {
    return null;
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function str(value: unknown): string | null {
  if (value == null || value === '') {
    return null;
  }
  const s = String(value).trim();
  return s === '' ? null : s;
}

export function toIso(value: Date | string | null | undefined): string | null {
  if (value == null) {
    return null;
  }
  const d = new Date(value);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

/**
 * Telemetría plana desde UltimaPosicion.
 * Sin fila UP → todos null. No aplica a inmueble/panel.
 */
export type TelemetriaUltimaPosicion = {
  id: number | null;
  imei: string | null;
  lat: number | null;
  lng: number | null;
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
  /** Texto del catálogo de eventos para `idEvento` (p. ej. "Caída", "SOS"); null sin evento. */
  nombreEvento: string | null;
  /** Si `idEvento` es una alerta de IA de la TrackCam: su categoría y nivel; null si no. */
  eventoIa: { categoria: CategoriaIa; nivel: NivelIa } | null;
  idFoto: number | null;
  fhRegistro: string | null;
  bateria: number | null;
  alimentacion: number | null;
  gps: number | null;
  gsm: number | null;
  movimiento: number | null;
  combustible: number | null;
  nivelCombustible: number | null;
  /** Desde cuándo cuenta el tiempo detenido (Estado 4/5/6); null si se está moviendo. */
  detenidoDesde: string | null;
  /**
   * Origen de la ubicación (`FuentePosicion`): 0 GPS, 1 WiFi, 2 antena, 4 teléfono;
   * null = el equipo no lo informa (AVL/cámaras con GPS). 1, 2 y 4 traen `radioM`.
   */
  fuentePosicion: number | null;
  /** Radio en metros de una ubicación aproximada (WiFi, antena, teléfono); null si es GPS. */
  radioM: number | null;
};

/** Nombre del catálogo; un id fuera del catálogo sale como "Evento N" (nunca vacío si hay id). */
export function nombreEventoDe(idEvento: number | null): string | null {
  if (idEvento == null) return null;
  return nombreCatEvento(idEvento) ?? `Evento ${idEvento}`;
}

export function mapTelemetriaUltimaPosicion(
  row: Record<string, unknown>,
): TelemetriaUltimaPosicion {
  const combustible = num(row.upCombustible);
  return {
    id: num(row.upId),
    imei: imeiToString(row.upImei) ?? imeiToString(row.imeiDispositivo),
    lat: num(row.upLat),
    lng: num(row.upLng),
    estado: num(row.upEstado),
    fechaHora: toIso(row.upFechaHora as string | Date | null | undefined),
    velocidad: num(row.upVelocidad),
    direccion: num(row.upDireccion),
    odometro: num(row.upOdometro),
    ignicion: num(row.upIgnicion),
    alarma1: num(row.upAlarma1),
    alarma2: num(row.upAlarma2),
    energia: num(row.upEnergia),
    idEvento: num(row.upIdEvento),
    nombreEvento: nombreEventoDe(num(row.upIdEvento)),
    eventoIa: clasificarEventoIa(num(row.upIdEvento)),
    idFoto: num(row.upIdFoto),
    fhRegistro: toIso(row.upFhRegistro as string | Date | null | undefined),
    bateria: num(row.upBateria),
    alimentacion: num(row.upAlimentacion),
    gps: num(row.upGps),
    gsm: num(row.upGsm),
    movimiento: num(row.upMovimiento),
    combustible,
    nivelCombustible: combustible,
    detenidoDesde: toIso(row.upDetenidoDesde as string | Date | null | undefined),
    fuentePosicion: num(row.upFuentePosicion),
    radioM: num(row.upRadioM),
  };
}

type MonitoreoBase = {
  idInstalacion: number;
  /** Geocercas activas del vehículo de la instalación ("A, B"); null si no tiene. */
  geocercas: string | null;
  idCliente: number;
  /** Id del vehículo, activo, persona o inmueble (histórico por producto, geocercas). */
  idProducto: number | null;
  idTipoProducto: number;
  /** Foto del vehículo, activo o persona (S3); null si no tiene. */
  imagen: string | null;
  /** CatTipoDispositivo (plano; TRACKGAS=6, TRACKCAM=5, …). */
  idTipoDispositivo: number | null;
  codigoTipoDispositivo: string | null;
  nombreTipoDispositivo: string | null;
  /** TrackcamConfig — canales activos (null si no hay config / no TRACKCAM). */
  canal1Activo: number | null;
  canal2Activo: number | null;
  canal3Activo: number | null;
  canal4Activo: number | null;
  /** Dispositivos.Camara (0/1; null si no hay dispositivo). */
  camara: number | null;
  /** Lo que el equipo puede hacer: soportado por el modelo Y encendido en la instalación. */
  funciones: FuncionesEquipo & { transmitir: boolean };
  /**
   * `fechaHora` de la última posición si la unidad está en falta de reporte
   * (episodio abierto de `monitoreo:sin-reporte`); null si está al corriente o no aplica.
   */
  sinReporteDesde: string | null;
  /**
   * Alerta atendida (AlertasAtendidasService, después del mapeo): true solo si la
   * alerta actual ya se atendió (incidente cerrado o Enterado de su episodio).
   */
  alertaAtendida?: boolean;
  alertaAtendidaEn?: string | null;
  idIncidenteAlerta?: number | null;
  alertaAtendidaPor?: string | null;
  alertaComentario?: string | null;
};

export type MonitoreoVehiculoItem = MonitoreoBase &
  TelemetriaUltimaPosicion & {
    cliente: string | null;
    placa: string | null;
    economico: string | null;
    marca: string | null;
    modelo: string | null;
    colorVehiculo: string | null;
    numeroSerieVehiculo: string | null;
    anioVehiculo: number | null;
  };

export type MonitoreoDispositivoItem = MonitoreoBase &
  TelemetriaUltimaPosicion & {
    cliente: string | null;
    economico: string | null;
    numeroSerie: string | null;
    estatus: number | null;
    modelo: string | null;
    marca: string | null;
  };

export type MonitoreoActivoItem = MonitoreoDispositivoItem & {
  descripcion: string | null;
};

export type MonitoreoPersonaItem = MonitoreoDispositivoItem & {
  persona: string | null;
  fotoPersona: string | null;
};

export type MonitoreoUltimoEventoAlarma = NonNullable<
  ReturnType<typeof mapUltimoEvento>
>;

export type MonitoreoInmuebleItem = MonitoreoBase & {
  idPanel: number | null;
  cliente: string | null;
  imei: string | null;
  inmueble: string | null;
  economico: string | null;
  numeroSerie: string | null;
  estatus: number | null;
  modelo: string | null;
  marca: string | null;
  lat: number | null;
  lng: number | null;
  ultimoHeartbeat: string | null;
  fechaHora: string | null;
  ultimoEventoAlarma: MonitoreoUltimoEventoAlarma | null;
  /** Comunicación del panel (último heartbeat dentro de SIA_OFFLINE_THRESHOLD_MS). */
  online: boolean;
} & EstadoPanel;

export type MonitoreoPosicionItem =
  | MonitoreoVehiculoItem
  | MonitoreoActivoItem
  | MonitoreoPersonaItem
  | MonitoreoInmuebleItem;

/** Una última posición «en movimiento» deja de serlo si pasan estos minutos sin reportar. */
export const MOVIMIENTO_VIGENTE_MIN = 11;

/**
 * Desde cuándo la unidad está sin reportar: el episodio abierto del scheduler o,
 * si la última posición la dejó en movimiento (velocidad > 0 o ignición
 * encendida) y ya pasaron MOVIMIENTO_VIGENTE_MIN, esa misma fecha. El scheduler
 * solo abre episodio a partir de 20 km/h; una unidad que se calló a 6 km/h seguía
 * saliendo «En movimiento» con una hora de horas atrás (Israel, 6/12/2026).
 */
export function sinReporteEfectivo(row: Record<string, unknown>, ahora: Date = nowMexicoCityAsUtcDate()): Date | string | null {
  if (row.sinReporteDesde != null && String(row.sinReporteDesde).trim() !== '') return row.sinReporteDesde as Date | string;
  const f = row.upFechaHora as Date | string | null | undefined;
  if (f == null) return null;
  const enMovimiento = Number(row.upVelocidad ?? 0) > 0 || Number(row.upIgnicion) === 1;
  if (!enMovimiento) return null;
  const t = new Date(f).getTime();
  if (!Number.isFinite(t)) return null;
  return (ahora.getTime() - t) / 60_000 > MOVIMIENTO_VIGENTE_MIN ? f : null;
}

function mapBase(row: Record<string, unknown>): MonitoreoBase {
  return {
    idInstalacion: Number(row.idInstalacion),
    geocercas: str(row.geocercas),
    idCliente: Number(row.idCliente),
    idProducto: num(row.idProducto),
    idTipoProducto: Number(row.idTipoProducto),
    imagen: str(row.imagenProducto),
    idTipoDispositivo: num(row.idTipoDispositivo),
    codigoTipoDispositivo: str(row.codigoTipoDispositivo),
    nombreTipoDispositivo: str(row.nombreTipoDispositivo),
    canal1Activo: num(row.canal1Activo),
    canal2Activo: num(row.canal2Activo),
    canal3Activo: num(row.canal3Activo),
    canal4Activo: num(row.canal4Activo),
    camara: num(row.camara),
    funciones: { ...funcionesEquipo(row), transmitir: protocoloUbicar({ idTipoDispositivo: row.idTipoDispositivo, marca: row.marcaDispositivo, modelo: row.modeloDispositivo }) != null },
    sinReporteDesde: toIso(sinReporteEfectivo(row)),
  };
}

function mapMonitoreoVehiculo(row: Record<string, unknown>): MonitoreoVehiculoItem {
  return {
    ...mapBase(row),
    cliente: str(row.nombreCompletoCliente),
    placa: str(row.placaVehiculo),
    economico: str(row.ecoVehiculo),
    marca: str(row.marcaVehiculo),
    modelo: str(row.modeloVehiculo),
    colorVehiculo: str(row.colorVehiculo),
    numeroSerieVehiculo: str(row.numeroSerieVehiculo),
    anioVehiculo: num(row.anioVehiculo),
    ...mapTelemetriaUltimaPosicion(row),
  };
}

function mapMonitoreoActivo(row: Record<string, unknown>): MonitoreoActivoItem {
  return {
    ...mapBase(row),
    cliente: str(row.nombreCompletoCliente),
    economico: str(row.ecoDispositivo),
    numeroSerie: str(row.numeroSerieDispositivo),
    estatus: num(row.estatusProducto),
    modelo: str(row.modeloDispositivo),
    marca: str(row.marcaDispositivo),
    descripcion: str(row.descripcionActivo),
    ...mapTelemetriaUltimaPosicion(row),
  };
}

function mapMonitoreoPersona(row: Record<string, unknown>): MonitoreoPersonaItem {
  return {
    ...mapBase(row),
    cliente: str(row.nombreCompletoCliente),
    economico: str(row.ecoDispositivo),
    numeroSerie: str(row.numeroSerieDispositivo),
    estatus: num(row.estatusProducto),
    modelo: str(row.modeloDispositivo),
    marca: str(row.marcaDispositivo),
    persona: str(row.nombrePersona),
    /** Foto de la persona (S3, carpeta `personas`); null si no tiene. */
    fotoPersona: str(row.fotoPersona),
    ...mapTelemetriaUltimaPosicion(row),
  };
}

function mapUltimoEventoAlarmaRow(
  row: Record<string, unknown>,
): MonitoreoUltimoEventoAlarma | null {
  if (row.ueaId == null) {
    return null;
  }

  return mapUltimoEvento({
    Id: row.ueaId,
    IdEventoAlarma: row.ueaIdEventoAlarma,
    CodigoSia: String(row.ueaCodigoSia ?? ''),
    TipoEvento: String(row.ueaTipoEvento ?? ''),
    Zona: num(row.ueaZona),
    CodigoUsuario: num(row.ueaCodigoUsuario),
    NombreDispositivo: str(row.ueaNombreDispositivo),
    Severidad: Number(row.ueaSeveridad ?? 1),
    RecibidoEn: row.ueaRecibidoEn as Date | string,
    EsRestauracion: Number(row.ueaEsRestauracion ?? 0),
    ZonaNombreNext: str(row.ueaZonaNombreNext),
    UsuarioNombre: str(row.ueaUsuarioNombre),
  });
}

/** Mismo umbral que el scheduler de paneles (SIA_OFFLINE_THRESHOLD_MS, 10 min). */
function umbralOfflinePanelMs(): number {
  const v = Number(process.env.SIA_OFFLINE_THRESHOLD_MS ?? 600_000);
  return Number.isFinite(v) && v > 0 ? v : 600_000;
}

function mapMonitoreoInmueble(row: Record<string, unknown>): MonitoreoInmuebleItem {
  const ultimoEventoAlarma = mapUltimoEventoAlarmaRow(row);

  return {
    ...mapBase(row),
    /** Id del panel (IdDispositivo): el mismo `idPanel` del socket `/alarmas` y de GET /alarmas/paneles/:id. */
    idPanel: num(row.idDispositivo),
    cliente: str(row.nombreCompletoCliente),
    imei: imeiToString(row.imeiDispositivo),
    inmueble: str(row.inmueble),
    economico: str(row.ecoDispositivo),
    numeroSerie: str(row.numeroSerieDispositivo),
    estatus: num(row.estatusPanel) ?? num(row.estatusProducto),
    modelo: str(row.modeloDispositivo),
    marca: str(row.marcaDispositivo),
    lat: num(row.latInmueble),
    lng: num(row.lngInmueble),
    ultimoHeartbeat: toIso(
      row.ultimoHeartbeatPanel as string | Date | null | undefined,
    ),
    fechaHora: ultimoEventoAlarma?.recibidoEn ?? null,
    ultimoEventoAlarma,
    online: calcularOnline(row.ultimoHeartbeatPanel as string | Date | null | undefined, umbralOfflinePanelMs()),
    ...estadoPanel(row.panelArmado, row.panelAlarma, nowMexicoCityAsUtcDate(), row.panelHorario),
  };
}

export function mapMonitoreoPosicionItem(
  row: Record<string, unknown>,
): MonitoreoPosicionItem {
  const idTipoProducto = Number(row.idTipoProducto);

  switch (idTipoProducto) {
    case EnumTipoProducto.VEHICULO:
      return mapMonitoreoVehiculo(row);
    case EnumTipoProducto.ACTIVO:
      return mapMonitoreoActivo(row);
    case EnumTipoProducto.INMUEBLE:
      return mapMonitoreoInmueble(row);
    case EnumTipoProducto.PERSONA:
      return mapMonitoreoPersona(row);
    default:
      return {
        ...mapBase(row),
        cliente: str(row.nombreCompletoCliente),
        economico: str(row.ecoDispositivo),
        numeroSerie: str(row.numeroSerieDispositivo),
        estatus: num(row.estatusProducto),
        modelo: str(row.modeloDispositivo),
        marca: str(row.marcaDispositivo),
        descripcion: null,
        ...mapTelemetriaUltimaPosicion(row),
      } as MonitoreoActivoItem;
  }
}
