import { ConsoleLogger, INestApplication } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { initBackendDevTelemetry } from './bootstrap';
import { devTelemetryBus } from './event-bus';
import { pruneOldFlightRecorderDirs, writeFlightReportFiles } from './flight-report';
import { sanitizeTelemetryValue } from './sanitize';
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
          fakeRes.json(out);
          finishCb?.();
          resolve();
        });
      });

      expect(capturedJsonOut).toEqual({ frontUrl: 'f.png', sideUrl: 's.png', backUrl: 'b.png' });

      const events = devTelemetryBus.getEvents();
      const correlated = events.filter((e) => e.traceId === 'tr-e2e-999');
      expect(correlated.some((e) => e.source === 'STORYBOARD' && e.category === 'CAST_STAGE2_TURNAROUND_START')).toBe(true);
      expect(correlated.some((e) => e.source === 'FLOW_BRIDGE' && e.category === 'FLOW_GENERATE_DONE')).toBe(true);
      expect(correlated.some((e) => e.source === 'FLOW_BRIDGE' && e.severity === 'warn' && e.title.includes('Synthetic bridge warning'))).toBe(true);
      expect(correlated.some((e) => e.source === 'BE_HTTP' && e.statusCode === 201)).toBe(true);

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
});
