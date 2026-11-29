import { Injectable, Logger, BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectsService } from '../projects/projects.service';
import { StorageService } from '../storage/storage.service';
import { AudioMixerService } from './audio-mixer.service';
import { TrackType, EndBehavior, EqPreset, LoudnessNorm, UserRole, StemCategory, ExportStatus } from '@prisma/client';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);
// eslint-disable-next-line @typescript-eslint/no-var-requires
const ffprobePath: string = require('@ffprobe-installer/ffprobe').path;

export interface TimelineQcIssue {
  severity: 'ERROR' | 'WARNING' | 'INFO';
  code: string;
  message: string;
  details?: Record<string, any>;
}

export interface TimelineQcReport {
  canExport: boolean;
  totalDurationSec: number;
  totalClipsCount: number;
  issuesCount: number;
  hasErrors: boolean;
  issues: TimelineQcIssue[];
  masteringProfile?: Record<string, any> | null;
  masterColorLut?: string | null;
  projectDiagnostics?: {
    projectAspectRatio: string;
    totalShots: number;
    shotsWithVisuals: number;
    scriptedDialogueShots: number;
    shotsWithAudio: number;
    latestMasterRender: {
      exportId: string;
      outputUrl: string;
      reachable: boolean;
      httpStatus: number | string;
      fileSizeBytes: number | null;
    } | null;
  };
}

@Injectable()
export class TimelineQcService {
  private readonly logger = new Logger(TimelineQcService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly projectsService: ProjectsService,
    private readonly storage: StorageService,
    private readonly audioMixer: AudioMixerService,
  ) {}

  async runPreExportQc(projectId: string, userId: string): Promise<TimelineQcReport> {
    await this.projectsService.requireMembership(projectId, userId);

    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: {
        scenes: {
          include: {
            shots: {
              include: {
                takes: { include: { mediaAsset: true } },
                mediaAssets: true,
              },
            },
          },
        },
        timelineTracks: {
          orderBy: { trackOrder: 'asc' },
          include: {
            clips: {
              orderBy: { startTimelineSec: 'asc' },
              include: { mediaAsset: true },
            },
          },
        },
      },
    });

    if (!project) throw new Error(`Project ${projectId} not found`);

    const issues: TimelineQcIssue[] = [];
    let masterDurationSec = 0.0;
    let totalClipsCount = 0;

    const videoTrack = project.timelineTracks.find((t) => t.trackType === TrackType.VIDEO_V1);
    const dialogueTrack = project.timelineTracks.find(
      (t) => t.trackType === TrackType.AUDIO_A1 || t.trackType === TrackType.AUDIO_A1_DIALOGUE,
    );

    // 1. Check if Video Track has clips
    if (!videoTrack || videoTrack.clips.length === 0) {
      issues.push({
        severity: 'ERROR',
        code: 'EMPTY_VIDEO_TRACK',
        message: 'Primary video track (VIDEO_V1) contains no placed clips. Timeline cannot be rendered.',
      });
    } else {
      totalClipsCount += videoTrack.clips.length;

      // Check starting offset (first clip doesn't start at 0.0s)
      const firstClip = videoTrack.clips[0];
      if (firstClip.startTimelineSec > 0.05) {
        issues.push({
          severity: 'WARNING',
          code: 'HEAD_GAP_DETECTED',
          message: `Black frame gap of ${firstClip.startTimelineSec}s detected before the first clip starts on VIDEO_V1.`,
          details: { gapSec: firstClip.startTimelineSec },
        });
      }

      // Check for unintended gaps between consecutive clips on VIDEO_V1
      for (let i = 0; i < videoTrack.clips.length - 1; i++) {
        const current = videoTrack.clips[i];
        const next = videoTrack.clips[i + 1];

        if (next.startTimelineSec > current.endTimelineSec + 0.05) {
          const gapDuration = Number((next.startTimelineSec - current.endTimelineSec).toFixed(3));
          issues.push({
            severity: 'WARNING',
            code: 'VIDEO_GAP_DETECTED',
            message: `Unintended black gap of ${gapDuration}s detected between clips at timeline ${current.endTimelineSec}s.`,
            details: {
              gapStartSec: current.endTimelineSec,
              gapEndSec: next.startTimelineSec,
              gapDurationSec: gapDuration,
              precedingClipId: current.id,
              followingClipId: next.id,
            },
          });
        }
      }

      // Check clip media validity and duration extension without endBehavior
      for (const clip of videoTrack.clips) {
        if (clip.endTimelineSec > masterDurationSec) {
          masterDurationSec = clip.endTimelineSec;
        }

        if (clip.mediaAsset) {
          const mediaDuration = clip.mediaAsset.durationSec || 0;
          const placedDuration = clip.endTimelineSec - clip.startTimelineSec;

          if (placedDuration > mediaDuration + 0.5 && clip.endBehavior === EndBehavior.CUT_TO_GAP) {
            issues.push({
              severity: 'WARNING',
              code: 'OUT_OF_BOUNDS_NO_HOLD_POLICY',
              message: `Clip "${clip.mediaAsset.s3Key}" placed duration (${placedDuration}s) exceeds source duration (${mediaDuration}s) with CUT_TO_GAP policy.`,
              details: { clipId: clip.id, placedDuration, mediaDuration },
            });
          }

          const refAsset = videoTrack.clips[0]?.mediaAsset;
          if (refAsset && clip.mediaAsset.id !== refAsset.id) {
            if (
              refAsset.width &&
              refAsset.height &&
              clip.mediaAsset.width &&
              clip.mediaAsset.height &&
              (clip.mediaAsset.width !== refAsset.width || clip.mediaAsset.height !== refAsset.height)
            ) {
              issues.push({
                severity: 'WARNING',
                code: 'RESOLUTION_MISMATCH',
                message: `Clip resolution (${clip.mediaAsset.width}x${clip.mediaAsset.height}) differs from primary master (${refAsset.width}x${refAsset.height}).`,
                details: { clipId: clip.id },
              });
            }
            if (
              refAsset.fps &&
              clip.mediaAsset.fps &&
              Math.abs(clip.mediaAsset.fps - refAsset.fps) > 0.5
            ) {
              issues.push({
                severity: 'WARNING',
                code: 'FPS_MISMATCH',
                message: `Clip frame rate (${clip.mediaAsset.fps}fps) differs from primary master (${refAsset.fps}fps).`,
                details: { clipId: clip.id },
              });
            }
          }
        }
      }
    }

    // 2. Check Audio Tracks
    for (const track of project.timelineTracks) {
      if (track.trackType !== TrackType.VIDEO_V1) {
        totalClipsCount += track.clips.length;
      }

      if (track.isMuted && track.clips.length > 0) {
        const isDialogue = track.trackType === TrackType.AUDIO_A1 || track.trackType === TrackType.AUDIO_A1_DIALOGUE;
        issues.push({
          severity: isDialogue ? 'WARNING' : 'INFO',
          code: isDialogue ? 'MUTED_DIALOGUE_TRACK' : 'MUTED_TRACK',
          message: `Track "${track.name || track.trackType}" is currently MUTED. Its ${track.clips.length} clip(s) will be excluded from final master render.`,
          details: { trackId: track.id, trackType: track.trackType },
        });
      }

      // Check potential audio clipping (> +3dB gain combined)
      if (track.trackGainDb > 3.0) {
        issues.push({
          severity: 'WARNING',
          code: 'POTENTIAL_AUDIO_CLIPPING',
          message: `Track "${track.name || track.trackType}" has a high gain boost (+${track.trackGainDb}dB) which may cause digital clipping peaks (> 0 dBFS).`,
          details: { trackId: track.id, trackGainDb: track.trackGainDb },
        });
      }
    }

    const hasErrors = issues.some((i) => i.severity === 'ERROR');
    const canExport = !hasErrors && totalClipsCount > 0;

    // Real Project-wide Visual, Audio, Aspect Ratio & Master Render Diagnostics
    let totalShots = 0;
    let shotsWithVisuals = 0;
    let scriptedDialogueShots = 0;
    let shotsWithAudio = 0;

    for (const sc of project.scenes || []) {
      for (const sh of sc.shots || []) {
        totalShots++;
        const hasVisual =
          Boolean(sh.selectedAssetId) ||
          sh.takes.some((t) => t.stemCategory === StemCategory.VIDEO || t.stemCategory === StemCategory.IMAGE) ||
          sh.mediaAssets.some((m) => m.stemCategory === StemCategory.VIDEO || m.stemCategory === StemCategory.IMAGE);
        if (hasVisual) shotsWithVisuals++;

        const hasScriptedDialogue = Boolean(sh.spokenDialogue?.trim() || sc.dialogue?.trim());
        if (hasScriptedDialogue) scriptedDialogueShots++;

        const hasAudio =
          sh.takes.some(
            (t) =>
              t.stemCategory === StemCategory.DIALOGUE_TTS ||
              t.stemCategory === StemCategory.FOLEY_ACTION ||
              t.stemCategory === StemCategory.SCORE_MUSIC,
          ) ||
          sh.mediaAssets.some(
            (m) =>
              m.stemCategory === StemCategory.DIALOGUE_TTS ||
              m.stemCategory === StemCategory.FOLEY_ACTION ||
              m.stemCategory === StemCategory.SCORE_MUSIC,
          );
        if (hasAudio) shotsWithAudio++;
      }
    }

    let latestMasterRender: TimelineQcReport['projectDiagnostics'] extends infer T
      ? T extends { latestMasterRender: infer M }
        ? M
        : never
      : never = null;

    const latestExport = await this.prisma.exportJob.findFirst({
      where: { projectId, status: ExportStatus.COMPLETED },
      orderBy: { createdAt: 'desc' },
    });
    if (latestExport?.outputUrl) {
      let reachable = false;
      let httpStatus: number | string = 0;
      try {
        const headRes = await fetch(latestExport.outputUrl, {
          method: 'HEAD',
          signal: AbortSignal.timeout(4000),
        });
        httpStatus = headRes.status;
        reachable = headRes.ok;
      } catch (err: any) {
        httpStatus = err?.message || 'FETCH_ERROR';
      }
      latestMasterRender = {
        exportId: latestExport.id,
        outputUrl: latestExport.outputUrl,
        reachable,
        httpStatus,
        fileSizeBytes: latestExport.outputSizeBytes ? Number(latestExport.outputSizeBytes) : null,
      };
    }

    this.logger.log(
      `✓ Completed Timeline QC for project ${projectId}: ${issues.length} issue(s) flagged (Can Export: ${canExport})`,
    );

    return {
      canExport,
      totalDurationSec: Number(masterDurationSec.toFixed(3)),
      totalClipsCount,
      issuesCount: issues.length,
      hasErrors,
      issues,
      masteringProfile: (project.masteringProfile as Record<string, any>) ?? null,
      masterColorLut: project.masterColorLut,
      projectDiagnostics: {
        projectAspectRatio: project.aspectRatio,
        totalShots,
        shotsWithVisuals,
        scriptedDialogueShots,
        shotsWithAudio,
        latestMasterRender,
      },
    };
  }

  private async hasAudioStream(filePath: string): Promise<boolean> {
    try {
      const { stdout } = await execFileAsync(
        ffprobePath,
        ['-v', 'quiet', '-print_format', 'json', '-show_streams', filePath],
        { timeout: 10000 },
      );
      const parsed = JSON.parse(stdout || '{}') as { streams?: Array<{ codec_type?: string }> };
      return Boolean(parsed.streams?.some((s) => s.codec_type === 'audio'));
    } catch {
      return false;
    }
  }

  private async prepareTimelineAudioMix(projectId: string, userId: string, tmpDir: string): Promise<{ mixPath: string; project: any }> {
    await this.projectsService.requireMembership(projectId, userId);

    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: {
        scenes: {
          include: {
            shots: {
              include: {
                takes: { include: { mediaAsset: true } },
                mediaAssets: true,
              },
            },
          },
        },
        timelineTracks: {
          orderBy: { trackOrder: 'asc' },
          include: {
            clips: {
              orderBy: { startTimelineSec: 'asc' },
              include: { mediaAsset: true },
            },
          },
        },
      },
    });
    if (!project) throw new NotFoundException(`Project ${projectId} not found`);

    const allClips = project.timelineTracks.flatMap((t) => t.clips);
    if (allClips.length === 0) {
      throw new BadRequestException(
        'Cannot run EBU R128 loudness scan/normalization: Timeline has no placed media clips. Place or Auto-Assemble clips in NLE Timeline first.',
      );
    }

    let masterDurationSec = 0;
    const audioClipsWithTrack: Array<{
      localPath: string;
      startTimelineSec: number;
      durationSec: number;
      volumeDb: number;
      fadeInSec: number;
      fadeOutSec: number;
      trackType: TrackType;
      trackGainDb: number;
      eqPreset: EqPreset;
    }> = [];

    for (const track of project.timelineTracks) {
      if (track.isMuted) continue;
      for (const clip of track.clips) {
        if (clip.endTimelineSec > masterDurationSec) masterDurationSec = clip.endTimelineSec;
        if (!clip.mediaAsset?.s3Key) continue;
        const ext = path.extname(clip.mediaAsset.s3Key) || '.bin';
        const localPath = path.join(tmpDir, `${randomUUID()}${ext}`);
        await this.storage.downloadToFile(clip.mediaAsset.s3Key, localPath);
        const hasAudio = await this.hasAudioStream(localPath);
        if (hasAudio) {
          audioClipsWithTrack.push({
            localPath,
            startTimelineSec: clip.startTimelineSec,
            durationSec: Math.max(0.2, clip.endTimelineSec - clip.startTimelineSec),
            volumeDb: clip.volumeDb || 0,
            fadeInSec: clip.fadeInSec || 0,
            fadeOutSec: clip.fadeOutSec || 0,
            trackType: track.trackType,
            trackGainDb: track.trackGainDb || 0,
            eqPreset: track.eqPreset,
          });
        }
      }
    }

    if (audioClipsWithTrack.length === 0) {
      throw new BadRequestException(
        'Timeline clips contain no audio stream for EBU R128 DSP measurement. Add an audio clip or video with an audio track.',
      );
    }

    const stemPath = path.join(tmpDir, `master_mix_${randomUUID()}.wav`);
    await this.audioMixer.renderTrackStem(
      {
        trackType: 'MASTER_SCAN',
        isMuted: false,
        trackGainDb: audioClipsWithTrack[0].trackGainDb,
        eqPreset: audioClipsWithTrack[0].eqPreset,
        clips: audioClipsWithTrack.map((c) => ({
          filePath: c.localPath,
          startTimelineSec: c.startTimelineSec,
          durationSec: c.durationSec,
          volumeDb: c.volumeDb,
          fadeInSec: c.fadeInSec,
          fadeOutSec: c.fadeOutSec,
        })),
      },
      Math.max(1.0, masterDurationSec),
      stemPath,
      tmpDir,
    );

    return { mixPath: stemPath, project };
  }

  async runLoudnessScan(projectId: string, userId: string) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinecraft-qc-scan-'));
    try {
      const { mixPath, project } = await this.prepareTimelineAudioMix(projectId, userId, tmpDir);
      const metrics = await this.audioMixer.measureEbuR128(mixPath);
      const scanRecord = {
        ...metrics,
        scannedAt: new Date().toISOString(),
      };
      const existingProfile = (project.masteringProfile as Record<string, any>) || {};
      await this.prisma.project.update({
        where: { id: projectId },
        data: {
          masteringProfile: {
            ...existingProfile,
            lastScan: scanRecord,
          },
        },
      });
      this.logger.log(`✓ EBU R128 scan for ${projectId}: I=${metrics.integratedLufs} LUFS, TP=${metrics.truePeakDbtp} dBTP, LRA=${metrics.loudnessRangeLu} LU`);
      return scanRecord;
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  async runLoudnessNormalize(
    projectId: string,
    userId: string,
    dto: { targetLufs?: number; loudnessNorm?: string },
  ) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);
    const targetLufs =
      typeof dto?.targetLufs === 'number'
        ? dto.targetLufs
        : dto?.loudnessNorm === LoudnessNorm.EBU_R128_CINEMA
          ? -24
          : -14;

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinecraft-qc-norm-'));
    try {
      const { mixPath, project } = await this.prepareTimelineAudioMix(projectId, userId, tmpDir);
      const beforeMetrics = await this.audioMixer.measureEbuR128(mixPath);
      const normPath = path.join(tmpDir, `normalized_${randomUUID()}.wav`);
      await this.audioMixer.normalizeLoudness(mixPath, normPath, targetLufs);
      const afterMetrics = await this.audioMixer.measureEbuR128(normPath);

      const normBuf = fs.readFileSync(normPath);
      const s3Key = `projects/${projectId}/mastering/normalized-${Date.now()}-${randomUUID().slice(0, 8)}.wav`;
      const uploaded = await this.storage.uploadBuffer(s3Key, normBuf, 'audio/wav');

      const existingProfile = (project.masteringProfile as Record<string, any>) || {};
      const scanRecord = {
        ...afterMetrics,
        scannedAt: new Date().toISOString(),
      };
      await this.prisma.project.update({
        where: { id: projectId },
        data: {
          masteringProfile: {
            ...existingProfile,
            targetLufs,
            lastScan: scanRecord,
            beforeNormalization: beforeMetrics,
            normalizedAudioUrl: uploaded.publicUrl,
            normalizedS3Key: uploaded.s3Key,
            normalizedAt: new Date().toISOString(),
          },
        },
      });

      this.logger.log(`✓ Loudnorm (${targetLufs} LUFS) for ${projectId}: ${beforeMetrics.integratedLufs} -> ${afterMetrics.integratedLufs} LUFS`);
      return {
        targetLufs,
        before: beforeMetrics,
        after: afterMetrics,
        normalizedAudioUrl: uploaded.publicUrl,
        normalizedS3Key: uploaded.s3Key,
      };
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  async updateMasteringProfile(projectId: string, userId: string, body: Record<string, any>) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);
    const project = await this.prisma.project.findUnique({ where: { id: projectId } });
    if (!project) throw new NotFoundException(`Project ${projectId} not found`);

    const existing = (project.masteringProfile as Record<string, any>) || {};
    const nextProfile = { ...existing, ...body };
    const updated = await this.prisma.project.update({
      where: { id: projectId },
      data: {
        masterColorLut: body.colorGradePreset || project.masterColorLut,
        masteringProfile: nextProfile,
      },
    });
    return {
      masterColorLut: updated.masterColorLut,
      masteringProfile: updated.masteringProfile,
    };
  }
}
