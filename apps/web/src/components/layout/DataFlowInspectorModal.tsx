import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../lib/api';
import { useStudio } from '../../context/StudioContext';
import { Activity, CheckCircle2, Loader2, RefreshCw, Wrench, X, AlertTriangle } from 'lucide-react';

interface DataFlowInspectorModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const DataFlowInspectorModal: React.FC<DataFlowInspectorModalProps> = ({ isOpen, onClose }) => {
  const { project, addToast, refreshProject } = useStudio();
  const [statusData, setStatusData] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [repairingAction, setRepairingAction] = useState<string | null>(null);

  const loadStatus = async () => {
    if (!project) return;
    setIsLoading(true);
    try {
      const data = await api.getPipelineStatus(project.id);
      setStatusData(data);
    } catch (err: any) {
      addToast(`Inspector failed: ${err?.message || String(err)}`, 'error');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen && project?.id) {
      loadStatus();
    }
  }, [isOpen, project?.id]);

  if (!isOpen || !project) return null;

  const inspector = statusData?.inspector;
  const counts = statusData?.counts || { scenes: 0, shots: 0, visualAssets: 0, audioAssets: 0, timelineClips: 0 };

  const stages = [
    {
      num: 1,
      title: 'Project Specs & Aspect Ratio',
      ready: Boolean(inspector?.projectSpecs?.ready),
      pct: inspector?.projectSpecs?.ready ? 100 : 0,
      detail: `${project.title} • ${project.aspectRatio} • ${project.productionMedium}`,
      action: null as null | 'RECOMPILE_SAFE_PROMPTS' | 'FILL_MISSING_MEDIA' | 'SYNC_TIMELINE' | 'RENDER_MASTER',
      actionLabel: '',
    },
    {
      num: 2,
      title: 'Screenplay',
      ready: Boolean(inspector?.screenplayReady),
      pct: inspector?.screenplayReady ? 100 : 0,
      detail: inspector?.screenplayReady ? 'Screenplay persisted in Project masteringProfile' : 'No screenplay generated yet',
      action: null,
      actionLabel: '',
    },
    {
      num: 3,
      title: 'Vault Bible Entities',
      ready: (inspector?.vaultBible?.characters || 0) + (inspector?.vaultBible?.locations || 0) > 0,
      pct: (inspector?.vaultBible?.characters || 0) + (inspector?.vaultBible?.locations || 0) > 0 ? 100 : 0,
      detail: `Characters: ${inspector?.vaultBible?.characters || 0} | Locations: ${inspector?.vaultBible?.locations || 0} | Props: ${inspector?.vaultBible?.props || 0} | Voices: ${inspector?.vaultBible?.voiceProfiles || 0}`,
      action: null,
      actionLabel: '',
    },
    {
      num: 4,
      title: 'Bound Storyboard Shots',
      ready: counts.shots > 0 && (inspector?.storyboard?.compiledShots || 0) === counts.shots,
      pct: counts.shots > 0 ? Math.round(((inspector?.storyboard?.compiledShots || 0) / counts.shots) * 100) : 0,
      detail: `${counts.scenes} Scene(s), ${counts.shots} Shot(s), ${inspector?.storyboard?.compiledShots || 0} Policy-Safe Compiled`,
      action: 'RECOMPILE_SAFE_PROMPTS' as const,
      actionLabel: 'Recompile Safe Prompts',
    },
    {
      num: 5,
      title: 'MinIO Visual & Audio Assets',
      ready: counts.shots > 0 && counts.visualAssets >= counts.shots,
      pct: counts.shots > 0 ? Math.min(100, Math.round((counts.visualAssets / counts.shots) * 100)) : 0,
      detail: `Visuals: ${counts.visualAssets} | Audio Stems: ${counts.audioAssets}`,
      action: 'FILL_MISSING_MEDIA' as const,
      actionLabel: 'Fill Missing Media',
    },
    {
      num: 6,
      title: 'NLE Timeline & Master Render',
      ready: counts.timelineClips > 0 && Boolean(inspector?.timelineAndMaster?.masterExportUrl),
      pct: counts.timelineClips > 0 ? (inspector?.timelineAndMaster?.masterExportUrl ? 100 : 50) : 0,
      detail: `Timeline Clips: ${counts.timelineClips} | Master: ${inspector?.timelineAndMaster?.latestExportStatus || 'NONE'}`,
      action: counts.timelineClips === 0 ? ('SYNC_TIMELINE' as const) : ('RENDER_MASTER' as const),
      actionLabel: counts.timelineClips === 0 ? 'Sync Timeline' : 'Render Master MP4',
    },
  ];

  const handleRepair = async (action: 'RECOMPILE_SAFE_PROMPTS' | 'FILL_MISSING_MEDIA' | 'SYNC_TIMELINE' | 'RENDER_MASTER') => {
    setRepairingAction(action);
    try {
      const res = await api.repairPipelineStage(project.id, action);
      addToast(`Repair (${action}): ${res.status}`, 'success');
      window.dispatchEvent(new CustomEvent('cinecraft:project-updated'));
      await refreshProject();
      await loadStatus();
    } catch (err: any) {
      addToast(`Repair failed: ${err?.message || String(err)}`, 'error');
    } finally {
      setRepairingAction(null);
    }
  };

  return createPortal(
    <div
      data-testid="data-flow-inspector-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md"
    >
      <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-2xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2 text-cyan-400">
            <Activity className="w-4 h-4" />
            <h3 className="text-sm font-bold text-slate-100">6-Stage Data Flow Inspector & Server Repair</h3>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadStatus}
              disabled={isLoading}
              className="p-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-xs"
              title="Refresh Diagnostics"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
            <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-200 p-1">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="space-y-2.5">
          {stages.map((st) => (
            <div key={st.num} className="p-3 bg-slate-950/80 border border-slate-800 rounded-xl space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {st.ready ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                  )}
                  <span className="text-xs font-semibold text-slate-100">
                    {st.num}. {st.title}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-mono text-cyan-400">{st.pct}%</span>
                  {st.action && (
                    <button
                      type="button"
                      data-testid={`repair-btn-${st.action}`}
                      disabled={repairingAction !== null}
                      onClick={() => handleRepair(st.action!)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/40 text-cyan-300 rounded-lg text-[10px] font-semibold disabled:opacity-50"
                    >
                      {repairingAction === st.action ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Wrench className="w-3 h-3" />
                      )}
                      {st.actionLabel}
                    </button>
                  )}
                </div>
              </div>
              <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                <div className="h-full bg-cyan-400 transition-all" style={{ width: `${st.pct}%` }} />
              </div>
              <p className="text-[11px] text-slate-400 font-mono">{st.detail}</p>
            </div>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
};
