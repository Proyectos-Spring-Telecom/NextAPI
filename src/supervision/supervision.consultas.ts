import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { fechaPared } from 'src/utils/datetime-mexico.util';
import { ETIQUETAS_ESTADO_POSICION } from 'src/incidentes/incidentes-alerta.util';
import { EnumRoles } from 'src/common/estatus.enum';
import { porOperador, type Respuesta } from './supervision.reglas';
import { ESTADOS_SUPERVISADOS, JOINS_ETIQUETA, SQL_ETIQUETA, SQL_PRIMERA_ACCION, TIPO_SERVICIO, nombreAlerta } from './supervision.sql';

/**
 * Consultas de supervisión de la operación (monitoreo y servicios de campo).
 * Solo leen la base de Next y devuelven datos: el bot de Telegram los da
 * formato (supervision.formato.ts) y la API /supervision/* los entrega como
 * JSON al front y al textAgent. Fechas en ISO 8601 con el offset real de
 * México (-06:00); estados como texto estable; duraciones en minutos.
 */

/** Periodo de consulta en hora de pared de México (Date cuya hora UTC es la hora local). */
export interface Periodo {
  desde: Date;
  hasta: Date;
  /** «turno de día en curso», «del 01/12 al 07/12»… */
  nombre: string;
}

/** Código estable de cada estado de alerta supervisado. */
export const CODIGO_ALERTA: Readonly<Record<number, string>> = {
  2: 'ALERTA_PRIMARIA',
  3: 'ALERTA_SECUNDARIA',
  8: 'FUERA_GEOCERCA',
  9: 'BATERIA_BAJA',
  10: 'FALTA_ENERGIA',
  11: 'ALERTA_MOVIMIENTO',
};

export const ESTATUS_ORDEN: Readonly<Record<string, { codigo: string; etiqueta: string }>> = {
  programada: { codigo: 'PROGRAMADA', etiqueta: 'Programada' },
  borrador: { codigo: 'EN_CURSO', etiqueta: 'En curso' },
  cerrada: { codigo: 'CERRADA', etiqueta: 'Cerrada' },
  no_cumplida: { codigo: 'NO_CUMPLIDA', etiqueta: 'No cumplida' },
  cancelada: { codigo: 'CANCELADA', etiqueta: 'Cancelada' },
};

/** Fecha de pared → ISO con offset de México (sin horario de verano desde 2022). */
export function iso(d: Date | string | null | undefined): string | null {
  if (d == null) return null;
  const f = new Date(d);
  return Number.isFinite(f.getTime()) ? `${fechaPared(f).replace(' ', 'T')}-06:00` : null;
}

const minutos = (a: Date | string | null | undefined, b: Date | string | null | undefined): number | null =>
  a == null || b == null ? null : Math.round(((new Date(b).getTime() - new Date(a).getTime()) / 60_000) * 10) / 10;

const nombreUsuario = (alias: string) => `NULLIF(CONCAT_WS(' ', ${alias}.Nombre, ${alias}.ApellidoPaterno), '')`;

export interface ResumenTurno {
  periodo: { desde: string | null; hasta: string | null; nombre: string };
  alertas: { recibidas: number; porTipo: Array<{ codigo: string; tipo: string; total: number }>; atendidas: number };
  operadores: Array<{ operador: string; atendidas: number; promedioMin: number }>;
  incidentes: { abiertos: number; cerrados: number; siguenAbiertos: number; detalle: IncidenteResumen[] };
  servicios: ResumenServicios;
  paros: { activados: number; quitados: number };
  unidadesSinReporte: number | null;
}

export interface IncidenteResumen {
  id: number;
  abierto: boolean;
  idInstalacion: number | null;
  unidad: string | null;
  idCliente: number | null;
  cliente: string | null;
  codigoAlerta: string | null;
  tipo: string | null;
  inicio: string | null;
  primeraAccion: string | null;
  respuestaMin: number | null;
  respondio: string | null;
  cierre: string | null;
  cerro: string | null;
  duracionMin: number | null;
  resultado: string | null;
  descripcion: string | null;
}

export interface IncidenteDetalle extends IncidenteResumen {
  bitacora: Array<{ fecha: string | null; medio: string | null; usuario: string | null; actividad: string }>;
}

export interface AlertaEpisodio {
  inicio: string | null;
  idInstalacion: number | null;
  unidad: string;
  imei: string;
  codigo: string;
  alerta: string;
  /** ENTERADO: botón «Enterado»; INCIDENTE: se abrió incidente; SIN_ATENDER: ninguno. */
  estatus: 'ENTERADO' | 'INCIDENTE' | 'SIN_ATENDER';
  atendidaPor: string | null;
  atendidaEn: string | null;
  respuestaMin: number | null;
  enteradoPor: string | null;
  enteradoEn: string | null;
  idIncidente: number | null;
}

export interface Servicio {
  id: number;
  folio: string | null;
  tipo: string;
  tipoEtiqueta: string;
  estatus: string;
  estatusEtiqueta: string;
  idCliente: number | null;
  cliente: string | null;
  idTecnico: number | null;
  tecnico: string | null;
  cita: string | null;
  inicio: string | null;
  cierre: string | null;
  enSitioMin: number | null;
  motivo: string | null;
  atrasado: boolean;
}

export interface ResumenServicios {
  programados: number;
  cerrados: number;
  noCumplidos: Servicio[];
  cancelados: number;
  enCurso: number;
  atrasados: Servicio[];
  porTecnico: Array<{ idTecnico: number | null; tecnico: string; cerrados: number; promedioEnSitioMin: number | null }>;
}

export interface UnidadSinReporte {
  idInstalacion: number;
  unidad: string;
  idCliente: number | null;
  cliente: string | null;
  ultimoReporte: string | null;
}

export interface Paro {
  fecha: string | null;
  accion: 'ACTIVAR' | 'QUITAR';
  idInstalacion: number;
  unidad: string;
  usuario: string | null;
  motivo: string | null;
  enMovimiento: boolean;
  estatus: string;
  confirmado: string | null;
}

export interface UnidadEncontrada {
  idInstalacion: number;
  unidad: string;
  imei: string;
  idCliente: number | null;
  cliente: string | null;
}

export interface UnidadDetalle extends UnidadEncontrada {
  ultimoReporte: string | null;
  ultimoEstado: string | null;
  sinReporte: boolean;
  alertas: AlertaEpisodio[];
  incidentes: Array<{ id: number; abierto: boolean; inicio: string | null; cierre: string | null }>;
  paros: Paro[];
}

export interface MiembroEquipo {
  idUsuario: number;
  nombre: string;
  rol: string;
  ultimoAcceso: string | null;
  /** Solo en `apoyo`: acciones de monitoreo en los últimos 7 días («Enterado», bitácora de incidentes, paros). */
  acciones?: number;
}

@Injectable()
export class SupervisionConsultas {
  constructor(private readonly ds: DataSource) {}

  /** Todo lo del reporte de turno, como datos. */
  async resumen(p: Periodo): Promise<ResumenTurno> {
    const d = fechaPared(p.desde);
    const a = fechaPared(p.hasta);
    const recibidas = (await this.ds.query(
      `SELECT Estado AS estado, COUNT(*) AS n FROM (
         SELECT Estado, LAG(Estado) OVER (PARTITION BY Imei ORDER BY FechaHora, Id) AS previo
           FROM Posiciones WHERE FechaHora >= ? AND FechaHora < ?) t
        WHERE Estado IN (${ESTADOS_SUPERVISADOS.join(',')}) AND (previo IS NULL OR previo <> Estado)
        GROUP BY Estado`,
      [d, a],
    )) as Array<{ estado: number; n: number }>;
    const respuestas = await this.respuestas(p);
    const [inc] = (await this.ds.query(
      `SELECT SUM(FechaInicio >= ? AND FechaInicio < ?) AS abiertos,
              SUM(Estatus = 0 AND FechaCierre >= ? AND FechaCierre < ?) AS cerrados,
              SUM(Estatus = 1) AS siguenAbiertos
         FROM Incidentes`,
      [d, a, d, a],
    )) as Array<{ abiertos: number | null; cerrados: number | null; siguenAbiertos: number | null }>;
    const paros = (await this.ds
      .query(`SELECT Accion AS accion, COUNT(*) AS n FROM ParoMotorSolicitudes WHERE FechaCreacion >= ? AND FechaCreacion < ? GROUP BY Accion`, [d, a])
      .catch(() => [])) as Array<{ accion: string; n: number }>;
    const [sinRep] = (await this.ds.query('SELECT COUNT(*) AS n FROM SinReporteEpisodios WHERE Abierto = 1').catch(() => [{ n: null }])) as Array<{
      n: number | null;
    }>;
    const porTipo = recibidas
      .map((r) => ({
        codigo: CODIGO_ALERTA[Number(r.estado)] ?? `ESTADO_${r.estado}`,
        tipo: ETIQUETAS_ESTADO_POSICION[Number(r.estado)] ?? `Estado ${r.estado}`,
        total: Number(r.n),
      }))
      .sort((x, y) => y.total - x.total);
    return {
      periodo: { desde: iso(p.desde), hasta: iso(p.hasta), nombre: p.nombre },
      alertas: { recibidas: porTipo.reduce((s, r) => s + r.total, 0), porTipo, atendidas: respuestas.length },
      operadores: porOperador(respuestas).map((o) => ({ ...o, promedioMin: Math.round(o.promedioMin * 10) / 10 })),
      incidentes: {
        abiertos: Number(inc?.abiertos ?? 0),
        cerrados: Number(inc?.cerrados ?? 0),
        siguenAbiertos: Number(inc?.siguenAbiertos ?? 0),
        detalle: await this.incidentes(p),
      },
      servicios: await this.resumenServicios(p),
      paros: {
        activados: Number(paros.find((x) => x.accion === 'activar')?.n ?? 0),
        quitados: Number(paros.filter((x) => x.accion !== 'activar').reduce((s, x) => s + Number(x.n), 0)),
      },
      unidadesSinReporte: sinRep?.n != null ? Number(sinRep.n) : null,
    };
  }

  /**
   * Atenciones del periodo con su tiempo de respuesta: «Enterado» (desde el
   * inicio del episodio) y cierre de incidente (desde que se abrió hasta la
   * primera acción de un operador, o el cierre).
   */
  async respuestas(p: Periodo, operador?: string): Promise<Respuesta[]> {
    const d = fechaPared(p.desde);
    const a = fechaPared(p.hasta);
    const filtro = operador ? `AND CONCAT_WS(' ', u.Nombre, u.ApellidoPaterno) LIKE ?` : '';
    const like = operador ? [`%${operador}%`] : [];
    const enterados = (await this.ds
      .query(
        `SELECT ${nombreUsuario('u')} AS operador, TIMESTAMPDIFF(SECOND, p.FechaHora, r.Fecha) / 60 AS minutos
           FROM AlertasRevisadas r
           JOIN Posiciones p ON p.Id = r.IdPosicionInicio
           LEFT JOIN Usuarios u ON u.Id = r.IdUsuario
          WHERE r.Fecha >= ? AND r.Fecha < ? ${filtro}`,
        [d, a, ...like],
      )
      .catch(() => [])) as Array<{ operador: string | null; minutos: number }>;
    const incidentes = (await this.ds
      .query(
        `SELECT ${nombreUsuario('u')} AS operador,
                TIMESTAMPDIFF(SECOND, i.FechaInicio, COALESCE(s.FechaHora, i.FechaCierre)) / 60 AS minutos
           FROM Incidentes i
           LEFT JOIN SeguimientoIncidentes s ON s.Id = (${SQL_PRIMERA_ACCION})
           LEFT JOIN Usuarios u ON u.Id = s.IdUsuario
          WHERE i.Estatus = 0 AND i.FechaCierre >= ? AND i.FechaCierre < ?
            AND JSON_EXTRACT(i.DatosOrigen, '$.alerta') IS NULL ${filtro}`,
        [d, a, ...like],
      )
      .catch(() => [])) as Array<{ operador: string | null; minutos: number }>;
    return [...enterados, ...incidentes].map((r) => ({ operador: r.operador, minutos: Number(r.minutos) }));
  }

  /** Incidentes abiertos o cerrados en el periodo. */
  async incidentes(p: Periodo): Promise<IncidenteResumen[]> {
    return this.incidentesDonde(
      '(i.FechaInicio >= ? AND i.FechaInicio < ?) OR (i.FechaCierre >= ? AND i.FechaCierre < ?)',
      [fechaPared(p.desde), fechaPared(p.hasta), fechaPared(p.desde), fechaPared(p.hasta)],
    );
  }

  /** Un incidente con su bitácora completa, o null si no existe. */
  async incidente(id: number): Promise<IncidenteDetalle | null> {
    const [i] = await this.incidentesDonde('i.Id = ?', [id]);
    if (!i) return null;
    const bitacora = (await this.ds.query(
      `SELECT s.FechaHora AS f, s.Medio AS medio, s.Actividad AS actividad, ${nombreUsuario('u')} AS usuario
         FROM SeguimientoIncidentes s LEFT JOIN Usuarios u ON u.Id = s.IdUsuario
        WHERE s.IdIncidente = ? AND s.Estatus = 1 ORDER BY s.FechaHora, s.Id`,
      [id],
    )) as Array<{ f: Date; medio: string | null; actividad: string; usuario: string | null }>;
    return { ...i, bitacora: bitacora.map((b) => ({ fecha: iso(b.f), medio: b.medio, usuario: b.usuario, actividad: String(b.actividad) })) };
  }

  private async incidentesDonde(where: string, params: unknown[]): Promise<IncidenteResumen[]> {
    const filas = (await this.ds.query(
      `SELECT i.Id AS id, i.FechaInicio AS inicio, i.FechaCierre AS cierre, i.Estatus AS estatus,
              i.Descripcion AS descripcion, i.IdCliente AS idCliente, c.Nombre AS cliente,
              CAST(JSON_EXTRACT(i.DatosOrigen, '$.estado') AS SIGNED) AS estado,
              JSON_UNQUOTE(JSON_EXTRACT(i.DatosOrigen, '$.imei')) AS imei,
              s1.FechaHora AS primera, ${nombreUsuario('u1')} AS respondio, ${nombreUsuario('uc')} AS cerro,
              (SELECT sr.Actividad FROM SeguimientoIncidentes sr
                WHERE sr.IdIncidente = i.Id AND sr.Medio = 'Resultado final' ORDER BY sr.Id DESC LIMIT 1) AS resultado
         FROM Incidentes i
         LEFT JOIN Clientes c ON c.Id = i.IdCliente
         LEFT JOIN SeguimientoIncidentes s1 ON s1.Id = (${SQL_PRIMERA_ACCION})
         LEFT JOIN Usuarios u1 ON u1.Id = s1.IdUsuario
         LEFT JOIN SeguimientoIncidentes sc ON sc.Id = (SELECT MAX(s3.Id) FROM SeguimientoIncidentes s3
                                                         WHERE s3.IdIncidente = i.Id AND s3.Medio = 'Cierre')
         LEFT JOIN Usuarios uc ON uc.Id = sc.IdUsuario
        WHERE ${where}
        ORDER BY i.Id`,
      params,
    )) as Array<{
      id: number; inicio: Date; cierre: Date | null; estatus: number; descripcion: string | null; idCliente: number | null; cliente: string | null;
      estado: number | null; imei: string | null; primera: Date | null; respondio: string | null; cerro: string | null; resultado: string | null;
    }>;
    const unidades = await this.unidadesPorImei([...new Set(filas.map((f) => f.imei).filter((x): x is string => !!x))]);
    return filas.map((f) => {
      const u = f.imei ? unidades.get(f.imei) : undefined;
      const estado = f.estado != null ? Number(f.estado) : null;
      return {
        id: Number(f.id),
        abierto: Number(f.estatus) === 1,
        idInstalacion: u?.idInstalacion ?? null,
        unidad: u?.unidad ?? null,
        idCliente: f.idCliente != null ? Number(f.idCliente) : null,
        cliente: f.cliente,
        codigoAlerta: estado != null ? (CODIGO_ALERTA[estado] ?? null) : null,
        tipo: estado != null ? (ETIQUETAS_ESTADO_POSICION[estado] ?? null) : null,
        inicio: iso(f.inicio),
        primeraAccion: iso(f.primera),
        respuestaMin: minutos(f.inicio, f.primera),
        respondio: f.respondio,
        cierre: iso(f.cierre),
        cerro: f.cerro,
        duracionMin: minutos(f.inicio, f.cierre),
        resultado: f.resultado,
        descripcion: f.descripcion,
      };
    });
  }

  /**
   * Inicio de cada episodio de alerta del periodo y cómo se atendió: con
   * «Enterado» o con un incidente abierto desde esa alerta (primera acción de
   * un operador).
   */
  async alertas(p: Periodo, imei?: string): Promise<AlertaEpisodio[]> {
    const filtro = imei ? 'AND Imei = ?' : '';
    const filas = (await this.ds.query(
      `SELECT t.Id AS id, CAST(t.Imei AS CHAR) AS imei, t.Estado AS estado, t.IdEvento AS idEvento, t.FechaHora AS f,
              r.Fecha AS enterado, ${nombreUsuario('u')} AS operador,
              i.Id AS idIncidente, i.FechaInicio AS incInicio, s1.FechaHora AS incAccion, ${nombreUsuario('u1')} AS incOperador
         FROM (SELECT Id, Imei, Estado, IdEvento, FechaHora,
                      LAG(Estado) OVER (PARTITION BY Imei ORDER BY FechaHora, Id) AS previo
                 FROM Posiciones WHERE FechaHora >= ? AND FechaHora < ? ${filtro}) t
         LEFT JOIN AlertasRevisadas r ON r.IdPosicionInicio = t.Id
         LEFT JOIN Usuarios u ON u.Id = r.IdUsuario
         LEFT JOIN Incidentes i ON i.Id = (SELECT MIN(i2.Id) FROM Incidentes i2 WHERE i2.IdPosicionOrigen = t.Id)
         LEFT JOIN SeguimientoIncidentes s1 ON s1.Id = (${SQL_PRIMERA_ACCION})
         LEFT JOIN Usuarios u1 ON u1.Id = s1.IdUsuario
        WHERE t.Estado IN (${ESTADOS_SUPERVISADOS.join(',')}) AND (t.previo IS NULL OR t.previo <> t.Estado)
        ORDER BY t.FechaHora`,
      [fechaPared(p.desde), fechaPared(p.hasta), ...(imei ? [imei] : [])],
    )) as Array<{
      id: number; imei: string; estado: number; idEvento: number | null; f: Date; enterado: Date | null; operador: string | null;
      idIncidente: number | null; incInicio: Date | null; incAccion: Date | null; incOperador: string | null;
    }>;
    const unidades = await this.unidadesPorImei([...new Set(filas.map((f) => String(f.imei)))]);
    return filas.map((f) => {
      const u = unidades.get(String(f.imei));
      // La atención que llegó primero: «Enterado» o la primera acción del incidente.
      const porIncidente = f.idIncidente != null ? (f.incAccion ?? f.incInicio) : null;
      const usaEnterado = f.enterado != null && (porIncidente == null || new Date(f.enterado) <= new Date(porIncidente));
      const estatus: AlertaEpisodio['estatus'] = usaEnterado ? 'ENTERADO' : porIncidente ? 'INCIDENTE' : 'SIN_ATENDER';
      const en = usaEnterado ? f.enterado : porIncidente;
      return {
        inicio: iso(f.f),
        idInstalacion: u?.idInstalacion ?? null,
        unidad: u?.unidad ?? String(f.imei),
        imei: String(f.imei),
        codigo: CODIGO_ALERTA[Number(f.estado)] ?? `ESTADO_${f.estado}`,
        alerta: nombreAlerta(Number(f.estado), f.idEvento != null ? Number(f.idEvento) : null),
        estatus,
        atendidaPor: usaEnterado ? f.operador : estatus === 'INCIDENTE' ? f.incOperador : null,
        atendidaEn: iso(en),
        respuestaMin: en ? minutos(f.f, en) : null,
        enteradoPor: f.enterado ? f.operador : null,
        enteradoEn: iso(f.enterado),
        idIncidente: f.idIncidente != null ? Number(f.idIncidente) : null,
      };
    });
  }

  /** Órdenes de servicio con actividad en el periodo (cita, inicio, cierre o resultado). */
  async servicios(p: Periodo, filtro: { tecnico?: string; idTecnico?: number } = {}): Promise<Servicio[]> {
    const d = fechaPared(p.desde);
    const a = fechaPared(p.hasta);
    const extra: string[] = [];
    const params: unknown[] = [d, a, d, a, d, a, d, a, a];
    if (filtro.tecnico) {
      extra.push(`CONCAT_WS(' ', u.Nombre, u.ApellidoPaterno) LIKE ?`);
      params.push(`%${filtro.tecnico}%`);
    }
    if (filtro.idTecnico) {
      extra.push('o.IdTecnico = ?');
      params.push(filtro.idTecnico);
    }
    const filas = (await this.ds.query(
      `SELECT o.Id AS id, o.Folio AS folio, o.TipoServicio AS tipo, o.Estatus AS estatus, o.Cita AS cita,
              o.FechaInicio AS inicio, o.FechaCierre AS cierre, o.IdCliente AS idCliente, c.Nombre AS cliente,
              m.Nombre AS motivo, o.IdTecnico AS idTecnico, ${nombreUsuario('u')} AS tecnico
         FROM OrdenesServicio o
         LEFT JOIN Clientes c ON c.Id = o.IdCliente
         LEFT JOIN Usuarios u ON u.Id = o.IdTecnico
         LEFT JOIN CatMotivosOrdenServicio m ON m.Clave = o.ClaveMotivo
        WHERE ((o.Cita >= ? AND o.Cita < ?)
           OR (o.FechaInicio >= ? AND o.FechaInicio < ?)
           OR (o.FechaCierre >= ? AND o.FechaCierre < ?)
           OR (o.Estatus IN ('no_cumplida','cancelada') AND o.FechaActualizacion >= ? AND o.FechaActualizacion < ?)
           OR (o.Estatus = 'programada' AND o.Cita < ?))
          ${extra.map((x) => `AND ${x}`).join(' ')}
        ORDER BY COALESCE(o.Cita, o.FechaInicio, o.FechaCreacion), o.Id`,
      params,
    )) as Array<{
      id: number; folio: string | null; tipo: string; estatus: string; cita: Date | null; inicio: Date | null; cierre: Date | null;
      idCliente: number | null; cliente: string | null; motivo: string | null; idTecnico: number | null; tecnico: string | null;
    }>;
    return filas.map((f) => ({
      id: Number(f.id),
      folio: f.folio,
      tipo: f.tipo,
      tipoEtiqueta: TIPO_SERVICIO[f.tipo] ?? f.tipo,
      estatus: ESTATUS_ORDEN[f.estatus]?.codigo ?? f.estatus.toUpperCase(),
      estatusEtiqueta: ESTATUS_ORDEN[f.estatus]?.etiqueta ?? f.estatus,
      idCliente: f.idCliente != null ? Number(f.idCliente) : null,
      cliente: f.cliente,
      idTecnico: f.idTecnico != null ? Number(f.idTecnico) : null,
      tecnico: f.tecnico,
      cita: iso(f.cita),
      inicio: iso(f.inicio),
      cierre: iso(f.cierre),
      enSitioMin: minutos(f.inicio, f.cierre),
      motivo: f.motivo,
      atrasado: f.estatus === 'programada' && f.cita != null && new Date(f.cita).getTime() < p.hasta.getTime(),
    }));
  }

  /** Conteos de servicios de campo del periodo para el reporte de turno. */
  async resumenServicios(p: Periodo): Promise<ResumenServicios> {
    const todos = await this.servicios(p);
    const desde = iso(p.desde) ?? '';
    const hasta = iso(p.hasta) ?? '';
    const enRango = (x: string | null) => x != null && x >= desde && x < hasta;
    const cerrados = todos.filter((s) => s.estatus === 'CERRADA' && enRango(s.cierre));
    const porTec = new Map<string, { idTecnico: number | null; n: number; suma: number; conTiempo: number }>();
    for (const s of cerrados) {
      const k = s.tecnico ?? 'Sin técnico';
      const t = porTec.get(k) ?? { idTecnico: s.idTecnico, n: 0, suma: 0, conTiempo: 0 };
      t.n += 1;
      if (s.enSitioMin != null) {
        t.suma += s.enSitioMin;
        t.conTiempo += 1;
      }
      porTec.set(k, t);
    }
    return {
      programados: todos.filter((s) => enRango(s.cita)).length,
      cerrados: cerrados.length,
      noCumplidos: todos.filter((s) => s.estatus === 'NO_CUMPLIDA'),
      cancelados: todos.filter((s) => s.estatus === 'CANCELADA').length,
      enCurso: todos.filter((s) => s.estatus === 'EN_CURSO').length,
      atrasados: todos.filter((s) => s.atrasado),
      porTecnico: [...porTec.entries()]
        .map(([tecnico, t]) => ({ idTecnico: t.idTecnico, tecnico, cerrados: t.n, promedioEnSitioMin: t.conTiempo ? Math.round((t.suma / t.conTiempo) * 10) / 10 : null }))
        .sort((x, y) => y.cerrados - x.cerrados),
    };
  }

  /** Unidades sin reporte ahora, de la más antigua a la más reciente. */
  async sinReporte(): Promise<UnidadSinReporte[]> {
    const filas = (await this.ds.query(
      `SELECT e.IdInstalacion AS idInstalacion, e.UltimaFechaHora AS ultima, e.IdCliente AS idCliente, c.Nombre AS cliente, ${SQL_ETIQUETA} AS label
         FROM SinReporteEpisodios e
         JOIN Instalaciones i ON i.Id = e.IdInstalacion
         JOIN Productos p ON p.Id = i.IdProducto
         JOIN Dispositivos d ON d.Id = i.IdDispositivo
         LEFT JOIN Clientes c ON c.Id = e.IdCliente
         ${JOINS_ETIQUETA}
        WHERE e.Abierto = 1
        ORDER BY e.UltimaFechaHora`,
    )) as Array<{ idInstalacion: number; ultima: Date | null; idCliente: number | null; cliente: string | null; label: string | null }>;
    return filas.map((f) => ({
      idInstalacion: Number(f.idInstalacion),
      unidad: f.label ?? `Instalación ${f.idInstalacion}`,
      idCliente: f.idCliente != null ? Number(f.idCliente) : null,
      cliente: f.cliente,
      ultimoReporte: iso(f.ultima),
    }));
  }

  /** Paros del periodo: quién, motivo y cómo terminó. */
  async paros(p: Periodo, idInstalacion?: number): Promise<Paro[]> {
    const filas = (await this.ds.query(
      `SELECT s.IdInstalacion AS idInstalacion, s.Accion AS accion, s.Motivo AS motivo, s.FechaCreacion AS f, s.EnMovimiento AS mov,
              ${nombreUsuario('u')} AS usuario, cd.Estatus AS estatus, cd.FechaConfirmado AS confirmado
         FROM ParoMotorSolicitudes s
         LEFT JOIN Usuarios u ON u.Id = s.IdUsuario
         LEFT JOIN ComandosDispositivo cd ON cd.Id = s.IdComando
        WHERE s.FechaCreacion >= ? AND s.FechaCreacion < ? ${idInstalacion ? 'AND s.IdInstalacion = ?' : ''}
        ORDER BY s.FechaCreacion`,
      [fechaPared(p.desde), fechaPared(p.hasta), ...(idInstalacion ? [idInstalacion] : [])],
    )) as Array<{ idInstalacion: number; accion: string; motivo: string | null; f: Date; mov: number | null; usuario: string | null; estatus: string | null; confirmado: Date | null }>;
    const etiquetas = await this.etiquetasInstalacion([...new Set(filas.map((f) => Number(f.idInstalacion)))]);
    return filas.map((f) => ({
      fecha: iso(f.f),
      accion: f.accion === 'activar' ? 'ACTIVAR' : 'QUITAR',
      idInstalacion: Number(f.idInstalacion),
      unidad: etiquetas.get(Number(f.idInstalacion)) ?? `Instalación ${f.idInstalacion}`,
      usuario: f.usuario,
      motivo: f.motivo,
      enMovimiento: Number(f.mov) === 1,
      estatus: (f.estatus ?? 'SIN_ESTATUS').toUpperCase(),
      confirmado: iso(f.confirmado),
    }));
  }

  /** Unidades activas cuyo nombre, placa, eco o IMEI coincide (máx. 20). */
  async buscarUnidades(texto: string): Promise<UnidadEncontrada[]> {
    const like = `%${texto}%`;
    const filas = (await this.ds.query(
      `SELECT i.Id AS idInstalacion, CAST(d.Imei AS CHAR) AS imei, ${SQL_ETIQUETA} AS label, i.IdCliente AS idCliente, c.Nombre AS cliente
         FROM Instalaciones i
         JOIN Productos p ON p.Id = i.IdProducto
         JOIN Dispositivos d ON d.Id = i.IdDispositivo
         LEFT JOIN Clientes c ON c.Id = i.IdCliente
         ${JOINS_ETIQUETA}
        WHERE i.Estatus = 1
          AND (v.NumeroEconomico LIKE ? OR v.Placa LIKE ? OR per.Nombre LIKE ? OR d.Eco LIKE ? OR a.Nombre LIKE ? OR CAST(d.Imei AS CHAR) = ?)
        ORDER BY i.Id
        LIMIT 20`,
      [like, like, like, like, like, texto],
    )) as Array<{ idInstalacion: number; imei: string; label: string | null; idCliente: number | null; cliente: string | null }>;
    return filas.map((f) => ({
      idInstalacion: Number(f.idInstalacion),
      unidad: f.label ?? String(f.imei),
      imei: String(f.imei),
      idCliente: f.idCliente != null ? Number(f.idCliente) : null,
      cliente: f.cliente,
    }));
  }

  /** Lo que le pasó a una unidad en el periodo. null si la instalación no existe. */
  async unidad(idInstalacion: number, p: Periodo): Promise<UnidadDetalle | null> {
    const [u] = (await this.ds.query(
      `SELECT i.Id AS idInstalacion, CAST(d.Imei AS CHAR) AS imei, ${SQL_ETIQUETA} AS label, i.IdCliente AS idCliente, c.Nombre AS cliente
         FROM Instalaciones i
         JOIN Productos p ON p.Id = i.IdProducto
         JOIN Dispositivos d ON d.Id = i.IdDispositivo
         LEFT JOIN Clientes c ON c.Id = i.IdCliente
         ${JOINS_ETIQUETA}
        WHERE i.Id = ?`,
      [idInstalacion],
    )) as Array<{ idInstalacion: number; imei: string; label: string | null; idCliente: number | null; cliente: string | null }>;
    if (!u) return null;
    const imei = String(u.imei);
    const d = fechaPared(p.desde);
    const a = fechaPared(p.hasta);
    const [ultima] = (await this.ds.query('SELECT FechaHora AS f, Estado AS estado FROM UltimaPosicion WHERE Imei = ?', [imei]).catch(() => [])) as Array<{
      f: Date;
      estado: number;
    }>;
    const incidentes = (await this.ds.query(
      `SELECT Id AS id, FechaInicio AS inicio, FechaCierre AS cierre, Estatus AS estatus FROM Incidentes
        WHERE JSON_UNQUOTE(JSON_EXTRACT(DatosOrigen, '$.imei')) = ?
          AND ((FechaInicio >= ? AND FechaInicio < ?) OR (FechaCierre >= ? AND FechaCierre < ?) OR Estatus = 1)
        ORDER BY Id`,
      [imei, d, a, d, a],
    )) as Array<{ id: number; inicio: Date; cierre: Date | null; estatus: number }>;
    const [sinRep] = (await this.ds
      .query('SELECT 1 AS x FROM SinReporteEpisodios WHERE IdInstalacion = ? AND Abierto = 1 LIMIT 1', [idInstalacion])
      .catch(() => [])) as Array<{ x: number }>;
    return {
      idInstalacion: Number(u.idInstalacion),
      unidad: u.label ?? imei,
      imei,
      idCliente: u.idCliente != null ? Number(u.idCliente) : null,
      cliente: u.cliente,
      ultimoReporte: iso(ultima?.f),
      ultimoEstado: ultima ? (ETIQUETAS_ESTADO_POSICION[Number(ultima.estado)] ?? `Estado ${ultima.estado}`) : null,
      sinReporte: !!sinRep,
      alertas: await this.alertas(p, imei),
      incidentes: incidentes.map((x) => ({ id: Number(x.id), abierto: Number(x.estatus) === 1, inicio: iso(x.inicio), cierre: iso(x.cierre) })),
      paros: await this.paros(p, idInstalacion),
    };
  }

  /**
   * Equipo operativo activo: monitoreo (jefe y monitoristas), técnicos de
   * campo (instaladores) y `apoyo`: usuarios de Spring con otro rol (SA, DEV,
   * ADMIN) que atendieron monitoreo en los últimos 7 días, sin cambiarles el
   * rol. Catálogo de nombres para el bot y el agente.
   */
  async equipo(): Promise<{ monitoreo: MiembroEquipo[]; tecnicos: MiembroEquipo[]; apoyo: MiembroEquipo[] }> {
    const filas = (await this.ds.query(
      `SELECT u.Id AS id, ${nombreUsuario('u')} AS nombre, u.UserName AS usuario, u.IdRol AS idRol, r.Nombre AS rol, u.UltimoLogin AS ultimo
         FROM Usuarios u LEFT JOIN Roles r ON r.Id = u.IdRol
        WHERE u.Estatus = 1 AND u.IdRol IN (${EnumRoles.JEFE_MONITOREO}, ${EnumRoles.MONITOREO}, ${EnumRoles.TECNICO})
        ORDER BY u.IdRol, u.Nombre, u.ApellidoPaterno`,
    )) as Array<{ id: number; nombre: string | null; usuario: string; idRol: number; rol: string | null; ultimo: Date | null }>;
    const m = (f: (typeof filas)[number]): MiembroEquipo => ({
      idUsuario: Number(f.id),
      nombre: f.nombre ?? f.usuario,
      rol: f.rol ?? `Rol ${f.idRol}`,
      ultimoAcceso: iso(f.ultimo),
    });
    const apoyo = (await this.ds
      .query(
        `SELECT u.Id AS id, ${nombreUsuario('u')} AS nombre, u.UserName AS usuario, u.IdRol AS idRol, r.Nombre AS rol, u.UltimoLogin AS ultimo,
                SUM(a.n) AS acciones
           FROM (SELECT IdUsuario AS idUsuario, COUNT(*) AS n FROM AlertasRevisadas WHERE Fecha >= NOW() - INTERVAL 7 DAY GROUP BY IdUsuario
                 UNION ALL
                 SELECT IdUsuario, COUNT(*) FROM SeguimientoIncidentes
                  WHERE FechaHora >= NOW() - INTERVAL 7 DAY AND IdUsuario IS NOT NULL AND COALESCE(Medio, '') <> 'Alerta automática' GROUP BY IdUsuario
                 UNION ALL
                 SELECT IdUsuario, COUNT(*) FROM ParoMotorSolicitudes WHERE FechaCreacion >= NOW() - INTERVAL 7 DAY GROUP BY IdUsuario) a
           JOIN Usuarios u ON u.Id = a.idUsuario
           LEFT JOIN Roles r ON r.Id = u.IdRol
          WHERE u.Estatus = 1 AND u.IdRol IN (${EnumRoles.SA}, ${EnumRoles.DEV}, ${EnumRoles.ADMIN})
          GROUP BY u.Id, u.Nombre, u.ApellidoPaterno, u.UserName, u.IdRol, r.Nombre, u.UltimoLogin
          ORDER BY acciones DESC`,
      )
      .catch(() => [])) as Array<(typeof filas)[number] & { acciones: number }>;
    return {
      monitoreo: filas.filter((f) => Number(f.idRol) !== EnumRoles.TECNICO).map(m),
      tecnicos: filas.filter((f) => Number(f.idRol) === EnumRoles.TECNICO).map(m),
      apoyo: apoyo.map((f) => ({ ...m(f), acciones: Number(f.acciones) })),
    };
  }

  // ---------- Nombres ----------

  async etiquetaPorImei(imei: string): Promise<string | null> {
    return (await this.unidadesPorImei([imei])).get(imei)?.unidad ?? null;
  }

  async etiquetaInstalacion(idInstalacion: number): Promise<string> {
    return (await this.etiquetasInstalacion([idInstalacion])).get(idInstalacion) ?? `Instalación ${idInstalacion}`;
  }

  async nombreUsuario(id: number | null): Promise<string | null> {
    if (!id) return null;
    const [u] = (await this.ds.query(`SELECT ${nombreUsuario('u')} AS n FROM Usuarios u WHERE u.Id = ?`, [id])) as Array<{ n: string | null }>;
    return u?.n ?? null;
  }

  private async unidadesPorImei(imeis: string[]): Promise<Map<string, { idInstalacion: number; unidad: string }>> {
    if (!imeis.length) return new Map();
    const filas = (await this.ds.query(
      `SELECT CAST(d.Imei AS CHAR) AS imei, i.Id AS idInstalacion, ${SQL_ETIQUETA} AS label FROM Instalaciones i JOIN Productos p ON p.Id = i.IdProducto
         JOIN Dispositivos d ON d.Id = i.IdDispositivo ${JOINS_ETIQUETA}
        WHERE i.Estatus = 1 AND CAST(d.Imei AS CHAR) IN (${imeis.map(() => '?').join(',')})
        ORDER BY i.Id`,
      imeis,
    )) as Array<{ imei: string; idInstalacion: number; label: string | null }>;
    return new Map(filas.filter((f) => f.label).map((f) => [String(f.imei), { idInstalacion: Number(f.idInstalacion), unidad: String(f.label) }]));
  }

  private async etiquetasInstalacion(ids: number[]): Promise<Map<number, string>> {
    if (!ids.length) return new Map();
    const filas = (await this.ds.query(
      `SELECT i.Id AS id, ${SQL_ETIQUETA} AS label FROM Instalaciones i JOIN Productos p ON p.Id = i.IdProducto
         JOIN Dispositivos d ON d.Id = i.IdDispositivo ${JOINS_ETIQUETA} WHERE i.Id IN (${ids.map(() => '?').join(',')})`,
      ids,
    )) as Array<{ id: number; label: string | null }>;
    return new Map(filas.filter((f) => f.label).map((f) => [Number(f.id), String(f.label)]));
  }
}
