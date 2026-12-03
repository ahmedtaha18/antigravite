import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './modules/prisma/prisma.module';
import { RedisModule } from './modules/redis/redis.module';
import { StorageModule } from './modules/storage/storage.module';
import { HealthModule } from './modules/health/health.module';
import { AuthModule } from './modules/auth/auth.module';
import { ProjectsModule } from './modules/projects/projects.module';
import { VaultsModule } from './modules/vaults/vaults.module';
import { CredentialsModule } from './modules/credentials/credentials.module';
import { MediaModule } from './modules/media/media.module';
import { AiEngineModule } from './modules/ai-engine/ai-engine.module';
import { StoryboardModule } from './modules/storyboard/storyboard.module';
import { JobsModule } from './modules/jobs/jobs.module';
import { UsageModule } from './modules/usage/usage.module';
import { TimelineModule } from './modules/timeline/timeline.module';
import { ExportModule } from './modules/export/export.module';
import { WatchIngestModule } from './modules/watch-ingest/watch-ingest.module';
import { PipelineModule } from './modules/pipeline/pipeline.module';
import { FlowAutopilotModule } from './modules/flow-autopilot/flow-autopilot.module';
import { CryptoService } from './common/crypto/crypto.service';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['../../.env', '.env'],
    }),
    PrismaModule,
    RedisModule,
    StorageModule,
    HealthModule,
    AuthModule,
    ProjectsModule,
    VaultsModule,
    CredentialsModule,
    MediaModule,
    AiEngineModule,
    StoryboardModule,
    JobsModule,
    UsageModule,
    TimelineModule,
    ExportModule,
    WatchIngestModule,
    PipelineModule,
    FlowAutopilotModule,
  ],
  providers: [CryptoService],
  exports: [CryptoService],
})
export class AppModule {}
