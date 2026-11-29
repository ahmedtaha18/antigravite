import { Module } from '@nestjs/common';
import { VaultsService } from './vaults.service';
import { VaultsController } from './vaults.controller';
import { ProjectVaultsController } from './project-vaults.controller';
import { ProjectsModule } from '../projects/projects.module';
import { AiEngineModule } from '../ai-engine/ai-engine.module';

@Module({
  imports: [ProjectsModule, AiEngineModule],
  controllers: [VaultsController, ProjectVaultsController],
  providers: [VaultsService],
  exports: [VaultsService],
})
export class VaultsModule {}
