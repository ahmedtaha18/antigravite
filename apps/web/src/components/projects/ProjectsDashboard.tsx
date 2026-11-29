import React, { useState, useEffect } from 'react';
import { Project, ProductionMedium } from '../../types';
import { api } from '../../lib/api';
import { NewProjectModal } from './NewProjectModal';
import { useAuth } from '../../context/AuthContext';
import {
  Film,
  Plus,
  Loader2,
  Calendar,
  DollarSign,
  Clapperboard,
  Trash2,
  KeyRound,
  LogOut,
  Sparkles,
  ArrowRight,
} from 'lucide-react';

interface ProjectsDashboardProps {
  onSelectProject: (project: Project) => void;
  onOpenSettings: () => void;
}

export const ProjectsDashboard: React.FC<ProjectsDashboardProps> = ({ onSelectProject, onOpenSettings }) => {
  const { user, logout } = useAuth();
  const [projects, setProjects] = useState<Project[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    loadProjects();
  }, []);

  const loadProjects = async () => {
    setIsLoading(true);
    try {
      const list = await api.listProjects();
      setProjects(list);
    } catch (err: any) {
      console.error('Failed to load projects:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleDelete = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    if (!confirm('Are you sure you want to delete this project and all associated assets?')) return;
    setDeletingId(id);
    try {
      await api.deleteProject(id);
      setProjects((prev) => prev.filter((p) => p.id !== id));
    } catch (err: any) {
      alert(`Failed to delete project: ${err.message}`);
    } finally {
      setDeletingId(null);
    }
  };

  const getMediumBadge = (medium: ProductionMedium) => {
    switch (medium) {
      case ProductionMedium.PHOTOREALISTIC_CINEMA:
        return { label: 'Live-Action 35mm', color: 'text-amber-400 bg-amber-950/60 border-amber-500/30' };
      case ProductionMedium.ANIMATION_3D:
        return { label: '3D CGI Feature', color: 'text-cyan-400 bg-cyan-950/60 border-cyan-500/30' };
      case ProductionMedium.ANIME_2D:
        return { label: 'Anime 2D Style', color: 'text-pink-400 bg-pink-950/60 border-pink-500/30' };
      case ProductionMedium.CARTOON_2D:
        return { label: '2D Hand-Drawn', color: 'text-emerald-400 bg-emerald-950/60 border-emerald-500/30' };
      case ProductionMedium.STOP_MOTION_CLAY:
        return { label: 'Claymation Stop-Motion', color: 'text-orange-400 bg-orange-950/60 border-orange-500/30' };
      case ProductionMedium.HYBRID_MIXED:
      default:
        return { label: 'Hybrid Mixed', color: 'text-violet-400 bg-violet-950/60 border-violet-500/30' };
    }
  };

  return (
    <div className="min-h-screen bg-[#07090f] text-slate-100 flex flex-col">
      {/* Top Navigation */}
      <header className="h-16 border-b border-slate-800/80 px-8 flex items-center justify-between bg-slate-950/50 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-cyan-500 to-blue-600 flex items-center justify-center shadow-lg shadow-cyan-500/20 font-black text-sm">
            C
          </div>
          <div>
            <h1 className="text-sm font-bold tracking-tight text-slate-100">CineCraft Studio</h1>
            <p className="text-[10px] text-slate-400 font-mono">Production Workstation Hub</p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={onOpenSettings}
            className="flex items-center gap-2 px-3 py-1.5 text-xs text-slate-300 hover:text-slate-100 hover:bg-slate-800/80 rounded-lg border border-slate-800 transition-colors"
          >
            <KeyRound className="w-3.5 h-3.5 text-amber-400" />
            <span>AI Provider Vault</span>
          </button>

          <div className="h-4 w-px bg-slate-800" />

          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-400">Director:</span>
            <span className="font-semibold text-slate-200">{user?.fullName}</span>
          </div>

          <button
            onClick={logout}
            className="p-1.5 text-slate-500 hover:text-rose-400 transition-colors rounded-lg hover:bg-slate-800"
            title="Log Out"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Hub Area */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-8">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-8">
          <div>
            <h2 className="text-xl font-bold tracking-tight text-slate-100">Film Projects & Workstations</h2>
            <p className="text-xs text-slate-400 mt-1">
              Select an active production or launch a new cinematic project with Smart Presets.
            </p>
          </div>

          <button
            onClick={() => setIsModalOpen(true)}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white text-xs font-semibold rounded-xl shadow-lg shadow-cyan-500/20 transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            New Film Project
          </button>
        </div>

        {/* Project Cards Grid */}
        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-28 text-slate-500 text-xs gap-3">
            <Loader2 className="w-8 h-8 animate-spin text-cyan-500" />
            Loading director productions...
          </div>
        ) : projects.length === 0 ? (
          <div className="py-24 text-center border-2 border-dashed border-slate-800 rounded-3xl bg-slate-950/40 p-12">
            <Film className="w-12 h-12 text-slate-600 mx-auto mb-4" />
            <h3 className="text-base font-semibold text-slate-200">No Projects Created Yet</h3>
            <p className="text-xs text-slate-400 max-w-sm mx-auto mt-1 mb-6 leading-relaxed">
              Launch your first cinematic production using our pre-tuned 35mm film, 3D animation, or Anime presets.
            </p>
            <button
              onClick={() => setIsModalOpen(true)}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold rounded-xl transition-colors"
            >
              <Sparkles className="w-4 h-4" /> Initialize First Project
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {projects.map((proj) => {
              const badge = getMediumBadge(proj.productionMedium);
              const budgetCap = Number(proj.budgetCapUSD) || 10;
              const spend = Number(proj.currentSpendUSD) || 0;
              const utilPercent = Math.min(100, (spend / budgetCap) * 100);

              return (
                <div
                  key={proj.id}
                  onClick={() => onSelectProject(proj)}
                  className="group relative bg-slate-900/80 hover:bg-slate-900 border border-slate-800 hover:border-cyan-500/50 rounded-2xl p-6 shadow-xl hover:shadow-2xl hover:shadow-cyan-500/10 cursor-pointer transition-all duration-200 flex flex-col justify-between"
                >
                  <div>
                    {/* Header: Medium badge and aspect ratio */}
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${badge.color}`}>
                        {badge.label}
                      </span>
                      <span className="text-[10px] font-mono text-slate-400 bg-slate-800 px-2 py-0.5 rounded">
                        {proj.aspectRatio.replace('_', ' ')}
                      </span>
                    </div>

                    <h3 className="text-base font-bold text-slate-100 group-hover:text-cyan-400 transition-colors line-clamp-1">
                      {proj.title}
                    </h3>
                    <p className="text-xs text-cyan-300/80 font-medium mt-0.5">{proj.genre}</p>

                    {proj.logline && (
                      <p className="text-xs text-slate-400 line-clamp-2 mt-2 leading-relaxed">
                        {proj.logline}
                      </p>
                    )}
                  </div>

                  <div className="mt-6 pt-4 border-t border-slate-800/80 space-y-3">
                    {/* FinOps Spend Meter */}
                    <div>
                      <div className="flex items-center justify-between text-[11px] mb-1">
                        <span className="text-slate-400 flex items-center gap-1">
                          <DollarSign className="w-3 h-3 text-emerald-400" /> AI Spend Meter
                        </span>
                        <span className="font-mono text-slate-300">
                          ${spend.toFixed(2)} / ${budgetCap.toFixed(2)}
                        </span>
                      </div>
                      <div className="w-full bg-slate-800 rounded-full h-1.5 overflow-hidden">
                        <div
                          className={`h-full transition-all ${
                            utilPercent > 80 ? 'bg-amber-400' : 'bg-emerald-400'
                          }`}
                          style={{ width: `${utilPercent}%` }}
                        />
                      </div>
                    </div>

                    {/* Footer Actions */}
                    <div className="flex items-center justify-between pt-1">
                      <span className="text-[11px] text-slate-500 flex items-center gap-1">
                        <Calendar className="w-3 h-3" />
                        {new Date(proj.updatedAt).toLocaleDateString()}
                      </span>

                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={(e) => handleDelete(e, proj.id)}
                          disabled={deletingId === proj.id}
                          className="p-1.5 text-slate-500 hover:text-rose-400 transition-colors rounded-lg hover:bg-slate-800"
                          title="Delete Project"
                        >
                          {deletingId === proj.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-cyan-400 group-hover:translate-x-0.5 transition-transform">
                          Enter Studio <ArrowRight className="w-3.5 h-3.5" />
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      <NewProjectModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onProjectCreated={(newProj) => {
          setProjects((prev) => [newProj, ...prev]);
          onSelectProject(newProj);
        }}
      />
    </div>
  );
};
