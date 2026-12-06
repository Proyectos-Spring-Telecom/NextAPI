import { BadRequestException, Body, Controller, Get, HttpCode, Post, Request, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { DataSource } from 'typeorm';
import { JwtAuthGuard } from 'src/guard/jwt-auth.guard';
import { RolesGuard } from 'src/guard/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { EnumRoles } from 'src/common/estatus.enum';
import { fechaPared, nowMexicoCityAsUtcDate } from 'src/utils/datetime-mexico.util';
import { PARO_ACEPTACION_TEXTO, PARO_ACEPTACION_VERSION } from './paro-aceptacion';

class AceptarParoDto {
  @ApiProperty({ description: 'Versión del texto que se mostró (la de GET).', example: PARO_ACEPTACION_VERSION })
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  version!: string;
}

@ApiTags('Paro de motor')
@ApiBearerAuth('bearer-token')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('paro-motor/aceptacion')
export class ParoAceptacionController {
  constructor(private readonly dataSource: DataSource) {}

  @Get()
  @Roles(EnumRoles.CLIENTE)
  @ApiOperation({ summary: 'Texto de responsabilidad del paro y si el usuario ya lo aceptó', description: '`{version, texto, aceptada, fechaAceptacion}`.' })
  async obtener(@Request() req) {
    const [fila] = (await this.dataSource.query(
      'SELECT FechaAceptacion AS fecha FROM ParoMotorAceptaciones WHERE IdUsuario = ? AND Version = ?',
      [req.user.userId, PARO_ACEPTACION_VERSION],
    )) as Array<{ fecha: Date }>;
    return {
      data: {
        version: PARO_ACEPTACION_VERSION,
        texto: PARO_ACEPTACION_TEXTO,
        aceptada: !!fila,
        fechaAceptacion: fila ? fechaPared(new Date(fila.fecha)) : null,
      },
    };
  }

  @Post()
  @HttpCode(200)
  @Roles(EnumRoles.CLIENTE)
  @ApiOperation({ summary: 'Aceptar el texto de responsabilidad (una vez por versión)' })
  async aceptar(@Body() dto: AceptarParoDto, @Request() req) {
    if (dto.version !== PARO_ACEPTACION_VERSION) {
      throw new BadRequestException({ message: 'El texto cambió; vuelve a leerlo.', version: PARO_ACEPTACION_VERSION });
    }
    await this.dataSource.query(
      'INSERT IGNORE INTO ParoMotorAceptaciones (IdUsuario, Version, FechaAceptacion) VALUES (?, ?, ?)',
      [req.user.userId, PARO_ACEPTACION_VERSION, nowMexicoCityAsUtcDate()],
    );
    return { status: 'success', message: 'Aceptado.' };
  }
}
