import { Module } from '@nestjs/common';
import { SupervisionService } from './supervision.service';

/** Supervisión de monitoreo por Telegram (apagada salvo SUPERVISION_ENABLED=true). */
@Module({
  providers: [SupervisionService],
  exports: [SupervisionService],
})
export class SupervisionModule {}
