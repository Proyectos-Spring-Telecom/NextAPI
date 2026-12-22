import {
  Body,
  Controller,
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
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/guard/jwt-auth.guard';
import { RolesGuard } from 'src/guard/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { ApiCrudResponse, ApiResponseCommon } from 'src/common/ApiResponse';
import { DispositivosService } from './dispositivos.service';
import { CreateDispositivosDto } from './dto/create-dispositivos.dto';
import { UpdateDispositivosDto } from './dto/update-dispositivos.dto';
import { UpdateDispositivoEstatusDto } from './dto/update-dispositivo-estatus.dto';
import { DispositivosPaginadoQueryDto } from './dto/dispositivos-paginado-query.dto';
import { CorregirNumeroSerieDto } from './dto/corregir-numero-serie.dto';
import { OBTENER_TODOS_API_QUERY } from 'src/common/dto/obtener-todos-query.dto';
import { EnumRoles } from 'src/common/estatus.enum';

@ApiTags('Dispositivos')
@ApiBearerAuth('bearer-token')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles()
@Controller('dispositivos')
export class DispositivosController {
  constructor(private readonly dispositivosService: DispositivosService) {}

  @Post()
  @ApiOperation({
    summary: 'Crear dispositivo',
    description:
      'Alta de rastreador, AVL o teléfono (datos comunes en `Dispositivos`). ' +
      'Requiere `idTipoDispositivo`. ' +
      'Sin `idCliente` entra al almacén (solo operación: roles 1–5 y 8); con él queda reservado a ese cliente. ' +
      'Los paneles de alarma se crean en POST /dispositivos/paneles porque necesitan datos extra. ' +
      'Los Trackcam se crean en POST /dispositivos/trackcam porque necesitan TrackcamConfig.',
  })
  @ApiResponse({ status: 201, description: 'Dispositivo creado correctamente' })
  @ApiResponse({ status: 400, description: 'Datos inválidos' })
  @ApiResponse({ status: 401, description: 'No autorizado' })
  @ApiResponse({ status: 403, description: 'El cliente está fuera de tu alcance' })
  async create(
    @Body() dto: CreateDispositivosDto,
    @Request() req,
  ): Promise<ApiCrudResponse> {
    return this.dispositivosService.create(dto, req.user.userId, req.user);
  }

  @Get('list')
  @ApiOperation({
    summary: 'Lista completa de dispositivos',
    description:
      'Lista plana de dispositivos disponibles (`estatus = 1`). ' +
      'Incluye todos los tipos (rastreador, AVL, teléfono, panel). ' +
      'Opcionalmente filtra por `idTipoDispositivo` y `idCliente`. Con `idCliente`, operación (roles 1–5 y 8) recibe también los del almacén: es el selector para instalar en ese cliente.',
  })
  @ApiQuery({
    name: 'idTipoDispositivo',
    required: false,
    type: Number,
    description: 'Filtrar por CatTipoDispositivo.Id',
  })
  @ApiQuery({
    name: 'idCliente',
    required: false,
    type: Number,
    description:
      'Filtrar por cliente. Si se omite, aplica el alcance del rol del token.',
  })
  @ApiResponse({ status: 200, description: 'Lista obtenida correctamente' })
  @ApiResponse({ status: 401, description: 'No autorizado' })
  async findAllList(
    @Request() req,
    @Query('idTipoDispositivo') idTipoDispositivo?: string,
    @Query('idCliente') idCliente?: string,
  ): Promise<ApiResponseCommon> {
    const tipo = idTipoDispositivo ? Number(idTipoDispositivo) : undefined;
    const clienteFiltro = idCliente ? Number(idCliente) : undefined;
    return this.dispositivosService.findAllList(
      req.user.idCliente,
      req.user.rol,
      Number.isFinite(tipo) ? tipo : undefined,
      Number.isFinite(clienteFiltro) ? clienteFiltro : undefined,
    );
  }

  @Get('paginado/:page/:limit')
  @ApiOperation({
    summary: 'Lista paginada de dispositivos',
    description:
      'Lista paginada plana con cliente, tipo, marca y modelo. Alcance según rol del token. ' +
      'Por defecto (u `obtenerTodos=0`) excluye INSERVIBLE; con `obtenerTodos=1` incluye todos los estatus.',
  })
  @ApiParam({ name: 'page', description: 'Número de página (base 1)' })
  @ApiParam({ name: 'limit', description: 'Registros por página' })
  @ApiQuery({
    name: 'idTipoDispositivo',
    required: false,
    type: Number,
    description: 'Filtrar por CatTipoDispositivo.Id',
  })
  @ApiQuery(OBTENER_TODOS_API_QUERY)
  @ApiResponse({ status: 200, description: 'Lista paginada obtenida' })
  @ApiResponse({ status: 401, description: 'No autorizado' })
  async findAll(
    @Param('page', ParseIntPipe) page: number,
    @Param('limit', ParseIntPipe) limit: number,
    @Request() req,
    @Query() query: DispositivosPaginadoQueryDto,
  ): Promise<ApiResponseCommon> {
    return this.dispositivosService.findAll(
      req.user.idCliente,
      req.user.rol,
      page,
      limit,
      query.idTipoDispositivo,
      query.obtenerTodos,
    );
  }

  @Get('cliente/:idCliente')
  @ApiOperation({
    summary: 'Lista de dispositivos por cliente',
    description:
      'Dispositivos del `idCliente` con `estatus = 2` (asignado). ' +
      'Respuesta plana (mismo mapeo que el listado). El cliente debe estar en el alcance del rol.',
  })
  @ApiParam({ name: 'idCliente', description: 'ID del cliente' })
  @ApiResponse({ status: 200, description: 'Lista obtenida correctamente' })
  @ApiResponse({ status: 404, description: 'Cliente no encontrado o fuera de tu alcance' })
  @ApiResponse({ status: 401, description: 'No autorizado' })
  async findByIdCliente(
    @Param('idCliente', ParseIntPipe) idCliente: number,
    @Request() req,
  ): Promise<ApiResponseCommon> {
    return this.dispositivosService.findByIdCliente(
      idCliente,
      Number(req.user.idCliente),
      Number(req.user.rol),
      req.user,
    );
  }

  @Get('localizar/:identificador')
  @Roles(
    EnumRoles.SA,
    EnumRoles.DEV,
    EnumRoles.ADMIN,
    EnumRoles.JEFE_MONITOREO,
    EnumRoles.MONITOREO,
    EnumRoles.CLIENTE,
    EnumRoles.TECNICO,
  )
  @ApiOperation({
    summary: 'Dónde está un equipo (por IMEI o número de serie)',
    description:
      'Coincidencia exacta. Para explicar por qué un equipo no sale en `GET /dispositivos/list` (que solo trae disponibles). ' +
      'Además de los datos del dispositivo: `estatusNombre`, `disponible`, `instalacion` (la activa, con unidad y SIM; `null` si no tiene) ' +
      'y `detalle`, un texto listo para mostrar con el paso que falta. Roles 1–6 y 8; el cliente solo ve los equipos de su alcance (404 si no).',
  })
  @ApiParam({ name: 'identificador', description: 'IMEI o número de serie completo' })
  @ApiResponse({ status: 200, description: 'Equipo encontrado' })
  @ApiResponse({ status: 404, description: 'No existe o está fuera de tu alcance' })
  async localizar(@Param('identificador') identificador: string, @Request() req) {
    return this.dispositivosService.localizar(identificador, req.user);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Obtener dispositivo por ID',
    description: 'Busca por ID; el dispositivo debe estar en el alcance del rol (404 si no).',
  })
  @ApiParam({ name: 'id', description: 'ID del dispositivo' })
  @ApiResponse({ status: 200, description: 'Dispositivo encontrado' })
  @ApiResponse({ status: 404, description: 'Dispositivo no encontrado o fuera de tu alcance' })
  @ApiResponse({ status: 401, description: 'No autorizado' })
  async findOne(@Param('id', ParseIntPipe) id: number, @Request() req) {
    return this.dispositivosService.findOne(id, req.user);
  }

  @Patch('estatus/:id')
  @ApiOperation({
    summary: 'Cambiar estatus',
    description:
      'Establece el estatus del dispositivo por ID; el dispositivo debe estar en el alcance del rol (404 si no). Body: `{ "estatus": 0|1|2|3|4|5 }` ' +
      '(0=inactivo, 1=activo/disponible, 2=asignado, 3=baja_remplazo, 4=baja_mantenimiento, 5=inservible). ' +
      'Si el estatus actual es 2 (asignado a una instalación), la operación se rechaza.',
  })
  @ApiParam({ name: 'id', description: 'ID del dispositivo' })
  @ApiBody({ type: UpdateDispositivoEstatusDto })
  @ApiResponse({ status: 200, description: 'Estatus actualizado' })
  @ApiResponse({
    status: 400,
    description: 'estatus inválido o dispositivo asignado a una instalación',
  })
  @ApiResponse({ status: 404, description: 'Dispositivo no encontrado o fuera de tu alcance' })
  @ApiResponse({ status: 401, description: 'No autorizado' })
  async updateEstatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateDispositivoEstatusDto,
    @Request() req,
  ): Promise<ApiCrudResponse> {
    return this.dispositivosService.updateEstatus(
      id,
      dto,
      req.user.idCliente,
      req.user.userId,
      req.user,
    );
  }

  @Patch(':id/corregir-numero-serie')
  @Roles(EnumRoles.SA, EnumRoles.DEV, EnumRoles.ADMIN, EnumRoles.JEFE_MONITOREO)
  @ApiOperation({
    summary: 'Corregir el número de serie (error de captura)',
    description:
      'Roles 1–4, con motivo (mínimo 10 caracteres). Se permite aunque el dispositivo esté instalado o tenga historial: ' +
      'no cambia de equipo. Posiciones, instalaciones y comandos siguen ligados al Id del dispositivo y la telemetría al IMEI, ' +
      'que **no** se puede cambiar por aquí. Reportes y pantallas muestran el número nuevo; lo ya guardado como texto ' +
      '(bitácora, órdenes) conserva el anterior. Queda en bitácora con valor anterior, nuevo y motivo. En una TrackCam el ' +
      'número de serie es el ID JT808: se avisa al gateway (`trackcam.updated`). El `PATCH /dispositivos/:id` normal no cambia.',
  })
  @ApiParam({ name: 'id', description: 'ID del dispositivo' })
  @ApiBody({ type: CorregirNumeroSerieDto })
  @ApiResponse({ status: 200, description: '`data.nombre` = número nuevo; `data.numeroSerieAnterior` = el anterior' })
  @ApiBadRequestResponse({ description: 'Sin número de serie, igual al actual o motivo de menos de 10 caracteres' })
  @ApiForbiddenResponse({ description: 'Solo roles 1–4' })
  @ApiConflictResponse({ description: 'El número ya existe en otro dispositivo, o el dispositivo cambió mientras se procesaba' })
  @ApiResponse({ status: 404, description: 'Dispositivo no encontrado o fuera del alcance del token' })
  async corregirNumeroSerie(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CorregirNumeroSerieDto,
    @Request() req,
  ) {
    return this.dispositivosService.corregirNumeroSerie(id, dto, req.user);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Actualizar dispositivo',
    description:
      'Actualización parcial. Tipo, marca, modelo, eco y cámara se pueden cambiar siempre. IMEI y número de serie solo si el dispositivo no está ni ha estado en una instalación. ' +
      '`idCliente`: un id lo reserva a ese cliente (disponible o inactivo); `null` lo regresa al almacén (solo operación). Un equipo instalado no cambia de cliente: el suyo es el de la instalación.',
  })
  @ApiParam({ name: 'id', description: 'ID del dispositivo' })
  @ApiResponse({ status: 200, description: 'Dispositivo actualizado' })
  @ApiBadRequestResponse({
    description:
      'Datos inválidos, FK inexistente (`idCliente` / tipo / marca / modelo) o número de serie / IMEI ya existente',
  })
  @ApiConflictResponse({
    description:
      'El dispositivo está en una instalación activa, tiene historial de instalaciones (no se puede cambiar cliente, IMEI ni número de serie) o el IMEI / número de serie ya está registrado',
  })
  @ApiForbiddenResponse({
    description: 'El nuevo `idCliente` está fuera del alcance del token',
  })
  @ApiResponse({
    status: 404,
    description: 'Dispositivo no encontrado o fuera del alcance del token',
  })
  @ApiResponse({ status: 401, description: 'No autorizado' })
  async update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateDispositivosDto,
    @Request() req,
  ): Promise<ApiCrudResponse> {
    return this.dispositivosService.update(
      id,
      dto,
      req.user.idCliente,
      req.user.rol,
      req.user.userId,
    );
  }
}
