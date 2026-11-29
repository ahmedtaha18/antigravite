import React, { useState, useEffect } from 'react';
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
} from '../../types';
import { api } from '../../lib/api';
import { ExternalStudioBridgeModal, BridgeTargetType } from '../layout/ExternalStudioBridgeModal';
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

  // Prop Modal (Create / Edit)
  const [isPropModalOpen, setIsPropModalOpen] = useState(false);
  const [editingPropId, setEditingPropId] = useState<string | null>(null);
  const [propForm, setPropForm] = useState({
    name: '',
    description: '',
    promptTags: '',
    referenceUrl: '',
  });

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

  useEffect(() => {
    loadVaultData();
  }, [activeTab]);

  useEffect(() => {
    const onWatchCompleted = () => {
      void loadVaultData();
    };
    window.addEventListener('cinecraft:watch-ingest-completed', onWatchCompleted);
    return () => {
      window.removeEventListener('cinecraft:watch-ingest-completed', onWatchCompleted);
    };
  }, [activeTab]);

  const loadVaultData = async () => {
    setIsLoading(true);
    setPageError('');
    try {
      if (activeTab === 'characters') {
        setCharacters(await api.listCharacters());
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
  const openNewCharModal = () => {
    setEditingCharId(null);
    setModalError('');
    setCharForm({
      name: '',
      role: '',
      promptTags: '',
      visualStyle: ProductionMedium.PHOTOREALISTIC_CINEMA,
      frontReferenceUrl: '',
      sideReferenceUrl: '',
      backReferenceUrl: '',
      loraToken: '',
    });
    setIsCharModalOpen(true);
  };

  const openEditCharModal = (char: Character) => {
    setEditingCharId(char.id);
    setModalError('');
    setCharForm({
      name: char.name || '',
      role: char.role || '',
      promptTags: char.promptTags || '',
      visualStyle: char.visualStyle || ProductionMedium.PHOTOREALISTIC_CINEMA,
      frontReferenceUrl: char.frontReferenceUrl || '',
      sideReferenceUrl: char.sideReferenceUrl || '',
      backReferenceUrl: char.backReferenceUrl || '',
      loraToken: char.loraToken || '',
    });
    setIsCharModalOpen(true);
  };

  const handleSaveCharacter = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError('');
    if (!charForm.name.trim() || !charForm.role.trim()) {
      setModalError('Validation error: Character Name and Dramatic Role are both required.');
      return;
    }
    try {
      const payload = {
        name: charForm.name.trim(),
        role: charForm.role.trim(),
        promptTags: charForm.promptTags.trim() || `${charForm.name.trim()}, detailed cinematic portrait`,
        visualStyle: charForm.visualStyle,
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

  const handleSaveLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError('');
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
    setPropForm({ name: '', description: '', promptTags: '', referenceUrl: '' });
    setIsPropModalOpen(true);
  };

  const openEditPropModal = (prop: Prop) => {
    setEditingPropId(prop.id);
    setModalError('');
    setPropForm({
      name: prop.name || '',
      description: prop.description || '',
      promptTags: prop.promptTags || '',
      referenceUrl: prop.referenceUrl || '',
    });
    setIsPropModalOpen(true);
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
      vocalTraits: v.vocalTraits || '',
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

        <div>
          {activeTab === 'characters' && (
            <button
              data-testid="new-character-btn"
              onClick={openNewCharModal}
              className="inline-flex items-center gap-2 px-4 py-2 bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold rounded-xl transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> New Character
            </button>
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
                    <div className="text-[10px] font-mono text-slate-400 mb-2">
                      Style: {char.visualStyle || ProductionMedium.PHOTOREALISTIC_CINEMA}
                    </div>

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
                    {loc.dayVariantUrl && (
                      <div className="aspect-video bg-slate-950 rounded-xl overflow-hidden border border-slate-800">
                        <img src={loc.dayVariantUrl} alt={loc.name} className="w-full h-full object-cover" />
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
      {isCharModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-sm font-semibold text-slate-100">
                {editingCharId ? 'Edit Character in Production Bible' : 'Cast Character in Production Bible'}
              </h3>
              <button onClick={() => setIsCharModalOpen(false)} className="text-slate-400 hover:text-slate-200">
                <X className="w-4 h-4" />
              </button>
            </div>
            {renderModalError()}
            <form noValidate onSubmit={handleSaveCharacter} className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-300 mb-1">Character Name *</label>
                <input
                  data-testid="char-name-input"
                  type="text"
                  value={charForm.name}
                  onChange={(e) => setCharForm({ ...charForm, name: e.target.value })}
                  placeholder="e.g. Elena Vance"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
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
                <div>
                  <label className="block text-slate-300 mb-1">Visual Style</label>
                  <select
                    data-testid="char-style-select"
                    value={charForm.visualStyle}
                    onChange={(e) => setCharForm({ ...charForm, visualStyle: e.target.value as ProductionMedium })}
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100"
                  >
                    <option value={ProductionMedium.PHOTOREALISTIC_CINEMA}>Photorealistic Cinema</option>
                    <option value={ProductionMedium.ANIMATION_3D}>3D Animation</option>
                    <option value={ProductionMedium.ANIME_2D}>Anime 2D</option>
                    <option value={ProductionMedium.CARTOON_2D}>Cartoon 2D</option>
                    <option value={ProductionMedium.STOP_MOTION_CLAY}>Stop Motion Clay</option>
                    <option value={ProductionMedium.HYBRID_MIXED}>Hybrid Mixed</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-slate-300 mb-1">Prompt Consistency Tags</label>
                <textarea
                  data-testid="char-tags-input"
                  rows={2}
                  value={charForm.promptTags}
                  onChange={(e) => setCharForm({ ...charForm, promptTags: e.target.value })}
                  placeholder="Asian female, mid-30s, sharp jawline, leather trench coat"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100"
                />
              </div>

              {/* AI Portrait Generation + Direct MinIO Upload */}
              <div className="p-3 bg-slate-950/70 border border-slate-800 rounded-xl space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-slate-300">Character Portrait & Turnaround Media</span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      data-testid="char-model-override-input"
                      value={imageModelOverride}
                      onChange={(e) => setImageModelOverride(e.target.value)}
                      placeholder="Model override (optional)"
                      className="w-40 px-2 py-1 bg-slate-900 border border-slate-700 rounded-lg text-slate-200 text-[10px] font-mono"
                    />
                    <button
                      type="button"
                      data-testid="generate-char-portrait-btn"
                      disabled={isGeneratingImage}
                      onClick={() =>
                        handleGenerateAiImage(
                          `${charForm.name} ${charForm.role} ${charForm.promptTags}`,
                          '1:1',
                          (url) => setCharForm((prev) => ({ ...prev, frontReferenceUrl: url })),
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-violet-600/30 hover:bg-violet-600/50 border border-violet-500/40 text-violet-200 rounded-lg text-[11px] font-semibold disabled:opacity-50"
                    >
                      {isGeneratingImage ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                      Generate Portrait via AI
                    </button>
                    <button
                      type="button"
                      data-testid="char-external-bridge-btn"
                      onClick={() =>
                        setBridgeTarget({
                          targetType: 'CHARACTER_FRONT',
                          targetId: editingCharId || undefined,
                          targetLabel: charForm.name || 'Character Portrait',
                          subject: charForm.name || 'Character',
                          roleOrScene: charForm.role,
                          visualStyle: charForm.visualStyle,
                          aspectRatio: '1:1',
                          consistencyTags: charForm.promptTags,
                        })
                      }
                      className="inline-flex items-center gap-1 px-2 py-1 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-cyan-300 rounded-lg text-[10px] font-semibold"
                    >
                      <ExternalLink className="w-3 h-3" /> Bridge
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Front Ref</label>
                    <input
                      data-testid="char-front-url-input"
                      type="url"
                      value={charForm.frontReferenceUrl}
                      onChange={(e) => setCharForm({ ...charForm, frontReferenceUrl: e.target.value })}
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
                          handleUploadImage(e.target.files?.[0], 'characters', (url) =>
                            setCharForm((prev) => ({ ...prev, frontReferenceUrl: url })),
                          )
                        }
                      />
                    </label>
                    <button
                      type="button"
                      data-testid="char-front-bridge-btn"
                      onClick={() =>
                        setBridgeTarget({
                          targetType: 'CHARACTER_FRONT',
                          targetId: editingCharId || undefined,
                          targetLabel: charForm.name || 'Character Portrait',
                          subject: charForm.name || 'Character',
                          roleOrScene: charForm.role,
                          visualStyle: charForm.visualStyle,
                          aspectRatio: '1:1',
                          consistencyTags: charForm.promptTags,
                        })
                      }
                      className="mt-1 inline-flex items-center gap-1 px-2 py-1 bg-slate-900 hover:bg-slate-800 border border-slate-700 text-cyan-300 rounded text-[10px] font-semibold w-full justify-center"
                    >
                      <ExternalLink className="w-2.5 h-2.5" /> Bridge
                    </button>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Side 90° Ref</label>
                    <input
                      type="url"
                      value={charForm.sideReferenceUrl}
                      onChange={(e) => setCharForm({ ...charForm, sideReferenceUrl: e.target.value })}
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
                          handleUploadImage(e.target.files?.[0], 'characters', (url) =>
                            setCharForm((prev) => ({ ...prev, sideReferenceUrl: url })),
                          )
                        }
                      />
                    </label>
                    <button
                      type="button"
                      data-testid="char-side-bridge-btn"
                      onClick={() =>
                        setBridgeTarget({
                          targetType: 'CHARACTER_SIDE',
                          targetId: editingCharId || undefined,
                          targetLabel: charForm.name || 'Character Portrait',
                          subject: charForm.name || 'Character',
                          roleOrScene: charForm.role,
                          visualStyle: charForm.visualStyle,
                          aspectRatio: '1:1',
                          consistencyTags: charForm.promptTags,
                        })
                      }
                      className="mt-1 inline-flex items-center gap-1 px-2 py-1 bg-slate-900 hover:bg-slate-800 border border-slate-700 text-cyan-300 rounded text-[10px] font-semibold w-full justify-center"
                    >
                      <ExternalLink className="w-2.5 h-2.5" /> Bridge
                    </button>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Back Ref</label>
                    <input
                      type="url"
                      value={charForm.backReferenceUrl}
                      onChange={(e) => setCharForm({ ...charForm, backReferenceUrl: e.target.value })}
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
                          handleUploadImage(e.target.files?.[0], 'characters', (url) =>
                            setCharForm((prev) => ({ ...prev, backReferenceUrl: url })),
                          )
                        }
                      />
                    </label>
                    <button
                      type="button"
                      data-testid="char-back-bridge-btn"
                      onClick={() =>
                        setBridgeTarget({
                          targetType: 'CHARACTER_BACK',
                          targetId: editingCharId || undefined,
                          targetLabel: charForm.name || 'Character Portrait',
                          subject: charForm.name || 'Character',
                          roleOrScene: charForm.role,
                          visualStyle: charForm.visualStyle,
                          aspectRatio: '1:1',
                          consistencyTags: charForm.promptTags,
                        })
                      }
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
                  onClick={() => setIsCharModalOpen(false)}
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
        </div>
      )}

      {/* Location Modal (Create / Edit) */}
      {isLocModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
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
                  onChange={(e) => setLocForm({ ...locForm, name: e.target.value })}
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
              <div className="p-3 bg-slate-950/70 border border-slate-800 rounded-xl space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-slate-300">Concept Art Reference</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isGeneratingImage}
                      onClick={() =>
                        handleGenerateAiImage(
                          `${locForm.name}, ${locForm.atmosphere}`,
                          '16:9',
                          (url) => setLocForm((prev) => ({ ...prev, dayVariantUrl: url })),
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-violet-600/30 hover:bg-violet-600/50 border border-violet-500/40 text-violet-200 rounded-lg text-[11px] font-semibold"
                    >
                      <Sparkles className="w-3 h-3" /> AI Concept Art
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setBridgeTarget({
                          targetType: 'LOCATION',
                          targetId: editingLocId || undefined,
                          targetLabel: locForm.name || 'Location Concept',
                          subject: locForm.name || 'Location',
                          roleOrScene: locForm.atmosphere,
                          visualStyle: locForm.visualStyle,
                          aspectRatio: project?.aspectRatio || '16:9',
                          consistencyTags: locForm.promptTags,
                        })
                      }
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
                        onChange={(e) =>
                          handleUploadImage(e.target.files?.[0], 'locations', (url) =>
                            setLocForm((prev) => ({ ...prev, dayVariantUrl: url })),
                          )
                        }
                      />
                    </label>
                  </div>
                </div>
                <input
                  type="url"
                  value={locForm.dayVariantUrl}
                  onChange={(e) => setLocForm({ ...locForm, dayVariantUrl: e.target.value })}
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
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-lg w-full p-6 space-y-4">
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
                  onChange={(e) => setPropForm({ ...propForm, name: e.target.value })}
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
              <div className="p-3 bg-slate-950/70 border border-slate-800 rounded-xl space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-slate-300">Prop Reference Image</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setBridgeTarget({
                          targetType: 'PROP',
                          targetId: editingPropId || undefined,
                          targetLabel: propForm.name || 'Prop Reference',
                          subject: propForm.name || 'Prop',
                          roleOrScene: propForm.description,
                          aspectRatio: '1:1',
                          consistencyTags: propForm.promptTags,
                        })
                      }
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
                        onChange={(e) =>
                          handleUploadImage(e.target.files?.[0], 'props', (url) =>
                            setPropForm((prev) => ({ ...prev, referenceUrl: url })),
                          )
                        }
                      />
                    </label>
                  </div>
                </div>
                <input
                  type="url"
                  value={propForm.referenceUrl}
                  onChange={(e) => setPropForm({ ...propForm, referenceUrl: e.target.value })}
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
      {isVoiceModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-sm font-semibold text-slate-100">
                {editingVoiceId ? 'Edit Voice Profile' : 'Cast Voice Profile'}
              </h3>
              <button onClick={() => setIsVoiceModalOpen(false)} className="text-slate-400 hover:text-slate-200">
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
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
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
        </div>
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
