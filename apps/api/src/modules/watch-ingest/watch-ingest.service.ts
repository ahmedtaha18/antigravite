import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  BadRequestException,
} from '@nestjs/common';
import {
  AssetOrigin,
  AssetSource,
  AssetType,
  Prisma,
  StemCategory,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectsService } from '../projects/projects.service';
import { StorageService } from '../storage/storage.service';
import { decodeVisualIdentityMeta, encodeVisualIdentityMeta } from '../ai-engine/image-prompt.helper';
import {
  IngestTargetType,
  UpdateWatchConfigDto,
  WatchIngestTargetDto,
} from './dto/watch-ingest.dto';

export interface ActiveWatchTarget {
  projectId: string;
  userId: string;
  targetType: IngestTargetType;
  targetId?: string;
  targetLabel?: string;
  sourceTool?: string;
}

export interface WatchIngestRecord {
  id: string;
  filename: string;
  mimeType: string;
  fileSizeBytes: number;
  publicUrl: string;
  s3Key: string;
  mediaAssetId: string | null;
  boundTarget: {
    projectId: string;
    targetType: IngestTargetType;
    targetId?: string;
    targetLabel?: string;
  } | null;
  sourceTool: string;
  ingestedAt: string;
}

export interface WatchIngestErrorRecord {
  filename: string;
  error: string;
  failedAt: string;
}

const TEMP_DOWNLOAD_SUFFIXES = [
  '.crdownload',
  '.part',
  '.tmp',
  '.download',
  '.opdownload',
];

const SUPPORTED_MIME_MAP: Record<
  string,
  { mime: string; assetType: AssetType; stemCategory: StemCategory }
> = {
  '.png': { mime: 'image/png', assetType: AssetType.IMAGE_KEYFRAME, stemCategory: StemCategory.IMAGE },
  '.jpg': { mime: 'image/jpeg', assetType: AssetType.IMAGE_KEYFRAME, stemCategory: StemCategory.IMAGE },
  '.jpeg': { mime: 'image/jpeg', assetType: AssetType.IMAGE_KEYFRAME, stemCategory: StemCategory.IMAGE },
  '.webp': { mime: 'image/webp', assetType: AssetType.IMAGE_KEYFRAME, stemCategory: StemCategory.IMAGE },
  '.mp4': { mime: 'video/mp4', assetType: AssetType.VIDEO_CLIP, stemCategory: StemCategory.VIDEO },
  '.webm': { mime: 'video/webm', assetType: AssetType.VIDEO_CLIP, stemCategory: StemCategory.VIDEO },
  '.mp3': { mime: 'audio/mpeg', assetType: AssetType.AUDIO_FOLEY, stemCategory: StemCategory.FOLEY_ACTION },
  '.wav': { mime: 'audio/wav', assetType: AssetType.AUDIO_FOLEY, stemCategory: StemCategory.FOLEY_ACTION },
  '.ogg': { mime: 'audio/ogg', assetType: AssetType.AUDIO_FOLEY, stemCategory: StemCategory.FOLEY_ACTION },
};

/**
 * Validates real binary magic bytes against supported media types.
 */
function detectSupportedMedia(
  buffer: Buffer,
  filename: string,
): { mime: string; assetType: AssetType; stemCategory: StemCategory } | null {
  if (buffer.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return SUPPORTED_MIME_MAP['.png'];
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return SUPPORTED_MIME_MAP['.jpg'];
  }

  // RIFF container: WEBP or WAVE
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return SUPPORTED_MIME_MAP['.webp'];
  }
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WAVE'
  ) {
    return SUPPORTED_MIME_MAP['.wav'];
  }

  // MP4: ftyp at offset 4
  if (buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    return SUPPORTED_MIME_MAP['.mp4'];
  }

  // WebM (EBML): 1A 45 DF A3
  if (
    buffer[0] === 0x1a &&
    buffer[1] === 0x45 &&
    buffer[2] === 0xdf &&
    buffer[3] === 0xa3
  ) {
    return SUPPORTED_MIME_MAP['.webm'];
  }

  // OGG: OggS
  if (buffer.subarray(0, 4).toString('ascii') === 'OggS') {
    return SUPPORTED_MIME_MAP['.ogg'];
  }

  // MP3: ID3 tag or MPEG frame sync
  if (
    buffer.subarray(0, 3).toString('ascii') === 'ID3' ||
    (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0)
  ) {
    return SUPPORTED_MIME_MAP['.mp3'];
  }

  // Fallback check if magic bytes were ambiguous: require explicit supported extension
  const ext = path.extname(filename).toLowerCase();
  return SUPPORTED_MIME_MAP[ext] ?? null;
}

@Injectable()
export class WatchIngestService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WatchIngestService.name);
  private enabled = true;
  private watchDir: string;
  private activeTarget: ActiveWatchTarget | null = null;
  private recentIngests: WatchIngestRecord[] = [];
  private recentErrors: WatchIngestErrorRecord[] = [];
  private watcher: fs.FSWatcher | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private readonly processingFiles = new Set<string>();
  private activeScanPromise: Promise<WatchIngestRecord[]> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly projectsService: ProjectsService,
  ) {
    this.watchDir =
      process.env.WATCH_INGEST_DIR?.trim() ||
      path.join(os.homedir(), 'Downloads', 'CineCraft-Inbox');
  }

  onModuleInit() {
    try {
      this.ensureWatchFolders(this.watchDir);
      if (this.enabled) {
        this.startWatcher();
      }
      this.logger.log(`✓ WatchIngestService initialized at ${this.watchDir}`);
    } catch (err: any) {
      this.logger.warn(`WatchIngestService startup deferred: ${err?.message || err}`);
    }
  }

  onModuleDestroy() {
    this.stopWatcher();
  }

  private ensureWatchFolders(dir: string) {
    fs.mkdirSync(dir, { recursive: true });
    fs.mkdirSync(path.join(dir, 'processed'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'failed'), { recursive: true });
  }

  private startWatcher() {
    this.stopWatcher();
    try {
      this.ensureWatchFolders(this.watchDir);
      this.watcher = fs.watch(this.watchDir, (_eventType, filename) => {
        if (!filename || !this.enabled) return;
        const lower = filename.toLowerCase();
        if (lower === 'processed' || lower === 'failed' || lower.startsWith('.')) return;
        void this.scanNowInternal();
      });
      this.watcher.on('error', (err) => {
        this.logger.warn(`FS watcher warning on ${this.watchDir}: ${err.message}`);
      });
      this.pollTimer = setInterval(() => {
        if (this.enabled) {
          void this.scanNowInternal();
        }
      }, 3000);
    } catch (err: any) {
      this.logger.warn(`Could not start watcher on ${this.watchDir}: ${err?.message || err}`);
    }
  }

  private stopWatcher() {
    if (this.watcher) {
      try {
        this.watcher.close();
      } catch {}
      this.watcher = null;
    }
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  getStatus() {
    return {
      enabled: this.enabled,
      watchDir: this.watchDir,
      activeTarget: this.activeTarget
        ? {
            projectId: this.activeTarget.projectId,
            targetType: this.activeTarget.targetType,
            targetId: this.activeTarget.targetId,
            targetLabel: this.activeTarget.targetLabel,
            sourceTool: this.activeTarget.sourceTool,
          }
        : null,
      recentIngests: this.recentIngests,
      recentErrors: this.recentErrors,
    };
  }

  async updateConfig(userId: string, dto: UpdateWatchConfigDto) {
    if (dto.watchDir !== undefined) {
      const resolved = path.resolve(dto.watchDir.trim());
      if (!resolved) {
        throw new BadRequestException('watchDir cannot be empty.');
      }
      this.ensureWatchFolders(resolved);
      this.watchDir = resolved;
    }

    if (dto.clearTarget || dto.activeTarget === null) {
      this.activeTarget = null;
      this.logger.log('WATCH_INGEST_DISARMED');
    } else if (dto.activeTarget) {
      await this.projectsService.requireMembership(dto.activeTarget.projectId, userId);
      this.activeTarget = {
        projectId: dto.activeTarget.projectId,
        userId,
        targetType: dto.activeTarget.targetType,
        targetId: dto.activeTarget.targetId,
        targetLabel: dto.activeTarget.targetLabel,
        sourceTool: dto.activeTarget.sourceTool || 'External Studio',
      };
      this.logger.log(
        `WATCH_INGEST_ARMED (targetType=${this.activeTarget.targetType}, targetId=${this.activeTarget.targetId || 'NONE'}, targetLabel=${this.activeTarget.targetLabel || ''})`,
      );
    }

    if (dto.enabled !== undefined) {
      this.enabled = dto.enabled;
    }

    if (this.enabled) {
      this.startWatcher();
    } else {
      this.stopWatcher();
    }

    return this.getStatus();
  }

  async scanNow(userId?: string) {
    if (userId && this.activeTarget?.projectId) {
      await this.projectsService.requireMembership(this.activeTarget.projectId, userId);
    }
    const ingested = await this.scanNowInternal();
    return {
      ...this.getStatus(),
      ingestedThisScan: ingested,
    };
  }

  private async scanNowInternal(): Promise<WatchIngestRecord[]> {
    if (this.activeScanPromise) {
      return this.activeScanPromise;
    }

    this.activeScanPromise = (async () => {
      const newlyIngested: WatchIngestRecord[] = [];
      try {
        this.ensureWatchFolders(this.watchDir);
        const entries = await fs.promises.readdir(this.watchDir, { withFileTypes: true });

        for (const entry of entries) {
          if (!entry.isFile()) continue;
          const name = entry.name;
          const lower = name.toLowerCase();
          if (name.startsWith('.')) continue;
          if (TEMP_DOWNLOAD_SUFFIXES.some((sfx) => lower.endsWith(sfx))) continue;

          const fullPath = path.join(this.watchDir, name);
          if (this.processingFiles.has(fullPath)) continue;

          this.processingFiles.add(fullPath);
          try {
            const record = await this.processSingleFile(fullPath, name);
            if (record) {
              newlyIngested.push(record);
            }
          } finally {
            this.processingFiles.delete(fullPath);
          }
        }
      } catch (err: any) {
        this.logger.warn(`Watch-folder scan error: ${err?.message || err}`);
      } finally {
        this.activeScanPromise = null;
      }
      return newlyIngested;
    })();

    return this.activeScanPromise;
  }

  private async waitForStableFile(fullPath: string): Promise<number | null> {
    try {
      const stat1 = await fs.promises.stat(fullPath);
      if (!stat1.isFile() || stat1.size <= 0) return null;
      await new Promise((r) => setTimeout(r, 200));
      const stat2 = await fs.promises.stat(fullPath);
      if (!stat2.isFile() || stat2.size <= 0 || stat1.size !== stat2.size) {
        return null;
      }
      return stat2.size;
    } catch {
      return null;
    }
  }

  private moveFileSafely(srcPath: string, destPath: string) {
    try {
      fs.renameSync(srcPath, destPath);
    } catch {
      fs.copyFileSync(srcPath, destPath);
      fs.unlinkSync(srcPath);
    }
  }

  private async processSingleFile(
    fullPath: string,
    filename: string,
  ): Promise<WatchIngestRecord | null> {
    const stableSize = await this.waitForStableFile(fullPath);
    if (stableSize === null) {
      return null;
    }

    const stamp = Date.now();
    try {
      const buffer = await fs.promises.readFile(fullPath);
      const detected = detectSupportedMedia(buffer, filename);
      if (!detected) {
        throw new Error(
          `Unsupported or unrecognized binary media format for "${filename}". Supported: PNG, JPEG, WebP, MP4, WebM, MP3, WAV, OGG.`,
        );
      }

      const target = this.activeTarget;
      if (target?.targetType === 'VOICE_PROFILE' && !detected.mime.startsWith('audio/')) {
        throw new Error(
          `VOICE_PROFILE target requires an audio file (.wav, .mp3, .ogg), but "${filename}" was detected as ${detected.mime}.`,
        );
      }

      const ext = path.extname(filename).toLowerCase() || '.bin';
      const s3Key = `watch-ingest/${stamp}-${randomUUID().slice(0, 8)}${ext}`;
      const upload = await this.storage.uploadBuffer(s3Key, buffer, detected.mime);
      const bucket = this.storage.getBucketName();

      let mediaAssetId: string | null = null;
      let boundTarget: WatchIngestRecord['boundTarget'] = null;
      const sourceTool = target?.sourceTool || 'External Studio';

      this.logger.log(
        `WATCH_INGEST_CAPTURED (filename=${filename}, bytes=${buffer.length}, publicUrl=${upload.publicUrl}, targetType=${target?.targetType || 'NONE'}, targetId=${target?.targetId || 'NONE'})`,
      );

      if (target?.projectId) {
        const mediaAsset = await this.prisma.mediaAsset.create({
          data: {
            projectId: target.projectId,
            shotId: target.targetType === 'SHOT' && target.targetId ? target.targetId : null,
            assetType: detected.assetType,
            assetSource: AssetSource.LOCAL_UPLOAD,
            origin: AssetOrigin.USER_UPLOAD,
            stemCategory: detected.stemCategory,
            s3Bucket: bucket,
            s3Key: upload.s3Key,
            publicUrl: upload.publicUrl,
            mimeType: detected.mime,
            fileSizeBytes: BigInt(buffer.length),
            metadata: {
              watchIngest: true,
              sourceTool,
              originalFilename: filename,
              targetType: target.targetType,
            } as Prisma.InputJsonValue,
          },
        });
        mediaAssetId = mediaAsset.id;

        if (target.targetId) {
          await this.bindAssetToTarget(
            target,
            mediaAsset.id,
            upload.publicUrl,
            upload.s3Key,
            detected.stemCategory,
            sourceTool,
          );
        } else {
          this.logger.warn(
            `WATCH_INGEST_UNBOUND: targetId missing; saved to Media Bin only (filename=${filename}, targetType=${target.targetType}, publicUrl=${upload.publicUrl})`,
          );
        }

        boundTarget = {
          projectId: target.projectId,
          targetType: target.targetType,
          targetId: target.targetId,
          targetLabel: target.targetLabel,
        };
      } else {
        this.logger.warn(
          `WATCH_INGEST_UNBOUND: targetId missing; saved to Media Bin only (filename=${filename}, targetType=${target?.targetType || 'NONE'}, publicUrl=${upload.publicUrl})`,
        );
      }

      const processedPath = path.join(this.watchDir, 'processed', `${stamp}-${filename}`);
      this.moveFileSafely(fullPath, processedPath);

      const record: WatchIngestRecord = {
        id: mediaAssetId || randomUUID(),
        filename,
        mimeType: detected.mime,
        fileSizeBytes: buffer.length,
        publicUrl: upload.publicUrl,
        s3Key: upload.s3Key,
        mediaAssetId,
        boundTarget,
        sourceTool,
        ingestedAt: new Date().toISOString(),
      };

      this.recentIngests = [record, ...this.recentIngests].slice(0, 30);
      this.logger.log(`✓ Watch-ingested "${filename}" -> ${upload.publicUrl}`);
      return record;
    } catch (err: any) {
      const reason = err?.message || String(err);
      this.logger.warn(`Watch-ingest failed for "${filename}": ${reason}`);
      const failedPath = path.join(this.watchDir, 'failed', `${stamp}-${filename}`);
      try {
        if (fs.existsSync(fullPath)) {
          this.moveFileSafely(fullPath, failedPath);
          fs.writeFileSync(`${failedPath}.error.txt`, reason, 'utf8');
        }
      } catch {}
      this.recentErrors = [
        { filename, error: reason, failedAt: new Date().toISOString() },
        ...this.recentErrors,
      ].slice(0, 15);
      return null;
    }
  }

  private async bindAssetToTarget(
    target: ActiveWatchTarget,
    mediaAssetId: string,
    publicUrl: string,
    s3Key: string,
    stemCategory: StemCategory,
    sourceTool: string,
  ) {
    if (!target.targetId) return;

    if (
      target.targetType === 'CHARACTER_FRONT' ||
      target.targetType === 'CHARACTER_SIDE' ||
      target.targetType === 'CHARACTER_BACK'
    ) {
      const existingChar = await this.prisma.character.findFirst({
        where: { id: target.targetId, userId: target.userId },
      });
      if (!existingChar) return;

      const decoded = decodeVisualIdentityMeta(existingChar.promptTags);
      const nextFront = target.targetType === 'CHARACTER_FRONT' ? publicUrl : existingChar.frontReferenceUrl;
      const nextSide = target.targetType === 'CHARACTER_SIDE' ? publicUrl : existingChar.sideReferenceUrl;
      const nextBack = target.targetType === 'CHARACTER_BACK' ? publicUrl : existingChar.backReferenceUrl;

      const nextMeta = {
        ...decoded.metadata,
        ...(target.targetType === 'CHARACTER_FRONT' ? { frontS3Key: s3Key } : {}),
        ...(target.targetType === 'CHARACTER_SIDE' ? { sideS3Key: s3Key } : {}),
        ...(target.targetType === 'CHARACTER_BACK' ? { backS3Key: s3Key } : {}),
      };
      const updatedPromptTags = encodeVisualIdentityMeta(decoded.cleanPromptTags, nextMeta);

      await this.prisma.character.update({
        where: { id: existingChar.id },
        data: {
          ...(target.targetType === 'CHARACTER_FRONT' ? { frontReferenceUrl: publicUrl } : {}),
          ...(target.targetType === 'CHARACTER_SIDE' ? { sideReferenceUrl: publicUrl } : {}),
          ...(target.targetType === 'CHARACTER_BACK' ? { backReferenceUrl: publicUrl } : {}),
          promptTags: updatedPromptTags,
        },
      });
      this.logger.log(
        `WATCH_INGEST_BOUND_CHARACTER (id=${existingChar.id}, name=${existingChar.name}, targetType=${target.targetType}, publicUrl=${publicUrl})`,
      );

      // Sequential turnaround slot advancement: FRONT -> SIDE -> BACK -> Disarm
      let nextTargetType: IngestTargetType | null = null;
      if (target.targetType === 'CHARACTER_FRONT') {
        if (!nextSide?.trim()) nextTargetType = 'CHARACTER_SIDE';
        else if (!nextBack?.trim()) nextTargetType = 'CHARACTER_BACK';
      } else if (target.targetType === 'CHARACTER_SIDE') {
        if (!nextBack?.trim()) nextTargetType = 'CHARACTER_BACK';
        else if (!nextFront?.trim()) nextTargetType = 'CHARACTER_FRONT';
      } else if (target.targetType === 'CHARACTER_BACK') {
        if (!nextFront?.trim()) nextTargetType = 'CHARACTER_FRONT';
        else if (!nextSide?.trim()) nextTargetType = 'CHARACTER_SIDE';
      }

      if (this.activeTarget?.targetId === target.targetId) {
        if (nextTargetType) {
          this.activeTarget = {
            ...this.activeTarget,
            targetType: nextTargetType,
          };
          this.logger.log(
            `✓ Auto-attached ${target.targetType} (S3 synced) for "${existingChar.name}"; advanced target -> ${nextTargetType}`,
          );
        } else {
          this.activeTarget = null;
          this.logger.log(
            `✓ Auto-attached ${target.targetType} (S3 synced) for "${existingChar.name}"; all 3 turnaround angles complete — Watch target disarmed.`,
          );
        }
      }
    } else if (target.targetType === 'LOCATION') {
      const isNight = (target.targetLabel || '').toLowerCase().includes('night');
      await this.prisma.location.updateMany({
        where: { id: target.targetId, userId: target.userId },
        data: isNight ? { nightVariantUrl: publicUrl } : { dayVariantUrl: publicUrl },
      });
      this.logger.log(
        `WATCH_INGEST_BOUND_LOCATION (id=${target.targetId}, variant=${isNight ? 'nightVariantUrl' : 'dayVariantUrl'}, publicUrl=${publicUrl})`,
      );
    } else if (target.targetType === 'PROP') {
      await this.prisma.prop.updateMany({
        where: { id: target.targetId, userId: target.userId },
        data: { referenceUrl: publicUrl },
      });
      this.logger.log(`WATCH_INGEST_BOUND_PROP (id=${target.targetId}, publicUrl=${publicUrl})`);
    } else if (target.targetType === 'VOICE_PROFILE') {
      const existing = await this.prisma.voiceProfile.findFirst({
        where: { id: target.targetId, userId: target.userId },
      });
      if (existing) {
        const currentMappings =
          existing.providerVoiceMappings && typeof existing.providerVoiceMappings === 'object'
            ? (existing.providerVoiceMappings as Record<string, any>)
            : {};
        await this.prisma.voiceProfile.update({
          where: { id: existing.id },
          data: {
            cloneSampleAssetId: mediaAssetId,
            providerVoiceMappings: {
              ...currentMappings,
              sampleAudioUrl: publicUrl,
            } as Prisma.InputJsonValue,
          },
        });
      }
    } else if (target.targetType === 'SHOT') {
      const shot = await this.prisma.shot.findUnique({ where: { id: target.targetId } });
      if (!shot) return;

      const latestTake = await this.prisma.shotTake.findFirst({
        where: { shotId: shot.id },
        orderBy: { takeNumber: 'desc' },
      });
      const nextTakeNumber = (latestTake?.takeNumber ?? 0) + 1;

      await this.prisma.$transaction(async (tx) => {
        await tx.shotTake.updateMany({
          where: { shotId: shot.id },
          data: { isActive: false },
        });
        await tx.shotTake.create({
          data: {
            shotId: shot.id,
            takeNumber: nextTakeNumber,
            label: `Watch Ingest (${sourceTool})`,
            stemCategory,
            origin: AssetOrigin.USER_UPLOAD,
            mediaAssetId,
            isActive: true,
          },
        });
        await tx.shot.update({
          where: { id: shot.id },
          data: { selectedAssetId: mediaAssetId },
        });
      });
    }
  }
}
