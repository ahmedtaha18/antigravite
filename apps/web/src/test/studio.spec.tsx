import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { AuthProvider } from '../context/AuthContext';
import { StudioProvider, useStudio } from '../context/StudioContext';
import { StudioHeader } from '../components/layout/StudioHeader';
import { Project, AspectRatio, ProductionMedium } from '../types';

const mockProject: Project = {
  id: 'proj_mock_1',
  title: 'Cyberpunk Odyssey: 2099',
  genre: 'Sci-Fi Noir',
  aspectRatio: AspectRatio.CINEMASCOPE_239,
  productionMedium: ProductionMedium.PHOTOREALISTIC_CINEMA,
  masterColorLut: 'teal-orange',
  budgetCapUSD: 50.0,
  currentSpendUSD: 12.5,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const TestStudioWrapper: React.FC = () => {
  const { setProject, activeStage } = useStudio();
  React.useEffect(() => {
    setProject(mockProject);
  }, [setProject]);

  return (
    <div>
      <StudioHeader onBackToProjects={vi.fn()} onOpenSettings={vi.fn()} />
      <div data-testid="active-stage-indicator">{activeStage}</div>
    </div>
  );
};

describe('Studio Workstation Shell & 6-Stage Navigation', () => {
  it('should render project header with aspect ratio badge and all 6 workflow tabs', () => {
    render(
      <AuthProvider>
        <StudioProvider>
          <TestStudioWrapper />
        </StudioProvider>
      </AuthProvider>
    );

    // Project title & genre
    expect(screen.getByText('Cyberpunk Odyssey: 2099')).toBeInTheDocument();
    expect(screen.getByText('Sci-Fi Noir')).toBeInTheDocument();
    expect(screen.getByText('2.39:1 Anamorphic')).toBeInTheDocument();

    // 6-stage workflow tabs
    expect(screen.getByText('Vault & Casting')).toBeInTheDocument();
    expect(screen.getByText('Media Bin')).toBeInTheDocument();
    expect(screen.getByText('Script & Storyboard')).toBeInTheDocument();
    expect(screen.getByText('NLE Timeline')).toBeInTheDocument();
    expect(screen.getByText('QC & Mastering')).toBeInTheDocument();
    expect(screen.getByText('FinOps, Team & Versions')).toBeInTheDocument();
  });

  it('should switch active workflow stages when clicking navigation tabs', () => {
    render(
      <AuthProvider>
        <StudioProvider>
          <TestStudioWrapper />
        </StudioProvider>
      </AuthProvider>
    );

    const timelineTab = screen.getByText('NLE Timeline');
    fireEvent.click(timelineTab);
    expect(screen.getByTestId('active-stage-indicator').textContent).toBe('timeline');

    const qcTab = screen.getByText('QC & Mastering');
    fireEvent.click(qcTab);
    expect(screen.getByTestId('active-stage-indicator').textContent).toBe('export');

    const finopsTab = screen.getByText('FinOps, Team & Versions');
    fireEvent.click(finopsTab);
    expect(screen.getByTestId('active-stage-indicator').textContent).toBe('finops');
  });
});
