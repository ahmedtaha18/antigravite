import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { JobsService } from './jobs.service';
import { JobsController } from './jobs.controller';
import { ProjectsModule } from '../projects/projects.module';
import { AiEngineModule } from '../ai-engine/ai-engine.module';
import { CredentialsModule } from '../credentials/credentials.module';
import { JobsProcessor } from './jobs.processor';

const isTest = process.env.NODE_ENV === 'test' || Boolean(process.env.JEST_WORKER_ID);

@Module({
  imports: [
    ProjectsModule,
    AiEngineModule,
    CredentialsModule,
    BullModule.registerQueue({ name: 'jobs' }),
  ],
  controllers: [JobsController],
  providers: [
    JobsService,
    ...(isTest ? [JobsProcessor] : []),
  ],
  exports: [JobsService, BullModule],
})
export class JobsModule {}
