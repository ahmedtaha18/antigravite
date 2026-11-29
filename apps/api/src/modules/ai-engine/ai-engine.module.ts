import { Module } from '@nestjs/common';
import { AiRegistryService } from './ai-registry.service';
import { AiEngineController } from './ai-engine.controller';
import { CredentialsModule } from '../credentials/credentials.module';

@Module({
  imports: [CredentialsModule],
  controllers: [AiEngineController],
  providers: [AiRegistryService],
  exports: [AiRegistryService],
})
export class AiEngineModule {}
