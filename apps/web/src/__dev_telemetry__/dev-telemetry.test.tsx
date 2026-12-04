import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { DevFlightRecorderHud } from './DevFlightRecorderHud';
import { installFrontendInterceptors } from './interceptors';
import { devTelemetryStore } from './store';

describe('Frontend Dev Flight Recorder (__dev_telemetry__)', () => {
  beforeEach(() => {
    devTelemetryStore.clearLocal();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('captures UI clicks, API fetches (with redaction), and console errors with clean teardown', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true, token: 'secret-jwt' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const origFetch = window.fetch;
    window.fetch = fetchMock as typeof window.fetch;

    const teardown = installFrontendInterceptors();
    try {
      const btn = document.createElement('button');
      btn.setAttribute('data-testid', 'test-cast-btn');
      btn.textContent = 'Cast Front Hero';
      document.body.appendChild(btn);
      btn.click();
      document.body.removeChild(btn);

      await window.fetch('http://localhost:4000/api/v1/projects/p1/vault/characters/front-candidates', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Hana', password: 'raw-password' }),
      });

      const errSpy = console.error;
      const origErrWrite = process?.stderr?.write;
      void origErrWrite;
      errSpy('[TestError] Simulated UI crash');

      const events = devTelemetryStore.getSnapshot().events;
      const uiEv = events.find((e) => e.source === 'UI' && e.category === 'UI_CLICK');
      expect(uiEv?.title).toContain('Cast Front Hero');

      const netEv = events.find((e) => e.source === 'FE_NET' && e.category === 'FETCH');
      expect(netEv?.statusCode).toBe(200);
      expect(netEv?.traceId).toMatch(/^tr-/);
      const netPayload = netEv?.payload as {
        requestBody?: Record<string, unknown>;
        responseBody?: Record<string, unknown>;
      };
      expect(netPayload.requestBody?.password).toBe('[REDACTED]');
      expect(netPayload.responseBody?.token).toBe('[REDACTED]');

      const consoleEv = events.find((e) => e.source === 'FE_CONSOLE' && e.severity === 'error');
      expect(consoleEv?.title).toContain('[TestError]');
    } finally {
      teardown();
      window.fetch = origFetch;
    }
  });

  it('renders minimized HUD pill and expands Flight Recorder Drawer with Flow Bridge tab', () => {
    devTelemetryStore.push({
      source: 'FLOW_BRIDGE',
      category: 'FLOW_GENERATE_DONE',
      title: 'FlowAutopilotService.generateImages() completed (+1240ms)',
      durationMs: 1240,
      payload: { flowProjectUrl: 'https://labs.google/fx/tools/flow/project/p1' },
    });

    render(<DevFlightRecorderHud />);
    const pill = screen.getByTestId('dev-flight-recorder-pill');
    expect(pill).toBeInTheDocument();
    expect(pill.textContent).toContain('REC');

    fireEvent.click(pill);
    const drawer = screen.getByTestId('dev-flight-recorder-drawer');
    expect(drawer).toBeInTheDocument();
    expect(drawer.textContent).toContain('FlowAutopilotService.generateImages() completed');
  });

  it('builds un-truncated Copy MD report preserving both Stage 1 and Stage 2 events (>25 steps) plus screenshot paths', async () => {
    const traceId = 'tr-full-stage1-stage2';
    devTelemetryStore.push({
      source: 'STORYBOARD',
      category: 'CAST_STAGE1_START',
      title: 'Stage 1: Front Candidates Started',
      traceId,
    });
    for (let i = 1; i <= 30; i++) {
      devTelemetryStore.push({
        source: 'FLOW_BRIDGE',
        category: 'FLOW_STEP',
        title: `[FlowCandidate:DOM] reason=PRE_EXISTING_URL, step=${i}, sharpness=n/a`,
        traceId,
      });
    }
    devTelemetryStore.push({
      source: 'FLOW_BRIDGE',
      category: 'FLOW_SCREENSHOT',
      title: '[FlowScreenshot] TAKE_DONE (+3100ms) -> 003_10-00-03_TAKE_DONE.jpg',
      traceId,
      durationMs: 3100,
      payload: {
        milestone: 'TAKE_DONE',
        elapsedMs: 3100,
        filePath: 'logs/flight-recorder/tr-full-stage1-stage2/003_10-00-03_TAKE_DONE.jpg',
        traceDir: 'logs/flight-recorder/tr-full-stage1-stage2/',
      },
    });
    devTelemetryStore.push({
      source: 'STORYBOARD',
      category: 'CAST_STAGE2_TURNAROUND_DONE',
      title: 'Stage 2: Turnaround Completed',
      traceId,
    });

    vi.spyOn(devTelemetryStore, 'fetchBackendSnapshot').mockResolvedValue(null);
    const { markdownSummary } = await devTelemetryStore.buildDiagnosticReport();

    expect(markdownSummary).toContain('Stage 1: Front Candidates Started');
    expect(markdownSummary).toContain('step=1');
    expect(markdownSummary).toContain('Stage 2: Turnaround Completed');
    expect(markdownSummary).toContain('logs/flight-recorder/tr-full-stage1-stage2/');
    expect(markdownSummary).toContain('003_10-00-03_TAKE_DONE.jpg');
  });

  it('includes mutating payloads and WATCH_INGEST logs, excludes status polling noise, and detects silent anomalies', async () => {
    const traceId = 'tr-universal-anomalies';
    devTelemetryStore.push({
      source: 'BE_HTTP',
      category: 'HTTP_RESPONSE',
      title: 'GET /api/v1/ingest/status -> 200 (+3ms)',
      method: 'GET',
      path: '/api/v1/ingest/status',
      statusCode: 200,
      traceId,
    });
    devTelemetryStore.push({
      source: 'BE_HTTP',
      category: 'HTTP_RESPONSE',
      title: 'POST /api/v1/ingest/config -> 200 (+10ms)',
      method: 'POST',
      path: '/api/v1/ingest/config',
      statusCode: 200,
      traceId,
      payload: {
        requestBody: {
          enabled: true,
          activeTarget: {
            projectId: 'p1',
            targetType: 'LOCATION',
            targetLabel: 'https://gemini.google.com/u/1/app/123',
          },
        },
      },
    });
    devTelemetryStore.push({
      source: 'WATCH_INGEST',
      severity: 'warn',
      category: 'LOG_WARN',
      title: '[WatchIngestService] WATCH_INGEST_UNBOUND: targetId missing; saved to Media Bin only',
      traceId,
    });
    devTelemetryStore.push({
      source: 'BE_HTTP',
      category: 'HTTP_RESPONSE',
      title: 'POST /api/v1/projects/p1/vault/characters/front-candidates -> 201 (+90ms)',
      method: 'POST',
      path: '/api/v1/projects/p1/vault/characters/front-candidates',
      statusCode: 201,
      traceId,
      payload: {
        requestBody: { name: 'Elena' },
        responseBody: { candidates: [] },
      },
    });

    vi.spyOn(devTelemetryStore, 'fetchBackendSnapshot').mockResolvedValue(null);
    const { markdownSummary, jsonBundle } = await devTelemetryStore.buildDiagnosticReport();
    const bundle = jsonBundle as { silentAnomalies: string[] };

    expect(markdownSummary).not.toContain('/api/v1/ingest/status');
    expect(markdownSummary).toContain('POST /api/v1/ingest/config -> 200');
    expect(markdownSummary).toContain('WATCH_INGEST_UNBOUND');
    expect(markdownSummary).toContain('RAW_URL_IN_NAME_OR_LABEL');
    expect(markdownSummary).toContain('EMPTY_GENERATION_RESPONSE');
    expect(markdownSummary).toContain('requestBody:');
    expect(bundle.silentAnomalies.length).toBeGreaterThanOrEqual(3);
  });

  it('flags PROMPT_GENDER_CONFLICT when character POST gender contradicts submitted fullPrompt', async () => {
    const traceId = 'tr-fe-gender-conflict';
    devTelemetryStore.push({
      source: 'FLOW_BRIDGE',
      category: 'FLOW_LOG',
      title:
        'Flow Take 1 submitting via Enter (url=https://labs.google/fx/tools/flow, prePollSetupMs=400, promptChars=74, fullPrompt="Portrait of Omar, female detective, dramatic lighting")',
      traceId,
    });
    devTelemetryStore.push({
      source: 'BE_HTTP',
      category: 'HTTP_RESPONSE',
      title: 'POST /api/v1/projects/p1/vault/characters/front-candidates -> 201 (+3200ms)',
      method: 'POST',
      path: '/api/v1/projects/p1/vault/characters/front-candidates',
      statusCode: 201,
      traceId,
      payload: {
        requestBody: {
          name: 'Omar',
          gender: 'Male',
        },
        responseBody: { candidates: [{ url: 'https://cdn.example.com/ok.webp' }] },
      },
    });

    vi.spyOn(devTelemetryStore, 'fetchBackendSnapshot').mockResolvedValue(null);
    const { markdownSummary, jsonBundle } = await devTelemetryStore.buildDiagnosticReport();
    const bundle = jsonBundle as { silentAnomalies: string[] };

    expect(markdownSummary).toContain('PROMPT_GENDER_CONFLICT');
    expect(bundle.silentAnomalies.some((a) => a.includes('PROMPT_GENDER_CONFLICT'))).toBe(true);
  });

  it('injects x-dev-trace-id on Request objects, captures capped non-JSON error text, and counts STORAGE/WATCH_INGEST in flowEventCount', async () => {
    const capturedHeaders: Array<string | null> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (input instanceof Request) {
        capturedHeaders.push(input.headers.get('x-dev-trace-id'));
      }
      return new Response('<html>Bad Gateway Bearer super_secret_tok123</html> ' + 'Z'.repeat(1400), {
        status: 502,
        headers: { 'content-type': 'text/html' },
      });
    });
    const origFetch = window.fetch;
    window.fetch = fetchMock as typeof window.fetch;

    const teardown = installFrontendInterceptors();
    try {
      const req = new Request('http://localhost:4000/api/v1/projects/p1/vault/locations/concept-candidates', {
        method: 'POST',
      });
      await window.fetch(req);

      expect(capturedHeaders[0]).toMatch(/^tr-/);
      const netEv = devTelemetryStore.getSnapshot().events.find((e) => e.source === 'FE_NET' && e.statusCode === 502);
      const resBody = String((netEv?.payload as { responseBody?: unknown })?.responseBody || '');
      expect(resBody).toContain('Bad Gateway');
      expect(resBody).toContain('Bearer [REDACTED]');
      expect(resBody).not.toContain('super_secret_tok123');
      expect(resBody.length).toBeLessThanOrEqual(1260);

      devTelemetryStore.push({ source: 'STORAGE', category: 'S3_UPLOAD_DONE', title: 'Uploaded to S3' });
      devTelemetryStore.push({ source: 'WATCH_INGEST', category: 'WATCH_INGEST_BOUND', title: 'Bound asset' });
      expect(devTelemetryStore.getSnapshot().flowEventCount).toBe(2);
    } finally {
      teardown();
      window.fetch = origFetch;
    }
  });

  it('includes responseBody and AI_IMAGE_DONE fallback details in Copy MD and flags TIER4_PLACEHOLDER_FALLBACK', async () => {
    const traceId = 'tr-hud-tier4';
    devTelemetryStore.push({
      source: 'AI_ENGINE',
      category: 'AI_IMAGE_DONE',
      title: 'AiRegistryService.executeImageGeneration() completed (+12000ms)',
      traceId,
      payload: {
        phase: 'done',
        result: {
          providerUsed: 'FFMPEG_SYNTH',
          modelUsed: '1280x720-cinema-png',
          isFallback: true,
          metadata: {
            provider: 'FFMPEG_SYNTH',
            model: '1280x720-cinema-png',
            attemptsSummary: ['GEMINI/imagen-3 -> 429: limit', 'POLLINATIONS_FREE/realism -> 503: busy'],
          },
        },
      },
    });
    devTelemetryStore.push({
      source: 'BE_HTTP',
      category: 'HTTP_RESPONSE',
      title: 'POST /api/v1/projects/p1/vault/characters/turnaround-from-hero -> 201 (+12100ms)',
      method: 'POST',
      path: '/api/v1/projects/p1/vault/characters/turnaround-from-hero',
      statusCode: 201,
      traceId,
      payload: {
        requestBody: { name: 'Aya' },
        responseBody: {
          provider: 'POLLINATIONS_FALLBACK',
          telemetry: { providerUsed: 'FFMPEG_SYNTH', modelUsed: '1280x720-cinema-png' },
        },
      },
    });

    vi.spyOn(devTelemetryStore, 'fetchBackendSnapshot').mockResolvedValue(null);
    const { markdownSummary, jsonBundle } = await devTelemetryStore.buildDiagnosticReport();
    const bundle = jsonBundle as { silentAnomalies: string[] };

    expect(bundle.silentAnomalies.some((a) => a.includes('TIER4_PLACEHOLDER_FALLBACK'))).toBe(true);
    expect(markdownSummary).toContain('TIER4_PLACEHOLDER_FALLBACK');
    expect(markdownSummary).toContain('responseBody:');
    expect(markdownSummary).toContain('"providerUsed":"FFMPEG_SYNTH"');
    expect(markdownSummary).toContain('GEMINI/imagen-3 -> 429');
  });
});
