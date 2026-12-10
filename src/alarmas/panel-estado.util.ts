import { fechaParedComoDate } from 'src/utils/datetime-mexico.util';
import { etiquetaTipoEvento } from './sia/sia-codes.map';
import { evaluarHorario, parsearHorario } from './panel-horario.util';

/**
 * Estado del panel derivado de sus eventos (sin columnas nuevas): armado,
 * en alarma y nombre de zona. Lo usan `/alarmas/paneles*` y el ítem de
 * inmueble de `/monitoreo/list` (NextApp, 6/12/2026).
 */

/** Separador de los campos que arma la subconsulta (no aparece en nombres de detector). */
const SEP = '\x1f';

/** Códigos que cambian el armado. */
export const CODIGOS_ARMADO = ['OP', 'CL', 'NL'] as const;
/** Alarmas (severidad 3) y lo que las termina: desarmado, restauración de pánico, alarma silenciada (y el cierre del incidente en la Consola). */
export const CODIGOS_ALARMA = ['BA', 'PA', 'PH'] as const;
const CODIGOS_FIN_ALARMA = ['OP', 'PR', 'BC'] as const;
/** Una alarma que nadie desarmó deja de contar como «en alarma» después de esto. */
export const ALARMA_VIGENTE_H = 24;

/** Pruebas y modo instalador: el cliente (roles 6, 7 y 9) no los ve en su historial. */
export const CODIGOS_OCULTOS_CLIENTE = ['RP', 'RR', 'TX', 'RX', 'LB'] as const;

const lista = (c: readonly string[]) => c.map((x) => `'${x}'`).join(',');

/** Subconsulta: último evento de armado (código, hora de pared, código de usuario y su nombre en Next). */
export function sqlArmadoPanel(colIdPanel: string): string {
  return `(SELECT CONCAT_WS(CHAR(31), ea.CodigoSia, DATE_FORMAT(ea.RecibidoEn, '%Y-%m-%d %H:%i:%s'), IFNULL(ea.CodigoUsuario, ''),
                    IFNULL((SELECT pu.Nombre FROM PanelUsuariosCodigo pu WHERE pu.IdPanel = ea.IdPanel AND pu.Codigo = ea.CodigoUsuario AND pu.Estatus = 1), ''))
             FROM EventoAlarma ea
            WHERE ea.IdPanel = ${colIdPanel} AND ea.Estatus = 1 AND ea.CodigoSia IN (${lista(CODIGOS_ARMADO)})
            ORDER BY ea.RecibidoEn DESC LIMIT 1)`;
}

/**
 * Subconsulta: último evento de alarma o de fin de alarma (código, hora, zona, detector,
 * tipo y si monitoreo ya la atendió). Atendida = algún incidente de este panel se cerró
 * en la Consola después de ese evento (los botones de pánico no mandan restauración;
 * 8/12/2026, Israel).
 */
export function sqlAlarmaPanel(colIdPanel: string): string {
  return `(SELECT CONCAT_WS(CHAR(31), ea.CodigoSia, DATE_FORMAT(ea.RecibidoEn, '%Y-%m-%d %H:%i:%s'), IFNULL(ea.Zona, ''), IFNULL(ea.NombreDispositivo, ''), ea.TipoEvento,
                    IF(EXISTS (SELECT 1 FROM Incidentes i JOIN EventoAlarma e2 ON e2.Id = i.IdEventoAlarma
                                WHERE e2.IdPanel = ea.IdPanel
                                  AND e2.RecibidoEn >= ea.RecibidoEn - INTERVAL ${ALARMA_VIGENTE_H} HOUR
                                  AND i.FechaCierre IS NOT NULL AND i.FechaCierre >= ea.RecibidoEn), '1', '0'),
                    IFNULL((SELECT pz.Nombre FROM PanelZonas pz WHERE pz.IdPanel = ea.IdPanel AND pz.Zona = ea.Zona AND pz.Estatus = 1), ''))
             FROM EventoAlarma ea
            WHERE ea.IdPanel = ${colIdPanel} AND ea.Estatus = 1
              AND ea.CodigoSia IN (${lista([...CODIGOS_ALARMA, ...CODIGOS_FIN_ALARMA])})
            ORDER BY ea.RecibidoEn DESC LIMIT 1)`;
}

/**
 * Nombre de la zona: el que le pusieron en Next (PanelZonas), el que manda el
 * panel (nombre del detector) o «Zona N».
 */
export function nombreZona(zona: unknown, nombreDispositivo: unknown, nombreNext?: unknown): string | null {
  const next = typeof nombreNext === 'string' ? nombreNext.trim() : '';
  if (next) return next;
  const nombre = typeof nombreDispositivo === 'string' ? nombreDispositivo.trim() : '';
  if (nombre) return nombre;
  const z = zona == null || zona === '' ? NaN : Number(zona);
  return Number.isFinite(z) ? `Zona ${z}` : null;
}

function fecha(texto: string | undefined): Date | null {
  if (!texto) return null;
  const d = fechaParedComoDate(texto);
  return Number.isFinite(d.getTime()) ? d : null;
}

export type EstadoArmado = 'total' | 'casa' | 'desarmado';

export interface EstadoPanel {
  armado: EstadoArmado | null;
  armadoDesde: string | null;
  /** Código de usuario del teclado o la app del panel que armó o desarmó. */
  armadoPor: number | null;
  /** Nombre de ese código en Next (PanelUsuariosCodigo); null si no lo tiene. */
  armadoPorNombre: string | null;
  /**
   * El último armado o desarmado tiene más de SIN_ARMADO_RECIENTE_DIAS: el modo
   * puede estar viejo (nadie arma o el panel dejó de reportar aperturas y cierres).
   */
  sinArmadoReciente: boolean;
  /** Fuera del horario esperado (PanelHorarios; panel-horario.util.ts). null sin horario o dentro de él. */
  fueraDeHorario: {
    tipo: 'no_armado' | 'desarmado_temprano';
    desde: string;
    horaArmado: string;
    horaDesarmado: string | null;
    toleranciaMin: number;
  } | null;
  enAlarma: boolean;
  alarmaDesde: string | null;
  alarmaTipo: string | null;
  alarmaTipoEtiqueta: string | null;
  alarmaZona: number | null;
  alarmaNombreZona: string | null;
}

/** Días sin armado ni desarmado para marcar `sinArmadoReciente`. */
export const SIN_ARMADO_RECIENTE_DIAS = 7;

const ARMADO_POR_CODIGO: Record<string, EstadoArmado> = { CL: 'total', NL: 'casa', OP: 'desarmado' };

/** Arma el estado a partir de las dos subconsultas (texto separado por CHAR(31)). */
export function estadoPanel(armadoTxt: unknown, alarmaTxt: unknown, ahora: Date, horarioTxt?: unknown): EstadoPanel {
  const [codArm, fechaArm, usuarioArm, nombreUsuarioArm] = typeof armadoTxt === 'string' ? armadoTxt.split(SEP) : [];
  const dArm = fecha(fechaArm);
  const armado = codArm ? (ARMADO_POR_CODIGO[codArm] ?? null) : null;

  const [codAl, fechaAl, zonaAl, nombreAl, tipoAl, atendidaAl, nombreNextAl] = typeof alarmaTxt === 'string' ? alarmaTxt.split(SEP) : [];
  const dAl = fecha(fechaAl);
  const vigente = dAl != null && ahora.getTime() - dAl.getTime() <= ALARMA_VIGENTE_H * 3_600_000;
  const atendida = atendidaAl === '1';
  const enAlarma = !!codAl && (CODIGOS_ALARMA as readonly string[]).includes(codAl) && vigente && !atendida;
  const zona = zonaAl != null && zonaAl !== '' && Number.isFinite(Number(zonaAl)) ? Number(zonaAl) : null;

  const sinArmadoReciente = armado != null && dArm != null && ahora.getTime() - dArm.getTime() > SIN_ARMADO_RECIENTE_DIAS * 86_400_000;
  const fuera = evaluarHorario(parsearHorario(horarioTxt), armado, dArm, ahora, sinArmadoReciente);

  return {
    armado,
    armadoDesde: armado && dArm ? dArm.toISOString() : null,
    armadoPor: armado && usuarioArm != null && usuarioArm !== '' && Number.isFinite(Number(usuarioArm)) ? Number(usuarioArm) : null,
    armadoPorNombre: armado && nombreUsuarioArm ? nombreUsuarioArm : null,
    sinArmadoReciente,
    fueraDeHorario: fuera ? { ...fuera, desde: fuera.desde.toISOString() } : null,
    enAlarma,
    alarmaDesde: enAlarma && dAl ? dAl.toISOString() : null,
    alarmaTipo: enAlarma ? (tipoAl ?? null) : null,
    alarmaTipoEtiqueta: enAlarma ? etiquetaTipoEvento(tipoAl) : null,
    alarmaZona: enAlarma ? zona : null,
    alarmaNombreZona: enAlarma ? nombreZona(zona, nombreAl, nombreNextAl) : null,
  };
}

/**
 * Eventos del panel que avisan por push (decisión de Israel, 6/12/2026):
 * intrusión, pánico, corte de energía y sabotaje. No el armado, pruebas ni restauraciones.
 */
export const CODIGOS_PUSH_PANEL = ['BA', 'PA', 'PH', 'AT', 'TA', 'XT'] as const;

export function avisaPushPanel(codigoSia: unknown, esRestauracion: unknown): boolean {
  if (Number(esRestauracion) === 1 || esRestauracion === true) return false;
  return (CODIGOS_PUSH_PANEL as readonly string[]).includes(String(codigoSia ?? '').toUpperCase());
}
