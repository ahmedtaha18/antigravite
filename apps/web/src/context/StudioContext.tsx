import React, { createContext, useContext, useState, useEffect, ReactNode, useCallback } from 'react';
import { Project, Job, ExportJob, ProviderType, ExportStatus, JobStatus } from '../types';
import { api, onMissingCredential } from '../lib/api';

export type StudioStage = 'vault' | 'media' | 'storyboard' | 'timeline' | 'export' | 'finops';

export interface Toast {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  message: string;
}

export interface TrackedJob {
  id: string;
  type: 'AI_JOB' | 'EXPORT_JOB';
  title: string;
  status: string;
  progress: number;
  outputUrl?: string;
  error?: string;
}

interface StudioContextType {
  project: Project | null;
  setProject: (p: Project | null) => void;
  refreshProject: () => Promise<void>;
  activeStage: StudioStage;
  setActiveStage: (stage: StudioStage) => void;
  timelineRevision: number;
  notifyTimelineChanged: () => void;
  // Activity Dock
  trackedJobs: TrackedJob[];
  addTrackedAiJob: (jobId: string, title: string) => void;
  addTrackedExportJob: (exportId: string, title: string) => void;
  removeTrackedJob: (id: string) => void;
  // Missing Credential Modal
  missingCredentialProvider: ProviderType | null;
  setMissingCredentialProvider: (p: ProviderType | null) => void;
  // Modals & Drawers
  isSnapshotModalOpen: boolean;
  setSnapshotModalOpen: (open: boolean) => void;
  isMediaDrawerOpen: boolean;
  setMediaDrawerOpen: (open: boolean) => void;
  // Toast notifications
  toasts: Toast[];
  addToast: (message: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
  removeToast: (id: string) => void;
}

const StudioContext = createContext<StudioContextType | undefined>(undefined);

const ACTIVE_PROJECT_KEY = 'cinecraft_active_project_id';
const ACTIVE_STAGE_KEY = 'cinecraft_active_stage';

export const StudioProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [project, setProjectState] = useState<Project | null>(null);
  const [activeStage, setActiveStageState] = useState<StudioStage>(() => {
    const saved = localStorage.getItem(ACTIVE_STAGE_KEY) as StudioStage | null;
    return saved && ['vault', 'media', 'storyboard', 'timeline', 'export', 'finops'].includes(saved)
      ? saved
      : 'storyboard';
  });
  const [timelineRevision, setTimelineRevision] = useState<number>(0);
  const [trackedJobs, setTrackedJobs] = useState<TrackedJob[]>([]);
  const [missingCredentialProvider, setMissingCredentialProvider] = useState<ProviderType | null>(null);
  const [isSnapshotModalOpen, setSnapshotModalOpen] = useState(false);
  const [isMediaDrawerOpen, setMediaDrawerOpen] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);

  const setProject = useCallback((p: Project | null) => {
    setProjectState(p);
    if (p?.id) {
      localStorage.setItem(ACTIVE_PROJECT_KEY, p.id);
    } else {
      localStorage.removeItem(ACTIVE_PROJECT_KEY);
    }
  }, []);

  const setActiveStage = useCallback((stage: StudioStage) => {
    setActiveStageState(stage);
    localStorage.setItem(ACTIVE_STAGE_KEY, stage);
  }, []);

  const notifyTimelineChanged = useCallback(() => {
    setTimelineRevision((prev) => prev + 1);
  }, []);

  // Restore active project across page.reload() if user is authenticated
  useEffect(() => {
    const savedProjectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
    const token = localStorage.getItem('cinecraft_access_token');
    if (savedProjectId && token && !project) {
      api
        .getProject(savedProjectId)
        .then((loaded) => setProjectState(loaded))
        .catch(() => {
          localStorage.removeItem(ACTIVE_PROJECT_KEY);
        });
    }
  }, [project]);

  const addToast = useCallback((message: string, type: 'success' | 'error' | 'info' | 'warning' = 'info') => {
    const id = `toast_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5000);
  }, []);

  const removeToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Subscribe to missing credential events from API client
  useEffect(() => {
    const unsubscribe = onMissingCredential((provider) => {
      setMissingCredentialProvider(provider || ProviderType.OPENAI);
      addToast(`Missing API Key: Configure your ${provider || 'AI'} provider in settings.`, 'warning');
    });
    return () => {
      unsubscribe();
    };
  }, [addToast]);

  const refreshProject = useCallback(async () => {
    if (!project?.id) return;
    try {
      const updated = await api.getProject(project.id);
      setProject(updated);
    } catch (err: any) {
      console.error('Failed to refresh project:', err);
    }
  }, [project?.id]);

  const addTrackedAiJob = useCallback((jobId: string, title: string) => {
    setTrackedJobs((prev) => [
      ...prev.filter((j) => j.id !== jobId),
      {
        id: jobId,
        type: 'AI_JOB',
        title,
        status: 'QUEUED',
        progress: 0,
      },
    ]);
  }, []);

  const addTrackedExportJob = useCallback((exportId: string, title: string) => {
    setTrackedJobs((prev) => [
      ...prev.filter((j) => j.id !== exportId),
      {
        id: exportId,
        type: 'EXPORT_JOB',
        title,
        status: 'QUEUED',
        progress: 0,
      },
    ]);
  }, []);

  const removeTrackedJob = useCallback((id: string) => {
    setTrackedJobs((prev) => prev.filter((j) => j.id !== id));
  }, []);

  // Poll active jobs
  useEffect(() => {
    const active = trackedJobs.filter(
      (j) => j.status !== 'COMPLETED' && j.status !== 'FAILED' && j.status !== 'CANCELLED',
    );
    if (active.length === 0) return;

    const interval = setInterval(async () => {
      for (const item of active) {
        try {
          if (item.type === 'AI_JOB') {
            const job = await api.getJob(item.id);
            setTrackedJobs((prev) =>
              prev.map((j) =>
                j.id === item.id
                  ? {
                      ...j,
                      status: job.status,
                      progress: job.progress,
                      outputUrl: job.outputResult?.publicUrl || job.outputResult?.outputUrl,
                      error: job.errorMessage,
                    }
                  : j,
              ),
            );
            if (job.status === JobStatus.COMPLETED) {
              addToast(`AI Task Completed: ${item.title}`, 'success');
              refreshProject();
            } else if (job.status === JobStatus.FAILED) {
              addToast(`AI Task Failed: ${job.errorMessage || item.title}`, 'error');
            }
          } else {
            const exp = await api.getExport(item.id);
            setTrackedJobs((prev) =>
              prev.map((j) =>
                j.id === item.id
                  ? {
                      ...j,
                      status: exp.status,
                      progress: exp.progress,
                      outputUrl: exp.outputUrl,
                      error: exp.errorMessage,
                    }
                  : j,
              ),
            );
            if (exp.status === ExportStatus.COMPLETED) {
              addToast(`Master Render Ready: ${item.title}`, 'success');
              refreshProject();
            } else if (exp.status === ExportStatus.FAILED) {
              addToast(`Render Failed: ${exp.errorMessage || item.title}`, 'error');
            }
          }
        } catch {
          // ignore transient poll error
        }
      }
    }, 2500);

    return () => clearInterval(interval);
  }, [trackedJobs, addToast, refreshProject]);

  return (
    <StudioContext.Provider
      value={{
        project,
        setProject,
        refreshProject,
        activeStage,
        setActiveStage,
        timelineRevision,
        notifyTimelineChanged,
        trackedJobs,
        addTrackedAiJob,
        addTrackedExportJob,
        removeTrackedJob,
        missingCredentialProvider,
        setMissingCredentialProvider,
        isSnapshotModalOpen,
        setSnapshotModalOpen,
        isMediaDrawerOpen,
        setMediaDrawerOpen,
        toasts,
        addToast,
        removeToast,
      }}
    >
      {children}
    </StudioContext.Provider>
  );
};

export function useStudio() {
  const context = useContext(StudioContext);
  if (!context) {
    throw new Error('useStudio must be used within a StudioProvider');
  }
  return context;
}
