import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { TramosInstalacionService } from 'src/motor-activos/tramos-instalacion.service';
import {
  condicionTramos,
  enTramoRecortado,
  recortarTramos,
  type TramoEnPeriodo,
} from 'src/motor-activos/tramos-instalacion';
import { Instalaciones } from 'src/entities/Instalaciones';
import { Dispositivos } from 'src/entities/Dispositivos';
import { Posiciones } from 'src/entities/Posiciones';
import { UltimaPosicion } from 'src/entities/UltimaPosicion';
import { PuntosInteres } from 'src/entities/PuntosInteres';
import { Productos } from 'src/entities/Productos';
import { CatTipoProducto } from 'src/entities/CatTipoProducto';
import { Vehiculos } from 'src/entities/Vehiculos';
import { Activos } from 'src/entities/Activos';
import { Personas } from 'src/entities/Personas';
import { Inmuebles } from 'src/entities/Inmuebles';
import { CatMarcas } from 'src/entities/CatMarcas';
import { CatModelos } from 'src/entities/CatModelos';
import { CatTipoCombustible } from 'src/entities/CatTipoCombustible';
import {
  TenantFilterService,
  UsuarioAlcance,
} from 'src/common/tenant-filter/tenant-filter.service';
import type { Paginated } from 'src/common/ApiResponse';
import {
  EnumTipoDispositivo,
  EnumTipoProducto,
  EstatusEnum,
} from 'src/common/estatus.enum';
import {
  parseFechaHistorico,
  formatFechaPosicion,
} from 'src/monitoreo/helpers/monitoreo-historico.helpers';
import { imeiToString } from 'src/common/imei.util';
import { PasoPorPoiDto } from './dto/paso-por-poi.dto';
import type { FiltroPasoPorPoi } from './dto/paso-por-poi.dto';
import { VelocidadDto } from './dto/velocidad.dto';
import { ReportePosicionesDto } from './dto/reporte-posiciones.dto';
import { UltimaPosicionDto } from './dto/ultima-posicion.dto';
import { DistanciaDto } from './dto/distancia.dto';
import { ReporteSalidasGeocercaDto } from './dto/salidas-geocerca.dto';
import { ReporteSalidasGeocercaInstalacionDto } from './dto/salidas-geocerca-instalacion.dto';
import { limitarIdsInstalacionPorAsignacion } from './helpers/alcance-instalaciones.helpers';
import { Geocercas } from 'src/entities/Geocercas';
import { ProductosGeocerca } from 'src/entities/ProductosGeocerca';
import { Clientes } from 'src/entities/Clientes';
import { nombreCliente as nombreClienteRelacion } from 'src/productos/map-relaciones.util';
import { extractOuterRing } from 'src/messaging/shared/estado-geocerca.util';
import {
  codificarCursorRecorrido,
  decodificarCursorRecorrido,
  detectarHuecosTransmision,
  detectarSalidasGeocerca,
  duracionSegundosEntre,
  estadoRespectoGeocerca,
  fusionarSegmentosConsecutivos,
  type PosicionCronologicaGeocerca,
  type SalidaGeocercaDetectada,
} from './helpers/salidas-geocerca.helpers';
import { RecorridoSalidaGeocercaDto } from './dto/recorrido-salida-geocerca.dto';
import { calcularDistanciaHistoricoMonitoreo } from 'src/monitoreo/helpers/monitoreo-distancia.helpers';
import { Transform } from 'stream';
import { pipeline } from 'stream/promises';
import type { Response } from 'express';
import { condicionTramosPosicional } from 'src/motor-activos/tramos-instalacion';
import { CachePaginas, claveConsulta } from 'src/utils/cache-paginas.util';
import {
  agruparConteos,
  codificarCursorPosiciones,
  decodificarCursorPosiciones,
  ENCABEZADOS_CSV_POSICIONES,
  indiceParaTotal,
  LIMITE_POSICIONES_DEFECTO,
  LIMITE_POSICIONES_MAX,
  lineaCsv,
  lineaCsvPosicion,
  type ConteoUnidadEstado,
  type EtiquetaUnidad,
  type IndicePosiciones,
  type PaginacionPosiciones,
  type PosicionLigera,
} from './helpers/posiciones-paginadas.helpers';
import {
  modoCalculoKm,
  resumenComparacionKm,
  type ComparacionKm,
  type FuenteKm,
  type MotivoDescarteKm,
} from 'src/utils/km-recorrido.util';
import { redondearKm } from 'src/utils/recorrido.utils';
import { IndicePoi } from './helpers/indice-poi.helpers';
import { MAX_DIAS_JORNADA } from './dto/jornada.dto';
import type { ReporteFotosDto } from './dto/reporte-fotos.dto';
import {
  diasDelPeriodo,
  fechaDeMs,
  HORAS_PREVIAS_JORNADA,
  msDeFecha,
  type PuntoOperacion,
} from './helpers/jornada.helpers';
import type { LugaresVehiculo } from './helpers/paradas.helpers';
import { ProductosPuntoInteres } from 'src/entities/ProductosPuntoInteres';

/** Alcance y filtro de los reportes de operación (mismo body que distancia). */
export type ConsultaUnidades = {
  idCliente?: number;
  filtro?: FiltroPasoPorPoi;
  valores?: string[];
};

/** Modelos de rastreador que no reportan ignición (portátiles). */
const MODELOS_SIN_IGNICION = ['Hope ZX'];

/** Etiqueta de una instalación en los reportes de operación. */
export type EtiquetaOperacion = {
  idInstalacion: number;
  idProducto: number | null;
  placas: string | null;
  economico: string | null;
  descripcion: string | null;
  /** IMEI con posiciones en el periodo; sin posiciones (contadores), el equipo actual. */
  imeis: string[];
};

/** Una instalación con sus posiciones de operación (ASC). */
export type UnidadOperacion = EtiquetaOperacion & { puntos: PuntoOperacion[] };

/** Producto base + detalle por tipo (plano; mismos nombres que instalaciones). */
export type ProductoPlanoPasoPoi = {
  idProducto: number | null;
  nombreProducto: string | null;
  estatusProducto: number | null;
  idTipoProducto: number | null;
  nombreTipoProducto: string | null;
  codigoTipoProducto: string | null;

  placaVehiculo: string | null;
  ecoVehiculo: string | null;
  idMarcaVehiculo: number | null;
  nombreMarcaVehiculo: string | null;
  idModeloVehiculo: number | null;
  nombreModeloVehiculo: string | null;
  anioVehiculo: number | null;
  colorVehiculo: string | null;
  numeroSerieVehiculo: string | null;
  fotoVehiculo: string | null;
  fotoFrenteVehiculo: string | null;
  tarjetaCirculacionVehiculo: string | null;
  polizaSeguroVehiculo: string | null;
  permisoCargaVehiculo: string | null;
  idCombustibleVehiculo: number | null;
  nombreCombustibleVehiculo: string | null;
  kmVehiculo: number | null;
  capacidadLitrosVehiculo: number | null;

  nombreActivo: string | null;
  descripcionActivo: string | null;

  inmueble: string | null;
  direccionFiscalInmueble: string | null;
  nombreRepresentanteInmueble: string | null;
  telefonoRepresentanteInmueble: string | null;
  correoRepresentanteInmueble: string | null;
  latInmueble: number | null;
  lngInmueble: number | null;

  nombrePersona: string | null;
  telefonoPersona: string | null;
};

export type DispositivoPasoPoiItem = {
  idInstalacion: number;
  idDispositivo: number;
  imei: string;
  numeroSerie: string | null;
  cantidadPosiciones: number;
  primeraDeteccion: Date | string;
  ultimaDeteccion: Date | string;
} & ProductoPlanoPasoPoi;

export type PasoPorPoiPuntoItem = {
  idPuntoInteres: number;
  nombrePuntoInteres: string;
  lat: number;
  lng: number;
  radioMetros: number;
  totalDispositivos: number;
  totalPosiciones: number;
  dispositivos: DispositivoPasoPoiItem[];
};

export type PasoPorPoiResult = {
  idCliente: number | null;
  fechaInicio: string;
  fechaFinal: string;
  instalacionesEvaluadas: number;
  /** Dispositivos distintos que pasaron por al menos un POI del request. */
  totalDispositivosUnicos: number;
  puntos: PasoPorPoiPuntoItem[];
};

/** Item plano del reporte de velocidad (campos de Posiciones + vehículo). */
export type VelocidadItem = {
  imei: string | null;
  id: number;
  placas: string | null;
  economico: string | null;
  descripcion: string | null;
  lat: number;
  lng: number;
  estado: number | null;
  ignicion: number | null;
  velocidad: number | null;
  fechaHora: string | null;
  modelo: string | null;
  numeroSerie: string | null;
  imagen: string | null;
  idProducto: number | null;
  /** CatTipoProducto: 1 vehículo, 2 activo, 3 inmueble, 4 persona. */
  idTipoProducto: number | null;
};

/** Sin `page`/`limit`, Velocidad responde completo solo hasta este número de filas. */
export const MAX_FILAS_VELOCIDAD = 100_000;
/** Filas por página de Velocidad: el mes de toda la flota cabe en ~40 páginas (límite de 100 peticiones por minuto). */
export const MAX_LIMIT_VELOCIDAD = 10_000;
/** Ids por consulta al traer los datos de las filas elegidas. */
const LOTE_IDS_VELOCIDAD = 5000;

export type VelocidadResult = {
  idCliente: number | null;
  fechaInicio: string;
  fechaFinal: string;
  velocidad: number;
  total: number;
  posiciones: VelocidadItem[];
};

/** Fila de `Posiciones` / `UltimaPosicion` + contexto instalación/producto (plano). */
export type ReportePosicionItem = {
  idInstalacion: number;
  idDispositivo: number;
  numeroSerie: string | null;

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
} & ProductoPlanoPasoPoi;

export type ReportePosicionesResult = {
  idCliente: number | null;
  fechaInicio: string;
  fechaFinal: string;
  total: number;
  posiciones: ReportePosicionItem[];
};

/**
 * Respuesta completa del reporte de posiciones (sin `limite` ni `cursor`):
 * filas ligeras con `lat`/`lng` en 0 sin coordenada, como antes del modo ligero.
 */
export type ReportePosicionesLigeroResult = {
  idCliente: number | null;
  fechaInicio: string;
  fechaFinal: string;
  total: number;
  posiciones: Array<PosicionLigera & { lat: number; lng: number }>;
};

/** Reporte de posiciones por páginas (docs/reporte-posiciones.md). */
export type PosicionesPorPaginaResult = {
  idCliente: number | null;
  fechaInicio: string;
  fechaFinal: string;
  /** Solo en la primera página (sin `cursor`). */
  total?: number;
  /** Solo en la primera página: conteos de todo el periodo para la gráfica. */
  resumen?: { porUnidadEstado: ConteoUnidadEstado[] };
  posiciones: PosicionLigera[];
  paginacion: PaginacionPosiciones;
};

/** Misma forma que el reporte de posiciones; origen `UltimaPosicion`. */
export type UltimaPosicionResult = ReportePosicionesResult;

/** Posición del reporte de distancia con km acumulados hasta ese punto. */
export type DistanciaPosicionItem = ReportePosicionItem & {
  /** Km acumulados desde el punto más antiguo hasta este (2 decimales). */
  totalDistancia: number;
  /** Km del tramo desde la posición anterior en el tiempo (0 en la más antigua). */
  distanciaTramo: number;
};

/** Km recorridos en un día (hora de pared), para la gráfica. */
export type DistanciaPorDiaItem = {
  /** `YYYY-MM-DD` */
  fecha: string;
  km: number;
};

/** Recorrido de un IMEI / instalación en el periodo. */
/**
 * Distancia con detalle (respuesta completa o paginada) guarda todas las
 * posiciones del periodo en memoria: ~3 KB por posición. Arriba de este número
 * se rechaza con 400 y se pide `soloResumen` o un periodo más corto. El 21/12/2026
 * un mes de toda la flota (~1.4 M de posiciones) agotó los 2.2 GB de NextAPI.
 */
export const MAX_POSICIONES_DETALLE_DISTANCIA = 250_000;

/** Instalaciones por consulta en `soloResumen`: acota la memoria a un lote. */
const LOTE_DISTANCIA_RESUMEN = 50;
/** Instalaciones por consulta en `posicionesOperacion` (jornada). */
const LOTE_OPERACION = 50;

/** Lo mínimo de una posición para los km de Distancia (`soloResumen`). */
type PuntoDistancia = {
  idInstalacion: number;
  idDispositivo: number;
  numeroSerie: string | null;
  imei: string | null;
  id: number;
  lat: number;
  lng: number;
  fechaHora: string | null;
  odometro: number | null;
  fuentePosicion: number | null;
  radioM: number | null;
};

/** Máximo de días de `POST /reportes/fotos`. */
export const MAX_DIAS_FOTOS = 31;

/** Una foto del Visor de Imágenes. */
export type FotoReporteItem = {
  idFoto: number;
  idPosicion: number | null;
  idInstalacion: number;
  imei: string;
  placas: string | null;
  economico: string | null;
  descripcion: string | null;
  fechaHora: string | null;
  /** 1..3 = cámara del equipo (IdFoto1..3); null = foto única (IdFoto) o sin posición ligada. */
  canal: number | null;
  /** URL pública de la imagen (`Fotos.Ruta`). */
  url: string;
  lat: number | null;
  lng: number | null;
  velocidad: number | null;
};

export type ReporteFotosResult = {
  idCliente: number | null;
  fechaInicio: string;
  fechaFinal: string;
  total: number;
  fotos: FotoReporteItem[];
  /** Para pedir las siguientes sin repetir aunque entren fotos nuevas; null si no hay más. */
  cursorSiguiente: string | null;
};

export type DistanciaRecorridoItem = {
  idInstalacion: number;
  idDispositivo: number;
  imei: string;
  numeroSerie: string | null;
  placas: string | null;
  economico: string | null;
  /** Misma regla que velocidad: `nombreProducto ?? economico`. */
  descripcion: string | null;
  /** Distancia total del recorrido (km, 2 decimales). */
  totalDistancia: number;
  total: number;
  /** Un punto por cada día del periodo (0 si no hubo movimiento). */
  porDia: DistanciaPorDiaItem[];
  /** Orden DESC por fechaHora (más reciente primero), igual que histórico. Vacío en modo paginado (usar `filas`). */
  posiciones: DistanciaPosicionItem[];
  /**
   * Solo con `KM_CALCULO=nuevo` (docs/calculo-km.md): `fuente` de los km
   * (`odometro` | `gps`) y posiciones que no sumaron, por motivo.
   */
  calculoKm?: {
    fuente: FuenteKm;
    puntosDescartados: Record<MotivoDescarteKm, number>;
  };
};

/** Renglón ligero de la tabla (modo paginado). */
export type DistanciaFilaItem = {
  idInstalacion: number;
  idPosicion: number;
  imei: string;
  placas: string | null;
  economico: string | null;
  descripcion: string | null;
  fechaHora: string | null;
  lat: number;
  lng: number;
  velocidad: number | null;
  ignicion: number | null;
  estado: number | null;
  distanciaTramo: number;
  distanciaAcumulada: number;
};

export type DistanciaResult = {
  idCliente: number | null;
  fechaInicio: string;
  fechaFinal: string;
  /** Suma de `totalDistancia` de todos los recorridos (km). */
  totalDistancia: number;
  totalRecorridos: number;
  totalPosiciones: number;
  recorridos: DistanciaRecorridoItem[];
  /** Solo en modo paginado: la página de renglones. */
  filas?: DistanciaFilaItem[];
};

/** Evento de salida de geocerca (transición DENTRO → FUERA). */
export type SalidaGeocercaItem = {
  idCliente: number | null;
  nombreCliente: string | null;
  idInstalacion: number;
  idDispositivo: number;
  imei: string;
  numeroSerie: string | null;
  placas: string | null;
  economico: string | null;
  idGeocerca: number;
  nombreGeocerca: string;
  /** Geometría GeoJSON almacenada en `Geocercas.Geocerca` (polígono para mapa). */
  geocercaGeometria: unknown;
  /** Segundos fuera: hasta el reingreso o, sin reingreso, hasta la última posición del periodo. */
  tiempoAcumuladoSegundos: number | null;
  /** Fecha con la que se cerró `tiempoAcumuladoSegundos`. */
  tiempoAcumuladoHasta: string | null;
} & SalidaGeocercaDetectada;

export type SalidasGeocercaResult = {
  idCliente: number | null;
  nombreCliente: string | null;
  fechaInicio: string;
  fechaFinal: string;
  resumen: {
    totalSalidas: number;
    totalDispositivos: number;
    totalGeocercas: number;
    instalacionesEvaluadas: number;
    geocercasEvaluadas: number;
  };
  salidas: SalidaGeocercaItem[];
};

type GeocercaAplicable = {
  id: number;
  nombre: string;
  idInstalacion: number;
  /** Vehículo ligado a la geocerca: solo se evalúa en los tramos del equipo en ese vehículo. */
  idProducto: number;
  ring: Array<[number, number]>;
  geometria: unknown;
};

/** Cabecera de la única instalación del reporte por instalación. */
export type InstalacionSalidaGeocercaItem = {
  idInstalacion: number;
  idDispositivo: number | null;
  imei: string | null;
  numeroSerie: string | null;
  placas: string | null;
  economico: string | null;
  idProducto: number | null;
  nombreProducto: string | null;
};

export type SalidasGeocercaInstalacionResult = {
  idCliente: number | null;
  nombreCliente: string | null;
  fechaInicio: string;
  fechaFinal: string;
  instalacion: InstalacionSalidaGeocercaItem | null;
  /**
   * Dispositivos asociados a la instalación dentro del periodo, según
   * `Instalaciones` vigente + cadena de `HistoricoInstalaciones`.
   * Más de uno cuando hubo cambio de dispositivo en el periodo.
   */
  dispositivosEnPeriodo: DispositivoEnPeriodoItem[];
  resumen: {
    totalSalidas: number;
    /** Geocercas distintas con al menos una salida. */
    totalGeocercas: number;
    geocercasEvaluadas: number;
  };
  salidas: SalidaGeocercaItem[];
};

/** Tramo en que un dispositivo estuvo asociado a la instalación. */
export type DispositivoEnPeriodoItem = {
  idDispositivo: number;
  idProducto: number | null;
  imei: string;
  numeroSerie: string | null;
  placas: string | null;
  economico: string | null;
  /** Inicio de vigencia del tramo (asignación), `YYYY-MM-DD HH:mm:ss`. */
  vigenteDesde: string | null;
  /** Fin de vigencia del tramo; `null` = dispositivo actual. */
  vigenteHasta: string | null;
  /** Ventana efectiva consultada (intersección vigencia ∩ periodo). */
  desde: string;
  hasta: string;
};

/** Posición del recorrido posterior a una salida (GPS real, sin interpolar). */
export type RecorridoPosicionItem = {
  idPosicion: number;
  idDispositivo: number;
  imei: string;
  fechaHora: string | null;
  lat: number;
  lng: number;
  velocidad: number | null;
  estado: number | null;
  ignicion: number | null;
  /** Respecto a la geocerca del evento, calculado con su geometría actual. */
  estadoRespectoGeocerca: 'DENTRO' | 'FUERA' | null;
};

export type RecorridoSalidaGeocercaResult = {
  instalacion: InstalacionSalidaGeocercaItem | null;
  geocerca: {
    idGeocerca: number;
    nombre: string;
    geometria: unknown;
  };
  eventoSeleccionado: SalidaGeocercaItem;
  rangoEfectivo: {
    fechaInicio: string;
    fechaFinal: string;
    hastaUltimaPosicion: boolean;
  };
  dispositivosEnPeriodo: DispositivoEnPeriodoItem[];
  posiciones: RecorridoPosicionItem[];
  transiciones: Array<{
    tipo: 'SALIDA' | 'REINGRESO';
    fechaHora: string | null;
    idPosicion: number;
    idGeocerca: number;
  }>;
  ultimaPosicion: RecorridoPosicionItem | null;
  paginacion: {
    limite: number;
    devueltas: number;
    hayMas: boolean;
    cursorSiguiente: string | null;
  };
  avisos: {
    posicionesInvalidasOmitidas: number;
    posicionesDuplicadasOmitidas: number;
    huecosTransmision: Array<{
      desde: string;
      hasta: string;
      duracionSegundos: number;
    }>;
    ultimaPosicionDesactualizada: boolean;
    segundosSinTransmisionAlFinDelRango: number | null;
    limitaciones: string[];
  };
};

type InstalacionCandidataBase = {
  idInstalacion: number;
  /** Cliente de la instalación (reportes sin cliente: todos los del alcance). */
  idClienteInstalacion?: number;
  idDispositivo: number;
  imei: string;
  numeroSerie: string | null;
};

type InstalacionCandidata = InstalacionCandidataBase & ProductoPlanoPasoPoi;

/** Clientes que cubre un reporte: 'all' (rol sin filtro) o lista de ids. */
type AlcanceReporte = 'all' | number[];

type InstalacionCandidataVehiculo = {
  idInstalacion: number;
  idDispositivo: number;
  imei: string;
  numeroSerie: string | null;
  idProducto: number | null;
  idTipoProducto: number | null;
  nombreProducto: string | null;
  placas: string | null;
  economico: string | null;
  modelo: string | null;
  imagen: string | null;
};

type PoiNorm = {
  id: number;
  nombre: string;
  lat: number;
  lng: number;
  radioMetros: number;
};

/** Candidata de una instalación en uno de sus tramos de vigencia (§6). */
type CandidataEnTramo<T> = T & { tramo: TramoEnPeriodo };

/** Candidata dueña de la posición `(imei, fechaHora)`; null si cae fuera de todo tramo. */
function ubicarCandidata<T extends { imei: string; tramo: TramoEnPeriodo }>(
  candidatas: readonly T[],
  imei: string,
  fechaHora: unknown,
): T | null {
  const fecha = formatFechaPosicion(
    fechaHora as string | Date | null | undefined,
  )?.replace('T', ' ');
  if (!fecha) return null;
  return (
    candidatas.find((c) => c.imei === imei && enTramoRecortado(c.tramo, fecha)) ?? null
  );
}

function productoDe(c: object): number | null {
  const id = (c as { idProducto?: unknown }).idProducto;
  return id == null ? null : Number(id);
}

/**
 * La candidata con la etiqueta de otro producto: nombre, placas y económico de
 * ese producto; el resto de los datos del producto actual, vacíos.
 */
function conProducto<T extends object>(
  c: T,
  idProducto: number,
  e: { nombre: string | null; placa: string | null; eco: string | null } | undefined,
): T {
  const salida = { ...c } as Record<string, unknown>;
  for (const k of Object.keys(productoPlanoVacio())) {
    if (k in salida) salida[k] = null;
  }
  const valores: Record<string, unknown> = {
    idProducto,
    nombreProducto: e?.nombre ?? null,
    placaVehiculo: e?.placa ?? null,
    ecoVehiculo: e?.eco ?? null,
    placas: e?.placa ?? null,
    economico: e?.eco ?? null,
    modelo: null,
    imagen: null,
  };
  for (const [k, v] of Object.entries(valores)) {
    if (k in salida) salida[k] = v;
  }
  return salida as T;
}

function num(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function etiquetaOperacion(c: InstalacionCandidata): EtiquetaOperacion {
  return {
    idInstalacion: c.idInstalacion,
    idProducto: c.idProducto,
    placas: c.placaVehiculo,
    economico: c.ecoVehiculo,
    descripcion: c.nombreProducto ?? c.ecoVehiculo,
    imeis: [],
  };
}

function str(value: unknown): string | null {
  if (value == null || value === '') return null;
  const s = String(value).trim();
  return s === '' ? null : s;
}

function mapProductoPlano(row: Record<string, unknown>): ProductoPlanoPasoPoi {
  return {
    idProducto: num(row.idProducto),
    nombreProducto: str(row.nombreProducto),
    estatusProducto: num(row.estatusProducto),
    idTipoProducto: num(row.idTipoProducto),
    nombreTipoProducto: str(row.nombreTipoProducto),
    codigoTipoProducto: str(row.codigoTipoProducto),

    placaVehiculo: str(row.placaVehiculo),
    ecoVehiculo: str(row.ecoVehiculo),
    idMarcaVehiculo: num(row.idMarcaVehiculo),
    nombreMarcaVehiculo: str(row.nombreMarcaVehiculo),
    idModeloVehiculo: num(row.idModeloVehiculo),
    nombreModeloVehiculo: str(row.nombreModeloVehiculo),
    anioVehiculo: num(row.anioVehiculo),
    colorVehiculo: str(row.colorVehiculo),
    numeroSerieVehiculo: str(row.numeroSerieVehiculo),
    fotoVehiculo: str(row.fotoVehiculo),
    fotoFrenteVehiculo: str(row.fotoFrenteVehiculo),
    tarjetaCirculacionVehiculo: str(row.tarjetaCirculacionVehiculo),
    polizaSeguroVehiculo: str(row.polizaSeguroVehiculo),
    permisoCargaVehiculo: str(row.permisoCargaVehiculo),
    idCombustibleVehiculo: num(row.idCombustibleVehiculo),
    nombreCombustibleVehiculo: str(row.nombreCombustibleVehiculo),
    kmVehiculo: num(row.kmVehiculo),
    capacidadLitrosVehiculo: num(row.capacidadLitrosVehiculo),

    nombreActivo: str(row.nombreActivo),
    descripcionActivo: str(row.descripcionActivo),

    inmueble: str(row.inmueble),
    direccionFiscalInmueble: str(row.direccionFiscalInmueble),
    nombreRepresentanteInmueble: str(row.nombreRepresentanteInmueble),
    telefonoRepresentanteInmueble: str(row.telefonoRepresentanteInmueble),
    correoRepresentanteInmueble: str(row.correoRepresentanteInmueble),
    latInmueble: num(row.latInmueble),
    lngInmueble: num(row.lngInmueble),

    nombrePersona: str(row.nombrePersona),
    telefonoPersona: str(row.telefonoPersona),
  };
}

function productoPlanoVacio(): ProductoPlanoPasoPoi {
  return {
    idProducto: null,
    nombreProducto: null,
    estatusProducto: null,
    idTipoProducto: null,
    nombreTipoProducto: null,
    codigoTipoProducto: null,
    placaVehiculo: null,
    ecoVehiculo: null,
    idMarcaVehiculo: null,
    nombreMarcaVehiculo: null,
    idModeloVehiculo: null,
    nombreModeloVehiculo: null,
    anioVehiculo: null,
    colorVehiculo: null,
    numeroSerieVehiculo: null,
    fotoVehiculo: null,
    fotoFrenteVehiculo: null,
    tarjetaCirculacionVehiculo: null,
    polizaSeguroVehiculo: null,
    permisoCargaVehiculo: null,
    idCombustibleVehiculo: null,
    nombreCombustibleVehiculo: null,
    kmVehiculo: null,
    capacidadLitrosVehiculo: null,
    nombreActivo: null,
    descripcionActivo: null,
    inmueble: null,
    direccionFiscalInmueble: null,
    nombreRepresentanteInmueble: null,
    telefonoRepresentanteInmueble: null,
    correoRepresentanteInmueble: null,
    latInmueble: null,
    lngInmueble: null,
    nombrePersona: null,
    telefonoPersona: null,
  };
}

function pickProducto(c: InstalacionCandidata): ProductoPlanoPasoPoi {
  return {
    idProducto: c.idProducto,
    nombreProducto: c.nombreProducto,
    estatusProducto: c.estatusProducto,
    idTipoProducto: c.idTipoProducto,
    nombreTipoProducto: c.nombreTipoProducto,
    codigoTipoProducto: c.codigoTipoProducto,

    placaVehiculo: c.placaVehiculo,
    ecoVehiculo: c.ecoVehiculo,
    idMarcaVehiculo: c.idMarcaVehiculo,
    nombreMarcaVehiculo: c.nombreMarcaVehiculo,
    idModeloVehiculo: c.idModeloVehiculo,
    nombreModeloVehiculo: c.nombreModeloVehiculo,
    anioVehiculo: c.anioVehiculo,
    colorVehiculo: c.colorVehiculo,
    numeroSerieVehiculo: c.numeroSerieVehiculo,
    fotoVehiculo: c.fotoVehiculo,
    fotoFrenteVehiculo: c.fotoFrenteVehiculo,
    tarjetaCirculacionVehiculo: c.tarjetaCirculacionVehiculo,
    polizaSeguroVehiculo: c.polizaSeguroVehiculo,
    permisoCargaVehiculo: c.permisoCargaVehiculo,
    idCombustibleVehiculo: c.idCombustibleVehiculo,
    nombreCombustibleVehiculo: c.nombreCombustibleVehiculo,
    kmVehiculo: c.kmVehiculo,
    capacidadLitrosVehiculo: c.capacidadLitrosVehiculo,

    nombreActivo: c.nombreActivo,
    descripcionActivo: c.descripcionActivo,

    inmueble: c.inmueble,
    direccionFiscalInmueble: c.direccionFiscalInmueble,
    nombreRepresentanteInmueble: c.nombreRepresentanteInmueble,
    telefonoRepresentanteInmueble: c.telefonoRepresentanteInmueble,
    correoRepresentanteInmueble: c.correoRepresentanteInmueble,
    latInmueble: c.latInmueble,
    lngInmueble: c.lngInmueble,

    nombrePersona: c.nombrePersona,
    telefonoPersona: c.telefonoPersona,
  };
}

@Injectable()
export class ReportesService {
  private readonly logger = new Logger(ReportesService.name);

  /**
   * Cálculo completo de distancia paginada (docs/reportes-jornada.md, «Caché de páginas»):
   * la página 1 calcula y guarda; las siguientes de la misma consulta y usuario
   * lo reusan durante 5 min.
   */
  /**
   * Velocidad paginada: la página 1 lee el periodo y guarda las posiciones que
   * cumplen (id + unidad); las siguientes de la misma consulta y usuario solo
   * traen sus filas durante 5 min (~6 s → décimas por página).
   */
  private readonly cacheVelocidad = new CachePaginas<
    Array<{ id: number; cand: InstalacionCandidataVehiculo & { tramo: TramoEnPeriodo } }>
  >({
    vigenciaMs: 5 * 60_000,
    maxEntradas: 6,
    maxRenglones: 2_000_000,
  });

  private readonly cacheDistancia = new CachePaginas<{
    base: Omit<DistanciaResult, 'recorridos' | 'filas'>;
    recorridos: DistanciaRecorridoItem[];
    filas: DistanciaFilaItem[];
  }>({
    vigenciaMs: 5 * 60_000,
    maxEntradas: 6,
    maxRenglones: 2 * MAX_POSICIONES_DETALLE_DISTANCIA,
  });

  /**
   * Una carga de detalle de Distancia a la vez (cada una puede ocupar cientos de
   * MB); las demás esperan su turno en lugar de sumar memoria.
   */
  private colaDetalleDistancia: Promise<unknown> = Promise.resolve();

  constructor(
    @InjectRepository(PuntosInteres)
    private readonly puntosRepo: Repository<PuntosInteres>,
    @InjectRepository(Instalaciones)
    private readonly instalacionesRepo: Repository<Instalaciones>,
    @InjectRepository(Geocercas)
    private readonly geocercasRepo: Repository<Geocercas>,
    @InjectRepository(Clientes)
    private readonly clientesRepo: Repository<Clientes>,
    private readonly tenantFilter: TenantFilterService,
    private readonly tramos: TramosInstalacionService,
  ) {}

  /**
   * Expande las candidatas (instalaciones con su equipo actual) a una por tramo
   * de vigencia dentro del periodo (docs/motor-activos.md §6): cada equipo que
   * tuvo la instalación, solo mientras estuvo instalado en ella.
   */
  private async candidatasPorTramo<T extends InstalacionCandidataBase>(
    candidatos: readonly T[],
    fechaInicio: string,
    fechaFinal: string,
  ): Promise<Array<CandidataEnTramo<T>>> {
    if (!candidatos.length) return [];
    const porInstalacion = await this.tramos.tramosDe(
      candidatos.map((c) => c.idInstalacion),
    );
    const recortados = candidatos.flatMap((c) =>
      recortarTramos(
        porInstalacion.get(c.idInstalacion) ?? [],
        fechaInicio,
        fechaFinal,
      ).map((tramo) => ({ c, tramo })),
    );
    // Número de serie de los equipos anteriores (el actual ya viene en la candidata).
    const otros = [
      ...new Set(
        recortados
          .filter(({ c, tramo }) => tramo.idDispositivo !== c.idDispositivo)
          .map(({ tramo }) => tramo.idDispositivo),
      ),
    ];
    const series = new Map<number, string | null>();
    if (otros.length) {
      const filas = await this.instalacionesRepo.manager
        .getRepository(Dispositivos)
        .find({ where: { id: In(otros) }, select: { id: true, numeroSerie: true } });
      filas.forEach((d) => series.set(Number(d.id), d.numeroSerie ?? null));
    }
    // Tramos de otro producto (cambio de vehículo con el mismo equipo): su
    // etiqueta es la de ese producto, no la del actual.
    const otrosProductos = [
      ...new Set(
        recortados
          .filter(
            ({ c, tramo }) =>
              tramo.idProducto != null && tramo.idProducto !== productoDe(c),
          )
          .map(({ tramo }) => tramo.idProducto as number),
      ),
    ];
    const etiquetas = new Map<
      number,
      { nombre: string | null; placa: string | null; eco: string | null }
    >();
    if (otrosProductos.length) {
      const filas = await this.instalacionesRepo.manager
        .getRepository(Productos)
        .createQueryBuilder('prod')
        .leftJoin(
          Vehiculos,
          'v',
          'v.idProducto = prod.id AND v.idCliente = prod.idCliente',
        )
        .select([
          'prod.id AS id',
          'prod.nombre AS nombre',
          'v.placa AS placa',
          'v.numeroEconomico AS eco',
        ])
        .where('prod.id IN (:...ids)', { ids: otrosProductos })
        .getRawMany<Record<string, unknown>>();
      filas.forEach((r) =>
        etiquetas.set(Number(r.id), {
          nombre: str(r.nombre),
          placa: str(r.placa),
          eco: str(r.eco),
        }),
      );
    }
    return recortados.map(({ c, tramo }) => {
      const otroProducto = tramo.idProducto != null && tramo.idProducto !== productoDe(c);
      return {
        ...(otroProducto
          ? conProducto(
              c,
              tramo.idProducto as number,
              etiquetas.get(tramo.idProducto as number),
            )
          : c),
        idDispositivo: tramo.idDispositivo,
        imei: tramo.imei,
        numeroSerie:
          tramo.idDispositivo === c.idDispositivo
            ? c.numeroSerie
            : (series.get(tramo.idDispositivo) ?? null),
        tramo,
      };
    });
  }

  async pasoPorPuntoInteres(
    dto: PasoPorPoiDto,
    idClienteToken: number,
    rol: number,
    idUsuario: number,
  ): Promise<{ data: PasoPorPoiResult }> {
    try {
      const { idCliente, alcance } = await this.resolverAlcanceReporte(
        rol,
        idClienteToken,
        dto.idCliente,
      );

      let fechaInicio: string;
      let fechaFinal: string;
      try {
        fechaInicio = parseFechaHistorico(dto.fechaInicio);
        fechaFinal = parseFechaHistorico(dto.fechaFinal);
      } catch {
        throw new BadRequestException(
          'fechaInicio / fechaFinal tienen un formato inválido',
        );
      }
      if (fechaInicio > fechaFinal) {
        throw new BadRequestException('fechaInicio no puede ser posterior a fechaFinal');
      }

      if (
        diasDelPeriodo(fechaInicio.slice(0, 10), fechaFinal.slice(0, 10)).length >
        MAX_DIAS_JORNADA
      ) {
        throw new BadRequestException(
          `El periodo no puede pasar de ${MAX_DIAS_JORNADA} días`,
        );
      }

      const idsPoi = this.normalizeIds(dto.idsPuntoInteres);
      if (!idsPoi?.length) {
        throw new BadRequestException(
          'idsPuntoInteres debe incluir al menos un ID válido',
        );
      }

      const pois = await this.cargarPuntosDelCliente(alcance, idsPoi);

      const idsFiltro = await this.limitarPorAsignacion(
        { userId: idUsuario, idCliente: idClienteToken, rol },
        await this.resolverIdsInstalacionPorFiltro(alcance, dto.filtro, dto.valores),
      );

      const candidatos =
        idsFiltro !== null && idsFiltro.length === 0
          ? []
          : await this.cargarInstalacionesCandidatas(alcance, idsFiltro);

      const porPoi = candidatos.length
        ? await this.dispositivosPorPoi(candidatos, pois, fechaInicio, fechaFinal)
        : new Map<number, DispositivoPasoPoiItem[]>();
      const dispositivosUnicos = new Set<number>();
      const puntos: PasoPorPoiPuntoItem[] = pois.map((poi) => {
        const dispositivos = porPoi.get(poi.id) ?? [];
        dispositivos.forEach((d) => dispositivosUnicos.add(d.idDispositivo));
        return {
          idPuntoInteres: poi.id,
          nombrePuntoInteres: poi.nombre,
          lat: poi.lat,
          lng: poi.lng,
          radioMetros: poi.radioMetros,
          totalDispositivos: dispositivos.length,
          totalPosiciones: dispositivos.reduce((n, d) => n + d.cantidadPosiciones, 0),
          dispositivos,
        };
      });

      return {
        data: {
          idCliente,
          fechaInicio,
          fechaFinal,
          instalacionesEvaluadas: candidatos.length,
          totalDispositivosUnicos: dispositivosUnicos.size,
          puntos,
        },
      };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new BadRequestException((error as Error)?.message);
    }
  }

  async velocidad(
    dto: VelocidadDto,
    idClienteToken: number,
    rol: number,
    idUsuario: number,
  ): Promise<{ data: VelocidadResult; paginated?: Paginated }> {
    try {
      const { idCliente, alcance } = await this.resolverAlcanceReporte(
        rol,
        idClienteToken,
        dto.idCliente,
      );

      let fechaInicio: string;
      let fechaFinal: string;
      try {
        fechaInicio = parseFechaHistorico(dto.fechaInicio);
        fechaFinal = parseFechaHistorico(dto.fechaFinal);
      } catch {
        throw new BadRequestException(
          'fechaInicio / fechaFinal tienen un formato inválido',
        );
      }
      if (fechaInicio > fechaFinal) {
        throw new BadRequestException('fechaInicio no puede ser posterior a fechaFinal');
      }

      const velocidadMin = Number(dto.velocidad);
      if (!Number.isFinite(velocidadMin) || velocidadMin < 0) {
        throw new BadRequestException('velocidad debe ser un número >= 0');
      }

      // Sin `tiposProducto`, solo vehículos (como antes del 21/12/2026).
      const tiposProducto = dto.tiposProducto?.length
        ? [...new Set(dto.tiposProducto)].sort((a, b) => a - b)
        : [EnumTipoProducto.VEHICULO];
      const idsFiltro = await this.limitarPorAsignacion(
        { userId: idUsuario, idCliente: idClienteToken, rol },
        await this.resolverIdsInstalacionPorFiltro(alcance, dto.filtro, dto.valores),
      );

      const candidatos =
        idsFiltro !== null && idsFiltro.length === 0
          ? []
          : await this.cargarInstalacionesVehiculo(alcance, idsFiltro, tiposProducto);

      if (!candidatos.length) {
        return {
          data: {
            idCliente,
            fechaInicio,
            fechaFinal,
            velocidad: velocidadMin,
            total: 0,
            posiciones: [],
          },
        };
      }

      const paginar = dto.page != null || dto.limit != null;
      const page = Math.max(1, Math.trunc(Number(dto.page) || 1));
      const limit = Math.min(
        MAX_LIMIT_VELOCIDAD,
        Math.max(1, Math.trunc(Number(dto.limit) || 100)),
      );
      const { total, posiciones } = await this.consultarPosicionesPorVelocidad({
        candidatos,
        velocidadMin,
        fechaInicio,
        fechaFinal,
        pagina: paginar ? { page, limit } : null,
        clave: paginar
          ? claveConsulta({
              idUsuario,
              rol,
              idClienteToken,
              idCliente: dto.idCliente ?? null,
              filtro: dto.filtro ?? null,
              valores: dto.valores ?? null,
              fechaInicio: dto.fechaInicio,
              fechaFinal: dto.fechaFinal,
              velocidad: velocidadMin,
              tiposProducto,
            })
          : null,
      });
      if (paginar) {
        return {
          data: {
            idCliente,
            fechaInicio,
            fechaFinal,
            velocidad: velocidadMin,
            total,
            posiciones,
          },
          paginated: { total, page, limit, totalPages: Math.ceil(total / limit) },
        };
      }

      return {
        data: {
          idCliente,
          fechaInicio,
          fechaFinal,
          velocidad: velocidadMin,
          total,
          posiciones,
        },
      };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new BadRequestException((error as Error)?.message);
    }
  }

  /** Alcance, fechas y candidatas del reporte de posiciones (completo, por páginas o CSV). */
  private async prepararPosiciones(
    dto: ReportePosicionesDto,
    idClienteToken: number,
    rol: number,
    idUsuario: number,
  ): Promise<{
    idCliente: number | null;
    fechaInicio: string;
    fechaFinal: string;
    candidatos: InstalacionCandidata[];
  }> {
    const { idCliente, alcance } = await this.resolverAlcanceReporte(
      rol,
      idClienteToken,
      dto.idCliente,
    );

    let fechaInicio: string;
    let fechaFinal: string;
    try {
      fechaInicio = parseFechaHistorico(dto.fechaInicio);
      fechaFinal = parseFechaHistorico(dto.fechaFinal);
    } catch {
      throw new BadRequestException(
        'fechaInicio / fechaFinal tienen un formato inválido',
      );
    }
    if (fechaInicio > fechaFinal) {
      throw new BadRequestException('fechaInicio no puede ser posterior a fechaFinal');
    }

    const idsFiltro = await this.limitarPorAsignacion(
      { userId: idUsuario, idCliente: idClienteToken, rol },
      await this.resolverIdsInstalacionPorFiltro(alcance, dto.filtro, dto.valores),
    );

    const candidatos =
      idsFiltro !== null && idsFiltro.length === 0
        ? []
        : await this.cargarInstalacionesCandidatas(alcance, idsFiltro);
    return { idCliente, fechaInicio, fechaFinal, candidatos };
  }

  async posiciones(
    dto: ReportePosicionesDto,
    idClienteToken: number,
    rol: number,
    idUsuario: number,
  ): Promise<{ data: ReportePosicionesLigeroResult | PosicionesPorPaginaResult }> {
    try {
      if (dto.limite != null || dto.cursor != null) {
        return await this.posicionesPorPagina(dto, idClienteToken, rol, idUsuario);
      }
      const { idCliente, fechaInicio, fechaFinal, candidatos } =
        await this.prepararPosiciones(dto, idClienteToken, rol, idUsuario);

      if (!candidatos.length) {
        return {
          data: {
            idCliente,
            fechaInicio,
            fechaFinal,
            total: 0,
            posiciones: [],
          },
        };
      }

      const porTramo = await this.candidatasPorTramo(candidatos, fechaInicio, fechaFinal);
      const posiciones = porTramo.length ? await this.posicionesLigeras(porTramo) : [];

      return {
        data: {
          idCliente,
          fechaInicio,
          fechaFinal,
          total: posiciones.length,
          posiciones,
        },
      };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new BadRequestException((error as Error)?.message);
    }
  }

  /**
   * Una página del reporte de posiciones (docs/reporte-posiciones.md). La
   * primera trae además el total y los conteos por unidad y estado de todo el
   * periodo; las siguientes se piden con `cursor` (keyset por fecha + id).
   */
  private async posicionesPorPagina(
    dto: ReportePosicionesDto,
    idClienteToken: number,
    rol: number,
    idUsuario: number,
  ): Promise<{ data: PosicionesPorPaginaResult }> {
    const limite = Math.min(
      LIMITE_POSICIONES_MAX,
      Math.max(1, Math.trunc(Number(dto.limite) || LIMITE_POSICIONES_DEFECTO)),
    );
    const cursor = dto.cursor ? decodificarCursorPosiciones(dto.cursor) : null;
    const { idCliente, fechaInicio, fechaFinal, candidatos } =
      await this.prepararPosiciones(dto, idClienteToken, rol, idUsuario);
    const porTramo = candidatos.length
      ? await this.candidatasPorTramo(candidatos, fechaInicio, fechaFinal)
      : [];

    let indice: IndicePosiciones = cursor?.i ?? 'imei';
    let primera: Pick<PosicionesPorPaginaResult, 'total' | 'resumen'> = {};
    if (!cursor) {
      const porUnidadEstado = porTramo.length
        ? await this.conteosPosiciones(porTramo)
        : [];
      const total = porUnidadEstado.reduce((s, c) => s + c.total, 0);
      indice = indiceParaTotal(total);
      primera = { total, resumen: { porUnidadEstado } };
    }

    const filas = porTramo.length
      ? await this.paginaPosiciones(porTramo, indice, cursor, limite + 1)
      : [];
    const hayMas = filas.length > limite;
    const pagina = filas.slice(0, limite);
    const ultima = pagina[pagina.length - 1];
    return {
      data: {
        idCliente,
        fechaInicio,
        fechaFinal,
        ...primera,
        posiciones: pagina
          .map((f) => f.item)
          .filter((p): p is PosicionLigera => p != null),
        paginacion: {
          limite,
          devueltas: pagina.length,
          hayMas,
          cursorSiguiente:
            hayMas && ultima
              ? codificarCursorPosiciones({ f: ultima.fechaDb, id: ultima.id, i: indice })
              : null,
        },
      },
    };
  }

  /**
   * Todas las posiciones del periodo en filas ligeras (modo ligero de la
   * respuesta completa), fecha DESC e id DESC; `lat`/`lng` en 0 sin coordenada.
   */
  private async posicionesLigeras(
    porTramo: ReadonlyArray<CandidataEnTramo<InstalacionCandidata>>,
  ): Promise<Array<PosicionLigera & { lat: number; lng: number }>> {
    const cond = condicionTramosPosicional(
      'p',
      porTramo.map((c) => c.tramo),
    );
    const rows: Array<Record<string, unknown>> =
      await this.instalacionesRepo.manager.query(
        `SELECT ${ReportesService.COLUMNAS_POSICION_LIGERA}
         FROM Posiciones p WHERE ${cond.sql}
        ORDER BY p.FechaHora DESC, p.Id DESC`,
        cond.params,
      );
    const salida: Array<PosicionLigera & { lat: number; lng: number }> = [];
    for (const row of rows) {
      const { item } = this.posicionLigera(porTramo, row);
      if (item) salida.push({ ...item, lat: item.lat ?? 0, lng: item.lng ?? 0 });
    }
    return salida;
  }

  /** Etiqueta de la unidad de una candidata en su tramo. */
  private etiquetaUnidad(c: InstalacionCandidata): EtiquetaUnidad {
    return {
      idInstalacion: c.idInstalacion,
      placas: c.placaVehiculo ?? null,
      economico: c.ecoVehiculo ?? null,
      descripcion: c.nombreProducto ?? c.nombreActivo ?? c.inmueble ?? null,
    };
  }

  /** Fila ligera de una posición cruda; null si no cae en ningún tramo. */
  private posicionLigera(
    porTramo: ReadonlyArray<CandidataEnTramo<InstalacionCandidata>>,
    row: Record<string, unknown>,
  ): { item: PosicionLigera | null; fechaDb: string } {
    const fechaHora =
      formatFechaPosicion(row.fechaHora as string | Date | null | undefined) ?? '';
    const imei = imeiToString(row.imei);
    const cand =
      imei && fechaHora ? ubicarCandidata(porTramo, imei, row.fechaHora) : null;
    return {
      fechaDb: fechaHora.replace('T', ' '),
      item:
        cand && imei
          ? {
              id: Number(row.id),
              ...this.etiquetaUnidad(cand),
              imei,
              lat: num(row.lat),
              lng: num(row.lng),
              velocidad: num(row.velocidad),
              estado: num(row.estado),
              ignicion: num(row.ignicion),
              fechaHora,
            }
          : null,
    };
  }

  private static readonly COLUMNAS_POSICION_LIGERA =
    'p.Id AS id, CAST(p.Imei AS CHAR) AS imei, p.Lat AS lat, p.Lng AS lng, ' +
    'p.Velocidad AS velocidad, p.Estado AS estado, p.Ignicion AS ignicion, p.FechaHora AS fechaHora';

  /**
   * Una página por keyset (fecha DESC, id DESC). Con muchas posiciones en el
   * periodo se fuerza el índice de fecha; con pocas, el optimizador usa el de
   * IMEI (ver `UMBRAL_INDICE_FECHA`).
   */
  private async paginaPosiciones(
    porTramo: ReadonlyArray<CandidataEnTramo<InstalacionCandidata>>,
    indice: IndicePosiciones,
    cursor: { f: string; id: number } | null,
    cuantas: number,
  ): Promise<Array<{ id: number; fechaDb: string; item: PosicionLigera | null }>> {
    const tramos = porTramo.map((c) => c.tramo);
    const cond = condicionTramosPosicional('p', tramos);
    const desde = tramos.reduce((m, t) => (t.desde < m ? t.desde : m), tramos[0].desde);
    const hasta = tramos.reduce((m, t) => (t.hasta > m ? t.hasta : m), tramos[0].hasta);
    const params: unknown[] = [...cond.params, desde, hasta];
    let where = `${cond.sql} AND p.FechaHora >= ? AND p.FechaHora <= ?`;
    if (cursor) {
      where += ' AND (p.FechaHora < ? OR (p.FechaHora = ? AND p.Id < ?))';
      params.push(cursor.f, cursor.f, cursor.id);
    }
    params.push(cuantas);
    const rows: Array<Record<string, unknown>> =
      await this.instalacionesRepo.manager.query(
        `SELECT ${ReportesService.COLUMNAS_POSICION_LIGERA}
         FROM Posiciones p ${indice === 'fecha' ? 'FORCE INDEX (IX_Posiciones_Fecha)' : ''}
        WHERE ${where}
        ORDER BY p.FechaHora DESC, p.Id DESC
        LIMIT ?`,
        params,
      );
    return rows.map((row) => ({
      id: Number(row.id),
      ...this.posicionLigera(porTramo, row),
    }));
  }

  /**
   * Posiciones por unidad, IMEI y estado en todo el periodo. Un IMEI con un
   * solo tramo se cuenta en una consulta agrupada; uno con varios (pasó por
   * otra instalación en el periodo), tramo por tramo.
   */
  private async conteosPosiciones(
    porTramo: ReadonlyArray<CandidataEnTramo<InstalacionCandidata>>,
  ): Promise<ConteoUnidadEstado[]> {
    const porImei = new Map<string, Array<CandidataEnTramo<InstalacionCandidata>>>();
    for (const c of porTramo) {
      const lista = porImei.get(c.tramo.imei) ?? [];
      lista.push(c);
      porImei.set(c.tramo.imei, lista);
    }
    const filas: ConteoUnidadEstado[] = [];
    const simples = [...porImei.values()].filter((l) => l.length === 1).map((l) => l[0]);
    if (simples.length) {
      const deImei = new Map(simples.map((c) => [c.tramo.imei, c]));
      const cond = condicionTramosPosicional(
        'p',
        simples.map((c) => c.tramo),
      );
      const rows: Array<Record<string, unknown>> =
        await this.instalacionesRepo.manager.query(
          `SELECT CAST(p.Imei AS CHAR) AS imei, p.Estado AS estado, COUNT(*) AS total
           FROM Posiciones p WHERE ${cond.sql} GROUP BY p.Imei, p.Estado`,
          cond.params,
        );
      for (const r of rows) {
        const imei = imeiToString(r.imei);
        const c = imei ? deImei.get(imei) : undefined;
        if (!c || !imei) continue;
        filas.push({
          ...this.etiquetaUnidad(c),
          imei,
          estado: num(r.estado),
          total: Number(r.total),
        });
      }
    }
    for (const lista of porImei.values()) {
      if (lista.length === 1) continue;
      for (const c of lista) {
        const cond = condicionTramosPosicional('p', [c.tramo]);
        const rows: Array<Record<string, unknown>> =
          await this.instalacionesRepo.manager.query(
            `SELECT p.Estado AS estado, COUNT(*) AS total
             FROM Posiciones p WHERE ${cond.sql} GROUP BY p.Estado`,
            cond.params,
          );
        for (const r of rows) {
          filas.push({
            ...this.etiquetaUnidad(c),
            imei: c.tramo.imei,
            estado: num(r.estado),
            total: Number(r.total),
          });
        }
      }
    }
    return agruparConteos(filas);
  }

  /**
   * CSV de todas las posiciones del periodo (docs/reporte-posiciones.md), en
   * streaming: no se carga en memoria. Ordenado por IMEI y fecha (el orden del
   * índice, sin ordenar en MySQL). UTF-8 con BOM para Excel.
   */
  async exportarPosicionesCsv(
    dto: ReportePosicionesDto,
    idClienteToken: number,
    rol: number,
    idUsuario: number,
    res: Response,
  ): Promise<void> {
    const { fechaInicio, fechaFinal, candidatos } = await this.prepararPosiciones(
      dto,
      idClienteToken,
      rol,
      idUsuario,
    );
    const porTramo = candidatos.length
      ? await this.candidatasPorTramo(candidatos, fechaInicio, fechaFinal)
      : [];
    const nombre = `posiciones_${fechaInicio.slice(0, 10)}_${fechaFinal.slice(0, 10)}.csv`;
    res.status(200);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.write(`\uFEFF${lineaCsv(ENCABEZADOS_CSV_POSICIONES)}`);
    if (!porTramo.length) {
      res.end();
      return;
    }
    const cond = condicionTramosPosicional(
      'p',
      porTramo.map((c) => c.tramo),
    );
    const runner = this.instalacionesRepo.manager.connection.createQueryRunner();
    try {
      const fuente = await runner.stream(
        `SELECT ${ReportesService.COLUMNAS_POSICION_LIGERA}
           FROM Posiciones p WHERE ${cond.sql}
          ORDER BY p.Imei, p.FechaHora, p.Id`,
        cond.params,
      );
      const aCsv = new Transform({
        writableObjectMode: true,
        transform: (row: Record<string, unknown>, _enc, listo) => {
          const { item } = this.posicionLigera(porTramo, row);
          listo(null, item ? lineaCsvPosicion(item) : '');
        },
      });
      await pipeline(fuente, aCsv, res);
    } catch (error) {
      // Ya se mandaron encabezados: solo queda cortar la descarga.
      this.logger.error(`CSV de posiciones interrumpido: ${(error as Error)?.message}`);
      if (!res.writableEnded) res.destroy(error as Error);
    } finally {
      await runner.release();
    }
  }

  async ultimaPosicion(
    dto: UltimaPosicionDto,
    idClienteToken: number,
    rol: number,
    idUsuario: number,
  ): Promise<{ data: UltimaPosicionResult }> {
    try {
      const { idCliente, alcance } = await this.resolverAlcanceReporte(
        rol,
        idClienteToken,
        dto.idCliente,
      );

      let fechaInicio: string;
      let fechaFinal: string;
      try {
        fechaInicio = parseFechaHistorico(dto.fechaInicio);
        fechaFinal = parseFechaHistorico(dto.fechaFinal);
      } catch {
        throw new BadRequestException(
          'fechaInicio / fechaFinal tienen un formato inválido',
        );
      }
      if (fechaInicio > fechaFinal) {
        throw new BadRequestException('fechaInicio no puede ser posterior a fechaFinal');
      }

      const idsFiltro = await this.limitarPorAsignacion(
        { userId: idUsuario, idCliente: idClienteToken, rol },
        await this.resolverIdsInstalacionPorFiltro(alcance, dto.filtro, dto.valores),
      );

      const candidatos =
        idsFiltro !== null && idsFiltro.length === 0
          ? []
          : await this.cargarInstalacionesCandidatas(alcance, idsFiltro);

      if (!candidatos.length) {
        return {
          data: {
            idCliente,
            fechaInicio,
            fechaFinal,
            total: 0,
            posiciones: [],
          },
        };
      }

      const posiciones = await this.consultarUltimasPosicionesPorPeriodo({
        candidatos,
        fechaInicio,
        fechaFinal,
      });

      return {
        data: {
          idCliente,
          fechaInicio,
          fechaFinal,
          total: posiciones.length,
          posiciones,
        },
      };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new BadRequestException((error as Error)?.message);
    }
  }

  /**
   * Distancia recorrida por IMEI en el periodo.
   * Misma lógica Haversine que `GET /monitoreo/:idInstalacion/historico`
   * (`calcularDistanciaHistoricoMonitoreo`: suma todos los tramos consecutivos).
   */
  /**
   * `enriquecer` (jornada del controlador) se aplica una vez al cálculo
   * completo, así que las páginas en caché la traen sin recalcularla.
   */
  async distancia(
    dto: DistanciaDto,
    idClienteToken: number,
    rol: number,
    idUsuario: number,
    enriquecer?: (
      recorridos: DistanciaRecorridoItem[],
    ) => Promise<DistanciaRecorridoItem[]>,
  ): Promise<{ data: DistanciaResult; paginated?: Paginated }> {
    try {
      // Paginación opcional: sin page ni limit → respuesta completa (compatibilidad).
      // soloResumen: solo totales y porDia, por lotes; ignora page/limit y no usa la caché.
      const soloResumen = dto.soloResumen === true;
      const paginar = !soloResumen && (dto.page != null || dto.limit != null);
      const page = paginar ? Math.max(1, Math.trunc(Number(dto.page) || 1)) : 1;
      const limit = paginar
        ? Math.min(200, Math.max(1, Math.trunc(Number(dto.limit) || 20)))
        : 0;
      const clave = paginar
        ? claveConsulta({
            idUsuario,
            rol,
            idClienteToken,
            idCliente: dto.idCliente ?? null,
            filtro: dto.filtro ?? null,
            valores: dto.valores ?? null,
            fechaInicio: dto.fechaInicio,
            fechaFinal: dto.fechaFinal,
            conJornada: !!enriquecer,
          })
        : null;
      // La página 1 siempre recalcula (datos frescos); las demás reusan.
      const guardado = clave && page > 1 ? this.cacheDistancia.obtener(clave) : undefined;
      if (guardado) return this.paginaDistancia(guardado, page, limit);

      const { idCliente, alcance } = await this.resolverAlcanceReporte(
        rol,
        idClienteToken,
        dto.idCliente,
      );

      let fechaInicio: string;
      let fechaFinal: string;
      try {
        fechaInicio = parseFechaHistorico(dto.fechaInicio);
        fechaFinal = parseFechaHistorico(dto.fechaFinal);
      } catch {
        throw new BadRequestException(
          'fechaInicio / fechaFinal tienen un formato inválido',
        );
      }
      if (fechaInicio > fechaFinal) {
        throw new BadRequestException('fechaInicio no puede ser posterior a fechaFinal');
      }

      const idsFiltro = await this.limitarPorAsignacion(
        { userId: idUsuario, idCliente: idClienteToken, rol },
        await this.resolverIdsInstalacionPorFiltro(alcance, dto.filtro, dto.valores),
      );

      const candidatos =
        idsFiltro !== null && idsFiltro.length === 0
          ? []
          : await this.cargarInstalacionesCandidatas(alcance, idsFiltro);

      if (!candidatos.length) {
        return this.armarRespuestaDistancia(
          {
            idCliente,
            fechaInicio,
            fechaFinal,
            totalDistancia: 0,
            totalRecorridos: 0,
            totalPosiciones: 0,
          },
          [],
          paginar,
          page,
          limit,
          clave,
        );
      }

      const candPorInstalacion = new Map(candidatos.map((c) => [c.idInstalacion, c]));
      const modoKm = modoCalculoKm();
      const comparacion: ComparacionKm[] = [];
      const recorridos: DistanciaRecorridoItem[] = [];
      let totalDistancia = 0;
      let totalPosiciones = 0;
      const sumar = (
        pts: PuntoDistancia[] | ReportePosicionItem[],
        conPosiciones: boolean,
      ) => {
        const r = this.armarRecorridoDistancia(
          pts,
          candPorInstalacion,
          fechaInicio,
          fechaFinal,
          modoKm,
          comparacion,
          conPosiciones,
        );
        if (!r) return;
        recorridos.push(r);
        totalDistancia += r.totalDistancia;
        totalPosiciones += r.total;
      };
      const responder = async () => {
        if (comparacion.length) {
          this.logger.log(resumenComparacionKm('distancia', comparacion));
        }
        recorridos.sort((a, b) => a.idInstalacion - b.idInstalacion);
        return this.armarRespuestaDistancia(
          {
            idCliente,
            fechaInicio,
            fechaFinal,
            totalDistancia: redondearKm(totalDistancia),
            totalRecorridos: recorridos.length,
            totalPosiciones,
          },
          enriquecer ? await enriquecer(recorridos) : recorridos,
          paginar,
          page,
          limit,
          clave,
        );
      };

      if (soloResumen) {
        // Por lotes de instalaciones: en memoria solo las posiciones de un lote.
        for (const lote of lotesPorInstalacion(candidatos, LOTE_DISTANCIA_RESUMEN)) {
          const puntos = await this.consultarPuntosDistancia(
            lote,
            fechaInicio,
            fechaFinal,
          );
          for (const pts of agruparPorRecorrido(puntos).values()) sumar(pts, false);
        }
        return await responder();
      }

      // Detalle: todas las posiciones en memoria → tope de tamaño y de una en una.
      return await this.enColaDetalleDistancia(async () => {
        await this.verificarTamanoDetalleDistancia(candidatos, fechaInicio, fechaFinal);
        const posiciones = await this.consultarPosicionesPorPeriodo({
          candidatos,
          fechaInicio,
          fechaFinal,
        });
        for (const pts of agruparPorRecorrido(posiciones).values()) sumar(pts, true);
        return responder();
      });
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new BadRequestException((error as Error)?.message);
    }
  }

  /**
   * Posiciones de operación por instalación para jornada / motor / flota del
   * día (docs/fis-fiber, ruta del back §2): mismas reglas de alcance, filtro y
   * tramos de vigencia que `distancia`, solo las columnas que usa el cálculo y
   * en orden ASC. Trae además las 6 h previas a `desde` para saber cómo
   * amaneció la unidad. Solo instalaciones con tramo de vigencia en el periodo.
   * Entrega las unidades por lotes a `alLote`, en el orden de las instalaciones.
   */
  async posicionesOperacion(
    dto: ConsultaUnidades,
    desde: string,
    hasta: string,
    idClienteToken: number,
    rol: number,
    idUsuario: number,
    alLote: (unidades: UnidadOperacion[]) => void,
  ): Promise<{ idCliente: number | null }> {
    const { idCliente, candidatos } = await this.candidatosDelAlcance(
      dto,
      idClienteToken,
      rol,
      idUsuario,
    );
    // Por lotes de instalaciones: en memoria solo las posiciones de un lote
    // (toda la flota con 21 días eran ~1.5 millones de filas a la vez, 1.5 GB).
    for (const lote of lotesPorInstalacion(candidatos, LOTE_OPERACION)) {
      alLote(await this.posicionesDeCandidatos(lote, desde, hasta));
    }
    return { idCliente };
  }

  /** Instalaciones del alcance y filtro, sin posiciones (contadores, odómetro). */
  async unidadesDelAlcance(
    dto: ConsultaUnidades,
    idClienteToken: number,
    rol: number,
    idUsuario: number,
  ): Promise<{ idCliente: number | null; unidades: EtiquetaOperacion[] }> {
    const { idCliente, candidatos } = await this.candidatosDelAlcance(
      dto,
      idClienteToken,
      rol,
      idUsuario,
    );
    return {
      idCliente,
      unidades: candidatos.map((c) => ({
        ...etiquetaOperacion(c),
        imeis: c.imei ? [c.imei] : [],
      })),
    };
  }

  /** Todas las instalaciones (resumen diario nocturno, sin usuario), por id. */
  async idsInstalacionSistema(): Promise<number[]> {
    const candidatos = await this.cargarInstalacionesCandidatas('all', null);
    return candidatos.map((c) => c.idInstalacion).sort((a, b) => a - b);
  }

  /** Posiciones de operación de ciertas instalaciones, sin alcance de usuario (sistema). */
  async posicionesOperacionSistema(
    idsInstalacion: number[],
    desde: string,
    hasta: string,
  ): Promise<UnidadOperacion[]> {
    if (!idsInstalacion.length) return [];
    const candidatos = await this.cargarInstalacionesCandidatas('all', idsInstalacion);
    return this.posicionesDeCandidatos(candidatos, desde, hasta);
  }

  private async candidatosDelAlcance(
    dto: ConsultaUnidades,
    idClienteToken: number,
    rol: number,
    idUsuario: number,
  ): Promise<{ idCliente: number | null; candidatos: InstalacionCandidata[] }> {
    const { idCliente, alcance } = await this.resolverAlcanceReporte(
      rol,
      idClienteToken,
      dto.idCliente,
    );
    const idsFiltro = await this.limitarPorAsignacion(
      { userId: idUsuario, idCliente: idClienteToken, rol },
      await this.resolverIdsInstalacionPorFiltro(alcance, dto.filtro, dto.valores),
    );
    const candidatos =
      idsFiltro !== null && idsFiltro.length === 0
        ? []
        : await this.cargarInstalacionesCandidatas(alcance, idsFiltro);
    return { idCliente, candidatos };
  }

  private async posicionesDeCandidatos(
    candidatos: InstalacionCandidata[],
    desde: string,
    hasta: string,
  ): Promise<UnidadOperacion[]> {
    if (!candidatos.length) return [];
    const conPrevias = fechaDeMs(
      msDeFecha(desde) - HORAS_PREVIAS_JORNADA * 3_600_000,
    ).replace('T', ' ');
    // Y hasta 2 h después: la primera posición del día siguiente cierra el último tramo.
    const conSiguiente = fechaDeMs(msDeFecha(hasta) + 2 * 3_600_000).replace('T', ' ');
    const porTramo = await this.candidatasPorTramo(candidatos, conPrevias, conSiguiente);
    if (!porTramo.length) return [];

    // Solo las que estuvieron instaladas en el periodo (sin contar las 6 h previas).
    const vigentes = new Set(
      (await this.candidatasPorTramo(candidatos, desde, hasta)).map(
        (c) => c.idInstalacion,
      ),
    );
    const unidades = new Map<number, UnidadOperacion>();
    for (const c of candidatos) {
      if (!vigentes.has(c.idInstalacion)) continue;
      unidades.set(c.idInstalacion, { ...etiquetaOperacion(c), puntos: [] });
    }
    if (!unidades.size) return [];

    // Condiciones simples (IMEI y rango total); el tramo de cada fila se revisa
    // abajo con `ubicarCandidata`. Un OR por tramo hacía que MySQL evaluara
    // decenas de términos por fila (como en Velocidad).
    const imeis = [...new Set(porTramo.map((c) => c.imei))];
    let rangoDesde = porTramo[0].tramo.desde;
    let rangoHasta = porTramo[0].tramo.hasta;
    for (const c of porTramo) {
      if (c.tramo.desde < rangoDesde) rangoDesde = c.tramo.desde;
      if (c.tramo.hasta > rangoHasta) rangoHasta = c.tramo.hasta;
    }
    const rows = await this.instalacionesRepo.manager
      .getRepository(Posiciones)
      .createQueryBuilder('p')
      .select([
        'p.id AS id',
        'CAST(p.imei AS CHAR) AS imei',
        'p.lat AS lat',
        'p.lng AS lng',
        'p.estado AS estado',
        'p.fechaHora AS fechaHora',
        'p.velocidad AS velocidad',
        'p.ignicion AS ignicion',
        'p.idEvento AS idEvento',
        'p.fuentePosicion AS fuentePosicion',
        'p.radioM AS radioM',
        'p.odometro AS odometro',
      ])
      .where('p.imei IN (:...imeis)', { imeis })
      .andWhere('p.fechaHora BETWEEN :rangoDesde AND :rangoHasta', {
        rangoDesde,
        rangoHasta,
      })
      .orderBy('p.fechaHora', 'ASC')
      .addOrderBy('p.id', 'ASC')
      .getRawMany<Record<string, unknown>>();

    const sinIgnicion = await this.imeisSinIgnicion(imeis);
    for (const row of rows) {
      const imei = imeiToString(row.imei);
      if (!imei) continue;
      const cand = ubicarCandidata(porTramo, imei, row.fechaHora);
      const fechaHora = formatFechaPosicion(
        row.fechaHora as string | Date | null | undefined,
      );
      const unidad = cand ? unidades.get(cand.idInstalacion) : undefined;
      if (!unidad || !fechaHora) continue;
      if (!unidad.imeis.includes(imei)) unidad.imeis.push(imei);
      unidad.puntos.push({
        id: Number(row.id),
        fechaHora,
        lat: num(row.lat),
        lng: num(row.lng),
        velocidad: num(row.velocidad),
        ignicion: sinIgnicion.has(imei) ? null : num(row.ignicion),
        idEvento: num(row.idEvento),
        estado: num(row.estado),
        fuentePosicion: num(row.fuentePosicion),
        radioM: num(row.radioM),
        odometro: num(row.odometro),
      });
    }
    return [...unidades.values()].sort((a, b) => a.idInstalacion - b.idInstalacion);
  }

  /**
   * IMEI de teléfonos, relojes y rastreadores Hope ZX: no tienen ignición, aunque
   * la app de teléfonos y el Hope ZX mandan `Ignicion` 0. En la jornada su
   * ignición va en null, para que sus tramos salgan en movimiento o detenido y
   * no apagados (21/12/2026).
   */
  private async imeisSinIgnicion(imeis: string[]): Promise<Set<string>> {
    if (!imeis.length) return new Set();
    const rows = await this.instalacionesRepo.manager
      .getRepository(Dispositivos)
      .createQueryBuilder('d')
      .select('CAST(d.imei AS CHAR)', 'imei')
      .where('d.imei IN (:...imeis)', { imeis })
      .andWhere(
        '(d.idTipoDispositivo IN (:...tipos) OR d.idModelo IN' +
          ' (SELECT m.Id FROM CatModelos m WHERE m.Nombre IN (:...modelos)))',
        {
          tipos: [EnumTipoDispositivo.TELEFONO, EnumTipoDispositivo.RELOJ],
          modelos: MODELOS_SIN_IGNICION,
        },
      )
      .getRawMany<{ imei: unknown }>();
    return new Set(rows.map((r) => imeiToString(r.imei)).filter((x): x is string => !!x));
  }

  /**
   * Geocercas y puntos de interés ligados a cada vehículo (`ProductosGeocerca`,
   * `ProductosPuntoInteres`), para ubicar las paradas. Solo activos.
   */
  async lugaresDeVehiculos(idsProducto: number[]): Promise<Map<number, LugaresVehiculo>> {
    const productos = [
      ...new Set(idsProducto.filter((x) => Number.isFinite(x) && x > 0)),
    ];
    const lugares = new Map<number, LugaresVehiculo>(
      productos.map((id) => [id, { geocercas: [], puntos: [] }]),
    );
    if (!productos.length) return lugares;

    for (const g of await this.cargarGeocercasDeVehiculos(productos, null)) {
      const ring = extractOuterRing(g.geocerca);
      if (!ring) continue;
      for (const idProducto of g.vehiculos) {
        lugares
          .get(idProducto)
          ?.geocercas.push({ id: Number(g.id), nombre: g.nombre, ring });
      }
    }

    const puntos = await this.puntosRepo
      .createQueryBuilder('poi')
      .innerJoin(
        ProductosPuntoInteres,
        'pp',
        'pp.idPuntoInteres = poi.id AND pp.estatus = :activo',
      )
      .select([
        'poi.id AS id',
        'poi.nombre AS nombre',
        'poi.lat AS lat',
        'poi.lng AS lng',
        'poi.radioMetros AS radioMetros',
        'pp.idProducto AS idProducto',
      ])
      .where('poi.estatus = :activo', { activo: EstatusEnum.ACTIVO })
      .andWhere('pp.idProducto IN (:...productos)', { productos })
      .getRawMany<Record<string, unknown>>();
    for (const r of puntos) {
      const lat = num(r.lat);
      const lng = num(r.lng);
      if (lat == null || lng == null) continue;
      const radio = num(r.radioMetros);
      lugares.get(Number(r.idProducto))?.puntos.push({
        id: Number(r.id),
        nombre: String(r.nombre ?? ''),
        lat,
        lng,
        radioMetros: radio != null && radio > 0 ? radio : 25,
      });
    }
    return lugares;
  }

  /**
   * Km por día de un recorrido: suma `distanciaTramo` por día de la posición
   * (el tramo se asigna al día del punto más reciente) y completa con 0
   * todos los días del periodo para que las series compartan el eje X.
   */
  /**
   * Fotos del periodo para el Visor de Imágenes (antes Sion `ObtenerFotosMovil`).
   * Parte de `Fotos` (pocas filas) con los tramos de vigencia de cada
   * instalación y liga la posición por `IdFoto`/`IdFoto1..3` (cada una con su
   * índice). Orden: más reciente primero.
   */
  async fotos(
    dto: ReporteFotosDto,
    idClienteToken: number,
    rol: number,
    idUsuario: number,
  ): Promise<{ data: ReporteFotosResult; paginated: Paginated }> {
    try {
      const page = Math.max(1, Math.trunc(Number(dto.page) || 1));
      const limit = Math.min(200, Math.max(1, Math.trunc(Number(dto.limit) || 20)));
      const { idCliente, alcance } = await this.resolverAlcanceReporte(
        rol,
        idClienteToken,
        dto.idCliente,
      );

      let fechaInicio: string;
      let fechaFinal: string;
      try {
        fechaInicio = parseFechaHistorico(dto.fechaInicio);
        fechaFinal = parseFechaHistorico(dto.fechaFinal);
      } catch {
        throw new BadRequestException(
          'fechaInicio / fechaFinal tienen un formato inválido',
        );
      }
      if (fechaInicio > fechaFinal) {
        throw new BadRequestException('fechaInicio no puede ser posterior a fechaFinal');
      }
      if (
        diasDelPeriodo(fechaInicio.slice(0, 10), fechaFinal.slice(0, 10)).length >
        MAX_DIAS_FOTOS
      ) {
        throw new BadRequestException(
          `El periodo no puede pasar de ${MAX_DIAS_FOTOS} días`,
        );
      }

      // Con `cursor`: las anteriores a la última vista (no se repiten aunque
      // entren fotos nuevas entre páginas, 21/12/2026); sin él, por `page`.
      let cursor: { fechaHora: string; idPosicion: number } | null = null;
      if (dto.cursor) {
        try {
          cursor = decodificarCursorRecorrido(dto.cursor);
        } catch (e) {
          throw new BadRequestException((e as Error).message);
        }
      }
      const vacio = {
        data: {
          idCliente,
          fechaInicio,
          fechaFinal,
          total: 0,
          fotos: [],
          cursorSiguiente: null,
        },
        paginated: { total: 0, page, limit, totalPages: 0 },
      };
      const idsFiltro = await this.limitarPorAsignacion(
        { userId: idUsuario, idCliente: idClienteToken, rol },
        await this.resolverIdsInstalacionPorFiltro(alcance, dto.filtro, dto.valores),
      );
      if (idsFiltro !== null && idsFiltro.length === 0) return vacio;
      const candidatos = await this.cargarInstalacionesCandidatas(alcance, idsFiltro);
      const porTramo = candidatos.length
        ? await this.candidatasPorTramo(candidatos, fechaInicio, fechaFinal)
        : [];
      if (!porTramo.length) return vacio;
      const enTramos = condicionTramosPosicional(
        'f',
        porTramo.map((c) => c.tramo),
      );

      const manager = this.instalacionesRepo.manager;
      const conteo = (await manager.query(
        `SELECT COUNT(*) AS n FROM Fotos f WHERE f.Ruta IS NOT NULL AND ${enTramos.sql}`,
        enTramos.params,
      )) as Array<{ n: number | string }>;
      const total = Number(conteo[0]?.n ?? 0);
      if (!total) return vacio;

      const rows = (await manager.query(
        `SELECT f.Id AS idFoto, CAST(f.Imei AS CHAR) AS imei, f.FechaHora AS fechaHora, f.Ruta AS url,
                COALESCE(MAX(p1.Id), MAX(p2.Id), MAX(p3.Id), MAX(p0.Id)) AS idPosicion,
                CASE WHEN MAX(p1.Id) IS NOT NULL THEN 1 WHEN MAX(p2.Id) IS NOT NULL THEN 2
                     WHEN MAX(p3.Id) IS NOT NULL THEN 3 END AS canal,
                COALESCE(MAX(p1.Lat), MAX(p2.Lat), MAX(p3.Lat), MAX(p0.Lat)) AS lat,
                COALESCE(MAX(p1.Lng), MAX(p2.Lng), MAX(p3.Lng), MAX(p0.Lng)) AS lng,
                COALESCE(MAX(p1.Velocidad), MAX(p2.Velocidad), MAX(p3.Velocidad), MAX(p0.Velocidad)) AS velocidad
           FROM Fotos f
           LEFT JOIN Posiciones p1 ON p1.IdFoto1 = f.Id
           LEFT JOIN Posiciones p2 ON p2.IdFoto2 = f.Id
           LEFT JOIN Posiciones p3 ON p3.IdFoto3 = f.Id
           LEFT JOIN Posiciones p0 ON p0.IdFoto = f.Id
          WHERE f.Ruta IS NOT NULL AND ${enTramos.sql}${
            cursor ? ' AND (f.FechaHora < ? OR (f.FechaHora = ? AND f.Id < ?))' : ''
          }
          GROUP BY f.Id, f.Imei, f.FechaHora, f.Ruta
          ORDER BY f.FechaHora DESC, f.Id DESC
          LIMIT ? OFFSET ?`,
        [
          ...enTramos.params,
          ...(cursor
            ? [
                cursor.fechaHora.replace('T', ' '),
                cursor.fechaHora.replace('T', ' '),
                cursor.idPosicion,
              ]
            : []),
          limit + 1,
          cursor ? 0 : (page - 1) * limit,
        ],
      )) as Array<Record<string, unknown>>;
      const hayMas = rows.length > limit;
      if (hayMas) rows.pop();
      const ultimaFila = rows[rows.length - 1];
      const fechaUltima = ultimaFila
        ? formatFechaPosicion(ultimaFila.fechaHora as string | Date | null | undefined)
        : null;
      const cursorSiguiente =
        hayMas && fechaUltima
          ? codificarCursorRecorrido(fechaUltima, Number(ultimaFila.idFoto))
          : null;

      const fotos: FotoReporteItem[] = [];
      for (const row of rows) {
        const imei = imeiToString(row.imei);
        if (!imei) continue;
        const cand = ubicarCandidata(porTramo, imei, row.fechaHora);
        if (!cand) continue;
        const lat = num(row.lat);
        const lng = num(row.lng);
        // Solo coordenadas medidas: 0,0 es «sin GPS».
        const sinGps = lat === 0 && lng === 0;
        fotos.push({
          idFoto: Number(row.idFoto),
          idPosicion: num(row.idPosicion),
          idInstalacion: cand.idInstalacion,
          imei,
          placas: cand.placaVehiculo,
          economico: cand.ecoVehiculo,
          descripcion: cand.nombreProducto ?? cand.ecoVehiculo,
          fechaHora: formatFechaPosicion(
            row.fechaHora as string | Date | null | undefined,
          ),
          canal: num(row.canal),
          url: String(row.url),
          lat: sinGps ? null : lat,
          lng: sinGps ? null : lng,
          velocidad: num(row.velocidad),
        });
      }
      return {
        data: { idCliente, fechaInicio, fechaFinal, total, fotos, cursorSiguiente },
        paginated: { total, page, limit, totalPages: Math.ceil(total / limit) },
      };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new BadRequestException((error as Error)?.message);
    }
  }

  private enColaDetalleDistancia<T>(fn: () => Promise<T>): Promise<T> {
    const turno = this.colaDetalleDistancia.then(fn, fn);
    this.colaDetalleDistancia = turno.catch(() => undefined);
    return turno;
  }

  /** 400 si el detalle no cabe en memoria (`MAX_POSICIONES_DETALLE_DISTANCIA`). */
  private async verificarTamanoDetalleDistancia(
    candidatos: InstalacionCandidata[],
    fechaInicio: string,
    fechaFinal: string,
  ): Promise<void> {
    const porTramo = await this.candidatasPorTramo(candidatos, fechaInicio, fechaFinal);
    if (!porTramo.length) return;
    const enTramos = condicionTramos(
      'p',
      porTramo.map((c) => c.tramo),
    );
    const fila = await this.instalacionesRepo.manager
      .getRepository(Posiciones)
      .createQueryBuilder('p')
      .select('COUNT(*)', 'n')
      .where(enTramos.sql, enTramos.params)
      .getRawOne<{ n: number | string }>();
    const n = Number(fila?.n ?? 0);
    if (n > MAX_POSICIONES_DETALLE_DISTANCIA) {
      throw new BadRequestException(
        `El periodo tiene ${n.toLocaleString('es-MX')} posiciones y el detalle de Distancia admite hasta ` +
          `${MAX_POSICIONES_DETALLE_DISTANCIA.toLocaleString('es-MX')}. Para los km por día usa ` +
          '`soloResumen: true`; para el detalle, acorta el periodo o filtra unidades.',
      );
    }
  }

  /**
   * Posiciones de un lote con solo las columnas del cálculo de km, en orden DESC
   * dentro de cada IMEI. Fuerza `IX_Posiciones_Imei_Fecha_Km`
   * (deploy/sql/IX_Posiciones_Imei_Fecha_Km.sql), que trae esas columnas: la
   * consulta no toca la tabla. Sin forzarlo, con los OR de los tramos MySQL
   * recorría toda la tabla (medido el 21/12/2026 con 100 instalaciones y 21 días:
   * tabla completa 18 s, índice sin las columnas 15 s, solo índice 1.8 s).
   */
  private async consultarPuntosDistancia(
    candidatos: InstalacionCandidata[],
    fechaInicio: string,
    fechaFinal: string,
  ): Promise<PuntoDistancia[]> {
    const porTramo = await this.candidatasPorTramo(candidatos, fechaInicio, fechaFinal);
    if (!porTramo.length) return [];
    const enTramos = condicionTramosPosicional(
      'p',
      porTramo.map((c) => c.tramo),
    );
    const rows: Record<string, unknown>[] = await this.instalacionesRepo.manager.query(
      `SELECT p.Id AS id, CAST(p.Imei AS CHAR) AS imei, p.Lat AS lat, p.Lng AS lng,
              p.FechaHora AS fechaHora, p.Odometro AS odometro,
              p.FuentePosicion AS fuentePosicion, p.RadioM AS radioM
         FROM Posiciones p FORCE INDEX (IX_Posiciones_Imei_Fecha_Km)
        WHERE ${enTramos.sql}
        ORDER BY p.Imei, p.FechaHora DESC, p.Id DESC`,
      enTramos.params,
    );
    const result: PuntoDistancia[] = [];
    for (const row of rows) {
      const imei = imeiToString(row.imei);
      if (!imei) continue;
      const cand = ubicarCandidata(porTramo, imei, row.fechaHora);
      if (!cand) continue;
      result.push({
        idInstalacion: cand.idInstalacion,
        idDispositivo: cand.idDispositivo,
        numeroSerie: cand.numeroSerie,
        imei,
        id: Number(row.id),
        lat: Number(row.lat),
        lng: Number(row.lng),
        fechaHora: formatFechaPosicion(row.fechaHora as string | Date | null | undefined),
        odometro: num(row.odometro),
        fuentePosicion: num(row.fuentePosicion),
        radioM: num(row.radioM),
      });
    }
    return result;
  }

  /**
   * Un recorrido (instalación + equipo) con sus km. `pts` en orden DESC. Sin
   * `conPosiciones` solo deja totales y `porDia` (las posiciones no se guardan).
   */
  private armarRecorridoDistancia(
    pts: PuntoDistancia[] | ReportePosicionItem[],
    candPorInstalacion: Map<number, InstalacionCandidata>,
    fechaInicio: string,
    fechaFinal: string,
    modoKm: ReturnType<typeof modoCalculoKm>,
    comparacion: ComparacionKm[],
    conPosiciones: boolean,
  ): DistanciaRecorridoItem | null {
    const base = candPorInstalacion.get(pts[0].idInstalacion);
    if (!base) return null;
    const cand = {
      ...base,
      idDispositivo: pts[0].idDispositivo,
      imei: imeiToString(pts[0].imei) ?? base.imei,
      numeroSerie: pts[0].numeroSerie,
    };

    const puntosKm = (pts as PuntoDistancia[]).map((p) => ({
      id: p.id,
      lat: p.lat,
      lng: p.lng,
      fechaHora: p.fechaHora ?? '',
      fuentePosicion: p.fuentePosicion,
      radioM: p.radioM,
      odometro: p.odometro,
    }));
    const distancia = calcularDistanciaHistoricoMonitoreo(puntosKm, {
      yaOrdenadoDesc: true,
      calculo: modoKm === 'nuevo' ? 'nuevo' : 'legado',
    });
    if (modoKm === 'paralelo') {
      const nuevo = calcularDistanciaHistoricoMonitoreo(puntosKm, {
        yaOrdenadoDesc: true,
        calculo: 'nuevo',
      });
      if (nuevo.calidad) {
        comparacion.push({
          clave: `inst ${cand.idInstalacion}`,
          legado: distancia.totalDistanciaKm,
          nuevo: nuevo.totalDistanciaKm,
          fuente: nuevo.calidad.fuente,
          descartes: nuevo.calidad.descartes,
        });
      }
    }

    // pts viene en orden DESC: pts[i + 1] es el punto anterior en el tiempo.
    // El tramo se deriva del acumulado (sin recalcular distancias).
    const acum = (id: number) => distancia.acumuladoKmPorId.get(id) ?? 0;
    const tramoDe = (i: number) => {
      const tramo = i < pts.length - 1 ? acum(pts[i].id) - acum(pts[i + 1].id) : 0;
      const redondeado = redondearKm(tramo);
      // Negativo solo puede venir del redondeo: se deja en 0.
      return redondeado > 0 ? redondeado : 0;
    };
    const posicionesConKm: DistanciaPosicionItem[] = conPosiciones
      ? (pts as ReportePosicionItem[]).map((p, i) => ({
          ...p,
          totalDistancia: acum(p.id),
          distanciaTramo: tramoDe(i),
        }))
      : [];
    const tramos = conPosiciones
      ? posicionesConKm
      : pts.map((p, i) => ({ fechaHora: p.fechaHora, distanciaTramo: tramoDe(i) }));

    return {
      idInstalacion: cand.idInstalacion,
      idDispositivo: cand.idDispositivo,
      imei: cand.imei,
      numeroSerie: cand.numeroSerie,
      placas: cand.placaVehiculo,
      economico: cand.ecoVehiculo,
      descripcion: cand.nombreProducto ?? cand.ecoVehiculo,
      totalDistancia: distancia.totalDistanciaKm,
      total: pts.length,
      porDia: this.distanciaPorDia(tramos, fechaInicio, fechaFinal),
      posiciones: posicionesConKm,
      ...(distancia.calidad
        ? {
            calculoKm: {
              fuente: distancia.calidad.fuente,
              puntosDescartados: distancia.calidad.descartes,
            },
          }
        : {}),
    };
  }

  private distanciaPorDia(
    posiciones: ReadonlyArray<{ fechaHora: string | null; distanciaTramo: number }>,
    fechaInicio: string,
    fechaFinal: string,
  ): DistanciaPorDiaItem[] {
    const kmPorDia = new Map<string, number>();
    for (const p of posiciones) {
      if (!p.fechaHora) continue;
      const dia = p.fechaHora.slice(0, 10);
      kmPorDia.set(dia, (kmPorDia.get(dia) ?? 0) + p.distanciaTramo);
    }

    const inicio = fechaInicio.slice(0, 10);
    const fin = fechaFinal.slice(0, 10);
    const [anioI, mesI, diaI] = inicio.split('-').map(Number);
    const [anioF, mesF, diaF] = fin.split('-').map(Number);
    const desdeMs = Date.UTC(anioI, (mesI ?? 1) - 1, diaI ?? 1);
    const hastaMs = Date.UTC(anioF, (mesF ?? 1) - 1, diaF ?? 1);
    if (!Number.isFinite(desdeMs) || !Number.isFinite(hastaMs) || desdeMs > hastaMs) {
      return [];
    }

    const resultado: DistanciaPorDiaItem[] = [];
    // Se avanza en UTC para no depender de la zona horaria del servidor.
    for (let ms = desdeMs; ms <= hastaMs; ms += 86_400_000) {
      const fecha = new Date(ms).toISOString().slice(0, 10);
      resultado.push({ fecha, km: redondearKm(kmPorDia.get(fecha) ?? 0) });
    }
    return resultado;
  }

  /**
   * Arma la respuesta de `distancia`: sin paginar devuelve los recorridos
   * completos; paginando, aplana todas las posiciones en `filas` (orden
   * estable), corta la página y deja `recorridos[].posiciones` vacío.
   * Los totales y `porDia` siempre corresponden al periodo completo.
   */
  private armarRespuestaDistancia(
    base: Omit<DistanciaResult, 'recorridos' | 'filas'>,
    recorridos: DistanciaRecorridoItem[],
    paginar: boolean,
    page: number,
    limit: number,
    clave: string | null = null,
  ): { data: DistanciaResult; paginated?: Paginated } {
    if (!paginar) {
      return { data: { ...base, recorridos } };
    }

    const filasTodas: DistanciaFilaItem[] = [];
    for (const r of recorridos) {
      for (const p of r.posiciones) {
        filasTodas.push({
          idInstalacion: r.idInstalacion,
          idPosicion: p.id,
          imei: r.imei,
          placas: r.placas,
          economico: r.economico,
          descripcion: r.descripcion,
          fechaHora: p.fechaHora,
          lat: p.lat,
          lng: p.lng,
          velocidad: p.velocidad,
          ignicion: p.ignicion,
          estado: p.estado,
          distanciaTramo: p.distanciaTramo,
          distanciaAcumulada: p.totalDistancia,
        });
      }
    }
    filasTodas.sort(
      (a, b) =>
        String(b.fechaHora ?? '').localeCompare(String(a.fechaHora ?? '')) ||
        a.idInstalacion - b.idInstalacion ||
        b.idPosicion - a.idPosicion,
    );

    const completo = {
      base,
      recorridos: recorridos.map((r) => ({ ...r, posiciones: [] })),
      filas: filasTodas,
    };
    if (clave) this.cacheDistancia.guardar(clave, completo, filasTodas.length);
    return this.paginaDistancia(completo, page, limit);
  }

  private paginaDistancia(
    completo: {
      base: Omit<DistanciaResult, 'recorridos' | 'filas'>;
      recorridos: DistanciaRecorridoItem[];
      filas: DistanciaFilaItem[];
    },
    page: number,
    limit: number,
  ): { data: DistanciaResult; paginated: Paginated } {
    const total = completo.filas.length;
    const inicio = (page - 1) * limit;
    return {
      data: {
        ...completo.base,
        recorridos: completo.recorridos,
        filas: completo.filas.slice(inicio, inicio + limit),
      },
      paginated: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * Salidas de geocerca a partir del historial de `Posiciones`.
   * Solo lectura: no altera posiciones, estado de monitoreo ni genera alertas.
   * Una geocerca aplica a las instalaciones de los vehículos ligados a ella
   * (`ProductosGeocerca`; igual que el ingest en tiempo real); sin vehículos no se atribuye.
   */
  async salidasGeocerca(
    dto: ReporteSalidasGeocercaDto,
    idClienteToken: number,
    rol: number,
    idUsuario: number,
  ): Promise<{ data: SalidasGeocercaResult; paginated?: Paginated }> {
    try {
      const { idCliente, alcance } = await this.resolverAlcanceReporte(
        rol,
        idClienteToken,
        dto.idCliente,
      );

      // Paginación opcional: sin page ni limit → todas las salidas (export / compatibilidad).
      const paginar = dto.page != null || dto.limit != null;
      const page = paginar ? Math.max(1, Math.trunc(Number(dto.page) || 1)) : 1;
      const limit = paginar
        ? Math.min(200, Math.max(1, Math.trunc(Number(dto.limit) || 20)))
        : 0;

      let fechaInicio: string;
      let fechaFinal: string;
      try {
        fechaInicio = parseFechaHistorico(dto.fechaInicio);
        fechaFinal = parseFechaHistorico(dto.fechaFinal);
      } catch {
        throw new BadRequestException(
          'fechaInicio / fechaFinal tienen un formato inválido',
        );
      }
      if (fechaInicio > fechaFinal) {
        throw new BadRequestException('fechaInicio no puede ser posterior a fechaFinal');
      }

      const cliente =
        idCliente != null
          ? await this.clientesRepo.findOne({ where: { id: idCliente } })
          : null;
      const nombreCliente = cliente ? nombreClienteRelacion(cliente) : null;

      const idsFiltro = await this.limitarPorAsignacion(
        { userId: idUsuario, idCliente: idClienteToken, rol },
        await this.resolverIdsInstalacionPorFiltro(alcance, dto.filtro, dto.valores),
      );

      const candidatos =
        idsFiltro !== null && idsFiltro.length === 0
          ? []
          : await this.cargarInstalacionesCandidatas(alcance, idsFiltro);
      // Las geocercas que usan los vehículos de las instalaciones candidatas.
      const geocercasCliente = await this.cargarGeocercasDeVehiculos(
        candidatos.map((c) => Number(c.idProducto)),
        this.normalizeIds(dto.idsGeocerca),
      );

      const resumenVacio = {
        totalSalidas: 0,
        totalDispositivos: 0,
        totalGeocercas: 0,
        instalacionesEvaluadas: candidatos.length,
        geocercasEvaluadas: 0,
      };
      if (!candidatos.length || !geocercasCliente.length) {
        return this.armarRespuestaSalidas(
          { idCliente, nombreCliente, fechaInicio, fechaFinal, resumen: resumenVacio },
          [],
          paginar,
          page,
          limit,
        );
      }

      // Geocercas del vehículo de cada instalación candidata (un vehículo con
      // GPS y TrackCam la evalúa en ambas), con geometría válida (anillo
      // extraído una sola vez por geocerca).
      const instalacionesPorProducto = new Map<number, number[]>();
      for (const c of candidatos) {
        if (c.idProducto == null) continue;
        const lista = instalacionesPorProducto.get(Number(c.idProducto)) ?? [];
        lista.push(c.idInstalacion);
        instalacionesPorProducto.set(Number(c.idProducto), lista);
      }
      const aplicables: GeocercaAplicable[] = [];
      for (const g of geocercasCliente) {
        const ring = extractOuterRing(g.geocerca);
        if (!ring) continue;
        for (const idProducto of g.vehiculos) {
          for (const idInstalacion of instalacionesPorProducto.get(idProducto) ?? []) {
            aplicables.push({
              id: Number(g.id),
              nombre: g.nombre,
              idInstalacion,
              idProducto,
              ring,
              geometria: g.geocerca,
            });
          }
        }
      }
      if (!aplicables.length) {
        return this.armarRespuestaSalidas(
          {
            idCliente,
            nombreCliente,
            fechaInicio,
            fechaFinal,
            resumen: { ...resumenVacio, geocercasEvaluadas: 0 },
          },
          [],
          paginar,
          page,
          limit,
        );
      }

      const porInstalacion = new Map<number, GeocercaAplicable[]>();
      for (const g of aplicables) {
        const list = porInstalacion.get(g.idInstalacion);
        if (list) list.push(g);
        else porInstalacion.set(g.idInstalacion, [g]);
      }
      const candidatosConGeocerca = candidatos.filter((c) =>
        porInstalacion.has(c.idInstalacion),
      );

      const salidas = await this.detectarSalidasParaCandidatos({
        candidatos: candidatosConGeocerca,
        porInstalacion,
        idCliente,
        nombreCliente,
        fechaInicio,
        fechaFinal,
      });

      return this.armarRespuestaSalidas(
        {
          idCliente,
          nombreCliente,
          fechaInicio,
          fechaFinal,
          resumen: {
            totalSalidas: salidas.length,
            totalDispositivos: new Set(salidas.map((s) => s.idDispositivo)).size,
            totalGeocercas: new Set(salidas.map((s) => s.idGeocerca)).size,
            instalacionesEvaluadas: candidatosConGeocerca.length,
            geocercasEvaluadas: new Set(aplicables.map((g) => g.id)).size,
          },
        },
        salidas,
        paginar,
        page,
        limit,
      );
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new BadRequestException((error as Error)?.message);
    }
  }

  /**
   * Arma la respuesta de `salidasGeocerca`: ordena de la salida más reciente a
   * la más antigua y, si se pidió, corta la página. El resumen se recibe ya
   * calculado sobre el total.
   */
  private armarRespuestaSalidas(
    base: Omit<SalidasGeocercaResult, 'salidas'>,
    salidas: SalidaGeocercaItem[],
    paginar: boolean,
    page: number,
    limit: number,
  ): { data: SalidasGeocercaResult; paginated?: Paginated } {
    const ordenadas = [...salidas].sort(
      (a, b) =>
        String(b.fechaSalida ?? '').localeCompare(String(a.fechaSalida ?? '')) ||
        a.idDispositivo - b.idDispositivo ||
        a.idGeocerca - b.idGeocerca,
    );
    if (!paginar) {
      return { data: { ...base, salidas: ordenadas } };
    }
    const total = ordenadas.length;
    const inicio = (page - 1) * limit;
    return {
      data: { ...base, salidas: ordenadas.slice(inicio, inicio + limit) },
      paginated: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit) || 0,
      },
    };
  }

  /**
   * Salidas de geocerca de UNA sola instalación.
   * El cliente se deriva de la instalación y se valida contra el token:
   * instalación inexistente → 404; cliente fuera de alcance → 403.
   * Solo lectura, igual que `salidasGeocerca`.
   */
  async obtenerSalidasGeocercaPorInstalacion(
    dto: ReporteSalidasGeocercaInstalacionDto,
    idClienteToken: number,
    rol: number,
    idUsuario: number,
  ): Promise<{ data: SalidasGeocercaInstalacionResult }> {
    try {
      const idInstalacion = Number(dto.idInstalacion);

      let fechaInicio: string;
      let fechaFinal: string;
      try {
        fechaInicio = parseFechaHistorico(dto.fechaInicio);
        fechaFinal = parseFechaHistorico(dto.fechaFinal);
      } catch {
        throw new BadRequestException(
          'fechaInicio / fechaFinal tienen un formato inválido',
        );
      }
      if (fechaInicio > fechaFinal) {
        throw new BadRequestException('fechaInicio no puede ser posterior a fechaFinal');
      }

      const instalacionRaw = await this.instalacionesRepo.findOne({
        where: { id: idInstalacion },
        select: [
          'id',
          'idCliente',
          'idDispositivo',
          'idProducto',
          'vigenteDesde',
          'idHistoricoInstalacion',
          'estatus',
        ],
      });
      if (!instalacionRaw) {
        throw new NotFoundException('Instalación no encontrada');
      }
      const idCliente = Number(instalacionRaw.idCliente);
      await this.assertClienteEnAlcance(rol, idClienteToken, idCliente);
      // Roles 7/9 (F5): además del cliente, la instalación debe estar asignada.
      await this.assertInstalacionAsignada(
        { userId: idUsuario, idCliente: idClienteToken, rol },
        idInstalacion,
      );

      const cliente = await this.clientesRepo.findOne({
        where: { id: idCliente },
      });
      const nombreCliente = nombreClienteRelacion(cliente);

      const candidatos = await this.cargarInstalacionesCandidatas(idCliente, [
        idInstalacion,
      ]);
      const cand = candidatos[0] ?? null;
      const instalacion: InstalacionSalidaGeocercaItem | null = cand
        ? {
            idInstalacion: cand.idInstalacion,
            idDispositivo: cand.idDispositivo,
            imei: cand.imei,
            numeroSerie: cand.numeroSerie,
            placas: cand.placaVehiculo,
            economico: cand.ecoVehiculo,
            idProducto: cand.idProducto,
            nombreProducto: cand.nombreProducto,
          }
        : {
            idInstalacion,
            idDispositivo: null,
            imei: null,
            numeroSerie: null,
            placas: null,
            economico: null,
            idProducto: null,
            nombreProducto: null,
          };

      // Las geocercas ligadas al vehículo de la instalación; una explícita que no
      // aplica a ese vehículo → 404.
      const idProductoInstalacion = Number(instalacionRaw.idProducto);
      const geocercasCliente = await this.cargarGeocercasDeVehiculos(
        [idProductoInstalacion],
        this.normalizeIds(dto.idsGeocerca),
      );

      const aplicables: GeocercaAplicable[] = [];
      for (const g of geocercasCliente) {
        const ring = extractOuterRing(g.geocerca);
        if (!ring) continue;
        aplicables.push({
          id: Number(g.id),
          nombre: g.nombre,
          idInstalacion,
          idProducto: idProductoInstalacion,
          ring,
          geometria: g.geocerca,
        });
      }

      // Dispositivo(s) de ESTA instalación durante el periodo, según la
      // cadena Instalaciones vigente → HistoricoInstalaciones. Nunca se
      // recorren las demás instalaciones ni dispositivos del cliente.
      const dispositivosEnPeriodo = await this.resolverDispositivosEnPeriodo({
        instalacionRaw,
        idCliente,
        fechaInicio,
        fechaFinal,
      });

      if (!cand || !aplicables.length || !dispositivosEnPeriodo.length) {
        return {
          data: {
            idCliente,
            nombreCliente,
            fechaInicio,
            fechaFinal,
            instalacion,
            dispositivosEnPeriodo,
            resumen: {
              totalSalidas: 0,
              totalGeocercas: 0,
              geocercasEvaluadas: new Set(aplicables.map((g) => g.id)).size,
            },
            salidas: [],
          },
        };
      }

      const salidas = await this.detectarSalidasPorTramos({
        idCliente,
        nombreCliente,
        idInstalacion,
        cand,
        tramos: dispositivosEnPeriodo,
        geocercas: aplicables,
      });

      return {
        data: {
          idCliente,
          nombreCliente,
          fechaInicio,
          fechaFinal,
          instalacion,
          dispositivosEnPeriodo,
          resumen: {
            totalSalidas: salidas.length,
            totalGeocercas: new Set(salidas.map((s) => s.idGeocerca)).size,
            geocercasEvaluadas: new Set(aplicables.map((g) => g.id)).size,
          },
          salidas,
        },
      };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new BadRequestException((error as Error)?.message);
    }
  }

  /**
   * Recorrido posterior a una salida de geocerca de una instalación.
   *
   * A diferencia del listado, NO se detiene en el reingreso: devuelve las
   * posiciones GPS cronológicas de la instalación desde el evento hasta
   * `fechaFinal` (o la última disponible en modo explícito), incluyendo
   * reingresos y nuevas salidas, con paginación por cursor.
   *
   * Seguridad: instalación 404 si no existe, 403 si su cliente está fuera
   * del alcance del token y geocerca 404 si no está ligada al vehículo de la
   * instalación (`ProductosGeocerca`).
   * El evento se verifica re-ejecutando el mismo detector del listado.
   */
  async obtenerRecorridoSalidaGeocerca(
    dto: RecorridoSalidaGeocercaDto,
    idClienteToken: number,
    rol: number,
    idUsuario: number,
  ): Promise<{ data: RecorridoSalidaGeocercaResult }> {
    try {
      const idInstalacion = Number(dto.idInstalacion);
      const idGeocerca = Number(dto.idGeocerca);
      const hastaUltima = dto.hastaUltimaPosicion === true;
      const limite = dto.limite != null ? Number(dto.limite) : 500;

      const parse = (raw: string | undefined, campo: string): string => {
        try {
          return parseFechaHistorico(raw ?? '');
        } catch {
          throw new BadRequestException(`${campo} tiene un formato inválido`);
        }
      };
      const fechaSalidaNorm = parse(dto.fechaSalida, 'fechaSalida');
      const fechaInicioCtx = dto.fechaInicio
        ? parse(dto.fechaInicio, 'fechaInicio')
        : fechaSalidaNorm;
      let fechaFinalNorm = dto.fechaFinal ? parse(dto.fechaFinal, 'fechaFinal') : null;
      if (!fechaFinalNorm && !hastaUltima) {
        throw new BadRequestException(
          'fechaFinal es obligatoria salvo que hastaUltimaPosicion sea true',
        );
      }
      if (fechaFinalNorm && fechaSalidaNorm > fechaFinalNorm) {
        throw new BadRequestException('fechaSalida no puede ser posterior a fechaFinal');
      }
      if (fechaFinalNorm && fechaInicioCtx > fechaFinalNorm) {
        throw new BadRequestException('fechaInicio no puede ser posterior a fechaFinal');
      }

      let cursorDecodificado: { fechaHora: string; idPosicion: number } | null = null;
      if (dto.cursor) {
        try {
          cursorDecodificado = decodificarCursorRecorrido(dto.cursor);
        } catch {
          throw new BadRequestException('cursor de paginación inválido');
        }
      }

      const instalacionRaw = await this.instalacionesRepo.findOne({
        where: { id: idInstalacion },
        select: [
          'id',
          'idCliente',
          'idDispositivo',
          'idProducto',
          'vigenteDesde',
          'idHistoricoInstalacion',
          'estatus',
        ],
      });
      if (!instalacionRaw) {
        throw new NotFoundException('Instalación no encontrada');
      }
      const idCliente = Number(instalacionRaw.idCliente);
      await this.assertClienteEnAlcance(rol, idClienteToken, idCliente);
      // Roles 7/9 (F5): además del cliente, la instalación debe estar asignada.
      await this.assertInstalacionAsignada(
        { userId: idUsuario, idCliente: idClienteToken, rol },
        idInstalacion,
      );

      const cliente = await this.clientesRepo.findOne({
        where: { id: idCliente },
      });
      const nombreCliente = nombreClienteRelacion(cliente);

      const candidatos = await this.cargarInstalacionesCandidatas(idCliente, [
        idInstalacion,
      ]);
      const cand = candidatos[0] ?? null;
      if (!cand) {
        throw new NotFoundException(
          'Evento de salida no encontrado para esa instalación',
        );
      }
      const instalacion: InstalacionSalidaGeocercaItem = {
        idInstalacion: cand.idInstalacion,
        idDispositivo: cand.idDispositivo,
        imei: cand.imei,
        numeroSerie: cand.numeroSerie,
        placas: cand.placaVehiculo,
        economico: cand.ecoVehiculo,
        idProducto: cand.idProducto,
        nombreProducto: cand.nombreProducto,
      };

      // La geocerca debe estar ligada al vehículo de la instalación (404 si no).
      const [geocerca] = await this.cargarGeocercasDeVehiculos(
        [Number(instalacionRaw.idProducto)],
        [idGeocerca],
      );
      const ring = extractOuterRing(geocerca.geocerca);
      if (!ring) {
        throw new BadRequestException(
          'La geocerca no tiene una geometría válida para evaluar posiciones',
        );
      }
      const aplicable: GeocercaAplicable = {
        id: Number(geocerca.id),
        nombre: geocerca.nombre,
        idInstalacion,
        idProducto: Number(instalacionRaw.idProducto),
        ring,
        geometria: geocerca.geocerca,
      };

      // Ventana de verificación: desde el contexto hasta el fin efectivo.
      const ventanaInicio =
        fechaInicioCtx < fechaSalidaNorm ? fechaInicioCtx : fechaSalidaNorm;
      const CAP_FUTURO = '9999-12-31 23:59:59';
      const tramosVentana = await this.resolverDispositivosEnPeriodo({
        instalacionRaw,
        idCliente,
        fechaInicio: ventanaInicio,
        fechaFinal: fechaFinalNorm ?? CAP_FUTURO,
      });
      if (!tramosVentana.length) {
        throw new NotFoundException(
          'Evento de salida no encontrado para esa instalación',
        );
      }

      // Modo explícito hasta última posición: el fin efectivo es la última
      // posición GPS disponible de los tramos (nunca una consulta abierta
      // sin este modo y sin fechaFinal).
      let fechaFinalEfectiva = fechaFinalNorm;
      if (!fechaFinalEfectiva) {
        const ultima = await this.consultarUltimaPosicionDeTramos({
          tramos: tramosVentana,
          desde: fechaSalidaNorm,
          hasta: CAP_FUTURO,
          ring,
        });
        fechaFinalEfectiva = ultima
          ? (ultima.fechaHora ?? fechaSalidaNorm).replace('T', ' ')
          : fechaSalidaNorm;
      }

      const tramosDeteccion =
        fechaFinalNorm == null
          ? await this.resolverDispositivosEnPeriodo({
              instalacionRaw,
              idCliente,
              fechaInicio: ventanaInicio,
              fechaFinal: fechaFinalEfectiva,
            })
          : tramosVentana;

      const eventos = await this.detectarSalidasPorTramos({
        idCliente,
        nombreCliente,
        idInstalacion,
        cand,
        tramos: tramosDeteccion,
        geocercas: [aplicable],
      });
      const fechaSalidaT = fechaSalidaNorm.replace(' ', 'T');
      const evento = eventos.find(
        (e) =>
          e.fechaSalida === fechaSalidaT &&
          (dto.idPosicionSalida == null ||
            e.primeraPosicionFuera.idPosicion === Number(dto.idPosicionSalida)),
      );
      if (!evento) {
        throw new NotFoundException(
          'Evento de salida no encontrado para esa instalación, geocerca y fecha indicada',
        );
      }

      // El recorrido inicia siempre en la salida seleccionada.
      const desdeRecorrido = fechaSalidaNorm;
      const tramosRecorrido: DispositivoEnPeriodoItem[] = tramosDeteccion
        .map((t) => ({
          ...t,
          desde: t.desde > desdeRecorrido ? t.desde : desdeRecorrido,
          hasta: t.hasta < fechaFinalEfectiva ? t.hasta : fechaFinalEfectiva,
        }))
        .filter((t) => t.desde <= t.hasta);

      const crudas: Array<
        Record<string, unknown> & { __imei: string; __idDispositivo: number }
      > = [];
      for (const tramo of tramosRecorrido) {
        const filas = await this.consultarPosicionesRecorridoTramo({
          imei: tramo.imei,
          desde: tramo.desde,
          hasta: tramo.hasta,
          cursor: cursorDecodificado,
          limiteMasUno: limite + 1,
        });
        for (const f of filas) {
          crudas.push({
            ...f,
            fechaHora:
              formatFechaPosicion(f.fechaHora as string | Date | null | undefined) ?? '',
            __imei: tramo.imei,
            __idDispositivo: tramo.idDispositivo,
          });
        }
      }
      crudas.sort(
        (a, b) =>
          String(a.fechaHora ?? '').localeCompare(String(b.fechaHora ?? '')) ||
          Number(a.id) - Number(b.id),
      );

      let invalidas = 0;
      let duplicadas = 0;
      const vistos = new Set<string>();
      const validas: RecorridoPosicionItem[] = [];
      for (const row of crudas) {
        const lat = Number(row.lat);
        const lng = Number(row.lng);
        const fechaHora = formatFechaPosicion(
          row.fechaHora as string | Date | null | undefined,
        );
        const estadoRel = estadoRespectoGeocerca(lat, lng, ring);
        if (estadoRel == null || !fechaHora) {
          invalidas += 1;
          continue;
        }
        const clave = `${row.__imei}|${fechaHora}|${lat}|${lng}`;
        if (vistos.has(clave)) {
          duplicadas += 1;
          continue;
        }
        vistos.add(clave);
        validas.push({
          idPosicion: Number(row.id),
          idDispositivo: row.__idDispositivo,
          imei: row.__imei,
          fechaHora,
          lat,
          lng,
          velocidad: num(row.velocidad),
          estado: num(row.estado),
          ignicion: num(row.ignicion),
          estadoRespectoGeocerca: estadoRel,
        });
      }

      const posiciones = validas.slice(0, limite);
      const hayMas = validas.length > limite;
      const ultimaPagina = posiciones[posiciones.length - 1] ?? null;
      const cursorSiguiente =
        hayMas && ultimaPagina?.fechaHora
          ? codificarCursorRecorrido(ultimaPagina.fechaHora, ultimaPagina.idPosicion)
          : null;

      const transiciones: RecorridoSalidaGeocercaResult['transiciones'] = [];
      for (const e of eventos) {
        if (!e.fechaSalida || e.fechaSalida < fechaSalidaT) continue;
        transiciones.push({
          tipo: 'SALIDA',
          fechaHora: e.fechaSalida,
          idPosicion: e.primeraPosicionFuera.idPosicion,
          idGeocerca,
        });
        if (e.fechaReingreso && e.posicionReingreso) {
          transiciones.push({
            tipo: 'REINGRESO',
            fechaHora: e.fechaReingreso,
            idPosicion: e.posicionReingreso.idPosicion,
            idGeocerca,
          });
        }
      }
      transiciones.sort(
        (a, b) =>
          String(a.fechaHora ?? '').localeCompare(String(b.fechaHora ?? '')) ||
          a.idPosicion - b.idPosicion,
      );

      const ultimaPosicion = await this.consultarUltimaPosicionDeTramos({
        tramos: tramosRecorrido,
        desde: desdeRecorrido,
        hasta: fechaFinalEfectiva,
        ring,
      });
      const fechaFinalT = fechaFinalEfectiva.replace(' ', 'T');
      const segSinTransmision = ultimaPosicion?.fechaHora
        ? duracionSegundosEntre(ultimaPosicion.fechaHora, fechaFinalT)
        : null;

      return {
        data: {
          instalacion,
          geocerca: {
            idGeocerca,
            nombre: geocerca.nombre,
            geometria: geocerca.geocerca,
          },
          eventoSeleccionado: evento,
          rangoEfectivo: {
            fechaInicio: desdeRecorrido,
            fechaFinal: fechaFinalEfectiva,
            hastaUltimaPosicion: hastaUltima,
          },
          dispositivosEnPeriodo: tramosRecorrido,
          posiciones,
          transiciones,
          ultimaPosicion,
          paginacion: {
            limite,
            devueltas: posiciones.length,
            hayMas,
            cursorSiguiente,
          },
          avisos: {
            posicionesInvalidasOmitidas: invalidas,
            posicionesDuplicadasOmitidas: duplicadas,
            huecosTransmision: detectarHuecosTransmision(posiciones, 900),
            ultimaPosicionDesactualizada:
              segSinTransmision != null && segSinTransmision > 900,
            segundosSinTransmisionAlFinDelRango: segSinTransmision,
            limitaciones: [
              'La última posición es el último GPS dentro del rango: no confirma el estado actual en tiempo real si no hay transmisión reciente.',
              'En eventos SIN_REINGRESO, duracionFueraSegundos es null: no equivale al tiempo transcurrido hasta fechaFinal ni hasta hoy.',
              'Sin historial de geometrías de geocercas: estadoRespectoGeocerca se calcula con la geometría actual de la geocerca, no necesariamente la vigente en la fecha de cada posición.',
              'Los huecos de transmisión (> 900 s entre posiciones de esta página) indican ausencia de evidencia de trayectoria continua; no se interpolan posiciones.',
            ],
          },
        },
      };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new BadRequestException((error as Error)?.message);
    }
  }

  /** Posiciones crudas de un tramo para el recorrido (con cursor). */
  private async consultarPosicionesRecorridoTramo(args: {
    imei: string;
    desde: string;
    hasta: string;
    cursor: { fechaHora: string; idPosicion: number } | null;
    limiteMasUno: number;
  }): Promise<Array<Record<string, unknown>>> {
    const { imei, desde, hasta, cursor, limiteMasUno } = args;
    const qb = this.instalacionesRepo.manager
      .getRepository(Posiciones)
      .createQueryBuilder('p')
      .select([
        'p.id AS id',
        'CAST(p.imei AS CHAR) AS imei',
        'p.lat AS lat',
        'p.lng AS lng',
        'p.fechaHora AS fechaHora',
        'p.velocidad AS velocidad',
        'p.estado AS estado',
        'p.ignicion AS ignicion',
      ])
      .where('p.imei = :imei', { imei })
      .andWhere('p.fechaHora >= :desde', { desde })
      .andWhere('p.fechaHora <= :hasta', { hasta });
    if (cursor) {
      const cursorFechaDb = cursor.fechaHora.replace('T', ' ');
      qb.andWhere(
        '(p.fechaHora > :cursorFecha OR (p.fechaHora = :cursorFecha AND p.id > :cursorId))',
        { cursorFecha: cursorFechaDb, cursorId: cursor.idPosicion },
      );
    }
    return qb
      .orderBy('p.fechaHora', 'ASC')
      .addOrderBy('p.id', 'ASC')
      .limit(limiteMasUno)
      .getRawMany<Record<string, unknown>>();
  }

  /** Última posición válida de los tramos en [desde, hasta] (o null). */
  private async consultarUltimaPosicionDeTramos(args: {
    tramos: DispositivoEnPeriodoItem[];
    desde: string;
    hasta: string;
    ring: Array<[number, number]>;
  }): Promise<RecorridoPosicionItem | null> {
    const { tramos, desde, hasta, ring } = args;
    let mejor: RecorridoPosicionItem | null = null;
    for (const tramo of tramos) {
      const desdeT = tramo.desde > desde ? tramo.desde : desde;
      const hastaT = tramo.hasta < hasta ? tramo.hasta : hasta;
      if (desdeT > hastaT) continue;
      const row = await this.instalacionesRepo.manager
        .getRepository(Posiciones)
        .createQueryBuilder('p')
        .select([
          'p.id AS id',
          'p.lat AS lat',
          'p.lng AS lng',
          'p.fechaHora AS fechaHora',
          'p.velocidad AS velocidad',
          'p.estado AS estado',
          'p.ignicion AS ignicion',
        ])
        .where('p.imei = :imei', { imei: tramo.imei })
        .andWhere('p.fechaHora >= :desde', { desde: desdeT })
        .andWhere('p.fechaHora <= :hasta', { hasta: hastaT })
        .andWhere('p.lat BETWEEN -90 AND 90')
        .andWhere('p.lng BETWEEN -180 AND 180')
        .andWhere('NOT (p.lat = 0 AND p.lng = 0)')
        .orderBy('p.fechaHora', 'DESC')
        .addOrderBy('p.id', 'DESC')
        .limit(1)
        .getRawOne<Record<string, unknown>>();
      if (!row) continue;
      const fechaHora = formatFechaPosicion(
        row.fechaHora as string | Date | null | undefined,
      );
      if (!fechaHora) continue;
      const item: RecorridoPosicionItem = {
        idPosicion: Number(row.id),
        idDispositivo: tramo.idDispositivo,
        imei: tramo.imei,
        fechaHora,
        lat: Number(row.lat),
        lng: Number(row.lng),
        velocidad: num(row.velocidad),
        estado: num(row.estado),
        ignicion: num(row.ignicion),
        estadoRespectoGeocerca: estadoRespectoGeocerca(
          Number(row.lat),
          Number(row.lng),
          ring,
        ),
      };
      if (
        !mejor ||
        String(item.fechaHora).localeCompare(String(mejor.fechaHora)) > 0 ||
        (item.fechaHora === mejor.fechaHora && item.idPosicion > mejor.idPosicion)
      ) {
        mejor = item;
      }
    }
    return mejor;
  }

  /**
   * Dispositivos asociados a UNA instalación durante el periodo: sus tramos de
   * vigencia (TramosInstalacionService, docs/motor-activos.md §6) recortados al
   * periodo. Solo se consultan posiciones del IMEI de cada tramo dentro de su
   * vigencia, nunca otros dispositivos del cliente.
   */
  private async resolverDispositivosEnPeriodo(args: {
    instalacionRaw: Instalaciones;
    idCliente: number;
    fechaInicio: string;
    fechaFinal: string;
  }): Promise<DispositivoEnPeriodoItem[]> {
    const { instalacionRaw, idCliente, fechaInicio, fechaFinal } = args;

    type Tramo = DispositivoEnPeriodoItem & { idTipoDispositivo: number | null };
    const tramosBase = recortarTramos(
      await this.tramos.tramosDeInstalacion(Number(instalacionRaw.id)),
      fechaInicio,
      fechaFinal,
    );
    if (!tramosBase.length) return [];

    // Una sola consulta por los dispositivos de los tramos (no del cliente).
    const idsDispositivo = [...new Set(tramosBase.map((t) => t.idDispositivo))];
    const dispRows = await this.instalacionesRepo.manager
      .getRepository(Dispositivos)
      .createQueryBuilder('d')
      .select([
        'd.id AS id',
        'CAST(d.imei AS CHAR) AS imei',
        'd.numeroSerie AS numeroSerie',
        'd.idTipoDispositivo AS idTipoDispositivo',
      ])
      // Sin filtrar por cliente: el equipo de un tramo pasado puede estar hoy en otro.
      .where('d.id IN (:...ids)', { ids: idsDispositivo })
      .getRawMany<Record<string, unknown>>();
    const dispById = new Map(
      dispRows.map((r) => [
        Number(r.id),
        {
          imei: imeiToString(r.imei) ?? '',
          numeroSerie: str(r.numeroSerie),
          idTipoDispositivo: num(r.idTipoDispositivo),
        },
      ]),
    );

    // Placas/económico del producto vigente en cada tramo (una consulta).
    const idsProducto = [
      ...new Set(
        tramosBase.map((t) => t.idProducto).filter((id): id is number => id != null),
      ),
    ];
    const vehByProducto = new Map<
      number,
      { placas: string | null; economico: string | null }
    >();
    if (idsProducto.length) {
      const vehRows = await this.instalacionesRepo.manager
        .getRepository(Vehiculos)
        .createQueryBuilder('v')
        .select([
          'v.idProducto AS idProducto',
          'v.placa AS placa',
          'v.numeroEconomico AS numeroEconomico',
        ])
        .where('v.idProducto IN (:...ids)', { ids: idsProducto })
        .andWhere('v.idCliente IN (:...familiaCliente)', {
          familiaCliente: await this.tenantFilter.getClienteHijosIds(idCliente),
        })
        .getRawMany<Record<string, unknown>>();
      for (const r of vehRows) {
        vehByProducto.set(Number(r.idProducto), {
          placas: str(r.placa),
          economico: str(r.numeroEconomico),
        });
      }
    }

    const tramos: Tramo[] = [];
    for (const t of tramosBase) {
      const disp = dispById.get(t.idDispositivo);
      if (!disp || !disp.imei) continue;
      if (disp.idTipoDispositivo === EnumTipoDispositivo.PANEL_ALARMA) {
        continue;
      }
      const veh = t.idProducto != null ? vehByProducto.get(t.idProducto) : undefined;
      tramos.push({
        idDispositivo: t.idDispositivo,
        idProducto: t.idProducto,
        imei: disp.imei,
        numeroSerie: disp.numeroSerie,
        placas: veh?.placas ?? null,
        economico: veh?.economico ?? null,
        vigenteDesde: t.vigenteDesde,
        vigenteHasta: t.vigenteHasta,
        desde: t.desde,
        hasta: t.hasta,
        idTipoDispositivo: disp.idTipoDispositivo,
      });
    }

    return fusionarSegmentosConsecutivos(tramos).map(
      ({ idTipoDispositivo: _omit, ...resto }) => resto,
    );
  }

  /**
   * Detección por tramos de dispositivo de una sola instalación.
   * Por cada tramo: una consulta de posiciones de su IMEI restringida en BD
   * a [desde, hasta] (vigencia ∩ periodo) y la posición anterior solo dentro
   * de la misma asignación (no evidencia de otro dispositivo/instalación).
   */
  private async detectarSalidasPorTramos(args: {
    idCliente: number;
    nombreCliente: string | null;
    idInstalacion: number;
    cand: InstalacionCandidata;
    tramos: DispositivoEnPeriodoItem[];
    geocercas: GeocercaAplicable[];
  }): Promise<SalidaGeocercaItem[]> {
    const { idCliente, nombreCliente, idInstalacion, tramos, geocercas } = args;
    const salidas: SalidaGeocercaItem[] = [];

    for (const tramo of tramos) {
      const candidatoTramo: InstalacionCandidata = {
        idInstalacion,
        idDispositivo: tramo.idDispositivo,
        imei: tramo.imei,
        numeroSerie: tramo.numeroSerie,
        ...productoPlanoVacio(),
        idProducto: tramo.idProducto,
        placaVehiculo: tramo.placas,
        ecoVehiculo: tramo.economico,
      };

      const posiciones = await this.consultarPosicionesCronologicas([
        {
          ...candidatoTramo,
          tramo: {
            idInstalacion,
            idDispositivo: tramo.idDispositivo,
            idProducto: tramo.idProducto,
            imei: tramo.imei,
            desde: tramo.desde,
            hasta: tramo.hasta,
            vigenteDesde: tramo.vigenteDesde ?? tramo.desde,
            vigenteHasta: tramo.vigenteHasta,
            hastaExclusivo:
              tramo.vigenteHasta != null && tramo.hasta === tramo.vigenteHasta,
          },
        },
      ]);
      const serie = posiciones.map((p) => p.row);
      if (!serie.length) continue;

      const posicionAnterior = await this.consultarPosicionAnterior(
        tramo.imei,
        tramo.desde,
        tramo.vigenteDesde,
      );

      // Solo las geocercas del vehículo en que estuvo el equipo en este tramo.
      for (const geocerca of geocercas.filter(
        (g) => tramo.idProducto == null || g.idProducto === Number(tramo.idProducto),
      )) {
        const detectadas = detectarSalidasGeocerca({
          posiciones: serie,
          posicionAnterior,
          ring: geocerca.ring,
        });
        for (const d of detectadas) {
          // Sin reingreso: tiempo comprobado hasta la última posición del periodo (está fuera).
          const hasta = d.fechaReingreso ?? serie[serie.length - 1]?.fechaHora ?? null;
          const tiempoAcumuladoSegundos =
            d.duracionFueraSegundos ??
            (d.fechaSalida && hasta ? duracionSegundosEntre(d.fechaSalida, hasta) : null);
          salidas.push({
            idCliente,
            nombreCliente,
            idInstalacion,
            idDispositivo: tramo.idDispositivo,
            imei: tramo.imei,
            numeroSerie: tramo.numeroSerie,
            placas: tramo.placas,
            economico: tramo.economico,
            idGeocerca: geocerca.id,
            nombreGeocerca: geocerca.nombre,
            geocercaGeometria: geocerca.geometria,
            tiempoAcumuladoSegundos,
            tiempoAcumuladoHasta: hasta,
            ...d,
          });
        }
      }
    }

    salidas.sort(
      (a, b) =>
        String(a.fechaSalida ?? '').localeCompare(String(b.fechaSalida ?? '')) ||
        a.idDispositivo - b.idDispositivo ||
        a.idGeocerca - b.idGeocerca,
    );
    return salidas;
  }

  /**
   * Núcleo de detección compartido por los reportes de salidas de geocerca.
   * Una sola consulta histórica para todos los IMEI (índice
   * `IX_Posiciones_Imei_Fecha`), orden cronológico ASC + id ASC.
   */
  private async detectarSalidasParaCandidatos(args: {
    candidatos: InstalacionCandidata[];
    porInstalacion: Map<number, GeocercaAplicable[]>;
    idCliente: number | null;
    nombreCliente: string | null;
    fechaInicio: string;
    fechaFinal: string;
  }): Promise<SalidaGeocercaItem[]> {
    const { candidatos, porInstalacion, idCliente, nombreCliente } = args;
    const nombresCliente = await this.nombresClientePorInstalacion(
      idCliente == null ? candidatos : [],
    );
    const { fechaInicio, fechaFinal } = args;
    if (!candidatos.length) return [];

    // Una candidata por tramo de vigencia (§6): cada equipo que tuvo la
    // instalación, solo mientras estuvo instalado.
    const porTramo = await this.candidatasPorTramo(candidatos, fechaInicio, fechaFinal);
    const posiciones = await this.consultarPosicionesCronologicas(porTramo);
    const porCandidata = new Map<
      CandidataEnTramo<InstalacionCandidata>,
      PosicionCronologicaGeocerca[]
    >();
    for (const p of posiciones) {
      const list = porCandidata.get(p.cand);
      if (list) list.push(p.row);
      else porCandidata.set(p.cand, [p.row]);
    }

    const salidas: SalidaGeocercaItem[] = [];
    for (const cand of porTramo) {
      const imei = cand.imei;
      const serie = porCandidata.get(cand) ?? [];
      if (!serie.length) continue;

      // Solo las geocercas del vehículo en que estuvo el equipo en este tramo (fase C).
      const geocercas = (porInstalacion.get(cand.idInstalacion) ?? []).filter(
        (g) =>
          cand.tramo.idProducto == null || g.idProducto === Number(cand.tramo.idProducto),
      );
      // Última posición previa al periodo, dentro de la vigencia del tramo
      // (1 query indexada por IMEI y solo para equipos con posiciones en el
      // periodo): permite confirmar la salida si la primera ya está fuera.
      const posicionAnterior = await this.consultarPosicionAnterior(
        imei,
        cand.tramo.desde,
        cand.tramo.vigenteDesde,
      );

      for (const geocerca of geocercas) {
        const detectadas = detectarSalidasGeocerca({
          posiciones: serie,
          posicionAnterior,
          ring: geocerca.ring,
        });
        for (const d of detectadas) {
          // Sin reingreso: tiempo comprobado hasta la última posición del periodo (está fuera).
          const hasta = d.fechaReingreso ?? serie[serie.length - 1]?.fechaHora ?? null;
          const tiempoAcumuladoSegundos =
            d.duracionFueraSegundos ??
            (d.fechaSalida && hasta ? duracionSegundosEntre(d.fechaSalida, hasta) : null);
          salidas.push({
            idCliente: idCliente ?? cand.idClienteInstalacion ?? null,
            nombreCliente:
              idCliente != null
                ? nombreCliente
                : (nombresCliente.get(Number(cand.idClienteInstalacion)) ?? null),
            idInstalacion: cand.idInstalacion,
            idDispositivo: cand.idDispositivo,
            imei: cand.imei,
            numeroSerie: cand.numeroSerie,
            placas: cand.placaVehiculo,
            economico: cand.ecoVehiculo,
            idGeocerca: geocerca.id,
            nombreGeocerca: geocerca.nombre,
            geocercaGeometria: geocerca.geometria,
            tiempoAcumuladoSegundos,
            tiempoAcumuladoHasta: hasta,
            ...d,
          });
        }
      }
    }

    salidas.sort(
      (a, b) =>
        String(a.fechaSalida ?? '').localeCompare(String(b.fechaSalida ?? '')) ||
        a.idDispositivo - b.idDispositivo ||
        a.idGeocerca - b.idGeocerca,
    );
    return salidas;
  }

  /**
   * Geocercas activas ligadas (`ProductosGeocerca`) a alguno de los vehículos,
   * con los vehículos de cada una en `vehiculos`. Con `ids` explícitos, todos
   * deben existir, estar activos y aplicar a esos vehículos (404 si no).
   */
  private async cargarGeocercasDeVehiculos(
    idsProducto: number[],
    ids: number[] | null,
  ): Promise<Array<Geocercas & { vehiculos: Set<number> }>> {
    const productos = [
      ...new Set(idsProducto.filter((x) => Number.isFinite(x) && x > 0)),
    ];
    const ligas: Array<{ idGeocerca: string | number; idProducto: string | number }> =
      productos.length
        ? await this.geocercasRepo
            .createQueryBuilder('g')
            .innerJoin(
              ProductosGeocerca,
              'pg',
              'pg.idGeocerca = g.id AND pg.estatus = :activo',
            )
            .select(['g.id AS idGeocerca', 'pg.idProducto AS idProducto'])
            .where('g.estatus = :activo', { activo: EstatusEnum.ACTIVO })
            .andWhere('pg.idProducto IN (:...productos)', { productos })
            .andWhere(ids?.length ? 'g.id IN (:...ids)' : '1 = 1', { ids: ids ?? [] })
            .getRawMany()
        : [];
    const vehiculosDe = new Map<number, Set<number>>();
    for (const l of ligas) {
      const id = Number(l.idGeocerca);
      vehiculosDe.set(
        id,
        (vehiculosDe.get(id) ?? new Set<number>()).add(Number(l.idProducto)),
      );
    }
    const filas = vehiculosDe.size
      ? await this.geocercasRepo.find({
          where: { id: In([...vehiculosDe.keys()]) },
          order: { id: 'ASC' },
        })
      : [];
    const byId = new Map(
      filas.map((g) => [
        Number(g.id),
        Object.assign(g, { vehiculos: vehiculosDe.get(Number(g.id))! }),
      ]),
    );
    if (!ids?.length) return [...byId.values()];
    const missing = ids.filter((id) => !byId.has(id));
    if (missing.length) {
      throw new NotFoundException(
        `Geocercas no encontradas, inactivas o que no aplican al vehículo: ${missing.join(', ')}`,
      );
    }
    return ids.map((id) => byId.get(id)!);
  }

  /** Posiciones del periodo en orden cronológico (ASC fechaHora, ASC id). */
  /** Posiciones de candidatas ya expandidas por tramo, con la candidata dueña de cada una. */
  private async consultarPosicionesCronologicas<T extends InstalacionCandidata>(
    porTramo: Array<CandidataEnTramo<T>>,
  ): Promise<
    Array<{ imei: string; cand: CandidataEnTramo<T>; row: PosicionCronologicaGeocerca }>
  > {
    if (!porTramo.length) return [];
    const enTramos = condicionTramos(
      'p',
      porTramo.map((c) => c.tramo),
    );

    const rows = await this.instalacionesRepo.manager
      .getRepository(Posiciones)
      .createQueryBuilder('p')
      .select([
        'p.id AS id',
        'CAST(p.imei AS CHAR) AS imei',
        'p.lat AS lat',
        'p.lng AS lng',
        'p.fechaHora AS fechaHora',
      ])
      .where(enTramos.sql, enTramos.params)
      .orderBy('p.fechaHora', 'ASC')
      .addOrderBy('p.id', 'ASC')
      .getRawMany<Record<string, unknown>>();

    const result: Array<{
      imei: string;
      cand: CandidataEnTramo<T>;
      row: PosicionCronologicaGeocerca;
    }> = [];
    for (const row of rows) {
      const imei = imeiToString(row.imei);
      if (!imei) continue;
      const cand = ubicarCandidata(porTramo, imei, row.fechaHora);
      if (!cand) continue;
      result.push({
        imei,
        cand,
        row: {
          id: Number(row.id),
          lat: Number(row.lat),
          lng: Number(row.lng),
          fechaHora: formatFechaPosicion(
            row.fechaHora as string | Date | null | undefined,
          ),
        },
      });
    }
    return result;
  }

  /**
   * Última posición previa a `fechaInicio` para un IMEI (o null).
   * `fechaMinima` (inicio de vigencia del tramo) evita usar como evidencia
   * posiciones de cuando el dispositivo aún no estaba en esta instalación.
   */
  private async consultarPosicionAnterior(
    imei: string,
    fechaInicio: string,
    fechaMinima?: string | null,
  ): Promise<PosicionCronologicaGeocerca | null> {
    const qb = this.instalacionesRepo.manager
      .getRepository(Posiciones)
      .createQueryBuilder('p')
      .select(['p.id AS id', 'p.lat AS lat', 'p.lng AS lng', 'p.fechaHora AS fechaHora'])
      .where('p.imei = :imei', { imei })
      .andWhere('p.fechaHora < :fechaInicio', { fechaInicio });
    if (fechaMinima) {
      // El tramo empieza dentro del periodo: no hay posición previa en esta vigencia.
      if (fechaMinima >= fechaInicio) return null;
      qb.andWhere('p.fechaHora >= :fechaMinima', { fechaMinima });
    }
    const row = await qb
      .orderBy('p.fechaHora', 'DESC')
      .addOrderBy('p.id', 'DESC')
      .limit(1)
      .getRawOne<Record<string, unknown>>();
    if (!row) return null;
    return {
      id: Number(row.id),
      lat: Number(row.lat),
      lng: Number(row.lng),
      fechaHora: formatFechaPosicion(row.fechaHora as string | Date | null | undefined),
    };
  }

  /**
   * Cliente del reporte: con `idCliente` se valida contra el alcance del rol y
   * se queda como número (las consultas lo expanden a sus hijos y, para puntos,
   * a sus padres); sin él, el reporte cubre todos los clientes del alcance
   * (`idCliente` null).
   */
  private async resolverAlcanceReporte(
    rol: number,
    idClienteToken: number,
    idClienteDto: number | null | undefined,
  ): Promise<{ idCliente: number | null; alcance: number | AlcanceReporte }> {
    const id = Number(idClienteDto);
    if (Number.isFinite(id) && id > 0) {
      await this.assertClienteEnAlcance(rol, idClienteToken, id);
      return { idCliente: id, alcance: id };
    }
    const alcance = await this.tenantFilter.idsClientePermitidos(rol, idClienteToken);
    return { idCliente: null, alcance };
  }

  /** Condición de cliente para un query builder (`alias.idCliente`). */
  private whereCliente(
    alias: string,
    clientes: number | AlcanceReporte,
  ): [string, Record<string, unknown>] {
    if (clientes === 'all') return ['1 = 1', {}];
    const ids = typeof clientes === 'number' ? [clientes] : clientes;
    if (!ids.length) return ['1 = 0', {}];
    return [`${alias}.idCliente IN (:...idsClienteAlcance)`, { idsClienteAlcance: ids }];
  }

  /** Un cliente se expande a él y sus hijos (spGetClientes); el alcance se usa tal cual. */
  private async expandirClientes(
    clientes: number | AlcanceReporte,
  ): Promise<AlcanceReporte> {
    if (typeof clientes !== 'number') return clientes;
    return this.tenantFilter.getClienteHijosIds(clientes);
  }

  /** Nombre de cada cliente de las candidatas (salidas de geocerca sin cliente). */
  private async nombresClientePorInstalacion(
    candidatos: readonly InstalacionCandidata[],
  ): Promise<Map<number, string | null>> {
    const ids = [
      ...new Set(
        candidatos.map((c) => Number(c.idClienteInstalacion)).filter((id) => id > 0),
      ),
    ];
    const mapa = new Map<number, string | null>();
    if (!ids.length) return mapa;
    const clientes = await this.clientesRepo.find({ where: { id: In(ids) } });
    clientes.forEach((c) => mapa.set(Number(c.id), nombreClienteRelacion(c)));
    return mapa;
  }

  private async assertClienteEnAlcance(
    rol: number,
    idClienteToken: number,
    idCliente: number,
  ): Promise<void> {
    const scope = await this.tenantFilter.idsClientePermitidos(rol, idClienteToken);
    if (!this.tenantFilter.clienteVisibleEnScope(scope, idCliente)) {
      throw new ForbiddenException('No puedes generar reportes para ese cliente');
    }
  }

  /**
   * Roles 7/9 (F5): limita el filtro de instalaciones a las asignadas al
   * usuario en `UsuariosInstalaciones` (ver `limitarIdsInstalacionPorAsignacion`).
   * Demás roles: sin cambio (ya filtrados por cliente).
   */
  private async limitarPorAsignacion(
    user: UsuarioAlcance,
    idsFiltro: number[] | null,
  ): Promise<number[] | null> {
    const asignadas = await this.tenantFilter.idsInstalacionAsignadas(user);
    return limitarIdsInstalacionPorAsignacion(asignadas, idsFiltro);
  }

  /**
   * Roles 7/9 (F5): una instalación pedida por id que no tiene asignada → 404
   * (no se revela que existe). Demás roles: no-op (ya validado por cliente).
   */
  private async assertInstalacionAsignada(
    user: UsuarioAlcance,
    idInstalacion: number,
  ): Promise<void> {
    if (!this.tenantFilter.esPorAsignacion(user.rol)) return;
    await this.tenantFilter.assertInstalacionVisible(user, idInstalacion);
  }

  private normalizeIds(ids?: number[]): number[] | null {
    if (!ids?.length) return null;
    const unique = [
      ...new Set(
        ids.map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0),
      ),
    ];
    return unique.length ? unique : null;
  }

  private normalizeValores(valores?: string[]): string[] {
    if (!valores?.length) return [];
    return [
      ...new Set(valores.map((v) => String(v ?? '').trim()).filter((v) => v !== '')),
    ];
  }

  /**
   * `null` = sin filtro (todas las instalaciones del cliente).
   * `[]` = filtro aplicado sin coincidencias (respuesta vacía).
   * `soloVehiculos` limita a instalaciones con producto tipo vehículo.
   */
  private async resolverIdsInstalacionPorFiltro(
    clientes: number | AlcanceReporte,
    filtro: FiltroPasoPorPoi | undefined,
    valoresRaw?: string[],
    soloVehiculos = false,
  ): Promise<number[] | null> {
    if (filtro == null) return null;

    const valores = this.normalizeValores(valoresRaw);
    if (!valores.length) return [];

    const qb = this.instalacionesRepo
      .createQueryBuilder('i')
      .select('DISTINCT i.id', 'id')
      .where(...this.whereCliente('i', await this.expandirClientes(clientes)))
      .andWhere('i.estatus = :activo', { activo: EstatusEnum.ACTIVO })
      .andWhere('i.idDispositivo IS NOT NULL');

    if (soloVehiculos) {
      qb.innerJoin(
        Productos,
        'prodFiltro',
        'prodFiltro.id = i.idProducto AND prodFiltro.idCliente = i.idCliente',
      ).andWhere('prodFiltro.idTipoProducto = :tipoVehiculo', {
        tipoVehiculo: EnumTipoProducto.VEHICULO,
      });
    }

    if (filtro === 'imei' || filtro === 'numeroSerie') {
      qb.innerJoin(Dispositivos, 'd', 'd.id = i.idDispositivo').andWhere(
        'd.idTipoDispositivo <> :panel',
        {
          panel: EnumTipoDispositivo.PANEL_ALARMA,
        },
      );

      if (filtro === 'imei') {
        qb.andWhere('CAST(d.imei AS CHAR) IN (:...valores)', { valores });
      } else {
        qb.andWhere('d.numeroSerie IN (:...valores)', { valores });
      }
    } else {
      qb.innerJoin(
        Vehiculos,
        'v',
        'v.idProducto = i.idProducto AND v.idCliente = i.idCliente',
      )
        .innerJoin(Dispositivos, 'd', 'd.id = i.idDispositivo')
        .andWhere('d.idTipoDispositivo <> :panel', {
          panel: EnumTipoDispositivo.PANEL_ALARMA,
        });

      if (filtro === 'placa') {
        qb.andWhere('v.placa IN (:...valores)', { valores });
      } else {
        qb.andWhere('v.numeroEconomico IN (:...valores)', { valores });
      }
    }

    const rows = await qb.getRawMany<{ id: string | number }>();
    return rows.map((r) => Number(r.id)).filter((id) => Number.isFinite(id) && id > 0);
  }

  /** Puntos del cliente, de sus hijos o de sus clientes padre (los vehículos pueden usar los del padre). */
  private async cargarPuntosDelCliente(
    clientes: number | AlcanceReporte,
    ids: number[],
  ): Promise<PoiNorm[]> {
    const familia: number[] | null =
      clientes === 'all'
        ? null
        : typeof clientes === 'number'
          ? [
              ...new Set([
                ...(await this.tenantFilter.getClienteHijosIds(clientes)),
                ...(await this.tenantFilter.getClienteAncestrosIds(clientes)),
              ]),
            ]
          : clientes;
    const rows = await this.puntosRepo.find({
      where: {
        id: In(ids),
        ...(familia ? { idCliente: In(familia.length ? familia : [0]) } : {}),
      },
    });
    const byId = new Map(rows.map((r) => [Number(r.id), r]));
    const missing = ids.filter((id) => !byId.has(id));
    if (missing.length) {
      throw new NotFoundException(
        `Puntos de interés no encontrados o no son del cliente, de sus hijos ni de sus padres: ${missing.join(', ')}`,
      );
    }

    return ids.map((id) => {
      const poi = byId.get(id)!;
      return {
        id: Number(poi.id),
        nombre: poi.nombre,
        lat: Number(poi.lat),
        lng: Number(poi.lng),
        radioMetros:
          poi.radioMetros != null && Number(poi.radioMetros) > 0
            ? Number(poi.radioMetros)
            : 25,
      };
    });
  }

  private async cargarInstalacionesCandidatas(
    clientes: number | AlcanceReporte,
    idsFiltro: number[] | null,
  ): Promise<InstalacionCandidata[]> {
    const qb = this.instalacionesRepo
      .createQueryBuilder('i')
      // Equipo actual (puede no haber, o estar ya en otro cliente): los
      // equipos que cuentan salen de los tramos de vigencia (§6).
      .leftJoin(Dispositivos, 'd', 'd.id = i.idDispositivo')
      .leftJoin(
        Productos,
        'prod',
        'prod.id = i.idProducto AND prod.idCliente = i.idCliente',
      )
      .leftJoin(CatTipoProducto, 'tp', 'tp.id = prod.idTipoProducto')
      .leftJoin(
        Vehiculos,
        'v',
        'v.idProducto = i.idProducto AND v.idCliente = i.idCliente',
      )
      .leftJoin(CatMarcas, 'marVeh', 'marVeh.id = v.idMarcaVehiculo')
      .leftJoin(CatModelos, 'modVeh', 'modVeh.id = v.idModeloVehiculo')
      .leftJoin(CatTipoCombustible, 'tc', 'tc.id = v.idCombustible')
      .leftJoin(Activos, 'a', 'a.idProducto = i.idProducto AND a.idCliente = i.idCliente')
      .leftJoin(
        Inmuebles,
        'inm',
        'inm.idProducto = i.idProducto AND inm.idCliente = i.idCliente',
      )
      .leftJoin(
        Personas,
        'per',
        'per.idProducto = i.idProducto AND per.idCliente = i.idCliente',
      )
      .select([
        'i.id AS idInstalacion',
        'i.idCliente AS idClienteInstalacion',
        'd.id AS idDispositivo',
        'CAST(d.imei AS CHAR) AS imei',
        'd.numeroSerie AS numeroSerie',
        'prod.id AS idProducto',
        'prod.nombre AS nombreProducto',
        'prod.estatus AS estatusProducto',
        'prod.idTipoProducto AS idTipoProducto',
        'tp.nombre AS nombreTipoProducto',
        'tp.codigo AS codigoTipoProducto',
        'v.placa AS placaVehiculo',
        'v.numeroEconomico AS ecoVehiculo',
        'v.idMarcaVehiculo AS idMarcaVehiculo',
        'marVeh.nombre AS nombreMarcaVehiculo',
        'v.idModeloVehiculo AS idModeloVehiculo',
        'modVeh.nombre AS nombreModeloVehiculo',
        'v.anio AS anioVehiculo',
        'v.color AS colorVehiculo',
        'v.numeroSerie AS numeroSerieVehiculo',
        'v.foto AS fotoVehiculo',
        'v.fotoFrente AS fotoFrenteVehiculo',
        'v.tarjetaCirculacion AS tarjetaCirculacionVehiculo',
        'v.polizaSeguro AS polizaSeguroVehiculo',
        'v.permisoCarga AS permisoCargaVehiculo',
        'v.idCombustible AS idCombustibleVehiculo',
        'tc.nombre AS nombreCombustibleVehiculo',
        'v.km AS kmVehiculo',
        'v.capacidadLitros AS capacidadLitrosVehiculo',
        'a.nombre AS nombreActivo',
        'a.descripcion AS descripcionActivo',
        'inm.inmueble AS inmueble',
        'inm.direccionFiscal AS direccionFiscalInmueble',
        'inm.nombreRepresentante AS nombreRepresentanteInmueble',
        'inm.telefonoRepresentante AS telefonoRepresentanteInmueble',
        'inm.correoRepresentante AS correoRepresentanteInmueble',
        'inm.lat AS latInmueble',
        'inm.lng AS lngInmueble',
        'per.nombre AS nombrePersona',
        'per.telefono AS telefonoPersona',
      ])
      // También las dadas de baja: lo que transmitieron mientras estuvieron
      // instaladas sigue siendo del cliente; sin tramo en el periodo no aportan.
      .where(...this.whereCliente('i', await this.expandirClientes(clientes)))
      .andWhere('(d.id IS NULL OR d.idTipoDispositivo <> :panel)', {
        panel: EnumTipoDispositivo.PANEL_ALARMA,
      });

    if (idsFiltro?.length) {
      qb.andWhere('i.id IN (:...ids)', { ids: idsFiltro });
    }

    const rows = await qb.getRawMany<Record<string, unknown>>();
    return rows
      .map((row) => ({
        idInstalacion: Number(row.idInstalacion),
        idClienteInstalacion: Number(row.idClienteInstalacion) || undefined,
        idDispositivo: Number(row.idDispositivo),
        imei: String(row.imei ?? '').trim(),
        numeroSerie: str(row.numeroSerie),
        ...mapProductoPlano(row),
      }))
      .filter((r) => Number.isFinite(r.idInstalacion));
  }

  /** Solo instalaciones de productos vehículo (con fila en `Vehiculos`). */
  /**
   * Instalaciones de Velocidad: vehículos y, si se piden en `tiposProducto`,
   * activos, inmuebles y personas (teléfonos, relojes). Sin vehículo, placa,
   * económico, modelo e imagen van en null y la descripción es el producto.
   */
  private async cargarInstalacionesVehiculo(
    clientes: number | AlcanceReporte,
    idsFiltro: number[] | null,
    tiposProducto: number[] = [EnumTipoProducto.VEHICULO],
  ): Promise<InstalacionCandidataVehiculo[]> {
    const qb = this.instalacionesRepo
      .createQueryBuilder('i')
      // Equipo actual (puede no haber, o estar ya en otro cliente): los
      // equipos que cuentan salen de los tramos de vigencia (§6).
      .leftJoin(Dispositivos, 'd', 'd.id = i.idDispositivo')
      .innerJoin(
        Productos,
        'prod',
        'prod.id = i.idProducto AND prod.idCliente = i.idCliente',
      )
      .leftJoin(
        Vehiculos,
        'v',
        'v.idProducto = i.idProducto AND v.idCliente = i.idCliente',
      )
      .leftJoin(CatModelos, 'modVeh', 'modVeh.id = v.idModeloVehiculo')
      .select([
        'i.id AS idInstalacion',
        'd.id AS idDispositivo',
        'CAST(d.imei AS CHAR) AS imei',
        'd.numeroSerie AS numeroSerie',
        'prod.id AS idProducto',
        'prod.idTipoProducto AS idTipoProducto',
        'prod.nombre AS nombreProducto',
        'v.placa AS placas',
        'v.numeroEconomico AS economico',
        'modVeh.nombre AS modelo',
        'v.foto AS imagen',
      ])
      // También las dadas de baja: lo que transmitieron mientras estuvieron
      // instaladas sigue siendo del cliente; sin tramo en el periodo no aportan.
      .where(...this.whereCliente('i', await this.expandirClientes(clientes)))
      .andWhere('(d.id IS NULL OR d.idTipoDispositivo <> :panel)', {
        panel: EnumTipoDispositivo.PANEL_ALARMA,
      })
      .andWhere('prod.idTipoProducto IN (:...tiposProducto)', { tiposProducto });

    if (idsFiltro?.length) {
      qb.andWhere('i.id IN (:...ids)', { ids: idsFiltro });
    }

    const rows = await qb.getRawMany<Record<string, unknown>>();
    return rows
      .map((row) => ({
        idInstalacion: Number(row.idInstalacion),
        idDispositivo: Number(row.idDispositivo),
        imei: String(row.imei ?? '').trim(),
        numeroSerie: str(row.numeroSerie),
        idProducto: num(row.idProducto),
        idTipoProducto: num(row.idTipoProducto),
        nombreProducto: str(row.nombreProducto),
        placas: str(row.placas),
        economico: str(row.economico),
        modelo: str(row.modelo),
        imagen: str(row.imagen),
      }))
      .filter((r) => Number.isFinite(r.idInstalacion));
  }

  /**
   * Dispositivos que pasaron por cada punto de interés (Paso por punto): lee
   * las posiciones del periodo una sola vez, en streaming y solo dentro del
   * recuadro de todos los puntos, y las cruza en memoria con un índice
   * espacial. Antes era una consulta por punto (4,586 puntos ≈ 2 h).
   */
  private async dispositivosPorPoi(
    candidatos: InstalacionCandidata[],
    pois: PoiNorm[],
    fechaInicio: string,
    fechaFinal: string,
  ): Promise<Map<number, DispositivoPasoPoiItem[]>> {
    const salida = new Map<number, DispositivoPasoPoiItem[]>();
    const porTramo = await this.candidatasPorTramo(candidatos, fechaInicio, fechaFinal);
    const validos = pois.filter(
      (p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && p.radioMetros >= 0,
    );
    if (!porTramo.length || !validos.length) return salida;

    const indice = new IndicePoi(validos);
    const margen = (p: PoiNorm) => ({
      dLat: p.radioMetros / 111_320,
      dLng:
        p.radioMetros /
        Math.max(111_320 * Math.abs(Math.cos((p.lat * Math.PI) / 180)), 1),
    });
    let latMin = Infinity,
      latMax = -Infinity,
      lngMin = Infinity,
      lngMax = -Infinity;
    for (const p of validos) {
      const { dLat, dLng } = margen(p);
      latMin = Math.min(latMin, p.lat - dLat);
      latMax = Math.max(latMax, p.lat + dLat);
      lngMin = Math.min(lngMin, p.lng - dLng);
      lngMax = Math.max(lngMax, p.lng + dLng);
    }

    type Acum = { item: DispositivoPasoPoiItem; primeraMs: number; ultimaMs: number };
    const acumulado = new Map<number, Map<number, Acum>>();
    const cond = condicionTramosPosicional(
      'p',
      porTramo.map((c) => c.tramo),
    );
    const runner = this.instalacionesRepo.manager.connection.createQueryRunner();
    try {
      const filas = await runner.stream(
        `SELECT CAST(p.Imei AS CHAR) AS imei, p.Lat AS lat, p.Lng AS lng, p.FechaHora AS fechaHora
           FROM Posiciones p
          WHERE ${cond.sql}
            AND p.Lat BETWEEN ? AND ? AND p.Lng BETWEEN ? AND ?`,
        [...cond.params, latMin, latMax, lngMin, lngMax],
      );
      for await (const row of filas as AsyncIterable<Record<string, unknown>>) {
        const dentro = indice.dentro(Number(row.lat), Number(row.lng));
        if (!dentro.length) continue;
        const imei = String(row.imei ?? '').trim();
        const cand = ubicarCandidata(porTramo, imei, row.fechaHora);
        if (!cand) continue;
        const fecha = row.fechaHora as Date | string;
        const ms = new Date(fecha).getTime();
        for (const poi of dentro) {
          let dePoi = acumulado.get(poi.id);
          if (!dePoi) acumulado.set(poi.id, (dePoi = new Map()));
          const previo = dePoi.get(cand.idDispositivo);
          if (!previo) {
            dePoi.set(cand.idDispositivo, {
              primeraMs: ms,
              ultimaMs: ms,
              item: {
                idInstalacion: cand.idInstalacion,
                idDispositivo: cand.idDispositivo,
                imei: cand.imei,
                numeroSerie: cand.numeroSerie,
                ...pickProducto(cand),
                cantidadPosiciones: 1,
                primeraDeteccion: fecha,
                ultimaDeteccion: fecha,
              },
            });
            continue;
          }
          previo.item.cantidadPosiciones += 1;
          if (ms < previo.primeraMs) {
            previo.primeraMs = ms;
            previo.item.primeraDeteccion = fecha;
          }
          if (ms > previo.ultimaMs) {
            // La unidad de la detección más reciente (tras un cambio de vehículo).
            previo.ultimaMs = ms;
            previo.item = {
              ...previo.item,
              idInstalacion: cand.idInstalacion,
              numeroSerie: cand.numeroSerie,
              ...pickProducto(cand),
              ultimaDeteccion: fecha,
            };
          }
        }
      }
    } finally {
      await runner.release();
    }
    for (const [idPoi, dePoi] of acumulado) {
      salida.set(
        idPoi,
        [...dePoi.values()]
          .map((a) => a.item)
          .sort((x, y) => x.idInstalacion - y.idInstalacion),
      );
    }
    return salida;
  }

  private async consultarPosicionesPorPeriodo(args: {
    candidatos: InstalacionCandidata[];
    fechaInicio: string;
    fechaFinal: string;
  }): Promise<ReportePosicionItem[]> {
    const { candidatos, fechaInicio, fechaFinal } = args;
    const porTramo = await this.candidatasPorTramo(candidatos, fechaInicio, fechaFinal);
    if (!porTramo.length) return [];
    const enTramos = condicionTramos(
      'p',
      porTramo.map((c) => c.tramo),
    );

    const rows = await this.instalacionesRepo.manager
      .getRepository(Posiciones)
      .createQueryBuilder('p')
      .select([
        'p.id AS id',
        'CAST(p.imei AS CHAR) AS imei',
        'p.lat AS lat',
        'p.lng AS lng',
        'p.estado AS estado',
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
      ])
      .where(enTramos.sql, enTramos.params)
      .orderBy('p.fechaHora', 'DESC')
      .addOrderBy('p.id', 'DESC')
      .getRawMany<Record<string, unknown>>();

    const result: ReportePosicionItem[] = [];
    for (const row of rows) {
      const imei = imeiToString(row.imei);
      if (!imei) continue;
      const cand = ubicarCandidata(porTramo, imei, row.fechaHora);
      if (!cand) continue;

      result.push({
        idInstalacion: cand.idInstalacion,
        idDispositivo: cand.idDispositivo,
        numeroSerie: cand.numeroSerie,
        ...pickProducto(cand),

        id: Number(row.id),
        imei,
        lat: Number(row.lat),
        lng: Number(row.lng),
        estado: num(row.estado),
        fechaHora: formatFechaPosicion(row.fechaHora as string | Date | null | undefined),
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
      });
    }

    return result;
  }

  private async consultarUltimasPosicionesPorPeriodo(args: {
    candidatos: InstalacionCandidata[];
    fechaInicio: string;
    fechaFinal: string;
  }): Promise<ReportePosicionItem[]> {
    const { candidatos, fechaInicio, fechaFinal } = args;
    const porTramo = await this.candidatasPorTramo(candidatos, fechaInicio, fechaFinal);
    if (!porTramo.length) return [];
    const enTramos = condicionTramos(
      'up',
      porTramo.map((c) => c.tramo),
    );

    const rows = await this.instalacionesRepo.manager
      .getRepository(UltimaPosicion)
      .createQueryBuilder('up')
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
      ])
      .where(enTramos.sql, enTramos.params)
      .orderBy('up.fechaHora', 'DESC')
      .addOrderBy('up.id', 'DESC')
      .getRawMany<Record<string, unknown>>();

    const result: ReportePosicionItem[] = [];
    for (const row of rows) {
      const imei = imeiToString(row.imei);
      if (!imei) continue;
      const cand = ubicarCandidata(porTramo, imei, row.fechaHora);
      if (!cand) continue;

      result.push({
        idInstalacion: cand.idInstalacion,
        idDispositivo: cand.idDispositivo,
        numeroSerie: cand.numeroSerie,
        ...pickProducto(cand),

        id: Number(row.id),
        imei,
        lat: Number(row.lat),
        lng: Number(row.lng),
        estado: num(row.estado),
        fechaHora: formatFechaPosicion(row.fechaHora as string | Date | null | undefined),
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
      });
    }

    return result;
  }

  /**
   * Posiciones con `Velocidad >= velocidadMin` dentro de los tramos de vigencia,
   * la más reciente primero. Dos pasadas:
   * 1. Id, IMEI y hora de las que cumplen, con condiciones simples (IMEI, rango
   *    total y velocidad). El tramo se revisa aquí: la condición con un OR por
   *    tramo hacía que MySQL evaluara cientos de términos por fila (35 s con
   *    toda la flota y 21 días contra 3.5 s así).
   * 2. Los datos completos solo de la página pedida (o de todas, hasta
   *    `MAX_FILAS_VELOCIDAD`).
   */
  private async consultarPosicionesPorVelocidad(args: {
    candidatos: InstalacionCandidataVehiculo[];
    velocidadMin: number;
    fechaInicio: string;
    fechaFinal: string;
    pagina: { page: number; limit: number } | null;
    /** Con página: llave de la caché (la página 1 siempre recalcula). */
    clave: string | null;
  }): Promise<{ total: number; posiciones: VelocidadItem[] }> {
    const { candidatos, velocidadMin, fechaInicio, fechaFinal, pagina, clave } = args;
    const guardadas =
      clave && pagina && pagina.page > 1 ? this.cacheVelocidad.obtener(clave) : undefined;
    const elegidas =
      guardadas ??
      (await this.elegirPosicionesPorVelocidad(
        candidatos,
        velocidadMin,
        fechaInicio,
        fechaFinal,
      ));
    if (clave && !guardadas)
      this.cacheVelocidad.guardar(clave, elegidas, elegidas.length);
    const total = elegidas.length;
    if (!pagina && total > MAX_FILAS_VELOCIDAD) {
      throw new BadRequestException(
        `El periodo tiene ${total.toLocaleString('en-US')} posiciones sobre esa velocidad y la respuesta completa admite hasta ` +
          `${MAX_FILAS_VELOCIDAD.toLocaleString('en-US')}. Usa \`page\` y \`limit\`, sube la velocidad o acorta el periodo.`,
      );
    }
    return this.armarPosicionesVelocidad(
      pagina
        ? elegidas.slice((pagina.page - 1) * pagina.limit, pagina.page * pagina.limit)
        : elegidas,
      total,
    );
  }

  /** Pasada 1: id y unidad de las posiciones que cumplen, la más reciente primero. */
  private async elegirPosicionesPorVelocidad(
    candidatos: InstalacionCandidataVehiculo[],
    velocidadMin: number,
    fechaInicio: string,
    fechaFinal: string,
  ): Promise<
    Array<{ id: number; cand: InstalacionCandidataVehiculo & { tramo: TramoEnPeriodo } }>
  > {
    const porTramo = await this.candidatasPorTramo(candidatos, fechaInicio, fechaFinal);
    if (!porTramo.length) return [];

    const porImei = new Map<string, typeof porTramo>();
    let desde = porTramo[0].tramo.desde;
    let hasta = porTramo[0].tramo.hasta;
    for (const c of porTramo) {
      const lista = porImei.get(c.imei) ?? [];
      lista.push(c);
      porImei.set(c.imei, lista);
      if (c.tramo.desde < desde) desde = c.tramo.desde;
      if (c.tramo.hasta > hasta) hasta = c.tramo.hasta;
    }

    const manager = this.instalacionesRepo.manager;
    const claves = (await manager.query(
      `SELECT p.Id AS id, CAST(p.Imei AS CHAR) AS imei, p.FechaHora AS fechaHora
         FROM Posiciones p
        WHERE p.Imei IN (?) AND p.FechaHora BETWEEN ? AND ? AND p.Velocidad >= ?
        ORDER BY p.FechaHora DESC, p.Id DESC`,
      [[...porImei.keys()], desde, hasta, velocidadMin],
    )) as Array<{ id: number | string; imei: string; fechaHora: unknown }>;

    const elegidas: Array<{ id: number; cand: (typeof porTramo)[number] }> = [];
    for (const k of claves) {
      const imei = String(k.imei ?? '').trim();
      const cand = ubicarCandidata(porImei.get(imei) ?? [], imei, k.fechaHora);
      if (cand) elegidas.push({ id: Number(k.id), cand });
    }
    return elegidas;
  }

  /** Pasada 2: datos completos de las posiciones elegidas, en el mismo orden. */
  private async armarPosicionesVelocidad(
    tramo: Array<{
      id: number;
      cand: InstalacionCandidataVehiculo & { tramo: TramoEnPeriodo };
    }>,
    total: number,
  ): Promise<{ total: number; posiciones: VelocidadItem[] }> {
    const manager = this.instalacionesRepo.manager;
    const datos = new Map<number, Record<string, unknown>>();
    for (let i = 0; i < tramo.length; i += LOTE_IDS_VELOCIDAD) {
      const ids = tramo.slice(i, i + LOTE_IDS_VELOCIDAD).map((e) => e.id);
      const filas = (await manager.query(
        `SELECT p.Id AS id, p.Lat AS lat, p.Lng AS lng, p.Estado AS estado, p.FechaHora AS fechaHora,
                p.Velocidad AS velocidad, p.Ignicion AS ignicion
           FROM Posiciones p WHERE p.Id IN (?)`,
        [ids],
      )) as Array<Record<string, unknown>>;
      for (const f of filas) datos.set(Number(f.id), f);
    }

    const posiciones: VelocidadItem[] = [];
    for (const { id, cand } of tramo) {
      const row = datos.get(id);
      if (!row) continue;
      posiciones.push({
        imei: imeiToString(cand.imei) ?? cand.imei,
        id,
        placas: cand.placas,
        economico: cand.economico,
        descripcion: cand.nombreProducto ?? cand.economico,
        lat: Number(row.lat),
        lng: Number(row.lng),
        estado: num(row.estado),
        ignicion: num(row.ignicion),
        velocidad: num(row.velocidad),
        fechaHora: formatFechaPosicion(row.fechaHora as string | Date | null | undefined),
        modelo: cand.modelo,
        numeroSerie: cand.numeroSerie,
        imagen: cand.imagen,
        idProducto: cand.idProducto,
        idTipoProducto: cand.idTipoProducto,
      });
    }
    return { total, posiciones };
  }
}

/** Agrupa posiciones (en orden DESC) por recorrido: instalación + IMEI. */
function agruparPorRecorrido<T extends { idInstalacion: number; imei: string | null }>(
  posiciones: readonly T[],
): Map<string, T[]> {
  const porRecorrido = new Map<string, T[]>();
  for (const p of posiciones) {
    const imei = imeiToString(p.imei) ?? p.imei ?? '';
    if (!imei) continue;
    const clave = `${p.idInstalacion}|${imei}`;
    const list = porRecorrido.get(clave);
    if (list) list.push(p);
    else porRecorrido.set(clave, [p]);
  }
  return porRecorrido;
}

/** Lotes de hasta `tamano` instalaciones; los equipos de una instalación van juntos. */
export function lotesPorInstalacion<T extends { idInstalacion: number }>(
  candidatos: readonly T[],
  tamano: number,
): T[][] {
  const porInstalacion = new Map<number, T[]>();
  for (const c of candidatos) {
    const l = porInstalacion.get(c.idInstalacion);
    if (l) l.push(c);
    else porInstalacion.set(c.idInstalacion, [c]);
  }
  const lotes: T[][] = [];
  let actual: T[] = [];
  let instalaciones = 0;
  for (const grupo of porInstalacion.values()) {
    if (instalaciones === tamano) {
      lotes.push(actual);
      actual = [];
      instalaciones = 0;
    }
    actual.push(...grupo);
    instalaciones++;
  }
  if (actual.length) lotes.push(actual);
  return lotes;
}
