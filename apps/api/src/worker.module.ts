import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { PrismaModule } from './modules/prisma/prisma.module';
import { RedisModule } from './modules/redis/redis.module';
import { StorageModule } from './modules/storage/storage.module';
import { ProjectsModule } from './modules/projects/projects.module';
import { CredentialsModule } from './modules/credentials/credentials.module';
import { AiEngineModule } from './modules/ai-engine/ai-engine.module';
import { JobsModule } from './modules/jobs/jobs.module';
import { ExportModule } from './modules/export/export.module';
import { JobsProcessor } from './modules/jobs/jobs.processor';
import { ExportProcessor } from './modules/export/export.processor';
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
    ProjectsModule,
    CredentialsModule,
    AiEngineModule,
    JobsModule,
    ExportModule,
    BullModule.registerQueue({ name: 'jobs' }),
    BullModule.registerQueue({ name: 'export' }),
  ],
  providers: [JobsProcessor, ExportProcessor, CryptoService],
})
export class WorkerModule {}
