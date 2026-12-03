import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { ProjectsService } from '../projects/projects.service';
import { AiRegistryService } from '../ai-engine/ai-registry.service';
import { CreateCharacterDto } from './dto/create-character.dto';
import { UpdateCharacterDto } from './dto/update-character.dto';
import { CreateLocationDto } from './dto/create-location.dto';
import { UpdateLocationDto } from './dto/update-location.dto';
import { CreatePropDto } from './dto/create-prop.dto';
import { UpdatePropDto } from './dto/update-prop.dto';
import { PresignedUploadDto } from './dto/presigned-upload.dto';
import { GenerateVaultImageDto } from './dto/generate-vault-image.dto';
import { ProductionMedium, UserRole } from '@prisma/client';
import { randomUUID } from 'crypto';

import { CreateVoiceProfileDto } from './dto/create-voice-profile.dto';
import { UpdateVoiceProfileDto } from './dto/update-voice-profile.dto';
import {
  decodeCastingMetadata,
  decorateVoiceProfileWithCasting,
  encodeCastingMetadata,
} from '../ai-engine/gemini-tts.helper';
import {
  decodeVisualIdentityMeta,
  decorateVisualEntityWithIdentity,
  encodeVisualIdentityMeta,
} from '../ai-engine/image-prompt.helper';

@Injectable()
export class VaultsService {
  private readonly logger = new Logger(VaultsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly projectsService: ProjectsService,
    private readonly aiRegistry: AiRegistryService,
  ) {}

  // -------------------------------------------------------------
  // VOICE & CREATURE CASTING (USER-OWNED)
  // -------------------------------------------------------------

  async createVoiceProfile(userId: string, dto: CreateVoiceProfileDto) {
    return this.prisma.voiceProfile.create({
      data: {
        userId,
        name: dto.name.trim(),
        category: dto.category,
        ageGroup: dto.ageGroup,
        gender: dto.gender?.trim(),
        language: dto.language || 'en-US',
        dialect: dto.dialect?.trim(),
        vocalStyle: dto.vocalStyle,
        vocalTraits: dto.vocalTraits?.trim(),
        providerVoiceMappings: dto.providerVoiceMappings ?? undefined,
        cloneSampleAssetId: dto.cloneSampleAssetId,
      },
    });
  }

  async findVoiceProfiles(userId: string) {
    const list = await this.prisma.voiceProfile.findMany({
      where: { userId },
      orderBy: { updatedAt: 'desc' },
      include: {
        _count: { select: { characters: true } },
      },
    });
    return list.map((v) => decorateVoiceProfileWithCasting(v, (k) => this.storage.getPublicUrl(k)));
  }

  async findVoiceProfile(userId: string, id: string) {
    const voice = await this.prisma.voiceProfile.findUnique({
      where: { id },
      include: { characters: true },
    });

    if (!voice || voice.userId !== userId) {
      throw new NotFoundException(`Voice profile ${id} not found`);
    }

    return decorateVoiceProfileWithCasting(voice, (k) => this.storage.getPublicUrl(k));
  }

  async updateVoiceProfile(userId: string, id: string, dto: UpdateVoiceProfileDto) {
    const existing = await this.findVoiceProfile(userId, id);
    const decoded = decodeCastingMetadata(existing.vocalTraits);
    const nextVocalTraits =
      dto.vocalTraits !== undefined
        ? Object.keys(decoded.metadata).length > 0
          ? encodeCastingMetadata(dto.vocalTraits.trim(), decoded.metadata)
          : dto.vocalTraits.trim()
        : undefined;

    const updated = await this.prisma.voiceProfile.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        category: dto.category,
        ageGroup: dto.ageGroup,
        gender: dto.gender?.trim(),
        language: dto.language,
        dialect: dto.dialect?.trim(),
        vocalStyle: dto.vocalStyle,
        vocalTraits: nextVocalTraits,
        providerVoiceMappings: dto.providerVoiceMappings ?? undefined,
        cloneSampleAssetId: dto.cloneSampleAssetId,
      },
    });
    return decorateVoiceProfileWithCasting(updated, (k) => this.storage.getPublicUrl(k));
  }

  async deleteVoiceProfile(userId: string, id: string) {
    await this.findVoiceProfile(userId, id);

    await this.prisma.voiceProfile.delete({
      where: { id },
    });

    return { message: `Voice profile ${id} deleted successfully` };
  }

  // -------------------------------------------------------------
  // CHARACTERS (USER-OWNED)
  // -------------------------------------------------------------

  async createCharacter(userId: string, dto: CreateCharacterDto) {
    const hasIdentityFields = Boolean(dto.origin || dto.ageGroup || dto.gender || dto.medium);
    const encodedPromptTags = hasIdentityFields
      ? encodeVisualIdentityMeta(dto.promptTags.trim(), {
          origin: dto.origin?.trim(),
          ageGroup: dto.ageGroup?.trim(),
          gender: dto.gender?.trim(),
          medium: dto.medium?.trim() || dto.visualStyle,
        })
      : dto.promptTags.trim();

    const created = await this.prisma.character.create({
      data: {
        userId,
        name: dto.name.trim(),
        role: dto.role.trim(),
        bio: dto.bio?.trim(),
        promptTags: encodedPromptTags,
        visualStyle: dto.visualStyle,
        frontReferenceUrl: dto.frontReferenceUrl?.trim(),
        sideReferenceUrl: dto.sideReferenceUrl?.trim(),
        backReferenceUrl: dto.backReferenceUrl?.trim(),
        loraToken: dto.loraToken?.trim(),
        defaultVoiceProfileId: dto.defaultVoiceProfileId,
        voiceId: dto.voiceId?.trim(),
        voiceName: dto.voiceName?.trim(),
        avatarUrl: dto.avatarUrl?.trim(),
      },
      include: {
        voiceProfile: true,
        projects: {
          select: { id: true, title: true },
        },
      },
    });
    return decorateVisualEntityWithIdentity(created, userId, (k) => this.storage.getPublicUrl(k));
  }

  async findCharacters(userId: string) {
    const list = await this.prisma.character.findMany({
      where: { userId },
      orderBy: { updatedAt: 'desc' },
      include: {
        projects: {
          select: { id: true, title: true },
        },
        _count: {
          select: { projects: true, scenes: true },
        },
      },
    });
    return list.map((c) =>
      decorateVisualEntityWithIdentity(c, c.projects?.[0]?.id || userId, (k) => this.storage.getPublicUrl(k)),
    );
  }

  async findCharacter(userId: string, characterId: string) {
    const character = await this.prisma.character.findUnique({
      where: { id: characterId },
      include: {
        projects: {
          select: { id: true, title: true },
        },
      },
    });

    if (!character || character.userId !== userId) {
      throw new NotFoundException(`Character ${characterId} not found`);
    }

    return decorateVisualEntityWithIdentity(
      character,
      character.projects?.[0]?.id || userId,
      (k) => this.storage.getPublicUrl(k),
    );
  }

  async updateCharacter(userId: string, characterId: string, dto: UpdateCharacterDto) {
    const existing = await this.findCharacter(userId, characterId);
    const decoded = decodeVisualIdentityMeta(existing.promptTags);
    const mergedMeta = {
      ...decoded.metadata,
      ...(dto.origin !== undefined ? { origin: dto.origin?.trim() || undefined } : {}),
      ...(dto.ageGroup !== undefined ? { ageGroup: dto.ageGroup?.trim() || undefined } : {}),
      ...(dto.gender !== undefined ? { gender: dto.gender?.trim() || undefined } : {}),
      ...(dto.medium !== undefined ? { medium: dto.medium?.trim() || undefined } : {}),
    };
    const hasMeta = Object.values(mergedMeta).some((v) => v !== undefined && v !== null && v !== '');
    const baseTags = dto.promptTags !== undefined ? dto.promptTags.trim() : decoded.cleanPromptTags;
    const nextPromptTags =
      dto.promptTags !== undefined ||
      dto.origin !== undefined ||
      dto.ageGroup !== undefined ||
      dto.gender !== undefined ||
      dto.medium !== undefined
        ? hasMeta
          ? encodeVisualIdentityMeta(baseTags, mergedMeta)
          : baseTags
        : undefined;

    const updated = await this.prisma.character.update({
      where: { id: characterId },
      data: {
        name: dto.name?.trim(),
        role: dto.role?.trim(),
        bio: dto.bio?.trim(),
        promptTags: nextPromptTags,
        visualStyle: dto.visualStyle,
        frontReferenceUrl: dto.frontReferenceUrl?.trim(),
        sideReferenceUrl: dto.sideReferenceUrl?.trim(),
        backReferenceUrl: dto.backReferenceUrl?.trim(),
        loraToken: dto.loraToken?.trim(),
        defaultVoiceProfileId: dto.defaultVoiceProfileId,
        voiceId: dto.voiceId?.trim(),
        voiceName: dto.voiceName?.trim(),
        avatarUrl: dto.avatarUrl?.trim(),
      },
      include: { voiceProfile: true },
    });
    return decorateVisualEntityWithIdentity(updated, userId, (k) => this.storage.getPublicUrl(k));
  }

  async deleteCharacter(userId: string, characterId: string) {
    await this.findCharacter(userId, characterId);

    await this.prisma.character.delete({
      where: { id: characterId },
    });

    return { message: `Character ${characterId} deleted successfully` };
  }

  // -------------------------------------------------------------
  // LOCATIONS (USER-OWNED)
  // -------------------------------------------------------------

  async createLocation(userId: string, dto: CreateLocationDto) {
    return this.prisma.location.create({
      data: {
        userId,
        name: dto.name.trim(),
        atmosphere: dto.atmosphere.trim(),
        promptTags: dto.promptTags.trim(),
        visualStyle: dto.visualStyle,
        acousticProfile: dto.acousticProfile ?? undefined,
        dayVariantUrl: dto.dayVariantUrl?.trim(),
        nightVariantUrl: dto.nightVariantUrl?.trim(),
      },
      include: {
        projects: {
          select: { id: true, title: true },
        },
      },
    });
  }

  async findLocations(userId: string) {
    const list = await this.prisma.location.findMany({
      where: { userId },
      orderBy: { updatedAt: 'desc' },
      include: {
        projects: {
          select: { id: true, title: true },
        },
        _count: {
          select: { projects: true, scenes: true },
        },
      },
    });
    return list.map((l) =>
      decorateVisualEntityWithIdentity(l, l.projects?.[0]?.id || userId, (k) => this.storage.getPublicUrl(k)),
    );
  }

  async findLocation(userId: string, locationId: string) {
    const location = await this.prisma.location.findUnique({
      where: { id: locationId },
      include: {
        projects: {
          select: { id: true, title: true },
        },
      },
    });

    if (!location || location.userId !== userId) {
      throw new NotFoundException(`Location ${locationId} not found`);
    }

    return decorateVisualEntityWithIdentity(
      location,
      location.projects?.[0]?.id || userId,
      (k) => this.storage.getPublicUrl(k),
    );
  }

  async updateLocation(userId: string, locationId: string, dto: UpdateLocationDto) {
    const existing = await this.findLocation(userId, locationId);
    const decoded = decodeVisualIdentityMeta(existing.promptTags);
    const nextPromptTags =
      dto.promptTags !== undefined
        ? Object.keys(decoded.metadata).length > 0
          ? encodeVisualIdentityMeta(dto.promptTags.trim(), decoded.metadata)
          : dto.promptTags.trim()
        : undefined;

    const updated = await this.prisma.location.update({
      where: { id: locationId },
      data: {
        name: dto.name?.trim(),
        atmosphere: dto.atmosphere?.trim(),
        promptTags: nextPromptTags,
        visualStyle: dto.visualStyle,
        acousticProfile: dto.acousticProfile ?? undefined,
        dayVariantUrl: dto.dayVariantUrl?.trim(),
        nightVariantUrl: dto.nightVariantUrl?.trim(),
      },
    });
    return decorateVisualEntityWithIdentity(updated, userId, (k) => this.storage.getPublicUrl(k));
  }

  async deleteLocation(userId: string, locationId: string) {
    await this.findLocation(userId, locationId);

    await this.prisma.location.delete({
      where: { id: locationId },
    });

    return { message: `Location ${locationId} deleted successfully` };
  }

  // -------------------------------------------------------------
  // PROPS (USER-OWNED)
  // -------------------------------------------------------------

  async createProp(userId: string, dto: CreatePropDto) {
    return this.prisma.prop.create({
      data: {
        userId,
        name: dto.name.trim(),
        description: dto.description.trim(),
        promptTags: dto.promptTags.trim(),
        referenceUrl: dto.referenceUrl?.trim(),
      },
      include: {
        projects: {
          select: { id: true, title: true },
        },
      },
    });
  }

  async findProps(userId: string) {
    return this.prisma.prop.findMany({
      where: { userId },
      orderBy: { updatedAt: 'desc' },
      include: {
        projects: {
          select: { id: true, title: true },
        },
        _count: {
          select: { projects: true },
        },
      },
    });
  }

  async findProp(userId: string, propId: string) {
    const prop = await this.prisma.prop.findUnique({
      where: { id: propId },
      include: {
        projects: {
          select: { id: true, title: true },
        },
      },
    });

    if (!prop || prop.userId !== userId) {
      throw new NotFoundException(`Prop ${propId} not found`);
    }

    return prop;
  }

  async updateProp(userId: string, propId: string, dto: UpdatePropDto) {
    await this.findProp(userId, propId);

    return this.prisma.prop.update({
      where: { id: propId },
      data: {
        name: dto.name?.trim(),
        description: dto.description?.trim(),
        promptTags: dto.promptTags?.trim(),
        referenceUrl: dto.referenceUrl?.trim(),
      },
    });
  }

  async deleteProp(userId: string, propId: string) {
    await this.findProp(userId, propId);

    await this.prisma.prop.delete({
      where: { id: propId },
    });

    return { message: `Prop ${propId} deleted successfully` };
  }

  // -------------------------------------------------------------
  // CROSS-PROJECT LINKING & UNLINKING
  // -------------------------------------------------------------

  async linkCharacterToProject(projectId: string, characterId: string, userId: string) {
    await this.findCharacter(userId, characterId);
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    return this.prisma.project.update({
      where: { id: projectId },
      data: {
        characters: {
          connect: { id: characterId },
        },
      },
      select: {
        id: true,
        title: true,
        characters: { where: { id: characterId } },
      },
    });
  }

  async unlinkCharacterFromProject(projectId: string, characterId: string, userId: string) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    await this.prisma.project.update({
      where: { id: projectId },
      data: {
        characters: {
          disconnect: { id: characterId },
        },
      },
    });

    return { message: `Character ${characterId} unlinked from project ${projectId}` };
  }

  async linkLocationToProject(projectId: string, locationId: string, userId: string) {
    await this.findLocation(userId, locationId);
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    return this.prisma.project.update({
      where: { id: projectId },
      data: {
        locations: {
          connect: { id: locationId },
        },
      },
      select: {
        id: true,
        title: true,
        locations: { where: { id: locationId } },
      },
    });
  }

  async unlinkLocationFromProject(projectId: string, locationId: string, userId: string) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    await this.prisma.project.update({
      where: { id: projectId },
      data: {
        locations: {
          disconnect: { id: locationId },
        },
      },
    });

    return { message: `Location ${locationId} unlinked from project ${projectId}` };
  }

  async linkPropToProject(projectId: string, propId: string, userId: string) {
    await this.findProp(userId, propId);
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    return this.prisma.project.update({
      where: { id: projectId },
      data: {
        props: {
          connect: { id: propId },
        },
      },
      select: {
        id: true,
        title: true,
        props: { where: { id: propId } },
      },
    });
  }

  async unlinkPropFromProject(projectId: string, propId: string, userId: string) {
    await this.projectsService.requireRole(projectId, userId, [
      UserRole.DIRECTOR,
      UserRole.EDITOR,
      UserRole.ADMIN,
    ]);

    await this.prisma.project.update({
      where: { id: projectId },
      data: {
        props: {
          disconnect: { id: propId },
        },
      },
    });

    return { message: `Prop ${propId} unlinked from project ${projectId}` };
  }

  // -------------------------------------------------------------
  // PRESIGNED S3 UPLOAD HELPER
  // -------------------------------------------------------------

  async generatePresignedUpload(userId: string, dto: PresignedUploadDto) {
    const cleanFilename = dto.filename.replace(/[^a-zA-Z0-9.-]/g, '_');
    const s3Key = `vaults/${userId}/${dto.entityType}/${Date.now()}-${randomUUID().slice(0, 8)}-${cleanFilename}`;

    return this.storage.generatePresignedUploadUrl(s3Key, dto.mimeType, 900);
  }

  async generateVaultImage(userId: string, dto: GenerateVaultImageDto) {
    return this.aiRegistry.executeImageGeneration(
      dto.prompt,
      dto.medium ?? ProductionMedium.PHOTOREALISTIC_CINEMA,
      dto.aspectRatio ?? '1:1',
      userId,
      dto.provider,
      dto.credentialId,
      dto.modelId,
    );
  }
}
