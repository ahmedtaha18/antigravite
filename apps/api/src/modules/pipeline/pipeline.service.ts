import {
  Injectable,
  Logger,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  AssetOrigin,
  AssetSource,
  AssetType,
  ExportPreset,
  ExportStatus,
  Prisma,
  ProviderType,
  StemCategory,
  TrackType,
  UserRole,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectsService } from '../projects/projects.service';
import { AiRegistryService } from '../ai-engine/ai-registry.service';
import { StoryboardService } from '../storyboard/storyboard.service';
import { TimelineService } from '../timeline/timeline.service';
import { AutoAssembleScope } from '../timeline/dto/auto-assemble.dto';
import { ExportService } from '../export/export.service';
import { CredentialsService } from '../credentials/credentials.service';
import {
  decodeCastingMetadata,
  resolveVoiceProfileForShot,
} from '../ai-engine/gemini-tts.helper';
import {
  resolveVisualEntitiesForShot,
  stripAllMetadataTags,
} from '../ai-engine/image-prompt.helper';
import { RunAutonomousPipelineDto } from './dto/run-autonomous-pipeline.dto';
import { RepairPipelineStageDto } from './dto/repair-pipeline-stage.dto';

export interface PipelineStageState {
  stage: number;
  name: string;
  status: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'SKIPPED' | 'PARTIAL' | 'FAILED';
  detail?: string;
}

export interface AutonomousPipelineTelemetry {
  runId: string;
  status: 'IDLE' | 'RUNNING' | 'COMPLETED' | 'PARTIAL' | 'CANCELLED' | 'FAILED';
  currentStage: number;
  stages: PipelineStageState[];
  counts: {
    scenes: number;
    shots: number;
    visualAssets: number;
    audioAssets: number;
    timelineClips: number;
  };
  masterExportUrl: string | null;
  warnings: string[];
  heartbeatAt: string;
  updatedAt: string;
}

export function deriveDeterministicSeed(projectId: string, locationId?: string | null): number {
  const input = `${projectId}:${locationId || 'default-location'}`;
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash % 2147483647) || 424242;
}

@Injectable()
export class PipelineService {
  private readonly logger = new Logger(PipelineService.name);
  private readonly cancelFlags = new Map<string, boolean>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly projectsService: ProjectsService,
    private readonly aiRegistry: AiRegistryService,
    private readonly storyboardService: StoryboardService,
    private readonly timelineService: TimelineService,
    private readonly exportService: ExportService,
    private readonly credentialsService: CredentialsService,
  ) {}

  private defaultStages(): PipelineStageState[] {
    return [
      { stage: 1, name: 'Screenplay Generation & Polish', status: 'PENDING' },
      { stage: 2, name: 'Production Bible & Pre-Bound Storyboard', status: 'PENDING' },
      { stage: 3, name: 'Vault Anchors & Keyframes (Seeded)', status: 'PENDING' },
      { stage: 4, name: 'Speaker-Matched Dialogue TTS & Sync', status: 'PENDING' },
      { stage: 5, name: 'NLE Timeline Auto-Assemble & Alignment', status: 'PENDING' },
      { stage: 6, name: 'FFmpeg Master Render', status: 'PENDING' },
    ];
  }

  private async updatePipelineTelemetry(
    projectId: string,
    patch: Partial<AutonomousPipelineTelemetry>,
  ): Promise<AutonomousPipelineTelemetry> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { masteringProfile: true },
    });
    const profile =
      project?.masteringProfile && typeof project.masteringProfile === 'object'
        ? (project.masteringProfile as Record<string, any>)
        : {};
    const existing: AutonomousPipelineTelemetry = profile.autonomousPipeline || {
      runId: randomUUID(),
      status: 'IDLE',
      currentStage: 0,
      stages: this.defaultStages(),
      counts: { scenes: 0, shots: 0, visualAssets: 0, audioAssets: 0, timelineClips: 0 },
      masterExportUrl: null,
      warnings: [],
      heartbeatAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const now = new Date().toISOString();
    const merged: AutonomousPipelineTelemetry = {
      ...existing,
      ...patch,
      counts: patch.counts ? { ...existing.counts, ...patch.counts } : existing.counts,
      stages: patch.stages || existing.stages,
      warnings: patch.warnings || existing.warnings,
      heartbeatAt: patch.heartbeatAt || now,
      updatedAt: now,
    };

    await this.prisma.project.update({
      where: { id: projectId },
      data: {
        masteringProfile: {
          ...profile,
          autonomousPipeline: merged,
        } as unknown as Prisma.InputJsonValue,
      },
    });

    return merged;
  }

  private async collectProjectCounts(projectId: string) {
    const [scenes, shots, visualAssets, audioAssets, timelineClips] = await Promise.all([
      this.prisma.scene.count({ where: { projectId } }),
      this.prisma.shot.count({ where: { scene: { projectId } } }),
      this.prisma.mediaAsset.count({
        where: { projectId, stemCategory: { in: [StemCategory.VIDEO, StemCategory.IMAGE] } },
      }),
      this.prisma.mediaAsset.count({
        where: {
          projectId,
          stemCategory: {
            in: [StemCategory.DIALOGUE_TTS, StemCategory.SCORE_MUSIC, StemCategory.FOLEY_ACTION],
          },
        },
      }),
      this.prisma.timelineClip.count({ where: { track: { projectId } } }),
    ]);
    return { scenes, shots, visualAssets, audioAssets, timelineClips };
  }

  async runAutonomousPipeline(
    projectId: string,
    userId: string,
    dto: RunAutonomousPipelineDto,
  ) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    const project = await this.prisma.project.findUnique({ where: { id: projectId } });
    if (!project) throw new NotFoundException(`Project ${projectId} not found`);

    const profile =
      project.masteringProfile && typeof project.masteringProfile === 'object'
        ? (project.masteringProfile as Record<string, any>)
        : {};
    const existingPipeline: AutonomousPipelineTelemetry | undefined = profile.autonomousPipeline;

    if (existingPipeline?.status === 'RUNNING' && existingPipeline.heartbeatAt) {
      const ageMs = Date.now() - new Date(existingPipeline.heartbeatAt).getTime();
      if (ageMs < 90_000) {
        throw new ConflictException(
          `Autonomous pipeline run ${existingPipeline.runId} is already active (heartbeat ${Math.round(ageMs / 1000)}s ago).`,
        );
      }
      this.logger.warn(`Recovering stale pipeline lock (${Math.round(ageMs / 1000)}s old) on project ${projectId}`);
    }

    const runId = randomUUID();
    this.cancelFlags.set(projectId, false);
    const counts = await this.collectProjectCounts(projectId);

    const initialTelemetry = await this.updatePipelineTelemetry(projectId, {
      runId,
      status: 'RUNNING',
      currentStage: 1,
      stages: this.defaultStages(),
      counts,
      masterExportUrl: existingPipeline?.masterExportUrl || null,
      warnings: [],
      heartbeatAt: new Date().toISOString(),
    });

    // Fire-and-forget non-blocking execution
    void this.executePipelineRun(projectId, userId, runId, dto);

    return {
      accepted: true,
      runId,
      status: initialTelemetry.status,
      telemetry: initialTelemetry,
    };
  }

  async getPipelineStatus(projectId: string, userId: string) {
    await this.projectsService.requireMembership(projectId, userId);

    const [project, counts, characters, locations, props, voiceProfiles, latestExport] =
      await Promise.all([
        this.prisma.project.findUnique({ where: { id: projectId } }),
        this.collectProjectCounts(projectId),
        this.prisma.character.count({ where: { projects: { some: { id: projectId } } } }),
        this.prisma.location.count({ where: { projects: { some: { id: projectId } } } }),
        this.prisma.prop.count({ where: { projects: { some: { id: projectId } } } }),
        this.prisma.voiceProfile.count({ where: { userId } }),
        this.prisma.exportJob.findFirst({
          where: { projectId },
          orderBy: { createdAt: 'desc' },
          select: { id: true, status: true, outputUrl: true, progress: true },
        }),
      ]);

    if (!project) throw new NotFoundException(`Project ${projectId} not found`);

    const profile =
      project.masteringProfile && typeof project.masteringProfile === 'object'
        ? (project.masteringProfile as Record<string, any>)
        : {};

    const telemetry: AutonomousPipelineTelemetry = profile.autonomousPipeline || {
      runId: 'idle',
      status: 'IDLE',
      currentStage: 0,
      stages: this.defaultStages(),
      counts,
      masterExportUrl: latestExport?.outputUrl || null,
      warnings: [],
      heartbeatAt: new Date().toISOString(),
      updatedAt: project.updatedAt.toISOString(),
    };

    const shotsWithCompiled = await this.prisma.shot.count({
      where: { scene: { projectId }, compiledPrompt: { not: '' } },
    });

    return {
      ...telemetry,
      counts,
      inspector: {
        projectSpecs: {
          title: project.title,
          aspectRatio: project.aspectRatio,
          productionMedium: project.productionMedium,
          ready: Boolean(project.title && project.aspectRatio),
        },
        screenplayReady: Boolean(profile.latestScreenplay),
        vaultBible: { characters, locations, props, voiceProfiles },
        storyboard: {
          scenes: counts.scenes,
          shots: counts.shots,
          compiledShots: shotsWithCompiled,
        },
        mediaAssets: {
          visualAssets: counts.visualAssets,
          audioAssets: counts.audioAssets,
        },
        timelineAndMaster: {
          timelineClips: counts.timelineClips,
          latestExportStatus: latestExport?.status || null,
          masterExportUrl: latestExport?.outputUrl || telemetry.masterExportUrl || null,
        },
      },
    };
  }

  async cancelPipeline(projectId: string, userId: string) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);
    this.cancelFlags.set(projectId, true);
    const updated = await this.updatePipelineTelemetry(projectId, {
      status: 'CANCELLED',
    });
    return { cancelled: true, telemetry: updated };
  }

  async repairStage(projectId: string, userId: string, dto: RepairPipelineStageDto) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    if (dto.action === 'RECOMPILE_SAFE_PROMPTS') {
      const shots = await this.prisma.shot.findMany({
        where: { scene: { projectId } },
        select: { id: true },
      });
      let updatedCount = 0;
      for (const s of shots) {
        const compiled = await this.storyboardService.compileShotPrompt(s.id, userId);
        await this.prisma.shot.update({
          where: { id: s.id },
          data: { compiledPrompt: compiled.compiledPrompt },
        });
        updatedCount++;
      }
      return { action: dto.action, repairedCount: updatedCount, status: 'REPAIRED' };
    }

    if (dto.action === 'FILL_MISSING_MEDIA') {
      const warnings: string[] = [];
      const result = await this.runMediaAndAudioStages(projectId, userId, {
        generateVisuals: true,
        generateAudio: true,
        skipExistingAssets: true,
      }, warnings);
      return { action: dto.action, ...result, warnings, status: 'REPAIRED' };
    }

    if (dto.action === 'SYNC_TIMELINE') {
      const assembled = await this.timelineService.autoAssembleRoughCut(projectId, userId, {
        scope: AutoAssembleScope.FULL_PROJECT,
        includeAnimaticKeyframes: true,
        overwriteExisting: false,
      });
      await this.alignDialogueAudioTracks(projectId);
      return { action: dto.action, assembled, status: 'REPAIRED' };
    }

    if (dto.action === 'RENDER_MASTER') {
      const clipCount = await this.prisma.timelineClip.count({ where: { track: { projectId } } });
      if (clipCount === 0) {
        return { action: dto.action, status: 'SKIPPED', detail: 'No timeline clips to render' };
      }
      const exportJob = await this.exportService.createExport(projectId, userId, {
        exportPreset: ExportPreset.DRAFT_480P_FAST,
      });
      return { action: dto.action, exportJob, status: 'QUEUED' };
    }

    return { action: dto.action, status: 'NOOP' };
  }

  private async dispatchWithRetry<T>(
    label: string,
    fn: () => Promise<T>,
    maxAttempts = 2,
  ): Promise<T> {
    let lastErr: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await fn();
      } catch (err: unknown) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        const isTransient = msg.includes('503') || msg.includes('429') || msg.toLowerCase().includes('timeout');
        if (!isTransient || attempt === maxAttempts) break;
        await new Promise((r) => setTimeout(r, 1500 * attempt));
        this.logger.warn(`Retrying ${label} (attempt ${attempt + 1}) after transient error: ${msg}`);
      }
    }
    throw lastErr;
  }

  private async executePipelineRun(
    projectId: string,
    userId: string,
    runId: string,
    dto: RunAutonomousPipelineDto,
  ) {
    const stages = this.defaultStages();
    const warnings: string[] = [];
    let masterExportUrl: string | null = null;

    const setStage = async (
      stageNum: number,
      status: PipelineStageState['status'],
      detail?: string,
    ) => {
      const idx = stages.findIndex((s) => s.stage === stageNum);
      if (idx >= 0) stages[idx] = { ...stages[idx], status, detail };
      const counts = await this.collectProjectCounts(projectId);
      await this.updatePipelineTelemetry(projectId, {
        runId,
        currentStage: stageNum,
        stages: [...stages],
        counts,
        warnings: [...warnings],
        masterExportUrl,
      });
    };

    const isCancelled = () => this.cancelFlags.get(projectId) === true;

    try {
      // Stage 1: Screenplay
      await setStage(1, 'RUNNING');
      let screenplayText = (dto.screenplay || '').trim();
      try {
        if (!screenplayText && dto.concept?.trim()) {
          const gen = await this.storyboardService.generateScreenplay(projectId, userId, {
            concept: dto.concept.trim(),
            targetScenes: dto.targetScenes ?? 3,
            tone: dto.tone,
          });
          screenplayText = gen.screenplay;
        }
        if (screenplayText && dto.refinementMode) {
          const refined = await this.storyboardService.refineScreenplay(projectId, userId, {
            screenplay: screenplayText,
            refinementMode: dto.refinementMode,
          });
          screenplayText = refined.refinedScreenplay;
        }
        await setStage(1, screenplayText ? 'COMPLETED' : 'SKIPPED', screenplayText ? 'Screenplay ready' : 'Using existing project scenes');
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        warnings.push(`Stage 1: ${msg}`);
        await setStage(1, 'PARTIAL', msg);
      }

      if (isCancelled()) return;

      // Stage 2: Production Bible & Pre-Bound Storyboard
      await setStage(2, 'RUNNING');
      try {
        if (screenplayText) {
          await this.storyboardService.extractBibleBreakdown(projectId, userId, {
            screenplay: screenplayText,
            replaceExisting: true,
          });
          await setStage(2, 'COMPLETED', 'Bible & pre-bound storyboard extracted');
        } else {
          await setStage(2, 'SKIPPED', 'Preserved existing storyboard');
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        warnings.push(`Stage 2: ${msg}`);
        await setStage(2, 'PARTIAL', msg);
      }

      if (isCancelled()) return;

      // Stage 3 & 4: Visual Keyframes & Dialogue TTS
      await setStage(3, 'RUNNING');
      const mediaResult = await this.runMediaAndAudioStages(projectId, userId, dto, warnings);
      await setStage(
        3,
        dto.generateVisuals === false ? 'SKIPPED' : mediaResult.visualErrors > 0 ? 'PARTIAL' : 'COMPLETED',
        `Generated ${mediaResult.visualsCreated} keyframe(s)`,
      );

      if (isCancelled()) return;

      await setStage(
        4,
        dto.generateAudio === false ? 'SKIPPED' : mediaResult.audioErrors > 0 ? 'PARTIAL' : 'COMPLETED',
        `Generated ${mediaResult.audioCreated} dialogue stem(s)`,
      );

      if (isCancelled()) return;

      // Stage 5: NLE Timeline Auto-Assemble & Alignment
      await setStage(5, 'RUNNING');
      try {
        await this.timelineService.autoAssembleRoughCut(projectId, userId, {
          scope: AutoAssembleScope.FULL_PROJECT,
          includeAnimaticKeyframes: true,
          overwriteExisting: !dto.preserveManualTimelineEdits,
        });
        await this.alignDialogueAudioTracks(projectId);
        await setStage(5, 'COMPLETED', 'Timeline assembled & A/V aligned');
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        warnings.push(`Stage 5: ${msg}`);
        await setStage(5, 'PARTIAL', msg);
      }

      if (isCancelled()) return;

      // Stage 6: FFmpeg Master Render
      await setStage(6, 'RUNNING');
      if (dto.renderMaster === false) {
        await setStage(6, 'SKIPPED', 'Master render disabled');
      } else {
        try {
          const clipCount = await this.prisma.timelineClip.count({ where: { track: { projectId } } });
          if (clipCount === 0) {
            await setStage(6, 'SKIPPED', 'No timeline clips available for master render');
          } else {
            const created = await this.exportService.createExport(projectId, userId, {
              exportPreset: ExportPreset.DRAFT_480P_FAST,
              colorGrade: dto.colorGrade,
              burnSubtitles: dto.burnSubtitles,
            });
            const exportId = created?.exportId;
            if (exportId) {
              for (let i = 0; i < 45; i++) {
                if (isCancelled()) return;
                await new Promise((r) => setTimeout(r, 1500));
                const job = await this.prisma.exportJob.findUnique({ where: { id: exportId } });
                if (job?.status === ExportStatus.COMPLETED) {
                  masterExportUrl = job.outputUrl || null;
                  break;
                }
                if (job?.status === ExportStatus.FAILED || job?.status === ExportStatus.CANCELLED) {
                  warnings.push(`Stage 6 export ${job.status}: ${job.errorMessage || 'Render error'}`);
                  break;
                }
              }
            }
            await setStage(
              6,
              masterExportUrl ? 'COMPLETED' : 'PARTIAL',
              masterExportUrl ? 'Master MP4 rendered' : 'Render queued/incomplete',
            );
          }
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          warnings.push(`Stage 6: ${msg}`);
          await setStage(6, 'PARTIAL', msg);
        }
      }

      const finalCounts = await this.collectProjectCounts(projectId);
      await this.updatePipelineTelemetry(projectId, {
        runId,
        status: isCancelled() ? 'CANCELLED' : warnings.length > 0 ? 'PARTIAL' : 'COMPLETED',
        currentStage: 6,
        stages,
        counts: finalCounts,
        masterExportUrl,
        warnings,
      });
    } catch (fatalErr: unknown) {
      const msg = fatalErr instanceof Error ? fatalErr.message : String(fatalErr);
      warnings.push(`Fatal: ${msg}`);
      await this.updatePipelineTelemetry(projectId, {
        runId,
        status: 'FAILED',
        warnings,
      });
    }
  }

  private async runMediaAndAudioStages(
    projectId: string,
    userId: string,
    dto: Pick<RunAutonomousPipelineDto, 'generateVisuals' | 'generateAudio' | 'skipExistingAssets'>,
    warnings: string[],
  ) {
    let visualsCreated = 0;
    let visualErrors = 0;
    let audioCreated = 0;
    let audioErrors = 0;

    const project = await this.prisma.project.findUnique({ where: { id: projectId } });
    if (!project) return { visualsCreated, visualErrors, audioCreated, audioErrors };

    const skipExisting = dto.skipExistingAssets !== false;
    const imageCreds =
      dto.generateVisuals === false
        ? []
        : await this.credentialsService.findAllActiveForCapability(userId, 'IMAGE').catch(() => []);
    const hasImageCreds = imageCreds.some((c) => c.apiKey && !c.apiKey.startsWith('mock_') && !c.apiKey.startsWith('test_'));

    const elevenCred =
      dto.generateAudio === false
        ? null
        : await this.credentialsService.findFirstActiveForProvider(userId, ProviderType.ELEVENLABS).catch(() => null);
    const geminiAudioCred =
      dto.generateAudio === false
        ? null
        : await this.credentialsService.findFirstActiveForProvider(userId, ProviderType.GEMINI).catch(() => null);
    const hasAnyTtsKey = Boolean(elevenCred || process.env.GEMINI_API_KEY || geminiAudioCred);

    const [allVoices, allChars, allLocations, shots] = await Promise.all([
      dto.generateAudio === false
        ? Promise.resolve([])
        : this.prisma.voiceProfile.findMany({ where: { userId } }),
      this.prisma.character.findMany({ where: { projects: { some: { id: projectId } } } }),
      this.prisma.location.findMany({ where: { projects: { some: { id: projectId } } } }),
      this.prisma.shot.findMany({
        where: { scene: { projectId } },
        orderBy: [{ scene: { sceneNumber: 'asc' } }, { shotOrder: 'asc' }],
        include: {
          scene: true,
          takes: { include: { mediaAsset: true } },
        },
      }),
    ]);

    for (const shot of shots) {
      if (this.cancelFlags.get(projectId)) break;

      const hasVisual = Boolean(
        shot.selectedAssetId ||
          shot.takes.some((t) => t.stemCategory === StemCategory.VIDEO || t.stemCategory === StemCategory.IMAGE),
      );

      if (dto.generateVisuals !== false && (!skipExisting || !hasVisual) && hasImageCreds) {
        try {
          const resolvedVisual = resolveVisualEntitiesForShot(shot, allChars, allLocations, projectId);
          const seed = resolvedVisual.primarySeed || deriveDeterministicSeed(projectId, shot.locationId || shot.sceneId);
          const cleanShotPrompt = stripAllMetadataTags(shot.compiledPrompt || shot.refinedPrompt);
          const prompt = resolvedVisual.combinedVisualSignature
            ? `${cleanShotPrompt} | Identity Lock: ${resolvedVisual.combinedVisualSignature}`
            : cleanShotPrompt;
          const activeMediumStyle =
            resolvedVisual.dominantMedium || shot.scene.productionMedium || project.productionMedium;
          const primaryChar = resolvedVisual.characters[0];
          const imgRes = await this.dispatchWithRetry(`shot-${shot.id}-image`, () =>
            this.aiRegistry.executeImageGeneration(
              prompt,
              shot.scene.productionMedium || project.productionMedium,
              project.aspectRatio,
              userId,
              undefined,
              undefined,
              undefined,
              {
                seed,
                visualStyle: activeMediumStyle,
                origin: primaryChar?.origin,
                ageGroup: primaryChar?.ageGroup,
                gender: primaryChar?.gender,
              },
            ),
          );
          const imgUrl = imgRes.imageUrl;
          const s3Bucket = process.env.S3_BUCKET_NAME || process.env.S3_BUCKET || 'cinecraft-assets';
          const s3Key = (imgRes.metadata?.s3Key as string) || imgUrl.split(`/${s3Bucket}/`)[1] || `generated/images/${randomUUID()}.png`;
          const asset = await this.prisma.mediaAsset.create({
            data: {
              projectId,
              shotId: shot.id,
              assetType: AssetType.IMAGE_KEYFRAME,
              assetSource: AssetSource.AI_GENERATED,
              origin: AssetOrigin.AI_GENERATED,
              stemCategory: StemCategory.IMAGE,
              s3Bucket,
              s3Key,
              publicUrl: imgUrl,
              mimeType: 'image/png',
              fileSizeBytes: BigInt(0),
              durationSec: shot.durationSec || 5,
              width: 1280,
              height: 720,
              metadata: {
                provider: imgRes.providerUsed || imgRes.metadata?.provider || 'UNKNOWN',
                model: imgRes.modelUsed || imgRes.metadata?.model || 'default',
                seedUsed: imgRes.seedUsed || seed,
                isFallback: Boolean(imgRes.isFallback),
              } as Prisma.InputJsonValue,
            },
          });
          await this.prisma.shotTake.create({
            data: {
              shotId: shot.id,
              takeNumber: (shot.takes?.length || 0) + 1,
              label: `Seeded Keyframe (${seed})`,
              stemCategory: StemCategory.IMAGE,
              mediaAssetId: asset.id,
              isActive: true,
              generationParams: { prompt, seed, costUSD: imgRes.costUSD || 0 } as Prisma.InputJsonValue,
            },
          });
          await this.prisma.shot.update({
            where: { id: shot.id },
            data: { selectedAssetId: asset.id },
          });
          visualsCreated++;
        } catch (err: unknown) {
          visualErrors++;
          warnings.push(`Visual generation (${shot.segmentLabel}): ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      const hasAudio = shot.takes.some((t) => t.stemCategory === StemCategory.DIALOGUE_TTS);
      if (
        dto.generateAudio !== false &&
        shot.spokenDialogue?.trim() &&
        (!skipExisting || !hasAudio) &&
        hasAnyTtsKey
      ) {
        try {
          if (audioCreated > 0) {
            await new Promise((r) => setTimeout(r, 1200));
          }
          const voiceProfile = resolveVoiceProfileForShot(shot, allVoices, allChars);
          const decodedMeta = decodeCastingMetadata(voiceProfile?.vocalTraits).metadata;
          await this.dispatchWithRetry(`shot-${shot.id}-tts`, () =>
            this.storyboardService.synthesizeDialogueAudioWithFallback(
              projectId,
              userId,
              shot.spokenDialogue!,
              voiceProfile,
              shot.id,
              {
                voiceName: decodedMeta.preferredVoiceName,
                accent: decodedMeta.accent,
                customAccent: decodedMeta.customAccent,
                emotion: decodedMeta.emotion,
                pacing: decodedMeta.pacing,
                subtextNote: decodedMeta.subtextNote,
              },
            ),
          );
          audioCreated++;
        } catch (err: unknown) {
          audioErrors++;
          warnings.push(`Dialogue TTS (${shot.segmentLabel}): ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }

    return { visualsCreated, visualErrors, audioCreated, audioErrors };
  }

  private async alignDialogueAudioTracks(projectId: string) {
    const [videoTrack, audioTrack] = await Promise.all([
      this.prisma.timelineTrack.findFirst({
        where: { projectId, trackType: TrackType.VIDEO_V1 },
        include: { clips: { orderBy: { startTimelineSec: 'asc' }, include: { mediaAsset: true } } },
      }),
      this.prisma.timelineTrack.findFirst({
        where: { projectId, trackType: TrackType.AUDIO_A1 },
        include: { clips: { orderBy: { startTimelineSec: 'asc' }, include: { mediaAsset: true } } },
      }),
    ]);

    if (!videoTrack || !audioTrack || audioTrack.clips.length === 0) return;

    let lastEnd = 0;
    for (const aClip of audioTrack.clips) {
      const matchingVideo = videoTrack.clips.find(
        (v) => v.mediaAsset?.shotId && v.mediaAsset.shotId === aClip.mediaAsset?.shotId,
      );
      const desiredStart = matchingVideo ? matchingVideo.startTimelineSec : aClip.startTimelineSec;
      const clampedStart = Math.max(desiredStart, lastEnd);
      const dur = Math.max(0.5, aClip.endTimelineSec - aClip.startTimelineSec);
      const nextEnd = Number((clampedStart + dur).toFixed(3));
      if (clampedStart !== aClip.startTimelineSec || nextEnd !== aClip.endTimelineSec) {
        await this.prisma.timelineClip.update({
          where: { id: aClip.id },
          data: { startTimelineSec: clampedStart, endTimelineSec: nextEnd },
        });
      }
      lastEnd = nextEnd;
    }
  }
}
