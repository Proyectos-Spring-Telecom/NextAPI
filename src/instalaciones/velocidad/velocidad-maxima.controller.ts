import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Logger,
  NotFoundException,
  Param,
  ParseIntPipe,
  Patch,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { DataSource } from 'typeorm';
import { JwtAuthGuard } from 'src/guard/jwt-auth.guard';
import { RolesGuard } from 'src/guard/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { EnumModulos, EnumRoles } from 'src/common/estatus.enum';
import { TenantFilterService, type UsuarioAlcance } from 'src/common/tenant-filter/tenant-filter.service';
import { BitacoraLoggerService } from 'src/bitacora/bitacora.service';
import { EstatusEnumBitcora } from 'src/common/ApiResponse';
import { nowMexicoCityAsUtcDate } from 'src/utils/datetime-mexico.util';
import { VelocidadMaximaDto } from './velocidad-maxima.dto';
import { limiteVelocidad, VELOCIDAD_EXCESO_POR_OMISION } from './velocidad-maxima.util';

const OPERACION = [EnumRoles.SA, EnumRoles.DEV, EnumRoles.ADMIN, EnumRoles.JEFE_MONITOREO, EnumRoles.MONITOREO];
const esOperacion = (rol: unknown) => (OPERACION as number[]).includes(Number(rol));

type Fila = { velocidadMaxima: number | null; velocidadApp: number };

@ApiTags('Instalaciones: velocidad máxima')
@ApiBearerAuth('bearer-token')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('instalaciones/:id/velocidad-maxima')
export class VelocidadMaximaController {
  private readonly logger = new Logger(VelocidadMaximaController.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly tenantFilter: TenantFilterService,
    private readonly bitacora: BitacoraLoggerService,
  ) {}

  private async fila(alcance: UsuarioAlcance, id: number): Promise<Fila> {
    await this.tenantFilter.assertInstalacionVisible(alcance, id);
    const [f] = (await this.dataSource.query(
      'SELECT VelocidadMaxima AS velocidadMaxima, VelocidadApp AS velocidadApp FROM Instalaciones WHERE Id = ? AND Estatus = 1',
      [id],
    )) as Fila[];
    if (!f) throw new NotFoundException('Instalación no encontrada');
    return f;
  }

  private respuesta(f: Fila, rol: unknown) {
    const velocidadApp = Number(f.velocidadApp) === 1;
    return {
      velocidadMaxima: limiteVelocidad(f.velocidadMaxima),
      velocidadApp,
      porOmision: VELOCIDAD_EXCESO_POR_OMISION,
      puedeCambiar: esOperacion(rol) || (Number(rol) === EnumRoles.CLIENTE && velocidadApp),
    };
  }

  @Get()
  @Roles(...OPERACION, EnumRoles.CLIENTE, EnumRoles.USUARIO)
  @ApiOperation({
    summary: 'Velocidad máxima de la instalación',
    description:
      '`velocidadMaxima` null = sin límite propio (el exceso lo marca el equipo; el tablero usa `porOmision`). ' +
      '`puedeCambiar` dice si el usuario de la sesión puede cambiarla: operación siempre; el cliente solo con `velocidadApp`.',
  })
  @ApiParam({ name: 'id', description: 'Instalación activa' })
  async obtener(@Param('id', ParseIntPipe) id: number, @Request() req) {
    return { data: this.respuesta(await this.fila(req.user, id), req.user?.rol) };
  }

  @Patch()
  @Roles(...OPERACION, EnumRoles.CLIENTE)
  @ApiOperation({
    summary: 'Cambiar la velocidad máxima (operación; cliente solo con velocidadApp)',
    description:
      'Solo los campos enviados. `velocidadApp` solo lo cambia operación (403 para el cliente). El cliente sin `velocidadApp` recibe ' +
      '409 `VELOCIDAD_NO_HABILITADA`. Aplica desde la siguiente posición que reporte la unidad.',
  })
  @ApiParam({ name: 'id', description: 'Instalación activa' })
  async actualizar(@Param('id', ParseIntPipe) id: number, @Body() dto: VelocidadMaximaDto, @Request() req) {
    const rol = req.user?.rol;
    const f = await this.fila(req.user, id);
    const operacion = esOperacion(rol);
    if (!operacion) {
      if (dto.velocidadApp !== undefined) throw new ForbiddenException('Solo operación enciende o apaga el cambio desde la app.');
      if (Number(f.velocidadApp) !== 1) {
        throw new ConflictException({
          message: 'El cambio de velocidad máxima no está habilitado en esta unidad; pídelo a soporte.',
          codigo: 'VELOCIDAD_NO_HABILITADA',
        });
      }
    }

    const sets: string[] = [];
    const valores: unknown[] = [];
    const cambios: Record<string, unknown> = {};
    if (dto.velocidadMaxima !== undefined) {
      sets.push('VelocidadMaxima = ?');
      valores.push(dto.velocidadMaxima);
      cambios.velocidadMaxima = dto.velocidadMaxima;
    }
    if (dto.velocidadApp !== undefined) {
      sets.push('VelocidadApp = ?');
      valores.push(dto.velocidadApp ? 1 : 0);
      cambios.velocidadApp = dto.velocidadApp;
    }
    if (!sets.length) throw new BadRequestException('Envía velocidadMaxima o velocidadApp');

    await this.dataSource.query(`UPDATE Instalaciones SET ${sets.join(', ')}, FechaActualizacion = ? WHERE Id = ?`, [
      ...valores,
      nowMexicoCityAsUtcDate(),
      id,
    ]);
    const texto = [
      cambios.velocidadMaxima !== undefined
        ? cambios.velocidadMaxima === null
          ? 'velocidad máxima quitada (umbral del equipo)'
          : `velocidad máxima ${String(cambios.velocidadMaxima)} km/h (antes ${f.velocidadMaxima ?? 'sin límite propio'})`
        : null,
      cambios.velocidadApp !== undefined ? `cambio por el cliente ${cambios.velocidadApp ? 'encendido' : 'apagado'}` : null,
    ]
      .filter(Boolean)
      .join(', ');
    this.logger.log(`Instalación ${id}: ${texto} (userId=${req.user?.userId}, rol=${rol})`);
    await this.bitacora
      .logToBitacora(
        'Instalaciones',
        `Instalación ID: ${id}: ${texto}`,
        'UPDATE',
        { idInstalacion: id, cambios, antes: { velocidadMaxima: f.velocidadMaxima, velocidadApp: Number(f.velocidadApp) === 1 }, rol },
        Number(req.user?.userId),
        EnumModulos.INSTALACIONES,
        EstatusEnumBitcora.SUCCESS,
      )
      .catch((e: Error) => this.logger.error(`Bitácora de velocidad máxima: ${e?.message}`));
    return { status: 'success', message: 'Velocidad máxima actualizada.', data: this.respuesta(await this.fila(req.user, id), rol) };
  }
}
