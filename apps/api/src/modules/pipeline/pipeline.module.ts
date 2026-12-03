import { Module } from '@nestjs/common';
import { PipelineService } from './pipeline.service';
import { PipelineController } from './pipeline.controller';
import { ProjectsModule } from '../projects/projects.module';
import { AiEngineModule } from '../ai-engine/ai-engine.module';
import { StoryboardModule } from '../storyboard/storyboard.module';
import { TimelineModule } from '../timeline/timeline.module';
import { ExportModule } from '../export/export.module';
import { CredentialsModule } from '../credentials/credentials.module';

@Module({
  imports: [
    ProjectsModule,
    AiEngineModule,
    StoryboardModule,
    TimelineModule,
    ExportModule,
    CredentialsModule,
  ],
  controllers: [PipelineController],
  providers: [PipelineService],
  exports: [PipelineService],
})
export class PipelineModule {}
