import { IncidentesAutoModule } from 'src/incidentes/auto/incidentes-auto.module';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from 'src/auth/auth.module';
import { MonitoreoModule } from 'src/monitoreo/monitoreo.module';
import { TenantFilterModule } from 'src/common/tenant-filter/tenant-filter.module';
import { EventoAlarma } from 'src/entities/EventoAlarma';
import { GatewayIngestLog } from 'src/entities/GatewayIngestLog';
import { PanelAlarma } from 'src/entities/PanelAlarma';
import { UltimoEventoAlarma } from 'src/entities/UltimoEventoAlarma';
import { AlarmasController } from './alarmas.controller';
import { AlarmasGateway } from './alarmas.gateway';
import { AlarmasIngestController } from './alarmas-ingest.controller';
import { AlarmasIngestService } from './alarmas-ingest.service';
import { AlarmasService } from './alarmas.service';
import { GatewayHmacGuard } from './gateway/gateway-hmac.guard';
import { PanelOnlineScheduler } from './panel-online.scheduler';
import { PanelHorarioScheduler } from './panel-horario.scheduler';
import { TelemetriaHuerfanosModule } from 'src/telemetria-huerfanos/telemetria-huerfanos.module';
import { PanelGestionController } from './gestion/panel-gestion.controller';
import { PanelGestionDatosModule } from './gestion/panel-gestion.datos.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      EventoAlarma,
      UltimoEventoAlarma,
      PanelAlarma,
      GatewayIngestLog,
    ]),
    AuthModule,
    MonitoreoModule,
    TenantFilterModule,
    TelemetriaHuerfanosModule,
    IncidentesAutoModule,
    PanelGestionDatosModule,
  ],
  controllers: [AlarmasIngestController, AlarmasController, PanelGestionController],
  providers: [
    AlarmasService,
    AlarmasIngestService,
    AlarmasGateway,
    GatewayHmacGuard,
    PanelOnlineScheduler,
    PanelHorarioScheduler,
  ],
  exports: [AlarmasIngestService],
})
export class AlarmasModule {}
