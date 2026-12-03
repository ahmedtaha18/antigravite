import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectsService } from '../projects/projects.service';
import { CreateTrackDto } from './dto/create-track.dto';
import { UpdateTrackDto } from './dto/update-track.dto';
import { AddClipDto } from './dto/add-clip.dto';
import { UpdateClipDto } from './dto/update-clip.dto';
import { SplitClipDto } from './dto/split-clip.dto';
import { AutoAssembleDto, AutoAssembleScope } from './dto/auto-assemble.dto';
import { CreateMarkerDto } from './dto/create-marker.dto';
import { UpdateMarkerDto } from './dto/update-marker.dto';
import {
  TrackType,
  ClipType,
  StemCategory,
  UserRole,
  TransitionType,
  EndBehavior,
  EqPreset,
  Prisma,
} from '@prisma/client';

@Injectable()
export class TimelineService {
  private readonly logger = new Logger(TimelineService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly projectsService: ProjectsService,
  ) {}

  // -------------------------------------------------------------
  // TIMELINE INSPECTION & STATE
  // -------------------------------------------------------------

  async getTimeline(projectId: string, userId: string) {
    await this.projectsService.requireMembership(projectId, userId);

    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: {
        timelineTracks: {
          orderBy: { trackOrder: 'asc' },
          include: {
            clips: {
              orderBy: { startTimelineSec: 'asc' },
              include: { mediaAsset: true },
            },
          },
        },
        timelineMarkers: {
          orderBy: { timeSec: 'asc' },
        },
        timelineSubtitles: {
          orderBy: { startTimeSec: 'asc' },
        },
      },
    });

    if (!project) throw new NotFoundException(`Project ${projectId} not found`);

    // Calculate master duration from latest clip end
    let masterDurationSec = 0.0;
    for (const track of project.timelineTracks) {
      for (const clip of track.clips) {
        if (clip.endTimelineSec > masterDurationSec) {
          masterDurationSec = clip.endTimelineSec;
        }
      }
    }

    return {
      projectId: project.id,
      title: project.title,
      aspectRatio: project.aspectRatio,
      productionMedium: project.productionMedium,
      masterDurationSec: Number(masterDurationSec.toFixed(3)),
      tracks: project.timelineTracks.map((track) => {
        const rawName = track.name || track.trackType;
        let canonicalName = rawName;
        if (track.trackType === TrackType.VIDEO_V1 && (rawName === 'VIDEO_V1' || rawName === 'V2 VFX Titles')) {
          canonicalName = 'VIDEO V1';
        } else if (track.trackType === TrackType.AUDIO_A1 && (rawName === 'AUDIO_A1' || rawName === 'V2 VFX Titles')) {
          canonicalName = 'AUDIO A1';
        } else if (track.trackType === TrackType.AUDIO_A2 && (rawName === 'AUDIO_A2' || rawName === 'V2 VFX Titles')) {
          canonicalName = 'AUDIO A2';
        } else if (track.trackType === TrackType.AUDIO_A3 && (rawName === 'AUDIO_A3' || rawName === 'V2 VFX Titles')) {
          canonicalName = 'AUDIO A3';
        }
        return {
          id: track.id,
          name: canonicalName,
          trackType: track.trackType,
        trackOrder: track.trackOrder,
        isMuted: track.isMuted,
        isSolo: track.isSolo,
        isLocked: track.isLocked,
        volume: track.volume,
        trackGainDb: track.trackGainDb,
        eqPreset: track.eqPreset,
        clips: track.clips.map((clip) => ({
          id: clip.id,
          clipType: clip.clipType,
          mediaAssetId: clip.mediaAssetId,
          startTimelineSec: clip.startTimelineSec,
          endTimelineSec: clip.endTimelineSec,
          durationSec: Number((clip.endTimelineSec - clip.startTimelineSec).toFixed(3)),
          trimInSec: clip.trimInSec,
          trimOutSec: clip.trimOutSec,
          jCutOffsetSec: clip.jCutOffsetSec,
          lCutOffsetSec: clip.lCutOffsetSec,
          endBehavior: clip.endBehavior,
          volumeDb: clip.volumeDb,
          fadeInSec: clip.fadeInSec,
          fadeOutSec: clip.fadeOutSec,
          volumeKeyframes: clip.volumeKeyframes,
          playbackSpeed: clip.playbackSpeed,
          overlayTransform: clip.overlayTransform,
          kenBurnsConfig: clip.kenBurnsConfig,
          transitionType: clip.transitionType,
          transitionDurationSec: clip.transitionDurationSec,
          textContent: clip.textContent,
          fontFamily: clip.fontFamily,
          fontSize: clip.fontSize,
          fontColor: clip.fontColor,
          boxColor: clip.boxColor,
          textPosition: clip.textPosition,
          mediaAsset: clip.mediaAsset
            ? {
                id: clip.mediaAsset.id,
                s3Key: clip.mediaAsset.s3Key,
                publicUrl: clip.mediaAsset.publicUrl,
                assetType: clip.mediaAsset.assetType,
                stemCategory: clip.mediaAsset.stemCategory,
                origin: clip.mediaAsset.origin,
                durationSec: clip.mediaAsset.durationSec,
                width: clip.mediaAsset.width,
                height: clip.mediaAsset.height,
                fps: clip.mediaAsset.fps,
              }
            : null,
        })),
        };
      }),
      markers: project.timelineMarkers,
      subtitles: project.timelineSubtitles,
    };
  }

  // -------------------------------------------------------------
  // AUTOMATED ROUGH-CUT BUILDER (WITH MANUAL OVERRIDE SAFEGUARDS)
  // -------------------------------------------------------------

  async autoAssembleRoughCut(projectId: string, userId: string, dto: AutoAssembleDto) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    // Ensure core tracks exist
    await this.ensureCoreTracks(projectId);

    const videoTrack = await this.prisma.timelineTrack.findFirst({
      where: { projectId, trackType: TrackType.VIDEO_V1 },
    });
    const audioTrack = await this.prisma.timelineTrack.findFirst({
      where: { projectId, trackType: TrackType.AUDIO_A1 },
    });

    if (!videoTrack) throw new NotFoundException('VIDEO_V1 track missing on project');

    if (dto.overwriteExisting) {
      await this.prisma.timelineClip.deleteMany({
        where: {
          track: { projectId },
        },
      });
      this.logger.log(`Cleared existing timeline clips for project ${projectId} per overwriteExisting flag`);
    }

    const sceneFilter: any = { projectId };
    if (dto.scope === AutoAssembleScope.SCENE && dto.sceneId) {
      sceneFilter.id = dto.sceneId;
    }

    const scenes = await this.prisma.scene.findMany({
      where: sceneFilter,
      orderBy: { sceneNumber: 'asc' },
      include: {
        shots: {
          orderBy: { shotOrder: 'asc' },
          include: {
            takes: {
              where: { isActive: true },
              include: { mediaAsset: true },
            },
            mediaAssets: true,
          },
        },
      },
    });

    // Find current timeline tail & existing placed assets on VIDEO_V1 / AUDIO_A1 for idempotent non-destructive sync
    const existingVideoClips = await this.prisma.timelineClip.findMany({
      where: { trackId: videoTrack.id },
      orderBy: { endTimelineSec: 'desc' },
    });
    const existingVideoAssetIds = new Set(
      existingVideoClips.map((c) => c.mediaAssetId).filter((id): id is string => Boolean(id)),
    );
    const existingAudioClips = audioTrack
      ? await this.prisma.timelineClip.findMany({
          where: { trackId: audioTrack.id },
          select: { mediaAssetId: true },
        })
      : [];
    const existingAudioAssetIds = new Set(
      existingAudioClips.map((c) => c.mediaAssetId).filter((id): id is string => Boolean(id)),
    );

    const lastClip = existingVideoClips[0] || null;
    let currentCursor = lastClip ? lastClip.endTimelineSec : 0.0;
    const placedClips = [];

    for (const scene of scenes) {
      for (const shot of scene.shots) {
        // Find best active media: active take -> selectedAssetId -> any shot take
        let visualAsset = shot.takes.find(
          (t) => t.stemCategory === StemCategory.VIDEO || t.stemCategory === StemCategory.IMAGE,
        )?.mediaAsset;

        if (!visualAsset && shot.selectedAssetId) {
          visualAsset =
            shot.mediaAssets.find((m) => m.id === shot.selectedAssetId) ||
            (await this.prisma.mediaAsset.findUnique({ where: { id: shot.selectedAssetId } })) ||
            undefined;
        }

        if (!visualAsset && dto.includeAnimaticKeyframes) {
          // Fallback to animatic keyframe or thumbnail
          visualAsset = await this.prisma.mediaAsset.findFirst({
            where: { shotId: shot.id, stemCategory: StemCategory.IMAGE },
          });
        }

        const duration = visualAsset?.durationSec || shot.durationSec || 6.0;
        const startSec = Number(currentCursor.toFixed(3));
        const endSec = Number((currentCursor + duration).toFixed(3));

        if (visualAsset && !existingVideoAssetIds.has(visualAsset.id)) {
          const clip = await this.prisma.timelineClip.create({
            data: {
              trackId: videoTrack.id,
              mediaAssetId: visualAsset.id,
              clipType: ClipType.MEDIA,
              startTimelineSec: startSec,
              endTimelineSec: endSec,
              trimInSec: 0.0,
              trimOutSec: duration,
              endBehavior: EndBehavior.HOLD_LAST_FRAME,
            },
          });
          existingVideoAssetIds.add(visualAsset.id);
          placedClips.push(clip);
          currentCursor = endSec;
        } else if (!visualAsset) {
          currentCursor = endSec;
        }

        // Check if there is an active dialogue take for this shot
        const dialogueTake = shot.takes.find((t) => t.stemCategory === StemCategory.DIALOGUE_TTS);
        if (
          dialogueTake?.mediaAsset &&
          audioTrack &&
          !existingAudioAssetIds.has(dialogueTake.mediaAsset.id)
        ) {
          const audioDuration = dialogueTake.mediaAsset.durationSec || duration;
          await this.prisma.timelineClip.create({
            data: {
              trackId: audioTrack.id,
              mediaAssetId: dialogueTake.mediaAsset.id,
              clipType: ClipType.MEDIA,
              startTimelineSec: startSec,
              endTimelineSec: Number((startSec + audioDuration).toFixed(3)),
              trimInSec: 0.0,
              trimOutSec: audioDuration,
              volumeDb: 0.0,
            },
          });
        }

        currentCursor = endSec;
      }
    }

    this.logger.log(`✓ Auto-assembled rough-cut: ${placedClips.length} clips placed (Duration: ${currentCursor}s)`);
    return {
      assembledClipsCount: placedClips.length,
      masterDurationSec: Number(currentCursor.toFixed(3)),
    };
  }

  // -------------------------------------------------------------
  // FULL MANUAL TRACK MANAGEMENT
  // -------------------------------------------------------------

  async createTrack(projectId: string, userId: string, dto: CreateTrackDto) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    const existingTracks = await this.prisma.timelineTrack.findMany({
      where: { projectId },
      orderBy: { trackOrder: 'desc' },
      select: { trackOrder: true },
    });

    const nextOrder = dto.trackOrder ?? (existingTracks[0]?.trackOrder ?? 0) + 1;

    return this.prisma.timelineTrack.create({
      data: {
        projectId,
        trackType: dto.trackType,
        name: dto.name?.trim() || dto.trackType,
        trackOrder: nextOrder,
        volume: dto.volume ?? 1.0,
        trackGainDb: dto.trackGainDb ?? 0.0,
        eqPreset: dto.eqPreset ?? EqPreset.FLAT,
      },
    });
  }

  async updateTrack(projectId: string, trackId: string, userId: string, dto: UpdateTrackDto) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    const track = await this.prisma.timelineTrack.findUnique({
      where: { id: trackId },
    });

    if (!track || track.projectId !== projectId) {
      throw new NotFoundException(`Track ${trackId} not found in project`);
    }

    return this.prisma.timelineTrack.update({
      where: { id: trackId },
      data: {
        name: dto.name !== undefined ? dto.name?.trim() : track.name,
        isMuted: dto.isMuted ?? track.isMuted,
        isSolo: dto.isSolo ?? track.isSolo,
        isLocked: dto.isLocked ?? track.isLocked,
        volume: dto.volume ?? track.volume,
        trackGainDb: dto.trackGainDb ?? track.trackGainDb,
        eqPreset: dto.eqPreset ?? track.eqPreset,
      },
    });
  }

  async deleteTrack(projectId: string, trackId: string, userId: string) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    const track = await this.prisma.timelineTrack.findUnique({
      where: { id: trackId },
    });

    if (!track || track.projectId !== projectId) {
      throw new NotFoundException(`Track ${trackId} not found in project`);
    }

    if (track.trackType === TrackType.VIDEO_V1) {
      throw new BadRequestException('Primary VIDEO_V1 track cannot be deleted');
    }

    await this.prisma.timelineTrack.delete({
      where: { id: trackId },
    });

    return { message: `Track ${trackId} deleted successfully` };
  }

  // -------------------------------------------------------------
  // FULL MANUAL CLIP PLACEMENT, RIPPLE SHIFTING & J/L CUTS
  // -------------------------------------------------------------

  async addClip(trackId: string, userId: string, dto: AddClipDto) {
    const track = await this.prisma.timelineTrack.findUnique({
      where: { id: trackId },
      include: { project: true },
    });

    if (!track) throw new NotFoundException(`Track ${trackId} not found`);

    await this.projectsService.requireRole(track.projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    let mediaDuration = 5.0;
    if (dto.mediaAssetId) {
      const asset = await this.prisma.mediaAsset.findUnique({
        where: { id: dto.mediaAssetId },
      });
      if (asset?.durationSec) {
        mediaDuration = asset.durationSec;
      }
    }

    const duration = dto.durationSec ?? mediaDuration;
    const startSec = Number(dto.startTimeSec.toFixed(3));
    const endSec = Number((startSec + duration).toFixed(3));

    // Handle ripple forward shift if requested
    if (dto.ripple) {
      await this.prisma.timelineClip.updateMany({
        where: {
          trackId,
          startTimelineSec: { gte: startSec },
        },
        data: {
          startTimelineSec: { increment: duration },
          endTimelineSec: { increment: duration },
        },
      });
    }

    const clip = await this.prisma.timelineClip.create({
      data: {
        trackId,
        clipType: dto.clipType ?? (dto.textContent ? ClipType.TEXT_CARD : ClipType.MEDIA),
        mediaAssetId: dto.mediaAssetId ?? null,
        textContent: dto.textContent?.trim(),
        fontFamily: dto.fontFamily || 'Arial',
        fontSize: dto.fontSize || 48,
        fontColor: dto.fontColor || '#FFFFFF',
        boxColor: dto.boxColor || '#00000080',
        textPosition: dto.textPosition || 'BOTTOM_CENTER',
        startTimelineSec: startSec,
        endTimelineSec: endSec,
        trimInSec: dto.trimInSec ?? 0.0,
        trimOutSec: dto.trimOutSec ?? duration,
        jCutOffsetSec: dto.jCutOffsetSec ?? 0.0,
        lCutOffsetSec: dto.lCutOffsetSec ?? 0.0,
        endBehavior: dto.endBehavior ?? EndBehavior.CUT_TO_GAP,
        volumeDb: dto.volumeDb ?? 0.0,
        fadeInSec: dto.fadeInSec ?? 0.0,
        fadeOutSec: dto.fadeOutSec ?? 0.0,
        playbackSpeed: dto.playbackSpeed ?? 1.0,
        transitionType: dto.transitionType ?? TransitionType.NONE,
        transitionDurationSec: dto.transitionDurationSec ?? 0.0,
      },
      include: { mediaAsset: true },
    });

    // Handle extractEmbeddedAudio onto Dialogue/SFX track
    if (dto.extractEmbeddedAudio && dto.mediaAssetId) {
      const audioTrack = await this.prisma.timelineTrack.findFirst({
        where: {
          projectId: track.projectId,
          trackType: { in: [TrackType.AUDIO_A1, TrackType.AUDIO_A1_DIALOGUE, TrackType.AUDIO_A3] },
        },
      });

      if (audioTrack) {
        await this.prisma.timelineClip.create({
          data: {
            trackId: audioTrack.id,
            clipType: ClipType.MEDIA,
            mediaAssetId: dto.mediaAssetId,
            startTimelineSec: startSec + (dto.jCutOffsetSec || 0.0),
            endTimelineSec: endSec + (dto.lCutOffsetSec || 0.0),
            trimInSec: dto.trimInSec ?? 0.0,
            trimOutSec: dto.trimOutSec ?? duration,
            volumeDb: 0.0,
          },
        });
      }
    }

    this.logger.log(`✓ Placed Clip ${clip.id} on Track ${trackId} (${startSec}s - ${endSec}s)`);
    return clip;
  }

  async updateClip(clipId: string, userId: string, dto: UpdateClipDto) {
    const clip = await this.prisma.timelineClip.findUnique({
      where: { id: clipId },
      include: { track: true },
    });

    if (!clip) throw new NotFoundException(`Clip ${clipId} not found`);

    await this.projectsService.requireRole(clip.track.projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    const oldDuration = clip.endTimelineSec - clip.startTimelineSec;
    const newStart = dto.startTimeSec !== undefined ? dto.startTimeSec : clip.startTimelineSec;
    let newDuration = oldDuration;
    if (dto.durationSec !== undefined) {
      newDuration = dto.durationSec;
    } else if (dto.endTimelineSec !== undefined) {
      newDuration = Math.max(0.01, dto.endTimelineSec - newStart);
    }
    const newEnd = newStart + newDuration;
    const delta = newDuration - oldDuration;

    let targetTrackId = clip.trackId;
    if (dto.trackId && dto.trackId !== clip.trackId) {
      const targetTrack = await this.prisma.timelineTrack.findUnique({
        where: { id: dto.trackId },
      });
      if (!targetTrack || targetTrack.projectId !== clip.track.projectId) {
        throw new BadRequestException(`Target track ${dto.trackId} does not belong to this project`);
      }
      targetTrackId = dto.trackId;
    }

    // Handle ripple shift
    if (dto.ripple && Math.abs(delta) > 0.001) {
      await this.prisma.timelineClip.updateMany({
        where: {
          trackId: clip.trackId,
          id: { not: clipId },
          startTimelineSec: { gte: clip.endTimelineSec - 0.001 },
        },
        data: {
          startTimelineSec: { increment: delta },
          endTimelineSec: { increment: delta },
        },
      });
    }

    return this.prisma.timelineClip.update({
      where: { id: clipId },
      data: {
        trackId: targetTrackId,
        startTimelineSec: newStart,
        endTimelineSec: newEnd,
        trimInSec: dto.trimInSec ?? clip.trimInSec,
        trimOutSec: dto.trimOutSec ?? clip.trimOutSec,
        endBehavior: dto.endBehavior ?? clip.endBehavior,
        volumeDb: dto.volumeDb ?? clip.volumeDb,
        fadeInSec: dto.fadeInSec ?? clip.fadeInSec,
        fadeOutSec: dto.fadeOutSec ?? clip.fadeOutSec,
        volumeKeyframes: dto.volumeKeyframes
          ? (JSON.parse(JSON.stringify(dto.volumeKeyframes)) as Prisma.InputJsonValue)
          : (clip.volumeKeyframes as Prisma.InputJsonValue),
        playbackSpeed: dto.playbackSpeed ?? clip.playbackSpeed,
        overlayTransform: dto.overlayTransform
          ? (JSON.parse(JSON.stringify(dto.overlayTransform)) as Prisma.InputJsonValue)
          : (clip.overlayTransform as Prisma.InputJsonValue),
        kenBurnsConfig: dto.kenBurnsConfig
          ? (JSON.parse(JSON.stringify(dto.kenBurnsConfig)) as Prisma.InputJsonValue)
          : (clip.kenBurnsConfig as Prisma.InputJsonValue),
        transitionType: dto.transitionType ?? clip.transitionType,
        transitionDurationSec: dto.transitionDurationSec ?? clip.transitionDurationSec,
        textContent: dto.textContent !== undefined ? dto.textContent : clip.textContent,
        fontFamily: dto.fontFamily ?? clip.fontFamily,
        fontSize: dto.fontSize ?? clip.fontSize,
        fontColor: dto.fontColor ?? clip.fontColor,
        boxColor: dto.boxColor ?? clip.boxColor,
        textPosition: dto.textPosition ?? clip.textPosition,
      },
      include: { mediaAsset: true },
    });
  }

  // -------------------------------------------------------------
  // MANUAL BLADE TOOL (SPLIT CLIP)
  // -------------------------------------------------------------

  async splitClip(clipId: string, userId: string, dto: SplitClipDto) {
    const clip = await this.prisma.timelineClip.findUnique({
      where: { id: clipId },
      include: { track: true },
    });

    if (!clip) throw new NotFoundException(`Clip ${clipId} not found`);

    await this.projectsService.requireRole(clip.track.projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    const splitAt = Number(dto.splitAtSec.toFixed(3));
    if (splitAt <= clip.startTimelineSec || splitAt >= clip.endTimelineSec) {
      throw new BadRequestException(
        `Split timestamp ${splitAt}s must be strictly between clip start (${clip.startTimelineSec}s) and end (${clip.endTimelineSec}s)`,
      );
    }

    const firstHalfDuration = splitAt - clip.startTimelineSec;
    const oldTrimIn = clip.trimInSec || 0.0;
    const secondHalfTrimIn = Number((oldTrimIn + firstHalfDuration).toFixed(3));

    // Update first clip segment
    const firstSegment = await this.prisma.timelineClip.update({
      where: { id: clipId },
      data: {
        endTimelineSec: splitAt,
        trimOutSec: secondHalfTrimIn,
      },
    });

    // Create second clip segment
    const secondSegment = await this.prisma.timelineClip.create({
      data: {
        trackId: clip.trackId,
        clipType: clip.clipType,
        mediaAssetId: clip.mediaAssetId,
        textContent: clip.textContent,
        fontFamily: clip.fontFamily,
        fontSize: clip.fontSize,
        fontColor: clip.fontColor,
        boxColor: clip.boxColor,
        textPosition: clip.textPosition,
        startTimelineSec: splitAt,
        endTimelineSec: clip.endTimelineSec,
        trimInSec: secondHalfTrimIn,
        trimOutSec: clip.trimOutSec,
        endBehavior: clip.endBehavior,
        volumeDb: clip.volumeDb,
        fadeInSec: 0.0,
        fadeOutSec: clip.fadeOutSec,
        playbackSpeed: clip.playbackSpeed,
        overlayTransform: clip.overlayTransform as Prisma.InputJsonValue,
        kenBurnsConfig: clip.kenBurnsConfig as Prisma.InputJsonValue,
        transitionType: TransitionType.NONE,
      },
    });

    this.logger.log(`✓ Blade split Clip ${clipId} at ${splitAt}s into two independent segments`);
    return {
      firstSegment,
      secondSegment,
    };
  }

  // -------------------------------------------------------------
  // LIFT & RIPPLE DELETE
  // -------------------------------------------------------------

  async deleteClip(clipId: string, userId: string, ripple: boolean = false) {
    const clip = await this.prisma.timelineClip.findUnique({
      where: { id: clipId },
      include: { track: true },
    });

    if (!clip) throw new NotFoundException(`Clip ${clipId} not found`);

    await this.projectsService.requireRole(clip.track.projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    const duration = clip.endTimelineSec - clip.startTimelineSec;
    const endSec = clip.endTimelineSec;

    await this.prisma.timelineClip.delete({
      where: { id: clipId },
    });

    // Ripple delete gap-closing shift
    if (ripple && duration > 0.001) {
      await this.prisma.timelineClip.updateMany({
        where: {
          trackId: clip.trackId,
          startTimelineSec: { gte: endSec - 0.001 },
        },
        data: {
          startTimelineSec: { decrement: duration },
          endTimelineSec: { decrement: duration },
        },
      });
      this.logger.log(`✓ Ripple deleted Clip ${clipId} and closed ${duration}s gap`);
    } else {
      this.logger.log(`✓ Lift deleted Clip ${clipId} leaving a ${duration}s gap`);
    }

    return { message: `Clip ${clipId} deleted successfully`, ripple };
  }

  /**
   * Safely expands any timeline clips bound to a re-synced shot and ripple-shifts
   * subsequent clips forward so expanded dialogue audio never overlaps adjacent shots.
   */
  async rippleExtendShotClips(projectId: string, shotId: string, newMinDurationSec: number) {
    const shotClips = await this.prisma.timelineClip.findMany({
      where: {
        track: { projectId },
        mediaAsset: { shotId },
      },
      orderBy: { startTimelineSec: 'asc' },
    });

    if (shotClips.length === 0) return { updatedClips: 0, deltaSec: 0 };

    let maxDelta = 0;
    let earliestOldEnd = Number.POSITIVE_INFINITY;
    const expandedClipIds: string[] = [];

    for (const clip of shotClips) {
      const currentDur = Math.max(0.1, clip.endTimelineSec - clip.startTimelineSec);
      const delta = newMinDurationSec - currentDur;
      if (delta > 0.05) {
        const nextEnd = Number((clip.startTimelineSec + newMinDurationSec).toFixed(3));
        await this.prisma.timelineClip.update({
          where: { id: clip.id },
          data: { endTimelineSec: nextEnd },
        });
        expandedClipIds.push(clip.id);
        if (delta > maxDelta) maxDelta = delta;
        if (clip.endTimelineSec < earliestOldEnd) earliestOldEnd = clip.endTimelineSec;
      }
    }

    if (maxDelta > 0.05 && Number.isFinite(earliestOldEnd)) {
      await this.prisma.timelineClip.updateMany({
        where: {
          track: { projectId },
          id: { notIn: expandedClipIds },
          startTimelineSec: { gte: earliestOldEnd - 0.01 },
        },
        data: {
          startTimelineSec: { increment: maxDelta },
          endTimelineSec: { increment: maxDelta },
        },
      });
    }

    return { updatedClips: expandedClipIds.length, deltaSec: Number(maxDelta.toFixed(3)) };
  }

  // -------------------------------------------------------------
  // REVIEW MARKERS CRUD
  // -------------------------------------------------------------

  async getMarkers(projectId: string, userId: string) {
    await this.projectsService.requireMembership(projectId, userId);
    return this.prisma.timelineMarker.findMany({
      where: { projectId },
      orderBy: { timeSec: 'asc' },
    });
  }

  async createMarker(projectId: string, userId: string, dto: CreateMarkerDto) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    return this.prisma.timelineMarker.create({
      data: {
        projectId,
        timeSec: dto.timeSec,
        label: dto.label.trim(),
        color: dto.color || '#FFCC00',
        note: dto.note?.trim(),
        isResolved: dto.isResolved ?? false,
      },
    });
  }

  async updateMarker(projectId: string, markerId: string, userId: string, dto: UpdateMarkerDto) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    const marker = await this.prisma.timelineMarker.findUnique({
      where: { id: markerId },
    });

    if (!marker || marker.projectId !== projectId) {
      throw new NotFoundException(`Marker ${markerId} not found in project`);
    }

    return this.prisma.timelineMarker.update({
      where: { id: markerId },
      data: {
        timeSec: dto.timeSec ?? marker.timeSec,
        label: dto.label !== undefined ? dto.label.trim() : marker.label,
        color: dto.color ?? marker.color,
        note: dto.note !== undefined ? dto.note?.trim() : marker.note,
        isResolved: dto.isResolved ?? marker.isResolved,
      },
    });
  }

  async deleteMarker(projectId: string, markerId: string, userId: string) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    const marker = await this.prisma.timelineMarker.findUnique({
      where: { id: markerId },
    });

    if (!marker || marker.projectId !== projectId) {
      throw new NotFoundException(`Marker ${markerId} not found in project`);
    }

    await this.prisma.timelineMarker.delete({
      where: { id: markerId },
    });

    return { message: `Marker ${markerId} deleted successfully` };
  }

  private async ensureCoreTracks(projectId: string) {
    const existing = await this.prisma.timelineTrack.findMany({
      where: { projectId },
    });

    const hasV1 = existing.some((t) => t.trackType === TrackType.VIDEO_V1);
    const hasA1 = existing.some((t) => t.trackType === TrackType.AUDIO_A1);
    const hasA2 = existing.some((t) => t.trackType === TrackType.AUDIO_A2);
    const hasA3 = existing.some((t) => t.trackType === TrackType.AUDIO_A3);

    const toCreate = [];
    if (!hasV1) toCreate.push({ trackType: TrackType.VIDEO_V1, name: 'Video 1 (Master)', trackOrder: 1 });
    if (!hasA1) toCreate.push({ trackType: TrackType.AUDIO_A1, name: 'Audio 1 (Dialogue)', trackOrder: 2 });
    if (!hasA2) toCreate.push({ trackType: TrackType.AUDIO_A2, name: 'Audio 2 (Music)', trackOrder: 3 });
    if (!hasA3) toCreate.push({ trackType: TrackType.AUDIO_A3, name: 'Audio 3 (SFX / Foley)', trackOrder: 4 });

    for (const item of toCreate) {
      await this.prisma.timelineTrack.create({
        data: {
          projectId,
          trackType: item.trackType,
          name: item.name,
          trackOrder: item.trackOrder,
        },
      });
    }
  }
}
