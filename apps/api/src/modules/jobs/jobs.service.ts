import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectsService } from '../projects/projects.service';
import { AiRegistryService } from '../ai-engine/ai-registry.service';
import { CredentialsService } from '../credentials/credentials.service';
import { StorageService } from '../storage/storage.service';
import { DispatchJobDto } from './dto/dispatch-job.dto';
import {
  AssetOrigin,
  AssetSource,
  AssetType,
  JobStatus,
  JobType,
  ProviderCategory,
  StemCategory,
  UserRole,
  Prisma,
} from '@prisma/client';

export interface ProcessJobPayload {
  jobId: string;
  userId: string;
  projectId: string;
  dto: DispatchJobDto;
  stemCategory: StemCategory;
  costUSD: number;
}

interface AiOutputResult {
  imageUrl?: string;
  videoUrl?: string;
  audioUrl?: string;
  durationSec?: number | null;
  metadata?: Record<string, unknown>;
  lookBible?: Record<string, unknown>;
  scenes?: unknown[];
}

@Injectable()
export class JobsService {
  private readonly logger = new Logger(JobsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly projectsService: ProjectsService,
    private readonly aiRegistry: AiRegistryService,
    private readonly credentialsService: CredentialsService,
    private readonly storage: StorageService,
    @InjectQueue('jobs') private readonly jobsQueue: Queue,
  ) {}

  async dispatchJob(projectId: string, userId: string, dto: DispatchJobDto) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    // Map JobType to ProviderCategory and StemCategory
    const { category, stemCategory } = this.mapJobType(dto.jobType);

    // Pre-flight cost check
    const units = dto.inputPayload.durationSec ?? dto.inputPayload.units ?? 1;
    const estimate = await this.aiRegistry.estimateCost(userId, {
      provider: dto.provider,
      category,
      modelName: dto.modelName || 'default',
      units,
      projectId,
      credentialId: dto.credentialId,
    });

    if (!estimate.canProceed) {
      throw new BadRequestException(
        `Job dispatch blocked by FinOps guard: ${estimate.warnings.join('; ')}`,
      );
    }

    // Create Job record in database
    const job = await this.prisma.job.create({
      data: {
        projectId,
        jobType: dto.jobType,
        status: JobStatus.QUEUED,
        progress: 0,
        providerName: dto.provider,
        inputPayload: dto.inputPayload,
        costUSD: estimate.estimatedCostUSD,
      },
    });

    // Enqueue onto BullMQ queue (no floating promises)
    await this.jobsQueue.add('process-job', {
      jobId: job.id,
      userId,
      projectId,
      dto,
      stemCategory,
      costUSD: estimate.estimatedCostUSD,
    });

    return {
      jobId: job.id,
      status: job.status,
      jobType: job.jobType,
      provider: dto.provider,
      estimatedCostUSD: estimate.estimatedCostUSD,
      warnings: estimate.warnings,
    };
  }

  async findJob(jobId: string, userId: string) {
    const job = await this.prisma.job.findUnique({
      where: { id: jobId },
      include: { project: true },
    });

    if (!job) throw new NotFoundException(`Job ${jobId} not found`);
    await this.projectsService.requireMembership(job.projectId, userId);
    return job;
  }

  async cancelJob(jobId: string, userId: string) {
    const job = await this.findJob(jobId, userId);

    if (job.status === JobStatus.QUEUED || job.status === JobStatus.PROCESSING) {
      const updated = await this.prisma.job.update({
        where: { id: jobId },
        data: {
          status: JobStatus.FAILED,
          errorMessage: 'Job cancelled by user request',
        },
      });
      this.logger.log(`✓ Job ${jobId} cancelled by user ${userId}`);
      return { success: true, status: updated.status };
    }

    return { success: true, status: job.status };
  }

  async executeJobPayload(payload: ProcessJobPayload) {
    const { jobId, userId, projectId, dto, stemCategory, costUSD } = payload;

    await this.prisma.job.update({
      where: { id: jobId },
      data: { status: JobStatus.PROCESSING, progress: 25 },
    });

    try {
      let outputResult: AiOutputResult = {};

      if (dto.jobType === JobType.AI_SCRIPT_GENERATION) {
        outputResult = await this.aiRegistry.executeScriptBreakdown(
          dto.inputPayload.prompt,
          dto.inputPayload.medium,
          dto.inputPayload.characterContext,
          dto.inputPayload.locationContext,
          userId,
          dto.provider,
          dto.credentialId,
        );
      } else if (dto.jobType === JobType.AI_IMAGE_GENERATION) {
        outputResult = await this.aiRegistry.executeImageGeneration(
          dto.inputPayload.prompt,
          dto.inputPayload.medium,
          dto.inputPayload.aspectRatio,
          userId,
          dto.provider,
          dto.credentialId,
        );
      } else if (dto.jobType === JobType.AI_VIDEO_GENERATION || dto.jobType === JobType.AI_VIDEO_EXTEND) {
        outputResult = await this.aiRegistry.executeVideoGeneration(
          dto.inputPayload.prompt,
          dto.inputPayload.durationSec,
          dto.inputPayload.keyframeUrl,
          dto.inputPayload.lastFrameUrl,
          userId,
          dto.provider,
          dto.credentialId,
        );
      } else if (
        dto.jobType === JobType.AI_AUDIO_SPEECH ||
        dto.jobType === JobType.AI_AUDIO_FOLEY ||
        dto.jobType === JobType.AI_AUDIO_MUSIC
      ) {
        outputResult = await this.aiRegistry.executeAudioGeneration(
          dto.inputPayload.prompt,
          stemCategory,
          dto.inputPayload.durationSec,
          dto.inputPayload.voiceId,
          userId,
          dto.provider,
          dto.credentialId,
        );
      }

      // If job is associated with a specific Shot, materialize MediaAsset and ShotTake immediately
      if (dto.inputPayload?.shotId) {
        try {
          const shot = await this.prisma.shot.findUnique({
            where: { id: dto.inputPayload.shotId },
          });

          if (shot) {
            const mediaUrl = outputResult.imageUrl || outputResult.videoUrl || outputResult.audioUrl;
            if (mediaUrl) {
              const isVideo = !!outputResult.videoUrl;
              const isAudio = !!outputResult.audioUrl;
              let assetType: AssetType = AssetType.IMAGE_KEYFRAME;
              if (isVideo) {
                assetType = AssetType.VIDEO_CLIP;
              } else if (isAudio) {
                if (stemCategory === StemCategory.DIALOGUE_TTS) {
                  assetType = AssetType.AUDIO_VOICEOVER;
                } else if (stemCategory === StemCategory.SCORE_MUSIC || stemCategory === StemCategory.VOCAL_SONG) {
                  assetType = AssetType.AUDIO_MUSIC;
                } else {
                  assetType = AssetType.AUDIO_FOLEY;
                }
              }
              const mimeType = isVideo ? 'video/mp4' : isAudio ? 'audio/mpeg' : 'image/png';
              const s3Key = (outputResult.metadata?.s3Key as string | undefined) || `generated/${Date.now()}-${shot.id.slice(0, 8)}`;
              const bucket = this.storage.getBucketName();

              const mediaAsset = await this.prisma.mediaAsset.create({
                data: {
                  projectId,
                  shotId: shot.id,
                  assetType,
                  assetSource: AssetSource.AI_GENERATED,
                  origin: AssetOrigin.AI_GENERATED,
                  stemCategory,
                  s3Bucket: bucket,
                  s3Key,
                  publicUrl: mediaUrl,
                  mimeType,
                  fileSizeBytes: BigInt(1048576), // 1MB nominal estimate
                  durationSec: outputResult.durationSec ?? null,
                  metadata: JSON.parse(JSON.stringify(outputResult.metadata ?? {})) as Prisma.InputJsonValue,
                },
              });

              const takeCount = await this.prisma.shotTake.count({
                where: { shotId: shot.id },
              });
              const isFirstTake = takeCount === 0;

              const shotTake = await this.prisma.shotTake.create({
                data: {
                  shotId: shot.id,
                  takeNumber: takeCount + 1,
                  label: `Take ${takeCount + 1} (${dto.provider})`,
                  stemCategory,
                  origin: AssetOrigin.AI_GENERATED,
                  mediaAssetId: mediaAsset.id,
                  isActive: isFirstTake,
                  generationParams: {
                    provider: dto.provider,
                    modelName: dto.modelName,
                    prompt: dto.inputPayload.prompt,
                  },
                },
              });

              if (isFirstTake) {
                await this.prisma.shot.update({
                  where: { id: shot.id },
                  data: { selectedAssetId: mediaAsset.id },
                });
              }

              this.logger.log(`Created ShotTake ${shotTake.takeNumber} and MediaAsset ${mediaAsset.id} for shot ${shot.id}`);
            }
          }
        } catch (linkErr: unknown) {
          const linkErrMsg = linkErr instanceof Error ? linkErr.message : String(linkErr);
          this.logger.warn(`Could not link generated media to shot ${dto.inputPayload.shotId}: ${linkErrMsg}`);
        }
      }

      // Record in CostLog and deduct from ledgers
      await this.prisma.costLog.create({
        data: {
          projectId,
          userId,
          credentialId: dto.credentialId ?? null,
          providerName: dto.provider,
          operation: dto.jobType,
          stemCategory,
          unitsUsed: dto.inputPayload.durationSec ?? 1,
          totalCostUSD: costUSD,
        },
      });

      // Update Project currentSpendUSD
      await this.prisma.project.update({
        where: { id: projectId },
        data: {
          currentSpendUSD: { increment: costUSD },
        },
      });

      // Update Credential currentSpendUsd
      if (dto.credentialId) {
        await this.credentialsService.deductSpend(dto.credentialId, costUSD);
      }

      // Mark Job Completed
      await this.prisma.job.update({
        where: { id: jobId },
        data: {
          status: JobStatus.COMPLETED,
          progress: 100,
          outputResult: JSON.parse(JSON.stringify(outputResult)) as Prisma.InputJsonValue,
        },
      });

      this.logger.log(`✓ Job ${jobId} completed successfully ($${costUSD})`);
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      await this.prisma.job.update({
        where: { id: jobId },
        data: {
          status: JobStatus.FAILED,
          errorMessage: errMsg,
        },
      });
      throw err;
    }
  }

  private mapJobType(type: JobType): { category: ProviderCategory; stemCategory: StemCategory } {
    switch (type) {
      case JobType.AI_SCRIPT_GENERATION:
      case JobType.AI_PROMPT_ENHANCE:
        return { category: ProviderCategory.LLM_SCRIPT, stemCategory: StemCategory.IMAGE };
      case JobType.AI_IMAGE_GENERATION:
        return { category: ProviderCategory.IMAGE_GENERATION, stemCategory: StemCategory.IMAGE };
      case JobType.AI_VIDEO_GENERATION:
      case JobType.AI_VIDEO_EXTEND:
      case JobType.AI_SEGMENT_RETRY:
        return { category: ProviderCategory.VIDEO_GENERATION, stemCategory: StemCategory.VIDEO };
      case JobType.AI_AUDIO_SPEECH:
        return { category: ProviderCategory.AUDIO_SPEECH, stemCategory: StemCategory.DIALOGUE_TTS };
      case JobType.AI_AUDIO_FOLEY:
        return { category: ProviderCategory.AUDIO_FOLEY, stemCategory: StemCategory.FOLEY_ACTION };
      case JobType.AI_AUDIO_MUSIC:
        return { category: ProviderCategory.AUDIO_MUSIC, stemCategory: StemCategory.SCORE_MUSIC };
      case JobType.AI_LIP_SYNC:
        return { category: ProviderCategory.LIP_SYNC, stemCategory: StemCategory.VIDEO };
      default:
        return { category: ProviderCategory.IMAGE_GENERATION, stemCategory: StemCategory.IMAGE };
    }
  }
}
