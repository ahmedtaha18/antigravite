import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { PipelineService } from './pipeline.service';
import { RunAutonomousPipelineDto } from './dto/run-autonomous-pipeline.dto';
import { RepairPipelineStageDto } from './dto/repair-pipeline-stage.dto';

@ApiTags('Autonomous 6-Stage Pipeline & Data Flow Inspector')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller()
export class PipelineController {
  constructor(private readonly pipelineService: PipelineService) {}

  @Post('projects/:projectId/pipeline/run-autonomous')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Launch non-blocking 6-stage autonomous production pipeline (202 Accepted)' })
  @ApiResponse({ status: 202, description: 'Pipeline accepted and running asynchronously' })
  runAutonomous(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: RunAutonomousPipelineDto,
  ) {
    return this.pipelineService.runAutonomousPipeline(projectId, userId, dto);
  }

  @Get('projects/:projectId/pipeline/status')
  @ApiOperation({ summary: 'Get live 6-stage pipeline telemetry and Data Flow Inspector continuity' })
  getStatus(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.pipelineService.getPipelineStatus(projectId, userId);
  }

  @Post('projects/:projectId/pipeline/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Request cancellation of active autonomous pipeline run and release heartbeat lock' })
  cancel(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.pipelineService.cancelPipeline(projectId, userId);
  }

  @Post('projects/:projectId/pipeline/repair')
  @ApiOperation({ summary: 'Execute targeted single-stage server-backed pipeline repair' })
  repair(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: RepairPipelineStageDto,
  ) {
    return this.pipelineService.repairStage(projectId, userId, dto);
  }
}
