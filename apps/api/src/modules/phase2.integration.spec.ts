import { Test, TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './prisma/prisma.module';
import { RedisModule } from './redis/redis.module';
import { StorageModule } from './storage/storage.module';
import { AuthModule } from './auth/auth.module';
import { ProjectsModule } from './projects/projects.module';
import { VaultsModule } from './vaults/vaults.module';
import { AuthService } from './auth/auth.service';
import { ProjectsService } from './projects/projects.service';
import { VaultsService } from './vaults/vaults.service';
import { PrismaService } from './prisma/prisma.service';
import { RedisService } from './redis/redis.service';
import { StorageService } from './storage/storage.service';
import { UserRole } from '@prisma/client';

describe('Phase 2: Live Infrastructure E2E Verification', () => {
  let module: TestingModule;
  let authService: AuthService;
  let projectsService: ProjectsService;
  let vaultsService: VaultsService;
  let prisma: PrismaService;
  let redis: RedisService;
  let storage: StorageService;

  const testEmail = `director_${Date.now()}@cinecraft.studio`;
  let registeredUserId: string;
  let refreshToken: string;
  let projectAId: string;
  let projectBId: string;
  let characterId: string;
  let locationId: string;
  let propId: string;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          envFilePath: ['../../.env', '.env'],
        }),
        PrismaModule,
        RedisModule,
        StorageModule,
        AuthModule,
        ProjectsModule,
        VaultsModule,
      ],
    }).compile();

    authService = module.get<AuthService>(AuthService);
    projectsService = module.get<ProjectsService>(ProjectsService);
    vaultsService = module.get<VaultsService>(VaultsService);
    prisma = module.get<PrismaService>(PrismaService);
    redis = module.get<RedisService>(RedisService);
    storage = module.get<StorageService>(StorageService);

    await module.init();
  }, 30000);

  afterAll(async () => {
    if (registeredUserId) {
      try {
        await prisma.user.delete({ where: { id: registeredUserId } });
      } catch {}
    }
    await module.close();
  });

  describe('1. Live Authentication & Token Rotation', () => {
    it('should register a new Director with Argon2 password hashing in live PostgreSQL', async () => {
      const result = await authService.register({
        email: testEmail,
        password: 'CineCraftMasterPassword2026!',
        fullName: 'Denis Villeneuve',
        role: UserRole.DIRECTOR,
      });

      expect(result.user).toBeDefined();
      expect(result.user.email).toBe(testEmail);
      expect(result.user.role).toBe(UserRole.DIRECTOR);
      expect(result.tokens.accessToken).toBeDefined();
      expect(result.tokens.refreshToken).toBeDefined();

      registeredUserId = result.user.id;
      refreshToken = result.tokens.refreshToken;

      // Verify stored in PostgreSQL with argon2
      const userInDb = await prisma.user.findUnique({ where: { id: registeredUserId } });
      expect(userInDb?.passwordHash).toMatch(/^\$argon2id\$/);
    });

    it('should login and retrieve JWT pair against live PostgreSQL', async () => {
      const result = await authService.login({
        email: testEmail,
        password: 'CineCraftMasterPassword2026!',
      });

      expect(result.user.id).toBe(registeredUserId);
      expect(result.tokens.accessToken).toBeDefined();
      expect(result.tokens.refreshToken).toBeDefined();
    });

    it('should rotate refresh token and verify single-use rotation in live Redis', async () => {
      const refreshed = await authService.refresh(refreshToken);

      expect(refreshed.tokens.accessToken).toBeDefined();
      expect(refreshed.tokens.refreshToken).toBeDefined();

      // Attempting to reuse old token should be rejected (revoked in Redis)
      await expect(authService.refresh(refreshToken)).rejects.toThrow();

      // Update to new refresh token
      refreshToken = refreshed.tokens.refreshToken;
    });
  });

  describe('2. Live Projects & Immutable Snapshot Versioning', () => {
    it('should create Project A and automatically provision 4 NLE timeline tracks', async () => {
      const projectA = await projectsService.create(registeredUserId, {
        title: 'Dune: Awakening',
        genre: 'Epic Sci-Fi',
        logline: 'Fear is the mind-killer.',
        budgetCapUSD: 100.0,
      });

      expect(projectA.id).toBeDefined();
      expect(projectA.title).toBe('Dune: Awakening');
      expect(projectA.timelineTracks).toHaveLength(4);
      projectAId = projectA.id;
    });

    it('should create Project B for testing cross-project asset reuse', async () => {
      const projectB = await projectsService.create(registeredUserId, {
        title: 'Blade Runner: 2099',
        genre: 'Cyberpunk Noir',
        budgetCapUSD: 80.0,
      });

      expect(projectB.id).toBeDefined();
      projectBId = projectB.id;
    });

    it('should capture an immutable deterministic version snapshot of Project A', async () => {
      const version = await projectsService.createVersion(projectAId, registeredUserId, {
        versionTag: 'v1.0.0-assembly-cut',
        description: 'First assembly cut with rough dialogue and temp tracks',
      });

      expect(version.id).toBeDefined();
      expect(version.versionTag).toBe('v1.0.0-assembly-cut');
      expect((version.snapshot as any).metadata.title).toBe('Dune: Awakening');

      // Verify snapshot can be retrieved
      const fetched = await projectsService.getVersionById(projectAId, version.id, registeredUserId);
      expect(fetched.versionTag).toBe('v1.0.0-assembly-cut');
    });
  });

  describe('3. Production Bible Vaults & Cross-Project Reuse', () => {
    it('should create reusable Character, Location, and Prop owned by user', async () => {
      const character = await vaultsService.createCharacter(registeredUserId, {
        name: 'Paul Atreides',
        role: 'Protagonist / Kwisatz Haderach',
        promptTags: 'young male in stillsuit, piercing dark blue eyes, desert cape, fremen knife',
      });
      characterId = character.id;
      expect(character.userId).toBe(registeredUserId);

      const location = await vaultsService.createLocation(registeredUserId, {
        name: 'Sietch Tabr Caverns',
        atmosphere: 'Massive underground stone cave lit by spice-glow lamps',
        promptTags: 'sandstone caverns, underground reservoir, warm amber spice lanterns',
      });
      locationId = location.id;

      const prop = await vaultsService.createProp(registeredUserId, {
        name: 'Crysknife of the Maker',
        description: 'Milky white curved blade carved from a dead sandworm tooth',
        promptTags: 'iridescent ivory blade, carved hilt, fremen leather scabbard',
      });
      propId = prop.id;
    });

    it('should link the single Character to Project A AND Project B without duplication', async () => {
      // Link to Project A
      const linkA = await vaultsService.linkCharacterToProject(projectAId, characterId, registeredUserId);
      expect(linkA.characters).toHaveLength(1);

      // Link SAME character to Project B
      const linkB = await vaultsService.linkCharacterToProject(projectBId, characterId, registeredUserId);
      expect(linkB.characters).toHaveLength(1);

      // Verify character appears in both projects in database
      const charWithProjects = await prisma.character.findUnique({
        where: { id: characterId },
        include: { projects: true },
      });
      expect(charWithProjects?.projects).toHaveLength(2);
    });

    it('should unlink Character from Project A while preserving membership in Project B and Vault', async () => {
      await vaultsService.unlinkCharacterFromProject(projectAId, characterId, registeredUserId);

      // Verify character is no longer in Project A
      const projA = await prisma.project.findUnique({
        where: { id: projectAId },
        include: { characters: true },
      });
      expect(projA?.characters.some((c) => c.id === characterId)).toBe(false);

      // Verify character STILL belongs to Project B
      const projB = await prisma.project.findUnique({
        where: { id: projectBId },
        include: { characters: true },
      });
      expect(projB?.characters.some((c) => c.id === characterId)).toBe(true);

      // Verify character still exists in global Vault
      const vaultChar = await vaultsService.findCharacter(registeredUserId, characterId);
      expect(vaultChar.id).toBe(characterId);
    });

    it('should generate a presigned S3/MinIO upload URL for vault media references', async () => {
      const presigned = await vaultsService.generatePresignedUpload(registeredUserId, {
        filename: 'paul_stillsuit_concept.png',
        mimeType: 'image/png',
        entityType: 'characters',
      });

      expect(presigned.uploadUrl).toContain('http://localhost:9000/cinecraft-assets/');
      expect(presigned.s3Key).toContain(`vaults/${registeredUserId}/characters/`);
      expect(presigned.publicUrl).toBe(`http://localhost:9000/cinecraft-assets/${presigned.s3Key}`);
    });
  });
});
