import { ConsoleLogger, INestApplication } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { initBackendDevTelemetry } from './bootstrap';
import { devTelemetryBus } from './event-bus';
import {
  buildFlightReportMarkdown,
  detectSilentAnomalies,
  pruneOldFlightRecorderDirs,
  writeFlightReportFiles,
} from './flight-report';
import { sanitizeRequestPayloadSummary, sanitizeTelemetryValue } from './sanitize';
import { AiRegistryService } from '../modules/ai-engine/ai-registry.service';
import { FlowAutopilotService } from '../modules/flow-autopilot/flow-autopilot.service';
import { StoryboardService } from '../modules/storyboard/storyboard.service';

describe('Backend Dev Flight Recorder (__dev_telemetry__)', () => {
  beforeEach(() => {
    devTelemetryBus.clear();
  });

  it('is a zero-overhead no-op when NODE_ENV === "production"', () => {
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    const fakeApp = {
      getHttpAdapter: jest.fn(),
      get: jest.fn(),
    } as unknown as INestApplication;

    try {
      const teardown = initBackendDevTelemetry(fakeApp);
      expect(typeof teardown).toBe('function');
      expect(fakeApp.getHttpAdapter).not.toHaveBeenCalled();
      expect(fakeApp.get).not.toHaveBeenCalled();
      expect(devTelemetryBus.getEvents()).toHaveLength(0);
      teardown();
    } finally {
      process.env.NODE_ENV = prevEnv;
    }
  });

  it('sanitizes secrets, data URIs, and Buffers safely', () => {
    const clean = sanitizeTelemetryValue({
      password: 'secret-value',
      apiKey: 'AIza123456',
      authorization: 'Bearer eyJ...',
      prompt: 'Egyptian portrait',
      preview: `data:image/png;base64,${'A'.repeat(400)}`,
      raw: Buffer.from([1, 2, 3, 4]),
    }) as Record<string, unknown>;

    expect(clean.password).toBe('[REDACTED]');
    expect(clean.apiKey).toBe('[REDACTED]');
    expect(clean.authorization).toBe('[REDACTED]');
    expect(clean.prompt).toBe('Egyptian portrait');
    expect(clean.preview).toContain('[data-image-uri length=');
    expect(clean.raw).toBe('<Buffer 4 bytes>');
  });

  it('captures HTTP trace correlation, FlowAutopilot/Storyboard bridge lifecycle, Nest logs, and SSE stream cleanly with teardown', async () => {
    const middlewares: Array<(req: Request, res: Response, next: NextFunction) => void> = [];

    const fakeFlow = {
      generateImages: jest.fn(async () => ({
        images: [{ imageUrl: 'http://localhost:9000/a.png', s3Key: 'a.png' }],
      })),
      getStatus: jest.fn(() => ({ connected: true, state: 'connected', busy: false, visible: false, currentStep: null, lastError: null })),
    };

    const fakeStoryboard = {
      generateTurnaroundFromHero: jest.fn(async () => {
        await fakeFlow.generateImages();
        const logger = new ConsoleLogger('FlowAutopilotService');
        logger.warn('Synthetic bridge warning during turnaround');
        return { frontUrl: 'f.png', sideUrl: 's.png', backUrl: 'b.png' };
      }),
      generateLocationConceptCandidates: jest.fn(async () => ({ candidates: [{ imageUrl: 'loc.png' }] })),
      generatePropConceptCandidates: jest.fn(async () => ({ candidates: [{ imageUrl: 'prop.png' }] })),
      craftCharacterPrompt: jest.fn(async () => ({ prompt: 'hero prompt' })),
      craftVisualAssetPrompt: jest.fn(async () => ({ prompt: 'asset prompt' })),
    };

    const fakeAiRegistry = {
      executeImageGeneration: jest.fn(async () => ({
        providerUsed: 'GEMINI',
        modelUsed: 'gemini-2.5-flash-image',
        seedUsed: 101,
        isFallback: false,
        imageUrl: 'http://localhost:9000/cinecraft-assets/out.png',
        metadata: { provider: 'GEMINI', model: 'gemini-2.5-flash-image' },
      })),
    };

    const fakeApp = {
      getHttpAdapter: () => ({
        getInstance: () => ({
          use: (fn: (req: Request, res: Response, next: NextFunction) => void) => {
            middlewares.push(fn);
          },
        }),
      }),
      get: (token: unknown) => {
        if (token === FlowAutopilotService) return fakeFlow;
        if (token === StoryboardService) return fakeStoryboard;
        if (token === AiRegistryService) return fakeAiRegistry;
        return null;
      },
    } as unknown as INestApplication;

    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'test';
    const stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const stderrSpy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const teardown = initBackendDevTelemetry(fakeApp);

    try {
      expect(middlewares).toHaveLength(1);
      const mw = middlewares[0];

      // Simulate an HTTP request through the captured Express middleware
      let finishCb: (() => void) | undefined;
      let capturedJsonOut: unknown;
      const fakeReq = {
        method: 'POST',
        originalUrl: '/api/v1/projects/p1/vault/characters/turnaround-from-hero',
        headers: { 'x-dev-trace-id': 'tr-e2e-999' },
        query: {},
        body: { password: 'hidden', heroImageUrl: 'f.png' },
        on: jest.fn(),
      } as unknown as Request;

      const fakeRes = {
        statusCode: 201,
        writableEnded: false,
        setHeader: jest.fn(),
        status: jest.fn(function (this: Response) {
          return this;
        }),
        json: jest.fn((body: unknown) => {
          capturedJsonOut = body;
          return fakeRes;
        }),
        send: jest.fn(),
        on: jest.fn((ev: string, cb: () => void) => {
          if (ev === 'finish') finishCb = cb;
        }),
      } as unknown as Response;

      await new Promise<void>((resolve) => {
        mw(fakeReq, fakeRes, async () => {
          const out = await fakeStoryboard.generateTurnaroundFromHero();
          await fakeStoryboard.generateLocationConceptCandidates();
          await fakeStoryboard.generatePropConceptCandidates();
          await fakeStoryboard.craftCharacterPrompt();
          await fakeStoryboard.craftVisualAssetPrompt();
          await (fakeAiRegistry.executeImageGeneration as (...args: unknown[]) => Promise<unknown>)(
            'Cairo alleyway',
            'LIVE_ACTION',
            '16:9',
            'user-secret-id',
            'GEMINI',
            'cred-123',
            undefined,
            { referenceImageUrl: 'https://cdn.example.com/ref.png' },
          );
          fakeRes.json(out);
          finishCb?.();
          resolve();
        });
      });

      expect(capturedJsonOut).toEqual({ frontUrl: 'f.png', sideUrl: 's.png', backUrl: 'b.png' });

      const events = devTelemetryBus.getEvents();
      const correlated = events.filter((e) => e.traceId === 'tr-e2e-999');
      expect(correlated.some((e) => e.source === 'STORYBOARD' && e.category === 'CAST_STAGE2_TURNAROUND_START')).toBe(true);
      expect(correlated.some((e) => e.source === 'STORYBOARD' && e.category === 'CAST_LOCATION_CANDIDATES_START')).toBe(true);
      expect(correlated.some((e) => e.source === 'STORYBOARD' && e.category === 'CAST_PROP_CANDIDATES_START')).toBe(true);
      expect(correlated.some((e) => e.source === 'STORYBOARD' && e.category === 'CRAFT_CHARACTER_PROMPT_START')).toBe(true);
      expect(correlated.some((e) => e.source === 'STORYBOARD' && e.category === 'CRAFT_ASSET_PROMPT_START')).toBe(true);
      const aiStart = correlated.find((e) => e.source === 'AI_ENGINE' && e.category === 'AI_IMAGE_START');
      const aiArgs = (aiStart?.payload as { args?: Record<string, unknown> })?.args;
      expect(aiArgs?.provider).toBe('GEMINI');
      expect(aiArgs?.credentialId).toBe('cred-123');
      expect(aiArgs?.hasReferenceImage).toBe(true);
      expect(aiArgs?.referenceImageUrl).toBe('https://cdn.example.com/ref.png');
      expect(JSON.stringify(aiArgs)).not.toContain('user-secret-id');
      const aiDone = correlated.find((e) => e.source === 'AI_ENGINE' && e.category === 'AI_IMAGE_DONE');
      expect((aiDone?.payload as { result?: Record<string, unknown> })?.result?.providerUsed).toBe('GEMINI');
      expect(correlated.some((e) => e.source === 'FLOW_BRIDGE' && e.category === 'FLOW_GENERATE_DONE')).toBe(true);
      expect(correlated.some((e) => e.source === 'FLOW_BRIDGE' && e.severity === 'warn' && e.title.includes('Synthetic bridge warning'))).toBe(true);
      expect(correlated.some((e) => e.source === 'BE_HTTP' && e.statusCode === 201)).toBe(true);

      const md = buildFlightReportMarkdown('tr-e2e-999', correlated, 'logs/flight-recorder/tr-e2e-999/');
      expect(md).toContain('responseBody:');

      // Verify request body secret redaction
      const httpEv = correlated.find((e) => e.source === 'BE_HTTP');
      expect((httpEv?.payload as { requestBody?: Record<string, unknown> })?.requestBody?.password).toBe('[REDACTED]');

      // Verify /__dev_telemetry__/snapshot endpoint responds directly
      let snapJson: Record<string, unknown> | undefined;
      const snapReq = {
        method: 'GET',
        originalUrl: '/api/v1/__dev_telemetry__/snapshot',
        headers: { origin: 'http://localhost:5173' },
      } as unknown as Request;
      const snapRes = {
        writableEnded: false,
        setHeader: jest.fn(),
        status: jest.fn(function (this: Response) {
          return this;
        }),
        json: jest.fn((body: Record<string, unknown>) => {
          snapJson = body;
          return snapRes;
        }),
      } as unknown as Response;

      mw(snapReq, snapRes, jest.fn());
      await new Promise((r) => setTimeout(r, 450));
      expect(snapJson).toBeDefined();
      expect(typeof snapJson?.serverPid).toBe('number');
      expect(Array.isArray(snapJson?.events)).toBe(true);
    } finally {
      teardown();
      stdoutSpy.mockRestore();
      stderrSpy.mockRestore();
      process.env.NODE_ENV = prevEnv;
    }
  });

  it('writes full un-truncated flight-report.md/.json from seq 1 to end and prunes trace dirs beyond latest 10', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cinecraft-flight-pruning-'));
    try {
      for (let i = 0; i < 12; i++) {
        const dir = path.join(tmpRoot, `tr-old-${String(i).padStart(2, '0')}`);
        fs.mkdirSync(dir, { recursive: true });
        const t = new Date(Date.now() - (12 - i) * 60000);
        fs.utimesSync(dir, t, t);
      }

      const traceId = 'tr-stage1-to-stage2-full';
      const events = [];
      for (let i = 1; i <= 35; i++) {
        events.push({
          id: `ev-${i}`,
          seq: i,
          timestamp: new Date(1700000000000 + i * 100).toISOString(),
          epochMs: 1700000000000 + i * 100,
          source: i === 1 || i === 35 ? ('STORYBOARD' as const) : ('FLOW_BRIDGE' as const),
          severity: 'info' as const,
          category: i === 20 ? 'FLOW_SCREENSHOT' : i === 1 ? 'CAST_STAGE1_START' : i === 35 ? 'CAST_STAGE2_TURNAROUND_DONE' : 'LOG_LOG',
          title:
            i === 1
              ? 'Stage 1 front casting start'
              : i === 35
                ? 'Stage 2 turnaround done'
                : `[FlowCandidate:DOM] reason=ACCEPTED, sharpness=6.50, step=${i}`,
          traceId,
          ...(i === 20
            ? {
                payload: {
                  milestone: 'CANDIDATE_EVALUATED',
                  elapsedMs: 1900,
                  filePath: path.join(tmpRoot, traceId, '001_00-00-01_CANDIDATE_EVALUATED.jpg'),
                },
              }
            : {}),
        });
      }

      const { traceDir, markdownPath, jsonPath } = writeFlightReportFiles(traceId, events, tmpRoot, 10);
      expect(fs.existsSync(markdownPath)).toBe(true);
      expect(fs.existsSync(jsonPath)).toBe(true);

      const md = fs.readFileSync(markdownPath, 'utf8');
      expect(md).toContain('seq 1 -> 35');
      expect(md).toContain('Stage 1 front casting start');
      expect(md).toContain('Stage 2 turnaround done');
      expect(md).toContain('001_00-00-01_CANDIDATE_EVALUATED.jpg');
      expect(md).toContain('sharpness=6.50');

      const parsedJson = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
      expect(parsedJson.eventCount).toBe(35);
      expect(parsedJson.screenshots).toHaveLength(1);

      // Verify pruning keeps max 10 folders when creating a new trace folder
      pruneOldFlightRecorderDirs(tmpRoot, 10);
      const remaining = fs.readdirSync(tmpRoot).filter((n) => fs.statSync(path.join(tmpRoot, n)).isDirectory());
      expect(remaining).toHaveLength(10);
      expect(remaining).toContain(path.basename(traceDir));
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('sanitizes mutating payloads with 1500-char cap, excludes polling noise, classifies WATCH_INGEST, and detects silent anomalies', () => {
    const summarized = sanitizeRequestPayloadSummary({
      name: 'Factory Hall',
      userApiKey: 'AIzaSecretValue',
      longText: 'X'.repeat(2000),
    }) as Record<string, unknown>;
    expect(summarized._truncated).toBe(true);
    expect(typeof summarized.preview).toBe('string');
    expect(String(summarized.preview)).toContain('[REDACTED]');
    expect(String(summarized.preview).length).toBeLessThanOrEqual(1503);

    const events = [
      {
        id: 'ev-poll',
        seq: 1,
        timestamp: '2026-12-04T04:02:00.000Z',
        epochMs: 1796356920000,
        source: 'BE_HTTP' as const,
        severity: 'info' as const,
        category: 'HTTP_RESPONSE',
        title: 'GET /api/v1/ingest/status -> 200 (+2ms)',
        method: 'GET',
        path: '/api/v1/ingest/status',
        statusCode: 200,
        traceId: 'tr-anomaly-check',
      },
      {
        id: 'ev-arm',
        seq: 2,
        timestamp: '2026-12-04T04:02:30.544Z',
        epochMs: 1796356950544,
        source: 'BE_HTTP' as const,
        severity: 'info' as const,
        category: 'HTTP_RESPONSE',
        title: 'POST /api/v1/ingest/config -> 200 (+10ms)',
        method: 'POST',
        path: '/api/v1/ingest/config',
        statusCode: 200,
        traceId: 'tr-anomaly-check',
        payload: {
          requestBody: {
            enabled: true,
            activeTarget: {
              projectId: 'p1',
              targetType: 'LOCATION',
              targetLabel: 'https://gemini.google.com/u/1/app/4ebf8cd9683c3237',
            },
          },
        },
      },
      {
        id: 'ev-watch-warn',
        seq: 3,
        timestamp: '2026-12-04T04:03:38.132Z',
        epochMs: 1796357018132,
        source: 'WATCH_INGEST' as const,
        severity: 'warn' as const,
        category: 'LOG_WARN',
        title: '[WatchIngestService] WATCH_INGEST_UNBOUND: targetId missing; saved to Media Bin only',
        traceId: 'tr-anomaly-check',
      },
      {
        id: 'ev-gen-empty',
        seq: 4,
        timestamp: '2026-12-04T04:04:00.000Z',
        epochMs: 1796357040000,
        source: 'BE_HTTP' as const,
        severity: 'info' as const,
        category: 'HTTP_RESPONSE',
        title: 'POST /api/v1/projects/p1/vault/characters/front-candidates -> 201 (+80ms)',
        method: 'POST',
        path: '/api/v1/projects/p1/vault/characters/front-candidates',
        statusCode: 201,
        traceId: 'tr-anomaly-check',
        payload: {
          requestBody: { name: 'https://example.com/bad-name' },
          responseBody: { candidates: [] },
        },
      },
    ];

    const anomalies = detectSilentAnomalies(events);
    expect(anomalies.some((a) => a.includes('WATCH_INGEST_UNBOUND'))).toBe(true);
    expect(anomalies.some((a) => a.includes('RAW_URL_IN_NAME_OR_LABEL'))).toBe(true);
    expect(anomalies.some((a) => a.includes('EMPTY_GENERATION_RESPONSE'))).toBe(true);

    const md = buildFlightReportMarkdown('tr-anomaly-check', events, 'logs/flight-recorder/tr-anomaly-check/');
    expect(md).not.toContain('/api/v1/ingest/status');
    expect(md).toContain('POST /api/v1/ingest/config');
    expect(md).toContain('requestBody:');
    expect(md).toContain('## Silent Anomaly Detector');
  });

  it('flags PROMPT_GENDER_CONFLICT when character POST gender conflicts with submitted fullPrompt', () => {
    const events = [
      {
        id: 'ev-flow-submit',
        seq: 1,
        timestamp: '2026-12-04T06:00:01.000Z',
        epochMs: 1796364001000,
        source: 'FLOW_BRIDGE' as const,
        severity: 'info' as const,
        category: 'FLOW_LOG',
        title: 'Flow Take 1 submitting via Enter (url=https://labs.google/fx/tools/flow, prePollSetupMs=500, promptChars=98, fullPrompt="Layla, female screen presence, studio portrait")',
        traceId: 'tr-gender-conflict',
      },
      {
        id: 'ev-char-post',
        seq: 2,
        timestamp: '2026-12-04T06:00:05.000Z',
        epochMs: 1796364005000,
        source: 'BE_HTTP' as const,
        severity: 'info' as const,
        category: 'HTTP_RESPONSE',
        title: 'POST /api/v1/projects/p1/vault/characters/front-candidates -> 201 (+4000ms)',
        method: 'POST',
        path: '/api/v1/projects/p1/vault/characters/front-candidates',
        statusCode: 201,
        traceId: 'tr-gender-conflict',
        payload: {
          requestBody: {
            name: 'Omar',
            gender: 'Male',
          },
          responseBody: { candidates: [{ url: 'https://cdn.example.com/1.webp' }] },
        },
      },
    ];

    const anomalies = detectSilentAnomalies(events);
    expect(anomalies.some((a) => a.includes('PROMPT_GENDER_CONFLICT'))).toBe(true);

    const md = buildFlightReportMarkdown('tr-gender-conflict', events, 'logs/flight-recorder/tr-gender-conflict/');
    expect(md).toContain('PROMPT_GENDER_CONFLICT');
    expect(md).toContain('fullPrompt=');
  });

  it('flags TIER4_PLACEHOLDER_FALLBACK when AI_IMAGE_DONE or HTTP response returns FFMPEG_SYNTH / NODE_PNG_SYNTH', () => {
    const events = [
      {
        id: 'ev-ai-tier4',
        seq: 1,
        timestamp: '2026-12-04T15:10:00.000Z',
        epochMs: 1796389800000,
        source: 'AI_ENGINE' as const,
        severity: 'info' as const,
        category: 'AI_IMAGE_DONE',
        title: 'AiRegistryService.executeImageGeneration() completed (+40000ms)',
        traceId: 'tr-tier4-be',
        payload: {
          phase: 'done',
          result: {
            providerUsed: 'FFMPEG_SYNTH',
            modelUsed: '1280x720-cinema-png',
            isFallback: true,
            metadata: {
              provider: 'FFMPEG_SYNTH',
              model: '1280x720-cinema-png',
              attemptsSummary: ['GEMINI/gemini-2.5-flash-image -> 429: quota'],
            },
          },
        },
      },
      {
        id: 'ev-http-tier4',
        seq: 2,
        timestamp: '2026-12-04T15:10:02.000Z',
        epochMs: 1796389802000,
        source: 'BE_HTTP' as const,
        severity: 'info' as const,
        category: 'HTTP_RESPONSE',
        title: 'POST /api/v1/projects/p1/vault/characters/front-candidates -> 201 (+40050ms)',
        method: 'POST',
        path: '/api/v1/projects/p1/vault/characters/front-candidates',
        statusCode: 201,
        traceId: 'tr-tier4-be',
        payload: {
          requestBody: { name: 'Aya' },
          responseBody: {
            candidates: [{ providerUsed: 'NODE_PNG_SYNTH', modelUsed: '1280x720-cinema-png' }],
          },
        },
      },
    ];

    const anomalies = detectSilentAnomalies(events);
    expect(anomalies.filter((a) => a.includes('TIER4_PLACEHOLDER_FALLBACK')).length).toBeGreaterThanOrEqual(1);
    const md = buildFlightReportMarkdown('tr-tier4-be', events, 'logs/flight-recorder/tr-tier4-be/');
    expect(md).toContain('TIER4_PLACEHOLDER_FALLBACK');
    expect(md).toContain('GEMINI/gemini-2.5-flash-image -> 429');
  });
});
