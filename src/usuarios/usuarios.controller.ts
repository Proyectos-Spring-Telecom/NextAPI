import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  UseGuards,
  ParseIntPipe,
  Request,
  UseInterceptors,
  UploadedFiles,
  BadRequestException,
} from '@nestjs/common';
import {
  ApiOperation,
  ApiResponse,
  ApiTags,
  ApiBearerAuth,
  ApiParam,
  ApiBody,
  ApiCreatedResponse,
  ApiConsumes,
} from '@nestjs/swagger';
import { UsuariosService } from './usuarios.service';
import { UsuarioAlcance } from 'src/common/tenant-filter/tenant-filter.service';
import { CreateUsuarioDto } from './dto/create-usuario.dto';
import { CreateUsuarioResponseDto } from './dto/create-usuario-response.dto';
import { UpdateUsuarioDto } from './dto/update-usuario.dto';
import { UpdateUsuarioCorreoDto } from './dto/update-usuario-correo.dto';
import { UpdateUsuarioContrasena } from './dto/update-usuario-contrasena.dto';
import { ResetUsuarioContrasenaDto } from './dto/reset-usuario-contrasena.dto';
import { UpdateMiPinDto } from './dto/update-mi-pin.dto';
import { SetFaceAuthDto } from './dto/set-face-auth.dto';
import { AsignarUsuarioInstalacionesDto } from './dto/asignar-usuario-instalaciones.dto';
import { JwtAuthGuard } from 'src/guard/jwt-auth.guard';
import { RolesGuard } from 'src/guard/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { ApiResponseCommon, ApiCrudResponse } from 'src/common/ApiResponse';
import {
  esRolCambioContrasenaOtroUsuario,
  EnumRoles,
} from 'src/common/estatus.enum';
import { usuariosFileFieldsInterceptor } from './usuarios-upload.interceptor';
import {
  usuariosCreateMultipartApiBody,
  usuariosUpdateMultipartApiBody,
} from './usuarios-swagger-multipart';

@ApiTags('Usuarios')
@ApiBearerAuth('bearer-token')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles() // Todos los roles pueden acceder por defecto
@Controller('usuarios')
export class UsuariosController {
  constructor(private readonly usuariosService: UsuariosService) { }

  // ==================== POST ====================

  @Post()
  @Roles()
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(usuariosFileFieldsInterceptor())
  @ApiOperation({
    summary: 'Crear un nuevo usuario',
    description: [
      'Registra un nuevo usuario con `multipart/form-data` y asigna **UsuariosPermisos** desde `permisosIds` (obligatorio, puede ser `[]`).',
      'Opcionalmente asigna **AsignacionSoluciones** desde `solucionesIds` (omitir = sin relaciones).',
      '',
      'Solo crean usuarios los roles **SA (1)**, **Dev (2)**, **Admin (3)**, **Jefe de monitoreo (4)**, **Monitoreo (5)** y **Cliente (6)**; el resto recibe 403. Nadie da un rol de mayor jerarquía que el suyo (Jefe de monitoreo y Monitoreo dan 5–9).',
      'SA asigna cualquier rol; Dev y Admin solo un rol igual o menor en jerarquía (número >= al suyo: 2 → 2..9, 3 → 3..9).',
      'Si quien crea es **Cliente (6)**, el nuevo usuario recibe rol **Usuario (9)** automáticamente (`idRol` del body se ignora).',
      '`idCliente` debe estar en el alcance de quien crea (Cliente 6: su cliente o uno de sus hijos); si no, 403.',
      '',
      'Los arreglos se envían como JSON en texto (`"[1,2,3]"`). `fotoPerfil` opcional: URL en texto o archivo PNG/JPEG.',
    ].join('\n'),
  })
  @ApiBody(usuariosCreateMultipartApiBody)
  @ApiCreatedResponse({
    description: 'Usuario creado exitosamente',
    type: CreateUsuarioResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: [
      'Solicitud inválida. Posibles causas:',
      '- Validación del DTO (contraseña, campos obligatorios, etc.)',
      '- El usuario ya se encuentra registrado',
      '- idRol obligatorio para roles distintos de Cliente y Usuario',
      '- Una o más soluciones proporcionadas no existen',
    ].join('\n'),
  })
  @ApiResponse({
    status: 401,
    description: 'Token JWT ausente o inválido',
  })
  @ApiResponse({
    status: 403,
    description:
      'Rol sin permiso para administrar usuarios, `idRol` de mayor jerarquía que el de quien crea, o `idCliente` fuera de su alcance',
  })
  @ApiResponse({
    status: 500,
    description: 'Error interno al crear el usuario',
  })
  async createUsuario(
    @Body() createUsuarioDto: CreateUsuarioDto,
    @UploadedFiles()
    files: { fotoPerfil?: Express.Multer.File[] },
    @Request() req,
  ): Promise<ApiCrudResponse> {
    return await this.usuariosService.createUsuario(
      createUsuarioDto,
      this.actor(req),
      files?.fotoPerfil?.[0],
    );
  }

  @Post('asignacion/instalaciones')
  @ApiOperation({
    summary: 'Asignar instalaciones a un usuario',
    description: [
      'Sincroniza **UsuariosInstalaciones** para el `idUsuario` indicado (obligatorio en body).',
      '',
      '`instalacionesIds` es la lista **definitiva** de instalaciones activas: crea, reactiva o desactiva relaciones por `estatus`.',
      'Enviar `[]` desactiva todas las asignaciones.',
      '',
      'Validaciones: cada instalación debe existir, tener `estatus = 1` y pertenecer al mismo `idCliente` del usuario destino.',
      'Quien asigna debe ser **SA (1)**, **Dev (2)**, **Admin (3)**, **Jefe de monitoreo (4)**, **Monitoreo (5)** o **Cliente (6)**, ver al usuario según su alcance de clientes y no asignar a un usuario de rol de mayor jerarquía. El jefe de monitoreo asigna a los roles 5–9.',
    ].join('\n'),
  })
  @ApiBody({ type: AsignarUsuarioInstalacionesDto })
  @ApiResponse({
    status: 200,
    description: 'Instalaciones asignadas correctamente',
  })
  @ApiResponse({
    status: 400,
    description:
      'Instalación inválida, inactiva o de otro cliente; o datos del DTO incorrectos',
  })
  @ApiResponse({
    status: 404,
    description: 'Usuario no encontrado o sin acceso',
  })
  @ApiResponse({
    status: 403,
    description: 'Rol sin permiso para administrar usuarios o usuario destino de mayor jerarquía',
  })
  @ApiResponse({
    status: 401,
    description: 'No autorizado',
  })
  async asignarInstalacionesUsuario(
    @Body() dto: AsignarUsuarioInstalacionesDto,
    @Request() req,
  ): Promise<ApiCrudResponse> {
    return await this.usuariosService.asignarInstalacionesUsuario(
      dto,
      this.actor(req),
    );
  }

  @Post('face-auth')
  @ApiOperation({
    summary: 'Registrar IdFaceAuth',
    description:
      'Actualiza únicamente IdFaceAuth del usuario autenticado (ID desde token).',
  })
  @ApiBody({ type: SetFaceAuthDto })
  @ApiResponse({
    status: 201,
    description: 'IdFaceAuth registrado exitosamente',
  })
  @ApiResponse({
    status: 404,
    description: 'Usuario no encontrado',
  })
  @ApiResponse({
    status: 400,
    description: 'El usuario ya tiene IdFaceAuth registrado (rostro afiliado)',
  })
  @ApiResponse({
    status: 401,
    description: 'No autorizado',
  })
  async setFaceAuth(
    @Body() dto: SetFaceAuthDto,
    @Request() req,
  ): Promise<ApiCrudResponse> {
    const idUser = req.user.userId;
    return await this.usuariosService.setIdFaceAuth(+idUser, dto);
  }

  // ==================== GET ====================

  @Get('list')
  @ApiOperation({
    summary: 'Obtener lista completa de usuarios',
    description: 'Obtiene todos los usuarios sin paginación según el rol y permisos',
  })
  @ApiResponse({
    status: 200,
    description: 'Lista completa de usuarios obtenida exitosamente',
  })
  @ApiResponse({
    status: 401,
    description: 'No autorizado',
  })
  async findAllList(@Request() req): Promise<ApiResponseCommon> {
    const idCliente = req.user.idCliente;
    const rol = req.user.rol;
    return await this.usuariosService.getAllListUsuarios(+idCliente, +rol);
  }

  @Get('list/cliente/:id')
  @ApiOperation({
    summary: 'Obtener usuarios por cliente específico',
    description: [
      'Lista usuarios **activos** del cliente indicado en el path (`:id`).',
      'Aplica la **misma jerarquía de roles** que el paginado (`idsRolesVisiblesEnListado`).',
      'El cliente del path debe estar en el alcance del token; si no → 403.',
    ].join('\n'),
  })
  @ApiParam({
    name: 'id',
    type: 'number',
    description: 'ID del cliente a consultar',
    example: 1,
  })
  @ApiResponse({
    status: 200,
    description: 'Lista de usuarios del cliente obtenida exitosamente',
  })
  @ApiResponse({
    status: 403,
    description: 'Cliente fuera de alcance',
  })
  @ApiResponse({
    status: 401,
    description: 'No autorizado',
  })
  async findAllListUsuarioCliente(
    @Param('id', ParseIntPipe) id: number,
    @Request() req,
  ): Promise<ApiResponseCommon> {
    return await this.usuariosService.getAllListUsuariosCliente(
      id,
      Number(req.user.idCliente),
      Number(req.user.rol),
    );
  }

  @Get(':id/instalaciones')
  @ApiOperation({
    summary: 'Obtener instalaciones asignadas a un usuario',
    description:
      'Lista las instalaciones vinculadas al usuario en `UsuariosInstalaciones` (relación activa). ' +
      'El formato de cada instalación es el mismo que en el paginado del módulo instalaciones.',
  })
  @ApiParam({
    name: 'id',
    type: 'number',
    description: 'ID del usuario',
    example: 1,
  })
  @ApiResponse({
    status: 200,
    description: 'Instalaciones del usuario obtenidas exitosamente',
  })
  @ApiResponse({
    status: 404,
    description: 'Usuario no encontrado o sin acceso',
  })
  @ApiResponse({
    status: 401,
    description: 'No autorizado',
  })
  async findInstalacionesByUsuario(
    @Param('id', ParseIntPipe) id: number,
    @Request() req,
  ): Promise<ApiResponseCommon> {
    const idCliente = req.user.idCliente;
    const rol = req.user.rol;
    return await this.usuariosService.getInstalacionesByUsuario(
      id,
      +idCliente,
      +rol,
    );
  }

  @Get(':page/:limit')
  @ApiOperation({
    summary: 'Obtener usuarios con paginación',
    description: [
      'Lista paginada de usuarios filtrada por tenant y por jerarquía de roles.',
      '',
      '**Visibilidad por rol del token:**',
      '- **SA (1):** todos los roles.',
      '- **Dev (2):** Admin, Jefe Monitoreo, Monitoreo, Cliente, Operador, Técnico, Usuario.',
      '- **Admin (3):** Jefe Monitoreo, Monitoreo, Cliente, Operador, Técnico, Usuario.',
      '- **Jefe Monitoreo (4):** Monitoreo, Cliente, Operador, Técnico, Usuario.',
      '- **Monitoreo (5):** Cliente, Operador, Técnico, Usuario.',
      '- **Cliente (6):** Operador, Técnico, Usuario.',
      '- **Operador (7):** Operador.',
      '- **Técnico (8):** Cliente, Usuario.',
      '- **Usuario (9):** Usuario.',
    ].join('\n'),
  })
  @ApiParam({
    name: 'page',
    type: 'number',
    description: 'Número de página',
    example: 1,
  })
  @ApiParam({
    name: 'limit',
    type: 'number',
    description: 'Cantidad de registros por página',
    example: 10,
  })
  @ApiResponse({
    status: 200,
    description: 'Usuarios obtenidos exitosamente con paginación',
  })
  @ApiResponse({
    status: 401,
    description: 'No autorizado',
  })
  async findAll(
    @Param('page', ParseIntPipe) page: number,
    @Param('limit', ParseIntPipe) limit: number,
    @Request() req,
  ): Promise<ApiResponseCommon> {
    const idCliente = req.user.idCliente;
    const rol = req.user.rol;
    const idUser = req.user.userId;
    return await this.usuariosService.getAllUsuario(
      +idUser,
      +idCliente,
      +rol,
      page,
      limit,
    );
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Obtener usuario por ID',
    description: 'Obtiene la información detallada de un usuario específico por su ID',
  })
  @ApiParam({
    name: 'id',
    type: 'number',
    description: 'ID del usuario',
    example: 1,
  })
  @ApiResponse({
    status: 200,
    description: 'Usuario encontrado exitosamente',
  })
  @ApiResponse({
    status: 404,
    description: 'Usuario no encontrado',
  })
  @ApiResponse({
    status: 401,
    description: 'No autorizado',
  })
  async findOne(@Param('id', ParseIntPipe) id: number, @Request() req) {
    const idCliente = req.user.idCliente;
    const rol = req.user.rol;
    return this.usuariosService.getUsuarioByID(+id, +idCliente, +rol);
  }

  // ==================== PATCH ====================

  @Patch('estatus/:id')
  @ApiOperation({
    summary: 'Activar o desactivar un usuario',
    description: [
      'Body `{ "estatus": 1 | 0 }`: deja al usuario activo (1) o inactivo (0). Si ya estaba así, responde 200 sin cambiar nada.',
      'Sin body alterna el estatus (compatibilidad).',
      'Solo **SA (1)**, **Dev (2)**, **Admin (3)**, **Jefe de monitoreo (4)**, **Monitoreo (5)** y **Cliente (6)**; el usuario debe estar en el alcance de clientes de quien cambia (si no, 404)',
      'y no tener un rol de mayor jerarquía (403). Nadie cambia su propio estatus (403).',
    ].join(' '),
  })
  @ApiParam({
    name: 'id',
    type: 'number',
    description: 'ID del usuario',
    example: 1,
  })
  @ApiResponse({
    status: 200,
    description: 'Estatus actualizado exitosamente',
  })
  @ApiResponse({
    status: 404,
    description: 'Usuario no encontrado o fuera de tu alcance',
  })
  @ApiResponse({
    status: 403,
    description:
      'Rol sin permiso para administrar usuarios, usuario de mayor jerarquía o cambio del propio estatus',
  })
  @ApiResponse({
    status: 401,
    description: 'No autorizado',
  })
  async changeUsuarioEstatus(
    @Param('id', ParseIntPipe) id: number,
    @Request() req,
    @Body() body?: { estatus?: unknown },
  ): Promise<ApiCrudResponse> {
    return await this.usuariosService.updateUsuarioEstatus(id, this.actor(req), body?.estatus);
  }

  @Patch('correo/:id')
  @Roles(EnumRoles.SA, EnumRoles.DEV, EnumRoles.ADMIN)
  @ApiOperation({
    summary: 'Cambiar el correo (usuario de acceso)',
    description: [
      'El correo es el `UserName` con el que la persona entra a Next; PATCH /usuarios/:id no lo cambia.',
      'Solo **SA (1)**, **Dev (2)** y **Admin (3)** (si no, 403). El usuario debe estar en su alcance de clientes (404) y no tener un rol de mayor jerarquía (403).',
      'Se guarda en minúsculas y sin espacios; no puede ser igual al actual (400) ni usarlo otro usuario (409).',
      'Cierra las sesiones abiertas del usuario (vuelve a entrar con el correo nuevo y la misma contraseña), lo registra en la bitácora con el correo anterior y el nuevo, y avisa a ambos correos.',
      'Si el aviso no sale, el cambio queda igual y la respuesta trae `avisoEnviado: false`.',
    ].join(' '),
  })
  @ApiParam({ name: 'id', type: 'number', description: 'ID del usuario', example: 1 })
  @ApiBody({ type: UpdateUsuarioCorreoDto })
  @ApiResponse({ status: 200, description: 'Correo actualizado' })
  @ApiResponse({ status: 400, description: 'Correo inválido o igual al actual' })
  @ApiResponse({ status: 403, description: 'Rol sin permiso o usuario de mayor jerarquía' })
  @ApiResponse({ status: 404, description: 'Usuario no encontrado o fuera de tu alcance' })
  @ApiResponse({ status: 409, description: 'El correo ya lo usa otro usuario' })
  async changeUsuarioCorreo(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateUsuarioCorreoDto,
    @Request() req,
  ): Promise<ApiCrudResponse> {
    return await this.usuariosService.updateUsuarioCorreo(id, dto.correo, this.actor(req));
  }

  @Patch('actualizar/contrasena')
  @ApiOperation({
    summary: 'Cambiar mi contraseña',
    description: 'Actualiza la contraseña del usuario autenticado (ID desde token)',
  })
  @ApiBody({ type: UpdateUsuarioContrasena })
  @ApiResponse({
    status: 200,
    description: 'Contraseña actualizada exitosamente',
  })
  @ApiResponse({
    status: 400,
    description: 'Contraseña inválida',
  })
  @ApiResponse({
    status: 404,
    description: 'Usuario no encontrado',
  })
  @ApiResponse({
    status: 401,
    description: 'No autorizado',
  })
  async updateContrasena(
    @Body() updateUsuarioContrasena: UpdateUsuarioContrasena,
    @Request() req,
  ): Promise<ApiCrudResponse> {
    const idUser = req.user.userId;
    return await this.usuariosService.updateContrasena(+idUser, updateUsuarioContrasena);
  }


  @Post('cambiar/accesso')
  @ApiOperation({
    summary: 'Cambiar contraseña (sin contraseña actual)',
    description:
      'Actualiza la contraseña del usuario autenticado (ID desde token) o, si el rol es SA, Admin o Jefe de Monitoreo, del usuario indicado en idUsuario (no de uno con rol de mayor jerarquía: 403).',
  })
  @ApiBody({ type: ResetUsuarioContrasenaDto })
  @ApiResponse({
    status: 200,
    description: 'Contraseña actualizada exitosamente',
  })
  @ApiResponse({
    status: 400,
    description:
      'Contraseña inválida, idUsuario faltante (SA, Admin, Jefe de Monitoreo) o igual a la anterior',
  })
  @ApiResponse({
    status: 403,
    description: 'El usuario indicado tiene un rol de mayor jerarquía que quien cambia la contraseña',
  })
  @ApiResponse({
    status: 401,
    description: 'No autorizado',
  })
  async resetContrasena(
    @Body() dto: ResetUsuarioContrasenaDto,
    @Request() req,
  ): Promise<string> {
    const rol = Number(req.user.rol);
    const idActor = Number(req.user.userId);
    const targetUserId = esRolCambioContrasenaOtroUsuario(rol)
      ? this.resolveTargetUserIdAdmin(dto.idUsuario)
      : idActor;

    return await this.usuariosService.resetContrasena(
      targetUserId,
      idActor,
      dto,
      rol,
    );
  }

  private resolveTargetUserIdAdmin(idUsuario?: number): number {
    if (idUsuario == null || !Number.isFinite(Number(idUsuario))) {
      throw new BadRequestException(
        'idUsuario es obligatorio para roles SA, Admin y Jefe de Monitoreo.',
      );
    }
    return Number(idUsuario);
  }

  @Patch('mi-nip')
  @ApiOperation({
    summary: 'Crear o actualizar mi NIP',
    description: 'Crea o actualiza el NIP del usuario autenticado (ID desde token)',
  })
  @ApiBody({ type: UpdateMiPinDto })
  @ApiResponse({
    status: 200,
    description: 'NIP actualizado exitosamente',
  })
  @ApiResponse({
    status: 404,
    description: 'Usuario no encontrado',
  })
  @ApiResponse({
    status: 401,
    description: 'No autorizado',
  })
  async createMyPin(
    @Body() updateMiPinDto: UpdateMiPinDto,
    @Request() req,
  ): Promise<ApiCrudResponse> {
    const idUser = req.user.userId;
    return await this.usuariosService.createMyPin(+idUser, updateMiPinDto);
  }

  @Patch(':id')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(usuariosFileFieldsInterceptor())
  @ApiOperation({
    summary: 'Actualizar datos del usuario',
    description: [
      'Actualiza con `multipart/form-data`. No modifica contraseña (use PATCH /usuarios/actualizar/contrasena).',
      'Solo sincroniza **UsuariosPermisos** vía `permisosIds` y **AsignacionSoluciones** vía `solucionesIds` (omitir = no cambiar; `[]` = desactivar todos).',
      'Editar a **otro** usuario: solo **SA (1)**, **Dev (2)**, **Admin (3)**, **Jefe de monitoreo (4)**, **Monitoreo (5)** y **Cliente (6)** (si no, 403); el usuario debe estar en su alcance de clientes (si no, 404)',
      'y no tener un rol de mayor jerarquía (403). `idRol`: SA cualquiera; Dev, Admin y Monitoreo solo número >= al suyo (403); si quien actualiza es **Cliente (6)** y envía `idRol`, se fuerza **Usuario (9)**.',
      'Un `idCliente` nuevo debe estar en el alcance de quien edita (403).',
      'Editarse a **sí mismo**: cualquier rol, pero sin cambiar `idRol` ni `idCliente` (403); permisos y soluciones propios solo los cambian SA, Dev y Admin (403).',
      'Adjuntar `fotoPerfil` reemplaza la imagen en S3.',
    ].join(' '),
  })
  @ApiParam({
    name: 'id',
    type: 'number',
    description: 'ID del usuario',
    example: 1,
  })
  @ApiBody(usuariosUpdateMultipartApiBody)
  @ApiResponse({
    status: 200,
    description: 'Usuario actualizado exitosamente',
  })
  @ApiResponse({
    status: 400,
    description: 'Datos inválidos',
  })
  @ApiResponse({
    status: 404,
    description: 'Usuario no encontrado o fuera de tu alcance',
  })
  @ApiResponse({
    status: 403,
    description:
      'Rol sin permiso para administrar usuarios, usuario o rol de mayor jerarquía, cliente fuera de alcance, o cambio del propio rol/cliente/permisos',
  })
  @ApiResponse({
    status: 401,
    description: 'No autorizado',
  })
  async updateUsuario(
    @Param('id', ParseIntPipe) id: number,
    @Body() updateUsuarioDto: UpdateUsuarioDto,
    @UploadedFiles()
    files: { fotoPerfil?: Express.Multer.File[] },
    @Request() req,
  ): Promise<ApiCrudResponse> {
    return await this.usuariosService.updateUsuario(
      id,
      updateUsuarioDto,
      this.actor(req),
      files?.fotoPerfil?.[0],
    );
  }

  /** Usuario del token con lo que necesita el alcance. */
  private actor(req: { user: { userId: number; idCliente: number; rol: number } }): UsuarioAlcance {
    return {
      userId: Number(req.user.userId),
      idCliente: Number(req.user.idCliente),
      rol: Number(req.user.rol),
    };
  }

}
