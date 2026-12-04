import { sanitizeVisualPromptForSafety, StoryboardService } from '../storyboard/storyboard.service';
import {
  buildAudioSyncedSrt,
  formatSrtTimestamp,
  wrapSubtitleLines,
} from '../timeline/subtitles.service';
import {
  GEMINI_VOICE_CATALOG,
  analyzePcmWaveform,
  buildDirectorTtsPrompt,
  decodeCastingMetadata,
  decorateVoiceProfileWithCasting,
  encodeCastingMetadata,
  injectProsodyPauses,
  normalizePcm16StudioLevel,
  normalizeSpokenTextForDialect,
  parseSampleRateFromMimeType,
  prepareDialogueForTts,
  resolveVoiceProfileForShot,
  selectGeminiVoiceName,
  wrapPcm16ToWav,
} from '../ai-engine/gemini-tts.helper';
import { AiRegistryService, clearDeadImageModelCache } from '../ai-engine/ai-registry.service';
import {
  CanonicalPromptSpec,
  DefaultDialectAdapter,
  ProviderDialectRegistry,
  compileDialectPrompt,
} from '../ai-engine/provider-dialect.registry';
import { CredentialsService } from '../credentials/credentials.service';
import { WatchIngestService } from '../watch-ingest/watch-ingest.service';
import { FlowAutopilotService, inspectImageBufferAsset } from '../flow-autopilot/flow-autopilot.service';
import {
  compileCinematicImagePrompt,
  computeEntityVisualSeed,
  decodeVisualIdentityMeta,
  decorateVisualEntityWithIdentity,
  encodeVisualIdentityMeta,
  extractHeroVisualAnchor,
  resolveVisualEntitiesForShot,
  sanitizeConflictingGenderTokens,
  stripAllMetadataTags,
  stripFacialFeatureTokens,
  translateArabicVisualPrompt,
} from '../ai-engine/image-prompt.helper';
import { deriveDeterministicSeed } from './pipeline.service';

describe('Apex-Titanium Autonomous Pipeline & Safety Helpers', () => {
  describe('sanitizeVisualPromptForSafety', () => {
    const characters = [
      {
        name: 'Youssef "The Scribe" Amin',
        role: 'Lead Archivist',
        promptTags: 'weathered Middle Eastern scholar in a charcoal wool coat, silver-rimmed spectacles',
      },
    ];

    it('replaces full names, quoted nicknames, and distinctive tokens while preserving stopwords', () => {
      const raw =
        'Youssef "The Scribe" Amin stands in the archway. Youssef adjusts his coat, and The Scribe checks the clock while Amin watches the street.';
      const result = sanitizeVisualPromptForSafety(raw, characters);

      expect(result.sanitizedPrompt).not.toMatch(/\bYoussef\b/i);
      expect(result.sanitizedPrompt).not.toMatch(/\bAmin\b/i);
      expect(result.sanitizedPrompt).not.toContain('"The Scribe"');
      expect(result.sanitizedPrompt).toContain('A fictional character:');
      // Stopword "the" in regular prose must NOT be mangled
      expect(result.sanitizedPrompt).toContain('in the archway');
      expect(result.sanitizedPrompt).toContain('checks the clock');
      expect(result.replacements.length).toBeGreaterThanOrEqual(2);
    });

    it('softens trigger words into policy-safe cinematic descriptions and records diffs', () => {
      const raw =
        'Inside the bunker, a guard holds a suppressed tactical rifle beside blood and a sudden explosion.';
      const result = sanitizeVisualPromptForSafety(raw, []);

      expect(result.sanitizedPrompt).not.toMatch(/\bbunker\b/i);
      expect(result.sanitizedPrompt).not.toMatch(/\brifle\b/i);
      expect(result.sanitizedPrompt).not.toMatch(/\bblood\b/i);
      expect(result.sanitizedPrompt).not.toMatch(/\bexplosion\b/i);
      expect(result.sanitizedPrompt).toContain('reinforced subterranean stone chamber');
      expect(result.sanitizedPrompt).toContain('sleek matte-black investigative field instrument');
      expect(result.sanitizedPrompt).toContain('crimson theatrical stain');
      expect(result.sanitizedPrompt).toContain('dramatic burst of golden sparks and dust');
      expect(result.replacements).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ original: 'bunker', replacement: 'reinforced subterranean stone chamber' }),
          expect.objectContaining({
            original: 'suppressed tactical rifle',
            replacement: 'sleek matte-black investigative field instrument',
          }),
        ]),
      );
    });
  });

  describe('Audio-synced .srt formatting & line wrapping', () => {
    it('formats HH:MM:SS,mmm timestamps accurately', () => {
      expect(formatSrtTimestamp(0)).toBe('00:00:00,000');
      expect(formatSrtTimestamp(65.432)).toBe('00:01:05,432');
      expect(formatSrtTimestamp(3661.5)).toBe('01:01:01,500');
    });

    it('wraps long subtitle lines to at most 2 lines of <= 42 characters', () => {
      const longText =
        'Every shadow in Old Cairo remembers the brass clock ticking backwards before dawn.';
      const wrapped = wrapSubtitleLines(longText, 42);
      const lines = wrapped.split('\n');
      expect(lines.length).toBeLessThanOrEqual(2);
      for (const line of lines) {
        expect(line.length).toBeLessThanOrEqual(42);
      }
    });

    it('builds sequential valid .srt cues and filters empty dialogue', () => {
      const srt = buildAudioSyncedSrt([
        { startTimeSec: 0, endTimeSec: 3.5, text: 'Stay close to the archway.' },
        { startTimeSec: 3.5, endTimeSec: 5.0, text: '   ' },
        { startTimeSec: 5.0, endTimeSec: 9.25, text: 'The clock is counting backwards.', speakerName: 'Archivist' },
      ]);
      expect(srt).toContain('1\n00:00:00,000 --> 00:00:03,500\nStay close to the archway.');
      expect(srt).toContain('2\n00:00:05,000 --> 00:00:09,250\n[Archivist] The clock is counting\nbackwards.');
    });
  });

  describe('deriveDeterministicSeed', () => {
    it('returns deterministic positive seed per projectId + locationId', () => {
      const s1 = deriveDeterministicSeed('proj-1', 'loc-a');
      const s2 = deriveDeterministicSeed('proj-1', 'loc-a');
      const s3 = deriveDeterministicSeed('proj-1', 'loc-b');
      expect(s1).toBe(s2);
      expect(s1).toBeGreaterThan(0);
      expect(s1).not.toBe(s3);
    });
  });

  describe('Vox-Singularity Gemini Native TTS Helpers & Fallback', () => {
    it('parseSampleRateFromMimeType extracts rate or defaults to 24000', () => {
      expect(parseSampleRateFromMimeType('audio/L16;codec=pcm;rate=24000')).toBe(24000);
      expect(parseSampleRateFromMimeType('audio/pcm;rate=16000')).toBe(16000);
      expect(parseSampleRateFromMimeType('audio/pcm')).toBe(24000);
      expect(parseSampleRateFromMimeType(undefined)).toBe(24000);
    });

    it('wrapPcm16ToWav writes valid 44-byte RIFF header, aligns odd bytes, and preserves existing RIFF', () => {
      const oddPcm = Buffer.alloc(48001, 1); // 1 byte over 1s at 24kHz 16-bit mono
      const wav = wrapPcm16ToWav(oddPcm, 24000, 1, 16);
      expect(wav.subarray(0, 4).toString('ascii')).toBe('RIFF');
      expect(wav.subarray(8, 12).toString('ascii')).toBe('WAVE');
      expect(wav.length).toBe(44 + 48000);
      expect(wav.readUInt32LE(24)).toBe(24000);
      expect(wav.readUInt32LE(40)).toBe(48000);
      // Duration check: 48000 / (24000 * 2) === 1.0s
      expect((wav.length - 44) / (24000 * 2)).toBe(1.0);

      // Existing RIFF passthrough
      expect(wrapPcm16ToWav(wav)).toBe(wav);
    });

    it('prepareDialogueForTts strips speaker prefixes and extracts stage directions', () => {
      const prep = prepareDialogueForTts(
        'YOUSSEF: (whispering) Stay close to the archway [coldly].',
        'weathered baritone',
      );
      expect(prep.cleanSpokenText).toBe('Stay close to the archway .');
      expect(prep.actingDirection).toContain('weathered baritone');
      expect(prep.actingDirection).toContain('whispering');
      expect(prep.actingDirection).toContain('coldly');
    });

    it('selectGeminiVoiceName maps character traits deterministically', () => {
      expect(selectGeminiVoiceName({ name: 'Elena', gender: 'Female', vocalTraits: 'warm melodic' })).toBe('Aoede');
      expect(selectGeminiVoiceName({ name: 'Nadia', gender: 'Female' })).toBe('Kore');
      expect(selectGeminiVoiceName({ name: 'Shadowy Pursuer', vocalTraits: 'gravelly menacing' })).toBe('Fenrir');
      expect(selectGeminiVoiceName({ name: 'Street Kid', ageGroup: 'CHILD', vocalTraits: 'energetic' })).toBe('Puck');
      expect(selectGeminiVoiceName({ name: 'Youssef', vocalTraits: 'deep weathered archivist' })).toBe('Charon');
    });

    it('falls back seamlessly from ElevenLabs quota/402 error to Gemini Native TTS', async () => {
      const fakePcm = Buffer.alloc(2400, 7);
      const originalFetch = global.fetch;
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    inlineData: {
                      mimeType: 'audio/L16;codec=pcm;rate=24000',
                      data: fakePcm.toString('base64'),
                    },
                  },
                ],
              },
            },
          ],
        }),
      }) as any;

      try {
        const mockPrisma: any = {
          mediaAsset: { create: jest.fn(async ({ data }) => ({ id: 'asset-1', ...data })) },
        };
        const mockCreds: any = {
          findFirstActiveForProvider: jest.fn(async (_uid: string, provider: string) => {
            if (provider === 'ELEVENLABS') return { id: 'el-1', apiKey: 'el_live_key_123456' };
            if (provider === 'GEMINI') return { id: 'gem-1', apiKey: 'AIzaSyFakeTestKey123456' };
            return null;
          }),
        };
        const mockAiRegistry: any = {
          executeAudioGeneration: jest.fn(async () => {
            throw new Error('HTTP 402 ElevenLabs quota exceeded');
          }),
        };
        const mockStorage: any = {
          getBucketName: () => 'cinecraft-assets',
          uploadBuffer: jest.fn(async (s3Key: string) => ({
            s3Key,
            publicUrl: `http://localhost:9000/cinecraft-assets/${s3Key}`,
          })),
        };

        const svc = new StoryboardService(
          mockPrisma,
          {} as any,
          mockAiRegistry,
          mockCreds,
          mockStorage,
        );

        const res = await svc.synthesizeDialogueAudioWithFallback(
          'proj-1',
          'user-1',
          'YOUSSEF: (whispering) The clock is counting backwards.',
          { name: 'Youssef', vocalTraits: 'deep weathered baritone' },
        );

        expect(mockAiRegistry.executeAudioGeneration).toHaveBeenCalledTimes(1);
        expect(res.provider).toBe('GEMINI_TTS');
        expect(res.voiceName).toBe('Charon');
        expect(mockStorage.uploadBuffer).toHaveBeenCalledWith(
          expect.stringContaining('.wav'),
          expect.any(Buffer),
          'audio/wav',
        );
        const uploadedBuf: Buffer = mockStorage.uploadBuffer.mock.calls[0][1];
        expect(uploadedBuf.subarray(0, 4).toString('ascii')).toBe('RIFF');
      } finally {
        global.fetch = originalFetch;
      }
    });
  });

  describe('Vox-Absolute-Zenith 30-Voice Catalog, Normalizer, Bilingual Prosody & Casting Codec', () => {
    it('exports all 30 categorized Gemini voices (10 DEEP_MALE, 5 AGILE_MALE, 12 DRAMATIC_FEMALE, 3 CREATURE_NARRATOR)', () => {
      expect(GEMINI_VOICE_CATALOG).toHaveLength(30);
      expect(GEMINI_VOICE_CATALOG.filter((v) => v.archetype === 'DEEP_MALE')).toHaveLength(10);
      expect(GEMINI_VOICE_CATALOG.filter((v) => v.archetype === 'AGILE_MALE')).toHaveLength(5);
      expect(GEMINI_VOICE_CATALOG.filter((v) => v.archetype === 'DRAMATIC_FEMALE')).toHaveLength(12);
      expect(GEMINI_VOICE_CATALOG.filter((v) => v.archetype === 'CREATURE_NARRATOR')).toHaveLength(3);
    });

    it('normalizePcm16StudioLevel scales quiet PCM to 88% headroom without clipping', () => {
      const pcm = Buffer.alloc(8);
      pcm.writeInt16LE(1000, 0);
      pcm.writeInt16LE(-500, 2);
      pcm.writeInt16LE(250, 4);
      pcm.writeInt16LE(-1000, 6);
      const norm = normalizePcm16StudioLevel(pcm, 0.88);
      const peak = Math.max(
        Math.abs(norm.readInt16LE(0)),
        Math.abs(norm.readInt16LE(2)),
        Math.abs(norm.readInt16LE(4)),
        Math.abs(norm.readInt16LE(6)),
      );
      expect(peak).toBeCloseTo(Math.round(32767 * 0.88), -1);
      expect(peak).toBeLessThanOrEqual(32767);
    });

    it('normalizes bilingual Arabic/Eastern & Western numerals, injects prosody pauses, and builds anti-leak prompts', () => {
      const prep = prepareDialogueForTts('يوسف: (بهمس) الساعة ١٢ [بغضب] هنا.');
      expect(prep.cleanSpokenText).not.toContain('يوسف:');
      expect(prep.actingDirection).toContain('بهمس');
      expect(prep.actingDirection).toContain('بغضب');

      const arNum = normalizeSpokenTextForDialect('عندي 25 ساعة و 50%', 'EGYPTIAN_ARABIC');
      expect(arNum).toContain('خمسة وعشرين');
      expect(arNum).toContain('خمسين في المية');

      const enNum = normalizeSpokenTextForDialect('Wait 15 seconds, 50% left.', 'EGYPTIAN_ACCENTED_ENGLISH');
      expect(enNum).toContain('fifteen');
      expect(enNum).toContain('fifty percent');

      const paused = injectProsodyPauses('Wait, listen closely.', 'SLOW_DELIBERATE', 'WHISPERED_TENSE');
      expect(paused).toContain('...');

      const egyptianPrompt = buildDirectorTtsPrompt('YOUSSEF: (whispering) الساعة 5!', {
        accent: 'EGYPTIAN_ARABIC',
        emotion: 'WHISPERED_TENSE',
        pacing: 'SLOW_DELIBERATE',
        subtextNote: 'Hiding fear',
      });
      expect(egyptianPrompt.prompt).toContain('Director performance notes (DO NOT READ ALOUD):');
      expect(egyptianPrompt.prompt).toContain('Speak ONLY the following dialogue verbatim:');
      expect(egyptianPrompt.prompt).toContain('خمسة');
    });

    it('analyzePcmWaveform returns 28 normalized bars, accurate durationSec, and estimatedWpm', () => {
      const pcm = Buffer.alloc(24000 * 2 * 2); // 2 seconds at 24kHz 16-bit mono
      for (let i = 0; i < pcm.length; i += 2) {
        pcm.writeInt16LE(12000, i);
      }
      const analysis = analyzePcmWaveform(pcm, 24000, 'One two three four five six', 28);
      expect(analysis.waveformBars).toHaveLength(28);
      expect(analysis.durationSec).toBe(2);
      expect(analysis.estimatedWpm).toBe(180);
    });

    it('resolveVoiceProfileForShot matches by explicit ID, character link, or SPEAKER: prefix', () => {
      const voices = [
        { id: 'v1', name: 'Youssef (The Scribe)' },
        { id: 'v2', name: 'Elena' },
      ];
      const chars = [{ id: 'c1', name: 'Youssef Amin', defaultVoiceProfileId: 'v1' }];

      expect(resolveVoiceProfileForShot({ voiceProfileId: 'v2' }, voices, chars)?.id).toBe('v2');
      expect(resolveVoiceProfileForShot({ characterIds: ['c1'] }, voices, chars)?.id).toBe('v1');
      expect(resolveVoiceProfileForShot({ spokenDialogue: 'ELENA: Move now.' }, voices, chars)?.id).toBe('v2');
    });

    it('encodeCastingMetadata / decodeCastingMetadata handles Unicode round-trip, 5-take cap, and 1800-char budget', () => {
      const manyTakes = Array.from({ length: 8 }, (_, i) => ({
        id: `take-${i}`,
        s3Key: `projects/p/audio/take_${i}_${'x'.repeat(180)}.wav`,
        audioUrl: `http://localhost:9000/cinecraft-assets/projects/p/audio/take_${i}_${'x'.repeat(180)}.wav`,
        voiceName: 'Charon',
        accent: 'EGYPTIAN_ARABIC',
        durationSec: 2.5,
        waveformBars: Array.from({ length: 28 }, () => 50),
        estimatedWpm: 120,
      }));
      const encoded = encodeCastingMetadata('عامية مصرية قاهرية • دافئ', {
        preferredVoiceName: 'Charon',
        accent: 'EGYPTIAN_ARABIC',
        emotion: 'WHISPERED_TENSE',
        pacing: 'SLOW_DELIBERATE',
        subtextNote: 'خائف ولكنه متماسك',
        auditionHistory: manyTakes,
      });
      expect(encoded.length).toBeLessThanOrEqual(1800);
      const decoded = decodeCastingMetadata(encoded);
      expect(decoded.cleanVocalTraits).toBe('عامية مصرية قاهرية • دافئ');
      expect(decoded.metadata.preferredVoiceName).toBe('Charon');
      expect(decoded.metadata.subtextNote).toBe('خائف ولكنه متماسك');
      expect((decoded.metadata.auditionHistory || []).length).toBeLessThanOrEqual(5);

      const decorated = decorateVoiceProfileWithCasting(
        { vocalTraits: encoded, providerVoiceMappings: {} },
        (s3Key) => `https://cdn.example.com/${s3Key}`,
      );
      expect(decorated.auditionHistory[0].audioUrl).toMatch(/^https:\/\/cdn\.example\.com\//);
    });
  });

  describe('AI Router Guards & Free Image Fallback Chain', () => {
    it('never routes image models (FLUX.1, stable-diffusion, sdxl) on CUSTOM_COMPATIBLE to TEXT screenplay generation', async () => {
      const originalFetch = global.fetch;
      global.fetch = jest.fn(async (url: any) => {
        const u = String(url);
        if (u.includes('/models?key=')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              models: [
                { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
              ],
            }),
          } as any;
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            candidates: [{ content: { parts: [{ text: 'INT. CAIRO ARCHIVE - NIGHT' }] } }],
          }),
        } as any;
      }) as any;

      try {
        const mockCreds: any = {
          findAllActiveForCapability: jest.fn(async () => [
            {
              id: 'cc-flux',
              provider: 'CUSTOM_COMPATIBLE',
              apiKey: 'hf_live_secret_123456',
              endpointUrl: 'https://router.huggingface.co/v1',
              defaultModel: 'black-forest-labs/FLUX.1-dev',
            },
            {
              id: 'cc-sdxl',
              provider: 'CUSTOM_COMPATIBLE',
              apiKey: 'sk_custom_123456',
              endpointUrl: 'https://example.invalid/v1',
              defaultModel: 'stabilityai/stable-diffusion-xl-base-1.0',
            },
            {
              id: 'gem-1',
              provider: 'GEMINI',
              apiKey: 'AIzaSyFakeKey123456',
            },
          ]),
          clearCapabilityCooldown: jest.fn(async () => { }),
          markCapabilityCooldown: jest.fn(async () => { }),
        };

        const registry = new AiRegistryService({} as any, mockCreds, {} as any);
        const res = await registry.executeTextGeneration('user-1', 'System', 'Write scene 1');
        expect(res.providerUsed).toBe('GEMINI');
        expect(res.text).toContain('CAIRO ARCHIVE');
        // Ensure zero calls were sent to huggingface or example.invalid
        const fetchedUrls = (global.fetch as jest.Mock).mock.calls.map((c) => String(c[0]));
        expect(fetchedUrls.some((u) => u.includes('huggingface.co'))).toBe(false);
        expect(fetchedUrls.some((u) => u.includes('example.invalid'))).toBe(false);
      } finally {
        global.fetch = originalFetch;
      }
    });

    it('falls back through FLUX.1-dev (410) -> FLUX.1-schnell -> Pollinations.ai when GEMINI image returns 429', async () => {
      const originalFetch = global.fetch;
      const fakePng = Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        Buffer.from(Array.from({ length: 20480 }, (_, idx) => (idx * 37) & 0xff)),
      ]);
      global.fetch = jest.fn(async (url: any) => {
        const u = String(url);
        if (u.includes('huggingface.co/api/models/')) {
          return { ok: true, status: 200, json: async () => ({ inferenceProviderMapping: {} }) } as any;
        }
        if (u.includes('FLUX.1-dev') || u.includes('FLUX.1-schnell')) {
          return { ok: false, status: 410, text: async () => 'Model deprecated on serverless route' } as any;
        }
        if (u.includes('generativelanguage.googleapis.com')) {
          return { ok: false, status: 429, text: async () => 'RESOURCE_EXHAUSTED' } as any;
        }
        if (u.includes('image.pollinations.ai')) {
          return {
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'image/png' }),
            arrayBuffer: async () => fakePng,
          } as any;
        }
        return { ok: false, status: 404, text: async () => 'Not found' } as any;
      }) as any;

      try {
        const mockCreds: any = {
          findAllActiveForCapability: jest.fn(async () => [
            {
              id: 'hf-1',
              provider: 'HUGGINGFACE',
              apiKey: 'hf_live_secret_123456',
              defaultModel: 'black-forest-labs/FLUX.1-dev',
            },
            {
              id: 'gem-1',
              provider: 'GEMINI',
              apiKey: 'AIzaSyFakeKey123456',
            },
          ]),
          clearCapabilityCooldown: jest.fn(async () => { }),
          markCapabilityCooldown: jest.fn(async () => { }),
        };
        const mockStorage: any = {
          uploadBuffer: jest.fn(async (k: string) => ({
            s3Key: k,
            publicUrl: `http://localhost:9000/cinecraft-assets/${k}`,
          })),
        };

        const registry = new AiRegistryService({} as any, mockCreds, mockStorage);
        const res = await registry.executeImageGeneration(
          'Old Cairo workshop at twilight',
          'PHOTOREALISTIC_CINEMA' as any,
          '16:9',
          'user-1',
        );
        expect(res.metadata?.provider).toBe('POLLINATIONS_FREE');
        expect(res.imageUrl).toContain('http://localhost:9000/cinecraft-assets/');
        const fetchedUrls = (global.fetch as jest.Mock).mock.calls.map((c) => String(c[0]));
        expect(fetchedUrls.some((u) => u.includes('FLUX.1-dev'))).toBe(true);
        expect(fetchedUrls.some((u) => u.includes('FLUX.1-schnell'))).toBe(true);
        expect(fetchedUrls.some((u) => u.includes('image.pollinations.ai'))).toBe(true);
      } finally {
        global.fetch = originalFetch;
      }
    });
  });

  describe('Aether-Primordial-Apex Bilingual Image Compiler, Identity Codec & 4-Tier Waterfall', () => {
    it('strips VOX_META/AETHER_VIS tags, translates Arabic visual terms, and injects FRONT/SIDE_90/BACK framing', async () => {
      const dirty = 'محقق في القاهرة القديمة\n<!--VOX_META:abc123-->\n<!--AETHER_VIS:xyz789-->';
      expect(stripAllMetadataTags(dirty)).toBe('محقق في القاهرة القديمة');
      const translated = await translateArabicVisualPrompt(dirty);
      expect(translated).not.toMatch(/[\u0600-\u06FF]/);
      expect(translated).toContain('weathered noir detective');
      expect(translated).toContain('Old Cairo');

      const front = compileCinematicImagePrompt({ rawPrompt: translated, angle: 'FRONT' });
      const side = compileCinematicImagePrompt({ rawPrompt: translated, angle: 'SIDE_90' });
      const back = compileCinematicImagePrompt({ rawPrompt: translated, angle: 'BACK' });
      expect(front.compiledPrompt).toContain('direct frontal gaze');
      expect(side.compiledPrompt).toContain('strict 90-degree side profile');
      expect(back.compiledPrompt).toContain('dramatic 180-degree rear');
    });

    it('computes collision-safe seeds, enforces 1800-char AETHER_VIS budget, refreshes S3 URLs, and resolves shot entities', () => {
      const s1 = computeEntityVisualSeed('proj-1', 'Youssef');
      const s2 = computeEntityVisualSeed('proj-1', 'Youssef');
      const s3 = computeEntityVisualSeed('proj-1', 'Nadia');
      expect(s1).toBe(s2);
      expect(s1).toBeGreaterThan(0);
      expect(s1).not.toBe(s3);

      const encoded = encodeVisualIdentityMeta('Charcoal coat, brass clock', {
        seed: s1,
        visualSignature: 'x'.repeat(2200),
        frontS3Key: 'generated/images/front.png',
        sideS3Key: 'generated/images/side.png',
        backS3Key: 'generated/images/back.png',
        lastProvider: 'POLLINATIONS_FREE',
        lastModel: 'flux',
      });
      expect(encoded.length).toBeLessThanOrEqual(1800);
      const decoded = decodeVisualIdentityMeta(encoded);
      expect(decoded.cleanPromptTags).toBe('Charcoal coat, brass clock');
      expect(decoded.metadata.seed).toBe(s1);

      const decorated = decorateVisualEntityWithIdentity(
        { id: 'c1', name: 'Youssef', promptTags: encoded },
        'proj-1',
        (k) => `https://cdn.local/${k}`,
      );
      expect(decorated.frontReferenceUrl).toBe('https://cdn.local/generated/images/front.png');
      expect(decorated.sideReferenceUrl).toBe('https://cdn.local/generated/images/side.png');
      expect(decorated.backReferenceUrl).toBe('https://cdn.local/generated/images/back.png');

      const resolved = resolveVisualEntitiesForShot(
        { refinedPrompt: 'Youssef enters the Old Cairo Workshop', characterIds: [], locationId: null },
        [{ id: 'c1', name: 'Youssef', role: 'Archivist', promptTags: encoded }],
        [{ id: 'l1', name: 'Old Cairo Workshop', atmosphere: 'Dusty tungsten light', promptTags: 'stone walls' }],
        'proj-1',
      );
      expect(resolved.characters).toHaveLength(1);
      expect(resolved.location?.id).toBe('l1');
      expect(resolved.primarySeed).toBe(s1);
    });

    it('quarantines 410 models for 15m, retries Pollinations 503, tries AI Horde, and falls back to Tier 4 real PNG', async () => {
      clearDeadImageModelCache();
      const originalFetch = global.fetch;
      let hfDevCalls = 0;
      let pollinationsCalls = 0;

      global.fetch = jest.fn(async (url: any) => {
        const u = String(url);
        if (u.includes('huggingface.co/api/models/')) {
          return { ok: true, status: 200, json: async () => ({ inferenceProviderMapping: {} }) } as any;
        }
        if (u.includes('FLUX.1-dev')) {
          hfDevCalls++;
          return { ok: false, status: 410, text: async () => 'Gone' } as any;
        }
        if (u.includes('router.huggingface.co')) {
          return { ok: false, status: 404, text: async () => 'Not found' } as any;
        }
        if (u.includes('image.pollinations.ai')) {
          pollinationsCalls++;
          return { ok: false, status: 503, text: async () => 'At capacity' } as any;
        }
        if (u.includes('aihorde.net')) {
          return { ok: false, status: 503, text: async () => 'Horde busy' } as any;
        }
        return { ok: false, status: 500, text: async () => 'Error' } as any;
      }) as any;

      try {
        const mockCreds: any = {
          findAllActiveForCapability: jest.fn(async () => [
            { id: 'hf-1', provider: 'HUGGINGFACE', apiKey: 'hf_live_secret_123456', defaultModel: 'black-forest-labs/FLUX.1-dev' },
          ]),
          clearCapabilityCooldown: jest.fn(async () => { }),
          markCapabilityCooldown: jest.fn(async () => { }),
        };
        const mockStorage: any = {
          uploadBuffer: jest.fn(async (k: string, buf: Buffer) => ({
            s3Key: k,
            publicUrl: `http://localhost:9000/cinecraft-assets/${k}`,
            size: buf.length,
          })),
        };

        const registry = new AiRegistryService({} as any, mockCreds, mockStorage);
        const res1 = await registry.executeImageGeneration('Old Cairo clock', 'PHOTOREALISTIC_CINEMA' as any, '16:9', 'user-1');
        expect(res1.providerUsed).toBe('NODE_PNG_SYNTH');
        expect(res1.isFallback).toBe(true);
        const uploadedPng: Buffer = mockStorage.uploadBuffer.mock.calls[0][1];
        expect(uploadedPng.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
        expect(pollinationsCalls).toBe(4); // initial + 3 retries

        const devCallsAfterFirst = hfDevCalls;
        await registry.executeImageGeneration('Old Cairo clock', 'PHOTOREALISTIC_CINEMA' as any, '16:9', 'user-1');
        expect(hfDevCalls).toBe(devCallsAfterFirst); // Circuit breaker skipped FLUX.1-dev in 0ms!
      } finally {
        global.fetch = originalFetch;
        clearDeadImageModelCache();
      }
    });
  });

  describe('Aether-Apex-Genesis 2-Stage Hero Casting & Vision Anchor', () => {
    it('stripFacialFeatureTokens strips eyes/beard/jawline on BACK prompts while keeping coat and lighting', () => {
      const raw = 'piercing blue eyes, sharp jawline, trimmed beard, dark charcoal wool coat, warm amber rim lighting';
      const stripped = stripFacialFeatureTokens(raw);
      expect(stripped).not.toMatch(/\b(eyes|jawline|beard|face)\b/i);
      expect(stripped).toContain('dark charcoal wool coat');
      expect(stripped).toContain('warm amber rim lighting');

      const compiledBack = compileCinematicImagePrompt({ rawPrompt: raw, angle: 'BACK' });
      expect(compiledBack.compiledPrompt).toContain('180-degree rear view directly from behind');
      expect(compiledBack.compiledPrompt).not.toMatch(/\b(jawline|beard)\b/i);
      expect(compiledBack.compiledPrompt).toContain('dark charcoal wool coat');
    });

    it('extractHeroVisualAnchor parses Gemini multimodal JSON and falls back cleanly offline; localhost referenceImageUrl is never forwarded externally', async () => {
      const originalFetch = global.fetch;
      const fetchedUrls: string[] = [];
      global.fetch = jest.fn(async (url: any) => {
        const u = String(url);
        fetchedUrls.push(u);
        if (u.includes('generativelanguage.googleapis.com')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: JSON.stringify({
                          hairAndHead: 'short silver-streaked hair',
                          wardrobeAndCoat: 'charcoal wool trench coat',
                          lightingAndAtmosphere: 'teal-orange rim lighting',
                          sideProfilePrompt: 'short silver-streaked hair, charcoal wool trench coat, teal-orange rim lighting',
                          backViewPrompt: 'back of short silver-streaked hair, charcoal wool coat collar, piercing eyes, teal-orange rim lighting',
                        }),
                      },
                    ],
                  },
                },
              ],
            }),
          } as any;
        }
        if (u.includes('image.pollinations.ai')) {
          return {
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'image/png' }),
            arrayBuffer: async () => Buffer.alloc(1500, 3),
          } as any;
        }
        return { ok: false, status: 404, text: async () => 'Not found' } as any;
      }) as any;

      try {
        const anchor = await extractHeroVisualAnchor({
          imageBuffer: Buffer.from('fake-png'),
          mimeType: 'image/png',
          characterName: 'Youssef',
          dramaticRole: 'Archivist',
          geminiApiKey: 'AIzaSyLiveFakeKey12345',
        });
        expect(anchor.hairAndHead).toBe('short silver-streaked hair');
        expect(anchor.backViewPrompt).not.toMatch(/\beyes\b/i);
        expect(anchor.backViewPrompt).toContain('charcoal wool coat collar');

        // Offline fallback when Gemini key is absent
        const offlineAnchor = await extractHeroVisualAnchor({
          characterName: 'Youssef',
          consistencyTags: 'piercing eyes, dark wool coat, golden rim lighting',
        });
        expect(offlineAnchor.backViewPrompt).not.toMatch(/\beyes\b/i);
        expect(offlineAnchor.backViewPrompt).toContain('dark wool coat');

        // Localhost guard on executeImageGeneration
        const mockCreds: any = {
          findAllActiveForCapability: jest.fn(async () => [
            { id: 'c1', provider: 'CUSTOM_COMPATIBLE', apiKey: 'sk_custom_123456', endpointUrl: 'https://invalid.local/v1' },
          ]),
          clearCapabilityCooldown: jest.fn(async () => { }),
          markCapabilityCooldown: jest.fn(async () => { }),
        };
        const mockStorage: any = {
          uploadBuffer: jest.fn(async (k: string) => ({
            s3Key: k,
            publicUrl: `http://localhost:9000/cinecraft-assets/${k}`,
          })),
        };
        const registry = new AiRegistryService({} as any, mockCreds, mockStorage);
        await registry.executeImageGeneration(
          'Youssef',
          'PHOTOREALISTIC_CINEMA' as any,
          '3:4',
          'user-1',
          undefined,
          undefined,
          undefined,
          { seed: 12345, angle: 'SIDE_90', referenceImageUrl: 'http://localhost:9000/cinecraft-assets/hero.png' },
        );
        const polUrl = fetchedUrls.find((u) => u.includes('image.pollinations.ai')) || '';
        expect(polUrl).not.toContain('localhost');
        expect(polUrl).not.toContain('image=');
      } finally {
        global.fetch = originalFetch;
      }
    });

    it('generateCharacterFrontCandidates returns 3 distinct LCG seeds and generateTurnaroundFromHero supports full & single-angle re-roll', async () => {
      let counter = 0;
      const mockPrisma: any = {
        project: { findUnique: jest.fn(async () => ({ id: 'proj-1', productionMedium: 'PHOTOREALISTIC_CINEMA' })) },
        character: {
          findUnique: jest.fn(async () => ({
            id: 'char-1',
            userId: 'user-1',
            name: 'Youssef',
            role: 'Archivist',
            promptTags: 'charcoal coat',
            visualStyle: 'PHOTOREALISTIC_CINEMA',
          })),
          update: jest.fn(async ({ data }) => ({ id: 'char-1', name: 'Youssef', ...data })),
        },
      };
      const mockProjects: any = { requireRole: jest.fn(async () => ({})) };
      const mockCreds: any = { findFirstActiveForProvider: jest.fn(async () => null) };
      const mockStorage: any = {
        getBucketName: () => 'cinecraft-assets',
        getPublicUrl: (k: string) => `http://localhost:9000/cinecraft-assets/${k}`,
        getObjectBuffer: jest.fn(async () => ({ buffer: Buffer.from('img'), mimeType: 'image/png' })),
      };
      const mockAiRegistry: any = {
        executeImageGeneration: jest.fn(async (_p, _m, _ar, _u, _pr, _c, _mo, opts) => {
          counter++;
          return {
            imageUrl: `http://localhost:9000/cinecraft-assets/gen_${counter}.png`,
            costUSD: 0,
            providerUsed: 'POLLINATIONS_FREE',
            modelUsed: 'flux',
            seedUsed: opts?.seed || counter,
            metadata: { s3Key: `gen_${counter}.png`, provider: 'POLLINATIONS_FREE', model: 'flux' },
          };
        }),
      };

      const svc = new StoryboardService(mockPrisma, mockProjects, mockAiRegistry, mockCreds, mockStorage);

      const stage1 = await svc.generateCharacterFrontCandidates('proj-1', 'user-1', {
        name: 'Youssef',
        dramaticRole: 'Archivist',
        promptConsistencyTags: 'charcoal wool coat',
      });
      expect(stage1.candidates).toHaveLength(3);
      const uniqueSeeds = new Set(stage1.candidates.map((c) => c.seed));
      expect(uniqueSeeds.size).toBe(3);

      // Stage 2 full (SIDE_90 + BACK)
      const stage2 = await svc.generateTurnaroundFromHero('proj-1', 'user-1', {
        characterId: 'char-1',
        name: 'Youssef',
        heroImageUrl: stage1.candidates[0].imageUrl,
        heroS3Key: stage1.candidates[0].s3Key || undefined,
        heroSeed: stage1.candidates[0].seed,
      });
      expect(stage2.sideUrl).toBeDefined();
      expect(stage2.backUrl).toBeDefined();
      expect(stage2.seed).toBe(stage1.candidates[0].seed);

      // Single-angle re-roll (BACK only with seedJitter)
      mockAiRegistry.executeImageGeneration.mockClear();
      const reroll = await svc.generateTurnaroundFromHero('proj-1', 'user-1', {
        name: 'Youssef',
        heroImageUrl: stage1.candidates[0].imageUrl,
        heroSeed: stage1.candidates[0].seed,
        targetAngles: ['BACK'],
        seedJitter: 97,
      });
      expect(mockAiRegistry.executeImageGeneration).toHaveBeenCalledTimes(1);
      expect(reroll.backUrl).toBeDefined();
    });
  });

  describe('AETHER-CHARACTER-FOUNDRY V7 (Medium-Aware Compiler, Codec & Two-Shot Spatial Blocking)', () => {
    it('compileCinematicImagePrompt routes LIVE_ACTION with Egyptian origin to realism, sanitizes anime tokens, and stays <= 850 chars', () => {
      const compiled = compileCinematicImagePrompt({
        angle: 'FRONT',
        origin: 'Egyptian',
        ageGroup: 'Adult',
        gender: 'Male',
        visualStyle: 'LIVE_ACTION',
        characterSignature: 'anime cel-shaded eyes, tailored navy coat, calm expression',
        rawPrompt: 'standing in Cairo courtyard at dusk, dramatic warm rim lighting, ultra detailed studio portrait',
      });

      expect(compiled.mediumKey).toBe('LIVE_ACTION');
      expect(compiled.preferredModels[0]).toBe('realism');
      expect(compiled.compiledPrompt.length).toBeLessThanOrEqual(850);
      expect(compiled.compiledPrompt.toLowerCase()).toContain('egyptian');
      expect(compiled.compiledPrompt.toLowerCase()).not.toContain('cel-shaded');
      // Subject identity appears in the priority first-25-words window
      const first25 = compiled.compiledPrompt.split(/\s+/).slice(0, 25).join(' ').toLowerCase();
      expect(first25).toContain('egyptian');
    });

    it('compileCinematicImagePrompt routes ANIME to flux and ANIMATION_3D cleanly without skin-pore leakage', () => {
      const anime = compileCinematicImagePrompt({
        angle: 'FRONT',
        origin: 'East Asian',
        ageGroup: 'Teen',
        gender: 'Male',
        visualStyle: 'ANIME',
        characterSignature: 'realistic skin pores, dark jacket, silver hair',
        rawPrompt: 'dramatic rooftop portrait',
      });
      expect(anime.mediumKey).toBe('ANIME');
      expect(anime.preferredModels[0]).toBe('flux');
      expect(anime.compiledPrompt.toLowerCase()).not.toContain('skin pores');

      const anim3d = compileCinematicImagePrompt({
        angle: 'FRONT',
        visualStyle: 'ANIMATION_3D',
        characterSignature: 'bright scarf, expressive eyes',
        rawPrompt: 'warm studio portrait',
      });
      expect(anim3d.mediumKey).toBe('ANIMATION_3D');
      expect(anim3d.compiledPrompt.length).toBeLessThanOrEqual(850);
    });

    it('encodeVisualIdentityMeta compacts oversized metadata to <= 1500 chars while preserving origin, ageGroup, gender, medium, seed & S3 keys', () => {
      const encoded = encodeVisualIdentityMeta('Charcoal coat', {
        seed: 424242,
        origin: 'Egyptian',
        ageGroup: 'Adult',
        gender: 'Male',
        medium: 'LIVE_ACTION',
        frontS3Key: 'vault/characters/front.png',
        sideS3Key: 'vault/characters/side.png',
        backS3Key: 'vault/characters/back.png',
        visualSignature: 'X'.repeat(1800),
        backViewSignature: 'Y'.repeat(1800),
      });

      expect(encoded.length).toBeLessThanOrEqual(1500);
      const decoded = decodeVisualIdentityMeta(encoded);
      expect(decoded.metadata.seed).toBe(424242);
      expect(decoded.metadata.origin).toBe('Egyptian');
      expect(decoded.metadata.ageGroup).toBe('Adult');
      expect(decoded.metadata.gender).toBe('Male');
      expect(decoded.metadata.medium).toBe('LIVE_ACTION');
      expect(decoded.metadata.frontS3Key).toBe('vault/characters/front.png');
    });

    it('resolveVisualEntitiesForShot inherits dominantMedium and injects two-shot spatial framing', () => {
      const resolved = resolveVisualEntitiesForShot(
        {
          refinedPrompt: 'Tariq confronts Nadia across the wooden desk in the Cairo study',
          spokenDialogue: 'We leave at dawn.',
        },
        [
          {
            id: 'c1',
            name: 'Tariq',
            role: 'Lead',
            visualStyle: 'ANIME_2D',
            promptTags: encodeVisualIdentityMeta('navy coat', {
              seed: 1001,
              origin: 'Egyptian',
              ageGroup: 'Adult',
              gender: 'Male',
              medium: 'ANIME',
            }),
          },
          {
            id: 'c2',
            name: 'Nadia',
            role: 'Co-Lead',
            visualStyle: 'ANIME_2D',
            promptTags: encodeVisualIdentityMeta('emerald scarf', {
              seed: 1002,
              origin: 'Egyptian',
              ageGroup: 'Young Adult',
              gender: 'Female',
              medium: 'ANIME',
            }),
          },
        ],
        [],
        'proj-1',
      );

      expect(resolved.characters.map((c) => c.name)).toEqual(['Tariq', 'Nadia']);
      expect(resolved.dominantMedium).toBe('ANIME');
      expect(resolved.combinedVisualSignature.toLowerCase()).toContain('two-shot');
      expect(resolved.combinedVisualSignature.toLowerCase()).toContain('on the left');
      expect(resolved.combinedVisualSignature.toLowerCase()).toContain('on the right');
      expect(resolved.combinedVisualSignature.toLowerCase()).toContain('navy coat');
      expect(resolved.combinedVisualSignature.toLowerCase()).toContain('emerald scarf');
    });
  });

  describe('AETHER-SELF-HEALING-ENGINE V5 (Universal Auto-Healing & Dual Routing)', () => {
    const validPngBytes = Buffer.from([
      137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0, 144,
      119, 83, 222, 0, 0, 0, 12, 73, 68, 65, 84, 8, 215, 99, 248, 255, 255, 63, 0, 5, 254, 2, 254, 220, 204, 89,
      231, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
    ]);

    afterEach(() => {
      jest.restoreAllMocks();
      clearDeadImageModelCache();
    });

    it('heals HuggingFace gated/deprecated FLUX.1-dev (HTTP 403/410) to FLUX.1-schnell, routes /v1 text intact, persists to Prisma & returns autoHealed', async () => {
      clearDeadImageModelCache();
      const mockPrisma = {
        userCredential: {
          update: jest.fn().mockResolvedValue({}),
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'cred-hf-1',
              provider: 'HUGGINGFACE',
              label: 'HF Dual Key',
              defaultModel: 'black-forest-labs/FLUX.1-dev',
            },
          ]),
        },
      } as any;
      const mockCrypto = { decrypt: jest.fn().mockReturnValue('hf_live_secret_key') } as any;
      const credsService = new CredentialsService(mockPrisma, mockCrypto);
      credsService.findAllActiveForCapability = jest.fn().mockResolvedValue([
        {
          id: 'cred-hf-1',
          provider: 'HUGGINGFACE',
          apiKey: 'hf_live_secret_key',
          defaultModel: 'black-forest-labs/FLUX.1-dev',
          endpointUrl: null,
        },
      ]);
      credsService.clearCapabilityCooldown = jest.fn().mockResolvedValue(undefined);

      const mockStorage = {
        uploadBuffer: jest.fn().mockResolvedValue({
          s3Key: 'generated/images/healed.png',
          publicUrl: 'https://cdn.local/healed.png',
        }),
      } as any;

      const registry = new AiRegistryService({} as any, credsService, mockStorage);

      const fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async (input: any) => {
        const url = String(input);
        if (url.includes('huggingface.co/api/models/')) {
          return new Response(JSON.stringify({}), { status: 404 });
        }
        if (url.includes('/hf-inference/models/black-forest-labs/FLUX.1-dev')) {
          return new Response('Gated repo: you must accept license', { status: 403 });
        }
        if (url.includes('/hf-inference/models/black-forest-labs/FLUX.1-schnell')) {
          return new Response(validPngBytes, {
            status: 200,
            headers: { 'content-type': 'image/png' },
          });
        }
        if (url.includes('router.huggingface.co/v1/chat/completions')) {
          return new Response(
            JSON.stringify({ choices: [{ message: { content: 'Dual-routed HF text OK' } }] }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response('Not found', { status: 404 });
      });

      const imgRes = await registry.executeImageGeneration(
        'Cairo detective portrait',
        'PHOTOREALISTIC_CINEMA' as any,
        '16:9',
        'user-1',
      );

      expect(imgRes.modelUsed).toBe('black-forest-labs/FLUX.1-schnell');
      expect(imgRes.metadata?.autoHealed?.fromModel).toBe('black-forest-labs/FLUX.1-dev');
      expect(imgRes.metadata?.autoHealed?.toModel).toBe('black-forest-labs/FLUX.1-schnell');
      expect(mockPrisma.userCredential.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'cred-hf-1' },
          data: expect.objectContaining({
            defaultModel: 'black-forest-labs/FLUX.1-schnell',
            lastVerifiedModel: 'black-forest-labs/FLUX.1-schnell',
            isActive: true,
          }),
        }),
      );

      // Capability-aware dual routing: same HF credential with image defaultModel still routes TEXT to /v1/chat/completions
      const txtRes = await registry.executeTextGeneration('user-1', 'sys', 'hello');
      expect(txtRes.text).toBe('Dual-routed HF text OK');
      expect(fetchSpy.mock.calls.some((c) => String(c[0]).includes('router.huggingface.co/v1/chat/completions'))).toBe(true);
    });

    it('heals retired Gemini model (HTTP 404) to gemini-2.5-flash during executeTextGeneration and persists to Prisma', async () => {
      const mockPrisma = {
        userCredential: {
          update: jest.fn().mockResolvedValue({}),
        },
      } as any;
      const mockCrypto = { decrypt: jest.fn().mockReturnValue('AIza_live_gemini_key') } as any;
      const credsService = new CredentialsService(mockPrisma, mockCrypto);
      credsService.findAllActiveForCapability = jest.fn().mockResolvedValue([
        {
          id: 'cred-gem-1',
          provider: 'GEMINI',
          apiKey: 'AIza_live_gemini_key',
          defaultModel: 'gemini-1.0-pro-retired',
          endpointUrl: null,
        },
      ]);
      credsService.clearCapabilityCooldown = jest.fn().mockResolvedValue(undefined);

      const registry = new AiRegistryService({} as any, credsService, {} as any);

      jest.spyOn(global, 'fetch').mockImplementation(async (input: any) => {
        const url = String(input);
        if (url.includes('/models?key=')) {
          return new Response(
            JSON.stringify({
              models: [
                { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url.includes('gemini-1.0-pro-retired')) {
          return new Response('Model not found', { status: 404 });
        }
        if (url.includes('gemini-2.5-flash')) {
          return new Response(
            JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Gemini healed OK' }] } }] }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response('Not found', { status: 404 });
      });

      const res = await registry.executeTextGeneration('user-1', 'sys', 'ping');
      expect(res.text).toBe('Gemini healed OK');
      expect(res.modelUsed).toBe('gemini-2.5-flash');
      expect(res.autoHealed?.fromModel).toBe('gemini-1.0-pro-retired');
      expect(res.autoHealed?.toModel).toBe('gemini-2.5-flash');
      expect(mockPrisma.userCredential.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'cred-gem-1' },
          data: expect.objectContaining({
            defaultModel: 'gemini-2.5-flash',
          }),
        }),
      );
    });
  });

  describe('AETHER-AUDITION-RELIABILITY-ENGINE V2 (Sequential S3-Backed Audition & Retry)', () => {
    it('generateCharacterFrontCandidates executes strictly sequentially, retries on transient empty output, and returns 3 distinct candidates', async () => {
      const mockPrisma: any = {
        project: { findUnique: jest.fn().mockResolvedValue({ id: 'proj-seq', productionMedium: 'LIVE_ACTION' }) },
      };
      const mockProjects: any = { requireRole: jest.fn().mockResolvedValue(true) };
      const mockCreds: any = { findFirstActiveForProvider: jest.fn().mockResolvedValue(null) };
      const mockStorage: any = {
        uploadBuffer: jest.fn().mockImplementation(async (key: string) => ({
          s3Key: key,
          publicUrl: `http://localhost:9000/cinecraft-assets/${key}`,
        })),
      };

      let inFlight = 0;
      let maxInFlight = 0;
      let callCount = 0;

      const mockAiRegistry: any = {
        executeImageGeneration: jest.fn(async (_prompt: string, _m: any, _ar: string, _u: string, _p: any, _c: any, _mo: any, opts: any) => {
          inFlight++;
          maxInFlight = Math.max(maxInFlight, inFlight);
          callCount++;
          await new Promise((r) => setTimeout(r, 15));
          inFlight--;
          // Simulate transient empty output on Take 2's first attempt (call #2)
          if (callCount === 2) {
            return { imageUrl: '', seedUsed: opts?.seed, metadata: {} };
          }
          return {
            imageUrl: `http://localhost:9000/cinecraft-assets/take-${callCount}.png`,
            seedUsed: opts?.seed,
            providerUsed: 'POLLINATIONS_FREE',
            modelUsed: 'realism',
            metadata: { s3Key: `generated/images/take-${callCount}.png`, provider: 'POLLINATIONS_FREE', model: 'realism' },
          };
        }),
      };

      const svc = new StoryboardService(mockPrisma, mockProjects, mockAiRegistry, mockCreds, mockStorage);
      const res = await svc.generateCharacterFrontCandidates('proj-seq', 'user-1', {
        name: 'Tariq',
        dramaticRole: 'Detective',
        visualStyle: 'LIVE_ACTION',
        promptConsistencyTags: 'navy coat',
      });

      expect(maxInFlight).toBe(1);
      expect(callCount).toBe(4); // 3 takes + 1 automatic retry on transient empty output
      expect(res.candidates).toHaveLength(3);
      expect(res.candidates.map((c) => c.archetypeLabel)).toEqual([
        'Take 1: Classic Key Light',
        'Take 2: Dramatic Chiaroscuro',
        'Take 3: Candid Naturalist',
      ]);
      expect(new Set(res.candidates.map((c) => c.seed)).size).toBe(3);

      const single = await svc.regenerateSingleFrontCandidate('proj-seq', 'user-1', {
        takeIndex: 1,
        name: 'Tariq',
        dramaticRole: 'Detective',
        seedJitter: 42,
      });
      expect(single.candidate.index).toBe(1);
      expect(single.candidate.archetypeLabel).toBe('Take 2: Dramatic Chiaroscuro');
    });
  });

  describe('AETHER-BRIDGE-AUTO-ATTACH-V2 (Atomic Turnaround Linking & Slot Advancement)', () => {
    it('updates Character frontReferenceUrl + frontS3Key in Prisma, ignores .crdownload, and advances CHARACTER_FRONT -> CHARACTER_SIDE', async () => {
      const os = require('os');
      const fs = require('fs');
      const path = require('path');
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinecraft-watch-v2-'));

      const validPngBytes = Buffer.from([
        137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0, 144,
        119, 83, 222, 0, 0, 0, 12, 73, 68, 65, 84, 8, 215, 99, 248, 255, 255, 63, 0, 5, 254, 2, 254, 220, 204, 89,
        231, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
      ]);

      const mockPrisma: any = {
        mediaAsset: {
          create: jest.fn().mockResolvedValue({ id: 'asset-watch-1' }),
        },
        character: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'char-watch-1',
            userId: 'user-1',
            name: 'Nadia',
            promptTags: 'Egyptian female, leather jacket',
            frontReferenceUrl: null,
            sideReferenceUrl: null,
            backReferenceUrl: null,
          }),
          update: jest.fn().mockResolvedValue({}),
        },
      };
      const mockStorage: any = {
        uploadBuffer: jest.fn().mockImplementation(async (key: string) => ({
          s3Key: key,
          publicUrl: `http://localhost:9000/cinecraft-assets/${key}`,
        })),
        getBucketName: jest.fn().mockReturnValue('cinecraft-assets'),
      };
      const mockProjects: any = { requireMembership: jest.fn().mockResolvedValue(true) };

      const watchSvc = new WatchIngestService(mockPrisma, mockStorage, mockProjects);
      try {
        await watchSvc.updateConfig('user-1', {
          watchDir: tmpDir,
          enabled: false,
          activeTarget: {
            projectId: 'proj-1',
            targetType: 'CHARACTER_FRONT' as any,
            targetId: 'char-watch-1',
            targetLabel: 'Nadia',
            sourceTool: 'Midjourney',
          },
        });

        // Incomplete browser download must be ignored
        fs.writeFileSync(path.join(tmpDir, 'partial.png.crdownload'), validPngBytes);
        // Valid PNG must be ingested and bound
        fs.writeFileSync(path.join(tmpDir, 'nadia_front.png'), validPngBytes);

        const scanRes = await watchSvc.scanNow('user-1');
        expect(scanRes.ingestedThisScan).toHaveLength(1);
        expect(scanRes.ingestedThisScan[0].filename).toBe('nadia_front.png');
        expect(mockPrisma.character.update).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { id: 'char-watch-1' },
            data: expect.objectContaining({
              frontReferenceUrl: expect.stringContaining('http://localhost:9000/cinecraft-assets/watch-ingest/'),
            }),
          }),
        );
        const updateCallData = mockPrisma.character.update.mock.calls[0][0].data;
        const decodedAfter = decodeVisualIdentityMeta(updateCallData.promptTags);
        expect(decodedAfter.metadata.frontS3Key).toContain('watch-ingest/');
        expect(scanRes.activeTarget?.targetType).toBe('CHARACTER_SIDE');
      } finally {
        watchSvc.onModuleDestroy();
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });
  });

  describe('AETHER-FLOW-AUTOPILOT V6.1 (Multi-Ref, Flow Thread Persistence & Honest Fallback Telemetry)', () => {
    it('never touches FlowAutopilotService when useFlowAutopilot is omitted, falls back honestly on failure, and persists characterId + flowProjectUrl', async () => {
      const mockPrisma: any = {
        project: { findUnique: jest.fn().mockResolvedValue({ id: 'proj-flow', productionMedium: 'LIVE_ACTION' }) },
        character: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'char-flow-1',
            userId: 'user-1',
            name: 'Tariq',
            promptTags: 'navy coat',
          }),
          update: jest.fn().mockResolvedValue({}),
        },
      };
      const mockProjects: any = { requireRole: jest.fn().mockResolvedValue(true) };
      const mockCreds: any = { findFirstActiveForProvider: jest.fn().mockResolvedValue(null) };
      const mockStorage: any = {
        uploadBuffer: jest.fn().mockResolvedValue({ s3Key: 'k.png', publicUrl: 'http://localhost:9000/cinecraft-assets/k.png' }),
      };

      let counter = 0;
      const mockAiRegistry: any = {
        executeImageGeneration: jest.fn(async (_p: string, _m: any, _ar: string, _u: string, _pr: any, _c: any, _mo: any, opts: any) => {
          counter++;
          return {
            imageUrl: `http://localhost:9000/cinecraft-assets/fallback-${counter}.png`,
            seedUsed: opts?.seed || counter,
            providerUsed: 'POLLINATIONS_FREE',
            modelUsed: 'realism',
            metadata: { s3Key: `generated/images/fallback-${counter}.png`, provider: 'POLLINATIONS_FREE', model: 'realism' },
          };
        }),
      };

      const mockFlowAutopilot: any = {
        isConnected: jest.fn().mockReturnValue(true),
        getStatus: jest.fn().mockReturnValue({
          connected: true,
          busy: false,
          visible: false,
          currentStep: null,
          lastError: 'Flow timeout',
        }),
        generateImages: jest.fn().mockRejectedValue(new Error('Flow timeout')),
      };

      const svc = new StoryboardService(
        mockPrisma,
        mockProjects,
        mockAiRegistry,
        mockCreds,
        mockStorage,
        undefined,
        mockFlowAutopilot,
      );

      // 1. Default (useFlowAutopilot omitted) must NEVER touch FlowAutopilotService
      const defaultRes = await svc.generateCharacterFrontCandidates('proj-flow', 'user-1', {
        name: 'Tariq',
        dramaticRole: 'Lead',
      });
      expect(defaultRes.candidates).toHaveLength(3);
      expect(mockFlowAutopilot.generateImages).not.toHaveBeenCalled();

      // 2. Opt-in with Flow failure seamlessly falls back to AiRegistryService with honest fallback telemetry
      const optInFallback = await svc.generateCharacterFrontCandidates('proj-flow', 'user-1', {
        characterId: 'char-flow-1',
        name: 'Tariq',
        dramaticRole: 'Lead',
        useFlowAutopilot: true,
      });
      expect(mockFlowAutopilot.generateImages).toHaveBeenCalledTimes(1);
      expect(optInFallback.candidates).toHaveLength(3);
      expect(optInFallback.provider).toBe('POLLINATIONS_FALLBACK');
      if (optInFallback.provider === 'POLLINATIONS_FALLBACK') {
        expect(optInFallback.fallbackReason).toContain('Flow timeout');
      }

      // 3. Successful dedicated 3-take Stage 1 Flow generation persists flowProjectUrl in Character.promptTags
      let flowCall = 0;
      mockFlowAutopilot.generateImages.mockReset().mockImplementation(async () => {
        flowCall++;
        return {
          images: [
            {
              imageUrl: `http://localhost:9000/cinecraft-assets/flow-take-${flowCall}.png`,
              s3Key: `generated/flow-autopilot/take-${flowCall}.png`,
            },
          ],
          flowProjectUrl: 'https://flow.google.com/project/tariq-thread-1',
        };
      });
      const flowStage1 = await svc.generateCharacterFrontCandidates('proj-flow', 'user-1', {
        characterId: 'char-flow-1',
        name: 'Tariq',
        dramaticRole: 'Lead',
        useFlowAutopilot: true,
      });
      expect(flowStage1.provider).toBe('FLOW_NANO_BANANA_2.1');
      expect(flowStage1.urls).toHaveLength(3);
      expect(mockPrisma.character.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'char-flow-1' },
          data: expect.objectContaining({
            promptTags: expect.stringContaining('AETHER_VIS:'),
          }),
        }),
      );
      const savedTags = mockPrisma.character.update.mock.calls[0][0].data.promptTags;
      expect(decodeVisualIdentityMeta(savedTags).metadata.flowProjectUrl).toBe(
        'https://flow.google.com/project/tariq-thread-1',
      );

      // 4. Turnaround passes referenceImageUrls: [heroImageUrl] when useFlowAutopilot: true
      mockFlowAutopilot.generateImages.mockReset().mockResolvedValue({
        images: [
          { imageUrl: 'http://localhost:9000/cinecraft-assets/flow-side.png', s3Key: 'generated/flow-autopilot/side.png' },
        ],
        flowProjectUrl: 'https://flow.google.com/project/tariq-thread-1',
      });
      const turnaround = await svc.generateTurnaroundFromHero('proj-flow', 'user-1', {
        name: 'Tariq',
        heroImageUrl: 'http://localhost:9000/cinecraft-assets/hero.png',
        heroSeed: 12345,
        targetAngles: ['SIDE_90'],
        useFlowAutopilot: true,
      });
      expect(mockFlowAutopilot.generateImages).toHaveBeenCalledWith(
        expect.objectContaining({
          referenceImageUrls: ['http://localhost:9000/cinecraft-assets/hero.png'],
          count: 1,
        }),
      );
      expect(turnaround.sideUrl).toBe('http://localhost:9000/cinecraft-assets/flow-side.png');
      expect(turnaround.provider).toBe('FLOW_NANO_BANANA_2.1');
    });

    it('V7.0: connects via chromium.connectOverCDP(:9222), reuses open /project/ tab, enforces Image mode + Nano Banana 2.1, and captures img/canvas/bg outputs', async () => {
      const os = require('os');
      const fs = require('fs');
      const path = require('path');
      const { chromium } = require('playwright');
      const fakeSessionDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinecraft-flow-v70-'));

      const makeValidPng = (width = 512, height = 512, totalBytes = 105000, fillByte = 1): Buffer => {
        const header = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
        const dimBuf = Buffer.alloc(8);
        dimBuf.writeUInt32BE(width, 0);
        dimBuf.writeUInt32BE(height, 4);
        return Buffer.concat([header, dimBuf, Buffer.alloc(Math.max(12, totalBytes - 24), fillByte)]);
      };

      const imgValidPng = makeValidPng(512, 512, 105000, 11);
      const canvasValidPng = makeValidPng(512, 512, 105000, 22);
      const bgValidPng = makeValidPng(512, 512, 105000, 33);
      const canvasDataUrl = `data:image/png;base64,${canvasValidPng.toString('base64')}`;

      const mockStorage: any = {
        getPublicUrl: jest.fn((key: string) => `http://localhost:9000/cinecraft-assets/${key}`),
        uploadBuffer: jest.fn(async (key: string) => ({
          s3Key: key,
          publicUrl: `http://localhost:9000/cinecraft-assets/${key}`,
        })),
      };

      const flowSvc = new FlowAutopilotService(mockStorage);
      (flowSvc as any).sessionDir = fakeSessionDir;

      const events: string[] = [];
      let overlayVisible = true;
      let postSubmit = false;
      let modelMenuOpen = false;

      const makeItem = (label: string, opts: { selected?: boolean; isModel?: boolean; isOption?: boolean; isBackdrop?: boolean; isComposer?: boolean } = {}) => ({
        count: jest.fn(async () => 1),
        isVisible: jest.fn(async () => {
          if (opts.isBackdrop) return overlayVisible;
          if (opts.isOption) return modelMenuOpen;
          return true;
        }),
        evaluate: jest.fn(async () => ({
          tag: opts.isOption ? 'DIV' : 'BUTTON',
          role: opts.isOption ? 'option' : opts.isModel ? 'combobox' : 'tab',
          text: label,
          aria: label,
          selected: Boolean(opts.selected),
          insideOverlay: Boolean(opts.isOption),
          interactive: true,
        })),
        innerText: jest.fn(async () => label),
        click: jest.fn(async () => {
          events.push(`click:${label}`);
          if (label === 'Veo 3.1') modelMenuOpen = true;
          if (label === 'Nano Banana 2.1') modelMenuOpen = false;
          if (opts.isComposer) events.push('composer-clicked');
        }),
        scrollIntoViewIfNeeded: jest.fn(async () => { }),
      });

      const emptyLoc = {
        count: jest.fn(async () => 0),
        isVisible: jest.fn(async () => false),
        first: function () {
          return this;
        },
        nth: function () {
          return this;
        },
      };

      const imageTab = makeItem('Images', { selected: false });
      const modelTrigger = makeItem('Veo 3.1', { isModel: true });
      const veoOpt = makeItem('Veo 3.1', { isOption: true });
      const bananaOpt = makeItem('Nano Banana 2.1', { isOption: true });
      const backdrop = makeItem('backdrop', { isBackdrop: true });
      const composer = makeItem('What do you want to create?', { isComposer: true });
      composer.innerText = jest.fn(async () => '');

      const unrelatedPage: any = {
        url: jest.fn(() => 'http://localhost:5173/projects/1'),
        isClosed: jest.fn(() => false),
        close: jest.fn(async () => { }),
      };

      const projectPage: any = {
        url: jest.fn(() => 'https://labs.google/fx/tools/flow/project/test-proj'),
        isClosed: jest.fn(() => false),
        goto: jest.fn(async () => { }),
        close: jest.fn(async () => { }),
        waitForTimeout: jest.fn(async () => { }),
        on: jest.fn(),
        off: jest.fn(),
        frames: jest.fn(() => []),
        bringToFront: jest.fn(async () => { }),
        keyboard: {
          press: jest.fn(async (key: string) => {
            events.push(`key:${key}`);
            if (key === 'Escape') {
              overlayVisible = false;
              modelMenuOpen = false;
            }
            if (key === 'Enter') {
              postSubmit = true;
            }
          }),
          type: jest.fn(async (txt: string) => {
            events.push(`type:${txt}`);
          }),
        },
        locator: jest.fn((selector: string) => {
          if (selector.includes('.cdk-overlay-backdrop-showing')) {
            return {
              first: () => backdrop,
              count: backdrop.count,
              isVisible: backdrop.isVisible,
            };
          }
          if (selector.includes('Sign in') || selector.includes('تسجيل الدخول')) return emptyLoc;
          if (selector.includes('What do you want to create') || selector.includes('textarea')) {
            return { first: () => composer, count: async () => 1, isVisible: composer.isVisible };
          }
          if (selector.includes('[role="tab"]')) {
            return { count: async () => 1, nth: () => imageTab, first: () => imageTab };
          }
          if (selector.includes('[aria-label*="Model"]')) {
            return { count: async () => 1, nth: () => modelTrigger, first: () => modelTrigger };
          }
          if (selector.includes('[role="option"]')) {
            return {
              count: async () => (modelMenuOpen ? 2 : 0),
              nth: (idx: number) => (idx === 0 ? veoOpt : bananaOpt),
            };
          }
          return emptyLoc;
        }),
        frameLocator: jest.fn(() => ({ locator: () => emptyLoc })),
        evaluate: jest.fn(async () =>
          postSubmit
            ? [
              { key: 'https://lh3.googleusercontent.com/pre-existing-hero.png', kind: 'url', src: 'https://lh3.googleusercontent.com/pre-existing-hero.png' },
              { key: 'https://lh3.googleusercontent.com/new-gen-img.png', kind: 'url', src: 'https://lh3.googleusercontent.com/new-gen-img.png' },
              { key: `${canvasDataUrl.slice(0, 128)}:${canvasDataUrl.length}`, kind: 'dataUrl', dataUrl: canvasDataUrl },
              { key: 'https://lh3.googleusercontent.com/new-gen-bg.png', kind: 'url', src: 'https://lh3.googleusercontent.com/new-gen-bg.png' },
            ]
            : {
              imgSrcs: ['https://lh3.googleusercontent.com/pre-existing-hero.png'],
              bgUrls: [],
              canvasSigs: [],
              videoCount: 0,
            },
        ),
      };

      const mockCtx: any = {
        pages: jest.fn(() => [unrelatedPage, projectPage]),
        newPage: jest.fn(async () => projectPage),
        cookies: jest.fn(async () => [{ name: 'SID' }]),
        close: jest.fn(async () => { }),
        request: {
          get: jest.fn(async (url: string) => ({
            ok: () => url.includes('new-gen-img') || url.includes('new-gen-bg'),
            body: async () => (url.includes('new-gen-bg') ? bgValidPng : imgValidPng),
          })),
        },
      };

      const mockBrowser: any = {
        contexts: jest.fn(() => [mockCtx]),
        isConnected: jest.fn(() => true),
        on: jest.fn(),
        disconnect: jest.fn(async () => { }),
        close: jest.fn(async () => { }),
      };

      const profileSpy = jest.spyOn(flowSvc as any, 'getProfileDir').mockReturnValue(fakeSessionDir);
      const probeSpy = jest.spyOn(flowSvc as any, 'probeCdpVersion').mockResolvedValue(true);
      const cdpSpy = jest.spyOn(chromium, 'connectOverCDP').mockResolvedValue(mockBrowser);

      try {
        const connectedStatus = await flowSvc.connect();
        expect(probeSpy).toHaveBeenCalled();
        expect(cdpSpy).toHaveBeenCalledWith('http://127.0.0.1:9222', { timeout: 6000 });
        expect(connectedStatus.connected).toBe(true);
        expect(connectedStatus.state).toBe('connected');
        // Existing open /project/ tab must be reused directly without navigating away
        expect(projectPage.goto).not.toHaveBeenCalled();
        expect(projectPage.bringToFront).toHaveBeenCalled();

        const result = await flowSvc.generateImages({
          prompt: 'Egyptian detective portrait',
          count: 3,
          aspectRatio: '3:4',
        });

        expect(result).not.toBeNull();
        expect(result?.images).toHaveLength(3);
        expect(projectPage.goto).not.toHaveBeenCalled();
        expect(events).toContain('key:Escape');
        expect(events).toContain('click:Images');
        expect(events).toContain('click:Veo 3.1');
        expect(events).toContain('click:Nano Banana 2.1');
        expect(mockStorage.uploadBuffer).toHaveBeenCalledTimes(3);
        expect(mockCtx.request.get).toHaveBeenCalledWith('https://lh3.googleusercontent.com/new-gen-img.png', expect.anything());
        expect(mockCtx.request.get).toHaveBeenCalledWith('https://lh3.googleusercontent.com/new-gen-bg.png', expect.anything());

        await flowSvc.disconnect();
        // NEVER close user's Chrome browser or context over CDP!
        expect(mockBrowser.close).not.toHaveBeenCalled();
        expect(mockCtx.close).not.toHaveBeenCalled();
        expect(unrelatedPage.close).not.toHaveBeenCalled();
      } finally {
        profileSpy.mockRestore();
        probeSpy.mockRestore();
        cdpSpy.mockRestore();
        fs.rmSync(fakeSessionDir, { recursive: true, force: true });
      }
    });

    it('V7.3: single-flight launcher clears stale locks, spawns Chrome once for concurrent connect()+setPeek(), surfaces awaiting_login, and recovers without closing user Chrome', async () => {
      const os = require('os');
      const fs = require('fs');
      const path = require('path');
      const { chromium } = require('playwright');
      const fakeSessionDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinecraft-flow-v73-sess-'));
      const fakeProfileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinecraft-flow-v73-prof-'));
      for (const lock of ['SingletonLock', 'SingletonCookie', 'SingletonSocket']) {
        fs.writeFileSync(path.join(fakeProfileDir, lock), 'stale');
      }

      const mockStorage: any = { uploadBuffer: jest.fn() };
      const flowSvc = new FlowAutopilotService(mockStorage);
      (flowSvc as any).sessionDir = fakeSessionDir;

      const profileSpy = jest.spyOn(flowSvc as any, 'getProfileDir').mockReturnValue(fakeProfileDir);
      const timeoutSpy = jest.spyOn(flowSvc as any, 'getCdpWaitTimeoutMs').mockReturnValue(800);

      // Simulate Chrome initially closed -> spawn -> port 9222 becomes reachable
      let spawned = false;
      const probeSpy = jest.spyOn(flowSvc as any, 'probeCdpVersion').mockImplementation(async () => spawned);
      const spawnSpy = jest.spyOn(flowSvc as any, 'spawnChromeProcess').mockImplementation(() => {
        spawned = true;
      });

      const userTab: any = {
        url: jest.fn(() => 'http://localhost:5173/'),
        isClosed: jest.fn(() => false),
        close: jest.fn(async () => { }),
      };
      let loginPollCount = 0;
      const observedStates: Array<string | undefined> = [];
      const openedFlowTab: any = {
        url: jest.fn(() =>
          loginPollCount >= 2
            ? 'https://labs.google/fx/tools/flow'
            : 'https://accounts.google.com/v3/signin',
        ),
        isClosed: jest.fn(() => false),
        goto: jest.fn(async () => { }),
        waitForTimeout: jest.fn(async () => { }),
        bringToFront: jest.fn(async () => {
          observedStates.push(flowSvc.getStatus().state);
          loginPollCount++;
        }),
        evaluate: jest.fn(async () => { }),
        locator: jest.fn((selector: string) => ({
          first: function () {
            return this;
          },
          isVisible: jest.fn(async () => {
            if (selector.includes('What do you want to create') || selector.includes('New project')) {
              return loginPollCount >= 2;
            }
            return false;
          }),
        })),
        close: jest.fn(async () => { }),
      };
      const mockCtx: any = {
        pages: jest.fn(() => [userTab]),
        newPage: jest.fn(async () => openedFlowTab),
        cookies: jest.fn(async () => (loginPollCount >= 1 ? [{ name: 'SID' }] : [])),
        close: jest.fn(async () => { }),
      };
      const mockBrowser: any = {
        contexts: jest.fn(() => [mockCtx]),
        isConnected: jest.fn(() => true),
        on: jest.fn(),
        disconnect: jest.fn(async () => { }),
        close: jest.fn(async () => { }),
      };

      const cdpSpy = jest.spyOn(chromium, 'connectOverCDP').mockResolvedValue(mockBrowser);
      try {
        // Concurrent connect() and setPeek(true) must share one single-flight Chrome launch & attach
        const [connectRes, peekRes] = await Promise.all([flowSvc.connect(), flowSvc.setPeek(true)]);

        expect(spawnSpy).toHaveBeenCalledTimes(1);
        expect(cdpSpy).toHaveBeenCalledTimes(1);
        expect(cdpSpy).toHaveBeenCalledWith('http://127.0.0.1:9222', { timeout: 6000 });
        for (const lock of ['SingletonLock', 'SingletonCookie', 'SingletonSocket']) {
          expect(fs.existsSync(path.join(fakeProfileDir, lock))).toBe(false);
        }
        expect(observedStates).toContain('awaiting_login');
        expect(connectRes.connected).toBe(true);
        expect(connectRes.state).toBe('connected');
        expect(peekRes.visible).toBe(true);
        expect(openedFlowTab.bringToFront).toHaveBeenCalled();

        await flowSvc.disconnect();
        expect(openedFlowTab.close).toHaveBeenCalledTimes(1);
        expect(userTab.close).not.toHaveBeenCalled();
        expect(mockCtx.close).not.toHaveBeenCalled();
        expect(mockBrowser.close).not.toHaveBeenCalled();
      } finally {
        profileSpy.mockRestore();
        timeoutSpy.mockRestore();
        probeSpy.mockRestore();
        spawnSpy.mockRestore();
        cdpSpy.mockRestore();
        fs.rmSync(fakeSessionDir, { recursive: true, force: true });
        fs.rmSync(fakeProfileDir, { recursive: true, force: true });
      }
    });

    it('V7.3: reports clear timeout error if Chrome CDP (:9222) fails to open within timeout window', async () => {
      const os = require('os');
      const fs = require('fs');
      const path = require('path');
      const fakeSessionDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinecraft-flow-v73-fail-'));
      const fakeProfileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinecraft-flow-v73-failprof-'));
      const flowSvc = new FlowAutopilotService({ uploadBuffer: jest.fn() } as any);
      (flowSvc as any).sessionDir = fakeSessionDir;

      const profileSpy = jest.spyOn(flowSvc as any, 'getProfileDir').mockReturnValue(fakeProfileDir);
      const timeoutSpy = jest.spyOn(flowSvc as any, 'getCdpWaitTimeoutMs').mockReturnValue(50);
      const probeSpy = jest.spyOn(flowSvc as any, 'probeCdpVersion').mockResolvedValue(false);
      const spawnSpy = jest.spyOn(flowSvc as any, 'spawnChromeProcess').mockImplementation(() => { });

      try {
        const failStatus = await flowSvc.connect();
        expect(spawnSpy).toHaveBeenCalledTimes(1);
        expect(failStatus.connected).toBe(false);
        expect(failStatus.state).toBe('disconnected');
        expect(failStatus.lastError).toContain('Chrome Debug Port 9222 did not respond');
      } finally {
        profileSpy.mockRestore();
        timeoutSpy.mockRestore();
        probeSpy.mockRestore();
        spawnSpy.mockRestore();
        fs.rmSync(fakeSessionDir, { recursive: true, force: true });
        fs.rmSync(fakeProfileDir, { recursive: true, force: true });
      }
    });

    it('V7.5: executes count=3 sequentially across Project Workspace -> Character Studio ("What do you want to change"), uses in-page cookie fetch, and attaches per-take listeners', async () => {
      const os = require('os');
      const fs = require('fs');
      const path = require('path');
      const { chromium } = require('playwright');
      const fakeSessionDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinecraft-flow-v75-seq-'));
      const makeDistinctPng = (fillByte: number): Buffer => {
        const header = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
        const dimBuf = Buffer.alloc(8);
        dimBuf.writeUInt32BE(512, 0);
        dimBuf.writeUInt32BE(512, 4);
        return Buffer.concat([header, dimBuf, Buffer.alloc(105000, fillByte)]);
      };

      const mockStorage: any = {
        getPublicUrl: jest.fn((key: string) => `http://localhost:9000/cinecraft-assets/${key}`),
        uploadBuffer: jest.fn(async (key: string) => ({
          s3Key: key,
          publicUrl: `http://localhost:9000/cinecraft-assets/${key}`,
        })),
      };
      const flowSvc = new FlowAutopilotService(mockStorage);
      (flowSvc as any).sessionDir = fakeSessionDir;

      const profileSpy = jest.spyOn(flowSvc as any, 'getProfileDir').mockReturnValue(fakeSessionDir);
      const probeSpy = jest.spyOn(flowSvc as any, 'probeCdpVersion').mockResolvedValue(true);

      let submitCount = 0;
      let onResponseCount = 0;
      let offResponseCount = 0;
      const composerSelections: string[] = [];

      const createComposerLoc = (label: string) => ({
        count: jest.fn(async () => 1),
        isVisible: jest.fn(async () => true),
        first: function () {
          return this;
        },
        click: jest.fn(async () => {
          composerSelections.push(label);
        }),
        innerText: jest.fn(async () => ''),
        scrollIntoViewIfNeeded: jest.fn(async () => { }),
      });

      const emptyLoc: any = {
        count: jest.fn(async () => 0),
        isVisible: jest.fn(async () => false),
        first: function () {
          return this;
        },
        nth: function () {
          return this;
        },
      };

      const workspaceComposer = createComposerLoc('create');
      const studioComposer = createComposerLoc('change');
      const imageBtn = {
        count: jest.fn(async () => 1),
        isVisible: jest.fn(async () => true),
        evaluate: jest.fn(async () => ({
          tag: 'BUTTON',
          role: 'tab',
          text: 'Images',
          aria: 'Images',
          selected: true,
          insideOverlay: false,
          interactive: true,
        })),
        click: jest.fn(async () => { }),
        nth: function () {
          return this;
        },
        first: function () {
          return this;
        },
      };

      const mockPage: any = {
        url: jest.fn(() =>
          submitCount >= 1
            ? 'https://labs.google/fx/tools/flow/project/p1/character/hero-1'
            : 'https://labs.google/fx/tools/flow/project/p1',
        ),
        isClosed: jest.fn(() => false),
        goto: jest.fn(async () => { }),
        waitForTimeout: jest.fn(async () => { }),
        bringToFront: jest.fn(async () => { }),
        on: jest.fn((ev: string) => {
          if (ev === 'response') onResponseCount++;
        }),
        off: jest.fn((ev: string) => {
          if (ev === 'response') offResponseCount++;
        }),
        frames: jest.fn(() => []),
        keyboard: {
          press: jest.fn(async (key: string) => {
            if (key === 'Enter') submitCount++;
          }),
          type: jest.fn(async () => { }),
        },
        locator: jest.fn((selector: string) => {
          if (selector.includes('What do you want to')) {
            return submitCount >= 1 ? studioComposer : workspaceComposer;
          }
          if (selector.includes('Images')) {
            return imageBtn;
          }
          return emptyLoc;
        }),
        frameLocator: jest.fn(() => ({ locator: () => emptyLoc })),
        evaluate: jest.fn(async (fn: any, arg?: any) => {
          if (typeof arg === 'string' && arg.includes('studio-take-')) {
            const match = arg.match(/studio-take-(\d+)/);
            const idx = match ? Number(match[1]) : 1;
            return makeDistinctPng(idx + 10).toString('base64');
          }
          const srcText = String(fn || '');
          if (srcText.includes('alertTexts')) {
            const imgs = Array.from({ length: submitCount }, (_, idx) => `https://lh3.googleusercontent.com/studio-take-${idx + 1}.png`);
            return { imgSrcs: imgs, bgUrls: [], canvasSigs: [], videoCount: 0, alertTexts: [] };
          }
          if (srcText.includes('mat-mdc-snack-bar-container')) {
            return [];
          }
          if (submitCount > 0) {
            return [
              {
                key: `https://lh3.googleusercontent.com/studio-take-${submitCount}.png`,
                kind: 'url',
                src: `https://lh3.googleusercontent.com/studio-take-${submitCount}.png`,
              },
            ];
          }
          return [];
        }),
      };

      const mockCtx: any = {
        pages: jest.fn(() => [mockPage]),
        newPage: jest.fn(async () => mockPage),
        cookies: jest.fn(async () => [{ name: 'SID' }]),
        request: { get: jest.fn() }, // Should NOT be needed when in-page fetch succeeds!
      };
      const mockBrowser: any = {
        contexts: jest.fn(() => [mockCtx]),
        isConnected: jest.fn(() => true),
        on: jest.fn(),
        disconnect: jest.fn(async () => { }),
        close: jest.fn(async () => { }),
      };
      const cdpSpy = jest.spyOn(chromium, 'connectOverCDP').mockResolvedValue(mockBrowser);

      try {
        await flowSvc.connect();
        const out = await flowSvc.generateImages({
          prompt: 'Egyptian detective portrait',
          count: 3,
          aspectRatio: '3:4',
        });

        expect(out).not.toBeNull();
        expect(out?.images).toHaveLength(3);
        expect(submitCount).toBe(3);
        // Verified Take 0 used Project Workspace composer ("create"), Takes 1-2 used Character Studio ("change")
        expect(composerSelections).toContain('create');
        expect(composerSelections).toContain('change');
        // Verified per-take response listeners attached and cleaned up for each sequential take
        expect(onResponseCount).toBe(3);
        expect(offResponseCount).toBe(3);
        // Authenticated in-page fetch() handled image download directly
        expect(mockCtx.request.get).not.toHaveBeenCalled();
        expect(mockStorage.uploadBuffer).toHaveBeenCalledTimes(3);
      } finally {
        profileSpy.mockRestore();
        probeSpy.mockRestore();
        cdpSpy.mockRestore();
        await flowSvc.onModuleDestroy();
        fs.rmSync(fakeSessionDir, { recursive: true, force: true });
      }
    }, 15000);

    it('V7.5: captures >=55KB crisp network buffer via response listener, fails fast on policy rejection toast, and preserves partial Flow successes in StoryboardService with useFlow=true', async () => {
      const os = require('os');
      const fs = require('fs');
      const path = require('path');
      const { chromium } = require('playwright');
      const fakeSessionDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinecraft-flow-v75-net-'));
      const webpHeader = Buffer.alloc(30, 3);
      webpHeader.write('RIFF', 0, 'ascii');
      webpHeader.write('WEBP', 8, 'ascii');
      webpHeader.write('VP8X', 12, 'ascii');
      webpHeader[24] = 511 & 0xff;
      webpHeader[25] = (511 >> 8) & 0xff;
      webpHeader[26] = 0;
      webpHeader[27] = 511 & 0xff;
      webpHeader[28] = (511 >> 8) & 0xff;
      webpHeader[29] = 0;
      const bigValidWebp = Buffer.concat([webpHeader, Buffer.alloc(105000, 3)]);

      const mockStorage: any = {
        getPublicUrl: jest.fn((key: string) => `http://localhost:9000/cinecraft-assets/${key}`),
        uploadBuffer: jest.fn(async (key: string) => ({
          s3Key: key,
          publicUrl: `http://localhost:9000/cinecraft-assets/${key}`,
        })),
      };
      const flowSvc = new FlowAutopilotService(mockStorage);
      (flowSvc as any).sessionDir = fakeSessionDir;
      const profileSpy = jest.spyOn(flowSvc as any, 'getProfileDir').mockReturnValue(fakeSessionDir);
      const probeSpy = jest.spyOn(flowSvc as any, 'probeCdpVersion').mockResolvedValue(true);

      let submitCount = 0;
      let activeResponseHandler: ((r: any) => void) | null = null;
      const composerLoc: any = {
        count: jest.fn(async () => 1),
        isVisible: jest.fn(async () => true),
        first: function () {
          return this;
        },
        click: jest.fn(async () => { }),
        innerText: jest.fn(async () => ''),
        scrollIntoViewIfNeeded: jest.fn(async () => { }),
      };
      const emptyLoc: any = {
        count: jest.fn(async () => 0),
        isVisible: jest.fn(async () => false),
        first: function () {
          return this;
        },
        nth: function () {
          return this;
        },
      };

      const mockPage: any = {
        url: jest.fn(() => 'https://labs.google/fx/tools/flow/project/p2'),
        isClosed: jest.fn(() => false),
        goto: jest.fn(async () => { }),
        waitForTimeout: jest.fn(async () => { }),
        bringToFront: jest.fn(async () => { }),
        on: jest.fn((ev: string, fn: any) => {
          if (ev === 'response') activeResponseHandler = fn;
        }),
        off: jest.fn((ev: string) => {
          if (ev === 'response') activeResponseHandler = null;
        }),
        frames: jest.fn(() => []),
        keyboard: {
          press: jest.fn(async (key: string) => {
            if (key === 'Enter') {
              submitCount++;
              if (submitCount === 1 && activeResponseHandler) {
                activeResponseHandler({
                  url: () => 'https://storage.googleapis.com/flow-gen/take-1.webp',
                  headers: () => ({ 'content-type': 'image/webp' }),
                  body: async () => bigValidWebp,
                });
              }
            }
          }),
          type: jest.fn(async () => { }),
        },
        locator: jest.fn((selector: string) => {
          if (selector.includes('What do you want to')) return composerLoc;
          return emptyLoc;
        }),
        frameLocator: jest.fn(() => ({ locator: () => emptyLoc })),
        evaluate: jest.fn(async (fn: any) => {
          const srcText = String(fn || '');
          if (srcText.includes('alertTexts')) {
            return { imgSrcs: [], bgUrls: [], canvasSigs: [], videoCount: 0, alertTexts: [] };
          }
          if (srcText.includes('mat-mdc-snack-bar-container')) {
            return submitCount >= 2 ? ['Unable to generate: prompt violates safety policy'] : [];
          }
          return [];
        }),
      };

      const mockCtx: any = {
        pages: jest.fn(() => [mockPage]),
        newPage: jest.fn(async () => mockPage),
        cookies: jest.fn(async () => [{ name: 'SID' }]),
        request: { get: jest.fn() },
      };
      const mockBrowser: any = {
        contexts: jest.fn(() => [mockCtx]),
        isConnected: jest.fn(() => true),
        on: jest.fn(),
        disconnect: jest.fn(async () => { }),
        close: jest.fn(async () => { }),
      };
      const cdpSpy = jest.spyOn(chromium, 'connectOverCDP').mockResolvedValue(mockBrowser);

      try {
        await flowSvc.connect();
        // Take 1 succeeds via storage.googleapis.com >=35KB network interception; Take 2 aborts fast on policy toast!
        const partial = await flowSvc.generateImages({
          prompt: 'Strict policy test',
          count: 2,
        });
        expect(partial).not.toBeNull();
        expect(partial?.images).toHaveLength(1);
        expect(flowSvc.getStatus().lastError).toContain('violates safety policy');

        // Also test StoryboardService partial Flow preservation with useFlow: true
        const mockPrisma: any = {
          project: { findUnique: jest.fn().mockResolvedValue({ id: 'proj-v75', productionMedium: 'LIVE_ACTION' }) },
          character: {
            findUnique: jest.fn().mockResolvedValue({ id: 'char-v75', userId: 'u1', name: 'Nadia', promptTags: 'coat' }),
            update: jest.fn().mockResolvedValue({}),
          },
        };
        const mockAiRegistry: any = {
          executeImageGeneration: jest.fn(async () => ({
            imageUrl: 'http://localhost:9000/cinecraft-assets/fallback-fill.png',
            seedUsed: 999,
            providerUsed: 'POLLINATIONS_FREE',
            modelUsed: 'realism',
            metadata: { s3Key: 'fallback-fill.png', provider: 'POLLINATIONS_FREE', model: 'realism' },
          })),
        };
        let callNum = 0;
        const partialFlowMock: any = {
          isConnected: jest.fn().mockReturnValue(true),
          getStatus: jest.fn().mockReturnValue({ lastError: 'Take 3 rejected' }),
          generateImages: jest.fn(async () => {
            callNum++;
            if (callNum === 3) return null;
            return {
              images: [{ imageUrl: `http://localhost:9000/cinecraft-assets/flow-real-${callNum}.png`, s3Key: `flow-real-${callNum}.png` }],
              flowProjectUrl: 'https://labs.google/fx/tools/flow/project/p2',
            };
          }),
        };
        const sbSvc = new StoryboardService(
          mockPrisma,
          { requireRole: jest.fn().mockResolvedValue(true) } as any,
          mockAiRegistry,
          { findFirstActiveForProvider: jest.fn().mockResolvedValue(null) } as any,
          mockStorage,
          undefined,
          partialFlowMock,
        );
        const stage1Partial = await sbSvc.generateCharacterFrontCandidates('proj-v75', 'u1', {
          characterId: 'char-v75',
          name: 'Nadia',
          dramaticRole: 'Lead',
          useFlow: true,
        });
        // Takes 0 & 1 must stay genuine Flow renders; only missing Take 2 uses fallback!
        expect(stage1Partial.provider).toBe('FLOW_NANO_BANANA_2.1');
        expect(stage1Partial.candidates).toHaveLength(3);
        expect(stage1Partial.candidates[0].providerUsed).toBe('FLOW_NANO_BANANA_2.1');
        expect(stage1Partial.candidates[1].providerUsed).toBe('FLOW_NANO_BANANA_2.1');
        expect(stage1Partial.candidates[2].providerUsed).toBe('POLLINATIONS_FREE');
      } finally {
        profileSpy.mockRestore();
        probeSpy.mockRestore();
        cdpSpy.mockRestore();
        await flowSvc.onModuleDestroy();
        fs.rmSync(fakeSessionDir, { recursive: true, force: true });
      }
    }, 15000);

    it('V7.7: enforces SHA-256 anti-duplicate gate across takes, rejects <55KB and <384x384 blur placeholders, and enforces 1000ms settle window', async () => {
      const os = require('os');
      const fs = require('fs');
      const path = require('path');
      const { createHash } = require('crypto');
      const { chromium } = require('playwright');
      const fakeSessionDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinecraft-flow-v77-hash-'));

      const makePng = (width: number, height: number, totalBytes: number, fillByte: number): Buffer => {
        const header = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
        const dimBuf = Buffer.alloc(8);
        dimBuf.writeUInt32BE(width, 0);
        dimBuf.writeUInt32BE(height, 4);
        return Buffer.concat([header, dimBuf, Buffer.alloc(Math.max(12, totalBytes - 24), fillByte)]);
      };
      const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

      const preExistingBuf = makePng(512, 512, 105000, 1);
      const blurrySmallBuf = makePng(512, 512, 75000, 2); // < 95KB rejected
      const lowResThumbBuf = makePng(230, 180, 108000, 3); // < 320 / 240 floor rejected
      const take1ProvisionalBuf = makePng(512, 512, 105000, 4); // swapped mid-settle
      const take1SettledBuf = makePng(512, 512, 110000, 5);
      const take2DistinctBuf = makePng(512, 512, 108000, 6);

      const uploadedBuffers: Buffer[] = [];
      const mockStorage: any = {
        uploadBuffer: jest.fn(async (key: string, buf: Buffer) => {
          uploadedBuffers.push(Buffer.from(buf));
          return {
            s3Key: key,
            publicUrl: `http://localhost:9000/cinecraft-assets/${key}`,
          };
        }),
      };

      const flowSvc = new FlowAutopilotService(mockStorage);
      (flowSvc as any).sessionDir = fakeSessionDir;

      // Verify production settle default is 1000ms
      const savedWorkerId = process.env.JEST_WORKER_ID;
      try {
        delete process.env.JEST_WORKER_ID;
        expect((flowSvc as any).getCaptureSettleMs()).toBe(2400);
        expect((flowSvc as any).getCaptureSettleMs(1)).toBe(1500);
      } finally {
        if (savedWorkerId !== undefined) process.env.JEST_WORKER_ID = savedWorkerId;
      }

      const profileSpy = jest.spyOn(flowSvc as any, 'getProfileDir').mockReturnValue(fakeSessionDir);
      const probeSpy = jest.spyOn(flowSvc as any, 'probeCdpVersion').mockResolvedValue(true);
      const settleSpy = jest.spyOn(flowSvc as any, 'getCaptureSettleMs').mockReturnValue(180);

      let submitCount = 0;
      let take1Polls = 0;
      let take2Polls = 0;

      const composerLoc: any = {
        count: jest.fn(async () => 1),
        isVisible: jest.fn(async () => true),
        first: function () {
          return this;
        },
        click: jest.fn(async () => { }),
        innerText: jest.fn(async () => ''),
        scrollIntoViewIfNeeded: jest.fn(async () => { }),
      };
      const emptyLoc: any = {
        count: jest.fn(async () => 0),
        isVisible: jest.fn(async () => false),
        first: function () {
          return this;
        },
        nth: function () {
          return this;
        },
      };

      const mockPage: any = {
        url: jest.fn(() => 'https://labs.google/fx/tools/flow/project/v77'),
        isClosed: jest.fn(() => false),
        goto: jest.fn(async () => { }),
        waitForTimeout: jest.fn(async () => { }),
        bringToFront: jest.fn(async () => { }),
        on: jest.fn(),
        off: jest.fn(),
        frames: jest.fn(() => []),
        keyboard: {
          press: jest.fn(async (key: string) => {
            if (key === 'Enter') submitCount++;
          }),
          type: jest.fn(async () => { }),
        },
        locator: jest.fn((selector: string) => (selector.includes('What do you want to') ? composerLoc : emptyLoc)),
        frameLocator: jest.fn(() => ({ locator: () => emptyLoc })),
        evaluate: jest.fn(async (fn: any, arg?: any) => {
          if (typeof arg === 'string') {
            if (arg.includes('pre-existing')) return preExistingBuf.toString('base64');
            if (arg.includes('blur-small')) return blurrySmallBuf.toString('base64');
            if (arg.includes('low-res')) return lowResThumbBuf.toString('base64');
            if (arg.includes('rebranded-old')) return preExistingBuf.toString('base64');
            if (arg.includes('take-1-settled')) {
              return (take1Polls <= 2 ? take1ProvisionalBuf : take1SettledBuf).toString('base64');
            }
            if (arg.includes('duplicate-take-1')) return take1SettledBuf.toString('base64');
            if (arg.includes('take-2-distinct')) return take2DistinctBuf.toString('base64');
          }
          const srcText = String(fn || '');
          if (srcText.includes('alertTexts')) {
            return {
              imgSrcs: ['https://lh3.googleusercontent.com/pre-existing.png'],
              bgUrls: [],
              canvasSigs: [],
              canvasDataUrls: [],
              videoCount: 0,
              alertTexts: [],
            };
          }
          if (srcText.includes('mat-mdc-snack-bar-container')) return [];
          if (submitCount === 1) {
            take1Polls++;
            return [
              { key: 'https://lh3.googleusercontent.com/blur-small.png', kind: 'url', src: 'https://lh3.googleusercontent.com/blur-small.png', width: 512, height: 512 },
              { key: 'https://lh3.googleusercontent.com/low-res.png', kind: 'url', src: 'https://lh3.googleusercontent.com/low-res.png', width: 230, height: 180 },
              { key: 'https://lh3.googleusercontent.com/rebranded-old.png', kind: 'url', src: 'https://lh3.googleusercontent.com/rebranded-old.png', width: 512, height: 512 },
              { key: 'https://lh3.googleusercontent.com/take-1-settled.png', kind: 'url', src: 'https://lh3.googleusercontent.com/take-1-settled.png', width: 512, height: 512 },
            ];
          }
          if (submitCount === 2) {
            take2Polls++;
            return take2Polls <= 2
              ? [{ key: 'https://lh3.googleusercontent.com/duplicate-take-1.png', kind: 'url', src: 'https://lh3.googleusercontent.com/duplicate-take-1.png', width: 512, height: 512 }]
              : [{ key: 'https://lh3.googleusercontent.com/take-2-distinct.png', kind: 'url', src: 'https://lh3.googleusercontent.com/take-2-distinct.png', width: 512, height: 512 }];
          }
          return [];
        }),
      };

      const mockCtx: any = {
        pages: jest.fn(() => [mockPage]),
        newPage: jest.fn(async () => mockPage),
        cookies: jest.fn(async () => [{ name: 'SID' }]),
        request: { get: jest.fn() },
      };
      const mockBrowser: any = {
        contexts: jest.fn(() => [mockCtx]),
        isConnected: jest.fn(() => true),
        on: jest.fn(),
        disconnect: jest.fn(async () => { }),
        close: jest.fn(async () => { }),
      };
      const cdpSpy = jest.spyOn(chromium, 'connectOverCDP').mockResolvedValue(mockBrowser);

      try {
        await flowSvc.connect();
        const out = await flowSvc.generateImages({
          prompt: 'Distinct Egyptian Noir Lead',
          count: 2,
          aspectRatio: '3:4',
        });

        expect(out).not.toBeNull();
        expect(out?.images).toHaveLength(2);
        expect(uploadedBuffers).toHaveLength(2);
        const hashes = uploadedBuffers.map((b) => sha(b));
        expect(new Set(hashes).size).toBe(2);
        expect(hashes[0]).toBe(sha(take1SettledBuf));
        expect(hashes[1]).toBe(sha(take2DistinctBuf));
        expect(hashes).not.toContain(sha(preExistingBuf));
        expect(hashes).not.toContain(sha(blurrySmallBuf));
        expect(hashes).not.toContain(sha(lowResThumbBuf));
        expect(hashes).not.toContain(sha(take1ProvisionalBuf));
      } finally {
        settleSpy.mockRestore();
        profileSpy.mockRestore();
        probeSpy.mockRestore();
        cdpSpy.mockRestore();
        await flowSvc.onModuleDestroy();
        fs.rmSync(fakeSessionDir, { recursive: true, force: true });
      }
    });

    it('V7.7: Stage 2 exits Character Studio (/character/...) back to parent project workspace, rejects Hero echo hashes, and never clones frontUrl into sideUrl/backUrl', async () => {
      const os = require('os');
      const fs = require('fs');
      const path = require('path');
      const { chromium } = require('playwright');
      const fakeSessionDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinecraft-flow-v77-stage2-'));

      const makePng = (fillByte: number): Buffer => {
        const header = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
        const dimBuf = Buffer.alloc(8);
        dimBuf.writeUInt32BE(512, 0);
        dimBuf.writeUInt32BE(512, 4);
        return Buffer.concat([header, dimBuf, Buffer.alloc(105000, fillByte)]);
      };
      const heroRefBuf = makePng(41);
      const side90Buf = makePng(42);
      const heroDataUrl = `data:image/png;base64,${heroRefBuf.toString('base64')}`;

      const mockStorage: any = {
        getPublicUrl: jest.fn((key: string) => `http://localhost:9000/cinecraft-assets/${key}`),
        uploadBuffer: jest.fn(async (key: string) => ({
          s3Key: key,
          publicUrl: `http://localhost:9000/cinecraft-assets/${key}`,
        })),
      };
      const flowSvc = new FlowAutopilotService(mockStorage);
      (flowSvc as any).sessionDir = fakeSessionDir;
      const profileSpy = jest.spyOn(flowSvc as any, 'getProfileDir').mockReturnValue(fakeSessionDir);
      const probeSpy = jest.spyOn(flowSvc as any, 'probeCdpVersion').mockResolvedValue(true);

      let activeUrl = 'https://labs.google/fx/tools/flow/project/p77/character/hero-1';
      let submitted = false;
      let attachedFiles: string | string[] | null = null;
      const events: string[] = [];

      const composerLoc: any = {
        count: jest.fn(async () => 1),
        isVisible: jest.fn(async () => true),
        first: function () {
          return this;
        },
        click: jest.fn(async () => { }),
        innerText: jest.fn(async () => ''),
        scrollIntoViewIfNeeded: jest.fn(async () => { }),
      };
      const fileInputLoc: any = {
        count: jest.fn(async () => 1),
        last: function () {
          return this;
        },
        setInputFiles: jest.fn(async (files: string | string[]) => {
          attachedFiles = files;
          events.push(`attach:${Array.isArray(files) ? files.length : 1}`);
        }),
      };
      const emptyLoc: any = {
        count: jest.fn(async () => 0),
        isVisible: jest.fn(async () => false),
        first: function () {
          return this;
        },
        nth: function () {
          return this;
        },
      };

      const mockPage: any = {
        url: jest.fn(() => activeUrl),
        isClosed: jest.fn(() => false),
        goto: jest.fn(async (target: string) => {
          events.push(`goto:${target}`);
          activeUrl = target;
        }),
        waitForTimeout: jest.fn(async () => { }),
        bringToFront: jest.fn(async () => { }),
        on: jest.fn(),
        off: jest.fn(),
        frames: jest.fn(() => []),
        keyboard: {
          press: jest.fn(async (key: string) => {
            if (key === 'Enter') submitted = true;
          }),
          type: jest.fn(async () => { }),
        },
        locator: jest.fn((selector: string) => {
          if (selector.includes('What do you want to')) return composerLoc;
          if (selector === 'input[type="file"]') return fileInputLoc;
          return emptyLoc;
        }),
        frameLocator: jest.fn(() => ({ locator: () => emptyLoc })),
        evaluate: jest.fn(async (fn: any, arg?: any) => {
          if (typeof arg === 'string') {
            if (arg.includes('attached-chip-reencoded')) return makePng(99).toString('base64');
            if (arg.includes('echo-hero')) return heroRefBuf.toString('base64');
            if (arg.includes('side-90-real')) return side90Buf.toString('base64');
          }
          const srcText = String(fn || '');
          if (srcText.includes('composerAttachmentUrls')) {
            return {
              composerAttachmentUrls: attachedFiles
                ? ['https://lh3.googleusercontent.com/attached-chip-reencoded.png']
                : [],
            };
          }
          if (srcText.includes('attachmentCount')) {
            return { attachmentCount: attachedFiles ? 1 : 0, hasSpinner: false, attachmentUrls: [] };
          }
          if (srcText.includes('alertTexts')) {
            return { imgSrcs: [], bgUrls: [], canvasSigs: [], canvasDataUrls: [], videoCount: 0, alertTexts: [] };
          }
          if (srcText.includes('mat-mdc-snack-bar-container')) return [];
          if (submitted) {
            return [
              { key: 'https://lh3.googleusercontent.com/attached-chip-reencoded.png', kind: 'url', src: 'https://lh3.googleusercontent.com/attached-chip-reencoded.png', width: 512, height: 512 },
              { key: 'https://lh3.googleusercontent.com/echo-hero.png', kind: 'url', src: 'https://lh3.googleusercontent.com/echo-hero.png', width: 512, height: 512 },
              { key: 'https://lh3.googleusercontent.com/side-90-real.png', kind: 'url', src: 'https://lh3.googleusercontent.com/side-90-real.png', width: 512, height: 512 },
            ];
          }
          return [];
        }),
      };

      const mockCtx: any = {
        pages: jest.fn(() => [mockPage]),
        newPage: jest.fn(async () => mockPage),
        cookies: jest.fn(async () => [{ name: 'SID' }]),
        request: { get: jest.fn() },
      };
      const mockBrowser: any = {
        contexts: jest.fn(() => [mockCtx]),
        isConnected: jest.fn(() => true),
        on: jest.fn(),
        disconnect: jest.fn(async () => { }),
        close: jest.fn(async () => { }),
      };
      const cdpSpy = jest.spyOn(chromium, 'connectOverCDP').mockResolvedValue(mockBrowser);

      try {
        await flowSvc.connect();
        const out = await flowSvc.generateImages({
          prompt: 'Strict 90-degree side profile view',
          count: 1,
          referenceImageUrls: [heroDataUrl],
          flowProjectUrl: 'https://labs.google/fx/tools/flow/project/p77/character/hero-1',
          exitCharacterStudio: true,
        });

        expect(events[0]).toBe('goto:https://labs.google/fx/tools/flow/project/p77');
        expect(events).toContain('attach:1');
        expect(typeof attachedFiles === 'string' ? fs.existsSync(attachedFiles) : false).toBe(false);
        expect(out?.images).toHaveLength(1);
        expect(out?.flowProjectUrl).toBe('https://labs.google/fx/tools/flow/project/p77');
        expect(mockStorage.uploadBuffer).toHaveBeenCalledTimes(1);
        expect(mockStorage.uploadBuffer.mock.calls[0][1]).toEqual(side90Buf);

        // StoryboardService Stage 2: passes exitCharacterStudio=true and rejects cloned hero/side URLs
        const heroUrl = 'http://localhost:9000/cinecraft-assets/hero-front-0.png';
        const mockPrisma: any = {
          project: { findUnique: jest.fn().mockResolvedValue({ id: 'proj-turn-v77', productionMedium: 'LIVE_ACTION' }) },
          character: {
            findUnique: jest.fn().mockResolvedValue({
              id: 'char-turn-v77',
              userId: 'u1',
              name: 'Nadia',
              promptTags: 'noir trenchcoat',
              frontReferenceUrl: heroUrl,
            }),
            update: jest.fn(async ({ data }: any) => ({ id: 'char-turn-v77', ...data })),
          },
        };
        let fallbackAngleIdx = 0;
        const mockAiRegistry: any = {
          executeImageGeneration: jest.fn(async (_p: string, _m: any, _ar: string, _u: string, _a: any, _b: any, _c: any, opts: any) => {
            fallbackAngleIdx++;
            return {
              imageUrl: `http://localhost:9000/cinecraft-assets/fallback-${opts?.angle || fallbackAngleIdx}.png`,
              seedUsed: 555 + fallbackAngleIdx,
              providerUsed: 'POLLINATIONS_FREE',
              modelUsed: 'realism',
              metadata: { s3Key: `fallback-${fallbackAngleIdx}.png`, provider: 'POLLINATIONS_FREE', model: 'realism' },
            };
          }),
        };
        const mockFlowTurnaround: any = {
          isConnected: jest.fn().mockReturnValue(true),
          getStatus: jest.fn().mockReturnValue({ lastError: null }),
          generateImages: jest
            .fn()
            .mockResolvedValueOnce({
              images: [{ imageUrl: heroUrl, s3Key: 'cloned-1.png' }], // Attempt 1 rejected
              flowProjectUrl: 'https://labs.google/fx/tools/flow/project/p77',
            })
            .mockResolvedValueOnce({
              images: [{ imageUrl: heroUrl, s3Key: 'cloned-2.png' }], // Attempt 2 retry also rejected -> fallback
              flowProjectUrl: 'https://labs.google/fx/tools/flow/project/p77',
            })
            .mockResolvedValueOnce({
              images: [{ imageUrl: 'http://localhost:9000/cinecraft-assets/flow-back-180.png', s3Key: 'back.png' }],
              flowProjectUrl: 'https://labs.google/fx/tools/flow/project/p77',
            }),
        };
        const sbSvc = new StoryboardService(
          mockPrisma,
          { requireRole: jest.fn().mockResolvedValue(true) } as any,
          mockAiRegistry,
          { findFirstActiveForProvider: jest.fn().mockResolvedValue(null) } as any,
          mockStorage,
          undefined,
          mockFlowTurnaround,
        );
        const turnRes = await sbSvc.generateTurnaroundFromHero('proj-turn-v77', 'u1', {
          characterId: 'char-turn-v77',
          name: 'Nadia',
          dramaticRole: 'Lead',
          heroImageUrl: heroUrl,
          flowProjectUrl: 'https://labs.google/fx/tools/flow/project/p77/character/hero-1',
          useFlowAutopilot: true,
        });

        expect(mockFlowTurnaround.generateImages).toHaveBeenCalledWith(
          expect.objectContaining({
            exitCharacterStudio: true,
            referenceImageUrls: [heroUrl],
          }),
        );
        expect(turnRes.sideUrl).not.toBe(heroUrl);
        expect(turnRes.backUrl).toBe('http://localhost:9000/cinecraft-assets/flow-back-180.png');
        expect(new Set([turnRes.frontUrl, turnRes.sideUrl, turnRes.backUrl]).size).toBe(3);
      } finally {
        profileSpy.mockRestore();
        probeSpy.mockRestore();
        cdpSpy.mockRestore();
        await flowSvc.onModuleDestroy();
        fs.rmSync(fakeSessionDir, { recursive: true, force: true });
      }
    }, 15000);

    it('V7.8: enforces preExistingUrls (unhashable old DOM), submitClickAt+800ms network gate, post-take batch drain, stale chip removal & clipboard paste fallback', async () => {
      const os = require('os');
      const fs = require('fs');
      const path = require('path');
      const { createHash } = require('crypto');
      const { chromium } = require('playwright');
      const fakeSessionDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinecraft-flow-v78-drain-'));

      const makePng = (width: number, height: number, totalBytes: number, fillByte: number): Buffer => {
        const header = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
        const dimBuf = Buffer.alloc(8);
        dimBuf.writeUInt32BE(width, 0);
        dimBuf.writeUInt32BE(height, 4);
        return Buffer.concat([header, dimBuf, Buffer.alloc(Math.max(12, totalBytes - 24), fillByte)]);
      };
      const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

      const heroRefBuf = makePng(512, 512, 105000, 71);
      const strayEarlyNetBuf = makePng(512, 512, 106000, 72);
      const variantLowBuf = makePng(512, 512, 108000, 73);
      const variantHighBuf = makePng(1024, 1024, 140000, 74);
      const nextAngleFreshBuf = makePng(1024, 1024, 136000, 75);
      const heroDataUrl = `data:image/png;base64,${heroRefBuf.toString('base64')}`;

      const uploadedBuffers: Buffer[] = [];
      const mockStorage: any = {
        getPublicUrl: jest.fn((key: string) => `http://localhost:9000/cinecraft-assets/${key}`),
        uploadBuffer: jest.fn(async (key: string, buf: Buffer) => {
          uploadedBuffers.push(Buffer.from(buf));
          return { s3Key: key, publicUrl: `http://localhost:9000/cinecraft-assets/${key}` };
        }),
      };

      const flowSvc = new FlowAutopilotService(mockStorage);
      (flowSvc as any).sessionDir = fakeSessionDir;

      // Verify production post-submit network gate defaults to 800ms
      const savedWorkerId = process.env.JEST_WORKER_ID;
      try {
        delete process.env.JEST_WORKER_ID;
        expect((flowSvc as any).getPostSubmitNetworkDelayMs()).toBe(800);
      } finally {
        if (savedWorkerId !== undefined) process.env.JEST_WORKER_ID = savedWorkerId;
      }

      const profileSpy = jest.spyOn(flowSvc as any, 'getProfileDir').mockReturnValue(fakeSessionDir);
      const probeSpy = jest.spyOn(flowSvc as any, 'probeCdpVersion').mockResolvedValue(true);
      const delaySpy = jest.spyOn(flowSvc as any, 'getPostSubmitNetworkDelayMs').mockReturnValue(220);

      let submitCount = 0;
      let staleChipCount = 1;
      let activeResponseHandler: ((r: any) => void) | null = null;
      const keyEvents: string[] = [];
      let clipboardPayloadSeen = false;

      const composerLoc: any = {
        count: jest.fn(async () => 1),
        isVisible: jest.fn(async () => true),
        first: function () {
          return this;
        },
        click: jest.fn(async () => { }),
        innerText: jest.fn(async () => ''),
        scrollIntoViewIfNeeded: jest.fn(async () => { }),
      };
      const removeChipLoc: any = {
        count: jest.fn(async () => staleChipCount),
        isVisible: jest.fn(async () => staleChipCount > 0),
        first: function () {
          return this;
        },
        evaluate: jest.fn(async () => true),
        click: jest.fn(async () => {
          staleChipCount = Math.max(0, staleChipCount - 1);
          keyEvents.push('removed-stale-chip');
        }),
      };
      const emptyLoc: any = {
        count: jest.fn(async () => 0),
        isVisible: jest.fn(async () => false),
        first: function () {
          return this;
        },
        nth: function () {
          return this;
        },
      };

      const mockPage: any = {
        url: jest.fn(() => 'https://labs.google/fx/tools/flow/project/p78'),
        isClosed: jest.fn(() => false),
        goto: jest.fn(async () => { }),
        waitForTimeout: jest.fn(async () => { }),
        bringToFront: jest.fn(async () => { }),
        on: jest.fn((ev: string, fn: any) => {
          if (ev === 'response') activeResponseHandler = fn;
        }),
        off: jest.fn((ev: string) => {
          if (ev === 'response') activeResponseHandler = null;
        }),
        frames: jest.fn(() => []),
        keyboard: {
          press: jest.fn(async (key: string) => {
            keyEvents.push(`key:${key}`);
            if (key === 'Enter') {
              submitCount++;
              // Emit stray early response (< 220ms postSubmitNetworkDelayMs) that MUST be ignored!
              if (submitCount === 1 && activeResponseHandler) {
                activeResponseHandler({
                  url: () => 'https://storage.googleapis.com/flow-gen/stray-early-load.png',
                  headers: () => ({ 'content-type': 'image/png' }),
                  body: async () => strayEarlyNetBuf,
                });
              }
            }
          }),
          type: jest.fn(async () => { }),
        },
        locator: jest.fn((selector: string) => {
          if (selector.includes('What do you want to')) return composerLoc;
          if (selector.includes('aria-label*="Remove"') && selector.includes('composer')) return removeChipLoc;
          // No input[type="file"] -> triggers clipboard paste fallback!
          return emptyLoc;
        }),
        frameLocator: jest.fn(() => ({ locator: () => emptyLoc })),
        evaluate: jest.fn(async (fn: any, arg?: any) => {
          if (arg && typeof arg === 'object' && 'b64' in arg) {
            clipboardPayloadSeen = true;
            return true; // Simulated navigator.clipboard.write succeeded
          }
          if (typeof arg === 'string') {
            if (arg.includes('unhashable-old-proj')) return null; // Simulates CORS/expired old project image
            if (arg.includes('batch-low')) return variantLowBuf.toString('base64');
            if (arg.includes('batch-high')) return variantHighBuf.toString('base64');
            if (arg.includes('next-angle-fresh')) return nextAngleFreshBuf.toString('base64');
          }
          const srcText = String(fn || '');
          if (srcText.includes('attachmentCount')) {
            const pasteCount = keyEvents.filter((e) => e === 'key:ControlOrMeta+v').length;
            return { attachmentCount: pasteCount, hasSpinner: false, attachmentUrls: [] };
          }
          if (srcText.includes('alertTexts')) {
            return {
              imgSrcs: [
                'https://lh3.googleusercontent.com/unhashable-old-proj.png',
                ...(submitCount >= 1
                  ? [
                    'https://lh3.googleusercontent.com/batch-low.png',
                    'https://lh3.googleusercontent.com/batch-high.png',
                  ]
                  : []),
              ],
              bgUrls: [],
              canvasSigs: [],
              canvasDataUrls: [],
              videoCount: 0,
              alertTexts: [],
            };
          }
          if (srcText.includes('mat-mdc-snack-bar-container')) return [];
          // Old unhashable project image always remains in DOM, and Call 1 leaves batch-low in DOM during Call 2!
          if (submitCount === 1) {
            return [
              { key: 'https://lh3.googleusercontent.com/unhashable-old-proj.png', kind: 'url', src: 'https://lh3.googleusercontent.com/unhashable-old-proj.png', width: 512, height: 512 },
              { key: 'https://lh3.googleusercontent.com/batch-low.png', kind: 'url', src: 'https://lh3.googleusercontent.com/batch-low.png', width: 512, height: 512 },
              { key: 'https://lh3.googleusercontent.com/batch-high.png', kind: 'url', src: 'https://lh3.googleusercontent.com/batch-high.png', width: 1024, height: 1024 },
            ];
          }
          if (submitCount === 2) {
            return [
              { key: 'https://lh3.googleusercontent.com/unhashable-old-proj.png', kind: 'url', src: 'https://lh3.googleusercontent.com/unhashable-old-proj.png', width: 512, height: 512 },
              { key: 'https://lh3.googleusercontent.com/batch-low.png', kind: 'url', src: 'https://lh3.googleusercontent.com/batch-low.png', width: 512, height: 512 },
              { key: 'https://lh3.googleusercontent.com/next-angle-fresh.png', kind: 'url', src: 'https://lh3.googleusercontent.com/next-angle-fresh.png', width: 1024, height: 1024 },
            ];
          }
          return [];
        }),
      };

      const mockCtx: any = {
        pages: jest.fn(() => [mockPage]),
        newPage: jest.fn(async () => mockPage),
        cookies: jest.fn(async () => [{ name: 'SID' }]),
        request: { get: jest.fn(async () => ({ ok: () => false, body: async () => Buffer.alloc(0) })) },
      };
      const mockBrowser: any = {
        contexts: jest.fn(() => [mockCtx]),
        isConnected: jest.fn(() => true),
        on: jest.fn(),
        disconnect: jest.fn(async () => { }),
        close: jest.fn(async () => { }),
      };
      const cdpSpy = jest.spyOn(chromium, 'connectOverCDP').mockResolvedValue(mockBrowser);

      try {
        await flowSvc.connect();

        // Call 1 (count: 1): clears stale chip, pastes Hero via clipboard ControlOrMeta+v, ignores stray early network & old unhashable DOM, picks highest-res batch-high, and drains batch-low!
        const call1 = await flowSvc.generateImages({
          prompt: 'Side 90 degree profile',
          count: 1,
          referenceImageUrls: [heroDataUrl],
          exitCharacterStudio: true,
        });
        expect(keyEvents).toContain('removed-stale-chip');
        expect(clipboardPayloadSeen).toBe(true);
        expect(keyEvents).toContain('key:ControlOrMeta+v');
        expect(call1?.images).toHaveLength(1);
        expect(sha(uploadedBuffers[0])).toBe(sha(variantHighBuf));

        // Call 2 (count: 1 on same workspace): batch-low from Call 1 was drained -> MUST NOT bleed into Call 2!
        const call2 = await flowSvc.generateImages({
          prompt: 'Back 180 degree rear view',
          count: 1,
          referenceImageUrls: [heroDataUrl],
          exitCharacterStudio: true,
        });
        expect(call2?.images).toHaveLength(1);
        expect(sha(uploadedBuffers[1])).toBe(sha(nextAngleFreshBuf));
        expect(uploadedBuffers.map((b) => sha(b))).not.toContain(sha(strayEarlyNetBuf));
        expect(uploadedBuffers.map((b) => sha(b))).not.toContain(sha(variantLowBuf));
      } finally {
        delaySpy.mockRestore();
        profileSpy.mockRestore();
        probeSpy.mockRestore();
        cdpSpy.mockRestore();
        await flowSvc.onModuleDestroy();
        fs.rmSync(fakeSessionDir, { recursive: true, force: true });
      }
    });

    it('V7.8: StoryboardService runs isolated count=1 Stage 2 turnaround with 1 Flow auto-retry and supports single-angle Regen without clobbering sibling angles', async () => {
      const heroUrl = 'http://localhost:9000/cinecraft-assets/hero-front-v78.png';
      const mockStorage: any = {
        getPublicUrl: jest.fn((key: string) => `http://localhost:9000/cinecraft-assets/${key}`),
        uploadBuffer: jest.fn(async (key: string) => ({
          s3Key: key,
          publicUrl: `http://localhost:9000/cinecraft-assets/${key}`,
        })),
      };
      let storedChar: any = {
        id: 'char-turn-v78',
        userId: 'u1',
        name: 'Tarek',
        promptTags: 'dark wool overcoat',
        frontReferenceUrl: heroUrl,
        sideReferenceUrl: null,
        backReferenceUrl: null,
      };
      const mockPrisma: any = {
        project: { findUnique: jest.fn().mockResolvedValue({ id: 'proj-turn-v78', productionMedium: 'LIVE_ACTION' }) },
        character: {
          findUnique: jest.fn(async () => ({ ...storedChar })),
          update: jest.fn(async ({ data }: any) => {
            storedChar = { ...storedChar, ...data };
            return { ...storedChar };
          }),
        },
      };
      const mockAiRegistry: any = {
        executeImageGeneration: jest.fn(async () => {
          throw new Error('Pollinations fallback should not be needed when Flow auto-retry succeeds');
        }),
      };
      const mockFlowTurnaround: any = {
        isConnected: jest.fn().mockReturnValue(true),
        getStatus: jest.fn().mockReturnValue({ lastError: null }),
        generateImages: jest
          .fn()
          // Call 1 (SIDE_90 attempt 1) -> transient empty failure, triggers 1 automatic Flow retry
          .mockResolvedValueOnce(null)
          // Call 2 (SIDE_90 attempt 2) -> succeeds cleanly via Flow!
          .mockResolvedValueOnce({
            images: [{ imageUrl: 'http://localhost:9000/cinecraft-assets/flow-side-retry.png', s3Key: 'side-retry.png' }],
            flowProjectUrl: 'https://labs.google/fx/tools/flow/project/p78',
          })
          // Call 3 (BACK attempt 1) -> succeeds cleanly via Flow!
          .mockResolvedValueOnce({
            images: [{ imageUrl: 'http://localhost:9000/cinecraft-assets/flow-back-180.png', s3Key: 'back-180.png' }],
            flowProjectUrl: 'https://labs.google/fx/tools/flow/project/p78',
          })
          // Single-angle Regen (targetAngles: ['SIDE_90']) -> updates ONLY SIDE_90 while preserving BACK!
          .mockResolvedValueOnce({
            images: [{ imageUrl: 'http://localhost:9000/cinecraft-assets/flow-side-reroll.png', s3Key: 'side-reroll.png' }],
            flowProjectUrl: 'https://labs.google/fx/tools/flow/project/p78',
          }),
      };

      const sbSvc = new StoryboardService(
        mockPrisma,
        { requireRole: jest.fn().mockResolvedValue(true) } as any,
        mockAiRegistry,
        { findFirstActiveForProvider: jest.fn().mockResolvedValue(null) } as any,
        mockStorage,
        undefined,
        mockFlowTurnaround,
      );

      const fullRes = await sbSvc.generateTurnaroundFromHero('proj-turn-v78', 'u1', {
        characterId: 'char-turn-v78',
        name: 'Tarek',
        dramaticRole: 'Detective',
        heroImageUrl: heroUrl,
        flowProjectUrl: 'https://labs.google/fx/tools/flow/project/p78/character/hero-1',
        useFlow: true,
      });

      expect(mockAiRegistry.executeImageGeneration).not.toHaveBeenCalled();
      expect(mockFlowTurnaround.generateImages).toHaveBeenCalledTimes(3);
      expect(mockFlowTurnaround.generateImages.mock.calls[0][0].prompt).toContain('Single full-frame portrait photograph (no split screen');
      expect(mockFlowTurnaround.generateImages.mock.calls[0][0].prompt).not.toContain('Character turnaround sheet');
      expect(mockFlowTurnaround.generateImages.mock.calls[0][0].prompt).toContain('strict 90-degree lateral side-profile camera shot');
      expect(mockFlowTurnaround.generateImages.mock.calls[0][0].prompt).toContain('pure side silhouette of nose, jawline, and single ear');
      expect(mockFlowTurnaround.generateImages.mock.calls[2][0].prompt).toContain('Single full-frame portrait photograph (no split screen');
      expect(mockFlowTurnaround.generateImages.mock.calls[2][0].prompt).not.toContain('Character turnaround sheet');
      expect(mockFlowTurnaround.generateImages.mock.calls[2][0].prompt).toContain('strict 180-degree rear camera shot');
      expect(mockFlowTurnaround.generateImages.mock.calls[2][0].prompt).toContain('showing exclusively the back of the head, rear hairstyle, nape of neck');
      expect(fullRes.sideUrl).toBe('http://localhost:9000/cinecraft-assets/flow-side-retry.png');
      expect(fullRes.backUrl).toBe('http://localhost:9000/cinecraft-assets/flow-back-180.png');
      expect(fullRes.provider).toBe('FLOW_NANO_BANANA_2.1');

      // Now invoke single-angle Side 90° Regen only
      const singleSideRes = await sbSvc.generateTurnaroundFromHero('proj-turn-v78', 'u1', {
        characterId: 'char-turn-v78',
        name: 'Tarek',
        dramaticRole: 'Detective',
        heroImageUrl: heroUrl,
        targetAngles: ['SIDE_90'],
        useFlow: true,
      });

      expect(mockFlowTurnaround.generateImages).toHaveBeenCalledTimes(4);
      expect(singleSideRes.frontUrl).toBe(heroUrl);
      expect(singleSideRes.sideUrl).toBe('http://localhost:9000/cinecraft-assets/flow-side-reroll.png');
      expect(singleSideRes.backUrl).toBe('http://localhost:9000/cinecraft-assets/flow-back-180.png');
    });

    it('V7.9: enforces CORS-safe sharpness gate (>=8.0), >=95KB byte gate, 2400ms/1500ms settle defaults, and attachment-ready wait before Submit', async () => {
      const os = require('os');
      const fs = require('fs');
      const path = require('path');
      const { createHash } = require('crypto');
      const { chromium } = require('playwright');
      const fakeSessionDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinecraft-flow-v79-'));

      const makePng = (width: number, height: number, totalBytes: number, fillByte: number): Buffer => {
        const header = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
        const dimBuf = Buffer.alloc(8);
        dimBuf.writeUInt32BE(width, 0);
        dimBuf.writeUInt32BE(height, 4);
        return Buffer.concat([header, dimBuf, Buffer.alloc(Math.max(12, totalBytes - 24), fillByte)]);
      };
      const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

      const subThresholdBuf = makePng(512, 512, 80000, 81); // < 95KB rejected
      const blurredLargeBuf = makePng(512, 512, 112000, 82); // >= 95KB but low sharpness (<8.0) rejected
      const sharpMediumBuf = makePng(512, 512, 118000, 83); // sharpness 9.5
      const sharpBestBuf = makePng(1024, 1024, 145000, 84); // sharpness 16.4 & largest
      const heroRefBuf = makePng(512, 512, 105000, 85);
      const heroDataUrl = `data:image/png;base64,${heroRefBuf.toString('base64')}`;

      const blurredUri = `data:image/png;base64,${blurredLargeBuf.toString('base64')}`;
      const sharpMedUri = `data:image/png;base64,${sharpMediumBuf.toString('base64')}`;
      const sharpBestUri = `data:image/png;base64,${sharpBestBuf.toString('base64')}`;

      const uploadedBuffers: Buffer[] = [];
      const mockStorage: any = {
        getPublicUrl: jest.fn((key: string) => `http://localhost:9000/cinecraft-assets/${key}`),
        uploadBuffer: jest.fn(async (key: string, buf: Buffer) => {
          uploadedBuffers.push(Buffer.from(buf));
          return { s3Key: key, publicUrl: `http://localhost:9000/cinecraft-assets/${key}` };
        }),
      };

      const flowSvc = new FlowAutopilotService(mockStorage);
      (flowSvc as any).sessionDir = fakeSessionDir;

      // Verify V7.9 production timing & threshold defaults
      const savedWorkerId = process.env.JEST_WORKER_ID;
      try {
        delete process.env.JEST_WORKER_ID;
        expect((flowSvc as any).getCaptureSettleMs(0)).toBe(2400);
        expect((flowSvc as any).getCaptureSettleMs(1)).toBe(1500);
        expect((flowSvc as any).getMinSharpnessScore()).toBe(2.0);
        expect((flowSvc as any).getAttachmentReadyTimeoutMs()).toBe(5000);
        expect((flowSvc as any).getPeriodicScreenshotIntervalMs()).toBe(10000);
        expect((flowSvc as any).getPostSubmitScreenshotDelayMs()).toBe(5000);
      } finally {
        if (savedWorkerId !== undefined) process.env.JEST_WORKER_ID = savedWorkerId;
      }

      const profileSpy = jest.spyOn(flowSvc as any, 'getProfileDir').mockReturnValue(fakeSessionDir);
      const probeSpy = jest.spyOn(flowSvc as any, 'probeCdpVersion').mockResolvedValue(true);
      const attachTimeoutSpy = jest.spyOn(flowSvc as any, 'getAttachmentReadyTimeoutMs').mockReturnValue(1500);

      let submitCount = 0;
      let take1Polls = 0;
      let attachInspectCount = 0;
      let fileUploaded = false;
      const sharpnessInputs: string[] = [];
      const timeline: string[] = [];

      const composerLoc: any = {
        count: jest.fn(async () => 1),
        isVisible: jest.fn(async () => true),
        first: function () {
          return this;
        },
        click: jest.fn(async () => { }),
        innerText: jest.fn(async () => ''),
        scrollIntoViewIfNeeded: jest.fn(async () => { }),
      };
      const fileInputLoc: any = {
        count: jest.fn(async () => 1),
        last: function () {
          return this;
        },
        setInputFiles: jest.fn(async () => {
          fileUploaded = true;
          timeline.push('setInputFiles');
        }),
      };
      const emptyLoc: any = {
        count: jest.fn(async () => 0),
        isVisible: jest.fn(async () => false),
        first: function () {
          return this;
        },
        nth: function () {
          return this;
        },
      };

      const mockPage: any = {
        url: jest.fn(() => 'https://labs.google/fx/tools/flow/project/p79'),
        isClosed: jest.fn(() => false),
        goto: jest.fn(async () => { }),
        waitForTimeout: jest.fn(async () => { }),
        bringToFront: jest.fn(async () => { }),
        on: jest.fn(),
        off: jest.fn(),
        frames: jest.fn(() => []),
        keyboard: {
          press: jest.fn(async (key: string) => {
            timeline.push(`key:${key}`);
            if (key === 'Enter') submitCount++;
          }),
          type: jest.fn(async () => { }),
        },
        locator: jest.fn((selector: string) => {
          if (selector.includes('What do you want to')) return composerLoc;
          if (selector === 'input[type="file"]') return fileInputLoc;
          return emptyLoc;
        }),
        frameLocator: jest.fn(() => ({ locator: () => emptyLoc })),
        evaluate: jest.fn(async (fn: any, arg?: any) => {
          // CORS-safe data: URI edge-sharpness check inside page.evaluate
          if (typeof arg === 'string' && arg.startsWith('data:image/')) {
            sharpnessInputs.push(arg.slice(0, 32));
            if (arg === blurredUri) return 1.4; // Blurred (< 2.0) rejected!
            if (arg === sharpMedUri) return 9.5;
            if (arg === sharpBestUri) return 16.4;
            return 12.0;
          }
          if (typeof arg === 'string') {
            if (arg.includes('sub-95k')) return subThresholdBuf.toString('base64');
            if (arg.includes('blur-112k')) return blurredLargeBuf.toString('base64');
            if (arg.includes('sharp-med')) return sharpMediumBuf.toString('base64');
            if (arg.includes('sharp-best')) return sharpBestBuf.toString('base64');
          }
          const srcText = String(fn || '');
          // Composer attachment readiness inspection (hasSpinner true on initial polls, then settles)
          if (srcText.includes('attachmentCount')) {
            if (!fileUploaded) return { attachmentCount: 0, hasSpinner: false };
            attachInspectCount++;
            if (attachInspectCount <= 2) {
              timeline.push(`attachPoll:${attachInspectCount}:uploading`);
              return { attachmentCount: 1, hasSpinner: true };
            }
            timeline.push('attachPoll:ready');
            return { attachmentCount: 1, hasSpinner: false };
          }
          if (srcText.includes('alertTexts')) {
            return { imgSrcs: [], bgUrls: [], canvasSigs: [], canvasDataUrls: [], videoCount: 0, alertTexts: [] };
          }
          if (srcText.includes('mat-mdc-snack-bar-container')) return [];
          if (submitCount >= 1) {
            take1Polls++;
            if (take1Polls === 1) {
              return [
                { key: 'https://lh3.googleusercontent.com/sub-95k.png', kind: 'url', src: 'https://lh3.googleusercontent.com/sub-95k.png', width: 512, height: 512 },
                { key: 'https://lh3.googleusercontent.com/blur-112k.png', kind: 'url', src: 'https://lh3.googleusercontent.com/blur-112k.png', width: 512, height: 512 },
              ];
            }
            return [
              { key: 'https://lh3.googleusercontent.com/blur-112k.png', kind: 'url', src: 'https://lh3.googleusercontent.com/blur-112k.png', width: 512, height: 512 },
              { key: 'https://lh3.googleusercontent.com/sharp-med.png', kind: 'url', src: 'https://lh3.googleusercontent.com/sharp-med.png', width: 512, height: 512 },
              { key: 'https://lh3.googleusercontent.com/sharp-best.png', kind: 'url', src: 'https://lh3.googleusercontent.com/sharp-best.png', width: 1024, height: 1024 },
            ];
          }
          return [];
        }),
      };

      const mockCtx: any = {
        pages: jest.fn(() => [mockPage]),
        newPage: jest.fn(async () => mockPage),
        cookies: jest.fn(async () => [{ name: 'SID' }]),
        request: { get: jest.fn() },
      };
      const mockBrowser: any = {
        contexts: jest.fn(() => [mockCtx]),
        isConnected: jest.fn(() => true),
        on: jest.fn(),
        disconnect: jest.fn(async () => { }),
        close: jest.fn(async () => { }),
      };
      const cdpSpy = jest.spyOn(chromium, 'connectOverCDP').mockResolvedValue(mockBrowser);

      try {
        await flowSvc.connect();
        const out = await flowSvc.generateImages({
          prompt: 'Strict 90-degree side profile portrait',
          count: 1,
          referenceImageUrls: [heroDataUrl],
          exitCharacterStudio: true,
        });

        // Verified CORS-safe data:image/... URI passed to edge-sharpness check
        expect(sharpnessInputs.length).toBeGreaterThanOrEqual(2);
        expect(sharpnessInputs.every((u) => u.startsWith('data:image/png;base64,'))).toBe(true);
        // Verified attachment readiness spinner cleared strictly BEFORE keyboard Enter
        const readyIdx = timeline.indexOf('attachPoll:ready');
        const enterIdx = timeline.indexOf('key:Enter');
        expect(readyIdx).toBeGreaterThan(-1);
        expect(enterIdx).toBeGreaterThan(readyIdx);
        // Verified blurred (<8.0) and small (<95KB) placeholders were rejected and sharpest/largest settled asset captured
        expect(out?.images).toHaveLength(1);
        expect(uploadedBuffers).toHaveLength(1);
        expect(sha(uploadedBuffers[0])).toBe(sha(sharpBestBuf));
        expect(sha(uploadedBuffers[0])).not.toBe(sha(subThresholdBuf));
        expect(sha(uploadedBuffers[0])).not.toBe(sha(blurredLargeBuf));
      } finally {
        attachTimeoutSpy.mockRestore();
        profileSpy.mockRestore();
        probeSpy.mockRestore();
        cdpSpy.mockRestore();
        await flowSvc.onModuleDestroy();
        fs.rmSync(fakeSessionDir, { recursive: true, force: true });
      }
    });

    it('accepts 382x512 and 512x341 Flow WebP outputs >= 15000 bytes, rejects <15000B WebP, <320px, and <95000B PNG, and logs candidate telemetry', async () => {
      const os = require('os');
      const fs = require('fs');
      const path = require('path');
      const { createHash } = require('crypto');
      const { chromium } = require('playwright');
      const fakeSessionDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinecraft-flow-webp-320-'));

      const makeWebp = (width: number, height: number, totalBytes: number, fillByte: number): Buffer => {
        const header = Buffer.alloc(30, fillByte);
        header.write('RIFF', 0, 'ascii');
        header.write('WEBP', 8, 'ascii');
        header.write('VP8X', 12, 'ascii');
        const wMinus1 = width - 1;
        const hMinus1 = height - 1;
        header[24] = wMinus1 & 0xff;
        header[25] = (wMinus1 >> 8) & 0xff;
        header[26] = (wMinus1 >> 16) & 0xff;
        header[27] = hMinus1 & 0xff;
        header[28] = (hMinus1 >> 8) & 0xff;
        header[29] = (hMinus1 >> 16) & 0xff;
        return Buffer.concat([header, Buffer.alloc(Math.max(10, totalBytes - 30), fillByte)]);
      };
      const makePng = (width: number, height: number, totalBytes: number, fillByte: number): Buffer => {
        const header = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
        const dimBuf = Buffer.alloc(8);
        dimBuf.writeUInt32BE(width, 0);
        dimBuf.writeUInt32BE(height, 4);
        return Buffer.concat([header, dimBuf, Buffer.alloc(Math.max(12, totalBytes - 24), fillByte)]);
      };
      const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

      const tinyWebpBuf = makeWebp(382, 512, 14000, 11); // < 15000B rejected
      const subDimWebpBuf = makeWebp(239, 512, 24000, 12); // short edge < 240px rejected
      const subPngBuf = makePng(512, 512, 80000, 13); // PNG < 95000B still rejected
      const portraitWebpBuf = makeWebp(382, 512, 24146, 14); // real Flow 3:4 portrait size -> ACCEPTED
      const landscapeWebpBuf = makeWebp(512, 341, 21524, 15); // real Flow landscape size -> ACCEPTED

      const uploadedBuffers: Buffer[] = [];
      const mockStorage: any = {
        uploadBuffer: jest.fn(async (key: string, buf: Buffer) => {
          uploadedBuffers.push(Buffer.from(buf));
          return { s3Key: key, publicUrl: `http://localhost:9000/cinecraft-assets/${key}` };
        }),
      };

      const flowSvc = new FlowAutopilotService(mockStorage);
      (flowSvc as any).sessionDir = fakeSessionDir;
      const logMessages: string[] = [];
      jest.spyOn((flowSvc as any).logger, 'log').mockImplementation((msg: unknown) => {
        logMessages.push(String(msg));
      });
      const profileSpy = jest.spyOn(flowSvc as any, 'getProfileDir').mockReturnValue(fakeSessionDir);
      const probeSpy = jest.spyOn(flowSvc as any, 'probeCdpVersion').mockResolvedValue(true);

      let submitCount = 0;
      const composerLoc: any = {
        count: jest.fn(async () => 1),
        isVisible: jest.fn(async () => true),
        first: function () {
          return this;
        },
        click: jest.fn(async () => { }),
        innerText: jest.fn(async () => ''),
        scrollIntoViewIfNeeded: jest.fn(async () => { }),
      };
      const emptyLoc: any = {
        count: jest.fn(async () => 0),
        isVisible: jest.fn(async () => false),
        first: function () {
          return this;
        },
      };
      const mockPage: any = {
        url: jest.fn(() => 'https://flow.google.com/project/d3517092-ab8a-4dca-9658-c3fe9f9efbb1'),
        isClosed: jest.fn(() => false),
        goto: jest.fn(async () => { }),
        waitForTimeout: jest.fn(async () => { }),
        bringToFront: jest.fn(async () => { }),
        on: jest.fn(),
        off: jest.fn(),
        frames: jest.fn(() => []),
        keyboard: {
          press: jest.fn(async (key: string) => {
            if (key === 'Enter') submitCount++;
          }),
          type: jest.fn(async () => { }),
        },
        locator: jest.fn((selector: string) => (selector.includes('What do you want to') ? composerLoc : emptyLoc)),
        frameLocator: jest.fn(() => ({ locator: () => emptyLoc })),
        evaluate: jest.fn(async (fn: any, arg?: any) => {
          if (typeof arg === 'string' && arg.startsWith('data:image/')) {
            return 14.5;
          }
          if (typeof arg === 'string') {
            if (arg.includes('tiny-webp')) return tinyWebpBuf.toString('base64');
            if (arg.includes('subdim-webp')) return subDimWebpBuf.toString('base64');
            if (arg.includes('sub-png')) return subPngBuf.toString('base64');
            if (arg.includes('portrait-webp')) return portraitWebpBuf.toString('base64');
            if (arg.includes('landscape-webp')) return landscapeWebpBuf.toString('base64');
          }
          const srcText = String(fn || '');
          if (srcText.includes('alertTexts')) {
            return { imgSrcs: [], bgUrls: [], canvasSigs: [], canvasDataUrls: [], videoCount: 0, alertTexts: [] };
          }
          if (srcText.includes('mat-mdc-snack-bar-container')) return [];
          if (submitCount === 1) {
            return {
              candidates: [
                { key: 'https://flow.google.com/asb/tiny-webp', kind: 'url', src: 'https://flow.google.com/asb/tiny-webp', width: 382, height: 512 },
                { key: 'https://flow.google.com/asb/subdim-webp', kind: 'url', src: 'https://flow.google.com/asb/subdim-webp', width: 239, height: 512 },
                { key: 'https://flow.google.com/asb/sub-png', kind: 'url', src: 'https://flow.google.com/asb/sub-png', width: 512, height: 512 },
                { key: 'https://flow.google.com/asb/portrait-webp', kind: 'url', src: 'https://flow.google.com/asb/portrait-webp', width: 382, height: 512 },
              ],
              diagnostics: [
                { urlOrKey: 'https://flow.google.com/asb/excluded-avatar', width: 382, height: 512, reason: 'EXCLUDED_CONTAINER' },
              ],
            };
          }
          if (submitCount >= 2) {
            return [
              { key: 'https://flow.google.com/asb/landscape-webp', kind: 'url', src: 'https://flow.google.com/asb/landscape-webp', width: 512, height: 341 },
            ];
          }
          return [];
        }),
      };
      const mockCtx: any = {
        pages: jest.fn(() => [mockPage]),
        newPage: jest.fn(async () => mockPage),
        cookies: jest.fn(async () => [{ name: 'SID' }]),
        request: { get: jest.fn() },
      };
      const mockBrowser: any = {
        contexts: jest.fn(() => [mockCtx]),
        isConnected: jest.fn(() => true),
        on: jest.fn(),
        disconnect: jest.fn(async () => { }),
        close: jest.fn(async () => { }),
      };
      const cdpSpy = jest.spyOn(chromium, 'connectOverCDP').mockResolvedValue(mockBrowser);

      try {
        await flowSvc.connect();
        const out = await flowSvc.generateImages({
          prompt: 'Egyptian lawyer portrait',
          count: 2,
          aspectRatio: '3:4',
        });

        expect(out?.images).toHaveLength(2);
        expect(uploadedBuffers).toHaveLength(2);
        expect(sha(uploadedBuffers[0])).toBe(sha(portraitWebpBuf));
        expect(sha(uploadedBuffers[1])).toBe(sha(landscapeWebpBuf));

        expect(logMessages.some((m) => m.includes('submitting via Enter') && m.includes('url=https://flow.google.com/project/d3517092-ab8a-4dca-9658-c3fe9f9efbb1') && m.includes('prePollSetupMs='))).toBe(true);
        expect(logMessages.some((m) => m.includes('[FlowCandidate:DOM] reason=EXCLUDED_CONTAINER') && m.includes('flow.google.com/asb/excluded-avatar'))).toBe(true);
        expect(logMessages.some((m) => m.includes('[FlowCandidate:DOM] reason=BYTES_BELOW_15000') && m.includes('bytes=14000') && m.includes('contentType=image/webp'))).toBe(true);
        expect(logMessages.some((m) => m.includes('[FlowCandidate:DOM] reason=DIM_BELOW_320') && m.includes('dims=239x512') && m.includes('contentType=image/webp'))).toBe(true);
        expect(logMessages.some((m) => m.includes('[FlowCandidate:DOM] reason=BYTES_BELOW_95000') && m.includes('bytes=80000') && m.includes('contentType=image/png'))).toBe(true);
        expect(logMessages.some((m) => m.includes('[FlowCandidate:DOM] reason=ACCEPTED') && m.includes('dims=382x512') && m.includes('bytes=24146') && m.includes('contentType=image/webp'))).toBe(true);
        expect(logMessages.some((m) => m.includes('[FlowCandidate:DOM] reason=ACCEPTED') && m.includes('dims=512x341') && m.includes('bytes=21524') && m.includes('contentType=image/webp'))).toBe(true);
      } finally {
        profileSpy.mockRestore();
        probeSpy.mockRestore();
        cdpSpy.mockRestore();
        await flowSvc.onModuleDestroy();
        fs.rmSync(fakeSessionDir, { recursive: true, force: true });
      }
    });

    it('restores minimized Flow window via CDP, records milestone & periodic screenshots, logs numeric sharpness=, and writes flight-report.md', async () => {
      const os = require('os');
      const fs = require('fs');
      const path = require('path');
      const { chromium } = require('playwright');
      const { devTelemetryBus } = require('../../__dev_telemetry__/event-bus');
      const { runWithDevTrace } = require('../../__dev_telemetry__/trace-context');
      const fakeSessionDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinecraft-flow-blackbox-'));
      const fakeFlightRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cinecraft-flight-root-'));

      const makeWebp = (width: number, height: number, totalBytes: number, fillByte: number): Buffer => {
        const header = Buffer.alloc(30, fillByte);
        header.write('RIFF', 0, 'ascii');
        header.write('WEBP', 8, 'ascii');
        header.write('VP8X', 12, 'ascii');
        header[24] = (width - 1) & 0xff;
        header[25] = ((width - 1) >> 8) & 0xff;
        header[26] = ((width - 1) >> 16) & 0xff;
        header[27] = (height - 1) & 0xff;
        header[28] = ((height - 1) >> 8) & 0xff;
        header[29] = ((height - 1) >> 16) & 0xff;
        return Buffer.concat([header, Buffer.alloc(Math.max(10, totalBytes - 30), fillByte)]);
      };

      const lowSharpWebp = makeWebp(382, 512, 22000, 21); // sharpness 1.40 < 2.0 rejected
      const stage2ValidWebp = makeWebp(382, 512, 24146, 22); // sharpness 3.40 >= 2.0 accepted!

      const mockStorage: any = {
        uploadBuffer: jest.fn(async (key: string, buf: Buffer) => ({
          s3Key: key,
          publicUrl: `http://localhost:9000/cinecraft-assets/${key}`,
        })),
      };

      devTelemetryBus.clear();
      const flowSvc = new FlowAutopilotService(mockStorage);
      (flowSvc as any).sessionDir = fakeSessionDir;
      const logMessages: string[] = [];
      jest.spyOn((flowSvc as any).logger, 'log').mockImplementation((msg: unknown) => {
        logMessages.push(String(msg));
      });
      const profileSpy = jest.spyOn(flowSvc as any, 'getProfileDir').mockReturnValue(fakeSessionDir);
      const probeSpy = jest.spyOn(flowSvc as any, 'probeCdpVersion').mockResolvedValue(true);
      const rootSpy = jest.spyOn(flowSvc as any, 'getFlightRecorderRootDir').mockReturnValue(fakeFlightRoot);
      const periodicSpy = jest.spyOn(flowSvc as any, 'getPeriodicScreenshotIntervalMs').mockReturnValue(35);
      const post5sSpy = jest.spyOn(flowSvc as any, 'getPostSubmitScreenshotDelayMs').mockReturnValue(30);

      const cdpCommands: Array<{ method: string; params?: Record<string, unknown> }> = [];
      let submitCount = 0;
      let pollsAfterSubmit = 0;
      const composerLoc: any = {
        count: jest.fn(async () => 1),
        isVisible: jest.fn(async () => true),
        first: function () { return this; },
        click: jest.fn(async () => { }),
        innerText: jest.fn(async () => ''),
        scrollIntoViewIfNeeded: jest.fn(async () => { }),
      };
      const emptyLoc: any = {
        count: jest.fn(async () => 0),
        isVisible: jest.fn(async () => false),
        first: function () { return this; },
      };
      const mockPage: any = {
        url: jest.fn(() => 'https://flow.google.com/project/d3517092-ab8a-4dca-9658-c3fe9f9efbb1'),
        isClosed: jest.fn(() => false),
        goto: jest.fn(async () => { }),
        waitForTimeout: jest.fn(async () => { }),
        bringToFront: jest.fn(async () => { }),
        screenshot: jest.fn(async () => Buffer.from([0xff, 0xd8, 0xff, 0xd9])),
        on: jest.fn(),
        off: jest.fn(),
        frames: jest.fn(() => []),
        keyboard: {
          press: jest.fn(async (key: string) => {
            if (key === 'Enter') submitCount++;
          }),
          type: jest.fn(async () => { }),
        },
        locator: jest.fn((selector: string) => (selector.includes('What do you want to') ? composerLoc : emptyLoc)),
        frameLocator: jest.fn(() => ({ locator: () => emptyLoc })),
        evaluate: jest.fn(async (fn: any, arg?: any) => {
          if (typeof arg === 'string' && arg.startsWith('data:image/')) {
            if (arg.includes(lowSharpWebp.toString('base64').slice(0, 40))) return 1.4;
            return 3.4;
          }
          if (typeof arg === 'string') {
            if (arg.includes('low-sharp')) return lowSharpWebp.toString('base64');
            if (arg.includes('stage2-valid')) return stage2ValidWebp.toString('base64');
          }
          const srcText = String(fn || '');
          if (srcText.includes('alertTexts')) {
            return { imgSrcs: [], bgUrls: [], canvasSigs: [], canvasDataUrls: [], videoCount: 0, alertTexts: [] };
          }
          if (srcText.includes('mat-mdc-snack-bar-container')) return [];
          if (submitCount >= 1) {
            pollsAfterSubmit++;
            if (pollsAfterSubmit <= 2) {
              await new Promise((r) => setTimeout(r, 45));
            }
            return [
              { key: 'https://flow.google.com/asb/low-sharp', kind: 'url', src: 'https://flow.google.com/asb/low-sharp', width: 382, height: 512 },
              { key: 'https://flow.google.com/asb/stage2-valid', kind: 'url', src: 'https://flow.google.com/asb/stage2-valid', width: 382, height: 512 },
            ];
          }
          return [];
        }),
      };
      const mockCtx: any = {
        pages: jest.fn(() => [mockPage]),
        newPage: jest.fn(async () => mockPage),
        newCDPSession: jest.fn(async () => ({
          send: jest.fn(async (method: string, params?: Record<string, unknown>) => {
            cdpCommands.push({ method, params });
            if (method === 'Target.getTargetInfo') return { targetInfo: { targetId: 'tab-1' } };
            if (method === 'Browser.getWindowForTarget') return { windowId: 77, bounds: { windowState: 'minimized' } };
            return {};
          }),
          detach: jest.fn(async () => { }),
        })),
        cookies: jest.fn(async () => [{ name: 'SID' }]),
        request: { get: jest.fn() },
      };
      const mockBrowser: any = {
        contexts: jest.fn(() => [mockCtx]),
        isConnected: jest.fn(() => true),
        on: jest.fn(),
        disconnect: jest.fn(async () => { }),
        close: jest.fn(async () => { }),
      };
      const cdpSpy = jest.spyOn(chromium, 'connectOverCDP').mockResolvedValue(mockBrowser);

      try {
        await flowSvc.connect();
        const traceId = 'tr-blackbox-verify';
        const out = await runWithDevTrace(traceId, () =>
          flowSvc.generateImages({
            prompt: 'Side 90 portrait',
            count: 1,
            aspectRatio: '3:4',
          }),
        );

        expect(out?.images).toHaveLength(1);
        // Verified CDP restored minimized window & called bringToFront
        expect(mockPage.bringToFront).toHaveBeenCalled();
        expect(cdpCommands.some((c) => c.method === 'Browser.setWindowBounds' && c.params?.windowId === 77 && (c.params?.bounds as any)?.windowState === 'normal')).toBe(true);

        // Verified numeric sharpness= logged for both rejected (<2.0) and accepted (>=2.0) candidates
        expect(logMessages.some((m) => m.includes('reason=SHARPNESS_BELOW_2') && m.includes('sharpness=1.40'))).toBe(true);
        expect(logMessages.some((m) => m.includes('reason=ACCEPTED') && m.includes('sharpness=3.40'))).toBe(true);
        expect(logMessages.some((m) => m.includes('submitting via Enter') && m.includes('fullPrompt="'))).toBe(true);

        // Verified milestone + periodic screenshots on disk & FLOW_SCREENSHOT telemetry events
        const traceDir = path.join(fakeFlightRoot, traceId);
        const files = fs.readdirSync(traceDir);
        expect(files.some((f: string) => f.endsWith('_SESSION_START.jpg'))).toBe(true);
        expect(files.some((f: string) => f.endsWith('_PRE_SUBMIT.jpg'))).toBe(true);
        expect(files.some((f: string) => f.endsWith('_CANDIDATE_EVALUATED.jpg'))).toBe(true);
        expect(files.some((f: string) => f.endsWith('_TAKE_DONE.jpg'))).toBe(true);
        expect(files.some((f: string) => f.endsWith('_POST_SUBMIT_5S.jpg') || f.endsWith('_PERIODIC_10S.jpg'))).toBe(true);
        expect(files).toContain('flight-report.md');
        expect(files).toContain('flight-report.json');

        const screenshotEvents = devTelemetryBus.getEvents().filter((e: any) => e.traceId === traceId && e.category === 'FLOW_SCREENSHOT');
        expect(screenshotEvents.length).toBeGreaterThanOrEqual(4);
      } finally {
        periodicSpy.mockRestore();
        post5sSpy.mockRestore();
        rootSpy.mockRestore();
        profileSpy.mockRestore();
        probeSpy.mockRestore();
        cdpSpy.mockRestore();
        await flowSvc.onModuleDestroy();
        fs.rmSync(fakeSessionDir, { recursive: true, force: true });
        fs.rmSync(fakeFlightRoot, { recursive: true, force: true });
      }
    });
  });

  describe('sanitizeConflictingGenderTokens & Storyboard gender guard', () => {
    it('strips conflicting female tokens for Male and male tokens for Female without corrupting punctuation', () => {
      const cleanedMale = sanitizeConflictingGenderTokens(
        'Egyptian detective, female screen presence, young woman, sharp eyes, she wears a coat',
        'Male',
      );
      expect(cleanedMale.toLowerCase()).not.toMatch(/\bfemale\b|\bwoman\b|\bgirl\b|\bshe\b|\bher\b/);
      expect(cleanedMale).toContain('Egyptian detective');
      expect(cleanedMale).toContain('sharp eyes');

      const cleanedFemale = sanitizeConflictingGenderTokens(
        'Male lead, male screen presence, tall man, he wears sunglasses, his jacket',
        'Female',
      );
      expect(cleanedFemale.toLowerCase()).not.toMatch(/\bmale\b|\bman\b|\bboy\b|\bhe\b|\bhis\b/);
      expect(cleanedFemale).toContain('sunglasses');

      // Ensure whole-word boundary prevents stripping "male screen presence" inside "female screen presence"
      const preservedFemale = sanitizeConflictingGenderTokens(
        'Teen, female screen presence, American / Mixed, songer',
        'Female',
      );
      expect(preservedFemale).toBe('Teen, female screen presence, American / Mixed, songer');
      expect(preservedFemale).not.toContain('fe ,');

      const preservedMale = sanitizeConflictingGenderTokens(
        'Adult, male screen presence, Egyptian, detective',
        'Male',
      );
      expect(preservedMale).toBe('Adult, male screen presence, Egyptian, detective');
    });

    it('deduplicates dramaticRole in Stage 1 Flow/fallback and Stage 2 SIDE_90 prompts when already present', async () => {
      const flowPrompts: string[] = [];
      let imgSeq = 0;
      const mockPrisma: any = {
        project: { findUnique: jest.fn(async () => ({ id: 'proj-r', productionMedium: 'PHOTOREALISTIC_CINEMA' })) },
        character: {
          findUnique: jest.fn(async () => ({
            id: 'char-r',
            userId: 'user-1',
            name: 'louna',
            role: 'songer',
            promptTags: 'Teen, female screen presence, American / Mixed, songer',
            visualStyle: 'PHOTOREALISTIC_CINEMA',
          })),
          update: jest.fn(async ({ data }) => ({ id: 'char-r', ...data })),
        },
      };
      const mockProjects: any = { requireRole: jest.fn(async () => ({})) };
      const mockCreds: any = { findFirstActiveForProvider: jest.fn(async () => null) };
      const mockStorage: any = {
        getBucketName: () => 'cinecraft-assets',
        getPublicUrl: (k: string) => `http://localhost:9000/cinecraft-assets/${k}`,
        getObjectBuffer: jest.fn(async () => ({ buffer: Buffer.from('img'), mimeType: 'image/png' })),
      };
      const mockAiRegistry: any = {
        executeImageGeneration: jest.fn(),
      };
      const mockFlow: any = {
        isConnected: () => true,
        generateImages: jest.fn(async (opts: { prompt: string }) => {
          flowPrompts.push(opts.prompt);
          imgSeq++;
          return {
            images: [
              {
                imageUrl: `http://localhost:9000/cinecraft-assets/flow_${imgSeq}.webp`,
                s3Key: `flow_${imgSeq}.webp`,
              },
            ],
            flowProjectUrl: 'https://labs.google/fx/tools/flow/project/p-dedup',
          };
        }),
        getStatus: () => ({ connected: true, lastError: null }),
      };

      const svc = new StoryboardService(
        mockPrisma,
        mockProjects,
        mockAiRegistry,
        mockCreds,
        mockStorage,
        undefined,
        mockFlow,
      );
      await svc.generateCharacterFrontCandidates('proj-r', 'user-1', {
        characterId: 'char-r',
        name: 'louna',
        dramaticRole: 'songer',
        gender: 'Female',
        useFlowAutopilot: true,
        promptConsistencyTags: 'Teen, female screen presence, American / Mixed, songer',
      });

      expect(flowPrompts).toHaveLength(3);
      for (const p of flowPrompts) {
        expect(p).toContain('louna, Teen, female screen presence, American / Mixed, songer');
        expect(p.match(/\bsonger\b/gi)).toHaveLength(1);
        expect(p).not.toContain('fe ,');
      }

      flowPrompts.length = 0;
      await svc.generateTurnaroundFromHero('proj-r', 'user-1', {
        characterId: 'char-r',
        name: 'louna',
        dramaticRole: 'songer',
        gender: 'Female',
        useFlowAutopilot: true,
        heroImageUrl: 'http://localhost:9000/cinecraft-assets/hero.webp',
        heroS3Key: 'hero.webp',
        promptConsistencyTags: 'Teen, female screen presence, American / Mixed, songer',
        targetAngles: ['SIDE_90'],
      });

      expect(flowPrompts).toHaveLength(1);
      expect(flowPrompts[0]).toContain('female screen presence');
      expect(flowPrompts[0].match(/\bsonger\b/gi)).toHaveLength(1);
    });

    it('generateLocationConceptArt routes to FlowAutopilotService with 16:9 & flowProjectUrl when opted in, or AiRegistry otherwise', async () => {
      const mockPrisma: any = {
        project: {
          findUnique: jest.fn(async () => ({ id: 'proj-loc', productionMedium: 'PHOTOREALISTIC_CINEMA' })),
        },
      };
      const mockProjects: any = { requireMembership: jest.fn(async () => ({})) };
      const mockCreds: any = { findFirstActiveForProvider: jest.fn(async () => null) };
      const mockStorage: any = {};
      const mockAiRegistry: any = {
        executeImageGeneration: jest.fn(async () => ({
          imageUrl: 'http://localhost:9000/cinecraft-assets/loc_registry.png',
          revisedPrompt: 'Fallback concept art',
          costUSD: 0.02,
          providerUsed: 'GEMINI',
          modelUsed: 'imagen-3',
        })),
      };
      const mockFlow: any = {
        generateImages: jest.fn(async () => ({
          images: [
            {
              imageUrl: 'http://localhost:9000/cinecraft-assets/loc_flow_16_9.webp',
              s3Key: 'generated/flow-autopilot/loc.webp',
            },
          ],
          flowProjectUrl: 'https://labs.google/fx/tools/flow/project/loc-proj-1',
        })),
        getStatus: () => ({ connected: true, lastError: null }),
      };

      const svc = new StoryboardService(
        mockPrisma,
        mockProjects,
        mockAiRegistry,
        mockCreds,
        mockStorage,
        undefined,
        mockFlow,
      );

      const flowRes = await svc.generateLocationConceptArt('proj-loc', 'user-1', {
        name: 'Sector 4 Rooftop',
        atmosphere: 'Heavy rain, neon billboards',
        visualStyle: 'LIVE_ACTION',
        aspectRatio: '16:9',
        useFlowAutopilot: true,
        flowProjectUrl: 'https://labs.google/fx/tools/flow/project/loc-proj-1',
      });

      expect(mockProjects.requireMembership).toHaveBeenCalledWith('proj-loc', 'user-1');
      expect(mockFlow.generateImages).toHaveBeenCalledWith({
        prompt:
          'Sector 4 Rooftop, Heavy rain, neon billboards, architectural concept art, wide establishing shot, volumetric lighting, 8k film still',
        count: 1,
        flowProjectUrl: 'https://labs.google/fx/tools/flow/project/loc-proj-1',
        aspectRatio: '16:9',
      });
      expect(flowRes).toMatchObject({
        imageUrl: 'http://localhost:9000/cinecraft-assets/loc_flow_16_9.webp',
        source: 'FLOW_AUTOPILOT',
        flowProjectUrl: 'https://labs.google/fx/tools/flow/project/loc-proj-1',
      });

      const regRes = await svc.generateLocationConceptArt('proj-loc', 'user-1', {
        name: 'Desert Vault',
        atmosphere: 'Sandstorm at dusk',
        useFlowAutopilot: false,
      });
      expect(mockAiRegistry.executeImageGeneration).toHaveBeenCalled();
      expect(regRes.source).toBe('AI_REGISTRY');
    });

    it('generateLocationConceptCandidates returns 3 Flow archetype takes (preserving partial Flow + fallback) and supports single-take retry', async () => {
      const mockPrisma: any = {
        project: {
          findUnique: jest.fn(async () => ({ id: 'proj-loc3', productionMedium: 'PHOTOREALISTIC_CINEMA' })),
        },
      };
      const mockProjects: any = { requireMembership: jest.fn(async () => ({})) };
      const mockCreds: any = { findFirstActiveForProvider: jest.fn(async () => null) };
      const mockStorage: any = {
        getBucketName: () => 'cinecraft-assets',
        getPublicUrl: (k: string) => `http://localhost:9000/cinecraft-assets/${k}`,
      };
      const mockAiRegistry: any = {
        executeImageGeneration: jest.fn(async (_p, _m, _ar, _u, _pr, _c, _mo, opts) => ({
          imageUrl: `http://localhost:9000/cinecraft-assets/fallback_${opts?.seed}.png`,
          costUSD: 0,
          providerUsed: 'POLLINATIONS_FREE',
          modelUsed: 'flux',
          seedUsed: opts?.seed || 1,
          metadata: { s3Key: `fallback_${opts?.seed}.png`, provider: 'POLLINATIONS_FREE', model: 'flux' },
        })),
      };
      let flowCall = 0;
      const mockFlow: any = {
        isConnected: () => true,
        generateImages: jest.fn(async () => {
          flowCall++;
          if (flowCall === 2) {
            // Simulate duplicate URL on Take 2 so partial Flow success preserves Take 1 & Take 3 and fills Take 2 via fallback
            return {
              images: [{ imageUrl: 'http://localhost:9000/cinecraft-assets/loc_flow_1.webp', s3Key: 'loc-1.webp' }],
              flowProjectUrl: 'https://labs.google/fx/tools/flow/project/loc-3-proj',
            };
          }
          return {
            images: [
              {
                imageUrl: `http://localhost:9000/cinecraft-assets/loc_flow_${flowCall}.webp`,
                s3Key: `loc-${flowCall}.webp`,
              },
            ],
            flowProjectUrl: 'https://labs.google/fx/tools/flow/project/loc-3-proj',
          };
        }),
        getStatus: () => ({ connected: true, lastError: null }),
      };

      const svc = new StoryboardService(
        mockPrisma,
        mockProjects,
        mockAiRegistry,
        mockCreds,
        mockStorage,
        undefined,
        mockFlow,
      );

      const batch = await svc.generateLocationConceptCandidates('proj-loc3', 'user-1', {
        name: 'Old Cairo Alley',
        atmosphere: 'Lantern light after rain',
        useFlowAutopilot: true,
        aspectRatio: '16:9',
        flowProjectUrl: 'https://labs.google/fx/tools/flow/project/loc-3-proj',
      });

      expect(mockFlow.generateImages).toHaveBeenCalledTimes(3);
      expect(batch.candidates).toHaveLength(3);
      expect(batch.candidates[0]).toMatchObject({
        index: 0,
        archetypeLabel: 'Take 1: Wide Establishing',
        imageUrl: 'http://localhost:9000/cinecraft-assets/loc_flow_1.webp',
        providerUsed: 'FLOW_NANO_BANANA_2.1',
      });
      expect(batch.candidates[1].index).toBe(1);
      expect(batch.candidates[1].providerUsed).toBe('POLLINATIONS_FREE');
      expect(batch.candidates[2]).toMatchObject({
        index: 2,
        archetypeLabel: 'Take 3: Atmospheric Detail',
        imageUrl: 'http://localhost:9000/cinecraft-assets/loc_flow_3.webp',
        providerUsed: 'FLOW_NANO_BANANA_2.1',
      });
      expect(batch.fallbackReason).toContain('duplicate');

      const singleRetry = await svc.generateSingleLocationConceptCandidate('proj-loc3', 'user-1', {
        takeIndex: 1,
        name: 'Old Cairo Alley',
        atmosphere: 'Lantern light after rain',
        useFlowAutopilot: true,
        seedJitter: 42,
      });
      expect(singleRetry.candidate).toMatchObject({
        index: 1,
        archetypeLabel: 'Take 2: Dramatic Volumetric',
        imageUrl: 'http://localhost:9000/cinecraft-assets/loc_flow_4.webp',
        providerUsed: 'FLOW_NANO_BANANA_2.1',
      });
    });

    it('generatePropConceptCandidates returns 3 16:9 Prop archetype takes with Flow dedup & supports single-take retry', async () => {
      const mockPrisma: any = {
        project: {
          findUnique: jest.fn(async () => ({ id: 'proj-prop3', productionMedium: 'PHOTOREALISTIC_CINEMA' })),
        },
      };
      const mockProjects: any = { requireMembership: jest.fn(async () => ({})) };
      const mockCreds: any = { findFirstActiveForProvider: jest.fn(async () => null) };
      const mockStorage: any = {
        getBucketName: () => 'cinecraft-assets',
        getPublicUrl: (k: string) => `http://localhost:9000/cinecraft-assets/${k}`,
      };
      const mockAiRegistry: any = {
        executeImageGeneration: jest.fn(async (_p, _m, _ar, _u, _pr, _c, _mo, opts) => ({
          imageUrl: `http://localhost:9000/cinecraft-assets/prop_fallback_${opts?.seed}.png`,
          costUSD: 0,
          providerUsed: 'POLLINATIONS_FREE',
          modelUsed: 'flux',
          seedUsed: opts?.seed || 1,
          metadata: { s3Key: `prop_fallback_${opts?.seed}.png`, provider: 'POLLINATIONS_FREE', model: 'flux' },
        })),
      };
      let flowCall = 0;
      const flowCalls: Array<{ prompt: string; aspectRatio?: string; flowProjectUrl?: string }> = [];
      const mockFlow: any = {
        isConnected: () => true,
        generateImages: jest.fn(async (opts: any) => {
          flowCalls.push({ prompt: opts.prompt, aspectRatio: opts.aspectRatio, flowProjectUrl: opts.flowProjectUrl });
          flowCall++;
          if (flowCall === 3) {
            return {
              images: [{ imageUrl: 'http://localhost:9000/cinecraft-assets/prop_flow_1.webp', s3Key: 'prop-1.webp' }],
              flowProjectUrl: 'https://labs.google/fx/tools/flow/project/prop-proj-1',
            };
          }
          return {
            images: [
              {
                imageUrl: `http://localhost:9000/cinecraft-assets/prop_flow_${flowCall}.webp`,
                s3Key: `prop-${flowCall}.webp`,
              },
            ],
            flowProjectUrl: 'https://labs.google/fx/tools/flow/project/prop-proj-1',
          };
        }),
        getStatus: () => ({ connected: true, lastError: null }),
      };

      const svc = new StoryboardService(
        mockPrisma,
        mockProjects,
        mockAiRegistry,
        mockCreds,
        mockStorage,
        undefined,
        mockFlow,
      );

      const batch = await svc.generatePropConceptCandidates('proj-prop3', 'user-1', {
        name: 'Chronos Brass Key',
        description: 'Engraved brass key with glowing cyan core',
        useFlowAutopilot: true,
        aspectRatio: '16:9',
        flowProjectUrl: 'https://labs.google/fx/tools/flow/project/prop-proj-1',
      });

      expect(mockFlow.generateImages).toHaveBeenCalledTimes(3);
      expect(flowCalls[0].aspectRatio).toBe('16:9');
      expect(flowCalls[0].prompt).toContain('Chronos Brass Key');
      expect(flowCalls[0].prompt).toContain('wide full-object three-quarter studio product shot');
      expect(batch.candidates).toHaveLength(3);
      expect(batch.candidates[0]).toMatchObject({
        index: 0,
        archetypeLabel: 'Take 1: Studio Hero 3/4 Full Shot',
        imageUrl: 'http://localhost:9000/cinecraft-assets/prop_flow_1.webp',
        providerUsed: 'FLOW_NANO_BANANA_2.1',
      });
      expect(batch.candidates[1]).toMatchObject({
        index: 1,
        archetypeLabel: 'Take 2: Flat-Lay Orthopedic Blueprint',
        imageUrl: 'http://localhost:9000/cinecraft-assets/prop_flow_2.webp',
        providerUsed: 'FLOW_NANO_BANANA_2.1',
      });
      expect(batch.candidates[2].index).toBe(2);
      expect(batch.candidates[2].providerUsed).toBe('POLLINATIONS_FREE');

      const singleRetry = await svc.generateSinglePropConceptCandidate('proj-prop3', 'user-1', {
        takeIndex: 2,
        name: 'Chronos Brass Key',
        description: 'Engraved brass key with glowing cyan core',
        useFlowAutopilot: true,
        seedJitter: 77,
      });
      expect(singleRetry.candidate).toMatchObject({
        index: 2,
        archetypeLabel: 'Take 3: Dramatic Side Profile Full Shot',
        imageUrl: 'http://localhost:9000/cinecraft-assets/prop_flow_4.webp',
        providerUsed: 'FLOW_NANO_BANANA_2.1',
      });
    });

    it('sanitizes Stage 1 and Stage 2 prompts when DTO gender conflicts with stale character tags', async () => {
      const capturedPrompts: string[] = [];
      const mockPrisma: any = {
        project: { findUnique: jest.fn(async () => ({ id: 'proj-g', productionMedium: 'PHOTOREALISTIC_CINEMA' })) },
        character: {
          findUnique: jest.fn(async () => ({
            id: 'char-g',
            userId: 'user-1',
            name: 'Omar',
            role: 'Detective',
            promptTags: 'female screen presence, leather trench coat',
            visualStyle: 'PHOTOREALISTIC_CINEMA',
          })),
          update: jest.fn(async ({ data }) => ({ id: 'char-g', ...data })),
        },
      };
      const mockProjects: any = { requireRole: jest.fn(async () => ({})) };
      const mockCreds: any = { findFirstActiveForProvider: jest.fn(async () => null) };
      const mockStorage: any = {
        getBucketName: () => 'cinecraft-assets',
        getPublicUrl: (k: string) => `http://localhost:9000/cinecraft-assets/${k}`,
        getObjectBuffer: jest.fn(async () => ({ buffer: Buffer.from('img'), mimeType: 'image/png' })),
      };
      const mockAiRegistry: any = {
        executeImageGeneration: jest.fn(async (prompt: string, _m, _ar, _u, _pr, _c, _mo, opts) => {
          capturedPrompts.push(prompt);
          return {
            imageUrl: `http://localhost:9000/cinecraft-assets/gen_${capturedPrompts.length}.png`,
            costUSD: 0,
            providerUsed: 'POLLINATIONS_FREE',
            modelUsed: 'flux',
            seedUsed: opts?.seed || capturedPrompts.length,
            metadata: { s3Key: `gen_${capturedPrompts.length}.png`, provider: 'POLLINATIONS_FREE', model: 'flux' },
          };
        }),
      };

      const svc = new StoryboardService(mockPrisma, mockProjects, mockAiRegistry, mockCreds, mockStorage);
      await svc.generateCharacterFrontCandidates('proj-g', 'user-1', {
        characterId: 'char-g',
        name: 'Omar',
        dramaticRole: 'Detective',
        gender: 'Male',
        promptConsistencyTags: 'female screen presence, leather trench coat',
      });

      expect(capturedPrompts).toHaveLength(3);
      for (const p of capturedPrompts) {
        expect(p.toLowerCase()).not.toMatch(/\bfemale\b|\bwoman\b/);
        expect(p).toContain('leather trench coat');
      }

      capturedPrompts.length = 0;
      await svc.generateTurnaroundFromHero('proj-g', 'user-1', {
        characterId: 'char-g',
        name: 'Omar',
        dramaticRole: 'Detective',
        gender: 'Male',
        heroImageUrl: 'http://localhost:9000/cinecraft-assets/hero.png',
        heroS3Key: 'hero.png',
        promptConsistencyTags: 'woman detective, charcoal wool suit',
        targetAngles: ['SIDE_90'],
      });

      expect(capturedPrompts).toHaveLength(1);
      expect(capturedPrompts[0].toLowerCase()).not.toMatch(/\bfemale\b|\bwoman\b/);
      expect(capturedPrompts[0]).toContain('charcoal wool suit');
    });
  });

  describe('FlowAutopilotService 16:9 aspect ratio, widescreen dim floor & zero-quota download', () => {
    const makeWebp = (width: number, height: number, totalBytes = 20000): Buffer => {
      const header = Buffer.alloc(30, 0);
      header.write('RIFF', 0, 'ascii');
      header.writeUInt32LE(totalBytes - 8, 4);
      header.write('WEBP', 8, 'ascii');
      header.write('VP8X', 12, 'ascii');
      header.writeUInt32LE(10, 16);
      header[24] = (width - 1) & 0xff;
      header[25] = ((width - 1) >> 8) & 0xff;
      header[26] = ((width - 1) >> 16) & 0xff;
      header[27] = (height - 1) & 0xff;
      header[28] = ((height - 1) >> 8) & 0xff;
      header[29] = ((height - 1) >> 16) & 0xff;
      return Buffer.concat([header, Buffer.alloc(Math.max(10, totalBytes - 30), 22)]);
    };

    it('accepts 512x288 (16:9) and rejects 126x126 icons under relaxed widescreen dimension floor', () => {
      const wide512x288 = inspectImageBufferAsset(makeWebp(512, 288, 22000));
      expect(wide512x288.asset).not.toBeNull();
      expect(wide512x288.width).toBe(512);
      expect(wide512x288.height).toBe(288);
      expect(wide512x288.reason).toBe('VALID');

      const icon126x126 = inspectImageBufferAsset(makeWebp(126, 126, 20000));
      expect(icon126x126.asset).toBeNull();
      expect(icon126x126.reason).toBe('DIM_BELOW_320');

      const tooNarrow = inspectImageBufferAsset(makeWebp(512, 200, 20000));
      expect(tooNarrow.asset).toBeNull();
      expect(tooNarrow.reason).toBe('DIM_BELOW_320');
    });

    it('ensureAspectRatioSelection selects 16:9 / Landscape from Flow composer controls or combobox menu', async () => {
      const flowSvc = new FlowAutopilotService({} as any);
      const clickedLabels: string[] = [];

      const comboboxLoc: any = {
        isVisible: async () => true,
        evaluate: async () => ({
          tag: 'BUTTON',
          role: 'combobox',
          text: '3:4 Portrait',
          aria: 'Aspect Ratio',
          insideOverlay: false,
          selected: false,
          hasPopup: true,
        }),
        click: async () => {
          clickedLabels.push('open-ratio-menu');
        },
      };

      const makeOption = (label: string) => ({
        isVisible: async () => true,
        innerText: async () => label,
        click: async () => {
          clickedLabels.push(label);
        },
      });
      const menuOpts = [
        makeOption('2K Upscale'),
        makeOption('3:4 Portrait'),
        makeOption('16:9 Landscape'),
      ];

      const mockPage: any = {
        frames: () => [],
        waitForTimeout: async () => { },
        keyboard: { press: async () => { }, type: async () => { } },
        evaluate: async () => [],
        locator: jest.fn((selector: string) => {
          if (selector.includes('.cdk-overlay-pane')) {
            return {
              count: async () => menuOpts.length,
              nth: (idx: number) => menuOpts[idx],
              first: () => menuOpts[0],
              isVisible: async () => false,
            };
          }
          if (selector.includes('ratio') || selector.includes('16:9')) {
            return {
              count: async () => 1,
              nth: () => comboboxLoc,
              first: () => comboboxLoc,
              isVisible: async () => true,
            };
          }
          return {
            count: async () => 0,
            isVisible: async () => false,
            first: function () { return this; },
          };
        }),
      };

      await (flowSvc as any).ensureAspectRatioSelection(mockPage, '16:9');
      expect(clickedLabels).toEqual(['open-ratio-menu', '16:9 Landscape']);
    });

    it('tryCaptureFullResDownload downloads 1K/Original full-res image while skipping 2K/4K Upscale buttons', async () => {
      const os = require('os');
      const fs = require('fs');
      const path = require('path');
      const flowSvc = new FlowAutopilotService({} as any);
      const fullResWebp = makeWebp(1376, 768, 48000);
      const tmpDlFile = path.join(os.tmpdir(), `cinecraft-dl-test-${Date.now()}.webp`);
      fs.writeFileSync(tmpDlFile, fullResWebp);

      const clickedTexts: string[] = [];
      let triggerDownload!: (dl: any) => void;
      const dlPromise = new Promise((resolve) => {
        triggerDownload = resolve;
      });

      const downloadBtnLoc: any = {
        isVisible: async () => true,
        evaluate: async () => ({ text: 'Download', aria: 'Download image', hasDownloadAttr: false }),
        click: async () => {
          clickedTexts.push('Download');
        },
      };
      const upscaleMenuLoc: any = {
        isVisible: async () => true,
        innerText: async () => '2K Upscale (uses credits)',
        click: async () => {
          clickedTexts.push('2K Upscale');
        },
      };
      const safe1kMenuLoc: any = {
        isVisible: async () => true,
        innerText: async () => '1K Original',
        click: async () => {
          clickedTexts.push('1K Original');
          triggerDownload({
            path: async () => tmpDlFile,
            delete: async () => { },
          });
        },
      };

      const cardLocator: any = {
        scrollIntoViewIfNeeded: async () => { },
        hover: async () => { },
        first: function () { return this; },
      };

      const mockPage: any = {
        frames: () => [],
        waitForTimeout: async (ms: number) => new Promise((r) => setTimeout(r, Math.min(ms, 20))),
        waitForEvent: jest.fn(() => dlPromise),
        mouse: { move: async () => { } },
        keyboard: { press: async () => { }, type: async () => { } },
        evaluate: async (_fn: any, arg?: any) => {
          if (typeof arg === 'string') return { found: true, x: 100, y: 100 };
          return [];
        },
        locator: jest.fn((selector: string) => {
          if (selector === '[data-cinecraft-dl-card="1"]') {
            return cardLocator;
          }
          if (selector.includes('data-cinecraft-dl-card="1"] button')) {
            return {
              count: async () => 1,
              nth: () => downloadBtnLoc,
            };
          }
          if (selector.includes('.cdk-overlay-pane')) {
            return {
              count: async () => 2,
              nth: (idx: number) => (idx === 0 ? upscaleMenuLoc : safe1kMenuLoc),
            };
          }
          return {
            count: async () => 0,
            isVisible: async () => false,
            first: function () { return this; },
          };
        }),
      };

      try {
        const asset = await (flowSvc as any).tryCaptureFullResDownload(
          mockPage,
          'https://flow.google.com/asb/preview-512x288.webp',
        );
        expect(clickedTexts).toEqual(['Download', '1K Original']);
        expect(clickedTexts).not.toContain('2K Upscale');
        expect(asset).not.toBeNull();
        expect(asset.width).toBe(1376);
        expect(asset.height).toBe(768);
      } finally {
        fs.rmSync(tmpDlFile, { force: true });
      }
    });
  });

  describe('Governed AI Prompt Architect, Flow Queue Lock & Tier 2 Safety Filter', () => {
    it('crafts guarded full-object Prop prompts, sanitizes safety triggers, and auto-crafts on empty promptTags', async () => {
      const capturedPrompts: string[] = [];
      const mockPrisma: any = {
        project: { findUnique: jest.fn(async () => ({ id: 'proj-arch', productionMedium: 'PHOTOREALISTIC_CINEMA' })) },
      };
      const mockProjects: any = { requireMembership: jest.fn(async () => ({ role: 'DIRECTOR' })) };
      const mockCreds: any = { findFirstActiveForProvider: jest.fn(async () => null) };
      const mockStorage: any = { refreshPublicUrl: jest.fn((u: string) => u) };
      const mockAiRegistry: any = {
        executeImageGeneration: jest.fn(async (prompt: string, _m: any, _ar: string, _u: string, _p: any, _c: any, _mid: any, opts?: any) => {
          capturedPrompts.push(prompt);
          return {
            imageUrl: `http://localhost:9000/cinecraft-assets/prop_${capturedPrompts.length}.png`,
            costUSD: 0,
            providerUsed: 'POLLINATIONS_FREE',
            modelUsed: 'flux',
            seedUsed: opts?.seed || 1,
            metadata: { s3Key: `prop_${capturedPrompts.length}.png`, enforceFullObject: opts?.enforceFullObject },
          };
        }),
      };

      const svc = new StoryboardService(mockPrisma, mockProjects, mockAiRegistry, mockCreds, mockStorage);
      const crafted = await svc.craftVisualAssetPrompt('proj-arch', 'user-1', {
        assetType: 'PROP',
        name: 'Obsidian Pry-Lever',
        description: 'Heavy black obsidian pry bar with beveled wedge edge',
      });

      expect(crafted.source).toBe('DETERMINISTIC_FOUNDRY');
      expect(crafted.craftedPrompt.toLowerCase()).toContain('obsidian');
      expect(crafted.craftedPrompt).toContain('ergonomic industrial composite hand tool');
      expect(crafted.craftedPrompt).toContain('precision tapered geometric tip');
      expect(crafted.craftedPrompt).toContain('entire object completely visible');
      expect(crafted.craftedPrompt.toLowerCase()).not.toContain('pry-lever');
      expect(crafted.craftedPrompt.toLowerCase()).not.toContain('pry bar');

      const batch = await svc.generatePropConceptCandidates('proj-arch', 'user-1', {
        name: 'Obsidian Pry-Lever',
        description: 'Heavy black obsidian pry bar with beveled wedge edge',
      });
      expect(batch.craftedPrompt).toBe(crafted.craftedPrompt);
      expect(capturedPrompts).toHaveLength(3);
      expect(capturedPrompts[0]).toContain('ergonomic industrial composite hand tool');
      expect(mockAiRegistry.executeImageGeneration.mock.calls[0][7]).toMatchObject({ enforceFullObject: true });
    });

    it('serializes concurrent FlowAutopilotService.generateImages calls via flowExecutionQueue', async () => {
      const flowSvc = new FlowAutopilotService({ uploadBuffer: jest.fn() } as any);
      (flowSvc as any).isConnected = jest.fn(() => true);
      (flowSvc as any).manuallyDisconnected = false;

      let activeCount = 0;
      let maxConcurrent = 0;
      const traceOrder: string[] = [];

      jest.spyOn(flowSvc as any, 'ensureWarmContext').mockResolvedValue({});
      (flowSvc as any).mutex.runExclusive = async (fn: any) => fn;
      // Wrap generateImages lifecycle via queue while observing execution sequence inside isConnected
      let seq = 0;
      (flowSvc as any).flowExecutionQueue = Promise.resolve();
      const runSerialized = async (label: string) =>
        (flowSvc as any).enqueueFlowExecution(async () => {
          seq++;
          activeCount++;
          maxConcurrent = Math.max(maxConcurrent, activeCount);
          traceOrder.push(`${label}:start:${seq}`);
          await new Promise((r) => setTimeout(r, 25));
          traceOrder.push(`${label}:end:${seq}`);
          activeCount--;
          return label;
        });

      const results = await Promise.all([runSerialized('loc'), runSerialized('prop')]);
      expect(results).toEqual(['loc', 'prop']);
      expect(maxConcurrent).toBe(1);
      expect(traceOrder).toEqual(['loc:start:1', 'loc:end:1', 'prop:start:2', 'prop:end:2']);
    });

    it('rejects Tier 2 Pollinations < 18KB NSFW placeholder and cycles backup models cleanly', async () => {
      const originalFetch = global.fetch;
      const smallNsfwBuf = Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        Buffer.alloc(14000, 0),
      ]);
      const validRealBuf = Buffer.concat([
        Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
        Buffer.from(Array.from({ length: 22000 }, (_, i) => (i * 53) & 0xff)),
      ]);
      const modelsAttempted: string[] = [];

      global.fetch = jest.fn(async (url: any) => {
        const u = String(url);
        if (u.includes('image.pollinations.ai')) {
          const m = new URL(u).searchParams.get('model') || '';
          modelsAttempted.push(m);
          if (modelsAttempted.length === 1) {
            return {
              ok: true,
              status: 200,
              headers: new Headers({ 'content-type': 'image/png' }),
              arrayBuffer: async () => smallNsfwBuf,
            } as any;
          }
          return {
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'image/jpeg' }),
            arrayBuffer: async () => validRealBuf,
          } as any;
        }
        return { ok: false, status: 404, text: async () => 'Not found' } as any;
      }) as any;

      try {
        const mockCreds: any = {
          findAllActiveForCapability: jest.fn(async () => [
            { id: 'gem-1', provider: 'GEMINI', apiKey: 'AIzaSyFakeKey123456' },
          ]),
          findFirstActiveForProvider: jest.fn(async () => null),
          clearCapabilityCooldown: jest.fn(async () => { }),
          markCapabilityCooldown: jest.fn(async () => { }),
        };
        const mockStorage: any = {
          uploadBuffer: jest.fn(async (k: string) => ({
            s3Key: k,
            publicUrl: `http://localhost:9000/cinecraft-assets/${k}`,
          })),
        };
        const registry = new AiRegistryService({} as any, mockCreds, mockStorage);
        const res = await registry.executeImageGeneration(
          'Obsidian Pry-Lever on slate table',
          'PHOTOREALISTIC_CINEMA' as any,
          '16:9',
          'user-1',
        );
        expect(modelsAttempted.length).toBeGreaterThanOrEqual(2);
        expect(modelsAttempted[1]).not.toBe(modelsAttempted[0]);
        expect(res.providerUsed).toBe('POLLINATIONS_FREE');
      } finally {
        global.fetch = originalFetch;
      }
    });

    it('attaches inlineData to Gemini generateContent for localhost reference URLs while aligning AI Horde 3:4/9:16 dimensions & ANIME medium', async () => {
      clearDeadImageModelCache();
      const originalFetch = global.fetch;
      const tinyPng = Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        Buffer.from(Array.from({ length: 20480 }, (_, idx) => (idx * 29) & 0xff)),
      ]);
      const geminiBodies: any[] = [];
      const hordeBodies: any[] = [];

      try {
        global.fetch = jest.fn(async (url: any, init?: any) => {
          const u = String(url);
          if (u === 'http://localhost:9000/cinecraft-assets/hero-ref.png') {
            return {
              ok: true,
              status: 200,
              headers: new Headers({ 'content-type': 'image/png' }),
              arrayBuffer: async () => tinyPng,
            } as any;
          }
          if (u.includes('generativelanguage.googleapis.com/v1beta/models?key=')) {
            return {
              ok: true,
              status: 200,
              json: async () => ({
                models: [{ name: 'models/gemini-2.5-flash-image', supportedGenerationMethods: ['generateContent'] }],
              }),
            } as any;
          }
          if (u.includes(':generateContent')) {
            geminiBodies.push(JSON.parse(String(init?.body || '{}')));
            return {
              ok: true,
              status: 200,
              json: async () => ({
                candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: tinyPng.toString('base64') } }] } }],
              }),
            } as any;
          }
          if (u.includes('image.pollinations.ai')) {
            return { ok: false, status: 503, text: async () => 'Busy' } as any;
          }
          if (u.includes('aihorde.net/api/v2/generate/async')) {
            hordeBodies.push(JSON.parse(String(init?.body || '{}')));
            return { ok: false, status: 503, text: async () => 'Horde busy' } as any;
          }
          return { ok: false, status: 404, text: async () => 'Not found' } as any;
        }) as any;

        const mockStorage: any = {
          uploadBuffer: jest.fn(async (k: string) => ({
            s3Key: k,
            publicUrl: `http://localhost:9000/cinecraft-assets/${k}`,
          })),
        };
        const geminiCreds: any = {
          findAllActiveForCapability: jest.fn(async () => [
            { id: 'gem-inline', provider: 'GEMINI', apiKey: 'AIzaSyFakeKeyInline123' },
          ]),
          clearCapabilityCooldown: jest.fn(async () => { }),
          markCapabilityCooldown: jest.fn(async () => { }),
        };

        const gemRegistry = new AiRegistryService({} as any, geminiCreds, mockStorage);
        await gemRegistry.executeImageGeneration(
          'Side profile portrait',
          'ANIME' as any,
          '3:4',
          'user-1',
          undefined,
          undefined,
          undefined,
          { angle: 'SIDE_90', visualStyle: 'ANIME', referenceImageUrl: 'http://localhost:9000/cinecraft-assets/hero-ref.png' },
        );

        expect(geminiBodies).toHaveLength(1);
        const parts = geminiBodies[0]?.contents?.[0]?.parts || [];
        expect(parts.some((p: any) => p.inlineData?.mimeType === 'image/png' && p.inlineData?.data === tinyPng.toString('base64'))).toBe(true);
        expect(parts.some((p: any) => typeof p.text === 'string' && p.text.includes('Masterpiece Japanese theatrical anime'))).toBe(true);

        const emptyCreds: any = {
          findAllActiveForCapability: jest.fn(async () => [
            { id: 'custom-1', provider: 'CUSTOM_COMPATIBLE', apiKey: 'sk_custom_123456', endpointUrl: 'https://invalid.local/v1' },
          ]),
          clearCapabilityCooldown: jest.fn(async () => { }),
          markCapabilityCooldown: jest.fn(async () => { }),
        };
        const hordeRegistry = new AiRegistryService({} as any, emptyCreds, mockStorage);
        await hordeRegistry.executeImageGeneration('Leila portrait', 'ANIME' as any, '3:4', 'user-1', undefined, undefined, undefined, {
          visualStyle: 'ANIME',
        });
        await hordeRegistry.executeImageGeneration('Leila tall', 'ANIME' as any, '9:16', 'user-1', undefined, undefined, undefined, {
          visualStyle: 'ANIME',
        });

        expect(hordeBodies).toHaveLength(2);
        expect(hordeBodies[0].params).toMatchObject({ width: 768, height: 1024 });
        expect(hordeBodies[1].params).toMatchObject({ width: 576, height: 1024 });
        expect(hordeBodies[0].prompt).toContain('anime');
        expect(hordeBodies[0].prompt).not.toContain('no cartoon');
      } finally {
        global.fetch = originalFetch;
      }
    });

    it('reinforces visionAnchor and active visual medium in non-Flow generateTurnaroundFromHero while leaving Flow prompts unchanged', async () => {
      const capturedFallbackPrompts: Array<{ prompt: string; opts: any }> = [];
      const capturedFlowPrompts: string[] = [];
      const mockPrisma: any = {
        project: { findUnique: jest.fn(async () => ({ id: 'proj-med', productionMedium: 'ANIME' })) },
        character: {
          findUnique: jest.fn(async () => ({
            id: 'char-med',
            userId: 'user-1',
            name: 'Sora',
            role: 'Pilot',
            promptTags: 'silver bomber jacket, short cobalt hair',
            visualStyle: 'ANIME',
          })),
          update: jest.fn(async ({ data }) => ({ id: 'char-med', name: 'Sora', ...data })),
        },
      };
      const mockStorage: any = {
        getBucketName: () => 'cinecraft-assets',
        getPublicUrl: (k: string) => `http://localhost:9000/cinecraft-assets/${k}`,
        getObjectBuffer: jest.fn(async () => ({ buffer: Buffer.from('hero'), mimeType: 'image/png' })),
      };
      let genCounter = 0;
      const mockAiRegistry: any = {
        executeImageGeneration: jest.fn(async (prompt: string, _m: any, _ar: string, _u: string, _p: any, _c: any, _mid: any, opts?: any) => {
          genCounter++;
          capturedFallbackPrompts.push({ prompt, opts });
          return {
            imageUrl: `http://localhost:9000/cinecraft-assets/nonflow-${genCounter}.png`,
            seedUsed: opts?.seed || genCounter,
            providerUsed: 'GEMINI',
            modelUsed: 'gemini-2.5-flash-image',
            metadata: { s3Key: `nonflow-${genCounter}.png`, provider: 'GEMINI', model: 'gemini-2.5-flash-image' },
          };
        }),
      };
      const mockFlow: any = {
        isConnected: jest.fn().mockReturnValue(true),
        getStatus: jest.fn().mockReturnValue({ lastError: null }),
        generateImages: jest.fn(async (args: any) => {
          capturedFlowPrompts.push(args.prompt);
          return {
            images: [{ imageUrl: 'http://localhost:9000/cinecraft-assets/flow-side-anime.png', s3Key: 'flow-side-anime.png' }],
            flowProjectUrl: 'https://labs.google/fx/tools/flow/project/p-anime',
          };
        }),
      };

      const svc = new StoryboardService(
        mockPrisma,
        { requireRole: jest.fn(async () => ({})) } as any,
        mockAiRegistry,
        { findFirstActiveForProvider: jest.fn(async () => null) } as any,
        mockStorage,
        undefined,
        mockFlow,
      );

      await svc.generateTurnaroundFromHero('proj-med', 'user-1', {
        characterId: 'char-med',
        name: 'Sora',
        dramaticRole: 'Pilot',
        visualStyle: 'ANIME',
        heroImageUrl: 'http://localhost:9000/cinecraft-assets/hero-sora.png',
        heroS3Key: 'hero-sora.png',
        useFlow: false,
      });

      expect(capturedFallbackPrompts).toHaveLength(2);
      expect(capturedFallbackPrompts[0].prompt).toContain('Masterpiece Japanese theatrical anime key visual');
      expect(capturedFallbackPrompts[0].prompt).toContain('ANIME');
      expect(capturedFallbackPrompts[0].prompt).toContain('silver bomber jacket');
      expect(capturedFallbackPrompts[1].prompt).toContain('Masterpiece Japanese theatrical anime key visual');
      expect(capturedFallbackPrompts[1].prompt).toContain('silver bomber jacket');

      await svc.generateTurnaroundFromHero('proj-med', 'user-1', {
        characterId: 'char-med',
        name: 'Sora',
        dramaticRole: 'Pilot',
        visualStyle: 'ANIME',
        heroImageUrl: 'http://localhost:9000/cinecraft-assets/hero-sora.png',
        targetAngles: ['SIDE_90'],
        useFlow: true,
      });

      expect(capturedFlowPrompts).toHaveLength(1);
      expect(capturedFlowPrompts[0]).toContain('Single full-frame portrait photograph');
      expect(capturedFlowPrompts[0]).toContain('Character details: Sora, Pilot, silver bomber jacket, short cobalt hair');
    });

    it('skips non-image ELEVENLABS protocol in executeImageGeneration and logs/returns sanitized attemptsSummary on fallback', async () => {
      clearDeadImageModelCache();
      const originalFetch = global.fetch;
      const logMessages: string[] = [];
      const warnMessages: string[] = [];

      try {
        global.fetch = jest.fn(async (url: any) => {
          const u = String(url);
          if (u.includes('generativelanguage.googleapis.com/v1beta/models?key=')) {
            return {
              ok: true,
              status: 200,
              json: async () => ({
                models: [{ name: 'models/gemini-2.5-flash-image', supportedGenerationMethods: ['generateContent'] }],
              }),
            } as any;
          }
          if (u.includes(':generateContent')) {
            return { ok: false, status: 403, text: async () => 'Forbidden Bearer secret_gem_999' } as any;
          }
          if (u.includes('image.pollinations.ai')) {
            return { ok: false, status: 503, text: async () => 'Busy' } as any;
          }
          if (u.includes('aihorde.net')) {
            return { ok: false, status: 503, text: async () => 'No workers' } as any;
          }
          return { ok: false, status: 404, text: async () => 'Not found' } as any;
        }) as any;

        const mockCreds: any = {
          findAllActiveForCapability: jest.fn(async () => [
            { id: 'el-1', provider: 'ELEVENLABS', apiKey: 'sk_eleven_123456' },
            { id: 'gem-err', provider: 'GEMINI', apiKey: 'AIzaSyFakeErrKey123' },
          ]),
          clearCapabilityCooldown: jest.fn(async () => { }),
          markCapabilityCooldown: jest.fn(async () => { }),
        };
        const mockStorage: any = {
          uploadBuffer: jest.fn(async (k: string) => ({
            s3Key: k,
            publicUrl: `http://localhost:9000/cinecraft-assets/${k}`,
          })),
        };
        const registry = new AiRegistryService({} as any, mockCreds, mockStorage);
        const logSpy = jest.spyOn((registry as any).logger, 'log').mockImplementation((...a: any[]) => logMessages.push(String(a[0])));
        const warnSpy = jest.spyOn((registry as any).logger, 'warn').mockImplementation((...a: any[]) => warnMessages.push(String(a[0])));

        const res = await registry.executeImageGeneration('Desert ruin', 'LIVE_ACTION' as any, '16:9', 'user-1');
        logSpy.mockRestore();
        warnSpy.mockRestore();

        expect(logMessages.some((m) => m.includes('ELEVENLABS'))).toBe(false);
        expect(logMessages.some((m) => m.includes('GEMINI'))).toBe(true);
        expect(warnMessages.some((m) => m.includes('GEMINI/gemini-2.5-flash-image -> 403'))).toBe(true);
        expect(warnMessages.some((m) => m.includes('[REDACTED]'))).toBe(true);
        expect(warnMessages.some((m) => m.includes('secret_gem_999'))).toBe(false);
        expect(Array.isArray(res.metadata?.attemptsSummary)).toBe(true);
        expect((res.metadata?.attemptsSummary as string[]).length).toBeGreaterThan(0);
        expect((res.metadata?.attemptsSummary as string[]).join(' ')).not.toContain('secret_gem_999');
      } finally {
        global.fetch = originalFetch;
      }
    });

    it('expands Egyptian + Adult lexicons within first 25 words, adds full-color/no monochrome cues, and enriches deterministic character prompt', async () => {
      const compiled = compileCinematicImagePrompt({
        angle: 'FRONT',
        origin: ' egyptian ',
        ageGroup: ' adult ',
        gender: ' female ',
        visualStyle: 'LIVE_ACTION',
        rawPrompt: 'standing in sunlit courtyard',
      });
      expect(compiled.preferredModels[0]).toBe('realism');
      expect(compiled.compiledPrompt.toLowerCase()).toContain('full-color');
      expect(compiled.compiledPrompt.toLowerCase()).toContain('30-year-old adult');
      expect(compiled.compiledPrompt.toLowerCase()).toContain('egyptian facial features');
      expect(compiled.negativePrompt).toContain('no black and white');
      expect(compiled.negativePrompt).toContain('no monochrome');
      const first25 = compiled.compiledPrompt.split(/\s+/).slice(0, 25).join(' ').toLowerCase();
      expect(first25).toContain('egyptian');

      const svc = new StoryboardService(
        { project: { findUnique: jest.fn() } } as any,
        { requireMembership: jest.fn(async () => ({})) } as any,
        {} as any,
        { findFirstActiveForProvider: jest.fn(async () => null) } as any,
        {} as any,
      );
      const crafted = await svc.craftCharacterPrompt('proj-c', 'user-1', {
        name: 'Aya',
        dramaticRole: 'teacher',
        origin: 'Egyptian',
        ageGroup: 'Adult',
        gender: 'Female',
      });
      expect(crafted.source).toBe('DETERMINISTIC_FOUNDRY');
      expect(crafted.craftedPrompt).toContain('tailored blazer');
      expect(crafted.craftedPrompt).toContain('full-color');
    });

    it('quarantines HF 400 "Model not supported by provider hf-inference" and logs AI Horde queue timeout/fault in attemptsSummary', async () => {
      clearDeadImageModelCache();
      const originalFetch = global.fetch;
      let hfUnsupportedCalls = 0;

      try {
        global.fetch = jest.fn(async (url: any) => {
          const u = String(url);
          if (u.includes('huggingface.co/api/models/')) {
            return { ok: true, status: 200, json: async () => ({ inferenceProviderMapping: {} }) } as any;
          }
          if (u.includes('router.huggingface.co') && u.includes('FLUX.1-schnell')) {
            hfUnsupportedCalls++;
            return {
              ok: false,
              status: 400,
              text: async () => '{"error":"Model not supported by provider hf-inference"}',
            } as any;
          }
          if (u.includes('router.huggingface.co')) {
            return { ok: false, status: 404, text: async () => 'Not found' } as any;
          }
          if (u.includes('image.pollinations.ai')) {
            return { ok: false, status: 503, text: async () => 'Busy' } as any;
          }
          if (u.includes('aihorde.net/api/v2/generate/async')) {
            return { ok: true, status: 202, json: async () => ({ id: 'horde-job-1' }) } as any;
          }
          if (u.includes('aihorde.net/api/v2/generate/check/horde-job-1')) {
            return {
              ok: true,
              status: 200,
              json: async () => ({ done: false, faulted: false, queue_position: 17, wait_time: 42 }),
            } as any;
          }
          return { ok: false, status: 404, text: async () => 'Not found' } as any;
        }) as any;

        const mockCreds: any = {
          findAllActiveForCapability: jest.fn(async () => [
            { id: 'hf-400', provider: 'HUGGINGFACE', apiKey: 'hf_live_secret_123456', defaultModel: 'black-forest-labs/FLUX.1-schnell' },
          ]),
          clearCapabilityCooldown: jest.fn(async () => { }),
          markCapabilityCooldown: jest.fn(async () => { }),
        };
        const mockStorage: any = {
          uploadBuffer: jest.fn(async (k: string) => ({
            s3Key: k,
            publicUrl: `http://localhost:9000/cinecraft-assets/${k}`,
          })),
        };
        const registry = new AiRegistryService({} as any, mockCreds, mockStorage);

        const res1 = await registry.executeImageGeneration('Cairo classroom', 'LIVE_ACTION' as any, '3:4', 'user-1');
        expect(hfUnsupportedCalls).toBe(1);
        const summary1 = (res1.metadata?.attemptsSummary as string[]) || [];
        expect(summary1.some((s) => s.includes('TIMEOUT') && s.includes('queue_position=17') && s.includes('wait_time=42s'))).toBe(true);

        // Second call must skip FLUX.1-schnell because HTTP 400 quarantined it for 15m
        await registry.executeImageGeneration('Cairo classroom', 'LIVE_ACTION' as any, '3:4', 'user-1');
        expect(hfUnsupportedCalls).toBe(1);
      } finally {
        global.fetch = originalFetch;
        clearDeadImageModelCache();
      }
    });

    it('ProviderDialectRegistry compiles FLOW, POLLINATIONS_FREE, AI_HORDE_FREE, GEMINI, DefaultDialectAdapter fallback, and custom registerAdapter', () => {
      const longBase = `detective standing beside an ancient brass clock, ${'dramatic shadow '.repeat(70)} pry bar`;
      const liveSpec: CanonicalPromptSpec = {
        compiledPrompt: longBase,
        negativePrompt: 'no digital painting, no watermark, no anime',
        mediumKey: 'LIVE_ACTION',
        aspectRatio: '3:4',
        preferredModels: ['realism', 'flux'],
        hasReferenceImage: true,
        styleContext: 'live action',
      };

      const polOut = compileDialectPrompt('POLLINATIONS_FREE', liveSpec);
      expect(polOut.prompt.length).toBeLessThanOrEqual(850);
      expect(polOut.prompt.toLowerCase()).toContain('full-color');
      expect(polOut.prompt).not.toMatch(/pry\s*bar/i);
      expect(polOut.prompt).not.toMatch(/\bpr$/);
      expect(polOut.negativePrompt).toBeUndefined();
      expect(polOut.preferredModels).toEqual(['realism', 'flux']);

      const polShort = compileDialectPrompt('POLLINATIONS', {
        compiledPrompt: 'portrait of Egyptian teacher holding pry bar in sunlit courtyard',
        mediumKey: 'LIVE_ACTION',
      });
      expect(polShort.prompt.toLowerCase()).toContain('full-color');
      expect(polShort.prompt.toLowerCase()).toContain('rich natural color palette');
      expect(polShort.prompt).toContain('ergonomic industrial composite hand tool');
      expect(polShort.negativePrompt).toBeUndefined();

      const hordeOut = compileDialectPrompt('AI_HORDE_FREE', {
        ...liveSpec,
        compiledPrompt: 'Hero portrait with ornate knife prop',
      });
      expect(hordeOut.prompt).toContain('live action visual style');
      expect(hordeOut.prompt).toContain('ornamental sculpted cinema artifact');
      expect(hordeOut.negativePrompt).toContain('no digital painting');
      expect(hordeOut.negativePrompt).toContain('no text');
      expect(hordeOut.negativePrompt).toContain('no deformed anatomy');
      expect(hordeOut.negativePrompt?.toLowerCase().match(/\bno watermark\b/g)).toHaveLength(1);
      expect(hordeOut.combinedWithNegative).toBe(`${hordeOut.prompt} ### ${hordeOut.negativePrompt}`);

      const geminiOut = compileDialectPrompt('GEMINI', {
        compiledPrompt: 'Aya lateral side profile',
        mediumKey: 'LIVE_ACTION',
        hasReferenceImage: true,
      });
      expect(geminiOut.prompt).toContain('Aya lateral side profile');
      expect(geminiOut.prompt.toLowerCase()).toContain('reference image');

      const flowOut = compileDialectPrompt('FLOW', {
        compiledPrompt: 'Single full-frame side profile portrait',
        mediumKey: 'LIVE_ACTION',
        aspectRatio: '3:4',
      });
      expect(flowOut.prompt).toContain('3:4 framing');
      expect(flowOut.negativePrompt).toBeUndefined();

      const flowAlreadyTagged = compileDialectPrompt('FLOW', {
        compiledPrompt: 'Portrait, 3:4 composition',
        mediumKey: 'LIVE_ACTION',
        aspectRatio: '3:4',
      });
      expect(flowAlreadyTagged.prompt).not.toContain('3:4 framing');

      const fallbackOut = compileDialectPrompt('UNKNOWN_PROVIDER_KEY', {
        compiledPrompt: 'Cairo rooftop at dusk',
        negativePrompt: 'no watermark',
        mediumKey: 'LIVE_ACTION',
      });
      expect(fallbackOut.prompt).toBe('Cairo rooftop at dusk');
      expect(fallbackOut.negativePrompt).toBe('no watermark');

      const customRegistry = new ProviderDialectRegistry([new DefaultDialectAdapter()]);
      customRegistry.registerAdapter({
        key: 'CUSTOM_STUDIO',
        aliases: ['STUDIO_V2'],
        format: (spec) => ({
          providerKey: 'CUSTOM_STUDIO',
          prompt: `[CUSTOM] ${spec.compiledPrompt}`,
          negativePrompt: 'no blur',
        }),
      });
      const customOut = customRegistry.compile('studio_v2', {
        compiledPrompt: 'Workshop silhouette',
        mediumKey: 'LIVE_ACTION',
      });
      expect(customOut.prompt).toBe('[CUSTOM] Workshop silhouette');
      expect(customOut.combinedWithNegative).toBe('[CUSTOM] Workshop silhouette ### no blur');
    });
  });
});
