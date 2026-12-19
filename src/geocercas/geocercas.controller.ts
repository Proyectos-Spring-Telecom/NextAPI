import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { GeocercasService } from './geocercas.service';
import { CreateGeocercaDto } from './dto/create-geocerca.dto';
import { UpdateGeocercaDto } from './dto/update-geocerca.dto';
import { ApiCrudResponse, ApiResponseCommon } from 'src/common/ApiResponse';
import { JwtAuthGuard } from 'src/guard/jwt-auth.guard';
import { RolesGuard } from 'src/guard/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { EnumRoles, EstatusEnum } from 'src/common/estatus.enum';

const ITEM_EXAMPLE = {
  id: 1,
  idCliente: 1,
  nombreCliente: 'Next',
  idsProducto: [1000210],
  vehiculos: [
    { idProducto: 1000210, idCliente: 1, nombreProducto: 'Tractocamión 12', placa: 'ABC1234', numeroEconomico: 'ECO-12', idInstalacion: 10 },
  ],
  idProducto: 1000210,
  idInstalacion: 10,
  nombre: 'Zona industrial norte',
  descripcion: 'Perímetro de la planta norte',
  geocerca: {
    type: 'Polygon',
    coordinates: [
      [
        [-99.14, 19.43],
        [-99.13, 19.43],
        [-99.13, 19.44],
        [-99.14, 19.44],
        [-99.14, 19.43],
      ],
    ],
  },
  estatus: EstatusEnum.ACTIVO,
  fechaCreacion: '2026-09-07T18:00:00.000Z',
  fechaActualizacion: '2026-09-07T18:00:00.000Z',
};

@ApiTags('Geocercas')
@ApiBearerAuth('bearer-token')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles()
@Controller('geocercas')
export class GeocercasController {
  constructor(private readonly service: GeocercasService) {}

  @Post()
  @ApiOperation({
    summary: 'Crear geocerca',
    description: [
      'Alta con `estatus = ACTIVO (1)`.',
      '',
      '**idCliente:**',
      '- Accesos del cliente (6, 7, 9…): opcional; por defecto el cliente del token, o uno de sus clientes hijos.',
      '- Roles de alcance global: si se omite, se toma del dueño de `idsProducto` (todos de un solo cliente); sin vehículos o de clientes distintos, 400.',
      '- Siempre dentro del alcance del rol (403).',
      '',
      '**idProducto / idInstalacion / usuariosIds:** obsoletos; usar `idsProducto`. La geocerca sigue al vehículo aunque cambie el equipo; en las respuestas `idInstalacion` es la instalación activa del vehículo (GPS primero).',
      '',
      '**Geometría:** solo GeoJSON `Polygon` o `MultiPolygon` en `[lng, lat]`: anillos cerrados, al menos 3 puntos distintos, máximo 200 vértices, lng −180…180 y lat −90…90. Un círculo se manda ya como Polygon. Si no cumple: 400 `{ message, codigo: \'GEOMETRIA_INVALIDA\' }`. Todos los polígonos de un MultiPolygon cuentan como una sola zona.',
      '',
      '**Permiso (por unidad):** los roles **Cliente (6)**, **Operador (7)** y **Usuario (9)** necesitan `geocercasApp` en las funciones de la instalación de cada unidad (lo enciende operación en `PATCH /instalaciones/:id/funciones`). Crear: todas las unidades ligadas con el permiso y al menos una. Cambiar nombre, descripción, forma, cliente o estatus: todas las unidades de la geocerca con el permiso (si no, solo se ve). Asociar o quitar: la unidad con el permiso. Si no: 403 `{ message, codigo: \'GEOCERCAS_NO_HABILITADAS\' }`.',
      '',
      '**Vehículos:** `idsProducto` es la lista definitiva; cada vehículo debe ser del cliente de la geocerca o de sus hijos. Los roles 7 y 9 solo agregan o quitan vehículos de sus instalaciones asignadas (403 `VEHICULO_FUERA_DE_ALCANCE`). Para uno solo: `POST`/`DELETE /geocercas/:id/productos/:idProducto`.',
      '',
      'Al guardar se reenvía `monitoreo:actualizacion` de los vehículos afectados (su texto `geocercas`).',
    ].join('\n'),
  })  @ApiBody({ type: CreateGeocercaDto })
  @ApiCreatedResponse({ description: 'Creado correctamente' })
  @ApiBadRequestResponse({
    description: 'Datos inválidos / cliente o usuarios inexistentes',
  })
  @ApiForbiddenResponse({ description: 'Cliente fuera de alcance' })
  @ApiUnauthorizedResponse({ description: 'No autorizado' })
  async create(
    @Body() dto: CreateGeocercaDto,
    @Request() req,
  ): Promise<ApiCrudResponse> {
    return this.service.create(
      dto,
      Number(req.user.idCliente),
      Number(req.user.rol),
      Number(req.user.userId),
    );
  }

  @Get('list')
  @ApiOperation({
    summary: 'Lista de geocercas activas',
    description:
      'Solo `estatus = 1`. Respeta alcance por rol. Query opcional `idCliente`: trae las del cliente y las de sus hijos (`IdPadre`) dentro del alcance del rol. ' +
      'Query opcional `idProducto`: solo las ligadas a ese vehículo. ' +
      'Query opcional `asociablesA` (idProducto): las geocercas a las que se puede asociar ese vehículo, es decir, las del cliente del vehículo y de sus clientes padre (dentro del alcance del rol); vehículo fuera de alcance → `[]`. Gana sobre `idCliente` e `idProducto`.',
  })
  @ApiQuery({ name: 'idCliente', required: false, type: Number })
  @ApiQuery({ name: 'idProducto', required: false, type: Number })
  @ApiQuery({ name: 'asociablesA', required: false, type: Number })
  @ApiOkResponse({
    description: 'Lista obtenida',
    schema: { example: { data: [ITEM_EXAMPLE] } },
  })
  @ApiUnauthorizedResponse({ description: 'No autorizado' })
  async findAllList(
    @Request() req,
    @Query('idCliente') idCliente?: string,
    @Query('idProducto') idProducto?: string,
    @Query('asociablesA') asociablesA?: string,
  ): Promise<ApiResponseCommon> {
    const numero = (v?: string) => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined);
    return this.service.findAllList(
      Number(req.user.idCliente),
      Number(req.user.rol),
      numero(idCliente),
      numero(idProducto),
      numero(asociablesA),
    );
  }

  @Get()
  @ApiOperation({
    summary: 'Lista paginada de geocercas',
    description: 'Incluye activos e inactivos. Alcance por rol del token.',
  })
  @ApiQuery({ name: 'page', required: false, example: 1 })
  @ApiQuery({ name: 'limit', required: false, example: 20 })
  @ApiOkResponse({ description: 'Lista paginada' })
  @ApiUnauthorizedResponse({ description: 'No autorizado' })
  async findAll(
    @Request() req,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ): Promise<ApiResponseCommon> {
    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.min(200, Math.max(1, Number(limit) || 20));
    return this.service.findAll(
      Number(req.user.idCliente),
      Number(req.user.rol),
      pageNum,
      limitNum,
    );
  }

  @Get(':id')
  @ApiOperation({ summary: 'Detalle de una geocerca' })
  @ApiParam({ name: 'id', type: Number })
  @ApiOkResponse({
    description: 'Detalle',
    schema: { example: { data: ITEM_EXAMPLE } },
  })
  @ApiNotFoundResponse({ description: 'No encontrada o fuera de alcance' })
  @ApiUnauthorizedResponse({ description: 'No autorizado' })
  async findOne(
    @Param('id', ParseIntPipe) id: number,
    @Request() req,
  ): Promise<{ data: unknown }> {
    return this.service.findOne(
      id,
      Number(req.user.idCliente),
      Number(req.user.rol),
    );
  }

  @Post(':id/productos/:idProducto')
  @ApiOperation({
    summary: 'Asociar un vehículo a la geocerca',
    description: 'Agrega un solo vehículo sin mandar la lista completa (no pisa los cambios de otro usuario). Mismas reglas que `idsProducto`: vehículo del cliente de la geocerca o de sus hijos (400), roles 7/9 solo sus instalaciones (403 `VEHICULO_FUERA_DE_ALCANCE`), roles 6/7/9 con el permiso en esa unidad (403 `GEOCERCAS_NO_HABILITADAS`). Si ya estaba, no cambia nada. Responde `data.idsProducto` con la lista vigente.',
  })
  @ApiParam({ name: 'id', type: Number })
  @ApiParam({ name: 'idProducto', type: Number })
  async agregarVehiculo(
    @Param('id', ParseIntPipe) id: number,
    @Param('idProducto', ParseIntPipe) idProducto: number,
    @Request() req,
  ): Promise<ApiCrudResponse> {
    return this.service.cambiarVehiculo(id, idProducto, true, Number(req.user.idCliente), Number(req.user.rol), Number(req.user.userId));
  }

  @Delete(':id/productos/:idProducto')
  @ApiOperation({
    summary: 'Quitar un vehículo de la geocerca',
    description: 'Quita un solo vehículo sin mandar la lista completa. Roles 7/9 solo de sus instalaciones (403 `VEHICULO_FUERA_DE_ALCANCE`); roles 6/7/9 con el permiso en esa unidad (403 `GEOCERCAS_NO_HABILITADAS`). Si no estaba, no cambia nada. Responde `data.idsProducto` con la lista vigente.',
  })
  @ApiParam({ name: 'id', type: Number })
  @ApiParam({ name: 'idProducto', type: Number })
  async quitarVehiculo(
    @Param('id', ParseIntPipe) id: number,
    @Param('idProducto', ParseIntPipe) idProducto: number,
    @Request() req,
  ): Promise<ApiCrudResponse> {
    return this.service.cambiarVehiculo(id, idProducto, false, Number(req.user.idCliente), Number(req.user.rol), Number(req.user.userId));
  }

  @Patch('estatus/:id')
  @ApiOperation({
    summary: 'Alternar estatus (activo ↔ inactivo)',
    description:
      'Sin body. Intercambia `estatus` entre `1` (activo) y `0` (inactivo). Es como la App «borra». Roles 6/7/9: 403 `GEOCERCAS_NO_HABILITADAS` si alguna unidad de la geocerca no tiene el permiso.',
  })
  @ApiParam({ name: 'id', type: Number })
  @ApiOkResponse({ description: 'Estatus alternado' })
  @ApiNotFoundResponse({ description: 'No encontrada o fuera de alcance' })
  @ApiUnauthorizedResponse({ description: 'No autorizado' })
  async updateEstatus(
    @Param('id', ParseIntPipe) id: number,
    @Request() req,
  ): Promise<ApiCrudResponse> {
    return this.service.updateEstatus(
      id,
      Number(req.user.idCliente),
      Number(req.user.rol),
      Number(req.user.userId),
    );
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Actualizar geocerca',
    description: [
      'Actualización parcial. `idCliente` cambia el cliente dentro del alcance del token (accesos del cliente: el suyo o un hijo).',
      '`idsProducto`: omitir = no cambia; `[]` = quita todos.',
      '',
      '**Geometría:** solo GeoJSON `Polygon` o `MultiPolygon` en `[lng, lat]`: anillos cerrados, al menos 3 puntos distintos, máximo 200 vértices, lng −180…180 y lat −90…90. Un círculo se manda ya como Polygon. Si no cumple: 400 `{ message, codigo: \'GEOMETRIA_INVALIDA\' }`. Todos los polígonos de un MultiPolygon cuentan como una sola zona.',
      '',
      '**Permiso (por unidad):** los roles **Cliente (6)**, **Operador (7)** y **Usuario (9)** necesitan `geocercasApp` en las funciones de la instalación de cada unidad (lo enciende operación en `PATCH /instalaciones/:id/funciones`). Crear: todas las unidades ligadas con el permiso y al menos una. Cambiar nombre, descripción, forma, cliente o estatus: todas las unidades de la geocerca con el permiso (si no, solo se ve). Asociar o quitar: la unidad con el permiso. Si no: 403 `{ message, codigo: \'GEOCERCAS_NO_HABILITADAS\' }`.',
      '',
      '**Vehículos:** `idsProducto` es la lista definitiva; cada vehículo debe ser del cliente de la geocerca o de sus hijos. Los roles 7 y 9 solo agregan o quitan vehículos de sus instalaciones asignadas (403 `VEHICULO_FUERA_DE_ALCANCE`). Para uno solo: `POST`/`DELETE /geocercas/:id/productos/:idProducto`.',
      '',
      'Al guardar se reenvía `monitoreo:actualizacion` de los vehículos afectados (su texto `geocercas`).',
    ].join('\n'),
  })
  @ApiParam({ name: 'id', type: Number })
  @ApiBody({ type: UpdateGeocercaDto })
  @ApiOkResponse({ description: 'Actualizado' })
  @ApiNotFoundResponse({ description: 'No encontrada o fuera de alcance' })
  @ApiForbiddenResponse({ description: 'Cliente destino fuera de alcance' })
  @ApiUnauthorizedResponse({ description: 'No autorizado' })
  async update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateGeocercaDto,
    @Request() req,
  ): Promise<ApiCrudResponse> {
    return this.service.update(
      id,
      dto,
      Number(req.user.idCliente),
      Number(req.user.rol),
      Number(req.user.userId),
    );
  }

  @Delete(':id')
  @Roles(EnumRoles.SA, EnumRoles.DEV, EnumRoles.ADMIN, EnumRoles.JEFE_MONITOREO, EnumRoles.MONITOREO)
  @ApiOperation({
    summary: 'Eliminar geocerca permanentemente (roles 1–5)',
    description:
      'Borrado físico, solo operación (roles 1–5); el resto la desactiva con `PATCH /geocercas/estatus/:id`. Sus vehículos ligados se eliminan en cascada.',
  })
  @ApiParam({ name: 'id', type: Number })
  @ApiOkResponse({ description: 'Eliminada permanentemente' })
  @ApiNotFoundResponse({ description: 'No encontrada o fuera de alcance' })
  @ApiUnauthorizedResponse({ description: 'No autorizado' })
  async remove(
    @Param('id', ParseIntPipe) id: number,
    @Request() req,
  ): Promise<ApiCrudResponse> {
    return this.service.remove(
      id,
      Number(req.user.idCliente),
      Number(req.user.rol),
      Number(req.user.userId),
    );
  }
}
