import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Query,
  Request,
  ParseIntPipe,
  UseGuards,
  UseInterceptors,
  UploadedFiles,
} from '@nestjs/common';
import {
  ApiTags,
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiBody,
  ApiConsumes,
} from '@nestjs/swagger';
import { VehiculosService } from './vehiculos.service';
import { CreateVehiculosDto } from './dto/create-vehiculos.dto';
import { UpdateVehiculosDto } from './dto/update-vehiculos.dto';
import { UpdateProductoEstatusDto } from '../dto/update-producto-estatus.dto';
import {
  OBTENER_TODOS_API_QUERY,
  ObtenerTodosQueryDto,
} from 'src/common/dto/obtener-todos-query.dto';
import { ApiCrudResponse, ApiResponseCommon } from 'src/common/ApiResponse';
import { JwtAuthGuard } from 'src/guard/jwt-auth.guard';
import { RolesGuard } from 'src/guard/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import {
  vehiculosFileFieldsInterceptor,
  StripEmptyVehiculoFileFieldsInterceptor,
} from './vehiculos-upload.interceptor';
import type { VehiculosUploadFiles } from './vehiculos-upload.interceptor';
import {
  vehiculosCreateMultipartApiBody,
  vehiculosUpdateMultipartApiBody,
} from './vehiculos-swagger-multipart';

@ApiTags('Productos - Vehículos')
@ApiBearerAuth('bearer-token')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles()
@Controller('productos/vehiculos')
export class VehiculosController {
  constructor(private readonly vehiculosService: VehiculosService) {}

  @Post()
  @UseInterceptors(
    vehiculosFileFieldsInterceptor(),
    StripEmptyVehiculoFileFieldsInterceptor,
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody(vehiculosCreateMultipartApiBody)
  @ApiOperation({
    summary: 'Crear vehículo',
    description:
      'Crea el producto (tipo VEHICULO) y el detalle de vehículo en una transacción. ' +
      'Requiere `idCliente` en el body, que debe estar en el alcance de quien crea (403 si no). El estatus inicia en ACTIVO.',
  })
  @ApiResponse({ status: 201, description: 'Vehículo creado correctamente' })
  @ApiResponse({ status: 400, description: 'Datos inválidos' })
  @ApiResponse({ status: 403, description: 'El cliente está fuera de tu alcance' })
  @ApiResponse({ status: 401, description: 'No autorizado' })
  async create(
    @Body() dto: CreateVehiculosDto,
    @UploadedFiles() files: VehiculosUploadFiles,
    @Request() req,
  ): Promise<ApiCrudResponse> {
    return this.vehiculosService.create(dto, req.user.userId, req.user, files);
  }

  @Get('list')
  @ApiOperation({
    summary: 'Lista completa de vehículos',
    description:
      'Lista plana de vehículos activos (Estatus=1), sin JSON anidados.',
  })
  @ApiResponse({ status: 200, description: 'Lista obtenida correctamente' })
  @ApiResponse({ status: 401, description: 'No autorizado' })
  async findAllList(@Request() req): Promise<ApiResponseCommon> {
    const idCliente = req.user.idCliente;
    const rol = req.user.rol;
    return this.vehiculosService.findAllList(idCliente, rol, req.user.userId);
  }

  @Get('placa/:placa')
  @ApiOperation({
    summary: 'Obtener vehículo por placa',
    description:
      'Solo vehículos activos (`Productos.Estatus=1`). Tenant: roles 1–5 y 8 sin filtro de cliente; ' +
      'rol 6 = cliente del token + descendientes; rol 7 (u otro) = solo `idCliente` del token. ' +
      'Si en el ámbito hay más de un registro con la misma placa, responde 400. ' +
      'Respuesta plana incluye `numeroEconomico`, `fotoFrente`, marca, modelo y combustible.',
  })
  @ApiParam({
    name: 'placa',
    description: 'Placa del vehículo (se hace trim; respetar mayúsculas/guiones)',
    example: 'A-06104-E',
  })
  @ApiResponse({
    status: 200,
    description: 'Vehículo encontrado',
    schema: {
      example: {
        data: {
          id: 1,
          placa: 'A-06104-E',
          numeroEconomico: '1',
          anio: 2019,
          color: 'Rojo',
          fotoFrente: null,
          km: null,
          capacidadLitros: null,
          estatus: 1,
          fechaCreacion: '2026-04-13T20:26:00.000Z',
          idCliente: 11,
          nombreCompleto: 'transporterapido',
          modeloId: 16,
          modeloNombre: 'Virtus',
          marcaId: 3,
          marcaNombre: 'Volkswagen',
          combustibleId: null,
          combustibleNombre: null,
        },
      },
    },
  })
  @ApiResponse({
    status: 400,
    description: 'Placa vacía o más de un vehículo con esa placa en el ámbito del rol',
  })
  @ApiResponse({ status: 404, description: 'Vehículo no encontrado o fuera de tu alcance' })
  @ApiResponse({ status: 401, description: 'No autorizado' })
  async findOneByPlaca(@Param('placa') placa: string, @Request() req) {
    const idCliente = req.user.idCliente;
    const rol = req.user.rol;
    return this.vehiculosService.findOneByPlaca(placa, idCliente, rol);
  }

  @Get(':page/:limit')
  @ApiOperation({
    summary: 'Lista paginada de vehículos',
    description:
      'Lista plana de vehículos, sin JSON anidados. Alcance según rol del token. ' +
      'Por defecto (u `obtenerTodos=0`) excluye INSERVIBLE; con `obtenerTodos=1` incluye todos los estatus.',
  })
  @ApiParam({ name: 'page', description: 'Número de página (base 1)' })
  @ApiParam({ name: 'limit', description: 'Registros por página' })
  @ApiQuery(OBTENER_TODOS_API_QUERY)
  @ApiResponse({ status: 200, description: 'Lista paginada obtenida' })
  @ApiResponse({ status: 401, description: 'No autorizado' })
  async findAll(
    @Param('page', ParseIntPipe) page: number,
    @Param('limit', ParseIntPipe) limit: number,
    @Request() req,
    @Query() query: ObtenerTodosQueryDto,
  ): Promise<ApiResponseCommon> {
    const idCliente = req.user.idCliente;
    const rol = req.user.rol;
    return this.vehiculosService.findAll(
      idCliente,
      rol,
      page,
      limit,
      query.obtenerTodos,
    );
  }

  @Get(':id')
  @ApiOperation({ summary: 'Obtener vehículo por ID' })
  @ApiParam({ name: 'id', description: 'ID del vehículo' })
  @ApiResponse({ status: 200, description: 'Vehículo encontrado' })
  @ApiResponse({ status: 404, description: 'Vehículo no encontrado o fuera de tu alcance' })
  @ApiResponse({ status: 401, description: 'No autorizado' })
  async findOne(@Param('id', ParseIntPipe) id: number, @Request() req) {
    return this.vehiculosService.findOne(id, req.user);
  }

  @Patch('estatus/:id')
  @ApiOperation({
    summary: 'Cambiar estatus',
    description:
      'Establece el estatus del producto por ID; debe ser de un cliente del alcance del usuario (404 si no). Body: `{ "estatus": 0|1|2|3|4|5 }` ' +
      '(0=inactivo, 1=activo/disponible, 2=asignado, 3=baja_remplazo, 4=baja_mantenimiento, 5=inservible). ' +
      'Si el estatus actual es 2 (asignado a una instalación), la operación se rechaza.',
  })
  @ApiParam({ name: 'id', description: 'ID del vehículo' })
  @ApiBody({ type: UpdateProductoEstatusDto })
  @ApiResponse({ status: 200, description: 'Estatus actualizado' })
  @ApiResponse({
    status: 400,
    description: 'estatus inválido o producto asignado a una instalación',
  })
  @ApiResponse({ status: 404, description: 'Vehículo no encontrado o fuera de tu alcance' })
  @ApiResponse({ status: 401, description: 'No autorizado' })
  async updateEstatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateProductoEstatusDto,
    @Request() req,
  ): Promise<ApiCrudResponse> {
    return this.vehiculosService.updateEstatus(
      id,
      dto,
      req.user.idCliente,
      req.user.userId,
      req.user,
    );
  }

  @Patch(':id')
  @UseInterceptors(
    vehiculosFileFieldsInterceptor(),
    StripEmptyVehiculoFileFieldsInterceptor,
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody(vehiculosUpdateMultipartApiBody)
  @ApiOperation({
    summary: 'Actualizar vehículo',
    description:
      'El vehículo debe ser de un cliente del alcance del usuario (incluye clientes hijos para rol 6 y todos para administración). ' +
      'La placa es única dentro del cliente del vehículo.',
  })
  @ApiParam({ name: 'id', description: 'ID del vehículo' })
  @ApiResponse({ status: 200, description: 'Vehículo actualizado' })
  @ApiResponse({ status: 404, description: 'Vehículo no encontrado o fuera de tu alcance' })
  @ApiResponse({ status: 401, description: 'No autorizado' })
  async update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateVehiculosDto,
    @UploadedFiles() files: VehiculosUploadFiles,
    @Request() req,
  ): Promise<ApiCrudResponse> {
    const idUser = req.user.userId;
    return this.vehiculosService.update(id, dto, req.user, idUser, files);
  }
}
