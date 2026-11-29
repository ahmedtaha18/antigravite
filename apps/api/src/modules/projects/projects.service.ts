import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  ConflictException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateProjectDto } from './dto/create-project.dto';
import { UpdateProjectDto } from './dto/update-project.dto';
import { AddMemberDto } from './dto/add-member.dto';
import { UpdateMemberRoleDto } from './dto/update-member-role.dto';
import { CreateVersionDto } from './dto/create-version.dto';
import { TrackType, UserRole, ProductionMedium, AspectRatio } from '@prisma/client';

@Injectable()
export class ProjectsService {
  private readonly logger = new Logger(ProjectsService.name);

  constructor(private readonly prisma: PrismaService) {}

  getPresets() {
    return [
      {
        id: 'LIVE_ACTION_CINEMA',
        name: 'Live-Action Cinematic Master',
        description: 'Ultra-photorealistic anamorphic cinema with film stock emulation and acoustic room tones',
        aspectRatio: AspectRatio.CINEMASCOPE_239,
        productionMedium: ProductionMedium.PHOTOREALISTIC_CINEMA,
        recommendedEngines: {
          llm: 'anthropic/claude-3-5-sonnet',
          image: 'fal-ai/flux-pro',
          video: 'runway/gen-3-alpha',
          dialogue: 'elevenlabs',
          foley: 'elevenlabs/sound-effects',
          score: 'suno/v3.5',
        },
        audioMixDefaults: { dialogueDb: 0, ambienceDb: -14, foleyDb: -10, musicDb: -18 },
      },
      {
        id: 'ANIMATION_3D_KIDS',
        name: '3D Pixar/DreamWorks Style Feature',
        description: 'Expressive 3D subsurface scattering, playful exaggeration, and dynamic orchestral cues',
        aspectRatio: AspectRatio.WIDESCREEN_169,
        productionMedium: ProductionMedium.ANIMATION_3D,
        recommendedEngines: {
          llm: 'openai/gpt-4o',
          image: 'fal-ai/flux-3d',
          video: 'fal-ai/kling-v1.5',
          dialogue: 'cartesia',
          foley: 'elevenlabs/sound-effects',
          score: 'suno/v3.5',
        },
        audioMixDefaults: { dialogueDb: 0, ambienceDb: -18, foleyDb: -8, musicDb: -14 },
      },
      {
        id: 'ANIME_2D_SERIES',
        name: 'Japanese Anime / High-End Cel-Shaded',
        description: 'Vibrant Makoto Shinkai / Studio Trigger aesthetics, bold linework, expressive vocal drama',
        aspectRatio: AspectRatio.WIDESCREEN_169,
        productionMedium: ProductionMedium.ANIME_2D,
        recommendedEngines: {
          llm: 'anthropic/claude-3-5-sonnet',
          image: 'fal-ai/flux-anime',
          video: 'fal-ai/kling-v1.5',
          dialogue: 'elevenlabs',
          score: 'suno/v3.5',
        },
        audioMixDefaults: { dialogueDb: 0, ambienceDb: -16, foleyDb: -10, musicDb: -12 },
      },
      {
        id: 'COMMERCIAL_PRODUCT_AD',
        name: 'Commercial & High-Gloss Product Ad',
        description: 'Studio product lighting, macro lens focus, and punchy contemporary rhythm',
        aspectRatio: AspectRatio.WIDESCREEN_169,
        productionMedium: ProductionMedium.PHOTOREALISTIC_CINEMA,
        recommendedEngines: {
          llm: 'openai/gpt-4o',
          image: 'fal-ai/flux-realism',
          video: 'runway/gen-3-alpha',
        },
        audioMixDefaults: { dialogueDb: 0, ambienceDb: -20, foleyDb: -6, musicDb: -10 },
      },
      {
        id: 'MUSIC_VIDEO',
        name: 'Cinematic Music Video & Surreal Art',
        description: 'Abstract temporal shifts, stylized color grading, beat-synchronized visual cuts',
        aspectRatio: AspectRatio.CINEMASCOPE_239,
        productionMedium: ProductionMedium.HYBRID_MIXED,
        recommendedEngines: {
          video: 'luma/dream-machine',
          score: 'suno/v3.5',
        },
        audioMixDefaults: { dialogueDb: -10, ambienceDb: -24, foleyDb: -20, musicDb: 0 },
      },
      {
        id: 'DOCUMENTARY',
        name: 'Prestige Historical / Nature Documentary',
        description: 'Unfiltered authentic observational camerawork, archival look, and deep narrator presence',
        aspectRatio: AspectRatio.WIDESCREEN_169,
        productionMedium: ProductionMedium.PHOTOREALISTIC_CINEMA,
        recommendedEngines: {
          llm: 'anthropic/claude-3-5-sonnet',
          dialogue: 'elevenlabs',
        },
        audioMixDefaults: { dialogueDb: 0, ambienceDb: -10, foleyDb: -14, musicDb: -22 },
      },
      {
        id: 'VERTICAL_SHORTS',
        name: 'Vertical Reels & TikTok Narrative (9:16)',
        description: 'Mobile-first vertical cinematic format with immediate visual hook in first 2 seconds',
        aspectRatio: AspectRatio.VERTICAL_916,
        productionMedium: ProductionMedium.PHOTOREALISTIC_CINEMA,
        recommendedEngines: {
          video: 'fal-ai/kling',
        },
        audioMixDefaults: { dialogueDb: 0, ambienceDb: -18, foleyDb: -8, musicDb: -12 },
      },
    ];
  }

  async create(userId: string, dto: CreateProjectDto) {
    const project = await this.prisma.project.create({
      data: {
        title: dto.title.trim(),
        genre: dto.genre.trim(),
        logline: dto.logline?.trim(),
        aspectRatio: dto.aspectRatio,
        productionMedium: dto.productionMedium ?? ProductionMedium.PHOTOREALISTIC_CINEMA,
        presetId: dto.presetId?.trim(),
        masterColorLut: dto.masterColorLut || 'teal-orange',
        budgetCapUSD: dto.budgetCapUSD ?? 10.0,
        members: {
          create: {
            userId,
            role: UserRole.DIRECTOR, // Owner
          },
        },
        timelineTracks: {
          create: [
            { trackType: TrackType.VIDEO_V1, trackOrder: 1 },
            { trackType: TrackType.AUDIO_A1, trackOrder: 2 }, // Dialogue
            { trackType: TrackType.AUDIO_A2, trackOrder: 3 }, // Music
            { trackType: TrackType.AUDIO_A3, trackOrder: 4 }, // SFX
          ],
        },
      },
      include: {
        members: {
          include: {
            user: {
              select: { id: true, email: true, fullName: true, role: true },
            },
          },
        },
        timelineTracks: true,
      },
    });

    this.logger.log(`✓ Project created: "${project.title}" (${project.id}) by user ${userId}`);
    return project;
  }

  async findAllForUser(userId: string) {
    const projects = await this.prisma.project.findMany({
      where: {
        members: {
          some: { userId },
        },
      },
      orderBy: { updatedAt: 'desc' },
      include: {
        members: {
          include: {
            user: {
              select: { id: true, email: true, fullName: true },
            },
          },
        },
        _count: {
          select: {
            scenes: true,
            characters: true,
            locations: true,
            props: true,
            versions: true,
            mediaAssets: true,
          },
        },
      },
    });

    return projects.map((p) => {
      const currentMember = p.members.find((m) => m.userId === userId);
      return {
        ...p,
        currentUserRole: currentMember?.role ?? UserRole.VIEWER,
      };
    });
  }

  async findOne(projectId: string, userId: string) {
    await this.requireMembership(projectId, userId);

    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: {
        members: {
          include: {
            user: {
              select: { id: true, email: true, fullName: true, role: true },
            },
          },
        },
        characters: true,
        locations: true,
        props: true,
        scenes: {
          orderBy: { sceneNumber: 'asc' },
          include: {
            shots: { orderBy: { shotOrder: 'asc' } },
            character: true,
            location: true,
          },
        },
        timelineTracks: {
          orderBy: { trackOrder: 'asc' },
          include: {
            clips: {
              include: { mediaAsset: true },
            },
          },
        },
        versions: {
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            versionTag: true,
            description: true,
            createdAt: true,
          },
        },
      },
    });

    if (!project) {
      throw new NotFoundException(`Project with ID ${projectId} not found`);
    }

    return project;
  }

  async update(projectId: string, userId: string, dto: UpdateProjectDto) {
    await this.requireRole(projectId, userId, [UserRole.DIRECTOR, UserRole.ADMIN]);

    return this.prisma.project.update({
      where: { id: projectId },
      data: {
        title: dto.title?.trim(),
        genre: dto.genre?.trim(),
        logline: dto.logline?.trim(),
        aspectRatio: dto.aspectRatio,
        masterColorLut: dto.masterColorLut,
        budgetCapUSD: dto.budgetCapUSD,
      },
      include: {
        members: true,
      },
    });
  }

  async remove(projectId: string, userId: string) {
    await this.requireRole(projectId, userId, [UserRole.DIRECTOR, UserRole.ADMIN]);

    await this.prisma.project.delete({
      where: { id: projectId },
    });

    return { message: `Project ${projectId} deleted successfully` };
  }

  // -------------------------------------------------------------
  // COLLABORATOR MANAGEMENT
  // -------------------------------------------------------------

  async addMember(projectId: string, requesterId: string, dto: AddMemberDto) {
    await this.requireRole(projectId, requesterId, [UserRole.DIRECTOR, UserRole.ADMIN]);

    const targetUser = await this.prisma.user.findUnique({
      where: { email: dto.email.toLowerCase().trim() },
    });

    if (!targetUser) {
      throw new NotFoundException(`No CineCraft user found with email ${dto.email}`);
    }

    const existingMember = await this.prisma.projectMember.findUnique({
      where: {
        userId_projectId: {
          userId: targetUser.id,
          projectId,
        },
      },
    });

    if (existingMember) {
      throw new ConflictException(`User ${dto.email} is already a member of this project`);
    }

    return this.prisma.projectMember.create({
      data: {
        projectId,
        userId: targetUser.id,
        role: dto.role,
      },
      include: {
        user: {
          select: { id: true, email: true, fullName: true, role: true },
        },
      },
    });
  }

  async updateMemberRole(
    projectId: string,
    requesterId: string,
    memberId: string,
    dto: UpdateMemberRoleDto,
  ) {
    await this.requireRole(projectId, requesterId, [UserRole.DIRECTOR, UserRole.ADMIN]);

    const member = await this.prisma.projectMember.findUnique({
      where: { id: memberId },
    });

    if (!member || member.projectId !== projectId) {
      throw new NotFoundException(`Project member with ID ${memberId} not found`);
    }

    // Protect against demoting the sole director
    if (member.role === UserRole.DIRECTOR && dto.role !== UserRole.DIRECTOR) {
      const directorCount = await this.prisma.projectMember.count({
        where: { projectId, role: UserRole.DIRECTOR },
      });
      if (directorCount <= 1) {
        throw new BadRequestException('Cannot demote the sole Director of this project');
      }
    }

    return this.prisma.projectMember.update({
      where: { id: memberId },
      data: { role: dto.role },
      include: {
        user: {
          select: { id: true, email: true, fullName: true },
        },
      },
    });
  }

  async removeMember(projectId: string, requesterId: string, memberId: string) {
    const member = await this.prisma.projectMember.findUnique({
      where: { id: memberId },
    });

    if (!member || member.projectId !== projectId) {
      throw new NotFoundException(`Project member with ID ${memberId} not found`);
    }

    // Allow user to leave voluntarily, otherwise require DIRECTOR
    if (member.userId !== requesterId) {
      await this.requireRole(projectId, requesterId, [UserRole.DIRECTOR, UserRole.ADMIN]);
    }

    // Prevent removing sole director
    if (member.role === UserRole.DIRECTOR) {
      const directorCount = await this.prisma.projectMember.count({
        where: { projectId, role: UserRole.DIRECTOR },
      });
      if (directorCount <= 1) {
        throw new BadRequestException('Cannot remove the sole Director from this project');
      }
    }

    await this.prisma.projectMember.delete({
      where: { id: memberId },
    });

    return { message: 'Member removed from project successfully' };
  }

  // -------------------------------------------------------------
  // IMMUTABLE VERSION SNAPSHOTS
  // -------------------------------------------------------------

  async createVersion(projectId: string, userId: string, dto: CreateVersionDto) {
    await this.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    const existing = await this.prisma.projectVersion.findFirst({
      where: {
        projectId,
        versionTag: dto.versionTag.trim(),
      },
    });

    if (existing) {
      throw new ConflictException(
        `Version tag "${dto.versionTag}" already exists for this project`,
      );
    }

    // Capture complete deterministic project graph
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: {
        characters: true,
        locations: true,
        props: true,
        scenes: {
          orderBy: { sceneNumber: 'asc' },
          include: {
            shots: { orderBy: { shotOrder: 'asc' } },
          },
        },
        timelineTracks: {
          orderBy: { trackOrder: 'asc' },
          include: {
            clips: {
              include: { mediaAsset: true },
            },
          },
        },
      },
    });

    if (!project) {
      throw new NotFoundException(`Project ${projectId} not found`);
    }

    const rawSnapshot = {
      versionTag: dto.versionTag.trim(),
      capturedAt: new Date().toISOString(),
      capturedByUserId: userId,
      metadata: {
        title: project.title,
        genre: project.genre,
        logline: project.logline,
        aspectRatio: project.aspectRatio,
        masterColorLut: project.masterColorLut,
        budgetCapUSD: project.budgetCapUSD,
        currentSpendUSD: project.currentSpendUSD,
      },
      characters: project.characters,
      locations: project.locations,
      props: project.props,
      scenes: project.scenes,
      timelineTracks: project.timelineTracks,
    };

    const snapshot = JSON.parse(
      JSON.stringify(rawSnapshot, (_, value) =>
        typeof value === 'bigint' ? value.toString() : value,
      ),
    );

    return this.prisma.projectVersion.create({
      data: {
        projectId,
        versionTag: dto.versionTag.trim(),
        description: dto.description?.trim(),
        snapshot,
      },
    });
  }

  async getVersions(projectId: string, userId: string) {
    await this.requireMembership(projectId, userId);

    return this.prisma.projectVersion.findMany({
      where: { projectId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        projectId: true,
        versionTag: true,
        description: true,
        createdAt: true,
      },
    });
  }

  async getVersionById(projectId: string, versionId: string, userId: string) {
    await this.requireMembership(projectId, userId);

    const version = await this.prisma.projectVersion.findUnique({
      where: { id: versionId },
    });

    if (!version || version.projectId !== projectId) {
      throw new NotFoundException(`Version ${versionId} not found in this project`);
    }

    return version;
  }

  async getMembers(projectId: string, userId: string) {
    await this.requireMembership(projectId, userId);

    return this.prisma.projectMember.findMany({
      where: { projectId },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            fullName: true,
            role: true,
          },
        },
      },
    });
  }

  async restoreVersion(projectId: string, versionId: string, userId: string) {
    await this.requireRole(projectId, userId, [UserRole.DIRECTOR, UserRole.ADMIN]);

    const version = await this.prisma.projectVersion.findUnique({
      where: { id: versionId },
    });

    if (!version || version.projectId !== projectId) {
      throw new NotFoundException(`Version ${versionId} not found in this project`);
    }

    const snapshot = (version.snapshot || {}) as {
      metadata?: {
        title?: string;
        genre?: string;
        logline?: string | null;
        aspectRatio?: any;
        masterColorLut?: string | null;
      };
      timelineTracks?: Array<{
        trackType: any;
        name?: string | null;
        trackOrder: number;
        isMuted?: boolean;
        isSolo?: boolean;
        isLocked?: boolean;
        volume?: number;
        trackGainDb?: number;
        eqPreset?: any;
        clips?: Array<any>;
      }>;
    };

    await this.prisma.$transaction(async (tx) => {
      if (snapshot.timelineTracks && Array.isArray(snapshot.timelineTracks)) {
        // Clear current tracks (cascades to clips) and restore snapshot tracks & clips
        await tx.timelineTrack.deleteMany({ where: { projectId } });

        const existingAssets = await tx.mediaAsset.findMany({
          where: { projectId },
          select: { id: true },
        });
        const validAssetIds = new Set(existingAssets.map((a) => a.id));

        for (const t of snapshot.timelineTracks) {
          const createdTrack = await tx.timelineTrack.create({
            data: {
              projectId,
              trackType: t.trackType,
              name: t.name || t.trackType,
              trackOrder: t.trackOrder,
              isMuted: Boolean(t.isMuted),
              isSolo: Boolean(t.isSolo),
              isLocked: Boolean(t.isLocked),
              volume: t.volume ?? 1.0,
              trackGainDb: t.trackGainDb ?? 0.0,
              eqPreset: t.eqPreset ?? 'FLAT',
            },
          });

          if (Array.isArray(t.clips)) {
            for (const c of t.clips) {
              const safeMediaAssetId =
                c.mediaAssetId && validAssetIds.has(c.mediaAssetId) ? c.mediaAssetId : null;
              await tx.timelineClip.create({
                data: {
                  trackId: createdTrack.id,
                  clipType: c.clipType,
                  mediaAssetId: safeMediaAssetId,
                  startTimelineSec: c.startTimelineSec,
                  endTimelineSec: c.endTimelineSec,
                  trimInSec: c.trimInSec ?? 0,
                  trimOutSec: c.trimOutSec ?? null,
                  jCutOffsetSec: c.jCutOffsetSec ?? 0,
                  lCutOffsetSec: c.lCutOffsetSec ?? 0,
                  endBehavior: c.endBehavior ?? 'HOLD_LAST_FRAME',
                  volumeDb: c.volumeDb ?? 0,
                  fadeInSec: c.fadeInSec ?? 0,
                  fadeOutSec: c.fadeOutSec ?? 0,
                  playbackSpeed: c.playbackSpeed ?? 1.0,
                  transitionType: c.transitionType ?? 'CUT',
                  transitionDurationSec: c.transitionDurationSec ?? 0,
                  textContent: c.textContent ?? null,
                  fontFamily: c.fontFamily ?? null,
                  fontSize: c.fontSize ?? null,
                  fontColor: c.fontColor ?? null,
                  boxColor: c.boxColor ?? null,
                  textPosition: c.textPosition ?? null,
                },
              });
            }
          }
        }
      }

      await tx.project.update({
        where: { id: projectId },
        data: {
          title: snapshot.metadata?.title ?? undefined,
          genre: snapshot.metadata?.genre ?? undefined,
          logline: snapshot.metadata?.logline ?? undefined,
          updatedAt: new Date(),
        },
      });
    });

    this.logger.log(`✓ Restored version ${version.versionTag} for project ${projectId} (timeline tracks & clips reverted)`);
    return { success: true, versionTag: version.versionTag };
  }

  // -------------------------------------------------------------
  // PERMISSION HELPERS
  // -------------------------------------------------------------

  async requireMembership(projectId: string, userId: string) {
    const member = await this.prisma.projectMember.findUnique({
      where: {
        userId_projectId: {
          userId,
          projectId,
        },
      },
    });

    if (!member) {
      throw new ForbiddenException('You do not have access to this project');
    }

    return member;
  }

  async requireRole(projectId: string, userId: string, allowedRoles: UserRole[]) {
    // Check if user is system admin
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { role: true },
    });

    if (user?.role === UserRole.ADMIN) {
      return { role: UserRole.ADMIN };
    }

    const member = await this.requireMembership(projectId, userId);

    if (!allowedRoles.includes(member.role)) {
      throw new ForbiddenException(
        `Insufficient project permissions. Required role(s): ${allowedRoles.join(', ')}`,
      );
    }

    return member;
  }
}
