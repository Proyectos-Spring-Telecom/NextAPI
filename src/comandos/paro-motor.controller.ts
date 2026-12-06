import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Request, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/guard/jwt-auth.guard';
import { RolesGuard } from 'src/guard/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { EnumRoles } from 'src/common/estatus.enum';
import { ParoMotorService } from './paro-motor.service';
import { ParoMotorDto } from './dto/paro-motor.dto';

/** Operación y monitoreo; nunca el cliente final. */
const OPERACION = [EnumRoles.SA, EnumRoles.DEV, EnumRoles.ADMIN, EnumRoles.JEFE_MONITOREO, EnumRoles.MONITOREO];

@ApiTags('Paro de motor (Suntech)')
@ApiBearerAuth('bearer-token')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('instalaciones/:id/paro')
export class ParoMotorController {
  constructor(private readonly paro: ParoMotorService) {}

  @Post()
  @HttpCode(200)
  @Roles(...OPERACION, EnumRoles.CLIENTE)
  @ApiOperation({
    summary: 'Activar o quitar el paro de motor (rastreadores Suntech)',
    description:
      'Manda la salida 1 del equipo por springSuntech. Motivo obligatorio (queda con el usuario). Vence en ' +
      '`PARO_MOTOR_VIGENCIA_MIN` (10) minutos si el equipo no se conecta. Activar con la última posición arriba de ' +
      '`PARO_MOTOR_VELOCIDAD_MAX_KMH` (20) responde 409 `EN_MOVIMIENTO` salvo `confirmarEnMovimiento: true`. ' +
      'El avance llega por `comando:actualizacion` en `/monitoreo` y en `GET …/paro`. Roles 1–6 (el 6 en su alcance, con la aceptación de responsabilidad y aviso a monitoreo con incidente).',
  })
  @ApiParam({ name: 'id', description: 'Instalación activa de un rastreador Suntech' })
  @ApiBody({ type: ParoMotorDto })
  @ApiResponse({ status: 200, description: '`data.comando` = id del comando; `data.venceEnMinutos`' })
  @ApiResponse({ status: 409, description: 'El vehículo va en movimiento y no se confirmó' })
  enviar(@Param('id', ParseIntPipe) id: number, @Body() dto: ParoMotorDto, @Request() req) {
    return this.paro.enviar(req.user, id, dto);
  }

  @Get()
  @Roles(...OPERACION, EnumRoles.CLIENTE)
  @ApiOperation({
    summary: 'Estado del paro y paros mandados desde Next',
    description:
      '`data.paro` = lo que reporta el equipo en su salida 1 (`activo`, `desde`); null si aún no la ha reportado. ' +
      'Refleja también los paros por SMS. `data.comandos` = los últimos 50 con estatus, motivo y usuario. Roles 1–6 (el 6 en su alcance, con la aceptación de responsabilidad y aviso a monitoreo con incidente).',
  })
  @ApiParam({ name: 'id', description: 'Instalación activa de un rastreador Suntech' })
  estado(@Param('id', ParseIntPipe) id: number, @Request() req) {
    return this.paro.estado(req.user, id);
  }
}
