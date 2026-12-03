import { Module } from '@nestjs/common';
import { StoryboardService } from './storyboard.service';
import { StoryboardController } from './storyboard.controller';
import { ProjectsModule } from '../projects/projects.module';
import { AiEngineModule } from '../ai-engine/ai-engine.module';
import { CredentialsModule } from '../credentials/credentials.module';
import { StorageModule } from '../storage/storage.module';
import { TimelineModule } from '../timeline/timeline.module';
import { FlowAutopilotModule } from '../flow-autopilot/flow-autopilot.module';

@Module({
  imports: [ProjectsModule, AiEngineModule, CredentialsModule, StorageModule, TimelineModule, FlowAutopilotModule],
  controllers: [StoryboardController],
  providers: [StoryboardService],
  exports: [StoryboardService],
})
export class StoryboardModule {}
