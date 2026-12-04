import { devTelemetryStore, getTelemetryApiBaseUrl } from './store';
import { FlightEvent } from './types';

export const TELEMETRY_HUD_ROOT_ID = 'cinecraft-dev-telemetry-root';

const NOISY_POLL_FRAGMENTS = ['/flow-autopilot/status', '/ingest/status'];

function isTelemetryInternalUrl(url: string): boolean {
  return url.includes('/__dev_telemetry__/');
}

function isNoisyPoll(method: string, url: string, statusCode: number): boolean {
  return (
    method.toUpperCase() === 'GET' &&
    statusCode < 400 &&
    NOISY_POLL_FRAGMENTS.some((frag) => url.includes(frag))
  );
}

function extractUrlString(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  return input.url || '';
}

function parseJsonBodySafe(body: BodyInit | null | undefined): unknown {
  if (!body) return undefined;
  if (typeof body === 'string') {
    if (body.length > 4096) return `${body.slice(0, 4096)}...`;
    try {
      return JSON.parse(body);
    } catch {
      return body;
    }
  }
  return body;
}

function describeElement(target: EventTarget | null): {
  tag: string;
  label: string;
  testId?: string;
  id?: string;
  isTelemetryHud: boolean;
} {
  if (!(target instanceof HTMLElement)) {
    return { tag: 'unknown', label: 'element', isTelemetryHud: false };
  }
  if (target.closest(`#${TELEMETRY_HUD_ROOT_ID}`)) {
    return { tag: target.tagName.toLowerCase(), label: 'hud', isTelemetryHud: true };
  }
  const clickable =
    target.closest('button, a, [role="button"], input, select, textarea, label, [data-testid]') ||
    target;
  const tag = clickable.tagName.toLowerCase();
  const testId = clickable.getAttribute('data-testid') || undefined;
  const id = clickable.id || undefined;
  const aria = clickable.getAttribute('aria-label') || '';
  const txt = (clickable.textContent || '').replace(/\s+/g, ' ').trim();
  const label = (aria || txt || testId || id || tag).slice(0, 80);
  return { tag, label, testId, id, isTelemetryHud: false };
}

export function installFrontendInterceptors(): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }

  const apiBaseUrl = getTelemetryApiBaseUrl();
  const teardowns: Array<() => void> = [];

  // 1. UI Interaction & Route Listeners
  const onClick = (ev: MouseEvent) => {
    const info = describeElement(ev.target);
    if (info.isTelemetryHud) return;
    devTelemetryStore.push({
      source: 'UI',
      category: 'UI_CLICK',
      title: `Click <${info.tag}> ${info.label}`,
      path: window.location.pathname,
      payload: {
        tag: info.tag,
        label: info.label,
        ...(info.testId ? { dataTestId: info.testId } : {}),
        ...(info.id ? { elementId: info.id } : {}),
        route: window.location.href,
      },
    });
  };

  const onChange = (ev: Event) => {
    const target = ev.target;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement)) {
      return;
    }
    if (target.closest(`#${TELEMETRY_HUD_ROOT_ID}`)) return;
    const isSecret =
      target instanceof HTMLInputElement &&
      (target.type === 'password' || /password|token|key|secret/i.test(target.name || target.id || ''));
    const valPreview =
      target instanceof HTMLInputElement && target.type === 'checkbox'
        ? target.checked
        : isSecret
          ? '[MASKED]'
          : target.value.slice(0, 120);
    devTelemetryStore.push({
      source: 'UI',
      category: 'UI_INPUT',
      title: `Change ${target.getAttribute('data-testid') || target.name || target.tagName.toLowerCase()}`,
      path: window.location.pathname,
      payload: {
        tag: target.tagName.toLowerCase(),
        dataTestId: target.getAttribute('data-testid') || undefined,
        type: target instanceof HTMLInputElement ? target.type : target.tagName.toLowerCase(),
        value: valPreview,
      },
    });
  };

  const onSubmit = (ev: SubmitEvent) => {
    const info = describeElement(ev.target);
    if (info.isTelemetryHud) return;
    devTelemetryStore.push({
      source: 'UI',
      category: 'UI_SUBMIT',
      title: `Form Submit: ${info.label}`,
      path: window.location.pathname,
    });
  };

  const emitRoute = (kind: string) => {
    devTelemetryStore.push({
      source: 'UI',
      category: 'UI_ROUTE',
      title: `Route (${kind}): ${window.location.pathname}${window.location.search}`,
      path: window.location.pathname,
    });
  };

  const origPushState = window.history.pushState.bind(window.history);
  const origReplaceState = window.history.replaceState.bind(window.history);
  window.history.pushState = function patchedPushState(...args: Parameters<History['pushState']>) {
    origPushState(...args);
    emitRoute('pushState');
  };
  window.history.replaceState = function patchedReplaceState(...args: Parameters<History['replaceState']>) {
    origReplaceState(...args);
    emitRoute('replaceState');
  };
  const onPopState = () => emitRoute('popstate');

  document.addEventListener('click', onClick, true);
  document.addEventListener('change', onChange, true);
  document.addEventListener('submit', onSubmit, true);
  window.addEventListener('popstate', onPopState);

  teardowns.push(() => {
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('change', onChange, true);
    document.removeEventListener('submit', onSubmit, true);
    window.removeEventListener('popstate', onPopState);
    window.history.pushState = origPushState;
    window.history.replaceState = origReplaceState;
  });

  // 2. Global Error & Console Capture
  const onError = (ev: ErrorEvent) => {
    devTelemetryStore.push({
      source: 'FE_ERROR',
      severity: 'error',
      category: 'WINDOW_ERROR',
      title: ev.message || 'Uncaught window error',
      path: ev.filename,
      payload: {
        message: ev.message,
        filename: ev.filename,
        lineno: ev.lineno,
        colno: ev.colno,
        error: ev.error,
      },
    });
  };

  const onUnhandledRejection = (ev: PromiseRejectionEvent) => {
    const reason = ev.reason;
    devTelemetryStore.push({
      source: 'FE_ERROR',
      severity: 'error',
      category: 'UNHANDLED_REJECTION',
      title: reason instanceof Error ? reason.message : String(reason || 'Unhandled rejection'),
      payload: { reason },
    });
  };

  const origConsoleError = console.error.bind(console);
  const origConsoleWarn = console.warn.bind(console);
  console.error = (...args: unknown[]) => {
    try {
      const first = args[0];
      const msg = typeof first === 'string' ? first : 'console.error';
      if (!msg.includes('[DevTelemetry]')) {
        devTelemetryStore.push({
          source: 'FE_CONSOLE',
          severity: 'error',
          category: 'CONSOLE_ERROR',
          title: msg.slice(0, 140),
          payload: { args },
        });
      }
    } catch {}
    origConsoleError(...args);
  };
  console.warn = (...args: unknown[]) => {
    try {
      const first = args[0];
      const msg = typeof first === 'string' ? first : 'console.warn';
      if (!msg.includes('[DevTelemetry]')) {
        devTelemetryStore.push({
          source: 'FE_CONSOLE',
          severity: 'warn',
          category: 'CONSOLE_WARN',
          title: msg.slice(0, 140),
          payload: { args },
        });
      }
    } catch {}
    origConsoleWarn(...args);
  };

  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onUnhandledRejection);
  teardowns.push(() => {
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onUnhandledRejection);
    console.error = origConsoleError;
    console.warn = origConsoleWarn;
  });

  // 3. Fetch Interception (correlated to backend x-dev-trace-id for local API origin only)
  const origFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = extractUrlString(input);
    if (isTelemetryInternalUrl(url)) {
      return origFetch(input, init);
    }

    const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const isApiTarget = url.startsWith(apiBaseUrl) || url.startsWith('/api/');
    const traceId = isApiTarget ? `tr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}` : undefined;
    const startedAt = performance.now();

    let nextInput: RequestInfo | URL = input;
    let nextInit = init;
    if (traceId) {
      if (input instanceof Request) {
        try {
          const headers = new Headers(input.headers);
          if (init?.headers) {
            new Headers(init.headers).forEach((val, key) => headers.set(key, val));
          }
          if (!headers.has('x-dev-trace-id')) {
            headers.set('x-dev-trace-id', traceId);
          }
          nextInput = new Request(input, { ...init, headers });
          nextInit = undefined;
        } catch {
          // Fall back to original Request if cloning headers/body is unsupported
        }
      } else {
        const headers = new Headers(init?.headers);
        if (!headers.has('x-dev-trace-id')) {
          headers.set('x-dev-trace-id', traceId);
        }
        nextInit = { ...init, headers };
      }
    }

    try {
      const res = await origFetch(nextInput, nextInit);
      const durationMs = Math.round(performance.now() - startedAt);
      if (!isNoisyPoll(method, url, res.status)) {
        const contentType = (res.headers.get('content-type') || '').toLowerCase();
        const isBinaryType =
          contentType.startsWith('image/') ||
          contentType.startsWith('video/') ||
          contentType.startsWith('audio/') ||
          contentType.startsWith('font/') ||
          contentType.includes('application/octet-stream') ||
          contentType.includes('application/pdf') ||
          contentType.includes('application/zip');
        let responseBody: unknown = undefined;
        if (typeof res.clone === 'function') {
          if (contentType.includes('application/json') || contentType.includes('+json')) {
            try {
              responseBody = await res.clone().json();
            } catch {}
          } else if (!isBinaryType && (!res.ok || contentType.startsWith('text/') || contentType.includes('xml'))) {
            try {
              const rawText = (await res.clone().text())
                .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
                .trim();
              if (rawText) {
                responseBody =
                  rawText.length > 1200
                    ? `${rawText.slice(0, 1200)}... [trimmed ${rawText.length - 1200} chars]`
                    : rawText;
              }
            } catch {}
          }
        }
        devTelemetryStore.push({
          source: 'FE_NET',
          severity: res.status >= 500 ? 'error' : res.status >= 400 ? 'warn' : 'info',
          category: 'FETCH',
          title: `${method} ${url.replace(apiBaseUrl, '') || url} -> ${res.status} (+${durationMs}ms)`,
          traceId,
          durationMs,
          method,
          path: url,
          statusCode: res.status,
          payload: {
            requestBody: parseJsonBodySafe(init?.body),
            responseBody,
          },
        });
      }
      return res;
    } catch (err) {
      const durationMs = Math.round(performance.now() - startedAt);
      devTelemetryStore.push({
        source: 'FE_NET',
        severity: 'error',
        category: 'FETCH_NETWORK_ERROR',
        title: `${method} ${url.replace(apiBaseUrl, '') || url} FAILED (+${durationMs}ms)`,
        traceId,
        durationMs,
        method,
        path: url,
        payload: { error: err },
      });
      throw err;
    }
  };
  teardowns.push(() => {
    window.fetch = origFetch;
  });

  // 4. WebSocket Capture (skipping Vite HMR socket)
  const OrigWebSocket = window.WebSocket;
  class TelemetryWebSocket extends OrigWebSocket {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols);
      const urlStr = typeof url === 'string' ? url : url.toString();
      const isViteHmr =
        (typeof protocols === 'string' && protocols === 'vite-hmr') ||
        (Array.isArray(protocols) && protocols.includes('vite-hmr')) ||
        urlStr.includes('token=');

      if (!isViteHmr) {
        this.addEventListener('open', () => {
          devTelemetryStore.push({
            source: 'FE_WS',
            category: 'WS_OPEN',
            title: `WebSocket opened: ${urlStr}`,
            path: urlStr,
          });
        });
        this.addEventListener('message', (evt) => {
          devTelemetryStore.push({
            source: 'FE_WS',
            category: 'WS_MESSAGE',
            title: `WS message: ${urlStr}`,
            path: urlStr,
            payload: evt.data,
          });
        });
        this.addEventListener('error', () => {
          devTelemetryStore.push({
            source: 'FE_WS',
            severity: 'error',
            category: 'WS_ERROR',
            title: `WebSocket error: ${urlStr}`,
            path: urlStr,
          });
        });
        this.addEventListener('close', (evt) => {
          devTelemetryStore.push({
            source: 'FE_WS',
            category: 'WS_CLOSE',
            title: `WebSocket closed (${evt.code}): ${urlStr}`,
            path: urlStr,
          });
        });
      }
    }
  }
  window.WebSocket = TelemetryWebSocket;
  teardowns.push(() => {
    window.WebSocket = OrigWebSocket;
  });

  // 5. Backend SSE Live Stream Connector (automatic exponential backoff)
  const OrigEventSource = window.EventSource;
  let stopped = false;
  let activeEs: EventSource | null = null;
  let retryTimer: number | null = null;
  let backoffMs = 1000;

  const connectSse = () => {
    if (stopped || typeof OrigEventSource === 'undefined') return;
    try {
      const es = new OrigEventSource(`${apiBaseUrl}/__dev_telemetry__/stream`, {
        withCredentials: true,
      });
      activeEs = es;

      es.onopen = () => {
        backoffMs = 1000;
        devTelemetryStore.setSseConnected(true);
      };

      es.addEventListener('telemetry', (evt) => {
        try {
          const parsed = JSON.parse((evt as MessageEvent<string>).data) as FlightEvent;
          if (parsed && parsed.id && parsed.title) {
            devTelemetryStore.push(parsed);
          }
        } catch {}
      });

      es.onerror = () => {
        devTelemetryStore.setSseConnected(false);
        es.close();
        activeEs = null;
        if (!stopped) {
          retryTimer = window.setTimeout(connectSse, backoffMs);
          backoffMs = Math.min(5000, backoffMs * 1.5);
        }
      };
    } catch {
      devTelemetryStore.setSseConnected(false);
    }
  };

  connectSse();
  teardowns.push(() => {
    stopped = true;
    devTelemetryStore.setSseConnected(false);
    if (retryTimer !== null) window.clearTimeout(retryTimer);
    if (activeEs) activeEs.close();
  });

  devTelemetryStore.push({
    source: 'UI',
    category: 'TELEMETRY_INIT',
    title: 'Dev Flight Recorder initialized (Alt+Shift+D to toggle HUD)',
    path: window.location.pathname,
  });

  return () => {
    for (const fn of teardowns.reverse()) {
      try {
        fn();
      } catch {}
    }
  };
}
