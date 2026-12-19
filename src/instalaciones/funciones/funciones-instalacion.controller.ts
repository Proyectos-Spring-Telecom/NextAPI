import { BadRequestException, Body, Controller, Get, Logger, NotFoundException, Param, ParseIntPipe, Patch, Request, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { DataSource } from 'typeorm';
import { ModuleRef } from '@nestjs/core';
import { MonitoreoGateway } from 'src/monitoreo/monitoreo.gateway';
import { JwtAuthGuard } from 'src/guard/jwt-auth.guard';
import { RolesGuard } from 'src/guard/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { EnumRoles } from 'src/common/estatus.enum';
import { TenantFilterService, type UsuarioAlcance } from 'src/common/tenant-filter/tenant-filter.service';
import { nowMexicoCityAsUtcDate } from 'src/utils/datetime-mexico.util';
import { FuncionesInstalacionDto } from './funciones-instalacion.dto';
import { BitacoraLoggerService } from 'src/bitacora/bitacora.service';
import { EstatusEnumBitcora } from 'src/common/ApiResponse';
import { EnumModulos } from 'src/common/estatus.enum';
import { filaFunciones, funcionesEquipo, habilitadoInstalacion, soporteEquipo } from './funciones-instalacion.util';

const OPERACION = [EnumRoles.SA, EnumRoles.DEV, EnumRoles.ADMIN, EnumRoles.JEFE_MONITOREO, EnumRoles.MONITOREO];
const NOMBRE: Record<string, string> = {
  fotos: 'fotos',
  camaraEnVivo: 'video en vivo',
  paroMotor: 'paro de motor',
  configCamaraApp: 'configuración de TrackCam por el cliente',
  configPanelApp: 'configuración de panel por el cliente',
  geocercasApp: 'geocercas desde la App',
};

@ApiTags('Instalaciones: funciones')
@ApiBearerAuth('bearer-token')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('instalaciones/:id/funciones')
export class FuncionesInstalacionController {
  private readonly logger = new Logger(FuncionesInstalacionController.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly tenantFilter: TenantFilterService,
    private readonly bitacora: BitacoraLoggerService,
    private readonly moduleRef: ModuleRef,
  ) {}

  /** Reenvía el ítem por el socket para que la consola y la App vean las funciones nuevas sin reconectar. */
  private async refrescarMonitoreo(id: number): Promise<void> {
    try {
      await this.moduleRef.get(MonitoreoGateway, { strict: false }).notificarInstalacion(id);
    } catch (e) {
      this.logger.warn(`No se reenvió la instalación ${id} por el socket: ${(e as Error)?.message}`);
    }
  }

  private async fila(alcance: UsuarioAlcance, id: number) {
    await this.tenantFilter.assertInstalacionVisible(alcance, id);
    const f = await filaFunciones(this.dataSource, id);
    if (!f) throw new NotFoundException('Instalación no encontrada');
    return f;
  }

  @Get()
  @Roles(...OPERACION, EnumRoles.CLIENTE, EnumRoles.USUARIO)
  @ApiOperation({
    summary: 'Funciones de la instalación',
    description:
      '`soporte` = lo que permite el modelo del equipo (CatModelos; la cámara de accesorio del equipo cuenta para fotos); ' +
      '`habilitado` = lo que operación encendió en esta instalación; `efectivo` = las dos (lo que la app y el web muestran).',
  })
  @ApiParam({ name: 'id', description: 'Instalación activa' })
  async obtener(@Param('id', ParseIntPipe) id: number, @Request() req) {
    const f = await this.fila(req.user, id);
    return { data: { soporte: soporteEquipo(f), habilitado: habilitadoInstalacion(f), efectivo: funcionesEquipo(f) } };
  }

  @Patch()
  @Roles(...OPERACION)
  @ApiOperation({
    summary: 'Encender o apagar funciones en la instalación (roles 1–5)',
    description:
      'Solo los campos enviados. No se puede encender lo que el modelo no soporta (400). Todo arranca apagado: el cliente puede no ' +
      'quererlo o el vehículo no permitirlo.',
  })
  @ApiParam({ name: 'id', description: 'Instalación activa' })
  async actualizar(@Param('id', ParseIntPipe) id: number, @Body() dto: FuncionesInstalacionDto, @Request() req) {
    const f = await this.fila(req.user, id);
    const soporte = soporteEquipo(f);
    const cambios: Record<string, number> = {};
    for (const k of ['fotos', 'camaraEnVivo', 'paroMotor'] as const) {
      if (dto[k] === undefined) continue;
      if (dto[k] && !soporte[k]) throw new BadRequestException(`El modelo del equipo no permite ${NOMBRE[k]}`);
      cambios[k] = dto[k] ? 1 : 0;
    }
    if (dto.geocercasApp !== undefined) {
      if (dto.geocercasApp && !soporte.geocercasApp) throw new BadRequestException('Este equipo no reporta posición: no aplica geocercas desde la App');
      cambios.geocercasApp = dto.geocercasApp ? 1 : 0;
    }
    // Permisos del cliente: no dependen del modelo.
    for (const k of ['configCamaraApp', 'configPanelApp'] as const) {
      if (dto[k] !== undefined) cambios[k] = dto[k] ? 1 : 0;
    }
    if (!Object.keys(cambios).length) {
      throw new BadRequestException('Envía fotos, camaraEnVivo, paroMotor, configCamaraApp, configPanelApp o geocercasApp');
    }
    const COLUMNA: Record<string, string> = {
      fotos: 'Fotos',
      camaraEnVivo: 'CamaraEnVivo',
      paroMotor: 'ParoMotor',
      configCamaraApp: 'ConfigCamaraApp',
      geocercasApp: 'GeocercasApp',
      configPanelApp: 'ConfigPanelApp',
    };
    const sets = Object.keys(cambios).map((k) => `${COLUMNA[k]} = ?`);
    await this.dataSource.query(`UPDATE Instalaciones SET ${sets.join(', ')}, FechaActualizacion = ? WHERE Id = ?`, [
      ...Object.values(cambios),
      nowMexicoCityAsUtcDate(),
      id,
    ]);
    this.logger.log(`Funciones de la instalación ${id} → ${JSON.stringify(cambios)} (userId=${req.user?.userId})`);
    await this.bitacora
      .logToBitacora(
        'Instalaciones',
        `Funciones de la instalación ID: ${id}: ${Object.entries(cambios).map(([k, v]) => `${NOMBRE[k]} ${v ? 'encendido' : 'apagado'}`).join(', ')}`,
        'UPDATE',
        { idInstalacion: id, cambios },
        Number(req.user?.userId),
        EnumModulos.INSTALACIONES,
        EstatusEnumBitcora.SUCCESS,
      )
      .catch((e: Error) => this.logger.error(`Bitácora de funciones: ${e?.message}`));
    void this.refrescarMonitoreo(id);
    const nueva = await filaFunciones(this.dataSource, id);
    return {
      status: 'success',
      message: 'Funciones actualizadas.',
      data: { soporte: soporteEquipo(nueva!), habilitado: habilitadoInstalacion(nueva!), efectivo: funcionesEquipo(nueva!) },
    };
  }
}
