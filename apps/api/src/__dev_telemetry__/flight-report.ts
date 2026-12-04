import * as fs from 'fs';
import * as path from 'path';
import { FlightRecorderEvent } from './types';

export const DEFAULT_MAX_FLIGHT_TRACES = 10;

export function resolveFlightRecorderRootDir(cwd = process.cwd()): string {
  return fs.existsSync(path.join(cwd, 'apps', 'api'))
    ? path.join(cwd, 'apps', 'api', 'logs', 'flight-recorder')
    : path.join(cwd, 'logs', 'flight-recorder');
}

export function sanitizeTraceId(raw?: string | null): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_.-]/g, '_');
  return cleaned || `tr-local-${Date.now().toString(36)}`;
}

export function pruneOldFlightRecorderDirs(
  rootDir: string,
  maxKeep = DEFAULT_MAX_FLIGHT_TRACES,
): string[] {
  const removed: string[] = [];
  if (!fs.existsSync(rootDir) || maxKeep < 1) return removed;
  try {
    const entries = fs
      .readdirSync(rootDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => {
        const fullPath = path.join(rootDir, d.name);
        let mtimeMs = 0;
        try {
          mtimeMs = fs.statSync(fullPath).mtimeMs;
        } catch {
          mtimeMs = 0;
        }
        return { name: d.name, fullPath, mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);

    for (const stale of entries.slice(maxKeep)) {
      try {
        fs.rmSync(stale.fullPath, { recursive: true, force: true });
        removed.push(stale.fullPath);
      } catch {
        // Ignore cleanup errors for locked directories
      }
    }
  } catch {
    // Ignore read errors
  }
  return removed;
}

export function ensureTraceFlightDir(
  rootDir: string,
  traceId?: string | null,
  maxKeep = DEFAULT_MAX_FLIGHT_TRACES,
): { traceId: string; traceDir: string; relativeDir: string } {
  const safeId = sanitizeTraceId(traceId);
  fs.mkdirSync(rootDir, { recursive: true });
  const traceDir = path.join(rootDir, safeId);
  const existed = fs.existsSync(traceDir);
  fs.mkdirSync(traceDir, { recursive: true });
  if (!existed) {
    pruneOldFlightRecorderDirs(rootDir, maxKeep);
  }
  return {
    traceId: safeId,
    traceDir,
    relativeDir: `logs/flight-recorder/${safeId}/`,
  };
}

export function formatFlightTimestampPart(date = new Date()): string {
  return date.toISOString().slice(11, 19).replace(/:/g, '-');
}

function getFullEventText(evt: FlightRecorderEvent): string {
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

export function isReadOnlyPollingNoise(evt: FlightRecorderEvent): boolean {
  if (evt.source !== 'BE_HTTP') return false;
  const method = (evt.method || 'GET').toUpperCase();
  if (method !== 'GET') return false;
  if (typeof evt.statusCode === 'number' && evt.statusCode >= 400) return false;
  const target = `${evt.path || ''} ${evt.title || ''}`;
  return POLL_NOISE_RE.test(target);
}

export function isUniversalTimelineEvent(evt: FlightRecorderEvent): boolean {
  if (isReadOnlyPollingNoise(evt)) return false;
  if (evt.source === 'BE_HTTP') {
    return MUTATING_METHOD_RE.test(evt.method || '') || (typeof evt.statusCode === 'number' && evt.statusCode >= 400);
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

function serializeCompactSnippet(value: unknown, maxLen: number): string | null {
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

function formatMutatingBodyInline(evt: FlightRecorderEvent): string {
  if (evt.source !== 'BE_HTTP') return '';
  const isMutating = MUTATING_METHOD_RE.test(evt.method || '');
  const isError = typeof evt.statusCode === 'number' && evt.statusCode >= 400;
  if (!isMutating && !isError) return '';
  if (!evt.payload || typeof evt.payload !== 'object') return '';

  const payload = evt.payload as Record<string, unknown>;
  const parts: string[] = [];
  if (isMutating) {
    const reqSnippet = serializeCompactSnippet(payload.requestBody, 600);
    if (reqSnippet) parts.push(`requestBody: \`${reqSnippet}\``);
  }
  const resSnippet = serializeCompactSnippet(payload.responseBody, 400);
  if (resSnippet) parts.push(`responseBody: \`${resSnippet}\``);

  return parts.length > 0 ? ` | ${parts.join(' | ')}` : '';
}

const TIER4_PROVIDERS = new Set(['FFMPEG_SYNTH', 'NODE_PNG_SYNTH']);
const TIER4_MODEL = '1280x720-cinema-png';

function isTier4Entry(obj: unknown): boolean {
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

export function detectSilentAnomalies(events: FlightRecorderEvent[]): string[] {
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
  const submittedPrompts: Array<{ event: FlightRecorderEvent; prompt: string }> = [];

  for (const e of events) {
    const msg = getFullEventText(e);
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

    if (e.source === 'BE_HTTP' && MUTATING_METHOD_RE.test(e.method || '')) {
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
        if (
          typeof reqBody.name === 'string' &&
          RAW_HTTP_URL_RE.test(reqBody.name.trim())
        ) {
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
        const arrField = ['candidates', 'images', 'urls', 'items'].find((k) =>
          Array.isArray(resBody[k]),
        );
        if (arrField && (resBody[arrField] as unknown[]).length === 0) {
          addAnomaly(
            'EMPTY_GENERATION_RESPONSE',
            `${e.method} ${e.path || ''} returned HTTP ${e.statusCode} with ${arrField}: [] (0 items)`,
          );
        }
      }

      if (resBody) {
        const hasTier4Body =
          isTier4Entry(resBody) ||
          isTier4Entry(resBody.telemetry) ||
          (Array.isArray(resBody.candidates) && resBody.candidates.some((c) => isTier4Entry(c)));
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
      if (isTier4Entry(resObj)) {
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

export function buildFlightReportMarkdown(
  traceId: string,
  traceEvents: FlightRecorderEvent[],
  traceDir: string,
): string {
  const ordered = [...traceEvents].filter((e) => !isReadOnlyPollingNoise(e)).sort((a, b) => a.seq - b.seq);
  const firstSeq = ordered[0]?.seq ?? 0;
  const lastSeq = ordered[ordered.length - 1]?.seq ?? 0;
  const startMs = ordered[0]?.epochMs ?? Date.now();
  const endMs = ordered[ordered.length - 1]?.epochMs ?? startMs;
  const errorsAndWarnings = ordered.filter((e) => e.severity !== 'info');
  const screenshots = ordered.filter((e) => e.category === 'FLOW_SCREENSHOT');
  const timelineEvents = ordered.filter(isUniversalTimelineEvent);
  const anomalies = detectSilentAnomalies(ordered);
  const candidateLogs = ordered.filter((e) => {
    const txt = getFullEventText(e);
    return txt.includes('[FlowCandidate:') || txt.includes('submitting via Enter') || txt.includes('WATCH_INGEST_');
  });

  const lines: string[] = [
    `# CineCraft Studio — Full Flight Recorder Report (${traceId})`,
    `- **Generated:** ${new Date().toISOString()}`,
    `- **Trace ID:** \`${traceId}\``,
    `- **Artifacts Directory:** \`${traceDir}\` (\`logs/flight-recorder/${sanitizeTraceId(traceId)}/\`)`,
    `- **Events Recorded:** ${ordered.length} (seq ${firstSeq} -> ${lastSeq}) | **Duration:** ${Math.max(0, endMs - startMs)}ms`,
    `- **Errors:** ${ordered.filter((e) => e.severity === 'error').length} | **Warnings:** ${ordered.filter((e) => e.severity === 'warn').length} | **Screenshots:** ${screenshots.length} | **Silent Anomalies:** ${anomalies.length}`,
    '',
    `## Silent Anomaly Detector (${anomalies.length})`,
    ...(anomalies.length > 0 ? anomalies.map((a) => `- ${a}`) : ['- *(No silent anomalies detected)*']),
    '',
    `## Visual Black-Box Screenshots (${screenshots.length})`,
  ];

  if (screenshots.length === 0) {
    lines.push('- *(No screenshots recorded for this trace)*');
  } else {
    for (const s of screenshots) {
      const p = (s.payload || {}) as Record<string, unknown>;
      const milestone = String(p.milestone || 'SNAPSHOT');
      const filePath = String(p.filePath || p.relativePath || '');
      const elapsedMs = typeof p.elapsedMs === 'number' ? p.elapsedMs : s.durationMs ?? 0;
      lines.push(
        `- \`[${s.timestamp}]\` (seq ${s.seq}, +${elapsedMs}ms) **${milestone}** — \`${filePath}\``,
      );
    }
  }

  lines.push('', `## Errors & Warnings (${errorsAndWarnings.length})`);
  if (errorsAndWarnings.length === 0) {
    lines.push('- *(None)*');
  } else {
    for (const e of errorsAndWarnings) {
      lines.push(
        `- \`[${e.timestamp}]\` (seq ${e.seq}) **${e.source}/${e.category}** (${e.severity.toUpperCase()}): ${getFullEventText(e)}`,
      );
    }
  }

  lines.push('', `## Flow Submission, Candidate & Watch-Ingest Events (${candidateLogs.length})`);
  if (candidateLogs.length === 0) {
    lines.push('- *(None)*');
  } else {
    for (const e of candidateLogs) {
      lines.push(`- \`[${e.timestamp}]\` (seq ${e.seq}) ${getFullEventText(e)}`);
    }
  }

  lines.push('', `## Universal Un-Truncated Timeline (${timelineEvents.length} Events: seq ${firstSeq}..${lastSeq})`);
  for (const e of timelineEvents) {
    const dur = e.durationMs !== undefined ? ` (+${e.durationMs}ms)` : '';
    const sev = e.severity !== 'info' ? ` [${e.severity.toUpperCase()}]` : '';
    const bodySuffix = formatMutatingBodyInline(e);
    lines.push(
      `- \`seq:${e.seq}\` \`[${e.timestamp}]\` **${e.source}/${e.category}**${sev}: ${getFullEventText(e)}${dur}${bodySuffix}`,
    );
  }

  return lines.join('\n');
}

export function writeFlightReportFiles(
  traceId: string,
  allEvents: FlightRecorderEvent[],
  rootDir = resolveFlightRecorderRootDir(),
  maxKeep = DEFAULT_MAX_FLIGHT_TRACES,
): { traceId: string; traceDir: string; markdownPath: string; jsonPath: string } {
  const safeId = sanitizeTraceId(traceId);
  const { traceDir } = ensureTraceFlightDir(rootDir, safeId, maxKeep);
  const traceEvents = allEvents
    .filter((e) => e.traceId === traceId || e.traceId === safeId)
    .sort((a, b) => a.seq - b.seq);
  const markdown = buildFlightReportMarkdown(safeId, traceEvents, traceDir);
  const markdownPath = path.join(traceDir, 'flight-report.md');
  const jsonPath = path.join(traceDir, 'flight-report.json');
  const screenshots = traceEvents
    .filter((e) => e.category === 'FLOW_SCREENSHOT')
    .map((e) => e.payload);
  const silentAnomalies = detectSilentAnomalies(traceEvents);

  fs.writeFileSync(markdownPath, markdown, 'utf8');
  fs.writeFileSync(
    jsonPath,
    JSON.stringify(
      {
        traceId: safeId,
        generatedAt: new Date().toISOString(),
        traceDir,
        relativeDir: `logs/flight-recorder/${safeId}/`,
        firstSeq: traceEvents[0]?.seq ?? null,
        lastSeq: traceEvents[traceEvents.length - 1]?.seq ?? null,
        eventCount: traceEvents.length,
        silentAnomalies,
        screenshots,
        events: traceEvents,
      },
      null,
      2,
    ),
    'utf8',
  );

  return { traceId: safeId, traceDir, markdownPath, jsonPath };
}

export function listRecentFlightRecorderTraces(
  rootDir = resolveFlightRecorderRootDir(),
  limit = 10,
): Array<{ traceId: string; traceDir: string; relativeDir: string; hasReport: boolean }> {
  if (!fs.existsSync(rootDir)) return [];
  try {
    return fs
      .readdirSync(rootDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => {
        const traceDir = path.join(rootDir, d.name);
        let mtimeMs = 0;
        try {
          mtimeMs = fs.statSync(traceDir).mtimeMs;
        } catch {
          mtimeMs = 0;
        }
        return {
          traceId: d.name,
          traceDir,
          relativeDir: `logs/flight-recorder/${d.name}/`,
          hasReport: fs.existsSync(path.join(traceDir, 'flight-report.md')),
          mtimeMs,
        };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
      .slice(0, limit)
      .map(({ mtimeMs: _m, ...rest }) => rest);
  } catch {
    return [];
  }
}
