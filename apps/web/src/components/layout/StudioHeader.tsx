import React, { useState } from 'react';
import { useStudio, StudioStage } from '../../context/StudioContext';
import { useAuth } from '../../context/AuthContext';
import { ActivityDock } from './ActivityDock';
import { DataFlowInspectorModal } from './DataFlowInspectorModal';
import {
  Activity,
  Film,
  BookOpen,
  FolderOpen,
  Clapperboard,
  Sliders,
  CheckCircle2,
  DollarSign,
  BookmarkPlus,
  Loader2,
  KeyRound,
  LogOut,
  ChevronLeft,
  ChevronDown,
  Sparkles,
} from 'lucide-react';

interface StudioHeaderProps {
  onBackToProjects: () => void;
  onOpenSettings: () => void;
}

export const StudioHeader: React.FC<StudioHeaderProps> = ({ onBackToProjects, onOpenSettings }) => {
  const { project, activeStage, setActiveStage, trackedJobs, setSnapshotModalOpen, setMediaDrawerOpen } = useStudio();
  const { user, logout } = useAuth();
  const [isActivityDockOpen, setIsActivityDockOpen] = useState(false);
  const [isInspectorOpen, setIsInspectorOpen] = useState(false);
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);

  const activeJobsCount = trackedJobs.filter(
    (j) => j.status !== 'COMPLETED' && j.status !== 'FAILED' && j.status !== 'CANCELLED',
  ).length;

  const stages: Array<{ id: StudioStage; label: string; number: number; icon: React.ReactNode }> = [
    { id: 'vault', label: 'Vault & Casting', number: 1, icon: <BookOpen className="w-3.5 h-3.5" /> },
    { id: 'media', label: 'Media Bin', number: 2, icon: <FolderOpen className="w-3.5 h-3.5" /> },
    { id: 'storyboard', label: 'Script & Storyboard', number: 3, icon: <Clapperboard className="w-3.5 h-3.5" /> },
    { id: 'timeline', label: 'NLE Timeline', number: 4, icon: <Sliders className="w-3.5 h-3.5" /> },
    { id: 'export', label: 'QC & Mastering', number: 5, icon: <CheckCircle2 className="w-3.5 h-3.5" /> },
    { id: 'finops', label: 'FinOps, Team & Versions', number: 6, icon: <DollarSign className="w-3.5 h-3.5" /> },
  ];

  const getAspectRatioDisplay = (ratio?: string) => {
    switch (ratio) {
      case 'CINEMASCOPE_239':
        return '2.39:1 Anamorphic';
      case 'WIDESCREEN_169':
        return '16:9 Widescreen';
      case 'VERTICAL_916':
        return '9:16 Social Vertical';
      case 'ACADEMY_43':
        return '4:3 Academy';
      default:
        return '2.39:1 Cinema';
    }
  };

  return (
    <header className="h-14 bg-slate-950/90 border-b border-slate-800/80 px-4 flex items-center justify-between select-none relative z-40 backdrop-blur-md">
      {/* Left: Project Branding & Back Button */}
      <div className="flex items-center gap-3">
        <button
          onClick={onBackToProjects}
          className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 rounded-lg transition-colors"
          title="Back to Projects Dashboard"
        >
          <ChevronLeft className="w-4 h-4" />
          <span>Hub</span>
        </button>

        <div className="h-4 w-px bg-slate-800" />

        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-cyan-500 to-blue-600 flex items-center justify-center shadow-lg shadow-cyan-500/20 text-white font-black text-xs">
            C
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-slate-100 tracking-tight truncate max-w-[180px]">
                {project?.title || 'CineCraft Studio'}
              </span>
              <span className="px-1.5 py-0.2 bg-slate-800 border border-slate-700/80 text-[10px] font-mono text-cyan-400 rounded">
                {getAspectRatioDisplay(project?.aspectRatio)}
              </span>
            </div>
            <span className="text-[10px] text-slate-500 font-medium block">
              {project?.genre || 'Cinematic Production'}
            </span>
          </div>
        </div>
      </div>

      {/* Center: 6-Stage Workflow Navigation */}
      <nav className="flex items-center gap-1 bg-slate-900/90 border border-slate-800/90 p-1 rounded-xl shadow-inner">
        {stages.map((stage) => {
          const isActive = activeStage === stage.id;
          return (
            <button
              key={stage.id}
              onClick={() => setActiveStage(stage.id)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all duration-150 ${
                isActive
                  ? 'bg-gradient-to-r from-cyan-500/20 to-blue-500/20 text-cyan-400 border border-cyan-500/30 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
              }`}
            >
              <span
                className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-mono ${
                  isActive ? 'bg-cyan-500 text-slate-950 font-bold' : 'bg-slate-800 text-slate-400'
                }`}
              >
                {stage.number}
              </span>
              <span className="hidden lg:inline">{stage.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Right: Activity Dock, Quick Milestone & User Controls */}
      <div className="flex items-center gap-2">
        {/* Quick Snapshot Milestone Button */}
        <button
          onClick={() => setSnapshotModalOpen(true)}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 border border-slate-800 hover:border-slate-700 text-slate-300 hover:text-slate-100 rounded-lg text-xs font-medium transition-colors"
          title="Create Immutable Milestone Snapshot"
        >
          <BookmarkPlus className="w-3.5 h-3.5 text-cyan-400" />
          <span className="hidden sm:inline">Snapshot</span>
        </button>

        {/* Media Drawer Toggle */}
        <button
          onClick={() => setMediaDrawerOpen(true)}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 border border-slate-800 hover:border-slate-700 text-slate-300 hover:text-slate-100 rounded-lg text-xs font-medium transition-colors"
          title="Open Media Bin & S3 Vault"
        >
          <FolderOpen className="w-3.5 h-3.5 text-violet-400" />
          <span className="hidden sm:inline">Media</span>
        </button>

        {/* Data Flow Inspector */}
        <button
          type="button"
          data-testid="data-flow-inspector-btn"
          onClick={() => setIsInspectorOpen(true)}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 border border-slate-800 hover:border-cyan-500/40 text-slate-300 hover:text-cyan-300 rounded-lg text-xs font-medium transition-colors"
          title="6-Stage Data Flow Inspector & Repair"
        >
          <Activity className="w-3.5 h-3.5 text-cyan-400" />
          <span className="hidden lg:inline">Inspector</span>
        </button>

        {/* Live AI & Render Activity Dock Button */}
        <div className="relative">
          <button
            onClick={() => setIsActivityDockOpen(!isActivityDockOpen)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
              activeJobsCount > 0
                ? 'bg-cyan-950/60 border-cyan-500/40 text-cyan-400 animate-pulse'
                : 'bg-slate-900 hover:bg-slate-800 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            {activeJobsCount > 0 ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            <span className="font-mono text-[11px] font-bold">{activeJobsCount} Active</span>
          </button>
          <ActivityDock isOpen={isActivityDockOpen} onClose={() => setIsActivityDockOpen(false)} />
        </div>

        {/* Global Credentials Link */}
        <button
          onClick={onOpenSettings}
          className="p-2 text-slate-400 hover:text-slate-200 hover:bg-slate-800/80 rounded-lg transition-colors"
          title="AI Provider Keys & Credentials"
        >
          <KeyRound className="w-4 h-4 text-amber-400" />
        </button>

        {/* User Profile Dropdown */}
        <div className="relative">
          <button
            onClick={() => setIsUserMenuOpen(!isUserMenuOpen)}
            className="flex items-center gap-2 pl-2 pr-1.5 py-1 text-slate-300 hover:bg-slate-800/60 rounded-lg transition-colors text-xs font-medium"
          >
            <div className="w-6 h-6 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center font-bold text-[11px] text-cyan-400">
              {user?.fullName?.charAt(0) || 'U'}
            </div>
            <ChevronDown className="w-3 h-3 text-slate-500" />
          </button>

          {isUserMenuOpen && (
            <div className="absolute right-0 top-10 w-48 bg-slate-900 border border-slate-800 rounded-xl shadow-2xl py-1.5 z-50 text-xs">
              <div className="px-3 py-2 border-b border-slate-800">
                <p className="font-semibold text-slate-200 truncate">{user?.fullName}</p>
                <p className="text-[11px] text-slate-400 truncate">{user?.email}</p>
                <span className="inline-block mt-1 text-[10px] uppercase font-mono px-1.5 py-0.2 bg-slate-800 text-cyan-400 rounded">
                  {user?.role}
                </span>
              </div>
              <button
                onClick={() => {
                  setIsUserMenuOpen(false);
                  onOpenSettings();
                }}
                className="w-full text-left px-3 py-2 text-slate-300 hover:bg-slate-800/70 flex items-center gap-2 transition-colors"
              >
                <KeyRound className="w-3.5 h-3.5 text-amber-400" />
                API Key Credentials
              </button>
              <button
                onClick={() => {
                  setIsUserMenuOpen(false);
                  logout();
                }}
                className="w-full text-left px-3 py-2 text-rose-400 hover:bg-rose-950/40 flex items-center gap-2 transition-colors border-t border-slate-800"
              >
                <LogOut className="w-3.5 h-3.5" />
                Log Out
              </button>
            </div>
          )}
        </div>
      </div>
      <DataFlowInspectorModal isOpen={isInspectorOpen} onClose={() => setIsInspectorOpen(false)} />
    </header>
  );
};
