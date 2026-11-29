import {
  Controller,
  Get,
  Post,
  Delete,
  Body,
  Param,
  Query,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { MediaService } from './media.service';
import { PresignMediaUploadDto } from './dto/presign-media-upload.dto';
import { ConfirmMediaUploadDto } from './dto/confirm-media-upload.dto';
import { ImportTakeDto } from './dto/import-take.dto';
import { IngestExternalMediaDto } from './dto/ingest-external-media.dto';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AssetOrigin, AssetType, StemCategory } from '@prisma/client';

@ApiTags('Universal External Media Ingestion & Media Bin')
@ApiBearerAuth()
@Controller()
export class MediaController {
  constructor(private readonly mediaService: MediaService) {}

  @Post('projects/:projectId/media/presign-upload')
  @ApiOperation({ summary: 'Generate a presigned S3/MinIO upload URL for BYO external media' })
  @ApiResponse({ status: 201, description: 'Presigned upload URL returned' })
  async presignUpload(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: PresignMediaUploadDto,
  ) {
    return this.mediaService.presignMediaUpload(projectId, userId, dto);
  }

  @Post(['projects/:projectId/media/confirm', 'projects/:projectId/media/confirm-upload'])
  @ApiOperation({ summary: 'Confirm and register uploaded external media in Project Media Bin' })
  @ApiResponse({ status: 201, description: 'MediaAsset created and inspected' })
  async confirmUpload(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: ConfirmMediaUploadDto,
  ) {
    return this.mediaService.confirmMediaUpload(projectId, userId, dto);
  }

  @Post('projects/:projectId/media/ingest-external')
  @ApiOperation({ summary: 'Register an external URL as a BYO MediaAsset' })
  @ApiResponse({ status: 201, description: 'MediaAsset created' })
  async ingestExternal(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: IngestExternalMediaDto,
  ) {
    return this.mediaService.ingestExternal(projectId, userId, dto);
  }

  @Get('projects/:projectId/media')
  @ApiOperation({ summary: 'List all project media assets with optional stem/origin filters' })
  @ApiQuery({ name: 'origin', enum: AssetOrigin, required: false })
  @ApiQuery({ name: 'stemCategory', enum: StemCategory, required: false })
  @ApiQuery({ name: 'assetType', enum: AssetType, required: false })
  async findProjectMedia(
    @Param('projectId') projectId: string,
    @CurrentUser('id') userId: string,
    @Query('origin') origin?: AssetOrigin,
    @Query('stemCategory') stemCategory?: StemCategory,
    @Query('assetType') assetType?: AssetType,
  ) {
    return this.mediaService.findProjectMedia(projectId, userId, { origin, stemCategory, assetType });
  }

  @Post(['shots/:shotId/takes/import', 'shots/:shotId/import-take'])
  @ApiOperation({ summary: 'Import any registered user media as a first-class ShotTake' })
  @ApiResponse({ status: 201, description: 'ShotTake imported and assigned' })
  async importTake(
    @Param('shotId') shotId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: ImportTakeDto,
  ) {
    return this.mediaService.importTakeOntoShot(shotId, userId, dto);
  }

  @Delete('projects/:projectId/media/:mediaId')
  @ApiOperation({ summary: 'Delete unused MediaAsset from PostgreSQL and MinIO S3 (guarded if referenced)' })
  @ApiResponse({ status: 200, description: 'MediaAsset and physical S3 object deleted' })
  @ApiResponse({ status: 409, description: 'Blocked by TimelineClip or ShotTake referential guard' })
  async deleteProjectMedia(
    @Param('projectId') projectId: string,
    @Param('mediaId') mediaId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.mediaService.deleteProjectMedia(projectId, mediaId, userId);
  }
}
