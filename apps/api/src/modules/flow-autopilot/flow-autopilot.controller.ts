import { Body, Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';
import { FlowAutopilotService } from './flow-autopilot.service';

export class PeekFlowDto {
  @IsBoolean()
  visible!: boolean;
}

@ApiTags('Flow Autopilot Sandbox')
@ApiBearerAuth()
@Controller('flow-autopilot')
export class FlowAutopilotController {
  constructor(private readonly flowAutopilot: FlowAutopilotService) {}

  @Get('status')
  @ApiOperation({ summary: 'Get Flow Autopilot warm Chrome session status & live step telemetry' })
  @ApiResponse({ status: 200, description: 'Flow Autopilot status returned' })
  getStatus() {
    return this.flowAutopilot.getStatus();
  }

  @Post('connect')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Open stealth persistent Chrome to connect Flow Google session' })
  @ApiResponse({ status: 200, description: 'Flow Autopilot connect result returned' })
  async connect() {
    return this.flowAutopilot.connect();
  }

  @Post('peek')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Toggle Flow warm Chrome window visibility on/off-screen via CDP' })
  @ApiResponse({ status: 200, description: 'Flow Autopilot visibility updated' })
  async peek(@Body() dto: PeekFlowDto) {
    return this.flowAutopilot.setPeek(dto.visible);
  }

  @Post('disconnect')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Close active Flow Chrome context and delete .flow-session' })
  @ApiResponse({ status: 200, description: 'Flow Autopilot disconnected' })
  async disconnect() {
    return this.flowAutopilot.disconnect();
  }
}
