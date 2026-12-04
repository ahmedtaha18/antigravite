import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { probeCdpSnapshot } from './bridge-tap';
import { devTelemetryBus } from './event-bus';
import {
  listRecentFlightRecorderTraces,
  resolveFlightRecorderRootDir,
  writeFlightReportFiles,
} from './flight-report';
import { sanitizeRequestPayloadSummary } from './sanitize';
import { runWithDevTrace } from './trace-context';
import { BackendTelemetrySnapshot } from './types';

const NOISY_POLL_PATHS = ['/flow-autopilot/status', '/ingest/status'];

function setDevCorsHeaders(req: Request, res: Response): void {
  const origin = req.headers.origin || process.env.CORS_ORIGIN || 'http://localhost:5173';
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,x-dev-trace-id');
}

function tryParseJsonSnippet(raw: unknown): unknown {
  if (raw === undefined || raw === null) return undefined;
  if (Buffer.isBuffer(raw)) {
    const str = raw.toString('utf8', 0, Math.min(raw.length, 4096));
    try {
      return JSON.parse(str);
    } catch {
      return `<Buffer ${raw.length} bytes>`;
    }
  }
  if (typeof raw === 'string') {
    if (raw.length > 4096) return `${raw.slice(0, 4096)}...`;
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  }
  return raw;
}

export function installHttpAndSseMiddleware(
  app: INestApplication,
  getFlowStatus: () => unknown,
): () => void {
  const httpAdapter = app.getHttpAdapter();
  const expressApp = httpAdapter?.getInstance?.() as
    | {
        use?: (fn: (req: Request, res: Response, next: NextFunction) => void) => void;
      }
    | undefined;

  if (!expressApp || typeof expressApp.use !== 'function') {
    return () => {};
  }

  let active = true;

  expressApp.use((req: Request, res: Response, next: NextFunction) => {
    if (!active) {
      return next();
    }

    const reqUrl = req.originalUrl || req.url || '';

    // 1. Handle dev telemetry control & SSE endpoints directly on Express before Nest guards
    if (reqUrl.includes('/__dev_telemetry__/')) {
      setDevCorsHeaders(req, res);
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }

      if (reqUrl.endsWith('/__dev_telemetry__/stream')) {
        res.status(200);
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        if (typeof (res as unknown as { flushHeaders?: () => void }).flushHeaders === 'function') {
          (res as unknown as { flushHeaders: () => void }).flushHeaders();
        }

        // Send recent buffered tail so newly opened HUD immediately shows context
        const recent = devTelemetryBus.getEvents().slice(-120);
        for (const evt of recent) {
          res.write(`event: telemetry\ndata: ${JSON.stringify(evt)}\n\n`);
        }

        const unsubscribe = devTelemetryBus.subscribe((evt) => {
          if (!res.writableEnded) {
            res.write(`event: telemetry\ndata: ${JSON.stringify(evt)}\n\n`);
          }
        });

        const heartbeat = setInterval(() => {
          if (!res.writableEnded) {
            res.write(`: heartbeat ${Date.now()}\n\n`);
          }
        }, 15000);
        heartbeat.unref?.();

        req.on('close', () => {
          clearInterval(heartbeat);
          unsubscribe();
        });
        return;
      }

      if (reqUrl.endsWith('/__dev_telemetry__/snapshot')) {
        const mem = process.memoryUsage();
        void probeCdpSnapshot().then((cdp) => {
          if (res.writableEnded) return;
          const payload: BackendTelemetrySnapshot = {
            serverPid: process.pid,
            nodeVersion: process.version,
            startedAt: devTelemetryBus.getStartedAt(),
            uptimeSec: Math.round(process.uptime()),
            memoryMb: {
              rss: Math.round((mem.rss / 1024 / 1024) * 10) / 10,
              heapUsed: Math.round((mem.heapUsed / 1024 / 1024) * 10) / 10,
              heapTotal: Math.round((mem.heapTotal / 1024 / 1024) * 10) / 10,
            },
            totalCaptured: devTelemetryBus.getTotalCaptured(),
            bufferedCount: devTelemetryBus.getEvents().length,
            flowAutopilot: getFlowStatus(),
            cdp,
            flightRecorder: {
              rootDir: resolveFlightRecorderRootDir(),
              traces: listRecentFlightRecorderTraces(),
            },
            events: devTelemetryBus.getEvents(),
          };
          res.status(200).json(payload);
        });
        return;
      }

      if (reqUrl.endsWith('/__dev_telemetry__/clear') && req.method === 'POST') {
        devTelemetryBus.clear();
        devTelemetryBus.emit({
          source: 'BE_PROCESS',
          severity: 'info',
          category: 'TELEMETRY_CLEAR',
          title: 'Backend telemetry buffer cleared',
        });
        res.status(200).json({ cleared: true });
        return;
      }

      res.status(404).json({ error: 'Unknown telemetry route' });
      return;
    }

    // 2. Instrument core API requests with AsyncLocalStorage traceId & response preview capture
    const headerTrace = req.headers['x-dev-trace-id'];
    const traceId =
      typeof headerTrace === 'string' && headerTrace.trim()
        ? headerTrace.trim()
        : `tr-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`;

    const startedAt = Date.now();
    let capturedResponseBody: unknown = undefined;

    const origJson = res.json.bind(res) as (body?: unknown) => Response;
    const origSend = res.send.bind(res) as (body?: unknown) => Response;

    res.json = ((body?: unknown) => {
      capturedResponseBody = body;
      return origJson(body);
    }) as typeof res.json;

    res.send = ((body?: unknown) => {
      if (capturedResponseBody === undefined) {
        capturedResponseBody = tryParseJsonSnippet(body);
      }
      return origSend(body);
    }) as typeof res.send;

    res.on('finish', () => {
      if (!active) return;
      const durationMs = Date.now() - startedAt;
      const statusCode = res.statusCode;
      const methodUpper = (req.method || 'GET').toUpperCase();
      const isNoisyPoll =
        methodUpper === 'GET' && NOISY_POLL_PATHS.some((p) => reqUrl.includes(p)) && statusCode < 400;
      if (isNoisyPoll) return;

      const isMutatingApi =
        ['POST', 'PATCH', 'PUT', 'DELETE'].includes(methodUpper) && reqUrl.includes('/api/v1/');
      const sanitizedReqBody = isMutatingApi
        ? sanitizeRequestPayloadSummary(req.body, 1500)
        : req.body;

      const severity = statusCode >= 500 ? 'error' : statusCode >= 400 ? 'warn' : 'info';
      devTelemetryBus.emit({
        source: 'BE_HTTP',
        severity,
        category: 'HTTP_RESPONSE',
        title: `${req.method} ${reqUrl} -> ${statusCode} (+${durationMs}ms)`,
        traceId,
        durationMs,
        method: req.method,
        path: reqUrl,
        statusCode,
        payload: {
          query: req.query,
          requestBody: sanitizedReqBody,
          responseBody: capturedResponseBody,
        },
      });

      if (process.env.NODE_ENV !== 'test') {
        const allEvents = devTelemetryBus.getEvents();
        const hasTrackedTrace =
          isMutatingApi ||
          allEvents.some(
            (e) =>
              e.traceId === traceId &&
              (e.source === 'STORYBOARD' ||
                e.source === 'FLOW_BRIDGE' ||
                e.source === 'AI_ENGINE' ||
                e.source === 'WATCH_INGEST' ||
                e.category === 'FLOW_SCREENSHOT'),
          );
        if (hasTrackedTrace) {
          try {
            writeFlightReportFiles(traceId, allEvents);
          } catch {
            // Never allow report persistence errors to affect HTTP lifecycle
          }
        }
      }
    });

    runWithDevTrace(traceId, () => {
      next();
    });
  });

  return () => {
    active = false;
  };
}
