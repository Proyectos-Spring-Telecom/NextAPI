import { Module } from '@nestjs/common';
import { MessagingSharedModule } from '../shared/shared.module';
import { SuntechEventsConsumer } from './suntech-events.consumer';
import { SuntechIngestService } from './suntech-ingest.service';
import { ParoEstadoService } from './paro-estado.service';

@Module({
  imports: [MessagingSharedModule],
  providers: [SuntechIngestService, SuntechEventsConsumer, ParoEstadoService],
  exports: [SuntechIngestService, SuntechEventsConsumer],
})
export class SuntechModule {}
