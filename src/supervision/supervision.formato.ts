import { duracion, escaparHtml as h } from './supervision.reglas';
import type { PanelHorarioEvento } from './supervision.bus';
import type {
  AlertaEpisodio,
  IncidenteDetalle,
  IncidenteResumen,
  MiembroEquipo,
  Paro,
  ResumenServicios,
  ResumenTurno,
  Servicio,
  UnidadDetalle,
  UnidadEncontrada,
  UnidadSinReporte,
} from './supervision.consultas';

/**
 * HTML de Telegram a partir de los datos de SupervisionConsultas. Funciones
 * puras: las fechas llegan en ISO con offset de México y se muestran tal cual
 * (dd/mm hh:mm), sin convertir zona.
 */

/** «2026-12-09T15:24:43-06:00» → «09/12 15:24». */
export function fc(iso: string | null | undefined): string {
  return iso && iso.length >= 16 ? `${iso.slice(8, 10)}/${iso.slice(5, 7)} ${iso.slice(11, 16)}` : '—';
}

/** «2026-12-09T15:24:43-06:00» → «15:24». */
export function hc(iso: string | null | undefined): string {
  return iso && iso.length >= 16 ? iso.slice(11, 16) : '—';
}

const dur = (min: number | null | undefined) => (min == null ? '—' : h(duracion(min)));

function recortar(lineas: string[], max = 30): string[] {
  return lineas.length > max ? [...lineas.slice(0, max), `…y ${lineas.length - max} más`] : lineas;
}

export function fmtResumen(r: ResumenTurno, titulo: string, sinAtender: string[]): string {
  const tipos = r.alertas.porTipo.map((t) => `${h(t.tipo)} ${t.total}`).join(' · ');
  return [
    titulo,
    '',
    `<b>Alertas:</b> ${r.alertas.recibidas} recibidas${tipos ? ` (${tipos})` : ''}`,
    `<b>Atendidas:</b> ${r.alertas.atendidas}`,
    `<b>Sin atender ahora:</b> ${sinAtender.length}` +
      (sinAtender.length ? ` — ${sinAtender.slice(0, 5).map(h).join(', ')}${sinAtender.length > 5 ? '…' : ''}` : ''),
    '',
    '<b>Respuesta por operador:</b>',
    ...(r.operadores.length
      ? r.operadores.slice(0, 10).map((o) => `• ${h(o.operador)}: ${o.atendidas} · prom. ${dur(o.promedioMin)}`)
      : ['• Sin atenciones registradas']),
    '',
    `<b>Incidentes:</b> ${r.incidentes.abiertos} abiertos · ${r.incidentes.cerrados} cerrados · ${r.incidentes.siguenAbiertos} siguen abiertos`,
    ...recortar(r.incidentes.detalle.map(lineaIncidente), 12),
    '',
    ...fmtResumenServicios(r.servicios),
    '',
    `<b>Paros:</b> ${r.paros.activados || r.paros.quitados ? `activados ${r.paros.activados} · quitados ${r.paros.quitados}` : 'ninguno'}`,
    `<b>Unidades sin reporte ahora:</b> ${r.unidadesSinReporte ?? '—'}`,
  ].join('\n');
}

export function lineaIncidente(i: IncidenteResumen): string {
  const cab = [i.unidad ? `<b>${h(i.unidad)}</b>` : null, i.cliente ? h(i.cliente) : null, i.tipo ? h(i.tipo) : null].filter(Boolean).join(' · ');
  const resp = i.primeraAccion ? `respuesta ${dur(i.respuestaMin)}${i.respondio ? ` (${h(i.respondio)})` : ''}` : 'sin acciones registradas';
  const fin = i.cierre ? `cerró ${hc(i.cierre)}${i.cerro ? ` (${h(i.cerro)})` : ''} · duró ${dur(i.duracionMin)}` : 'sigue abierto';
  const extra = i.resultado
    ? `\n   Resultado: ${h(i.resultado.slice(0, 120))}`
    : !i.tipo && i.descripcion
      ? `\n   ${h(i.descripcion.slice(0, 120))}`
      : '';
  return `• #${i.id} ${cab || 'Sin unidad'}\n   Abrió ${hc(i.inicio)} · ${resp} · ${fin}${extra}`;
}

export function fmtResumenServicios(s: ResumenServicios): string[] {
  const total = s.programados + s.cerrados + s.noCumplidos.length + s.cancelados + s.enCurso + s.atrasados.length;
  if (!total) return ['<b>Servicios de campo:</b> ninguno programado ni cerrado'];
  const nombre = (x: Servicio) => `${h(x.folio ?? `#${x.id}`)} ${h(x.tipoEtiqueta)}${x.cliente ? ` · ${h(x.cliente)}` : ''}`;
  return [
    `<b>Servicios de campo:</b> ${s.programados} programados · ${s.cerrados} cerrados · ${s.noCumplidos.length} no cumplidos · ${s.cancelados} cancelados · ${s.enCurso} en curso`,
    ...s.noCumplidos.slice(0, 5).map((x) => `• ❌ ${nombre(x)} — ${h(x.motivo ?? 'sin motivo')}${x.tecnico ? ` (${h(x.tecnico)})` : ''}`),
    ...s.atrasados.slice(0, 5).map((x) => `• ⏰ ${nombre(x)} — cita ${fc(x.cita)} sin iniciar${x.tecnico ? ` (${h(x.tecnico)})` : ''}`),
    ...(s.porTecnico.length
      ? [
          '<i>Cerrados por técnico:</i>',
          ...s.porTecnico.map((t) => `• ${h(t.tecnico)}: ${t.cerrados}${t.promedioEnSitioMin != null ? ` · prom. en sitio ${dur(t.promedioEnSitioMin)}` : ''}`),
        ]
      : []),
  ];
}

export function fmtIncidente(i: IncidenteDetalle | null, id: number): string {
  if (!i) return `No existe el incidente #${id}.`;
  return [
    `📋 <b>Incidente #${i.id}</b>${i.abierto ? ' · <b>abierto</b>' : ''}`,
    [i.unidad ? `Unidad: <b>${h(i.unidad)}</b>` : null, i.cliente ? `Cliente: ${h(i.cliente)}` : null].filter(Boolean).join(' · ') || null,
    i.tipo ? `Tipo: ${h(i.tipo)}` : null,
    `Abrió: ${fc(i.inicio)}` + (i.cierre ? ` · cerró ${fc(i.cierre)} · duró ${dur(i.duracionMin)}` : ''),
    i.primeraAccion ? `Primera respuesta: ${dur(i.respuestaMin)}${i.respondio ? ` (${h(i.respondio)})` : ''}` : 'Sin acciones de un operador',
    i.descripcion ? `<i>${h(i.descripcion.slice(0, 300))}</i>` : null,
    '',
    `<b>Bitácora (${i.bitacora.length}):</b>`,
    ...recortar(
      i.bitacora.map((b) => `• ${hc(b.fecha)} · ${h(b.medio ?? 'Nota')} · ${h(b.usuario ?? 'Sistema')}\n   ${h(b.actividad.slice(0, 220))}`),
      20,
    ),
  ]
    .filter((l) => l !== null)
    .join('\n');
}

function lineaAlerta(a: AlertaEpisodio, conUnidad = true): string {
  const quien =
    a.estatus === 'SIN_ATENDER'
      ? '⏳ sin atender'
      : `✅ ${h(a.atendidaPor ?? 'Sin usuario')} en ${dur(a.respuestaMin)}${a.estatus === 'INCIDENTE' ? ` (incidente #${a.idIncidente})` : ''}`;
  return `• ${hc(a.inicio)}${conUnidad ? ` <b>${h(a.unidad)}</b>` : ''} — ${h(a.alerta)} · ${quien}`;
}

export function fmtAlertas(alertas: AlertaEpisodio[], periodo: string): string {
  if (!alertas.length) return `🔔 Sin alertas en el ${h(periodo)}.`;
  const con = alertas.filter((a) => a.estatus !== 'SIN_ATENDER').length;
  return [`🔔 <b>Alertas del ${h(periodo)}:</b> ${alertas.length} · atendidas ${con}`, ...recortar(alertas.map((a) => lineaAlerta(a)))].join('\n');
}

export function lineaServicio(x: Servicio): string {
  return (
    `• ${h(x.folio ?? `#${x.id}`)} ${h(x.tipoEtiqueta)} · <b>${h(x.estatusEtiqueta)}</b>${x.atrasado ? ' ⏰' : ''}${x.cliente ? ` · ${h(x.cliente)}` : ''}\n   ` +
    [x.tecnico ? h(x.tecnico) : 'Sin técnico', x.cita ? `cita ${fc(x.cita)}` : null, x.cierre ? `cerró ${fc(x.cierre)}` : null, x.enSitioMin != null ? `en sitio ${dur(x.enSitioMin)}` : null]
      .filter(Boolean)
      .join(' · ') +
    (x.motivo ? `\n   Motivo: ${h(x.motivo)}` : '')
  );
}

export function fmtServicios(servicios: Servicio[], periodo: string): string {
  if (!servicios.length) return `🛠 Sin servicios de campo en el ${h(periodo)}.`;
  return [`🛠 <b>Servicios de campo del ${h(periodo)}:</b> ${servicios.length}`, ...recortar(servicios.map(lineaServicio))].join('\n');
}

function conteo(xs: Servicio[]): string {
  const m = new Map<string, number>();
  for (const x of xs) m.set(x.estatusEtiqueta, (m.get(x.estatusEtiqueta) ?? 0) + 1);
  return [...m.entries()].map(([k, n]) => `${h(k)} ${n}`).join(' · ') || 'ninguno';
}

export function fmtTecnico(nombre: string, periodo: string, enPeriodo: Servicio[], enSemana: Servicio[]): string {
  if (!enPeriodo.length && !enSemana.length) return `👷 Sin servicios de un técnico que coincida con «${h(nombre)}» en los últimos 7 días.`;
  return [
    `👷 <b>Técnico «${h(nombre)}»</b>`,
    `<b>${h(periodo)}:</b> ${conteo(enPeriodo)}`,
    ...enPeriodo.slice(0, 10).map(lineaServicio),
    `<b>Últimos 7 días:</b> ${conteo(enSemana)}`,
    ...recortar(enSemana.map(lineaServicio), 15),
  ].join('\n');
}

export function fmtSinReporte(unidades: UnidadSinReporte[]): string {
  if (!unidades.length) return '📡 Todas las unidades están reportando.';
  return [
    `📡 <b>Unidades sin reporte ahora:</b> ${unidades.length}`,
    ...recortar(
      unidades.map((u) => `• <b>${h(u.unidad)}</b>${u.cliente ? ` · ${h(u.cliente)}` : ''} — último reporte ${fc(u.ultimoReporte)}`),
      40,
    ),
  ].join('\n');
}

const ESTATUS_PARO: Record<string, string> = {
  CONFIRMADO: '✅ confirmado por el equipo',
  VENCIDO: '❌ venció sin llegar',
  FALLIDO: '❌ falló',
};

function lineaParo(x: Paro, conUnidad = true): string {
  return (
    `• ${hc(x.fecha)} ${x.accion === 'ACTIVAR' ? '🛑 Paro' : '🔓 Quitar paro'}${conUnidad ? ` · <b>${h(x.unidad)}</b>` : ''} · ${h(x.usuario ?? 'Sin usuario')}` +
    `${x.enMovimiento ? ' · ⚠️ en movimiento' : ''}\n   ${ESTATUS_PARO[x.estatus] ?? `⏳ ${h(x.estatus.toLowerCase())}`}${x.motivo ? ` · ${h(x.motivo.slice(0, 160))}` : ''}`
  );
}

export function fmtParos(paros: Paro[], periodo: string): string {
  if (!paros.length) return `🛑 Sin paros en el ${h(periodo)}.`;
  return [`🛑 <b>Paros del ${h(periodo)}:</b> ${paros.length}`, ...recortar(paros.map((x) => lineaParo(x)))].join('\n');
}

export function fmtCoincidencias(texto: string, unidades: UnidadEncontrada[]): string {
  if (!unidades.length) return `🚚 No encontré una unidad activa que coincida con «${h(texto)}».`;
  return [
    `🚚 Hay ${unidades.length >= 20 ? 'más de 20' : unidades.length} unidades que coinciden con «${h(texto)}». Escribe el nombre completo:`,
    ...unidades.slice(0, 10).map((u) => `• <code>${h(u.unidad)}</code>${u.cliente ? ` · ${h(u.cliente)}` : ''}`),
  ].join('\n');
}

export function fmtUnidad(u: UnidadDetalle, periodo: string): string {
  const abiertos = u.incidentes.filter((i) => i.abierto);
  return [
    `🚚 <b>${h(u.unidad)}</b>${u.cliente ? ` · ${h(u.cliente)}` : ''}`,
    `Último reporte: ${fc(u.ultimoReporte)}${u.ultimoEstado ? ` · ${h(u.ultimoEstado)}` : ''}${u.sinReporte ? ' · 📡 <b>sin reporte</b>' : ''}`,
    '',
    `<b>Alertas del ${h(periodo)}:</b> ${u.alertas.length || 'ninguna'}`,
    ...recortar(
      u.alertas.map((a) => lineaAlerta(a, false)),
      15,
    ),
    `<b>Incidentes:</b> ${u.incidentes.length ? u.incidentes.map((i) => `#${i.id}${i.abierto ? ' (abierto)' : ''}`).join(', ') : 'ninguno'}`,
    `<b>Paros:</b> ${u.paros.length || 'ninguno'}`,
    ...u.paros.map((x) => lineaParo(x, false)),
    u.incidentes.length ? `\nDetalle: <code>/incidente ${(abiertos[0] ?? u.incidentes[u.incidentes.length - 1]).id}</code>` : null,
  ]
    .filter((l) => l !== null)
    .join('\n');
}

export function fmtOperador(nombre: string, turno: Array<{ operador: string; atendidas: number; promedioMin: number }>, dia: Array<{ operador: string; atendidas: number; promedioMin: number }>): string {
  const f = (xs: typeof turno) => (xs.length ? xs.map((o) => `• ${h(o.operador)}: ${o.atendidas} · prom. ${dur(o.promedioMin)}`).join('\n') : '• Sin atenciones');
  return `👤 <b>Operador «${h(nombre)}»</b>\n<b>Turno en curso:</b>\n${f(turno)}\n<b>Últimas 24 h:</b>\n${f(dia)}`;
}

export function fmtEquipo(e: { monitoreo: MiembroEquipo[]; tecnicos: MiembroEquipo[]; apoyo: MiembroEquipo[] }): string {
  const linea = (m: MiembroEquipo, conRol: boolean) =>
    `• ${h(m.nombre)}${conRol ? ` · ${h(m.rol)}` : ''} — último acceso ${m.ultimoAcceso ? fc(m.ultimoAcceso) : 'nunca'}`;
  return [
    '👥 <b>Personal operativo</b>',
    '',
    `<b>Monitoreo (${e.monitoreo.length}):</b>`,
    ...(e.monitoreo.length ? e.monitoreo.map((m) => linea(m, true)) : ['• Nadie con usuario activo']),
    '',
    `<b>Técnicos de campo (${e.tecnicos.length}):</b>`,
    ...(e.tecnicos.length ? e.tecnicos.map((m) => linea(m, false)) : ['• Nadie con usuario activo']),
    ...(e.apoyo.length
      ? [
          '',
          `<b>También atendieron monitoreo (7 días):</b>`,
          ...e.apoyo.map((m) => `• ${h(m.nombre)} · ${h(m.rol)} — ${m.acciones} acciones · último acceso ${m.ultimoAcceso ? fc(m.ultimoAcceso) : 'nunca'}`),
        ]
      : []),
    '',
    '<i>Usuarios activos de Next con rol de monitoreo o técnico; aparte, quien atendió alertas, incidentes o paros con otro rol.</i>',
  ].join('\n');
}

/** Explicación de las preguntas abiertas (todavía no disponibles en el bot). */
export function fmtPreguntasAbiertas(guardadas: number): string {
  return [
    '🧠 <b>Preguntas abiertas</b>',
    '<b>Estado:</b> en preparación, todavía no disponibles. Por ahora usa los comandos (/ayuda).',
    '',
    '<b>Cómo van a funcionar:</b>',
    '• Escribes la pregunta con tus palabras, mencionando al bot o respondiendo a uno de sus mensajes.',
    '• El agente de Spring entiende qué preguntas y la convierte en una de las consultas del bot: alertas, incidentes, operadores, servicios, técnicos, unidades, paros o sin reporte, del turno o de las fechas que digas.',
    '• La respuesta sale de los datos de Next, igual que los comandos: no inventa cifras. Si la pregunta no corresponde a ninguna consulta, te lo dice y te sugiere el comando.',
    '• Solo consulta; no cambia nada en Next.',
    '',
    '<b>Ejemplos:</b>',
    '• ¿Qué técnico cerró más servicios esta semana?',
    '• ¿Cuánto tardó monitoreo en responder las alertas de anoche?',
    '• ¿Qué unidades de Lord Logistic no reportan?',
    '',
    '<b>Ayúdanos a prepararlo:</b> escribe las preguntas que harías como <code>/preguntas tu pregunta</code> y quedan guardadas para enseñarle al agente.',
    `Preguntas guardadas: ${guardadas}.`,
  ].join('\n');
}

/** Aviso de panel fuera de su horario esperado. */
export function fmtPanelHorario(e: PanelHorarioEvento): string {
  const lugar = h(e.inmueble ?? `Panel ${e.idPanel}`) + (e.cliente ? ` · ${h(e.cliente)}` : '');
  const ventana = `Horario: armado de ${e.horaArmado}${e.horaDesarmado ? ` a ${e.horaDesarmado}` : ''}`;
  if (e.tipo === 'desarmado_temprano') {
    const quien = e.armadoPorNombre ? `${h(e.armadoPorNombre)} (código ${e.armadoPor})` : e.armadoPor != null ? `código ${e.armadoPor} (sin nombre en Next)` : 'código desconocido';
    return `🔓 <b>Panel desarmado fuera de horario</b> · ${lugar}\nDesarmado a las ${e.hora} por ${quien}.\n${ventana}.`;
  }
  return `🔔 <b>Panel sin armar a tiempo</b> · ${lugar}\nDebía quedar armado a las ${e.horaArmado} (tolerancia ${e.toleranciaMin} min) y sigue desarmado.\n${ventana}.`;
}
