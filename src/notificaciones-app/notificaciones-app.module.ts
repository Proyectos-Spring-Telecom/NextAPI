import { Global, Module } from '@nestjs/common';
import { NotificacionesAppService } from './notificaciones-app.service';

/** Avisos para el motor de push de NextApp (global: lo usan ingesta, incidentes, geocercas y el scheduler). */
@Global()
@Module({
  providers: [NotificacionesAppService],
  exports: [NotificacionesAppService],
})
export class NotificacionesAppModule {}
