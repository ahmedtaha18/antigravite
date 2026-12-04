import {
  Injectable,
  NotFoundException,
  BadRequestException,
  BadGatewayException,
  ConflictException,
  Logger,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectsService } from '../projects/projects.service';
import { AiRegistryService } from '../ai-engine/ai-registry.service';
import { CredentialsService } from '../credentials/credentials.service';
import { StorageService } from '../storage/storage.service';
import { TimelineService } from '../timeline/timeline.service';
import { FlowAutopilotService } from '../flow-autopilot/flow-autopilot.service';
import {
  AuditionTakeMetadata,
  GEMINI_VOICE_CATALOG,
  GeminiTtsOptions,
  TTS_ACCENT_PRESETS,
  TTS_EMOTION_PRESETS,
  TTS_PACING_PRESETS,
  decodeCastingMetadata,
  decorateVoiceProfileWithCasting,
  encodeCastingMetadata,
  resolveVoiceProfileForShot,
  synthesizeWithGeminiTts,
} from '../ai-engine/gemini-tts.helper';
import {
  buildSubjectIdentityClause,
  computeEntityVisualSeed,
  decodeVisualIdentityMeta,
  decorateVisualEntityWithIdentity,
  encodeVisualIdentityMeta,
  extractHeroVisualAnchor,
  resolveMediumProfile,
  sanitizeConflictingGenderTokens,
  sanitizeSafetyTriggerTerms,
  stripAllMetadataTags,
  translateArabicVisualPrompt,
} from '../ai-engine/image-prompt.helper';
import { AuditionVoiceDto, SynthesizeTtsDto } from './dto/synthesize-tts.dto';
import {
  CraftCharacterPromptDto,
  CraftVisualAssetPromptDto,
  DiagnosticImageDto,
  FrontCandidatesDto,
  GenerateLocationConceptArtDto,
  GenerateLocationConceptCandidatesDto,
  GeneratePropConceptCandidatesDto,
  SingleFrontCandidateDto,
  SyncCastMediumDto,
  TurnaroundFromHeroDto,
  TurnaroundPreviewDto,
} from './dto/turnaround-preview.dto';
import { randomUUID } from 'crypto';
import { CreateSceneDto } from './dto/create-scene.dto';
import { UpdateSceneDto } from './dto/update-scene.dto';
import { CreateShotDto } from './dto/create-shot.dto';
import { UpdateShotDto } from './dto/update-shot.dto';
import { GenerateAnglesDto } from './dto/generate-angles.dto';
import { ExtendTakeDto } from './dto/extend-take.dto';
import { RetrySegmentDto } from './dto/retry-segment.dto';
import { ScriptBreakdownDto } from './dto/script-breakdown.dto';
import { GenerateScreenplayDto } from './dto/generate-screenplay.dto';
import { ExtractBibleBreakdownDto } from './dto/extract-bible-breakdown.dto';
import { RefineScriptDto } from './dto/refine-script.dto';
import { sanitizeVisualPromptForSafety } from './prompt-sanitizer';

export { sanitizeVisualPromptForSafety };
import {
  AssetOrigin,
  AssetSource,
  AssetType,
  JobStatus,
  Prisma,
  ProductionMedium,
  ProviderType,
  StemCategory,
  UserRole,
  VocalStyle,
  VoiceAgeGroup,
  VoiceCategory,
} from '@prisma/client';

@Injectable()
export class StoryboardService {
  private readonly logger = new Logger(StoryboardService.name);
  private readonly inFlightVoiceSyncs = new Set<string>();
  private readonly inFlightTurnarounds = new Set<string>();
  private readonly craftPromptCache = new Map<string, { until: number; prompt: string; source: string }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly projectsService: ProjectsService,
    private readonly aiRegistry: AiRegistryService,
    private readonly credentialsService: CredentialsService,
    private readonly storage: StorageService,
    @Optional() private readonly timelineService?: TimelineService,
    @Optional() private readonly flowAutopilot?: FlowAutopilotService,
  ) { }

  // -------------------------------------------------------------
  // SCENE CRUD
  // -------------------------------------------------------------

  async createScene(projectId: string, userId: string, dto: CreateSceneDto) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    return this.prisma.scene.create({
      data: {
        projectId,
        sceneNumber: dto.sceneNumber,
        heading: dto.heading.trim(),
        visualDescription: dto.visualDescription.trim(),
        dialogue: dto.dialogue.trim(),
        targetDurationSec: dto.targetDurationSec ?? 30.0,
        productionMedium: dto.productionMedium,
        ambienceCue: dto.ambienceCue?.trim(),
        foleyCue: dto.foleyCue?.trim(),
        musicCue: dto.musicCue?.trim(),
        characterId: dto.characterId,
        locationId: dto.locationId,
      },
      include: {
        character: true,
        location: true,
        shots: true,
      },
    });
  }

  async findScenes(projectId: string, userId: string) {
    await this.projectsService.requireMembership(projectId, userId);

    return this.prisma.scene.findMany({
      where: { projectId },
      orderBy: { sceneNumber: 'asc' },
      include: {
        character: true,
        location: true,
        shots: {
          orderBy: { shotOrder: 'asc' },
          include: {
            takes: {
              include: { mediaAsset: true, segments: true },
            },
          },
        },
      },
    });
  }

  async findScene(sceneId: string, userId: string) {
    const scene = await this.prisma.scene.findUnique({
      where: { id: sceneId },
      include: {
        character: true,
        location: true,
        shots: {
          orderBy: { shotOrder: 'asc' },
          include: {
            takes: { include: { mediaAsset: true, segments: true } },
          },
        },
      },
    });

    if (!scene) throw new NotFoundException(`Scene ${sceneId} not found`);
    await this.projectsService.requireMembership(scene.projectId, userId);
    return scene;
  }

  async updateScene(sceneId: string, userId: string, dto: UpdateSceneDto) {
    const scene = await this.findScene(sceneId, userId);
    await this.projectsService.requireRole(scene.projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    return this.prisma.scene.update({
      where: { id: sceneId },
      data: {
        sceneNumber: dto.sceneNumber,
        heading: dto.heading?.trim(),
        visualDescription: dto.visualDescription?.trim(),
        dialogue: dto.dialogue?.trim(),
        targetDurationSec: dto.targetDurationSec,
        productionMedium: dto.productionMedium,
        ambienceCue: dto.ambienceCue?.trim(),
        foleyCue: dto.foleyCue?.trim(),
        musicCue: dto.musicCue?.trim(),
        characterId: dto.characterId,
        locationId: dto.locationId,
      },
    });
  }

  async deleteScene(sceneId: string, userId: string) {
    const scene = await this.findScene(sceneId, userId);
    await this.projectsService.requireRole(scene.projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.ADMIN,
    ]);

    await this.prisma.scene.delete({ where: { id: sceneId } });
    return { message: `Scene ${sceneId} deleted successfully` };
  }

  // -------------------------------------------------------------
  // SHOT CRUD
  // -------------------------------------------------------------

  async createShot(sceneId: string, userId: string, dto: CreateShotDto) {
    const scene = await this.findScene(sceneId, userId);
    await this.projectsService.requireRole(scene.projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    return this.prisma.shot.create({
      data: {
        sceneId,
        shotOrder: dto.shotOrder,
        segmentLabel: dto.segmentLabel.trim(),
        durationSec: dto.durationSec ?? 6.0,
        cameraMovement: dto.cameraMovement || 'Slow Dolly In',
        cameraAngle: dto.cameraAngle || 'WIDE_ESTABLISHING',
        screenPosition: dto.screenPosition || 'CENTER',
        eyelineDirection: dto.eyelineDirection || 'CAMERA_DIRECT',
        emotionDirection: dto.emotionDirection?.trim(),
        refinedPrompt: dto.refinedPrompt.trim(),
        spokenDialogue: dto.spokenDialogue?.trim(),
        locationId: dto.locationId ?? undefined,
        characterIds: dto.characterIds ?? undefined,
        propIds: dto.propIds ?? undefined,
        voiceProfileId: dto.voiceProfileId ?? undefined,
      },
      include: {
        takes: true,
      },
    });
  }

  async findShot(shotId: string, userId: string) {
    const shot = await this.prisma.shot.findUnique({
      where: { id: shotId },
      include: {
        scene: {
          include: {
            project: true,
            character: true,
            location: true,
          },
        },
        takes: {
          include: { mediaAsset: true, segments: true },
          orderBy: { takeNumber: 'asc' },
        },
      },
    });

    if (!shot) throw new NotFoundException(`Shot ${shotId} not found`);
    await this.projectsService.requireMembership(shot.scene.projectId, userId);
    return shot;
  }

  async updateShot(shotId: string, userId: string, dto: UpdateShotDto) {
    const shot = await this.findShot(shotId, userId);
    await this.projectsService.requireRole(shot.scene.projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    const updated = await this.prisma.shot.update({
      where: { id: shotId },
      data: {
        shotOrder: dto.shotOrder,
        segmentLabel: dto.segmentLabel?.trim(),
        durationSec: dto.durationSec,
        cameraMovement: dto.cameraMovement,
        cameraAngle: dto.cameraAngle,
        screenPosition: dto.screenPosition,
        eyelineDirection: dto.eyelineDirection,
        emotionDirection: dto.emotionDirection?.trim(),
        refinedPrompt: dto.refinedPrompt?.trim(),
        spokenDialogue: dto.spokenDialogue !== undefined ? dto.spokenDialogue.trim() : undefined,
        locationId: dto.locationId !== undefined ? dto.locationId : undefined,
        characterIds: dto.characterIds !== undefined ? dto.characterIds : undefined,
        propIds: dto.propIds !== undefined ? dto.propIds : undefined,
        voiceProfileId: dto.voiceProfileId !== undefined ? dto.voiceProfileId : undefined,
        compiledPrompt: dto.compiledPrompt !== undefined ? dto.compiledPrompt.trim() : undefined,
      },
    });

    if (dto.applyToScene) {
      await this.syncShotBindingsToScene(shotId, userId);
    }

    if (!dto.preserveRawPrompt) {
      const compiled = await this.compileShotPrompt(shotId, userId);
      await this.prisma.shot.update({
        where: { id: shotId },
        data: { compiledPrompt: compiled.compiledPrompt },
      });
      return {
        ...updated,
        compiledPrompt: compiled.compiledPrompt,
        boundEntities: compiled.boundEntities,
      };
    }

    return updated;
  }

  async syncShotBindingsToScene(shotId: string, userId: string) {
    const shot = await this.findShot(shotId, userId);
    await this.projectsService.requireRole(shot.scene.projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    const nextLocationId = shot.locationId ?? shot.scene.locationId ?? null;
    const nextCharacterIds = shot.characterIds ?? [];
    const primaryCharId = nextCharacterIds[0] ?? shot.scene.characterId ?? null;

    await this.prisma.$transaction(async (tx) => {
      await tx.scene.update({
        where: { id: shot.sceneId },
        data: {
          locationId: nextLocationId,
          characterId: primaryCharId,
        },
      });
      await tx.shot.updateMany({
        where: { sceneId: shot.sceneId },
        data: {
          locationId: nextLocationId,
          characterIds: nextCharacterIds,
        },
      });
    });

    const siblingShots = await this.prisma.shot.findMany({
      where: { sceneId: shot.sceneId },
      orderBy: { shotOrder: 'asc' },
    });

    for (const sibling of siblingShots) {
      const compiled = await this.compileShotPrompt(sibling.id, userId);
      await this.prisma.shot.update({
        where: { id: sibling.id },
        data: { compiledPrompt: compiled.compiledPrompt },
      });
    }

    return {
      sceneId: shot.sceneId,
      syncedShotsCount: siblingShots.length,
      locationId: nextLocationId,
      characterIds: nextCharacterIds,
    };
  }

  async deleteShot(shotId: string, userId: string) {
    const shot = await this.findShot(shotId, userId);
    await this.projectsService.requireRole(shot.scene.projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    await this.prisma.shot.delete({ where: { id: shotId } });
    return { message: `Shot ${shotId} deleted successfully` };
  }

  // -------------------------------------------------------------
  // STYLE-ADAPTIVE CONSISTENCY PROMPT COMPILER
  // -------------------------------------------------------------

  async compileShotPrompt(shotId: string, userId: string) {
    const shot = await this.findShot(shotId, userId);
    const scene = shot.scene;
    const project = scene.project;

    const medium: ProductionMedium =
      scene.productionMedium || project.productionMedium || ProductionMedium.PHOTOREALISTIC_CINEMA;

    const effectiveLocationId = shot.locationId || scene.locationId || null;
    const effectiveCharacterIds =
      shot.characterIds && shot.characterIds.length > 0
        ? shot.characterIds
        : scene.characterId
          ? [scene.characterId]
          : [];
    const effectivePropIds = shot.propIds || [];

    const [boundLocation, boundCharacters, boundProps, boundVoiceProfile] = await Promise.all([
      effectiveLocationId
        ? this.prisma.location.findUnique({ where: { id: effectiveLocationId } })
        : Promise.resolve(null),
      effectiveCharacterIds.length > 0
        ? this.prisma.character.findMany({ where: { id: { in: effectiveCharacterIds } } })
        : Promise.resolve([]),
      effectivePropIds.length > 0
        ? this.prisma.prop.findMany({ where: { id: { in: effectivePropIds } } })
        : Promise.resolve([]),
      shot.voiceProfileId
        ? this.prisma.voiceProfile.findUnique({ where: { id: shot.voiceProfileId } })
        : Promise.resolve(null),
    ]);

    let stylePrefix = '';
    let negativePrompt = '';

    switch (medium) {
      case ProductionMedium.PHOTOREALISTIC_CINEMA:
        stylePrefix =
          'Photorealistic live-action master cinema, Panavision C-Series anamorphic prime lenses, 35mm photochemical film grain, authentic skin pores and micro-textures, organic cinematic lighting, 8k resolution';
        negativePrompt =
          '3D render, CGI, cartoon, anime, airbrushed skin, plastic sheen, oversaturated digital glow, watermark, blurry';
        break;
      case ProductionMedium.ANIMATION_3D:
        stylePrefix =
          'High-end 3D animated feature film, Pixar and DreamWorks aesthetics, rich subsurface scattering, soft ambient bounce lighting, expressive sculptural proportions, Octane render 8k';
        negativePrompt =
          'Photorealistic human, live-action footage, 2D flat drawing, cel-shaded anime, noisy grain';
        break;
      case ProductionMedium.ANIME_2D:
        stylePrefix =
          'Top-tier 2D Japanese anime cel animation, crisp expressive ink linework, Makoto Shinkai atmospheric lighting and luminous clouds, hand-drawn aesthetic, bold vibrant color grading';
        negativePrompt =
          '3D CGI models, photorealistic skin, live action, western cartoon, noisy film grain';
        break;
      case ProductionMedium.CARTOON_2D:
        stylePrefix =
          'Classic 2D storybook cartoon animation, bold playful silhouettes, hand-painted gouache background textures, whimsical warm color palette';
        negativePrompt =
          'Photorealism, 3D render, dark gritty lighting, anime lines, harsh specular reflection';
        break;
      case ProductionMedium.STOP_MOTION_CLAY:
        stylePrefix =
          'Tactile physical stop-motion claymation, authentic plasticine finger indentations, miniature studio table lighting, macro depth of field, stepped 12fps craft';
        negativePrompt =
          'Smooth digital CGI, live action human, vector 2D, anime';
        break;
      case ProductionMedium.HYBRID_MIXED:
      default:
        stylePrefix =
          'Avant-garde cinematic mixed media, blending photographic depth with surreal illustrative texture passes';
        negativePrompt = 'Generic low-budget video';
        break;
    }

    // Layer 1: Framing & Optics
    const framingLayer = `Framing & Optics: ${shot.cameraAngle || 'MEDIUM'}, ${shot.cameraMovement}, Screen ${shot.screenPosition || 'CENTER'}, Eyeline ${shot.eyelineDirection || 'CAMERA_DIRECT'}, ${project.aspectRatio} format, ${stylePrefix}`;

    // Layer 2: Location & Atmosphere
    const locationLayer = boundLocation
      ? `Location & Atmosphere: "${boundLocation.name}" — ${stripAllMetadataTags(boundLocation.atmosphere)}, ${stripAllMetadataTags(boundLocation.promptTags)}`
      : '';

    // Layer 3: Cast & Wardrobe Consistency
    const castLayer =
      boundCharacters.length > 0
        ? `Cast & Wardrobe Consistency: ${boundCharacters
          .map(
            (c) =>
              `${c.name} (${c.role}): ${stripAllMetadataTags(c.promptTags)}${c.loraToken ? ` ${c.loraToken}` : ''}`,
          )
          .join('; ')}`
        : '';

    // Layer 4: Hero Props
    const propsLayer =
      boundProps.length > 0
        ? `Hero Props: ${boundProps.map((p) => `${p.name} (${stripAllMetadataTags(p.description)}, ${stripAllMetadataTags(p.promptTags)})`).join('; ')}`
        : '';

    // Layer 5: Performance & Dialogue
    const dialogueText = shot.spokenDialogue || scene.dialogue || '';
    const performanceParts = [
      shot.emotionDirection ? `Emotion: ${shot.emotionDirection}` : '',
      boundVoiceProfile ? `Voice Profile: ${boundVoiceProfile.name} (${stripAllMetadataTags(boundVoiceProfile.vocalTraits) || boundVoiceProfile.vocalStyle})` : '',
      dialogueText ? `Spoken Context: "${dialogueText.slice(0, 180)}"` : '',
    ].filter(Boolean);
    const performanceLayer =
      performanceParts.length > 0 ? `Performance & Dialogue: ${performanceParts.join(' | ')}` : '';

    const rawCompiledPrompt = [
      framingLayer,
      shot.refinedPrompt,
      locationLayer,
      castLayer,
      propsLayer,
      performanceLayer,
    ]
      .filter(Boolean)
      .join('\n');

    const projectCharacters = await this.prisma.character.findMany({
      where: { projects: { some: { id: project.id } } },
      select: { name: true, role: true, promptTags: true },
    });
    const sanitizerCast = projectCharacters.length > 0 ? projectCharacters : boundCharacters;
    const sanitization = sanitizeVisualPromptForSafety(rawCompiledPrompt, sanitizerCast);
    const compiledPrompt = sanitization.sanitizedPrompt;

    return {
      shotId: shot.id,
      productionMedium: medium,
      compiledPrompt,
      guidedPrompt: compiledPrompt,
      rawUserPrompt: shot.refinedPrompt || '',
      sanitizationDiff: sanitization.replacements,
      characterTokens: boundCharacters.map((c) => c.name),
      locationName: boundLocation?.name || null,
      propNames: boundProps.map((p) => p.name),
      voiceProfileName: boundVoiceProfile?.name || null,
      boundEntities: {
        location: boundLocation,
        characters: boundCharacters,
        props: boundProps,
        voiceProfile: boundVoiceProfile,
      },
      negativePrompt,
      spatialBlocking: {
        cameraAngle: shot.cameraAngle,
        cameraMovement: shot.cameraMovement,
        screenPosition: shot.screenPosition,
        eyelineDirection: shot.eyelineDirection,
        emotionDirection: shot.emotionDirection,
      },
      characterReferences: boundCharacters[0]
        ? {
          front: boundCharacters[0].frontReferenceUrl,
          side: boundCharacters[0].sideReferenceUrl,
          back: boundCharacters[0].backReferenceUrl,
        }
        : null,
      locationAcoustics: boundLocation?.acousticProfile ?? null,
    };
  }

  // -------------------------------------------------------------
  // MULTI-TAKE A/B COMPARISON & ACTIVATION
  // -------------------------------------------------------------

  async activateTake(shotId: string, takeId: string, userId: string) {
    const shot = await this.findShot(shotId, userId);
    await this.projectsService.requireRole(shot.scene.projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    const targetTake = await this.prisma.shotTake.findUnique({
      where: { id: takeId },
      include: { mediaAsset: true },
    });

    if (!targetTake || targetTake.shotId !== shotId) {
      throw new NotFoundException(`Take ${takeId} not found on shot ${shotId}`);
    }

    // Deactivate competing takes of the same stem category on this shot
    await this.prisma.shotTake.updateMany({
      where: { shotId, stemCategory: targetTake.stemCategory },
      data: { isActive: false },
    });

    // Activate selected take
    const activated = await this.prisma.shotTake.update({
      where: { id: takeId },
      data: { isActive: true },
      include: { mediaAsset: true, segments: true },
    });

    // If visual asset, set as selectedAssetId on shot
    if (
      targetTake.stemCategory === StemCategory.VIDEO ||
      targetTake.stemCategory === StemCategory.IMAGE
    ) {
      await this.prisma.shot.update({
        where: { id: shotId },
        data: { selectedAssetId: targetTake.mediaAssetId },
      });
    }

    return activated;
  }

  // -------------------------------------------------------------
  // ALTERNATE CAMERA ANGLE GENERATOR (180-DEGREE RULE COVERAGE)
  // -------------------------------------------------------------

  async generateAlternateAngles(shotId: string, userId: string, dto: GenerateAnglesDto) {
    const baseShot = await this.findShot(shotId, userId);
    const sceneId = baseShot.sceneId;

    const existingShots = await this.prisma.shot.findMany({
      where: { sceneId },
      orderBy: { shotOrder: 'desc' },
      select: { shotOrder: true },
    });

    let currentOrder = (existingShots[0]?.shotOrder ?? 1) + 1;
    const generatedShots = [];

    for (const angle of dto.angles) {
      // Compute 180-degree axis positioning
      let screenPos = 'CENTER';
      let eyeline = 'CAMERA_DIRECT';

      if (angle === 'OVER_THE_SHOULDER') {
        screenPos = baseShot.screenPosition === 'LEFT' ? 'RIGHT' : 'LEFT';
        eyeline = screenPos === 'LEFT' ? 'SCREEN_RIGHT' : 'SCREEN_LEFT';
      } else if (angle === 'CLOSE_UP') {
        screenPos = baseShot.screenPosition || 'CENTER';
        eyeline = baseShot.eyelineDirection || 'CAMERA_DIRECT';
      } else if (angle === 'INSERT_DETAIL') {
        screenPos = 'CENTER';
        eyeline = 'CAMERA_DIRECT';
      }

      const newShot = await this.prisma.shot.create({
        data: {
          sceneId,
          shotOrder: currentOrder++,
          segmentLabel: `${baseShot.shotOrder}${String.fromCharCode(65 + generatedShots.length + 1)}: Alternate ${angle}`,
          durationSec: baseShot.durationSec,
          cameraMovement: angle === 'CLOSE_UP' ? 'Static Tight' : 'Subtle Handheld Drift',
          cameraAngle: angle,
          screenPosition: screenPos,
          eyelineDirection: eyeline,
          emotionDirection: baseShot.emotionDirection,
          refinedPrompt: `${baseShot.refinedPrompt} - Angle coverage: ${angle}`,
        },
      });

      generatedShots.push(newShot);
    }

    this.logger.log(`✓ Generated ${generatedShots.length} alternate angle shots for Shot ${shotId}`);
    return generatedShots;
  }

  // -------------------------------------------------------------
  // CONTINUOUS LONG-TAKE VIDEO CHAINING & SEGMENT RETRY
  // -------------------------------------------------------------

  async extendTake(shotId: string, takeId: string, userId: string, dto: ExtendTakeDto) {
    const shot = await this.findShot(shotId, userId);
    await this.projectsService.requireRole(shot.scene.projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    const take = await this.prisma.shotTake.findUnique({
      where: { id: takeId },
      include: { segments: { orderBy: { segmentIndex: 'asc' } } },
    });

    if (!take || take.shotId !== shotId) {
      throw new NotFoundException(`Take ${takeId} not found on shot ${shotId}`);
    }

    const nextSegmentIndex = take.segments.length;
    const lastSegment = take.segments[take.segments.length - 1];
    const continuationPrompt = dto.promptAddition
      ? `${shot.refinedPrompt}. ${dto.promptAddition}`
      : `${shot.refinedPrompt} - Continuing action smoothly from previous frame`;

    // Dispatch segment generation using previous lastFrame
    const videoResult = await this.aiRegistry.executeVideoGeneration(
      continuationPrompt,
      dto.durationSec,
      undefined,
      lastSegment?.lastFrameAssetId ?? undefined,
    );

    const segment = await this.prisma.shotSegment.create({
      data: {
        takeId,
        segmentIndex: nextSegmentIndex,
        durationSec: dto.durationSec,
        status: JobStatus.COMPLETED,
        prompt: continuationPrompt,
        costUSD: videoResult.costUSD,
      },
    });

    this.logger.log(`✓ Extended Take ${takeId} with segment ${nextSegmentIndex} (${dto.durationSec}s)`);
    return segment;
  }

  async retrySegment(
    shotId: string,
    takeId: string,
    segmentIndex: number,
    userId: string,
    dto: RetrySegmentDto,
  ) {
    const shot = await this.findShot(shotId, userId);
    await this.projectsService.requireRole(shot.scene.projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    const segment = await this.prisma.shotSegment.findUnique({
      where: {
        takeId_segmentIndex: {
          takeId,
          segmentIndex,
        },
      },
    });

    if (!segment) {
      throw new NotFoundException(`Segment ${segmentIndex} on take ${takeId} not found`);
    }

    const updatedPrompt = dto.refinedPrompt?.trim() || segment.prompt || shot.refinedPrompt;

    const videoResult = await this.aiRegistry.executeVideoGeneration(
      updatedPrompt,
      segment.durationSec,
    );

    const updated = await this.prisma.shotSegment.update({
      where: { id: segment.id },
      data: {
        prompt: updatedPrompt,
        status: JobStatus.COMPLETED,
        costUSD: Number((Number(segment.costUSD) + videoResult.costUSD).toFixed(4)),
      },
    });

    this.logger.log(`✓ Retried segment ${segmentIndex} on take ${takeId}`);
    return updated;
  }

  // -------------------------------------------------------------
  // AUTONOMOUS AI SHOWRUNNER (CONCEPT -> SCREENPLAY -> FULL BIBLE)
  // -------------------------------------------------------------

  async generateScreenplay(
    projectId: string,
    userId: string,
    dto: GenerateScreenplayDto,
  ) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    const project = await this.prisma.project.findUnique({ where: { id: projectId } });
    if (!project) {
      throw new NotFoundException(`Project ${projectId} not found`);
    }

    const targetScenes = dto.targetScenes ?? 3;
    const style = dto.visualStyle || project.productionMedium;
    const systemPrompt = [
      'You are an award-winning Hollywood Screenwriter and Showrunner.',
      `Write a cinema-grade screenplay for project "${project.title}" (${project.genre}, Aspect Ratio: ${project.aspectRatio}, Visual Style: ${style}).`,
      dto.tone ? `Tone: ${dto.tone}.` : '',
      `Output EXACTLY ${targetScenes} structured scenes in standard screenplay format:`,
      '- Scene headings: INT./EXT. LOCATION - TIME (e.g., INT. OLD CAIRO WORKSHOP - NIGHT)',
      '- Vivid visual action lines describing characters, wardrobe, lighting, and hero props.',
      '- Natural, expressive English cinematic dialogue formatted with CHARACTER NAME on its own line above their dialogue.',
      '- Even if the input concept is in Arabic or another language, write the screenplay output in crisp cinematic English.',
      '- Return ONLY the formatted screenplay text without markdown fences or commentary.',
    ]
      .filter(Boolean)
      .join('\n');

    const llmRes = await this.aiRegistry.executeTextGeneration(
      userId,
      systemPrompt,
      `Project Concept:\n${dto.concept.trim()}`,
      { expectJson: false },
    );

    const screenplay = llmRes.text.trim();
    const existingProfile =
      project.masteringProfile && typeof project.masteringProfile === 'object'
        ? (project.masteringProfile as Record<string, any>)
        : {};

    await this.prisma.project.update({
      where: { id: projectId },
      data: {
        logline: project.logline || dto.concept.trim().slice(0, 280),
        masteringProfile: {
          ...existingProfile,
          latestScreenplay: screenplay,
          latestScreenplayGeneratedAt: new Date().toISOString(),
        } as Prisma.InputJsonValue,
      },
    });

    return {
      screenplay,
      providerUsed: llmRes.providerUsed,
      modelUsed: llmRes.modelUsed,
    };
  }

  async refineScreenplay(
    projectId: string,
    userId: string,
    dto: RefineScriptDto,
  ) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    const project = await this.prisma.project.findUnique({ where: { id: projectId } });
    if (!project) {
      throw new NotFoundException(`Project ${projectId} not found`);
    }

    const modeDirective =
      dto.refinementMode === 'DRAMATIC_DIALOGUE'
        ? 'Sharpen character subtext, emotional cadence, and spoken rhythm while keeping every scene heading and character name identical.'
        : dto.refinementMode === 'PACING_TIGHTEN'
          ? 'Tighten scene pacing, trim redundant exposition, and heighten dramatic momentum while keeping every scene heading and character name identical.'
          : 'Deepen visual cinematography, camera blocking cues, lighting mood, and tactile atmosphere while keeping every scene heading and character name identical.';

    const systemPrompt = [
      'You are an Academy Award-winning Script Doctor and Director of Photography.',
      `Refine the screenplay for "${project.title}" (${project.genre}, ${project.aspectRatio}).`,
      modeDirective,
      'Return ONLY the refined screenplay text without markdown fences or commentary.',
    ].join('\n');

    let refinedScreenplay = dto.screenplay.trim();
    let providerUsed = 'LOCAL_PASS';

    try {
      const llmRes = await this.aiRegistry.executeTextGeneration(
        userId,
        systemPrompt,
        dto.screenplay.trim(),
        { expectJson: false },
      );
      if (llmRes?.text?.trim()) {
        refinedScreenplay = llmRes.text.trim();
        providerUsed = llmRes.providerUsed || 'GEMINI';
      }
    } catch (err: unknown) {
      this.logger.warn(
        `LLM refinement unavailable (${err instanceof Error ? err.message : String(err)}); applying deterministic local pass.`,
      );
      refinedScreenplay = dto.screenplay
        .trim()
        .replace(/\n{3,}/g, '\n\n');
    }

    const existingProfile =
      project.masteringProfile && typeof project.masteringProfile === 'object'
        ? (project.masteringProfile as Record<string, any>)
        : {};

    await this.prisma.project.update({
      where: { id: projectId },
      data: {
        masteringProfile: {
          ...existingProfile,
          latestScreenplay: refinedScreenplay,
          latestRefinementMode: dto.refinementMode,
          latestScreenplayGeneratedAt: new Date().toISOString(),
        } as Prisma.InputJsonValue,
      },
    });

    return {
      refinedScreenplay,
      refinementMode: dto.refinementMode,
      providerUsed,
    };
  }

  /**
   * Single Source of Truth Speech Orchestration:
   * 1) Try ElevenLabs if active credential exists
   * 2) On missing ElevenLabs or 401/402/403/429/quota error, seamlessly fall back
   *    to Gemini Native TTS (active GEMINI credential or process.env.GEMINI_API_KEY)
   */
  async getTtsCatalog(projectId: string, userId: string) {
    await this.projectsService.requireMembership(projectId, userId);
    return {
      voices: GEMINI_VOICE_CATALOG,
      accents: TTS_ACCENT_PRESETS,
      emotions: TTS_EMOTION_PRESETS,
      pacing: TTS_PACING_PRESETS,
    };
  }

  async synthesizeDialogueAudioWithFallback(
    projectId: string,
    userId: string,
    text: string,
    voiceProfile?: any | null,
    shotId?: string,
    options?: GeminiTtsOptions,
  ): Promise<{
    mediaAsset: any;
    audioUrl: string;
    s3Key: string;
    durationSec: number;
    provider: 'ELEVENLABS' | 'GEMINI_TTS';
    voiceName: string;
    modelUsed: string;
    waveformBars: number[];
    estimatedWpm: number;
    accent: string;
    emotion: string;
    pacing: string;
  }> {
    const cleanInput = (text || '').trim();
    if (!cleanInput) {
      throw new BadRequestException('Dialogue text is required for TTS synthesis.');
    }

    const elevenCred = await this.credentialsService
      .findFirstActiveForProvider(userId, ProviderType.ELEVENLABS)
      .catch(() => null);

    if (
      elevenCred?.apiKey &&
      !elevenCred.apiKey.startsWith('mock_') &&
      !elevenCred.apiKey.startsWith('test_')
    ) {
      try {
        const voiceMappings = (voiceProfile?.providerVoiceMappings as Record<string, any>) || {};
        const elVoiceId = voiceMappings.elevenlabs || undefined;
        const elRes = await this.aiRegistry.executeAudioGeneration(
          cleanInput,
          StemCategory.DIALOGUE_TTS,
          4.0,
          elVoiceId,
          userId,
          ProviderType.ELEVENLABS,
          elevenCred.id,
        );
        const s3Bucket = process.env.S3_BUCKET || 'cinecraft-assets';
        const s3Key =
          (elRes.metadata?.s3Key as string) ||
          elRes.audioUrl.split(`/${s3Bucket}/`)[1] ||
          `generated/audio/${randomUUID()}.mp3`;

        const mediaAsset = await this.prisma.mediaAsset.create({
          data: {
            projectId,
            shotId: shotId || null,
            assetType: AssetType.AUDIO_VOICEOVER,
            assetSource: AssetSource.AI_GENERATED,
            origin: AssetOrigin.AI_GENERATED,
            stemCategory: StemCategory.DIALOGUE_TTS,
            s3Bucket,
            s3Key,
            publicUrl: elRes.audioUrl,
            mimeType: 'audio/mpeg',
            fileSizeBytes: BigInt(0),
            durationSec: elRes.durationSec || 4.0,
            metadata: {
              provider: 'ELEVENLABS',
              voiceName: voiceProfile?.name || elVoiceId || 'Rachel',
              modelUsed: 'eleven_multilingual_v2',
            } as Prisma.InputJsonValue,
          },
        });

        if (shotId) {
          await this.attachAudioAssetToShot(shotId, mediaAsset.id, elRes.durationSec || 4.0, {
            provider: 'ELEVENLABS',
            voiceName: voiceProfile?.name || 'Rachel',
            dialogue: cleanInput,
          });
        }

        return {
          mediaAsset,
          audioUrl: elRes.audioUrl,
          s3Key,
          durationSec: elRes.durationSec || 4.0,
          provider: 'ELEVENLABS',
          voiceName: voiceProfile?.name || elVoiceId || 'Rachel',
          modelUsed: 'eleven_multilingual_v2',
          waveformBars: Array.from({ length: 28 }, (_, idx) => 25 + ((idx * 17) % 65)),
          estimatedWpm: Math.round((cleanInput.split(/\s+/).length / (elRes.durationSec || 4.0)) * 60),
          accent: options?.accent || 'AMERICAN_NOIR',
          emotion: options?.emotion || 'CALM_CONTROLLED',
          pacing: options?.pacing || 'NATURAL_CINEMA',
        };
      } catch (elErr: unknown) {
        this.logger.warn(
          `ElevenLabs TTS failed (${elErr instanceof Error ? elErr.message : String(elErr)}); falling back to Gemini Native TTS.`,
        );
      }
    }

    const geminiCred = await this.credentialsService
      .findFirstActiveForProvider(userId, ProviderType.GEMINI)
      .catch(() => null);
    const geminiKey = geminiCred?.apiKey || process.env.GEMINI_API_KEY || '';
    if (!geminiKey || geminiKey.startsWith('mock_') || geminiKey.startsWith('test_')) {
      throw new BadRequestException(
        'No active Gemini or ElevenLabs API key available for dialogue TTS synthesis.',
      );
    }

    const ttsRes = await synthesizeWithGeminiTts(geminiKey, cleanInput, voiceProfile, options);
    const s3Key = `projects/${projectId}/audio/gemini_tts_${Date.now()}_${randomUUID().slice(0, 8)}.wav`;
    const upload = await this.storage.uploadBuffer(s3Key, ttsRes.audioBuffer, 'audio/wav');

    const mediaAsset = await this.prisma.mediaAsset.create({
      data: {
        projectId,
        shotId: shotId || null,
        assetType: AssetType.AUDIO_VOICEOVER,
        assetSource: AssetSource.AI_GENERATED,
        origin: AssetOrigin.AI_GENERATED,
        stemCategory: StemCategory.DIALOGUE_TTS,
        s3Bucket: this.storage.getBucketName(),
        s3Key: upload.s3Key,
        publicUrl: upload.publicUrl,
        mimeType: 'audio/wav',
        fileSizeBytes: BigInt(ttsRes.audioBuffer.length),
        durationSec: ttsRes.durationSec,
        metadata: {
          provider: 'GEMINI_TTS',
          voiceName: ttsRes.voiceName,
          modelUsed: ttsRes.modelUsed,
          sampleRateHz: 24000,
          accent: ttsRes.accent,
          emotion: ttsRes.emotion,
          pacing: ttsRes.pacing,
          waveformBars: ttsRes.waveformBars,
          estimatedWpm: ttsRes.estimatedWpm,
        } as Prisma.InputJsonValue,
      },
    });

    if (shotId) {
      await this.attachAudioAssetToShot(shotId, mediaAsset.id, ttsRes.durationSec, {
        provider: 'GEMINI_TTS',
        voiceName: ttsRes.voiceName,
        modelUsed: ttsRes.modelUsed,
        accent: ttsRes.accent,
        emotion: ttsRes.emotion,
        pacing: ttsRes.pacing,
        dialogue: cleanInput,
      });
    }

    return {
      mediaAsset,
      audioUrl: upload.publicUrl,
      s3Key: upload.s3Key,
      durationSec: ttsRes.durationSec,
      provider: 'GEMINI_TTS',
      voiceName: ttsRes.voiceName,
      modelUsed: ttsRes.modelUsed,
      waveformBars: ttsRes.waveformBars,
      estimatedWpm: ttsRes.estimatedWpm,
      accent: ttsRes.accent,
      emotion: ttsRes.emotion,
      pacing: ttsRes.pacing,
    };
  }

  private async attachAudioAssetToShot(
    shotId: string,
    mediaAssetId: string,
    audioDurationSec: number,
    params: Record<string, any>,
  ) {
    const shot = await this.prisma.shot.findUnique({
      where: { id: shotId },
      include: { takes: true },
    });
    if (!shot) return;

    await this.prisma.shotTake.updateMany({
      where: { shotId, stemCategory: StemCategory.DIALOGUE_TTS },
      data: { isActive: false },
    });

    const maxTake = shot.takes.reduce((m, t) => Math.max(m, t.takeNumber), 0);
    await this.prisma.shotTake.create({
      data: {
        shotId,
        takeNumber: maxTake + 1,
        label: `Dialogue TTS (${params.provider === 'GEMINI_TTS' ? `Gemini • ${params.voiceName}` : 'ElevenLabs'})`,
        stemCategory: StemCategory.DIALOGUE_TTS,
        mediaAssetId,
        isActive: true,
        generationParams: params as Prisma.InputJsonValue,
      },
    });

    if (audioDurationSec > (shot.durationSec || 0)) {
      await this.prisma.shot.update({
        where: { id: shotId },
        data: { durationSec: Number(audioDurationSec.toFixed(2)) },
      });
    }
  }

  async generateShotTts(
    projectId: string,
    shotId: string,
    userId: string,
    dto?: SynthesizeTtsDto,
  ) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);
    const shot = await this.findShot(shotId, userId);
    if (shot.scene.projectId !== projectId) {
      throw new BadRequestException('Shot does not belong to specified project');
    }

    const dialogueText = (dto?.text || shot.spokenDialogue || shot.scene.dialogue || '').trim();
    const [allVoices, allChars] = await Promise.all([
      this.prisma.voiceProfile.findMany({ where: { userId } }),
      this.prisma.character.findMany({ where: { projects: { some: { id: projectId } } } }),
    ]);
    const voiceProfile = resolveVoiceProfileForShot(shot, allVoices, allChars);

    const result = await this.synthesizeDialogueAudioWithFallback(
      projectId,
      userId,
      dialogueText,
      voiceProfile,
      shot.id,
      {
        voiceName: dto?.voiceName,
        accent: dto?.accent,
        customAccent: dto?.customAccent,
        emotion: dto?.emotion,
        pacing: dto?.pacing,
        subtextNote: dto?.subtextNote,
      },
    );

    return {
      shotId: shot.id,
      audioUrl: result.audioUrl,
      durationSec: result.durationSec,
      provider: result.provider,
      voiceName: result.voiceName,
      modelUsed: result.modelUsed,
      waveformBars: result.waveformBars,
      estimatedWpm: result.estimatedWpm,
      accent: result.accent,
      emotion: result.emotion,
      pacing: result.pacing,
      mediaAssetId: result.mediaAsset.id,
    };
  }

  async generateVoiceAudition(
    projectId: string,
    voiceId: string,
    userId: string,
    dto?: AuditionVoiceDto,
  ) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);
    const voiceProfile = await this.prisma.voiceProfile.findUnique({
      where: { id: voiceId },
    });
    if (!voiceProfile) {
      throw new NotFoundException(`VoiceProfile ${voiceId} not found`);
    }

    const decoded = decodeCastingMetadata(voiceProfile.vocalTraits);
    const defaultLine =
      (dto?.accent || decoded.metadata.accent) === 'EGYPTIAN_ARABIC'
        ? 'كل ظل في القاهرة فاكر الاسم ده، والساعة النحاس لسه بتعد لورا.'
        : 'Every shadow in this city remembers a name, and the brass clock is still counting backwards.';
    const auditionLine = (dto?.sampleText || dto?.text || '').trim() || defaultLine;

    const result = await this.synthesizeDialogueAudioWithFallback(
      projectId,
      userId,
      auditionLine,
      voiceProfile,
      undefined,
      {
        voiceName: dto?.voiceName,
        accent: dto?.accent,
        customAccent: dto?.customAccent,
        emotion: dto?.emotion,
        pacing: dto?.pacing,
        subtextNote: dto?.subtextNote,
      },
    );

    const take: AuditionTakeMetadata = {
      id: result.mediaAsset.id,
      s3Key: result.s3Key,
      audioUrl: result.audioUrl,
      voiceName: result.voiceName,
      accent: result.accent,
      emotion: result.emotion,
      pacing: result.pacing,
      durationSec: result.durationSec,
      waveformBars: result.waveformBars,
      estimatedWpm: result.estimatedWpm,
      createdAt: new Date().toISOString(),
    };

    const nextHistory = [take, ...(decoded.metadata.auditionHistory || [])].slice(0, 5);
    const shouldLock = dto?.lockAsDefault !== false;
    const nextMeta = {
      preferredVoiceName: shouldLock ? result.voiceName : decoded.metadata.preferredVoiceName || result.voiceName,
      accent: shouldLock ? result.accent : decoded.metadata.accent || result.accent,
      customAccent: shouldLock ? dto?.customAccent ?? decoded.metadata.customAccent : decoded.metadata.customAccent,
      emotion: shouldLock ? result.emotion : decoded.metadata.emotion || result.emotion,
      pacing: shouldLock ? result.pacing : decoded.metadata.pacing || result.pacing,
      subtextNote: shouldLock ? dto?.subtextNote ?? decoded.metadata.subtextNote : decoded.metadata.subtextNote,
      auditionHistory: nextHistory,
    };

    const encodedVocalTraits = encodeCastingMetadata(decoded.cleanVocalTraits, nextMeta);
    const existingMappings =
      voiceProfile.providerVoiceMappings && typeof voiceProfile.providerVoiceMappings === 'object'
        ? (voiceProfile.providerVoiceMappings as Record<string, any>)
        : {};

    const updated = await this.prisma.voiceProfile.update({
      where: { id: voiceId },
      data: {
        vocalTraits: encodedVocalTraits,
        cloneSampleAssetId: result.mediaAsset.id,
        providerVoiceMappings: {
          ...existingMappings,
          sampleAudioUrl: result.audioUrl,
          geminiVoiceName: result.voiceName,
          ttsProvider: result.provider,
          ttsModel: result.modelUsed,
        } as Prisma.InputJsonValue,
      },
    });

    const decorated = decorateVoiceProfileWithCasting(updated, (k) => this.storage.getPublicUrl(k));
    return {
      voiceId,
      referenceAudioUrl: result.audioUrl,
      audioUrl: result.audioUrl,
      providerUsed: result.provider,
      provider: result.provider,
      voiceName: result.voiceName,
      modelUsed: result.modelUsed,
      accent: result.accent,
      emotion: result.emotion,
      pacing: result.pacing,
      durationSec: result.durationSec,
      waveformBars: result.waveformBars,
      estimatedWpm: result.estimatedWpm,
      auditionHistory: decorated.auditionHistory,
      castingConfig: decorated.castingConfig,
      mediaAssetId: result.mediaAsset.id,
    };
  }

  async deleteVoiceAuditionTake(
    projectId: string,
    voiceId: string,
    takeId: string,
    userId: string,
  ) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);
    const voiceProfile = await this.prisma.voiceProfile.findUnique({ where: { id: voiceId } });
    if (!voiceProfile) throw new NotFoundException(`VoiceProfile ${voiceId} not found`);

    const decoded = decodeCastingMetadata(voiceProfile.vocalTraits);
    const filteredHistory = (decoded.metadata.auditionHistory || []).filter((t) => t.id !== takeId);
    const encoded = encodeCastingMetadata(decoded.cleanVocalTraits, {
      ...decoded.metadata,
      auditionHistory: filteredHistory,
    });

    const updated = await this.prisma.voiceProfile.update({
      where: { id: voiceId },
      data: { vocalTraits: encoded },
    });
    return decorateVoiceProfileWithCasting(updated, (k) => this.storage.getPublicUrl(k));
  }

  async syncCharacterShots(projectId: string, voiceId: string, userId: string) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    if (this.inFlightVoiceSyncs.has(voiceId)) {
      throw new ConflictException(`Shot voice sync is already in progress for VoiceProfile ${voiceId}`);
    }

    const voiceProfile = await this.prisma.voiceProfile.findUnique({ where: { id: voiceId } });
    if (!voiceProfile) throw new NotFoundException(`VoiceProfile ${voiceId} not found`);

    this.inFlightVoiceSyncs.add(voiceId);
    try {
      const [characters, shots] = await Promise.all([
        this.prisma.character.findMany({ where: { projects: { some: { id: projectId } } } }),
        this.prisma.shot.findMany({
          where: { scene: { projectId } },
          orderBy: [{ scene: { sceneNumber: 'asc' } }, { shotOrder: 'asc' }],
          include: { scene: true },
        }),
      ]);

      const matchingShots = shots.filter(
        (s) =>
          Boolean(s.spokenDialogue?.trim()) &&
          resolveVoiceProfileForShot(s, [voiceProfile], characters)?.id === voiceId,
      );

      let syncedCount = 0;
      const warnings: string[] = [];
      const decodedMeta = decodeCastingMetadata(voiceProfile.vocalTraits).metadata;

      for (const shot of matchingShots) {
        if (syncedCount > 0) {
          await new Promise((r) => setTimeout(r, 1200));
        }
        try {
          const prevDur = shot.durationSec || 4.0;
          const res = await this.synthesizeDialogueAudioWithFallback(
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
          );
          const nextDur = Number(Math.max(prevDur, res.durationSec + 0.35).toFixed(2));
          if (nextDur > prevDur) {
            await this.prisma.shot.update({
              where: { id: shot.id },
              data: { durationSec: nextDur },
            });
            await this.rippleShiftTimelineAfterShot(projectId, shot.id, nextDur - prevDur, nextDur);
          }
          syncedCount++;
        } catch (err: unknown) {
          warnings.push(`${shot.segmentLabel}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      return {
        voiceId,
        matchedShots: matchingShots.length,
        syncedShots: syncedCount,
        warnings,
      };
    } finally {
      this.inFlightVoiceSyncs.delete(voiceId);
    }
  }

  private async rippleShiftTimelineAfterShot(
    projectId: string,
    shotId: string,
    deltaSec: number,
    newMinDurationSec?: number,
  ) {
    if (deltaSec <= 0.05) return;
    if (this.timelineService && typeof newMinDurationSec === 'number') {
      await this.timelineService.rippleExtendShotClips(projectId, shotId, newMinDurationSec);
      return;
    }
    const shotClip = await this.prisma.timelineClip.findFirst({
      where: {
        track: { projectId },
        mediaAsset: { shotId },
      },
      orderBy: { startTimelineSec: 'asc' },
    });
    if (!shotClip) return;

    const oldEnd = shotClip.endTimelineSec;
    await this.prisma.timelineClip.update({
      where: { id: shotClip.id },
      data: { endTimelineSec: Number((oldEnd + deltaSec).toFixed(3)) },
    });

    await this.prisma.timelineClip.updateMany({
      where: {
        track: { projectId },
        id: { not: shotClip.id },
        startTimelineSec: { gte: oldEnd - 0.01 },
      },
      data: {
        startTimelineSec: { increment: deltaSec },
        endTimelineSec: { increment: deltaSec },
      },
    });
  }

  async extractBibleBreakdown(
    projectId: string,
    userId: string,
    dto: ExtractBibleBreakdownDto,
  ) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    const screenplay = (dto.screenplay || dto.rawScriptText || '').trim();
    if (!screenplay) {
      throw new BadRequestException('Screenplay text is required for Production Bible extraction.');
    }

    const project = await this.prisma.project.findUnique({ where: { id: projectId } });
    if (!project) {
      throw new NotFoundException(`Project ${projectId} not found`);
    }

    const systemPrompt = [
      'You are an elite Film Showrunner, Production Designer, and Storyboard Director.',
      `Analyze the screenplay for "${project.title}" (Aspect Ratio: ${project.aspectRatio}, Visual Style: ${project.productionMedium}) and return strictly valid JSON matching this schema:`,
      `{`,
      `  "characters": [{ "name": "string", "role": "string", "visualConsistencyTags": "string (rich visual prompt with wardrobe, age, lighting, ${project.productionMedium} style)", "wardrobe": "string", "ageRange": "string" }],`,
      `  "locations": [{ "name": "string", "environmentType": "INT|EXT", "timeOfDay": "DAY|NIGHT", "lighting": "string", "atmosphere": "string", "visualPromptDescription": "string (rich architectural & lighting prompt)" }],`,
      `  "props": [{ "name": "string", "category": "string", "visualPromptDescription": "string" }],`,
      `  "voiceProfiles": [{ "characterName": "string", "category": "HUMAN|ANIMAL|CREATURE", "ageGroup": "CHILD|TEEN|YOUNG_ADULT|MIDDLE_AGED|ELDERLY", "vocalTraitsAndDelivery": "string" }],`,
      `  "scenes": [{ "sceneNumber": 1, "heading": "INT./EXT. ...", "locationName": "string", "summary": "string", "shots": [{ "shotCode": "1A", "shotType": "WIDE_ESTABLISHING|MEDIUM|CLOSE_UP|OVER_THE_SHOULDER|INSERT_DETAIL", "cameraMovement": "string", "eyeline": "SCREEN_LEFT|SCREEN_RIGHT|CAMERA_DIRECT", "durationSec": 6, "visualAction": "string", "characterNames": ["string"], "propNames": ["string"], "speakerCharacterName": "string", "spokenDialogue": "string", "emotionDirection": "string" }] }]`,
      `}`,
      'Every shot MUST reference exact characterNames, locationName, and propNames present in the top-level arrays.',
    ].join('\n');

    const llmRes = await this.aiRegistry.executeTextGeneration(
      userId,
      systemPrompt,
      `Screenplay:\n${screenplay}`,
      {
        expectJson: true,
        provider: dto.provider,
        credentialId: dto.credentialId,
      },
    );

    const parsed = llmRes.json || {};
    const norm = (v?: string | null) => (v || '').trim().toLowerCase();

    const [existingChars, existingLocs, existingProps, existingVoices] = await Promise.all([
      this.prisma.character.findMany({ where: { userId } }),
      this.prisma.location.findMany({ where: { userId } }),
      this.prisma.prop.findMany({ where: { userId } }),
      this.prisma.voiceProfile.findMany({ where: { userId } }),
    ]);

    const charMap = new Map<string, string>();
    const locMap = new Map<string, string>();
    const propMap = new Map<string, string>();
    const voiceMap = new Map<string, string>();

    for (const c of existingChars) charMap.set(norm(c.name), c.id);
    for (const l of existingLocs) locMap.set(norm(l.name), l.id);
    for (const p of existingProps) propMap.set(norm(p.name), p.id);
    for (const v of existingVoices) voiceMap.set(norm(v.name), v.id);

    // 1. Upsert Voice Profiles (preserving existing providerVoiceMappings & cloneSampleAssetId)
    let voiceCount = 0;
    for (const vp of Array.isArray(parsed.voiceProfiles) ? parsed.voiceProfiles : []) {
      const name = (vp.characterName || vp.name || '').trim();
      if (!name) continue;
      const key = norm(name);
      const cat = Object.values(VoiceCategory).includes(vp.category)
        ? (vp.category as VoiceCategory)
        : VoiceCategory.HUMAN;
      const age = Object.values(VoiceAgeGroup).includes(vp.ageGroup)
        ? (vp.ageGroup as VoiceAgeGroup)
        : VoiceAgeGroup.YOUNG_ADULT;
      const traits = (vp.vocalTraitsAndDelivery || 'Naturalistic cinematic delivery').trim();

      const existingId = voiceMap.get(key);
      if (existingId) {
        await this.prisma.voiceProfile.update({
          where: { id: existingId },
          data: { category: cat, ageGroup: age, vocalTraits: traits },
        });
      } else {
        const created = await this.prisma.voiceProfile.create({
          data: {
            userId,
            name,
            category: cat,
            ageGroup: age,
            vocalStyle: VocalStyle.NATURALISTIC_REALISM,
            vocalTraits: traits,
          },
        });
        voiceMap.set(key, created.id);
      }
      voiceCount++;
    }

    // 2. Upsert Characters (preserving existing frontReferenceUrl/sideReferenceUrl/backReferenceUrl)
    let charCount = 0;
    for (const ch of Array.isArray(parsed.characters) ? parsed.characters : []) {
      const name = (ch.name || '').trim();
      if (!name) continue;
      const key = norm(name);
      const tags = [ch.visualConsistencyTags, ch.wardrobe, ch.ageRange].filter(Boolean).join(', ');
      const linkedVoiceId = voiceMap.get(key);
      const inferredMedium = project.productionMedium;
      const inferredOrigin = /[\u0600-\u06FF]|youssef|nadia|cairo|el-?masry|egypt/i.test(`${name} ${tags}`)
        ? 'Egyptian (Cairo)'
        : undefined;
      const inferredAge = ch.ageRange || (/elder|old|60|archivist|veteran/i.test(`${tags} ${ch.role}`) ? 'Middle-Aged (40-55)' : 'Mid-30s (30-39)');
      const inferredGender = /\b(she|her|woman|female|mother|sister|nadia|elena|layla|maya)\b/i.test(`${name} ${tags} ${ch.role}`)
        ? 'Female'
        : 'Male';
      const encodedTags = encodeVisualIdentityMeta(tags || name, {
        origin: inferredOrigin,
        ageGroup: inferredAge,
        gender: inferredGender,
        medium: inferredMedium,
        seed: computeEntityVisualSeed(projectId, name),
      });

      const existingId = charMap.get(key);
      if (existingId) {
        await this.prisma.character.update({
          where: { id: existingId },
          data: {
            role: (ch.role || 'Cast Member').trim(),
            promptTags: encodedTags,
            visualStyle: project.productionMedium,
            ...(linkedVoiceId ? { defaultVoiceProfileId: linkedVoiceId } : {}),
            projects: { connect: { id: projectId } },
          },
        });
      } else {
        const created = await this.prisma.character.create({
          data: {
            userId,
            name,
            role: (ch.role || 'Cast Member').trim(),
            promptTags: encodedTags,
            visualStyle: project.productionMedium,
            defaultVoiceProfileId: linkedVoiceId ?? null,
            projects: { connect: { id: projectId } },
          },
        });
        charMap.set(key, created.id);
      }
      charCount++;
    }

    // 3. Upsert Locations (preserving existing dayVariantUrl/nightVariantUrl)
    let locCount = 0;
    for (const loc of Array.isArray(parsed.locations) ? parsed.locations : []) {
      const name = (loc.name || '').trim();
      if (!name) continue;
      const key = norm(name);
      const atmosphere = [loc.environmentType, loc.timeOfDay, loc.lighting, loc.atmosphere]
        .filter(Boolean)
        .join(' — ');
      const promptTags = (loc.visualPromptDescription || atmosphere || name).trim();

      const existingId = locMap.get(key);
      if (existingId) {
        await this.prisma.location.update({
          where: { id: existingId },
          data: {
            atmosphere: atmosphere || name,
            promptTags,
            visualStyle: project.productionMedium,
            projects: { connect: { id: projectId } },
          },
        });
      } else {
        const created = await this.prisma.location.create({
          data: {
            userId,
            name,
            atmosphere: atmosphere || name,
            promptTags,
            visualStyle: project.productionMedium,
            projects: { connect: { id: projectId } },
          },
        });
        locMap.set(key, created.id);
      }
      locCount++;
    }

    // 4. Upsert Props (preserving existing referenceUrl)
    let propCount = 0;
    for (const pr of Array.isArray(parsed.props) ? parsed.props : []) {
      const name = (pr.name || '').trim();
      if (!name) continue;
      const key = norm(name);
      const desc = (pr.visualPromptDescription || pr.category || name).trim();

      const existingId = propMap.get(key);
      if (existingId) {
        await this.prisma.prop.update({
          where: { id: existingId },
          data: {
            description: desc,
            promptTags: desc,
            projects: { connect: { id: projectId } },
          },
        });
      } else {
        const created = await this.prisma.prop.create({
          data: {
            userId,
            name,
            description: desc,
            promptTags: desc,
            projects: { connect: { id: projectId } },
          },
        });
        propMap.set(key, created.id);
      }
      propCount++;
    }

    // 5. Replace or append Scenes & Pre-Bound Shots
    if (dto.replaceExisting !== false) {
      await this.prisma.scene.deleteMany({ where: { projectId } });
    }
    const baseSceneOrder = dto.replaceExisting === false ? await this.prisma.scene.count({ where: { projectId } }) : 0;

    let sceneCount = 0;
    let shotCount = 0;
    const rawScenes = Array.isArray(parsed.scenes) ? parsed.scenes : [];

    for (let sIdx = 0; sIdx < rawScenes.length; sIdx++) {
      const s = rawScenes[sIdx];
      const sceneLocationId = locMap.get(norm(s.locationName)) ?? null;
      const rawShots = Array.isArray(s.shots) ? s.shots : [];
      const firstShotCharId =
        rawShots[0]?.characterNames?.[0] ? charMap.get(norm(rawShots[0].characterNames[0])) ?? null : null;
      const combinedDialogue = rawShots
        .map((sh: any) => (sh.spokenDialogue ? `${sh.speakerCharacterName || 'CHARACTER'}: ${sh.spokenDialogue}` : ''))
        .filter(Boolean)
        .join('\n');

      const createdScene = await this.prisma.scene.create({
        data: {
          projectId,
          sceneNumber: baseSceneOrder + (Number(s.sceneNumber) || sIdx + 1),
          heading: (s.heading || `SCENE ${baseSceneOrder + sIdx + 1}`).trim(),
          visualDescription: (s.summary || s.visualDescription || '').trim(),
          dialogue: combinedDialogue || '',
          targetDurationSec: Math.max(
            6,
            rawShots.reduce((sum: number, sh: any) => sum + (Number(sh.durationSec) || 6), 0),
          ),
          productionMedium: project.productionMedium,
          locationId: sceneLocationId,
          characterId: firstShotCharId,
        },
      });
      sceneCount++;

      for (let shIdx = 0; shIdx < rawShots.length; shIdx++) {
        const sh = rawShots[shIdx];
        const boundCharIds = (Array.isArray(sh.characterNames) ? sh.characterNames : [])
          .map((n: string) => charMap.get(norm(n)))
          .filter((id: string | undefined): id is string => Boolean(id));
        const boundPropIds = (Array.isArray(sh.propNames) ? sh.propNames : [])
          .map((n: string) => propMap.get(norm(n)))
          .filter((id: string | undefined): id is string => Boolean(id));
        const boundVoiceId = sh.speakerCharacterName
          ? voiceMap.get(norm(sh.speakerCharacterName)) ?? null
          : null;

        const createdShot = await this.prisma.shot.create({
          data: {
            sceneId: createdScene.id,
            shotOrder: shIdx + 1,
            segmentLabel: (sh.shotCode ? `${sh.shotCode}: ${sh.shotType || 'Shot'}` : `${createdScene.sceneNumber}${String.fromCharCode(65 + shIdx)}: Shot`).trim(),
            durationSec: Number(sh.durationSec) || 6.0,
            cameraMovement: (sh.cameraMovement || 'Slow Dolly In').trim(),
            cameraAngle: (sh.shotType || 'MEDIUM').trim(),
            screenPosition: 'CENTER',
            eyelineDirection: (sh.eyeline || 'CAMERA_DIRECT').trim(),
            emotionDirection: sh.emotionDirection?.trim() || null,
            refinedPrompt: (sh.visualAction || s.summary || createdScene.heading).trim(),
            spokenDialogue: sh.spokenDialogue?.trim() || null,
            locationId: sceneLocationId,
            characterIds: boundCharIds,
            propIds: boundPropIds,
            voiceProfileId: boundVoiceId,
          },
        });

        const compiled = await this.compileShotPrompt(createdShot.id, userId);
        await this.prisma.shot.update({
          where: { id: createdShot.id },
          data: { compiledPrompt: compiled.compiledPrompt },
        });
        shotCount++;
      }
    }

    const fullScenes = await this.findScenes(projectId, userId);
    return {
      counts: {
        characters: charCount,
        locations: locCount,
        props: propCount,
        voiceProfiles: voiceCount,
        scenes: sceneCount,
        shots: shotCount,
      },
      scenesCreated: sceneCount,
      charactersDetected: (Array.isArray(parsed.characters) ? parsed.characters : [])
        .map((c: any) => c.name)
        .filter(Boolean) as string[],
      locationsDetected: (Array.isArray(parsed.locations) ? parsed.locations : [])
        .map((l: any) => l.name)
        .filter(Boolean) as string[],
      scenes: fullScenes,
    };
  }

  // -------------------------------------------------------------
  // SCRIPT BREAKDOWN & SHOT TAKES LIST
  // -------------------------------------------------------------

  async scriptBreakdown(
    projectId: string,
    userId: string,
    dto: ExtractBibleBreakdownDto | ScriptBreakdownDto,
  ) {
    return this.extractBibleBreakdown(projectId, userId, dto);
  }

  private async _legacyScriptBreakdownUnused(projectId: string, userId: string, dto: ScriptBreakdownDto) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: {
        characters: true,
        locations: true,
      },
    });

    if (!project) {
      throw new NotFoundException(`Project ${projectId} not found`);
    }

    const breakdown = await this.aiRegistry.executeScriptBreakdown(
      dto.rawScriptText,
      project.productionMedium,
      project.characters.map((c) => c.name),
      project.locations.map((l) => l.name),
      userId,
      dto.provider,
      dto.credentialId,
    );

    const existingCount = await this.prisma.scene.count({ where: { projectId } });
    const charactersDetected = new Set<string>();
    const locationsDetected = new Set<string>();

    // Detect character mentions in script
    const charMatches = dto.rawScriptText.match(/\b([A-Z]{2,15})\b(?:\s*\([^)]*\))?/g);
    if (charMatches) {
      charMatches.forEach((m) => {
        const clean = m.split('(')[0].trim();
        if (clean && !['EXT', 'INT', 'NIGHT', 'DAY', 'CONTINUOUS', 'FADE', 'CUT', 'SCENE', 'SHOT'].includes(clean)) {
          charactersDetected.add(clean);
        }
      });
    }

    // Detect location mentions in script
    const locMatches = dto.rawScriptText.match(/(?:EXT\.|INT\.)\s+([A-Z0-9\s-]+?)(?:\s+-\s+|$)/g);
    if (locMatches) {
      locMatches.forEach((l) => {
        const clean = l.replace(/(?:EXT\.|INT\.)\s+/, '').replace(/\s+-\s+.*$/, '').trim();
        if (clean) locationsDetected.add(clean);
      });
    }

    for (let i = 0; i < breakdown.scenes.length; i++) {
      const s = breakdown.scenes[i];
      const matchedChar = project.characters.find(
        (c) =>
          s.visualDescription.toLowerCase().includes(c.name.toLowerCase()) ||
          s.dialogue?.toLowerCase().includes(c.name.toLowerCase()),
      );
      const matchedLoc = project.locations.find(
        (l) =>
          s.heading.toLowerCase().includes(l.name.toLowerCase()) ||
          s.visualDescription.toLowerCase().includes(l.name.toLowerCase()),
      );

      if (matchedChar) charactersDetected.add(matchedChar.name);
      if (matchedLoc) locationsDetected.add(matchedLoc.name);

      const createdScene = await this.prisma.scene.create({
        data: {
          projectId,
          sceneNumber: existingCount + (s.sceneNumber || i + 1),
          heading: s.heading || `SCENE ${existingCount + i + 1}`,
          visualDescription: s.visualDescription || '',
          dialogue: s.dialogue || '',
          targetDurationSec: s.targetDurationSec || 30.0,
          productionMedium: project.productionMedium,
          ambienceCue: s.ambienceCue,
          foleyCue: s.foleyCue,
          musicCue: s.musicCue,
          characterId: matchedChar?.id,
          locationId: matchedLoc?.id,
        },
      });

      const shotsToCreate = s.shots && s.shots.length > 0 ? s.shots : [
        {
          shotOrder: 1,
          segmentLabel: `Scene ${createdScene.sceneNumber} Master`,
          durationSec: 6.0,
          cameraMovement: 'Static Master',
          cameraAngle: 'WIDE_ESTABLISHING',
          screenPosition: 'CENTER',
          eyelineDirection: 'CAMERA_DIRECT',
          emotionDirection: 'Neutral',
          refinedPrompt: `${breakdown.lookBible?.textureDirectives || ''}. Master shot of ${createdScene.heading}. ${createdScene.visualDescription}`,
          soundCues: { ambience: createdScene.ambienceCue || '', foley: '', music: '' },
        },
      ];

      for (const shot of shotsToCreate) {
        await this.prisma.shot.create({
          data: {
            sceneId: createdScene.id,
            shotOrder: shot.shotOrder || 1,
            segmentLabel: shot.segmentLabel || `Shot ${shot.shotOrder || 1}`,
            durationSec: shot.durationSec || 6.0,
            cameraMovement: shot.cameraMovement || 'Static',
            cameraAngle: shot.cameraAngle || 'MEDIUM_TWO_SHOT',
            screenPosition: shot.screenPosition || 'CENTER',
            eyelineDirection: shot.eyelineDirection || 'STAGE_LEFT_TO_RIGHT',
            emotionDirection: shot.emotionDirection || '',
            refinedPrompt: shot.refinedPrompt || createdScene.visualDescription,
            soundCues: shot.soundCues || undefined,
          },
        });
      }
    }

    this.logger.log(`✓ Screenplay breakdown created ${breakdown.scenes.length} scenes for project ${projectId}`);
    return {
      scenesCreated: breakdown.scenes.length,
      charactersDetected: Array.from(charactersDetected),
      locationsDetected: Array.from(locationsDetected),
      lookBible: breakdown.lookBible,
    };
  }

  async findShotTakes(shotId: string, userId: string) {
    const shot = await this.prisma.shot.findUnique({
      where: { id: shotId },
      include: {
        scene: { select: { projectId: true } },
      },
    });

    if (!shot) {
      throw new NotFoundException(`Shot ${shotId} not found`);
    }

    await this.projectsService.requireMembership(shot.scene.projectId, userId);

    return this.prisma.shotTake.findMany({
      where: { shotId },
      orderBy: { takeNumber: 'asc' },
      include: {
        mediaAsset: true,
        segments: true,
      },
    });
  }

  async bindMediaTake(
    shotId: string,
    userId: string,
    dto: { mediaAssetId: string; label?: string; isActive?: boolean },
  ) {
    const shot = await this.prisma.shot.findUnique({
      where: { id: shotId },
      include: { scene: { select: { projectId: true } } },
    });
    if (!shot) throw new NotFoundException(`Shot ${shotId} not found`);

    await this.projectsService.requireRole(shot.scene.projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    const mediaAsset = await this.prisma.mediaAsset.findUnique({
      where: { id: dto.mediaAssetId },
    });
    if (!mediaAsset || mediaAsset.projectId !== shot.scene.projectId) {
      throw new NotFoundException(`MediaAsset ${dto.mediaAssetId} not found in this project`);
    }

    const latestTake = await this.prisma.shotTake.findFirst({
      where: { shotId },
      orderBy: { takeNumber: 'desc' },
    });
    const nextTakeNumber = (latestTake?.takeNumber ?? 0) + 1;
    const makeActive = dto.isActive !== false;

    if (makeActive) {
      await this.prisma.shotTake.updateMany({
        where: { shotId, isActive: true },
        data: { isActive: false },
      });
    }

    let filename = mediaAsset.s3Key.split('/').pop() || 'Media Asset';
    try {
      filename = decodeURIComponent(filename);
    } catch { }

    const createdTake = await this.prisma.shotTake.create({
      data: {
        shotId,
        takeNumber: nextTakeNumber,
        label: dto.label || `Bound: ${filename}`,
        stemCategory: mediaAsset.stemCategory,
        origin: 'USER_UPLOAD',
        mediaAssetId: mediaAsset.id,
        isActive: makeActive,
      },
      include: {
        mediaAsset: true,
        segments: true,
      },
    });

    if (
      makeActive &&
      (mediaAsset.stemCategory === StemCategory.VIDEO || mediaAsset.stemCategory === StemCategory.IMAGE)
    ) {
      await this.prisma.shot.update({
        where: { id: shotId },
        data: { selectedAssetId: mediaAsset.id },
      });
    }

    return createdTake;
  }

  // -------------------------------------------------------------
  // AETHER-CHARACTER-FOUNDRY V7: PROMPT CRAFTER, ENSEMBLE SYNC & 2-STAGE HERO CASTING
  // -------------------------------------------------------------

  private mapFoundryStyleToPrismaMedium(style?: string | null): ProductionMedium {
    const norm = (style || '').toUpperCase();
    if (norm === 'ANIME' || norm === 'ANIME_2D') return ProductionMedium.ANIME_2D;
    if (norm === 'ANIMATION_3D') return ProductionMedium.ANIMATION_3D;
    if (norm === 'GRAPHIC_NOIR' || norm === 'HYBRID_MIXED') return ProductionMedium.HYBRID_MIXED;
    return ProductionMedium.PHOTOREALISTIC_CINEMA;
  }

  async craftCharacterPrompt(
    projectId: string,
    userId: string,
    dto: CraftCharacterPromptDto,
  ) {
    await this.projectsService.requireMembership(projectId, userId);
    const name = (dto.name || 'Character').trim();
    const role = (dto.dramaticRole || 'Protagonist').trim();
    const style = (dto.visualStyle || 'LIVE_ACTION').trim();
    const origin = (dto.origin || '').trim();
    const ageGroup = (dto.ageGroup || '').trim();
    const gender = (dto.gender || '').trim();
    const notes = stripAllMetadataTags(dto.customNotes || '');

    const cacheKey = `${style}::${origin}::${ageGroup}::${gender}::${role}::${notes}::${name}`;
    const cached = this.craftPromptCache.get(cacheKey);
    if (cached && cached.until > Date.now()) {
      return { craftedPrompt: cached.prompt, source: `${cached.source}_CACHED` };
    }

    const identityClause = buildSubjectIdentityClause({ origin, ageGroup, gender });
    const profile = resolveMediumProfile(style);
    const geminiCred = await this.credentialsService
      .findFirstActiveForProvider(userId, ProviderType.GEMINI)
      .catch(() => null);
    const translatedNotes = await translateArabicVisualPrompt(notes, geminiCred?.apiKey);

    const deterministicRoleCues: Array<[RegExp, string]> = [
      [
        /\b(?:teacher|educator|professor|lecturer|instructor|tutor)\b|مدرس(?:ة)?|معلم(?:ة)?|أستاذ(?:ة)?/i,
        'modest smart-casual tailored blazer and professional attire, warm approachable expression, classroom-ready presence',
      ],
      [
        /\b(?:detective|investigator|inspector|officer|agent)\b|محقق|ضابط/i,
        'weathered tailored coat over structured collar shirt, observant composed expression, sharp investigative presence',
      ],
      [
        /\b(?:doctor|physician|surgeon|scientist|scholar|archivist|librarian)\b|طبيب(?:ة)?|دكتور(?:ة)?|عالم(?:ة)?|أرشيفي/i,
        'neat structured layered attire with refined subtle accessories, thoughtful focused expression, intellectual poise',
      ],
      [
        /\b(?:artist|painter|musician|singer|songer|writer|poet)\b|فنان(?:ة)?|مطرب(?:ة)?|مغني(?:ة)?|كاتب(?:ة)?/i,
        'expressive textured layered wardrobe, soulful attentive gaze, natural artistic presence',
      ],
    ];
    const matchedRoleCue =
      deterministicRoleCues.find(([re]) => re.test(role))?.[1] ||
      'tailored character-appropriate wardrobe, natural expressive demeanor, poised screen presence';
    const deterministicLightingCue =
      profile.key === 'ANIME'
        ? 'vibrant cel-shaded full-color key lighting'
        : 'warm full-color key light and soft natural rim lighting';

    let crafted = [identityClause, role, translatedNotes, matchedRoleCue, deterministicLightingCue]
      .filter(Boolean)
      .join(', ');
    let source = 'DETERMINISTIC_FOUNDRY';

    const key = geminiCred?.apiKey?.trim();
    if (key && !key.startsWith('mock_') && !key.startsWith('test_') && process.env.NODE_ENV !== 'test') {
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(key)}`;
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: `Craft a concise, vivid 25-40 word character visual consistency prompt in English for ${profile.key} style. Character: "${name}", Role: "${role}", Identity: "${identityClause}", Notes: "${translatedNotes || notes}". Output ONLY comma-separated visual descriptors (hair, wardrobe fabric, facial character, lighting mood). No intro text.`,
                  },
                ],
              },
            ],
            generationConfig: { maxOutputTokens: 120, temperature: 0.4 },
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (res.ok) {
          const data = (await res.json()) as any;
          const text = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
          if (text && text.length > 10) {
            crafted = stripAllMetadataTags(text.replace(/^["']|["']$/g, ''));
            source = 'GEMINI_VISION_CRAFTER';
          }
        }
      } catch {
        // Use deterministic fallback below
      }
    }

    if (!crafted) {
      crafted = `${name}, ${role}, tailored cinematic wardrobe, expressive presence, moody volumetric lighting`;
    }

    this.craftPromptCache.set(cacheKey, {
      until: Date.now() + 10 * 60 * 1000,
      prompt: crafted,
      source,
    });
    return { craftedPrompt: crafted, source };
  }

  async syncCastMedium(
    projectId: string,
    userId: string,
    dto: SyncCastMediumDto,
  ) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);
    const targetMedium = dto.visualStyle.trim();
    const prismaMedium = this.mapFoundryStyleToPrismaMedium(targetMedium);

    const characters = await this.prisma.character.findMany({
      where: { projects: { some: { id: projectId } } },
    });

    for (const ch of characters) {
      const decoded = decodeVisualIdentityMeta(ch.promptTags);
      const nextTags = encodeVisualIdentityMeta(decoded.cleanPromptTags, {
        ...decoded.metadata,
        medium: targetMedium,
      });
      await this.prisma.character.update({
        where: { id: ch.id },
        data: {
          visualStyle: prismaMedium,
          promptTags: nextTags,
        },
      });
    }

    return {
      syncedCount: characters.length,
      visualStyle: targetMedium,
      prismaMedium,
    };
  }

  private static readonly FRONT_TAKE_ARCHETYPES = [
    { label: 'Take 1: Classic Key Light', lighting: 'classic three-point studio key light, poised confident expression' },
    { label: 'Take 2: Dramatic Chiaroscuro', lighting: 'dramatic chiaroscuro rim lighting, intense brooding presence' },
    { label: 'Take 3: Candid Naturalist', lighting: 'naturalistic window light, unguarded authentic emotion' },
  ] as const;

  private async ensureCandidateInS3(
    imageUrl: string,
    existingS3Key: string | null,
    takeIndex: number,
  ): Promise<{ imageUrl: string; s3Key: string | null }> {
    const cleanUrl = (imageUrl || '').trim();
    const isLocalMinio = /^https?:\/\/(?:localhost|127\.0\.0\.1):9000\//i.test(cleanUrl);
    if (existingS3Key && (isLocalMinio || cleanUrl.startsWith('data:image/'))) {
      return { imageUrl: cleanUrl, s3Key: existingS3Key };
    }
    if (!this.storage || typeof this.storage.uploadBuffer !== 'function') {
      return { imageUrl: cleanUrl, s3Key: existingS3Key };
    }
    try {
      let buffer: Buffer | null = null;
      let contentType = 'image/png';
      if (cleanUrl.startsWith('data:image/')) {
        const match = cleanUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
        if (match) {
          contentType = match[1];
          buffer = Buffer.from(match[2], 'base64');
        }
      } else if (/^https?:\/\//i.test(cleanUrl) && !isLocalMinio) {
        const res = await fetch(cleanUrl, { signal: AbortSignal.timeout(20000) });
        if (res.ok) {
          contentType = res.headers.get('content-type') || 'image/png';
          buffer = Buffer.from(await res.arrayBuffer());
        }
      }
      if (buffer && buffer.length > 0) {
        const ext = contentType.includes('jpeg') || contentType.includes('jpg') ? 'jpg' : 'png';
        const key = `generated/auditions/take-${takeIndex}-${Date.now()}-${randomUUID().slice(0, 6)}.${ext}`;
        const upload = await this.storage.uploadBuffer(key, buffer, contentType);
        return { imageUrl: upload.publicUrl, s3Key: upload.s3Key };
      }
    } catch (err: any) {
      this.logger.warn(`S3 persistence fallback for audition take ${takeIndex}: ${err?.message || err}`);
    }
    return { imageUrl: cleanUrl, s3Key: existingS3Key };
  }

  private async prepareFrontCastingContext(
    projectId: string,
    userId: string,
    dto: FrontCandidatesDto,
  ) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);
    const project = await this.prisma.project.findUnique({ where: { id: projectId } });
    if (!project) throw new NotFoundException(`Project ${projectId} not found`);

    const name = (dto.name || 'Lead Character').trim();
    const role = (dto.dramaticRole || 'Protagonist').trim();
    const rawTags = stripAllMetadataTags(dto.promptConsistencyTags || `${name}, ${role}`);
    const geminiCred = await this.credentialsService
      .findFirstActiveForProvider(userId, ProviderType.GEMINI)
      .catch(() => null);
    const englishSignature = await translateArabicVisualPrompt(rawTags, geminiCred?.apiKey);
    const styleKey = dto.visualStyle || project.productionMedium || 'LIVE_ACTION';
    const prismaMedium = this.mapFoundryStyleToPrismaMedium(styleKey);
    const profile = resolveMediumProfile(styleKey);

    const baseSeed = computeEntityVisualSeed(projectId, name);
    const seed2 = ((Math.imul(baseSeed, 1664525) + 1013904223) >>> 0) % 2147483646 + 1;
    const seed3 = ((Math.imul(seed2, 1664525) + 1013904223) >>> 0) % 2147483646 + 1;
    const seeds = [baseSeed, seed2, seed3];

    let flowProjectUrl: string | undefined = dto.flowProjectUrl?.trim() || undefined;
    let flowCastTag: string | undefined;
    let existingGender: string | undefined;
    if (dto.characterId && typeof this.prisma.character?.findUnique === 'function') {
      const existingChar = await this.prisma.character.findUnique({ where: { id: dto.characterId } }).catch(() => null);
      if (existingChar && existingChar.userId === userId) {
        const decoded = decodeVisualIdentityMeta(existingChar.promptTags);
        flowProjectUrl = flowProjectUrl || decoded.metadata.flowProjectUrl;
        flowCastTag = decoded.metadata.flowCastTag;
        existingGender = decoded.metadata.gender;
      }
    }

    const sanitizedSignature = sanitizeConflictingGenderTokens(
      englishSignature,
      dto.gender ?? existingGender,
    );

    return {
      name,
      role,
      englishSignature: sanitizedSignature,
      styleKey,
      prismaMedium,
      profile,
      seeds,
      flowProjectUrl,
      flowCastTag,
    };
  }

  private buildCharacterPromptPrefix(name: string, role: string, details: string): string {
    const cleanName = name.trim();
    const cleanRole = role.trim();
    const cleanDetails = details.trim();
    if (!cleanRole) {
      return [cleanName, cleanDetails].filter(Boolean).join(', ');
    }
    const escapedRole = cleanRole.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rolePattern = new RegExp(`(?:^|[\\s,;:.!?()'"-])${escapedRole}(?:$|[\\s,;:.!?()'"-])`, 'i');
    const parts = rolePattern.test(cleanDetails)
      ? [cleanName, cleanDetails]
      : [cleanName, cleanRole, cleanDetails];
    return parts.filter(Boolean).join(', ');
  }

  private async persistCharacterFlowMeta(
    characterId: string | undefined,
    userId: string,
    flowProjectUrl?: string,
    flowCastTag?: string,
  ) {
    if (!characterId || !flowProjectUrl) return;
    if (typeof this.prisma.character?.findUnique !== 'function') return;
    try {
      const existingChar = await this.prisma.character.findUnique({ where: { id: characterId } });
      if (!existingChar || existingChar.userId !== userId) return;
      const decoded = decodeVisualIdentityMeta(existingChar.promptTags);
      const updatedTags = encodeVisualIdentityMeta(decoded.cleanPromptTags, {
        ...decoded.metadata,
        flowProjectUrl,
        ...(flowCastTag ? { flowCastTag } : {}),
      });
      await this.prisma.character.update({
        where: { id: existingChar.id },
        data: { promptTags: updatedTags },
      });
    } catch { }
  }

  private async generateSingleFrontTake(
    ctx: Awaited<ReturnType<StoryboardService['prepareFrontCastingContext']>>,
    userId: string,
    dto: FrontCandidatesDto,
    takeIndex: 0 | 1 | 2,
    initialSeed: number,
  ) {
    const archetype = StoryboardService.FRONT_TAKE_ARCHETYPES[takeIndex];
    const retryWaitMs = process.env.NODE_ENV === 'test' ? 5 : 800;
    let currentSeed = initialSeed;
    let lastErr: any = null;

    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) {
        currentSeed = ((Math.imul(currentSeed + (attempt + 1) * 7919, 1664525) + 1013904223) >>> 0) % 2147483646 + 1;
        await new Promise((r) => setTimeout(r, retryWaitMs));
      }
      try {
        const res = await this.aiRegistry.executeImageGeneration(
          `${this.buildCharacterPromptPrefix(ctx.name, ctx.role, ctx.englishSignature)}, ${archetype.lighting}`,
          ctx.prismaMedium,
          '3:4',
          userId,
          undefined,
          undefined,
          dto.modelId,
          {
            seed: currentSeed,
            angle: 'FRONT',
            visualStyle: ctx.styleKey,
            origin: dto.origin,
            ageGroup: dto.ageGroup,
            gender: dto.gender,
            preferredModels: ctx.profile.preferredModels,
          },
        );
        if (!res?.imageUrl || !res.imageUrl.trim()) {
          throw new Error(`Empty imageUrl returned on take ${takeIndex} attempt ${attempt + 1}`);
        }
        const persisted = await this.ensureCandidateInS3(
          res.imageUrl,
          (res.metadata?.s3Key as string) || null,
          takeIndex,
        );
        return {
          index: takeIndex,
          archetypeLabel: archetype.label,
          imageUrl: persisted.imageUrl,
          s3Key: persisted.s3Key,
          seed: currentSeed,
          providerUsed: res.providerUsed || (res.metadata?.provider as string) || 'UNKNOWN',
          modelUsed: res.modelUsed || (res.metadata?.model as string) || 'default',
        };
      } catch (err: any) {
        lastErr = err;
        this.logger.warn(
          `Audition take ${takeIndex} attempt ${attempt + 1}/3 failed (${err?.message || err}); ${attempt < 2 ? 'retrying with fresh LCG seed...' : 'exhausted.'}`,
        );
      }
    }
    throw lastErr || new Error(`Failed to generate audition take ${takeIndex}`);
  }

  async generateCharacterFrontCandidates(
    projectId: string,
    userId: string,
    dto: FrontCandidatesDto,
  ) {
    const ctx = await this.prepareFrontCastingContext(projectId, userId, dto);
    let fallbackReason: string | undefined;

    if (dto.useFlowAutopilot === true || dto.useFlow === true) {
      if (!this.flowAutopilot?.isConnected()) {
        fallbackReason = 'Flow Autopilot session is not connected';
      } else {
        try {
          const flowCandidates: Array<{
            index: 0 | 1 | 2;
            archetypeLabel: string;
            imageUrl: string;
            s3Key: string | null;
            seed: number;
            providerUsed: string;
            modelUsed: string;
          }> = [];
          const seenFlowUrls = new Set<string>();
          const seenFlowKeys = new Set<string>();
          let activeFlowUrl = ctx.flowProjectUrl;

          for (let i = 0; i < 3; i++) {
            const archetype = StoryboardService.FRONT_TAKE_ARCHETYPES[i];
            const flowOut = await this.flowAutopilot.generateImages({
              prompt: `${this.buildCharacterPromptPrefix(ctx.name, ctx.role, ctx.englishSignature)}, ${archetype.lighting}, 35mm cinema front portrait`,
              count: 1,
              flowProjectUrl: activeFlowUrl,
              aspectRatio: '3:4',
            });
            const img = flowOut?.images?.[0];
            if (!img || !img.imageUrl || seenFlowUrls.has(img.imageUrl) || (img.s3Key && seenFlowKeys.has(img.s3Key))) {
              fallbackReason =
                fallbackReason ||
                (img ? `Flow Take ${i + 1} returned duplicate image` : undefined) ||
                this.flowAutopilot.getStatus?.().lastError ||
                `Flow Take ${i + 1} returned empty output`;
              // Stop immediately only if first take returned nothing; preserve earlier Flow takes if partial
              if (flowCandidates.length === 0) break;
              continue;
            }
            seenFlowUrls.add(img.imageUrl);
            if (img.s3Key) seenFlowKeys.add(img.s3Key);
            if (flowOut?.flowProjectUrl) activeFlowUrl = flowOut.flowProjectUrl;
            flowCandidates.push({
              index: i as 0 | 1 | 2,
              archetypeLabel: archetype.label,
              imageUrl: img.imageUrl,
              s3Key: img.s3Key,
              seed: ctx.seeds[i],
              providerUsed: 'FLOW_NANO_BANANA_2.1',
              modelUsed: 'nano-banana-2.1',
            });
          }

          if (flowCandidates.length > 0) {
            await this.persistCharacterFlowMeta(
              dto.characterId,
              userId,
              activeFlowUrl,
              `${ctx.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
            );
            // Partial-success preservation: keep every captured Flow image and fill only missing takes
            const paceMs = process.env.NODE_ENV === 'test' ? 10 : 1500;
            const mergedCandidates = [...flowCandidates];
            for (let i = 0; i < 3; i++) {
              if (!mergedCandidates.some((c) => c.index === i)) {
                if (i > 0) await new Promise((r) => setTimeout(r, paceMs));
                const filled = await this.generateSingleFrontTake(ctx, userId, dto, i as 0 | 1 | 2, ctx.seeds[i]);
                mergedCandidates.push(filled);
              }
            }
            mergedCandidates.sort((a, b) => a.index - b.index);
            return {
              candidates: mergedCandidates,
              urls: mergedCandidates.map((c) => c.imageUrl),
              provider: 'FLOW_NANO_BANANA_2.1' as const,
              ...(flowCandidates.length < 3 && fallbackReason ? { fallbackReason } : {}),
            };
          }
          fallbackReason =
            fallbackReason ||
            this.flowAutopilot.getStatus?.().lastError ||
            'Flow returned fewer than 3 dedicated full-res takes';
        } catch (err: any) {
          fallbackReason = err?.message || String(err);
          this.logger.warn(`Flow Autopilot Stage 1 fallback to AiRegistry: ${fallbackReason}`);
        }
      }
    }

    const paceMs = process.env.NODE_ENV === 'test' ? 10 : 1500;
    const candidates: Array<{
      index: 0 | 1 | 2;
      archetypeLabel: string;
      imageUrl: string;
      s3Key: string | null;
      seed: number;
      providerUsed: string;
      modelUsed: string;
    }> = [];

    for (let i = 0; i < 3; i++) {
      if (i > 0) await new Promise((r) => setTimeout(r, paceMs));
      const item = await this.generateSingleFrontTake(ctx, userId, dto, i as 0 | 1 | 2, ctx.seeds[i]);
      candidates.push(item);
    }

    return {
      candidates,
      urls: candidates.map((c) => c.imageUrl),
      provider: 'POLLINATIONS_FALLBACK' as const,
      ...(fallbackReason ? { fallbackReason } : {}),
    };
  }

  async regenerateSingleFrontCandidate(
    projectId: string,
    userId: string,
    dto: SingleFrontCandidateDto,
  ) {
    const ctx = await this.prepareFrontCastingContext(projectId, userId, dto);
    const idx = dto.takeIndex as 0 | 1 | 2;
    const jitter = dto.seedJitter ? Math.abs(Math.floor(dto.seedJitter)) : (Date.now() % 10000) + 1;
    const freshSeed = ((Math.imul(ctx.seeds[idx] + jitter, 1664525) + 1013904223) >>> 0) % 2147483646 + 1;
    let fallbackReason: string | undefined;

    if (dto.useFlowAutopilot === true || dto.useFlow === true) {
      if (!this.flowAutopilot?.isConnected()) {
        fallbackReason = 'Flow Autopilot session is not connected';
      } else {
        try {
          const archetype = StoryboardService.FRONT_TAKE_ARCHETYPES[idx];
          const flowOut = await this.flowAutopilot.generateImages({
            prompt: `${ctx.name}, ${ctx.role}, ${ctx.englishSignature}, ${archetype.lighting}`,
            count: 1,
            flowProjectUrl: ctx.flowProjectUrl,
            aspectRatio: '3:4',
          });
          const img = flowOut?.images?.[0];
          if (img) {
            await this.persistCharacterFlowMeta(dto.characterId, userId, flowOut?.flowProjectUrl);
            return {
              candidate: {
                index: idx,
                archetypeLabel: archetype.label,
                imageUrl: img.imageUrl,
                s3Key: img.s3Key,
                seed: freshSeed,
                providerUsed: 'FLOW_NANO_BANANA_2.1',
                modelUsed: 'nano-banana-2.1',
              },
              urls: [img.imageUrl],
              provider: 'FLOW_NANO_BANANA_2.1' as const,
            };
          }
          fallbackReason = this.flowAutopilot.getStatus?.().lastError || 'Flow returned empty take';
        } catch (err: any) {
          fallbackReason = err?.message || String(err);
          this.logger.warn(`Flow Autopilot single-take fallback to AiRegistry: ${fallbackReason}`);
        }
      }
    }

    const candidate = await this.generateSingleFrontTake(ctx, userId, dto, idx, freshSeed);
    return {
      candidate,
      urls: [candidate.imageUrl],
      provider: 'POLLINATIONS_FALLBACK' as const,
      ...(fallbackReason ? { fallbackReason } : {}),
    };
  }

  private static readonly LOCATION_TAKE_ARCHETYPES = [
    {
      label: 'Take 1: Wide Establishing',
      framing: 'wide architectural establishing shot, deep spatial perspective, balanced cinematic lighting',
    },
    {
      label: 'Take 2: Dramatic Volumetric',
      framing: 'dramatic chiaroscuro lighting, volumetric light shafts and atmospheric haze, high-contrast film look',
    },
    {
      label: 'Take 3: Atmospheric Detail',
      framing: 'cinematic medium-wide composition, rich environmental textures, immersive depth of field',
    },
  ] as const;

  private static readonly PROP_TAKE_ARCHETYPES = [
    {
      label: 'Take 1: Studio Hero 3/4 Full Shot',
      framing:
        'wide full-object three-quarter studio product shot on dark slate surface, entire item completely visible from handle to tip with generous breathing margins, crisp studio key lighting',
    },
    {
      label: 'Take 2: Flat-Lay Orthopedic Blueprint',
      framing:
        'centered overhead flat-lay studio composition, full object completely inside frame with dark velvet border, clean neutral lighting showing all physical contours and materials',
    },
    {
      label: 'Take 3: Dramatic Side Profile Full Shot',
      framing:
        'full-length horizontal side profile view on dark studio pedestal, uncropped end-to-end silhouette, dramatic rim lighting and subtle volumetric haze',
    },
  ] as const;

  private static readonly ANCHOR_STOPWORDS = new Set([
    'with',
    'from',
    'into',
    'near',
    'over',
    'under',
    'this',
    'that',
    'then',
    'shot',
    'prop',
    'item',
    'tool',
    'asset',
    'scene',
    'location',
    'cinematic',
    'untitled',
  ]);

  private isGenericAssetPromptTags(promptTags: string | undefined, assetName: string): boolean {
    const trimmed = (promptTags || '').trim();
    if (!trimmed) return true;
    const norm = trimmed.toLowerCase();
    const safeName = assetName.trim().toLowerCase();
    return (
      norm === 'cinematic environment' ||
      norm === 'detailed cinematic prop' ||
      norm === `${safeName}, cinematic environment` ||
      norm === `${safeName}, detailed cinematic prop` ||
      norm === 'untitled location, cinematic environment' ||
      norm === 'untitled prop, detailed cinematic prop'
    );
  }

  private verifyAssetAnchorPreservation(
    cleanName: string,
    safeName: string,
    candidateText: string,
  ): boolean {
    const lowerCandidate = candidateText.toLowerCase();
    const tokenize = (s: string) =>
      s
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, ' ')
        .split(/[\s-]+/)
        .filter((w) => w.length >= 4 && !StoryboardService.ANCHOR_STOPWORDS.has(w));

    const cleanTokens = tokenize(cleanName);
    const safeTokens = tokenize(safeName);
    // Prefer tokens retained after safety normalization; otherwise fall back to safeName tokens
    const preservedCleanTokens = cleanTokens.filter((t) => safeTokens.includes(t));
    const anchors = preservedCleanTokens.length > 0 ? preservedCleanTokens : safeTokens;
    if (anchors.length === 0) return true;

    const hits = anchors.filter((tok) => lowerCandidate.includes(tok)).length;
    const requiredHits = Math.min(anchors.length, Math.max(1, Math.ceil(anchors.length / 2)));
    return hits >= requiredHits;
  }

  async craftVisualAssetPrompt(
    projectId: string,
    userId: string,
    dto: CraftVisualAssetPromptDto,
  ) {
    await this.projectsService.requireMembership(projectId, userId);

    const project =
      typeof this.prisma.project?.findUnique === 'function'
        ? await this.prisma.project.findUnique({ where: { id: projectId } }).catch(() => null)
        : null;

    const styleKey = (dto.visualStyle || project?.productionMedium || 'LIVE_ACTION').trim();
    const rawName = (dto.name || (dto.assetType === 'PROP' ? 'Hero Prop' : 'Cinematic Location')).trim();
    const rawDesc = (dto.description || '').trim();

    const cacheKey = [
      'asset',
      dto.assetType,
      projectId,
      rawName.toLowerCase(),
      rawDesc.toLowerCase(),
      styleKey.toLowerCase(),
    ].join('|');

    const cached = this.craftPromptCache.get(cacheKey);
    if (cached && cached.until > Date.now()) {
      return { craftedPrompt: cached.prompt, source: cached.source };
    }

    const geminiCred = await this.credentialsService
      .findFirstActiveForProvider(userId, ProviderType.GEMINI)
      .catch(() => null);

    const translatedName = await translateArabicVisualPrompt(stripAllMetadataTags(rawName), geminiCred?.apiKey);
    const translatedDesc = rawDesc
      ? await translateArabicVisualPrompt(stripAllMetadataTags(rawDesc), geminiCred?.apiKey)
      : '';

    const safeName = sanitizeSafetyTriggerTerms(translatedName) || (dto.assetType === 'PROP' ? 'Hero Prop' : 'Cinematic Location');
    const safeDesc = sanitizeSafetyTriggerTerms(translatedDesc);

    const mediumKey = this.mapFoundryStyleToPrismaMedium(styleKey);
    const mediumDescriptorMap: Record<string, string> = {
      PHOTOREALISTIC_CINEMA: 'photorealistic 35mm cinema still, crisp optical lens detail',
      PERIOD_DRAMA: 'authentic period cinema still, natural film grain, rich production design',
      ANIME: 'detailed hand-drawn anime film background art, clean linework, rich atmospheric color',
      ANIMATION_3D: 'stylized 3D animated feature film still, physically based studio lighting',
      GRAPHIC_NOIR: 'high-contrast graphic noir illustration, moody ink shadows, chiaroscuro framing',
    };
    const styleDescriptor =
      mediumDescriptorMap[mediumKey] || 'photorealistic 35mm cinema still, crisp studio lighting';

    const propSuffix =
      'entire object completely visible from handle to tip centered inside frame with generous breathing margins, flat clean dark slate studio backdrop, uncropped full silhouette';
    const locationSuffix =
      'sweeping wide-angle architectural establishing shot, deep atmospheric perspective, crisp 8k film still';

    const deterministicBaseline =
      dto.assetType === 'PROP'
        ? [safeName, safeDesc, propSuffix, styleDescriptor].filter(Boolean).join(', ')
        : [safeName, safeDesc, locationSuffix, styleDescriptor].filter(Boolean).join(', ');

    if (process.env.NODE_ENV !== 'test' && geminiCred?.apiKey) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 9000);
      try {
        const systemInstruction =
          dto.assetType === 'PROP'
            ? 'You are a Cinema Production Designer and AI Visual Prompt Architect. Write a vivid, safe, photorealistic concept-art prompt for ONE hero film prop. Replace any weapon/crowbar/blade/tool trigger words with safe sculptural studio prop terminology while preserving key subject nouns/materials. Describe full-object framing on a clean studio backdrop so the entire object from end to end is visible with margins. Return strict JSON: {"subject": string, "materialsAndDetails": string, "lightingAndMood": string}.'
            : 'You are a Cinema Production Designer and AI Visual Prompt Architect. Write a vivid, safe architectural concept-art prompt for a film location. Preserve exact location title anchors. Emphasize wide-angle establishing scale, architecture, atmosphere, and cinematic lighting. Return strict JSON: {"subject": string, "materialsAndDetails": string, "lightingAndMood": string}.';

        const resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiCred.apiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              contents: [
                {
                  parts: [
                    {
                      text: `${systemInstruction}\nAsset Type: ${dto.assetType}\nAsset Name: ${safeName}\nDescription: ${safeDesc || 'Cinema visual concept'}\nVisual Style: ${styleDescriptor}`,
                    },
                  ],
                },
              ],
              generationConfig: {
                responseMimeType: 'application/json',
                temperature: 0.35,
                maxOutputTokens: 320,
              },
            }),
          },
        );

        if (resp.ok) {
          const data: any = await resp.json();
          const rawJsonText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
          const parsed = JSON.parse(rawJsonText);
          const subject = sanitizeSafetyTriggerTerms(String(parsed?.subject || ''));
          const materials = sanitizeSafetyTriggerTerms(String(parsed?.materialsAndDetails || ''));
          const lighting = sanitizeSafetyTriggerTerms(String(parsed?.lightingAndMood || ''));
          const coreAssembled = [subject, materials, lighting].filter(Boolean).join(', ');

          if (
            coreAssembled.length >= 20 &&
            this.verifyAssetAnchorPreservation(translatedName, safeName, coreAssembled)
          ) {
            const mandatorySuffix = dto.assetType === 'PROP' ? propSuffix : locationSuffix;
            const craftedPrompt = `${coreAssembled}, ${mandatorySuffix}, ${styleDescriptor}`;
            this.craftPromptCache.set(cacheKey, {
              prompt: craftedPrompt,
              source: 'GEMINI_ARCHITECT_GUARDED',
              until: Date.now() + 10 * 60 * 1000,
            });
            return { craftedPrompt, source: 'GEMINI_ARCHITECT_GUARDED' as const };
          }
          this.logger.warn(
            `craftVisualAssetPrompt anchor guard rejected Gemini output for "${rawName}"; falling back to deterministic foundry baseline.`,
          );
        }
      } catch (err: any) {
        this.logger.warn(`craftVisualAssetPrompt Gemini call failed (${err?.message || err}); using deterministic baseline.`);
      } finally {
        clearTimeout(timeout);
      }
    }

    this.craftPromptCache.set(cacheKey, {
      prompt: deterministicBaseline,
      source: 'DETERMINISTIC_FOUNDRY',
      until: Date.now() + 10 * 60 * 1000,
    });
    return { craftedPrompt: deterministicBaseline, source: 'DETERMINISTIC_FOUNDRY' as const };
  }

  private async resolveEffectiveAssetConceptFields(
    projectId: string,
    userId: string,
    opts: {
      assetType: 'LOCATION' | 'PROP';
      name?: string;
      description?: string;
      promptTags?: string;
      visualStyle?: string;
      fallbackName: string;
      fallbackDesc: string;
    },
  ): Promise<{
    primaryRaw: string;
    secondaryRaw: string;
    extraRaw?: string;
    craftedPrompt?: string;
  }> {
    const baseName = opts.name?.trim() || opts.fallbackName;
    const baseDesc = opts.description?.trim() || opts.fallbackDesc;
    if (this.isGenericAssetPromptTags(opts.promptTags, baseName)) {
      const crafted = await this.craftVisualAssetPrompt(projectId, userId, {
        assetType: opts.assetType,
        name: baseName,
        description: baseDesc,
        visualStyle: opts.visualStyle,
      });
      return {
        primaryRaw: '',
        secondaryRaw: crafted.craftedPrompt,
        extraRaw: undefined,
        craftedPrompt: crafted.craftedPrompt,
      };
    }
    return {
      primaryRaw: sanitizeSafetyTriggerTerms(baseName) || opts.fallbackName,
      secondaryRaw: sanitizeSafetyTriggerTerms(baseDesc),
      extraRaw: sanitizeSafetyTriggerTerms(opts.promptTags),
    };
  }

  private async prepareVisualConceptContext(
    projectId: string,
    userId: string,
    opts: {
      seedNamespace: 'loc' | 'prop';
      primaryRaw: string;
      secondaryRaw: string;
      extraRaw?: string;
      visualStyle?: string;
      aspectRatio?: string;
      flowProjectUrl?: string;
      seedJitter?: number;
    },
  ) {
    await this.projectsService.requireMembership(projectId, userId);

    const project =
      typeof this.prisma.project?.findUnique === 'function'
        ? await this.prisma.project.findUnique({ where: { id: projectId } }).catch(() => null)
        : null;

    const geminiCred = await this.credentialsService
      .findFirstActiveForProvider(userId, ProviderType.GEMINI)
      .catch(() => null);

    const translatedPrimary = await translateArabicVisualPrompt(stripAllMetadataTags(opts.primaryRaw), geminiCred?.apiKey);
    const translatedSecondary = await translateArabicVisualPrompt(
      stripAllMetadataTags(opts.secondaryRaw),
      geminiCred?.apiKey,
    );
    const translatedExtra = opts.extraRaw?.trim()
      ? await translateArabicVisualPrompt(stripAllMetadataTags(opts.extraRaw), geminiCred?.apiKey)
      : '';

    const cleanPrimary = sanitizeSafetyTriggerTerms(translatedPrimary);
    const cleanSecondary = sanitizeSafetyTriggerTerms(translatedSecondary);
    const cleanExtra = translatedExtra ? sanitizeSafetyTriggerTerms(translatedExtra) : '';

    const styleKey = opts.visualStyle || project?.productionMedium || 'LIVE_ACTION';
    const prismaMedium = this.mapFoundryStyleToPrismaMedium(styleKey);
    const aspectRatio = opts.aspectRatio?.trim() || '16:9';
    const flowProjectUrl = opts.flowProjectUrl?.trim() || undefined;
    const jitter = opts.seedJitter ? Math.abs(Math.floor(opts.seedJitter)) : 0;

    const rawBase = computeEntityVisualSeed(projectId, `${opts.seedNamespace}:${cleanPrimary}`);
    const baseSeed = ((Math.imul(rawBase + jitter, 1664525) + 1013904223) >>> 0) % 2147483646 + 1;
    const seed2 = ((Math.imul(baseSeed, 1664525) + 1013904223) >>> 0) % 2147483646 + 1;
    const seed3 = ((Math.imul(seed2, 1664525) + 1013904223) >>> 0) % 2147483646 + 1;

    return {
      cleanPrimary,
      cleanSecondary,
      cleanExtra,
      styleKey,
      prismaMedium,
      aspectRatio,
      flowProjectUrl,
      seeds: [baseSeed, seed2, seed3],
    };
  }

  private buildConceptArchetypePrompt(
    ctx: Awaited<ReturnType<StoryboardService['prepareVisualConceptContext']>>,
    framing: string,
    promptSuffix: string,
  ): string {
    return [ctx.cleanPrimary, ctx.cleanSecondary, ctx.cleanExtra, framing, promptSuffix]
      .filter((s) => Boolean(s && s.trim()))
      .join(', ');
  }

  private async generateSingleConceptFallbackTake(
    ctx: Awaited<ReturnType<StoryboardService['prepareVisualConceptContext']>>,
    userId: string,
    modelId: string | undefined,
    archetypes: ReadonlyArray<{ label: string; framing: string }>,
    promptSuffix: string,
    entityKindLabel: string,
    takeIndex: 0 | 1 | 2,
    initialSeed: number,
    enforceFullObject = false,
  ) {
    const archetype = archetypes[takeIndex];
    const retryWaitMs = process.env.NODE_ENV === 'test' ? 5 : 800;
    let currentSeed = initialSeed;
    let lastErr: any = null;

    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) {
        currentSeed = ((Math.imul(currentSeed + (attempt + 1) * 7919, 1664525) + 1013904223) >>> 0) % 2147483646 + 1;
        await new Promise((r) => setTimeout(r, retryWaitMs));
      }
      try {
        const res = await this.aiRegistry.executeImageGeneration(
          this.buildConceptArchetypePrompt(ctx, archetype.framing, promptSuffix),
          ctx.prismaMedium,
          ctx.aspectRatio,
          userId,
          undefined,
          undefined,
          modelId,
          {
            seed: currentSeed,
            visualStyle: ctx.styleKey,
            ...(enforceFullObject ? { enforceFullObject: true } : {}),
          },
        );
        if (!res?.imageUrl || !res.imageUrl.trim()) {
          throw new Error(`Empty imageUrl returned on ${entityKindLabel} take ${takeIndex} attempt ${attempt + 1}`);
        }
        const persisted = await this.ensureCandidateInS3(
          res.imageUrl,
          (res.metadata?.s3Key as string) || null,
          takeIndex,
        );
        return {
          index: takeIndex,
          archetypeLabel: archetype.label,
          imageUrl: persisted.imageUrl,
          s3Key: persisted.s3Key,
          seed: currentSeed,
          providerUsed: res.providerUsed || (res.metadata?.provider as string) || 'UNKNOWN',
          modelUsed: res.modelUsed || (res.metadata?.model as string) || 'default',
        };
      } catch (err: any) {
        lastErr = err;
        this.logger.warn(
          `${entityKindLabel} concept take ${takeIndex} attempt ${attempt + 1}/3 failed (${err?.message || err}); ${attempt < 2 ? 'retrying with fresh LCG seed...' : 'exhausted.'}`,
        );
      }
    }
    throw lastErr || new Error(`Failed to generate ${entityKindLabel} concept take ${takeIndex}`);
  }

  private async generateConceptCandidatesBatch(
    ctx: Awaited<ReturnType<StoryboardService['prepareVisualConceptContext']>>,
    userId: string,
    opts: {
      useFlow?: boolean;
      modelId?: string;
      archetypes: ReadonlyArray<{ label: string; framing: string }>;
      promptSuffix: string;
      entityKindLabel: string;
      enforceFullObject?: boolean;
    },
  ) {
    let fallbackReason: string | undefined;

    if (opts.useFlow) {
      if (!this.flowAutopilot?.isConnected()) {
        fallbackReason = 'Flow Autopilot session is not connected';
      } else {
        try {
          const flowCandidates: Array<{
            index: 0 | 1 | 2;
            archetypeLabel: string;
            imageUrl: string;
            s3Key: string | null;
            seed: number;
            providerUsed: string;
            modelUsed: string;
          }> = [];
          const seenFlowUrls = new Set<string>();
          const seenFlowKeys = new Set<string>();
          let activeFlowUrl = ctx.flowProjectUrl;

          for (let i = 0; i < 3; i++) {
            const archetype = opts.archetypes[i];
            const flowOut = await this.flowAutopilot.generateImages({
              prompt: this.buildConceptArchetypePrompt(ctx, archetype.framing, opts.promptSuffix),
              count: 1,
              flowProjectUrl: activeFlowUrl,
              aspectRatio: ctx.aspectRatio,
            });
            const img = flowOut?.images?.[0];
            if (!img || !img.imageUrl || seenFlowUrls.has(img.imageUrl) || (img.s3Key && seenFlowKeys.has(img.s3Key))) {
              fallbackReason =
                fallbackReason ||
                (img ? `Flow Take ${i + 1} returned duplicate image` : undefined) ||
                this.flowAutopilot.getStatus?.().lastError ||
                `Flow Take ${i + 1} returned empty output`;
              if (flowCandidates.length === 0) break;
              continue;
            }
            seenFlowUrls.add(img.imageUrl);
            if (img.s3Key) seenFlowKeys.add(img.s3Key);
            if (flowOut?.flowProjectUrl) activeFlowUrl = flowOut.flowProjectUrl;
            flowCandidates.push({
              index: i as 0 | 1 | 2,
              archetypeLabel: archetype.label,
              imageUrl: img.imageUrl,
              s3Key: img.s3Key,
              seed: ctx.seeds[i],
              providerUsed: 'FLOW_NANO_BANANA_2.1',
              modelUsed: 'nano-banana-2.1',
            });
          }

          if (flowCandidates.length > 0) {
            const paceMs = process.env.NODE_ENV === 'test' ? 10 : 1500;
            const mergedCandidates = [...flowCandidates];
            for (let i = 0; i < 3; i++) {
              if (!mergedCandidates.some((c) => c.index === i)) {
                if (i > 0) await new Promise((r) => setTimeout(r, paceMs));
                const filled = await this.generateSingleConceptFallbackTake(
                  ctx,
                  userId,
                  opts.modelId,
                  opts.archetypes,
                  opts.promptSuffix,
                  opts.entityKindLabel,
                  i as 0 | 1 | 2,
                  ctx.seeds[i],
                  Boolean(opts.enforceFullObject),
                );
                mergedCandidates.push(filled);
              }
            }
            mergedCandidates.sort((a, b) => a.index - b.index);
            return {
              candidates: mergedCandidates,
              urls: mergedCandidates.map((c) => c.imageUrl),
              provider: 'FLOW_NANO_BANANA_2.1' as const,
              ...(flowCandidates.length < 3 && fallbackReason ? { fallbackReason } : {}),
            };
          }
          fallbackReason =
            fallbackReason ||
            this.flowAutopilot.getStatus?.().lastError ||
            `Flow returned fewer than 3 dedicated ${opts.entityKindLabel} takes`;
        } catch (err: any) {
          fallbackReason = err?.message || String(err);
          this.logger.warn(`Flow Autopilot ${opts.entityKindLabel} concept fallback to AiRegistry: ${fallbackReason}`);
        }
      }
    }

    const paceMs = process.env.NODE_ENV === 'test' ? 10 : 1500;
    const candidates: Array<{
      index: 0 | 1 | 2;
      archetypeLabel: string;
      imageUrl: string;
      s3Key: string | null;
      seed: number;
      providerUsed: string;
      modelUsed: string;
    }> = [];

    for (let i = 0; i < 3; i++) {
      if (i > 0) await new Promise((r) => setTimeout(r, paceMs));
      const item = await this.generateSingleConceptFallbackTake(
        ctx,
        userId,
        opts.modelId,
        opts.archetypes,
        opts.promptSuffix,
        opts.entityKindLabel,
        i as 0 | 1 | 2,
        ctx.seeds[i],
        Boolean(opts.enforceFullObject),
      );
      candidates.push(item);
    }

    return {
      candidates,
      urls: candidates.map((c) => c.imageUrl),
      provider: 'POLLINATIONS_FALLBACK' as const,
      ...(fallbackReason ? { fallbackReason } : {}),
    };
  }

  private async generateSingleConceptCandidateTake(
    ctx: Awaited<ReturnType<StoryboardService['prepareVisualConceptContext']>>,
    userId: string,
    opts: {
      takeIndex?: number;
      seedJitter?: number;
      useFlow?: boolean;
      modelId?: string;
      archetypes: ReadonlyArray<{ label: string; framing: string }>;
      promptSuffix: string;
      entityKindLabel: string;
      enforceFullObject?: boolean;
    },
  ) {
    const idx = ((opts.takeIndex ?? 0) as 0 | 1 | 2);
    const jitter = opts.seedJitter ? Math.abs(Math.floor(opts.seedJitter)) : (Date.now() % 10000) + 1;
    const freshSeed = ((Math.imul(ctx.seeds[idx] + jitter, 1664525) + 1013904223) >>> 0) % 2147483646 + 1;
    let fallbackReason: string | undefined;

    if (opts.useFlow) {
      if (!this.flowAutopilot?.isConnected()) {
        fallbackReason = 'Flow Autopilot session is not connected';
      } else {
        try {
          const archetype = opts.archetypes[idx];
          const flowOut = await this.flowAutopilot.generateImages({
            prompt: this.buildConceptArchetypePrompt(ctx, archetype.framing, opts.promptSuffix),
            count: 1,
            flowProjectUrl: ctx.flowProjectUrl,
            aspectRatio: ctx.aspectRatio,
          });
          const img = flowOut?.images?.[0];
          if (img?.imageUrl) {
            return {
              candidate: {
                index: idx,
                archetypeLabel: archetype.label,
                imageUrl: img.imageUrl,
                s3Key: img.s3Key,
                seed: freshSeed,
                providerUsed: 'FLOW_NANO_BANANA_2.1',
                modelUsed: 'nano-banana-2.1',
              },
              urls: [img.imageUrl],
              provider: 'FLOW_NANO_BANANA_2.1' as const,
            };
          }
          fallbackReason = this.flowAutopilot.getStatus?.().lastError || 'Flow returned empty take';
        } catch (err: any) {
          fallbackReason = err?.message || String(err);
          this.logger.warn(`Flow Autopilot single ${opts.entityKindLabel} take fallback to AiRegistry: ${fallbackReason}`);
        }
      }
    }

    const candidate = await this.generateSingleConceptFallbackTake(
      ctx,
      userId,
      opts.modelId,
      opts.archetypes,
      opts.promptSuffix,
      opts.entityKindLabel,
      idx,
      freshSeed,
      Boolean(opts.enforceFullObject),
    );
    return {
      candidate,
      urls: [candidate.imageUrl],
      provider: 'POLLINATIONS_FALLBACK' as const,
      ...(fallbackReason ? { fallbackReason } : {}),
    };
  }

  async generateLocationConceptArt(
    projectId: string,
    userId: string,
    dto: GenerateLocationConceptArtDto,
  ) {
    const hasCustomPromptTags = !this.isGenericAssetPromptTags(dto.promptTags, dto.name?.trim() || 'Cinematic Location');
    const ctx = await this.prepareVisualConceptContext(projectId, userId, {
      seedNamespace: 'loc',
      primaryRaw: dto.name?.trim() || 'Cinematic Location',
      secondaryRaw: dto.atmosphere?.trim() || 'Atmospheric cinematic environment',
      extraRaw: hasCustomPromptTags ? dto.promptTags : undefined,
      visualStyle: dto.visualStyle,
      aspectRatio: dto.aspectRatio,
      flowProjectUrl: dto.flowProjectUrl,
    });
    const prompt = [
      ctx.cleanPrimary,
      ctx.cleanSecondary,
      ctx.cleanExtra,
      'architectural concept art, wide establishing shot, volumetric lighting, 8k film still',
    ]
      .filter((s) => Boolean(s && s.trim()))
      .join(', ');

    if (dto.useFlowAutopilot === true || dto.useFlow === true) {
      if (!this.flowAutopilot) {
        throw new BadGatewayException('Flow Autopilot service is not available');
      }
      const flowOut = await this.flowAutopilot.generateImages({
        prompt,
        count: 1,
        flowProjectUrl: ctx.flowProjectUrl,
        aspectRatio: ctx.aspectRatio,
      });
      const img = flowOut?.images?.[0];
      if (!img?.imageUrl) {
        const reason =
          this.flowAutopilot.getStatus?.().lastError ||
          'Flow Autopilot returned 0 images for location concept art';
        throw new BadGatewayException(reason);
      }
      return {
        imageUrl: img.imageUrl,
        s3Key: img.s3Key,
        revisedPrompt: prompt,
        source: 'FLOW_AUTOPILOT' as const,
        flowProjectUrl: flowOut.flowProjectUrl || ctx.flowProjectUrl,
      };
    }

    const res = await this.aiRegistry.executeImageGeneration(
      prompt,
      ctx.prismaMedium,
      ctx.aspectRatio,
      userId,
      undefined,
      undefined,
      dto.modelId,
    );
    return {
      imageUrl: res.imageUrl,
      revisedPrompt: (res as any).revisedPrompt || prompt,
      source: 'AI_REGISTRY' as const,
      costUSD: res.costUSD,
      providerUsed: res.providerUsed,
      modelUsed: res.modelUsed,
    };
  }

  async generateLocationConceptCandidates(
    projectId: string,
    userId: string,
    dto: GenerateLocationConceptCandidatesDto,
  ) {
    const resolved = await this.resolveEffectiveAssetConceptFields(projectId, userId, {
      assetType: 'LOCATION',
      name: dto.name,
      description: dto.atmosphere,
      promptTags: dto.promptTags,
      visualStyle: dto.visualStyle,
      fallbackName: 'Cinematic Location',
      fallbackDesc: 'Atmospheric cinematic environment',
    });
    const ctx = await this.prepareVisualConceptContext(projectId, userId, {
      seedNamespace: 'loc',
      primaryRaw: resolved.primaryRaw,
      secondaryRaw: resolved.secondaryRaw,
      extraRaw: resolved.extraRaw,
      visualStyle: dto.visualStyle,
      aspectRatio: dto.aspectRatio,
      flowProjectUrl: dto.flowProjectUrl,
      seedJitter: dto.seedJitter,
    });
    const result = await this.generateConceptCandidatesBatch(ctx, userId, {
      useFlow: dto.useFlowAutopilot === true || dto.useFlow === true,
      modelId: dto.modelId,
      archetypes: StoryboardService.LOCATION_TAKE_ARCHETYPES,
      promptSuffix: 'architectural concept art, 8k film still',
      entityKindLabel: 'location',
    });
    return {
      ...result,
      ...(resolved.craftedPrompt ? { craftedPrompt: resolved.craftedPrompt } : {}),
    };
  }

  async generateSingleLocationConceptCandidate(
    projectId: string,
    userId: string,
    dto: GenerateLocationConceptCandidatesDto,
  ) {
    const resolved = await this.resolveEffectiveAssetConceptFields(projectId, userId, {
      assetType: 'LOCATION',
      name: dto.name,
      description: dto.atmosphere,
      promptTags: dto.promptTags,
      visualStyle: dto.visualStyle,
      fallbackName: 'Cinematic Location',
      fallbackDesc: 'Atmospheric cinematic environment',
    });
    const ctx = await this.prepareVisualConceptContext(projectId, userId, {
      seedNamespace: 'loc',
      primaryRaw: resolved.primaryRaw,
      secondaryRaw: resolved.secondaryRaw,
      extraRaw: resolved.extraRaw,
      visualStyle: dto.visualStyle,
      aspectRatio: dto.aspectRatio,
      flowProjectUrl: dto.flowProjectUrl,
    });
    const result = await this.generateSingleConceptCandidateTake(ctx, userId, {
      takeIndex: dto.takeIndex,
      seedJitter: dto.seedJitter,
      useFlow: dto.useFlowAutopilot === true || dto.useFlow === true,
      modelId: dto.modelId,
      archetypes: StoryboardService.LOCATION_TAKE_ARCHETYPES,
      promptSuffix: 'architectural concept art, 8k film still',
      entityKindLabel: 'location',
    });
    return {
      ...result,
      ...(resolved.craftedPrompt ? { craftedPrompt: resolved.craftedPrompt } : {}),
    };
  }

  async generatePropConceptCandidates(
    projectId: string,
    userId: string,
    dto: GeneratePropConceptCandidatesDto,
  ) {
    const resolved = await this.resolveEffectiveAssetConceptFields(projectId, userId, {
      assetType: 'PROP',
      name: dto.name,
      description: dto.description,
      promptTags: dto.promptTags,
      visualStyle: dto.visualStyle,
      fallbackName: 'Cinematic Prop',
      fallbackDesc: 'Detailed hero prop with intricate craftsmanship',
    });
    const ctx = await this.prepareVisualConceptContext(projectId, userId, {
      seedNamespace: 'prop',
      primaryRaw: resolved.primaryRaw,
      secondaryRaw: resolved.secondaryRaw,
      extraRaw: resolved.extraRaw,
      visualStyle: dto.visualStyle,
      aspectRatio: dto.aspectRatio,
      flowProjectUrl: dto.flowProjectUrl,
      seedJitter: dto.seedJitter,
    });
    const result = await this.generateConceptCandidatesBatch(ctx, userId, {
      useFlow: dto.useFlowAutopilot === true || dto.useFlow === true,
      modelId: dto.modelId,
      archetypes: StoryboardService.PROP_TAKE_ARCHETYPES,
      promptSuffix: 'entire object visible uncropped studio concept art, 8k product still',
      entityKindLabel: 'prop',
      enforceFullObject: true,
    });
    return {
      ...result,
      ...(resolved.craftedPrompt ? { craftedPrompt: resolved.craftedPrompt } : {}),
    };
  }

  async generateSinglePropConceptCandidate(
    projectId: string,
    userId: string,
    dto: GeneratePropConceptCandidatesDto,
  ) {
    const resolved = await this.resolveEffectiveAssetConceptFields(projectId, userId, {
      assetType: 'PROP',
      name: dto.name,
      description: dto.description,
      promptTags: dto.promptTags,
      visualStyle: dto.visualStyle,
      fallbackName: 'Cinematic Prop',
      fallbackDesc: 'Detailed hero prop with intricate craftsmanship',
    });
    const ctx = await this.prepareVisualConceptContext(projectId, userId, {
      seedNamespace: 'prop',
      primaryRaw: resolved.primaryRaw,
      secondaryRaw: resolved.secondaryRaw,
      extraRaw: resolved.extraRaw,
      visualStyle: dto.visualStyle,
      aspectRatio: dto.aspectRatio,
      flowProjectUrl: dto.flowProjectUrl,
    });
    const result = await this.generateSingleConceptCandidateTake(ctx, userId, {
      takeIndex: dto.takeIndex,
      seedJitter: dto.seedJitter,
      useFlow: dto.useFlowAutopilot === true || dto.useFlow === true,
      modelId: dto.modelId,
      archetypes: StoryboardService.PROP_TAKE_ARCHETYPES,
      promptSuffix: 'entire object visible uncropped studio concept art, 8k product still',
      entityKindLabel: 'prop',
      enforceFullObject: true,
    });
    return {
      ...result,
      ...(resolved.craftedPrompt ? { craftedPrompt: resolved.craftedPrompt } : {}),
    };
  }

  async generateTurnaroundFromHero(
    projectId: string,
    userId: string,
    dto: TurnaroundFromHeroDto,
  ) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);
    const project = await this.prisma.project.findUnique({ where: { id: projectId } });
    if (!project) throw new NotFoundException(`Project ${projectId} not found`);

    const name = (dto.name || 'Lead Character').trim();
    const role = (dto.dramaticRole || 'Protagonist').trim();
    const lockKey = dto.characterId || `preview:${projectId}:${name.toLowerCase()}`;
    if (this.inFlightTurnarounds.has(lockKey)) {
      throw new ConflictException(`Hero turnaround generation is already active for ${name}`);
    }

    this.inFlightTurnarounds.add(lockKey);
    try {
      const existingChar = dto.characterId
        ? await this.prisma.character.findUnique({ where: { id: dto.characterId } })
        : null;
      if (dto.characterId && (!existingChar || existingChar.userId !== userId)) {
        throw new NotFoundException(`Character ${dto.characterId} not found`);
      }

      const existingIdentity = existingChar ? decodeVisualIdentityMeta(existingChar.promptTags).metadata : {};
      const effectiveGender = dto.gender ?? existingIdentity.gender;

      const geminiCred = await this.credentialsService
        .findFirstActiveForProvider(userId, ProviderType.GEMINI)
        .catch(() => null);
      const rawTags = stripAllMetadataTags(
        dto.promptConsistencyTags || existingChar?.promptTags || `${name}, ${role}`,
      );
      const englishTags = sanitizeConflictingGenderTokens(
        await translateArabicVisualPrompt(rawTags, geminiCred?.apiKey),
        effectiveGender,
      );

      let heroBuffer: Buffer | null = null;
      let heroMime = 'image/png';
      if (dto.heroS3Key && typeof (this.storage as any).getObjectBuffer === 'function') {
        try {
          const obj = await this.storage.getObjectBuffer(dto.heroS3Key);
          heroBuffer = obj.buffer;
          heroMime = obj.mimeType;
        } catch {
          // Fall back to heroImageUrl fetch inside extractHeroVisualAnchor
        }
      }

      const visionAnchor = await extractHeroVisualAnchor({
        imageBuffer: heroBuffer,
        mimeType: heroMime,
        heroImageUrl: dto.heroImageUrl,
        characterName: name,
        dramaticRole: role,
        consistencyTags: englishTags,
        geminiApiKey: geminiCred?.apiKey,
      });

      const styleKey =
        dto.visualStyle ||
        existingIdentity.medium ||
        existingChar?.visualStyle ||
        project.productionMedium ||
        'LIVE_ACTION';
      const medium = this.mapFoundryStyleToPrismaMedium(styleKey);
      const profile = resolveMediumProfile(styleKey);
      const effectiveOrigin = dto.origin ?? existingIdentity.origin;
      const effectiveAgeGroup = dto.ageGroup ?? existingIdentity.ageGroup;

      const heroSeed = dto.heroSeed || existingIdentity.seed || computeEntityVisualSeed(projectId, name);
      const activeSeed = heroSeed + (dto.seedJitter || 0);
      const angles: ('SIDE_90' | 'BACK')[] =
        dto.targetAngles && dto.targetAngles.length > 0 ? dto.targetAngles : ['SIDE_90', 'BACK'];
      const paceMs = process.env.NODE_ENV === 'test' ? 10 : 1600;

      let sideUrl =
        existingChar?.sideReferenceUrl && existingChar.sideReferenceUrl !== dto.heroImageUrl
          ? existingChar.sideReferenceUrl
          : undefined;
      let sideS3Key: string | undefined;
      let backUrl =
        existingChar?.backReferenceUrl &&
          existingChar.backReferenceUrl !== dto.heroImageUrl &&
          existingChar.backReferenceUrl !== sideUrl
          ? existingChar.backReferenceUrl
          : undefined;
      let backS3Key: string | undefined;
      let lastProvider = 'GEMINI';
      let lastModel = 'default';
      let activeFlowUrl = dto.flowProjectUrl?.trim() || existingIdentity.flowProjectUrl;
      let usedFlow = false;
      let fallbackReason: string | undefined;
      const distinctTurnaroundUrls = new Set<string>([dto.heroImageUrl]);
      if (!angles.includes('SIDE_90') && sideUrl) distinctTurnaroundUrls.add(sideUrl);
      if (!angles.includes('BACK') && backUrl) distinctTurnaroundUrls.add(backUrl);

      for (let i = 0; i < angles.length; i++) {
        if (i > 0) await new Promise((r) => setTimeout(r, paceMs));
        const angle = angles[i];
        const anglePrompt = sanitizeConflictingGenderTokens(
          angle === 'SIDE_90'
            ? this.buildCharacterPromptPrefix(name, role, visionAnchor.sideProfilePrompt)
            : visionAnchor.backViewPrompt,
          effectiveGender,
        );

        let res: {
          imageUrl: string;
          providerUsed?: string;
          modelUsed?: string;
          metadata?: Record<string, any>;
        } | null = null;

        if (dto.useFlowAutopilot === true || dto.useFlow === true) {
          if (!this.flowAutopilot?.isConnected()) {
            fallbackReason = 'Flow Autopilot session is not connected';
          } else {
            const maxFlowAttempts = 2;
            const flowAnglePrompt = sanitizeConflictingGenderTokens(
              angle === 'SIDE_90'
                ? `Single full-frame portrait photograph (no split screen, no multiple panels, no grid, no collage), strict 90-degree lateral side-profile camera shot facing right margin, pure side silhouette of nose, jawline, and single ear, NO front face or eye contact, matching exact identity, hair, and outfit from attached reference image, neutral studio backdrop, 85mm lens, photorealistic. Character details: ${anglePrompt}`
                : `Single full-frame portrait photograph (no split screen, no multiple panels, no grid, no collage), strict 180-degree rear camera shot directly behind the character facing away toward background, showing exclusively the back of the head, rear hairstyle, nape of neck, and back of shoulders and outfit from attached reference image, NO face visible at all, neutral studio backdrop, 85mm lens, photorealistic. Character details: ${anglePrompt}`,
              effectiveGender,
            );

            for (let flowAttempt = 0; flowAttempt < maxFlowAttempts && !res; flowAttempt++) {
              if (flowAttempt > 0) {
                await new Promise((r) => setTimeout(r, process.env.NODE_ENV === 'test' ? 10 : 800));
              }
              try {
                const flowOut = await this.flowAutopilot.generateImages({
                  prompt: flowAnglePrompt,
                  count: 1,
                  referenceImageUrls: [dto.heroImageUrl],
                  flowProjectUrl: activeFlowUrl,
                  aspectRatio: '3:4',
                  exitCharacterStudio: true,
                });
                const flowImg = flowOut?.images?.[0];
                if (flowImg && flowImg.imageUrl && !distinctTurnaroundUrls.has(flowImg.imageUrl)) {
                  if (flowOut?.flowProjectUrl) activeFlowUrl = flowOut.flowProjectUrl;
                  usedFlow = true;
                  res = {
                    imageUrl: flowImg.imageUrl,
                    providerUsed: 'FLOW_NANO_BANANA_2.1',
                    modelUsed: 'nano-banana-2.1',
                    metadata: { s3Key: flowImg.s3Key, provider: 'FLOW_NANO_BANANA_2.1', model: 'nano-banana-2.1' },
                  };
                } else {
                  fallbackReason =
                    (flowImg ? `Flow ${angle} returned duplicate image matching Hero or prior angle` : undefined) ||
                    this.flowAutopilot.getStatus?.().lastError ||
                    `Flow ${angle} returned empty output`;
                }
              } catch (err: any) {
                fallbackReason = err?.message || String(err);
                this.logger.warn(
                  `Flow Autopilot turnaround ${angle} attempt ${flowAttempt + 1}/${maxFlowAttempts} failed: ${fallbackReason}`,
                );
              }
            }
          }
        }

        if (!res) {
          const mediumPrefix = profile.prefix.replace(/,\s*$/, '').trim();
          const styleLabel =
            styleKey && styleKey.toUpperCase() !== profile.key
              ? `${profile.key} (${styleKey}) medium`
              : `${profile.key} medium`;
          const anchorBody =
            angle === 'BACK' && visionAnchor.lightingAndAtmosphere
              ? `${anglePrompt}, ${visionAnchor.lightingAndAtmosphere}`
              : anglePrompt;
          const nonFlowAnglePrompt = sanitizeConflictingGenderTokens(
            `${mediumPrefix}, ${styleLabel}, consistent character hair, silhouette, and costume matching hero reference: ${anchorBody}`,
            effectiveGender,
          );
          res = await this.aiRegistry.executeImageGeneration(
            nonFlowAnglePrompt,
            medium,
            '3:4',
            userId,
            undefined,
            undefined,
            dto.modelId,
            {
              seed: activeSeed,
              angle,
              visualStyle: styleKey,
              origin: effectiveOrigin,
              ageGroup: effectiveAgeGroup,
              gender: effectiveGender,
              preferredModels: profile.preferredModels,
              referenceImageUrl: dto.heroImageUrl,
            },
          );
        }

        lastProvider = res.providerUsed || (res.metadata?.provider as string) || lastProvider;
        lastModel = res.modelUsed || (res.metadata?.model as string) || lastModel;

        if (res.imageUrl && !distinctTurnaroundUrls.has(res.imageUrl)) {
          distinctTurnaroundUrls.add(res.imageUrl);
          if (angle === 'SIDE_90') {
            sideUrl = res.imageUrl;
            sideS3Key = (res.metadata?.s3Key as string) || undefined;
          } else if (angle === 'BACK') {
            backUrl = res.imageUrl;
            backS3Key = (res.metadata?.s3Key as string) || undefined;
          }
        } else if (angle === 'SIDE_90' && res.imageUrl === dto.heroImageUrl) {
          sideUrl = undefined;
          sideS3Key = undefined;
          fallbackReason = fallbackReason || 'SIDE_90 rejected: matched Front 0° Hero URL';
        } else if (angle === 'BACK' && (res.imageUrl === dto.heroImageUrl || res.imageUrl === sideUrl)) {
          backUrl = undefined;
          backS3Key = undefined;
          fallbackReason = fallbackReason || 'BACK rejected: matched Front 0° or Side 90° URL';
        }
      }

      const telemetry = {
        seedUsed: heroSeed,
        providerUsed: lastProvider,
        modelUsed: lastModel,
        visualSignature: visionAnchor.visualSignature,
        backViewSignature: visionAnchor.backViewSignature,
      };
      const urls = [dto.heroImageUrl, sideUrl, backUrl].filter((u): u is string => Boolean(u));
      const provider = usedFlow ? ('FLOW_NANO_BANANA_2.1' as const) : ('POLLINATIONS_FALLBACK' as const);

      if (existingChar) {
        const decoded = decodeVisualIdentityMeta(existingChar.promptTags);
        const encodedPromptTags = encodeVisualIdentityMeta(
          decoded.cleanPromptTags || englishTags,
          {
            origin: effectiveOrigin,
            ageGroup: effectiveAgeGroup,
            gender: effectiveGender,
            medium: styleKey,
            seed: heroSeed,
            visualSignature: visionAnchor.visualSignature,
            backViewSignature: visionAnchor.backViewSignature,
            frontS3Key: dto.heroS3Key || decoded.metadata.frontS3Key,
            sideS3Key: sideS3Key || decoded.metadata.sideS3Key,
            backS3Key: backS3Key || decoded.metadata.backS3Key,
            lastProvider,
            lastModel,
            ...(activeFlowUrl ? { flowProjectUrl: activeFlowUrl } : {}),
          },
        );

        const updated = await this.prisma.character.update({
          where: { id: existingChar.id },
          data: {
            promptTags: encodedPromptTags,
            frontReferenceUrl: dto.heroImageUrl,
            ...(sideUrl ? { sideReferenceUrl: sideUrl } : {}),
            ...(backUrl ? { backReferenceUrl: backUrl } : {}),
          },
        });

        const decorated = decorateVisualEntityWithIdentity(
          updated,
          projectId,
          (k) => this.storage.getPublicUrl(k),
        );

        return {
          character: decorated,
          frontUrl: dto.heroImageUrl,
          sideUrl,
          backUrl,
          seed: heroSeed,
          visionAnchor,
          telemetry,
          urls,
          provider,
          ...(fallbackReason ? { fallbackReason } : {}),
        };
      }

      return {
        frontUrl: dto.heroImageUrl,
        sideUrl,
        backUrl,
        seed: heroSeed,
        visionAnchor,
        telemetry,
        urls,
        provider,
        ...(fallbackReason ? { fallbackReason } : {}),
      };
    } finally {
      this.inFlightTurnarounds.delete(lockKey);
    }
  }

  // -------------------------------------------------------------
  // AETHER-PRIMORDIAL-APEX: 3-ANGLE TURNAROUND & 3-ENGINE DIAGNOSTICS
  // -------------------------------------------------------------

  async generateCharacterTurnaroundPreview(
    projectId: string,
    userId: string,
    dto: TurnaroundPreviewDto,
  ) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);
    const project = await this.prisma.project.findUnique({ where: { id: projectId } });
    if (!project) throw new NotFoundException(`Project ${projectId} not found`);

    const name = (dto.name || 'Lead Character').trim();
    const role = (dto.dramaticRole || 'Protagonist').trim();
    const rawTags = stripAllMetadataTags(dto.promptConsistencyTags || `${name}, ${role}`);
    const geminiCred = await this.credentialsService
      .findFirstActiveForProvider(userId, ProviderType.GEMINI)
      .catch(() => null);
    const englishSignature = await translateArabicVisualPrompt(rawTags, geminiCred?.apiKey);
    const medium = (dto.visualStyle as ProductionMedium) || project.productionMedium || ProductionMedium.PHOTOREALISTIC_CINEMA;
    const seed = computeEntityVisualSeed(projectId, name);
    const baseDesc = `${name}, ${role}, ${englishSignature}`;

    const frontRes = await this.aiRegistry.executeImageGeneration(
      baseDesc,
      medium,
      '1:1',
      userId,
      undefined,
      undefined,
      dto.modelId,
      { seed, angle: 'FRONT', visualStyle: medium },
    );

    await new Promise((r) => setTimeout(r, process.env.NODE_ENV === 'test' ? 10 : 1800));
    const sideRes = await this.aiRegistry.executeImageGeneration(
      baseDesc,
      medium,
      '1:1',
      userId,
      undefined,
      undefined,
      dto.modelId,
      { seed, angle: 'SIDE_90', visualStyle: medium },
    );

    await new Promise((r) => setTimeout(r, process.env.NODE_ENV === 'test' ? 10 : 1800));
    const backRes = await this.aiRegistry.executeImageGeneration(
      baseDesc,
      medium,
      '1:1',
      userId,
      undefined,
      undefined,
      dto.modelId,
      { seed, angle: 'BACK', visualStyle: medium },
    );

    return {
      frontUrl: frontRes.imageUrl,
      sideUrl: sideRes.imageUrl,
      backUrl: backRes.imageUrl,
      frontS3Key: frontRes.metadata?.s3Key || null,
      sideS3Key: sideRes.metadata?.s3Key || null,
      backS3Key: backRes.metadata?.s3Key || null,
      seedUsed: seed,
      providerUsed: frontRes.providerUsed || frontRes.metadata?.provider || 'GEMINI',
      modelUsed: frontRes.modelUsed || frontRes.metadata?.model || 'default',
      visualSignature: englishSignature,
    };
  }

  async generateSavedCharacterTurnaround(
    projectId: string,
    characterId: string,
    userId: string,
  ) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);
    if (this.inFlightTurnarounds.has(characterId)) {
      throw new ConflictException(`3-angle turnaround is already running for Character ${characterId}`);
    }

    const character = await this.prisma.character.findUnique({ where: { id: characterId } });
    if (!character || character.userId !== userId) {
      throw new NotFoundException(`Character ${characterId} not found`);
    }

    this.inFlightTurnarounds.add(characterId);
    try {
      const decoded = decodeVisualIdentityMeta(character.promptTags);
      const preview = await this.generateCharacterTurnaroundPreview(projectId, userId, {
        name: character.name,
        dramaticRole: character.role,
        visualStyle: character.visualStyle || undefined,
        promptConsistencyTags: decoded.cleanPromptTags,
      });

      const encodedPromptTags = encodeVisualIdentityMeta(decoded.cleanPromptTags, {
        seed: preview.seedUsed,
        visualSignature: preview.visualSignature,
        frontS3Key: preview.frontS3Key || undefined,
        sideS3Key: preview.sideS3Key || undefined,
        backS3Key: preview.backS3Key || undefined,
        lastProvider: preview.providerUsed,
        lastModel: preview.modelUsed,
      });

      const updated = await this.prisma.character.update({
        where: { id: characterId },
        data: {
          promptTags: encodedPromptTags,
          frontReferenceUrl: preview.frontUrl,
          sideReferenceUrl: preview.sideUrl,
          backReferenceUrl: preview.backUrl,
        },
      });

      return {
        character: decorateVisualEntityWithIdentity(
          updated,
          projectId,
          (k) => this.storage.getPublicUrl(k),
        ),
        telemetry: {
          seedUsed: preview.seedUsed,
          providerUsed: preview.providerUsed,
          modelUsed: preview.modelUsed,
          visualSignature: preview.visualSignature,
        },
      };
    } finally {
      this.inFlightTurnarounds.delete(characterId);
    }
  }

  async testImagePipeline(
    projectId: string,
    userId: string,
    dto?: DiagnosticImageDto,
  ) {
    await this.projectsService.requireMembership(projectId, userId);
    const startMs = Date.now();
    const prompt =
      dto?.prompt?.trim() ||
      'Weathered Middle Eastern archivist holding an antique brass clock in an Old Cairo limestone workshop at twilight';

    const res = await this.aiRegistry.executeImageGeneration(
      prompt,
      ProductionMedium.PHOTOREALISTIC_CINEMA,
      '16:9',
      userId,
      undefined,
      undefined,
      dto?.modelId,
    );

    return {
      ok: true,
      providerUsed: res.providerUsed || res.metadata?.provider || 'UNKNOWN',
      modelUsed: res.modelUsed || res.metadata?.model || 'default',
      seedUsed: res.seedUsed || res.metadata?.seed || 0,
      latencyMs: Date.now() - startMs,
      isFallback: Boolean(res.isFallback),
      previewDataUrl: res.imageUrl,
    };
  }

  async testAllEngines(projectId: string, userId: string) {
    await this.projectsService.requireMembership(projectId, userId);

    const textProbe = (async () => {
      const start = Date.now();
      try {
        const res = await this.aiRegistry.executeTextGeneration(
          userId,
          'Reply in 3 words.',
          'CineCraft health check.',
          { expectJson: false },
        );
        return {
          status: 'READY',
          provider: res.providerUsed,
          model: res.modelUsed,
          latencyMs: Date.now() - start,
        };
      } catch (err: any) {
        return {
          status: 'ERROR',
          provider: 'NONE',
          model: 'none',
          latencyMs: Date.now() - start,
          error: err?.message || String(err),
        };
      }
    })();

    const imageProbe = (async () => {
      try {
        const res = await this.testImagePipeline(projectId, userId, {});
        return {
          status: res.isFallback ? 'FALLBACK_READY' : 'READY',
          provider: res.providerUsed,
          model: res.modelUsed,
          seedUsed: res.seedUsed,
          latencyMs: res.latencyMs,
          previewUrl: res.previewDataUrl,
        };
      } catch (err: any) {
        return {
          status: 'ERROR',
          provider: 'NONE',
          model: 'none',
          latencyMs: 0,
          error: err?.message || String(err),
        };
      }
    })();

    const ttsProbe = (async () => {
      const start = Date.now();
      try {
        const geminiCred = await this.credentialsService
          .findFirstActiveForProvider(userId, ProviderType.GEMINI)
          .catch(() => null);
        const key = geminiCred?.apiKey || process.env.GEMINI_API_KEY || '';
        if (!key) {
          return {
            status: 'UNCONFIGURED',
            provider: 'GEMINI_TTS',
            model: 'gemini-2.5-flash-preview-tts',
            voicesAvailable: GEMINI_VOICE_CATALOG.length,
            latencyMs: Date.now() - start,
          };
        }
        const res = await synthesizeWithGeminiTts(key, 'Studio voice check.', { name: 'Charon' }, { voiceName: 'Charon' });
        return {
          status: 'READY',
          provider: 'GEMINI_TTS',
          model: res.modelUsed,
          voicesAvailable: GEMINI_VOICE_CATALOG.length,
          latencyMs: Date.now() - start,
        };
      } catch (err: any) {
        return {
          status: 'ERROR',
          provider: 'GEMINI_TTS',
          model: 'gemini-2.5-flash-preview-tts',
          voicesAvailable: GEMINI_VOICE_CATALOG.length,
          latencyMs: Date.now() - start,
          error: err?.message || String(err),
        };
      }
    })();

    const [text, image, tts] = await Promise.all([textProbe, imageProbe, ttsProbe]);
    return { text, image, tts, checkedAt: new Date().toISOString() };
  }
}
