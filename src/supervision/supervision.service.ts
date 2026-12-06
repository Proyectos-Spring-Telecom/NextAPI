import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ModuleRef } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { join } from 'path';
import { nowMexicoCityAsUtcDate, fechaPared } from 'src/utils/datetime-mexico.util';
import { ETIQUETAS_ESTADO_POSICION } from 'src/incidentes/incidentes-alerta.util';
import { nombreCatEvento } from 'src/common/cat-eventos.enum';
import { AlertasAtendidasService } from 'src/monitoreo/alertas-atendidas.service';
import { TelegramClient } from './telegram.client';
import { SupervisionEstadoStore } from './supervision-estado.store';
import {
  busSupervision,
  type IncidenteClienteEvento,
  type ParoAvanceEvento,
  type ParoEnviadoEvento,
} from './supervision.bus';
import {
  claveEpisodio,
  diarioPorEnviar,
  duracion,
  escaparHtml as h,
  fechaCorta,
  horaCorta,
  leerComando,
  porOperador,
  turnoDe,
  turnoPorResumir,
  venceSinAtender,
  type Respuesta,
} from './supervision.reglas';

/** Estados de alerta que monitoreo debe atender (mismas reglas que AlertasAtendidasService). */
const ESTADOS_SUPERVISADOS = [2, 3, 8, 9, 10, 11];
const TICK_MS = 60_000;

interface Pendiente {
  idInstalacion: number;
  label: string;
  estado: number;
  idEvento: number | null;
  inicio: Date;
  clave: string;
}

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
  private telegram!: TelegramClient;
  private estado!: SupervisionEstadoStore;
  private pendientes: Pendiente[] = [];

  constructor(
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
    private readonly moduleRef: ModuleRef,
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

  /** Cada minuto: alertas sin atender, incidentes de más de 24 h y resúmenes pendientes. */
  async tick(ahora: Date = nowMexicoCityAsUtcDate()): Promise<void> {
    if (this.enTick) return;
    this.enTick = true;
    try {
      await this.revisarAlertas(ahora).catch((e) => this.logger.warn(`alertas: ${(e as Error)?.message}`));
      await this.revisarIncidentesViejos(ahora).catch((e) => this.logger.warn(`incidentes: ${(e as Error)?.message}`));
      const turno = turnoPorResumir(ahora, this.estado.ultimoFinTurno);
      if (turno) {
        this.estado.ultimoFinTurno = turno.fin;
        await this.telegram.enviar(await this.resumen(turno.inicio, turno.fin, `📊 <b>Cierre de turno de ${turno.nombre.toLowerCase()}</b> (${fechaCorta(turno.inicio)} – ${horaCorta(turno.fin)})`));
      }
      const dia = diarioPorEnviar(ahora, this.estado.ultimoDiario);
      if (dia) {
        this.estado.ultimoDiario = dia;
        this.estado.purgar();
        const desde = new Date(ahora.getTime() - 86_400_000);
        await this.telegram.enviar(await this.resumen(desde, ahora, `🗓 <b>Resumen de las últimas 24 h</b> (${fechaCorta(desde)} – ${fechaCorta(ahora)})`));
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
    const d = fechaPared(desde);
    const a = fechaPared(hasta);
    const recibidas = (await this.dataSource.query(
      `SELECT Estado AS estado, COUNT(*) AS n FROM (
         SELECT Estado, LAG(Estado) OVER (PARTITION BY Imei ORDER BY FechaHora, Id) AS previo
           FROM Posiciones WHERE FechaHora >= ? AND FechaHora < ?) t
        WHERE Estado IN (${ESTADOS_SUPERVISADOS.join(',')}) AND (previo IS NULL OR previo <> Estado)
        GROUP BY Estado`,
      [d, a],
    )) as Array<{ estado: number; n: number }>;
    const respuestas = await this.respuestas(d, a);
    const inc = (await this.dataSource.query(
      `SELECT SUM(FechaInicio >= ? AND FechaInicio < ?) AS abiertos,
              SUM(Estatus = 0 AND FechaCierre >= ? AND FechaCierre < ?) AS cerrados,
              SUM(Estatus = 1) AS siguenAbiertos
         FROM Incidentes`,
      [d, a, d, a],
    )) as Array<{ abiertos: number | null; cerrados: number | null; siguenAbiertos: number | null }>;
    const paros = (await this.dataSource.query(
      `SELECT Accion AS accion, COUNT(*) AS n FROM ParoMotorSolicitudes WHERE FechaCreacion >= ? AND FechaCreacion < ? GROUP BY Accion`,
      [d, a],
    ).catch(() => [])) as Array<{ accion: string; n: number }>;
    const [sinRep] = (await this.dataSource.query(
      'SELECT COUNT(*) AS n FROM SinReporteEpisodios WHERE Abierto = 1',
    ).catch(() => [{ n: null }])) as Array<{ n: number | null }>;

    const totalRec = recibidas.reduce((s, r) => s + Number(r.n), 0);
    const detalleRec = recibidas
      .sort((x, y) => Number(y.n) - Number(x.n))
      .map((r) => `${h(ETIQUETAS_ESTADO_POSICION[Number(r.estado)] ?? `Estado ${r.estado}`)} ${r.n}`)
      .join(' · ');
    const ops = porOperador(respuestas);
    const sinAtender = this.pendientes.filter((p) => venceSinAtender(p.inicio, hasta, this.minutosSinAtender()));
    const lineas = [
      titulo,
      '',
      `<b>Alertas:</b> ${totalRec} recibidas${detalleRec ? ` (${detalleRec})` : ''}`,
      `<b>Atendidas:</b> ${respuestas.length}`,
      `<b>Sin atender ahora:</b> ${sinAtender.length}` + (sinAtender.length ? ` — ${sinAtender.slice(0, 5).map((p) => h(p.label)).join(', ')}${sinAtender.length > 5 ? '…' : ''}` : ''),
      '',
      '<b>Respuesta por operador:</b>',
      ...(ops.length ? ops.slice(0, 10).map((o) => `• ${h(o.operador)}: ${o.atendidas} · prom. ${h(duracion(o.promedioMin))}`) : ['• Sin atenciones registradas']),
      '',
      `<b>Incidentes:</b> ${Number(inc[0]?.abiertos ?? 0)} abiertos · ${Number(inc[0]?.cerrados ?? 0)} cerrados · ${Number(inc[0]?.siguenAbiertos ?? 0)} siguen abiertos`,
      `<b>Paros:</b> ${paros.length ? paros.map((p) => `${p.accion === 'activar' ? 'activados' : 'quitados'} ${p.n}`).join(' · ') : 'ninguno'}`,
      `<b>Unidades sin reporte ahora:</b> ${sinRep?.n ?? '—'}`,
    ];
    return lineas.join('\n');
  }

  /**
   * Atenciones del periodo con su tiempo de respuesta: Enterado (desde el
   * inicio del episodio) y cierre de incidente de alerta (desde que se abrió
   * hasta la primera acción registrada, o el cierre).
   */
  async respuestas(desde: string, hasta: string, operador?: string): Promise<Respuesta[]> {
    const filtro = operador ? `AND CONCAT_WS(' ', u.Nombre, u.ApellidoPaterno) LIKE ?` : '';
    const like = operador ? [`%${operador}%`] : [];
    const enterados = (await this.dataSource.query(
      `SELECT NULLIF(CONCAT_WS(' ', u.Nombre, u.ApellidoPaterno), '') AS operador,
              TIMESTAMPDIFF(SECOND, p.FechaHora, r.Fecha) / 60 AS minutos
         FROM AlertasRevisadas r
         JOIN Posiciones p ON p.Id = r.IdPosicionInicio
         LEFT JOIN Usuarios u ON u.Id = r.IdUsuario
        WHERE r.Fecha >= ? AND r.Fecha < ? ${filtro}`,
      [desde, hasta, ...like],
    ).catch(() => [])) as Array<{ operador: string | null; minutos: number }>;
    const incidentes = (await this.dataSource.query(
      `SELECT NULLIF(CONCAT_WS(' ', u.Nombre, u.ApellidoPaterno), '') AS operador,
              TIMESTAMPDIFF(SECOND, i.FechaInicio, COALESCE(s.FechaHora, i.FechaCierre)) / 60 AS minutos
         FROM Incidentes i
         LEFT JOIN SeguimientoIncidentes s ON s.Id = (SELECT MIN(s2.Id) FROM SeguimientoIncidentes s2 WHERE s2.IdIncidente = i.Id)
         LEFT JOIN Usuarios u ON u.Id = s.IdUsuario
        WHERE i.Estatus = 0 AND i.FechaCierre >= ? AND i.FechaCierre < ?
          AND JSON_EXTRACT(i.DatosOrigen, '$.alerta') IS NULL ${filtro}`,
      [desde, hasta, ...like],
    ).catch(() => [])) as Array<{ operador: string | null; minutos: number }>;
    return [...enterados, ...incidentes].map((r) => ({ operador: r.operador, minutos: Number(r.minutos) }));
  }

  // ---------- Comandos ----------

  private async escucharComandos(): Promise<void> {
    while (this.corriendo) {
      const updates = await this.telegram.actualizaciones(this.estado.offset);
      for (const u of updates) {
        this.estado.offset = Number(u.update_id) + 1;
        if (String(u.message?.chat?.id ?? '') !== this.telegram.chat) continue; // solo el grupo configurado
        const c = leerComando(u.message?.text);
        if (c) await this.responder(c.cmd, c.arg).catch((e) => this.logger.warn(`comando ${c.cmd}: ${(e as Error)?.message}`));
      }
    }
  }

  async responder(cmd: string, arg: string): Promise<void> {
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
        const turno = porOperador(await this.respuestas(fechaPared(t.inicio), fechaPared(ahora), arg));
        const dia = porOperador(await this.respuestas(fechaPared(new Date(ahora.getTime() - 86_400_000)), fechaPared(ahora), arg));
        const fmt = (xs: ReturnType<typeof porOperador>) =>
          xs.length ? xs.map((o) => `• ${h(o.operador)}: ${o.atendidas} · prom. ${h(duracion(o.promedioMin))}`).join('\n') : '• Sin atenciones';
        await this.telegram.enviar(`👤 <b>Operador «${h(arg)}»</b>\n<b>Turno en curso:</b>\n${fmt(turno)}\n<b>Últimas 24 h:</b>\n${fmt(dia)}`);
        return;
      }
      case 'ayuda':
      case 'start':
        await this.telegram.enviar(
          '🤖 <b>Supervisión de monitoreo</b>\n' +
            '/pendientes — alertas sin atender ahora\n' +
            '/turno — resumen del turno en curso\n' +
            '/operador &lt;nombre&gt; — atenciones y tiempo de respuesta\n' +
            `Avisos automáticos: alerta sin atender a los ${this.minutosSinAtender()} min, paros, incidentes de clientes, incidentes de más de 24 h y resumen a las 07:30, 19:30 y 08:00.`,
        );
        return;
      default:
        return;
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

/** Mismo nombre que la app y las notificaciones: económico, placa, persona, eco del equipo. */
const SQL_ETIQUETA = `COALESCE(NULLIF(v.NumeroEconomico, ''), NULLIF(v.Placa, ''), NULLIF(per.Nombre, ''), NULLIF(d.Eco, ''), NULLIF(a.Nombre, ''), p.Nombre)`;
const JOINS_ETIQUETA = `
  LEFT JOIN Vehiculos v ON v.IdProducto = i.IdProducto AND v.IdCliente = i.IdCliente
  LEFT JOIN Personas per ON per.IdProducto = i.IdProducto AND per.IdCliente = i.IdCliente
  LEFT JOIN Activos a ON a.IdProducto = i.IdProducto AND a.IdCliente = i.IdCliente`;

export function nombreAlerta(estado: number, idEvento: number | null): string {
  const base = ETIQUETAS_ESTADO_POSICION[estado] ?? `Estado ${estado}`;
  const ev = idEvento != null ? nombreCatEvento(idEvento) : null;
  return ev && ev !== base ? `${base} (${ev})` : base;
}
