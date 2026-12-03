import React, { useState, useEffect } from 'react';
import { useStudio } from '../../context/StudioContext';
import {
  QcReport,
  ExportJob,
  ExportPreset,
  ExportStatus,
  ColorGradePreset,
  LoudnessNorm,
  SubtitleExportMode,
} from '../../types';
import { api } from '../../lib/api';
import {
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Film,
  Download,
  Play,
  RotateCcw,
  Loader2,
  Layers,
  FileCode,
  Music,
  Sliders,
  Sparkles,
  AlertCircle,
  Activity,
} from 'lucide-react';

export const ExportMasteringView: React.FC = () => {
  const { project, addToast, addTrackedExportJob } = useStudio();
  const [qcReport, setQcReport] = useState<QcReport | null>(null);
  const [isCheckingQc, setIsCheckingQc] = useState(false);
  const [exportJobs, setExportJobs] = useState<ExportJob[]>([]);
  const [isLoadingExports, setIsLoadingExports] = useState(false);

  // Export Form Configuration
  const [selectedPreset, setSelectedPreset] = useState<ExportPreset>(ExportPreset.WEB_MASTER_1080P);
  const [colorGrade, setColorGrade] = useState<ColorGradePreset>(ColorGradePreset.WARM_FILM_35MM);
  const [cinemaLetterbox, setCinemaLetterbox] = useState(true);
  const [autoDucking, setAutoDucking] = useState(true);
  const [loudnessNorm, setLoudnessNorm] = useState<LoudnessNorm>(LoudnessNorm.EBU_R128_WEB);
  const [subtitleMode, setSubtitleMode] = useState<SubtitleExportMode>(SubtitleExportMode.NONE);
  const [ffmpegColorGrade, setFfmpegColorGrade] = useState<string>('NATURAL_CINEMA');
  const [burnSubtitles, setBurnSubtitles] = useState<boolean>(false);
  const [srtPreview, setSrtPreview] = useState<string>('');
  const [isExporting, setIsExporting] = useState(false);

  // Stage 06 EBU R128 DSP & Mastering State (persisted in PostgreSQL)
  const [qcError, setQcError] = useState<string>('');
  const [isScanningLoudness, setIsScanningLoudness] = useState(false);
  const [isNormalizing, setIsNormalizing] = useState(false);
  const [lastScan, setLastScan] = useState<{
    integratedLufs: number;
    truePeakDbtp: number;
    loudnessRangeLu: number;
    scannedAt?: string;
  } | null>(null);
  const [normalizedAudioUrl, setNormalizedAudioUrl] = useState<string>('');

  useEffect(() => {
    if (project?.id) {
      runQcScan();
      loadExports();
      api.fetchExportedSrtText(project.id).then(setSrtPreview).catch(() => {});
    }
  }, [project?.id]);

  // Poll active export jobs so the UI list transitions to COMPLETED automatically
  useEffect(() => {
    if (!project?.id) return;
    const hasActive = exportJobs.some(
      (j) =>
        j.status !== ExportStatus.COMPLETED &&
        j.status !== ExportStatus.FAILED &&
        j.status !== ExportStatus.CANCELLED,
    );
    if (!hasActive) return;

    const timer = setInterval(async () => {
      try {
        const list = await api.listProjectExports(project.id);
        setExportJobs(list);
      } catch {
        // ignore transient poll errors
      }
    }, 2500);

    return () => clearInterval(timer);
  }, [project?.id, exportJobs]);

  const runQcScan = async () => {
    if (!project?.id) return;
    setIsCheckingQc(true);
    setQcError('');
    try {
      const report = await api.runTimelineQc(project.id);
      setQcReport(report);
      const mp = report.masteringProfile;
      if (mp) {
        if (mp.exportPreset) setSelectedPreset(mp.exportPreset as ExportPreset);
        if (mp.colorGradePreset) setColorGrade(mp.colorGradePreset as ColorGradePreset);
        if (mp.loudnessNorm) setLoudnessNorm(mp.loudnessNorm as LoudnessNorm);
        if (typeof mp.cinemaLetterbox === 'boolean') setCinemaLetterbox(mp.cinemaLetterbox);
        if (typeof mp.autoDuckingEnabled === 'boolean') setAutoDucking(mp.autoDuckingEnabled);
        if (mp.lastScan) setLastScan(mp.lastScan);
        if (mp.normalizedAudioUrl) setNormalizedAudioUrl(mp.normalizedAudioUrl);
      }
    } catch (err: any) {
      const msg = err?.message || 'QC diagnostic failed';
      setQcError(msg);
      addToast(`QC diagnostic failed: ${msg}`, 'error');
    } finally {
      setIsCheckingQc(false);
    }
  };

  const persistProfilePatch = async (patch: Record<string, any>) => {
    if (!project?.id) return;
    try {
      await api.updateMasteringProfile(project.id, patch);
    } catch (err: any) {
      setQcError(err?.message || 'Failed to persist mastering profile');
    }
  };

  const handleRunLoudnessScan = async () => {
    if (!project?.id) return;
    setIsScanningLoudness(true);
    setQcError('');
    try {
      const res = await api.runLoudnessScan(project.id);
      setLastScan(res);
      addToast(`EBU R128 scan complete: ${res.integratedLufs} LUFS`, 'success');
    } catch (err: any) {
      const msg = err?.message || 'EBU R128 scan failed';
      setQcError(msg);
      addToast(msg, 'error');
    } finally {
      setIsScanningLoudness(false);
    }
  };

  const handleRunLoudnessNormalize = async () => {
    if (!project?.id) return;
    setIsNormalizing(true);
    setQcError('');
    try {
      const targetLufs = loudnessNorm === LoudnessNorm.EBU_R128_CINEMA ? -24 : -14;
      const res = await api.runLoudnessNormalize(project.id, { targetLufs, loudnessNorm });
      setLastScan(res.after);
      setNormalizedAudioUrl(res.normalizedAudioUrl);
      addToast(`Audio normalized (${res.before.integratedLufs} -> ${res.after.integratedLufs} LUFS)!`, 'success');
    } catch (err: any) {
      const msg = err?.message || 'Loudness normalization failed';
      setQcError(msg);
      addToast(msg, 'error');
    } finally {
      setIsNormalizing(false);
    }
  };

  const loadExports = async () => {
    if (!project?.id) return;
    setIsLoadingExports(true);
    try {
      const list = await api.listProjectExports(project.id);
      setExportJobs(list);
    } catch (err: any) {
      addToast(`Failed to load exports: ${err.message}`, 'error');
    } finally {
      setIsLoadingExports(false);
    }
  };

  const handleTriggerExport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!project) return;

    setIsExporting(true);
    try {
      const res = await api.createExport(project.id, {
        exportPreset: selectedPreset,
        colorGradePreset: colorGrade,
        colorGrade: ffmpegColorGrade,
        burnSubtitles,
        cinemaLetterbox,
        autoDuckingEnabled: autoDucking,
        loudnessNorm,
        subtitleMode,
      });

      addTrackedExportJob(res.exportId, `Master Render (${selectedPreset})`);
      addToast(`Server-side FFmpeg render job queued!`, 'success');
      await loadExports();
    } catch (err: any) {
      const msg = err?.message || 'Export failed';
      setQcError(msg);
      addToast(`Export failed: ${msg}`, 'error');
    } finally {
      setIsExporting(false);
    }
  };

  const handleCancelExport = async (exportId: string) => {
    try {
      await api.cancelExport(exportId);
      addToast('Export job cancelled.', 'info');
      await loadExports();
    } catch (err: any) {
      addToast(`Cancel failed: ${err.message}`, 'error');
    }
  };

  return (
    <div className="flex-1 flex flex-col bg-[#07090f] overflow-y-auto p-8 space-y-8">
      {qcError && (
        <div
          data-testid="qc-error-banner"
          className="p-4 rounded-xl bg-rose-950/70 border border-rose-500/50 text-rose-200 text-xs flex items-start gap-2.5 whitespace-pre-wrap break-words max-h-48 overflow-y-auto"
        >
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <span className="min-w-0 flex-1 break-words">{qcError}</span>
        </div>
      )}

      {/* Top Banner: Pre-Flight Timeline QC Diagnostic Scan */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl">
        <div className="flex items-center justify-between pb-4 border-b border-slate-800">
          <div className="flex items-center gap-3">
            {qcReport?.hasErrors ? (
              <div className="p-2 bg-rose-500/10 border border-rose-500/20 text-rose-400 rounded-xl">
                <XCircle className="w-5 h-5" />
              </div>
            ) : qcReport?.canExport ? (
              <div className="p-2 bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 rounded-xl">
                <CheckCircle2 className="w-5 h-5" />
              </div>
            ) : (
              <div className="p-2 bg-amber-500/10 border border-amber-500/20 text-amber-400 rounded-xl">
                <AlertTriangle className="w-5 h-5" />
              </div>
            )}
            <div>
              <h2 className="text-base font-bold text-slate-100">
                Pre-Flight Timeline QC Diagnostics
              </h2>
              <p className="text-xs text-slate-400">
                Automated audio/video conformance check prior to FFmpeg master encoding
              </p>
            </div>
          </div>

          <button
            onClick={runQcScan}
            disabled={isCheckingQc}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-700 text-slate-300 rounded-xl text-xs font-semibold transition-colors"
          >
            {isCheckingQc ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
            Re-run Diagnostic Scan
          </button>
        </div>

        {/* QC Diagnostics Output */}
        <div className="pt-4 space-y-3">
          {qcReport ? (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-xs font-mono">
                <div className="p-3 bg-slate-950/80 rounded-xl border border-slate-800">
                  <span className="text-slate-500 block text-[10px]">TOTAL DURATION</span>
                  <span className="font-bold text-cyan-400 text-sm">{qcReport.totalDurationSec.toFixed(1)}s</span>
                </div>
                <div className="p-3 bg-slate-950/80 rounded-xl border border-slate-800">
                  <span className="text-slate-500 block text-[10px]">TOTAL CLIPS</span>
                  <span className="font-bold text-slate-200 text-sm">{qcReport.totalClipsCount}</span>
                </div>
                <div className="p-3 bg-slate-950/80 rounded-xl border border-slate-800">
                  <span className="text-slate-500 block text-[10px]">VISUAL COVERAGE</span>
                  <span className="font-bold text-emerald-400 text-sm">
                    {qcReport.projectDiagnostics
                      ? `${qcReport.projectDiagnostics.shotsWithVisuals} / ${qcReport.projectDiagnostics.totalShots} shots`
                      : 'N/A'}
                  </span>
                </div>
                <div className="p-3 bg-slate-950/80 rounded-xl border border-slate-800">
                  <span className="text-slate-500 block text-[10px]">AUDIO STEMS / ASPECT</span>
                  <span className="font-bold text-amber-300 text-sm">
                    {qcReport.projectDiagnostics
                      ? `${qcReport.projectDiagnostics.shotsWithAudio}/${qcReport.projectDiagnostics.scriptedDialogueShots} • ${qcReport.projectDiagnostics.projectAspectRatio}`
                      : project?.aspectRatio}
                  </span>
                </div>
                <div className="p-3 bg-slate-950/80 rounded-xl border border-slate-800">
                  <span className="text-slate-500 block text-[10px]">QC STATUS</span>
                  <span
                    className={`font-bold text-sm ${
                      qcReport.canExport ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {qcReport.canExport ? 'PASSED (READY)' : 'FAILED (BLOCKED)'}
                  </span>
                </div>
                <div className="p-3 bg-slate-950/80 rounded-xl border border-slate-800">
                  <span className="text-slate-500 block text-[10px]">DIAGNOSTIC ISSUES</span>
                  <span className="font-bold text-slate-200 text-sm">{qcReport.issuesCount} Issues</span>
                </div>
              </div>
              {qcReport.projectDiagnostics?.latestMasterRender && (
                <div className="p-3 bg-slate-950/80 rounded-xl border border-emerald-500/30 flex items-center justify-between gap-3 text-xs font-mono">
                  <span className="text-slate-300">
                    Latest Master Render: MinIO HTTP {qcReport.projectDiagnostics.latestMasterRender.httpStatus}
                    {qcReport.projectDiagnostics.latestMasterRender.fileSizeBytes
                      ? ` (${(qcReport.projectDiagnostics.latestMasterRender.fileSizeBytes / 1024).toFixed(1)} KB)`
                      : ''}
                  </span>
                  <a
                    href={qcReport.projectDiagnostics.latestMasterRender.outputUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 rounded-lg text-[11px]"
                  >
                    <Download className="w-3 h-3" /> Download Master .mp4
                  </a>
                </div>
              )}

              {qcReport.issues && qcReport.issues.length > 0 && (
                <div className="mt-3 divide-y divide-slate-800/80 border border-slate-800 rounded-xl overflow-hidden text-xs">
                  {qcReport.issues.map((iss, idx) => (
                    <div key={idx} className="p-3 bg-slate-950/60 flex items-center gap-3">
                      {iss.severity === 'ERROR' ? (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-rose-950 border border-rose-500/30 text-rose-400">
                          BLOCKER
                        </span>
                      ) : (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-950 border border-amber-500/30 text-amber-400">
                          WARNING
                        </span>
                      )}
                      <span className="font-mono text-slate-300 flex-1">{iss.message}</span>
                      <span className="text-[10px] font-mono text-slate-500">{iss.code}</span>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            <div className="text-center py-6 text-slate-500 text-xs">Running pre-flight QC scan...</div>
          )}
        </div>
      </div>

      {/* EBU R128 DSP Loudness Metering & Normalization Panel */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-violet-500/10 border border-violet-500/20 text-violet-400 rounded-xl">
              <Activity className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-100">EBU R128 Loudness DSP & Master Normalization</h2>
              <p className="text-xs text-slate-400">
                Real FFmpeg ebur128=peak=true measurement &amp; loudnorm mastering persisted in MinIO S3
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              data-testid="run-ebur128-btn"
              disabled={isScanningLoudness}
              onClick={handleRunLoudnessScan}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-slate-950 hover:bg-slate-800 border border-violet-500/40 text-violet-300 rounded-xl text-xs font-semibold disabled:opacity-50"
            >
              {isScanningLoudness ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Activity className="w-3.5 h-3.5" />}
              Run EBU R128 Scan
            </button>
            <button
              type="button"
              data-testid="run-loudnorm-btn"
              disabled={isNormalizing}
              onClick={handleRunLoudnessNormalize}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-violet-600 hover:bg-violet-500 text-white rounded-xl text-xs font-bold disabled:opacity-50"
            >
              {isNormalizing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Music className="w-3.5 h-3.5" />}
              Normalize Audio Master ({loudnessNorm === LoudnessNorm.EBU_R128_CINEMA ? '-24 LUFS' : '-14 LUFS'})
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-xs font-mono">
          <div className="p-3 bg-slate-950/80 rounded-xl border border-slate-800">
            <span className="text-slate-500 block text-[10px]">INTEGRATED (LUFS)</span>
            <span data-testid="lufs-value" className="font-bold text-cyan-400 text-sm">
              {lastScan ? `${lastScan.integratedLufs} LUFS` : 'Not Scanned'}
            </span>
          </div>
          <div className="p-3 bg-slate-950/80 rounded-xl border border-slate-800">
            <span className="text-slate-500 block text-[10px]">TRUE PEAK (dBTP)</span>
            <span data-testid="truepeak-value" className="font-bold text-emerald-400 text-sm">
              {lastScan ? `${lastScan.truePeakDbtp} dBTP` : '—'}
            </span>
          </div>
          <div className="p-3 bg-slate-950/80 rounded-xl border border-slate-800">
            <span className="text-slate-500 block text-[10px]">LOUDNESS RANGE (LRA)</span>
            <span data-testid="lra-value" className="font-bold text-slate-200 text-sm">
              {lastScan ? `${lastScan.loudnessRangeLu} LU` : '—'}
            </span>
          </div>
          <div className="p-3 bg-slate-950/80 rounded-xl border border-slate-800 flex flex-col justify-center">
            <span className="text-slate-500 block text-[10px] mb-1">NORMALIZED MASTER (.WAV)</span>
            {normalizedAudioUrl ? (
              <audio data-testid="normalized-audio-player" controls src={normalizedAudioUrl} className="w-full h-7" />
            ) : (
              <span className="text-slate-500 text-[11px]">Not normalized yet</span>
            )}
          </div>
        </div>
      </div>

      {/* Middle Grid: Export Configuration & Mastering Engine */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        {/* Render Form */}
        <form onSubmit={handleTriggerExport} className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl space-y-5">
          <div className="flex items-center gap-2 pb-3 border-b border-slate-800">
            <Film className="w-5 h-5 text-cyan-400" />
            <h3 className="text-sm font-bold text-slate-100">Mastering & Encoding Setup</h3>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">Export Preset</label>
            <select
              data-testid="export-preset-select"
              value={selectedPreset}
              onChange={(e) => {
                const v = e.target.value as ExportPreset;
                setSelectedPreset(v);
                persistProfilePatch({ exportPreset: v });
              }}
              className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-xs text-slate-100 font-semibold"
            >
              <option value={ExportPreset.WEB_MASTER_1080P}>1080p Broadcast Master (ProRes/H.264 CFR)</option>
              <option value={ExportPreset.CINEMA_MASTER_4K}>4K DCI Cinema Exhibition Master</option>
              <option value={ExportPreset.PREVIEW_ANIMATIC_720P}>720p Fast Animatic Preview</option>
              <option value={ExportPreset.DRAFT_480P_FAST}>480p Ultra-Fast Offline Draft</option>
              <option value={ExportPreset.SOCIAL_VERTICAL_9_16}>9:16 Social Reel / TikTok Format</option>
              <option value={ExportPreset.AUDIO_STEMS_BUNDLE}>Discrete Audio Stems Bundle (.ZIP)</option>
              <option value={ExportPreset.NLE_TIMELINE_INTERCHANGE}>NLE Timeline Interchange (CMX 3600 EDL + FCPXML)</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">Cinematic Color LUT</label>
              <select
                data-testid="color-lut-select"
                value={colorGrade}
                onChange={(e) => {
                  const v = e.target.value as ColorGradePreset;
                  setColorGrade(v);
                  persistProfilePatch({ colorGradePreset: v });
                }}
                className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-xs text-slate-100"
              >
                <option value={ColorGradePreset.WARM_FILM_35MM}>Warm Film 35mm Stock</option>
                <option value={ColorGradePreset.CINEMATIC_TEAL_ORANGE}>Cinematic Teal & Orange</option>
                <option value={ColorGradePreset.NOIR_MONOCHROME}>Noir High-Contrast Monochrome</option>
                <option value={ColorGradePreset.VIBRANT_ANIMATION}>Vibrant Animation Pop</option>
                <option value={ColorGradePreset.NONE}>Flat Rec.709 (No Grade)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">EBU R128 Loudness</label>
              <select
                data-testid="loudness-target-select"
                value={loudnessNorm}
                onChange={(e) => {
                  const v = e.target.value as LoudnessNorm;
                  setLoudnessNorm(v);
                  persistProfilePatch({ loudnessNorm: v });
                }}
                className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-xs text-slate-100 font-mono"
              >
                <option value={LoudnessNorm.EBU_R128_WEB}>-14 LUFS (Streaming/Web)</option>
                <option value={LoudnessNorm.EBU_R128_CINEMA}>-24 LUFS (Broadcast/Cinema)</option>
                <option value={LoudnessNorm.NONE}>Unnormalized Mix</option>
              </select>
            </div>
          </div>

          {/* Live Color LUT & Letterbox Preview Strip */}
          <div
            data-testid="lut-preview-box"
            data-lut={colorGrade}
            className="h-20 rounded-xl border border-slate-800 overflow-hidden relative flex items-center justify-center bg-gradient-to-r from-cyan-900 via-amber-700 to-slate-900"
            style={{
              filter:
                colorGrade === ColorGradePreset.NOIR_MONOCHROME
                  ? 'grayscale(1) contrast(1.25)'
                  : colorGrade === ColorGradePreset.WARM_FILM_35MM
                    ? 'sepia(0.28) contrast(1.08)'
                    : colorGrade === ColorGradePreset.CINEMATIC_TEAL_ORANGE
                      ? 'saturate(1.25) contrast(1.12)'
                      : colorGrade === ColorGradePreset.VIBRANT_ANIMATION
                        ? 'saturate(1.45) brightness(1.05)'
                        : 'none',
            }}
          >
            {cinemaLetterbox && (
              <>
                <div className="absolute top-0 inset-x-0 h-2.5 bg-black" />
                <div className="absolute bottom-0 inset-x-0 h-2.5 bg-black" />
              </>
            )}
            <span className="text-[11px] font-mono font-bold text-white bg-black/60 px-2.5 py-1 rounded">
              LUT Preview: {colorGrade} {cinemaLetterbox ? '• 2.39:1 Matte' : ''}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-4 pt-1">
            <label className="flex items-center gap-2 p-3 bg-slate-950/70 border border-slate-800 rounded-xl text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={cinemaLetterbox}
                onChange={(e) => {
                  setCinemaLetterbox(e.target.checked);
                  persistProfilePatch({ cinemaLetterbox: e.target.checked });
                }}
                className="accent-cyan-500 rounded"
              />
              <span>2.39:1 Cinema Letterbox Matte</span>
            </label>

            <label className="flex items-center gap-2 p-3 bg-slate-950/70 border border-slate-800 rounded-xl text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={autoDucking}
                onChange={(e) => {
                  setAutoDucking(e.target.checked);
                  persistProfilePatch({ autoDuckingEnabled: e.target.checked });
                }}
                className="accent-cyan-500 rounded"
              />
              <span>Sidechain Music Auto-Ducking</span>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-4 pt-1">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">FFmpeg Cinema Color Grade (LUT)</label>
              <select
                data-testid="ffmpeg-color-grade-select"
                value={ffmpegColorGrade}
                onChange={(e) => setFfmpegColorGrade(e.target.value)}
                className="w-full px-3.5 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-slate-100"
              >
                <option value="NATURAL_CINEMA">Natural Cinema (Default)</option>
                <option value="TEAL_AND_ORANGE">Teal & Orange Blockbuster</option>
                <option value="MOODY_NOIR">Moody Noir</option>
                <option value="GOLDEN_DESERT">Golden Desert</option>
              </select>
            </div>

            <label className="flex items-center gap-2 p-3 bg-slate-950/70 border border-slate-800 rounded-xl text-xs text-slate-300 cursor-pointer self-end">
              <input
                data-testid="burn-subtitles-checkbox"
                type="checkbox"
                checked={burnSubtitles}
                onChange={(e) => setBurnSubtitles(e.target.checked)}
                className="accent-cyan-500 rounded"
              />
              <span>Burn Subtitles into Video (Windows-Safe)</span>
            </label>
          </div>

          {/* Subtitle Cues Preview & Deliverable Blob Downloads */}
          <div className="p-3.5 bg-slate-950/80 border border-slate-800 rounded-xl space-y-2.5">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <span className="text-xs font-semibold text-slate-300">Audio-Synced Subtitle Cues (.srt) & Production Bible</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="download-subtitles-srt-btn"
                  onClick={async () => {
                    if (!project) return;
                    try {
                      const srt = await api.fetchExportedSrtText(project.id);
                      setSrtPreview(srt);
                      const blob = new Blob([srt], { type: 'application/x-subrip;charset=utf-8' });
                      const url = window.URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `${project.title.toLowerCase().replace(/[^a-z0-9_-]/g, '_')}_subtitles.srt`;
                      document.body.appendChild(a);
                      a.click();
                      a.remove();
                      window.URL.revokeObjectURL(url);
                      addToast('Downloaded audio-synced .srt subtitles.', 'success');
                    } catch (err: any) {
                      addToast(`SRT download failed: ${err?.message || String(err)}`, 'error');
                    }
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-900 hover:bg-slate-800 border border-slate-700 text-cyan-300 rounded-lg text-[11px] font-semibold"
                >
                  <Download className="w-3 h-3" /> Download Subtitles (.srt)
                </button>
                <button
                  type="button"
                  data-testid="download-bible-json-btn"
                  onClick={async () => {
                    if (!project) return;
                    try {
                      const jsonText = await api.fetchProductionBibleJson(project.id);
                      const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
                      const url = window.URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = 'cinecraft-production-bible.json';
                      document.body.appendChild(a);
                      a.click();
                      a.remove();
                      window.URL.revokeObjectURL(url);
                      addToast('Downloaded Production Bible (.json).', 'success');
                    } catch (err: any) {
                      addToast(`Bible export failed: ${err?.message || String(err)}`, 'error');
                    }
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-900 hover:bg-slate-800 border border-slate-700 text-emerald-300 rounded-lg text-[11px] font-semibold"
                >
                  <FileCode className="w-3 h-3" /> Download Production Bible (.json)
                </button>
              </div>
            </div>
            <pre
              data-testid="subtitle-cues-preview"
              className="p-2.5 bg-slate-900/90 border border-slate-800 rounded-lg text-[11px] font-mono text-slate-300 max-h-24 overflow-y-auto whitespace-pre-wrap"
            >
              {srtPreview.trim() ? srtPreview : 'No spoken dialogue cues detected yet.'}
            </pre>
          </div>

          <button
            data-testid="trigger-export-btn"
            type="submit"
            disabled={isExporting || (qcReport !== null && !qcReport.canExport)}
            className="w-full py-3 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white font-bold rounded-xl shadow-lg shadow-cyan-500/20 text-xs flex items-center justify-center gap-2 disabled:opacity-50 transition-all cursor-pointer"
          >
            {isExporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            {qcReport?.canExport === false ? 'Resolve QC Errors Before Master Render' : 'Trigger Server-Side Master Render'}
          </button>
        </form>

        {/* Active & Recent Render Artifacts Deck */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-3 border-b border-slate-800 mb-4">
              <h3 className="text-sm font-bold text-slate-100">Export Artifact Vault ({exportJobs.length})</h3>
              <span className="text-[11px] text-cyan-400 font-mono">MinIO S3 Presigned URLs</span>
            </div>

            <div className="space-y-3 max-h-96 overflow-y-auto">
              {exportJobs.length === 0 ? (
                <div className="py-16 text-center text-slate-500 text-xs">
                  No export artifacts generated yet. Configure options on the left to start!
                </div>
              ) : (
                exportJobs.map((job) => (
                  <div
                    key={job.id}
                    data-testid="export-job-card"
                    className="p-4 bg-slate-950/80 border border-slate-800 rounded-xl space-y-2.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-100">{job.exportPreset}</span>
                      <span
                        className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded ${
                          job.status === ExportStatus.COMPLETED
                            ? 'bg-emerald-950 text-emerald-400 border border-emerald-500/30'
                            : job.status === ExportStatus.FAILED
                            ? 'bg-rose-950 text-rose-400 border border-rose-500/30'
                            : job.status === ExportStatus.CANCELLED
                            ? 'bg-slate-800 text-slate-400 border border-slate-700'
                            : 'bg-cyan-950 text-cyan-400 border border-cyan-500/30 animate-pulse'
                        }`}
                      >
                        {job.status}
                      </span>
                    </div>

                    {job.status === ExportStatus.FAILED && job.errorMessage && (
                      <div
                        data-testid={`export-error-${job.id}`}
                        className="p-2.5 rounded-lg bg-rose-950/50 border border-rose-500/30 text-rose-200 text-xs whitespace-pre-wrap break-words max-h-48 overflow-y-auto"
                      >
                        {job.errorMessage}
                      </div>
                    )}

                    {/* Progress Bar */}
                    <div className="w-full bg-slate-800 rounded-full h-1.5 overflow-hidden">
                      <div
                        className="h-full bg-cyan-400 transition-all duration-300"
                        style={{ width: `${job.progress}%` }}
                      />
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1">
                      <span>{job.progress}% Complete</span>
                      <div className="flex items-center gap-2">
                        {job.status !== ExportStatus.COMPLETED &&
                          job.status !== ExportStatus.FAILED &&
                          job.status !== ExportStatus.CANCELLED && (
                            <button
                              type="button"
                              onClick={() => handleCancelExport(job.id)}
                              className="px-2.5 py-1 bg-rose-950/60 hover:bg-rose-900/80 border border-rose-500/40 text-rose-300 rounded-lg text-xs font-semibold transition-colors cursor-pointer"
                            >
                              Cancel Job
                            </button>
                          )}
                        {job.outputUrl && (
                          <button
                            type="button"
                            data-testid="download-master-link"
                            onClick={async () => {
                              try {
                                const url = job.outputUrl!;
                                const token = localStorage.getItem('cinecraft_access_token');
                                const headers: Record<string, string> = {};
                                if (token && (url.startsWith('/') || url.includes('localhost:4000'))) {
                                  headers.Authorization = `Bearer ${token}`;
                                }
                                const res = await fetch(url, { headers });
                                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                                const blob = await res.blob();
                                const blobUrl = window.URL.createObjectURL(blob);
                                const a = document.createElement('a');
                                a.href = blobUrl;
                                const ext = url.split('?')[0].split('.').pop() || 'mp4';
                                a.download = `${(project?.title || 'cinecraft_master').toLowerCase().replace(/[^a-z0-9_-]/g, '_')}_master.${ext}`;
                                document.body.appendChild(a);
                                a.click();
                                a.remove();
                                window.URL.revokeObjectURL(blobUrl);
                              } catch (err: any) {
                                addToast(`Failed to download master: ${err?.message || String(err)}`, 'error');
                              }
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold rounded-lg text-xs transition-colors cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" /> Download Master
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
