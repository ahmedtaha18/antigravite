import React, { useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { StudioProvider, useStudio } from './context/StudioContext';
import { AuthPage } from './components/auth/AuthPage';
import { ProjectsDashboard } from './components/projects/ProjectsDashboard';
import { StudioHeader } from './components/layout/StudioHeader';
import { WatchFolderBar } from './components/layout/WatchFolderBar';
import { SlideOutMediaDrawer } from './components/layout/SlideOutMediaDrawer';
import { MissingCredentialModal } from './components/layout/MissingCredentialModal';
import { SnapshotModal } from './components/layout/SnapshotModal';
import { ToastContainer } from './components/layout/ToastContainer';
import { VaultCastingView } from './components/vault/VaultCastingView';
import { MediaBinView } from './components/media/MediaBinView';
import { StoryboardMatrixView } from './components/storyboard/StoryboardMatrixView';
import { TimelineView } from './components/timeline/TimelineView';
import { ExportMasteringView } from './components/export/ExportMasteringView';
import { FinOpsView } from './components/finops/FinOpsView';
import { CredentialsView } from './components/settings/CredentialsView';
import { Loader2 } from 'lucide-react';

const StudioMain: React.FC = () => {
  const { isAuthenticated, isLoading } = useAuth();
  const { project, setProject, activeStage } = useStudio();
  const [currentView, setCurrentViewState] = useState<'studio' | 'settings'>(() => {
    return localStorage.getItem('cinecraft_current_view') === 'settings' ? 'settings' : 'studio';
  });

  const setCurrentView = (view: 'studio' | 'settings') => {
    setCurrentViewState(view);
    localStorage.setItem('cinecraft_current_view', view);
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[#07090f] flex flex-col items-center justify-center text-slate-400 gap-3 text-xs">
        <Loader2 className="w-8 h-8 animate-spin text-cyan-500" />
        <span>Initializing CineCraft Studio Workstation...</span>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <AuthPage />;
  }

  if (currentView === 'settings') {
    return <CredentialsView onBack={() => setCurrentView('studio')} />;
  }

  if (!project) {
    return (
      <ProjectsDashboard
        onSelectProject={(p) => {
          setProject(p);
          setCurrentView('studio');
        }}
        onOpenSettings={() => setCurrentView('settings')}
      />
    );
  }

  return (
    <div className="h-screen w-screen flex flex-col bg-[#07090f] text-slate-100 overflow-hidden">
      {/* Persistent Studio Header */}
      <StudioHeader
        onBackToProjects={() => setProject(null)}
        onOpenSettings={() => setCurrentView('settings')}
      />
      <WatchFolderBar />

      {/* Active Stage Body */}
      <main className="flex-1 flex overflow-hidden relative">
        {activeStage === 'vault' && <VaultCastingView />}
        {activeStage === 'media' && <MediaBinView />}
        {activeStage === 'storyboard' && <StoryboardMatrixView />}
        {activeStage === 'timeline' && <TimelineView />}
        {activeStage === 'export' && <ExportMasteringView />}
        {activeStage === 'finops' && <FinOpsView />}
      </main>

      {/* Global Modals & Drawers */}
      <SlideOutMediaDrawer />
      <MissingCredentialModal />
      <SnapshotModal />
      <ToastContainer />
    </div>
  );
};

export const App: React.FC = () => {
  return (
    <AuthProvider>
      <StudioProvider>
        <StudioMain />
      </StudioProvider>
    </AuthProvider>
  );
};

export default App;
