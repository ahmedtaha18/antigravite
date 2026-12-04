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

const POLL_NOISE_RE = /\/flow-autopilot\/status\b|\/ingest\/status\b|\/__dev_telemetry__\//;
const MUTATING_METHOD_RE = /^(POST|PATCH|PUT|DELETE)$/i;
const RAW_HTTP_URL_RE = /^https?:\/\//i;

function isReadOnlyPollingNoise(evt: FlightEvent): boolean {
  if (evt.source !== 'BE_HTTP' && evt.source !== 'FE_NET') return false;
  const method = (evt.method || 'GET').toUpperCase();
  if (method !== 'GET') return false;
  if (typeof evt.statusCode === 'number' && evt.statusCode >= 400) return false;
  return POLL_NOISE_RE.test(`${evt.path || ''} ${evt.title || ''}`);
}

function isUniversalTimelineEvent(evt: FlightEvent): boolean {
  if (isReadOnlyPollingNoise(evt)) return false;
  if (evt.source === 'BE_HTTP' || evt.source === 'FE_NET') {
    return (
      MUTATING_METHOD_RE.test(evt.method || '') ||
      (typeof evt.statusCode === 'number' && evt.statusCode >= 400)
    );
  }
  return (
    evt.source === 'FLOW_BRIDGE' ||
    evt.source === 'STORYBOARD' ||
    evt.source === 'AI_ENGINE' ||
    evt.source === 'STORAGE' ||
    evt.source === 'WATCH_INGEST' ||
    evt.source === 'BE_LOG' ||
    evt.severity !== 'info'
  );
}

const TIER4_PROVIDERS = new Set(['FFMPEG_SYNTH', 'NODE_PNG_SYNTH']);
const TIER4_MODEL = '1280x720-cinema-png';

function isTier4EntryClient(obj: unknown): boolean {
  if (!obj || typeof obj !== 'object') return false;
  const r = obj as Record<string, unknown>;
  const meta =
    r.metadata && typeof r.metadata === 'object'
      ? (r.metadata as Record<string, unknown>)
      : null;
  const provider = String(r.providerUsed || r.provider || meta?.provider || '');
  const model = String(r.modelUsed || r.model || meta?.model || '');
  return TIER4_PROVIDERS.has(provider) || model === TIER4_MODEL;
}

function serializeCompactSnippetClient(value: unknown, maxLen: number): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === 'object' && Object.keys(value as Record<string, unknown>).length === 0) {
    return null;
  }
  try {
    const raw = typeof value === 'string' ? value.trim() : JSON.stringify(value);
    if (!raw) return null;
    return raw.length > maxLen ? `${raw.slice(0, maxLen)}...` : raw;
  } catch {
    return null;
  }
}

function formatMutatingBodyInline(evt: FlightEvent): string {
  if (!evt.payload || typeof evt.payload !== 'object') return '';
  const payload = evt.payload as Record<string, unknown>;

  if (evt.source === 'AI_ENGINE' && evt.category === 'AI_IMAGE_DONE') {
    const res = payload.result;
    if (!res || typeof res !== 'object') return '';
    const r = res as Record<string, unknown>;
    const meta =
      r.metadata && typeof r.metadata === 'object'
        ? (r.metadata as Record<string, unknown>)
        : null;
    const summaryObj: Record<string, unknown> = {
      providerUsed: r.providerUsed,
      modelUsed: r.modelUsed,
      isFallback: r.isFallback,
    };
    if (Array.isArray(meta?.attemptsSummary) && meta.attemptsSummary.length > 0) {
      summaryObj.attemptsSummary = meta.attemptsSummary;
    }
    const resSnippet = serializeCompactSnippetClient(summaryObj, 500);
    return resSnippet ? ` | result: \`${resSnippet}\`` : '';
  }

  if (evt.source !== 'BE_HTTP' && evt.source !== 'FE_NET') {
    return '';
  }
  const isMutating = MUTATING_METHOD_RE.test(evt.method || '');
  const isError = typeof evt.statusCode === 'number' && evt.statusCode >= 400;
  if (!isMutating && !isError) return '';

  const parts: string[] = [];
  if (isMutating) {
    const reqSnippet = serializeCompactSnippetClient(payload.requestBody, 600);
    if (reqSnippet) parts.push(`requestBody: \`${reqSnippet}\``);
  }
  const resSnippet = serializeCompactSnippetClient(payload.responseBody, 400);
  if (resSnippet) parts.push(`responseBody: \`${resSnippet}\``);

  return parts.length > 0 ? ` | ${parts.join(' | ')}` : '';
}

function detectSilentAnomaliesClient(events: FlightEvent[]): string[] {
  const anomalies: string[] = [];
  const seen = new Set<string>();
  const addAnomaly = (code: string, detail: string) => {
    const line = `**${code}**: ${detail}`;
    if (!seen.has(line)) {
      seen.add(line);
      anomalies.push(line);
    }
  };

  let armedMissingIdSeen = false;
  let boundEventSeen = false;
  const charGenderByTrace = new Map<string, 'male' | 'female'>();
  let latestCharGender: 'male' | 'female' | null = null;
  const submittedPrompts: Array<{ event: FlightEvent; prompt: string }> = [];

  for (const e of events) {
    const msg = getFullEventTitle(e);
    const fullPromptMatch = msg.match(/\bfullPrompt=("(?:[^"\\]|\\.)*")/);
    if (fullPromptMatch) {
      try {
        const parsed = JSON.parse(fullPromptMatch[1]);
        if (typeof parsed === 'string' && parsed.trim()) {
          submittedPrompts.push({ event: e, prompt: parsed });
        }
      } catch {
        // ignore malformed quoted fullPrompt
      }
    }
    if (e.payload && typeof e.payload === 'object') {
      const pRec = e.payload as Record<string, unknown>;
      if (typeof pRec.fullPrompt === 'string' && pRec.fullPrompt.trim()) {
        submittedPrompts.push({ event: e, prompt: pRec.fullPrompt });
      }
    }

    if (msg.includes('WATCH_INGEST_UNBOUND')) {
      addAnomaly('WATCH_INGEST_UNBOUND', `${msg}${e.traceId ? ` (trace: ${e.traceId})` : ''}`);
    }
    if (/WATCH_INGEST_BOUND_/i.test(msg)) {
      boundEventSeen = true;
    }

    if ((e.source === 'BE_HTTP' || e.source === 'FE_NET') && MUTATING_METHOD_RE.test(e.method || '')) {
      const payloadRec = (e.payload && typeof e.payload === 'object' ? e.payload : {}) as Record<string, unknown>;
      const reqBody =
        payloadRec.requestBody && typeof payloadRec.requestBody === 'object'
          ? (payloadRec.requestBody as Record<string, unknown>)
          : null;
      const resBody =
        payloadRec.responseBody && typeof payloadRec.responseBody === 'object'
          ? (payloadRec.responseBody as Record<string, unknown>)
          : null;

      if (reqBody) {
        if (
          e.method === 'POST' &&
          /characters/i.test(e.path || '') &&
          typeof reqBody.gender === 'string'
        ) {
          const g = reqBody.gender.trim().toLowerCase();
          if (g === 'male' || g === 'female') {
            latestCharGender = g;
            if (e.traceId) charGenderByTrace.set(e.traceId, g);
          }
        }
        const activeTarget =
          reqBody.activeTarget && typeof reqBody.activeTarget === 'object'
            ? (reqBody.activeTarget as Record<string, unknown>)
            : null;
        if (typeof reqBody.name === 'string' && RAW_HTTP_URL_RE.test(reqBody.name.trim())) {
          addAnomaly(
            'RAW_URL_IN_NAME_OR_LABEL',
            `${e.method} ${e.path || ''} received raw URL in name: "${reqBody.name.trim().slice(0, 120)}"`,
          );
        }
        const candidateLabel =
          typeof reqBody.targetLabel === 'string'
            ? reqBody.targetLabel
            : typeof activeTarget?.targetLabel === 'string'
              ? activeTarget.targetLabel
              : '';
        if (candidateLabel && RAW_HTTP_URL_RE.test(candidateLabel.trim())) {
          addAnomaly(
            'RAW_URL_IN_NAME_OR_LABEL',
            `${e.method} ${e.path || ''} received raw URL in targetLabel: "${candidateLabel.trim().slice(0, 120)}"`,
          );
        }
        if (
          (e.path || '').includes('/ingest/config') &&
          activeTarget &&
          typeof activeTarget.targetType === 'string' &&
          activeTarget.targetType !== 'MEDIA_BIN' &&
          !activeTarget.targetId
        ) {
          armedMissingIdSeen = true;
          addAnomaly(
            'WATCH_INGEST_UNBOUND',
            `Armed ${activeTarget.targetType} without targetId via ${e.path || '/ingest/config'}`,
          );
        }
      }

      if (
        resBody &&
        typeof e.statusCode === 'number' &&
        e.statusCode >= 200 &&
        e.statusCode < 300 &&
        /front-candidates|turnaround|generate-image|generate|candidates|run-autonomous/i.test(e.path || '')
      ) {
        const arrField = ['candidates', 'images', 'urls', 'items'].find((k) => Array.isArray(resBody[k]));
        if (arrField && (resBody[arrField] as unknown[]).length === 0) {
          addAnomaly(
            'EMPTY_GENERATION_RESPONSE',
            `${e.method} ${e.path || ''} returned HTTP ${e.statusCode} with ${arrField}: [] (0 items)`,
          );
        }
      }

      if (resBody) {
        const hasTier4Body =
          isTier4EntryClient(resBody) ||
          isTier4EntryClient(resBody.telemetry) ||
          (Array.isArray(resBody.candidates) && resBody.candidates.some((c) => isTier4EntryClient(c)));
        if (hasTier4Body) {
          addAnomaly(
            'TIER4_PLACEHOLDER_FALLBACK',
            `${e.method} ${e.path || ''} returned synthetic Tier 4 placeholder asset (FFMPEG_SYNTH / NODE_PNG_SYNTH)${e.traceId ? ` (trace: ${e.traceId})` : ''}`,
          );
        }
      }
    }

    if (e.category === 'AI_IMAGE_DONE' && e.payload && typeof e.payload === 'object') {
      const resObj = (e.payload as Record<string, unknown>).result;
      if (isTier4EntryClient(resObj)) {
        const resRec = resObj as Record<string, unknown>;
        const meta =
          resRec.metadata && typeof resRec.metadata === 'object'
            ? (resRec.metadata as Record<string, unknown>)
            : null;
        const summary =
          Array.isArray(meta?.attemptsSummary) && meta.attemptsSummary.length > 0
            ? ` [${meta.attemptsSummary.slice(0, 3).join(' | ')}]`
            : '';
        addAnomaly(
          'TIER4_PLACEHOLDER_FALLBACK',
          `AiRegistryService fell back to ${String(resRec.providerUsed || TIER4_MODEL)}${e.traceId ? ` (trace: ${e.traceId})` : ''}${summary}`,
        );
      }
    }

    if (e.category === 'FLOW_GENERATE_DONE' && e.payload && typeof e.payload === 'object') {
      const resObj = (e.payload as Record<string, unknown>).result as Record<string, unknown> | undefined;
      if (resObj && resObj.output === null) {
        addAnomaly(
          'EMPTY_GENERATION_RESPONSE',
          `FlowAutopilotService.generateImages() returned output: null${e.traceId ? ` (trace: ${e.traceId})` : ''}`,
        );
      }
    }

    if (e.category === 'S3_UPLOAD_DONE' && e.payload && typeof e.payload === 'object') {
      const resultObj = (e.payload as Record<string, unknown>).result as Record<string, unknown> | undefined;
      if (
        typeof resultObj?.s3Key === 'string' &&
        resultObj.s3Key.startsWith('watch-ingest/') &&
        armedMissingIdSeen &&
        !boundEventSeen
      ) {
        addAnomaly(
          'WATCH_INGEST_UNBOUND',
          `Watch-ingest uploaded ${resultObj.s3Key} to S3 without entity targetId binding`,
        );
      }
    }
  }

  for (const { event: ev, prompt } of submittedPrompts) {
    const gender = (ev.traceId && charGenderByTrace.get(ev.traceId)) || latestCharGender;
    if (gender === 'male' && /\bfemale\b/i.test(prompt)) {
      addAnomaly(
        'PROMPT_GENDER_CONFLICT',
        `Character POST specified gender="Male" while submitted fullPrompt contains "female"${ev.traceId ? ` (trace: ${ev.traceId})` : ''}`,
      );
    } else if (gender === 'female' && /\bmale\b/i.test(prompt)) {
      addAnomaly(
        'PROMPT_GENDER_CONFLICT',
        `Character POST specified gender="Female" while submitted fullPrompt contains "male"${ev.traceId ? ` (trace: ${ev.traceId})` : ''}`,
      );
    }
  }

  return anomalies;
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
      evt.source === 'AI_ENGINE' ||
      evt.source === 'STORAGE' ||
      evt.source === 'WATCH_INGEST'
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
    const mergedEvents = Array.from(mergedById.values())
      .filter((e) => !isReadOnlyPollingNoise(e))
      .sort((a, b) => {
        if (a.epochMs !== b.epochMs) return a.epochMs - b.epochMs;
        return (a.seq ?? 0) - (b.seq ?? 0);
      });

    const errorsAndWarnings = mergedEvents.filter((e) => e.severity !== 'info');
    const universalTimeline = mergedEvents.filter(isUniversalTimelineEvent);
    const silentAnomalies = detectSilentAnomaliesClient(mergedEvents);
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
      new Set(universalTimeline.map((e) => e.traceId).filter((t): t is string => Boolean(t))),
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
      silentAnomalies,
      flightRecorderDirs: Array.from(traceDirs),
      backendSnapshot,
      frontendAndMergedEvents: mergedEvents,
    };

    const mdLines: string[] = [
      `# CineCraft Studio — Dev Flight Recorder Report`,
      `- **Generated:** ${jsonBundle.generatedAt}`,
      `- **Route:** \`${jsonBundle.client.url}\``,
      `- **Visual Screenshots & Full Report Dir(s):** ${flightDirSummary}`,
      `- **Events Buffered (Merged FE + BE, Noise-Filtered):** ${mergedEvents.length} (FE Total: ${state.totalCaptured} | Errors: ${errorsAndWarnings.filter((e) => e.severity === 'error').length} | Warnings: ${errorsAndWarnings.filter((e) => e.severity === 'warn').length} | Silent Anomalies: ${silentAnomalies.length})`,
      '',
      `## Silent Anomaly Detector (${silentAnomalies.length})`,
      ...(silentAnomalies.length > 0
        ? silentAnomalies.map((a) => `- ${a}`)
        : ['- *(No silent anomalies detected)*']),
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
      `## Universal Un-Truncated Timeline (${universalTimeline.length})`,
      ...universalTimeline.map(
        (e) =>
          `- \`[${e.timestamp}]\` **${e.source}/${e.category}**: ${getFullEventTitle(e)}${e.durationMs !== undefined ? ` (${e.durationMs}ms)` : ''}${formatMutatingBodyInline(e)}${e.traceId ? ` *(trace: ${e.traceId})*` : ''}`,
      ),
    ];

    return {
      jsonBundle,
      markdownSummary: mdLines.join('\n'),
    };
  }
}

export const devTelemetryStore = new DevTelemetryStoreImpl();
