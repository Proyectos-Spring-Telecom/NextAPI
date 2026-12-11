import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import {
  DIAS,
  TIPOS_PROCEDIMIENTO,
  TIPOS_ZONA,
  etiquetaDia,
  etiquetaProcedimiento,
  puedeLeer,
  tipoProcedimientoDeCodigo,
  puedeEditar,
  SECCIONES_PANEL,
} from './panel-gestion.catalogos';
import {
  PanelContactoDto,
  PanelContactoParcialDto,
  PanelHorarioDto,
  PanelProcedimientoDto,
  PanelUsuarioDto,
  PanelZonaDto,
} from './panel-gestion.dto';

/** Fecha de pared (CDMX) de la base como ISO con su desfase. */
const ISO = (col: string) => `DATE_FORMAT(${col}, '%Y-%m-%dT%H:%i:%s-06:00')`;
/** Zonas y códigos «sin nombre»: los vistos en eventos de estos días. */
const DIAS_SIN_NOMBRE = 90;
/** Números de zona que puede mandar un AX PRO; lo demás no es zona (p. ej. códigos de usuario). */
const ZONA_MAX = 256;
const MAX_CONTACTOS = 10;

const limpio = (v: string | null | undefined): string | null => {
  const t = typeof v === 'string' ? v.trim() : '';
  return t ? t : null;
};

export interface ContactoPanel {
  id: number;
  orden: number;
  nombre: string;
  relacion: string | null;
  telefono: string;
  telefonoAlterno: string | null;
  notas: string | null;
}

export interface ProcedimientoPanel {
  tipo: string;
  tipoEtiqueta: string;
  instrucciones: string;
}

/**
 * Datos de gestión de paneles guardados en Next (docs/paneles-gestion.md):
 * nombres de zonas, usuarios del teclado, contactos, procedimientos y horario.
 * No valida alcance: eso lo hace quien llama (controlador o incidentes).
 */
@Injectable()
export class PanelGestionDatos {
  constructor(private readonly ds: DataSource) {}

  /** `ConfigPanelApp` de la instalación activa del panel (false si no tiene). */
  async configPanelApp(idPanel: number): Promise<boolean> {
    const [f] = await this.ds.query(
      `SELECT ConfigPanelApp AS c FROM Instalaciones WHERE IdDispositivo = ? AND Estatus = 1 ORDER BY Id DESC LIMIT 1`,
      [idPanel],
    );
    return Number(f?.c) === 1;
  }

  async configuracion(idPanel: number, rol: number, configPanelApp = false) {
    const [zonas, usuarios, sinZonas, sinUsuarios] = await Promise.all([
      this.ds.query(
        `SELECT z.Zona AS zona, z.Nombre AS nombre, z.Tipo AS tipo, z.Ubicacion AS ubicacion,
                (SELECT e.NombreDispositivo FROM EventoAlarma e WHERE e.IdPanel = z.IdPanel AND e.Zona = z.Zona AND e.NombreDispositivo IS NOT NULL ORDER BY e.RecibidoEn DESC LIMIT 1) AS nombrePanel,
                (SELECT ${ISO('MAX(e.RecibidoEn)')} FROM EventoAlarma e WHERE e.IdPanel = z.IdPanel AND e.Zona = z.Zona) AS ultimoEvento
           FROM PanelZonas z WHERE z.IdPanel = ? AND z.Estatus = 1 ORDER BY z.Zona`,
        [idPanel],
      ),
      this.ds.query(
        `SELECT u.Codigo AS codigo, u.Nombre AS nombre, u.Puesto AS puesto, u.Telefono AS telefono,
                (SELECT ${ISO('MAX(e.RecibidoEn)')} FROM EventoAlarma e WHERE e.IdPanel = u.IdPanel AND e.CodigoUsuario = u.Codigo) AS ultimoEvento
           FROM PanelUsuariosCodigo u WHERE u.IdPanel = ? AND u.Estatus = 1 ORDER BY u.Codigo`,
        [idPanel],
      ),
      this.ds.query(
        `SELECT e.Zona AS zona,
                SUBSTRING_INDEX(GROUP_CONCAT(e.NombreDispositivo ORDER BY e.RecibidoEn DESC SEPARATOR '\\n'), '\\n', 1) AS nombrePanel,
                ${ISO('MAX(e.RecibidoEn)')} AS ultimoEvento
           FROM EventoAlarma e
          WHERE e.IdPanel = ? AND e.Estatus = 1 AND e.Zona BETWEEN 1 AND ${ZONA_MAX}
            AND e.RecibidoEn >= NOW() - INTERVAL ${DIAS_SIN_NOMBRE} DAY
            AND NOT EXISTS (SELECT 1 FROM PanelZonas z WHERE z.IdPanel = e.IdPanel AND z.Zona = e.Zona AND z.Estatus = 1)
          GROUP BY e.Zona ORDER BY e.Zona`,
        [idPanel],
      ),
      this.ds.query(
        `SELECT e.CodigoUsuario AS codigo, ${ISO('MAX(e.RecibidoEn)')} AS ultimoEvento
           FROM EventoAlarma e
          WHERE e.IdPanel = ? AND e.Estatus = 1 AND e.CodigoUsuario IS NOT NULL
            AND e.RecibidoEn >= NOW() - INTERVAL ${DIAS_SIN_NOMBRE} DAY
            AND NOT EXISTS (SELECT 1 FROM PanelUsuariosCodigo u WHERE u.IdPanel = e.IdPanel AND u.Codigo = e.CodigoUsuario AND u.Estatus = 1)
          GROUP BY e.CodigoUsuario ORDER BY e.CodigoUsuario`,
        [idPanel],
      ),
    ]);
    return {
      idPanel,
      configPanelApp,
      puedeEditar: Object.fromEntries(
        SECCIONES_PANEL.map((sec) => [sec, puedeEditar(sec, rol, configPanelApp)]),
      ),
      zonas: (zonas as any[]).map((z) => ({ ...z, zona: Number(z.zona) })),
      usuarios: (usuarios as any[]).map((u) => ({ ...u, codigo: Number(u.codigo) })),
      contactos: puedeLeer('contactos', rol) ? await this.contactos(idPanel) : null,
      procedimientos: puedeLeer('procedimientos', rol)
        ? await this.procedimientos(idPanel)
        : null,
      horario: puedeLeer('horario', rol) ? await this.horario(idPanel) : null,
      sinNombre: {
        zonas: (sinZonas as any[]).map((z) => ({
          zona: Number(z.zona),
          nombrePanel: limpio(z.nombrePanel),
          ultimoEvento: z.ultimoEvento,
        })),
        usuarios: (sinUsuarios as any[]).map((u) => ({
          codigo: Number(u.codigo),
          ultimoEvento: u.ultimoEvento,
        })),
      },
    };
  }

  // ---------- Zonas ----------

  async guardarZona(idPanel: number, zona: number, dto: PanelZonaDto, idUsuario: number) {
    await this.ds.query(
      `INSERT INTO PanelZonas (IdPanel, Zona, Nombre, Tipo, Ubicacion, IdUsuario, FechaCreacion, FechaActualizacion, Estatus)
       VALUES (?, ?, ?, ?, ?, ?, NOW(), NOW(), 1)
       ON DUPLICATE KEY UPDATE Nombre = VALUES(Nombre), Tipo = VALUES(Tipo), Ubicacion = VALUES(Ubicacion),
                               IdUsuario = VALUES(IdUsuario), FechaActualizacion = NOW(), Estatus = 1`,
      [
        idPanel,
        zona,
        dto.nombre.trim(),
        dto.tipo ?? null,
        limpio(dto.ubicacion),
        idUsuario,
      ],
    );
    return {
      zona,
      nombre: dto.nombre.trim(),
      tipo: dto.tipo ?? null,
      ubicacion: limpio(dto.ubicacion),
    };
  }

  async borrarZona(idPanel: number, zona: number, idUsuario: number): Promise<void> {
    await this.baja('PanelZonas', 'Zona', idPanel, zona, idUsuario);
  }

  // ---------- Usuarios del teclado ----------

  async guardarUsuario(
    idPanel: number,
    codigo: number,
    dto: PanelUsuarioDto,
    idUsuario: number,
  ) {
    await this.ds.query(
      `INSERT INTO PanelUsuariosCodigo (IdPanel, Codigo, Nombre, Puesto, Telefono, IdUsuario, FechaCreacion, FechaActualizacion, Estatus)
       VALUES (?, ?, ?, ?, ?, ?, NOW(), NOW(), 1)
       ON DUPLICATE KEY UPDATE Nombre = VALUES(Nombre), Puesto = VALUES(Puesto), Telefono = VALUES(Telefono),
                               IdUsuario = VALUES(IdUsuario), FechaActualizacion = NOW(), Estatus = 1`,
      [
        idPanel,
        codigo,
        dto.nombre.trim(),
        limpio(dto.puesto),
        dto.telefono ?? null,
        idUsuario,
      ],
    );
    return {
      codigo,
      nombre: dto.nombre.trim(),
      puesto: limpio(dto.puesto),
      telefono: dto.telefono ?? null,
    };
  }

  async borrarUsuario(idPanel: number, codigo: number, idUsuario: number): Promise<void> {
    await this.baja('PanelUsuariosCodigo', 'Codigo', idPanel, codigo, idUsuario);
  }

  // ---------- Contactos ----------

  async contactos(idPanel: number): Promise<ContactoPanel[]> {
    const rows = await this.ds.query(
      `SELECT Id AS id, Orden AS orden, Nombre AS nombre, Relacion AS relacion, Telefono AS telefono,
              TelefonoAlterno AS telefonoAlterno, Notas AS notas
         FROM PanelContactos WHERE IdPanel = ? AND Estatus = 1 ORDER BY Orden, Id`,
      [idPanel],
    );
    return (rows as any[]).map((c) => ({
      ...c,
      id: Number(c.id),
      orden: Number(c.orden),
    }));
  }

  async crearContacto(
    idPanel: number,
    dto: PanelContactoDto,
    idUsuario: number,
  ): Promise<ContactoPanel> {
    const actuales = await this.contactos(idPanel);
    if (actuales.length >= MAX_CONTACTOS) {
      throw new BadRequestException(`Máximo ${MAX_CONTACTOS} contactos por panel`);
    }
    const orden = actuales.reduce((m, c) => Math.max(m, c.orden), 0) + 1;
    const r = await this.ds.query(
      `INSERT INTO PanelContactos (IdPanel, Orden, Nombre, Relacion, Telefono, TelefonoAlterno, Notas, IdUsuario, FechaCreacion, FechaActualizacion, Estatus)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW(), 1)`,
      [
        idPanel,
        orden,
        dto.nombre.trim(),
        limpio(dto.relacion),
        dto.telefono,
        dto.telefonoAlterno ?? null,
        limpio(dto.notas),
        idUsuario,
      ],
    );
    return this.contacto(idPanel, Number(r.insertId));
  }

  async editarContacto(
    idPanel: number,
    idContacto: number,
    dto: PanelContactoParcialDto,
    idUsuario: number,
  ): Promise<ContactoPanel> {
    await this.contacto(idPanel, idContacto);
    const campos: string[] = [];
    const valores: unknown[] = [];
    const poner = (col: string, v: unknown) => {
      campos.push(`${col} = ?`);
      valores.push(v);
    };
    if (dto.nombre !== undefined) poner('Nombre', dto.nombre.trim());
    if (dto.relacion !== undefined) poner('Relacion', limpio(dto.relacion));
    if (dto.telefono !== undefined) poner('Telefono', dto.telefono);
    if (dto.telefonoAlterno !== undefined)
      poner('TelefonoAlterno', dto.telefonoAlterno ?? null);
    if (dto.notas !== undefined) poner('Notas', limpio(dto.notas));
    if (campos.length) {
      await this.ds.query(
        `UPDATE PanelContactos SET ${campos.join(', ')}, IdUsuario = ?, FechaActualizacion = NOW() WHERE Id = ? AND IdPanel = ?`,
        [...valores, idUsuario, idContacto, idPanel],
      );
    }
    return this.contacto(idPanel, idContacto);
  }

  async ordenarContactos(
    idPanel: number,
    ids: number[],
    idUsuario: number,
  ): Promise<ContactoPanel[]> {
    const actuales = (await this.contactos(idPanel))
      .map((c) => c.id)
      .sort((a, b) => a - b);
    const pedidos = [...ids].map(Number).sort((a, b) => a - b);
    if (
      actuales.length !== pedidos.length ||
      actuales.some((id, i) => id !== pedidos[i])
    ) {
      throw new BadRequestException(
        'ids debe traer todos los contactos activos del panel, una vez cada uno',
      );
    }
    await this.ds.transaction(async (m) => {
      for (const [i, id] of ids.entries()) {
        await m.query(
          `UPDATE PanelContactos SET Orden = ?, IdUsuario = ?, FechaActualizacion = NOW() WHERE Id = ? AND IdPanel = ?`,
          [i + 1, idUsuario, id, idPanel],
        );
      }
    });
    return this.contactos(idPanel);
  }

  async borrarContacto(
    idPanel: number,
    idContacto: number,
    idUsuario: number,
  ): Promise<void> {
    await this.contacto(idPanel, idContacto);
    await this.ds.query(
      `UPDATE PanelContactos SET Estatus = 0, IdUsuario = ?, FechaActualizacion = NOW() WHERE Id = ? AND IdPanel = ?`,
      [idUsuario, idContacto, idPanel],
    );
  }

  private async contacto(idPanel: number, idContacto: number): Promise<ContactoPanel> {
    const c = (await this.contactos(idPanel)).find((x) => x.id === Number(idContacto));
    if (!c) throw new NotFoundException('Contacto no encontrado');
    return c;
  }

  // ---------- Procedimientos ----------

  async procedimientos(idPanel: number): Promise<ProcedimientoPanel[]> {
    const rows = await this.ds.query(
      `SELECT Tipo AS tipo, Instrucciones AS instrucciones FROM PanelProcedimientos WHERE IdPanel = ? AND Estatus = 1 ORDER BY Tipo`,
      [idPanel],
    );
    return (rows as any[]).map((p) => ({
      tipo: p.tipo,
      tipoEtiqueta: etiquetaProcedimiento(p.tipo),
      instrucciones: p.instrucciones,
    }));
  }

  async guardarProcedimiento(
    idPanel: number,
    tipo: string,
    dto: PanelProcedimientoDto,
    idUsuario: number,
  ): Promise<ProcedimientoPanel> {
    const instrucciones = dto.instrucciones.trim();
    await this.ds.query(
      `INSERT INTO PanelProcedimientos (IdPanel, Tipo, Instrucciones, IdUsuario, FechaCreacion, FechaActualizacion, Estatus)
       VALUES (?, ?, ?, ?, NOW(), NOW(), 1)
       ON DUPLICATE KEY UPDATE Instrucciones = VALUES(Instrucciones), IdUsuario = VALUES(IdUsuario), FechaActualizacion = NOW(), Estatus = 1`,
      [idPanel, tipo, instrucciones, idUsuario],
    );
    return { tipo, tipoEtiqueta: etiquetaProcedimiento(tipo), instrucciones };
  }

  async borrarProcedimiento(
    idPanel: number,
    tipo: string,
    idUsuario: number,
  ): Promise<void> {
    await this.baja('PanelProcedimientos', 'Tipo', idPanel, tipo, idUsuario);
  }

  // ---------- Horario ----------

  async horario(idPanel: number) {
    const rows = (await this.ds.query(
      `SELECT DiaSemana AS dia, TIME_FORMAT(HoraArmado, '%H:%i') AS horaArmado, TIME_FORMAT(HoraDesarmado, '%H:%i') AS horaDesarmado,
              ToleranciaMin AS toleranciaMin
         FROM PanelHorarios WHERE IdPanel = ? ORDER BY DiaSemana`,
      [idPanel],
    )) as any[];
    return {
      toleranciaMin: rows.length ? Number(rows[0].toleranciaMin) : 15,
      dias: rows.map((d) => ({
        dia: Number(d.dia),
        diaEtiqueta: etiquetaDia(Number(d.dia)),
        horaArmado: d.horaArmado ?? null,
        horaDesarmado: d.horaDesarmado ?? null,
      })),
    };
  }

  async guardarHorario(idPanel: number, dto: PanelHorarioDto, idUsuario: number) {
    const dias = new Set(dto.dias.map((d) => Number(d.dia)));
    if (dias.size !== dto.dias.length)
      throw new BadRequestException('Cada día puede venir una sola vez');
    await this.ds.transaction(async (m) => {
      await m.query(`DELETE FROM PanelHorarios WHERE IdPanel = ?`, [idPanel]);
      for (const d of dto.dias) {
        if (!d.horaArmado && !d.horaDesarmado) continue; // un día sin horas = no se exige
        await m.query(
          `INSERT INTO PanelHorarios (IdPanel, DiaSemana, HoraArmado, HoraDesarmado, ToleranciaMin, IdUsuario, FechaCreacion, FechaActualizacion)
           VALUES (?, ?, ?, ?, ?, ?, NOW(), NOW())`,
          [
            idPanel,
            d.dia,
            d.horaArmado ?? null,
            d.horaDesarmado ?? null,
            dto.toleranciaMin,
            idUsuario,
          ],
        );
      }
    });
    return this.horario(idPanel);
  }

  // ---------- Para otros módulos ----------

  /** Nombre en Next de una zona y de un código de usuario de un panel (para el evento recién llegado). */
  async nombres(
    idPanel: number,
    zona: number | null,
    codigo: number | null,
  ): Promise<{ zona: string | null; usuario: string | null }> {
    const [r] = (await this.ds.query(
      `SELECT (SELECT Nombre FROM PanelZonas WHERE IdPanel = ? AND Zona = ? AND Estatus = 1) AS zona,
              (SELECT Nombre FROM PanelUsuariosCodigo WHERE IdPanel = ? AND Codigo = ? AND Estatus = 1) AS usuario`,
      [idPanel, zona, idPanel, codigo],
    )) as any[];
    return { zona: r?.zona ?? null, usuario: r?.usuario ?? null };
  }

  /**
   * Contactos y procedimiento del panel de un evento, para el incidente en la
   * Consola: el procedimiento del tipo de la alarma o, si no hay, el general.
   */
  async paraIncidente(
    idEventoAlarma: number,
  ): Promise<{
    idPanel: number;
    contactos: ContactoPanel[];
    procedimiento: ProcedimientoPanel | null;
  } | null> {
    const [ev] = (await this.ds.query(
      `SELECT IdPanel, CodigoSia FROM EventoAlarma WHERE Id = ?`,
      [idEventoAlarma],
    )) as any[];
    const idPanel = Number(ev?.IdPanel);
    if (!Number.isFinite(idPanel) || idPanel < 1) return null;
    const [contactos, procedimientos] = await Promise.all([
      this.contactos(idPanel),
      this.procedimientos(idPanel),
    ]);
    const tipo = tipoProcedimientoDeCodigo(ev.CodigoSia);
    return {
      idPanel,
      contactos,
      procedimiento:
        procedimientos.find((p) => p.tipo === tipo) ??
        procedimientos.find((p) => p.tipo === 'general') ??
        null,
    };
  }

  catalogos() {
    return {
      tiposZona: TIPOS_ZONA,
      tiposProcedimiento: TIPOS_PROCEDIMIENTO,
      dias: DIAS,
    };
  }

  private async baja(
    tabla: string,
    columna: string,
    idPanel: number,
    clave: unknown,
    idUsuario: number,
  ): Promise<void> {
    await this.ds.query(
      `UPDATE ${tabla} SET Estatus = 0, IdUsuario = ?, FechaActualizacion = NOW() WHERE IdPanel = ? AND ${columna} = ? AND Estatus = 1`,
      [idUsuario, idPanel, clave],
    );
  }
}
