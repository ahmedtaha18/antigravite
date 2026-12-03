import { INestApplication } from '@nestjs/common';
import { installServiceBridgeTaps } from './bridge-tap';
import { devTelemetryBus } from './event-bus';
import { installHttpAndSseMiddleware } from './http-tap';
import { installNestLoggerTap } from './logger-tap';

let activeTeardown: (() => void) | null = null;

export function initBackendDevTelemetry(app: INestApplication): () => void {
  if (process.env.NODE_ENV === 'production') {
    return () => {};
  }

  if (activeTeardown) {
    return activeTeardown;
  }

  const unhookLogger = installNestLoggerTap();
  const bridge = installServiceBridgeTaps(app);
  const unhookHttp = installHttpAndSseMiddleware(app, bridge.getFlowStatus);

  const onUnhandledRejection = (reason: unknown) => {
    devTelemetryBus.emit({
      source: 'BE_PROCESS',
      severity: 'error',
      category: 'UNHANDLED_REJECTION',
      title: `Unhandled Promise Rejection: ${reason instanceof Error ? reason.message : String(reason)}`,
      payload: { reason },
    });
  };

  const onUncaughtException = (err: Error) => {
    devTelemetryBus.emit({
      source: 'BE_PROCESS',
      severity: 'error',
      category: 'UNCAUGHT_EXCEPTION',
      title: `Uncaught Exception: ${err.message}`,
      payload: { error: err },
    });
  };

  process.on('unhandledRejection', onUnhandledRejection);
  process.on('uncaughtException', onUncaughtException);

  devTelemetryBus.emit({
    source: 'BE_PROCESS',
    severity: 'info',
    category: 'TELEMETRY_READY',
    title: `Backend Dev Flight Recorder attached (PID=${process.pid})`,
    payload: { pid: process.pid, flowAutopilot: bridge.getFlowStatus() },
  });

  activeTeardown = () => {
    process.off('unhandledRejection', onUnhandledRejection);
    process.off('uncaughtException', onUncaughtException);
    unhookHttp();
    bridge.teardown();
    unhookLogger();
    activeTeardown = null;
  };

  return activeTeardown;
}
