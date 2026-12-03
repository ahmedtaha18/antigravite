// =============================================================
// CINECRAFT STUDIO - TYPESCRIPT CONTRACT INTERFACES & ENUMS
// =============================================================

export enum UserRole {
  ADMIN = 'ADMIN',
  DIRECTOR = 'DIRECTOR',
  EDITOR = 'EDITOR',
  VIEWER = 'VIEWER',
}

export interface User {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  createdAt: string;
  updatedAt: string;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

export interface AuthResponse {
  user: User;
  tokens: AuthTokens;
}

export enum ProductionMedium {
  PHOTOREALISTIC_CINEMA = 'PHOTOREALISTIC_CINEMA',
  ANIMATION_3D = 'ANIMATION_3D',
  ANIME_2D = 'ANIME_2D',
  CARTOON_2D = 'CARTOON_2D',
  STOP_MOTION_CLAY = 'STOP_MOTION_CLAY',
  HYBRID_MIXED = 'HYBRID_MIXED',
}

export enum AspectRatio {
  CINEMASCOPE_239 = 'CINEMASCOPE_239', // 2.39:1
  WIDESCREEN_169 = 'WIDESCREEN_169',   // 16:9
  VERTICAL_916 = 'VERTICAL_916',       // 9:16
  ACADEMY_43 = 'ACADEMY_43',           // 4:3
}

export interface ProjectMember {
  id: string;
  userId: string;
  projectId: string;
  role: UserRole;
  user?: User;
}

export interface ProjectVersion {
  id: string;
  projectId: string;
  versionTag: string;
  description?: string;
  snapshot: any;
  createdAt: string;
}

export interface Project {
  id: string;
  title: string;
  genre: string;
  logline?: string;
  aspectRatio: AspectRatio;
  productionMedium: ProductionMedium;
  presetId?: string;
  masterColorLut: string;
  budgetCapUSD: number | string;
  currentSpendUSD: number | string;
  createdAt: string;
  updatedAt: string;
  members?: ProjectMember[];
  versions?: ProjectVersion[];
  _count?: {
    scenes: number;
    characters: number;
    locations: number;
    props: number;
    mediaAssets: number;
  };
}

export interface SmartPreset {
  id: string;
  name: string;
  description: string;
  aspectRatio: AspectRatio;
  productionMedium: ProductionMedium;
  recommendedEngines: {
    llm: string;
    image: string;
    video: string;
    dialogue: string;
    foley: string;
    score: string;
  };
  audioMixDefaults: {
    dialogueDb: number;
    ambienceDb: number;
    foleyDb: number;
    musicDb: number;
  };
}

export enum VoiceCategory {
  HUMAN = 'HUMAN',
  ANIMAL = 'ANIMAL',
  CREATURE = 'CREATURE',
}

export enum VoiceAgeGroup {
  CHILD = 'CHILD',
  TEEN = 'TEEN',
  YOUNG_ADULT = 'YOUNG_ADULT',
  MIDDLE_AGED = 'MIDDLE_AGED',
  ELDERLY = 'ELDERLY',
  NOT_APPLICABLE = 'NOT_APPLICABLE',
}

export enum VocalStyle {
  NATURALISTIC_REALISM = 'NATURALISTIC_REALISM',
  THEATRICAL_CARTOON = 'THEATRICAL_CARTOON',
  EXPRESSIVE_ANIME = 'EXPRESSIVE_ANIME',
}

export interface AuditionTakeItem {
  id: string;
  s3Key: string;
  audioUrl: string;
  voiceName: string;
  accent?: string;
  emotion?: string;
  pacing?: string;
  durationSec: number;
  waveformBars: number[];
  estimatedWpm: number;
  createdAt?: string;
}

export interface VoiceProfile {
  id: string;
  userId: string;
  name: string;
  category: VoiceCategory;
  ageGroup: VoiceAgeGroup;
  gender?: string;
  language: string;
  dialect?: string;
  vocalStyle: VocalStyle;
  vocalTraits?: string;
  cleanVocalTraits?: string;
  castingConfig?: {
    preferredVoiceName?: string;
    accent?: string;
    customAccent?: string;
    emotion?: string;
    pacing?: string;
    subtextNote?: string;
  };
  auditionHistory?: AuditionTakeItem[];
  providerVoiceMappings?: Record<string, string>;
  cloneSampleAssetId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface VisualIdentityInfo {
  seed: number;
  visualSignature: string;
  lastProvider: string | null;
  lastModel: string | null;
  origin?: string | null;
  ageGroup?: string | null;
  gender?: string | null;
  medium?: string | null;
}

export interface FrontCandidateItem {
  index: 0 | 1 | 2;
  archetypeLabel?: string;
  imageUrl: string;
  s3Key: string | null;
  seed: number;
  providerUsed: string;
  modelUsed: string;
}

export interface Character {
  id: string;
  userId: string;
  name: string;
  role: string;
  bio?: string;
  promptTags: string;
  cleanPromptTags?: string;
  origin?: string | null;
  ageGroup?: string | null;
  gender?: string | null;
  medium?: string | null;
  visualIdentity?: VisualIdentityInfo;
  visualStyle?: ProductionMedium;
  frontReferenceUrl?: string;
  sideReferenceUrl?: string;
  backReferenceUrl?: string;
  loraToken?: string;
  seedLock?: string | number;
  voiceId?: string;
  voiceName?: string;
  defaultVoiceProfileId?: string;
  voiceProfile?: VoiceProfile;
  avatarUrl?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Location {
  id: string;
  userId: string;
  name: string;
  atmosphere: string;
  promptTags: string;
  visualStyle?: ProductionMedium;
  acousticProfile?: {
    roomTone?: string;
    weatherTags?: string[];
    reverbProfile?: string;
  };
  dayVariantUrl?: string;
  nightVariantUrl?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Prop {
  id: string;
  userId: string;
  name: string;
  description: string;
  promptTags: string;
  referenceUrl?: string;
  createdAt: string;
  updatedAt: string;
}

export enum AssetType {
  IMAGE_KEYFRAME = 'IMAGE_KEYFRAME',
  VIDEO_CLIP = 'VIDEO_CLIP',
  AUDIO_VOICEOVER = 'AUDIO_VOICEOVER',
  AUDIO_FOLEY = 'AUDIO_FOLEY',
  AUDIO_MUSIC = 'AUDIO_MUSIC',
  RENDERED_MASTER = 'RENDERED_MASTER',
}

export enum AssetOrigin {
  AI_GENERATED = 'AI_GENERATED',
  USER_UPLOAD = 'USER_UPLOAD',
}

export enum StemCategory {
  IMAGE = 'IMAGE',
  VIDEO = 'VIDEO',
  DIALOGUE_TTS = 'DIALOGUE_TTS',
  ANIMAL_CREATURE_SFX = 'ANIMAL_CREATURE_SFX',
  AMBIENCE_NATURE = 'AMBIENCE_NATURE',
  FOLEY_ACTION = 'FOLEY_ACTION',
  SCORE_MUSIC = 'SCORE_MUSIC',
  VOCAL_SONG = 'VOCAL_SONG',
}

export interface MediaAsset {
  id: string;
  projectId: string;
  shotId?: string;
  assetType: AssetType;
  origin: AssetOrigin;
  stemCategory: StemCategory;
  s3Bucket: string;
  s3Key: string;
  publicUrl: string;
  mimeType: string;
  fileSizeBytes: number | string;
  durationSec?: number;
  width?: number;
  height?: number;
  fps?: number;
  thumbnailAssetId?: string;
  metadata?: any;
  createdAt: string;
}

export enum ContinuousMotionMode {
  RECURSIVE_LAST_FRAME = 'RECURSIVE_LAST_FRAME',
  MATCH_ON_ACTION = 'MATCH_ON_ACTION',
  WHIP_PAN = 'WHIP_PAN',
}

export type CameraAngle =
  | 'WIDE_ESTABLISHING'
  | 'MEDIUM'
  | 'CLOSE_UP'
  | 'OVER_THE_SHOULDER'
  | 'INSERT_DETAIL'
  | 'EXTREME_CLOSE_UP'
  | 'DUTCH_TILT';

export interface ShotSegment {
  id: string;
  takeId: string;
  segmentIndex: number;
  durationSec: number;
  mediaAssetId?: string;
  mediaAsset?: MediaAsset;
  status: JobStatus;
  lastFrameAssetId?: string;
  prompt?: string;
  costUSD: number | string;
  createdAt: string;
}

export interface ShotTake {
  id: string;
  shotId: string;
  takeNumber: number;
  label?: string;
  stemCategory: StemCategory;
  origin: AssetOrigin;
  mediaAssetId: string;
  mediaAsset: MediaAsset;
  isActive: boolean;
  generationParams?: any;
  segments?: ShotSegment[];
  createdAt: string;
}

export interface Shot {
  id: string;
  sceneId: string;
  shotOrder: number;
  segmentLabel: string;
  durationSec: number;
  cameraMovement: string;
  cameraAngle?: string;
  screenPosition?: string;
  eyelineDirection?: string;
  emotionDirection?: string;
  continuousMode: ContinuousMotionMode;
  refinedPrompt: string;
  compiledPrompt?: string;
  spokenDialogue?: string;
  locationId?: string | null;
  characterIds?: string[];
  propIds?: string[];
  voiceProfileId?: string | null;
  selectedAssetId?: string;
  soundCues?: {
    ambience?: string;
    foley?: string;
    music?: string;
  };
  takes?: ShotTake[];
  createdAt: string;
  updatedAt: string;
}

export interface Scene {
  id: string;
  projectId: string;
  sceneNumber: number;
  heading: string;
  visualDescription: string;
  dialogue: string;
  targetDurationSec: number;
  productionMedium?: ProductionMedium;
  lookBible?: any;
  ambienceCue?: string;
  foleyCue?: string;
  musicCue?: string;
  characterId?: string;
  character?: Character;
  locationId?: string;
  location?: Location;
  shots?: Shot[];
  createdAt: string;
  updatedAt: string;
}

export enum TrackType {
  VIDEO_V1 = 'VIDEO_V1',
  VIDEO_V2 = 'VIDEO_V2',
  VIDEO_V2_OVERLAY = 'VIDEO_V2_OVERLAY',
  AUDIO_A1 = 'AUDIO_A1',
  AUDIO_A1_DIALOGUE = 'AUDIO_A1_DIALOGUE',
  AUDIO_A2 = 'AUDIO_A2',
  AUDIO_A2_MUSIC = 'AUDIO_A2_MUSIC',
  AUDIO_A3 = 'AUDIO_A3',
  AUDIO_A3_SFX_FOLEY = 'AUDIO_A3_SFX_FOLEY',
  AUDIO_A4_AMBIENCE = 'AUDIO_A4_AMBIENCE',
  SUBTITLE_SUB = 'SUBTITLE_SUB',
  CUSTOM = 'CUSTOM',
}

export enum EqPreset {
  FLAT = 'FLAT',
  DIALOGUE_CLARITY = 'DIALOGUE_CLARITY',
  TELEPHONE_RADIO = 'TELEPHONE_RADIO',
  CAVE_REVERB = 'CAVE_REVERB',
}

export enum ClipType {
  MEDIA = 'MEDIA',
  TEXT_CARD = 'TEXT_CARD',
}

export enum EndBehavior {
  CUT_TO_GAP = 'CUT_TO_GAP',
  HOLD_LAST_FRAME = 'HOLD_LAST_FRAME',
  PING_PONG_LOOP = 'PING_PONG_LOOP',
  AUTO_SPEED_FIT = 'AUTO_SPEED_FIT',
}

export enum TransitionType {
  NONE = 'NONE',
  CUT = 'CUT',
  CROSS_DISSOLVE = 'CROSS_DISSOLVE',
  FADE_BLACK = 'FADE_BLACK',
  DIP_WHITE = 'DIP_WHITE',
}

export interface TimelineClip {
  id: string;
  trackId: string;
  mediaAssetId?: string;
  mediaAsset?: MediaAsset;
  clipType: ClipType;
  textContent?: string;
  fontFamily?: string;
  fontSize?: number;
  fontColor?: string;
  boxColor?: string;
  textPosition?: string;
  startTimelineSec: number;
  endTimelineSec: number;
  trimInSec: number;
  trimOutSec?: number;
  inPointSec: number;
  outPointSec?: number;
  jCutOffsetSec: number;
  lCutOffsetSec: number;
  endBehavior: EndBehavior;
  volumeDb: number;
  fadeInSec: number;
  fadeOutSec: number;
  volumeKeyframes?: Array<{ timeSec: number; volumeDb: number }>;
  duckingAmountDB: number;
  playbackSpeed: number;
  overlayTransform?: { x: number; y: number; scale: number; opacity: number };
  kenBurnsConfig?: { type: string; startScale: number; endScale: number };
  transitionType: TransitionType;
  transitionDurationSec: number;
}

export interface UpdateClipPayload extends Partial<TimelineClip> {
  trackId?: string;
  startTimeSec?: number;
  trimInSec?: number;
  trimOutSec?: number;
  durationSec?: number;
}

export interface TimelineTrack {
  id: string;
  projectId: string;
  name?: string;
  trackType: TrackType;
  trackOrder: number;
  isMuted: boolean;
  isSolo: boolean;
  isLocked: boolean;
  volume: number;
  trackGainDb: number;
  eqPreset: EqPreset;
  clips?: TimelineClip[];
}

export interface TimelineMarker {
  id: string;
  projectId: string;
  timeSec: number;
  label: string;
  color: string;
  note?: string;
  isResolved: boolean;
  createdAt: string;
}

export interface TimelineSubtitle {
  id: string;
  projectId: string;
  startTimeSec: number;
  endTimeSec: number;
  text: string;
  speakerName?: string;
  style?: {
    fontFamily?: string;
    fontSize?: number;
    primaryColor?: string;
    boxColor?: string;
    verticalPosition?: string;
  };
}

export interface TimelineState {
  projectId: string;
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  markers: TimelineMarker[];
  subtitles: TimelineSubtitle[];
  durationSec: number;
}

export interface QcIssue {
  severity: 'INFO' | 'WARNING' | 'ERROR';
  code: string;
  message: string;
  trackId?: string;
  clipId?: string;
  timeSec?: number;
}

export interface QcReport {
  canExport: boolean;
  totalDurationSec: number;
  totalClipsCount: number;
  issuesCount: number;
  hasErrors: boolean;
  issues: QcIssue[];
  masteringProfile?: Record<string, any> | null;
  masterColorLut?: string | null;
  projectDiagnostics?: {
    projectAspectRatio: string;
    totalShots: number;
    shotsWithVisuals: number;
    scriptedDialogueShots: number;
    shotsWithAudio: number;
    latestMasterRender: {
      exportId: string;
      outputUrl: string;
      reachable: boolean;
      httpStatus: number | string;
      fileSizeBytes: number | null;
    } | null;
  };
}

export enum ExportPreset {
  DRAFT_480P_FAST = 'DRAFT_480P_FAST',
  PREVIEW_ANIMATIC_720P = 'PREVIEW_ANIMATIC_720P',
  WEB_MASTER_1080P = 'WEB_MASTER_1080P',
  CINEMA_MASTER_4K = 'CINEMA_MASTER_4K',
  SOCIAL_VERTICAL_9_16 = 'SOCIAL_VERTICAL_9_16',
  AUDIO_STEMS_BUNDLE = 'AUDIO_STEMS_BUNDLE',
  NLE_TIMELINE_INTERCHANGE = 'NLE_TIMELINE_INTERCHANGE',
}

export enum ExportStatus {
  QUEUED = 'QUEUED',
  RUNNING_QC = 'RUNNING_QC',
  CONFORMING_MEDIA = 'CONFORMING_MEDIA',
  RENDERING_SCENES = 'RENDERING_SCENES',
  GRADING_COLOR = 'GRADING_COLOR',
  MIXING_AUDIO = 'MIXING_AUDIO',
  MUXING_MASTER = 'MUXING_MASTER',
  UPLOADING_ARTIFACTS = 'UPLOADING_ARTIFACTS',
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED',
  CANCELLED = 'CANCELLED',
}

export enum ColorGradePreset {
  NONE = 'NONE',
  CINEMATIC_TEAL_ORANGE = 'CINEMATIC_TEAL_ORANGE',
  WARM_FILM_35MM = 'WARM_FILM_35MM',
  NOIR_MONOCHROME = 'NOIR_MONOCHROME',
  VIBRANT_ANIMATION = 'VIBRANT_ANIMATION',
}

export enum LoudnessNorm {
  NONE = 'NONE',
  EBU_R128_WEB = 'EBU_R128_WEB',
  EBU_R128_CINEMA = 'EBU_R128_CINEMA',
}

export enum SubtitleExportMode {
  NONE = 'NONE',
  SIDECAR_SRT = 'SIDECAR_SRT',
  SOFT_SUBTITLE_TRACK = 'SOFT_SUBTITLE_TRACK',
  BURNED_IN = 'BURNED_IN',
}

export interface ExportJob {
  id: string;
  projectId: string;
  userId: string;
  exportPreset: ExportPreset;
  status: ExportStatus;
  progress: number;
  colorGradePreset: ColorGradePreset;
  cinemaLetterbox: boolean;
  autoDuckingEnabled: boolean;
  loudnessNorm: LoudnessNorm;
  subtitleMode: SubtitleExportMode;
  outputMediaAssetId?: string;
  outputUrl?: string;
  outputSizeBytes?: number | string;
  durationSec?: number;
  qcReport?: QcReport;
  errorMessage?: string;
  artifacts?: {
    stems?: Array<{ category: string; url: string }>;
    edlUrl?: string;
    fcpxmlUrl?: string;
  };
  createdAt: string;
  updatedAt: string;
}

export enum ProviderType {
  OPENAI = 'OPENAI',
  GEMINI = 'GEMINI',
  ANTHROPIC = 'ANTHROPIC',
  ELEVENLABS = 'ELEVENLABS',
  CARTESIA = 'CARTESIA',
  RUNWAY = 'RUNWAY',
  LUMA = 'LUMA',
  KLING = 'KLING',
  SYNC_LABS = 'SYNC_LABS',
  SUNO = 'SUNO',
  UDIO = 'UDIO',
  FAL_AI = 'FAL_AI',
  OPENROUTER = 'OPENROUTER',
  REPLICATE = 'REPLICATE',
  HUGGINGFACE = 'HUGGINGFACE',
  CUSTOM_COMPATIBLE = 'CUSTOM_COMPATIBLE',
}

export enum ProviderCategory {
  LLM_SCRIPT = 'LLM_SCRIPT',
  IMAGE_GENERATION = 'IMAGE_GENERATION',
  VIDEO_GENERATION = 'VIDEO_GENERATION',
  AUDIO_SPEECH = 'AUDIO_SPEECH',
  AUDIO_MUSIC = 'AUDIO_MUSIC',
  AUDIO_FOLEY = 'AUDIO_FOLEY',
  LIP_SYNC = 'LIP_SYNC',
}

export interface AutoHealedInfo {
  fromModel: string;
  toModel: string;
  healedAt: string;
}

export interface UserCredential {
  id: string;
  userId: string;
  provider: ProviderType;
  label: string;
  maskedKeyHint: string;
  endpointUrl?: string;
  defaultModel?: string;
  lastVerifiedModel?: string;
  priority?: number;
  capabilityHealth?: Record<string, any> | null;
  monthlyBudgetUsd?: number | string;
  initialBalanceUsd?: number | string;
  currentSpendUsd: number | string;
  liveRemainingBalanceUsd?: number | string;
  lowBalanceAlertUsd?: number | string;
  isActive: boolean;
  lastVerifiedAt?: string;
  lastBalanceSyncAt?: string;
  createdAt: string;
}

export enum JobType {
  AI_SCRIPT_GENERATION = 'AI_SCRIPT_GENERATION',
  AI_PROMPT_ENHANCE = 'AI_PROMPT_ENHANCE',
  AI_IMAGE_GENERATION = 'AI_IMAGE_GENERATION',
  AI_VIDEO_GENERATION = 'AI_VIDEO_GENERATION',
  AI_AUDIO_SPEECH = 'AI_AUDIO_SPEECH',
  AI_AUDIO_FOLEY = 'AI_AUDIO_FOLEY',
  AI_AUDIO_MUSIC = 'AI_AUDIO_MUSIC',
  AI_LIP_SYNC = 'AI_LIP_SYNC',
  AI_VIDEO_EXTEND = 'AI_VIDEO_EXTEND',
  AI_SEGMENT_RETRY = 'AI_SEGMENT_RETRY',
  MEDIA_INSPECT_CONFIRM = 'MEDIA_INSPECT_CONFIRM',
  FFMPEG_MASTER_RENDER = 'FFMPEG_MASTER_RENDER',
}

export enum JobStatus {
  QUEUED = 'QUEUED',
  PROCESSING = 'PROCESSING',
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED',
}

export interface Job {
  id: string;
  projectId: string;
  jobType: JobType;
  status: JobStatus;
  progress: number;
  providerName: string;
  inputPayload: any;
  outputResult?: any;
  errorMessage?: string;
  costUSD: number | string;
  createdAt: string;
  updatedAt: string;
}

export interface FinOpsUsageOverview {
  globalTotalSpendUSD: number;
  activeCredentialsCount: number;
  totalProjectsCount: number;
  credentials: UserCredential[];
  breakdownByProvider: Record<string, number>;
  breakdownByStemCategory: Record<string, number>;
  recentGlobalLogs: Array<{
    id: string;
    projectId: string;
    providerName: string;
    operation: string;
    stemCategory: string;
    totalCostUSD: number;
    createdAt: string;
  }>;
}

export interface ProjectFinOpsUsage {
  projectId: string;
  budget: {
    budgetCapUSD: number;
    currentSpendUSD: number;
    remainingUSD: number;
    utilizationPercent: number;
    alertStatus: 'NORMAL' | 'WARNING' | 'EXCEEDED';
  };
  breakdowns: {
    byProvider: Record<string, number>;
    byStemCategory: Record<string, number>;
  };
  recentLogs: Array<{
    id: string;
    providerName: string;
    operation: string;
    stemCategory: string;
    unitsUsed: number;
    totalCostUSD: number;
    createdAt: string;
  }>;
}

export type FlowAutopilotState = 'connected' | 'awaiting_login' | 'launching' | 'disconnected';

export interface FlowAutopilotStatus {
  connected: boolean;
  state?: FlowAutopilotState;
  busy: boolean;
  visible: boolean;
  currentStep: string | null;
  lastError: string | null;
  lastVerifiedAt?: string;
}
