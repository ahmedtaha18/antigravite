import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException, ConflictException, NotFoundException } from '@nestjs/common';
import { ProjectsService } from './projects.service';
import { PrismaService } from '../prisma/prisma.service';
import { UserRole, AspectRatio, TrackType } from '@prisma/client';

describe('ProjectsService & Versioning', () => {
  let service: ProjectsService;

  const mockProject = {
    id: 'project-uuid-100',
    title: 'Interstellar Voyage',
    genre: 'Sci-Fi',
    logline: 'Mankind was born on Earth. It was never meant to die here.',
    aspectRatio: AspectRatio.CINEMASCOPE_239,
    masterColorLut: 'teal-orange',
    budgetCapUSD: 25.0,
    currentSpendUSD: 0.0,
    createdAt: new Date(),
    updatedAt: new Date(),
    members: [{ id: 'member-1', userId: 'director-user-id', role: UserRole.DIRECTOR }],
    characters: [],
    locations: [],
    props: [],
    scenes: [],
    timelineTracks: [],
  };

  const mockPrismaService = {
    project: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    projectMember: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      count: jest.fn(),
    },
    projectVersion: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
    },
    user: {
      findUnique: jest.fn(),
    },
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProjectsService,
        { provide: PrismaService, useValue: mockPrismaService },
      ],
    }).compile();

    service = module.get<ProjectsService>(ProjectsService);
  });

  describe('Project Creation', () => {
    it('should create project with DIRECTOR owner membership and default tracks', async () => {
      mockPrismaService.project.create.mockResolvedValue(mockProject);

      const result = await service.create('director-user-id', {
        title: 'Interstellar Voyage',
        genre: 'Sci-Fi',
        budgetCapUSD: 25.0,
      });

      expect(result.id).toBe('project-uuid-100');
      expect(mockPrismaService.project.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            title: 'Interstellar Voyage',
            members: expect.objectContaining({
              create: expect.objectContaining({
                userId: 'director-user-id',
                role: UserRole.DIRECTOR,
              }),
            }),
            timelineTracks: expect.objectContaining({
              create: expect.arrayContaining([
                expect.objectContaining({ trackType: TrackType.VIDEO_V1 }),
                expect.objectContaining({ trackType: TrackType.AUDIO_A1 }),
              ]),
            }),
          }),
        }),
      );
    });
  });

  describe('Membership and Permissions', () => {
    it('should allow project access to members', async () => {
      mockPrismaService.projectMember.findUnique.mockResolvedValue({
        id: 'member-1',
        userId: 'director-user-id',
        projectId: 'project-uuid-100',
        role: UserRole.DIRECTOR,
      });
      mockPrismaService.project.findUnique.mockResolvedValue(mockProject);

      const project = await service.findOne('project-uuid-100', 'director-user-id');
      expect(project.id).toBe('project-uuid-100');
    });

    it('should reject access to non-members with ForbiddenException', async () => {
      mockPrismaService.projectMember.findUnique.mockResolvedValue(null);

      await expect(service.findOne('project-uuid-100', 'intruder-user-id')).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('Immutable Snapshot Versioning', () => {
    it('should create an immutable snapshot version with full project graph', async () => {
      mockPrismaService.user.findUnique.mockResolvedValue({ role: UserRole.DIRECTOR });
      mockPrismaService.projectMember.findUnique.mockResolvedValue({
        userId: 'director-user-id',
        projectId: 'project-uuid-100',
        role: UserRole.DIRECTOR,
      });
      mockPrismaService.projectVersion.findFirst.mockResolvedValue(null);
      mockPrismaService.project.findUnique.mockResolvedValue(mockProject);

      const expectedVersion = {
        id: 'version-uuid-1',
        projectId: 'project-uuid-100',
        versionTag: 'v1.0.0-rough-cut',
        description: 'First assembly cut',
        snapshot: { versionTag: 'v1.0.0-rough-cut' },
        createdAt: new Date(),
      };
      mockPrismaService.projectVersion.create.mockResolvedValue(expectedVersion);

      const result = await service.createVersion('project-uuid-100', 'director-user-id', {
        versionTag: 'v1.0.0-rough-cut',
        description: 'First assembly cut',
      });

      expect(result.versionTag).toBe('v1.0.0-rough-cut');
      expect(mockPrismaService.projectVersion.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            projectId: 'project-uuid-100',
            versionTag: 'v1.0.0-rough-cut',
            snapshot: expect.any(Object),
          }),
        }),
      );
    });

    it('should prevent duplicate version tags with ConflictException', async () => {
      mockPrismaService.user.findUnique.mockResolvedValue({ role: UserRole.DIRECTOR });
      mockPrismaService.projectMember.findUnique.mockResolvedValue({
        userId: 'director-user-id',
        projectId: 'project-uuid-100',
        role: UserRole.DIRECTOR,
      });
      mockPrismaService.projectVersion.findFirst.mockResolvedValue({
        id: 'existing-version-id',
        versionTag: 'v1.0.0-rough-cut',
      });

      await expect(
        service.createVersion('project-uuid-100', 'director-user-id', {
          versionTag: 'v1.0.0-rough-cut',
        }),
      ).rejects.toThrow(ConflictException);
    });
  });
});
