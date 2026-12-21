import { Module } from '@nestjs/common';
import { TenantFilterModule } from 'src/common/tenant-filter/tenant-filter.module';
import { MonitoreoModule } from 'src/monitoreo/monitoreo.module';
import { GeocodificacionModule } from 'src/geocodificacion/geocodificacion.module';
import { ReporteFlotaController } from './reporte-flota.controller';
import { ReporteFlotaService } from './reporte-flota.service';

/** Reporte de flota (vista legacy "Reporte de Vehículos"): docs/front-next.md §34. */
@Module({
  imports: [MonitoreoModule, TenantFilterModule, GeocodificacionModule],
  controllers: [ReporteFlotaController],
  providers: [ReporteFlotaService],
})
export class ReporteFlotaModule {}
