import { BadRequestException, NotFoundException, Body, Controller, Get, Logger, Param, ParseIntPipe, Patch, Request, UseGuards } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';
import { DataSource } from 'typeorm';
import { JwtAuthGuard } from 'src/guard/jwt-auth.guard';
import { RolesGuard } from 'src/guard/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { EnumModulos, EnumRoles } from 'src/common/estatus.enum';
import { EstatusEnumBitcora } from 'src/common/ApiResponse';
import { TenantFilterService, type UsuarioAlcance } from 'src/common/tenant-filter/tenant-filter.service';
import { BitacoraLoggerService } from 'src/bitacora/bitacora.service';
import { MonitoreoGateway } from 'src/monitoreo/monitoreo.gateway';

class PermisoGeocercasAppDto {
  @ApiProperty({ description: 'true = el cliente crea y asocia geocercas desde la App', example: true })
  @IsBoolean()
  habilitado!: boolean;
}

const OPERACION = [EnumRoles.SA, EnumRoles.DEV, EnumRoles.ADMIN, EnumRoles.JEFE_MONITOREO, EnumRoles.MONITOREO];

/** Interruptor de la consola: el cliente puede crear y asociar geocercas desde la App (`Clientes.GeocercasApp`). */
@ApiTags('Geocercas')
@ApiBearerAuth('bearer-token')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...OPERACION)
@Controller('geocercas/permiso-app')
export class GeocercasPermisoController {
  private readonly logger = new Logger(GeocercasPermisoController.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly tenantFilter: TenantFilterService,
    private readonly bitacora: BitacoraLoggerService,
    private readonly moduleRef: ModuleRef,
  ) {}

  private alcance(req: { user: { userId: number; idCliente: number; rol: number } }): UsuarioAlcance {
    return { userId: Number(req.user.userId), idCliente: Number(req.user.idCliente), rol: Number(req.user.rol) };
  }

  @Get(':idCliente')
  @ApiOperation({ summary: 'Permiso de geocercas en la App del cliente (roles 1–5)', description: 'Responde `{ data: { idCliente, geocercasApp } }`.' })
  @ApiParam({ name: 'idCliente', type: Number })
  async leer(@Param('idCliente', ParseIntPipe) idCliente: number, @Request() req) {
    await this.tenantFilter.assertClienteVisible(this.alcance(req), idCliente, 'Cliente');
    const [fila]: Array<{ v: number | string | null }> = await this.dataSource.query('SELECT GeocercasApp AS v FROM Clientes WHERE Id = ?', [idCliente]);
    if (!fila) throw new NotFoundException('Cliente no encontrado');
    return { data: { idCliente, geocercasApp: Number(fila?.v) === 1 } };
  }

  @Patch(':idCliente')
  @ApiOperation({
    summary: 'Encender o apagar geocercas en la App del cliente (roles 1–5)',
    description:
      'Body `{ habilitado: boolean }`. Con el permiso apagado (default), los roles 6/7/9 del cliente reciben 403 `GEOCERCAS_NO_HABILITADAS` al crear, editar, cambiar estatus o asociar; leer sigue igual. Queda en la bitácora y se reenvía `monitoreo:actualizacion` de las instalaciones del cliente (`funciones.geocercasApp`).',
  })
  @ApiParam({ name: 'idCliente', type: Number })
  async cambiar(@Param('idCliente', ParseIntPipe) idCliente: number, @Body() dto: PermisoGeocercasAppDto, @Request() req) {
    if (typeof dto?.habilitado !== 'boolean') throw new BadRequestException('Envía habilitado: true o false');
    await this.tenantFilter.assertClienteVisible(this.alcance(req), idCliente, 'Cliente');
    const valor = dto.habilitado ? 1 : 0;
    const r: { affectedRows?: number } = await this.dataSource.query('UPDATE Clientes SET GeocercasApp = ? WHERE Id = ?', [valor, idCliente]);
    if (!r?.affectedRows) throw new NotFoundException('Cliente no encontrado');
    this.logger.log(`Geocercas en la App del cliente ${idCliente} → ${valor} (userId=${req.user?.userId})`);
    await this.bitacora
      .logToBitacora(
        'Clientes',
        `Geocercas en la App del cliente ID: ${idCliente}: ${dto.habilitado ? 'encendido' : 'apagado'}`,
        'UPDATE',
        { idCliente, geocercasApp: valor },
        Number(req.user?.userId),
        EnumModulos.GEOCERCAS,
        EstatusEnumBitcora.SUCCESS,
      )
      .catch((e: Error) => this.logger.error(`Bitácora de geocercas en la App: ${e?.message}`));
    void this.refrescar(idCliente);
    return { status: 'success', message: 'Permiso actualizado.', data: { idCliente, geocercasApp: dto.habilitado } };
  }

  /** Reenvía el ítem de cada instalación activa del cliente para que la App vea `funciones.geocercasApp`. */
  private async refrescar(idCliente: number): Promise<void> {
    try {
      const gateway = this.moduleRef.get(MonitoreoGateway, { strict: false });
      const filas: Array<{ id: string }> = await this.dataSource.query('SELECT Id AS id FROM Instalaciones WHERE IdCliente = ? AND Estatus = 1', [idCliente]);
      for (const f of filas) await gateway.notificarInstalacion(Number(f.id));
    } catch (e) {
      this.logger.warn(`No se reenviaron las instalaciones del cliente ${idCliente}: ${(e as Error)?.message}`);
    }
  }
}
