import React, { useState } from 'react';
import { useStudio } from '../../context/StudioContext';
import { api } from '../../lib/api';
import { BookmarkPlus, Loader2, X, Sparkles } from 'lucide-react';

export const SnapshotModal: React.FC = () => {
  const { project, isSnapshotModalOpen, setSnapshotModalOpen, addToast, refreshProject } = useStudio();
  const [versionTag, setVersionTag] = useState('');
  const [description, setDescription] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (!isSnapshotModalOpen || !project) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!versionTag.trim()) return;

    setIsSubmitting(true);
    try {
      await api.createProjectVersion(project.id, {
        versionTag: versionTag.trim(),
        description: description.trim() || undefined,
      });
      addToast(`Immutable milestone "${versionTag}" snapshot created!`, 'success');
      await refreshProject();
      setSnapshotModalOpen(false);
      setVersionTag('');
      setDescription('');
    } catch (err: any) {
      addToast(`Failed to create snapshot: ${err.message}`, 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-in fade-in duration-150">
      <div className="relative w-full max-w-md bg-slate-900 border border-slate-700/80 rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-slate-950/40">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-cyan-500/10 border border-cyan-500/20 text-cyan-400">
              <BookmarkPlus className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-100">Freeze Milestone Snapshot</h3>
              <p className="text-xs text-slate-400">Create immutable point-in-time backup</p>
            </div>
          </div>
          <button
            onClick={() => setSnapshotModalOpen(false)}
            className="text-slate-400 hover:text-slate-200 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Milestone Version Tag
            </label>
            <input
              type="text"
              required
              value={versionTag}
              onChange={(e) => setVersionTag(e.target.value)}
              placeholder="e.g. v1.0.0-rough-cut or scene-3-approved"
              className="w-full px-3.5 py-2.5 bg-slate-950/80 border border-slate-700/80 rounded-lg text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/50 focus:border-cyan-500 transition-all font-mono"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Milestone Notes / Changelog
            </label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Summary of changes: approved character turns, rough-cut timing locked, etc."
              className="w-full px-3.5 py-2.5 bg-slate-950/80 border border-slate-700/80 rounded-lg text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/50 focus:border-cyan-500 transition-all resize-none"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setSnapshotModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-400 hover:text-slate-200 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !versionTag.trim()}
              className="inline-flex items-center gap-2 px-5 py-2 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white text-xs font-semibold rounded-lg shadow-lg shadow-cyan-500/20 disabled:opacity-50 transition-all"
            >
              {isSubmitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
              Freeze Snapshot
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
