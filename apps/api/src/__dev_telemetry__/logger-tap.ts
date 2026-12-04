import { ConsoleLogger } from '@nestjs/common';
import { devTelemetryBus } from './event-bus';
import { TelemetrySeverity } from './types';

type LoggerFn = (message: unknown, ...optionalParams: unknown[]) => void;

const LOGGER_PATCHED_SYMBOL = Symbol.for('cinecraft.devTelemetry.loggerPatched');

function inferLogContext(self: unknown, optionalParams: unknown[]): string {
  const rec = self as { context?: unknown } | null;
  if (rec && typeof rec.context === 'string' && rec.context.trim()) {
    return rec.context.trim();
  }
  const last = optionalParams[optionalParams.length - 1];
  if (typeof last === 'string' && last.trim() && last.length < 80) {
    return last.trim();
  }
  return 'Nest';
}

function classifyLogSeverity(level: 'log' | 'warn' | 'error' | 'debug' | 'verbose', msg: string): TelemetrySeverity {
  if (level === 'error') return 'error';
  if (level === 'warn') return 'warn';
  if (/\b(failed|timed out|exception|unauthorized)\b/i.test(msg)) return 'warn';
  return 'info';
}

export function installNestLoggerTap(): () => void {
  const proto = ConsoleLogger.prototype as unknown as Record<string | symbol, unknown>;
  if (proto[LOGGER_PATCHED_SYMBOL]) {
    return () => {};
  }

  const methods: Array<'log' | 'warn' | 'error' | 'debug' | 'verbose'> = [
    'log',
    'warn',
    'error',
    'debug',
    'verbose',
  ];
  const originals = new Map<string, LoggerFn>();

  for (const level of methods) {
    const orig = proto[level] as LoggerFn | undefined;
    if (typeof orig !== 'function') continue;
    originals.set(level, orig);

    proto[level] = function patchedLoggerMethod(this: unknown, message: unknown, ...rest: unknown[]) {
      try {
        const context = inferLogContext(this, rest);
        if (context !== 'DevTelemetry' && context !== 'HTTP') {
          const text = typeof message === 'string' ? message : JSON.stringify(message);
          devTelemetryBus.emit({
            source:
              context === 'FlowAutopilotService'
                ? 'FLOW_BRIDGE'
                : context === 'WatchIngestService'
                  ? 'WATCH_INGEST'
                  : 'BE_LOG',
            severity: classifyLogSeverity(level, String(text || '')),
            category: `LOG_${level.toUpperCase()}`,
            title: `[${context}] ${String(text || '').slice(0, 140)}`,
            context,
            payload: {
              level,
              context,
              message,
              ...(rest.length > 0 ? { extra: rest } : {}),
            },
          });
        }
      } catch {
        // Never interfere with application logging
      }
      return orig.apply(this, [message, ...rest]);
    };
  }

  proto[LOGGER_PATCHED_SYMBOL] = true;

  return () => {
    for (const [level, orig] of originals.entries()) {
      proto[level] = orig;
    }
    delete proto[LOGGER_PATCHED_SYMBOL];
  };
}
