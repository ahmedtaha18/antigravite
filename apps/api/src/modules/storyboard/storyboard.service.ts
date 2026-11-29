import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectsService } from '../projects/projects.service';
import { AiRegistryService } from '../ai-engine/ai-registry.service';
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
import {
  JobStatus,
  Prisma,
  ProductionMedium,
  StemCategory,
  UserRole,
  VocalStyle,
  VoiceAgeGroup,
  VoiceCategory,
} from '@prisma/client';

@Injectable()
export class StoryboardService {
  private readonly logger = new Logger(StoryboardService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly projectsService: ProjectsService,
    private readonly aiRegistry: AiRegistryService,
  ) {}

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
      ? `Location & Atmosphere: "${boundLocation.name}" — ${boundLocation.atmosphere}, ${boundLocation.promptTags}`
      : '';

    // Layer 3: Cast & Wardrobe Consistency
    const castLayer =
      boundCharacters.length > 0
        ? `Cast & Wardrobe Consistency: ${boundCharacters
            .map(
              (c) =>
                `${c.name} (${c.role}): ${c.promptTags}${c.loraToken ? ` ${c.loraToken}` : ''}`,
            )
            .join('; ')}`
        : '';

    // Layer 4: Hero Props
    const propsLayer =
      boundProps.length > 0
        ? `Hero Props: ${boundProps.map((p) => `${p.name} (${p.description}, ${p.promptTags})`).join('; ')}`
        : '';

    // Layer 5: Performance & Dialogue
    const dialogueText = shot.spokenDialogue || scene.dialogue || '';
    const performanceParts = [
      shot.emotionDirection ? `Emotion: ${shot.emotionDirection}` : '',
      boundVoiceProfile ? `Voice Profile: ${boundVoiceProfile.name} (${boundVoiceProfile.vocalTraits || boundVoiceProfile.vocalStyle})` : '',
      dialogueText ? `Spoken Context: "${dialogueText.slice(0, 180)}"` : '',
    ].filter(Boolean);
    const performanceLayer =
      performanceParts.length > 0 ? `Performance & Dialogue: ${performanceParts.join(' | ')}` : '';

    const compiledPrompt = [
      framingLayer,
      shot.refinedPrompt,
      locationLayer,
      castLayer,
      propsLayer,
      performanceLayer,
    ]
      .filter(Boolean)
      .join('\n');

    return {
      shotId: shot.id,
      productionMedium: medium,
      compiledPrompt,
      guidedPrompt: compiledPrompt,
      rawUserPrompt: shot.refinedPrompt || '',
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

      const existingId = charMap.get(key);
      if (existingId) {
        await this.prisma.character.update({
          where: { id: existingId },
          data: {
            role: (ch.role || 'Cast Member').trim(),
            promptTags: tags || name,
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
            promptTags: tags || name,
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
    } catch {}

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
}
