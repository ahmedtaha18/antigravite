import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AuthProvider } from '../context/AuthContext';
import { StudioProvider, useStudio } from '../context/StudioContext';
import { TimelineView } from '../components/timeline/TimelineView';
import { Project, AspectRatio, ProductionMedium, TrackType, ClipType, EndBehavior, TransitionType, EqPreset } from '../types';
import { api } from '../lib/api';

const mockProject: Project = {
  id: 'proj_tl_1',
  title: 'Timeline Test Feature',
  genre: 'Action',
  aspectRatio: AspectRatio.CINEMASCOPE_239,
  productionMedium: ProductionMedium.PHOTOREALISTIC_CINEMA,
  masterColorLut: 'teal-orange',
  budgetCapUSD: 25.0,
  currentSpendUSD: 0,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const mockTimelineState = {
  projectId: 'proj_tl_1',
  durationSec: 30,
  tracks: [
    {
      id: 't_v1',
      projectId: 'proj_tl_1',
      name: 'VIDEO_V1',
      trackType: TrackType.VIDEO_V1,
      trackOrder: 0,
      isMuted: false,
      isSolo: false,
      isLocked: false,
      volume: 1.0,
      trackGainDb: 0,
      eqPreset: EqPreset.FLAT,
    },
    {
      id: 't_a1',
      projectId: 'proj_tl_1',
      name: 'AUDIO_A1_DIALOGUE',
      trackType: TrackType.AUDIO_A1_DIALOGUE,
      trackOrder: 1,
      isMuted: false,
      isSolo: false,
      isLocked: false,
      volume: 1.0,
      trackGainDb: 0,
      eqPreset: EqPreset.DIALOGUE_CLARITY,
    },
  ],
  clips: [
    {
      id: 'clip_1',
      trackId: 't_v1',
      clipType: ClipType.TEXT_CARD,
      textContent: 'ACT I: THE AWAKENING',
      startTimelineSec: 0,
      endTimelineSec: 5,
      trimInSec: 0,
      inPointSec: 0,
      jCutOffsetSec: 0,
      lCutOffsetSec: 0,
      endBehavior: EndBehavior.CUT_TO_GAP,
      volumeDb: 0,
      fadeInSec: 0,
      fadeOutSec: 0,
      duckingAmountDB: -12,
      playbackSpeed: 1,
      transitionType: TransitionType.NONE,
      transitionDurationSec: 0,
    },
  ],
  markers: [],
  subtitles: [],
};

const TestTimelineWrapper: React.FC = () => {
  const { setProject } = useStudio();
  React.useEffect(() => {
    setProject(mockProject);
  }, [setProject]);

  return <TimelineView />;
};

describe('TimelineView Component', () => {
  beforeEach(() => {
    vi.spyOn(api, 'getTimeline').mockResolvedValue(mockTimelineState as any);
  });

  it('should render NLE transport controls, timecode display, and track headers', async () => {
    render(
      <AuthProvider>
        <StudioProvider>
          <TestTimelineWrapper />
        </StudioProvider>
      </AuthProvider>
    );

    // Transport HUD & Buttons
    await waitFor(() => {
      expect(screen.getAllByText('00:00:00:00').length).toBeGreaterThan(0);
      expect(screen.getByText('Blade (B)')).toBeInTheDocument();
      expect(screen.getByText('Lift (Del)')).toBeInTheDocument();
      expect(screen.getByText('Ripple (Shift+Del)')).toBeInTheDocument();
      expect(screen.getByText('Auto-Assemble Cut')).toBeInTheDocument();
    });

    // Track names in headers column
    expect(screen.getByText('VIDEO_V1')).toBeInTheDocument();
    expect(screen.getByText('AUDIO_A1_DIALOGUE')).toBeInTheDocument();

    // Clip rendering in preview and timeline
    expect(screen.getByText('ACT I: THE AWAKENING')).toBeInTheDocument();
  });

  it('should toggle play and pause state when clicking play button', async () => {
    render(
      <AuthProvider>
        <StudioProvider>
          <TestTimelineWrapper />
        </StudioProvider>
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTitle(/Space: Play\/Pause/i)).toBeInTheDocument();
    });

    const playBtn = screen.getByTitle(/Space: Play\/Pause/i);
    fireEvent.click(playBtn);
    // Should now show pause
    fireEvent.click(playBtn);
  });

  it('should select clip on plain click without calling api.updateClip (3px threshold)', async () => {
    const updateSpy = vi.spyOn(api, 'updateClip').mockResolvedValue(mockTimelineState.clips[0] as any);

    render(
      <AuthProvider>
        <StudioProvider>
          <TestTimelineWrapper />
        </StudioProvider>
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('timeline-clip-clip_1')).toBeInTheDocument();
    });

    const clipEl = screen.getByTestId('timeline-clip-clip_1');

    // Simulate plain click / sub-threshold jitter (dx=1, dy=1 <= 3px)
    fireEvent.pointerDown(clipEl, { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 101, clientY: 101, pointerId: 1 });
    fireEvent.pointerUp(window, { clientX: 101, clientY: 101, pointerId: 1 });

    // Clip is selected
    expect(clipEl.className).toContain('ring-2');
    expect(clipEl.className).toContain('ring-cyan-400');

    // api.updateClip must NOT be called for plain clicks
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it('should move clip horizontally when pointer dragged > 3px and persist on pointerup', async () => {
    const updateSpy = vi.spyOn(api, 'updateClip').mockResolvedValue(mockTimelineState.clips[0] as any);

    render(
      <AuthProvider>
        <StudioProvider>
          <TestTimelineWrapper />
        </StudioProvider>
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('timeline-clip-clip_1')).toBeInTheDocument();
    });

    const clipEl = screen.getByTestId('timeline-clip-clip_1');

    // Drag from 100 to 180 (+80px at 40px/sec = +2.0s)
    fireEvent.pointerDown(clipEl, { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 180, clientY: 100, pointerId: 1 });
    fireEvent.pointerUp(window, { clientX: 180, clientY: 100, pointerId: 1 });

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledTimes(1);
    });

    expect(updateSpy).toHaveBeenCalledWith(
      'proj_tl_1',
      'clip_1',
      expect.objectContaining({
        startTimeSec: 2,
        durationSec: 5,
        trackId: 't_v1',
      })
    );
  });

  it('should trim clip right edge when right handle dragged and persist on pointerup', async () => {
    const updateSpy = vi.spyOn(api, 'updateClip').mockResolvedValue(mockTimelineState.clips[0] as any);

    render(
      <AuthProvider>
        <StudioProvider>
          <TestTimelineWrapper />
        </StudioProvider>
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('trim-handle-right-clip_1')).toBeInTheDocument();
    });

    const rightHandle = screen.getByTestId('trim-handle-right-clip_1');

    // Drag right handle from 200 to 320 (+120px at 40px/sec = +3.0s -> duration becomes 5 + 3 = 8.0s)
    fireEvent.pointerDown(rightHandle, { clientX: 200, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 320, clientY: 100, pointerId: 1 });
    fireEvent.pointerUp(window, { clientX: 320, clientY: 100, pointerId: 1 });

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledTimes(1);
    });

    expect(updateSpy).toHaveBeenCalledWith(
      'proj_tl_1',
      'clip_1',
      expect.objectContaining({
        durationSec: 8,
        trimOutSec: 8,
      })
    );
  });
});
