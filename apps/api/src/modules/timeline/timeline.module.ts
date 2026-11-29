import { Module } from '@nestjs/common';
import { TimelineService } from './timeline.service';
import { SubtitlesService } from './subtitles.service';
import { TimelineController } from './timeline.controller';
import { ProjectsModule } from '../projects/projects.module';

@Module({
  imports: [ProjectsModule],
  controllers: [TimelineController],
  providers: [TimelineService, SubtitlesService],
  exports: [TimelineService, SubtitlesService],
})
export class TimelineModule {}
