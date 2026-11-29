import React from 'react';
import { useStudio, TrackedJob } from '../../context/StudioContext';
import { Loader2, CheckCircle2, XCircle, Sparkles, Film, ExternalLink, Trash2 } from 'lucide-react';

export const ActivityDock: React.FC<{ isOpen: boolean; onClose: () => void }> = ({ isOpen, onClose }) => {
  const { trackedJobs, removeTrackedJob } = useStudio();

  if (!isOpen) return null;

  return (
    <div className="absolute top-14 right-4 w-96 max-h-[480px] bg-slate-900/95 border border-slate-700/80 rounded-xl shadow-2xl backdrop-blur-xl z-50 flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
      <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800 bg-slate-950/50">
        <div className="flex items-center gap-2">
          <div className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse" />
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-200">
            Live AI & Render Engine
          </span>
        </div>
        <span className="text-[11px] font-mono text-slate-400 bg-slate-800/80 px-2 py-0.5 rounded">
          {trackedJobs.length} Tasks
        </span>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-slate-800/60 p-2">
        {trackedJobs.length === 0 ? (
          <div className="py-12 text-center text-slate-500 text-xs">
            No active or recent render jobs.
          </div>
        ) : (
          trackedJobs.map((job) => (
            <div key={job.id} className="p-3 hover:bg-slate-800/30 rounded-lg transition-colors">
              <div className="flex items-start justify-between gap-2 mb-1.5">
                <div className="flex items-center gap-2 min-w-0">
                  {job.type === 'AI_JOB' ? (
                    <Sparkles className="w-4 h-4 text-violet-400 shrink-0" />
                  ) : (
                    <Film className="w-4 h-4 text-cyan-400 shrink-0" />
                  )}
                  <span className="text-xs font-medium text-slate-200 truncate">{job.title}</span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {job.status === 'COMPLETED' ? (
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-emerald-400 bg-emerald-950/60 border border-emerald-500/20 px-1.5 py-0.5 rounded">
                      <CheckCircle2 className="w-3 h-3" /> Done
                    </span>
                  ) : job.status === 'FAILED' ? (
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-rose-400 bg-rose-950/60 border border-rose-500/20 px-1.5 py-0.5 rounded">
                      <XCircle className="w-3 h-3" /> Failed
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-cyan-400 bg-cyan-950/60 border border-cyan-500/20 px-1.5 py-0.5 rounded">
                      <Loader2 className="w-3 h-3 animate-spin" /> {job.status}
                    </span>
                  )}
                  <button
                    onClick={() => removeTrackedJob(job.id)}
                    className="text-slate-500 hover:text-slate-300 p-1 transition-colors"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>

              {/* Progress bar */}
              <div className="w-full bg-slate-800 rounded-full h-1.5 overflow-hidden my-2">
                <div
                  className={`h-full transition-all duration-300 ${
                    job.status === 'COMPLETED'
                      ? 'bg-emerald-400'
                      : job.status === 'FAILED'
                      ? 'bg-rose-500'
                      : 'bg-gradient-to-r from-cyan-500 to-violet-500'
                  }`}
                  style={{ width: `${Math.max(5, job.progress)}%` }}
                />
              </div>

              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>{job.progress}% Complete</span>
                {job.outputUrl && (
                  <a
                    href={job.outputUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-cyan-400 hover:text-cyan-300 transition-colors font-medium"
                  >
                    View Output <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
