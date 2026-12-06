import { UbicarController } from './ubicar.controller';
import { UbicarService } from './ubicar.service';
import { BitacoraModule } from 'src/bitacora/bitacora.module';
import { ParoAceptacionController } from './paro-aceptacion.controller';
import { Module } from '@nestjs/common';
import { RabbitMqModule } from 'src/messaging/core/rabbitmq.module';
import { TenantFilterModule } from 'src/common/tenant-filter/tenant-filter.module';
import { ComandosService } from './comandos.service';
import { RelojComandosService } from './reloj-comandos.service';
import { RelojComandosController } from './reloj-comandos.controller';
import { TrackCamComandosService } from './trackcam-comandos.service';
import { TrackCamComandosController } from './trackcam-comandos.controller';
import { TelefonoComandosService } from './telefono-comandos.service';
import { TelefonoComandosController } from './telefono-comandos.controller';
import { ParoMotorService } from './paro-motor.service';
import { ParoMotorController } from './paro-motor.controller';

/** Comandos de Next a los equipos (docs/motor-activos.md §8). */
@Module({
  imports: [RabbitMqModule, TenantFilterModule, BitacoraModule],
  controllers: [RelojComandosController, TrackCamComandosController, TelefonoComandosController, ParoMotorController, ParoAceptacionController, UbicarController],
  providers: [ComandosService, RelojComandosService, TrackCamComandosService, TelefonoComandosService, ParoMotorService, UbicarService],
  exports: [ComandosService, RelojComandosService],
})
export class ComandosModule {}
