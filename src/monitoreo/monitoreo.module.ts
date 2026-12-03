import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from 'src/auth/auth.module';
import { TenantFilterModule } from 'src/common/tenant-filter/tenant-filter.module';
import { Instalaciones } from 'src/entities/Instalaciones';
import { Posiciones } from 'src/entities/Posiciones';
import { UltimaPosicion } from 'src/entities/UltimaPosicion';
import { PuntosInteres } from 'src/entities/PuntosInteres';
import { Usuarios } from 'src/entities/Usuarios';
import { MonitoreoController } from './monitoreo.controller';
import { MonitoreoGateway } from './monitoreo.gateway';
import { MonitoreoService } from './monitoreo.service';
import { TrackcamGatewayClient } from './trackcam-gateway.client';
import { TiempoDetenidoScheduler } from './tiempo-detenido.scheduler';
import { SinReporteScheduler } from './sin-reporte.scheduler';
import { AlertasAtendidasService } from './alertas-atendidas.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Instalaciones,
      Posiciones,
      UltimaPosicion,
      PuntosInteres,
      Usuarios,
    ]),
    TenantFilterModule,
    AuthModule,
    HttpModule.register({
      maxRedirects: 3,
    }),
  ],
  controllers: [MonitoreoController],
  providers: [MonitoreoService, MonitoreoGateway, TrackcamGatewayClient, TiempoDetenidoScheduler, SinReporteScheduler, AlertasAtendidasService],
  exports: [MonitoreoService, MonitoreoGateway],
})
export class MonitoreoModule {}
