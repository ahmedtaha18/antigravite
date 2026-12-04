import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useStudio } from '../../context/StudioContext';
import {
  Character,
  Location,
  Prop,
  VoiceProfile,
  VoiceCategory,
  VoiceAgeGroup,
  VocalStyle,
  ProductionMedium,
  FlowAutopilotStatus,
} from '../../types';
import { api } from '../../lib/api';
import { ExternalStudioBridgeModal, BridgeTargetType } from '../layout/ExternalStudioBridgeModal';
import { CastingBoothPanel } from './CastingBoothPanel';
import {
  Users,
  MapPin,
  Package,
  Mic,
  Plus,
  Trash2,
  Edit2,
  Upload,
  Loader2,
  Volume2,
  Sparkles,
  ExternalLink,
  X,
  AlertCircle,
} from 'lucide-react';

const FOUNDRY_MEDIUM_OPTIONS = [
  { key: 'LIVE_ACTION', label: 'Live-Action Photorealistic', modelHint: 'realism', prisma: ProductionMedium.PHOTOREALISTIC_CINEMA },
  { key: 'PERIOD_DRAMA', label: 'Period Drama', modelHint: 'realism', prisma: ProductionMedium.PHOTOREALISTIC_CINEMA },
  { key: 'ANIME', label: 'Anime / Cel-Shaded', modelHint: 'flux', prisma: ProductionMedium.ANIME_2D },
  { key: 'ANIMATION_3D', label: '3D Stylized Animation', modelHint: 'flux', prisma: ProductionMedium.ANIMATION_3D },
  { key: 'GRAPHIC_NOIR', label: 'Graphic Novel / Noir', modelHint: 'flux', prisma: ProductionMedium.HYBRID_MIXED },
] as const;

const ORIGIN_PRESETS = [
  'Egyptian',
  'Arab / Levantine',
  'Arab / Gulf',
  'North African',
  'European',
  'East Asian',
  'South Asian',
  'Latin American',
  'Sub-Saharan African',
  'American / Mixed',
] as const;

const AGE_GROUP_OPTIONS = ['Child', 'Teen', 'Young Adult', 'Adult', 'Middle-Aged', 'Elderly'] as const;
const GENDER_OPTIONS = ['Male', 'Female', 'Non-Binary'] as const;

function mapFoundryMediumToPrisma(medium: string): ProductionMedium {
  const found = FOUNDRY_MEDIUM_OPTIONS.find((m) => m.key === medium);
  return found ? found.prisma : ProductionMedium.PHOTOREALISTIC_CINEMA;
}

function mapPrismaMediumToFoundry(style?: ProductionMedium | string, metaMedium?: string | null): string {
  if (metaMedium && FOUNDRY_MEDIUM_OPTIONS.some((m) => m.key === metaMedium)) {
    return metaMedium;
  }
  switch (style) {
    case ProductionMedium.ANIME_2D:
      return 'ANIME';
    case ProductionMedium.ANIMATION_3D:
      return 'ANIMATION_3D';
    case ProductionMedium.HYBRID_MIXED:
      return 'GRAPHIC_NOIR';
    default:
      return 'LIVE_ACTION';
  }
}

function inferLegacyCharacterFields(char: Character) {
  const text = `${char.name || ''} ${char.cleanPromptTags ?? char.promptTags ?? ''}`.toLowerCase();
  const origin =
    char.origin ||
    char.visualIdentity?.origin ||
    (/\b(egypt|egyptian|cairo|nile|tariq|amira|karim|omar|youssef|nour)\b/.test(text)
      ? 'Egyptian'
      : /\b(asian|japanese|tokyo|korean|chinese)\b/.test(text)
        ? 'East Asian'
        : /\b(arab|levant|syrian|lebanese)\b/.test(text)
          ? 'Arab / Levantine'
          : 'American / Mixed');
  const gender =
    char.gender ||
    char.visualIdentity?.gender ||
    (/\b(female|woman|she|her|girl|actress|queen|amira|elena|nour)\b/.test(text)
      ? 'Female'
      : /\b(male|man|he|him|boy|actor|king|tariq|karim|omar|youssef)\b/.test(text)
        ? 'Male'
        : 'Female');
  const ageGroup =
    char.ageGroup ||
    char.visualIdentity?.ageGroup ||
    (/\b(elderly|old|70s|80s)\b/.test(text)
      ? 'Elderly'
      : /\b(middle-aged|40s|50s|mid-40s)\b/.test(text)
        ? 'Middle-Aged'
        : /\b(young adult|20s|early 20s)\b/.test(text)
          ? 'Young Adult'
          : /\b(teen|teenager)\b/.test(text)
            ? 'Teen'
            : 'Adult');
  const medium = mapPrismaMediumToFoundry(
    char.visualStyle,
    char.medium || char.visualIdentity?.medium || null,
  );
  return { origin, gender, ageGroup, medium };
}

function computeContinuityReadiness(char: Character, voices: VoiceProfile[]): number {
  let score = 0;
  if (char.frontReferenceUrl?.trim()) score += 40;
  if (char.sideReferenceUrl?.trim()) score += 20;
  if (char.backReferenceUrl?.trim()) score += 20;
  const lowerName = (char.name || '').trim().toLowerCase();
  const hasVoice = voices.some(
    (v) => (v as any).characterId === char.id || (lowerName && v.name?.toLowerCase().includes(lowerName)),
  );
  if (hasVoice) score += 20;
  return score;
}

export const VaultCastingView: React.FC = () => {
  const { project, addToast, refreshProject } = useStudio();
  const [activeTab, setActiveTabState] = useState<'characters' | 'locations' | 'props' | 'voices'>(() => {
    const saved = localStorage.getItem('cinecraft_vault_tab');
    return saved === 'locations' || saved === 'props' || saved === 'voices' ? saved : 'characters';
  });
  const setActiveTab = (tab: 'characters' | 'locations' | 'props' | 'voices') => {
    setActiveTabState(tab);
    localStorage.setItem('cinecraft_vault_tab', tab);
    setPageError('');
  };

  const [characters, setCharacters] = useState<Character[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [propsList, setPropsList] = useState<Prop[]>([]);
  const [voices, setVoices] = useState<VoiceProfile[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  // Full untruncated error banners
  const [pageError, setPageError] = useState<string>('');
  const [modalError, setModalError] = useState<string>('');
  const [isGeneratingImage, setIsGeneratingImage] = useState(false);
  const [isGeneratingTurnaround, setIsGeneratingTurnaround] = useState(false);
  const [isCastingCandidates, setIsCastingCandidates] = useState(false);
  const [isCraftingPrompt, setIsCraftingPrompt] = useState(false);
  const [syncCastMediumValue, setSyncCastMediumValue] = useState('LIVE_ACTION');
  const [isSyncingCastMedium, setIsSyncingCastMedium] = useState(false);
  const [lightboxCompareMode, setLightboxCompareMode] = useState(false);
  const castingAbortRef = useRef<AbortController | null>(null);

  const abortPendingCastingRequests = () => {
    if (castingAbortRef.current) {
      castingAbortRef.current.abort();
      castingAbortRef.current = null;
    }
  };

  useEffect(() => {
    return () => abortPendingCastingRequests();
  }, []);

  const [frontCandidates, setFrontCandidates] = useState<Array<{
    index: 0 | 1 | 2;
    archetypeLabel?: string;
    imageUrl: string;
    s3Key: string | null;
    seed: number;
    providerUsed: string;
    modelUsed: string;
  }>>([]);
  const [retryingTakeIndex, setRetryingTakeIndex] = useState<number | null>(null);
  const [candidateErrors, setCandidateErrors] = useState<Record<number, boolean>>({});
  const [castingStep, setCastingStep] = useState<number>(0);
  const [locCandidates, setLocCandidates] = useState<Array<{
    index: 0 | 1 | 2;
    archetypeLabel?: string;
    imageUrl: string;
    s3Key: string | null;
    seed: number;
    providerUsed: string;
    modelUsed: string;
  }>>([]);
  const [retryingLocTakeIndex, setRetryingLocTakeIndex] = useState<number | null>(null);
  const [locCandidateErrors, setLocCandidateErrors] = useState<Record<number, boolean>>({});
  const [locPreviewError, setLocPreviewError] = useState(false);
  const [locCastingStep, setLocCastingStep] = useState<number>(0);
  const [propCandidates, setPropCandidates] = useState<Array<{
    index: 0 | 1 | 2;
    archetypeLabel?: string;
    imageUrl: string;
    s3Key: string | null;
    seed: number;
    providerUsed: string;
    modelUsed: string;
  }>>([]);
  const [retryingPropTakeIndex, setRetryingPropTakeIndex] = useState<number | null>(null);
  const [propCandidateErrors, setPropCandidateErrors] = useState<Record<number, boolean>>({});
  const [propPreviewError, setPropPreviewError] = useState(false);
  const [propCastingStep, setPropCastingStep] = useState<number>(0);
  const [isGeneratingPropArt, setIsGeneratingPropArt] = useState(false);
  const [flowStatus, setFlowStatus] = useState<FlowAutopilotStatus>({
    connected: false,
    state: 'disconnected',
    busy: false,
    visible: false,
    currentStep: null,
    lastError: null,
  });
  const flowStatusSeqRef = useRef(0);
  const [flowProviderTelemetry, setFlowProviderTelemetry] = useState<{
    provider: 'FLOW_AUTOPILOT' | 'FLOW_NANO_BANANA_2.1' | 'POLLINATIONS_FALLBACK';
    fallbackReason?: string;
  } | null>(null);
  const [isConnectingFlow, setIsConnectingFlow] = useState(false);
  const [useFlowAutopilot, setUseFlowAutopilot] = useState(false);
  const [flowProjectUrlOverride, setFlowProjectUrlOverride] = useState<string>(() =>
    typeof window !== 'undefined' ? localStorage.getItem('cinecraft_flow_project_url') || '' : '',
  );
  const [selectedHero, setSelectedHero] = useState<{
    imageUrl: string;
    s3Key?: string;
    seed?: number;
  } | null>(null);
  const [sideJitter, setSideJitter] = useState(0);
  const [backJitter, setBackJitter] = useState(0);
  const [turnaroundAngleErrors, setTurnaroundAngleErrors] = useState<{ side?: boolean; back?: boolean }>({});
  const [zoomedAnglePreview, setZoomedAnglePreview] = useState<{ label: string; url: string } | null>(null);
  const [turnaroundProgress, setTurnaroundProgress] = useState<string>('');
  const [turnaroundTelemetry, setTurnaroundTelemetry] = useState<{
    seedUsed: number;
    providerUsed: string;
    modelUsed: string;
  } | null>(null);
  const [isUploadingFile, setIsUploadingFile] = useState(false);

  // Character Modal (Create / Edit)
  const [isCharModalOpen, setIsCharModalOpen] = useState(false);
  const [editingCharId, setEditingCharId] = useState<string | null>(null);
  const [imageModelOverride, setImageModelOverride] = useState('');
  const [brokenImageUrls, setBrokenImageUrls] = useState<Record<string, boolean>>({});
  const [bridgeTarget, setBridgeTarget] = useState<{
    targetType: BridgeTargetType;
    targetId?: string;
    targetLabel: string;
    subject: string;
    roleOrScene?: string;
    visualStyle?: string;
    aspectRatio?: string;
    consistencyTags?: string;
    voiceCategory?: string;
    voiceAgeGroup?: string;
  } | null>(null);
  const [charForm, setCharForm] = useState({
    name: '',
    role: '',
    promptTags: '',
    visualStyle: ProductionMedium.PHOTOREALISTIC_CINEMA,
    medium: 'LIVE_ACTION',
    origin: 'Egyptian',
    customOrigin: '',
    ageGroup: 'Adult',
    gender: 'Female',
    frontReferenceUrl: '',
    sideReferenceUrl: '',
    backReferenceUrl: '',
    loraToken: '',
  });

  // Location Modal (Create / Edit)
  const [isLocModalOpen, setIsLocModalOpen] = useState(false);
  const [editingLocId, setEditingLocId] = useState<string | null>(null);
  const [locForm, setLocForm] = useState({
    name: '',
    atmosphere: '',
    promptTags: '',
    visualStyle: ProductionMedium.PHOTOREALISTIC_CINEMA,
    dayVariantUrl: '',
    nightVariantUrl: '',
    roomTone: 'Heavy Rain and Distant Neon Hum',
    reverbProfile: 'Wet Concrete Alleyway (medium decay)',
  });
  const [isCraftingLocPrompt, setIsCraftingLocPrompt] = useState(false);

  // Prop Modal (Create / Edit)
  const [isPropModalOpen, setIsPropModalOpen] = useState(false);
  const [editingPropId, setEditingPropId] = useState<string | null>(null);
  const [propForm, setPropForm] = useState({
    name: '',
    description: '',
    promptTags: '',
    referenceUrl: '',
  });
  const [isCraftingPropPrompt, setIsCraftingPropPrompt] = useState(false);

  const isGenericPromptTags = (raw: string, assetName: string) => {
    const t = raw.trim().toLowerCase();
    if (!t) return true;
    const n = assetName.trim().toLowerCase();
    return (
      t === 'cinematic environment' ||
      t === 'detailed cinematic prop' ||
      t === `${n}, cinematic environment` ||
      t === `${n}, detailed cinematic prop` ||
      t === 'untitled location, cinematic environment' ||
      t === 'untitled prop, detailed cinematic prop'
    );
  };

  // Voice Modal (Create / Edit)
  const [isVoiceModalOpen, setIsVoiceModalOpen] = useState(false);
  const [editingVoiceId, setEditingVoiceId] = useState<string | null>(null);
  const [voiceForm, setVoiceForm] = useState({
    name: '',
    category: VoiceCategory.HUMAN,
    ageGroup: VoiceAgeGroup.YOUNG_ADULT,
    dialect: 'en-US',
    vocalStyle: VocalStyle.NATURALISTIC_REALISM,
    vocalTraits: 'Raspy, cinematic, quiet confidence',
    sampleAudioUrl: '',
  });

  const lastIngestedCharAssetIdRef = useRef<string | null>(null);
  const lastIngestedLocAssetIdRef = useRef<string | null>(null);

  const isRawUrlString = (value: string) => /^https?:\/\//i.test(value.trim());

  const rejectRawUrlName = (value: string): boolean => {
    if (!isRawUrlString(value)) return false;
    const msg = 'Please enter a descriptive name, not a URL.';
    setModalError(msg);
    addToast(msg, 'error');
    return true;
  };

  useEffect(() => {
    loadVaultData();
  }, [activeTab]);

  useEffect(() => {
    const onWatchCompleted = (evt: Event) => {
      const detail = (evt as CustomEvent)?.detail as
        | {
          record?: {
            id: string;
            publicUrl: string;
            s3Key: string;
            boundTarget?: { targetType?: string; targetId?: string; targetLabel?: string };
          };
          activeTarget?: { targetType?: string; targetId?: string; targetLabel?: string } | null;
        }
        | undefined;
      const rec = detail?.record;
      const activeTarget = detail?.activeTarget;
      const tType = rec?.boundTarget?.targetType || activeTarget?.targetType || '';
      const resolvedTargetId = rec?.boundTarget?.targetId || activeTarget?.targetId;
      const resolvedTargetLabel = rec?.boundTarget?.targetLabel || activeTarget?.targetLabel || '';

      if (rec?.id && tType.startsWith('CHARACTER_')) {
        if (lastIngestedCharAssetIdRef.current !== rec.id) {
          lastIngestedCharAssetIdRef.current = rec.id;
          if (isCharModalOpen && editingCharId && resolvedTargetId === editingCharId) {
            setCharForm((prev) => ({
              ...prev,
              ...(tType === 'CHARACTER_FRONT' ? { frontReferenceUrl: rec.publicUrl } : {}),
              ...(tType === 'CHARACTER_SIDE' ? { sideReferenceUrl: rec.publicUrl } : {}),
              ...(tType === 'CHARACTER_BACK' ? { backReferenceUrl: rec.publicUrl } : {}),
            }));
            if (tType === 'CHARACTER_FRONT') {
              setSelectedHero((prev) => ({ ...prev, imageUrl: rec.publicUrl, s3Key: rec.s3Key }));
            }
          }
        }
      } else if (rec?.id && rec?.publicUrl && tType === 'LOCATION') {
        if (lastIngestedLocAssetIdRef.current !== rec.id) {
          lastIngestedLocAssetIdRef.current = rec.id;
          if (isLocModalOpen && (!editingLocId || !resolvedTargetId || resolvedTargetId === editingLocId)) {
            const isNight = resolvedTargetLabel.toLowerCase().includes('night');
            setLocForm((prev) => ({
              ...prev,
              ...(isNight ? { nightVariantUrl: rec.publicUrl } : { dayVariantUrl: rec.publicUrl }),
            }));
          }
        }
      }
      void loadVaultData();
    };
    window.addEventListener('cinecraft:watch-ingest-completed', onWatchCompleted);
    return () => {
      window.removeEventListener('cinecraft:watch-ingest-completed', onWatchCompleted);
    };
  }, [activeTab, isCharModalOpen, editingCharId, isLocModalOpen, editingLocId]);

  const loadVaultData = async () => {
    setIsLoading(true);
    setPageError('');
    try {
      if (activeTab === 'characters') {
        const list = await api.listCharacters();
        setCharacters(list);
        if (isCharModalOpen && editingCharId) {
          const updatedChar = list.find((c) => c.id === editingCharId);
          if (updatedChar) {
            setCharForm((prev) => ({
              ...prev,
              frontReferenceUrl: updatedChar.frontReferenceUrl || prev.frontReferenceUrl,
              sideReferenceUrl: updatedChar.sideReferenceUrl || prev.sideReferenceUrl,
              backReferenceUrl: updatedChar.backReferenceUrl || prev.backReferenceUrl,
            }));
          }
        }
      } else if (activeTab === 'locations') {
        setLocations(await api.listLocations());
      } else if (activeTab === 'props') {
        setPropsList(await api.listProps());
      } else if (activeTab === 'voices') {
        setVoices(await api.listVoiceProfiles());
      }
    } catch (err: any) {
      const msg = err?.message || 'Failed to load vault data';
      setPageError(msg);
      addToast(msg, 'error');
    } finally {
      setIsLoading(false);
    }
  };

  const handleUploadImage = async (
    file: File | undefined,
    entityType: 'characters' | 'locations' | 'props' | 'voices',
    onUploaded: (url: string) => void,
  ) => {
    if (!file) return;
    setModalError('');
    setIsUploadingFile(true);
    try {
      const res = await api.uploadVaultFile(file, entityType);
      onUploaded(res.publicUrl);
      addToast(`Uploaded ${file.name} to MinIO Vault`, 'success');
    } catch (err: any) {
      const msg = err?.message || 'Upload failed';
      setModalError(msg);
      addToast(msg, 'error');
    } finally {
      setIsUploadingFile(false);
    }
  };

  const handleGenerateAiImage = async (
    promptText: string,
    aspectRatio: string,
    onGenerated: (url: string) => void,
  ) => {
    if (!promptText.trim()) {
      setModalError('Enter a name or prompt tags before generating AI concept art.');
      return;
    }
    setModalError('');
    setIsGeneratingImage(true);
    try {
      const res = await api.generateVaultImage({
        prompt: promptText.trim(),
        aspectRatio,
        modelId: imageModelOverride.trim() || undefined,
      });
      onGenerated(res.imageUrl);
      addToast('AI image generated and stored in MinIO Vault!', 'success');
    } catch (err: any) {
      const msg = err?.message || 'AI image generation failed';
      setModalError(msg);
      addToast(msg, 'error');
    } finally {
      setIsGeneratingImage(false);
    }
  };

  // -------------------------------------------------------------
  // CHARACTERS CRUD
  // -------------------------------------------------------------
  const closeCharModal = () => {
    abortPendingCastingRequests();
    setIsCastingCandidates(false);
    setIsGeneratingTurnaround(false);
    setIsCraftingPrompt(false);
    setIsCharModalOpen(false);
  };

  const openNewCharModal = () => {
    abortPendingCastingRequests();
    setEditingCharId(null);
    setModalError('');
    setTurnaroundTelemetry(null);
    setTurnaroundProgress('');
    setFrontCandidates([]);
    setSelectedHero(null);
    setSideJitter(0);
    setBackJitter(0);
    setZoomedAnglePreview(null);
    setLightboxCompareMode(false);
    setCharForm({
      name: '',
      role: '',
      promptTags: '',
      visualStyle: ProductionMedium.PHOTOREALISTIC_CINEMA,
      medium: 'LIVE_ACTION',
      origin: 'Egyptian',
      customOrigin: '',
      ageGroup: 'Adult',
      gender: 'Female',
      frontReferenceUrl: '',
      sideReferenceUrl: '',
      backReferenceUrl: '',
      loraToken: '',
    });
    setIsCharModalOpen(true);
  };

  const openEditCharModal = (char: Character) => {
    abortPendingCastingRequests();
    setEditingCharId(char.id);
    setModalError('');
    setTurnaroundProgress('');
    setFrontCandidates([]);
    setSelectedHero(
      char.frontReferenceUrl
        ? { imageUrl: char.frontReferenceUrl, seed: char.visualIdentity?.seed }
        : null,
    );
    setSideJitter(0);
    setBackJitter(0);
    setZoomedAnglePreview(null);
    setLightboxCompareMode(false);
    setTurnaroundTelemetry(
      char.visualIdentity
        ? {
          seedUsed: char.visualIdentity.seed,
          providerUsed: char.visualIdentity.lastProvider || 'SEED_LOCKED',
          modelUsed: char.visualIdentity.lastModel || 'default',
        }
        : null,
    );
    const inferred = inferLegacyCharacterFields(char);
    const isPresetOrigin = ORIGIN_PRESETS.includes(inferred.origin as any);
    setCharForm({
      name: char.name || '',
      role: char.role || '',
      promptTags: char.cleanPromptTags ?? char.promptTags ?? '',
      visualStyle: char.visualStyle || mapFoundryMediumToPrisma(inferred.medium),
      medium: inferred.medium,
      origin: isPresetOrigin ? inferred.origin : '__CUSTOM__',
      customOrigin: isPresetOrigin ? '' : inferred.origin,
      ageGroup: inferred.ageGroup,
      gender: inferred.gender,
      frontReferenceUrl: char.frontReferenceUrl || '',
      sideReferenceUrl: char.sideReferenceUrl || '',
      backReferenceUrl: char.backReferenceUrl || '',
      loraToken: char.loraToken || '',
    });
    setIsCharModalOpen(true);
  };

  const getEffectiveOrigin = (form = charForm) =>
    form.origin === '__CUSTOM__' ? form.customOrigin.trim() || 'Mixed' : form.origin;

  const handleCraftPrompt = async (overrides?: Partial<typeof charForm>, silent = false) => {
    if (!project?.id) return;
    const nextForm = { ...charForm, ...overrides };
    abortPendingCastingRequests();
    const controller = new AbortController();
    castingAbortRef.current = controller;
    setModalError('');
    setIsCraftingPrompt(true);
    try {
      const res = await api.craftCharacterPrompt(
        project.id,
        {
          name: nextForm.name.trim() || undefined,
          dramaticRole: nextForm.role.trim() || undefined,
          medium: nextForm.medium,
          origin: getEffectiveOrigin(nextForm),
          ageGroup: nextForm.ageGroup,
          gender: nextForm.gender,
          roughNotes: undefined,
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setCharForm((prev) => ({ ...prev, promptTags: res.craftedPrompt || prev.promptTags }));
      if (!silent) {
        addToast(`Casting prompt crafted (${res.source || 'FOUNDRY'})`, 'success');
      }
    } catch (err: any) {
      if (err?.name === 'AbortError' || controller.signal.aborted) return;
      const msg = err?.message || 'Failed to craft casting prompt';
      if (!silent) {
        setModalError(msg);
        addToast(msg, 'error');
      }
    } finally {
      if (!controller.signal.aborted) {
        setIsCraftingPrompt(false);
      }
    }
  };

  const handleSyncCastMedium = async () => {
    if (!project?.id) return;
    setPageError('');
    setIsSyncingCastMedium(true);
    try {
      const res = await api.syncCastMedium(project.id, { medium: syncCastMediumValue });
      await loadVaultData();
      addToast(`Synced ${res.updatedCount} character(s) to ${syncCastMediumValue}`, 'success');
    } catch (err: any) {
      const msg = err?.message || 'Failed to sync cast medium';
      setPageError(msg);
      addToast(msg, 'error');
    } finally {
      setIsSyncingCastMedium(false);
    }
  };

  useEffect(() => {
    if (!isCharModalOpen && !isLocModalOpen && !isPropModalOpen) return;
    const seq = ++flowStatusSeqRef.current;
    api
      .getFlowAutopilotStatus()
      .then((res) => {
        if (seq === flowStatusSeqRef.current) setFlowStatus(res);
      })
      .catch(() => { });
  }, [isCharModalOpen, isLocModalOpen, isPropModalOpen]);

  useEffect(() => {
    if (!isCharModalOpen && !isLocModalOpen && !isPropModalOpen) return;
    const activeCasting = isCastingCandidates || isGeneratingTurnaround || retryingTakeIndex !== null;
    const activeLocationFlow =
      isLocModalOpen && (isGeneratingImage || retryingLocTakeIndex !== null) && useFlowAutopilot;
    const activePropFlow =
      isPropModalOpen && (isGeneratingPropArt || retryingPropTakeIndex !== null) && useFlowAutopilot;
    const activeConnectOrLogin =
      isConnectingFlow || flowStatus.state === 'launching' || flowStatus.state === 'awaiting_login' || flowStatus.busy;
    if (!activeConnectOrLogin && !activeLocationFlow && !activePropFlow && !(flowStatus.connected && activeCasting)) return;

    const t = window.setInterval(() => {
      const seq = ++flowStatusSeqRef.current;
      api
        .getFlowAutopilotStatus()
        .then((res) => {
          if (seq === flowStatusSeqRef.current) setFlowStatus(res);
        })
        .catch(() => { });
    }, 1500);
    return () => window.clearInterval(t);
  }, [
    isCharModalOpen,
    isLocModalOpen,
    isPropModalOpen,
    isConnectingFlow,
    isGeneratingImage,
    retryingLocTakeIndex,
    isGeneratingPropArt,
    retryingPropTakeIndex,
    useFlowAutopilot,
    flowStatus.connected,
    flowStatus.state,
    flowStatus.busy,
    isCastingCandidates,
    isGeneratingTurnaround,
    retryingTakeIndex,
  ]);

  const handlePeekFlow = async () => {
    try {
      const targetVisible = !flowStatus.visible;
      const next = await api.peekFlowAutopilot(targetVisible);
      flowStatusSeqRef.current += 1;
      setFlowStatus(next);
    } catch (err: any) {
      addToast(`Flow Peek error: ${err?.message || err}`, 'error');
    }
  };

  const handleConnectFlow = async () => {
    setIsConnectingFlow(true);
    flowStatusSeqRef.current += 1;
    setFlowStatus((prev) => ({
      ...prev,
      state: 'launching',
      currentStep: 'Launching Chrome CDP (:9222)...',
      lastError: null,
    }));
    try {
      const next = await api.connectFlowAutopilot();
      flowStatusSeqRef.current += 1;
      setFlowStatus(next);
      const isReady = next.connected || next.state === 'connected';
      addToast(
        isReady
          ? 'Flow Autopilot connected! Use the opt-in toggle when ready.'
          : next.lastError || 'Flow login did not complete before timeout.',
        isReady ? 'success' : 'info',
      );
    } catch (err: any) {
      flowStatusSeqRef.current += 1;
      const msg = err?.message || String(err);
      setFlowStatus((prev) => ({
        ...prev,
        connected: false,
        state: 'disconnected',
        busy: false,
        currentStep: null,
        lastError: msg,
      }));
      addToast(`Flow connect error: ${msg}`, 'error');
    } finally {
      setIsConnectingFlow(false);
    }
  };

  const handleDisconnectFlow = async () => {
    try {
      const next = await api.disconnectFlowAutopilot();
      flowStatusSeqRef.current += 1;
      setFlowStatus(next);
      setUseFlowAutopilot(false);
      addToast('Flow Autopilot session reset.', 'info');
    } catch (err: any) {
      addToast(`Flow reset error: ${err?.message || err}`, 'error');
    }
  };

  const handleCraftLocationPrompt = async () => {
    if (!project?.id) return;
    if (!locForm.name.trim() && !locForm.atmosphere.trim()) {
      setModalError('Enter a Location Name or Atmosphere Description before crafting a prompt.');
      return;
    }
    setModalError('');
    setIsCraftingLocPrompt(true);
    try {
      const res = await api.craftVisualAssetPrompt(project.id, {
        assetType: 'LOCATION',
        name: locForm.name.trim() || 'Cinematic Location',
        description: locForm.atmosphere.trim() || 'Atmospheric cinematic environment',
        visualStyle: locForm.visualStyle,
      });
      if (res.craftedPrompt) {
        setLocForm((prev) => ({ ...prev, promptTags: res.craftedPrompt }));
      }
      addToast(`Location prompt crafted (${res.source || 'FOUNDRY'})`, 'success');
    } catch (err: any) {
      const msg = err?.message || 'Failed to craft location prompt';
      setModalError(msg);
      addToast(msg, 'error');
    } finally {
      setIsCraftingLocPrompt(false);
    }
  };

  const handleGenerateLocationConceptArt = async () => {
    if (!project?.id) return;
    if (!locForm.name.trim() && !locForm.atmosphere.trim()) {
      setModalError('Enter a Location Name or Atmosphere Description before generating AI concept art.');
      return;
    }
    const isFlowActive = (flowStatus.connected || flowStatus.state === 'connected') && useFlowAutopilot;
    setModalError('');
    setLocCandidateErrors({});
    setLocPreviewError(false);
    setLocCastingStep(0);
    setIsGeneratingImage(true);
    const stepTimer1 = window.setTimeout(() => setLocCastingStep(1), 2200);
    const stepTimer2 = window.setTimeout(() => setLocCastingStep(2), 4800);
    addToast(
      isFlowActive
        ? 'Generating 3 16:9 location concept art options in Google Flow...'
        : 'Generating 3 16:9 location concept art options via AI Engine...',
      'info',
    );
    try {
      const res = await api.generateLocationConceptCandidates(project.id, {
        name: locForm.name.trim() || undefined,
        atmosphere: locForm.atmosphere.trim() || undefined,
        promptTags: locForm.promptTags.trim() || undefined,
        visualStyle: locForm.visualStyle,
        aspectRatio: '16:9',
        useFlowAutopilot: isFlowActive,
        useFlow: isFlowActive,
        flowProjectUrl: flowProjectUrlOverride.trim() || undefined,
        modelId: imageModelOverride.trim() || undefined,
      });
      if (res.provider) {
        setFlowProviderTelemetry({ provider: res.provider, fallbackReason: res.fallbackReason });
      }
      const nextCandidates = res.candidates || [];
      setLocCandidates(nextCandidates);
      const firstUrl = nextCandidates[0]?.imageUrl;
      const isNight = /\bnight\b/i.test(`${locForm.name} ${locForm.atmosphere}`);
      setLocForm((prev) => ({
        ...prev,
        ...(res.craftedPrompt && isGenericPromptTags(prev.promptTags, prev.name)
          ? { promptTags: res.craftedPrompt }
          : {}),
        ...(firstUrl
          ? {
            dayVariantUrl: isNight ? prev.dayVariantUrl || firstUrl : prev.dayVariantUrl || firstUrl,
            nightVariantUrl: isNight ? prev.nightVariantUrl || firstUrl : prev.nightVariantUrl,
          }
          : {}),
      }));
      addToast('3 Location concept options ready! Click one to select it.', 'success');
    } catch (err: any) {
      const msg = err?.message || 'Location concept art generation failed';
      setModalError(msg);
      addToast(msg, 'error');
    } finally {
      window.clearTimeout(stepTimer1);
      window.clearTimeout(stepTimer2);
      setIsGeneratingImage(false);
    }
  };

  const handleRetrySingleLocationCandidate = async (takeIndex: 0 | 1 | 2) => {
    if (!project?.id) return;
    if (!locForm.name.trim() && !locForm.atmosphere.trim()) return;
    const isFlowActive = (flowStatus.connected || flowStatus.state === 'connected') && useFlowAutopilot;
    setModalError('');
    setRetryingLocTakeIndex(takeIndex);
    setLocCandidateErrors((prev) => ({ ...prev, [takeIndex]: false }));
    try {
      const previousUrl = locCandidates.find((c) => c.index === takeIndex)?.imageUrl;
      const isNight = /\bnight\b/i.test(`${locForm.name} ${locForm.atmosphere}`);
      const wasSelectedDay = Boolean(previousUrl && locForm.dayVariantUrl === previousUrl);
      const wasSelectedNight = Boolean(previousUrl && locForm.nightVariantUrl === previousUrl);
      const res = await api.regenerateSingleLocationConceptCandidate(project.id, {
        takeIndex,
        name: locForm.name.trim() || undefined,
        atmosphere: locForm.atmosphere.trim() || undefined,
        promptTags: locForm.promptTags.trim() || undefined,
        visualStyle: locForm.visualStyle,
        aspectRatio: '16:9',
        modelId: imageModelOverride.trim() || undefined,
        seedJitter: Date.now() % 100000,
        useFlowAutopilot: isFlowActive,
        useFlow: isFlowActive,
        flowProjectUrl: flowProjectUrlOverride.trim() || undefined,
      });
      if (res.provider) {
        setFlowProviderTelemetry({ provider: res.provider, fallbackReason: res.fallbackReason });
      }
      const nextCand = res.candidate;
      setLocCandidates((prev) => {
        const exists = prev.some((c) => c.index === takeIndex);
        if (!exists) return [...prev, nextCand].sort((a, b) => a.index - b.index);
        return prev.map((c) => (c.index === takeIndex ? nextCand : c));
      });
      if (wasSelectedDay || wasSelectedNight || (res.craftedPrompt && isGenericPromptTags(locForm.promptTags, locForm.name))) {
        if (wasSelectedDay || wasSelectedNight) setLocPreviewError(false);
        setLocForm((prev) => ({
          ...prev,
          ...(res.craftedPrompt && isGenericPromptTags(prev.promptTags, prev.name)
            ? { promptTags: res.craftedPrompt }
            : {}),
          ...(wasSelectedDay || wasSelectedNight
            ? {
              dayVariantUrl: wasSelectedDay ? nextCand.imageUrl : prev.dayVariantUrl,
              nightVariantUrl: wasSelectedNight || isNight ? nextCand.imageUrl : prev.nightVariantUrl,
            }
            : {}),
        }));
      }
      addToast(`Location Take ${takeIndex + 1} regenerated (#${nextCand.seed})`, 'success');
    } catch (err: any) {
      const msg = err?.message || `Failed to regenerate Location Take ${takeIndex + 1}`;
      setModalError(msg);
      addToast(msg, 'error');
    } finally {
      setRetryingLocTakeIndex(null);
    }
  };

  const renderFlowAutopilotBar = (testIdPrefix?: string) => {
    const tid = (base: string) => (testIdPrefix ? `${testIdPrefix}-${base}` : base);
    const flowState =
      flowStatus.state ||
      (flowStatus.connected ? 'connected' : isConnectingFlow ? 'launching' : 'disconnected');

    return (
      <div
        data-testid={tid('flow-autopilot-bar')}
        className="inline-flex flex-wrap items-center gap-1.5 px-2 py-1 rounded-lg bg-slate-900 border border-slate-700/80 text-[10px] font-mono"
      >
        <span className="text-amber-300 font-semibold">🧪 Flow Autopilot [Beta]</span>
        {(() => {
          if (flowState === 'connected' || flowStatus.connected) {
            return (
              <>
                <span data-testid={tid('flow-state-badge')} className="text-emerald-300 font-semibold">
                  🟢 Flow Connected
                </span>
                <label className="inline-flex items-center gap-1 cursor-pointer text-slate-300">
                  <input
                    type="checkbox"
                    data-testid={tid('flow-opt-in-toggle')}
                    checked={useFlowAutopilot}
                    onChange={(e) => setUseFlowAutopilot(e.target.checked)}
                    className="accent-emerald-400"
                  />
                  <span>Use Flow</span>
                </label>
                <button
                  type="button"
                  data-testid={tid('flow-peek-btn')}
                  onClick={handlePeekFlow}
                  className={`px-1.5 py-0.5 rounded border ${flowStatus.visible
                    ? 'bg-cyan-500/25 border-cyan-400/60 text-cyan-200'
                    : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300'
                    }`}
                >
                  {flowStatus.visible ? '👁️ Hide' : '👁️ Peek'}
                </button>
                <button
                  type="button"
                  data-testid={tid('flow-disconnect-btn')}
                  onClick={handleDisconnectFlow}
                  className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-rose-950/60 border border-slate-700 text-slate-300 hover:text-rose-300"
                >
                  Reset
                </button>
                <input
                  type="url"
                  data-testid={tid('flow-project-url-input')}
                  value={flowProjectUrlOverride}
                  onChange={(e) => {
                    const val = e.target.value;
                    setFlowProjectUrlOverride(val);
                    localStorage.setItem('cinecraft_flow_project_url', val);
                  }}
                  placeholder="Optional labs.google/.../flow/project/... URL"
                  className="w-44 px-2 py-0.5 bg-slate-950 border border-slate-700 rounded text-[10px] text-slate-200 font-mono"
                />
              </>
            );
          }
          if (flowState === 'awaiting_login') {
            return (
              <>
                <span data-testid={tid('flow-state-badge')} className="text-amber-300 font-semibold">
                  🟡 Awaiting Google Sign-In
                </span>
                <button
                  type="button"
                  data-testid={tid('flow-peek-btn')}
                  onClick={handlePeekFlow}
                  className="px-1.5 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/35 border border-amber-500/40 text-amber-200 font-semibold"
                >
                  👁️ Focus Chrome
                </button>
                <button
                  type="button"
                  data-testid={tid('flow-disconnect-btn')}
                  onClick={handleDisconnectFlow}
                  className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-rose-950/60 border border-slate-700 text-slate-300 hover:text-rose-300"
                >
                  Reset
                </button>
              </>
            );
          }
          if (flowState === 'launching' || isConnectingFlow) {
            return (
              <>
                <span data-testid={tid('flow-state-badge')} className="text-cyan-300 font-semibold">
                  ⏳ Launching Chrome...
                </span>
                <button
                  type="button"
                  data-testid={tid('flow-disconnect-btn')}
                  onClick={handleDisconnectFlow}
                  className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-rose-950/60 border border-slate-700 text-slate-300 hover:text-rose-300"
                >
                  Reset
                </button>
              </>
            );
          }
          return (
            <>
              <button
                type="button"
                data-testid={tid('flow-connect-btn')}
                disabled={isConnectingFlow}
                onClick={handleConnectFlow}
                className="px-1.5 py-0.5 rounded bg-cyan-500/20 hover:bg-cyan-500/35 border border-cyan-500/40 text-cyan-200 font-semibold disabled:opacity-40"
              >
                ⚡ Connect Flow
              </button>
              {flowStatus.lastError && (
                <span
                  data-testid={tid('flow-error-badge')}
                  title={flowStatus.lastError}
                  className="text-rose-300 truncate max-w-[180px]"
                >
                  • {flowStatus.lastError}
                </span>
              )}
            </>
          );
        })()}
        {flowStatus.currentStep && (
          <span data-testid={tid('flow-current-step')} className="text-cyan-300 truncate max-w-[200px]">
            • {flowStatus.currentStep}
          </span>
        )}
        {flowProviderTelemetry &&
          (useFlowAutopilot ||
            flowProviderTelemetry.provider === 'FLOW_NANO_BANANA_2.1' ||
            flowProviderTelemetry.provider === 'FLOW_AUTOPILOT') && (
            <span
              data-testid={tid('flow-provider-badge')}
              className={`px-1.5 py-0.5 rounded border font-semibold ${flowProviderTelemetry.provider === 'FLOW_NANO_BANANA_2.1' ||
                flowProviderTelemetry.provider === 'FLOW_AUTOPILOT'
                ? 'bg-emerald-950/80 border-emerald-500/40 text-emerald-300'
                : 'bg-amber-950/80 border-amber-500/40 text-amber-300'
                }`}
            >
              {flowProviderTelemetry.provider === 'FLOW_NANO_BANANA_2.1' ||
                flowProviderTelemetry.provider === 'FLOW_AUTOPILOT'
                ? '🟢 FLOW_AUTOPILOT • NANO-BANANA 2.1'
                : `⚠️ FALLBACK: ${flowProviderTelemetry.fallbackReason || 'AiRegistry'}`}
            </span>
          )}
      </div>
    );
  };

  const handleCastFrontCandidates = async () => {
    if (!project?.id) return;
    if (!charForm.name.trim()) {
      setModalError('Enter a Character Name before casting 3 Front Options.');
      return;
    }
    abortPendingCastingRequests();
    const controller = new AbortController();
    castingAbortRef.current = controller;
    setModalError('');
    setCandidateErrors({});
    setCastingStep(0);
    setIsCastingCandidates(true);
    const stepTimer1 = window.setTimeout(() => setCastingStep(1), 2200);
    const stepTimer2 = window.setTimeout(() => setCastingStep(2), 4800);
    try {
      const res = await api.generateCharacterFrontCandidates(
        project.id,
        {
          characterId: editingCharId || undefined,
          name: charForm.name.trim(),
          dramaticRole: charForm.role.trim() || 'Protagonist',
          visualStyle: charForm.medium || charForm.visualStyle,
          origin: getEffectiveOrigin(),
          ageGroup: charForm.ageGroup,
          gender: charForm.gender,
          promptConsistencyTags: charForm.promptTags.trim() || `${charForm.name.trim()}, ${charForm.role.trim()}`,
          modelId: imageModelOverride.trim() || undefined,
          useFlowAutopilot: (flowStatus.connected || flowStatus.state === 'connected') && useFlowAutopilot,
          useFlow: (flowStatus.connected || flowStatus.state === 'connected') && useFlowAutopilot,
          flowProjectUrl: flowProjectUrlOverride.trim() || undefined,
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (res.provider) {
        setFlowProviderTelemetry({ provider: res.provider, fallbackReason: res.fallbackReason });
      }
      setFrontCandidates(res.candidates || []);
      if (res.candidates?.[0]) {
        const first = res.candidates[0];
        setSelectedHero({ imageUrl: first.imageUrl, s3Key: first.s3Key || undefined, seed: first.seed });
        setCharForm((prev) => ({ ...prev, frontReferenceUrl: first.imageUrl }));
        setTurnaroundTelemetry({
          seedUsed: first.seed,
          providerUsed: first.providerUsed,
          modelUsed: first.modelUsed,
        });
      }
      addToast('3 Front Hero options ready! Select your preferred Hero look.', 'success');
    } catch (err: any) {
      if (err?.name === 'AbortError' || controller.signal.aborted) return;
      const msg = err?.message || 'Failed to cast front options';
      setModalError(msg);
      addToast(msg, 'error');
    } finally {
      window.clearTimeout(stepTimer1);
      window.clearTimeout(stepTimer2);
      if (!controller.signal.aborted) {
        setIsCastingCandidates(false);
      }
    }
  };

  const handleRetrySingleCandidate = async (takeIndex: 0 | 1 | 2) => {
    if (!project?.id || !charForm.name.trim()) return;
    setModalError('');
    setRetryingTakeIndex(takeIndex);
    setCandidateErrors((prev) => ({ ...prev, [takeIndex]: false }));
    try {
      const previousUrl = frontCandidates.find((c) => c.index === takeIndex)?.imageUrl;
      const wasSelected = previousUrl && charForm.frontReferenceUrl === previousUrl;
      const res = await api.regenerateSingleFrontCandidate(project.id, {
        characterId: editingCharId || undefined,
        takeIndex,
        name: charForm.name.trim(),
        dramaticRole: charForm.role.trim() || 'Protagonist',
        visualStyle: charForm.medium || charForm.visualStyle,
        origin: getEffectiveOrigin(),
        ageGroup: charForm.ageGroup,
        gender: charForm.gender,
        promptConsistencyTags: charForm.promptTags.trim() || `${charForm.name.trim()}, ${charForm.role.trim()}`,
        modelId: imageModelOverride.trim() || undefined,
        seedJitter: Date.now() % 100000,
        useFlowAutopilot: (flowStatus.connected || flowStatus.state === 'connected') && useFlowAutopilot,
        useFlow: (flowStatus.connected || flowStatus.state === 'connected') && useFlowAutopilot,
        flowProjectUrl: flowProjectUrlOverride.trim() || undefined,
      });
      if (res.provider) {
        setFlowProviderTelemetry({ provider: res.provider, fallbackReason: res.fallbackReason });
      }
      const nextCand = res.candidate;
      setFrontCandidates((prev) => {
        const exists = prev.some((c) => c.index === takeIndex);
        if (!exists) return [...prev, nextCand].sort((a, b) => a.index - b.index);
        return prev.map((c) => (c.index === takeIndex ? nextCand : c));
      });
      if (wasSelected) {
        setSelectedHero({
          imageUrl: nextCand.imageUrl,
          s3Key: nextCand.s3Key || undefined,
          seed: nextCand.seed,
        });
        setCharForm((prev) => ({ ...prev, frontReferenceUrl: nextCand.imageUrl }));
        setTurnaroundTelemetry({
          seedUsed: nextCand.seed,
          providerUsed: nextCand.providerUsed,
          modelUsed: nextCand.modelUsed,
        });
      }
      addToast(`Take ${takeIndex + 1} regenerated (#${nextCand.seed})`, 'success');
    } catch (err: any) {
      const msg = err?.message || `Failed to regenerate Take ${takeIndex + 1}`;
      setModalError(msg);
      addToast(msg, 'error');
    } finally {
      setRetryingTakeIndex(null);
    }
  };

  const handleGenerateFromHero = async (targetAngles?: ('SIDE_90' | 'BACK')[], jitterOverride?: number) => {
    if (!project?.id) return;
    const heroUrl = selectedHero?.imageUrl || charForm.frontReferenceUrl.trim();
    if (!heroUrl) {
      setModalError('Select a Hero Front option or upload/enter a Front Ref URL first.');
      return;
    }
    abortPendingCastingRequests();
    const controller = new AbortController();
    castingAbortRef.current = controller;
    setModalError('');
    setTurnaroundAngleErrors((prev) => ({
      side: targetAngles?.includes('SIDE_90') || !targetAngles ? false : prev.side,
      back: targetAngles?.includes('BACK') || !targetAngles ? false : prev.back,
    }));
    setIsGeneratingTurnaround(true);
    setTurnaroundProgress(
      targetAngles?.length === 1
        ? `Re-rolling ${targetAngles[0] === 'SIDE_90' ? 'Side 90°' : 'Back 180°'}...`
        : 'Extracting Vision Anchor -> Side 90° + Back 180°...',
    );
    try {
      const res = await api.generateTurnaroundFromHero(
        project.id,
        {
          characterId: editingCharId || undefined,
          name: charForm.name.trim() || 'Character',
          dramaticRole: charForm.role.trim() || 'Protagonist',
          visualStyle: charForm.medium || charForm.visualStyle,
          origin: getEffectiveOrigin(),
          ageGroup: charForm.ageGroup,
          gender: charForm.gender,
          promptConsistencyTags: charForm.promptTags.trim() || `${charForm.name.trim()}, ${charForm.role.trim()}`,
          heroImageUrl: heroUrl,
          heroS3Key: selectedHero?.s3Key,
          heroSeed: selectedHero?.seed || turnaroundTelemetry?.seedUsed,
          targetAngles,
          seedJitter: jitterOverride,
          modelId: imageModelOverride.trim() || undefined,
          useFlowAutopilot: (flowStatus.connected || flowStatus.state === 'connected') && useFlowAutopilot,
          useFlow: (flowStatus.connected || flowStatus.state === 'connected') && useFlowAutopilot,
          flowProjectUrl: flowProjectUrlOverride.trim() || undefined,
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (res.provider) {
        setFlowProviderTelemetry({ provider: res.provider, fallbackReason: res.fallbackReason });
      }
      const lockedFront = res.frontUrl || heroUrl;
      const requestedSide = !targetAngles || targetAngles.includes('SIDE_90');
      const requestedBack = !targetAngles || targetAngles.includes('BACK');
      const distinctSide =
        res.sideUrl && res.sideUrl !== lockedFront && res.sideUrl !== heroUrl ? res.sideUrl : undefined;
      const effectiveSide = requestedSide ? distinctSide || charForm.sideReferenceUrl : charForm.sideReferenceUrl;
      const distinctBack =
        res.backUrl &&
          res.backUrl !== lockedFront &&
          res.backUrl !== heroUrl &&
          res.backUrl !== effectiveSide
          ? res.backUrl
          : undefined;
      const sideRejected = requestedSide && (!distinctSide || res.sideUrl === lockedFront);
      const backRejected = requestedBack && (!distinctBack || res.backUrl === lockedFront || res.backUrl === effectiveSide);

      setTurnaroundAngleErrors((prev) => ({
        side: requestedSide ? sideRejected : prev.side,
        back: requestedBack ? backRejected : prev.back,
      }));
      setCharForm((prev) => ({
        ...prev,
        frontReferenceUrl: prev.frontReferenceUrl || lockedFront,
        ...(requestedSide && distinctSide ? { sideReferenceUrl: distinctSide } : {}),
        ...(requestedBack && distinctBack ? { backReferenceUrl: distinctBack } : {}),
      }));
      setTurnaroundTelemetry({
        seedUsed: res.telemetry.seedUsed,
        providerUsed: res.telemetry.providerUsed,
        modelUsed: res.telemetry.modelUsed,
      });
      if (editingCharId) {
        await loadVaultData();
      }
      if (sideRejected || backRejected) {
        const missingLabels = [sideRejected ? 'Side 90°' : null, backRejected ? 'Back 180°' : null]
          .filter(Boolean)
          .join(' & ');
        const warnMsg = `${missingLabels} could not produce a distinct angle yet — click ↻ Regen on the affected card.`;
        setModalError(warnMsg);
        addToast(warnMsg, 'error');
      } else {
        addToast(
          `Hero turnaround updated (${res.telemetry.providerUsed} • Seed #${res.telemetry.seedUsed})`,
          'success',
        );
      }
      setTurnaroundProgress('Complete');
    } catch (err: any) {
      if (err?.name === 'AbortError' || controller.signal.aborted) return;
      const msg = err?.message || 'Hero turnaround generation failed';
      setModalError(msg);
      setTurnaroundProgress('');
      addToast(msg, 'error');
    } finally {
      if (!controller.signal.aborted) {
        setIsGeneratingTurnaround(false);
      }
    }
  };

  const handleGenerateTurnaround = async () => {
    if (!project?.id) return;
    if (!charForm.name.trim()) {
      setModalError('Enter a Character Name before generating a 3-angle turnaround.');
      return;
    }
    setModalError('');
    setIsGeneratingTurnaround(true);
    setTurnaroundProgress('1/3 Front -> 2/3 Side -> 3/3 Back...');
    try {
      if (editingCharId) {
        const res = await api.generateSavedCharacterTurnaround(project.id, editingCharId);
        setCharForm((prev) => ({
          ...prev,
          frontReferenceUrl: res.character.frontReferenceUrl || prev.frontReferenceUrl,
          sideReferenceUrl: res.character.sideReferenceUrl || prev.sideReferenceUrl,
          backReferenceUrl: res.character.backReferenceUrl || prev.backReferenceUrl,
        }));
        setTurnaroundTelemetry({
          seedUsed: res.telemetry.seedUsed,
          providerUsed: res.telemetry.providerUsed,
          modelUsed: res.telemetry.modelUsed,
        });
        await loadVaultData();
        addToast(`3-Angle Turnaround saved (${res.telemetry.providerUsed} • Seed #${res.telemetry.seedUsed})`, 'success');
      } else {
        const res = await api.generateCharacterTurnaroundPreview(project.id, {
          name: charForm.name.trim(),
          dramaticRole: charForm.role.trim() || 'Protagonist',
          visualStyle: charForm.visualStyle,
          promptConsistencyTags: charForm.promptTags.trim() || `${charForm.name.trim()}, ${charForm.role.trim()}`,
          modelId: imageModelOverride.trim() || undefined,
        });
        setCharForm((prev) => ({
          ...prev,
          frontReferenceUrl: res.frontUrl,
          sideReferenceUrl: res.sideUrl,
          backReferenceUrl: res.backUrl,
        }));
        setTurnaroundTelemetry({
          seedUsed: res.seedUsed,
          providerUsed: res.providerUsed,
          modelUsed: res.modelUsed,
        });
        addToast(`3-Angle Turnaround preview ready (${res.providerUsed} • Seed #${res.seedUsed})`, 'success');
      }
      setTurnaroundProgress('3/3 Complete');
    } catch (err: any) {
      const msg = err?.message || '3-Angle Turnaround generation failed';
      setModalError(msg);
      setTurnaroundProgress('');
      addToast(msg, 'error');
    } finally {
      setIsGeneratingTurnaround(false);
    }
  };

  const openCharacterBridge = async (
    targetType: 'CHARACTER_FRONT' | 'CHARACTER_SIDE' | 'CHARACTER_BACK',
    aspectRatio = '3:4',
  ) => {
    setModalError('');
    if (rejectRawUrlName(charForm.name)) return;
    let resolvedId = editingCharId;
    if (!resolvedId) {
      const draftName = charForm.name.trim() || 'Untitled Character';
      const draftRole = charForm.role.trim() || 'Lead Character';
      try {
        const created = await api.createCharacter({
          name: draftName,
          role: draftRole,
          promptTags: charForm.promptTags.trim() || `${draftName}, detailed cinematic portrait`,
          visualStyle: mapFoundryMediumToPrisma(charForm.medium),
          medium: charForm.medium,
          origin: getEffectiveOrigin(),
          ageGroup: charForm.ageGroup,
          gender: charForm.gender,
          frontReferenceUrl: charForm.frontReferenceUrl.trim() || undefined,
          sideReferenceUrl: charForm.sideReferenceUrl.trim() || undefined,
          backReferenceUrl: charForm.backReferenceUrl.trim() || undefined,
          loraToken: charForm.loraToken.trim() || undefined,
        });
        if (project?.id) {
          await api.linkCharacterToProject(project.id, created.id);
        }
        resolvedId = created.id;
        setEditingCharId(created.id);
        if (!charForm.name.trim()) {
          setCharForm((prev) => ({ ...prev, name: draftName }));
        }
        await loadVaultData();
        refreshProject();
      } catch (err: any) {
        const msg = err?.message || 'Failed to save draft character before arming Bridge';
        setModalError(msg);
        addToast(msg, 'error');
        return;
      }
    }
    const label = charForm.name.trim() || 'Untitled Character';
    setBridgeTarget({
      targetType,
      targetId: resolvedId,
      targetLabel: label,
      subject: label,
      roleOrScene: charForm.role,
      visualStyle: charForm.visualStyle,
      aspectRatio,
      consistencyTags: charForm.promptTags,
    });
  };

  const handleSaveCharacter = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError('');
    if (rejectRawUrlName(charForm.name)) return;
    if (!charForm.name.trim() || !charForm.role.trim()) {
      setModalError('Validation error: Character Name and Dramatic Role are both required.');
      return;
    }
    try {
      const payload = {
        name: charForm.name.trim(),
        role: charForm.role.trim(),
        promptTags: charForm.promptTags.trim() || `${charForm.name.trim()}, detailed cinematic portrait`,
        visualStyle: mapFoundryMediumToPrisma(charForm.medium),
        medium: charForm.medium,
        origin: getEffectiveOrigin(),
        ageGroup: charForm.ageGroup,
        gender: charForm.gender,
        frontReferenceUrl: charForm.frontReferenceUrl.trim() || undefined,
        sideReferenceUrl: charForm.sideReferenceUrl.trim() || undefined,
        backReferenceUrl: charForm.backReferenceUrl.trim() || undefined,
        loraToken: charForm.loraToken.trim() || undefined,
      };
      if (editingCharId) {
        const updated = await api.updateCharacter(editingCharId, payload);
        addToast(`Character "${updated.name}" updated.`, 'success');
      } else {
        const created = await api.createCharacter(payload);
        if (project?.id) {
          await api.linkCharacterToProject(project.id, created.id);
        }
        addToast(`Character "${created.name}" created and linked to project.`, 'success');
      }
      setIsCharModalOpen(false);
      await loadVaultData();
      refreshProject();
    } catch (err: any) {
      const msg = err?.message || 'Failed to save character';
      setModalError(msg);
      addToast(msg, 'error');
    }
  };

  // -------------------------------------------------------------
  // LOCATIONS CRUD
  // -------------------------------------------------------------
  const openNewLocModal = () => {
    setEditingLocId(null);
    setModalError('');
    setLocCandidates([]);
    setRetryingLocTakeIndex(null);
    setLocCandidateErrors({});
    setLocPreviewError(false);
    setLocCastingStep(0);
    setLocForm({
      name: '',
      atmosphere: '',
      promptTags: '',
      visualStyle: ProductionMedium.PHOTOREALISTIC_CINEMA,
      dayVariantUrl: '',
      nightVariantUrl: '',
      roomTone: 'Heavy Rain and Distant Neon Hum',
      reverbProfile: 'Wet Concrete Alleyway (medium decay)',
    });
    setIsLocModalOpen(true);
  };

  const openEditLocModal = (loc: Location) => {
    setEditingLocId(loc.id);
    setModalError('');
    setLocCandidates([]);
    setRetryingLocTakeIndex(null);
    setLocCandidateErrors({});
    setLocPreviewError(false);
    setLocCastingStep(0);
    setLocForm({
      name: loc.name || '',
      atmosphere: loc.atmosphere || '',
      promptTags: loc.promptTags || '',
      visualStyle: loc.visualStyle || ProductionMedium.PHOTOREALISTIC_CINEMA,
      dayVariantUrl: loc.dayVariantUrl || '',
      nightVariantUrl: loc.nightVariantUrl || '',
      roomTone: loc.acousticProfile?.roomTone || '',
      reverbProfile: loc.acousticProfile?.reverbProfile || '',
    });
    setIsLocModalOpen(true);
  };

  const openLocationBridge = async () => {
    setModalError('');
    if (rejectRawUrlName(locForm.name)) return;
    let resolvedId = editingLocId;
    if (!resolvedId) {
      const draftName = locForm.name.trim() || 'Untitled Location';
      const draftAtmosphere = locForm.atmosphere.trim() || 'Cinematic environment awaiting visual concept';
      try {
        const created = await api.createLocation({
          name: draftName,
          atmosphere: draftAtmosphere,
          promptTags: locForm.promptTags.trim() || `${draftName}, cinematic environment`,
          visualStyle: locForm.visualStyle,
          dayVariantUrl: locForm.dayVariantUrl.trim() || undefined,
          nightVariantUrl: locForm.nightVariantUrl.trim() || undefined,
          acousticProfile: {
            roomTone: locForm.roomTone,
            reverbProfile: locForm.reverbProfile,
            weatherTags: ['ambient'],
          },
        });
        if (project?.id) {
          await api.linkLocationToProject(project.id, created.id);
        }
        resolvedId = created.id;
        setEditingLocId(created.id);
        if (!locForm.name.trim()) {
          setLocForm((prev) => ({ ...prev, name: draftName }));
        }
        await loadVaultData();
        refreshProject();
      } catch (err: any) {
        const msg = err?.message || 'Failed to save draft location before arming Bridge';
        setModalError(msg);
        addToast(msg, 'error');
        return;
      }
    }
    const label = locForm.name.trim() || 'Untitled Location';
    setBridgeTarget({
      targetType: 'LOCATION',
      targetId: resolvedId,
      targetLabel: label,
      subject: label,
      roleOrScene: locForm.atmosphere,
      visualStyle: locForm.visualStyle,
      aspectRatio: project?.aspectRatio || '16:9',
      consistencyTags: locForm.promptTags,
    });
  };

  const handleSaveLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError('');
    if (rejectRawUrlName(locForm.name)) return;
    if (!locForm.name.trim() || !locForm.atmosphere.trim()) {
      setModalError('Validation error: Location Name and Atmosphere Description are required.');
      return;
    }
    try {
      const payload = {
        name: locForm.name.trim(),
        atmosphere: locForm.atmosphere.trim(),
        promptTags: locForm.promptTags.trim() || `${locForm.name.trim()}, cinematic environment`,
        visualStyle: locForm.visualStyle,
        dayVariantUrl: locForm.dayVariantUrl.trim() || undefined,
        nightVariantUrl: locForm.nightVariantUrl.trim() || undefined,
        acousticProfile: {
          roomTone: locForm.roomTone,
          reverbProfile: locForm.reverbProfile,
          weatherTags: ['ambient'],
        },
      };
      if (editingLocId) {
        const updated = await api.updateLocation(editingLocId, payload);
        addToast(`Location "${updated.name}" updated.`, 'success');
      } else {
        const created = await api.createLocation(payload);
        if (project?.id) {
          await api.linkLocationToProject(project.id, created.id);
        }
        addToast(`Location "${created.name}" created and linked.`, 'success');
      }
      setIsLocModalOpen(false);
      await loadVaultData();
      refreshProject();
    } catch (err: any) {
      const msg = err?.message || 'Failed to save location';
      setModalError(msg);
      addToast(msg, 'error');
    }
  };

  // -------------------------------------------------------------
  // PROPS CRUD
  // -------------------------------------------------------------
  const openNewPropModal = () => {
    setEditingPropId(null);
    setModalError('');
    setPropCandidates([]);
    setRetryingPropTakeIndex(null);
    setPropCandidateErrors({});
    setPropPreviewError(false);
    setPropCastingStep(0);
    setIsGeneratingPropArt(false);
    setPropForm({ name: '', description: '', promptTags: '', referenceUrl: '' });
    setIsPropModalOpen(true);
  };

  const openEditPropModal = (prop: Prop) => {
    setEditingPropId(prop.id);
    setModalError('');
    setPropCandidates([]);
    setRetryingPropTakeIndex(null);
    setPropCandidateErrors({});
    setPropPreviewError(false);
    setPropCastingStep(0);
    setIsGeneratingPropArt(false);
    setPropForm({
      name: prop.name || '',
      description: prop.description || '',
      promptTags: prop.promptTags || '',
      referenceUrl: prop.referenceUrl || '',
    });
    setIsPropModalOpen(true);
  };

  const handleCraftPropPrompt = async () => {
    if (!project?.id) return;
    if (!propForm.name.trim() && !propForm.description.trim()) {
      setModalError('Enter a Prop Name or Description before crafting a prompt.');
      return;
    }
    setModalError('');
    setIsCraftingPropPrompt(true);
    try {
      const res = await api.craftVisualAssetPrompt(project.id, {
        assetType: 'PROP',
        name: propForm.name.trim() || 'Cinematic Prop',
        description: propForm.description.trim() || 'Detailed hero prop with intricate craftsmanship',
        visualStyle: project?.productionMedium,
      });
      if (res.craftedPrompt) {
        setPropForm((prev) => ({ ...prev, promptTags: res.craftedPrompt }));
      }
      addToast(`Prop prompt crafted (${res.source || 'FOUNDRY'})`, 'success');
    } catch (err: any) {
      const msg = err?.message || 'Failed to craft prop prompt';
      setModalError(msg);
      addToast(msg, 'error');
    } finally {
      setIsCraftingPropPrompt(false);
    }
  };

  const handleGeneratePropConceptArt = async () => {
    if (!project?.id) return;
    if (!propForm.name.trim() && !propForm.description.trim()) {
      setModalError('Enter a Prop Name or Description before generating AI prop art.');
      return;
    }
    const isFlowActive = (flowStatus.connected || flowStatus.state === 'connected') && useFlowAutopilot;
    setModalError('');
    setPropCandidateErrors({});
    setPropPreviewError(false);
    setPropCastingStep(0);
    setIsGeneratingPropArt(true);
    const stepTimer1 = window.setTimeout(() => setPropCastingStep(1), 2200);
    const stepTimer2 = window.setTimeout(() => setPropCastingStep(2), 4800);
    addToast(
      isFlowActive
        ? 'Generating 3 16:9 prop concept options in Google Flow...'
        : 'Generating 3 16:9 prop concept options via AI Engine...',
      'info',
    );
    try {
      const res = await api.generatePropConceptCandidates(project.id, {
        name: propForm.name.trim() || undefined,
        description: propForm.description.trim() || undefined,
        promptTags: propForm.promptTags.trim() || undefined,
        visualStyle: project?.productionMedium,
        aspectRatio: '16:9',
        useFlowAutopilot: isFlowActive,
        useFlow: isFlowActive,
        flowProjectUrl: flowProjectUrlOverride.trim() || undefined,
        modelId: imageModelOverride.trim() || undefined,
      });
      if (res.provider) {
        setFlowProviderTelemetry({ provider: res.provider, fallbackReason: res.fallbackReason });
      }
      const nextCandidates = res.candidates || [];
      setPropCandidates(nextCandidates);
      setPropForm((prev) => ({
        ...prev,
        ...(res.craftedPrompt && isGenericPromptTags(prev.promptTags, prev.name)
          ? { promptTags: res.craftedPrompt }
          : {}),
        ...(nextCandidates[0]?.imageUrl
          ? { referenceUrl: prev.referenceUrl.trim() ? prev.referenceUrl : nextCandidates[0].imageUrl }
          : {}),
      }));
      addToast('3 Prop concept options ready! Click one to lock it.', 'success');
    } catch (err: any) {
      const msg = err?.message || 'Prop concept art generation failed';
      setModalError(msg);
      addToast(msg, 'error');
    } finally {
      window.clearTimeout(stepTimer1);
      window.clearTimeout(stepTimer2);
      setIsGeneratingPropArt(false);
    }
  };

  const handleRetrySinglePropCandidate = async (takeIndex: 0 | 1 | 2) => {
    if (!project?.id) return;
    if (!propForm.name.trim() && !propForm.description.trim()) return;
    const isFlowActive = (flowStatus.connected || flowStatus.state === 'connected') && useFlowAutopilot;
    setModalError('');
    setRetryingPropTakeIndex(takeIndex);
    setPropCandidateErrors((prev) => ({ ...prev, [takeIndex]: false }));
    try {
      const previousUrl = propCandidates.find((c) => c.index === takeIndex)?.imageUrl;
      const wasSelected = Boolean(previousUrl && propForm.referenceUrl === previousUrl);
      const res = await api.regenerateSinglePropConceptCandidate(project.id, {
        takeIndex,
        name: propForm.name.trim() || undefined,
        description: propForm.description.trim() || undefined,
        promptTags: propForm.promptTags.trim() || undefined,
        visualStyle: project?.productionMedium,
        aspectRatio: '16:9',
        modelId: imageModelOverride.trim() || undefined,
        seedJitter: Date.now() % 100000,
        useFlowAutopilot: isFlowActive,
        useFlow: isFlowActive,
        flowProjectUrl: flowProjectUrlOverride.trim() || undefined,
      });
      if (res.provider) {
        setFlowProviderTelemetry({ provider: res.provider, fallbackReason: res.fallbackReason });
      }
      const nextCand = res.candidate;
      setPropCandidates((prev) => {
        const exists = prev.some((c) => c.index === takeIndex);
        if (!exists) return [...prev, nextCand].sort((a, b) => a.index - b.index);
        return prev.map((c) => (c.index === takeIndex ? nextCand : c));
      });
      if (wasSelected || (res.craftedPrompt && isGenericPromptTags(propForm.promptTags, propForm.name))) {
        if (wasSelected) setPropPreviewError(false);
        setPropForm((prev) => ({
          ...prev,
          ...(res.craftedPrompt && isGenericPromptTags(prev.promptTags, prev.name)
            ? { promptTags: res.craftedPrompt }
            : {}),
          ...(wasSelected ? { referenceUrl: nextCand.imageUrl } : {}),
        }));
      }
      addToast(`Prop Take ${takeIndex + 1} regenerated (#${nextCand.seed})`, 'success');
    } catch (err: any) {
      const msg = err?.message || `Failed to regenerate Prop Take ${takeIndex + 1}`;
      setModalError(msg);
      addToast(msg, 'error');
    } finally {
      setRetryingPropTakeIndex(null);
    }
  };

  const openPropBridge = async () => {
    setModalError('');
    if (rejectRawUrlName(propForm.name)) return;
    let resolvedId = editingPropId;
    if (!resolvedId) {
      const draftName = propForm.name.trim() || 'Untitled Prop';
      const draftDescription = propForm.description.trim() || 'Hero cinematic prop awaiting visual reference';
      try {
        const created = await api.createProp({
          name: draftName,
          description: draftDescription,
          promptTags: propForm.promptTags.trim() || `${draftName}, detailed cinematic prop`,
          referenceUrl: propForm.referenceUrl.trim() || undefined,
        });
        if (project?.id) {
          await api.linkPropToProject(project.id, created.id);
        }
        resolvedId = created.id;
        setEditingPropId(created.id);
        if (!propForm.name.trim()) {
          setPropForm((prev) => ({ ...prev, name: draftName }));
        }
        await loadVaultData();
        refreshProject();
      } catch (err: any) {
        const msg = err?.message || 'Failed to save draft prop before arming Bridge';
        setModalError(msg);
        addToast(msg, 'error');
        return;
      }
    }
    const label = propForm.name.trim() || 'Untitled Prop';
    setBridgeTarget({
      targetType: 'PROP',
      targetId: resolvedId,
      targetLabel: label,
      subject: label,
      roleOrScene: propForm.description,
      aspectRatio: '16:9',
      consistencyTags: propForm.promptTags,
    });
  };

  const handleSaveProp = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError('');
    if (!propForm.name.trim() || !propForm.description.trim()) {
      setModalError('Validation error: Prop Name and Description are required.');
      return;
    }
    try {
      const payload = {
        name: propForm.name.trim(),
        description: propForm.description.trim(),
        promptTags: propForm.promptTags.trim() || `${propForm.name.trim()}, detailed cinematic prop`,
        referenceUrl: propForm.referenceUrl.trim() || undefined,
      };
      if (editingPropId) {
        const updated = await api.updateProp(editingPropId, payload);
        addToast(`Prop "${updated.name}" updated.`, 'success');
      } else {
        const created = await api.createProp(payload);
        if (project?.id) {
          await api.linkPropToProject(project.id, created.id);
        }
        addToast(`Prop "${created.name}" created and linked.`, 'success');
      }
      setIsPropModalOpen(false);
      await loadVaultData();
      refreshProject();
    } catch (err: any) {
      const msg = err?.message || 'Failed to save prop';
      setModalError(msg);
      addToast(msg, 'error');
    }
  };

  // -------------------------------------------------------------
  // VOICES CRUD
  // -------------------------------------------------------------
  const openNewVoiceModal = () => {
    setEditingVoiceId(null);
    setModalError('');
    setVoiceForm({
      name: '',
      category: VoiceCategory.HUMAN,
      ageGroup: VoiceAgeGroup.YOUNG_ADULT,
      dialect: 'en-US',
      vocalStyle: VocalStyle.NATURALISTIC_REALISM,
      vocalTraits: 'Raspy, cinematic, quiet confidence',
      sampleAudioUrl: '',
    });
    setIsVoiceModalOpen(true);
  };

  const openEditVoiceModal = (v: VoiceProfile) => {
    setEditingVoiceId(v.id);
    setModalError('');
    setVoiceForm({
      name: v.name || '',
      category: v.category,
      ageGroup: v.ageGroup,
      dialect: v.dialect || 'en-US',
      vocalStyle: v.vocalStyle || VocalStyle.NATURALISTIC_REALISM,
      vocalTraits: v.cleanVocalTraits ?? v.vocalTraits ?? '',
      sampleAudioUrl: (v.providerVoiceMappings as any)?.sampleAudioUrl || '',
    });
    setIsVoiceModalOpen(true);
  };

  const handleSaveVoice = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError('');
    if (!voiceForm.name.trim()) {
      setModalError('Validation error: Voice Character Name is required.');
      return;
    }
    try {
      const payload: Partial<VoiceProfile> = {
        name: voiceForm.name.trim(),
        category: voiceForm.category,
        ageGroup: voiceForm.ageGroup,
        language: 'en-US',
        dialect: voiceForm.dialect,
        vocalStyle: voiceForm.vocalStyle,
        vocalTraits: voiceForm.vocalTraits,
        providerVoiceMappings: voiceForm.sampleAudioUrl
          ? { sampleAudioUrl: voiceForm.sampleAudioUrl }
          : undefined,
      };
      if (editingVoiceId) {
        await api.updateVoiceProfile(editingVoiceId, payload);
        addToast(`Voice Profile "${voiceForm.name}" updated.`, 'success');
      } else {
        await api.createVoiceProfile(payload);
        addToast(`Voice Profile "${voiceForm.name}" created in casting library.`, 'success');
      }
      setIsVoiceModalOpen(false);
      await loadVaultData();
    } catch (err: any) {
      const msg = err?.message || 'Failed to save voice profile';
      setModalError(msg);
      addToast(msg, 'error');
    }
  };

  const renderModalError = () =>
    modalError ? (
      <div
        data-testid="vault-modal-error"
        className="p-3 rounded-xl bg-rose-950/70 border border-rose-500/50 text-rose-200 text-xs flex items-start gap-2 whitespace-pre-wrap break-words max-h-48 overflow-y-auto"
      >
        <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
        <span className="min-w-0 flex-1 break-words">{modalError}</span>
      </div>
    ) : null;

  return (
    <div className="flex-1 flex flex-col bg-[#07090f] overflow-hidden">
      {/* Top Bar Tabs */}
      <div className="px-8 py-4 border-b border-slate-800 flex items-center justify-between bg-slate-950/40">
        <div className="flex items-center gap-2">
          <button
            data-testid="vault-tab-characters"
            onClick={() => setActiveTab('characters')}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all ${activeTab === 'characters'
              ? 'bg-cyan-500/20 text-cyan-400 border border-cyan-500/40'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
              }`}
          >
            <Users className="w-4 h-4" />
            Characters & Turnarounds
          </button>
          <button
            data-testid="vault-tab-locations"
            onClick={() => setActiveTab('locations')}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all ${activeTab === 'locations'
              ? 'bg-cyan-500/20 text-cyan-400 border border-cyan-500/40'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
              }`}
          >
            <MapPin className="w-4 h-4" />
            Locations & Acoustic Profiles
          </button>
          <button
            data-testid="vault-tab-props"
            onClick={() => setActiveTab('props')}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all ${activeTab === 'props'
              ? 'bg-cyan-500/20 text-cyan-400 border border-cyan-500/40'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
              }`}
          >
            <Package className="w-4 h-4" />
            Props Vault
          </button>
          <button
            data-testid="vault-tab-voices"
            onClick={() => setActiveTab('voices')}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all ${activeTab === 'voices'
              ? 'bg-cyan-500/20 text-cyan-400 border border-cyan-500/40'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
              }`}
          >
            <Mic className="w-4 h-4" />
            Voice & Creature Casting
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeTab === 'characters' && (
            <>
              <div className="inline-flex items-center gap-1.5 bg-slate-900 border border-slate-800 rounded-xl px-2 py-1">
                <select
                  data-testid="sync-cast-medium-select"
                  value={syncCastMediumValue}
                  onChange={(e) => setSyncCastMediumValue(e.target.value)}
                  className="bg-transparent text-[11px] font-mono text-slate-300 focus:outline-none"
                >
                  {FOUNDRY_MEDIUM_OPTIONS.map((opt) => (
                    <option key={opt.key} value={opt.key} className="bg-slate-900">
                      {opt.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  data-testid="sync-cast-medium-btn"
                  disabled={isSyncingCastMedium || characters.length === 0}
                  onClick={handleSyncCastMedium}
                  className="px-2.5 py-1 bg-violet-600/30 hover:bg-violet-600/50 border border-violet-500/40 text-violet-200 text-[11px] font-semibold rounded-lg disabled:opacity-40 cursor-pointer"
                >
                  {isSyncingCastMedium ? 'Syncing...' : 'Sync Medium Across Cast'}
                </button>
              </div>
              <button
                data-testid="new-character-btn"
                onClick={openNewCharModal}
                className="inline-flex items-center gap-2 px-4 py-2 bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold rounded-xl transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> New Character
              </button>
            </>
          )}
          {activeTab === 'locations' && (
            <button
              data-testid="new-location-btn"
              onClick={openNewLocModal}
              className="inline-flex items-center gap-2 px-4 py-2 bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold rounded-xl transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> New Location
            </button>
          )}
          {activeTab === 'props' && (
            <button
              data-testid="new-prop-btn"
              onClick={openNewPropModal}
              className="inline-flex items-center gap-2 px-4 py-2 bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold rounded-xl transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> New Prop
            </button>
          )}
          {activeTab === 'voices' && (
            <button
              data-testid="new-voice-btn"
              onClick={openNewVoiceModal}
              className="inline-flex items-center gap-2 px-4 py-2 bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold rounded-xl transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Cast New Voice
            </button>
          )}
        </div>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto p-8 space-y-4">
        {pageError && (
          <div
            data-testid="vault-error-banner"
            className="p-3.5 rounded-xl bg-rose-950/70 border border-rose-500/50 text-rose-200 text-xs flex items-start gap-2 whitespace-pre-wrap break-words max-h-48 overflow-y-auto"
          >
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span className="min-w-0 flex-1 break-words">{pageError}</span>
          </div>
        )}

        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-24 text-slate-500 text-xs gap-3">
            <Loader2 className="w-8 h-8 animate-spin text-cyan-500" />
            Querying production bible vault...
          </div>
        ) : activeTab === 'characters' ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {characters.length === 0 ? (
              <div className="col-span-full py-20 text-center text-slate-500 text-xs">
                No characters in Vault. Create one to lock facial consistency and 3-angle turnarounds!
              </div>
            ) : (
              characters.map((char) => (
                <div
                  key={char.id}
                  data-testid={`character-card-${char.id}`}
                  className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-sm font-bold text-slate-100">{char.name}</span>
                      <span className="text-[11px] font-mono text-cyan-400 bg-slate-800 px-2 py-0.5 rounded">
                        {char.role}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-slate-400 mb-2">
                      <span>
                        Medium: {char.medium || char.visualIdentity?.medium || mapPrismaMediumToFoundry(char.visualStyle)}
                        {(char.origin || char.visualIdentity?.origin) ? ` • ${char.origin || char.visualIdentity?.origin}` : ''}
                      </span>
                      {(() => {
                        const readiness = computeContinuityReadiness(char, voices);
                        return (
                          <span
                            data-testid={`char-readiness-badge-${char.id}`}
                            className={`px-2 py-0.5 rounded border font-bold ${readiness >= 80
                              ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-300'
                              : readiness >= 40
                                ? 'bg-amber-950/70 border-amber-500/40 text-amber-300'
                                : 'bg-slate-800 border-slate-700 text-slate-400'
                              }`}
                          >
                            Readiness {readiness}%
                          </span>
                        );
                      })()}
                    </div>
                    {(() => {
                      const readiness = computeContinuityReadiness(char, voices);
                      return (
                        <div className="w-full h-1.5 bg-slate-950 rounded-full overflow-hidden border border-slate-800 mb-2">
                          <div
                            className={`h-full transition-all ${readiness >= 80
                              ? 'bg-emerald-400'
                              : readiness >= 40
                                ? 'bg-amber-400'
                                : 'bg-slate-600'
                              }`}
                            style={{ width: `${readiness}%` }}
                          />
                        </div>
                      );
                    })()}

                    {/* 3-Angle Turnaround Previews (Null-Safe) */}
                    <div className="grid grid-cols-3 gap-2 my-3">
                      {(
                        [
                          { label: 'Front View', url: char.frontReferenceUrl },
                          { label: 'Profile 90°', url: char.sideReferenceUrl },
                          { label: 'Back View', url: char.backReferenceUrl },
                        ] as const
                      ).map((slot) => {
                        const cleanUrl = slot.url?.trim() || '';
                        const isValid = cleanUrl.length > 0 && !brokenImageUrls[cleanUrl];
                        return (
                          <div
                            key={slot.label}
                            className="aspect-square bg-slate-950 rounded-lg overflow-hidden border border-slate-800 flex flex-col items-center justify-center text-[10px] text-slate-500 p-1 text-center"
                          >
                            {isValid ? (
                              <img
                                src={cleanUrl}
                                alt={`${char.name} ${slot.label}`}
                                onError={() =>
                                  setBrokenImageUrls((prev) => ({ ...prev, [cleanUrl]: true }))
                                }
                                className="w-full h-full object-cover rounded"
                              />
                            ) : (
                              <>
                                <span className="font-semibold text-slate-400">{slot.label}</span>
                                <span className="text-[9px] text-slate-600 mt-0.5">Not Set — Click Bridge</span>
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <p className="text-xs text-slate-400 font-mono bg-slate-950/60 p-2.5 rounded-lg border border-slate-800/80 line-clamp-2">
                      {char.promptTags}
                    </p>
                  </div>

                  <div className="mt-4 pt-3 border-t border-slate-800 flex items-center justify-between text-xs text-slate-500">
                    <span className="font-mono text-[11px]">LoRA: {char.loraToken || 'None'}</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        data-testid="edit-character-btn"
                        onClick={() => openEditCharModal(char)}
                        title="Edit character"
                        className="text-slate-400 hover:text-cyan-400 p-1"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        data-testid="delete-character-btn"
                        onClick={async () => {
                          try {
                            await api.deleteCharacter(char.id);
                            addToast(`Deleted character "${char.name}"`, 'success');
                            await loadVaultData();
                          } catch (err: any) {
                            setPageError(err?.message || 'Failed to delete character');
                          }
                        }}
                        title="Delete character"
                        className="text-slate-400 hover:text-rose-400 p-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        ) : activeTab === 'locations' ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {locations.length === 0 ? (
              <div className="col-span-full py-20 text-center text-slate-500 text-xs">
                No locations created yet.
              </div>
            ) : (
              locations.map((loc) => (
                <div
                  key={loc.id}
                  data-testid={`location-card-${loc.id}`}
                  className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3 flex flex-col justify-between"
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-bold text-slate-100">{loc.name}</span>
                      <MapPin className="w-4 h-4 text-cyan-400" />
                    </div>
                    {(loc.dayVariantUrl || loc.nightVariantUrl) && (
                      <div className="aspect-video bg-slate-950 rounded-xl overflow-hidden border border-slate-800">
                        <img
                          src={loc.dayVariantUrl || loc.nightVariantUrl || ''}
                          alt={loc.name}
                          className="w-full h-full object-cover"
                        />
                      </div>
                    )}
                    <p className="text-xs text-slate-300 leading-relaxed">{loc.atmosphere}</p>
                    {loc.acousticProfile && (
                      <div className="p-3 bg-slate-950/70 border border-slate-800 rounded-xl text-xs space-y-1">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-cyan-400">
                          Acoustic Room Tone
                        </div>
                        <p className="text-slate-300 text-[11px]">{loc.acousticProfile.roomTone}</p>
                        <p className="text-slate-500 text-[10px]">{loc.acousticProfile.reverbProfile}</p>
                      </div>
                    )}
                  </div>
                  <div className="pt-3 border-t border-slate-800 flex items-center justify-between text-xs text-slate-500">
                    <span className="text-[10px] font-mono">{loc.visualStyle || ProductionMedium.PHOTOREALISTIC_CINEMA}</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        data-testid="edit-location-btn"
                        onClick={() => openEditLocModal(loc)}
                        title="Edit location"
                        className="text-slate-400 hover:text-cyan-400 p-1"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        data-testid="delete-location-btn"
                        onClick={async () => {
                          try {
                            await api.deleteLocation(loc.id);
                            addToast(`Deleted location "${loc.name}"`, 'success');
                            await loadVaultData();
                          } catch (err: any) {
                            setPageError(err?.message || 'Failed to delete location');
                          }
                        }}
                        title="Delete location"
                        className="text-slate-400 hover:text-rose-400 p-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        ) : activeTab === 'voices' ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {voices.length === 0 ? (
              <div className="col-span-full py-20 text-center text-slate-500 text-xs">
                No voice profiles in Casting Library.
              </div>
            ) : (
              voices.map((v) => {
                const sampleUrl = (v.providerVoiceMappings as any)?.sampleAudioUrl;
                return (
                  <div
                    key={v.id}
                    data-testid={`voice-card-${v.id}`}
                    className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3 flex flex-col justify-between"
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-bold text-slate-100">{v.name}</span>
                        <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded bg-violet-950/60 border border-violet-500/30 text-violet-400">
                          {v.category}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-xs text-slate-400 font-mono">
                        <span>{v.dialect || 'en-US'}</span>
                        <span>•</span>
                        <span>{v.ageGroup}</span>
                      </div>
                      <p className="text-xs text-slate-300 italic">{v.vocalTraits || 'Naturalistic delivery'}</p>
                      {sampleUrl && (
                        <audio controls src={sampleUrl} className="w-full h-8" />
                      )}
                    </div>
                    <div className="pt-3 border-t border-slate-800 flex items-center justify-between text-xs text-slate-500">
                      <button
                        type="button"
                        onClick={() => {
                          if (sampleUrl) {
                            new Audio(sampleUrl).play().catch(() => { });
                          } else if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
                            const utter = new SpeechSynthesisUtterance(`${v.name}. ${v.vocalTraits || 'Voice casting test.'}`);
                            window.speechSynthesis.speak(utter);
                          }
                        }}
                        className="inline-flex items-center gap-1 text-[11px] text-cyan-400 hover:text-cyan-300"
                      >
                        <Volume2 className="w-3.5 h-3.5" /> Test Voice
                      </button>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          data-testid={`voice-card-bridge-btn-${v.id}`}
                          onClick={() =>
                            setBridgeTarget({
                              targetType: 'VOICE_PROFILE',
                              targetId: v.id,
                              targetLabel: v.name,
                              subject: v.name,
                              consistencyTags: v.vocalTraits || '',
                              voiceCategory: v.category,
                              voiceAgeGroup: v.ageGroup,
                            })
                          }
                          title="Open External Voice Studio Bridge"
                          className="inline-flex items-center gap-1 px-2 py-0.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-cyan-300 rounded text-[10px] font-semibold"
                        >
                          <ExternalLink className="w-2.5 h-2.5" /> Bridge
                        </button>
                        <button
                          data-testid="edit-voice-btn"
                          onClick={() => openEditVoiceModal(v)}
                          title="Edit voice"
                          className="text-slate-400 hover:text-cyan-400 p-1"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          data-testid="delete-voice-btn"
                          onClick={async () => {
                            try {
                              await api.deleteVoiceProfile(v.id);
                              addToast(`Deleted voice "${v.name}"`, 'success');
                              await loadVaultData();
                            } catch (err: any) {
                              setPageError(err?.message || 'Failed to delete voice');
                            }
                          }}
                          title="Delete voice"
                          className="text-slate-400 hover:text-rose-400 p-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {propsList.length === 0 ? (
              <div className="col-span-full py-20 text-center text-slate-500 text-xs">
                Props Vault: Add hero props, vehicles, and weapon assets.
              </div>
            ) : (
              propsList.map((prop) => (
                <div
                  key={prop.id}
                  data-testid={`prop-card-${prop.id}`}
                  className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3 flex flex-col justify-between"
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-bold text-slate-100">{prop.name}</span>
                      <Package className="w-4 h-4 text-amber-400" />
                    </div>
                    {prop.referenceUrl && (
                      <div className="aspect-video bg-slate-950 rounded-xl overflow-hidden border border-slate-800">
                        <img src={prop.referenceUrl} alt={prop.name} className="w-full h-full object-cover" />
                      </div>
                    )}
                    <p className="text-xs text-slate-300">{prop.description}</p>
                    <p className="text-xs text-slate-400 font-mono bg-slate-950/60 p-2 rounded-lg border border-slate-800">
                      {prop.promptTags}
                    </p>
                  </div>
                  <div className="pt-3 border-t border-slate-800 flex items-center justify-end gap-1.5">
                    <button
                      data-testid="edit-prop-btn"
                      onClick={() => openEditPropModal(prop)}
                      title="Edit prop"
                      className="text-slate-400 hover:text-cyan-400 p-1"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      data-testid="delete-prop-btn"
                      onClick={async () => {
                        try {
                          await api.deleteProp(prop.id);
                          addToast(`Deleted prop "${prop.name}"`, 'success');
                          await loadVaultData();
                        } catch (err: any) {
                          setPageError(err?.message || 'Failed to delete prop');
                        }
                      }}
                      title="Delete prop"
                      className="text-slate-400 hover:text-rose-400 p-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* Character Modal (Create / Edit) */}
      {isCharModalOpen && typeof document !== 'undefined' &&
        createPortal(
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-4xl w-full p-6 space-y-4 max-h-[92vh] overflow-y-auto">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <h3 className="text-sm font-semibold text-slate-100">
                  {editingCharId ? 'Edit Character in Production Bible' : 'Cast Character in Production Bible'}
                </h3>
                <button
                  type="button"
                  data-testid="char-modal-close-btn"
                  onClick={closeCharModal}
                  className="text-slate-400 hover:text-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {renderModalError()}
              <form noValidate onSubmit={handleSaveCharacter} className="space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-300 mb-1">Character Name *</label>
                    <input
                      data-testid="char-name-input"
                      type="text"
                      value={charForm.name}
                      onPaste={(e) => {
                        const pasted = e.clipboardData.getData('text');
                        if (isRawUrlString(pasted)) {
                          e.preventDefault();
                          rejectRawUrlName(pasted);
                        }
                      }}
                      onChange={(e) => {
                        if (isRawUrlString(e.target.value)) {
                          rejectRawUrlName(e.target.value);
                          return;
                        }
                        setCharForm({ ...charForm, name: e.target.value });
                      }}
                      placeholder="e.g. Elena Vance"
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-300 mb-1">Dramatic Role *</label>
                    <input
                      data-testid="char-role-input"
                      type="text"
                      value={charForm.role}
                      onChange={(e) => setCharForm({ ...charForm, role: e.target.value })}
                      placeholder="e.g. Lead Protagonist"
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100"
                    />
                  </div>
                </div>

                {/* Structured Foundry V7 Casting Controls Grid */}
                <div className="p-3 bg-slate-950/70 border border-slate-800 rounded-xl space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-cyan-300">
                      Structured Casting Identity & Medium
                    </span>
                    <span
                      data-testid="foundry-compiler-preview-chip"
                      className="px-2 py-0.5 rounded bg-slate-900 border border-cyan-500/30 text-[10px] font-mono text-cyan-300"
                    >
                      {FOUNDRY_MEDIUM_OPTIONS.find((m) => m.key === charForm.medium)?.modelHint || 'realism'} • {getEffectiveOrigin()} • {charForm.ageGroup} {charForm.gender}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
                    <div>
                      <label className="block text-slate-300 mb-1 text-[11px]">Visual Medium</label>
                      <select
                        data-testid="char-medium-select"
                        value={charForm.medium}
                        onChange={(e) => {
                          const nextMedium = e.target.value;
                          const patch = {
                            medium: nextMedium,
                            visualStyle: mapFoundryMediumToPrisma(nextMedium),
                          };
                          setCharForm((prev) => ({ ...prev, ...patch }));
                          void handleCraftPrompt(patch, true);
                        }}
                        className="w-full px-2.5 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100"
                      >
                        {FOUNDRY_MEDIUM_OPTIONS.map((opt) => (
                          <option key={opt.key} value={opt.key}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-slate-300 mb-1 text-[11px]">Cultural Origin</label>
                      <select
                        data-testid="char-origin-select"
                        value={charForm.origin}
                        onChange={(e) => {
                          const nextOrigin = e.target.value;
                          const patch = { origin: nextOrigin };
                          setCharForm((prev) => ({ ...prev, ...patch }));
                          if (nextOrigin !== '__CUSTOM__' || charForm.customOrigin.trim()) {
                            void handleCraftPrompt(patch, true);
                          }
                        }}
                        className="w-full px-2.5 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100"
                      >
                        {ORIGIN_PRESETS.map((o) => (
                          <option key={o} value={o}>
                            {o}
                          </option>
                        ))}
                        <option value="__CUSTOM__">Custom Origin...</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-slate-300 mb-1 text-[11px]">Age Group</label>
                      <select
                        data-testid="char-age-select"
                        value={charForm.ageGroup}
                        onChange={(e) => {
                          const patch = { ageGroup: e.target.value };
                          setCharForm((prev) => ({ ...prev, ...patch }));
                          void handleCraftPrompt(patch, true);
                        }}
                        className="w-full px-2.5 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100"
                      >
                        {AGE_GROUP_OPTIONS.map((age) => (
                          <option key={age} value={age}>
                            {age}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-slate-300 mb-1 text-[11px]">Gender</label>
                      <select
                        data-testid="char-gender-select"
                        value={charForm.gender}
                        onChange={(e) => {
                          const patch = { gender: e.target.value };
                          setCharForm((prev) => ({ ...prev, ...patch }));
                          void handleCraftPrompt(patch, true);
                        }}
                        className="w-full px-2.5 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100"
                      >
                        {GENDER_OPTIONS.map((g) => (
                          <option key={g} value={g}>
                            {g}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  {charForm.origin === '__CUSTOM__' && (
                    <div>
                      <input
                        type="text"
                        data-testid="char-custom-origin-input"
                        value={charForm.customOrigin}
                        onChange={(e) => setCharForm({ ...charForm, customOrigin: e.target.value })}
                        onBlur={() => {
                          if (charForm.customOrigin.trim()) {
                            void handleCraftPrompt(undefined, true);
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            if (charForm.customOrigin.trim()) {
                              void handleCraftPrompt(undefined, true);
                            }
                          }
                        }}
                        placeholder="Enter custom cultural origin (e.g. Nubian, Andean, Mediterranean)..."
                        className="w-full px-3 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 text-xs"
                      />
                    </div>
                  )}
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-slate-300">Prompt Consistency Tags</label>
                    <button
                      type="button"
                      data-testid="auto-craft-prompt-btn"
                      disabled={isCraftingPrompt}
                      onClick={() => void handleCraftPrompt()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-cyan-500/20 hover:bg-cyan-500/35 border border-cyan-500/40 text-cyan-200 rounded-lg text-[10px] font-semibold disabled:opacity-40"
                    >
                      {isCraftingPrompt ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                      {isCraftingPrompt ? 'Crafting...' : '✨ Auto-Craft Casting Prompt'}
                    </button>
                  </div>
                  <textarea
                    data-testid="char-tags-input"
                    rows={2}
                    value={charForm.promptTags}
                    onChange={(e) => setCharForm({ ...charForm, promptTags: e.target.value })}
                    placeholder="Egyptian male, mid-30s, sharp jawline, olive skin, tailored linen trench coat"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100"
                  />
                </div>

                {/* 2-Step Hero Casting Studio Deck */}
                <div className="p-4 bg-slate-950/80 border border-slate-800 rounded-xl space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-200">
                        2-Stage Hero Casting Studio
                      </span>
                      {turnaroundTelemetry && (() => {
                        const isTurnaroundTier4 =
                          turnaroundTelemetry.providerUsed === 'FFMPEG_SYNTH' ||
                          turnaroundTelemetry.providerUsed === 'NODE_PNG_SYNTH';
                        return (
                          <span
                            data-testid="turnaround-telemetry-badge"
                            className={`px-2 py-0.5 rounded border text-[10px] font-mono ${isTurnaroundTier4
                              ? 'bg-amber-950/80 border-amber-500/70 text-amber-300'
                              : 'bg-cyan-950/70 border-cyan-500/40 text-cyan-300'
                              }`}
                          >
                            {isTurnaroundTier4 && '⚠ Tier 4 Placeholder — Retry • '}
                            {turnaroundTelemetry.providerUsed?.startsWith('FLOW')
                              ? 'FLOW_AUTOPILOT'
                              : turnaroundTelemetry.providerUsed}{' '}
                            • Seed #{turnaroundTelemetry.seedUsed}
                          </span>
                        );
                      })()}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {renderFlowAutopilotBar()}
                      <input
                        type="text"
                        data-testid="char-model-override-input"
                        value={imageModelOverride}
                        onChange={(e) => setImageModelOverride(e.target.value)}
                        placeholder="Model override (optional)"
                        className="w-36 px-2 py-1 bg-slate-900 border border-slate-700 rounded-lg text-slate-200 text-[10px] font-mono"
                      />
                      <button
                        type="button"
                        data-testid="char-external-bridge-btn"
                        onClick={() => void openCharacterBridge('CHARACTER_FRONT', '3:4')}
                        className="inline-flex items-center gap-1 px-2 py-1 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-cyan-300 rounded-lg text-[10px] font-semibold"
                      >
                        <ExternalLink className="w-3 h-3" /> Bridge
                      </button>
                    </div>
                  </div>

                  {/* Step 1: Cast 3 Front Options (Choose Hero) */}
                  <div className="p-3 bg-slate-900/60 border border-slate-800 rounded-xl space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-violet-300">
                        1. Cast 3 Front Options (Choose Hero)
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          data-testid="cast-front-candidates-btn"
                          disabled={isCastingCandidates || isGeneratingTurnaround}
                          onClick={handleCastFrontCandidates}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-violet-600/30 hover:bg-violet-600/50 border border-violet-500/40 text-violet-200 rounded-lg text-[11px] font-semibold disabled:opacity-50"
                        >
                          {isCastingCandidates ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                          {isCastingCandidates ? 'Casting 3 Front Options...' : '1. Cast 3 Front Options (Choose Hero)'}
                        </button>
                        <button
                          type="button"
                          data-testid="lock-hero-generate-turnaround-btn"
                          disabled={isGeneratingTurnaround || isCastingCandidates || !charForm.frontReferenceUrl.trim()}
                          onClick={() => handleGenerateFromHero()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600/30 hover:bg-emerald-600/50 border border-emerald-500/40 text-emerald-200 rounded-lg text-[11px] font-semibold disabled:opacity-40"
                        >
                          {isGeneratingTurnaround ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                          {isGeneratingTurnaround
                            ? turnaroundProgress || 'Extracting Vision -> Side & Back...'
                            : '2. Lock Hero & Generate Side 90° + Back 180°'}
                        </button>
                      </div>
                    </div>

                    {isCastingCandidates && (
                      <div className="grid grid-cols-3 gap-3 pt-1" data-testid="front-candidates-loading-grid">
                        {[0, 1, 2].map((idx) => (
                          <div
                            key={idx}
                            data-testid={`front-candidate-skeleton-${idx}`}
                            className="rounded-xl border border-slate-800 bg-slate-950/90 overflow-hidden"
                          >
                            <div className="aspect-[3/4] flex flex-col items-center justify-center gap-2 p-3 text-center">
                              <Loader2 className={`w-5 h-5 animate-spin ${castingStep >= idx ? 'text-violet-400' : 'text-slate-600'}`} />
                              <span className="text-[11px] font-mono text-slate-300">
                                {castingStep >= idx ? `Rendering Take ${idx + 1}/3...` : `Queued Take ${idx + 1}/3...`}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {!isCastingCandidates && frontCandidates.length > 0 && (
                      <div className="grid grid-cols-3 gap-3 pt-1" data-testid="front-candidates-grid">
                        {frontCandidates.map((cand) => {
                          const isSelected = charForm.frontReferenceUrl === cand.imageUrl;
                          const isBroken = Boolean(candidateErrors[cand.index]);
                          const isRetrying = retryingTakeIndex === cand.index;
                          const isTier4Placeholder =
                            cand.providerUsed === 'FFMPEG_SYNTH' ||
                            cand.providerUsed === 'NODE_PNG_SYNTH';
                          return (
                            <div
                              key={cand.index}
                              role="button"
                              tabIndex={0}
                              data-testid={`front-candidate-card-${cand.index}`}
                              onClick={() => {
                                setSelectedHero({
                                  imageUrl: cand.imageUrl,
                                  s3Key: cand.s3Key || undefined,
                                  seed: cand.seed,
                                });
                                setCharForm((prev) => ({ ...prev, frontReferenceUrl: cand.imageUrl }));
                                setTurnaroundTelemetry({
                                  seedUsed: cand.seed,
                                  providerUsed: cand.providerUsed,
                                  modelUsed: cand.modelUsed,
                                });
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  setSelectedHero({
                                    imageUrl: cand.imageUrl,
                                    s3Key: cand.s3Key || undefined,
                                    seed: cand.seed,
                                  });
                                  setCharForm((prev) => ({ ...prev, frontReferenceUrl: cand.imageUrl }));
                                }
                              }}
                              className={`relative rounded-xl overflow-hidden border-2 text-left transition-all cursor-pointer ${isSelected
                                ? 'border-emerald-400 shadow-lg shadow-emerald-500/20'
                                : isTier4Placeholder
                                  ? 'border-amber-500/70 hover:border-amber-400'
                                  : 'border-slate-800 hover:border-violet-500/60'
                                }`}
                            >
                              <div className="aspect-[3/4] bg-slate-950 relative">
                                {isRetrying ? (
                                  <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-violet-300 text-[11px] font-mono">
                                    <Loader2 className="w-5 h-5 animate-spin" />
                                    <span>Retrying Take {cand.index + 1}...</span>
                                  </div>
                                ) : isBroken ? (
                                  <div
                                    data-testid={`front-candidate-broken-${cand.index}`}
                                    className="w-full h-full flex flex-col items-center justify-center gap-1.5 p-3 text-center text-rose-300 text-[11px] font-mono"
                                  >
                                    <AlertCircle className="w-5 h-5" />
                                    <span>Image failed to load</span>
                                  </div>
                                ) : (
                                  <img
                                    data-testid={`front-candidate-img-${cand.index}`}
                                    src={cand.imageUrl}
                                    alt={`Option ${cand.index + 1}`}
                                    onError={() => setCandidateErrors((prev) => ({ ...prev, [cand.index]: true }))}
                                    onLoad={() => setCandidateErrors((prev) => ({ ...prev, [cand.index]: false }))}
                                    className="w-full h-full object-cover"
                                  />
                                )}
                                {isTier4Placeholder && (
                                  <span
                                    data-testid={`front-candidate-tier4-badge-${cand.index}`}
                                    className="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-amber-500/95 text-slate-950 text-[9px] font-bold shadow"
                                  >
                                    ⚠ Fallback Placeholder — Retry
                                  </span>
                                )}
                              </div>
                              <div className="p-1.5 bg-slate-950/95 flex items-center justify-between gap-1 text-[10px] font-mono">
                                <span className="text-slate-200 font-bold truncate" title={cand.archetypeLabel || `Option ${cand.index + 1}`}>
                                  {cand.archetypeLabel || `Option ${cand.index + 1}`}
                                </span>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <span className="text-slate-400">#{cand.seed}</span>
                                  <button
                                    type="button"
                                    data-testid={`retry-take-btn-${cand.index}`}
                                    disabled={isRetrying || retryingTakeIndex !== null}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void handleRetrySingleCandidate(cand.index);
                                    }}
                                    className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-violet-600/40 border border-slate-700 text-amber-300 text-[9px] font-semibold disabled:opacity-40"
                                  >
                                    ↻ Retry Take
                                  </button>
                                </div>
                              </div>
                              {isSelected && (
                                <span
                                  data-testid="hero-locked-badge"
                                  className="absolute top-2 left-2 px-2 py-0.5 rounded bg-emerald-500 text-slate-950 text-[10px] font-bold"
                                >
                                  ★ HERO LOCKED
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Step 2: 3-Angle Turnaround Deck (Front 0° / Side 90° / Back 180°) */}
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] font-semibold text-slate-300">Front 0° (Hero)</label>
                        {charForm.frontReferenceUrl && (
                          <button
                            type="button"
                            onClick={() => setZoomedAnglePreview({ label: 'Front 0° (Hero)', url: charForm.frontReferenceUrl })}
                            className="text-[10px] text-cyan-400 hover:text-cyan-300"
                          >
                            Inspect Angle
                          </button>
                        )}
                      </div>
                      {charForm.frontReferenceUrl && (
                        <div
                          onClick={() => setZoomedAnglePreview({ label: 'Front 0° (Hero)', url: charForm.frontReferenceUrl })}
                          className="aspect-[3/4] bg-slate-900 rounded-lg overflow-hidden border border-slate-700 mb-1.5 cursor-zoom-in"
                        >
                          <img
                            data-testid="char-front-preview-img"
                            src={charForm.frontReferenceUrl}
                            alt="Front Reference"
                            className="w-full h-full object-cover"
                          />
                        </div>
                      )}
                      <input
                        data-testid="char-front-url-input"
                        type="url"
                        value={charForm.frontReferenceUrl}
                        onChange={(e) => {
                          setCharForm({ ...charForm, frontReferenceUrl: e.target.value });
                          setSelectedHero({ imageUrl: e.target.value });
                        }}
                        placeholder="https://..."
                        className="w-full px-2 py-1 bg-slate-900 border border-slate-700 rounded text-slate-100 text-[11px] mb-1"
                      />
                      <label className="inline-flex items-center gap-1 px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded text-[10px] cursor-pointer w-full justify-center">
                        <Upload className="w-3 h-3" /> {isUploadingFile ? 'Uploading...' : 'Upload Front'}
                        <input
                          data-testid="char-front-upload-input"
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) =>
                            handleUploadImage(e.target.files?.[0], 'characters', (url) => {
                              setCharForm((prev) => ({ ...prev, frontReferenceUrl: url }));
                              setSelectedHero({ imageUrl: url });
                            })
                          }
                        />
                      </label>
                      <button
                        type="button"
                        data-testid="char-front-bridge-btn"
                        onClick={() => void openCharacterBridge('CHARACTER_FRONT', '3:4')}
                        className="mt-1 inline-flex items-center gap-1 px-2 py-1 bg-slate-900 hover:bg-slate-800 border border-slate-700 text-cyan-300 rounded text-[10px] font-semibold w-full justify-center"
                      >
                        <ExternalLink className="w-2.5 h-2.5" /> Bridge
                      </button>
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] font-semibold text-slate-300">Side 90° Ref</label>
                        <div className="flex items-center gap-1.5">
                          {charForm.sideReferenceUrl && (
                            <button
                              type="button"
                              onClick={() => setZoomedAnglePreview({ label: 'Side 90° Profile', url: charForm.sideReferenceUrl })}
                              className="text-[10px] text-cyan-400 hover:text-cyan-300"
                            >
                              Inspect
                            </button>
                          )}
                          <button
                            type="button"
                            data-testid="regen-side-btn"
                            disabled={isGeneratingTurnaround || !charForm.frontReferenceUrl.trim()}
                            onClick={() => {
                              const nextJitter = sideJitter + 73;
                              setSideJitter(nextJitter);
                              void handleGenerateFromHero(['SIDE_90'], nextJitter);
                            }}
                            className="px-1.5 py-0.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded text-[10px] text-amber-300 disabled:opacity-40"
                          >
                            ↻ Regen
                          </button>
                        </div>
                      </div>
                      {turnaroundAngleErrors.side ? (
                        <div
                          data-testid="char-side-error"
                          className="aspect-[3/4] bg-slate-900 rounded-lg border border-rose-500/40 mb-1.5 flex flex-col items-center justify-center gap-1.5 p-2 text-center text-rose-300 text-[10px] font-mono"
                        >
                          <AlertCircle className="w-4 h-4" />
                          <span>Side 90° needs retry — click ↻ Regen</span>
                        </div>
                      ) : (
                        charForm.sideReferenceUrl && (
                          <div
                            onClick={() => setZoomedAnglePreview({ label: 'Side 90° Profile', url: charForm.sideReferenceUrl })}
                            className="aspect-[3/4] bg-slate-900 rounded-lg overflow-hidden border border-slate-700 mb-1.5 cursor-zoom-in"
                          >
                            <img
                              data-testid="char-side-preview-img"
                              src={charForm.sideReferenceUrl}
                              alt="Side 90 Reference"
                              onError={() => setTurnaroundAngleErrors((prev) => ({ ...prev, side: true }))}
                              onLoad={() => setTurnaroundAngleErrors((prev) => ({ ...prev, side: false }))}
                              className="w-full h-full object-cover"
                            />
                          </div>
                        )
                      )}
                      <input
                        type="url"
                        value={charForm.sideReferenceUrl}
                        onChange={(e) => {
                          setTurnaroundAngleErrors((prev) => ({ ...prev, side: false }));
                          setCharForm({ ...charForm, sideReferenceUrl: e.target.value });
                        }}
                        placeholder="https://..."
                        className="w-full px-2 py-1 bg-slate-900 border border-slate-700 rounded text-slate-100 text-[11px] mb-1"
                      />
                      <label className="inline-flex items-center gap-1 px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded text-[10px] cursor-pointer w-full justify-center">
                        <Upload className="w-3 h-3" /> Upload Side
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) =>
                            handleUploadImage(e.target.files?.[0], 'characters', (url) => {
                              setTurnaroundAngleErrors((prev) => ({ ...prev, side: false }));
                              setCharForm((prev) => ({ ...prev, sideReferenceUrl: url }));
                            })
                          }
                        />
                      </label>
                      <button
                        type="button"
                        data-testid="char-side-bridge-btn"
                        onClick={() => void openCharacterBridge('CHARACTER_SIDE', '3:4')}
                        className="mt-1 inline-flex items-center gap-1 px-2 py-1 bg-slate-900 hover:bg-slate-800 border border-slate-700 text-cyan-300 rounded text-[10px] font-semibold w-full justify-center"
                      >
                        <ExternalLink className="w-2.5 h-2.5" /> Bridge
                      </button>
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] font-semibold text-slate-300">Back 180° Ref</label>
                        <div className="flex items-center gap-1.5">
                          {charForm.backReferenceUrl && (
                            <button
                              type="button"
                              onClick={() => setZoomedAnglePreview({ label: 'Back 180° Rear View', url: charForm.backReferenceUrl })}
                              className="text-[10px] text-cyan-400 hover:text-cyan-300"
                            >
                              Inspect
                            </button>
                          )}
                          <button
                            type="button"
                            data-testid="regen-back-btn"
                            disabled={isGeneratingTurnaround || !charForm.frontReferenceUrl.trim()}
                            onClick={() => {
                              const nextJitter = backJitter + 97;
                              setBackJitter(nextJitter);
                              void handleGenerateFromHero(['BACK'], nextJitter);
                            }}
                            className="px-1.5 py-0.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded text-[10px] text-amber-300 disabled:opacity-40"
                          >
                            ↻ Regen
                          </button>
                        </div>
                      </div>
                      {turnaroundAngleErrors.back ? (
                        <div
                          data-testid="char-back-error"
                          className="aspect-[3/4] bg-slate-900 rounded-lg border border-rose-500/40 mb-1.5 flex flex-col items-center justify-center gap-1.5 p-2 text-center text-rose-300 text-[10px] font-mono"
                        >
                          <AlertCircle className="w-4 h-4" />
                          <span>Back 180° needs retry — click ↻ Regen</span>
                        </div>
                      ) : (
                        charForm.backReferenceUrl && (
                          <div
                            onClick={() => setZoomedAnglePreview({ label: 'Back 180° Rear View', url: charForm.backReferenceUrl })}
                            className="aspect-[3/4] bg-slate-900 rounded-lg overflow-hidden border border-slate-700 mb-1.5 cursor-zoom-in"
                          >
                            <img
                              data-testid="char-back-preview-img"
                              src={charForm.backReferenceUrl}
                              alt="Back Reference"
                              onError={() => setTurnaroundAngleErrors((prev) => ({ ...prev, back: true }))}
                              onLoad={() => setTurnaroundAngleErrors((prev) => ({ ...prev, back: false }))}
                              className="w-full h-full object-cover"
                            />
                          </div>
                        )
                      )}
                      <input
                        type="url"
                        value={charForm.backReferenceUrl}
                        onChange={(e) => {
                          setTurnaroundAngleErrors((prev) => ({ ...prev, back: false }));
                          setCharForm({ ...charForm, backReferenceUrl: e.target.value });
                        }}
                        placeholder="https://..."
                        className="w-full px-2 py-1 bg-slate-900 border border-slate-700 rounded text-slate-100 text-[11px] mb-1"
                      />
                      <label className="inline-flex items-center gap-1 px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded text-[10px] cursor-pointer w-full justify-center">
                        <Upload className="w-3 h-3" /> Upload Back
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) =>
                            handleUploadImage(e.target.files?.[0], 'characters', (url) => {
                              setTurnaroundAngleErrors((prev) => ({ ...prev, back: false }));
                              setCharForm((prev) => ({ ...prev, backReferenceUrl: url }));
                            })
                          }
                        />
                      </label>
                      <button
                        type="button"
                        data-testid="char-back-bridge-btn"
                        onClick={() => void openCharacterBridge('CHARACTER_BACK', '1:1')}
                        className="mt-1 inline-flex items-center gap-1 px-2 py-1 bg-slate-900 hover:bg-slate-800 border border-slate-700 text-cyan-300 rounded text-[10px] font-semibold w-full justify-center"
                      >
                        <ExternalLink className="w-2.5 h-2.5" /> Bridge
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={closeCharModal}
                    className="px-4 py-2 text-slate-400 hover:text-slate-200"
                  >
                    Cancel
                  </button>
                  <button
                    data-testid="save-character-btn"
                    type="submit"
                    className="px-5 py-2 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold rounded-lg"
                  >
                    {editingCharId ? 'Update Character' : 'Save Character'}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body,
        )}

      {/* Full-Resolution Angle Inspection Lightbox */}
      {zoomedAnglePreview && typeof document !== 'undefined' &&
        createPortal(
          (() => {
            const availableAngles = [
              { label: 'Front (Hero)', url: charForm.frontReferenceUrl },
              { label: 'Side 90°', url: charForm.sideReferenceUrl },
              { label: 'Back 180°', url: charForm.backReferenceUrl },
            ].filter((a) => Boolean(a.url?.trim()));
            const currentIdx = Math.max(
              0,
              availableAngles.findIndex(
                (a) => a.url === zoomedAnglePreview.url || a.label === zoomedAnglePreview.label,
              ),
            );
            const hasHero = Boolean(charForm.frontReferenceUrl?.trim());
            const isHeroShown = zoomedAnglePreview.url === charForm.frontReferenceUrl;
            const stepAngle = (delta: number) => {
              if (availableAngles.length <= 1) return;
              const nextIdx = (currentIdx + delta + availableAngles.length) % availableAngles.length;
              setZoomedAnglePreview(availableAngles[nextIdx]);
            };
            return (
              <div
                data-testid="zoom-lightbox-modal"
                onClick={() => setZoomedAnglePreview(null)}
                className="fixed inset-0 z-[60] flex items-center justify-center p-6 bg-black/90 backdrop-blur-md"
              >
                <div
                  onClick={(e) => e.stopPropagation()}
                  className={`bg-slate-900 border border-slate-700 rounded-2xl w-full p-4 space-y-3 ${lightboxCompareMode && hasHero ? 'max-w-4xl' : 'max-w-xl'
                    }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-100">{zoomedAnglePreview.label}</span>
                    <div className="flex items-center gap-2">
                      {availableAngles.length > 1 && (
                        <>
                          <button
                            type="button"
                            data-testid="lightbox-prev-btn"
                            onClick={() => stepAngle(-1)}
                            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold"
                          >
                            ← Prev
                          </button>
                          <button
                            type="button"
                            data-testid="lightbox-next-btn"
                            onClick={() => stepAngle(1)}
                            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold"
                          >
                            Next →
                          </button>
                        </>
                      )}
                      {hasHero && !isHeroShown && (
                        <button
                          type="button"
                          data-testid="lightbox-compare-toggle"
                          onClick={() => setLightboxCompareMode((prev) => !prev)}
                          className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${lightboxCompareMode
                            ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-200'
                            : 'bg-slate-800 border-slate-700 text-slate-300 hover:text-white'
                            }`}
                        >
                          {lightboxCompareMode ? 'Single View' : 'Compare vs Hero (Side-by-Side)'}
                        </button>
                      )}
                      <button
                        type="button"
                        data-testid="lightbox-close-btn"
                        onClick={() => setZoomedAnglePreview(null)}
                        className="text-slate-400 hover:text-slate-200"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  {lightboxCompareMode && hasHero && !isHeroShown ? (
                    <div className="grid grid-cols-2 gap-3" data-testid="lightbox-compare-grid">
                      <div className="space-y-1">
                        <div className="text-[10px] font-mono text-emerald-300">Front (Hero)</div>
                        <img
                          src={charForm.frontReferenceUrl}
                          alt="Front (Hero)"
                          className="w-full max-h-[70vh] object-contain rounded-xl bg-black"
                        />
                      </div>
                      <div className="space-y-1">
                        <div className="text-[10px] font-mono text-cyan-300">{zoomedAnglePreview.label}</div>
                        <img
                          src={zoomedAnglePreview.url}
                          alt={zoomedAnglePreview.label}
                          className="w-full max-h-[70vh] object-contain rounded-xl bg-black"
                        />
                      </div>
                    </div>
                  ) : (
                    <img
                      src={zoomedAnglePreview.url}
                      alt={zoomedAnglePreview.label}
                      className="w-full max-h-[75vh] object-contain rounded-xl bg-black"
                    />
                  )}
                </div>
              </div>
            );
          })(),
          document.body,
        )}

      {/* Location Modal (Create / Edit) */}
      {isLocModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-3xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-sm font-semibold text-slate-100">
                {editingLocId ? 'Edit Location & Acoustic Profile' : 'Add Location & Acoustic Profile'}
              </h3>
              <button onClick={() => setIsLocModalOpen(false)} className="text-slate-400 hover:text-slate-200">
                <X className="w-4 h-4" />
              </button>
            </div>
            {renderModalError()}
            <form noValidate onSubmit={handleSaveLocation} className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-300 mb-1">Location Name *</label>
                <input
                  data-testid="loc-name-input"
                  type="text"
                  value={locForm.name}
                  onPaste={(e) => {
                    const pasted = e.clipboardData.getData('text');
                    if (isRawUrlString(pasted)) {
                      e.preventDefault();
                      rejectRawUrlName(pasted);
                    }
                  }}
                  onChange={(e) => {
                    if (isRawUrlString(e.target.value)) {
                      rejectRawUrlName(e.target.value);
                      return;
                    }
                    setLocForm({ ...locForm, name: e.target.value });
                  }}
                  placeholder="e.g. Sector 4 Neon Rooftop"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100"
                />
              </div>
              <div>
                <label className="block text-slate-300 mb-1">Atmosphere Description *</label>
                <textarea
                  data-testid="loc-atmosphere-input"
                  rows={2}
                  value={locForm.atmosphere}
                  onChange={(e) => setLocForm({ ...locForm, atmosphere: e.target.value })}
                  placeholder="Heavy smog, torrential rain, flickering pink holographic billboards"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100"
                />
              </div>
              <div>
                <label className="block text-slate-300 mb-1">Acoustic Room Tone</label>
                <input
                  data-testid="loc-roomtone-input"
                  type="text"
                  value={locForm.roomTone}
                  onChange={(e) => setLocForm({ ...locForm, roomTone: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 font-mono"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-slate-300">Prompt Tags (Crafted Concept Prompt)</label>
                  <button
                    type="button"
                    data-testid="craft-loc-prompt-btn"
                    disabled={isCraftingLocPrompt}
                    onClick={() => void handleCraftLocationPrompt()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-cyan-500/20 hover:bg-cyan-500/35 border border-cyan-500/40 text-cyan-200 rounded-lg text-[10px] font-semibold disabled:opacity-40"
                  >
                    {isCraftingLocPrompt ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                    {isCraftingLocPrompt ? 'Crafting...' : '✨ Craft Prompt'}
                  </button>
                </div>
                <textarea
                  data-testid="loc-tags-input"
                  rows={2}
                  value={locForm.promptTags}
                  onChange={(e) => setLocForm({ ...locForm, promptTags: e.target.value })}
                  placeholder="Wide-angle establishing visual prompt tags (auto-crafted if left blank)"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100"
                />
              </div>
              <div className="p-3 bg-slate-950/70 border border-slate-800 rounded-xl space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-slate-300">Concept Art Reference</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      data-testid="loc-ai-concept-art-btn"
                      disabled={isGeneratingImage}
                      onClick={() => void handleGenerateLocationConceptArt()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-violet-600/30 hover:bg-violet-600/50 border border-violet-500/40 text-violet-200 rounded-lg text-[11px] font-semibold disabled:opacity-40"
                    >
                      {isGeneratingImage ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Sparkles className="w-3 h-3" />
                      )}{' '}
                      AI Concept Art (3 Options)
                    </button>
                    <button
                      type="button"
                      data-testid="loc-bridge-btn"
                      onClick={() => void openLocationBridge()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-cyan-300 rounded-lg text-[11px] font-semibold"
                    >
                      <ExternalLink className="w-3 h-3" /> Bridge
                    </button>
                    <label className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-[11px] cursor-pointer">
                      <Upload className="w-3 h-3" /> Upload Image
                      <input
                        data-testid="loc-image-upload-input"
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          setLocPreviewError(false);
                          void handleUploadImage(e.target.files?.[0], 'locations', (url) =>
                            setLocForm((prev) => ({ ...prev, dayVariantUrl: url })),
                          );
                        }}
                      />
                    </label>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {renderFlowAutopilotBar('loc')}
                </div>

                {(() => {
                  const isNightScene = /\bnight\b/i.test(`${locForm.name} ${locForm.atmosphere}`);
                  const activePreviewUrl = (
                    isNightScene
                      ? locForm.nightVariantUrl || locForm.dayVariantUrl
                      : locForm.dayVariantUrl || locForm.nightVariantUrl
                  ).trim();
                  if (!activePreviewUrl) return null;
                  return (
                    <div
                      data-testid="loc-preview-banner"
                      className="relative aspect-video w-full rounded-xl overflow-hidden border border-emerald-500/40 bg-slate-950"
                    >
                      {locPreviewError ? (
                        <div
                          data-testid="loc-preview-broken"
                          className="w-full h-full flex flex-col items-center justify-center gap-1.5 text-rose-300 text-[11px] font-mono"
                        >
                          <AlertCircle className="w-5 h-5" />
                          <span>Location preview image failed to load</span>
                        </div>
                      ) : (
                        <img
                          data-testid="loc-preview-img"
                          src={activePreviewUrl}
                          alt={locForm.name || 'Location Concept Art Preview'}
                          onError={() => setLocPreviewError(true)}
                          onLoad={() => setLocPreviewError(false)}
                          className="w-full h-full object-cover"
                        />
                      )}
                      <span
                        data-testid="loc-active-ref-badge"
                        className="absolute top-2 left-2 px-2 py-0.5 rounded bg-emerald-500 text-slate-950 text-[10px] font-bold"
                      >
                        ★ ACTIVE LOCATION REFERENCE
                      </span>
                    </div>
                  );
                })()}

                {isGeneratingImage && (
                  <div className="grid grid-cols-3 gap-2.5 pt-1" data-testid="loc-candidates-loading">
                    {[0, 1, 2].map((idx) => (
                      <div
                        key={idx}
                        data-testid={`loc-candidate-skeleton-${idx}`}
                        className="rounded-xl border border-slate-800 bg-slate-950/90 overflow-hidden"
                      >
                        <div className="aspect-video flex flex-col items-center justify-center gap-1.5 p-2 text-center">
                          <Loader2
                            className={`w-4 h-4 animate-spin ${locCastingStep >= idx ? 'text-violet-400' : 'text-slate-600'}`}
                          />
                          <span className="text-[10px] font-mono text-slate-300">
                            {locCastingStep >= idx ? `Rendering Take ${idx + 1}/3...` : `Queued Take ${idx + 1}/3...`}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {!isGeneratingImage && locCandidates.length > 0 && (
                  <div className="grid grid-cols-3 gap-2.5 pt-1" data-testid="loc-candidates-grid">
                    {locCandidates.map((cand) => {
                      const isNightScene = /\bnight\b/i.test(`${locForm.name} ${locForm.atmosphere}`);
                      const activeUrl = isNightScene
                        ? locForm.nightVariantUrl || locForm.dayVariantUrl
                        : locForm.dayVariantUrl;
                      const isSelected = activeUrl === cand.imageUrl;
                      const isBroken = Boolean(locCandidateErrors[cand.index]);
                      const isRetrying = retryingLocTakeIndex === cand.index;
                      const selectLocationCandidate = () => {
                        setLocPreviewError(false);
                        setLocForm((prev) => ({
                          ...prev,
                          dayVariantUrl: isNightScene ? prev.dayVariantUrl || cand.imageUrl : cand.imageUrl,
                          nightVariantUrl: isNightScene ? cand.imageUrl : prev.nightVariantUrl,
                        }));
                      };
                      return (
                        <div
                          key={cand.index}
                          role="button"
                          tabIndex={0}
                          data-testid={`loc-candidate-card-${cand.index}`}
                          onClick={selectLocationCandidate}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              selectLocationCandidate();
                            }
                          }}
                          className={`relative rounded-xl overflow-hidden border-2 text-left transition-all cursor-pointer ${isSelected
                            ? 'border-emerald-400 shadow-lg shadow-emerald-500/20'
                            : 'border-slate-800 hover:border-violet-500/60'
                            }`}
                        >
                          <div className="aspect-video bg-slate-950 relative">
                            {isRetrying ? (
                              <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 text-violet-300 text-[10px] font-mono">
                                <Loader2 className="w-4 h-4 animate-spin" />
                                <span>Retrying Take {cand.index + 1}...</span>
                              </div>
                            ) : isBroken ? (
                              <div
                                data-testid={`loc-candidate-broken-${cand.index}`}
                                className="w-full h-full flex flex-col items-center justify-center gap-1 p-2 text-center text-rose-300 text-[10px] font-mono"
                              >
                                <AlertCircle className="w-4 h-4" />
                                <span>Image failed to load</span>
                              </div>
                            ) : (
                              <img
                                data-testid={`loc-candidate-img-${cand.index}`}
                                src={cand.imageUrl}
                                alt={cand.archetypeLabel || `Location Option ${cand.index + 1}`}
                                onError={() => setLocCandidateErrors((prev) => ({ ...prev, [cand.index]: true }))}
                                onLoad={() => setLocCandidateErrors((prev) => ({ ...prev, [cand.index]: false }))}
                                className="w-full h-full object-cover"
                              />
                            )}
                          </div>
                          <div className="p-1.5 bg-slate-950/95 flex items-center justify-between gap-1 text-[10px] font-mono">
                            <span
                              className="text-slate-200 font-bold truncate"
                              title={cand.archetypeLabel || `Option ${cand.index + 1}`}
                            >
                              {cand.archetypeLabel || `Option ${cand.index + 1}`}
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="text-slate-400">#{cand.seed}</span>
                              <button
                                type="button"
                                data-testid={`loc-retry-take-btn-${cand.index}`}
                                disabled={isRetrying || retryingLocTakeIndex !== null}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleRetrySingleLocationCandidate(cand.index);
                                }}
                                className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-violet-600/40 border border-slate-700 text-amber-300 text-[9px] font-semibold disabled:opacity-40"
                              >
                                ↻ Retry Take
                              </button>
                            </div>
                          </div>
                          {isSelected && (
                            <span
                              data-testid="loc-hero-locked-badge"
                              className="absolute top-2 left-2 px-2 py-0.5 rounded bg-emerald-500 text-slate-950 text-[10px] font-bold"
                            >
                              ★ SELECTED
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                <input
                  data-testid="loc-day-variant-url-input"
                  type="url"
                  value={locForm.dayVariantUrl}
                  onChange={(e) => {
                    setLocPreviewError(false);
                    setLocForm({ ...locForm, dayVariantUrl: e.target.value });
                  }}
                  placeholder="https://..."
                  className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded text-slate-100 text-[11px]"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsLocModalOpen(false)}
                  className="px-4 py-2 text-slate-400 hover:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  data-testid="save-location-btn"
                  type="submit"
                  className="px-5 py-2 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold rounded-lg"
                >
                  {editingLocId ? 'Update Location' : 'Save Location'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Prop Modal (Create / Edit) */}
      {isPropModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-3xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-sm font-semibold text-slate-100">
                {editingPropId ? 'Edit Prop Asset' : 'Add Prop Asset'}
              </h3>
              <button onClick={() => setIsPropModalOpen(false)} className="text-slate-400 hover:text-slate-200">
                <X className="w-4 h-4" />
              </button>
            </div>
            {renderModalError()}
            <form noValidate onSubmit={handleSaveProp} className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-300 mb-1">Prop Name *</label>
                <input
                  data-testid="prop-name-input"
                  type="text"
                  value={propForm.name}
                  onPaste={(e) => {
                    const pasted = e.clipboardData.getData('text');
                    if (isRawUrlString(pasted)) {
                      e.preventDefault();
                      rejectRawUrlName(pasted);
                    }
                  }}
                  onChange={(e) => {
                    if (isRawUrlString(e.target.value)) {
                      rejectRawUrlName(e.target.value);
                      return;
                    }
                    setPropForm({ ...propForm, name: e.target.value });
                  }}
                  placeholder="e.g. Chronos Brass Key"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100"
                />
              </div>
              <div>
                <label className="block text-slate-300 mb-1">Description *</label>
                <textarea
                  data-testid="prop-desc-input"
                  rows={2}
                  value={propForm.description}
                  onChange={(e) => setPropForm({ ...propForm, description: e.target.value })}
                  placeholder="Engraved brass key with glowing cyan core"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-slate-300">Prompt Tags (Full-Object Studio Prompt)</label>
                  <button
                    type="button"
                    data-testid="craft-prop-prompt-btn"
                    disabled={isCraftingPropPrompt}
                    onClick={() => void handleCraftPropPrompt()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-cyan-500/20 hover:bg-cyan-500/35 border border-cyan-500/40 text-cyan-200 rounded-lg text-[10px] font-semibold disabled:opacity-40"
                  >
                    {isCraftingPropPrompt ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                    {isCraftingPropPrompt ? 'Crafting...' : '✨ Craft Prompt'}
                  </button>
                </div>
                <textarea
                  data-testid="prop-tags-input"
                  rows={2}
                  value={propForm.promptTags}
                  onChange={(e) => setPropForm({ ...propForm, promptTags: e.target.value })}
                  placeholder="Full-object uncropped prop prompt tags (auto-crafted if left blank)"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100"
                />
              </div>
              <div className="p-3 bg-slate-950/70 border border-slate-800 rounded-xl space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-slate-300">Prop Reference Image</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      data-testid="prop-ai-concept-art-btn"
                      disabled={isGeneratingPropArt}
                      onClick={() => void handleGeneratePropConceptArt()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-violet-600/30 hover:bg-violet-600/50 border border-violet-500/40 text-violet-200 rounded-lg text-[11px] font-semibold disabled:opacity-40"
                    >
                      {isGeneratingPropArt ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Sparkles className="w-3 h-3" />
                      )}{' '}
                      AI Prop Art (3 Options)
                    </button>
                    <button
                      type="button"
                      data-testid="prop-bridge-btn"
                      onClick={() => void openPropBridge()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-cyan-300 rounded-lg text-[11px] font-semibold"
                    >
                      <ExternalLink className="w-3 h-3" /> Bridge
                    </button>
                    <label className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-[11px] cursor-pointer">
                      <Upload className="w-3 h-3" /> Upload Image
                      <input
                        data-testid="prop-image-upload-input"
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          setPropPreviewError(false);
                          void handleUploadImage(e.target.files?.[0], 'props', (url) =>
                            setPropForm((prev) => ({ ...prev, referenceUrl: url })),
                          );
                        }}
                      />
                    </label>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {renderFlowAutopilotBar('prop')}
                </div>

                {propForm.referenceUrl.trim() && (
                  <div
                    data-testid="prop-preview-banner"
                    className="relative aspect-video w-full rounded-xl overflow-hidden border border-emerald-500/40 bg-slate-950"
                  >
                    {propPreviewError ? (
                      <div
                        data-testid="prop-preview-broken"
                        className="w-full h-full flex flex-col items-center justify-center gap-1.5 text-rose-300 text-[11px] font-mono"
                      >
                        <AlertCircle className="w-5 h-5" />
                        <span>Prop preview image failed to load</span>
                      </div>
                    ) : (
                      <img
                        data-testid="prop-preview-img"
                        src={propForm.referenceUrl.trim()}
                        alt={propForm.name || 'Prop Reference Preview'}
                        onError={() => setPropPreviewError(true)}
                        onLoad={() => setPropPreviewError(false)}
                        className="w-full h-full object-cover"
                      />
                    )}
                    <span
                      data-testid="prop-active-ref-badge"
                      className="absolute top-2 left-2 px-2 py-0.5 rounded bg-emerald-500 text-slate-950 text-[10px] font-bold"
                    >
                      ★ ACTIVE PROP REFERENCE
                    </span>
                  </div>
                )}

                {isGeneratingPropArt && (
                  <div className="grid grid-cols-3 gap-2.5 pt-1" data-testid="prop-candidates-loading">
                    {[0, 1, 2].map((idx) => (
                      <div
                        key={idx}
                        data-testid={`prop-candidate-skeleton-${idx}`}
                        className="rounded-xl border border-slate-800 bg-slate-950/90 overflow-hidden"
                      >
                        <div className="aspect-video flex flex-col items-center justify-center gap-1.5 p-2 text-center">
                          <Loader2
                            className={`w-4 h-4 animate-spin ${propCastingStep >= idx ? 'text-violet-400' : 'text-slate-600'}`}
                          />
                          <span className="text-[10px] font-mono text-slate-300">
                            {propCastingStep >= idx ? `Rendering Take ${idx + 1}/3...` : `Queued Take ${idx + 1}/3...`}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {!isGeneratingPropArt && propCandidates.length > 0 && (
                  <div className="grid grid-cols-3 gap-2.5 pt-1" data-testid="prop-candidates-grid">
                    {propCandidates.map((cand) => {
                      const isSelected = propForm.referenceUrl === cand.imageUrl;
                      const isBroken = Boolean(propCandidateErrors[cand.index]);
                      const isRetrying = retryingPropTakeIndex === cand.index;
                      const selectPropCandidate = () => {
                        setPropPreviewError(false);
                        setPropForm((prev) => ({ ...prev, referenceUrl: cand.imageUrl }));
                      };
                      return (
                        <div
                          key={cand.index}
                          role="button"
                          tabIndex={0}
                          data-testid={`prop-candidate-card-${cand.index}`}
                          onClick={selectPropCandidate}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              selectPropCandidate();
                            }
                          }}
                          className={`relative rounded-xl overflow-hidden border-2 text-left transition-all cursor-pointer ${isSelected
                            ? 'border-emerald-400 shadow-lg shadow-emerald-500/20'
                            : 'border-slate-800 hover:border-violet-500/60'
                            }`}
                        >
                          <div className="aspect-video bg-slate-950 relative">
                            {isRetrying ? (
                              <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 text-violet-300 text-[10px] font-mono">
                                <Loader2 className="w-4 h-4 animate-spin" />
                                <span>Retrying Take {cand.index + 1}...</span>
                              </div>
                            ) : isBroken ? (
                              <div
                                data-testid={`prop-candidate-broken-${cand.index}`}
                                className="w-full h-full flex flex-col items-center justify-center gap-1 p-2 text-center text-rose-300 text-[10px] font-mono"
                              >
                                <AlertCircle className="w-4 h-4" />
                                <span>Image failed to load</span>
                              </div>
                            ) : (
                              <img
                                data-testid={`prop-candidate-img-${cand.index}`}
                                src={cand.imageUrl}
                                alt={cand.archetypeLabel || `Prop Option ${cand.index + 1}`}
                                onError={() => setPropCandidateErrors((prev) => ({ ...prev, [cand.index]: true }))}
                                onLoad={() => setPropCandidateErrors((prev) => ({ ...prev, [cand.index]: false }))}
                                className="w-full h-full object-cover"
                              />
                            )}
                          </div>
                          <div className="p-1.5 bg-slate-950/95 flex items-center justify-between gap-1 text-[10px] font-mono">
                            <span
                              className="text-slate-200 font-bold truncate"
                              title={cand.archetypeLabel || `Option ${cand.index + 1}`}
                            >
                              {cand.archetypeLabel || `Option ${cand.index + 1}`}
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="text-slate-400">#{cand.seed}</span>
                              <button
                                type="button"
                                data-testid={`prop-retry-take-btn-${cand.index}`}
                                disabled={isRetrying || retryingPropTakeIndex !== null}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleRetrySinglePropCandidate(cand.index);
                                }}
                                className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-violet-600/40 border border-slate-700 text-amber-300 text-[9px] font-semibold disabled:opacity-40"
                              >
                                ↻ Retry Take
                              </button>
                            </div>
                          </div>
                          {isSelected && (
                            <span
                              data-testid="prop-locked-badge"
                              className="absolute top-2 left-2 px-2 py-0.5 rounded bg-emerald-500 text-slate-950 text-[10px] font-bold"
                            >
                              ★ LOCKED
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                <input
                  data-testid="prop-reference-url-input"
                  type="url"
                  value={propForm.referenceUrl}
                  onChange={(e) => {
                    setPropPreviewError(false);
                    setPropForm({ ...propForm, referenceUrl: e.target.value });
                  }}
                  placeholder="https://..."
                  className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded text-slate-100 text-[11px]"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsPropModalOpen(false)}
                  className="px-4 py-2 text-slate-400 hover:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  data-testid="save-prop-btn"
                  type="submit"
                  className="px-5 py-2 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold rounded-lg"
                >
                  {editingPropId ? 'Update Prop' : 'Save Prop'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Voice Modal (Create / Edit) */}
      {isVoiceModalOpen && typeof document !== 'undefined' &&
        createPortal(
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <h3 className="text-sm font-semibold text-slate-100">
                  {editingVoiceId ? 'Edit Voice Profile' : 'Cast Voice Profile'}
                </h3>
                <button
                  type="button"
                  data-testid="voice-modal-close-btn"
                  onClick={() => setIsVoiceModalOpen(false)}
                  className="text-slate-400 hover:text-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {renderModalError()}
              <form noValidate onSubmit={handleSaveVoice} className="space-y-3 text-xs">
                <div>
                  <label className="block text-slate-300 mb-1">Voice Character Name *</label>
                  <input
                    data-testid="voice-name-input"
                    type="text"
                    value={voiceForm.name}
                    onChange={(e) => setVoiceForm({ ...voiceForm, name: e.target.value })}
                    placeholder="e.g. Detective Vance (Gravelly)"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-300 mb-1">Category</label>
                    <select
                      value={voiceForm.category}
                      onChange={(e) => setVoiceForm({ ...voiceForm, category: e.target.value as VoiceCategory })}
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100"
                    >
                      <option value={VoiceCategory.HUMAN}>Human</option>
                      <option value={VoiceCategory.ANIMAL}>Animal</option>
                      <option value={VoiceCategory.CREATURE}>Creature</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-slate-300 mb-1">Age Group</label>
                    <select
                      value={voiceForm.ageGroup}
                      onChange={(e) => setVoiceForm({ ...voiceForm, ageGroup: e.target.value as VoiceAgeGroup })}
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100"
                    >
                      <option value={VoiceAgeGroup.CHILD}>Child</option>
                      <option value={VoiceAgeGroup.TEEN}>Teen</option>
                      <option value={VoiceAgeGroup.YOUNG_ADULT}>Young Adult</option>
                      <option value={VoiceAgeGroup.MIDDLE_AGED}>Middle Aged</option>
                      <option value={VoiceAgeGroup.ELDERLY}>Elderly</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-slate-300 mb-1">Vocal Traits & Delivery</label>
                  <input
                    data-testid="voice-traits-input"
                    type="text"
                    value={voiceForm.vocalTraits}
                    onChange={(e) => setVoiceForm({ ...voiceForm, vocalTraits: e.target.value })}
                    placeholder="Deep baritone, cinematic pacing, subtle southern cadence"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100"
                  />
                </div>
                <div className="p-3 bg-slate-950/70 border border-slate-800 rounded-xl space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-slate-300">Voice Reference Audio Sample (.wav / .mp3)</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        data-testid="voice-modal-bridge-btn"
                        onClick={() =>
                          setBridgeTarget({
                            targetType: 'VOICE_PROFILE',
                            targetId: editingVoiceId || undefined,
                            targetLabel: voiceForm.name || 'Voice Profile',
                            subject: voiceForm.name || 'Voice Character',
                            consistencyTags: voiceForm.vocalTraits,
                            voiceCategory: voiceForm.category,
                            voiceAgeGroup: voiceForm.ageGroup,
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-cyan-300 rounded-lg text-[11px] font-semibold"
                      >
                        <ExternalLink className="w-3 h-3" /> Bridge
                      </button>
                      <label className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-[11px] cursor-pointer">
                        <Upload className="w-3 h-3" /> Upload Audio
                        <input
                          data-testid="voice-audio-upload-input"
                          type="file"
                          accept="audio/*"
                          className="hidden"
                          onChange={(e) =>
                            handleUploadImage(e.target.files?.[0], 'voices', (url) =>
                              setVoiceForm((prev) => ({ ...prev, sampleAudioUrl: url })),
                            )
                          }
                        />
                      </label>
                    </div>
                  </div>
                  {voiceForm.sampleAudioUrl && (
                    <audio controls src={voiceForm.sampleAudioUrl} className="w-full h-8" />
                  )}
                </div>

                {project?.id && editingVoiceId && (
                  <CastingBoothPanel
                    projectId={project.id}
                    voiceProfile={voices.find((v) => v.id === editingVoiceId) || null}
                    editingVoiceId={editingVoiceId}
                    onAuditionSaved={(audioUrl) => {
                      setVoiceForm((prev) => ({ ...prev, sampleAudioUrl: audioUrl }));
                      loadVaultData();
                    }}
                    addToast={addToast}
                  />
                )}
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    data-testid="voice-modal-cancel-btn"
                    onClick={() => setIsVoiceModalOpen(false)}
                    className="px-4 py-2 text-slate-400 hover:text-slate-200"
                  >
                    Cancel
                  </button>
                  <button
                    data-testid="save-voice-btn"
                    type="submit"
                    className="px-5 py-2 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold rounded-lg"
                  >
                    {editingVoiceId ? 'Update Voice Profile' : 'Save Voice Profile'}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body,
        )}

      {project?.id && bridgeTarget && (
        <ExternalStudioBridgeModal
          isOpen={Boolean(bridgeTarget)}
          onClose={() => setBridgeTarget(null)}
          projectId={project.id}
          targetType={bridgeTarget.targetType}
          targetId={bridgeTarget.targetId}
          targetLabel={bridgeTarget.targetLabel}
          subject={bridgeTarget.subject}
          roleOrScene={bridgeTarget.roleOrScene}
          visualStyle={bridgeTarget.visualStyle}
          aspectRatio={bridgeTarget.aspectRatio}
          consistencyTags={bridgeTarget.consistencyTags}
          voiceCategory={bridgeTarget.voiceCategory}
          voiceAgeGroup={bridgeTarget.voiceAgeGroup}
        />
      )}
    </div>
  );
};
