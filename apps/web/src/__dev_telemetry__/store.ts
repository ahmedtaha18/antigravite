import { sanitizeClientValue } from './sanitize';
import { FlightEvent, FlightSeverity, FrontendEventSource, TelemetryStoreState } from './types';

export interface NewFlightEventInput {
  id?: string;
  timestamp?: string;
  epochMs?: number;
  source: FrontendEventSource;
  severity?: FlightSeverity;
  category: string;
  title: string;
  traceId?: string;
  durationMs?: number;
  method?: string;
  path?: string;
  statusCode?: number;
  context?: string;
  payload?: unknown;
}

const MAX_EVENTS = 2000;

interface BackendSnapshotLike {
  events?: Array<FlightEvent & { seq?: number }>;
  flightRecorder?: {
    rootDir?: string;
    traces?: Array<{
      traceId?: string;
      traceDir?: string;
      relativeDir?: string;
      hasReport?: boolean;
    }>;
  };
}

function getFullEventTitle(evt: FlightEvent): string {
  if (evt.payload && typeof evt.payload === 'object') {
    const rec = evt.payload as Record<string, unknown>;
    if (typeof rec.message === 'string' && rec.message.trim().length > 0) {
      return rec.message.trim();
    }
  }
  return evt.title;
}

export function getTelemetryApiBaseUrl(): string {
  const envUrl = import.meta.env.VITE_API_URL as string | undefined;
  return (envUrl && envUrl.trim()) || 'http://localhost:4000/api/v1';
}

class DevTelemetryStoreImpl {
  private events: FlightEvent[] = [];
  private seenIds = new Set<string>();
  private recording = true;
  private sseConnected = false;
  private totalCaptured = 0;
  private errorCount = 0;
  private warningCount = 0;
  private flowEventCount = 0;
  private lastFlowTitle: string | null = null;
  private seq = 0;
  private listeners = new Set<() => void>();
  private cachedSnapshot: TelemetryStoreState | null = null;

  private rebuildSnapshot(): void {
    this.cachedSnapshot = {
      events: this.events,
      recording: this.recording,
      sseConnected: this.sseConnected,
      totalCaptured: this.totalCaptured,
      errorCount: this.errorCount,
      warningCount: this.warningCount,
      flowEventCount: this.flowEventCount,
      lastFlowTitle: this.lastFlowTitle,
    };
  }

  private notify(): void {
    this.rebuildSnapshot();
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // Ignore UI subscriber errors
      }
    }
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): TelemetryStoreState => {
    if (!this.cachedSnapshot) {
      this.rebuildSnapshot();
    }
    return this.cachedSnapshot as TelemetryStoreState;
  };

  push(input: NewFlightEventInput): void {
    if (!this.recording) return;
    const now = input.epochMs ?? Date.now();
    this.seq += 1;
    const evtId = input.id || `fe-${now}-${this.seq}`;
    if (this.seenIds.has(evtId)) return;

    const severity: FlightSeverity = input.severity ?? 'info';
    const evt: FlightEvent = {
      id: evtId,
      timestamp: input.timestamp || new Date(now).toISOString(),
      epochMs: now,
      source: input.source,
      severity,
      category: input.category,
      title: input.title,
      ...(input.traceId ? { traceId: input.traceId } : {}),
      ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
      ...(input.method ? { method: input.method } : {}),
      ...(input.path ? { path: input.path } : {}),
      ...(input.statusCode !== undefined ? { statusCode: input.statusCode } : {}),
      ...(input.context ? { context: input.context } : {}),
      ...(input.payload !== undefined ? { payload: sanitizeClientValue(input.payload) } : {}),
    };

    this.seenIds.add(evtId);
    this.totalCaptured += 1;
    if (severity === 'error') this.errorCount += 1;
    if (severity === 'warn') this.warningCount += 1;
    if (
      evt.source === 'FLOW_BRIDGE' ||
      evt.source === 'STORYBOARD' ||
      evt.source === 'AI_ENGINE'
    ) {
      this.flowEventCount += 1;
      this.lastFlowTitle = evt.title;
    }

    const next = [...this.events, evt];
    if (next.length > MAX_EVENTS) {
      const removed = next.splice(0, next.length - MAX_EVENTS);
      for (const item of removed) {
        this.seenIds.delete(item.id);
      }
    }
    this.events = next;
    this.notify();
  }

  setSseConnected(connected: boolean): void {
    if (this.sseConnected === connected) return;
    this.sseConnected = connected;
    this.notify();
  }

  toggleRecording(): void {
    this.recording = !this.recording;
    this.notify();
  }

  clearLocal(): void {
    this.events = [];
    this.seenIds.clear();
    this.errorCount = 0;
    this.warningCount = 0;
    this.flowEventCount = 0;
    this.lastFlowTitle = null;
    this.notify();
  }

  async clearAll(): Promise<void> {
    this.clearLocal();
    try {
      await fetch(`${getTelemetryApiBaseUrl()}/__dev_telemetry__/clear`, {
        method: 'POST',
      });
    } catch {
      // Backend may be offline in isolated dev sessions
    }
  }

  async fetchBackendSnapshot(): Promise<unknown | null> {
    try {
      const res = await fetch(`${getTelemetryApiBaseUrl()}/__dev_telemetry__/snapshot`);
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  async buildDiagnosticReport(): Promise<{ jsonBundle: unknown; markdownSummary: string }> {
    const backendSnapshot = (await this.fetchBackendSnapshot()) as BackendSnapshotLike | null;
    const state = this.getSnapshot();

    const mergedById = new Map<string, FlightEvent & { seq?: number }>();
    for (const evt of state.events) {
      mergedById.set(evt.id, evt);
    }
    if (backendSnapshot && Array.isArray(backendSnapshot.events)) {
      for (const evt of backendSnapshot.events) {
        if (evt && evt.id) {
          mergedById.set(evt.id, evt);
        }
      }
    }
    const mergedEvents = Array.from(mergedById.values()).sort((a, b) => {
      if (a.epochMs !== b.epochMs) return a.epochMs - b.epochMs;
      return (a.seq ?? 0) - (b.seq ?? 0);
    });

    const errorsAndWarnings = mergedEvents.filter((e) => e.severity !== 'info');
    const flowTimeline = mergedEvents.filter(
      (e) =>
        e.source === 'FLOW_BRIDGE' ||
        e.source === 'STORYBOARD' ||
        e.source === 'AI_ENGINE' ||
        e.source === 'STORAGE' ||
        (e.source === 'BE_HTTP' &&
          typeof e.path === 'string' &&
          /\/vault\/characters|\/storyboard|\/pipeline/.test(e.path)),
    );
    const screenshots = mergedEvents.filter((e) => e.category === 'FLOW_SCREENSHOT');

    const traceDirs = new Set<string>();
    for (const s of screenshots) {
      const p = (s.payload || {}) as Record<string, unknown>;
      if (typeof p.traceDir === 'string' && p.traceDir) {
        traceDirs.add(p.traceDir);
      } else if (s.traceId) {
        traceDirs.add(`logs/flight-recorder/${s.traceId}/`);
      }
    }
    if (backendSnapshot?.flightRecorder?.traces) {
      for (const t of backendSnapshot.flightRecorder.traces) {
        if (t?.relativeDir) traceDirs.add(t.relativeDir);
        else if (t?.traceDir) traceDirs.add(t.traceDir);
      }
    }
    const flowTraceIds = Array.from(
      new Set(flowTimeline.map((e) => e.traceId).filter((t): t is string => Boolean(t))),
    );
    for (const tid of flowTraceIds) {
      if (!Array.from(traceDirs).some((d) => d.includes(tid))) {
        traceDirs.add(`logs/flight-recorder/${tid}/`);
      }
    }
    const flightDirSummary =
      traceDirs.size > 0
        ? Array.from(traceDirs)
            .map((d) => `\`${d}\``)
            .join(', ')
        : backendSnapshot?.flightRecorder?.rootDir
          ? `\`${backendSnapshot.flightRecorder.rootDir}\``
          : '`logs/flight-recorder/<traceId>/`';

    const jsonBundle = {
      generatedAt: new Date().toISOString(),
      client: {
        url: typeof window !== 'undefined' ? window.location.href : '',
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
        sseConnected: state.sseConnected,
        totalCaptured: state.totalCaptured,
        errorCount: state.errorCount,
        warningCount: state.warningCount,
      },
      flightRecorderDirs: Array.from(traceDirs),
      backendSnapshot,
      frontendAndMergedEvents: mergedEvents,
    };

    const mdLines: string[] = [
      `# CineCraft Studio — Dev Flight Recorder Report`,
      `- **Generated:** ${jsonBundle.generatedAt}`,
      `- **Route:** \`${jsonBundle.client.url}\``,
      `- **Visual Screenshots & Full Report Dir(s):** ${flightDirSummary}`,
      `- **Events Buffered (Merged FE + BE):** ${mergedEvents.length} (FE Total: ${state.totalCaptured} | Errors: ${errorsAndWarnings.filter((e) => e.severity === 'error').length} | Warnings: ${errorsAndWarnings.filter((e) => e.severity === 'warn').length})`,
      '',
      `## Visual Black-Box Screenshots (${screenshots.length})`,
      ...(screenshots.length > 0
        ? screenshots.map((s) => {
            const p = (s.payload || {}) as Record<string, unknown>;
            const milestone = String(p.milestone || 'SNAPSHOT');
            const filePath = String(p.filePath || p.relativePath || '');
            const elapsedMs = typeof p.elapsedMs === 'number' ? p.elapsedMs : s.durationMs ?? 0;
            return `- \`[${s.timestamp}]\` (+${elapsedMs}ms) **${milestone}** — \`${filePath}\`${s.traceId ? ` *(trace: ${s.traceId})*` : ''}`;
          })
        : [`- *(No screenshots in current buffer; inspect ${flightDirSummary})*`]),
      '',
      `## All Errors & Warnings (${errorsAndWarnings.length})`,
      ...errorsAndWarnings.map(
        (e) =>
          `- \`[${e.timestamp}]\` **${e.source}** (${e.severity.toUpperCase()}): ${getFullEventTitle(e)}${e.traceId ? ` *(trace: ${e.traceId})*` : ''}`,
      ),
      '',
      `## Full Flow Bridge / Stage 1 & Stage 2 / Storyboard Timeline (${flowTimeline.length})`,
      ...flowTimeline.map(
        (e) =>
          `- \`[${e.timestamp}]\` **${e.source}/${e.category}**: ${getFullEventTitle(e)}${e.durationMs !== undefined ? ` (${e.durationMs}ms)` : ''}${e.traceId ? ` *(trace: ${e.traceId})*` : ''}`,
      ),
    ];

    return {
      jsonBundle,
      markdownSummary: mdLines.join('\n'),
    };
  }
}

export const devTelemetryStore = new DevTelemetryStoreImpl();
