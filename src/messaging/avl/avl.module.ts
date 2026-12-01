import { Module } from '@nestjs/common';
import { RabbitMqMetricsModule } from '../core/rabbitmq-metrics.module';
import { Fa100sModule } from '../fa100s/fa100s.module';
import { SuntechModule } from '../suntech/suntech.module';
import { PhoneModule } from '../phone/phone.module';
import { JimiModule } from '../jimi/jimi.module';
import { Jt808Module } from '../jt808/jt808.module';
import { AvlEventsConsumer } from './avl-events.consumer';
import { MessagingSharedModule } from '../shared/shared.module';
import { TelemetriaPendienteScheduler } from '../pendiente/telemetria-pendiente.scheduler';

@Module({
  imports: [Jt808Module, JimiModule, Fa100sModule, PhoneModule, SuntechModule, RabbitMqMetricsModule, MessagingSharedModule],
  providers: [AvlEventsConsumer, TelemetriaPendienteScheduler],
  exports: [AvlEventsConsumer],
})
export class AvlModule {}
