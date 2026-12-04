import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { devTelemetryStore } from './store';
import { FlightEvent, FrontendEventSource, TelemetryTab } from './types';

function sourceBadgeStyle(source: FrontendEventSource): React.CSSProperties {
  switch (source) {
    case 'FLOW_BRIDGE':
    case 'WATCH_INGEST':
      return { background: '#083344', color: '#67e8f9', border: '1px solid #0e7490' };
    case 'STORYBOARD':
      return { background: '#2e1065', color: '#ddd6fe', border: '1px solid #6d28d9' };
    case 'AI_ENGINE':
      return { background: '#172554', color: '#93c5fd', border: '1px solid #1d4ed8' };
    case 'UI':
      return { background: '#064e3b', color: '#6ee7b7', border: '1px solid #047857' };
    case 'FE_NET':
    case 'BE_HTTP':
      return { background: '#1e293b', color: '#e2e8f0', border: '1px solid #475569' };
    case 'FE_ERROR':
    case 'FE_CONSOLE':
    case 'BE_LOG':
    case 'BE_PROCESS':
      return { background: '#27272a', color: '#fca5a5', border: '1px solid #7f1d1d' };
    default:
      return { background: '#1f2937', color: '#cbd5e1', border: '1px solid #334155' };
  }
}

export const DevFlightRecorderHud: React.FC = () => {
  const snapshot = useSyncExternalStore(
    devTelemetryStore.subscribe,
    devTelemetryStore.getSnapshot,
    devTelemetryStore.getSnapshot,
  );
  const [expanded, setExpanded] = useState(false);
  const [activeTab, setActiveTab] = useState<TelemetryTab>('ALL');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);
  const [beSnapshotPreview, setBeSnapshotPreview] = useState<unknown | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.shiftKey && (e.key === 'D' || e.key === 'd')) {
        e.preventDefault();
        setExpanded((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const filteredEvents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return snapshot.events.filter((ev) => {
      if (activeTab === 'FLOW') {
        if (
          ev.source !== 'FLOW_BRIDGE' &&
          ev.source !== 'STORYBOARD' &&
          ev.source !== 'AI_ENGINE' &&
          ev.source !== 'STORAGE' &&
          ev.source !== 'WATCH_INGEST'
        ) {
          return false;
        }
      } else if (activeTab === 'ERRORS') {
        if (ev.severity === 'info') return false;
      } else if (activeTab === 'NETWORK') {
        if (ev.source !== 'FE_NET' && ev.source !== 'BE_HTTP' && ev.source !== 'FE_WS') return false;
      } else if (activeTab === 'UI') {
        if (ev.source !== 'UI') return false;
      }

      if (!q) return true;
      const haystack = `${ev.source} ${ev.category} ${ev.title} ${ev.traceId || ''} ${ev.path || ''} ${ev.context || ''}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [snapshot.events, activeTab, search]);

  useEffect(() => {
    if (expanded && autoScroll && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [expanded, autoScroll, filteredEvents.length]);

  const selectedEvent: FlightEvent | null = useMemo(() => {
    if (!selectedId) return filteredEvents[filteredEvents.length - 1] ?? null;
    return snapshot.events.find((e) => e.id === selectedId) ?? null;
  }, [selectedId, filteredEvents, snapshot.events]);

  const handleCopyMarkdown = async () => {
    const { markdownSummary } = await devTelemetryStore.buildDiagnosticReport();
    try {
      await navigator.clipboard.writeText(markdownSummary);
      setCopyFeedback('Copied MD!');
      window.setTimeout(() => setCopyFeedback(null), 1800);
    } catch {
      setCopyFeedback('Copy failed');
    }
  };

  const handleExportJson = async () => {
    const { jsonBundle } = await devTelemetryStore.buildDiagnosticReport();
    const blob = new Blob([JSON.stringify(jsonBundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cinecraft-flight-log-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleFetchSnapshot = async () => {
    const data = await devTelemetryStore.fetchBackendSnapshot();
    setBeSnapshotPreview(data);
    setSelectedId(null);
  };

  if (!expanded) {
    return (
      <div
        style={{
          position: 'fixed',
          bottom: 12,
          right: 12,
          zIndex: 2147483640,
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
          fontSize: 11,
        }}
      >
        <button
          type="button"
          data-testid="dev-flight-recorder-pill"
          onClick={() => setExpanded(true)}
          title="Open CineCraft Dev Flight Recorder (Alt+Shift+D)"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '6px 11px',
            borderRadius: 9999,
            background: 'rgba(9, 13, 24, 0.94)',
            color: '#e2e8f0',
            border: snapshot.errorCount > 0 ? '1px solid #f43f5e' : '1px solid #334155',
            boxShadow: '0 8px 24px rgba(0, 0, 0, 0.55)',
            cursor: 'pointer',
            backdropFilter: 'blur(8px)',
          }}
        >
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: '50%',
              background: snapshot.recording ? '#ef4444' : '#64748b',
              display: 'inline-block',
            }}
          />
          <span style={{ fontWeight: 700, color: '#f8fafc' }}>
            {snapshot.recording ? 'REC' : 'PAUSED'}
          </span>
          <span style={{ color: snapshot.sseConnected ? '#34d399' : '#f59e0b' }}>
            {snapshot.sseConnected ? 'BE●' : 'BE○'}
          </span>
          <span style={{ color: '#94a3b8' }}>{snapshot.events.length} ev</span>
          {snapshot.errorCount > 0 && (
            <span
              style={{
                background: '#881337',
                color: '#fecdd3',
                padding: '1px 5px',
                borderRadius: 6,
                fontWeight: 700,
              }}
            >
              {snapshot.errorCount} err
            </span>
          )}
          {snapshot.warningCount > 0 && (
            <span
              style={{
                background: '#78350f',
                color: '#fde68a',
                padding: '1px 5px',
                borderRadius: 6,
                fontWeight: 700,
              }}
            >
              {snapshot.warningCount} warn
            </span>
          )}
        </button>
      </div>
    );
  }

  return (
    <div
      data-testid="dev-flight-recorder-drawer"
      style={{
        position: 'fixed',
        bottom: 10,
        right: 10,
        width: 'min(1080px, calc(100vw - 20px))',
        height: 'min(560px, 66vh)',
        zIndex: 2147483640,
        display: 'flex',
        flexDirection: 'column',
        background: '#090d16',
        color: '#e2e8f0',
        border: '1px solid #334155',
        borderRadius: 12,
        boxShadow: '0 20px 50px rgba(0, 0, 0, 0.78)',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
        fontSize: 11,
        overflow: 'hidden',
      }}
    >
      {/* Header Toolbar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 6,
          padding: '8px 10px',
          background: '#0f172a',
          borderBottom: '1px solid #1e293b',
        }}
      >
        <span style={{ fontWeight: 700, color: '#38bdf8', marginRight: 4 }}>
          ✈ Dev Flight Recorder
        </span>
        <span style={{ color: snapshot.sseConnected ? '#34d399' : '#f59e0b', marginRight: 6 }}>
          {snapshot.sseConnected ? '● SSE Live' : '○ SSE Offline'}
        </span>

        {(['ALL', 'FLOW', 'ERRORS', 'NETWORK', 'UI'] as TelemetryTab[]).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setActiveTab(tab)}
            style={{
              padding: '3px 8px',
              borderRadius: 6,
              border: activeTab === tab ? '1px solid #38bdf8' : '1px solid #334155',
              background: activeTab === tab ? '#0c4a6e' : '#1e293b',
              color: activeTab === tab ? '#e0f2fe' : '#94a3b8',
              cursor: 'pointer',
              fontSize: 10,
              fontWeight: 600,
            }}
          >
            {tab}
            {tab === 'ERRORS' && snapshot.errorCount + snapshot.warningCount > 0
              ? ` (${snapshot.errorCount + snapshot.warningCount})`
              : tab === 'FLOW' && snapshot.flowEventCount > 0
                ? ` (${snapshot.flowEventCount})`
                : ''}
          </button>
        ))}

        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter URL, Flow, traceId, error..."
          style={{
            flex: '1 1 160px',
            minWidth: 130,
            padding: '4px 8px',
            borderRadius: 6,
            border: '1px solid #334155',
            background: '#020617',
            color: '#f1f5f9',
            fontSize: 11,
          }}
        />

        <button
          type="button"
          onClick={() => devTelemetryStore.toggleRecording()}
          style={{
            padding: '4px 8px',
            borderRadius: 6,
            border: '1px solid #334155',
            background: snapshot.recording ? '#7f1d1d' : '#1e293b',
            color: '#f8fafc',
            cursor: 'pointer',
            fontSize: 10,
          }}
        >
          {snapshot.recording ? '⏸ Pause' : '▶ Record'}
        </button>

        <button
          type="button"
          onClick={() => setAutoScroll((p) => !p)}
          style={{
            padding: '4px 8px',
            borderRadius: 6,
            border: '1px solid #334155',
            background: autoScroll ? '#064e3b' : '#1e293b',
            color: '#e2e8f0',
            cursor: 'pointer',
            fontSize: 10,
          }}
        >
          {autoScroll ? '↓ Follow' : '↓ Manual'}
        </button>

        <button
          type="button"
          onClick={() => void handleFetchSnapshot()}
          style={{
            padding: '4px 8px',
            borderRadius: 6,
            border: '1px solid #0e7490',
            background: '#083344',
            color: '#a5f3fc',
            cursor: 'pointer',
            fontSize: 10,
          }}
        >
          BE + CDP Snap
        </button>

        <button
          type="button"
          onClick={() => void handleCopyMarkdown()}
          style={{
            padding: '4px 8px',
            borderRadius: 6,
            border: '1px solid #4338ca',
            background: '#1e1b4b',
            color: '#c7d2fe',
            cursor: 'pointer',
            fontSize: 10,
          }}
        >
          {copyFeedback || 'Copy MD'}
        </button>

        <button
          type="button"
          onClick={() => void handleExportJson()}
          style={{
            padding: '4px 8px',
            borderRadius: 6,
            border: '1px solid #047857',
            background: '#064e3b',
            color: '#a7f3d0',
            cursor: 'pointer',
            fontSize: 10,
          }}
        >
          Export JSON
        </button>

        <button
          type="button"
          onClick={() => {
            setSelectedId(null);
            setBeSnapshotPreview(null);
            void devTelemetryStore.clearAll();
          }}
          style={{
            padding: '4px 8px',
            borderRadius: 6,
            border: '1px solid #475569',
            background: '#1e293b',
            color: '#cbd5e1',
            cursor: 'pointer',
            fontSize: 10,
          }}
        >
          Clear
        </button>

        <button
          type="button"
          onClick={() => setExpanded(false)}
          style={{
            padding: '4px 8px',
            borderRadius: 6,
            border: '1px solid #475569',
            background: '#1e293b',
            color: '#f8fafc',
            cursor: 'pointer',
            fontWeight: 700,
          }}
        >
          ✕
        </button>
      </div>

      {/* Main Split Pane */}
      <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
        {/* Left Timeline */}
        <div
          ref={listRef}
          style={{
            flex: '1 1 56%',
            overflowY: 'auto',
            borderRight: '1px solid #1e293b',
            padding: 6,
          }}
        >
          {filteredEvents.length === 0 ? (
            <div style={{ padding: 24, textAlign: 'center', color: '#64748b' }}>
              No telemetry events match the current filter.
            </div>
          ) : (
            filteredEvents.map((ev) => {
              const isSelected = selectedEvent?.id === ev.id && beSnapshotPreview === null;
              const sevColor =
                ev.severity === 'error' ? '#fda4af' : ev.severity === 'warn' ? '#fcd34d' : '#cbd5e1';
              return (
                <div
                  key={ev.id}
                  onClick={() => {
                    setBeSnapshotPreview(null);
                    setSelectedId(ev.id);
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '4px 6px',
                    borderRadius: 5,
                    cursor: 'pointer',
                    background: isSelected
                      ? '#172554'
                      : ev.severity === 'error'
                        ? 'rgba(136, 19, 55, 0.25)'
                        : 'transparent',
                    borderBottom: '1px solid rgba(30, 41, 59, 0.45)',
                  }}
                >
                  <span style={{ color: '#64748b', flexShrink: 0 }}>
                    {ev.timestamp.slice(11, 23)}
                  </span>
                  <span
                    style={{
                      ...sourceBadgeStyle(ev.source),
                      fontSize: 9,
                      padding: '1px 5px',
                      borderRadius: 4,
                      flexShrink: 0,
                      fontWeight: 700,
                    }}
                  >
                    {ev.source}
                  </span>
                  <span
                    style={{
                      color: sevColor,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      flex: 1,
                    }}
                    title={ev.title}
                  >
                    {ev.title}
                  </span>
                  {ev.durationMs !== undefined && (
                    <span style={{ color: '#38bdf8', flexShrink: 0 }}>{ev.durationMs}ms</span>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Right Detail Inspector */}
        <div
          style={{
            flex: '1 1 44%',
            overflowY: 'auto',
            background: '#020617',
            padding: 10,
          }}
        >
          {beSnapshotPreview !== null ? (
            <>
              <div style={{ fontWeight: 700, color: '#67e8f9', marginBottom: 6 }}>
                Backend + Chrome CDP (:9222) Live Snapshot
              </div>
              <pre
                style={{
                  margin: 0,
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                  color: '#cbd5e1',
                  fontSize: 11,
                  lineHeight: 1.45,
                }}
              >
                {JSON.stringify(beSnapshotPreview, null, 2)}
              </pre>
            </>
          ) : selectedEvent ? (
            <>
              <div style={{ fontWeight: 700, color: '#f8fafc', marginBottom: 4 }}>
                {selectedEvent.title}
              </div>
              <div style={{ color: '#94a3b8', marginBottom: 8, fontSize: 10 }}>
                <span>{selectedEvent.source}</span> • <span>{selectedEvent.category}</span>
                {selectedEvent.traceId ? ` • trace=${selectedEvent.traceId}` : ''}
                {selectedEvent.statusCode !== undefined ? ` • HTTP ${selectedEvent.statusCode}` : ''}
              </div>
              <pre
                style={{
                  margin: 0,
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                  color: '#cbd5e1',
                  fontSize: 11,
                  lineHeight: 1.45,
                }}
              >
                {JSON.stringify(selectedEvent.payload ?? { timestamp: selectedEvent.timestamp }, null, 2)}
              </pre>
            </>
          ) : (
            <div style={{ color: '#64748b', padding: 12 }}>
              Select an event row on the left or click &quot;BE + CDP Snap&quot; to inspect payloads.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
