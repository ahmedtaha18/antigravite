import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { VaultsService } from './vaults.service';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { ProjectsService } from '../projects/projects.service';
import { AiRegistryService } from '../ai-engine/ai-registry.service';
import { UserRole } from '@prisma/client';

describe('VaultsService & Cross-Project Bible', () => {
  let service: VaultsService;

  const mockCharacter = {
    id: 'char-1',
    userId: 'user-director-1',
    name: 'J. Robert Oppenheimer',
    role: 'Lead Theoretical Physicist',
    promptTags: 'thin face, piercing blue eyes, pork pie hat, 1940s tailored suit',
    createdAt: new Date(),
    updatedAt: new Date(),
    projects: [],
  };

  const mockLocation = {
    id: 'loc-1',
    userId: 'user-director-1',
    name: 'Los Alamos Trinity Test Site',
    atmosphere: 'Vast desolate desert under an ominous dawn sky',
    promptTags: 'desert plains, wooden steel tower, dawn light, dramatic clouds',
    createdAt: new Date(),
    updatedAt: new Date(),
    projects: [],
  };

  const mockProp = {
    id: 'prop-1',
    userId: 'user-director-1',
    name: 'Gadget Detonator Box',
    description: 'Black bakelite box with rotary arming switch and analog voltmeter',
    promptTags: 'vintage electronics, bakelite casing, dial meters',
    createdAt: new Date(),
    updatedAt: new Date(),
    projects: [],
  };

  const mockPrismaService = {
    character: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    location: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    prop: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    project: {
      update: jest.fn(),
    },
  };

  const mockStorageService = {
    generatePresignedUploadUrl: jest.fn(async (key: string, mime: string) => ({
      uploadUrl: `http://localhost:9000/cinecraft-assets/${key}?signature=mock`,
      s3Key: key,
      publicUrl: `http://localhost:9000/cinecraft-assets/${key}`,
    })),
  };

  const mockProjectsService = {
    requireRole: jest.fn(async () => ({ role: UserRole.DIRECTOR })),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        VaultsService,
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: StorageService, useValue: mockStorageService },
        { provide: ProjectsService, useValue: mockProjectsService },
        { provide: AiRegistryService, useValue: { executeImageGeneration: jest.fn() } },
      ],
    }).compile();

    service = module.get<VaultsService>(VaultsService);
  });

  describe('User-Owned Vault Creation', () => {
    it('should create a Character owned by the user with consistency prompt tags', async () => {
      mockPrismaService.character.create.mockResolvedValue(mockCharacter);

      const result = await service.createCharacter('user-director-1', {
        name: 'J. Robert Oppenheimer',
        role: 'Lead Theoretical Physicist',
        promptTags: 'thin face, piercing blue eyes, pork pie hat, 1940s tailored suit',
      });

      expect(result.id).toBe('char-1');
      expect(result.name).toBe('J. Robert Oppenheimer');
      expect(mockPrismaService.character.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            userId: 'user-director-1',
            name: 'J. Robert Oppenheimer',
          }),
        }),
      );
    });

    it('should create a Location and Prop in the global Bible', async () => {
      mockPrismaService.location.create.mockResolvedValue(mockLocation);
      mockPrismaService.prop.create.mockResolvedValue(mockProp);

      const loc = await service.createLocation('user-director-1', {
        name: 'Los Alamos Trinity Test Site',
        atmosphere: 'Vast desolate desert under an ominous dawn sky',
        promptTags: 'desert plains, wooden steel tower',
      });

      const prop = await service.createProp('user-director-1', {
        name: 'Gadget Detonator Box',
        description: 'Black bakelite box with rotary arming switch',
        promptTags: 'vintage electronics, bakelite casing',
      });

      expect(loc.id).toBe('loc-1');
      expect(prop.id).toBe('prop-1');
    });
  });

  describe('Cross-Project Reusable Linking', () => {
    it('should link a single Character to Project A without duplication', async () => {
      mockPrismaService.character.findUnique.mockResolvedValue(mockCharacter);
      mockPrismaService.project.update.mockResolvedValue({
        id: 'project-A',
        title: 'Project Alpha',
        characters: [mockCharacter],
      });

      const linked = await service.linkCharacterToProject('project-A', 'char-1', 'user-director-1');

      expect(mockPrismaService.project.update).toHaveBeenCalledWith({
        where: { id: 'project-A' },
        data: {
          characters: {
            connect: { id: 'char-1' },
          },
        },
        select: expect.any(Object),
      });
      expect(linked.characters).toHaveLength(1);
    });

    it('should link the SAME Character to Project B concurrently (many-to-many reuse)', async () => {
      mockPrismaService.character.findUnique.mockResolvedValue(mockCharacter);
      mockPrismaService.project.update.mockResolvedValue({
        id: 'project-B',
        title: 'Project Beta',
        characters: [mockCharacter],
      });

      const linked = await service.linkCharacterToProject('project-B', 'char-1', 'user-director-1');

      expect(mockPrismaService.project.update).toHaveBeenCalledWith({
        where: { id: 'project-B' },
        data: {
          characters: {
            connect: { id: 'char-1' },
          },
        },
        select: expect.any(Object),
      });
      expect(linked.characters).toHaveLength(1);
    });

    it('should unlink Character from Project A without deleting it from Vault', async () => {
      mockPrismaService.project.update.mockResolvedValue({});

      const result = await service.unlinkCharacterFromProject('project-A', 'char-1', 'user-director-1');

      expect(result.message).toContain('unlinked');
      expect(mockPrismaService.project.update).toHaveBeenCalledWith({
        where: { id: 'project-A' },
        data: {
          characters: {
            disconnect: { id: 'char-1' },
          },
        },
      });
      // Ensure character itself was NOT deleted from table
      expect(mockPrismaService.character.delete).not.toHaveBeenCalled();
    });
  });

  describe('Presigned S3 Uploads', () => {
    it('should generate a presigned upload URL using StorageService', async () => {
      const result = await service.generatePresignedUpload('user-director-1', {
        filename: 'oppenheimer_reference.jpg',
        mimeType: 'image/jpeg',
        entityType: 'characters',
      });

      expect(result.uploadUrl).toBeDefined();
      expect(result.s3Key).toContain('vaults/user-director-1/characters/');
      expect(result.publicUrl).toBeDefined();
    });
  });
});
