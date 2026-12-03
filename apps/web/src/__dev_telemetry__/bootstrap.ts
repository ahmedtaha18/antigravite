import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { DevFlightRecorderHud } from './DevFlightRecorderHud';
import { installFrontendInterceptors, TELEMETRY_HUD_ROOT_ID } from './interceptors';

declare global {
  interface Window {
    __CINE_DEV_TELEMETRY_ACTIVE__?: {
      teardown: () => void;
    };
  }
}

export function initDevTelemetry(): () => void {
  if (!import.meta.env.DEV || typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  // Skip auto-boot during Vitest unit tests unless a test explicitly mounts components
  if (import.meta.env.MODE === 'test' || import.meta.env.VITEST) {
    return () => {};
  }

  if (window.__CINE_DEV_TELEMETRY_ACTIVE__) {
    return window.__CINE_DEV_TELEMETRY_ACTIVE__.teardown;
  }

  const unhookInterceptors = installFrontendInterceptors();

  let container = document.getElementById(TELEMETRY_HUD_ROOT_ID);
  if (!container) {
    container = document.createElement('div');
    container.id = TELEMETRY_HUD_ROOT_ID;
    document.body.appendChild(container);
  }

  const root: Root = createRoot(container);
  root.render(React.createElement(DevFlightRecorderHud));

  const teardown = () => {
    unhookInterceptors();
    try {
      root.unmount();
    } catch {}
    if (container && container.parentNode) {
      container.parentNode.removeChild(container);
    }
    delete window.__CINE_DEV_TELEMETRY_ACTIVE__;
  };

  window.__CINE_DEV_TELEMETRY_ACTIVE__ = { teardown };
  return teardown;
}
