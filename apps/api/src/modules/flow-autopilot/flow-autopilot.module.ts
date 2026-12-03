import { Module } from '@nestjs/common';
import { StorageModule } from '../storage/storage.module';
import { FlowAutopilotController } from './flow-autopilot.controller';
import { FlowAutopilotService } from './flow-autopilot.service';

@Module({
  imports: [StorageModule],
  controllers: [FlowAutopilotController],
  providers: [FlowAutopilotService],
  exports: [FlowAutopilotService],
})
export class FlowAutopilotModule {}
