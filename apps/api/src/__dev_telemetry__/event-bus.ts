import { randomUUID } from 'crypto';
import { sanitizeTelemetryValue } from './sanitize';
import { getActiveDevTraceId } from './trace-context';
import { FlightRecorderEvent, TelemetrySeverity, TelemetrySource } from './types';

export type TelemetryListener = (evt: FlightRecorderEvent) => void;

export interface EmitEventInput {
  source: TelemetrySource;
  severity?: TelemetrySeverity;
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

class DevTelemetryBusImpl {
  private readonly maxEvents = 2000;
  private events: FlightRecorderEvent[] = [];
  private listeners = new Set<TelemetryListener>();
  private seqCounter = 0;
  private readonly startedAt = new Date().toISOString();

  emit(input: EmitEventInput): FlightRecorderEvent {
    const now = Date.now();
    this.seqCounter += 1;
    const resolvedTraceId = input.traceId ?? getActiveDevTraceId();
    const evt: FlightRecorderEvent = {
      id: `be-${now}-${randomUUID().slice(0, 8)}`,
      seq: this.seqCounter,
      timestamp: new Date(now).toISOString(),
      epochMs: now,
      source: input.source,
      severity: input.severity ?? 'info',
      category: input.category,
      title: input.title,
      ...(resolvedTraceId ? { traceId: resolvedTraceId } : {}),
      ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
      ...(input.method ? { method: input.method } : {}),
      ...(input.path ? { path: input.path } : {}),
      ...(input.statusCode !== undefined ? { statusCode: input.statusCode } : {}),
      ...(input.context ? { context: input.context } : {}),
      ...(input.payload !== undefined ? { payload: sanitizeTelemetryValue(input.payload) } : {}),
    };

    this.events.push(evt);
    if (this.events.length > this.maxEvents) {
      this.events.splice(0, this.events.length - this.maxEvents);
    }

    for (const listener of this.listeners) {
      try {
        listener(evt);
      } catch {
        // Never allow telemetry subscriber failures to propagate into runtime paths
      }
    }

    return evt;
  }

  getEvents(): FlightRecorderEvent[] {
    return [...this.events];
  }

  getTotalCaptured(): number {
    return this.seqCounter;
  }

  getStartedAt(): string {
    return this.startedAt;
  }

  subscribe(listener: TelemetryListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  clear(): void {
    this.events = [];
  }
}

export const devTelemetryBus = new DevTelemetryBusImpl();
