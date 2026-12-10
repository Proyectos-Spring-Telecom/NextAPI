import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ModuleRef } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { appendFileSync, mkdirSync, readFileSync } from 'fs';
import { dirname, join } from 'path';
import { nowMexicoCityAsUtcDate, fechaPared } from 'src/utils/datetime-mexico.util';
import { ETIQUETAS_ESTADO_POSICION } from 'src/incidentes/incidentes-alerta.util';
import { AlertasAtendidasService } from 'src/monitoreo/alertas-atendidas.service';
import { TelegramClient } from './telegram.client';
import { SupervisionConsultas } from './supervision.consultas';
import {
  fmtAlertas,
  fmtCoincidencias,
  fmtEquipo,
  fmtIncidente,
  fmtOperador,
  fmtParos,
  fmtPreguntasAbiertas,
  fmtPanelHorario,
  fmtResumen,
  fmtServicios,
  fmtSinReporte,
  fmtTecnico,
  fmtUnidad,
} from './supervision.formato';
import {
  ESTADOS_SUPERVISADOS,
  JOINS_ETIQUETA,
  SQL_ETIQUETA,
  nombreAlerta,
} from './supervision.sql';
import { SupervisionEstadoStore } from './supervision-estado.store';
import {
  busSupervision,
  type IncidenteClienteEvento,
  type PanelHorarioEvento,
  type ParoAvanceEvento,
  type ParoEnviadoEvento,
} from './supervision.bus';
import {
  claveEpisodio,
  duracion,
  escaparHtml as h,
  fechaCorta,
  horaCorta,
  leerComando,
  periodoDeComando,
  porOperador,
  turnoDe,
  turnoPorResumir,
  venceSinAtender,
} from './supervision.reglas';

const TICK_MS = 60_000;

interface Pendiente {
  idInstalacion: number;
  label: string;
  estado: number;
  idEvento: number | null;
  inicio: Date;
  clave: string;
}

/** Menú del bot: comando, descripción (máx. 256) y ejemplo para /ayuda. */
const COMANDOS: ReadonlyArray<readonly [string, string, string]> = [
  ['turno', 'Resumen del turno en curso', '/turno'],
  ['pendientes', 'Alertas sin atender en este momento', '/pendientes'],
  ['alertas', 'Alertas del turno y quién las atendió', '/alertas anterior'],
  ['incidente', 'Bitácora completa de un incidente', '/incidente 172'],
  ['operador', 'Atenciones y tiempo de respuesta de un operador', '/operador Crystal'],
  ['personal', 'Nombres del personal: monitoristas y técnicos de campo', '/personal'],
  ['servicios', 'Servicios de campo del turno, uno por uno', '/servicios'],
  ['tecnico', 'Servicios de un técnico (turno y 7 días)', '/tecnico Juan'],
  ['unidad', 'Alertas, incidentes y paros de una unidad', '/unidad 247'],
  ['paros', 'Paros del turno y cómo terminaron', '/paros'],
  ['sinreporte', 'Unidades sin reporte ahora', '/sinreporte'],
  ['preguntas', 'Preguntas abiertas: cómo funcionarán y guardar ejemplos', '/preguntas ¿qué técnico cerró más servicios esta semana?'],
  ['ayuda', 'Qué puede hacer el bot', ''],
];

/**
 * Supervisión de monitoreo por Telegram (grupo privado de Israel y la
 * administradora; memoria supervision-telegram). Apagada salvo
 * SUPERVISION_ENABLED=true. Solo lee la operación y escribe al grupo: no
 * cambia estados, incidentes ni alertas. Nunca lanza.
 */
@Injectable()
export class SupervisionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SupervisionService.name);
  private timer: NodeJS.Timeout | null = null;
  private corriendo = false;
  private enTick = false;
  private menuRegistrado = false;
  private telegram!: TelegramClient;
  private estado!: SupervisionEstadoStore;
  private pendientes: Pendiente[] = [];

  constructor(
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
    private readonly moduleRef: ModuleRef,
    private readonly consultas: SupervisionConsultas,
  ) {}

  get activo(): boolean {
    return String(this.config.get('SUPERVISION_ENABLED') ?? 'false').toLowerCase() === 'true';
  }

  private minutosSinAtender(): number {
    const n = Number(this.config.get('SUPERVISION_SIN_ATENDER_MIN') ?? 5);
    return Number.isFinite(n) && n > 0 ? n : 5;
  }

  onModuleInit(): void {
    if (!this.activo) return;
    this.telegram = new TelegramClient(
      String(this.config.get('SUPERVISION_TELEGRAM_TOKEN') ?? '').trim(),
      String(this.config.get('SUPERVISION_TELEGRAM_CHAT_ID') ?? '').trim(),
    );
    if (!this.telegram.configurado) {
      this.logger.warn('Supervisión encendida pero sin SUPERVISION_TELEGRAM_TOKEN / SUPERVISION_TELEGRAM_CHAT_ID válidos: no se envía nada');
      return;
    }
    this.estado = new SupervisionEstadoStore(
      String(this.config.get('SUPERVISION_ESTADO_PATH') ?? '') || join(process.cwd(), 'data', 'supervision-estado.json'),
    );
    busSupervision.on('paro', (e: ParoEnviadoEvento) => void this.alParo(e));
    busSupervision.on('paro-avance', (e: ParoAvanceEvento) => void this.alAvanceParo(e));
    busSupervision.on('incidente-cliente', (e: IncidenteClienteEvento) => void this.alIncidenteCliente(e));
    busSupervision.on('panel-horario', (e: PanelHorarioEvento) => void this.alPanelHorario(e));
    void this.registrarMenu();
    this.corriendo = true;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
    void this.escucharComandos();
    this.logger.log(`Supervisión por Telegram activa (sin atender a los ${this.minutosSinAtender()} min, turnos 07:30/19:30)`);
  }

  onModuleDestroy(): void {
    this.corriendo = false;
    if (this.timer) clearInterval(this.timer);
    busSupervision.removeAllListeners();
  }

  /** Cada minuto: alertas sin atender, incidentes de más de 24 h y cierre de turno pendiente (07:30 y 19:30). */
  async tick(ahora: Date = nowMexicoCityAsUtcDate()): Promise<void> {
    if (this.enTick) return;
    this.enTick = true;
    try {
      if (!this.menuRegistrado) await this.registrarMenu();
      await this.revisarAlertas(ahora).catch((e) => this.logger.warn(`alertas: ${(e as Error)?.message}`));
      await this.revisarIncidentesViejos(ahora).catch((e) => this.logger.warn(`incidentes: ${(e as Error)?.message}`));
      const turno = turnoPorResumir(ahora, this.estado.ultimoFinTurno);
      if (turno) {
        this.estado.ultimoFinTurno = turno.fin;
        this.estado.purgar();
        await this.telegram.enviar(await this.resumen(turno.inicio, turno.fin, `📊 <b>Cierre de turno de ${turno.nombre.toLowerCase()}</b> (${fechaCorta(turno.inicio)} – ${horaCorta(turno.fin)})`));
      }
    } catch (e) {
      this.logger.warn(`tick: ${(e as Error)?.message}`);
    } finally {
      this.enTick = false;
    }
  }

  // ---------- Tiempo real ----------

  /** Alertas críticas abiertas; avisa una vez por episodio al cumplir el plazo sin atender. */
  async revisarAlertas(ahora: Date): Promise<void> {
    const filas = (await this.dataSource.query(
      `SELECT i.Id AS idInstalacion, p.IdTipoProducto AS idTipoProducto, CAST(up.Imei AS CHAR) AS imei,
              up.Estado AS estado, up.IdEvento AS idEvento, ${SQL_ETIQUETA} AS label
         FROM UltimaPosicion up
         JOIN Dispositivos d ON d.Imei = up.Imei
         JOIN Instalaciones i ON i.IdDispositivo = d.Id AND i.Estatus = 1 AND up.FechaHora >= i.VigenteDesde
         JOIN Productos p ON p.Id = i.IdProducto
         ${JOINS_ETIQUETA}
        WHERE up.Estado IN (${ESTADOS_SUPERVISADOS.join(',')})
          AND up.FechaHora >= ?`,
      [fechaPared(new Date(ahora.getTime() - 86_400_000))],
    )) as Array<{ idInstalacion: number; idTipoProducto: number; imei: string; estado: number; idEvento: number | null; label: string }>;
    const atendidas = this.alertasAtendidas();
    if (!atendidas) return;
    const items = filas.map((f) => ({ ...f, idInstalacion: Number(f.idInstalacion), estado: Number(f.estado) })) as never[];
    await atendidas.marcar(items);
    const pendientes: Pendiente[] = [];
    for (const it of items as Array<(typeof filas)[number] & { alertaAtendida: boolean }>) {
      if (it.alertaAtendida) continue;
      const idInicio = await atendidas.inicioEpisodio(String(it.imei));
      if (idInicio == null) continue;
      const [p] = (await this.dataSource.query('SELECT FechaHora AS f FROM Posiciones WHERE Id = ?', [idInicio])) as Array<{ f: Date }>;
      if (!p) continue;
      pendientes.push({
        idInstalacion: Number(it.idInstalacion),
        label: String(it.label ?? it.imei),
        estado: Number(it.estado),
        idEvento: it.idEvento != null ? Number(it.idEvento) : null,
        inicio: new Date(p.f),
        clave: claveEpisodio(Number(it.idInstalacion), Number(it.estado), idInicio),
      });
    }
    this.pendientes = pendientes.sort((a, b) => a.inicio.getTime() - b.inicio.getTime());
    const plazo = this.minutosSinAtender();
    for (const p of this.pendientes) {
      if (!venceSinAtender(p.inicio, ahora, plazo) || this.estado.yaAvisado(p.clave)) continue;
      this.estado.marcar(p.clave);
      const mins = (ahora.getTime() - p.inicio.getTime()) / 60_000;
      await this.telegram.enviar(
        `🚨 <b>Alerta sin atender · ${h(duracion(mins))}</b>\n` +
          `Unidad: <b>${h(p.label)}</b>\n` +
          `${h(nombreAlerta(p.estado, p.idEvento))} desde ${fechaCorta(p.inicio)}`,
      );
    }
  }

  /** Incidentes abiertos hace más de 24 h: un aviso por incidente. */
  async revisarIncidentesViejos(ahora: Date): Promise<void> {
    const filas = (await this.dataSource.query(
      `SELECT i.Id AS id, i.FechaInicio AS inicio, i.Descripcion AS descripcion,
              CAST(JSON_EXTRACT(i.DatosOrigen, '$.estado') AS SIGNED) AS estado,
              JSON_UNQUOTE(JSON_EXTRACT(i.DatosOrigen, '$.imei')) AS imei
         FROM Incidentes i
        WHERE i.Estatus = 1 AND i.FechaInicio <= ?
        ORDER BY i.Id`,
      [fechaPared(new Date(ahora.getTime() - 86_400_000))],
    )) as Array<{ id: number; inicio: Date; descripcion: string | null; estado: number | null; imei: string | null }>;
    for (const f of filas) {
      const clave = `incidente24:${f.id}`;
      if (this.estado.yaAvisado(clave)) continue;
      this.estado.marcar(clave);
      const label = f.imei ? await this.etiquetaPorImei(f.imei) : null;
      const mins = (ahora.getTime() - new Date(f.inicio).getTime()) / 60_000;
      await this.telegram.enviar(
        `⏳ <b>Incidente #${f.id} abierto hace ${h(duracion(mins))}</b>\n` +
          (label ? `Unidad: <b>${h(label)}</b>\n` : '') +
          (f.estado != null ? `${h(ETIQUETAS_ESTADO_POSICION[Number(f.estado)] ?? 'Alerta')} · ` : '') +
          `desde ${fechaCorta(f.inicio)}`,
      );
    }
  }

  /** Panel fuera de su horario esperado: solo aviso, no abre incidente (docs/paneles-gestion.md §6). */
  async alPanelHorario(e: PanelHorarioEvento): Promise<void> {
    try {
      await this.telegram.enviar(fmtPanelHorario(e));
    } catch (err) {
      this.logger.warn(`aviso de horario de panel: ${(err as Error)?.message}`);
    }
  }

  async alParo(e: ParoEnviadoEvento): Promise<void> {
    try {
      const label = await this.etiquetaInstalacion(e.idInstalacion);
      const usuario = await this.nombreUsuario(e.idUsuario);
      const activar = e.accion === 'activar';
      await this.telegram.enviar(
        `${activar ? '🛑 <b>Paro de motor enviado</b>' : '🔓 <b>Quitar paro enviado</b>'} · ${h(label)}\n` +
          `Por: ${h(usuario ?? 'Sin usuario')}${e.rol === 6 ? ' (cliente)' : ''}\n` +
          `Motivo: ${h(e.motivo)}` +
          (e.enMovimiento ? '\n⚠️ Confirmado con la unidad en movimiento' : '') +
          (e.idIncidente ? `\nSe abrió el incidente #${e.idIncidente}` : ''),
      );
    } catch (err) {
      this.logger.warn(`aviso de paro: ${(err as Error)?.message}`);
    }
  }

  async alAvanceParo(e: ParoAvanceEvento): Promise<void> {
    try {
      const clave = `paro:${e.idComando}:${e.avance}`;
      if (this.estado.yaAvisado(clave)) return;
      const [s] = (await this.dataSource.query(
        `SELECT s.IdInstalacion AS idInstalacion, s.Accion AS accion, sim.NumeroTelefono AS sim
           FROM ParoMotorSolicitudes s
           LEFT JOIN Instalaciones i ON i.Id = s.IdInstalacion
           LEFT JOIN Sims sim ON sim.Id = i.IdSim
          WHERE s.IdComando = ?`,
        [e.idComando],
      )) as Array<{ idInstalacion: number; accion: string; sim: string | null }>;
      if (!s) return;
      this.estado.marcar(clave);
      const label = await this.etiquetaInstalacion(Number(s.idInstalacion));
      const que = s.accion === 'activar' ? 'El paro' : 'La orden de quitar el paro';
      const hora = horaCorta(nowMexicoCityAsUtcDate());
      let texto: string;
      switch (e.avance) {
        case 'confirmado':
          texto = `✅ ${que} se aplicó · <b>${h(label)}</b> (confirmado por el equipo ${hora})`;
          break;
        case 'SIN_CONEXION':
        case 'SIN_RESPUESTA':
          texto =
            `⚠️ <b>${que} no ha llegado</b> · ${h(label)}\n` +
            `El equipo no tiene conexión (${e.avance === 'SIN_CONEXION' ? 'sin sesión abierta' : 'no contestó'}). ` +
            `Monitoreo debe enviarlo por SMS${s.sim ? ` a la SIM ${h(s.sim)}` : ''}.`;
          break;
        case 'vencido':
          texto = `❌ ${que} venció sin llegar al equipo · <b>${h(label)}</b>`;
          break;
        case 'fallido':
          texto = `❌ ${que} falló · <b>${h(label)}</b>`;
          break;
        default:
          return;
      }
      await this.telegram.enviar(texto);
    } catch (err) {
      this.logger.warn(`avance de paro: ${(err as Error)?.message}`);
    }
  }

  async alIncidenteCliente(e: IncidenteClienteEvento): Promise<void> {
    try {
      const [i] = (await this.dataSource.query(
        `SELECT JSON_UNQUOTE(JSON_EXTRACT(DatosOrigen, '$.imei')) AS imei, FechaInicio AS inicio FROM Incidentes WHERE Id = ?`,
        [e.idIncidente],
      )) as Array<{ imei: string | null; inicio: Date }>;
      const label = i?.imei ? await this.etiquetaPorImei(i.imei) : null;
      const usuario = await this.nombreUsuario(e.idUsuario);
      await this.telegram.enviar(
        `📋 <b>Incidente #${e.idIncidente} abierto por un cliente</b>\n` +
          (label ? `Unidad: <b>${h(label)}</b>\n` : '') +
          `Usuario: ${h(usuario ?? 'Sin usuario')}` +
          (e.descripcion ? `\n${h(e.descripcion.slice(0, 300))}` : ''),
      );
    } catch (err) {
      this.logger.warn(`incidente de cliente: ${(err as Error)?.message}`);
    }
  }

  // ---------- Resúmenes ----------

  async resumen(desde: Date, hasta: Date, titulo: string): Promise<string> {
    const r = await this.consultas.resumen({ desde, hasta, nombre: titulo });
    const sinAtender = this.pendientes.filter((p) => venceSinAtender(p.inicio, hasta, this.minutosSinAtender())).map((p) => p.label);
    return fmtResumen(r, titulo, sinAtender);
  }

  // ---------- Comandos ----------

  private async escucharComandos(): Promise<void> {
    while (this.corriendo) {
      const updates = await this.telegram.actualizaciones(this.estado.offset);
      for (const u of updates) {
        this.estado.offset = Number(u.update_id) + 1;
        if (String(u.message?.chat?.id ?? '') !== this.telegram.chat) continue; // solo el grupo configurado
        const c = leerComando(u.message?.text);
        const de = u.message?.from;
        const autor = [de?.first_name, de?.last_name].filter(Boolean).join(' ') || de?.username || null;
        if (c) await this.responder(c.cmd, c.arg, autor).catch((e) => this.logger.warn(`comando ${c.cmd}: ${(e as Error)?.message}`));
      }
    }
  }

  async responder(cmd: string, arg: string, autor: string | null = null): Promise<void> {
    const ahora = nowMexicoCityAsUtcDate();
    switch (cmd) {
      case 'pendientes': {
        await this.revisarAlertas(ahora);
        if (!this.pendientes.length) {
          await this.telegram.enviar('✅ No hay alertas sin atender en este momento.');
          return;
        }
        const lineas = this.pendientes
          .slice(0, 25)
          .map((p) => `• <b>${h(p.label)}</b> — ${h(nombreAlerta(p.estado, p.idEvento))}, hace ${h(duracion((ahora.getTime() - p.inicio.getTime()) / 60_000))}`);
        await this.telegram.enviar(`🚨 <b>Sin atender: ${this.pendientes.length}</b>\n${lineas.join('\n')}${this.pendientes.length > 25 ? '\n…' : ''}`);
        return;
      }
      case 'turno': {
        const t = turnoDe(ahora);
        await this.telegram.enviar(await this.resumen(t.inicio, ahora, `📊 <b>Turno de ${t.nombre.toLowerCase()} en curso</b> (desde ${fechaCorta(t.inicio)})`));
        return;
      }
      case 'operador': {
        if (arg.length < 2) {
          await this.telegram.enviar('Escribe parte del nombre: <code>/operador Juan</code>');
          return;
        }
        const t = turnoDe(ahora);
        const turno = porOperador(await this.consultas.respuestas({ desde: t.inicio, hasta: ahora, nombre: '' }, arg));
        const dia = porOperador(await this.consultas.respuestas({ desde: new Date(ahora.getTime() - 86_400_000), hasta: ahora, nombre: '' }, arg));
        await this.telegram.enviar(fmtOperador(arg, turno, dia));
        return;
      }
      case 'incidente': {
        const id = Number(arg.replace(/^#/, ''));
        await this.telegram.enviar(
          Number.isInteger(id) && id > 0 ? fmtIncidente(await this.consultas.incidente(id), id) : 'Escribe el número: <code>/incidente 172</code>',
        );
        return;
      }
      case 'alertas': {
        const p = periodoDeComando(arg, ahora);
        await this.telegram.enviar(fmtAlertas(await this.consultas.alertas(p), p.nombre));
        return;
      }
      case 'servicios': {
        const p = periodoDeComando(arg, ahora);
        await this.telegram.enviar(fmtServicios(await this.consultas.servicios(p), p.nombre));
        return;
      }
      case 'paros': {
        const p = periodoDeComando(arg, ahora);
        await this.telegram.enviar(fmtParos(await this.consultas.paros(p), p.nombre));
        return;
      }
      case 'preguntas': {
        if (arg.length >= 5) {
          const n = this.guardarPregunta(arg, autor);
          await this.telegram.enviar(
            n ? `✅ Pregunta guardada (#${n}). Con estas preguntas se prepara al agente.` : '⚠️ No se pudo guardar la pregunta; inténtalo más tarde.',
          );
          return;
        }
        await this.telegram.enviar(fmtPreguntasAbiertas(this.preguntasGuardadas()));
        return;
      }
      case 'personal':
      case 'equipo':
        await this.telegram.enviar(fmtEquipo(await this.consultas.equipo()));
        return;
      case 'sinreporte':
        await this.telegram.enviar(fmtSinReporte(await this.consultas.sinReporte()));
        return;
      case 'tecnico':
      case 'técnico': {
        const p = periodoDeComando(arg, ahora);
        if (p.texto.length < 2) {
          await this.telegram.enviar('Escribe parte del nombre: <code>/tecnico Juan</code>');
          return;
        }
        const semana = { desde: new Date(p.hasta.getTime() - 7 * 86_400_000), hasta: p.hasta, nombre: 'últimos 7 días' };
        const [enPeriodo, enSemana] = await Promise.all([
          this.consultas.servicios(p, { tecnico: p.texto }),
          this.consultas.servicios(semana, { tecnico: p.texto }),
        ]);
        await this.telegram.enviar(fmtTecnico(p.texto, p.nombre, enPeriodo, enSemana));
        return;
      }
      case 'unidad': {
        const p = periodoDeComando(arg, ahora);
        if (p.texto.length < 2) {
          await this.telegram.enviar('Escribe la unidad: <code>/unidad 247</code>');
          return;
        }
        const encontradas = await this.consultas.buscarUnidades(p.texto);
        const exactas = encontradas.filter((u) => u.unidad.toLowerCase() === p.texto.toLowerCase());
        const una = exactas.length === 1 ? exactas[0] : encontradas.length === 1 ? encontradas[0] : null;
        const detalle = una ? await this.consultas.unidad(una.idInstalacion, p) : null;
        await this.telegram.enviar(detalle ? fmtUnidad(detalle, p.nombre) : fmtCoincidencias(p.texto, encontradas));
        return;
      }
      case 'ayuda':
      case 'help':
      case 'start':
        await this.telegram.enviar(this.ayuda());
        return;
      default:
        return;
    }
  }

  private ayuda(): string {
    return [
      '🤖 <b>Supervisión de la operación</b>',
      'Monitoreo y servicios de campo de Next. Solo consulta, no cambia nada.',
      '',
      '<b>Comandos</b> (sin nada = turno en curso; agrega <code>anterior</code> para el turno anterior):',
      ...COMANDOS.map(([c, d, ej]) => `/${c} — ${h(d)}${ej ? `\n   <code>${h(ej)}</code>` : ''}`),
      '',
      '<b>Avisos automáticos:</b>',
      `• Alerta crítica sin atender a los ${this.minutosSinAtender()} min`,
      '• Paros de motor: quién, motivo y si el equipo lo confirmó',
      '• Incidentes abiertos por un cliente y los que llevan más de 24 h',
      '• Cierre de turno a las 07:30 y a las 19:30',
    ].join('\n');
  }

  /** Menú de «/» del grupo; si Telegram no responde al arrancar, se reintenta en cada tick. */
  private async registrarMenu(): Promise<void> {
    this.menuRegistrado = await this.telegram.registrarComandos(COMANDOS.map(([command, description]) => ({ command, description })));
  }

  private rutaPreguntas(): string {
    return String(this.config.get('SUPERVISION_PREGUNTAS_PATH') ?? '') || join(process.cwd(), 'data', 'supervision-preguntas.jsonl');
  }

  /** Guarda una pregunta de ejemplo para el agente (JSONL). Devuelve el total o null si falla. */
  private guardarPregunta(texto: string, autor: string | null): number | null {
    try {
      const ruta = this.rutaPreguntas();
      mkdirSync(dirname(ruta), { recursive: true });
      appendFileSync(ruta, JSON.stringify({ fecha: fechaPared(nowMexicoCityAsUtcDate()), autor, pregunta: texto.slice(0, 500) }) + '\n');
      return this.preguntasGuardadas();
    } catch (e) {
      this.logger.warn(`no se pudo guardar la pregunta: ${(e as Error)?.message}`);
      return null;
    }
  }

  private preguntasGuardadas(): number {
    try {
      return readFileSync(this.rutaPreguntas(), 'utf8').split('\n').filter((l) => l.trim()).length;
    } catch {
      return 0;
    }
  }

  // ---------- Apoyo ----------

  private alertasAtendidas(): AlertasAtendidasService | null {
    try {
      return this.moduleRef.get(AlertasAtendidasService, { strict: false });
    } catch {
      return null;
    }
  }

  private async etiquetaInstalacion(idInstalacion: number): Promise<string> {
    const [f] = (await this.dataSource.query(
      `SELECT ${SQL_ETIQUETA} AS label FROM Instalaciones i JOIN Productos p ON p.Id = i.IdProducto
         JOIN Dispositivos d ON d.Id = i.IdDispositivo ${JOINS_ETIQUETA} WHERE i.Id = ? LIMIT 1`,
      [idInstalacion],
    )) as Array<{ label: string | null }>;
    return f?.label ? String(f.label) : `Instalación ${idInstalacion}`;
  }

  private async etiquetaPorImei(imei: string): Promise<string | null> {
    const [f] = (await this.dataSource.query(
      `SELECT ${SQL_ETIQUETA} AS label FROM Instalaciones i JOIN Productos p ON p.Id = i.IdProducto
         JOIN Dispositivos d ON d.Id = i.IdDispositivo ${JOINS_ETIQUETA}
        WHERE i.Estatus = 1 AND CAST(d.Imei AS CHAR) = ? ORDER BY i.Id DESC LIMIT 1`,
      [imei],
    )) as Array<{ label: string | null }>;
    return f?.label ? String(f.label) : null;
  }

  private async nombreUsuario(id: number | null): Promise<string | null> {
    if (!id) return null;
    const [u] = (await this.dataSource.query(
      `SELECT NULLIF(CONCAT_WS(' ', Nombre, ApellidoPaterno), '') AS n FROM Usuarios WHERE Id = ?`,
      [id],
    )) as Array<{ n: string | null }>;
    return u?.n ?? null;
  }
}

