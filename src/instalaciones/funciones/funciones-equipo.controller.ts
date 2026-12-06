import { BadRequestException, Controller, Get, NotFoundException, Query, Request, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { DataSource } from 'typeorm';
import { JwtAuthGuard } from 'src/guard/jwt-auth.guard';
import { RolesGuard } from 'src/guard/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { TenantFilterService } from 'src/common/tenant-filter/tenant-filter.service';
import { filaFunciones, funcionesEquipo } from './funciones-instalacion.util';

/**
 * Funciones efectivas por equipo (número de serie o IMEI), para el gateway de
 * TrackCam: antes de una foto, clip o video en vivo a petición revisa que la
 * instalación tenga `camaraEnVivo` (modelo Y instalación).
 */
@ApiTags('Instalaciones: funciones')
@ApiBearerAuth('bearer-token')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles()
@Controller('instalaciones/funciones')
export class FuncionesEquipoController {
  constructor(
    private readonly dataSource: DataSource,
    private readonly tenantFilter: TenantFilterService,
  ) {}

  @Get('equipo')
  @ApiOperation({
    summary: 'Funciones efectivas del equipo instalado',
    description: '`?serie=` o `?imei=`. `{ data: { idInstalacion, efectivo } }`; 404 sin instalación activa; 403/404 fuera de alcance.',
  })
  @ApiQuery({ name: 'serie', required: false })
  @ApiQuery({ name: 'imei', required: false })
  async porEquipo(@Query('serie') serie: string | undefined, @Query('imei') imei: string | undefined, @Request() req) {
    const s = String(serie ?? '').trim();
    const i = String(imei ?? '').replace(/\D/g, '');
    if (!s && !i) throw new BadRequestException('Envía serie o imei');
    const [fila] = (await this.dataSource.query(
      `SELECT i.Id AS id FROM Instalaciones i JOIN Dispositivos d ON d.Id = i.IdDispositivo
        WHERE i.Estatus = 1 AND ((? <> '' AND d.NumeroSerie = ?) OR (? <> '' AND CAST(d.Imei AS CHAR) = ?))
        ORDER BY i.Id DESC LIMIT 1`,
      [s, s, i, i],
    )) as Array<{ id: number }>;
    if (!fila) throw new NotFoundException('El equipo no tiene instalación activa');
    const idInstalacion = Number(fila.id);
    await this.tenantFilter.assertInstalacionVisible(req.user, idInstalacion);
    const f = await filaFunciones(this.dataSource, idInstalacion);
    if (!f) throw new NotFoundException('El equipo no tiene instalación activa');
    return { data: { idInstalacion, efectivo: funcionesEquipo(f) } };
  }
}
