import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ModuleRef } from '@nestjs/core';
import { DataSource, FindOptionsWhere, In, Repository } from 'typeorm';
import { Geocercas } from 'src/entities/Geocercas';
import { ProductosGeocerca } from 'src/entities/ProductosGeocerca';
import { vehiculosLigados } from 'src/productos/vehiculos-ligados.util';
import { Clientes } from 'src/entities/Clientes';
import { Instalaciones } from 'src/entities/Instalaciones';
import { Productos } from 'src/entities/Productos';
import { Usuarios } from 'src/entities/Usuarios';
import { BitacoraLoggerService } from 'src/bitacora/bitacora.service';
import { TenantFilterService, type UsuarioAlcance } from 'src/common/tenant-filter/tenant-filter.service';
import { MonitoreoGateway } from 'src/monitoreo/monitoreo.gateway';
import {
  geocercasNoHabilitadas,
  requierePermisoGeocercas,
  validarGeometriaGeocerca,
} from './geometria-geocerca.util';
import {
  ApiCrudResponse,
  ApiResponseCommon,
  EstatusEnumBitcora,
} from 'src/common/ApiResponse';
import {
  EnumModulos,
  EnumRoles,
  EstatusEnum,
} from 'src/common/estatus.enum';
import { CreateGeocercaDto } from './dto/create-geocerca.dto';
import { UpdateGeocercaDto } from './dto/update-geocerca.dto';
import {
  mapGeocercaPlano,
  RELACIONES_GEOCERCA,
} from './map-geocercas.util';


@Injectable()
export class GeocercasService {
  constructor(
    @InjectRepository(Geocercas)
    private readonly repository: Repository<Geocercas>,
    @InjectRepository(Clientes)
    private readonly clientesRepo: Repository<Clientes>,
    @InjectRepository(Instalaciones)
    private readonly instalacionesRepo: Repository<Instalaciones>,
    @InjectRepository(Usuarios)
    private readonly usuariosRepo: Repository<Usuarios>,
    private readonly dataSource: DataSource,
    private readonly bitacoraLogger: BitacoraLoggerService,
    private readonly tenantFilter: TenantFilterService,
    private readonly moduleRef: ModuleRef,
  ) {}

  /**
   * Roles 6/7/9: cada vehículo debe tener una instalación activa con
   * `GeocercasApp` (el permiso es por unidad). Sin vehículos, 403.
   */
  private async assertPermisoVehiculos(rol: number, idsProducto: number[], sinVehiculos: string): Promise<void> {
    if (!requierePermisoGeocercas(rol)) return;
    const ids = [...new Set(idsProducto.map(Number))];
    if (!ids.length) throw geocercasNoHabilitadas(sinVehiculos);
    const filas: Array<{ id: string }> = await this.dataSource.query(
      'SELECT DISTINCT IdProducto AS id FROM Instalaciones WHERE IdProducto IN (?) AND Estatus = 1 AND GeocercasApp = 1',
      [ids],
    );
    const conPermiso = new Set(filas.map((f) => Number(f.id)));
    if (ids.some((id) => !conPermiso.has(id))) throw geocercasNoHabilitadas();
  }

  /**
   * Usuarios limitados a instalaciones (7/9): solo asocian o quitan vehículos de
   * sus instalaciones asignadas. Si no, 403.
   */
  private async assertVehiculosEnAsignacion(user: UsuarioAlcance, idsProducto: number[]): Promise<void> {
    if (!idsProducto.length || !this.tenantFilter.esPorAsignacion(user.rol)) return;
    const filas: Array<{ id: string }> = await this.dataSource.query(
      `SELECT DISTINCT i.IdProducto AS id
         FROM UsuariosInstalaciones ui JOIN Instalaciones i ON i.Id = ui.IdInstalacion
        WHERE ui.IdUsuario = ? AND ui.Estatus = 1`,
      [user.userId],
    );
    const propios = new Set(filas.map((f) => Number(f.id)));
    if (idsProducto.some((id) => !propios.has(Number(id)))) {
      throw new ForbiddenException({
        message: 'Solo puedes asociar o quitar vehículos de tus instalaciones asignadas',
        codigo: 'VEHICULO_FUERA_DE_ALCANCE',
      });
    }
  }

  /**
   * Reenvía por el socket el ítem de cada instalación activa de esos vehículos,
   * para que su texto `geocercas` se actualice. No espera ni falla.
   */
  private refrescarVehiculos(idsProducto: number[]): void {
    const ids = [...new Set(idsProducto.map(Number).filter((n) => n > 0))];
    if (!ids.length) return;
    void (async () => {
      try {
        const gateway = this.moduleRef.get(MonitoreoGateway, { strict: false });
        const filas: Array<{ id: string }> = await this.dataSource.query(
          'SELECT Id AS id FROM Instalaciones WHERE IdProducto IN (?) AND Estatus = 1',
          [ids],
        );
        for (const f of filas) await gateway.notificarInstalacion(Number(f.id));
      } catch {
        // El socket es aviso: si no está, la App se entera al reconectar o con la siguiente posición.
      }
    })();
  }

  private async assertClienteExiste(idCliente: number): Promise<void> {
    const cliente = await this.clientesRepo.findOne({
      where: { id: idCliente },
    });
    if (!cliente) {
      throw new BadRequestException('IdCliente no existe');
    }
  }

  /**
   * Vehículos que pide el cuerpo: `idsProducto` (lista definitiva) o, por
   * compatibilidad, `idProducto` / `idInstalacion` (obsoletos, uno solo).
   * `undefined` = no se envió nada (en la edición, no cambian).
   */
  private async vehiculosEnviados(dto: {
    idsProducto?: number[];
    idProducto?: number | null;
    idInstalacion?: number | null;
  }): Promise<number[] | undefined> {
    if (Array.isArray(dto.idsProducto)) {
      return [...new Set(dto.idsProducto.map(Number).filter((n) => n > 0))];
    }
    if (dto.idProducto !== undefined) {
      return dto.idProducto === null ? [] : [Number(dto.idProducto)];
    }
    if (dto.idInstalacion !== undefined) {
      if (dto.idInstalacion === null) return [];
      const instalacion = await this.instalacionesRepo.findOne({
        where: { id: dto.idInstalacion },
        select: { id: true, idProducto: true },
      });
      if (!instalacion) {
        throw new BadRequestException('IdInstalacion no existe');
      }
      return [Number(instalacion.idProducto)];
    }
    return undefined;
  }

  /** Cada vehículo es del cliente de la geocerca o de uno de sus hijos (`spGetClientes`). */
  private async assertVehiculosDelCliente(idCliente: number, idsProducto: number[]): Promise<void> {
    if (!idsProducto.length) return;
    const familia = await this.tenantFilter.getClienteHijosIds(idCliente);
    const encontrados = await this.instalacionesRepo.manager.count(Productos, {
      where: { id: In(idsProducto), idCliente: In(familia) },
    });
    if (encontrados !== idsProducto.length) {
      throw new BadRequestException(
        'Uno o más vehículos no existen o no son del cliente de la geocerca ni de sus clientes hijos',
      );
    }
  }

  /** Lista definitiva de vehículos de la geocerca: reactivar / crear / desactivar. */
  private async sincronizarVehiculos(
    repo: Repository<ProductosGeocerca>,
    idGeocerca: number,
    idsProducto: number[],
  ): Promise<void> {
    const nuevos = new Set(idsProducto.map(Number));
    const existentes = await repo.find({ where: { idGeocerca } });
    const porProducto = new Map(existentes.map((l) => [Number(l.idProducto), l]));
    for (const idProducto of nuevos) {
      const liga = porProducto.get(idProducto);
      if (!liga) {
        await repo.save(repo.create({ idGeocerca, idProducto, estatus: EstatusEnum.ACTIVO }));
      } else if (Number(liga.estatus) !== EstatusEnum.ACTIVO) {
        await repo.update(liga.id, { estatus: EstatusEnum.ACTIVO });
      }
    }
    for (const liga of existentes) {
      if (!nuevos.has(Number(liga.idProducto)) && Number(liga.estatus) === EstatusEnum.ACTIVO) {
        await repo.update(liga.id, { estatus: EstatusEnum.INACTIVO });
      }
    }
  }

  private vehiculosActivos(g: Geocercas): number[] {
    return (g.productosGeocerca ?? [])
      .filter((l) => Number(l.estatus) === EstatusEnum.ACTIVO)
      .map((l) => Number(l.idProducto));
  }

  private async mapear(items: Geocercas[]) {
    const vehiculos = await vehiculosLigados(this.dataSource.manager, items.flatMap((g) => this.vehiculosActivos(g)));
    return items.map((g) => mapGeocercaPlano(g, this.vehiculosActivos(g).map((id) => vehiculos.get(id)!)));
  }

  /**
   * Cliente de la geocerca nueva. Monitoreo y administración (alcance global)
   * deben asignarla a un cliente; un acceso del cliente la deja en su cliente
   * (o en uno de sus hijos, si lo indica).
   */
  private async resolveIdClienteCreate(
    rol: number,
    idClienteToken: number,
    idClienteDto?: number,
    idsProducto: number[] = [],
  ): Promise<number> {
    const scope = await this.tenantFilter.idsClientePermitidos(rol, idClienteToken);
    if (idClienteDto == null) {
      if (scope === 'all') {
        // Sin idCliente se toma el del dueño de los vehículos (uno solo).
        const duenos: Array<{ idCliente: string }> = idsProducto.length
          ? await this.dataSource.query('SELECT DISTINCT IdCliente AS idCliente FROM Productos WHERE Id IN (?)', [idsProducto])
          : [];
        if (duenos.length !== 1) {
          throw new BadRequestException(
            duenos.length
              ? 'Los vehículos son de clientes distintos: indica idCliente'
              : 'idCliente es obligatorio: la geocerca se asigna a un cliente (o manda idsProducto de un solo cliente)',
          );
        }
        return Number(duenos[0].idCliente);
      }
      return Number(idClienteToken);
    }
    await this.assertClienteExiste(idClienteDto);
    if (!this.tenantFilter.clienteVisibleEnScope(scope, idClienteDto)) {
      throw new ForbiddenException('No puedes crear geocercas para ese cliente');
    }
    return Number(idClienteDto);
  }

  private async resolveIdClienteUpdate(
    rol: number,
    idClienteToken: number,
    idClienteActual: number,
    idClienteDto?: number,
  ): Promise<number> {
    if (idClienteDto === undefined || Number(idClienteDto) === Number(idClienteActual)) {
      return Number(idClienteActual);
    }
    await this.assertClienteExiste(idClienteDto);
    const scope = await this.tenantFilter.idsClientePermitidos(rol, idClienteToken);
    if (!this.tenantFilter.clienteVisibleEnScope(scope, idClienteDto)) {
      throw new ForbiddenException('No puedes reasignar la geocerca a ese cliente');
    }
    return Number(idClienteDto);
  }

  private async findVisibleOrFail(
    id: number,
    idClienteToken: number,
    rol: number,
  ): Promise<Geocercas> {
    const tenant = await this.tenantFilter.forTypeOrmIdCliente(
      rol,
      idClienteToken,
    );
    if (tenant.sinAcceso) {
      throw new NotFoundException('Geocerca no encontrada');
    }

    const where: FindOptionsWhere<Geocercas> = {
      id,
      ...(tenant.idCliente !== undefined
        ? { idCliente: tenant.idCliente }
        : {}),
    };

    const entity = await this.repository.findOne({
      where,
      relations: [...RELACIONES_GEOCERCA],
    });
    if (!entity) {
      throw new NotFoundException('Geocerca no encontrada');
    }
    return entity;
  }

  async create(
    dto: CreateGeocercaDto,
    idClienteToken: number,
    rol: number,
    idUser: number,
  ): Promise<ApiCrudResponse> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      validarGeometriaGeocerca(dto.geocerca);
      const idsProducto = (await this.vehiculosEnviados(dto)) ?? [];
      const idCliente = await this.resolveIdClienteCreate(
        rol,
        idClienteToken,
        dto.idCliente,
        idsProducto,
      );
      await this.assertPermisoVehiculos(rol, idsProducto, 'Liga al menos una unidad con geocercas habilitadas desde la App');
      await this.assertVehiculosDelCliente(idCliente, idsProducto);
      await this.assertVehiculosEnAsignacion({ userId: idUser, idCliente: idClienteToken, rol }, idsProducto);

      const geocercaRepo = queryRunner.manager.getRepository(Geocercas);
      const ligasRepo = queryRunner.manager.getRepository(ProductosGeocerca);

      const entity = geocercaRepo.create({
        idCliente,
        idProducto: null,
        nombre: dto.nombre.trim(),
        descripcion: dto.descripcion?.trim() || null,
        geocerca: dto.geocerca,
        estatus: EstatusEnum.ACTIVO,
      });

      const saved = await geocercaRepo.save(entity);
      await this.sincronizarVehiculos(ligasRepo, Number(saved.id), idsProducto);

      await queryRunner.commitTransaction();
      this.refrescarVehiculos(idsProducto);

      await this.bitacoraLogger.logToBitacora(
        'Geocercas',
        `Se creó la geocerca ID: ${saved.id}`,
        'CREATE',
        { dto, idCliente, idsProducto },
        idUser,
        EnumModulos.GEOCERCAS,
        EstatusEnumBitcora.SUCCESS,
      );

      return {
        status: 'success',
        message: 'Geocerca creada correctamente',
        data: { id: Number(saved.id), nombre: saved.nombre },
      };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      await this.bitacoraLogger.logToBitacora(
        'Geocercas',
        'Error al crear geocerca',
        'CREATE',
        { dto },
        idUser,
        EnumModulos.GEOCERCAS,
        EstatusEnumBitcora.ERROR,
        (error as Error)?.message,
      );
      if (error instanceof HttpException) throw error;
      throw new BadRequestException((error as Error)?.message);
    } finally {
      await queryRunner.release();
    }
  }

  async findAllList(
    idClienteToken: number,
    rol: number,
    idClienteFiltro?: number,
    idProductoFiltro?: number,
    asociablesA?: number,
  ): Promise<ApiResponseCommon> {
    try {
      if (asociablesA != null) return { data: await this.asociablesA(idClienteToken, rol, asociablesA) };
      const tenant = await this.tenantFilter.forTypeOrmIdCliente(
        rol,
        idClienteToken,
      );
      if (tenant.sinAcceso) {
        return { data: [] };
      }

      let idClienteWhere = tenant.idCliente;
      if (idClienteFiltro != null) {
        // El cliente y sus hijos (spGetClientes), dentro del alcance del rol.
        const familia = await this.tenantFilter.clienteConHijosEnAlcance(rol, idClienteToken, idClienteFiltro);
        if (familia == null) return { data: [] };
        idClienteWhere = familia;
      }

      const where: FindOptionsWhere<Geocercas> = {
        estatus: EstatusEnum.ACTIVO,
        ...(idClienteWhere !== undefined
          ? { idCliente: idClienteWhere }
          : {}),
      };
      if (idProductoFiltro != null) {
        // Las que usa ese vehículo, aunque sean de un cliente padre (solo lectura
        // para quien no ve a ese cliente). El vehículo debe estar en el alcance.
        const vehiculo = await this.instalacionesRepo.manager.findOne(Productos, {
          where: { id: idProductoFiltro, ...(tenant.idCliente !== undefined ? { idCliente: tenant.idCliente } : {}) },
          select: { id: true },
        });
        if (!vehiculo) return { data: [] };
        const ligas = await this.dataSource.getRepository(ProductosGeocerca).find({
          where: { idProducto: idProductoFiltro, estatus: EstatusEnum.ACTIVO },
          select: { idGeocerca: true },
        });
        if (!ligas.length) return { data: [] };
        delete where.idCliente;
        where.id = In(ligas.map((l) => Number(l.idGeocerca)));
      }

      const data = await this.repository.find({
        where,
        relations: [...RELACIONES_GEOCERCA],
        order: { id: 'ASC' },
      });

      return { data: await this.mapear(data) };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new BadRequestException((error as Error)?.message);
    }
  }

  async findAll(
    idClienteToken: number,
    rol: number,
    page: number,
    limit: number,
  ): Promise<ApiResponseCommon> {
    try {
      const tenant = await this.tenantFilter.forTypeOrmIdCliente(
        rol,
        idClienteToken,
      );
      if (tenant.sinAcceso) {
        return {
          data: [],
          paginated: { total: 0, page, limit, totalPages: 0 },
        };
      }

      const where: FindOptionsWhere<Geocercas> = {
        ...(tenant.idCliente !== undefined
          ? { idCliente: tenant.idCliente }
          : {}),
      };

      const [data, total] = await this.repository.findAndCount({
        where,
        relations: [...RELACIONES_GEOCERCA],
        skip: (page - 1) * limit,
        take: limit,
        order: { id: 'ASC' },
      });

      return {
        data: await this.mapear(data),
        paginated: {
          total,
          page,
          limit,
          totalPages: Math.ceil(total / limit) || 0,
        },
      };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new BadRequestException((error as Error)?.message);
    }
  }

  async findOne(
    id: number,
    idClienteToken: number,
    rol: number,
  ): Promise<{ data: ReturnType<typeof mapGeocercaPlano> }> {
    const entity = await this.findVisibleOrFail(id, idClienteToken, rol);
    return { data: (await this.mapear([entity]))[0] };
  }

  async update(
    id: number,
    dto: UpdateGeocercaDto,
    idClienteToken: number,
    rol: number,
    idUser: number,
  ): Promise<ApiCrudResponse> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const entity = await this.findVisibleOrFail(id, idClienteToken, rol);
      const idClienteAnterior = Number(entity.idCliente);
      if (dto.geocerca !== undefined) validarGeometriaGeocerca(dto.geocerca);
      const vehiculosAntes = this.vehiculosActivos(entity);
      // Cambiar la geocerca misma afecta a todas sus unidades: todas deben tener el permiso.
      const cambiaGeocerca =
        dto.nombre !== undefined || dto.descripcion !== undefined || dto.geocerca !== undefined ||
        (dto.idCliente !== undefined && Number(dto.idCliente) !== idClienteAnterior);
      if (cambiaGeocerca) {
        await this.assertPermisoVehiculos(rol, vehiculosAntes, 'Esta geocerca no tiene unidades con geocercas habilitadas desde la App: solo se puede ver');
      }

      const idCliente = await this.resolveIdClienteUpdate(
        rol,
        idClienteToken,
        idClienteAnterior,
        dto.idCliente,
      );

      // Sin lista nueva se quedan los vehículos que tiene; al cambiar de cliente
      // deben seguir siendo del cliente nuevo o de sus hijos.
      const enviados = await this.vehiculosEnviados(dto);
      const idsProducto = enviados ?? this.vehiculosActivos(entity);
      if (enviados !== undefined || idClienteAnterior !== idCliente) {
        await this.assertVehiculosDelCliente(idCliente, idsProducto);
      }
      if (enviados !== undefined) {
        // Quien está limitado a instalaciones solo agrega o quita las suyas; los demás vehículos no los toca.
        const antes = new Set(vehiculosAntes);
        const despues = new Set(idsProducto);
        const cambiados = [...idsProducto.filter((v) => !antes.has(v)), ...vehiculosAntes.filter((v) => !despues.has(v))];
        await this.assertVehiculosEnAsignacion({ userId: idUser, idCliente: idClienteToken, rol }, cambiados);
        if (cambiados.length) await this.assertPermisoVehiculos(rol, cambiados, '');
      }

      const geocercaRepo = queryRunner.manager.getRepository(Geocercas);
      const ligasRepo = queryRunner.manager.getRepository(ProductosGeocerca);

      if (dto.nombre !== undefined) {
        entity.nombre = dto.nombre.trim();
      }
      if (dto.descripcion !== undefined) {
        entity.descripcion = dto.descripcion?.trim() || null;
      }
      if (dto.geocerca !== undefined) {
        entity.geocerca = dto.geocerca;
      }
      entity.idCliente = idCliente;
      // La columna vieja ya no se usa (ProductosGeocerca); se limpia para no
      // chocar con su llave al cambiar de cliente.
      entity.idProducto = null;

      const { productosGeocerca: _ligas, ...datos } = entity;
      const saved = await geocercaRepo.save(datos as Geocercas);

      if (enviados !== undefined) {
        await this.sincronizarVehiculos(ligasRepo, Number(saved.id), idsProducto);
      }

      await queryRunner.commitTransaction();
      this.refrescarVehiculos([...vehiculosAntes, ...idsProducto]);

      await this.bitacoraLogger.logToBitacora(
        'Geocercas',
        `Se actualizó la geocerca ID: ${saved.id}`,
        'UPDATE',
        { dto, idCliente },
        idUser,
        EnumModulos.GEOCERCAS,
        EstatusEnumBitcora.SUCCESS,
      );

      return {
        status: 'success',
        message: 'Geocerca actualizada correctamente',
        data: { id: Number(saved.id), nombre: saved.nombre },
      };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      await this.bitacoraLogger.logToBitacora(
        'Geocercas',
        `Error al actualizar geocerca ID: ${id}`,
        'UPDATE',
        { dto },
        idUser,
        EnumModulos.GEOCERCAS,
        EstatusEnumBitcora.ERROR,
        (error as Error)?.message,
      );
      if (error instanceof HttpException) throw error;
      throw new BadRequestException((error as Error)?.message);
    } finally {
      await queryRunner.release();
    }
  }

  async updateEstatus(
    id: number,
    idClienteToken: number,
    rol: number,
    idUser: number,
  ): Promise<ApiCrudResponse> {
    try {
      const entity = await this.findVisibleOrFail(id, idClienteToken, rol);
      await this.assertPermisoVehiculos(rol, this.vehiculosActivos(entity), 'Esta geocerca no tiene unidades con geocercas habilitadas desde la App: solo se puede ver');
      const estatusAnterior = Number(entity.estatus) === 1 ? 1 : 0;
      const estatus = estatusAnterior === 1 ? 0 : 1;
      entity.estatus = estatus;
      const { productosGeocerca: _ligas, ...datos } = entity;
      const saved = await this.repository.save(datos as Geocercas);
      this.refrescarVehiculos(this.vehiculosActivos(entity));

      await this.bitacoraLogger.logToBitacora(
        'Geocercas',
        `Se cambió estatus de la geocerca ID: ${saved.id} → ${estatus}`,
        'UPDATE',
        { estatusAnterior, estatus },
        idUser,
        EnumModulos.GEOCERCAS,
        EstatusEnumBitcora.SUCCESS,
      );

      return {
        status: 'success',
        message: 'Estatus actualizado correctamente',
        estatus: { estatus },
        data: { id: Number(saved.id), nombre: saved.nombre },
      };
    } catch (error) {
      await this.bitacoraLogger.logToBitacora(
        'Geocercas',
        `Error al cambiar estatus de la geocerca ID: ${id}`,
        'UPDATE',
        {},
        idUser,
        EnumModulos.GEOCERCAS,
        EstatusEnumBitcora.ERROR,
        (error as Error)?.message,
      );
      if (error instanceof HttpException) throw error;
      throw new BadRequestException((error as Error)?.message);
    }
  }

  async remove(
    id: number,
    idClienteToken: number,
    rol: number,
    idUser: number,
  ): Promise<ApiCrudResponse> {
    try {
      const entity = await this.findVisibleOrFail(id, idClienteToken, rol);
      const nombre = entity.nombre;
      const idEliminado = Number(entity.id);
      const vehiculos = this.vehiculosActivos(entity);

      // ProductosGeocerca (y la vieja UsuariosGeocerca) se eliminan en cascada por FK
      await this.repository.delete({ id: idEliminado });
      this.refrescarVehiculos(vehiculos);

      await this.bitacoraLogger.logToBitacora(
        'Geocercas',
        `Se eliminó permanentemente la geocerca ID: ${idEliminado}`,
        'DELETE',
        { id: idEliminado, nombre },
        idUser,
        EnumModulos.GEOCERCAS,
        EstatusEnumBitcora.SUCCESS,
      );

      return {
        status: 'success',
        message: 'Geocerca eliminada permanentemente',
        data: { id: idEliminado, nombre },
      };
    } catch (error) {
      await this.bitacoraLogger.logToBitacora(
        'Geocercas',
        `Error al eliminar geocerca ID: ${id}`,
        'DELETE',
        { id },
        idUser,
        EnumModulos.GEOCERCAS,
        EstatusEnumBitcora.ERROR,
        (error as Error)?.message,
      );
      if (error instanceof HttpException) throw error;
      throw new BadRequestException((error as Error)?.message);
    }
  }

  /**
   * Asocia (`agregar = true`) o quita un solo vehículo sin mandar la lista
   * completa: dos usuarios que cambian vehículos distintos no se pisan.
   */
  async cambiarVehiculo(
    id: number,
    idProducto: number,
    agregar: boolean,
    idClienteToken: number,
    rol: number,
    idUser: number,
  ): Promise<ApiCrudResponse> {
    const accion = agregar ? 'asoció' : 'quitó';
    try {
      const entity = await this.findVisibleOrFail(id, idClienteToken, rol);
      const idCliente = Number(entity.idCliente);
      await this.assertPermisoVehiculos(rol, [idProducto], '');
      if (agregar) await this.assertVehiculosDelCliente(idCliente, [idProducto]);
      await this.assertVehiculosEnAsignacion({ userId: idUser, idCliente: idClienteToken, rol }, [idProducto]);

      const ligasRepo = this.dataSource.getRepository(ProductosGeocerca);
      const liga = await ligasRepo.findOne({ where: { idGeocerca: id, idProducto } });
      const estatus = agregar ? EstatusEnum.ACTIVO : EstatusEnum.INACTIVO;
      if (!liga) {
        if (agregar) await ligasRepo.save(ligasRepo.create({ idGeocerca: id, idProducto, estatus }));
      } else if (Number(liga.estatus) !== estatus) {
        await ligasRepo.update(liga.id, { estatus });
      }
      this.refrescarVehiculos([idProducto]);

      await this.bitacoraLogger.logToBitacora(
        'Geocercas',
        `Se ${accion} el vehículo ${idProducto} en la geocerca ID: ${id}`,
        'UPDATE',
        { id, idProducto, agregar },
        idUser,
        EnumModulos.GEOCERCAS,
        EstatusEnumBitcora.SUCCESS,
      );
      const actual = await this.findVisibleOrFail(id, idClienteToken, rol);
      return {
        status: 'success',
        message: agregar ? 'Vehículo asociado a la geocerca' : 'Vehículo quitado de la geocerca',
        data: { id, nombre: actual.nombre, idsProducto: this.vehiculosActivos(actual) } as ApiCrudResponse["data"],
      };
    } catch (error) {
      await this.bitacoraLogger.logToBitacora(
        'Geocercas',
        `Error: no se ${accion} el vehículo ${idProducto} en la geocerca ID: ${id}`,
        'UPDATE',
        { id, idProducto, agregar },
        idUser,
        EnumModulos.GEOCERCAS,
        EstatusEnumBitcora.ERROR,
        (error as Error)?.message,
      );
      if (error instanceof HttpException) throw error;
      throw new BadRequestException((error as Error)?.message);
    }
  }

  /**
   * Geocercas activas a las que se puede asociar el vehículo: un vehículo solo
   * se liga a geocercas de su cliente o de un cliente padre (ver
   * `assertVehiculosDelCliente`). Dentro del alcance del rol; vehículo fuera
   * de alcance → [].
   */
  private async asociablesA(idClienteToken: number, rol: number, idProducto: number) {
    const scope = await this.tenantFilter.idsClientePermitidos(rol, idClienteToken);
    const [vehiculo]: Array<{ idCliente: string }> = await this.dataSource.query(
      'SELECT IdCliente AS idCliente FROM Productos WHERE Id = ?',
      [idProducto],
    );
    if (!vehiculo || !this.tenantFilter.clienteVisibleEnScope(scope, Number(vehiculo.idCliente))) return [];
    const ancestros = await this.tenantFilter.getClienteAncestrosIds(Number(vehiculo.idCliente));
    const visibles = ancestros.filter((id) => this.tenantFilter.clienteVisibleEnScope(scope, id));
    if (!visibles.length) return [];
    const data = await this.repository.find({
      where: { estatus: EstatusEnum.ACTIVO, idCliente: In(visibles) },
      relations: [...RELACIONES_GEOCERCA],
      order: { id: 'ASC' },
    });
    return this.mapear(data);
  }
}
