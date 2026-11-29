import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { AuthProvider } from '../context/AuthContext';
import { StudioProvider, useStudio } from '../context/StudioContext';
import { ExportMasteringView } from '../components/export/ExportMasteringView';
import { Project, AspectRatio, ProductionMedium, ExportPreset, ExportStatus, ColorGradePreset, LoudnessNorm, SubtitleExportMode } from '../types';
import { api } from '../lib/api';

const mockProject: Project = {
  id: 'proj_export_1',
  title: 'Export Mastering Feature',
  genre: 'Cinema',
  aspectRatio: AspectRatio.CINEMASCOPE_239,
  productionMedium: ProductionMedium.PHOTOREALISTIC_CINEMA,
  masterColorLut: 'teal-orange',
  budgetCapUSD: 50.0,
  currentSpendUSD: 10.0,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const mockQcReport = {
  canExport: true,
  totalDurationSec: 45.0,
  totalClipsCount: 8,
  issuesCount: 1,
  hasErrors: false,
  issues: [
    {
      severity: 'WARNING' as const,
      code: 'TRACK_A4_SILENT',
      message: 'Ambience track A4 contains no placed audio cues.',
    },
  ],
};

const mockExports = [
  {
    id: 'exp_job_1',
    projectId: 'proj_export_1',
    userId: 'user_1',
    exportPreset: ExportPreset.WEB_MASTER_1080P,
    status: ExportStatus.COMPLETED,
    progress: 100,
    colorGradePreset: ColorGradePreset.WARM_FILM_35MM,
    cinemaLetterbox: true,
    autoDuckingEnabled: true,
    loudnessNorm: LoudnessNorm.EBU_R128_WEB,
    subtitleMode: SubtitleExportMode.NONE,
    outputUrl: 'https://minio.cinecraft.test/assets/master-1080p.mp4',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
];

const TestExportWrapper: React.FC = () => {
  const { setProject } = useStudio();
  React.useEffect(() => {
    setProject(mockProject);
  }, [setProject]);

  return <ExportMasteringView />;
};

describe('ExportMasteringView Component', () => {
  beforeEach(() => {
    vi.spyOn(api, 'runTimelineQc').mockResolvedValue(mockQcReport as any);
    vi.spyOn(api, 'listProjectExports').mockResolvedValue(mockExports as any);
  });

  it('should render pre-flight QC diagnostic meters and export presets form', async () => {
    render(
      <AuthProvider>
        <StudioProvider>
          <TestExportWrapper />
        </StudioProvider>
      </AuthProvider>
    );

    // Diagnostics Scan Banner
    await waitFor(() => {
      expect(screen.getByText('Pre-Flight Timeline QC Diagnostics')).toBeInTheDocument();
      expect(screen.getByText('PASSED (READY)')).toBeInTheDocument();
      expect(screen.getByText('45.0s')).toBeInTheDocument();
      expect(screen.getByText('Ambience track A4 contains no placed audio cues.')).toBeInTheDocument();
    });

    // Mastering Form Setup
    expect(screen.getByText('Mastering & Encoding Setup')).toBeInTheDocument();
    expect(screen.getByText('Trigger Server-Side Master Render')).toBeInTheDocument();

    // Artifacts Card
    expect(screen.getByText('Download Master')).toBeInTheDocument();
  });
});
