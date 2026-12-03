import React, { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { useStudio } from '../../context/StudioContext';
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FolderSync,
  Loader2,
  RefreshCw,
  XCircle,
} from 'lucide-react';

export const WatchFolderBar: React.FC = () => {
  const { addToast, notifyTimelineChanged, refreshProject } = useStudio();
  const [status, setStatus] = useState<Awaited<ReturnType<typeof api.getWatchIngestStatus>> | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const lastTopIdRef = useRef<string | null>(null);

  const fetchStatus = async (announceNew = false) => {
    try {
      const next = await api.getWatchIngestStatus();
      const topId = next.recentIngests[0]?.id ?? null;
      if (announceNew && topId && topId !== lastTopIdRef.current) {
        addToast(`Auto-ingested "${next.recentIngests[0].filename}" to MinIO S3!`, 'success');
        notifyTimelineChanged();
        void refreshProject();
        window.dispatchEvent(
          new CustomEvent('cinecraft:watch-ingest-completed', {
            detail: {
              record: next.recentIngests[0],
              activeTarget: next.activeTarget,
            },
          }),
        );
      }
      lastTopIdRef.current = topId;
      setStatus(next);
    } catch {
      // Ignore transient polling errors
    }
  };

  useEffect(() => {
    void fetchStatus(false);
    const onUpdated = () => void fetchStatus(false);
    window.addEventListener('cinecraft:watch-ingest-updated', onUpdated);
    const timer = setInterval(() => {
      void fetchStatus(true);
    }, 5000);
    return () => {
      window.removeEventListener('cinecraft:watch-ingest-updated', onUpdated);
      clearInterval(timer);
    };
  }, []);

  const handleToggle = async () => {
    if (!status) return;
    try {
      const next = await api.updateWatchIngestConfig({ enabled: !status.enabled });
      setStatus(next);
      addToast(`Watch-Folder Auto-Ingest ${next.enabled ? 'enabled' : 'paused'}.`, 'info');
    } catch (err: any) {
      addToast(`Toggle failed: ${err?.message || err}`, 'error');
    }
  };

  const handleClearTarget = async () => {
    try {
      const next = await api.updateWatchIngestConfig({ clearTarget: true });
      setStatus(next);
      addToast('Cleared armed Watch-Folder target.', 'info');
    } catch (err: any) {
      addToast(`Clear failed: ${err?.message || err}`, 'error');
    }
  };

  const handleScanNow = async () => {
    setIsScanning(true);
    try {
      const res = await api.scanWatchIngest();
      setStatus(res);
      if (res.ingestedThisScan?.length > 0) {
        addToast(`Ingested ${res.ingestedThisScan.length} file(s) from Watch-Folder!`, 'success');
        notifyTimelineChanged();
        void refreshProject();
        window.dispatchEvent(new CustomEvent('cinecraft:watch-ingest-completed'));
      } else {
        addToast('Watch-Folder scanned — no new files ready.', 'info');
      }
    } catch (err: any) {
      addToast(`Scan failed: ${err?.message || err}`, 'error');
    } finally {
      setIsScanning(false);
    }
  };

  if (!status) return null;

  return (
    <div
      data-testid="watch-folder-bar"
      className="bg-slate-950/90 border-b border-slate-800/80 px-4 py-1.5 text-[11px] text-slate-300 select-none"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={handleToggle}
            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border font-mono text-[10px] font-bold transition-colors ${
              status.enabled
                ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300'
                : 'bg-slate-900 border-slate-700 text-slate-400'
            }`}
            title="Toggle Watch-Folder Auto-Ingest"
          >
            <FolderSync className="w-3 h-3" />
            <span>Bridge: {status.enabled ? 'WATCHING' : 'PAUSED'}</span>
          </button>

          <span className="font-mono text-[10px] text-slate-400 truncate max-w-[280px]" title={status.watchDir}>
            {status.watchDir}
          </span>

          {status.activeTarget ? (
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-cyan-950/60 border border-cyan-500/30 text-cyan-200 text-[10px] font-medium">
              Armed: {status.activeTarget.targetLabel || status.activeTarget.targetType} ({status.activeTarget.targetType})
              <button
                type="button"
                onClick={handleClearTarget}
                className="text-cyan-400 hover:text-rose-400"
                title="Clear armed target"
              >
                <XCircle className="w-3 h-3" />
              </button>
            </span>
          ) : (
            <span className="text-[10px] text-slate-500">No target armed (drops go to Media Bin when armed)</span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="watch-scan-now-btn"
            onClick={handleScanNow}
            disabled={isScanning}
            className="inline-flex items-center gap-1 px-2.5 py-0.5 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-md text-[10px] font-semibold text-slate-200"
          >
            {isScanning ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3 text-cyan-400" />}
            Scan Now
          </button>

          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex items-center gap-1 px-2 py-0.5 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-md text-[10px] text-slate-300"
          >
            <span>Feed ({status.recentIngests.length})</span>
            {expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="mt-2 pt-2 border-t border-slate-800/80 max-h-40 overflow-y-auto space-y-1.5">
          {status.recentIngests.length === 0 ? (
            <div className="text-[11px] text-slate-500 font-mono">
              Drop exported PNG/JPEG/WebP/MP4/WebM/MP3/WAV files into {status.watchDir} for automatic MinIO S3 ingest.
            </div>
          ) : (
            status.recentIngests.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-3 px-2.5 py-1.5 bg-slate-900/80 border border-slate-800 rounded-lg"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-emerald-400 font-mono text-[10px]">{item.mimeType}</span>
                  <span className="text-slate-100 font-medium truncate">{item.filename}</span>
                  <span className="text-[10px] text-slate-400">
                    via {item.sourceTool}
                    {item.boundTarget?.targetLabel ? ` → ${item.boundTarget.targetLabel}` : ''}
                  </span>
                </div>
                <a
                  href={item.publicUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[10px] text-cyan-400 hover:text-cyan-300 shrink-0"
                >
                  <span>MinIO Asset</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
