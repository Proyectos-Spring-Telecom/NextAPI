import { Body, Controller, HttpCode, Param, ParseIntPipe, Post, Request, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiProperty, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt } from 'class-validator';
import { Type } from 'class-transformer';
import { JwtAuthGuard } from 'src/guard/jwt-auth.guard';
import { RolesGuard } from 'src/guard/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { EnumRoles } from 'src/common/estatus.enum';
import { UbicarService } from './ubicar.service';

const OPERACION = [EnumRoles.SA, EnumRoles.DEV, EnumRoles.ADMIN, EnumRoles.JEFE_MONITOREO, EnumRoles.MONITOREO];

class UbicarVariasDto {
  @ApiProperty({ type: [Number], description: 'Instalaciones (1–500).' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @Type(() => Number)
  @IsInt({ each: true })
  idInstalaciones!: number[];
}

@ApiTags('Comandos: transmisión forzada')
@ApiBearerAuth('bearer-token')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller()
export class UbicarController {
  constructor(private readonly ubicar: UbicarService) {}

  @Post('instalaciones/:id/ubicar')
  @HttpCode(200)
  @Roles(...OPERACION, EnumRoles.CLIENTE, EnumRoles.USUARIO)
  @ApiOperation({
    summary: 'Pedir la posición ahora (transmisión forzada)',
    description:
      'El equipo reporta su posición en ese momento. Suntech, TrackCam, reloj FA100S y teléfonos con la app de rastreo. ' +
      'El avance llega por `comando:actualizacion`; la posición, como cualquier reporte. Vence en 5 min. 409 UBICAR_NO_DISPONIBLE si la marca no lo permite.',
  })
  @ApiParam({ name: 'id', description: 'Instalación activa' })
  uno(@Param('id', ParseIntPipe) id: number, @Request() req) {
    return this.ubicar.ubicar(req.user, id);
  }

  @Post('comandos/ubicar')
  @HttpCode(200)
  @Roles(...OPERACION)
  @ApiOperation({
    summary: 'Pedir la posición a varias unidades (roles 1–5)',
    description: '`{idInstalaciones}` hasta 500. Responde `{enviados, noEnviados}`; una que no aplica no falla el lote.',
  })
  varias(@Body() dto: UbicarVariasDto, @Request() req) {
    return this.ubicar.ubicarVarias(req.user, dto.idInstalaciones);
  }
}
