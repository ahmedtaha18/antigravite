import React, { useState, useEffect } from 'react';
import { SmartPreset, ProductionMedium, AspectRatio } from '../../types';
import { api } from '../../lib/api';
import { X, Sparkles, Film, Check, Loader2 } from 'lucide-react';

interface NewProjectModalProps {
  isOpen: boolean;
  onClose: () => void;
  onProjectCreated: (project: any) => void;
}

export const NewProjectModal: React.FC<NewProjectModalProps> = ({ isOpen, onClose, onProjectCreated }) => {
  const [presets, setPresets] = useState<SmartPreset[]>([]);
  const [selectedPreset, setSelectedPreset] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [genre, setGenre] = useState('');
  const [logline, setLogline] = useState('');
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>(AspectRatio.CINEMASCOPE_239);
  const [productionMedium, setProductionMedium] = useState<ProductionMedium>(ProductionMedium.PHOTOREALISTIC_CINEMA);
  const [budgetCapUSD, setBudgetCapUSD] = useState('25.00');
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      api.getPresets().then((data) => {
        setPresets(data);
        if (data.length > 0) {
          applyPreset(data[0]);
        }
      }).catch(() => {});
    }
  }, [isOpen]);

  const applyPreset = (preset: SmartPreset) => {
    setSelectedPreset(preset.id);
    setAspectRatio(preset.aspectRatio);
    setProductionMedium(preset.productionMedium);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !genre.trim()) return;

    setIsCreating(true);
    setError(null);
    try {
      const created = await api.createProject({
        title: title.trim(),
        genre: genre.trim(),
        logline: logline.trim() || undefined,
        aspectRatio,
        productionMedium,
        presetId: selectedPreset || undefined,
        budgetCapUSD: parseFloat(budgetCapUSD) || 25.00,
      });
      onProjectCreated(created);
      onClose();
    } catch (err: any) {
      setError(err.message || 'Failed to create project');
    } finally {
      setIsCreating(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-in fade-in duration-150">
      <div className="relative w-full max-w-2xl bg-slate-900 border border-slate-700/80 rounded-2xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-slate-950/40">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-cyan-500/10 border border-cyan-500/20 text-cyan-400">
              <Film className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-100">Initialize New Film Project</h3>
              <p className="text-xs text-slate-400">Choose a smart style preset or configure custom parameters</p>
            </div>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-200 transition-colors">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-6 overflow-y-auto">
          {error && (
            <div className="p-3 bg-rose-950/60 border border-rose-500/30 rounded-xl text-xs text-rose-300">
              {error}
            </div>
          )}

          {/* Smart Production Presets Carousel */}
          <div>
            <label className="flex items-center justify-between text-xs font-semibold text-slate-300 mb-2.5">
              <span>Smart Production Style Presets</span>
              <span className="text-[11px] text-cyan-400 font-normal flex items-center gap-1">
                <Sparkles className="w-3 h-3" /> Auto-configures medium & engine defaults
              </span>
            </label>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {presets.map((preset) => {
                const isSelected = selectedPreset === preset.id;
                return (
                  <div
                    key={preset.id}
                    onClick={() => applyPreset(preset)}
                    className={`p-3.5 rounded-xl border cursor-pointer transition-all ${
                      isSelected
                        ? 'bg-cyan-950/40 border-cyan-500 shadow-md shadow-cyan-500/10'
                        : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-xs font-bold text-slate-100">{preset.name}</span>
                      {isSelected && <Check className="w-4 h-4 text-cyan-400" />}
                    </div>
                    <p className="text-[11px] text-slate-400 line-clamp-2 leading-relaxed">
                      {preset.description}
                    </p>
                    <div className="flex items-center gap-2 mt-2.5 text-[10px] font-mono text-cyan-300">
                      <span className="px-1.5 py-0.5 bg-slate-800 rounded">{preset.aspectRatio}</span>
                      <span className="px-1.5 py-0.5 bg-slate-800 rounded">{preset.productionMedium}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Project Title</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Neon Horizon: 2099"
                className="w-full px-3.5 py-2.5 bg-slate-950/80 border border-slate-700/80 rounded-xl text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/50 focus:border-cyan-500 transition-all font-semibold"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Film Genre</label>
              <input
                type="text"
                required
                value={genre}
                onChange={(e) => setGenre(e.target.value)}
                placeholder="e.g. Cyberpunk Noir Drama"
                className="w-full px-3.5 py-2.5 bg-slate-950/80 border border-slate-700/80 rounded-xl text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/50 focus:border-cyan-500 transition-all"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Logline / Premise</label>
            <textarea
              rows={2}
              value={logline}
              onChange={(e) => setLogline(e.target.value)}
              placeholder="In a neon-drenched metropolis, a rogue android detective investigates an impossible memory heist."
              className="w-full px-3.5 py-2.5 bg-slate-950/80 border border-slate-700/80 rounded-xl text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/50 focus:border-cyan-500 transition-all resize-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Aspect Ratio</label>
              <select
                value={aspectRatio}
                onChange={(e) => setAspectRatio(e.target.value as AspectRatio)}
                className="w-full px-3 py-2.5 bg-slate-950/80 border border-slate-700/80 rounded-xl text-xs text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500/50"
              >
                <option value={AspectRatio.CINEMASCOPE_239}>2.39:1 CinemaScope</option>
                <option value={AspectRatio.WIDESCREEN_169}>16:9 Widescreen</option>
                <option value={AspectRatio.VERTICAL_916}>9:16 Vertical Video</option>
                <option value={AspectRatio.ACADEMY_43}>4:3 Classic Academy</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Production Medium</label>
              <select
                value={productionMedium}
                onChange={(e) => setProductionMedium(e.target.value as ProductionMedium)}
                className="w-full px-3 py-2.5 bg-slate-950/80 border border-slate-700/80 rounded-xl text-xs text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500/50"
              >
                <option value={ProductionMedium.PHOTOREALISTIC_CINEMA}>Photorealistic Cinema</option>
                <option value={ProductionMedium.ANIMATION_3D}>Animation 3D</option>
                <option value={ProductionMedium.ANIME_2D}>Anime 2D</option>
                <option value={ProductionMedium.CARTOON_2D}>Cartoon 2D</option>
                <option value={ProductionMedium.STOP_MOTION_CLAY}>Stop Motion Clay</option>
                <option value={ProductionMedium.HYBRID_MIXED}>Hybrid Mixed</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Initial Budget Cap ($)</label>
              <input
                type="number"
                step="5.00"
                min="5"
                value={budgetCapUSD}
                onChange={(e) => setBudgetCapUSD(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-950/80 border border-slate-700/80 rounded-xl text-xs text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500/50 font-mono"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-400 hover:text-slate-200 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isCreating || !title.trim() || !genre.trim()}
              className="inline-flex items-center gap-2 px-6 py-2.5 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white text-xs font-semibold rounded-xl shadow-lg shadow-cyan-500/20 disabled:opacity-50 transition-all"
            >
              {isCreating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Film className="w-4 h-4" />}
              Create & Launch Studio
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
