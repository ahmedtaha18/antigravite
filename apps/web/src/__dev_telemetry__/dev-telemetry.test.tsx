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
});
