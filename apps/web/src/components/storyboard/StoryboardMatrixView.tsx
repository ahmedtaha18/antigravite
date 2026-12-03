import React, { useState, useEffect } from 'react';
import { useStudio } from '../../context/StudioContext';
import {
  Scene,
  Shot,
  ShotTake,
  MediaAsset,
  ProviderType,
  ProviderCategory,
  StemCategory,
  JobType,
  CameraAngle,
  Character,
  Location,
  Prop,
  VoiceProfile,
} from '../../types';
import { api } from '../../lib/api';
import { ExternalStudioBridgeModal, VisualReferenceItem } from '../layout/ExternalStudioBridgeModal';
import {
  Clapperboard,
  Sparkles,
  Camera,
  Play,
  RotateCcw,
  Check,
  Plus,
  Trash2,
  Loader2,
  DollarSign,
  Layers,
  Wand2,
  ChevronRight,
  Maximize2,
  Music,
  Mic,
  Video,
  Image as ImageIcon,
  FastForward,
  Film,
  Copy,
  Upload,
  Save,
  AlertCircle,
  ExternalLink,
} from 'lucide-react';

export const StoryboardMatrixView: React.FC = () => {
  const { project, addToast, addTrackedAiJob, refreshProject, notifyTimelineChanged } = useStudio();
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [selectedShot, setSelectedShot] = useState<Shot | null>(null);
  const [selectedScene, setSelectedScene] = useState<Scene | null>(null);
  const [takes, setTakes] = useState<ShotTake[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  // Script Breakdown Drawer State (2-Step Autonomous Showrunner)
  const [isScriptDrawerOpen, setIsScriptDrawerOpen] = useState(false);
  const [conceptText, setConceptText] = useState('');
  const [targetScenesCount, setTargetScenesCount] = useState<number>(3);
  const [toneInput, setToneInput] = useState('');
  const [isGeneratingScript, setIsGeneratingScript] = useState(false);
  const [rawScriptText, setRawScriptText] = useState('');
  const [replaceExistingScenes, setReplaceExistingScenes] = useState(true);
  const [isBreakingDown, setIsBreakingDown] = useState(false);
  const [isRefiningScript, setIsRefiningScript] = useState(false);
  const [pipelinePreset, setPipelinePreset] = useState<'QUICK_DRAFT' | 'FULL_MASTER'>('QUICK_DRAFT');
  const [pipelineTelemetry, setPipelineTelemetry] = useState<any>(null);
  const [isPollingPipeline, setIsPollingPipeline] = useState(false);
  const [breakdownError, setBreakdownError] = useState('');
  const [storyboardError, setStoryboardError] = useState('');
  const [isSavingPrompt, setIsSavingPrompt] = useState(false);

  // Dual-Mode Prompt Control
  const [isRawDirectMode, setIsRawDirectModeState] = useState(() => {
    return localStorage.getItem('cinecraft_prompt_raw_mode') === 'true';
  });
  const setIsRawDirectMode = (val: boolean) => {
    setIsRawDirectModeState(val);
    localStorage.setItem('cinecraft_prompt_raw_mode', String(val));
  };
  const [customPrompt, setCustomPrompt] = useState('');
  const [compiledPromptInfo, setCompiledPromptInfo] = useState<any>(null);
  const [isCompilingPrompt, setIsCompilingPrompt] = useState(false);

  // Spoken Dialogue & Emotion Direction
  const [spokenDialogue, setSpokenDialogue] = useState('');
  const [emotionDirection, setEmotionDirection] = useState('Intense whispered tension, breathy cadence');
  const [isGeneratingShotTts, setIsGeneratingShotTts] = useState(false);
  const [shotAccentOverride, setShotAccentOverride] = useState<string>('');
  const [shotEmotionOverride, setShotEmotionOverride] = useState<string>('');

  // Pre-flight Cost Estimator State
  const [selectedEngineCategory, setSelectedEngineCategory] = useState<ProviderCategory>(ProviderCategory.VIDEO_GENERATION);
  const [selectedProvider, setSelectedProvider] = useState<string>('GOOGLE_FLOW_MANUAL');
  const [vaultCredentials, setVaultCredentials] = useState<Array<{ id: string; provider: ProviderType; isActive: boolean; defaultModel?: string }>>([]);
  const [estimatedCostUSD, setEstimatedCostUSD] = useState<number>(0.0);
  const [isEstimating, setIsEstimating] = useState(false);
  const [isDispatching, setIsDispatching] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [isBridgeOpen, setIsBridgeOpen] = useState(false);

  // Bounded polling for 6-Stage Autonomous Pipeline
  useEffect(() => {
    if (!project?.id || !isPollingPipeline) return;
    let cancelled = false;
    let ticks = 0;

    const poll = async () => {
      ticks++;
      if (cancelled || ticks > 90) {
        setIsPollingPipeline(false);
        return;
      }
      try {
        const status = await api.getPipelineStatus(project.id);
        if (cancelled) return;
        setPipelineTelemetry(status);
        if (['COMPLETED', 'PARTIAL', 'CANCELLED', 'FAILED'].includes(status.status)) {
          setIsPollingPipeline(false);
          window.dispatchEvent(new CustomEvent('cinecraft:project-updated'));
          window.dispatchEvent(new CustomEvent('cinecraft:watch-ingest-completed'));
          await Promise.all([loadVaultEntities(), loadScenes()]);
        }
      } catch {
        // ignore transient poll errors
      }
    };

    const timer = setInterval(poll, 2000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [project?.id, isPollingPipeline]);

  const handleRefineScreenplay = async (
    mode: 'DRAMATIC_DIALOGUE' | 'VISUAL_CINEMATOGRAPHY' | 'PACING_TIGHTEN',
  ) => {
    if (!project || !rawScriptText.trim()) {
      setBreakdownError('Generate or paste a screenplay before running Chain Polish.');
      return;
    }
    setIsRefiningScript(true);
    setBreakdownError('');
    try {
      const res = await api.refineScreenplay(project.id, rawScriptText, mode);
      setRawScriptText(res.refinedScreenplay);
      addToast(`Chain Polish (${mode}) completed!`, 'success');
    } catch (err: any) {
      setBreakdownError(err?.message || 'Screenplay polish failed');
    } finally {
      setIsRefiningScript(false);
    }
  };

  const handleRunAutonomousPipeline = async (resumeOnly = false) => {
    if (!project) return;
    setBreakdownError('');
    try {
      const res = await api.runAutonomousPipeline(project.id, {
        concept: resumeOnly ? undefined : conceptText.trim() || undefined,
        screenplay: resumeOnly ? undefined : rawScriptText.trim() || undefined,
        targetScenes: targetScenesCount,
        tone: toneInput.trim() || undefined,
        generateVisuals: pipelinePreset === 'FULL_MASTER',
        generateAudio: pipelinePreset === 'FULL_MASTER',
        renderMaster: true,
        skipExistingAssets: true,
      });
      setPipelineTelemetry(res.telemetry);
      setIsPollingPipeline(true);
      addToast(`6-Stage Autonomous Pipeline started (${res.runId.slice(0, 8)}).`, 'info');
    } catch (err: any) {
      setBreakdownError(err?.message || 'Failed to start autonomous pipeline');
    }
  };

  const handleCancelAutonomousPipeline = async () => {
    if (!project) return;
    try {
      const res = await api.cancelPipeline(project.id);
      setPipelineTelemetry(res.telemetry);
      setIsPollingPipeline(false);
      addToast('Autonomous pipeline cancellation requested.', 'info');
    } catch (err: any) {
      addToast(`Cancel failed: ${err?.message || String(err)}`, 'error');
    }
  };

  // Extend & Surgical Retry
  const [extendDuration, setExtendDuration] = useState('5.0');
  const [segmentRetryIndex, setSegmentRetryIndex] = useState<number | null>(null);

  // Bind Local / Media Bin Asset to Shot
  const [projectMedia, setProjectMedia] = useState<MediaAsset[]>([]);
  const [bindMediaId, setBindMediaId] = useState<string>('');
  const [isBindingMedia, setIsBindingMedia] = useState(false);

  // Vault Entities & Shot Bindings
  const [vaultCharacters, setVaultCharacters] = useState<Character[]>([]);
  const [vaultLocations, setVaultLocations] = useState<Location[]>([]);
  const [vaultProps, setVaultProps] = useState<Prop[]>([]);
  const [vaultVoices, setVaultVoices] = useState<VoiceProfile[]>([]);
  const [boundLocationId, setBoundLocationId] = useState<string>('');
  const [boundCharacterIds, setBoundCharacterIds] = useState<string[]>([]);
  const [boundPropIds, setBoundPropIds] = useState<string[]>([]);
  const [boundVoiceProfileId, setBoundVoiceProfileId] = useState<string>('');
  const [isSyncingScene, setIsSyncingScene] = useState(false);

  const loadVaultEntities = async () => {
    try {
      const [chars, locs, props, voices] = await Promise.all([
        api.listCharacters().catch(() => [] as Character[]),
        api.listLocations().catch(() => [] as Location[]),
        api.listProps().catch(() => [] as Prop[]),
        api.listVoiceProfiles().catch(() => [] as VoiceProfile[]),
      ]);
      setVaultCharacters(chars);
      setVaultLocations(locs);
      setVaultProps(props);
      setVaultVoices(voices);
    } catch {}
  };

  useEffect(() => {
    if (project?.id) {
      loadScenes();
      loadVaultEntities();
    }
  }, [project?.id]);

  useEffect(() => {
    const onWatchCompleted = () => {
      void loadVaultEntities();
    };
    window.addEventListener('cinecraft:watch-ingest-completed', onWatchCompleted);
    return () => {
      window.removeEventListener('cinecraft:watch-ingest-completed', onWatchCompleted);
    };
  }, []);

  const loadScenes = async () => {
    if (!project?.id) return;
    setIsLoading(true);
    try {
      const [data, mediaItems, creds] = await Promise.all([
        api.listScenes(project.id),
        api.listProjectMedia(project.id).catch(() => [] as MediaAsset[]),
        api.listCredentials().catch(() => []),
      ]);
      setScenes(data);
      setProjectMedia(mediaItems);
      setVaultCredentials(creds || []);
      const activeVideoCred = (creds || []).find(
        (c: any) =>
          c.isActive &&
          [ProviderType.RUNWAY, ProviderType.KLING, ProviderType.LUMA, ProviderType.FAL_AI].includes(c.provider),
      );
      if (activeVideoCred) {
        setSelectedProvider(activeVideoCred.provider);
      } else {
        setSelectedProvider('GOOGLE_FLOW_MANUAL');
      }
      if (mediaItems.length > 0 && !bindMediaId) {
        setBindMediaId(mediaItems[0].id);
      }
      if (data.length > 0 && data[0].shots && data[0].shots.length > 0) {
        setSelectedScene(data[0]);
        selectShot(data[0].shots[0]);
      }
    } catch (err: any) {
      addToast(`Failed to load scenes: ${err.message}`, 'error');
    } finally {
      setIsLoading(false);
    }
  };

  const selectShot = async (shot: Shot, parentScene?: Scene | null) => {
    setSelectedShot(shot);
    setCustomPrompt(shot.refinedPrompt || '');
    const sceneCtx = parentScene || selectedScene;
    setSpokenDialogue(shot.spokenDialogue || sceneCtx?.dialogue || '');
    setEmotionDirection(shot.emotionDirection || 'Intense whispered tension');
    setBoundLocationId(shot.locationId ?? sceneCtx?.locationId ?? '');
    setBoundCharacterIds(
      shot.characterIds && shot.characterIds.length > 0
        ? shot.characterIds
        : sceneCtx?.characterId
          ? [sceneCtx.characterId]
          : [],
    );
    setBoundPropIds(shot.propIds || []);
    setBoundVoiceProfileId(shot.voiceProfileId || '');

    // Load compiled prompt
    setIsCompilingPrompt(true);
    try {
      const compiled = await api.compilePrompt(shot.id);
      setCompiledPromptInfo(compiled);
    } catch {
      setCompiledPromptInfo(null);
    } finally {
      setIsCompilingPrompt(false);
    }

    // Load Takes for this shot
    try {
      const shotTakes = await api.listShotTakes(shot.id);
      setTakes(shotTakes);
    } catch {
      setTakes([]);
    }

    // Estimate initial cost
    estimateCost(selectedProvider, selectedEngineCategory);
  };

  const applyShotBindingUpdate = async (patch: {
    locationId?: string | null;
    characterIds?: string[];
    propIds?: string[];
    voiceProfileId?: string | null;
  }) => {
    if (!selectedShot) return;
    try {
      const updated = await api.updateShot(selectedShot.id, {
        ...patch,
        preserveRawPrompt: isRawDirectMode,
      });
      setSelectedShot((prev) => (prev ? { ...prev, ...updated } : updated));
      setScenes((prev) =>
        prev.map((sc) => ({
          ...sc,
          shots: sc.shots?.map((sh) => (sh.id === updated.id ? { ...sh, ...updated } : sh)),
        })),
      );
      if (!isRawDirectMode) {
        const compiled = await api.compilePrompt(selectedShot.id);
        setCompiledPromptInfo(compiled);
      }
    } catch (err: any) {
      addToast(`Failed to update shot bindings: ${err?.message || err}`, 'error');
    }
  };

  const handleSyncSceneBindings = async () => {
    if (!selectedShot) return;
    setIsSyncingScene(true);
    try {
      const res = await api.syncShotBindingsToScene(selectedShot.id);
      addToast(`Synced Location & Cast across ${res.syncedShotsCount} shot(s) in scene.`, 'success');
      await loadScenes();
    } catch (err: any) {
      addToast(`Scene sync failed: ${err?.message || err}`, 'error');
    } finally {
      setIsSyncingScene(false);
    }
  };

  const handleRecompileFromBible = async () => {
    if (!selectedShot) return;
    setIsCompilingPrompt(true);
    try {
      const compiled = await api.compilePrompt(selectedShot.id);
      setCompiledPromptInfo(compiled);
      setCustomPrompt(compiled.compiledPrompt);
      addToast('Recompiled prompt from Production Bible bindings.', 'success');
    } catch (err: any) {
      addToast(`Recompile failed: ${err?.message || err}`, 'error');
    } finally {
      setIsCompilingPrompt(false);
    }
  };

  const estimateCost = async (provider: string, category: ProviderCategory) => {
    if (provider === 'GOOGLE_FLOW_MANUAL') {
      setEstimatedCostUSD(0);
      return;
    }
    setIsEstimating(true);
    try {
      const res = await api.estimateCost({
        providerType: provider as ProviderType,
        category,
        unitsCount: category === ProviderCategory.VIDEO_GENERATION ? 5 : 1,
        medium: project?.productionMedium,
      });
      setEstimatedCostUSD(res.estimatedCostUSD);
    } catch {
      setEstimatedCostUSD(0.04);
    } finally {
      setIsEstimating(false);
    }
  };

  const handleGenerateScreenplay = async () => {
    if (!project) return;
    setBreakdownError('');
    if (!conceptText.trim()) {
      setBreakdownError('Enter a project idea/concept before generating a screenplay.');
      return;
    }
    setIsGeneratingScript(true);
    try {
      const res = await api.generateScreenplay(project.id, {
        concept: conceptText.trim(),
        targetScenes: targetScenesCount,
        tone: toneInput.trim() || undefined,
        visualStyle: project.productionMedium,
      });
      setRawScriptText(res.screenplay);
      addToast(`Screenplay generated via ${res.providerUsed} (${res.modelUsed}).`, 'success');
    } catch (err: any) {
      const msg = err?.message || 'Screenplay generation failed';
      setBreakdownError(msg);
      addToast(`Generation failed: ${msg}`, 'error');
    } finally {
      setIsGeneratingScript(false);
    }
  };

  const handleScriptBreakdown = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!project) return;
    setBreakdownError('');
    if (!rawScriptText.trim()) {
      setBreakdownError('Validation error: Generate or paste a screenplay script before extracting the Production Bible.');
      return;
    }

    setIsBreakingDown(true);
    try {
      const res = await api.scriptBreakdown(project.id, {
        screenplay: rawScriptText.trim(),
        replaceExisting: replaceExistingScenes,
      });
      const c = res.counts || { characters: 0, locations: 0, props: 0, voiceProfiles: 0, scenes: 0, shots: 0 };
      addToast(
        `Extracted ${c.characters} Characters, ${c.locations} Locations, ${c.props} Props, ${c.voiceProfiles} Voice Profiles & ${c.shots} Pre-Bound Shots!`,
        'success',
      );
      setIsScriptDrawerOpen(false);
      setRawScriptText('');
      await Promise.all([loadScenes(), loadVaultEntities()]);
      if (res.scenes?.length > 0 && res.scenes[0].shots?.length) {
        setSelectedScene(res.scenes[0]);
        await selectShot(res.scenes[0].shots[0], res.scenes[0]);
      }
      window.dispatchEvent(new CustomEvent('cinecraft:project-updated'));
      window.dispatchEvent(new CustomEvent('cinecraft:watch-ingest-completed'));
      refreshProject();
    } catch (err: any) {
      const msg = err?.message || 'Screenplay breakdown failed';
      setBreakdownError(msg);
      addToast(`Breakdown failed: ${msg}`, 'error');
    } finally {
      setIsBreakingDown(false);
    }
  };

  const handleSavePrompt = async () => {
    if (!selectedShot) return;
    setIsSavingPrompt(true);
    setStoryboardError('');
    try {
      const updated = await api.updateShot(selectedShot.id, {
        refinedPrompt: customPrompt,
        emotionDirection,
      });
      setSelectedShot(updated);
      setScenes((prev) =>
        prev.map((sc) => ({
          ...sc,
          shots: sc.shots?.map((sh) => (sh.id === updated.id ? { ...sh, ...updated } : sh)),
        })),
      );
      const compiled = await api.compilePrompt(selectedShot.id);
      setCompiledPromptInfo(compiled);
      addToast('Shot prompt saved to database.', 'success');
    } catch (err: any) {
      const msg = err?.message || 'Failed to save prompt';
      setStoryboardError(msg);
      addToast(msg, 'error');
    } finally {
      setIsSavingPrompt(false);
    }
  };

  const handleDispatchGeneration = async (jobType: string) => {
    if (!project || !selectedShot) return;
    if (selectedProvider === 'GOOGLE_FLOW_MANUAL') {
      addToast('Google Flow / Manual Upload selected: Copy Prompt to Google Flow, then use Upload / Bind Video (.mp4) below.', 'info');
      return;
    }
    setIsDispatching(true);

    const activePrompt = isRawDirectMode
      ? customPrompt
      : compiledPromptInfo?.guidedPrompt || customPrompt;

    try {
      const res = await api.dispatchAiJob(project.id, {
        jobType,
        providerType: selectedProvider as ProviderType,
        prompt: activePrompt,
        shotId: selectedShot.id,
        sceneId: selectedShot.sceneId,
        durationSec: selectedShot.durationSec || 5,
        parameters: {
          spokenDialogue,
          emotionDirection,
          aspectRatio: project.aspectRatio,
        },
      });

      addTrackedAiJob(res.jobId, `${selectedShot.segmentLabel} (${jobType.replace('AI_', '')})`);
      addToast(`Job queued with ${selectedProvider}! Estimated cost: $${res.estimatedCostUSD}`, 'info');
    } catch (err: any) {
      const msg = err?.message || 'Dispatch failed';
      setStoryboardError(msg);
      addToast(`Dispatch failed: ${msg}`, 'error');
    } finally {
      setIsDispatching(false);
    }
  };

  const handleActivateTake = async (takeId: string) => {
    if (!selectedShot) return;
    try {
      await api.activateTake(selectedShot.id, takeId);
      setTakes((prev) =>
        prev.map((t) => ({ ...t, isActive: t.id === takeId })),
      );
      addToast('Take activated as hero cut for this shot.', 'success');
    } catch (err: any) {
      addToast(`Failed: ${err.message}`, 'error');
    }
  };

  const handleGenerateAlternateAngles = async () => {
    if (!selectedShot) return;
    try {
      const res: any = await api.generateAlternateAngles(selectedShot.id, {
        angles: ['WIDE_ESTABLISHING', 'CLOSE_UP', 'OVER_THE_SHOULDER'],
      });
      const jobIds: string[] = Array.isArray(res?.jobIds)
        ? res.jobIds
        : Array.isArray(res?.jobs)
          ? res.jobs.map((j: any) => j.id).filter(Boolean)
          : [];
      const createdShots = Array.isArray(res) ? res : [];
      if (jobIds.length > 0) {
        addToast(`Queued ${jobIds.length} multi-angle AI takes!`, 'success');
        for (const jId of jobIds) {
          addTrackedAiJob(jId, `${selectedShot.segmentLabel} (Multi-Angle)`);
        }
      } else {
        addToast(`Generated ${createdShots.length || 3} alternate angle coverage shot(s).`, 'success');
        await loadScenes();
      }
    } catch (err: any) {
      addToast(`Failed: ${err?.message || String(err)}`, 'error');
    }
  };

  const handleExtendTake = async (takeId: string) => {
    if (!selectedShot) return;
    if (selectedProvider === 'GOOGLE_FLOW_MANUAL') {
      addToast(
        'Google Flow / Manual Upload is active. Use External Studio Bridge to extend in Google Flow, or select an active API Video provider.',
        'info',
      );
      return;
    }
    try {
      const res: any = await api.extendTake(selectedShot.id, takeId, {
        durationSec: parseFloat(extendDuration) || 5.0,
      });
      if (res?.jobId) {
        addTrackedAiJob(res.jobId, `Extend Take +${extendDuration}s (${selectedProvider})`);
      }
      addToast(`Take extension queued (+${extendDuration}s via ${selectedProvider}).`, 'info');
    } catch (err: any) {
      addToast(`Extend failed: ${err?.message || String(err)}`, 'error');
    }
  };

  const handleRetrySegment = async (takeId: string, segmentIdx: number) => {
    if (!selectedShot) return;
    try {
      const res = await api.retrySegment(selectedShot.id, takeId, segmentIdx, {
        promptModifier: 'higher cinematic clarity, consistent lighting',
      });
      addTrackedAiJob(res.jobId, `Surgical Retry Seg #${segmentIdx}`);
      addToast(`Segment #${segmentIdx} retry job dispatched.`, 'info');
    } catch (err: any) {
      addToast(`Retry failed: ${err.message}`, 'error');
    }
  };

  return (
    <div className="flex-1 flex bg-[#07090f] overflow-hidden">
      {/* Left Sidebar: Scene & Shot Hierarchy Matrix */}
      <div className="w-80 bg-slate-950/70 border-r border-slate-800 flex flex-col shrink-0">
        <div className="p-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Clapperboard className="w-4 h-4 text-cyan-400" />
            <h3 className="text-xs font-bold text-slate-100 uppercase tracking-wider">
              Scenes & Shots ({scenes.length})
            </h3>
          </div>
          <button
            data-testid="breakdown-open-btn"
            onClick={() => {
              setBreakdownError('');
              setIsScriptDrawerOpen(true);
            }}
            className="flex items-center gap-1 px-2.5 py-1 bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-400 border border-cyan-500/30 rounded-lg text-[11px] font-semibold transition-colors"
          >
            <Wand2 className="w-3 h-3" /> Breakdown
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-4">
          {scenes.length === 0 ? (
            <div className="py-12 text-center text-slate-500 text-xs px-4">
              No scenes yet. Click <strong>Breakdown</strong> to paste a screenplay script!
            </div>
          ) : (
            scenes.map((scene) => (
              <div key={scene.id} className="space-y-1.5">
                <div
                  onClick={() => setSelectedScene(scene)}
                  className={`p-2 rounded-lg cursor-pointer transition-colors ${selectedScene?.id === scene.id ? 'bg-slate-800/80' : 'hover:bg-slate-900/60'
                    }`}
                >
                  <div className="flex items-center justify-between text-xs font-bold text-slate-200">
                    <span>Scene {scene.sceneNumber}</span>
                    <span className="text-[10px] text-slate-400 font-mono">{scene.targetDurationSec}s</span>
                  </div>
                  <p className="text-[11px] text-cyan-400 font-medium truncate mt-0.5">{scene.heading}</p>
                </div>

                {/* Shots inside scene */}
                <div className="pl-3 space-y-1 border-l border-slate-800/80">
                  {scene.shots?.map((shot) => {
                    const isSelected = selectedShot?.id === shot.id;
                    return (
                      <div
                        key={shot.id}
                        onClick={() => {
                          setSelectedScene(scene);
                          selectShot(shot);
                        }}
                        className={`p-2 rounded-lg cursor-pointer text-xs flex items-center justify-between transition-colors ${isSelected
                          ? 'bg-cyan-950/60 text-cyan-300 border border-cyan-500/30 font-semibold'
                          : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900/40'
                          }`}
                      >
                        <span className="truncate">{shot.segmentLabel}</span>
                        <span className="text-[10px] font-mono shrink-0">{shot.durationSec}s</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Center: Dual-Mode Prompt Control, Spatial Blocking & Multi-Stem Dispatch */}
      <div className="flex-1 flex flex-col border-r border-slate-800 overflow-y-auto p-6 space-y-6">
        {storyboardError && (
          <div
            data-testid="storyboard-error-banner"
            className="p-3.5 rounded-xl bg-rose-950/70 border border-rose-500/50 text-rose-200 text-xs flex items-start gap-2 whitespace-pre-wrap break-words max-h-48 overflow-y-auto"
          >
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span className="min-w-0 flex-1 break-words">{storyboardError}</span>
          </div>
        )}
        {selectedShot ? (
          <>
            {/* Header: Shot Title & Spatial Blocking */}
            <div className="flex items-start justify-between gap-4 bg-slate-900/80 border border-slate-800 p-5 rounded-2xl">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-xs font-mono font-bold text-cyan-400 uppercase">
                    {selectedScene?.heading}
                  </span>
                  <span className="text-slate-600">•</span>
                  <span className="text-xs text-slate-400 font-mono">
                    Duration: {selectedShot.durationSec}s
                  </span>
                </div>
                <h2 className="text-base font-bold text-slate-100">{selectedShot.segmentLabel}</h2>
                <div className="flex flex-wrap items-center gap-2 mt-3">
                  <span className="px-2 py-0.5 bg-slate-950 border border-slate-700/80 rounded text-[11px] font-mono text-slate-300">
                    Camera: {selectedShot.cameraAngle || 'MEDIUM'} ({selectedShot.cameraMovement})
                  </span>
                  <span className="px-2 py-0.5 bg-slate-950 border border-slate-700/80 rounded text-[11px] font-mono text-slate-300">
                    180° Rule: Screen {selectedShot.screenPosition || 'CENTER'} | Eyeline {selectedShot.eyelineDirection || 'SCREEN_RIGHT'}
                  </span>
                </div>
              </div>

              {/* Mode Toggle: Studio Guided vs Raw Direct Prompt */}
              <div className="flex items-center bg-slate-950 border border-slate-800 p-1 rounded-xl shrink-0">
                <button
                  data-testid="prompt-mode-guided"
                  onClick={() => setIsRawDirectMode(false)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${!isRawDirectMode
                    ? 'bg-cyan-500/20 text-cyan-400 border border-cyan-500/40'
                    : 'text-slate-400 hover:text-slate-200'
                    }`}
                >
                  Studio Guided
                </button>
                <button
                  data-testid="prompt-mode-raw"
                  onClick={() => setIsRawDirectMode(true)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${isRawDirectMode
                    ? 'bg-amber-500/20 text-amber-400 border border-amber-500/40'
                    : 'text-slate-400 hover:text-slate-200'
                    }`}
                >
                  Raw Direct Prompt
                </button>
              </div>
            </div>

            {/* Stage Input Payload Strip */}
            <div
              data-testid="stage-input-payload-strip"
              className="p-3 bg-slate-900/70 border border-slate-800 rounded-xl flex flex-wrap items-center gap-2 text-[11px] font-mono"
            >
              <span className="text-cyan-400 font-bold uppercase">Stage Input Payload:</span>
              <span className="px-2 py-0.5 bg-slate-950 border border-slate-800 rounded text-slate-300">
                Scene: {selectedScene?.heading || 'Unassigned'}
              </span>
              <span className="px-2 py-0.5 bg-slate-950 border border-slate-800 rounded text-slate-300">
                Location: {vaultLocations.find((l) => l.id === boundLocationId)?.name || 'None'}
              </span>
              <span className="px-2 py-0.5 bg-slate-950 border border-slate-800 rounded text-slate-300">
                Cast: {boundCharacterIds.length} bound
              </span>
              <span className="px-2 py-0.5 bg-slate-950 border border-slate-800 rounded text-slate-300">
                Aspect: {project?.aspectRatio || '16:9'}
              </span>
            </div>

            {/* Shot Vault Casting & Location Control Panel */}
            <div
              data-testid="shot-vault-casting-panel"
              className="bg-slate-900/80 border border-slate-800 p-5 rounded-2xl space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800">
                <div>
                  <span className="text-xs font-bold text-slate-100">Shot Vault Casting & Location Bindings</span>
                  <p className="text-[11px] text-slate-400">
                    Bind Location, Characters, Props, and Voice Profile from Production Bible.
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="sync-bindings-to-scene-btn"
                  disabled={isSyncingScene}
                  onClick={handleSyncSceneBindings}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-300 rounded-lg text-[11px] font-semibold disabled:opacity-50"
                >
                  {isSyncingScene ? <Loader2 className="w-3 h-3 animate-spin" /> : <Layers className="w-3 h-3" />}
                  Apply Cast & Location to Scene
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">Bound Location</label>
                  <select
                    data-testid="shot-location-select"
                    value={boundLocationId}
                    onChange={(e) => {
                      const nextLoc = e.target.value;
                      setBoundLocationId(nextLoc);
                      void applyShotBindingUpdate({ locationId: nextLoc || null });
                    }}
                    className="w-full px-3 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 text-xs"
                  >
                    <option value="">-- No Location Bound --</option>
                    {vaultLocations.map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">Dialogue Voice Profile</label>
                  <select
                    data-testid="shot-voice-select"
                    value={boundVoiceProfileId}
                    onChange={(e) => {
                      const nextVoice = e.target.value;
                      setBoundVoiceProfileId(nextVoice);
                      void applyShotBindingUpdate({ voiceProfileId: nextVoice || null });
                    }}
                    className="w-full px-3 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 text-xs"
                  >
                    <option value="">-- Auto / Default Voice --</option>
                    {vaultVoices.map((vp) => (
                      <option key={vp.id} value={vp.id}>
                        {vp.name} ({vp.dialect || 'en-US'})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11px] font-semibold text-slate-300">Cast Characters</label>
                <div className="flex flex-wrap gap-2">
                  {vaultCharacters.length === 0 ? (
                    <span className="text-[11px] text-slate-500">No characters in Vault yet.</span>
                  ) : (
                    vaultCharacters.map((char) => {
                      const active = boundCharacterIds.includes(char.id);
                      return (
                        <button
                          key={char.id}
                          type="button"
                          data-testid={`shot-char-pill-${char.id}`}
                          onClick={() => {
                            const next = active
                              ? boundCharacterIds.filter((id) => id !== char.id)
                              : [...boundCharacterIds, char.id];
                            setBoundCharacterIds(next);
                            void applyShotBindingUpdate({ characterIds: next });
                          }}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-medium transition-colors ${
                            active
                              ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                              : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {char.frontReferenceUrl && (
                            <img
                              src={char.frontReferenceUrl}
                              alt={char.name}
                              className="w-4 h-4 rounded-full object-cover"
                            />
                          )}
                          <span>{char.name}</span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11px] font-semibold text-slate-300">Hero Props</label>
                <div className="flex flex-wrap gap-2">
                  {vaultProps.length === 0 ? (
                    <span className="text-[11px] text-slate-500">No props in Vault yet.</span>
                  ) : (
                    vaultProps.map((prop) => {
                      const active = boundPropIds.includes(prop.id);
                      return (
                        <button
                          key={prop.id}
                          type="button"
                          data-testid={`shot-prop-pill-${prop.id}`}
                          onClick={() => {
                            const next = active
                              ? boundPropIds.filter((id) => id !== prop.id)
                              : [...boundPropIds, prop.id];
                            setBoundPropIds(next);
                            void applyShotBindingUpdate({ propIds: next });
                          }}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-medium transition-colors ${
                            active
                              ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                              : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {prop.referenceUrl && (
                            <img
                              src={prop.referenceUrl}
                              alt={prop.name}
                              className="w-4 h-4 rounded object-cover"
                            />
                          )}
                          <span>{prop.name}</span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            </div>

            {/* Prompt Editor Box */}
            <div className="bg-slate-900/80 border border-slate-800 p-5 rounded-2xl space-y-3">
              <div className="flex items-center justify-between text-xs gap-2">
                <span className="font-semibold text-slate-200">
                  {isRawDirectMode ? 'Direct Model Prompt (Unpadded)' : 'Compiled Production Prompt'}
                </span>
                <div className="flex items-center gap-3">
                  {compiledPromptInfo && (
                    <span data-testid="compiled-tokens-badge" className="text-[11px] text-cyan-400 font-mono">
                      Tokens: {compiledPromptInfo.characterTokens?.length ? compiledPromptInfo.characterTokens.join(', ') : 'Global Bible'}
                      {compiledPromptInfo.locationName ? ` • ${compiledPromptInfo.locationName}` : ''}
                    </span>
                  )}
                  {isRawDirectMode && (
                    <button
                      type="button"
                      data-testid="recompile-from-bible-btn"
                      onClick={handleRecompileFromBible}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 rounded-lg text-[11px] font-semibold"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Recompile from Bible
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="save-prompt-btn"
                    disabled={isSavingPrompt}
                    onClick={handleSavePrompt}
                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/40 text-cyan-300 rounded-lg text-[11px] font-semibold"
                  >
                    {isSavingPrompt ? <Loader2 className="w-3 h-3 animate-spin" /> : <Save className="w-3 h-3" />}
                    Save Prompt
                  </button>
                </div>
              </div>

              <textarea
                data-testid="shot-prompt-textarea"
                rows={3}
                value={isRawDirectMode ? customPrompt : compiledPromptInfo?.guidedPrompt || customPrompt}
                onChange={(e) => setCustomPrompt(e.target.value)}
                className="w-full p-3.5 bg-slate-950 border border-slate-700 rounded-xl text-xs text-slate-100 font-mono leading-relaxed focus:outline-none focus:ring-2 focus:ring-cyan-500/50 resize-none"
              />

              {/* Spoken Dialogue & Emotion Fields */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1 flex items-center gap-1.5">
                    <Mic className="w-3.5 h-3.5 text-cyan-400" /> Spoken Dialogue Text
                  </label>
                  <input
                    type="text"
                    value={spokenDialogue}
                    onChange={(e) => setSpokenDialogue(e.target.value)}
                    placeholder="e.g. If you cross this threshold, there is no going back."
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-200 placeholder-slate-600 focus:outline-none focus:border-cyan-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Emotion / Vocal Delivery Direction
                  </label>
                  <input
                    type="text"
                    value={emotionDirection}
                    onChange={(e) => setEmotionDirection(e.target.value)}
                    placeholder="e.g. Cold whisper, suppressed tremor, urgent delivery"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-200 placeholder-slate-600 focus:outline-none focus:border-cyan-500"
                  />
                </div>
              </div>

              {/* Single-Shot TTS Voice Generator, Inherited Casting Badge, Overrides & Waveform */}
              <div className="pt-2 border-t border-slate-800/70 space-y-2.5">
                {(() => {
                  const primaryChar = vaultCharacters.find((c) => boundCharacterIds.includes(c.id));
                  const boundVoice =
                    vaultVoices.find((v) => v.id === boundVoiceProfileId) ||
                    (primaryChar?.defaultVoiceProfileId
                      ? vaultVoices.find((v) => v.id === primaryChar.defaultVoiceProfileId)
                      : undefined);
                  if (!boundVoice) return null;
                  const actor = boundVoice.castingConfig?.preferredVoiceName || 'Charon';
                  const acc = boundVoice.castingConfig?.accent || 'AMERICAN_NOIR';
                  return (
                    <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono">
                      <span
                        data-testid="inherited-casting-badge"
                        className="px-2 py-0.5 rounded bg-cyan-950/70 border border-cyan-500/40 text-cyan-300"
                      >
                        Inherited Casting: {actor} • {acc}
                      </span>
                    </div>
                  );
                })()}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <select
                    data-testid="shot-dialect-override-select"
                    value={shotAccentOverride}
                    onChange={(e) => setShotAccentOverride(e.target.value)}
                    className="px-2.5 py-1.5 bg-slate-950 border border-slate-800 rounded-lg text-[11px] text-slate-200"
                  >
                    <option value="">Dialect Override: Inherit Character</option>
                    <option value="EGYPTIAN_ARABIC">العامية المصرية (Egyptian Arabic)</option>
                    <option value="EGYPTIAN_ACCENTED_ENGLISH">Cairo-Accented English</option>
                    <option value="MODERN_STANDARD_ARABIC">العربية الفصحى (MSA)</option>
                    <option value="LEVANTINE_ARABIC">شامي (Levantine)</option>
                    <option value="GULF_ARABIC">خليجي (Gulf)</option>
                    <option value="BRITISH_RP">British RP</option>
                    <option value="AMERICAN_NOIR">American Noir</option>
                  </select>
                  <select
                    data-testid="shot-emotion-override-select"
                    value={shotEmotionOverride}
                    onChange={(e) => setShotEmotionOverride(e.target.value)}
                    className="px-2.5 py-1.5 bg-slate-950 border border-slate-800 rounded-lg text-[11px] text-slate-200"
                  >
                    <option value="">Emotion Override: Inherit Character</option>
                    <option value="CALM_CONTROLLED">Calm & Controlled</option>
                    <option value="WHISPERED_TENSE">Whispered Tense</option>
                    <option value="URGENT_INTENSE">Urgent & Intense</option>
                    <option value="COLD_MENACING">Cold & Menacing</option>
                    <option value="EMOTIONAL_VULNERABLE">Emotional / Vulnerable</option>
                    <option value="AUTHORITATIVE">Authoritative</option>
                  </select>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    data-testid="generate-shot-tts-btn"
                    disabled={isGeneratingShotTts || !spokenDialogue.trim() || !project?.id}
                    onClick={async () => {
                      if (!project?.id || !selectedShot) return;
                      setIsGeneratingShotTts(true);
                      try {
                        const res = await api.generateShotTts(project.id, selectedShot.id, {
                          text: spokenDialogue,
                          accent: shotAccentOverride || undefined,
                          emotion: shotEmotionOverride || undefined,
                        });
                        const updatedTakes = await api.listShotTakes(selectedShot.id);
                        setTakes(updatedTakes);
                        window.dispatchEvent(new CustomEvent('cinecraft:project-updated'));
                        addToast(
                          `Generated Voice (.wav) via ${res.provider === 'GEMINI_TTS' ? 'Gemini Native TTS' : 'ElevenLabs'} (${res.voiceName}).`,
                          'success',
                        );
                      } catch (err: any) {
                        addToast(`Voice generation failed: ${err?.message || String(err)}`, 'error');
                      } finally {
                        setIsGeneratingShotTts(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-violet-600/30 hover:bg-violet-600/50 border border-violet-500/40 text-violet-200 rounded-lg text-xs font-semibold disabled:opacity-40"
                  >
                    {isGeneratingShotTts ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                    Generate Voice (.wav)
                  </button>
                  {(() => {
                    const activeAudioTake = takes.find(
                      (t) => t.stemCategory === StemCategory.DIALOGUE_TTS && t.isActive && t.mediaAsset?.publicUrl,
                    ) || takes.find((t) => t.stemCategory === StemCategory.DIALOGUE_TTS && t.mediaAsset?.publicUrl);
                    if (!activeAudioTake?.mediaAsset?.publicUrl) return null;
                    const meta = (activeAudioTake.mediaAsset as any)?.metadata || {};
                    const providerLabel = meta.provider === 'GEMINI_TTS' ? 'Gemini Native TTS' : meta.provider || 'TTS';
                    const bars: number[] = Array.isArray(meta.waveformBars) ? meta.waveformBars : [];
                    return (
                      <div className="flex flex-col gap-1.5 flex-1 min-w-[240px]">
                        <div className="flex items-center gap-2">
                          <span
                            data-testid="shot-tts-provider-badge"
                            className="px-2 py-0.5 rounded bg-violet-950/80 border border-violet-500/40 text-[10px] font-mono text-violet-300 shrink-0"
                          >
                            {providerLabel}{meta.voiceName ? ` • ${meta.voiceName}` : ''}{meta.accent ? ` • ${meta.accent}` : ''}
                          </span>
                          <audio controls src={activeAudioTake.mediaAsset.publicUrl} className="w-full h-7" />
                        </div>
                        {bars.length > 0 && (
                          <div className="h-4 flex items-end gap-0.5 px-1">
                            {bars.map((b, i) => (
                              <div key={i} className="flex-1 bg-cyan-500/60 rounded-sm" style={{ height: `${Math.max(15, b)}%` }} />
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              </div>
            </div>

            {/* Pre-Flight FinOps Cost Estimator & Multi-Stem Generation Toolbar */}
            <div className="bg-slate-900/80 border border-slate-800 p-5 rounded-2xl space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800">
                <div className="flex items-center gap-3">
                  <div>
                    <label className="block text-[10px] text-slate-400 uppercase font-mono mb-1">
                      Target AI Provider
                    </label>
                    <select
                      data-testid="storyboard-provider-select"
                      value={selectedProvider}
                      onChange={(e) => {
                        const p = e.target.value;
                        setSelectedProvider(p);
                        if (p !== 'GOOGLE_FLOW_MANUAL') {
                          estimateCost(p as ProviderType, selectedEngineCategory);
                        } else {
                          setEstimatedCostUSD(0);
                        }
                      }}
                      className="px-3 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200 font-semibold"
                    >
                      <option value="GOOGLE_FLOW_MANUAL">Google Flow / Manual Upload</option>
                      {vaultCredentials
                        .filter((c) => c.isActive)
                        .map((c) => (
                          <option key={c.id} value={c.provider}>
                            {c.provider} {c.defaultModel ? `(${c.defaultModel})` : '(Active Vault Key)'}
                          </option>
                        ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10px] text-slate-400 uppercase font-mono mb-1">
                      Stem Category
                    </label>
                    <select
                      value={selectedEngineCategory}
                      onChange={(e) => {
                        const c = e.target.value as ProviderCategory;
                        setSelectedEngineCategory(c);
                        estimateCost(selectedProvider, c);
                      }}
                      className="px-3 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs text-slate-200 font-semibold"
                    >
                      <option value={ProviderCategory.VIDEO_GENERATION}>Video Clip</option>
                      <option value={ProviderCategory.IMAGE_GENERATION}>Keyframe Image</option>
                      <option value={ProviderCategory.AUDIO_SPEECH}>Dialogue TTS</option>
                      <option value={ProviderCategory.AUDIO_FOLEY}>Foley / Action SFX</option>
                      <option value={ProviderCategory.AUDIO_MUSIC}>Score / Music</option>
                      <option value={ProviderCategory.LIP_SYNC}>Lip-Sync Dubbing</option>
                    </select>
                  </div>
                </div>

                {/* Real-time Pre-flight Cost Estimator */}
                <div className="flex items-center gap-2 px-3 py-2 bg-slate-950 border border-emerald-500/30 rounded-xl">
                  <DollarSign className="w-4 h-4 text-emerald-400" />
                  <div className="text-right">
                    <span className="text-[10px] text-slate-400 uppercase font-mono block">Estimated Cost</span>
                    <span className="text-xs font-mono font-bold text-emerald-400">
                      {isEstimating ? '...' : `$${estimatedCostUSD.toFixed(3)} USD`}
                    </span>
                  </div>
                </div>
              </div>

              {/* Generation Dispatch Action Buttons */}
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  onClick={() => handleDispatchGeneration('AI_VIDEO_GENERATION')}
                  disabled={isDispatching}
                  className="inline-flex items-center gap-2 px-4 py-2 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white rounded-xl text-xs font-bold shadow-lg shadow-cyan-500/10 disabled:opacity-50 transition-all cursor-pointer"
                >
                  {isDispatching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Video className="w-3.5 h-3.5" />}
                  Render Video Take
                </button>

                <button
                  onClick={() => handleDispatchGeneration('AI_IMAGE_GENERATION')}
                  disabled={isDispatching}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-950 hover:bg-slate-800 border border-slate-700 text-slate-200 rounded-xl text-xs font-semibold transition-colors"
                >
                  <ImageIcon className="w-3.5 h-3.5 text-cyan-400" /> Keyframe
                </button>

                <button
                  onClick={() => handleDispatchGeneration('AI_AUDIO_SPEECH')}
                  disabled={isDispatching}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-950 hover:bg-slate-800 border border-slate-700 text-slate-200 rounded-xl text-xs font-semibold transition-colors"
                >
                  <Mic className="w-3.5 h-3.5 text-violet-400" /> Dialogue TTS
                </button>

                <button
                  onClick={() => handleDispatchGeneration('AI_AUDIO_FOLEY')}
                  disabled={isDispatching}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-950 hover:bg-slate-800 border border-slate-700 text-slate-200 rounded-xl text-xs font-semibold transition-colors"
                >
                  <Music className="w-3.5 h-3.5 text-pink-400" /> Foley / SFX
                </button>

                <button
                  type="button"
                  data-testid="copy-shot-prompt-btn"
                  onClick={async () => {
                    const text = customPrompt || selectedShot?.refinedPrompt || '';
                    if (!text) return;
                    await navigator.clipboard.writeText(text).catch(() => { });
                    setCopiedPrompt(true);
                    addToast('Shot prompt copied for Google Flow!', 'success');
                    setTimeout(() => setCopiedPrompt(false), 2000);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-950 hover:bg-slate-800 border border-emerald-500/40 text-emerald-300 rounded-xl text-xs font-semibold transition-colors"
                >
                  {copiedPrompt ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedPrompt ? 'Copied!' : 'Copy Prompt (for Google Flow)'}
                </button>

                <button
                  type="button"
                  data-testid="shot-external-bridge-btn"
                  onClick={() => setIsBridgeOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-950 hover:bg-slate-800 border border-cyan-500/40 text-cyan-300 rounded-xl text-xs font-semibold transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  External Studio Bridge
                </button>

                <label className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-950 hover:bg-slate-800 border border-violet-500/40 text-violet-300 rounded-xl text-xs font-semibold transition-colors cursor-pointer">
                  <Upload className="w-3.5 h-3.5" /> Upload / Bind Video (.mp4)
                  <input
                    data-testid="upload-shot-video-input"
                    type="file"
                    accept="video/mp4,video/*"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file || !project || !selectedShot) return;
                      setIsBindingMedia(true);
                      try {
                        const uploaded = await api.uploadFileToMinIO(file, project.id, 'VIDEO_CLIP', 'VIDEO');
                        await api.bindMediaToShot(selectedShot.id, uploaded.id);
                        const [shotTakes, mediaItems] = await Promise.all([
                          api.listShotTakes(selectedShot.id),
                          api.listProjectMedia(project.id),
                        ]);
                        setTakes(shotTakes);
                        setProjectMedia(mediaItems);
                        notifyTimelineChanged();
                        addToast(`Uploaded & bound ${file.name} to shot!`, 'success');
                      } catch (err: any) {
                        addToast(`Failed to upload/bind video: ${err.message}`, 'error');
                      } finally {
                        setIsBindingMedia(false);
                      }
                    }}
                  />
                </label>

                <button
                  onClick={handleGenerateAlternateAngles}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-950 hover:bg-slate-800 border border-cyan-500/40 text-cyan-300 rounded-xl text-xs font-semibold transition-colors ml-auto"
                >
                  <Camera className="w-3.5 h-3.5" /> 3-Angle Coverage
                </button>
              </div>

              {/* Bind Uploaded Media Bin Asset to Shot */}
              <div className="pt-3 border-t border-slate-800/80 flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-semibold text-slate-400">Bind Media Bin Asset:</span>
                <select
                  data-testid="bind-media-select"
                  value={bindMediaId}
                  onChange={(e) => setBindMediaId(e.target.value)}
                  className="flex-1 min-w-[200px] px-2.5 py-1.5 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-200 font-mono"
                >
                  {projectMedia.length === 0 ? (
                    <option value="">No uploaded assets in Media Bin</option>
                  ) : (
                    projectMedia.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.s3Key.split('/').pop()} ({m.assetType})
                      </option>
                    ))
                  )}
                </select>
                <button
                  type="button"
                  disabled={isBindingMedia || !bindMediaId}
                  onClick={async () => {
                    if (!selectedShot || !bindMediaId) return;
                    setIsBindingMedia(true);
                    try {
                      await api.bindMediaToShot(selectedShot.id, bindMediaId);
                      const shotTakes = await api.listShotTakes(selectedShot.id);
                      setTakes(shotTakes);
                      addToast('Media asset bound to shot as active Hero Take!', 'success');
                    } catch (err: any) {
                      addToast(`Failed to bind media: ${err.message}`, 'error');
                    } finally {
                      setIsBindingMedia(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 rounded-lg text-xs font-semibold disabled:opacity-40 transition-colors cursor-pointer"
                >
                  {isBindingMedia ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Film className="w-3.5 h-3.5" />}
                  Bind Asset to Shot
                </button>
              </div>
            </div>
          </>
        ) : (
          <div className="py-24 text-center text-slate-500 text-xs">
            Select a Shot from the scene matrix on the left to inspect and configure prompts.
          </div>
        )}
      </div>

      {/* Right: Studio Preview Monitor & Multi-Take A/B Deck */}
      <div className="w-96 bg-slate-950/80 flex flex-col shrink-0 p-5 space-y-5 overflow-y-auto">
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-cyan-400" />
            <h3 className="text-xs font-bold text-slate-100 uppercase tracking-wider">
              Multi-Take A/B Studio ({takes.length})
            </h3>
          </div>
        </div>

        {takes.length === 0 ? (
          <div className="py-20 text-center text-slate-500 text-xs">
            No takes generated yet for this shot. Dispatch a generation to preview!
          </div>
        ) : (
          takes.map((take) => (
            <div
              key={take.id}
              data-testid="take-card"
              className={`p-3.5 rounded-2xl border transition-all ${take.isActive
                ? 'bg-slate-900 border-cyan-500/80 shadow-lg shadow-cyan-500/10'
                : 'bg-slate-900/60 border-slate-800'
                }`}
            >
              {/* Media Preview Monitor with Safe-Zone Aspect Overlay */}
              <div className="aspect-video bg-black rounded-xl overflow-hidden relative border border-slate-800 mb-3 group">
                {take.mediaAsset?.assetType === 'VIDEO_CLIP' ? (
                  <video src={take.mediaAsset.publicUrl} controls className="w-full h-full object-cover" />
                ) : (
                  <img src={take.mediaAsset?.publicUrl} alt="" className="w-full h-full object-cover" />
                )}

                {/* Safe-Zone Guide Overlay (2.39:1 / 9:16) */}
                <div className="absolute inset-0 border border-cyan-500/20 pointer-events-none flex items-center justify-center">
                  <span className="text-[9px] font-mono text-cyan-500/40 bg-black/40 px-1 rounded">
                    Safe Area 2.39:1
                  </span>
                </div>

                {take.isActive && (
                  <span
                    data-testid="hero-cut-badge"
                    className="absolute top-2 left-2 px-2 py-0.5 rounded text-[10px] font-bold bg-cyan-500 text-slate-950"
                  >
                    HERO CUT
                  </span>
                )}
                {((take.mediaAsset as any)?.metadata?.provider || (take.mediaAsset as any)?.metadata?.seedUsed || (take.mediaAsset as any)?.metadata?.mediumKey) && (
                  <span
                    data-testid="shot-visual-telemetry-badge"
                    className="absolute bottom-2 left-2 px-2 py-0.5 rounded text-[9px] font-mono bg-black/75 border border-cyan-500/30 text-cyan-300"
                  >
                    {(take.mediaAsset as any)?.metadata?.mediumKey ? `${(take.mediaAsset as any).metadata.mediumKey} • ` : ''}
                    {(take.mediaAsset as any)?.metadata?.provider || 'AI'}
                    {(take.mediaAsset as any)?.metadata?.seedUsed ? ` • Seed #${(take.mediaAsset as any).metadata.seedUsed}` : ''}
                  </span>
                )}
              </div>

              <div className="flex items-center justify-between text-xs mb-2">
                <span className="font-bold text-slate-200">
                  {take.label || `Take #${take.takeNumber}`}
                </span>
                {!take.isActive && (
                  <button
                    data-testid="activate-take-btn"
                    onClick={() => handleActivateTake(take.id)}
                    className="text-[11px] font-semibold text-cyan-400 hover:text-cyan-300"
                  >
                    Set as Hero
                  </button>
                )}
              </div>

              {/* Interactive Segment Strip for Surgical Segment Retries */}
              {take.segments && take.segments.length > 0 && (
                <div className="mt-3 pt-3 border-t border-slate-800 space-y-1.5">
                  <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono">
                    <span>Segment Strip (5s chunks)</span>
                    <span>{take.segments.length} Chunks</span>
                  </div>
                  <div className="flex items-center gap-1">
                    {take.segments.map((seg, sIdx) => (
                      <div
                        key={seg.id}
                        onClick={() => handleRetrySegment(take.id, seg.segmentIndex)}
                        className="flex-1 py-1.5 px-1 bg-slate-950 hover:bg-cyan-950 border border-slate-800 hover:border-cyan-500 rounded text-center text-[10px] font-mono text-slate-300 cursor-pointer transition-colors"
                        title={`Click to surgically re-render segment #${sIdx}`}
                      >
                        #{sIdx + 1}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Extend Take Control */}
              <div className="mt-3 pt-2 border-t border-slate-800/80 flex items-center justify-between gap-2">
                <span className="text-[10px] text-slate-400">Extend Take:</span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    step="2.5"
                    min="2.5"
                    max="15.0"
                    value={extendDuration}
                    onChange={(e) => setExtendDuration(e.target.value)}
                    className="w-12 px-1.5 py-0.5 bg-slate-950 border border-slate-700 rounded text-[11px] text-slate-200 font-mono text-center"
                  />
                  <button
                    onClick={() => handleExtendTake(take.id)}
                    className="px-2 py-0.5 bg-slate-800 hover:bg-slate-700 text-cyan-300 rounded text-[11px] font-medium transition-colors"
                  >
                    +Extend
                  </button>
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Script Breakdown Drawer (2-Step Autonomous AI Showrunner) */}
      {isScriptDrawerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-2xl w-full p-6 space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2 text-cyan-400">
                <Wand2 className="w-4 h-4" />
                <h3 className="text-sm font-semibold text-slate-100">Autonomous AI Showrunner — Screenplay & Bible Builder</h3>
              </div>
              <button onClick={() => setIsScriptDrawerOpen(false)} className="text-slate-400 hover:text-slate-200">
                &times;
              </button>
            </div>

            {breakdownError && (
              <div
                data-testid="breakdown-error"
                className="p-3 rounded-xl bg-rose-950/70 border border-rose-500/50 text-rose-200 text-xs flex items-start gap-2 whitespace-pre-wrap break-words max-h-48 overflow-y-auto"
              >
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span className="min-w-0 flex-1 break-words">{breakdownError}</span>
              </div>
            )}

            {/* Step 1: Idea -> Screenplay */}
            <div className="p-4 bg-slate-950/80 border border-slate-800 rounded-xl space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-cyan-300">Step 1 — Idea to Screenplay (Arabic or English)</span>
                <div className="flex items-center gap-2 text-[11px]">
                  <label className="text-slate-400">Scenes:</label>
                  <select
                    data-testid="showrunner-scenes-select"
                    value={targetScenesCount}
                    onChange={(e) => setTargetScenesCount(Number(e.target.value))}
                    className="px-2 py-1 bg-slate-900 border border-slate-700 rounded text-slate-100"
                  >
                    {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                      <option key={n} value={n}>{n}</option>
                    ))}
                  </select>
                </div>
              </div>

              <textarea
                data-testid="showrunner-concept-input"
                rows={2}
                value={conceptText}
                onChange={(e) => setConceptText(e.target.value)}
                placeholder="Describe your film idea (e.g. A blind watchmaker in Old Cairo discovers a brass clock counting backwards)..."
                className="w-full p-2.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-100 placeholder-slate-500"
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <input
                  type="text"
                  data-testid="showrunner-tone-input"
                  value={toneInput}
                  onChange={(e) => setToneInput(e.target.value)}
                  placeholder="Optional tone (e.g. Noir Mystery, Epic Drama)"
                  className="flex-1 min-w-[200px] px-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-100"
                />
                <button
                  type="button"
                  data-testid="generate-screenplay-btn"
                  disabled={isGeneratingScript}
                  onClick={handleGenerateScreenplay}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold rounded-lg disabled:opacity-50"
                >
                  {isGeneratingScript ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                  Generate Screenplay from Idea
                </button>
              </div>
            </div>

            {/* Step 2: Screenplay -> Full Production Bible & Pre-Bound Shots */}
            <form noValidate onSubmit={handleScriptBreakdown} className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-200">Step 2 — Screenplay to Full Production Bible & Pre-Bound Shots</span>
                <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={replaceExistingScenes}
                    onChange={(e) => setReplaceExistingScenes(e.target.checked)}
                    className="accent-cyan-500"
                  />
                  Replace existing scenes & shots
                </label>
              </div>

              <textarea
                data-testid="breakdown-script-input"
                rows={7}
                value={rawScriptText}
                onChange={(e) => setRawScriptText(e.target.value)}
                placeholder={`EXT. NEON ALLEYWAY - NIGHT\n\nRain hammers the asphalt. ELENA (30s, trench coat) emerges from the steam.\n\nELENA\nThey know we're here. Keep moving.`}
                className="w-full p-3.5 bg-slate-950 border border-slate-700 rounded-xl text-xs text-slate-100 font-mono leading-relaxed focus:outline-none focus:ring-2 focus:ring-cyan-500/50 resize-none"
              />

              {/* Chain Polish (Tool 1 -> Tool 2) */}
              <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 bg-slate-950/70 border border-slate-800 rounded-xl">
                <span className="text-[11px] font-semibold text-violet-300">Chain Polish (Tool 1 → Tool 2):</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="refine-dialogue-btn"
                    disabled={isRefiningScript}
                    onClick={() => handleRefineScreenplay('DRAMATIC_DIALOGUE')}
                    className="px-2.5 py-1 bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 rounded text-[11px] disabled:opacity-50"
                  >
                    Enhance Dialogue
                  </button>
                  <button
                    type="button"
                    data-testid="refine-visual-btn"
                    disabled={isRefiningScript}
                    onClick={() => handleRefineScreenplay('VISUAL_CINEMATOGRAPHY')}
                    className="px-2.5 py-1 bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 rounded text-[11px] disabled:opacity-50"
                  >
                    Deepen Visual Optics
                  </button>
                  <button
                    type="button"
                    data-testid="refine-pacing-btn"
                    disabled={isRefiningScript}
                    onClick={() => handleRefineScreenplay('PACING_TIGHTEN')}
                    className="px-2.5 py-1 bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 rounded text-[11px] disabled:opacity-50"
                  >
                    Tighten Pacing
                  </button>
                </div>
              </div>

              {/* 6-Stage Autonomous Pipeline Runner */}
              <div className="p-3 bg-slate-950/90 border border-cyan-500/30 rounded-xl space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-cyan-300">6-Stage Autonomous Pipeline Runner</span>
                  <div className="flex items-center gap-1 bg-slate-900 border border-slate-800 rounded-lg p-0.5 text-[10px]">
                    <button
                      type="button"
                      onClick={() => setPipelinePreset('QUICK_DRAFT')}
                      className={`px-2 py-1 rounded font-semibold ${pipelinePreset === 'QUICK_DRAFT' ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400'}`}
                    >
                      Quick Animatic Draft
                    </button>
                    <button
                      type="button"
                      onClick={() => setPipelinePreset('FULL_MASTER')}
                      className={`px-2 py-1 rounded font-semibold ${pipelinePreset === 'FULL_MASTER' ? 'bg-violet-500/20 text-violet-300' : 'text-slate-400'}`}
                    >
                      Full Cinema Master
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="run-autonomous-pipeline-btn"
                    disabled={isPollingPipeline}
                    onClick={() => handleRunAutonomousPipeline(false)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-lg disabled:opacity-50"
                  >
                    {isPollingPipeline ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                    Run 6-Stage Autonomous Pipeline
                  </button>
                  {isPollingPipeline && (
                    <button
                      type="button"
                      data-testid="cancel-pipeline-btn"
                      onClick={handleCancelAutonomousPipeline}
                      className="px-3 py-1.5 bg-rose-600/80 hover:bg-rose-500 text-white text-xs font-semibold rounded-lg"
                    >
                      Cancel
                    </button>
                  )}
                  {pipelineTelemetry?.status === 'PARTIAL' && !isPollingPipeline && (
                    <button
                      type="button"
                      data-testid="resume-pipeline-btn"
                      onClick={() => handleRunAutonomousPipeline(true)}
                      className="px-3 py-1.5 bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold rounded-lg"
                    >
                      Resume Remaining Stages
                    </button>
                  )}
                </div>

                {pipelineTelemetry && (
                  <div className="space-y-1 text-[11px] font-mono">
                    <div className="text-cyan-400">
                      Status: {pipelineTelemetry.status} • Stage {pipelineTelemetry.currentStage}/6
                    </div>
                    {Array.isArray(pipelineTelemetry.warnings) && pipelineTelemetry.warnings.length > 0 && (
                      <ul className="text-amber-300 list-disc pl-4 space-y-0.5 max-h-24 overflow-y-auto">
                        {pipelineTelemetry.warnings.map((w: string, i: number) => (
                          <li key={i}>{w}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsScriptDrawerOpen(false)}
                  className="px-4 py-2 text-xs text-slate-400 hover:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  data-testid="breakdown-submit-btn"
                  type="submit"
                  disabled={isBreakingDown}
                  className="inline-flex items-center gap-2 px-5 py-2 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white text-xs font-bold rounded-xl disabled:opacity-50"
                >
                  {isBreakingDown ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                  Extract Full Bible & Build Storyboard
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {project?.id && selectedShot && (
        <ExternalStudioBridgeModal
          isOpen={isBridgeOpen}
          onClose={() => setIsBridgeOpen(false)}
          projectId={project.id}
          targetType="SHOT"
          targetId={selectedShot.id}
          targetLabel={selectedShot.segmentLabel || `Shot ${selectedShot.shotOrder}`}
          subject={isRawDirectMode ? customPrompt : compiledPromptInfo?.compiledPrompt || customPrompt || selectedShot.refinedPrompt}
          roleOrScene={selectedScene?.heading || selectedShot.cameraMovement}
          visualStyle={project.productionMedium}
          aspectRatio={project.aspectRatio}
          consistencyTags={selectedShot.cameraAngle || undefined}
          visualReferences={(() => {
            const refs: VisualReferenceItem[] = [];
            for (const c of vaultCharacters.filter((ch) => boundCharacterIds.includes(ch.id))) {
              if (c.frontReferenceUrl) refs.push({ id: `${c.id}-front`, label: `${c.name} (Front)`, category: 'CHARACTER', url: c.frontReferenceUrl });
              if (c.sideReferenceUrl) refs.push({ id: `${c.id}-side`, label: `${c.name} (Side 90°)`, category: 'CHARACTER', url: c.sideReferenceUrl });
              if (c.backReferenceUrl) refs.push({ id: `${c.id}-back`, label: `${c.name} (Back)`, category: 'CHARACTER', url: c.backReferenceUrl });
            }
            const loc = vaultLocations.find((l) => l.id === boundLocationId);
            if (loc?.dayVariantUrl) refs.push({ id: `${loc.id}-day`, label: `${loc.name} (Day)`, category: 'LOCATION', url: loc.dayVariantUrl });
            if (loc?.nightVariantUrl) refs.push({ id: `${loc.id}-night`, label: `${loc.name} (Night)`, category: 'LOCATION', url: loc.nightVariantUrl });
            for (const p of vaultProps.filter((pr) => boundPropIds.includes(pr.id))) {
              if (p.referenceUrl) refs.push({ id: `${p.id}-ref`, label: p.name, category: 'PROP', url: p.referenceUrl });
            }
            return refs;
          })()}
        />
      )}
    </div>
  );
};
