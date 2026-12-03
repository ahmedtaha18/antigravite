import { Test, TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './prisma/prisma.module';
import { RedisModule } from './redis/redis.module';
import { StorageModule } from './storage/storage.module';
import { AuthModule } from './auth/auth.module';
import { ProjectsModule } from './projects/projects.module';
import { VaultsModule } from './vaults/vaults.module';
import { CredentialsModule } from './credentials/credentials.module';
import { MediaModule } from './media/media.module';
import { AiEngineModule } from './ai-engine/ai-engine.module';
import { StoryboardModule } from './storyboard/storyboard.module';
import { JobsModule } from './jobs/jobs.module';
import { UsageModule } from './usage/usage.module';
import { AuthService } from './auth/auth.service';
import { ProjectsService } from './projects/projects.service';
import { VaultsService } from './vaults/vaults.service';
import { CredentialsService } from './credentials/credentials.service';
import { MediaService } from './media/media.service';
import { AiRegistryService } from './ai-engine/ai-registry.service';
import { StoryboardService } from './storyboard/storyboard.service';
import { JobsService } from './jobs/jobs.service';
import { UsageService } from './usage/usage.service';
import { PrismaService } from './prisma/prisma.service';
import { CryptoService } from '../common/crypto/crypto.service';
import {
  UserRole,
  ProductionMedium,
  AspectRatio,
  StemCategory,
  AssetOrigin,
  ProviderType,
  ProviderCategory,
  VoiceCategory,
  VoiceAgeGroup,
  VocalStyle,
  JobType,
  JobStatus,
} from '@prisma/client';

describe('Phase 3: Multi-Provider AI Engine, Style-Adaptive Storyboard & FinOps Integration', () => {
  let module: TestingModule;
  let authService: AuthService;
  let projectsService: ProjectsService;
  let vaultsService: VaultsService;
  let credentialsService: CredentialsService;
  let mediaService: MediaService;
  let aiRegistryService: AiRegistryService;
  let storyboardService: StoryboardService;
  let jobsService: JobsService;
  let usageService: UsageService;
  let prisma: PrismaService;
  let cryptoService: CryptoService;

  const testEmail = `phase3_director_${Date.now()}@cinecraft.studio`;
  let userId: string;
  let projectId: string;
  let credentialId: string;
  let characterId: string;
  let locationId: string;
  let voiceProfileId: string;
  let sceneId: string;
  let shotId: string;
  let mediaAssetId: string;
  let activeTakeId: string;

  beforeAll(async () => {
    jest.setTimeout(60000);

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
        CredentialsModule,
        MediaModule,
        AiEngineModule,
        StoryboardModule,
        JobsModule,
        UsageModule,
      ],
      providers: [CryptoService],
    }).compile();

    authService = module.get<AuthService>(AuthService);
    projectsService = module.get<ProjectsService>(ProjectsService);
    vaultsService = module.get<VaultsService>(VaultsService);
    credentialsService = module.get<CredentialsService>(CredentialsService);
    mediaService = module.get<MediaService>(MediaService);
    aiRegistryService = module.get<AiRegistryService>(AiRegistryService);
    storyboardService = module.get<StoryboardService>(StoryboardService);
    jobsService = module.get<JobsService>(JobsService);
    usageService = module.get<UsageService>(UsageService);
    prisma = module.get<PrismaService>(PrismaService);
    cryptoService = module.get<CryptoService>(CryptoService);

    await module.init();

    // Register test director
    const authRes = await authService.register({
      email: testEmail,
      password: 'Phase3DirectorPassword2026!',
      fullName: 'Christopher Nolan',
      role: UserRole.DIRECTOR,
    });
    userId = authRes.user.id;
  }, 60000);

  afterAll(async () => {
    if (userId) {
      try {
        await prisma.user.delete({ where: { id: userId } });
      } catch { }
    }
    if (module) {
      await module.close();
    }
  }, 30000);

  describe('1. Encrypted Provider Credentials Vault & Balance Tracking', () => {
    it('should store an encrypted API key and return only a masked hint', async () => {
      const cred = await credentialsService.create(userId, {
        provider: ProviderType.OPENAI,
        label: 'Production GPT-4o Key',
        apiKey: 'sk-proj-supersecretkey123456789abcdef9a2f',
        monthlyBudgetUsd: 150.0,
        initialBalanceUsd: 100.0,
        lowBalanceAlertUsd: 20.0,
      });

      expect(cred).toBeDefined();
      expect(cred.id).toBeDefined();
      expect(cred.provider).toBe(ProviderType.OPENAI);
      expect(cred.maskedKeyHint).toBe('sk-...9a2f');
      expect((cred as any).encryptedApiKey).toBeUndefined(); // Never returned in DTO
      expect((cred as any).apiKey).toBeUndefined();

      credentialId = cred.id;

      // Verify stored ciphertext format in PostgreSQL
      const rawInDb = await prisma.userCredential.findUnique({
        where: { id: credentialId },
      });
      expect(rawInDb?.encryptedApiKey).toBeDefined();
      expect(rawInDb?.encryptedApiKey).not.toContain('supersecretkey');
      expect(rawInDb?.encryptedApiKey.split(':')).toHaveLength(3);

      // Verify AES-256-GCM decryption
      const decrypted = cryptoService.decrypt(rawInDb!.encryptedApiKey);
      expect(decrypted).toBe('sk-proj-supersecretkey123456789abcdef9a2f');
    });

    it('should verify credential and sync live balance', async () => {
      const originalFetch = global.fetch;
      global.fetch = jest.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ data: [{ id: 'gpt-4o' }] }),
        text: async () => JSON.stringify({ data: [{ id: 'gpt-4o' }] }),
      })) as any;
      try {
        const verified = await credentialsService.verify(userId, credentialId);
        expect(verified.verified).toBe(true);
        expect(verified.provider).toBe(ProviderType.OPENAI);

        const synced = await credentialsService.syncBalance(userId, credentialId);
        expect(synced.lastBalanceSyncAt).toBeDefined();
        expect(synced.liveRemainingBalanceUsd).toBeDefined();
      } finally {
        global.fetch = originalFetch;
      }
    });
  });

  describe('2. Smart Presets, Style-Adaptive Medium & Vault Enhancements', () => {
    it('should retrieve built-in studio presets', async () => {
      const presets = projectsService.getPresets();
      expect(presets.length).toBeGreaterThanOrEqual(7);

      const liveAction = presets.find((p) => p.id === 'LIVE_ACTION_CINEMA');
      expect(liveAction).toBeDefined();
      expect(liveAction?.productionMedium).toBe(ProductionMedium.PHOTOREALISTIC_CINEMA);
      expect(liveAction?.recommendedEngines.video).toBe('runway/gen-3-alpha');

      const anime = presets.find((p) => p.id === 'ANIME_2D_SERIES');
      expect(anime).toBeDefined();
      expect(anime?.productionMedium).toBe(ProductionMedium.ANIME_2D);
    });

    it('should create a project with specified medium and budget cap', async () => {
      const project = await projectsService.create(userId, {
        title: 'Oppenheimer: The Quantum Horizon',
        genre: 'Biographical Drama / Sci-Fi',
        aspectRatio: AspectRatio.CINEMASCOPE_239,
        productionMedium: ProductionMedium.PHOTOREALISTIC_CINEMA,
        presetId: 'LIVE_ACTION_CINEMA',
        budgetCapUSD: 50.0,
      });

      expect(project).toBeDefined();
      projectId = project.id;
      expect(project.productionMedium).toBe(ProductionMedium.PHOTOREALISTIC_CINEMA);
      expect(Number(project.budgetCapUSD)).toBe(50.0);
    });

    it('should create a Voice Profile in the Voice Casting Vault', async () => {
      const voice = await vaultsService.createVoiceProfile(userId, {
        name: 'J. Robert (Gravel Baritone)',
        category: VoiceCategory.HUMAN,
        ageGroup: VoiceAgeGroup.MIDDLE_AGED,
        gender: 'Male',
        language: 'en-US',
        dialect: 'Mid-Atlantic',
        vocalStyle: VocalStyle.NATURALISTIC_REALISM,
        vocalTraits: 'deep resonance, slight rasp, measured cadence',
        providerVoiceMappings: {
          elevenlabs: 'eleven_voice_id_oppenheimer_01',
          cartesia: 'cartesia_voice_id_oppenheimer_02',
        },
      });

      expect(voice).toBeDefined();
      expect(voice.name).toBe('J. Robert (Gravel Baritone)');
      expect(voice.vocalStyle).toBe(VocalStyle.NATURALISTIC_REALISM);
      voiceProfileId = voice.id;
    });

    it('should create a Character with multi-angle turnarounds and default voice profile', async () => {
      const char = await vaultsService.createCharacter(userId, {
        name: 'J. Robert Oppenheimer',
        role: 'Theoretical Physicist',
        promptTags: 'emaciated face, piercing pale blue eyes, wide-brim fedora, 1940s wool suit, cigarette smoke',
        visualStyle: ProductionMedium.PHOTOREALISTIC_CINEMA,
        frontReferenceUrl: 'https://cdn.cinecraft.studio/vault/oppenheimer-front.png',
        sideReferenceUrl: 'https://cdn.cinecraft.studio/vault/oppenheimer-side.png',
        backReferenceUrl: 'https://cdn.cinecraft.studio/vault/oppenheimer-back.png',
        defaultVoiceProfileId: voiceProfileId,
        loraToken: '<lora:oppenheimer_v1:0.85>',
      });

      expect(char).toBeDefined();
      expect(char.frontReferenceUrl).toBeDefined();
      expect(char.defaultVoiceProfileId).toBe(voiceProfileId);
      characterId = char.id;
    });

    it('should create a Location with acoustic profile and visual style', async () => {
      const loc = await vaultsService.createLocation(userId, {
        name: 'Los Alamos Trinity Test Bunker',
        atmosphere: 'Tense concrete bunker, illuminated by flickering voltmeter dials, desert rain pounding on tin roof',
        promptTags: 'damp reinforced concrete, observation slit, 1940s electrical switchboards, moody chiaroscuro lighting',
        visualStyle: ProductionMedium.PHOTOREALISTIC_CINEMA,
        acousticProfile: {
          roomTone: 'deep industrial hum with low frequency rumbling',
          reverbCharacteristics: 'short metallic reverberation, heavy walls',
          weatherCondition: 'intermittent desert thunder and rain striking zinc canopy',
        },
      });

      expect(loc).toBeDefined();
      expect(loc.acousticProfile).toBeDefined();
      locationId = loc.id;
    });
  });

  describe('3. Dynamic Provider Registry & Pre-Flight Cost Estimator', () => {
    it('should list available providers and models with medium filtering', async () => {
      const imageModels = aiRegistryService.getProviders(ProviderCategory.IMAGE_GENERATION);
      expect(imageModels.length).toBeGreaterThan(0);
      expect(imageModels.some((m) => m.modelName.includes('flux'))).toBe(true);

      const photorealModels = aiRegistryService.getProviders(
        ProviderCategory.VIDEO_GENERATION,
        ProductionMedium.PHOTOREALISTIC_CINEMA,
      );
      expect(photorealModels.some((m) => m.modelName === 'gen-3-alpha')).toBe(true);
    });

    it('should compute pre-flight cost estimation and check headroom against project budget', async () => {
      const estimate = await aiRegistryService.estimateCost(userId, {
        provider: ProviderType.RUNWAY,
        category: ProviderCategory.VIDEO_GENERATION,
        modelName: 'gen-3-alpha',
        units: 10, // 10 seconds of video
        projectId,
        credentialId,
      });

      expect(estimate).toBeDefined();
      expect(estimate.modelName).toBe('gen-3-alpha');
      expect(estimate.estimatedCostUSD).toBeGreaterThan(0);
      expect(estimate.canProceed).toBe(true);
      expect(estimate.projectHeadroomUSD).toBeGreaterThan(0);
    });

    it('should warn when estimated cost exceeds project budget cap', async () => {
      const estimate = await aiRegistryService.estimateCost(userId, {
        provider: ProviderType.RUNWAY,
        category: ProviderCategory.VIDEO_GENERATION,
        modelName: 'gen-3-alpha',
        units: 2000, // Exceeds $50 budget cap
        projectId,
        credentialId,
      });

      expect(estimate.canProceed).toBe(false);
      expect(estimate.warnings.some((w) => w.includes('exceeds remaining Project budget cap'))).toBe(true);
    });
  });

  describe('4. Script Breakdown, Look-Bible, Storyboard & Consistency Prompt Compiler', () => {
    it('should generate a Scene Look-Bible and style-aware script breakdown', async () => {
      const breakdown = await aiRegistryService.executeScriptBreakdown(
        'A high-tension moment under dim tungsten lamps in Trinity Bunker as lightning strikes',
        ProductionMedium.PHOTOREALISTIC_CINEMA,
      );

      expect(breakdown).toBeDefined();
      expect(breakdown.lookBible).toBeDefined();
      expect(breakdown.lookBible.visualStyle).toBe(ProductionMedium.PHOTOREALISTIC_CINEMA);
      expect(breakdown.lookBible.colorPalette.length).toBeGreaterThan(0);
      expect(breakdown.scenes.length).toBeGreaterThan(0);

      // Create Scene in project
      const scene = await storyboardService.createScene(projectId, userId, {
        sceneNumber: 1,
        heading: 'INT. LOS ALAMOS OBSERVATION BUNKER - NIGHT',
        visualDescription: 'Oppenheimer stands motionless near the narrow slit window as lightning strikes outside.',
        dialogue: 'OPPENHEIMER: We knew the world would not be the same.',
        targetDurationSec: 15.0,
        characterId,
        locationId,
        ambienceCue: 'Desert thunder, rain against zinc roof, generator hum',
        foleyCue: 'Heavy switch click, tense breathing',
        musicCue: 'Low ticking sub-bass crescendo',
      });

      expect(scene).toBeDefined();
      expect(scene.sceneNumber).toBe(1);
      sceneId = scene.id;
    });

    it('should create a Shot with spatial blocking and camera movement', async () => {
      const shot = await storyboardService.createShot(sceneId, userId, {
        shotOrder: 1,
        segmentLabel: '1A: Bunker Observation Slot',
        durationSec: 5.0,
        cameraAngle: 'CLOSE_UP',
        cameraMovement: 'Slow Dolly In',
        screenPosition: 'LEFT',
        eyelineDirection: 'SCREEN_RIGHT',
        emotionDirection: 'Haunted, solemn contemplative intensity',
        refinedPrompt: 'Close-up of Oppenheimer looking intently through observation slot',
      });

      expect(shot).toBeDefined();
      expect(shot.cameraMovement).toBe('Slow Dolly In');
      expect(shot.screenPosition).toBe('LEFT');
      shotId = shot.id;
    });

    it('should compile a Style-Adaptive consistency prompt enforcing medium separation', async () => {
      const compiled = await storyboardService.compileShotPrompt(shotId, userId);

      expect(compiled).toBeDefined();
      expect(compiled.characterTokens).toEqual(
        expect.arrayContaining([expect.stringContaining('Oppenheimer')]),
      );
      expect(compiled.compiledPrompt).toContain('A fictional character:');
      expect(compiled.compiledPrompt).toContain('Slow Dolly In');
      expect(compiled.spatialBlocking.screenPosition).toBe('LEFT');
      expect(compiled.spatialBlocking.eyelineDirection).toBe('SCREEN_RIGHT');

      // Verify strict medium directives: Live-Action must include cinema optics and forbid 3D/CGI/anime
      expect(compiled.compiledPrompt).toContain('35mm photochemical film grain');
      expect(compiled.negativePrompt).toContain('cartoon');
      expect(compiled.negativePrompt).toContain('3D render');
      expect(compiled.negativePrompt).toContain('anime');
    });

    it('should compile an Anime prompt without live-action film directives (zero cross-contamination)', async () => {
      // Create temporary Anime project
      const animeProj = await projectsService.create(userId, {
        title: 'Neo-Tokyo Cyber',
        genre: 'Cyberpunk Anime',
        productionMedium: ProductionMedium.ANIME_2D,
        budgetCapUSD: 20.0,
      });

      const animeScene = await storyboardService.createScene(animeProj.id, userId, {
        sceneNumber: 1,
        heading: 'EXT. NEO TOKYO - NIGHT',
        visualDescription: 'Neon skyline with floating holographic ads',
        dialogue: '',
        targetDurationSec: 10.0,
      });

      const animeShot = await storyboardService.createShot(animeScene.id, userId, {
        shotOrder: 1,
        segmentLabel: '1A: Skyline Overview',
        durationSec: 4.0,
        refinedPrompt: 'Mecha pilot gazing out over rain-slick city',
      });

      const compiledAnime = await storyboardService.compileShotPrompt(animeShot.id, userId);
      expect(compiledAnime.compiledPrompt).toContain('2D Japanese anime cel animation');
      expect(compiledAnime.negativePrompt).toContain('photorealistic skin');
      expect(compiledAnime.negativePrompt).toContain('live action');

      // Cleanup temp anime project
      await prisma.project.delete({ where: { id: animeProj.id } });
    });
  });

  describe('5. Universal External Media Ingestion & Multi-Take Management', () => {
    it('should generate a presigned upload URL for external media', async () => {
      const presigned = await mediaService.presignMediaUpload(projectId, userId, {
        filename: 'oppenheimer_practical_bunker_take.mp4',
        mimeType: 'video/mp4',
        stemCategory: StemCategory.VIDEO,
      });

      expect(presigned).toBeDefined();
      expect(presigned.uploadUrl).toBeDefined();
      expect(presigned.s3Key).toContain('projects/');
      expect(presigned.s3Key).toContain('video');
    });

    it('should confirm media upload and register MediaAsset in database', async () => {
      const confirmed = await mediaService.confirmMediaUpload(projectId, userId, {
        s3Key: `projects/${projectId}/media/video/test-take-01.mp4`,
        mimeType: 'video/mp4',
        stemCategory: StemCategory.VIDEO,
        fileSizeBytes: 12500000,
        durationSec: 5.2,
        width: 3840,
        height: 2160,
        fps: 24.0,
      });

      expect(confirmed).toBeDefined();
      expect(confirmed.origin).toBe(AssetOrigin.USER_UPLOAD);
      expect(confirmed.stemCategory).toBe(StemCategory.VIDEO);
      expect(confirmed.durationSec).toBe(5.2);
      expect(confirmed.width).toBe(3840);
      mediaAssetId = confirmed.id;
    });

    it('should import external media as an active ShotTake onto the shot', async () => {
      const importedTake = await mediaService.importTakeOntoShot(shotId, userId, {
        mediaAssetId,
        label: 'Practical Camera Take 1',
        activate: true,
      });

      expect(importedTake).toBeDefined();
      expect(importedTake.takeNumber).toBe(1);
      expect(importedTake.isActive).toBe(true);
      expect(importedTake.mediaAssetId).toBe(mediaAssetId);
      activeTakeId = importedTake.id;
    });

    it('should generate alternate camera angles maintaining the 180-degree axis', async () => {
      const angles = await storyboardService.generateAlternateAngles(shotId, userId, {
        angles: ['OVER_THE_SHOULDER', 'CLOSE_UP'],
      });

      expect(angles).toBeDefined();
      expect(angles.length).toBe(2);
      expect(angles[0].cameraAngle).toBe('OVER_THE_SHOULDER');
      // When reversing over shoulder, eyeline flips across 180-degree axis: from SCREEN_RIGHT to SCREEN_LEFT
      expect(angles[0].screenPosition).toBe('RIGHT');
      expect(angles[0].eyelineDirection).toBe('SCREEN_LEFT');
    });

    it('should extend a take with continuous long-take video chaining', async () => {
      const segment = await storyboardService.extendTake(shotId, activeTakeId, userId, {
        durationSec: 5.0,
        promptAddition: 'Lightning flash subsides into heavy rain on glass, Oppenheimer exhales',
      });

      expect(segment).toBeDefined();
      expect(segment.segmentIndex).toBe(0);
      expect(segment.durationSec).toBe(5.0);
      expect(segment.status).toBe(JobStatus.COMPLETED);
    });

    it('should surgically retry a video segment', async () => {
      const retried = await storyboardService.retrySegment(shotId, activeTakeId, 0, userId, {
        refinedPrompt: 'Lightning flash casts long silhouette across control console',
      });

      expect(retried).toBeDefined();
      expect(retried.segmentIndex).toBe(0);
      expect(retried.prompt).toContain('long silhouette');
    });

    it('should support multi-take A/B activation', async () => {
      // Create take 2
      const take2 = await prisma.shotTake.create({
        data: {
          shotId,
          takeNumber: 2,
          label: 'AI Alternate Take (Luma)',
          stemCategory: StemCategory.VIDEO,
          origin: AssetOrigin.AI_GENERATED,
          mediaAssetId,
          isActive: false,
        },
      });

      // Activate Take 2
      const activatedTake2 = await storyboardService.activateTake(shotId, take2.id, userId);
      expect(activatedTake2.isActive).toBe(true);

      // Verify Take 1 was deactivated
      const take1InDb = await prisma.shotTake.findUnique({ where: { id: activeTakeId } });
      expect(take1InDb?.isActive).toBe(false);

      // Re-activate Take 1
      await storyboardService.activateTake(shotId, activeTakeId, userId);
    });
  });

  describe('6. Async Job Dispatching & Unified FinOps Usage Dashboard', () => {
    it('should dispatch an AI job, deduct credential balance, and log CostLog', async () => {
      const job = await jobsService.dispatchJob(projectId, userId, {
        jobType: JobType.AI_VIDEO_GENERATION,
        provider: ProviderType.RUNWAY,
        modelName: 'gen-3-alpha',
        credentialId,
        inputPayload: {
          prompt: 'Oppenheimer intense contemplation in bunker',
          durationSec: 5.0,
        },
      });

      expect(job).toBeDefined();
      expect(job.jobId).toBeDefined();
      expect(job.jobType).toBe(JobType.AI_VIDEO_GENERATION);
      expect(job.provider).toBe(ProviderType.RUNWAY);
      expect(job.estimatedCostUSD).toBeGreaterThan(0);

      // Wait for async background job execution to finish and log cost
      let costLog = null;
      const startWait = Date.now();
      while (Date.now() - startWait < 15000) {
        costLog = await prisma.costLog.findFirst({
          where: { projectId, providerName: ProviderType.RUNWAY },
        });
        if (costLog) break;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      expect(costLog).toBeDefined();
      expect(Number(costLog?.totalCostUSD)).toBeGreaterThan(0);

      // Verify project spend increased
      const projInDb = await prisma.project.findUnique({ where: { id: projectId } });
      expect(Number(projInDb?.currentSpendUSD)).toBeGreaterThan(0);
    });

    it('should get detailed project usage breakdown with budget alerts', async () => {
      const usage = await usageService.getProjectUsage(projectId, userId);

      expect(usage).toBeDefined();
      expect(usage.projectId).toBe(projectId);
      expect(usage.budget.budgetCapUSD).toBe(50.0);
      expect(usage.budget.currentSpendUSD).toBeGreaterThan(0);
      expect(usage.budget.alertStatus).toBe('NORMAL');
      expect(usage.breakdowns.byProvider[ProviderType.RUNWAY]).toBeDefined();
      expect(usage.breakdowns.byStemCategory[StemCategory.VIDEO]).toBeDefined();
      expect(usage.recentLogs.length).toBeGreaterThan(0);
    });

    it('should get global cross-project usage overview and credential status', async () => {
      const globalOverview = await usageService.getGlobalOverview(userId);

      expect(globalOverview).toBeDefined();
      expect(globalOverview.totalProjects).toBeGreaterThanOrEqual(1);
      expect(globalOverview.totalProjectSpendUSD).toBeGreaterThan(0);
      expect(globalOverview.credentials.length).toBeGreaterThanOrEqual(1);

      const credSummary = globalOverview.credentials.find((c) => c.id === credentialId);
      expect(credSummary).toBeDefined();
      expect(credSummary?.currentSpendUSD).toBeGreaterThan(0);
      expect(credSummary?.isLowBalanceAlert).toBe(false);
    });
  });
});
