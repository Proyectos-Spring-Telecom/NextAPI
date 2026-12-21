import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { CreateClienteDto } from './dto/create-cliente.dto';
import { UpdateClienteDto } from './dto/update-cliente.dto';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { Clientes } from 'src/entities/Clientes';
import { NumerosEmergenciaCliente } from 'src/entities/NumerosEmergenciaCliente';
import { BitacoraLoggerService } from 'src/bitacora/bitacora.service';
import {
  ApiCrudResponse,
  ApiResponseCommon,
  EstatusEnumBitcora,
} from 'src/common/ApiResponse';
import { EnumModulos, EnumRoles, EstatusEnum, esRolAccesoGlobal } from 'src/common/estatus.enum';
import { S3Service } from 'src/s3/s3.service';
import { TenantFilterService, type UsuarioAlcance } from 'src/common/tenant-filter/tenant-filter.service';
import { WebhookEmitterService } from 'src/webhook-emitter/webhook-emitter.service';
import { WebhookEvent } from 'src/webhook-emitter/interfaces/webhook-event.interface';

/** Roles que dan de alta clientes bajo cualquier padre de su alcance (SA, Dev, Admin y, desde el 10/11/2026, Monitoreo). El rol 6, solo en su árbol. */
const ROLES_ALTA_CLIENTE_GLOBAL: readonly number[] = [EnumRoles.SA, EnumRoles.DEV, EnumRoles.ADMIN, EnumRoles.MONITOREO];

@Injectable()
export class ClientesService {
  constructor(
    @InjectRepository(Clientes)
    private readonly clienteRepository: Repository<Clientes>,
    private readonly dataSource: DataSource,
    private readonly bitacoraLogger: BitacoraLoggerService,
    private readonly s3Service: S3Service,
    private readonly tenantFilter: TenantFilterService,
    private readonly webhookEmitter: WebhookEmitterService,
  ) {}

  /**
   * Resultado de `spGetClientes` (árbol: raíz + descendientes).
   * Nombres en camelCase para consumo JSON (p. ej. Shift).
   */
  async getJerarquiaClientesSp(
    idClienteToken: number,
    rol: number,
    idClienteRaizOpcional?: number,
  ): Promise<ApiResponseCommon> {
    try {
      const rolNum = Number(rol);
      const puedeElegirRaiz = esRolAccesoGlobal(rolNum);
      if (idClienteRaizOpcional !== undefined && !puedeElegirRaiz) {
        throw new ForbiddenException(
          'Solo roles autorizados pueden indicar idClienteRaiz',
        );
      }
      const idRaiz =
        puedeElegirRaiz && idClienteRaizOpcional != null
          ? idClienteRaizOpcional
          : idClienteToken;

      const result = await this.clienteRepository.query('CALL spGetClientes(?);', [
        idRaiz,
      ]);
      const rows = (result?.[0] ?? []) as Record<string, unknown>[];

      const data = rows.map((row) => ({
        id: Number(row.Id ?? row.id),
        idPadre:
          row.IdPadre == null && row.idPadre == null
            ? null
            : Number(row.IdPadre ?? row.idPadre),
        rfc: String(row.RFC ?? row.rfc ?? ''),
        tipoPersona: Number(row.TipoPersona ?? row.tipoPersona ?? 0),
        estatus: Number(row.Estatus ?? row.estatus ?? 0),
        logo: row.Logo ?? row.logo ?? null,
        nombre: row.Nombre != null ? String(row.Nombre) : null,
        apellidoPaterno: row.ApellidoPaterno != null ? String(row.ApellidoPaterno) : null,
        apellidoMaterno: row.ApellidoMaterno != null ? String(row.ApellidoMaterno) : null,
        telefono: row.Telefono != null ? String(row.Telefono) : null,
        correo: row.Correo != null ? String(row.Correo) : null,
        nombrePadre: row.Padre != null ? String(row.Padre) : null,
      }));

      return { data };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new BadRequestException(
        (error as Error)?.message ?? 'Error al obtener jerarquía de clientes',
      );
    }
  }

  // ========================================
  // 🔹 CREAR UN CLIENTE
  // ========================================
  async createCliente(
    createClienteDto: CreateClienteDto,
    idUser: number,
    fileActa?: Express.Multer.File,
    fileComprobante?: Express.Multer.File,
    fileConstanciaSituacionFiscal?: Express.Multer.File,
    fileLogotipo?: Express.Multer.File,
    alcance?: UsuarioAlcance,
  ): Promise<ApiCrudResponse> {
    try {
      // Desde el API (con `alcance`): el padre debe estar en el alcance de quien crea.
      // Sin `alcance` (integración CRM, servidor a servidor) se conserva el padre 1 por defecto.
      const idPadre = await this.resolverIdPadreAlta(createClienteDto.idPadre, alcance);

      //Buscamos al cliente y verificamos
      const clienteCreate = await this.clienteRepository.findOne({
        where: {
          rfc: createClienteDto.rfc,
        },
      });
      if (clienteCreate) {
        throw new BadRequestException(
          `Cliente ya registrado con RFC: ${createClienteDto.rfc}. Por favor, ingrese un RFC diferente.`,
        );
      }

      const {
        actaConstitutiva: dtoActa,
        comprobanteDomicilio: dtoComp,
        constanciaSituacionFiscal: dtoCsf,
        logotipo: dtoLogo,
        numerosEmergencia,
        ...restDto
      } = createClienteDto;

      if (!Array.isArray(numerosEmergencia) || numerosEmergencia.length < 1) {
        throw new BadRequestException(
          'Debe registrar al menos un contacto de emergencia',
        );
      }

      const urlFromBody = (v: string | null | undefined) =>
        v && String(v).trim() ? String(v).trim() : null;

      let actaConstitutiva = urlFromBody(dtoActa);
      let comprobanteDomicilio = urlFromBody(dtoComp);
      let constanciaSituacionFiscal = urlFromBody(dtoCsf);
      let logotipo = urlFromBody(dtoLogo);

      if (fileActa) {
        const { url } = await this.s3Service.uploadFile(
          fileActa,
          'clientes',
          idUser,
          EnumModulos.CLIENTES,
        );
        actaConstitutiva = url;
      }
      if (fileComprobante) {
        const { url } = await this.s3Service.uploadFile(
          fileComprobante,
          'clientes',
          idUser,
          EnumModulos.CLIENTES,
        );
        comprobanteDomicilio = url;
      }
      if (fileConstanciaSituacionFiscal) {
        const { url } = await this.s3Service.uploadFile(
          fileConstanciaSituacionFiscal,
          'clientes',
          idUser,
          EnumModulos.CLIENTES,
        );
        constanciaSituacionFiscal = url;
      }
      if (fileLogotipo) {
        const { url } = await this.s3Service.uploadFile(
          fileLogotipo,
          'clientes',
          idUser,
          EnumModulos.CLIENTES,
        );
        logotipo = url;
      }

      const queryRunner = this.dataSource.createQueryRunner();
      await queryRunner.connect();
      await queryRunner.startTransaction();

      let clienteCreado: Clientes;
      try {
        const clienteRepo = queryRunner.manager.getRepository(Clientes);
        const numerosRepo = queryRunner.manager.getRepository(
          NumerosEmergenciaCliente,
        );

        const clienteData = clienteRepo.create({
          ...restDto,
          idPadre,
          actaConstitutiva,
          comprobanteDomicilio,
          constanciaSituacionFiscal,
          logotipo,
        });
        clienteCreado = await clienteRepo.save(clienteData);

        await numerosRepo.save(
          numerosEmergencia.map((item) =>
            numerosRepo.create({
              idCliente: Number(clienteCreado.id),
              nombre: item.nombre?.trim() || null,
              telefono: item.telefono.trim(),
              descripcion: item.descripcion?.trim() || null,
              prioridad:
                item.prioridad != null ? Number(item.prioridad) : 1,
              estatus: EstatusEnum.ACTIVO,
            }),
          ),
        );

        await queryRunner.commitTransaction();
      } catch (txError) {
        await queryRunner.rollbackTransaction();
        throw txError;
      } finally {
        await queryRunner.release();
      }

      //-----Registro en la bitacora----- SUCCESS
      const querylogger = { createClienteDto };
      await this.bitacoraLogger.logToBitacora(
        'Clientes',
        `Cliente creado correctamente con RFC: ${createClienteDto.rfc}.`,
        'CREATE',
        querylogger,
        idUser,
        EnumModulos.CLIENTES,
        EstatusEnumBitcora.SUCCESS,
      );

      this.webhookEmitter.emit(
        WebhookEvent.CLIENTE_CREATED,
        Number(clienteCreado.id),
        Number(clienteCreado.id),
        { idPadre: clienteCreado.idPadre },
      );

      //Api response
      const result: ApiCrudResponse = {
        status: 'success',
        message: 'El cliente ha sido creado correctamente.',
        data: {
          id: clienteCreado.id,
          nombre: `${clienteCreado.nombre} ${clienteCreado.apellidoPaterno} ` || '',
        },
      };
      return result;
    } catch (error) {
      //-----Registro en la bitacora----- ERROR
      const querylogger = { createClienteDto };
      await this.bitacoraLogger.logToBitacora(
        'Clientes',
        `Error al crear cliente con RFC: ${createClienteDto.rfc}.`,
        'CREATE',
        querylogger,
        idUser,
        EnumModulos.CLIENTES,
        EstatusEnumBitcora.ERROR,
        (error as Error)?.message,
      );
      if (error instanceof HttpException) {
        throw error;
      }
      throw new InternalServerErrorException({
        message: 'Ocurrió un error al intentar crear un cliente.',
        error: (error as Error)?.message,
      });
    }
  }

  // ========================================
  // 🔹 OBTENER PAGINADO DE CLIENTES
  // ========================================
  async getAllClientes(
    idUser: number,
    cliente: number,
    rol: number,
    page: number,
    limit: number,
  ): Promise<ApiResponseCommon> {
    try {
      const offset = (page - 1) * limit;
      const tenant = await this.tenantFilter.build(rol, cliente, 'c', 'Id');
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

      const selectFrom = `
SELECT
  c.Id AS id,
  c.RFC AS rfc,
  c.TipoPersona AS tipoPersona,
  c.Nombre AS nombre,
  c.ApellidoPaterno AS apellidoPaterno,
  c.ApellidoMaterno AS apellidoMaterno,
  c.Telefono AS telefono,
  c.Correo AS correo,
  c.Estado AS estado,
  c.Municipio AS municipio,
  c.Colonia AS colonia,
  c.Calle AS calle,
  c.EntreCalles AS entreCalles,
  c.NumeroExterior AS numeroExterior,
  c.NumeroInterior AS numeroInterior,
  c.CP AS cp,
  c.NombreEncargado AS nombreEncargado,
  c.TelefonoEncargado AS telefonoEncargado,
  c.CorreoEncargado AS correoEncargado,
  c.ConstanciaSituacionFiscal AS constanciaSituacionFiscal,
  c.ComprobanteDomicilio AS comprobanteDomicilio,
  c.ActaConstitutiva AS actaConstitutiva,
  c.Logotipo AS logotipo,
  c.Estatus AS estatus
FROM Clientes c
WHERE 1 = 1
${tenant.sql}
ORDER BY c.Id ASC`;

      const clientes = await this.clienteRepository.query(
        `${selectFrom}
LIMIT ? OFFSET ?`,
        [...tenant.params, limit, offset],
      );

      const totalResult = await this.clienteRepository.query(
        `SELECT COUNT(*) AS total FROM Clientes c WHERE 1 = 1 ${tenant.sql}`,
        [...tenant.params],
      );

      const data = clientes.map((item) => ({
        ...item,
        id: Number(item.id),
      }));

      const total = Number(totalResult[0]?.total || 0);

      const result: ApiResponseCommon = {
        data,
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
      throw new BadRequestException({
        message: 'Ocurrió un error al obtener paginados de los clientes.',
      });
    }
  }

  // ========================================
  // 🔹 OBTENER UN LISTADO DE CLIENTES
  // ========================================
  async getAllListClientes(
    idUser: number,
    cliente: number,
    rol: number,
  ): Promise<ApiResponseCommon> {
    try {
      const tenant = await this.tenantFilter.build(rol, cliente, 'c', 'Id');
      if (tenant.sinAcceso) {
        return { data: [] };
      }

      const clientes = await this.clienteRepository.query(
        `
SELECT
  c.Id AS id,
  c.IdPadre AS idPadre,
  c.Nombre AS nombre,
  c.ApellidoPaterno AS apellidoPaterno,
  c.ApellidoMaterno AS apellidoMaterno,
  c.Logotipo AS logotipo
FROM Clientes c
WHERE c.Estatus = 1
${tenant.sql}
ORDER BY c.Id ASC
`,
        [...tenant.params],
      );

      // idPadre: lo usa la sombra de clientes de ShiftControl (POST /clientes/sync) para su jerarquía.
      const data = clientes.map((item) => ({
        ...item,
        id: Number(item.id),
        idPadre: item.idPadre == null ? null : Number(item.idPadre),
      }));

      const result: ApiResponseCommon = {
        data: data,
      };
      return result;
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw new BadRequestException({
        message: 'Ocurrió un error al obtener listado de los clientes.',
      });
    }
  }

  // ========================================
  // 🔹 OBTENER UN LISTADO POR ID CLIENTE
  // ========================================
  async getAllListClientesId(
    idUser: number,
    cliente: number,
    alcance: UsuarioAlcance,
  ): Promise<ApiResponseCommon> {
    // Solo la jerarquía de un cliente del alcance del usuario (404, no se revela que existe).
    await this.tenantFilter.assertClienteVisible(alcance, cliente, 'Cliente');
    try {
      const ids = await this.tenantFilter.getClienteHijosIds(cliente);
      if (ids.length === 0) {
        return { data: [] };
      }
      const placeholders = ids.map(() => '?').join(', ');
      const clientes = await this.clienteRepository.query(
        `
SELECT
  Id AS id,
  Nombre AS nombre,
  ApellidoPaterno AS apellidoPaterno,
  ApellidoMaterno AS apellidoMaterno
FROM Clientes
WHERE Id IN (${placeholders})
ORDER BY Id ASC
`,
        [...ids],
      );

      // 🔥 Forzamos ids a number y agregamos nombreCompleto
      const data = clientes.map((item) => ({
        ...item,
        id: Number(item.id),
      }));

      const result: ApiResponseCommon = {
        data: data,
      };
      return result;
    } catch (error) {
      console.log(error);
      if (error instanceof HttpException) {
        throw error;
      }
      throw new BadRequestException({
        message: 'Ocurrió un error al obtener listado de los clientes.',
      });
    }
  }

  // ========================================
  // 🔹 PADRE DEL CLIENTE NUEVO
  // ========================================
  /**
   * - Roles 1–3 y 5: cualquier padre de su alcance (por defecto 1).
   * - Rol 6: solo bajo un cliente de su árbol (por defecto el suyo).
   * - Otros roles: 403.
   */
  private async resolverIdPadreAlta(
    idPadreBody: number | null | undefined,
    alcance?: UsuarioAlcance,
  ): Promise<number> {
    if (!alcance) return idPadreBody == null ? 1 : Number(idPadreBody);
    const rol = Number(alcance.rol);
    let idPadre: number;
    if (ROLES_ALTA_CLIENTE_GLOBAL.includes(rol)) {
      idPadre = idPadreBody == null ? 1 : Number(idPadreBody);
    } else if (rol === EnumRoles.CLIENTE) {
      idPadre = idPadreBody == null ? Number(alcance.idCliente) : Number(idPadreBody);
    } else {
      throw new ForbiddenException('No tienes permiso para crear clientes');
    }
    await this.tenantFilter.assertClienteDestino(alcance, idPadre);
    return idPadre;
  }

  // ========================================
  // 🔹 OBTENER UN CLIENTE
  // ========================================
  async getOneCliente(id: number, alcance?: UsuarioAlcance) {
    // Desde el API, solo clientes del alcance del usuario (404, no se revela que existe).
    if (alcance) await this.tenantFilter.assertClienteVisible(alcance, id, 'Cliente');
    try {
      const cliente = await this.clienteRepository.findOne({
        where: { id: id },
      });
      if (!cliente) {
        throw new NotFoundException(`El cliente con ID: ${id} no fue encontrado.`);
      }
      return { data: cliente };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw new BadRequestException({
        message: `Error al obtener el cliente con ID: ${id}.`,
      });
    }
  }

  // ========================================
  // 🔹 ACTUALIZAR CLIENTE
  // ========================================
  async updateCliente(
    id: number,
    idUser: number,
    alcance: UsuarioAlcance,
    updateClienteDto: UpdateClienteDto,
    fileActa?: Express.Multer.File,
    fileComprobante?: Express.Multer.File,
    fileConstanciaSituacionFiscal?: Express.Multer.File,
    fileLogotipo?: Express.Multer.File,
  ): Promise<ApiCrudResponse> {
    // Solo clientes del alcance; el cliente padre solo lo cambia administración, sin ciclos.
    await this.tenantFilter.assertClienteVisible(alcance, id, 'Cliente');
    if (updateClienteDto.idPadre !== undefined) {
      const actual = await this.clienteRepository.findOne({ select: { id: true, idPadre: true }, where: { id } });
      const nuevo = updateClienteDto.idPadre == null ? null : Number(updateClienteDto.idPadre);
      if (actual && (actual.idPadre == null ? null : Number(actual.idPadre)) !== nuevo) {
        await this.tenantFilter.assertPadreValido(alcance, id, nuevo);
      }
    }
    try {
      //Buscamos al cliente y verificamos
      const Cliente = await this.clienteRepository.findOne({
        where: { id: id },
      });
      if (!Cliente) {
        throw new NotFoundException(`El cliente con ID: ${id} no fue encontrado.`);
      }

      const {
        actaConstitutiva: dtoActa,
        comprobanteDomicilio: dtoComp,
        constanciaSituacionFiscal: dtoCsf,
        logotipo: dtoLogo,
        numerosEmergencia: _numerosEmergencia,
        ...restDto
      } = updateClienteDto;

      const payload: Record<string, unknown> = { ...restDto };

      if (fileActa) {
        const { url } = await this.s3Service.updateFile(
          Cliente.actaConstitutiva,
          fileActa,
          'clientes',
          idUser,
          EnumModulos.CLIENTES,
        );
        payload.actaConstitutiva = url;
      } else if (dtoActa !== undefined) {
        payload.actaConstitutiva = dtoActa;
      }

      if (fileComprobante) {
        const { url } = await this.s3Service.updateFile(
          Cliente.comprobanteDomicilio,
          fileComprobante,
          'clientes',
          idUser,
          EnumModulos.CLIENTES,
        );
        payload.comprobanteDomicilio = url;
      } else if (dtoComp !== undefined) {
        payload.comprobanteDomicilio = dtoComp;
      }

      if (fileConstanciaSituacionFiscal) {
        const { url } = await this.s3Service.updateFile(
          Cliente.constanciaSituacionFiscal,
          fileConstanciaSituacionFiscal,
          'clientes',
          idUser,
          EnumModulos.CLIENTES,
        );
        payload.constanciaSituacionFiscal = url;
      } else if (dtoCsf !== undefined) {
        payload.constanciaSituacionFiscal = dtoCsf;
      }

      if (fileLogotipo) {
        const { url } = await this.s3Service.updateFile(
          Cliente.logotipo,
          fileLogotipo,
          'clientes',
          idUser,
          EnumModulos.CLIENTES,
        );
        payload.logotipo = url;
      } else if (dtoLogo !== undefined) {
        payload.logotipo = dtoLogo;
      }

      //Actualizamos datos del cliente
      await this.clienteRepository.update(id, payload as Partial<Clientes>);

      //-----Registro en la bitacora----- SUCCESS
      const querylogger = { updateClienteDto };
      await this.bitacoraLogger.logToBitacora(
        'Clientes',
        `Cliente con ID: ${id} actualizado correctamente.`,
        'UPDATE',
        querylogger,
        idUser,
        EnumModulos.CLIENTES,
        EstatusEnumBitcora.SUCCESS,
      );

      //buscamos el cliente ya actualizados
      const clientefind = await this.clienteRepository.findOne({
        where: { id: id },
      });

      this.webhookEmitter.emit(WebhookEvent.CLIENTE_UPDATED, id, id, {
        idPadre: clientefind?.idPadre,
      });

      //Api response
      const result: ApiCrudResponse = {
        status: 'success',
        message: 'Cliente actualizado correctamente.',
        data: {
          id: id,
          nombre: `${clientefind?.nombre} ${clientefind?.apellidoPaterno} ` || '',
        },
      };
      return result;
    } catch (error) {
      console.log(error);
      //-----Registro en la bitacora----- ERROR
      const querylogger = { updateClienteDto };
      await this.bitacoraLogger.logToBitacora(
        'Clientes',
        `Cliente con ID: ${id} actualizado correctamente.`,
        'UPDATE',
        querylogger,
        idUser,
        EnumModulos.CLIENTES,
        EstatusEnumBitcora.ERROR,
        error.message,
      );
      if (error instanceof HttpException) {
        throw error;
      }
      throw new InternalServerErrorException({
        message: `Error al actualizar la información del cliente con ID: ${id}`,
        error: error.message,
      });
    }
  }

  // ========================================
  // 🔹 ACTUALIZAR ESTATUS DEL CLIENTE
  // ========================================
  async updateClienteStatus(id: number, idUser: number, alcance: UsuarioAlcance): Promise<ApiCrudResponse> {
    await this.tenantFilter.assertClienteVisible(alcance, id, 'Cliente');
    try {
      const clienteEntidad = await this.clienteRepository.findOne({
        where: { id: id },
      });
      if (!clienteEntidad) {
        throw new NotFoundException(`Cliente con ID: ${id} no encontrado`);
      }

      const idsJerarquia = await this.tenantFilter.getClienteHijosIds(id);
      const idsUpdate = idsJerarquia.length > 0 ? idsJerarquia : [id];
      const placeholders = idsUpdate.map(() => '?').join(', ');

      const estatusAnterior = Number(clienteEntidad.estatus) === 1 ? 1 : 0;
      const estatus = estatusAnterior === 1 ? 0 : 1;

      //Hacemos eliminado logico al cliente padre e hijos
      await this.clienteRepository.query(
        `
        UPDATE Clientes
        SET Estatus = ?
        WHERE Id IN (${placeholders})
        `,
        [estatus, ...idsUpdate],
      );

      //-----Registro en la bitacora----- SUCCESS
      const querylogger = { id, idsAfectados: idsUpdate, estatusAnterior, estatus };
      await this.bitacoraLogger.logToBitacora(
        'Clientes',
        `El estatus del cliente con ID ${id} se modificó exitosamente a: ${estatus}.`,
        'UPDATE',
        querylogger,
        idUser,
        EnumModulos.CLIENTES,
        EstatusEnumBitcora.SUCCESS,
      );

      //Api response
      const result: ApiCrudResponse = {
        status: 'success',
        message: 'Estatus del cliente actualizado correctamente.',
        estatus: { estatus: estatus },
        data: {
          id: id,
          nombre:
            `${clienteEntidad.nombre ?? ''} ${clienteEntidad.apellidoPaterno ?? ''}`.trim() ||
            '',
        },
      };
      return result;
    } catch (error) {
      //-----Registro en la bitacora----- ERROR
      const querylogger = { id };
      await this.bitacoraLogger.logToBitacora(
        'Clientes',
        `No se pudo cambiar el estatus del cliente con ID: ${id}.`,
        'UPDATE',
        querylogger,
        idUser,
        EnumModulos.CLIENTES,
        EstatusEnumBitcora.ERROR,
        error.message,
      );
      if (error instanceof HttpException) {
        throw error;
      }
      throw new InternalServerErrorException({
        message: `Error al cambiar el estatus del cliente con ID: ${id}.`,
        error: error.message,
      });
    }
  }

}
