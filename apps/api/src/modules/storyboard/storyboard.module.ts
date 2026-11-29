import { Module } from '@nestjs/common';
import { StoryboardService } from './storyboard.service';
import { StoryboardController } from './storyboard.controller';
import { ProjectsModule } from '../projects/projects.module';
import { AiEngineModule } from '../ai-engine/ai-engine.module';

@Module({
  imports: [ProjectsModule, AiEngineModule],
  controllers: [StoryboardController],
  providers: [StoryboardService],
  exports: [StoryboardService],
})
export class StoryboardModule {}
