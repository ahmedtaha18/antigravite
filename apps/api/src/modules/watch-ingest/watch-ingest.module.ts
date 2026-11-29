import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module';
import { WatchIngestController } from './watch-ingest.controller';
import { WatchIngestService } from './watch-ingest.service';

@Module({
  imports: [ProjectsModule],
  controllers: [WatchIngestController],
  providers: [WatchIngestService],
  exports: [WatchIngestService],
})
export class WatchIngestModule {}
