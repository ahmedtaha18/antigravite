import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Body,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { ExportService } from './export.service';
import { TimelineQcService } from './timeline-qc.service';
import { CreateExportDto } from './dto/create-export.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@ApiTags('Timeline Export, QC & FFmpeg Rendering Engine')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller()
export class ExportController {
  constructor(
    private readonly exportService: ExportService,
    private readonly timelineQcService: TimelineQcService,
  ) {}

  @Get('projects/:projectId/timeline/qc')
  @ApiOperation({ summary: 'Run fast Pre-Flight diagnostic QC scan on timeline before rendering' })
  runTimelineQc(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.timelineQcService.runPreExportQc(projectId, userId);
  }

  @Post('projects/:projectId/timeline/loudness-scan')
  @ApiOperation({ summary: 'Execute real FFmpeg EBU R128 loudness scan over project timeline media' })
  runLoudnessScan(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.timelineQcService.runLoudnessScan(projectId, userId);
  }

  @Post('projects/:projectId/timeline/loudness-normalize')
  @ApiOperation({ summary: 'Normalize project audio master via FFmpeg loudnorm and upload to MinIO' })
  runLoudnessNormalize(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() body: { targetLufs?: number; loudnessNorm?: string },
  ) {
    return this.timelineQcService.runLoudnessNormalize(projectId, userId, body);
  }

  @Patch('projects/:projectId/mastering-profile')
  @ApiOperation({ summary: 'Persist Stage 06 Color LUT & Mastering configuration in PostgreSQL' })
  updateMasteringProfile(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() body: Record<string, any>,
  ) {
    return this.timelineQcService.updateMasteringProfile(projectId, userId, body);
  }

  @Post('projects/:projectId/exports')
  @ApiOperation({ summary: 'Trigger asynchronous server-side FFmpeg rendering / NLE interchange export' })
  createExport(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: CreateExportDto,
  ) {
    return this.exportService.createExport(projectId, userId, dto);
  }

  @Get('projects/:projectId/exports')
  @ApiOperation({ summary: 'List all export jobs and render artifacts for a project' })
  getProjectExports(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.exportService.getProjectExports(projectId, userId);
  }

  @Get('exports/:exportId')
  @ApiOperation({ summary: 'Get export status, real-time render progress, and presigned download URLs' })
  getExport(
    @Param('exportId') exportId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.exportService.getExport(exportId, userId);
  }

  @Post('exports/:exportId/cancel')
  @ApiOperation({ summary: 'Cancel an active or queued rendering job' })
  cancelExport(
    @Param('exportId') exportId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.exportService.cancelExport(exportId, userId);
  }
}
