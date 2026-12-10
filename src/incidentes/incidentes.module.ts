import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BitacoraModule } from 'src/bitacora/bitacora.module';
import { MailModule } from 'src/mail/mail.module';
import { TenantFilterModule } from 'src/common/tenant-filter/tenant-filter.module';
import { MonitoreoModule } from 'src/monitoreo/monitoreo.module';
import { Clientes } from 'src/entities/Clientes';
import { Dispositivos } from 'src/entities/Dispositivos';
import { EventoAlarma } from 'src/entities/EventoAlarma';
import { Incidentes } from 'src/entities/Incidentes';
import { Instalaciones } from 'src/entities/Instalaciones';
import { Posiciones } from 'src/entities/Posiciones';
import { SeguimientoIncidentes } from 'src/entities/SeguimientoIncidentes';
import { IncidentesController } from './incidentes.controller';
import { IncidentesService } from './incidentes.service';
import { PanelGestionDatosModule } from 'src/alarmas/gestion/panel-gestion.datos.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Incidentes,
      SeguimientoIncidentes,
      Posiciones,
      EventoAlarma,
      Dispositivos,
      Clientes,
      Instalaciones,
    ]),
    BitacoraModule,
    MailModule,
    TenantFilterModule,
    MonitoreoModule,
    PanelGestionDatosModule,
  ],
  controllers: [IncidentesController],
  providers: [IncidentesService],
  exports: [IncidentesService],
})
export class IncidentesModule {}
