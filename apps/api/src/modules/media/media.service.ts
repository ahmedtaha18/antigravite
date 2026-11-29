import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  ConflictException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { ProjectsService } from '../projects/projects.service';
import { PresignMediaUploadDto } from './dto/presign-media-upload.dto';
import { ConfirmMediaUploadDto } from './dto/confirm-media-upload.dto';
import { ImportTakeDto } from './dto/import-take.dto';
import { IngestExternalMediaDto } from './dto/ingest-external-media.dto';
import {
  AssetOrigin,
  AssetSource,
  AssetType,
  StemCategory,
  UserRole,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);
// eslint-disable-next-line @typescript-eslint/no-var-requires
const ffprobePath: string = require('@ffprobe-installer/ffprobe').path;

interface ProbedMediaInfo {
  durationSec: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  codec: string | null;
}

@Injectable()
export class MediaService {
  private readonly logger = new Logger(MediaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly projectsService: ProjectsService,
  ) {}

  private async probeMediaFile(target: string): Promise<ProbedMediaInfo> {
    try {
      const { stdout } = await execFileAsync(
        ffprobePath,
        ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', target],
        { timeout: 10000, maxBuffer: 1024 * 1024 },
      );
      const metadata = JSON.parse(stdout || '{}') as {
        format?: { duration?: string | number };
        streams?: Array<{
          codec_type?: string;
          codec_name?: string;
          width?: number;
          height?: number;
          r_frame_rate?: string;
        }>;
      };
      const videoStream = metadata.streams?.find((s) => s.codec_type === 'video');
      const audioStream = metadata.streams?.find((s) => s.codec_type === 'audio');
      const rawDuration = Number(metadata.format?.duration);
      const durationSec =
        Number.isFinite(rawDuration) && rawDuration > 0
          ? Number(rawDuration.toFixed(3))
          : null;
      let fps: number | null = null;
      if (videoStream?.r_frame_rate && videoStream.r_frame_rate.includes('/')) {
        const [num, den] = videoStream.r_frame_rate.split('/').map(Number);
        if (den > 0 && Number.isFinite(num / den) && num / den > 0) {
          fps = Number((num / den).toFixed(3));
        }
      }
      return {
        durationSec,
        width: videoStream?.width ?? null,
        height: videoStream?.height ?? null,
        fps,
        codec: videoStream?.codec_name || audioStream?.codec_name || null,
      };
    } catch (err: any) {
      this.logger.warn(`ffprobe skipped/failed for ${target}: ${err?.message || 'no metadata'}`);
      return { durationSec: null, width: null, height: null, fps: null, codec: null };
    }
  }

  async presignMediaUpload(
    projectId: string,
    userId: string,
    dto: PresignMediaUploadDto,
  ) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    const sanitizedFilename = dto.filename.trim().replace(/[^\p{L}\p{N}._-]/gu, '_') || `asset-${Date.now()}`;
    const s3Key = `projects/${projectId}/media/${dto.stemCategory.toLowerCase()}/${Date.now()}-${randomUUID().slice(0, 8)}-${sanitizedFilename}`;

    const presigned = await this.storage.generatePresignedUploadUrl(
      s3Key,
      dto.mimeType,
      900,
    );

    return {
      uploadUrl: presigned.uploadUrl,
      s3Key,
      publicUrl: presigned.publicUrl,
      bucket: this.storage.getBucketName(),
    };
  }

  async confirmMediaUpload(
    projectId: string,
    userId: string,
    dto: ConfirmMediaUploadDto,
  ) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    const assetType = this.resolveAssetType(dto.stemCategory);
    const bucket = this.storage.getBucketName();
    const publicUrl = this.storage.getPublicUrl(dto.s3Key);

    const ext = path.extname(dto.s3Key) || '.bin';
    const tmpPath = path.join(os.tmpdir(), `cinecraft-probe-${randomUUID()}${ext}`);
    let probed: ProbedMediaInfo = {
      durationSec: dto.durationSec ?? null,
      width: dto.width ?? null,
      height: dto.height ?? null,
      fps: dto.fps ?? null,
      codec: null,
    };
    let actualByteSize = BigInt(dto.fileSizeBytes);

    try {
      await this.storage.downloadToFile(dto.s3Key, tmpPath);
      const stat = fs.statSync(tmpPath);
      if (stat.size > 0) {
        actualByteSize = BigInt(stat.size);
      }
      const ffprobeRes = await this.probeMediaFile(tmpPath);
      probed = {
        durationSec: ffprobeRes.durationSec ?? dto.durationSec ?? null,
        width: ffprobeRes.width ?? dto.width ?? null,
        height: ffprobeRes.height ?? dto.height ?? null,
        fps: ffprobeRes.fps ?? dto.fps ?? (dto.stemCategory === StemCategory.VIDEO ? 24.0 : null),
        codec: ffprobeRes.codec,
      };
    } catch (err: any) {
      this.logger.warn(`Could not download/probe ${dto.s3Key} from MinIO: ${err.message}`);
    } finally {
      if (fs.existsSync(tmpPath)) {
        try {
          fs.unlinkSync(tmpPath);
        } catch {}
      }
    }

    const mediaAsset = await this.prisma.mediaAsset.create({
      data: {
        projectId,
        shotId: dto.shotId ?? null,
        assetType,
        assetSource: AssetSource.LOCAL_UPLOAD,
        origin: AssetOrigin.USER_UPLOAD,
        stemCategory: dto.stemCategory,
        s3Bucket: bucket,
        s3Key: dto.s3Key,
        publicUrl,
        mimeType: dto.mimeType,
        fileSizeBytes: actualByteSize,
        durationSec: probed.durationSec,
        width: probed.width,
        height: probed.height,
        fps: probed.fps,
        metadata: probed.codec ? { codec: probed.codec } : undefined,
      },
    });

    this.logger.log(`✓ Confirmed & probed user upload: ${mediaAsset.id} (${dto.stemCategory}, duration=${probed.durationSec}s)`);
    return {
      ...mediaAsset,
      fileSizeBytes: Number(mediaAsset.fileSizeBytes),
    };
  }

  async findProjectMedia(
    projectId: string,
    userId: string,
    filters?: { origin?: AssetOrigin; stemCategory?: StemCategory; assetType?: AssetType },
  ) {
    await this.projectsService.requireMembership(projectId, userId);

    const assets = await this.prisma.mediaAsset.findMany({
      where: {
        projectId,
        origin: filters?.origin,
        stemCategory: filters?.stemCategory,
        assetType: filters?.assetType,
      },
      orderBy: { createdAt: 'desc' },
      include: {
        takes: {
          select: { id: true, shotId: true, takeNumber: true, isActive: true },
        },
      },
    });

    return assets.map((a) => {
      const isInternalS3 =
        a.s3Key &&
        !a.s3Key.includes('/media/external/') &&
        (a.publicUrl.includes(a.s3Bucket) || a.publicUrl.includes('X-Amz-'));
      return {
        ...a,
        publicUrl: isInternalS3 ? this.storage.getPublicUrl(a.s3Key) : a.publicUrl,
        fileSizeBytes: Number(a.fileSizeBytes),
      };
    });
  }

  async importTakeOntoShot(shotId: string, userId: string, dto: ImportTakeDto) {
    const shot = await this.prisma.shot.findUnique({
      where: { id: shotId },
      include: { scene: { select: { projectId: true } } },
    });

    if (!shot) {
      throw new NotFoundException(`Shot ${shotId} not found`);
    }

    await this.projectsService.requireRole(shot.scene.projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    const asset = await this.prisma.mediaAsset.findUnique({
      where: { id: dto.mediaAssetId },
    });

    if (!asset || asset.projectId !== shot.scene.projectId) {
      throw new BadRequestException(`MediaAsset ${dto.mediaAssetId} does not belong to this project`);
    }

    // Determine next take number
    const maxTake = await this.prisma.shotTake.findFirst({
      where: { shotId },
      orderBy: { takeNumber: 'desc' },
      select: { takeNumber: true },
    });

    const nextTakeNumber = (maxTake?.takeNumber ?? 0) + 1;
    const shouldActivate = dto.activate ?? false;

    if (shouldActivate) {
      // Deactivate other takes with same stem category on this shot
      await this.prisma.shotTake.updateMany({
        where: { shotId, stemCategory: asset.stemCategory },
        data: { isActive: false },
      });
    }

    const take = await this.prisma.shotTake.create({
      data: {
        shotId,
        takeNumber: nextTakeNumber,
        label: dto.label?.trim() || `Take ${nextTakeNumber} (Imported)`,
        stemCategory: asset.stemCategory,
        origin: asset.origin,
        mediaAssetId: asset.id,
        isActive: shouldActivate,
      },
      include: {
        mediaAsset: true,
      },
    });

    // If activated, also set selectedAssetId on shot
    if (shouldActivate && (asset.stemCategory === StemCategory.VIDEO || asset.stemCategory === StemCategory.IMAGE)) {
      await this.prisma.shot.update({
        where: { id: shotId },
        data: { selectedAssetId: asset.id },
      });
    }

    return {
      ...take,
      mediaAsset: {
        ...take.mediaAsset,
        fileSizeBytes: Number(take.mediaAsset.fileSizeBytes),
      },
    };
  }

  async ingestExternal(
    projectId: string,
    userId: string,
    dto: IngestExternalMediaDto,
  ) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(dto.sourceUrl.trim());
    } catch {
      throw new BadRequestException(`Invalid URL format: "${dto.sourceUrl}". Must be a valid http:// or https:// media URL.`);
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new BadRequestException(`Unsupported URL protocol "${parsedUrl.protocol}". Only http:// and https:// URLs are permitted.`);
    }

    let contentLength = 0;
    let detectedMime = '';
    try {
      let res = await fetch(parsedUrl.toString(), {
        method: 'HEAD',
        signal: AbortSignal.timeout(8000),
      });
      if (res.status === 405) {
        res = await fetch(parsedUrl.toString(), {
          method: 'GET',
          headers: { Range: 'bytes=0-1024' },
          signal: AbortSignal.timeout(8000),
        });
      }
      if (!res.ok) {
        throw new BadRequestException(
          `External media URL returned HTTP ${res.status} (${res.statusText || 'Error'}): ${parsedUrl.toString()}`,
        );
      }
      detectedMime = res.headers.get('content-type') || '';
      if (detectedMime.toLowerCase().includes('text/html')) {
        throw new BadRequestException(
          `URL points to an HTML webpage (${detectedMime}), not a direct video/audio/image media file.`,
        );
      }
      const lenHeader = res.headers.get('content-length');
      if (lenHeader) contentLength = Number(lenHeader) || 0;
    } catch (err: any) {
      if (err instanceof BadRequestException) throw err;
      throw new BadRequestException(
        `External media URL is unreachable (${err?.message || 'network failure'}): ${parsedUrl.toString()}`,
      );
    }

    const bucket = this.storage.getBucketName();
    const urlFilename = parsedUrl.pathname.split('/').pop() || `external_${Date.now()}`;
    const s3Key = `projects/${projectId}/media/external/${Date.now()}-${randomUUID().slice(0, 8)}-${urlFilename}`;

    const probed = await this.probeMediaFile(parsedUrl.toString());

    const mediaAsset = await this.prisma.mediaAsset.create({
      data: {
        projectId,
        assetType: dto.assetType,
        assetSource: AssetSource.LOCAL_UPLOAD,
        origin: AssetOrigin.USER_UPLOAD,
        stemCategory:
          dto.stemCategory ??
          (dto.assetType === AssetType.VIDEO_CLIP
            ? StemCategory.VIDEO
            : dto.assetType === AssetType.IMAGE_KEYFRAME
              ? StemCategory.IMAGE
              : StemCategory.DIALOGUE_TTS),
        s3Bucket: bucket,
        s3Key,
        publicUrl: parsedUrl.toString(),
        mimeType:
          detectedMime ||
          (dto.assetType === AssetType.VIDEO_CLIP
            ? 'video/mp4'
            : dto.assetType === AssetType.IMAGE_KEYFRAME
              ? 'image/png'
              : 'audio/wav'),
        fileSizeBytes: BigInt(contentLength),
        durationSec: probed.durationSec,
        width: probed.width,
        height: probed.height,
        fps: probed.fps,
        metadata: probed.codec ? { codec: probed.codec } : undefined,
      },
    });

    this.logger.log(`✓ Ingested external media: ${mediaAsset.id} (${parsedUrl.toString()})`);
    return {
      ...mediaAsset,
      fileSizeBytes: Number(mediaAsset.fileSizeBytes),
    };
  }

  async deleteProjectMedia(projectId: string, mediaId: string, userId: string) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    const asset = await this.prisma.mediaAsset.findUnique({
      where: { id: mediaId },
    });

    if (!asset || asset.projectId !== projectId) {
      throw new NotFoundException(`MediaAsset ${mediaId} not found in project ${projectId}`);
    }

    const [clipCount, takeCount, shotSelectedCount] = await Promise.all([
      this.prisma.timelineClip.count({ where: { mediaAssetId: mediaId } }),
      this.prisma.shotTake.count({ where: { mediaAssetId: mediaId } }),
      this.prisma.shot.count({ where: { selectedAssetId: mediaId } }),
    ]);

    if (clipCount > 0 || takeCount > 0 || shotSelectedCount > 0) {
      const filename = asset.s3Key.split('/').pop() || asset.id;
      throw new ConflictException(
        `Cannot delete "${filename}" because it is actively referenced by ${clipCount} Timeline Clip(s), ${takeCount} Shot Take(s), and ${shotSelectedCount} Active Shot(s). Remove those references before deleting.`,
      );
    }

    // Delete physical MinIO S3 object if stored in our MinIO bucket
    if (asset.s3Key && !asset.s3Key.includes('/media/external/')) {
      try {
        await this.storage.deleteObject(asset.s3Key);
      } catch (err: any) {
        this.logger.warn(`MinIO DeleteObject warning for ${asset.s3Key}: ${err.message}`);
      }
    }

    await this.prisma.mediaAsset.delete({ where: { id: mediaId } });

    return {
      deleted: true,
      id: mediaId,
      s3Key: asset.s3Key,
      message: `Deleted MediaAsset ${mediaId} from PostgreSQL and MinIO S3.`,
    };
  }

  private resolveAssetType(stem: StemCategory): AssetType {
    switch (stem) {
      case StemCategory.IMAGE:
        return AssetType.IMAGE_KEYFRAME;
      case StemCategory.VIDEO:
        return AssetType.VIDEO_CLIP;
      case StemCategory.DIALOGUE_TTS:
        return AssetType.AUDIO_VOICEOVER;
      case StemCategory.ANIMAL_CREATURE_SFX:
      case StemCategory.AMBIENCE_NATURE:
      case StemCategory.FOLEY_ACTION:
        return AssetType.AUDIO_FOLEY;
      case StemCategory.SCORE_MUSIC:
      case StemCategory.VOCAL_SONG:
        return AssetType.AUDIO_MUSIC;
      default:
        return AssetType.IMAGE_KEYFRAME;
    }
  }
}
