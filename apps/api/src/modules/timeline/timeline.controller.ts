import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  ParseBoolPipe,
  Res,
} from '@nestjs/common';
import { Response } from 'express';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { TimelineService } from './timeline.service';
import { SubtitlesService } from './subtitles.service';
import { CreateTrackDto } from './dto/create-track.dto';
import { UpdateTrackDto } from './dto/update-track.dto';
import { AddClipDto } from './dto/add-clip.dto';
import { UpdateClipDto } from './dto/update-clip.dto';
import { SplitClipDto } from './dto/split-clip.dto';
import { AutoAssembleDto } from './dto/auto-assemble.dto';
import { CreateMarkerDto } from './dto/create-marker.dto';
import { UpdateMarkerDto } from './dto/update-marker.dto';
import { CreateSubtitleDto } from './dto/create-subtitle.dto';
import { UpdateSubtitleDto } from './dto/update-subtitle.dto';
import { ImportSrtDto } from './dto/import-srt.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@ApiTags('Multi-Track NLE Timeline Engine')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller()
export class TimelineController {
  constructor(
    private readonly timelineService: TimelineService,
    private readonly subtitlesService: SubtitlesService,
  ) {}

  // -------------------------------------------------------------
  // TIMELINE STATE & AUTO-ASSEMBLE
  // -------------------------------------------------------------

  @Get('projects/:projectId/timeline')
  @ApiOperation({ summary: 'Get full multi-track timeline, placed clips, transitions, markers, and subtitles' })
  getTimeline(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.timelineService.getTimeline(projectId, userId);
  }

  @Post('projects/:projectId/timeline/auto-assemble')
  @ApiOperation({ summary: 'Auto-Assemble rough-cut from active scene shots and audio stems' })
  autoAssemble(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: AutoAssembleDto,
  ) {
    return this.timelineService.autoAssembleRoughCut(projectId, userId, dto);
  }

  // -------------------------------------------------------------
  // MANUAL TRACKS
  // -------------------------------------------------------------

  @Post('projects/:projectId/timeline/tracks')
  @ApiOperation({ summary: 'Create a custom timeline track' })
  createTrack(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: CreateTrackDto,
  ) {
    return this.timelineService.createTrack(projectId, userId, dto);
  }

  @Patch(['timeline/tracks/:trackId', 'projects/:projectId/timeline/tracks/:trackId'])
  @ApiOperation({ summary: 'Update track properties (mute, solo, lock, gain, eq)' })
  updateTrack(
    @Param('trackId') trackId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateTrackDto,
    @Query('projectId') projectId?: string,
    @Param('projectId') routeProjectId?: string,
  ) {
    return this.timelineService.updateTrack(routeProjectId || projectId || '', trackId, userId, dto);
  }

  @Delete(['timeline/tracks/:trackId', 'projects/:projectId/timeline/tracks/:trackId'])
  @ApiOperation({ summary: 'Delete a custom track' })
  deleteTrack(
    @Param('trackId') trackId: string,
    @CurrentUser('id') userId: string,
    @Query('projectId') projectId?: string,
    @Param('projectId') routeProjectId?: string,
  ) {
    return this.timelineService.deleteTrack(routeProjectId || projectId || '', trackId, userId);
  }

  // -------------------------------------------------------------
  // MANUAL CLIPS & RIPPLE EDITING
  // -------------------------------------------------------------

  @Post(['timeline/tracks/:trackId/clips', 'projects/:projectId/timeline/tracks/:trackId/clips'])
  @ApiOperation({ summary: 'Place a media asset or title text card clip onto a track' })
  addClip(
    @Param('trackId') trackId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: AddClipDto,
  ) {
    return this.timelineService.addClip(trackId, userId, dto);
  }

  @Patch(['timeline/clips/:clipId', 'projects/:projectId/timeline/clips/:clipId'])
  @ApiOperation({ summary: 'Update clip timing, trims, end-behavior, volume curves, transforms, and transitions' })
  updateClip(
    @Param('clipId') clipId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateClipDto,
  ) {
    return this.timelineService.updateClip(clipId, userId, dto);
  }

  @Post(['timeline/clips/:clipId/split', 'projects/:projectId/timeline/clips/:clipId/split'])
  @ApiOperation({ summary: 'Blade tool: Split a clip into two independent segments at splitAtSec' })
  splitClip(
    @Param('clipId') clipId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: SplitClipDto,
  ) {
    return this.timelineService.splitClip(clipId, userId, dto);
  }

  @Delete(['timeline/clips/:clipId', 'projects/:projectId/timeline/clips/:clipId'])
  @ApiOperation({ summary: 'Delete a clip (supports ?ripple=true for gap-closing ripple delete or false for lift)' })
  @ApiQuery({ name: 'ripple', required: false, type: Boolean })
  deleteClip(
    @Param('clipId') clipId: string,
    @CurrentUser('id') userId: string,
    @Query('ripple') ripple?: string,
  ) {
    const isRipple = ripple === 'true';
    return this.timelineService.deleteClip(clipId, userId, isRipple);
  }

  // -------------------------------------------------------------
  // TIMELINE REVIEW MARKERS
  // -------------------------------------------------------------

  @Get('projects/:projectId/timeline/markers')
  @ApiOperation({ summary: 'List review markers for a project' })
  getMarkers(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.timelineService.getMarkers(projectId, userId);
  }

  @Post('projects/:projectId/timeline/markers')
  @ApiOperation({ summary: 'Add a timestamped review marker' })
  createMarker(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: CreateMarkerDto,
  ) {
    return this.timelineService.createMarker(projectId, userId, dto);
  }

  @Patch('projects/:projectId/timeline/markers/:markerId')
  @ApiOperation({ summary: 'Update a review marker' })
  updateMarker(
    @Param('projectId') projectId: string,
    @Param('markerId') markerId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateMarkerDto,
  ) {
    return this.timelineService.updateMarker(projectId, markerId, userId, dto);
  }

  @Delete('projects/:projectId/timeline/markers/:markerId')
  @ApiOperation({ summary: 'Delete a review marker' })
  deleteMarker(
    @Param('projectId') projectId: string,
    @Param('markerId') markerId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.timelineService.deleteMarker(projectId, markerId, userId);
  }

  // -------------------------------------------------------------
  // TIMELINE SUBTITLES
  // -------------------------------------------------------------

  @Get('projects/:projectId/timeline/subtitles')
  @ApiOperation({ summary: 'List subtitle cues for project' })
  getSubtitles(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.subtitlesService.getSubtitles(projectId, userId);
  }

  @Post('projects/:projectId/timeline/subtitles')
  @ApiOperation({ summary: 'Create a manual subtitle cue' })
  createSubtitle(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: CreateSubtitleDto,
  ) {
    return this.subtitlesService.createSubtitle(projectId, userId, dto);
  }

  @Patch('projects/:projectId/timeline/subtitles/:subtitleId')
  @ApiOperation({ summary: 'Update a subtitle cue' })
  updateSubtitle(
    @Param('projectId') projectId: string,
    @Param('subtitleId') subtitleId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateSubtitleDto,
  ) {
    return this.subtitlesService.updateSubtitle(projectId, subtitleId, userId, dto);
  }

  @Delete('projects/:projectId/timeline/subtitles/:subtitleId')
  @ApiOperation({ summary: 'Delete a subtitle cue' })
  deleteSubtitle(
    @Param('projectId') projectId: string,
    @Param('subtitleId') subtitleId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.subtitlesService.deleteSubtitle(projectId, subtitleId, userId);
  }

  @Post('projects/:projectId/timeline/subtitles/auto-generate')
  @ApiOperation({ summary: 'Auto-generate subtitle cues from scene dialogue blocks' })
  autoGenerateSubtitles(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.subtitlesService.autoGenerateFromScript(projectId, userId);
  }

  @Post('projects/:projectId/timeline/subtitles/import-srt')
  @ApiOperation({ summary: 'Import subtitle cues from SRT file content' })
  importSrt(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: ImportSrtDto,
  ) {
    return this.subtitlesService.importSrt(projectId, userId, dto);
  }

  @Get('projects/:projectId/timeline/subtitles/export-srt')
  @ApiOperation({ summary: 'Export subtitle cues as downloadable .srt format' })
  async exportSrt(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
    @Res() res: Response,
  ) {
    const subtitles = await this.subtitlesService.getSubtitles(projectId, userId);
    const srtContent = this.subtitlesService.exportToSrt(subtitles);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="captions_${projectId}.srt"`);
    return res.send(srtContent);
  }
}
