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

export function buildFlightReportMarkdown(
  traceId: string,
  traceEvents: FlightRecorderEvent[],
  traceDir: string,
): string {
  const ordered = [...traceEvents].sort((a, b) => a.seq - b.seq);
  const firstSeq = ordered[0]?.seq ?? 0;
  const lastSeq = ordered[ordered.length - 1]?.seq ?? 0;
  const startMs = ordered[0]?.epochMs ?? Date.now();
  const endMs = ordered[ordered.length - 1]?.epochMs ?? startMs;
  const errorsAndWarnings = ordered.filter((e) => e.severity !== 'info');
  const screenshots = ordered.filter((e) => e.category === 'FLOW_SCREENSHOT');
  const candidateLogs = ordered.filter((e) => {
    const txt = getFullEventText(e);
    return txt.includes('[FlowCandidate:') || txt.includes('submitting via Enter');
  });

  const lines: string[] = [
    `# CineCraft Studio — Full Flight Recorder Report (${traceId})`,
    `- **Generated:** ${new Date().toISOString()}`,
    `- **Trace ID:** \`${traceId}\``,
    `- **Artifacts Directory:** \`${traceDir}\` (\`logs/flight-recorder/${sanitizeTraceId(traceId)}/\`)`,
    `- **Events Recorded:** ${ordered.length} (seq ${firstSeq} -> ${lastSeq}) | **Duration:** ${Math.max(0, endMs - startMs)}ms`,
    `- **Errors:** ${ordered.filter((e) => e.severity === 'error').length} | **Warnings:** ${ordered.filter((e) => e.severity === 'warn').length} | **Screenshots:** ${screenshots.length}`,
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

  lines.push('', `## Flow Submission & Candidate Evaluations (${candidateLogs.length})`);
  if (candidateLogs.length === 0) {
    lines.push('- *(None)*');
  } else {
    for (const e of candidateLogs) {
      lines.push(`- \`[${e.timestamp}]\` (seq ${e.seq}) ${getFullEventText(e)}`);
    }
  }

  lines.push('', `## Full Un-Truncated Timeline (${ordered.length} Events: seq ${firstSeq}..${lastSeq})`);
  for (const e of ordered) {
    const dur = e.durationMs !== undefined ? ` (+${e.durationMs}ms)` : '';
    const sev = e.severity !== 'info' ? ` [${e.severity.toUpperCase()}]` : '';
    lines.push(
      `- \`seq:${e.seq}\` \`[${e.timestamp}]\` **${e.source}/${e.category}**${sev}: ${getFullEventText(e)}${dur}`,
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
