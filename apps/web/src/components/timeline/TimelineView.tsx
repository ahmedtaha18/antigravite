import React, { useState, useEffect, useRef } from 'react';
import { useStudio } from '../../context/StudioContext';
import {
  TimelineState,
  TimelineClip,
  TimelineTrack,
  TrackType,
  EqPreset,
  ClipType,
  AssetType,
  StemCategory,
  UpdateClipPayload,
} from '../../types';
import { api } from '../../lib/api';
import {
  Play,
  Pause,
  Scissors,
  Trash2,
  Plus,
  Wand2,
  FileText,
  Download,
  Loader2,
  Sparkles,
  Volume2,
  VolumeX,
  Edit2,
  ChevronUp,
  ChevronDown,
  Eye,
  EyeOff,
  ZoomIn,
  ZoomOut,
  Maximize2,
  AlertCircle,
} from 'lucide-react';

type DragMode = 'move' | 'trim-left' | 'trim-right';

interface ActiveDrag {
  clipId: string;
  initialClip: TimelineClip;
  mode: DragMode;
  startX: number;
  startY: number;
  isDragging: boolean;
  previewStartSec: number;
  previewDurationSec: number;
  previewTrackId: string;
  previewTrimInSec: number;
  previewTrimOutSec?: number;
}

export const TimelineView: React.FC = () => {
  const { project, addToast, timelineRevision } = useStudio();
  const [timelineState, setTimelineState] = useState<TimelineState | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playheadTimeSec, setPlayheadTimeSec] = useState<number>(0);
  const [zoomPixelsPerSec, setZoomPixelsPerSec] = useState<number>(40);
  const [selectedClip, setSelectedClip] = useState<TimelineClip | null>(null);
  const [activeSubtitle, setActiveSubtitle] = useState<string>('');
  const [timelineError, setTimelineError] = useState<string>('');
  const audioRefs = useRef<Record<string, HTMLAudioElement | null>>({});

  // Interactive Drag & Trim state
  const activeDragRef = useRef<ActiveDrag | null>(null);
  const [dragState, setDragState] = useState<ActiveDrag | null>(null);

  // Subtitle panel drawer
  const [showSubtitlePanel, setShowSubtitlePanel] = useState(false);
  const [srtInput, setSrtInput] = useState('');
  const [isImportingSrt, setIsImportingSrt] = useState(false);

  // Video Ref for preview
  const videoPreviewRef = useRef<HTMLVideoElement | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const timelineCanvasRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (project?.id) {
      loadTimeline();
    }
  }, [project?.id, timelineRevision]);

  const loadTimeline = async () => {
    if (!project?.id) return;
    setIsLoading(true);
    try {
      const state = await api.getTimeline(project.id);
      setTimelineState(state);
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      addToast(`Failed to load timeline: ${errMsg}`, 'error');
    } finally {
      setIsLoading(false);
    }
  };

  // Playhead loop
  useEffect(() => {
    if (isPlaying) {
      let lastTime = performance.now();
      const loop = (currentTime: number) => {
        const delta = (currentTime - lastTime) / 1000;
        lastTime = currentTime;

        setPlayheadTimeSec((prev) => {
          const duration = timelineState?.durationSec || 60;
          const next = prev + delta;
          if (next >= duration) {
            setIsPlaying(false);
            return 0;
          }
          return next;
        });

        animFrameRef.current = requestAnimationFrame(loop);
      };
      animFrameRef.current = requestAnimationFrame(loop);
    } else if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
    }

    return () => {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    };
  }, [isPlaying, timelineState?.durationSec]);

  // Sync active clip for preview (only from visible VIDEO tracks so hidden tracks or audio clips don't hijack video preview)
  const videoTrackIds = new Set(
    (timelineState?.tracks || [])
      .filter((t) => t.trackType.includes('VIDEO') && !t.isMuted)
      .map((t) => t.id),
  );
  const activeVideoClip = timelineState?.clips?.find(
    (c) =>
      videoTrackIds.has(c.trackId) &&
      c.startTimelineSec <= playheadTimeSec &&
      c.endTimelineSec > playheadTimeSec &&
      (c.clipType === ClipType.MEDIA || c.clipType === ClipType.TEXT_CARD),
  );

  // Compute active audio clips & solo/mute/dB gain state for real browser audio causality
  const audioTracks = (timelineState?.tracks || []).filter((t) => !t.trackType.includes('VIDEO'));
  const anyAudioSolo = audioTracks.some((t) => t.isSolo);
  const audioTrackIds = new Set(audioTracks.map((t) => t.id));
  const activeAudioClips = (timelineState?.clips || []).filter(
    (c) =>
      audioTrackIds.has(c.trackId) &&
      c.startTimelineSec <= playheadTimeSec &&
      c.endTimelineSec > playheadTimeSec &&
      c.mediaAsset?.publicUrl,
  );

  const getEffectiveTrackAudio = (trackId: string) => {
    const tr = timelineState?.tracks?.find((t) => t.id === trackId);
    const muted = tr ? tr.isMuted || (anyAudioSolo && !tr.isSolo) : false;
    const gainDb = tr?.trackGainDb ?? 0;
    const volume = Math.max(0, Math.min(1, Math.pow(10, gainDb / 20)));
    return { muted, volume };
  };

  // Sync active subtitle
  useEffect(() => {
    const sub = timelineState?.subtitles?.find(
      (s) => s.startTimeSec <= playheadTimeSec && s.endTimeSec >= playheadTimeSec,
    );
    setActiveSubtitle(sub?.text || '');
  }, [playheadTimeSec, timelineState?.subtitles]);

  // Sync Preview Player <video> seek position, volume/mute, and play/pause state
  useEffect(() => {
    const video = videoPreviewRef.current;
    if (!video || !activeVideoClip || activeVideoClip.clipType === ClipType.TEXT_CARD) return;

    const tr = timelineState?.tracks?.find((t) => t.id === activeVideoClip.trackId);
    video.muted = tr?.isMuted ?? false;
    video.volume = Math.max(0, Math.min(1, Math.pow(10, (tr?.trackGainDb || 0) / 20)));

    const targetLocalTime = Math.max(
      0,
      playheadTimeSec - activeVideoClip.startTimelineSec + (activeVideoClip.trimInSec || 0),
    );
    if (video.readyState >= 1 && (!isPlaying || Math.abs(video.currentTime - targetLocalTime) > 0.35)) {
      try {
        video.currentTime = targetLocalTime;
      } catch {
        // ignore seek error before metadata loads
      }
    }
    if (isPlaying && video.paused) {
      video.play().catch(() => { });
    } else if (!isPlaying && !video.paused) {
      video.pause();
    }
  }, [playheadTimeSec, activeVideoClip?.id, isPlaying, timelineState?.tracks]);

  // Sync active <audio> track clips (Mute, Solo, dB Gain, Seek, Play/Pause)
  useEffect(() => {
    for (const clip of activeAudioClips) {
      const audio = audioRefs.current[clip.id];
      if (!audio) continue;
      const { muted, volume } = getEffectiveTrackAudio(clip.trackId);
      audio.muted = muted;
      audio.volume = volume;
      const targetLocalTime = Math.max(
        0,
        playheadTimeSec - clip.startTimelineSec + (clip.trimInSec || 0),
      );
      if (audio.readyState >= 1 && (!isPlaying || Math.abs(audio.currentTime - targetLocalTime) > 0.35)) {
        try {
          audio.currentTime = targetLocalTime;
        } catch { }
      }
      if (isPlaying && audio.paused) {
        audio.play().catch(() => { });
      } else if (!isPlaying && !audio.paused) {
        audio.pause();
      }
    }
  }, [playheadTimeSec, activeAudioClips.map((c) => c.id).join(','), isPlaying, timelineState?.tracks]);

  // Keyboard Shortcuts (Space, B, Delete, Shift+Delete)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

      if (e.code === 'Space') {
        e.preventDefault();
        setIsPlaying((p) => !p);
      } else if (e.key === 'b' || e.key === 'B') {
        // Blade tool split
        e.preventDefault();
        if (selectedClip && project) {
          handleBladeSplit(selectedClip.id, playheadTimeSec);
        }
      } else if (e.code === 'Delete' || e.code === 'Backspace') {
        e.preventDefault();
        if (selectedClip && project) {
          const isRipple = e.shiftKey;
          handleDeleteClip(selectedClip.id, isRipple);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedClip, playheadTimeSec, project]);

  // Pointer drag & trim window event listeners
  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const active = activeDragRef.current;
      if (!active) return;

      const dx = e.clientX - active.startX;
      const dy = e.clientY - active.startY;

      // 3px drag threshold check
      if (!active.isDragging) {
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
          active.isDragging = true;
        } else {
          return;
        }
      }

      const dt = dx / zoomPixelsPerSec;

      if (active.mode === 'move') {
        const initialStart = active.initialClip.startTimelineSec;
        const initialDur = active.initialClip.endTimelineSec - initialStart;
        let newStart = Math.max(0, initialStart + dt);
        newStart = Math.round(newStart * 10) / 10;

        let targetTrackId = active.initialClip.trackId;
        if (timelineState?.tracks) {
          for (const track of timelineState.tracks) {
            const trackEl = document.querySelector(`[data-track-id="${track.id}"]`);
            if (trackEl) {
              const rect = trackEl.getBoundingClientRect();
              // In JSDOM rect.height === 0; only reassign track if real geometry exists
              if (rect.height > 0 && e.clientY >= rect.top && e.clientY <= rect.bottom) {
                targetTrackId = track.id;
                break;
              }
            }
          }
        }

        active.previewStartSec = newStart;
        active.previewDurationSec = initialDur;
        active.previewTrackId = targetTrackId;
        setDragState({ ...active });
      } else if (active.mode === 'trim-left') {
        const initialStart = active.initialClip.startTimelineSec;
        const initialEnd = active.initialClip.endTimelineSec;
        const initialTrimIn = active.initialClip.trimInSec || 0;

        let newStart = Math.max(0, Math.min(initialEnd - 0.2, initialStart + dt));
        newStart = Math.round(newStart * 10) / 10;
        const actualDt = newStart - initialStart;
        const newTrimIn = Math.max(0, Math.round((initialTrimIn + actualDt) * 10) / 10);
        const newDur = Math.max(0.2, Math.round((initialEnd - newStart) * 10) / 10);

        active.previewStartSec = newStart;
        active.previewDurationSec = newDur;
        active.previewTrimInSec = newTrimIn;
        setDragState({ ...active });
      } else if (active.mode === 'trim-right') {
        const initialStart = active.initialClip.startTimelineSec;
        const initialEnd = active.initialClip.endTimelineSec;
        const initialTrimIn = active.initialClip.trimInSec || 0;

        let newEnd = Math.max(initialStart + 0.2, initialEnd + dt);
        newEnd = Math.round(newEnd * 10) / 10;
        const newDur = Math.max(0.2, Math.round((newEnd - initialStart) * 10) / 10);
        const newTrimOut = Math.round((initialTrimIn + newDur) * 10) / 10;

        active.previewDurationSec = newDur;
        active.previewTrimOutSec = newTrimOut;
        setDragState({ ...active });
      }
    };

    const handlePointerUp = async () => {
      const active = activeDragRef.current;
      if (!active) return;
      activeDragRef.current = null;
      setDragState(null);

      // Plain click without passing 3px threshold - do not fire api.updateClip
      if (!active.isDragging) return;
      if (!project) return;

      try {
        let payload: UpdateClipPayload = {};
        if (active.mode === 'move') {
          payload = {
            trackId: active.previewTrackId,
            startTimeSec: active.previewStartSec,
            durationSec: active.previewDurationSec,
          };
        } else if (active.mode === 'trim-left') {
          payload = {
            startTimeSec: active.previewStartSec,
            durationSec: active.previewDurationSec,
            trimInSec: active.previewTrimInSec,
          };
        } else if (active.mode === 'trim-right') {
          payload = {
            durationSec: active.previewDurationSec,
            trimOutSec: active.previewTrimOutSec,
          };
        }

        await api.updateClip(project.id, active.clipId, payload);
        await loadTimeline();
      } catch (err: unknown) {
        const errMsg = err instanceof Error ? err.message : String(err);
        addToast(`Failed to update clip: ${errMsg}`, 'error');
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [zoomPixelsPerSec, project, timelineState?.tracks]);

  const handlePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    clip: TimelineClip,
    mode: DragMode,
  ) => {
    e.stopPropagation();
    setSelectedClip(clip);
    e.currentTarget?.setPointerCapture?.(e.pointerId);

    const dur = clip.endTimelineSec - clip.startTimelineSec;
    const initial: ActiveDrag = {
      clipId: clip.id,
      initialClip: clip,
      mode,
      startX: e.clientX,
      startY: e.clientY,
      isDragging: false,
      previewStartSec: clip.startTimelineSec,
      previewDurationSec: dur,
      previewTrackId: clip.trackId,
      previewTrimInSec: clip.trimInSec,
      previewTrimOutSec: clip.trimOutSec,
    };

    activeDragRef.current = initial;
  };

  const handleAutoAssemble = async () => {
    if (!project) return;
    setTimelineError('');
    try {
      const res = await api.autoAssembleRoughCut(project.id);
      await loadTimeline();
      addToast(`Auto-assembly completed! ${res.assembledClipsCount} clip(s) placed on timeline.`, 'success');
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      setTimelineError(errMsg);
      addToast(`Auto-assemble failed: ${errMsg}`, 'error');
    }
  };

  const handleBladeSplit = async (clipId: string, timestampSec: number) => {
    if (!project) return;
    setTimelineError('');
    try {
      await api.splitClip(project.id, clipId, timestampSec);
      addToast(`Clip split at ${timestampSec.toFixed(2)}s using Blade Tool.`, 'success');
      await loadTimeline();
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      setTimelineError(errMsg);
      addToast(`Blade split failed: ${errMsg}`, 'error');
    }
  };

  const handleDeleteClip = async (clipId: string, ripple: boolean) => {
    if (!project) return;
    setTimelineError('');
    try {
      await api.deleteClip(project.id, clipId, ripple);
      setSelectedClip(null);
      addToast(`${ripple ? 'Ripple' : 'Lift'} delete executed.`, 'success');
      await loadTimeline();
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      setTimelineError(errMsg);
      addToast(`Delete failed: ${errMsg}`, 'error');
    }
  };

  const handleCreateCustomTrack = async (type: TrackType) => {
    if (!project) return;
    try {
      await api.createTrack(project.id, {
        trackType: type,
        name: type === TrackType.VIDEO_V2 || type === TrackType.VIDEO_V2_OVERLAY ? 'V2 VFX Titles' : 'Custom Audio',
        trackGainDb: 0,
        eqPreset: EqPreset.FLAT,
      });
      addToast(`Track ${type} added to NLE canvas.`, 'success');
      await loadTimeline();
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      addToast(`Failed: ${errMsg}`, 'error');
    }
  };

  const handleToggleMute = async (track: TimelineTrack) => {
    if (!project) return;
    try {
      const nextMuted = !track.isMuted;
      await api.updateTrack(project.id, track.id, { isMuted: nextMuted });
      setTimelineState((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          tracks: prev.tracks.map((t) => (t.id === track.id ? { ...t, isMuted: nextMuted } : t)),
        };
      });
      if (videoPreviewRef.current && activeVideoClip?.trackId === track.id) {
        videoPreviewRef.current.muted = nextMuted;
      }
      addToast(`Track ${track.name || track.trackType} ${nextMuted ? 'muted' : 'unmuted'}.`, 'info');
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      addToast(`Failed to update mute: ${errMsg}`, 'error');
    }
  };

  const handleToggleSolo = async (track: TimelineTrack) => {
    if (!project) return;
    try {
      const nextSolo = !track.isSolo;
      await api.updateTrack(project.id, track.id, { isSolo: nextSolo });
      setTimelineState((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          tracks: prev.tracks.map((t) => (t.id === track.id ? { ...t, isSolo: nextSolo } : t)),
        };
      });
      addToast(`Track ${track.name || track.trackType} solo ${nextSolo ? 'enabled' : 'disabled'}.`, 'info');
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      addToast(`Failed to update solo: ${errMsg}`, 'error');
    }
  };

  const handleAdjustGain = async (track: TimelineTrack, deltaDb: number) => {
    if (!project) return;
    try {
      const nextGain = Math.max(-60, Math.min(12, (track.trackGainDb || 0) + deltaDb));
      await api.updateTrack(project.id, track.id, { trackGainDb: nextGain });
      setTimelineState((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          tracks: prev.tracks.map((t) => (t.id === track.id ? { ...t, trackGainDb: nextGain } : t)),
        };
      });
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      addToast(`Failed to update gain: ${errMsg}`, 'error');
    }
  };

  const handleRenameTrack = async (track: TimelineTrack) => {
    if (!project) return;
    const newName = window.prompt('Enter new track name:', track.name || track.trackType);
    if (!newName || newName.trim() === track.name) return;
    try {
      await api.updateTrack(project.id, track.id, { name: newName.trim() });
      setTimelineState((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          tracks: prev.tracks.map((t) => (t.id === track.id ? { ...t, name: newName.trim() } : t)),
        };
      });
      addToast(`Track renamed to "${newName.trim()}".`, 'success');
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      addToast(`Failed to rename track: ${errMsg}`, 'error');
    }
  };

  const handleDeleteTrack = async (track: TimelineTrack) => {
    if (!project) return;
    if (!window.confirm(`Delete track "${track.name || track.trackType}" and all its clips?`)) return;
    try {
      await api.deleteTrack(project.id, track.id);
      addToast(`Track "${track.name || track.trackType}" deleted.`, 'success');
      await loadTimeline();
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      addToast(`Failed to delete track: ${errMsg}`, 'error');
    }
  };

  const handleDropOnTrack = async (e: React.DragEvent<HTMLDivElement>, trackId: string) => {
    e.preventDefault();
    if (!project) return;
    const dataStr = e.dataTransfer.getData('application/json');
    if (!dataStr) return;
    try {
      const data = JSON.parse(dataStr);
      if (!data.mediaAssetId) return;

      const rect = e.currentTarget.getBoundingClientRect();
      const dropX = e.clientX - rect.left;
      const startTimeSec = Math.max(0, Math.round((dropX / zoomPixelsPerSec) * 10) / 10);
      const durationSec = data.durationSec || 5;

      await api.addClip(project.id, {
        trackId,
        mediaAssetId: data.mediaAssetId,
        startTimeSec,
        durationSec,
        trimInSec: 0,
        trimOutSec: durationSec,
      });

      addToast(`Clip placed onto track at ${startTimeSec.toFixed(1)}s!`, 'success');
      await loadTimeline();
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      addToast(`Failed to place clip: ${errMsg}`, 'error');
    }
  };

  const handleExportSrt = async () => {
    if (!project) return;
    try {
      const srtContent = await api.exportSrt(project.id);
      const blob = new Blob([srtContent], { type: 'text/plain;charset=utf-8' });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${project.title.toLowerCase().replace(/[^a-z0-9_-]/g, '_')}_subtitles.srt`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      addToast('Exported SRT subtitle file successfully.', 'success');
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      addToast(`Failed to export SRT: ${errMsg}`, 'error');
    }
  };

  const handleTimelineScrub = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!timelineCanvasRef.current) return;
    const rect = timelineCanvasRef.current.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const time = Math.max(0, clickX / zoomPixelsPerSec);
    setPlayheadTimeSec(time);
  };

  const formatTimecode = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    const frames = Math.floor((seconds % 1) * 24);
    return `00:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}:${frames
      .toString()
      .padStart(2, '0')}`;
  };

  const handleAutoGenerateSubtitles = async () => {
    if (!project) return;
    try {
      const res = await api.autoGenerateSubtitles(project.id);
      const count = Array.isArray(res) ? res.length : (res?.createdCount ?? 0);
      if (count === 0) {
        addToast('0 subtitle cues generated. Add scenes with dialogue in Script & Storyboard first.', 'warning');
      } else {
        addToast(`Generated ${count} subtitle cue(s) from screenplay.`, 'success');
      }
      await loadTimeline();
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      addToast(`Failed to generate subtitles: ${errMsg}`, 'error');
    }
  };

  const handleImportSrt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!srtInput.trim() || !project) return;
    setIsImportingSrt(true);
    try {
      const res = await api.importSrt(project.id, srtInput.trim());
      const count = Array.isArray(res) ? res.length : (res?.importedCount ?? 0);
      addToast(`Imported ${count} SRT subtitle cue(s).`, 'success');
      setSrtInput('');
      await loadTimeline();
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      addToast(`SRT import failed: ${errMsg}`, 'error');
    } finally {
      setIsImportingSrt(false);
    }
  };

  const totalDuration = Math.max(30, timelineState?.durationSec || 60);

  return (
    <div className="flex-1 flex flex-col bg-[#07090f] overflow-hidden select-none">
      {/* Top Half: Live Browser Rough-Cut Preview Player */}
      <div className="h-64 bg-slate-950/80 border-b border-slate-800 flex items-center justify-center p-4 relative">
        <div
          className={`h-full bg-black rounded-xl overflow-hidden relative border border-slate-800 shadow-2xl flex items-center justify-center group ${
            project?.aspectRatio === 'CINEMASCOPE_239'
              ? 'aspect-[2.39/1]'
              : project?.aspectRatio === 'VERTICAL_916'
                ? 'aspect-[9/16]'
                : project?.aspectRatio === 'ACADEMY_43'
                  ? 'aspect-[4/3]'
                  : 'aspect-video'
          }`}
        >
          {activeVideoClip ? (
            activeVideoClip.clipType === ClipType.TEXT_CARD ? (
              <div
                className="w-full h-full flex items-center justify-center p-6 text-center"
                style={{
                  backgroundColor: activeVideoClip.boxColor || '#000000',
                  color: activeVideoClip.fontColor || '#ffffff',
                  fontFamily: activeVideoClip.fontFamily || 'sans-serif',
                }}
              >
                <p className="text-xl font-bold tracking-wider">{activeVideoClip.textContent}</p>
              </div>
            ) : activeVideoClip.mediaAsset?.publicUrl ? (
              activeVideoClip.mediaAsset.assetType === AssetType.IMAGE_KEYFRAME ||
                activeVideoClip.mediaAsset.stemCategory === StemCategory.IMAGE ||
                /\.(png|jpe?g|webp|gif)$/i.test(activeVideoClip.mediaAsset.publicUrl) ? (
                <img
                  src={activeVideoClip.mediaAsset.publicUrl}
                  alt={activeVideoClip.mediaAsset.s3Key.split('/').pop() || 'Keyframe Preview'}
                  className="w-full h-full object-contain"
                />
              ) : (
                <video
                  key={activeVideoClip.id}
                  ref={videoPreviewRef}
                  src={activeVideoClip.mediaAsset.publicUrl}
                  preload="auto"
                  playsInline
                  controls
                  onLoadedMetadata={(e) => {
                    const targetLocalTime = Math.max(
                      0,
                      playheadTimeSec - activeVideoClip.startTimelineSec + (activeVideoClip.trimInSec || 0),
                    );
                    e.currentTarget.currentTime = targetLocalTime;
                  }}
                  muted={
                    timelineState?.tracks?.find((t) => t.id === activeVideoClip.trackId)?.isMuted ?? false
                  }
                  className="w-full h-full object-cover"
                />
              )
            ) : (
              <span className="text-xs text-slate-500 font-mono">No video media linked</span>
            )
          ) : (
            <div data-testid="preview-empty-state" className="flex flex-col items-center justify-center text-slate-600 gap-1">
              <span className="text-xs font-mono font-medium">Timeline Empty at Playhead</span>
            </div>
          )}

          {/* Active Audio Track Players (real Mute/Solo/dB Gain causality) */}
          {activeAudioClips.map((ac) => {
            const { muted, volume } = getEffectiveTrackAudio(ac.trackId);
            return (
              <audio
                key={ac.id}
                ref={(el) => {
                  audioRefs.current[ac.id] = el;
                  if (el) {
                    el.muted = muted;
                    el.volume = volume;
                  }
                }}
                data-testid={`timeline-audio-${ac.id}`}
                data-track-id={ac.trackId}
                src={ac.mediaAsset!.publicUrl}
                preload="auto"
                muted={muted}
                className="hidden"
              />
            );
          })}

          {/* Subtitle Burn-in Live Preview */}
          {activeSubtitle && (
            <div data-testid="preview-subtitle-overlay" className="absolute bottom-4 inset-x-8 text-center pointer-events-none">
              <span className="inline-block px-3 py-1 bg-black/80 text-yellow-300 font-bold text-xs rounded-md shadow-lg border border-yellow-500/20">
                {activeSubtitle}
              </span>
            </div>
          )}

          {/* 2.39:1 Cinema Safe-Zone Overlay */}
          <div className="absolute inset-0 border border-cyan-500/10 pointer-events-none" />

          {/* Timecode HUD */}
          <div data-testid="playhead-timecode" className="absolute top-2 right-2 px-2.5 py-1 bg-black/80 rounded-lg text-xs font-mono text-cyan-400 border border-slate-800">
            {formatTimecode(playheadTimeSec)}
          </div>
        </div>
      </div>

      {timelineError && (
        <div
          data-testid="timeline-error-banner"
          className="mx-6 mt-2 p-2.5 rounded-xl bg-rose-950/70 border border-rose-500/50 text-rose-200 text-xs flex items-start gap-2 whitespace-pre-wrap break-words max-h-48 overflow-y-auto"
        >
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <span className="min-w-0 flex-1 break-words">{timelineError}</span>
        </div>
      )}

      {/* Middle Toolbar: NLE Controls, Play/Pause, Blade, Ripple, Zoom */}
      <div className="h-12 bg-slate-900 border-b border-slate-800 px-6 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button
            data-testid="play-pause-btn"
            onClick={() => setIsPlaying(!isPlaying)}
            className="p-2 bg-cyan-500 hover:bg-cyan-400 text-slate-950 rounded-lg font-bold transition-colors"
            title="Space: Play/Pause"
          >
            {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-current" />}
          </button>

          <span className="font-mono text-xs font-bold text-slate-200 bg-slate-950 px-3 py-1.5 rounded-lg border border-slate-800">
            {formatTimecode(playheadTimeSec)}
          </span>

          <div className="h-4 w-px bg-slate-800" />

          <button
            data-testid="blade-btn"
            onClick={() => selectedClip && handleBladeSplit(selectedClip.id, playheadTimeSec)}
            disabled={!selectedClip}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-cyan-400 rounded-lg text-xs font-medium transition-colors disabled:opacity-40"
            title="Press 'B' to split clip under playhead"
          >
            <Scissors className="w-3.5 h-3.5" />
            <span>Blade (B)</span>
          </button>

          <button
            data-testid="lift-btn"
            onClick={() => selectedClip && handleDeleteClip(selectedClip.id, false)}
            disabled={!selectedClip}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-rose-400 rounded-lg text-xs font-medium transition-colors disabled:opacity-40"
            title="Press Delete for Lift Delete"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Lift (Del)</span>
          </button>

          <button
            data-testid="ripple-btn"
            onClick={() => selectedClip && handleDeleteClip(selectedClip.id, true)}
            disabled={!selectedClip}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-amber-400 rounded-lg text-xs font-medium transition-colors disabled:opacity-40"
            title="Press Shift+Delete for Ripple Delete"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Ripple (Shift+Del)</span>
          </button>

          <button
            type="button"
            data-testid="sync-storyboard-timeline-btn"
            onClick={async () => {
              if (!project?.id) return;
              try {
                await api.autoAssembleRoughCut(project.id, {
                  scope: 'FULL_PROJECT',
                  includeAnimaticKeyframes: true,
                  overwriteExisting: false,
                });
                await loadTimeline();
                addToast('Synced newly bound Storyboard shots to NLE Timeline.', 'success');
              } catch (err: any) {
                addToast(`Sync failed: ${err?.message || err}`, 'error');
              }
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-300 rounded-lg text-xs font-semibold transition-colors"
            title="Append newly bound Storyboard visuals and dialogue stems without overwriting existing timeline clips"
          >
            <Wand2 className="w-3.5 h-3.5" />
            <span>Sync Storyboard to Timeline</span>
          </button>
        </div>

        <div className="flex items-center gap-3">
          {/* Zoom Controls (Out / Slider / In / Fit) */}
          <div className="flex items-center gap-1.5 text-xs text-slate-400 font-mono">
            <button
              type="button"
              data-testid="zoom-out-btn"
              onClick={() => setZoomPixelsPerSec((z) => Math.max(15, z - 10))}
              className="p-1 bg-slate-950 hover:bg-slate-800 border border-slate-800 rounded text-slate-300 hover:text-cyan-400 transition-colors"
              title="Zoom Out"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <input
              type="range"
              min="15"
              max="120"
              value={zoomPixelsPerSec}
              onChange={(e) => setZoomPixelsPerSec(Number(e.target.value))}
              className="w-20 accent-cyan-500"
            />
            <button
              type="button"
              data-testid="zoom-in-btn"
              onClick={() => setZoomPixelsPerSec((z) => Math.min(120, z + 10))}
              className="p-1 bg-slate-950 hover:bg-slate-800 border border-slate-800 rounded text-slate-300 hover:text-cyan-400 transition-colors"
              title="Zoom In"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              data-testid="zoom-fit-btn"
              onClick={() => {
                const canvasW = timelineCanvasRef.current?.clientWidth || 900;
                const dur = Math.max(10, timelineState?.durationSec || 30);
                setZoomPixelsPerSec(Math.max(15, Math.min(120, Math.floor((canvasW - 40) / dur))));
              }}
              className="px-1.5 py-0.5 bg-slate-950 hover:bg-slate-800 border border-slate-800 rounded text-[10px] text-slate-300 hover:text-cyan-400 transition-colors flex items-center gap-1"
              title="Fit Timeline to View"
            >
              <Maximize2 className="w-3 h-3" /> Fit
            </button>
          </div>

          <div className="h-4 w-px bg-slate-800" />

          {/* Subtitles Drawer Toggle */}
          <button
            data-testid="subtitles-toggle-btn"
            onClick={() => setShowSubtitlePanel(!showSubtitlePanel)}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 rounded-lg text-xs font-medium transition-colors"
          >
            <FileText className="w-3.5 h-3.5 text-yellow-400" />
            <span>Subtitles</span>
          </button>

          {/* Auto-Assemble Rough Cut */}
          <button
            data-testid="auto-assemble-btn"
            onClick={handleAutoAssemble}
            className="flex items-center gap-1.5 px-3.5 py-1.5 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white rounded-lg text-xs font-bold shadow-md shadow-cyan-500/20 transition-all"
          >
            <Wand2 className="w-3.5 h-3.5" />
            <span>Auto-Assemble Cut</span>
          </button>
        </div>
      </div>

      {/* Bottom Half: Multi-Track Canvas & Track Headers */}
      <div className="flex-1 flex overflow-hidden">
        {/* Track Headers Column */}
        <div className="w-56 bg-slate-950 border-r border-slate-800 flex flex-col shrink-0 select-none">
          <div className="h-7 border-b border-slate-800 bg-slate-900/60 px-3 flex items-center justify-between text-[10px] font-mono font-bold text-slate-400">
            <span>TRACK CONTROLS</span>
            <button
              onClick={() => handleCreateCustomTrack(TrackType.VIDEO_V2)}
              className="text-cyan-400 hover:text-cyan-300 flex items-center gap-0.5"
              title="Add Custom Track"
            >
              <Plus className="w-3 h-3" /> Track
            </button>
          </div>

          <div className="flex-1 overflow-y-auto">
            {timelineState?.tracks?.map((track) => (
              <div
                key={track.id}
                className="h-16 px-3 border-b border-slate-800/80 flex items-center justify-between bg-slate-950/40"
              >
                <div className="min-w-0 pr-2">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-bold text-slate-200 truncate">
                      {(() => {
                        const rawName = track.name || track.trackType;
                        if (track.trackType === TrackType.VIDEO_V1 && (rawName === 'VIDEO_V1' || rawName === 'V2 VFX Titles')) return 'VIDEO V1';
                        if (track.trackType === TrackType.AUDIO_A1 && (rawName === 'AUDIO_A1' || rawName === 'V2 VFX Titles')) return 'AUDIO A1';
                        if (track.trackType === TrackType.AUDIO_A2 && (rawName === 'AUDIO_A2' || rawName === 'V2 VFX Titles')) return 'AUDIO A2';
                        if (track.trackType === TrackType.AUDIO_A3 && (rawName === 'AUDIO_A3' || rawName === 'V2 VFX Titles')) return 'AUDIO A3';
                        return rawName.replace(/_/g, ' ');
                      })()}
                    </span>
                    <button
                      onClick={() => handleRenameTrack(track)}
                      className="text-slate-500 hover:text-cyan-400 transition-colors p-0.5"
                      title="Rename track"
                    >
                      <Edit2 className="w-2.5 h-2.5" />
                    </button>
                    {!track.trackType.includes('MASTER') && (
                      <button
                        onClick={() => handleDeleteTrack(track)}
                        className="text-slate-500 hover:text-rose-400 transition-colors p-0.5"
                        title="Delete track"
                      >
                        <Trash2 className="w-2.5 h-2.5" />
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-1 mt-0.5">
                    {track.trackType.includes('VIDEO') ? (
                      <span className="text-[10px] font-mono text-blue-400/80">
                        100% • NORMAL
                      </span>
                    ) : (
                      <>
                        <span data-testid={`track-gain-label-${track.id}`} className="text-[10px] font-mono text-cyan-400/80">
                          {track.trackGainDb !== 0 ? `${track.trackGainDb}dB` : '0dB'} • {track.eqPreset}
                        </span>
                        <button
                          data-testid={`track-gain-up-${track.id}`}
                          onClick={() => handleAdjustGain(track, 1)}
                          className="text-slate-500 hover:text-cyan-300 px-0.5"
                          title="Gain +1dB"
                        >
                          <ChevronUp className="w-2.5 h-2.5" />
                        </button>
                        <button
                          data-testid={`track-gain-down-${track.id}`}
                          onClick={() => handleAdjustGain(track, -1)}
                          className="text-slate-500 hover:text-cyan-300 px-0.5"
                          title="Gain -1dB"
                        >
                          <ChevronDown className="w-2.5 h-2.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {track.trackType.includes('VIDEO') ? (
                    <button
                      onClick={() => handleToggleMute(track)}
                      data-testid={`video-visibility-${track.id}`}
                      title={track.isMuted ? 'Show video track' : 'Hide video track'}
                      className={`p-1 rounded text-[10px] font-mono font-bold transition-colors cursor-pointer ${track.isMuted
                        ? 'bg-rose-500/80 text-white shadow-sm'
                        : 'bg-slate-800 text-cyan-400 hover:text-cyan-300'
                        }`}
                    >
                      {track.isMuted ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  ) : (
                    <>
                      <button
                        data-testid={`track-mute-${track.id}`}
                        onClick={() => handleToggleMute(track)}
                        title={track.isMuted ? 'Unmute track' : 'Mute track'}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold transition-colors cursor-pointer ${track.isMuted ? 'bg-rose-500 text-white shadow-sm' : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                          }`}
                      >
                        M
                      </button>
                      <button
                        data-testid={`track-solo-${track.id}`}
                        onClick={() => handleToggleSolo(track)}
                        title={track.isSolo ? 'Disable solo' : 'Solo track'}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold transition-colors cursor-pointer ${track.isSolo ? 'bg-amber-500 text-black shadow-sm' : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                          }`}
                      >
                        S
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Timeline Tracks & Clips Canvas */}
        <div
          ref={timelineCanvasRef}
          onClick={handleTimelineScrub}
          className="flex-1 bg-[#090c15] overflow-x-auto overflow-y-auto relative cursor-crosshair"
        >
          {/* Timeline Time Ruler */}
          <div
            className="h-7 border-b border-slate-800 bg-slate-900/60 sticky top-0 z-20 flex items-center pointer-events-none"
            style={{ width: `${totalDuration * zoomPixelsPerSec}px` }}
          >
            {Array.from({ length: Math.ceil(totalDuration) }).map((_, sec) => (
              <div
                key={sec}
                className="absolute text-[10px] font-mono text-slate-500 border-l border-slate-800 pl-1 h-3"
                style={{ left: `${sec * zoomPixelsPerSec}px` }}
              >
                {sec % 5 === 0 ? `${sec}s` : ''}
              </div>
            ))}
          </div>

          {/* 60fps Decoupled Red Playhead */}
          <div
            className="absolute top-0 bottom-0 w-0.5 bg-rose-500 z-30 pointer-events-none transition-transform"
            style={{
              transform: `translateX(${playheadTimeSec * zoomPixelsPerSec}px)`,
            }}
          >
            <div className="w-3 h-3 bg-rose-500 -ml-[5px] rotate-45" />
          </div>

          {/* Track Lanes */}
          <div style={{ width: `${totalDuration * zoomPixelsPerSec}px` }}>
            {timelineState?.tracks?.map((track) => {
              // Resolve clips belonging to this track, factoring in live drag preview across tracks
              const trackClips =
                timelineState.clips?.filter((c) => {
                  if (dragState && dragState.clipId === c.id) {
                    return dragState.previewTrackId === track.id;
                  }
                  return c.trackId === track.id;
                }) || [];

              const isVideoTrack = track.trackType.includes('VIDEO');

              return (
                <div
                  key={track.id}
                  data-track-id={track.id}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'copy';
                  }}
                  onDrop={(e) => handleDropOnTrack(e, track.id)}
                  className="h-16 border-b border-slate-800/60 relative bg-slate-950/20"
                >
                  {trackClips.map((clip) => {
                    const isDraggingThis = dragState?.clipId === clip.id;
                    const startSec = isDraggingThis ? dragState.previewStartSec : clip.startTimelineSec;
                    const durationSec = isDraggingThis
                      ? dragState.previewDurationSec
                      : clip.endTimelineSec - clip.startTimelineSec;
                    const widthPx = Math.max(24, durationSec * zoomPixelsPerSec);
                    const leftPx = startSec * zoomPixelsPerSec;
                    const isSelected = selectedClip?.id === clip.id;

                    return (
                      <div
                        key={clip.id}
                        data-testid={`timeline-clip-${clip.id}`}
                        onPointerDown={(e) => handlePointerDown(e, clip, 'move')}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedClip(clip);
                        }}
                        className={`absolute top-1 bottom-1 rounded-lg px-2 py-1 text-xs overflow-hidden flex flex-col justify-between border cursor-move transition-shadow ${isSelected
                          ? 'ring-2 ring-cyan-400 border-white z-10'
                          : isVideoTrack
                            ? 'bg-blue-950/70 border-blue-500/40 text-blue-200'
                            : 'bg-emerald-950/70 border-emerald-500/40 text-emerald-200'
                          } ${isDraggingThis ? 'opacity-90 shadow-lg ring-2 ring-cyan-400' : ''}`}
                        style={{
                          left: `${leftPx}px`,
                          width: `${widthPx}px`,
                        }}
                      >
                        {/* Left Trim Handle */}
                        <div
                          data-testid={`trim-handle-left-${clip.id}`}
                          onPointerDown={(e) => handlePointerDown(e, clip, 'trim-left')}
                          className="absolute left-0 top-0 bottom-0 w-2.5 cursor-ew-resize hover:bg-cyan-400 bg-cyan-500/30 z-20 transition-colors"
                          title="Drag to trim in-point"
                        />

                        {/* Clip Content */}
                        <div className="font-bold truncate text-[11px] px-1 pointer-events-none select-none">
                          {clip.clipType === ClipType.TEXT_CARD
                            ? `Title: "${clip.textContent?.substring(0, 15)}"`
                            : (() => {
                              const raw = clip.mediaAsset?.s3Key.split('/').pop() || 'Media Clip';
                              try {
                                return decodeURIComponent(raw);
                              } catch {
                                return raw;
                              }
                            })()}
                        </div>
                        <div className="flex items-center justify-between text-[9px] font-mono opacity-80 px-1 pointer-events-none select-none">
                          <span>{startSec.toFixed(1)}s</span>
                          <span>{(startSec + durationSec).toFixed(1)}s</span>
                        </div>

                        {/* Right Trim Handle */}
                        <div
                          data-testid={`trim-handle-right-${clip.id}`}
                          onPointerDown={(e) => handlePointerDown(e, clip, 'trim-right')}
                          className="absolute right-0 top-0 bottom-0 w-2.5 cursor-ew-resize hover:bg-cyan-400 bg-cyan-500/30 z-20 transition-colors"
                          title="Drag to trim out-point"
                        />
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Subtitles Drawer Panel */}
      {showSubtitlePanel && (
        <div className="h-44 bg-slate-950 border-t border-slate-800 p-4 flex gap-6 overflow-hidden animate-in slide-in-from-bottom duration-150">
          <div className="w-1/3 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <FileText className="w-4 h-4 text-yellow-400" />
                <h4 className="text-xs font-bold text-slate-100 uppercase">Subtitle Editor</h4>
              </div>
              <p className="text-[11px] text-slate-400 leading-snug">
                Auto-generate dialogue captions or import an external <strong>.srt</strong> sidecar file.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                data-testid="subtitles-auto-btn"
                onClick={handleAutoGenerateSubtitles}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-yellow-500/20 hover:bg-yellow-500/30 text-yellow-300 border border-yellow-500/30 rounded-lg text-xs font-semibold"
              >
                <Sparkles className="w-3.5 h-3.5" /> Auto-Generate
              </button>

              <button
                data-testid="subtitles-export-btn"
                type="button"
                onClick={handleExportSrt}
                className="flex items-center gap-1 px-3 py-1.5 bg-slate-900 border border-slate-800 text-slate-300 hover:text-cyan-300 hover:border-slate-700 rounded-lg text-xs font-medium transition-colors cursor-pointer"
                title="Download SRT sidecar file"
              >
                <Download className="w-3 h-3" /> Export .SRT
              </button>
            </div>
          </div>

          <form onSubmit={handleImportSrt} className="flex-1 flex flex-col">
            <textarea
              data-testid="subtitles-srt-input"
              rows={3}
              value={srtInput}
              onChange={(e) => setSrtInput(e.target.value)}
              placeholder={`1\n00:00:01,000 --> 00:00:04,000\nThey know we're here. Keep moving.`}
              className="flex-1 p-2 bg-slate-900 border border-slate-800 rounded-lg text-xs font-mono text-slate-200 placeholder-slate-600 resize-none"
            />
            <div className="flex justify-end pt-2">
              <button
                data-testid="subtitles-import-btn"
                type="submit"
                disabled={isImportingSrt || !srtInput.trim()}
                className="px-4 py-1.5 bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold rounded-lg disabled:opacity-50"
              >
                {isImportingSrt ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Import SRT'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
