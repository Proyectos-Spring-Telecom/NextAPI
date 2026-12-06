import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Post, Request, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from 'src/guard/jwt-auth.guard';
import { RolesGuard } from 'src/guard/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { EnumRoles } from 'src/common/estatus.enum';
import { AuthService } from '../auth.service';
import { DosFactorService } from './dos-factor.service';
import { CodigoDosFactorDto, DesactivarDosFactorDto, VerificarDosFactorDto } from './dos-factor.dto';

type Req = { user: { userId: number } };

@ApiTags('Autenticación: doble factor')
@ApiBearerAuth('bearer-token')
@Controller('login/dos-factor')
export class DosFactorController {
  constructor(
    private readonly dosFactor: DosFactorService,
    private readonly auth: AuthService,
  ) {}

  @Post('verificar')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @ApiOperation({
    summary: 'Segundo paso del login con doble factor',
    description:
      'Cuando `POST /login` responde `{dosFactor: true, desafio}`, se manda aquí el `desafio` con el código del autenticador (6 dígitos) ' +
      'o uno de respaldo (`xxxx-xxxx`, se consume). Responde igual que el login: `{token, refreshToken, expiresIn}` y, si se usó respaldo, ' +
      '`respaldoRestantes`. 5 códigos mal seguidos bloquean 15 min (403).',
  })
  @ApiResponse({ status: 400, description: 'Código incorrecto' })
  @ApiResponse({ status: 401, description: 'Desafío vencido o inválido: volver a iniciar sesión' })
  @ApiResponse({ status: 403, description: 'Bloqueado por intentos' })
  verificar(@Body() dto: VerificarDosFactorDto) {
    return this.auth.completarDosFactor(dto.desafio, dto.codigo);
  }

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Estado del doble factor del usuario', description: '`{disponible, activo, fechaActivacion, codigosRespaldoRestantes}`.' })
  estado(@Request() req: Req) {
    return this.dosFactor.estado(req.user.userId);
  }

  @Post('iniciar')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  @ApiOperation({
    summary: 'Activación, paso 1: secreto y QR',
    description: 'Devuelve `secreto` (Base32, para teclearlo a mano) y `otpauthUrl` (el front lo pinta como QR). Queda pendiente hasta `activar`.',
  })
  iniciar(@Request() req: Req) {
    return this.dosFactor.iniciar(req.user.userId);
  }

  @Post('activar')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @ApiOperation({
    summary: 'Activación, paso 2: confirmar con el primer código',
    description: 'Activa y devuelve `codigosRespaldo` (10, de un solo uso). Se muestran UNA vez: el front debe pedir que los guarde.',
  })
  activar(@Request() req: Req, @Body() dto: CodigoDosFactorDto) {
    return this.dosFactor.activar(req.user.userId, dto.codigo);
  }

  @Post('desactivar')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @ApiOperation({ summary: 'Desactivar el doble factor', description: 'Pide contraseña y un código vigente (o de respaldo).' })
  desactivar(@Request() req: Req, @Body() dto: DesactivarDosFactorDto) {
    return this.dosFactor.desactivar(req.user.userId, dto.password, dto.codigo);
  }

  @Post('respaldo')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @ApiOperation({ summary: 'Códigos de respaldo nuevos', description: 'Con un código vigente; invalida los anteriores y devuelve 10 nuevos.' })
  respaldo(@Request() req: Req, @Body() dto: CodigoDosFactorDto) {
    return this.dosFactor.regenerarRespaldo(req.user.userId, dto.codigo);
  }

  @Delete('usuario/:idUsuario')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EnumRoles.SA, EnumRoles.DEV, EnumRoles.ADMIN)
  @ApiOperation({ summary: 'Quitar el doble factor a un usuario (roles 1–3)', description: 'Para quien perdió el teléfono y los códigos de respaldo.' })
  @ApiParam({ name: 'idUsuario' })
  restablecer(@Param('idUsuario', ParseIntPipe) idUsuario: number, @Request() req: Req) {
    return this.dosFactor.restablecer(idUsuario, req.user.userId);
  }
}
