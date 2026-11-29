import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ExportService } from './export.service';
import { ExportController } from './export.controller';
import { TimelineQcService } from './timeline-qc.service';
import { MediaConformanceService } from './media-conformance.service';
import { AudioMixerService } from './audio-mixer.service';
import { NleInterchangeService } from './nle-interchange.service';
import { TimelineModule } from '../timeline/timeline.module';
import { ProjectsModule } from '../projects/projects.module';
import { StorageModule } from '../storage/storage.module';
import { ExportProcessor } from './export.processor';

const isTest = process.env.NODE_ENV === 'test' || Boolean(process.env.JEST_WORKER_ID);

@Module({
  imports: [
    TimelineModule,
    ProjectsModule,
    StorageModule,
    BullModule.registerQueue({ name: 'export' }),
  ],
  controllers: [ExportController],
  providers: [
    ExportService,
    TimelineQcService,
    MediaConformanceService,
    AudioMixerService,
    NleInterchangeService,
    ...(isTest ? [ExportProcessor] : []),
  ],
  exports: [
    ExportService,
    TimelineQcService,
    MediaConformanceService,
    AudioMixerService,
    NleInterchangeService,
    BullModule,
  ],
})
export class ExportModule {}
