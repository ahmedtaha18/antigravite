export type TelemetrySource =
  | 'BE_HTTP'
  | 'BE_LOG'
  | 'FLOW_BRIDGE'
  | 'STORYBOARD'
  | 'AI_ENGINE'
  | 'STORAGE'
  | 'WATCH_INGEST'
  | 'BE_PROCESS';

export type TelemetrySeverity = 'info' | 'warn' | 'error';

export interface FlightRecorderEvent {
  id: string;
  seq: number;
  timestamp: string;
  epochMs: number;
  source: TelemetrySource;
  severity: TelemetrySeverity;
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

export interface CdpTargetInfo {
  id?: string;
  type?: string;
  title?: string;
  url?: string;
}

export interface BackendTelemetrySnapshot {
  serverPid: number;
  nodeVersion: string;
  startedAt: string;
  uptimeSec: number;
  memoryMb: {
    rss: number;
    heapUsed: number;
    heapTotal: number;
  };
  totalCaptured: number;
  bufferedCount: number;
  flowAutopilot?: unknown;
  cdp?: {
    reachable: boolean;
    browser?: string;
    tabs?: CdpTargetInfo[];
  };
  flightRecorder?: {
    rootDir: string;
    traces: Array<{
      traceId: string;
      traceDir: string;
      relativeDir: string;
      hasReport: boolean;
    }>;
  };
  events: FlightRecorderEvent[];
}
