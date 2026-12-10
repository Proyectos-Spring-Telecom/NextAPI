import { Module } from '@nestjs/common';
import { SupervisionService } from './supervision.service';
import { SupervisionConsultas } from './supervision.consultas';
import { SupervisionController } from './supervision.controller';

/**
 * Supervisión de la operación: bot de Telegram (apagado salvo
 * SUPERVISION_ENABLED=true) y API /supervision/* de solo lectura para el
 * front y el agente. Ambos usan SupervisionConsultas.
 */
@Module({
  controllers: [SupervisionController],
  providers: [SupervisionService, SupervisionConsultas],
  exports: [SupervisionService, SupervisionConsultas],
})
export class SupervisionModule {}
