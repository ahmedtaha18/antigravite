export type FrontendEventSource =
  | 'UI'
  | 'FE_NET'
  | 'FE_WS'
  | 'FE_ERROR'
  | 'FE_CONSOLE'
  | 'BE_HTTP'
  | 'BE_LOG'
  | 'FLOW_BRIDGE'
  | 'STORYBOARD'
  | 'AI_ENGINE'
  | 'STORAGE'
  | 'WATCH_INGEST'
  | 'BE_PROCESS';

export type FlightSeverity = 'info' | 'warn' | 'error';

export interface FlightEvent {
  id: string;
  timestamp: string;
  epochMs: number;
  source: FrontendEventSource;
  severity: FlightSeverity;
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

export type TelemetryTab = 'ALL' | 'FLOW' | 'ERRORS' | 'NETWORK' | 'UI';

export interface TelemetryStoreState {
  events: FlightEvent[];
  recording: boolean;
  sseConnected: boolean;
  totalCaptured: number;
  errorCount: number;
  warningCount: number;
  flowEventCount: number;
  lastFlowTitle: string | null;
}
