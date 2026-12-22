import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, ObjectLiteral, Repository } from 'typeorm';
import { Usuarios } from 'src/entities/Usuarios';
import { CreateUsuarioDto } from './dto/create-usuario.dto';
import { UpdateUsuarioDto } from './dto/update-usuario.dto';
import * as bcrypt from 'bcrypt';
import {
  ApiCrudResponse,
  ApiResponseCommon,
  EstatusEnumBitcora,
} from 'src/common/ApiResponse';
import { assertPuedeCambiarCorreo, htmlAvisoCambioCorreo } from './usuario-correo.util';
import { BitacoraLoggerService } from 'src/bitacora/bitacora.service';
import { ClientesService } from 'src/clientes/clientes.service';
import { UsuariosPermisos } from 'src/entities/UsuariosPermisos';
import { AsignacionSoluciones } from 'src/entities/AsignacionSoluciones';
import { Soluciones } from 'src/entities/Soluciones';
import { Clientes } from 'src/entities/Clientes';
import { UpdateUsuarioContrasena } from './dto/update-usuario-contrasena.dto';
import { ResetUsuarioContrasenaDto } from './dto/reset-usuario-contrasena.dto';
import { UpdateMiPinDto } from './dto/update-mi-pin.dto';
import { SetFaceAuthDto } from './dto/set-face-auth.dto';
import { AsignarUsuarioInstalacionesDto } from './dto/asignar-usuario-instalaciones.dto';
import { MailService } from 'src/mail/mail.service';
import { JwtService } from '@nestjs/jwt';
import { EnumModulos, EstatusEnum, esRolAccesoGlobal, EnumRoles, idsRolesVisiblesEnListado } from 'src/common/estatus.enum';
import { TenantFilterService, UsuarioAlcance } from 'src/common/tenant-filter/tenant-filter.service';
import { S3Service } from 'src/s3/s3.service';
import { AuthService } from 'src/auth/auth.service';
import { Instalaciones } from 'src/entities/Instalaciones';
import { UsuariosInstalaciones } from 'src/entities/UsuariosInstalaciones';
import {
  applyPaginadoBaseJoins,
  applyPaginadoSelectBase,
  applyPaginadoTodosTiposProducto,
  mapInstalacionPaginadaPlana,
} from 'src/instalaciones/helpers/instalaciones-paginado.helpers';
import { nowMexicoCityAsUtcDate } from 'src/utils/datetime-mexico.util';
import {
  assertEdicionPropia,
  assertJerarquiaUsuarioDestino,
  assertPuedeAsignarInstalaciones,
  assertPuedeAdministrarUsuarios,
  assertSubconjunto,
  ROLES_PERMISOS_ACOTADOS,
  difiereConjunto,
  resolveEstatusUsuario,
  resolveIdRolAsignable,
} from './usuarios-alcance';
import { DOS_FACTOR_INACTIVO, estadoDosFactor, puedeVerDosFactor, type EstadoDosFactor } from './usuarios-dos-factor';

/** Roles que pueden ver las soluciones asignadas de los usuarios en listados. */
const ROLES_VEN_SOLUCIONES_USUARIO: readonly number[] = [
  EnumRoles.SA, EnumRoles.DEV, EnumRoles.ADMIN, EnumRoles.JEFE_MONITOREO, EnumRoles.MONITOREO,
];

@Injectable()
export class UsuariosService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(Usuarios)
    private readonly usuarioRepository: Repository<Usuarios>,
    private readonly bitacoraLogger: BitacoraLoggerService,
    private readonly clientesService: ClientesService,
    @InjectRepository(UsuariosPermisos)
    private usuariosPermisosRepository: Repository<UsuariosPermisos>,
    private readonly emailService: MailService,
    private readonly jwtService: JwtService,
    private readonly tenantFilter: TenantFilterService,
    private readonly s3Service: S3Service,
    private readonly authService: AuthService,
    @InjectRepository(Instalaciones)
    private readonly instalacionesRepository: Repository<Instalaciones>,
  ) {}

  private puedeVerSoluciones(rol: number): boolean {
    return ROLES_VEN_SOLUCIONES_USUARIO.includes(Number(rol));
  }

  /**
   * Soluciones activas por usuario en UNA sola consulta (sin JOIN en la consulta principal
   * para no duplicar filas ni alterar paginado/total).
   */
  private async obtenerSolucionesPorUsuarios(
    idsUsuarios: number[],
  ): Promise<Map<number, { id: number; codigo: string; nombre: string }[]>> {
    const mapa = new Map<number, { id: number; codigo: string; nombre: string }[]>();
    const ids = [...new Set(idsUsuarios.map(Number).filter((n) => Number.isFinite(n) && n > 0))];
    if (ids.length === 0) return mapa;

    const rows = await this.usuarioRepository.query(
      `SELECT a.IdUsuario AS idUsuario, s.Id AS id, s.Codigo AS codigo, s.Nombre AS nombre
         FROM AsignacionSoluciones a
         INNER JOIN Soluciones s ON s.Id = a.IdSolucion
        WHERE a.IdUsuario IN (${ids.map(() => '?').join(', ')})
          AND a.Estatus = 1
          AND s.Estatus = 1
        ORDER BY s.Id ASC`,
      ids,
    );

    for (const r of rows ?? []) {
      const idUsuario = Number(r.idUsuario);
      const lista = mapa.get(idUsuario) ?? [];
      lista.push({ id: Number(r.id), codigo: String(r.codigo ?? ''), nombre: String(r.nombre ?? '') });
      mapa.set(idUsuario, lista);
    }
    return mapa;
  }

  /** Doble factor por usuario en UNA consulta (solo Activo y FechaActivacion; nunca el secreto). */
  private async obtenerDosFactorPorUsuarios(idsUsuarios: number[]): Promise<Map<number, EstadoDosFactor>> {
    const mapa = new Map<number, EstadoDosFactor>();
    const ids = [...new Set(idsUsuarios.map(Number).filter((n) => Number.isFinite(n) && n > 0))];
    if (ids.length === 0) return mapa;
    const rows = await this.usuarioRepository.query(
      `SELECT IdUsuario AS idUsuario, Activo AS activo, FechaActivacion AS fechaActivacion
         FROM UsuariosDosFactor
        WHERE IdUsuario IN (${ids.map(() => '?').join(', ')})`,
      ids,
    );
    for (const r of rows ?? []) mapa.set(Number(r.idUsuario), estadoDosFactor(r));
    return mapa;
  }

  // ========================================
  // 🔹 OBTENER USUARIOS POR PAGINACIÓN
  // ========================================
  async getAllUsuario(
    idUser: number,
    cliente: number,
    rol: number,
    page: number,
    limit: number,
  ): Promise<ApiResponseCommon> {
    try {
      const offset = (page - 1) * limit;
      const rolNum = Number(rol);
      const tenant = await this.tenantFilter.build(rol, cliente, 'u', 'IdCliente');
      if (tenant.sinAcceso) {
        return {
          data: [],
          paginated: {
            total: 0,
            page,
            limit,
            totalPages: 0,
          },
        };
      }

      const rolesVisibles = idsRolesVisiblesEnListado(rolNum);
      if (rolesVisibles !== 'all' && rolesVisibles.length === 0) {
        return {
          data: [],
          paginated: {
            total: 0,
            page,
            limit,
            totalPages: 0,
          },
        };
      }

      const rolesSql =
        rolesVisibles === 'all'
          ? ''
          : ` AND u.IdRol IN (${rolesVisibles.map(() => '?').join(', ')}) `;
      const rolesParams =
        rolesVisibles === 'all' ? [] : [...rolesVisibles];

      const excludeSelf = esRolAccesoGlobal(rolNum) ? '' : ' AND u.Id != ? ';
      const usuariosSql = `
SELECT
  u.Id AS Id,
  u.UserName AS UserName,
  u.Nombre AS Nombre,
  u.ApellidoPaterno AS ApellidoPaterno,
  u.ApellidoMaterno AS ApellidoMaterno,
  u.Telefono AS Telefono,
  u.UltimoLogin AS UltimoLogin,
  u.FotoPerfil AS FotoPerfil,
  u.FechaCreacion AS FechaCreacion,
  u.FechaActualizacion AS FechaActualizacion,
  u.Estatus AS estatus,
  u.IdRol AS IdRol,
  r.Nombre AS RolNombre,
  r.Descripcion AS RolDescripcion,
  u.IdCliente AS IdCliente,
  c.Nombre AS clienteNombre,
  c.ApellidoPaterno AS ApellidoPaternoCliente,
  c.ApellidoMaterno AS ApellidoMaternoCliente,
  c.Estatus AS EstatusCliente
FROM Usuarios u
INNER JOIN Roles r ON u.IdRol = r.Id
LEFT JOIN Clientes c ON u.IdCliente = c.Id
WHERE 1 = 1
${tenant.sql}
${rolesSql}
${excludeSelf}
ORDER BY u.Id DESC
LIMIT ? OFFSET ?`;

      const usuariosParams = [
        ...tenant.params,
        ...rolesParams,
        ...(excludeSelf ? [idUser] : []),
        limit,
        offset,
      ];
      const usuarios = await this.usuarioRepository.query(usuariosSql, usuariosParams);

      const totalSql = `
SELECT COUNT(*) AS total
FROM Usuarios u
INNER JOIN Clientes c ON u.IdCliente = c.Id
WHERE 1 = 1
${tenant.sql}
${rolesSql}
${excludeSelf}`;
      const totalParams = [
        ...tenant.params,
        ...rolesParams,
        ...(excludeSelf ? [idUser] : []),
      ];
      const totalResult = await this.usuarioRepository.query(totalSql, totalParams);

      const total = Number(totalResult[0]?.total || 0);

      const mapaSoluciones = this.puedeVerSoluciones(rol)
        ? await this.obtenerSolucionesPorUsuarios(usuarios.map((item) => Number(item.Id)))
        : null;

      const mapaDosFactor = puedeVerDosFactor(rol)
        ? await this.obtenerDosFactorPorUsuarios(usuarios.map((item) => Number(item.Id)))
        : null;

      const data = usuarios.map((item) => ({
        ...item,
        ...(mapaDosFactor ? { dosFactor: mapaDosFactor.get(Number(item.Id)) ?? DOS_FACTOR_INACTIVO } : {}),
        Id: Number(item.Id),
        IdRol: Number(item.IdRol),
        IdCliente: Number(item.IdCliente),
        ...(mapaSoluciones
          ? {
              Soluciones: (mapaSoluciones.get(Number(item.Id)) ?? []).map((s) => ({
                Id: s.id,
                Codigo: s.codigo,
                Nombre: s.nombre,
              })),
            }
          : {}),
      }));

      const result: ApiResponseCommon = {
        data: data,
        paginated: {
          total: total,
          page,
          limit,
          totalPages: Math.ceil(total / limit),
        },
      };

      return result;
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw new InternalServerErrorException({
        message: 'Ocurrió un error al obtener la paginación de usuarios.',
        error: (error as Error)?.message,
      });
    }
  }

  //Obtener todos los usuarios
  // ========================================
  // 🔹 OBTENER LISTADO DE USUARIOS
  // ========================================
  async getAllListUsuarios(cliente: number, rol: number): Promise<ApiResponseCommon> {
    try {
      const tenant = await this.tenantFilter.build(rol, cliente, 'u', 'IdCliente');
      if (tenant.sinAcceso) {
        return { data: [] };
      }

      const rolesVisibles = idsRolesVisiblesEnListado(Number(rol));
      if (rolesVisibles !== 'all' && rolesVisibles.length === 0) {
        return { data: [] };
      }

      const rolesSql =
        rolesVisibles === 'all'
          ? ''
          : ` AND u.IdRol IN (${rolesVisibles.map(() => '?').join(', ')}) `;
      const rolesParams =
        rolesVisibles === 'all' ? [] : [...rolesVisibles];

      const usuarios = await this.usuarioRepository.query(
        `
SELECT
  u.Id AS Id,
  u.UserName AS UserName,
  u.Nombre AS Nombre,
  u.ApellidoPaterno AS ApellidoPaterno,
  u.ApellidoMaterno AS ApellidoMaterno,
  u.Telefono AS Telefono,
  u.UltimoLogin AS UltimoLogin,
  u.FotoPerfil AS FotoPerfil,
  u.FechaCreacion AS FechaCreacion,
  u.FechaActualizacion AS FechaActualizacion,
  u.Estatus AS estatus,
  u.IdRol AS IdRol,
  r.Nombre AS RolNombre,
  r.Descripcion AS RolDescripcion,
  u.IdCliente AS IdCliente,
  c.Nombre AS clienteNombre,
  c.ApellidoPaterno AS ApellidoPaternoCliente,
  c.ApellidoMaterno AS ApellidoMaternoCliente,
  c.Estatus AS EstatusCliente
FROM Usuarios u
INNER JOIN Roles r ON u.IdRol = r.Id
LEFT JOIN Clientes c ON u.IdCliente = c.Id
WHERE u.Estatus = 1
${tenant.sql}
${rolesSql}
ORDER BY u.Id DESC
`,
        [...tenant.params, ...rolesParams],
      );

      const mapaSoluciones = this.puedeVerSoluciones(rol)
        ? await this.obtenerSolucionesPorUsuarios(usuarios.map((item) => Number(item.Id)))
        : null;

      const mapaDosFactor = puedeVerDosFactor(rol)
        ? await this.obtenerDosFactorPorUsuarios(usuarios.map((item) => Number(item.Id)))
        : null;

      const data = usuarios.map((item) => ({
        ...item,
        ...(mapaDosFactor ? { dosFactor: mapaDosFactor.get(Number(item.Id)) ?? DOS_FACTOR_INACTIVO } : {}),
        Id: Number(item.Id),
        IdRol: Number(item.IdRol),
        IdCliente: Number(item.IdCliente),
        ...(mapaSoluciones
          ? {
              Soluciones: (mapaSoluciones.get(Number(item.Id)) ?? []).map((s) => ({
                Id: s.id,
                Codigo: s.codigo,
                Nombre: s.nombre,
              })),
            }
          : {}),
      }));

      const result: ApiResponseCommon = {
        data: data,
      };
      return result;
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw new InternalServerErrorException({
        message: 'Ocurrió un error al obtener el listado de usuarios.',
        error: (error as Error)?.message,
      });
    }
  }

  // ========================================
  // 🔹 OBTENER LISTADO DE USUARIOS POR CLIENTE
  // ========================================
  async getAllListUsuariosCliente(
    idClienteParam: number,
    idClienteToken: number,
    rol: number,
  ): Promise<ApiResponseCommon> {
    try {
      const scope = await this.tenantFilter.idsClientePermitidos(
        rol,
        idClienteToken,
      );
      if (!this.tenantFilter.clienteVisibleEnScope(scope, idClienteParam)) {
        throw new ForbiddenException('Cliente fuera de alcance');
      }

      const rolesVisibles = idsRolesVisiblesEnListado(Number(rol));
      if (rolesVisibles !== 'all' && rolesVisibles.length === 0) {
        return { data: [] };
      }

      const usuarios = await this.usuarioRepository.find({
        where:
          rolesVisibles === 'all'
            ? { estatus: EstatusEnum.ACTIVO, idCliente: idClienteParam }
            : {
                estatus: EstatusEnum.ACTIVO,
                idCliente: idClienteParam,
                idRol: In([...rolesVisibles]),
              },
        order: { id: 'DESC' },
      });

      const usuariosSanitizados = usuarios.map(
        ({
          passwordHash,
          pinHash,
          tokenHash,
          tokenExpira,
          tokenHashAdmin,
          nivelAcceso,
          ...rest
        }) => ({
          ...rest,
          id: Number(rest.id),
          idRol: Number(rest.idRol),
          idCliente: Number(rest.idCliente),
        }),
      );

      return { data: usuariosSanitizados };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw new InternalServerErrorException({
        message:
          'Se produjo un error al intentar obtener los usuarios asociados al cliente.',
        error: (error as Error)?.message,
      });
    }
  }

  //Obtener el usuario por ID
  // ========================================
  // 🔹 OBTENER USUARIOS POR ID
  // ========================================
  async getUsuarioByID(id: number, cliente: number, rol: number) {
    try {
      let usuarioData;
      const rolNum = Number(rol);
      const selectUsuario = `
SELECT
  u.Id AS id,
  u.UserName AS userName,
  u.Nombre AS nombre,
  u.ApellidoPaterno AS apellidoPaterno,
  u.ApellidoMaterno AS apellidoMaterno,
  u.Telefono AS telefono,
  u.UltimoLogin AS ultimoLogin,
  u.FotoPerfil AS fotoPerfil,
  u.FechaCreacion AS fechaCreacion,
  u.FechaActualizacion AS fechaActualizacion,
  u.Estatus AS estatus,
  u.IdRol AS idRol,
  r.Nombre AS rolNombre,
  r.Descripcion AS rolDescripcion,
  u.IdCliente AS idCliente,
  c.Nombre AS clienteNombre,
  c.ApellidoPaterno AS apellidoPaternoCliente,
  c.ApellidoMaterno AS apellidoMaternoCliente,
  c.Estatus AS estatusCliente
FROM Usuarios u
INNER JOIN Roles r ON u.IdRol = r.Id
LEFT JOIN Clientes c ON u.IdCliente = c.Id`;

      if (esRolAccesoGlobal(rolNum)) {
        usuarioData = await this.usuarioRepository.query(
          `${selectUsuario}
WHERE u.Id = ?
ORDER BY u.Id DESC`,
          [id],
        );
      } else {
        const tenant = await this.tenantFilter.build(rol, cliente, 'u', 'IdCliente');
        if (tenant.sinAcceso) {
          usuarioData = [];
        } else {
          usuarioData = await this.usuarioRepository.query(
            `${selectUsuario}
WHERE u.Id = ?
${tenant.sql}
AND u.Estatus = 1
ORDER BY u.Id DESC`,
            [id, ...tenant.params],
          );
        }
      }

      if (usuarioData.length === 0) {
        throw new NotFoundException('Usuario no encontrado.');
      }
      const mapaSoluciones = this.puedeVerSoluciones(rol)
        ? await this.obtenerSolucionesPorUsuarios(usuarioData.map((item) => Number(item.id)))
        : null;
      const mapaDosFactor = puedeVerDosFactor(rol)
        ? await this.obtenerDosFactorPorUsuarios(usuarioData.map((item) => Number(item.id)))
        : null;
      const usuario = usuarioData.map((item) => ({
        ...item,
        ...(mapaDosFactor ? { dosFactor: mapaDosFactor.get(Number(item.id)) ?? DOS_FACTOR_INACTIVO } : {}),
        id: Number(item.id),
        idRol: Number(item.idRol),
        idCliente: Number(item.idCliente),
        ...(mapaSoluciones
          ? {
              soluciones: (mapaSoluciones.get(Number(item.id)) ?? []).map((s) => ({
                id: s.id,
                codigo: s.codigo,
                nombre: s.nombre,
              })),
            }
          : {}),
      }));

      const permisoData = await this.usuariosPermisosRepository.find({
        where: { idUsuario: id, estatus: 1 },
      });

      const permiso = permisoData.map((item) => ({
        ...item,
        id: Number(item.id),
        idUsuario: Number(item.idUsuario),
        idPermiso: Number(item.idPermiso),
      }));

      return { data: { usuario, permiso } };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw new InternalServerErrorException({
        message: 'Ocurrió un error al obtener al usuario.',
        error: (error as Error)?.message,
      });
    }
  }

  // ========================================
  // 🔹 INSTALACIONES ASIGNADAS AL USUARIO (UsuariosInstalaciones)
  // ========================================
  async getInstalacionesByUsuario(
    idUsuario: number,
    idClienteToken: number,
    rol: number,
  ): Promise<ApiResponseCommon> {
    try {
      await this.getUsuarioByID(idUsuario, idClienteToken, rol);

      const tenant = await this.tenantFilter.forTypeOrmIdCliente(
        rol,
        idClienteToken,
      );
      if (tenant.sinAcceso) {
        return { data: [] };
      }

      const qb = this.instalacionesRepository.createQueryBuilder('i');
      applyPaginadoBaseJoins(qb);
      applyPaginadoSelectBase(qb);
      applyPaginadoTodosTiposProducto(qb);

      qb.innerJoin(
        UsuariosInstalaciones,
        'ui',
        'ui.idInstalacion = i.id AND ui.idUsuario = :idUsuario AND ui.estatus = :uiEstatus',
        { idUsuario, uiEstatus: EstatusEnum.ACTIVO },
      )
        // Una instalación dada de baja ya no se puede asignar: si saliera aquí,
        // el front la reenviaría y la asignación entera respondería 400.
        .andWhere('i.estatus = :iEstatus', { iEstatus: EstatusEnum.ACTIVO })
        .orderBy('i.id', 'ASC');

      if (tenant.idCliente !== undefined) {
        if (typeof tenant.idCliente === 'number') {
          qb.andWhere('i.idCliente = :tenantIdCliente', {
            tenantIdCliente: tenant.idCliente,
          });
        } else {
          const ids = this.extractInValues(tenant.idCliente);
          qb.andWhere('i.idCliente IN (:...tenantIds)', { tenantIds: ids });
        }
      }

      const rows = await qb.getRawMany();

      return {
        data: rows.map((row) => mapInstalacionPaginadaPlana(row)),
      };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw new InternalServerErrorException({
        message: 'Ocurrió un error al obtener las instalaciones del usuario.',
        error: (error as Error)?.message,
      });
    }
  }

  private extractInValues(op: ReturnType<typeof In>): number[] {
    const anyOp = op as unknown as { value?: unknown };
    const raw = anyOp.value;
    if (Array.isArray(raw)) {
      return raw.map(Number);
    }
    return [];
  }

  // ========================================
  // 🔹 ASIGNAR INSTALACIONES A USUARIO (UsuariosInstalaciones)
  // ========================================
  async asignarInstalacionesUsuario(
    dto: AsignarUsuarioInstalacionesDto,
    actor: UsuarioAlcance,
  ): Promise<ApiCrudResponse> {
    const idActor = Number(actor.userId);
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    const usuarioRepo = queryRunner.manager.getRepository(Usuarios);
    const usuariosInstalacionesRepo =
      queryRunner.manager.getRepository(UsuariosInstalaciones);
    const instalacionesRepo = queryRunner.manager.getRepository(Instalaciones);

    try {
      // Asignar instalaciones es administrar al usuario: mismas reglas que editarlo.
      assertPuedeAdministrarUsuarios(actor.rol);
      await this.getUsuarioByID(dto.idUsuario, actor.idCliente, actor.rol);

      const usuario = await usuarioRepo.findOne({
        where: { id: dto.idUsuario },
      });
      if (!usuario) {
        throw new NotFoundException(
          `No se encontró un usuario con ID: ${dto.idUsuario}.`,
        );
      }
      await this.tenantFilter.assertClienteVisible(actor, Number(usuario.idCliente), 'Usuario');
      if (Number(usuario.id) !== Number(actor.userId)) {
        assertPuedeAsignarInstalaciones(actor.rol, Number(usuario.idRol));
      }

      const idsRecibidos = [
        ...new Set((dto.instalacionesIds ?? []).map(Number)),
      ];
      const idClienteUsuario = Number(usuario.idCliente);
      let instalacionesIdsUnicos = idsRecibidos;

      if (idsRecibidos.length > 0) {
        const instalaciones = await instalacionesRepo.find({
          where: {
            id: In(idsRecibidos),
            idCliente: idClienteUsuario,
            estatus: EstatusEnum.ACTIVO,
          },
        });
        const validas = new Set(instalaciones.map((i) => Number(i.id)));
        // Las que ya tenía asignadas y se dieron de baja (o cambiaron de
        // cliente) se quitan sin error: el front las reenvía con la lista.
        const yaAsignadas = new Set(
          (
            await usuariosInstalacionesRepo.find({
              where: { idUsuario: dto.idUsuario, estatus: 1 },
            })
          ).map((r) => Number(r.idInstalacion)),
        );
        const nuevasInvalidas = idsRecibidos.filter(
          (id) => !validas.has(id) && !yaAsignadas.has(id),
        );
        if (nuevasInvalidas.length > 0) {
          throw new BadRequestException(
            `Estas instalaciones no existen, no están activas o no pertenecen al cliente del usuario: ${nuevasInvalidas.join(', ')}.`,
          );
        }
        instalacionesIdsUnicos = idsRecibidos.filter((id) => validas.has(id));
      }

      await this.sincronizarRelacionesEstatus(
        usuariosInstalacionesRepo as Repository<{
          id: number;
          estatus: number;
          idUsuario: number;
        }>,
        dto.idUsuario,
        instalacionesIdsUnicos,
        (relacion) =>
          Number((relacion as UsuariosInstalaciones).idInstalacion),
        (idInstalacion) => ({
          idUsuario: dto.idUsuario,
          idInstalacion,
          estatus: 1,
        }),
      );

      await queryRunner.commitTransaction();

      const querylogger = {
        idUsuario: dto.idUsuario,
        instalacionesIds: instalacionesIdsUnicos,
      };
      await this.bitacoraLogger.logToBitacora(
        'Usuarios',
        `Se asignaron instalaciones al usuario con ID: ${dto.idUsuario}.`,
        'UPDATE',
        querylogger,
        idActor,
        EnumModulos.USUARIOS,
        EstatusEnumBitcora.SUCCESS,
      );

      return {
        status: 'success',
        message: 'Instalaciones asignadas correctamente',
        data: {
          id: dto.idUsuario,
          nombre: `${usuario.nombre} ${usuario.apellidoPaterno}`.trim() || '',
        },
      };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      const querylogger = {
        idUsuario: dto.idUsuario,
        instalacionesIds: dto.instalacionesIds,
      };
      await this.bitacoraLogger.logToBitacora(
        'Usuarios',
        `Error al asignar instalaciones al usuario con ID: ${dto.idUsuario}.`,
        'UPDATE',
        querylogger,
        idActor,
        EnumModulos.USUARIOS,
        EstatusEnumBitcora.ERROR,
        (error as Error)?.message,
      );
      if (error instanceof HttpException) {
        throw error;
      }
      throw new InternalServerErrorException({
        message: 'Ocurrió un error al asignar las instalaciones al usuario.',
        error: (error as Error)?.message,
      });
    } finally {
      await queryRunner.release();
    }
  }

  // ========================================
  // 🔹 CREACION DE USUARIOS (transacción)
  // ========================================
  async createUsuario(
    createUsuarioDto: CreateUsuarioDto,
    actor: UsuarioAlcance,
    fileFotoPerfil?: Express.Multer.File,
  ): Promise<ApiCrudResponse> {
    const idUser = String(actor.userId);
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    const usuarioRepo = queryRunner.manager.getRepository(Usuarios);
    const permisosRepo = queryRunner.manager.getRepository(UsuariosPermisos);
    const asignacionSolucionesRepo =
      queryRunner.manager.getRepository(AsignacionSoluciones);

    try {
      // Solo 1, 2, 3 y 6 crean usuarios, y en un cliente de su alcance (6: su árbol).
      assertPuedeAdministrarUsuarios(actor.rol);
      await this.tenantFilter.assertClienteDestino(actor, createUsuarioDto.idCliente);
      const idRol = resolveIdRolAsignable(actor.rol, createUsuarioDto.idRol, true) as number;

      const existUsuario = await usuarioRepo.findOne({
        where: { userName: createUsuarioDto.userName },
      });
      if (existUsuario) {
        throw new BadRequestException('El usuario ya se encuentra registrado.');
      }

      const clientesRepo = queryRunner.manager.getRepository(Clientes);
      const cliente = await clientesRepo.findOne({
        where: { id: createUsuarioDto.idCliente },
      });
      if (!cliente) {
        throw new BadRequestException('El cliente proporcionado no existe.');
      }

      const {
        permisosIds,
        solucionesIds = [],
        idRol: _idRolBody,
        fotoPerfil: dtoFotoPerfil,
        ...usuarioData
      } = createUsuarioDto;

      const permisosIdsUnicos = [...new Set(permisosIds ?? [])];
      const solucionesIdsUnicos = [...new Set(solucionesIds ?? [])];
      await this.assertPermisosAcotados(actor, permisosIdsUnicos, solucionesIdsUnicos, permisosRepo, asignacionSolucionesRepo);

      const urlFromBody = (v: string | null | undefined) =>
        v && String(v).trim() ? String(v).trim() : null;

      let fotoPerfil = urlFromBody(dtoFotoPerfil);

      if (fileFotoPerfil) {
        const { url } = await this.s3Service.uploadFile(
          fileFotoPerfil,
          'usuarios',
          Number(idUser),
          EnumModulos.USUARIOS,
        );
        fotoPerfil = url;
      }

      const hashedPassword = await bcrypt.hash(createUsuarioDto.passwordHash, 10);

      const newUser = usuarioRepo.create({
        ...usuarioData,
        idRol,
        ...(fotoPerfil != null ? { fotoPerfil } : {}),
        passwordHash: hashedPassword,
        emailConfirmado: 1,
        estatus: 1,
      });

      const userSave = await usuarioRepo.save(newUser);

      if (permisosIdsUnicos.length > 0) {
        const usuariosPermisos = permisosIdsUnicos.map((permisoId) =>
          permisosRepo.create({
            idUsuario: userSave.id,
            idPermiso: permisoId,
          }),
        );
        await permisosRepo.save(usuariosPermisos);
      }

      if (solucionesIdsUnicos.length > 0) {
        const solucionesRepo = queryRunner.manager.getRepository(Soluciones);
        const soluciones = await solucionesRepo.find({
          where: { id: In(solucionesIdsUnicos), estatus: 1 },
        });

        if (soluciones.length !== solucionesIdsUnicos.length) {
          throw new BadRequestException(
            'Una o más soluciones proporcionadas no existen.',
          );
        }

        const asignacionesSoluciones = solucionesIdsUnicos.map((idSolucion) =>
          asignacionSolucionesRepo.create({
            idUsuario: userSave.id,
            idSolucion,
          }),
        );
        await asignacionSolucionesRepo.save(asignacionesSoluciones);
      }

      await queryRunner.commitTransaction();

      const { passwordHash: _passwordHash, ...payloadBitacora } = createUsuarioDto;
      const querylogger = {
        ...payloadBitacora,
        idRol,
        permisosIds: permisosIdsUnicos,
        solucionesIds: solucionesIdsUnicos,
      };
      await this.bitacoraLogger.logToBitacora(
        'Usuarios',
        `Se ha creado un usuario con nombre: ${createUsuarioDto.nombre}.`,
        'CREATE',
        querylogger,
        Number(idUser),
        EnumModulos.USUARIOS,
        EstatusEnumBitcora.SUCCESS,
      );

      return {
        status: 'success',
        message: 'Usuario creado correctamente',
        data: {
          id: Number(userSave.id),
          nombre: `${userSave.nombre} ${userSave.apellidoPaterno}`.trim() || '',
        },
      };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      const querylogger = {
        userName: createUsuarioDto.userName,
        nombre: createUsuarioDto.nombre,
      };
      await this.bitacoraLogger.logToBitacora(
        'Usuarios',
        `Error al crear usuario: ${createUsuarioDto.nombre}.`,
        'CREATE',
        querylogger,
        Number(idUser),
        EnumModulos.USUARIOS,
        EstatusEnumBitcora.ERROR,
        (error as Error)?.message,
      );
      if (error instanceof HttpException) {
        throw error;
      }
      throw new InternalServerErrorException({
        message: 'Ocurrió un error al intentar crear el usuario.',
        error: (error as Error)?.message,
      });
    } finally {
      await queryRunner.release();
    }
  }

  // ========================================
  // 🔹 ACTUALIZAR MI CONTRASEÑA (usuario autenticado por token)
  // ========================================
  async updateContrasena(
    idUser: number,
    dto: UpdateUsuarioContrasena,
  ): Promise<ApiCrudResponse> {
    try {
      console.log('idUser', idUser);
      const usuario = await this.usuarioRepository.findOne({
        where: { id: idUser },
      });
      if (!usuario) {
        throw new NotFoundException(`No se encontró un usuario con ID: ${idUser}.`);
      }

      if (dto.passwordNueva !== dto.passwordNuevaConfirmacion) {
        throw new BadRequestException('La contraseña y la confirmación deben coincidir.');
      }

      const passwordActualValido = await bcrypt.compare(
        dto.passwordActual,
        usuario.passwordHash,
      );
      if (!passwordActualValido) {
        throw new BadRequestException('Credenciales inválidas.');
      }

      const hashedPassword = await bcrypt.hash(dto.passwordNueva, 10);
      const fechaActual = nowMexicoCityAsUtcDate();

      await this.usuarioRepository.update(idUser, {
        passwordHash: hashedPassword,
        actualizacionPassword: fechaActual,
        tokenRevocado: 1,
      });
      await this.authService.revokeAllRefreshSessionsForUser(idUser);

      const querylogger = { id: idUser };
      await this.bitacoraLogger.logToBitacora(
        'Usuarios',
        `Se ha actualizado la contraseña del usuario con ID: ${idUser}.`,
        'UPDATE',
        querylogger,
        idUser,
        EnumModulos.USUARIOS,
        EstatusEnumBitcora.SUCCESS,
      );

      return {
        status: 'success',
        message: 'La contraseña ha sido actualizada correctamente.',
        data: {
          id: idUser,
          nombre: `${usuario.nombre} ${usuario.apellidoPaterno}`.trim() || '',
        },
      };
    } catch (error) {
      const querylogger = { id: idUser };
      await this.bitacoraLogger.logToBitacora(
        'Usuarios',
        `Error al actualizar la contraseña del usuario con ID: ${idUser}.`,
        'UPDATE',
        querylogger,
        idUser,
        EnumModulos.USUARIOS,
        EstatusEnumBitcora.ERROR,
        (error as Error)?.message,
      );
      if (error instanceof HttpException) {
        throw error;
      }
      throw new InternalServerErrorException({
        message: 'Error al actualizar la contraseña.',
        error: (error as Error)?.message,
      });
    }
  }

  // ========================================
  // 🔹 CAMBIAR CONTRASEÑA SIN CONTRASEÑA ACTUAL (usuario autenticado por token)
  // ========================================
  async resetContrasena(
    targetUserId: number,
    actorUserId: number,
    dto: ResetUsuarioContrasenaDto,
    actorRol?: number,
  ): Promise<string> {
    try {
      const usuario = await this.usuarioRepository
        .createQueryBuilder('u')
        .addSelect('u.passwordHash')
        .where('u.id = :id', { id: targetUserId })
        .getOne();

      if (!usuario) {
        throw new BadRequestException('Usuario no encontrado');
      }

      // Cambiar la contraseña de otro no puede servir para tomar una cuenta de mayor jerarquía.
      if (actorRol != null && Number(targetUserId) !== Number(actorUserId)) {
        assertJerarquiaUsuarioDestino(actorRol, Number(usuario.idRol));
      }

      if (dto.passwordNueva !== dto.passwordConfirmacion) {
        throw new BadRequestException(
          'La contraseña y la confirmación deben coincidir.',
        );
      }

      const isSamePassword = await bcrypt.compare(
        dto.passwordNueva,
        usuario.passwordHash,
      );
      if (isSamePassword) {
        throw new BadRequestException(
          'La nueva contraseña no puede ser igual a la anterior.',
        );
      }

      const hashedPassword = await bcrypt.hash(dto.passwordNueva, 10);
      await this.usuarioRepository.update(usuario.id, {
        passwordHash: hashedPassword,
        tokenRevocado: 1,
      });
      await this.authService.revokeAllRefreshSessionsForUser(usuario.id);

      await this.bitacoraLogger.logToBitacora(
        'Usuarios',
        `Se ha actualizado la contraseña del usuario con ID: ${usuario.id}.`,
        'UPDATE',
        { id: usuario.id },
        actorUserId,
        EnumModulos.USUARIOS,
        EstatusEnumBitcora.SUCCESS,
      );

      return `La contraseña del usuario ${usuario.nombre} ha sido actualizada exitosamente.`;
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw new InternalServerErrorException({
        message: 'Ocurrió un error al actualizar contraseña del usuario.',
        error: (error as Error)?.message,
      });
    }
  }

  // ========================================
  // 🔹 CREAR O ACTUALIZAR MI NIP (usuario autenticado por token)
  // ========================================
  async createMyPin(idUser: number, dto: UpdateMiPinDto): Promise<ApiCrudResponse> {
    try {
      const usuario = await this.usuarioRepository.findOne({
        where: { id: idUser, estatus: 1 },
      });
      if (!usuario) {
        throw new NotFoundException(`No se encontró un usuario con ID: ${idUser}.`);
      }

      const hashedPin = await bcrypt.hash(dto.pinHash, 10);
      const fechaActual = nowMexicoCityAsUtcDate();

      await this.usuarioRepository.update(idUser, {
        pinHash: hashedPin,
        actualizacionPin: fechaActual,
      });

      const querylogger = { id: idUser };
      await this.bitacoraLogger.logToBitacora(
        'Usuarios',
        `Se ha actualizado el NIP del usuario con ID: ${idUser}.`,
        'UPDATE',
        querylogger,
        idUser,
        EnumModulos.USUARIOS,
        EstatusEnumBitcora.SUCCESS,
      );

      return {
        status: 'success',
        message: 'El NIP ha sido actualizado correctamente.',
        data: {
          id: idUser,
          nombre: `${usuario.nombre} ${usuario.apellidoPaterno}`.trim() || '',
        },
      };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw new InternalServerErrorException({
        message: 'Error al actualizar el NIP.',
        error: (error as Error)?.message,
      });
    }
  }

  // ========================================
  // 🔹 REGISTRAR IdFaceAuth (solo columna; usuario del token)
  // ========================================
  async setIdFaceAuth(idUser: number, dto: SetFaceAuthDto): Promise<ApiCrudResponse> {
    try {
      const usuario = await this.usuarioRepository.findOne({
        where: { id: idUser, estatus: 1 },
      });
      if (!usuario) {
        throw new NotFoundException(`No se encontró un usuario con ID: ${idUser}.`);
      }

      if (usuario.idFaceAuth != null) {
        throw new BadRequestException('El usuario ya tiene un rostro afiliado.');
      }

      await this.usuarioRepository.update(idUser, {
        idFaceAuth: dto.idFaceAuth,
      });

      const querylogger = { id: idUser, idFaceAuth: dto.idFaceAuth };
      await this.bitacoraLogger.logToBitacora(
        'Usuarios',
        `Se ha registrado IdFaceAuth para el usuario con ID: ${idUser}.`,
        'UPDATE',
        querylogger,
        idUser,
        EnumModulos.USUARIOS,
        EstatusEnumBitcora.SUCCESS,
      );

      return {
        status: 'success',
        message: 'Face Auth ha sido registrado correctamente.',
        data: {
          id: idUser,
          nombre: `${usuario.nombre} ${usuario.apellidoPaterno}`.trim() || '',
        },
      };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw new InternalServerErrorException({
        message: 'Error al registrar Face Auth.',
        error: (error as Error)?.message,
      });
    }
  }

  // ========================================
  // 🔹 IDS ACTIVOS DE UNA RELACIÓN (permisos / soluciones del usuario)
  // ========================================
  /** Jefe de monitoreo y cliente solo otorgan permisos y soluciones que ellos tienen. */
  private async assertPermisosAcotados(
    actor: UsuarioAlcance,
    permisosIds: number[],
    solucionesIds: number[],
    permisosRepo: Repository<UsuariosPermisos>,
    solucionesRepo: Repository<AsignacionSoluciones>,
  ): Promise<void> {
    if (!ROLES_PERMISOS_ACOTADOS.includes(Number(actor.rol))) return;
    if (permisosIds.length) {
      assertSubconjunto(permisosIds, await this.idsRelacionActivos(permisosRepo, Number(actor.userId), 'idPermiso'), 'permisos');
    }
    if (solucionesIds.length) {
      assertSubconjunto(solucionesIds, await this.idsRelacionActivos(solucionesRepo, Number(actor.userId), 'idSolucion'), 'soluciones');
    }
  }

  private async idsRelacionActivos(
    repo: Repository<UsuariosPermisos> | Repository<AsignacionSoluciones>,
    idUsuario: number,
    columna: 'idPermiso' | 'idSolucion',
  ): Promise<number[]> {
    const filas = await (repo as unknown as Repository<ObjectLiteral>).find({
      where: { idUsuario, estatus: 1 },
    });
    return filas.map((f) => Number(f[columna]));
  }

  // ========================================
  // 🔹 SINCRONIZAR RELACIONES POR ESTATUS
  // ========================================
  private async sincronizarRelacionesEstatus(
    repo: Repository<{
      id: number;
      estatus: number;
      idUsuario: number;
    }>,
    idUsuario: number,
    idsRecibidos: number[],
    obtenerIdRelacion: (relacion: {
      id: number;
      estatus: number;
      idUsuario: number;
    }) => number,
    crearRelacion: (idRelacion: number) => {
      idUsuario: number;
      estatus: number;
      [key: string]: number;
    },
  ): Promise<void> {
    const nuevaLista = [...new Set(idsRecibidos.map(Number))];
    const nuevaSet = new Set(nuevaLista);

    const relacionesExistentes = await repo.find({
      where: { idUsuario },
    });

    const existentesMap = new Map(
      relacionesExistentes.map((relacion) => [obtenerIdRelacion(relacion), relacion]),
    );

    const todosIds = new Set([...nuevaLista, ...existentesMap.keys()]);

    for (const idRelacion of todosIds) {
      const debeEstarActivo = nuevaSet.has(idRelacion);
      const relacionExistente = existentesMap.get(idRelacion);

      if (debeEstarActivo && relacionExistente) {
        if (relacionExistente.estatus === 0) {
          await repo.update(relacionExistente.id, { estatus: 1 });
        }
        continue;
      }

      if (debeEstarActivo && !relacionExistente) {
        await repo.save(repo.create(crearRelacion(idRelacion)));
        continue;
      }

      if (!debeEstarActivo && relacionExistente?.estatus === 1) {
        await repo.update(relacionExistente.id, { estatus: 0 });
      }
    }
  }

  // ========================================
  // 🔹 ACTUALIZAR DATOS DEL USUARIO (transacción)
  // ========================================
  async updateUsuario(
    id: number,
    updateUsuarioDto: UpdateUsuarioDto,
    actor: UsuarioAlcance,
    fileFotoPerfil?: Express.Multer.File,
  ): Promise<ApiCrudResponse> {
    const idUser = String(actor.userId);
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    const usuarioRepo = queryRunner.manager.getRepository(Usuarios);
    const permisosRepo = queryRunner.manager.getRepository(UsuariosPermisos);
    const asignacionSolucionesRepo =
      queryRunner.manager.getRepository(AsignacionSoluciones);

    try {
      const usuario = await usuarioRepo.findOne({ where: { id } });
      if (!usuario) {
        throw new NotFoundException(`No se encontró un usuario con ID: ${id}.`);
      }

      const {
        permisosIds,
        solucionesIds,
        idRol: idRolBody,
        fotoPerfil: dtoFotoPerfil,
        ...restUpdate
      } = updateUsuarioDto;

      let idRolResolved: number | undefined;
      if (Number(id) === Number(actor.userId)) {
        // Editarse a sí mismo: cualquier rol, sin cambiar rol, cliente, permisos ni soluciones.
        const cambiaPermisosOSoluciones =
          (Array.isArray(permisosIds) &&
            difiereConjunto(permisosIds, await this.idsRelacionActivos(permisosRepo, id, 'idPermiso'))) ||
          (Array.isArray(solucionesIds) &&
            difiereConjunto(solucionesIds, await this.idsRelacionActivos(asignacionSolucionesRepo, id, 'idSolucion')));
        assertEdicionPropia({
          rolActor: actor.rol,
          idRolActual: Number(usuario.idRol),
          idClienteActual: Number(usuario.idCliente),
          idRolBody,
          idClienteBody: updateUsuarioDto.idCliente,
          cambiaPermisosOSoluciones,
        });
        idRolResolved = undefined;
        delete restUpdate.idCliente;
      } else {
        // Editar a otro: 1, 2, 3 y 6; el usuario debe estar en su alcance (404) y no
        // tener un rol de mayor jerarquía (403); el cliente nuevo, en su alcance (403).
        assertPuedeAdministrarUsuarios(actor.rol);
        await this.tenantFilter.assertClienteVisible(actor, Number(usuario.idCliente), 'Usuario');
        assertJerarquiaUsuarioDestino(actor.rol, Number(usuario.idRol));
        idRolResolved = resolveIdRolAsignable(actor.rol, idRolBody, false);
        await this.assertPermisosAcotados(
          actor,
          Array.isArray(permisosIds) ? permisosIds : [],
          Array.isArray(solucionesIds) ? solucionesIds : [],
          permisosRepo,
          asignacionSolucionesRepo,
        );
        if (updateUsuarioDto.idCliente) {
          await this.tenantFilter.assertClienteDestino(actor, Number(updateUsuarioDto.idCliente));
          try {
            await this.clientesService.getOneCliente(Number(updateUsuarioDto.idCliente));
          } catch {
            throw new BadRequestException('No se encontró el cliente especificado.');
          }
        }
      }

      const usuarioData: Record<string, unknown> = {
        ...restUpdate,
        ...(idRolResolved !== undefined ? { idRol: idRolResolved } : {}),
        emailConfirmado: EstatusEnum.ACTIVO,
      };

      delete usuarioData.passwordHash;
      delete usuarioData.actualizacionPassword;

      if (fileFotoPerfil) {
        const { url } = await this.s3Service.updateFile(
          usuario.fotoPerfil,
          fileFotoPerfil,
          'usuarios',
          Number(idUser),
          EnumModulos.USUARIOS,
        );
        usuarioData.fotoPerfil = url;
      } else if (dtoFotoPerfil !== undefined) {
        usuarioData.fotoPerfil = dtoFotoPerfil;
      }

      const usuarioDataLimpio = Object.fromEntries(
        Object.entries(usuarioData).filter(([, v]) => v !== undefined),
      );

      await usuarioRepo.update(id, usuarioDataLimpio);

      if (Array.isArray(permisosIds)) {
        await this.sincronizarRelacionesEstatus(
          permisosRepo as Repository<{
            id: number;
            estatus: number;
            idUsuario: number;
          }>,
          id,
          permisosIds,
          (relacion) => Number((relacion as UsuariosPermisos).idPermiso),
          (idPermiso) => ({ idUsuario: id, idPermiso, estatus: 1 }),
        );
      }

      if (Array.isArray(solucionesIds)) {
        await this.sincronizarRelacionesEstatus(
          asignacionSolucionesRepo as Repository<{
            id: number;
            estatus: number;
            idUsuario: number;
          }>,
          id,
          solucionesIds,
          (relacion) => Number((relacion as AsignacionSoluciones).idSolucion),
          (idSolucion) => ({ idUsuario: id, idSolucion, estatus: 1 }),
        );
      }

      await queryRunner.commitTransaction();

      const newUser = await this.usuarioRepository.findOne({
        where: { id },
      });
      const querylogger = {
        id,
        nombre: updateUsuarioDto.nombre,
        idRol: updateUsuarioDto.idRol,
        idCliente: updateUsuarioDto.idCliente,
      };
      await this.bitacoraLogger.logToBitacora(
        'Usuarios',
        `Se actualizó el usuario: ${newUser?.nombre ?? usuario.nombre} con ID: ${id}.`,
        'UPDATE',
        querylogger,
        Number(idUser),
        EnumModulos.USUARIOS,
        EstatusEnumBitcora.SUCCESS,
      );

      return {
        status: 'success',
        message: 'El usuario ha sido actualizado correctamente.',
        data: {
          id,
          nombre:
            `${newUser?.nombre ?? usuario.nombre} ${newUser?.apellidoPaterno ?? usuario.apellidoPaterno}`.trim() ||
            '',
        },
      };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      const querylogger = { id, nombre: updateUsuarioDto.nombre };
      await this.bitacoraLogger.logToBitacora(
        'Usuarios',
        `Error al actualizar usuario con ID: ${id}.`,
        'UPDATE',
        querylogger,
        Number(idUser),
        EnumModulos.USUARIOS,
        EstatusEnumBitcora.ERROR,
        (error as Error)?.message,
      );
      if (error instanceof HttpException) {
        throw error;
      }
      throw new InternalServerErrorException({
        message: 'Error al actualizar el usuario.',
        error: (error as Error)?.message,
      });
    } finally {
      await queryRunner.release();
    }
  }

  // ========================================
  // 🔹 ACTUALIZAR ESTATUS DEL USUARIO
  // ========================================
  async updateUsuarioEstatus(id: number, actor: UsuarioAlcance, estatusPedido?: unknown): Promise<ApiCrudResponse> {
    const idUser = Number(actor.userId);
    try {
      assertPuedeAdministrarUsuarios(actor.rol);
      if (Number(id) === idUser) {
        throw new ForbiddenException('No puedes cambiar tu propio estatus');
      }
      const usuario = await this.usuarioRepository.findOne({
        where: { id: id },
      });
      if (!usuario) {
        throw new NotFoundException(`No se encontró un usuario con ID: ${id}.`);
      }
      await this.tenantFilter.assertClienteVisible(actor, Number(usuario.idCliente), 'Usuario');
      assertJerarquiaUsuarioDestino(actor.rol, Number(usuario.idRol));
      const estatusAnterior = Number(usuario.estatus) === 1 ? 1 : 0;
      const estatus = resolveEstatusUsuario(estatusAnterior, estatusPedido);
      if (estatus === estatusAnterior) {
        // Ya estaba así (p. ej. una lista sin actualizar): no se cambia nada.
        return {
          status: 'success',
          message: `El usuario ya estaba ${estatus === 1 ? 'activo' : 'inactivo'}.`,
          estatus: { estatus },
          data: { id, nombre: `${usuario.nombre} ${usuario.apellidoPaterno ?? ''}`.trim() },
        };
      }

      await this.usuarioRepository.update(id, { estatus });
      if (estatus === 0) {
        await this.authService.revokeAllRefreshSessionsForUser(id);
      }
      const usuarioResult = await this.usuarioRepository.findOne({
        where: { id: id },
      });
      if (!usuarioResult) {
        throw new NotFoundException(`No se encontró un usuario con ID: ${id}.`);
      }
      //-----Registro en la bitacora----- SUCCESS
      const querylogger = { id, estatusAnterior, estatus };
      await this.bitacoraLogger.logToBitacora(
        'Usuarios',
        `Se cambió el estatus del usuario ${usuarioResult.nombre} con ID: ${id} a estatus: ${estatus}.`,
        'UPDATE',
        querylogger,
        idUser,
        EnumModulos.USUARIOS,
        EstatusEnumBitcora.SUCCESS,
      );

      //Api Response
      const result: ApiCrudResponse = {
        status: 'success',
        message: 'El estatus del usuario ha sido actualizado correctamente.',
        estatus: {
          estatus: estatus,
        },
        data: {
          id: id,
          nombre: `${usuarioResult.nombre} ${usuarioResult.apellidoPaterno} ` || '',
        },
      };
      return result;
    } catch (error) {
      //-----Registro en la bitacora----- ERROR
      const querylogger = { id };
      await this.bitacoraLogger.logToBitacora(
        'Usuarios',
        `No se pudo cambiar el estatus del usuario con ID: ${id}.`,
        'UPDATE',
        querylogger,
        idUser,
        EnumModulos.USUARIOS,
        EstatusEnumBitcora.ERROR,
        (error as Error)?.message,
      );

      if (error instanceof HttpException) {
        throw error;
      }
      throw new InternalServerErrorException({
        message: 'No se pudo actualizar el estatus del usuario.',
        error: (error as Error)?.message,
      });
    }
  }

  /** Cambia el correo (= UserName, el acceso) de un usuario. Solo SA, Dev y Admin. */
  async updateUsuarioCorreo(id: number, correo: string, actor: UsuarioAlcance): Promise<ApiCrudResponse> {
    const idUser = Number(actor.userId);
    const nuevo = String(correo ?? '').trim().toLowerCase();
    let anterior: string | undefined;
    try {
      assertPuedeCambiarCorreo(actor.rol);
      const usuario = await this.usuarioRepository.findOne({ where: { id } });
      if (!usuario) {
        throw new NotFoundException(`No se encontró un usuario con ID: ${id}.`);
      }
      await this.tenantFilter.assertClienteVisible(actor, Number(usuario.idCliente), 'Usuario');
      assertJerarquiaUsuarioDestino(actor.rol, Number(usuario.idRol));
      anterior = usuario.userName;
      if (String(anterior ?? '').trim().toLowerCase() === nuevo) {
        throw new BadRequestException('El correo nuevo es igual al actual.');
      }
      const ocupado = await this.usuarioRepository.findOne({ where: { userName: nuevo } });
      if (ocupado && Number(ocupado.id) !== Number(id)) {
        throw new ConflictException('Ese correo ya lo usa otro usuario.');
      }

      await this.usuarioRepository.update(id, { userName: nuevo });
      // Las sesiones abiertas se cierran: vuelve a entrar con el correo nuevo.
      await this.authService.revokeAllRefreshSessionsForUser(id);

      await this.bitacoraLogger.logToBitacora(
        'Usuarios',
        `Se cambió el correo del usuario ${usuario.nombre} con ID: ${id}.`,
        'UPDATE',
        { id, correoAnterior: anterior, correoNuevo: nuevo },
        idUser,
        EnumModulos.USUARIOS,
        EstatusEnumBitcora.SUCCESS,
      );

      const nombre = `${usuario.nombre ?? ''} ${usuario.apellidoPaterno ?? ''}`.trim();
      const avisos = await Promise.allSettled([
        this.emailService.enviar({ para: [nuevo], asunto: 'Tu correo de acceso a Next cambió', html: htmlAvisoCambioCorreo(nombre, String(anterior), nuevo, false) }),
        ...(anterior && anterior.includes('@')
          ? [this.emailService.enviar({ para: [anterior], asunto: 'Tu correo de acceso a Next cambió', html: htmlAvisoCambioCorreo(nombre, anterior, nuevo, true) })]
          : []),
      ]);
      const avisoEnviado = avisos.every((a) => a.status === 'fulfilled');

      return {
        status: 'success',
        message: avisoEnviado
          ? 'El correo del usuario se actualizó y se le avisó.'
          : 'El correo del usuario se actualizó, pero no se pudo enviar el aviso por correo.',
        data: { id, nombre, correoAnterior: anterior, correo: nuevo, avisoEnviado },
      } as ApiCrudResponse;
    } catch (error) {
      await this.bitacoraLogger.logToBitacora(
        'Usuarios',
        `No se pudo cambiar el correo del usuario con ID: ${id}.`,
        'UPDATE',
        { id, correoAnterior: anterior, correoNuevo: nuevo },
        idUser,
        EnumModulos.USUARIOS,
        EstatusEnumBitcora.ERROR,
        (error as Error)?.message,
      );
      if (error instanceof HttpException) {
        throw error;
      }
      throw new InternalServerErrorException({
        message: 'No se pudo actualizar el correo del usuario.',
        error: (error as Error)?.message,
      });
    }
  }

}
