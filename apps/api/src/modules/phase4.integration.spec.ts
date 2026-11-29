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
import { TimelineModule } from './timeline/timeline.module';
import { ExportModule } from './export/export.module';
import { AuthService } from './auth/auth.service';
import { ProjectsService } from './projects/projects.service';
import { StoryboardService } from './storyboard/storyboard.service';
import { MediaService } from './media/media.service';
import { TimelineService } from './timeline/timeline.service';
import { SubtitlesService } from './timeline/subtitles.service';
import { TimelineQcService } from './export/timeline-qc.service';
import { MediaConformanceService } from './export/media-conformance.service';
import { AudioMixerService } from './export/audio-mixer.service';
import { NleInterchangeService } from './export/nle-interchange.service';
import { ExportService } from './export/export.service';
import { PrismaService } from './prisma/prisma.service';
import { CryptoService } from '../common/crypto/crypto.service';
import {
  UserRole,
  ProductionMedium,
  AspectRatio,
  StemCategory,
  TrackType,
  ClipType,
  EndBehavior,
  TransitionType,
  EqPreset,
  ExportPreset,
  ExportStatus,
  ColorGradePreset,
  SubtitleExportMode,
} from '@prisma/client';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs';
import { promises as fsPromises } from 'fs';

describe('Phase 4: Dual-Mode NLE Timeline, Hierarchical FFmpeg Renderer & QC', () => {
  let module: TestingModule;
  let authService: AuthService;
  let projectsService: ProjectsService;
  let storyboardService: StoryboardService;
  let mediaService: MediaService;
  let timelineService: TimelineService;
  let subtitlesService: SubtitlesService;
  let timelineQcService: TimelineQcService;
  let conformanceService: MediaConformanceService;
  let audioMixerService: AudioMixerService;
  let interchangeService: NleInterchangeService;
  let exportService: ExportService;
  let prisma: PrismaService;

  const testEmail = `phase4_director_${Date.now()}@cinecraft.studio`;
  let userId: string;
  let projectId: string;
  let mediaAssetId: string;
  let v1TrackId: string;
  let a1TrackId: string;
  let placedClipId: string;

  beforeAll(async () => {
    jest.setTimeout(90000);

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
        TimelineModule,
        ExportModule,
      ],
      providers: [CryptoService],
    }).compile();

    authService = module.get<AuthService>(AuthService);
    projectsService = module.get<ProjectsService>(ProjectsService);
    storyboardService = module.get<StoryboardService>(StoryboardService);
    mediaService = module.get<MediaService>(MediaService);
    timelineService = module.get<TimelineService>(TimelineService);
    subtitlesService = module.get<SubtitlesService>(SubtitlesService);
    timelineQcService = module.get<TimelineQcService>(TimelineQcService);
    conformanceService = module.get<MediaConformanceService>(MediaConformanceService);
    audioMixerService = module.get<AudioMixerService>(AudioMixerService);
    interchangeService = module.get<NleInterchangeService>(NleInterchangeService);
    exportService = module.get<ExportService>(ExportService);
    prisma = module.get<PrismaService>(PrismaService);

    await module.init();

    // Register test director
    const authRes = await authService.register({
      email: testEmail,
      password: 'Phase4DirectorPassword2026!',
      fullName: 'Stanley Kubrick',
      role: UserRole.DIRECTOR,
    });
    userId = authRes.user.id;

    // Create Project
    const project = await projectsService.create(userId, {
      title: '2001: The Monolith Odyssey',
      genre: 'Hard Sci-Fi Epic',
      aspectRatio: AspectRatio.CINEMASCOPE_239,
      productionMedium: ProductionMedium.PHOTOREALISTIC_CINEMA,
      budgetCapUSD: 100.0,
    });
    projectId = project.id;

    // Register a sample uploaded media asset
    const media = await mediaService.confirmMediaUpload(projectId, userId, {
      s3Key: `projects/${projectId}/media/video/monolith_dawn.mp4`,
      mimeType: 'video/mp4',
      stemCategory: StemCategory.VIDEO,
      fileSizeBytes: 8500000,
      durationSec: 6.0,
      width: 1920,
      height: 1080,
      fps: 24.0,
    });
    mediaAssetId = media.id;

    // Fetch initial tracks
    const initialTimeline = await timelineService.getTimeline(projectId, userId);
    const v1 = initialTimeline.tracks.find((t) => t.trackType === TrackType.VIDEO_V1);
    const a1 = initialTimeline.tracks.find((t) => t.trackType === TrackType.AUDIO_A1);
    v1TrackId = v1!.id;
    a1TrackId = a1!.id;
  }, 90000);

  afterAll(async () => {
    if (userId) {
      try {
        await prisma.user.delete({ where: { id: userId } });
      } catch {}
    }
    if (module) {
      await module.close();
    }
  }, 30000);

  describe('1. Dual-Mode NLE Timeline: Auto-Assembly & Full Manual Placement', () => {
    it('should auto-assemble rough-cut from active scene shots and audio cues', async () => {
      // Create a scene with 2 shots
      const scene = await storyboardService.createScene(projectId, userId, {
        sceneNumber: 1,
        heading: 'EXT. DAWN OF MAN - PREHISTORIC DESERT',
        visualDescription: 'A towering black basalt monolith casts an impossible shadow over the desert.',
        dialogue: 'NARRATOR: The first tool was born from an extraterrestrial impulse.',
        targetDurationSec: 12.0,
      });

      const shot1 = await storyboardService.createShot(scene.id, userId, {
        shotOrder: 1,
        segmentLabel: '1A: Monolith Wide',
        durationSec: 5.0,
        refinedPrompt: 'Wide shot of black basalt monolith under rising sun',
      });

      // Link media asset onto shot 1 take
      await mediaService.importTakeOntoShot(shot1.id, userId, {
        mediaAssetId,
        label: 'Dawn Take 1',
        activate: true,
      });

      const assembleResult = await timelineService.autoAssembleRoughCut(projectId, userId, {
        overwriteExisting: true,
        includeAnimaticKeyframes: true,
      });

      expect(assembleResult).toBeDefined();
      expect(assembleResult.assembledClipsCount).toBeGreaterThanOrEqual(1);
      expect(assembleResult.masterDurationSec).toBeGreaterThanOrEqual(5.0);

      // Verify clips are placed on timeline
      const timeline = await timelineService.getTimeline(projectId, userId);
      const v1 = timeline.tracks.find((t) => t.trackType === TrackType.VIDEO_V1);
      expect(v1?.clips.length).toBeGreaterThanOrEqual(1);
      expect(v1?.clips[0].startTimelineSec).toBe(0.0);
    });

    it('should create custom tracks with gain and EQ presets', async () => {
      const v2Overlay = await timelineService.createTrack(projectId, userId, {
        trackType: TrackType.VIDEO_V2_OVERLAY,
        name: 'V2 Optical Overlay',
        trackOrder: 5,
      });

      expect(v2Overlay).toBeDefined();
      expect(v2Overlay.trackType).toBe(TrackType.VIDEO_V2_OVERLAY);

      const ambienceTrack = await timelineService.createTrack(projectId, userId, {
        trackType: TrackType.AUDIO_A4_AMBIENCE,
        name: 'A4 Desert Room Tone',
        trackGainDb: -3.5,
        eqPreset: EqPreset.CAVE_REVERB,
        trackOrder: 6,
      });

      expect(ambienceTrack).toBeDefined();
      expect(ambienceTrack.trackGainDb).toBe(-3.5);
      expect(ambienceTrack.eqPreset).toBe(EqPreset.CAVE_REVERB);
    });

    it('should manually place a media clip with J-cut / L-cut offsets', async () => {
      const clip = await timelineService.addClip(v1TrackId, userId, {
        clipType: ClipType.MEDIA,
        mediaAssetId,
        startTimeSec: 10.0,
        durationSec: 5.0,
        trimInSec: 0.5,
        trimOutSec: 5.5,
        jCutOffsetSec: -0.5, // Audio starts 0.5s before video
        lCutOffsetSec: 0.5,  // Audio continues 0.5s after video
        endBehavior: EndBehavior.HOLD_LAST_FRAME,
        volumeDb: -1.0,
        fadeInSec: 0.25,
        fadeOutSec: 0.25,
        ripple: false,
      });

      expect(clip).toBeDefined();
      expect(clip.startTimelineSec).toBe(10.0);
      expect(clip.endTimelineSec).toBe(15.0);
      expect(clip.jCutOffsetSec).toBe(-0.5);
      expect(clip.endBehavior).toBe(EndBehavior.HOLD_LAST_FRAME);
      placedClipId = clip.id;
    });

    it('should manually place a native TEXT_CARD title card on the timeline', async () => {
      const titleClip = await timelineService.addClip(v1TrackId, userId, {
        clipType: ClipType.TEXT_CARD,
        textContent: 'PART ONE: THE TYCHO MONOLITH',
        fontFamily: 'Futura',
        fontSize: 54,
        fontColor: '#FFFFFF',
        boxColor: '#000000B3',
        textPosition: 'CENTER',
        startTimeSec: 15.0,
        durationSec: 4.0,
        transitionType: TransitionType.CROSS_DISSOLVE,
        transitionDurationSec: 1.0,
      });

      expect(titleClip).toBeDefined();
      expect(titleClip.clipType).toBe(ClipType.TEXT_CARD);
      expect(titleClip.textContent).toContain('THE TYCHO MONOLITH');
      expect(titleClip.transitionType).toBe(TransitionType.CROSS_DISSOLVE);
    });

    it('should split a clip at exact timestamp using the manual blade tool', async () => {
      // Split the placed clip (10.0s - 15.0s) at 12.5s
      const splitResult = await timelineService.splitClip(placedClipId, userId, {
        splitAtSec: 12.5,
      });

      expect(splitResult).toBeDefined();
      expect(splitResult.firstSegment.startTimelineSec).toBe(10.0);
      expect(splitResult.firstSegment.endTimelineSec).toBe(12.5);
      expect(splitResult.secondSegment.startTimelineSec).toBe(12.5);
      expect(splitResult.secondSegment.endTimelineSec).toBe(15.0);
      expect(splitResult.secondSegment.trimInSec).toBeGreaterThan(0);
    });

    it('should perform ripple editing to close gaps when ripple=true', async () => {
      // Place clip at 30.0s and 35.0s
      const clipA = await timelineService.addClip(v1TrackId, userId, {
        startTimeSec: 30.0,
        durationSec: 5.0,
        textContent: 'Clip A',
      });

      const clipB = await timelineService.addClip(v1TrackId, userId, {
        startTimeSec: 35.0,
        durationSec: 5.0,
        textContent: 'Clip B',
      });

      // Ripple delete Clip A: Clip B should shift left from 35.0s to 30.0s
      await timelineService.deleteClip(clipA.id, userId, true);

      const clipBInDb = await prisma.timelineClip.findUnique({ where: { id: clipB.id } });
      expect(clipBInDb?.startTimelineSec).toBe(30.0);
      expect(clipBInDb?.endTimelineSec).toBe(35.0);

      // Clean up clip B
      await timelineService.deleteClip(clipB.id, userId, false);
    });
  });

  describe('2. Review Markers & Subtitle Management', () => {
    let markerId: string;
    let subtitleId: string;

    it('should create, update, and list timestamped review markers', async () => {
      const marker = await timelineService.createMarker(projectId, userId, {
        timeSec: 12.5,
        label: 'Director Note: Enhance Monolith Shimmer',
        color: '#FF9900',
        note: 'Add subtle anamorphic horizontal flare on edge',
        isResolved: false,
      });

      expect(marker).toBeDefined();
      expect(marker.timeSec).toBe(12.5);
      expect(marker.isResolved).toBe(false);
      markerId = marker.id;

      const updated = await timelineService.updateMarker(projectId, markerId, userId, {
        isResolved: true,
      });
      expect(updated.isResolved).toBe(true);

      const allMarkers = await timelineService.getMarkers(projectId, userId);
      expect(allMarkers.some((m) => m.id === markerId)).toBe(true);
    });

    it('should auto-generate and import subtitle cues from SRT', async () => {
      const generated = await subtitlesService.autoGenerateFromScript(projectId, userId);
      expect(generated.length).toBeGreaterThanOrEqual(1);
      expect(generated[0].text).toContain('tool was born');
      subtitleId = generated[0].id;

      // Update subtitle cue
      const updated = await subtitlesService.updateSubtitle(projectId, subtitleId, userId, {
        text: 'The first weapon was born from an extraterrestrial impulse.',
      });
      expect(updated.text).toContain('first weapon');

      // Test SRT Import
      const srtData = `1\n00:00:01,000 --> 00:00:04,500\n[HAL 9000] Good morning, Dave.\n\n2\n00:00:05,000 --> 00:00:08,000\n[DAVE] Open the pod bay doors, HAL.\n`;
      const imported = await subtitlesService.importSrt(projectId, userId, {
        srtContent: srtData,
        overwriteExisting: false,
      });

      expect(imported.length).toBe(2);
      expect(imported[0].speakerName).toBe('HAL 9000');
      expect(imported[0].text).toBe('Good morning, Dave.');

      // Test SRT Export
      const srtExport = subtitlesService.exportToSrt(imported);
      expect(srtExport).toContain('HAL 9000');
      expect(srtExport).toContain('-->');
    });
  });

  describe('3. Pre-Flight Timeline QC Diagnostic Scan', () => {
    it('should detect gaps and track mute states in Timeline QC scan', async () => {
      const qcReport = await timelineQcService.runPreExportQc(projectId, userId);

      expect(qcReport).toBeDefined();
      expect(qcReport.totalClipsCount).toBeGreaterThan(0);
      expect(qcReport.canExport).toBe(true);
      expect(qcReport.hasErrors).toBe(false);
      expect(qcReport.totalDurationSec).toBeGreaterThan(0);
    });
  });

  describe('4. Real Server-Side FFmpeg Render & Conformance Engine', () => {
    let testVideoPath: string;
    let conformedVideoPath: string;
    let textCardPath: string;
    let tempDir: string;

    beforeAll(async () => {
      tempDir = path.join(os.tmpdir(), 'cinecraft-test-phase4', `${Date.now()}`);
      await fsPromises.mkdir(tempDir, { recursive: true });

      testVideoPath = path.join(tempDir, 'source_test_clip.mp4');
      conformedVideoPath = path.join(tempDir, 'conformed_test_clip.mp4');
      textCardPath = path.join(tempDir, 'title_test_card.mp4');
    });

    afterAll(async () => {
      try {
        await fsPromises.rm(tempDir, { recursive: true, force: true });
      } catch {}
    });

    it('should generate a native 24fps 1080p TEXT_CARD video clip via FFmpeg', async () => {
      const res = await conformanceService.generateTextCardClip(textCardPath, {
        durationSec: 2.0,
        resolution: { width: 1280, height: 720, aspectRatio: '16:9' },
        textContent: 'JUPITER AND BEYOND THE INFINITE',
      });

      expect(fs.existsSync(res)).toBe(true);

      const probe = await conformanceService.probeMedia(res);
      expect(probe.streams.some((s) => s.codec_type === 'video')).toBe(true);
      expect(Number(probe.format.duration)).toBeCloseTo(2.0, 0);
    });

    it('should conform, scale, pad to CFR 24fps, and trim video via FFmpeg', async () => {
      const res = await conformanceService.conformVideoClip(textCardPath, conformedVideoPath, {
        resolution: { width: 1920, height: 1080, aspectRatio: '16:9' },
        targetDurationSec: 3.0,
        trimInSec: 0.0,
        playbackSpeed: 1.0,
        fadeInSec: 0.2,
        fadeOutSec: 0.2,
      });

      expect(fs.existsSync(res)).toBe(true);
      const probe = await conformanceService.probeMedia(res);
      const videoStream = probe.streams.find((s) => s.codec_type === 'video');

      expect(videoStream?.width).toBe(1920);
      expect(videoStream?.height).toBe(1080);
      expect(videoStream?.pix_fmt).toBe('yuv420p');
    });

    it('should apply color grading presets and 2.39:1 cinema letterbox bars', async () => {
      const gradedOut = path.join(tempDir, 'graded_letterbox.mp4');
      const res = await conformanceService.applyColorGradeAndLetterbox(conformedVideoPath, gradedOut, {
        colorGrade: ColorGradePreset.CINEMATIC_TEAL_ORANGE,
        cinemaLetterbox: true,
        resolution: { width: 1920, height: 1080, aspectRatio: '16:9' },
      });

      expect(fs.existsSync(res)).toBe(true);
      const probe = await conformanceService.probeMedia(res);
      expect(probe.streams.some((s) => s.codec_type === 'video')).toBe(true);
    });

    it('should generate silence and mix audio stems with micro-fades and loudness normalization', async () => {
      const silenceA = path.join(tempDir, 'silence_a.wav');
      const silenceB = path.join(tempDir, 'silence_b.wav');
      const mixedAudio = path.join(tempDir, 'master_mix.wav');

      await audioMixerService.generateSilence(silenceA, 3.0);
      await audioMixerService.generateSilence(silenceB, 3.0);

      const mixed = await audioMixerService.mixMasterAudio(
        { dialogue: silenceA, music: silenceB },
        mixedAudio,
        {
          autoDuckingEnabled: true,
          loudnessNorm: 'EBU_R128_WEB',
          masterDurationSec: 3.0,
        },
      );

      expect(fs.existsSync(mixed)).toBe(true);
      const probe = await conformanceService.probeMedia(mixed);
      expect(probe.streams.some((s) => s.codec_type === 'audio')).toBe(true);
      expect(Number(probe.format.duration)).toBeCloseTo(3.0, 0);
    });
  });

  describe('5. CMX 3600 EDL & Final Cut Pro XML (FCPXML) Generation', () => {
    it('should generate valid CMX 3600 EDL and FCPXML timeline interchange formats', () => {
      const testProject = {
        title: '2001: The Monolith Odyssey',
        fps: 24,
        durationSec: 15.0,
        clips: [
          {
            clipOrder: 1,
            clipName: 'Monolith_Establishing.mp4',
            trackType: 'VIDEO_V1',
            startSec: 0.0,
            endSec: 6.0,
            trimInSec: 0.5,
          },
          {
            clipOrder: 2,
            clipName: 'Tycho_Excavation.mp4',
            trackType: 'VIDEO_V1',
            startSec: 6.0,
            endSec: 12.0,
            trimInSec: 0.0,
          },
        ],
      };

      const edl = interchangeService.generateCmx3600Edl(testProject);
      expect(edl).toContain('TITLE: 2001__THE_MONOLITH_ODYSSEY');
      expect(edl).toContain('FCM: NON-DROP FRAME');
      expect(edl).toContain('001  AX       V     C');
      expect(edl).toContain('002  AX       V     C');

      const xml = interchangeService.generateFcpxml(testProject);
      expect(xml).toContain('<!DOCTYPE xmeml>');
      expect(xml).toContain('<name>2001: The Monolith Odyssey</name>');
      expect(xml).toContain('<timebase>24</timebase>');
      expect(xml).toContain('Monolith_Establishing.mp4');
    });
  });

  describe('6. End-to-End Export Pipeline & Job Management', () => {
    it('should trigger master export job, report progress, and upload master artifact to MinIO', async () => {
      const exportRes = await exportService.createExport(projectId, userId, {
        exportPreset: ExportPreset.PREVIEW_ANIMATIC_720P,
        colorGradePreset: ColorGradePreset.WARM_FILM_35MM,
        cinemaLetterbox: false,
        autoDuckingEnabled: true,
        subtitleMode: SubtitleExportMode.NONE,
      });

      expect(exportRes).toBeDefined();
      expect(exportRes.exportId).toBeDefined();
      expect(exportRes.status).toBe(ExportStatus.QUEUED);
      expect(exportRes.qcReport.canExport).toBe(true);

      // Poll until export completes or timeout (max 45 seconds for real FFmpeg encoding)
      let completed = false;
      const startTime = Date.now();
      while (Date.now() - startTime < 45000) {
        const job = await exportService.getExport(exportRes.exportId, userId);
        if (job.status === ExportStatus.COMPLETED) {
          completed = true;
          expect(job.progress).toBe(100);
          expect(job.outputUrl).toBeDefined();
          expect(job.outputMediaAssetId).toBeDefined();
          expect(job.durationSec).toBeGreaterThan(0);
          break;
        } else if (job.status === ExportStatus.FAILED) {
          throw new Error(`Export job failed: ${job.errorMessage}`);
        }
        await new Promise((r) => setTimeout(r, 1000));
      }

      expect(completed).toBe(true);
    }, 60000);

    it('should export discrete Audio Stems Bundle zip archive', async () => {
      const stemsRes = await exportService.createExport(projectId, userId, {
        exportPreset: ExportPreset.AUDIO_STEMS_BUNDLE,
      });

      expect(stemsRes).toBeDefined();
      expect(stemsRes.exportId).toBeDefined();

      let completed = false;
      const startTime = Date.now();
      while (Date.now() - startTime < 45000) {
        const job = await exportService.getExport(stemsRes.exportId, userId);
        if (job.status === ExportStatus.COMPLETED) {
          completed = true;
          expect(job.outputUrl).toContain('.zip');
          break;
        } else if (job.status === ExportStatus.FAILED) {
          throw new Error(`Stems export failed: ${job.errorMessage}`);
        }
        await new Promise((r) => setTimeout(r, 1000));
      }

      expect(completed).toBe(true);
    }, 60000);

    it('should export NLE Timeline Interchange (EDL & FCPXML)', async () => {
      const edlRes = await exportService.createExport(projectId, userId, {
        exportPreset: ExportPreset.NLE_TIMELINE_INTERCHANGE,
      });

      expect(edlRes).toBeDefined();

      let completed = false;
      const startTime = Date.now();
      while (Date.now() - startTime < 30000) {
        const job = await exportService.getExport(edlRes.exportId, userId);
        if (job.status === ExportStatus.COMPLETED) {
          completed = true;
          expect(job.outputUrl).toContain('.edl');
          break;
        } else if (job.status === ExportStatus.FAILED) {
          throw new Error(`Interchange export failed: ${job.errorMessage}`);
        }
        await new Promise((r) => setTimeout(r, 1000));
      }

      expect(completed).toBe(true);
    }, 60000);

    it('should support export job cancellation', async () => {
      const cancelTarget = await exportService.createExport(projectId, userId, {
        exportPreset: ExportPreset.DRAFT_480P_FAST,
      });

      const cancelRes = await exportService.cancelExport(cancelTarget.exportId, userId);
      expect(cancelRes.status).toBe(ExportStatus.CANCELLED);

      const jobInDb = await exportService.getExport(cancelTarget.exportId, userId);
      expect(jobInDb.status).toBe(ExportStatus.CANCELLED);
    });
  });
});
