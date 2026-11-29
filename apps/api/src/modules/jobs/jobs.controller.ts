import {
  Controller,
  Get,
  Post,
  Body,
  Param,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { JobsService } from './jobs.service';
import { DispatchJobDto } from './dto/dispatch-job.dto';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@ApiTags('Asynchronous BullMQ AI Workflow Engine')
@ApiBearerAuth()
@Controller()
export class JobsController {
  constructor(private readonly jobsService: JobsService) {}

  @Post('projects/:projectId/jobs/dispatch')
  @ApiOperation({ summary: 'Dispatch an AI generation job across Script, Image, Video, Audio, or Foley engines' })
  @ApiResponse({ status: 201, description: 'Job queued and cost verified' })
  async dispatchJob(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: DispatchJobDto,
  ) {
    return this.jobsService.dispatchJob(projectId, userId, dto);
  }

  @Get('jobs/:jobId')
  @ApiOperation({ summary: 'Get asynchronous job status, progress, and output artifacts' })
  @ApiResponse({ status: 200, description: 'Job status returned' })
  async findJob(
    @Param('jobId') jobId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.jobsService.findJob(jobId, userId);
  }

  @Post('jobs/:jobId/cancel')
  @ApiOperation({ summary: 'Cancel an active or queued background AI job' })
  @ApiResponse({ status: 200, description: 'Job cancelled' })
  async cancelJob(
    @Param('jobId') jobId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.jobsService.cancelJob(jobId, userId);
  }
}
