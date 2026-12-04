// =============================================================
// CINECRAFT STUDIO - CENTRALIZED STRICTLY TYPED API CLIENT
// =============================================================

export interface WatchIngestStatus {
  enabled: boolean;
  watchDir: string;
  activeTarget: {
    projectId: string;
    targetType: 'CHARACTER_FRONT' | 'CHARACTER_SIDE' | 'CHARACTER_BACK' | 'LOCATION' | 'PROP' | 'VOICE_PROFILE' | 'SHOT' | 'MEDIA_BIN';
    targetId?: string;
    targetLabel?: string;
    sourceTool?: string;
  } | null;
  recentIngests: Array<{
    id: string;
    filename: string;
    mimeType: string;
    fileSizeBytes: number;
    publicUrl: string;
    s3Key: string;
    mediaAssetId: string | null;
    boundTarget: {
      projectId: string;
      targetType: string;
      targetId?: string;
      targetLabel?: string;
    } | null;
    sourceTool: string;
    ingestedAt: string;
  }>;
  recentErrors: Array<{ filename: string; error: string; failedAt: string }>;
}

import {
  User,
  AuthResponse,
  Project,
  SmartPreset,
  ProjectMember,
  ProjectVersion,
  Character,
  Location,
  Prop,
  VoiceProfile,
  MediaAsset,
  Scene,
  Shot,
  ShotTake,
  TimelineState,
  TimelineTrack,
  TimelineClip,
  UpdateClipPayload,
  TimelineMarker,
  TimelineSubtitle,
  QcReport,
  ExportJob,
  Job,
  UserCredential,
  FinOpsUsageOverview,
  ProjectFinOpsUsage,
  ProviderType,
  ProviderCategory,
  ProductionMedium,
  ExportPreset,
  ColorGradePreset,
  LoudnessNorm,
  SubtitleExportMode,
  TrackType,
  EqPreset,
  ClipType,
  FlowAutopilotStatus,
} from '../types';

export class ApiError extends Error {
  statusCode: number;
  data: any;
  isMissingCredential?: boolean;
  missingProvider?: ProviderType;

  constructor(message: string, statusCode: number, data?: any) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
    this.data = data;

    // Detect missing credential errors to trigger quick modal
    const lower = message.toLowerCase();
    if (
      lower.includes('no active api key') ||
      lower.includes('credential required') ||
      lower.includes('missing provider key') ||
      lower.includes('missing credential')
    ) {
      this.isMissingCredential = true;
      for (const p of Object.values(ProviderType)) {
        if (message.toUpperCase().includes(p)) {
          this.missingProvider = p as ProviderType;
          break;
        }
      }
    }
  }
}

// Global missing credential event listener callback
type MissingCredentialListener = (provider?: ProviderType) => void;
const missingCredentialListeners: Set<MissingCredentialListener> = new Set();

export function onMissingCredential(listener: MissingCredentialListener) {
  missingCredentialListeners.add(listener);
  return () => missingCredentialListeners.delete(listener);
}

function notifyMissingCredential(provider?: ProviderType) {
  missingCredentialListeners.forEach((l) => l(provider));
}

class ApiClient {
  private baseUrl: string;

  constructor() {
    this.baseUrl = import.meta.env.VITE_API_URL || 'http://localhost:4000/api/v1';
  }

  setBaseUrl(url: string) {
    this.baseUrl = url;
  }

  getBaseUrl() {
    return this.baseUrl;
  }

  private getAccessToken(): string | null {
    return localStorage.getItem('cinecraft_access_token');
  }

  private getRefreshToken(): string | null {
    return localStorage.getItem('cinecraft_refresh_token');
  }

  setTokens(tokens: { accessToken: string; refreshToken: string }) {
    localStorage.setItem('cinecraft_access_token', tokens.accessToken);
    localStorage.setItem('cinecraft_refresh_token', tokens.refreshToken);
  }

  clearTokens() {
    localStorage.removeItem('cinecraft_access_token');
    localStorage.removeItem('cinecraft_refresh_token');
  }

  private async request<T>(
    endpoint: string,
    options: RequestInit & { timeoutMs?: number } = {},
    retryOnAuth = true,
  ): Promise<T> {
    const url = `${this.baseUrl}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;
    const token = this.getAccessToken();
    const { timeoutMs, signal: externalSignal, ...fetchOptions } = options;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(fetchOptions.headers as Record<string, string>),
    };

    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    let timeoutController: AbortController | undefined;
    let effectiveSignal = externalSignal;
    const onExternalAbort = () => timeoutController?.abort();

    if (timeoutMs && timeoutMs > 0) {
      timeoutController = new AbortController();
      if (externalSignal) {
        if (externalSignal.aborted) {
          timeoutController.abort();
        } else {
          externalSignal.addEventListener('abort', onExternalAbort, { once: true });
        }
      }
      timeoutId = setTimeout(() => timeoutController?.abort(), timeoutMs);
      effectiveSignal = timeoutController.signal;
    }

    let response: Response;
    try {
      response = await fetch(url, {
        ...fetchOptions,
        headers,
        signal: effectiveSignal,
      });
    } catch (err: any) {
      if (timeoutController?.signal.aborted && !externalSignal?.aborted) {
        throw new ApiError(`Request timed out after ${Math.round((timeoutMs || 0) / 1000)}s`, 408);
      }
      throw new ApiError(`Network error connecting to API: ${err.message}`, 0);
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
    }

    // Handle token refresh on 401
    if (response.status === 401 && retryOnAuth) {
      const refreshToken = this.getRefreshToken();
      if (refreshToken) {
        try {
          const refreshRes = await fetch(`${this.baseUrl}/auth/refresh`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ refreshToken }),
          });
          if (refreshRes.ok) {
            const data = await refreshRes.json();
            this.setTokens(data.tokens);
            return this.request<T>(endpoint, options, false);
          } else {
            this.clearTokens();
          }
        } catch {
          this.clearTokens();
        }
      } else {
        this.clearTokens();
      }
    }

    let resData: any = null;
    const text = await response.text();
    if (text) {
      try {
        resData = JSON.parse(text);
      } catch {
        resData = text;
      }
    }

    if (!response.ok) {
      const errorMsg =
        (Array.isArray(resData?.message)
          ? resData.message.join(', ')
          : resData?.message) ||
        resData?.error ||
        `HTTP Request Failed (${response.status})`;

      const apiErr = new ApiError(errorMsg, response.status, resData);
      if (apiErr.isMissingCredential) {
        notifyMissingCredential(apiErr.missingProvider);
      }
      throw apiErr;
    }

    return resData as T;
  }

  // -------------------------------------------------------------
  // AUTH
  // -------------------------------------------------------------
  async register(data: { email: string; password: string; fullName: string }): Promise<AuthResponse> {
    const res = await this.request<AuthResponse>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    this.setTokens(res.tokens);
    return res;
  }

  async login(data: { email: string; password: string }): Promise<AuthResponse> {
    const res = await this.request<AuthResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    this.setTokens(res.tokens);
    return res;
  }

  async getMe(): Promise<User> {
    return this.request<User>('/auth/me');
  }

  async logout(): Promise<void> {
    try {
      await this.request('/auth/logout', { method: 'POST' });
    } finally {
      this.clearTokens();
    }
  }

  // -------------------------------------------------------------
  // PROJECTS & VERSIONS
  // -------------------------------------------------------------
  async getPresets(): Promise<SmartPreset[]> {
    return this.request<SmartPreset[]>('/projects/presets');
  }

  async listProjects(): Promise<Project[]> {
    return this.request<Project[]>('/projects');
  }

  async getProject(id: string): Promise<Project> {
    return this.request<Project>(`/projects/${id}`);
  }

  async createProject(data: Partial<Project>): Promise<Project> {
    return this.request<Project>('/projects', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async updateProject(id: string, data: Partial<Project>): Promise<Project> {
    return this.request<Project>(`/projects/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  }

  async deleteProject(id: string): Promise<{ success: boolean }> {
    return this.request(`/projects/${id}`, { method: 'DELETE' });
  }

  async listProjectMembers(projectId: string): Promise<ProjectMember[]> {
    return this.request<ProjectMember[]>(`/projects/${projectId}/members`);
  }

  async addProjectMember(projectId: string, data: { email: string; role: string }): Promise<ProjectMember> {
    return this.request<ProjectMember>(`/projects/${projectId}/members`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async updateProjectMember(projectId: string, userId: string, data: { role: string }): Promise<ProjectMember> {
    return this.request<ProjectMember>(`/projects/${projectId}/members/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  }

  async removeProjectMember(projectId: string, userId: string): Promise<{ success: boolean }> {
    return this.request(`/projects/${projectId}/members/${userId}`, { method: 'DELETE' });
  }

  async listProjectVersions(projectId: string): Promise<ProjectVersion[]> {
    return this.request<ProjectVersion[]>(`/projects/${projectId}/versions`);
  }

  async createProjectVersion(projectId: string, data: { versionTag: string; description?: string }): Promise<ProjectVersion> {
    return this.request<ProjectVersion>(`/projects/${projectId}/versions`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async restoreProjectVersion(projectId: string, versionId: string): Promise<{ success: boolean; versionTag: string }> {
    return this.request(`/projects/${projectId}/versions/${versionId}/restore`, {
      method: 'POST',
    });
  }

  // -------------------------------------------------------------
  // VAULTS (CHARACTERS, LOCATIONS, PROPS, VOICES)
  // -------------------------------------------------------------
  async listCharacters(): Promise<Character[]> {
    return this.request<Character[]>('/vaults/characters');
  }

  async createCharacter(data: Partial<Character>): Promise<Character> {
    return this.request<Character>('/vaults/characters', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async updateCharacter(id: string, data: Partial<Character>): Promise<Character> {
    return this.request<Character>(`/vaults/characters/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  }

  async deleteCharacter(id: string): Promise<{ success: boolean }> {
    return this.request(`/vaults/characters/${id}`, { method: 'DELETE' });
  }

  async linkCharacterToProject(projectId: string, characterId: string): Promise<{ success: boolean }> {
    return this.request(`/projects/${projectId}/vaults/characters/${characterId}`, {
      method: 'POST',
    });
  }

  async unlinkCharacterFromProject(projectId: string, characterId: string): Promise<{ success: boolean }> {
    return this.request(`/projects/${projectId}/vaults/characters/${characterId}`, {
      method: 'DELETE',
    });
  }

  async listLocations(): Promise<Location[]> {
    return this.request<Location[]>('/vaults/locations');
  }

  async createLocation(data: Partial<Location>): Promise<Location> {
    return this.request<Location>('/vaults/locations', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async updateLocation(id: string, data: Partial<Location>): Promise<Location> {
    return this.request<Location>(`/vaults/locations/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  }

  async deleteLocation(id: string): Promise<{ success: boolean }> {
    return this.request(`/vaults/locations/${id}`, { method: 'DELETE' });
  }

  async linkLocationToProject(projectId: string, locationId: string): Promise<{ success: boolean }> {
    return this.request(`/projects/${projectId}/vaults/locations/${locationId}`, {
      method: 'POST',
    });
  }

  async unlinkLocationFromProject(projectId: string, locationId: string): Promise<{ success: boolean }> {
    return this.request(`/projects/${projectId}/vaults/locations/${locationId}`, {
      method: 'DELETE',
    });
  }

  async listProps(): Promise<Prop[]> {
    return this.request<Prop[]>('/vaults/props');
  }

  async createProp(data: Partial<Prop>): Promise<Prop> {
    return this.request<Prop>('/vaults/props', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async updateProp(id: string, data: Partial<Prop>): Promise<Prop> {
    return this.request<Prop>(`/vaults/props/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  }

  async deleteProp(id: string): Promise<{ success: boolean }> {
    return this.request(`/vaults/props/${id}`, { method: 'DELETE' });
  }

  async linkPropToProject(projectId: string, propId: string): Promise<{ success: boolean }> {
    return this.request(`/projects/${projectId}/vaults/props/${propId}`, {
      method: 'POST',
    });
  }

  async unlinkPropFromProject(projectId: string, propId: string): Promise<{ success: boolean }> {
    return this.request(`/projects/${projectId}/vaults/props/${propId}`, {
      method: 'DELETE',
    });
  }

  async listVoiceProfiles(): Promise<VoiceProfile[]> {
    return this.request<VoiceProfile[]>('/vaults/voices');
  }

  async createVoiceProfile(data: Partial<VoiceProfile>): Promise<VoiceProfile> {
    return this.request<VoiceProfile>('/vaults/voices', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async updateVoiceProfile(id: string, data: Partial<VoiceProfile>): Promise<VoiceProfile> {
    return this.request<VoiceProfile>(`/vaults/voices/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  }

  async deleteVoiceProfile(id: string): Promise<{ success: boolean }> {
    return this.request(`/vaults/voices/${id}`, { method: 'DELETE' });
  }

  async presignVaultUpload(data: {
    filename: string;
    mimeType: string;
    entityType: 'characters' | 'locations' | 'props' | 'voices' | 'assets';
  }): Promise<{ uploadUrl: string; s3Key: string; s3Bucket: string; publicUrl: string }> {
    return this.request('/vaults/presign-upload', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async uploadVaultFile(
    file: File,
    entityType: 'characters' | 'locations' | 'props' | 'voices' | 'assets',
  ): Promise<{ publicUrl: string; s3Key: string }> {
    const presign = await this.presignVaultUpload({
      filename: file.name,
      mimeType: file.type || 'application/octet-stream',
      entityType,
    });
    const uploadRes = await fetch(presign.uploadUrl, {
      method: 'PUT',
      body: file,
      headers: {
        'Content-Type': file.type || 'application/octet-stream',
      },
    });
    if (!uploadRes.ok) {
      throw new Error(`MinIO Vault upload failed (HTTP ${uploadRes.status}): ${await uploadRes.text()}`);
    }
    return { publicUrl: presign.publicUrl, s3Key: presign.s3Key };
  }

  async generateVaultImage(data: {
    prompt: string;
    aspectRatio?: string;
    provider?: string;
    credentialId?: string;
    modelId?: string;
  }): Promise<{ imageUrl: string; revisedPrompt: string; costUSD: number }> {
    return this.request('/vaults/generate-image', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  // -------------------------------------------------------------
  // HYBRID WATCH-FOLDER AUTO-INGEST
  // -------------------------------------------------------------
  async getWatchIngestStatus(): Promise<WatchIngestStatus> {
    return this.request<WatchIngestStatus>('/ingest/status');
  }

  async updateWatchIngestConfig(data: {
    enabled?: boolean;
    watchDir?: string;
    clearTarget?: boolean;
    activeTarget?: {
      projectId: string;
      targetType: 'CHARACTER_FRONT' | 'CHARACTER_SIDE' | 'CHARACTER_BACK' | 'LOCATION' | 'PROP' | 'VOICE_PROFILE' | 'SHOT' | 'MEDIA_BIN';
      targetId?: string;
      targetLabel?: string;
      sourceTool?: string;
    } | null;
  }): Promise<WatchIngestStatus> {
    return this.request<WatchIngestStatus>('/ingest/config', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async scanWatchIngest(): Promise<WatchIngestStatus & { ingestedThisScan: WatchIngestStatus['recentIngests'] }> {
    return this.request<WatchIngestStatus & { ingestedThisScan: WatchIngestStatus['recentIngests'] }>('/ingest/scan', {
      method: 'POST',
    });
  }

  // -------------------------------------------------------------
  // UNIVERSAL EXTERNAL MEDIA BIN & S3 DIRECT UPLOAD
  // -------------------------------------------------------------
  async presignUpload(projectId: string, data: { fileName?: string; filename?: string; mimeType: string; assetType?: string; stemCategory?: string }): Promise<{
    uploadUrl: string;
    s3Key: string;
    s3Bucket: string;
    publicUrl: string;
  }> {
    return this.request(`/projects/${projectId}/media/presign-upload`, {
      method: 'POST',
      body: JSON.stringify({
        filename: data.filename || data.fileName || 'asset.bin',
        mimeType: data.mimeType,
        stemCategory: data.stemCategory || 'VIDEO',
      }),
    });
  }

  async confirmUpload(projectId: string, data: {
    s3Key: string;
    mimeType: string;
    stemCategory?: string;
    fileSizeBytes: number;
    durationSec?: number;
    width?: number;
    height?: number;
    fps?: number;
    shotId?: string;
    assetType?: string;
  }): Promise<MediaAsset> {
    const payload: any = {
      s3Key: data.s3Key,
      mimeType: data.mimeType,
      stemCategory: data.stemCategory || 'VIDEO',
      fileSizeBytes: data.fileSizeBytes,
    };
    if (data.durationSec !== undefined) payload.durationSec = data.durationSec;
    if (data.width !== undefined) payload.width = data.width;
    if (data.height !== undefined) payload.height = data.height;
    if (data.fps !== undefined) payload.fps = data.fps;
    if (data.shotId !== undefined) payload.shotId = data.shotId;

    return this.request<MediaAsset>(`/projects/${projectId}/media/confirm`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async ingestExternal(projectId: string, data: { sourceUrl: string; assetType: string; stemCategory?: string; label?: string }): Promise<MediaAsset> {
    return this.request<MediaAsset>(`/projects/${projectId}/media/ingest-external`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async listProjectMedia(projectId: string): Promise<MediaAsset[]> {
    return this.request<MediaAsset[]>(`/projects/${projectId}/media`);
  }

  async deleteProjectMedia(projectId: string, mediaId: string): Promise<{ deleted: boolean; id: string; message: string }> {
    return this.request(`/projects/${projectId}/media/${mediaId}`, {
      method: 'DELETE',
    });
  }

  async importMediaAsTake(shotId: string, data: { mediaAssetId: string; label?: string; activate?: boolean }): Promise<ShotTake> {
    return this.request<ShotTake>(`/shots/${shotId}/takes/import`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  /**
   * Performs direct binary upload to MinIO/S3 using presigned PUT URL
   */
  async uploadFileToMinIO(file: File, projectId: string, assetType: string, stemCategory?: string): Promise<MediaAsset> {
    // 1. Get Presigned URL
    const presign = await this.presignUpload(projectId, {
      filename: file.name,
      mimeType: file.type || 'application/octet-stream',
      stemCategory,
    });

    // 2. Direct HTTP PUT to MinIO
    const uploadRes = await fetch(presign.uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': file.type || 'application/octet-stream',
      },
      body: file,
    });

    if (!uploadRes.ok) {
      throw new ApiError(`S3/MinIO upload failed (${uploadRes.status}): ${uploadRes.statusText}`, uploadRes.status);
    }

    // 3. Confirm upload
    return this.confirmUpload(projectId, {
      s3Key: presign.s3Key,
      mimeType: file.type || 'application/octet-stream',
      fileSizeBytes: file.size,
      stemCategory,
    });
  }

  // -------------------------------------------------------------
  // AI PROVIDER CREDENTIALS & FINOPS
  // -------------------------------------------------------------
  async listCredentials(): Promise<UserCredential[]> {
    return this.request<UserCredential[]>('/credentials');
  }

  async createCredential(data: {
    provider: ProviderType;
    label: string;
    apiKey: string;
    endpointUrl?: string;
    defaultModel?: string;
    priority?: number;
    monthlyBudgetUsd?: number;
    initialBalanceUsd?: number;
    lowBalanceAlertUsd?: number;
  }): Promise<UserCredential> {
    return this.request<UserCredential>('/credentials', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async updateCredential(
    id: string,
    data: Partial<UserCredential> & { apiKey?: string; priority?: number },
  ): Promise<UserCredential> {
    return this.request<UserCredential>(`/credentials/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  }

  async deleteCredential(id: string): Promise<{ success: boolean }> {
    return this.request(`/credentials/${id}`, { method: 'DELETE' });
  }

  async verifyCredential(id: string): Promise<{
    success: boolean;
    valid: boolean;
    verified?: boolean;
    message: string;
    error?: string;
    model?: string;
    discoveredModels?: string[];
    latencyMs?: number;
    autoHealed?: { fromModel: string; toModel: string; healedAt: string };
  }> {
    return this.request(`/credentials/${id}/verify`, { method: 'POST' });
  }

  async probeCredential(
    id: string,
    data?: { modelId?: string; capability?: 'IMAGE' | 'TEXT' | 'AUDIO' | 'VIDEO' },
  ): Promise<{
    credentialId: string;
    provider: ProviderType;
    label: string;
    sanitizedBaseUrl: string | null;
    targetModel: string;
    capability: string;
    protocol: string;
    auth: { ok: boolean; status: number | string; identity?: string; message: string };
    capabilities: Array<{
      capability: string;
      status: 'ACTIVE' | 'COOLDOWN';
      cooldownRemainingSec: number;
      reason: string | null;
    }>;
    routes: Array<{
      route: string;
      subProvider: string;
      model: string;
      status: 'READY' | 'BLOCKED';
      httpStatus: number | string;
      reason: string;
    }>;
    summary: { readyRoutes: number; blockedRoutes: number; overallReady: boolean };
    autoHealed?: { fromModel: string; toModel: string; healedAt: string };
  }> {
    return this.request(`/credentials/${id}/probe`, {
      method: 'POST',
      body: JSON.stringify(data || {}),
    });
  }

  async autoHealAllProviders(): Promise<{
    healedCount: number;
    totalChecked: number;
    results: Array<{
      credentialId: string;
      provider: ProviderType;
      label: string;
      overallReady: boolean;
      targetModel: string;
      autoHealed?: { fromModel: string; toModel: string; healedAt: string };
      error?: string;
    }>;
  }> {
    return this.request('/providers/auto-heal-all', { method: 'POST' });
  }

  async discoverCredentialModels(id: string): Promise<{ provider: ProviderType; models: string[] }> {
    return this.request(`/credentials/${id}/models`);
  }

  async syncCredentialBalance(id: string): Promise<{ success: boolean; remainingBalanceUsd?: number }> {
    return this.request(`/credentials/${id}/sync-balance`, { method: 'POST' });
  }

  async listAiProviders(category?: ProviderCategory, medium?: ProductionMedium): Promise<any[]> {
    const params = new URLSearchParams();
    if (category) params.append('category', category);
    if (medium) params.append('medium', medium);
    const query = params.toString() ? `?${params.toString()}` : '';
    return this.request<any[]>(`/ai-engine/providers${query}`);
  }

  async estimateCost(data: {
    provider?: ProviderType;
    providerType?: ProviderType;
    category: ProviderCategory;
    modelName?: string;
    units?: number;
    unitsCount?: number;
    projectId?: string;
    credentialId?: string;
    medium?: ProductionMedium;
  }): Promise<{
    provider: ProviderType;
    category: ProviderCategory;
    modelName: string;
    displayName: string;
    units: number;
    unitType: string;
    costPerUnitUSD: number;
    estimatedCostUSD: number;
    canProceed: boolean;
    projectHeadroomUSD: number | null;
    credentialHeadroomUSD: number | null;
    warnings: string[];
  }> {
    const payload = {
      provider: data.provider || data.providerType || ProviderType.FAL_AI,
      category: data.category,
      modelName: data.modelName || 'default',
      units: data.units ?? data.unitsCount ?? 1,
      projectId: data.projectId,
      credentialId: data.credentialId,
    };
    return this.request('/ai-engine/estimate', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async dispatchAiJob(projectId: string, data: {
    jobType: any;
    provider?: ProviderType;
    providerType?: ProviderType;
    modelName?: string;
    credentialId?: string;
    inputPayload?: Record<string, any>;
    prompt?: string;
    shotId?: string;
    sceneId?: string;
    durationSec?: number;
    parameters?: any;
  }): Promise<{ jobId: string; status: string; estimatedCostUSD: number }> {
    const inputPayload = data.inputPayload || {
      prompt: data.prompt,
      shotId: data.shotId,
      sceneId: data.sceneId,
      durationSec: data.durationSec,
      ...(data.parameters || {}),
    };
    const payload = {
      jobType: data.jobType,
      provider: data.provider || data.providerType,
      modelName: data.modelName || 'default',
      credentialId: data.credentialId,
      inputPayload,
    };
    return this.request(`/projects/${projectId}/jobs/dispatch`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async getJob(jobId: string): Promise<Job> {
    return this.request<Job>(`/jobs/${jobId}`);
  }

  async cancelJob(jobId: string): Promise<{ success: boolean }> {
    return this.request(`/jobs/${jobId}/cancel`, { method: 'POST' });
  }

  async getGlobalFinOpsOverview(): Promise<FinOpsUsageOverview> {
    return this.request<FinOpsUsageOverview>('/usage/overview');
  }

  async getProjectFinOpsUsage(projectId: string): Promise<ProjectFinOpsUsage> {
    return this.request<ProjectFinOpsUsage>(`/projects/${projectId}/usage`);
  }

  // -------------------------------------------------------------
  // STORYBOARD MATRIX & MULTI-TAKE
  // -------------------------------------------------------------
  async generateScreenplay(
    projectId: string,
    data: { concept: string; targetScenes?: number; tone?: string; visualStyle?: string },
  ): Promise<{ screenplay: string; providerUsed: string; modelUsed: string }> {
    return this.request(`/projects/${projectId}/script/generate`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async scriptBreakdown(
    projectId: string,
    input: string | { screenplay: string; replaceExisting?: boolean },
  ): Promise<{
    counts: {
      characters: number;
      locations: number;
      props: number;
      voiceProfiles: number;
      scenes: number;
      shots: number;
    };
    scenes: Scene[];
  }> {
    const payload =
      typeof input === 'string'
        ? { screenplay: input, replaceExisting: true }
        : input;
    return this.request(`/projects/${projectId}/storyboard/breakdown`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async listScenes(projectId: string): Promise<Scene[]> {
    return this.request<Scene[]>(`/projects/${projectId}/scenes`);
  }

  async createScene(projectId: string, data: Partial<Scene>): Promise<Scene> {
    return this.request<Scene>(`/projects/${projectId}/scenes`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async updateScene(sceneId: string, data: Partial<Scene>): Promise<Scene> {
    return this.request<Scene>(`/scenes/${sceneId}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  }

  async deleteScene(sceneId: string): Promise<{ success: boolean }> {
    return this.request(`/scenes/${sceneId}`, { method: 'DELETE' });
  }

  async createShot(sceneId: string, data: Partial<Shot>): Promise<Shot> {
    return this.request<Shot>(`/scenes/${sceneId}/shots`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async updateShot(
    shotId: string,
    data: Partial<Shot> & { applyToScene?: boolean; preserveRawPrompt?: boolean },
  ): Promise<Shot> {
    return this.request<Shot>(`/shots/${shotId}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  }

  async syncShotBindingsToScene(shotId: string): Promise<{
    sceneId: string;
    syncedShotsCount: number;
    locationId: string | null;
    characterIds: string[];
  }> {
    return this.request(`/shots/${shotId}/sync-scene`, { method: 'POST' });
  }

  async deleteShot(shotId: string): Promise<{ success: boolean }> {
    return this.request(`/shots/${shotId}`, { method: 'DELETE' });
  }

  async compilePrompt(shotId: string): Promise<{
    shotId: string;
    compiledPrompt: string;
    guidedPrompt: string;
    rawUserPrompt: string;
    styleModifier?: string;
    characterTokens: string[];
    locationName?: string | null;
    locationContext?: string;
    propNames?: string[];
    voiceProfileName?: string | null;
    boundEntities?: {
      location?: Location | null;
      characters?: Character[];
      props?: Prop[];
      voiceProfile?: VoiceProfile | null;
    };
  }> {
    return this.request(`/shots/${shotId}/compile-prompt`);
  }

  async listShotTakes(shotId: string): Promise<ShotTake[]> {
    return this.request<ShotTake[]>(`/shots/${shotId}/takes`);
  }

  async bindMediaToShot(shotId: string, mediaAssetId: string, label?: string): Promise<ShotTake> {
    return this.request<ShotTake>(`/shots/${shotId}/takes`, {
      method: 'POST',
      body: JSON.stringify({ mediaAssetId, label, isActive: true }),
    });
  }

  async activateTake(shotId: string, takeId: string): Promise<ShotTake> {
    return this.request<ShotTake>(`/shots/${shotId}/takes/${takeId}/activate`, {
      method: 'PATCH',
    });
  }

  async generateAlternateAngles(shotId: string, data: { angles: string[] }): Promise<{ queuedCount: number; jobIds: string[] }> {
    return this.request(`/shots/${shotId}/angles`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async extendTake(shotId: string, takeId: string, data: { durationSec?: number; targetDurationSec?: number; promptAddition?: string }): Promise<{ jobId: string; newTargetDurationSec: number }> {
    const payload = {
      durationSec: data.durationSec ?? data.targetDurationSec ?? 6.0,
      promptAddition: data.promptAddition,
    };
    return this.request(`/shots/${shotId}/takes/${takeId}/extend`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async retrySegment(shotId: string, takeId: string, segmentIndex: number, data?: { refinedPrompt?: string; promptModifier?: string }): Promise<{ jobId: string; segmentIndex: number }> {
    const payload = {
      refinedPrompt: data?.refinedPrompt ?? data?.promptModifier,
    };
    return this.request(`/shots/${shotId}/takes/${takeId}/segments/${segmentIndex}/retry`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  // -------------------------------------------------------------
  // DUAL-MODE NLE TIMELINE & SUBTITLES
  // -------------------------------------------------------------
  async getTimeline(projectId: string): Promise<TimelineState> {
    const raw = await this.request<
      TimelineState & {
        masterDurationSec?: number;
      }
    >(`/projects/${projectId}/timeline`);

    const tracks = (raw.tracks || []).map((t) => ({
      ...t,
      clips: (t.clips || []).map((c) => ({
        ...c,
        trackId: c.trackId || t.id,
      })),
    }));

    const flattenedClips =
      raw.clips && raw.clips.length > 0
        ? raw.clips
        : tracks.flatMap((t) => t.clips || []);

    return {
      ...raw,
      tracks,
      clips: flattenedClips,
      markers: raw.markers || [],
      subtitles: raw.subtitles || [],
      durationSec: raw.durationSec ?? raw.masterDurationSec ?? 60,
    };
  }

  async autoAssembleRoughCut(
    projectId: string,
    options?: { scope?: string; includeAnimaticKeyframes?: boolean; overwriteExisting?: boolean },
  ): Promise<{ assembledClipsCount?: number; masterDurationSec?: number }> {
    return this.request<{ assembledClipsCount?: number; masterDurationSec?: number }>(`/projects/${projectId}/timeline/auto-assemble`, {
      method: 'POST',
      body: JSON.stringify(options || { scope: 'FULL_PROJECT', includeAnimaticKeyframes: true, overwriteExisting: false }),
    });
  }

  async createTrack(projectId: string, data: { trackType: TrackType; name?: string; trackGainDb?: number; eqPreset?: EqPreset }): Promise<TimelineTrack> {
    return this.request<TimelineTrack>(`/projects/${projectId}/timeline/tracks`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async updateTrack(projectId: string, trackId: string, data: Partial<TimelineTrack>): Promise<TimelineTrack> {
    return this.request<TimelineTrack>(`/projects/${projectId}/timeline/tracks/${trackId}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  }

  async deleteTrack(projectId: string, trackId: string): Promise<{ success: boolean }> {
    return this.request(`/projects/${projectId}/timeline/tracks/${trackId}`, {
      method: 'DELETE',
    });
  }

  async addClip(projectId: string, data: {
    trackId: string;
    mediaAssetId?: string;
    clipType?: ClipType;
    textContent?: string;
    startTimeSec?: number;
    startTimelineSec?: number;
    durationSec?: number;
    endTimelineSec?: number;
    inPointSec?: number;
    outPointSec?: number;
    trimInSec?: number;
    trimOutSec?: number;
    jCutOffsetSec?: number;
    lCutOffsetSec?: number;
    ripple?: boolean;
  }): Promise<TimelineClip> {
    const startTimeSec = data.startTimeSec ?? data.startTimelineSec ?? 0;
    const durationSec = data.durationSec ?? (data.endTimelineSec !== undefined ? Math.max(0.1, data.endTimelineSec - startTimeSec) : undefined);

    const payload: any = {
      startTimeSec,
      clipType: data.clipType || ClipType.MEDIA,
    };
    if (durationSec !== undefined) payload.durationSec = durationSec;
    if (data.mediaAssetId) payload.mediaAssetId = data.mediaAssetId;
    if (data.textContent) payload.textContent = data.textContent;
    if (data.trimInSec !== undefined || data.inPointSec !== undefined) payload.trimInSec = data.trimInSec ?? data.inPointSec;
    if (data.trimOutSec !== undefined || data.outPointSec !== undefined) payload.trimOutSec = data.trimOutSec ?? data.outPointSec;
    if (data.ripple !== undefined) payload.ripple = data.ripple;

    return this.request<TimelineClip>(`/projects/${projectId}/timeline/tracks/${data.trackId}/clips`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async updateClip(projectId: string, clipId: string, data: UpdateClipPayload): Promise<TimelineClip> {
    return this.request<TimelineClip>(`/projects/${projectId}/timeline/clips/${clipId}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  }

  async deleteClip(projectId: string, clipId: string, ripple = false): Promise<{ success: boolean }> {
    return this.request(`/projects/${projectId}/timeline/clips/${clipId}?ripple=${ripple}`, {
      method: 'DELETE',
    });
  }

  async splitClip(projectId: string, clipId: string, splitAtSec: number): Promise<{ originalClip: TimelineClip; newClip: TimelineClip; firstSegment: TimelineClip; secondSegment: TimelineClip }> {
    const res: any = await this.request(`/projects/${projectId}/timeline/clips/${clipId}/split`, {
      method: 'POST',
      body: JSON.stringify({ splitAtSec }),
    });
    return {
      originalClip: res.firstSegment,
      newClip: res.secondSegment,
      firstSegment: res.firstSegment,
      secondSegment: res.secondSegment,
    };
  }

  async createMarker(projectId: string, data: { timeSec: number; label: string; color?: string; note?: string }): Promise<TimelineMarker> {
    return this.request<TimelineMarker>(`/projects/${projectId}/timeline/markers`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async deleteMarker(projectId: string, markerId: string): Promise<{ success: boolean }> {
    return this.request(`/projects/${projectId}/timeline/markers/${markerId}`, {
      method: 'DELETE',
    });
  }

  async listSubtitles(projectId: string): Promise<TimelineSubtitle[]> {
    return this.request<TimelineSubtitle[]>(`/projects/${projectId}/timeline/subtitles`);
  }

  async createSubtitle(projectId: string, data: { startTimeSec: number; endTimeSec: number; text: string; speakerName?: string }): Promise<TimelineSubtitle> {
    return this.request<TimelineSubtitle>(`/projects/${projectId}/timeline/subtitles`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async updateSubtitle(projectId: string, subtitleId: string, data: Partial<TimelineSubtitle>): Promise<TimelineSubtitle> {
    return this.request<TimelineSubtitle>(`/projects/${projectId}/timeline/subtitles/${subtitleId}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  }

  async deleteSubtitle(projectId: string, subtitleId: string): Promise<{ success: boolean }> {
    return this.request(`/projects/${projectId}/timeline/subtitles/${subtitleId}`, {
      method: 'DELETE',
    });
  }

  async autoGenerateSubtitles(projectId: string): Promise<{ createdCount: number }> {
    return this.request(`/projects/${projectId}/timeline/subtitles/auto-generate`, {
      method: 'POST',
    });
  }

  async importSrt(projectId: string, srtContent: string): Promise<{ importedCount: number }> {
    return this.request(`/projects/${projectId}/timeline/subtitles/import-srt`, {
      method: 'POST',
      body: JSON.stringify({ srtContent }),
    });
  }

  getExportSrtUrl(projectId: string): string {
    return `${this.baseUrl}/projects/${projectId}/timeline/subtitles/export-srt`;
  }

  async exportSrt(projectId: string): Promise<string> {
    const token = this.getAccessToken();
    const res = await fetch(`${this.baseUrl}/projects/${projectId}/timeline/subtitles/export-srt`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error(`Failed to export SRT (${res.status}): ${res.statusText}`);
    return res.text();
  }

  // -------------------------------------------------------------
  // PRE-EXPORT QC & MASTERING EXPORT
  // -------------------------------------------------------------
  async runTimelineQc(projectId: string): Promise<QcReport> {
    return this.request<QcReport>(`/projects/${projectId}/timeline/qc`);
  }

  async runLoudnessScan(projectId: string): Promise<{
    integratedLufs: number;
    truePeakDbtp: number;
    loudnessRangeLu: number;
    scannedAt: string;
  }> {
    return this.request(`/projects/${projectId}/timeline/loudness-scan`, {
      method: 'POST',
    });
  }

  async runLoudnessNormalize(
    projectId: string,
    data: { targetLufs?: number; loudnessNorm?: string },
  ): Promise<{
    targetLufs: number;
    before: { integratedLufs: number; truePeakDbtp: number; loudnessRangeLu: number };
    after: { integratedLufs: number; truePeakDbtp: number; loudnessRangeLu: number };
    normalizedAudioUrl: string;
    normalizedS3Key: string;
  }> {
    return this.request(`/projects/${projectId}/timeline/loudness-normalize`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async updateMasteringProfile(projectId: string, data: Record<string, any>): Promise<{
    masterColorLut: string;
    masteringProfile: Record<string, any>;
  }> {
    return this.request(`/projects/${projectId}/mastering-profile`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  }

  async createExport(projectId: string, data: {
    exportPreset: ExportPreset;
    colorGradePreset?: ColorGradePreset;
    colorGrade?: string;
    burnSubtitles?: boolean;
    cinemaLetterbox?: boolean;
    autoDuckingEnabled?: boolean;
    loudnessNorm?: LoudnessNorm;
    subtitleMode?: SubtitleExportMode;
  }): Promise<{ exportId: string; status: string; qcReport: QcReport }> {
    return this.request(`/projects/${projectId}/exports`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async listProjectExports(projectId: string): Promise<ExportJob[]> {
    return this.request<ExportJob[]>(`/projects/${projectId}/exports`);
  }

  async getExport(exportId: string): Promise<ExportJob> {
    return this.request<ExportJob>(`/exports/${exportId}`);
  }

  async cancelExport(exportId: string): Promise<{ success: boolean; status: string }> {
    return this.request(`/exports/${exportId}/cancel`, {
      method: 'POST',
    });
  }

  // -------------------------------------------------------------
  // APEX-TITANIUM: SCRIPT REFINE, 6-STAGE PIPELINE & EXPORTS
  // -------------------------------------------------------------
  async refineScreenplay(
    projectId: string,
    screenplay: string,
    refinementMode: 'DRAMATIC_DIALOGUE' | 'VISUAL_CINEMATOGRAPHY' | 'PACING_TIGHTEN',
  ): Promise<{ refinedScreenplay: string; refinementMode: string; providerUsed?: string }> {
    return this.request(`/projects/${projectId}/script/refine`, {
      method: 'POST',
      body: JSON.stringify({ screenplay, refinementMode }),
    });
  }

  async runAutonomousPipeline(
    projectId: string,
    payload: {
      concept?: string;
      screenplay?: string;
      targetScenes?: number;
      tone?: string;
      refinementMode?: string;
      generateVisuals?: boolean;
      generateAudio?: boolean;
      renderMaster?: boolean;
      skipExistingAssets?: boolean;
      preserveManualTimelineEdits?: boolean;
      colorGrade?: string;
      burnSubtitles?: boolean;
    },
  ): Promise<{ accepted: boolean; runId: string; status: string; telemetry: any }> {
    return this.request(`/projects/${projectId}/pipeline/run-autonomous`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async getPipelineStatus(projectId: string): Promise<any> {
    return this.request(`/projects/${projectId}/pipeline/status`);
  }

  async cancelPipeline(projectId: string): Promise<{ cancelled: boolean; telemetry: any }> {
    return this.request(`/projects/${projectId}/pipeline/cancel`, {
      method: 'POST',
    });
  }

  async repairPipelineStage(
    projectId: string,
    action: 'RECOMPILE_SAFE_PROMPTS' | 'FILL_MISSING_MEDIA' | 'SYNC_TIMELINE' | 'RENDER_MASTER',
  ): Promise<any> {
    return this.request(`/projects/${projectId}/pipeline/repair`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    });
  }

  async fetchExportedSrtText(projectId: string): Promise<string> {
    const token = this.getAccessToken();
    const res = await fetch(`${this.baseUrl}/projects/${projectId}/exports/subtitles.srt`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error(`Failed to fetch subtitles.srt (${res.status})`);
    return res.text();
  }

  async fetchProductionBibleJson(projectId: string): Promise<string> {
    const token = this.getAccessToken();
    const res = await fetch(`${this.baseUrl}/projects/${projectId}/exports/bible.json`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error(`Failed to fetch bible.json (${res.status})`);
    return res.text();
  }

  // -------------------------------------------------------------
  // VOX-SINGULARITY & VOX-ABSOLUTE-ZENITH: 30-VOICE CASTING BOOTH
  // -------------------------------------------------------------
  async getTtsCatalog(projectId: string): Promise<{
    voices: Array<{
      id: string;
      name: string;
      archetype: 'DEEP_MALE' | 'AGILE_MALE' | 'DRAMATIC_FEMALE' | 'CREATURE_NARRATOR';
      gender: string;
      pitchRegister: string;
      timbreTags: string[];
      bestFor: string;
    }>;
    accents: Array<{ id: string; label: string; direction: string }>;
    emotions: Array<{ id: string; label: string; direction: string }>;
    pacing: Array<{ id: string; label: string; direction: string }>;
  }> {
    return this.request(`/projects/${projectId}/vault/tts-catalog`);
  }

  async generateShotTts(
    projectId: string,
    shotId: string,
    payload?: string | {
      text?: string;
      voiceName?: string;
      accent?: string;
      customAccent?: string;
      emotion?: string;
      pacing?: string;
      subtextNote?: string;
    },
  ): Promise<{
    shotId: string;
    audioUrl: string;
    durationSec: number;
    provider: 'ELEVENLABS' | 'GEMINI_TTS';
    voiceName: string;
    modelUsed: string;
    waveformBars?: number[];
    estimatedWpm?: number;
    accent?: string;
    emotion?: string;
    pacing?: string;
    mediaAssetId: string;
  }> {
    const body = typeof payload === 'string' ? { text: payload } : payload || {};
    return this.request(`/projects/${projectId}/shots/${shotId}/tts`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  async generateVoiceAudition(
    projectId: string,
    voiceId: string,
    payload?: string | {
      sampleText?: string;
      text?: string;
      voiceName?: string;
      accent?: string;
      customAccent?: string;
      emotion?: string;
      pacing?: string;
      subtextNote?: string;
      lockAsDefault?: boolean;
    },
  ): Promise<any> {
    const body = typeof payload === 'string' ? { sampleText: payload } : payload || {};
    return this.request(`/projects/${projectId}/vault/voices/${voiceId}/audition`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  async deleteVoiceAuditionTake(projectId: string, voiceId: string, takeId: string): Promise<any> {
    return this.request(`/projects/${projectId}/vault/voices/${voiceId}/audition/${takeId}`, {
      method: 'DELETE',
    });
  }

  async syncCharacterShots(projectId: string, voiceId: string): Promise<{
    voiceId: string;
    matchedShots: number;
    syncedShots: number;
    warnings: string[];
  }> {
    return this.request(`/projects/${projectId}/vault/voices/${voiceId}/sync-shots`, {
      method: 'POST',
    });
  }

  async generateCharacterTurnaroundPreview(
    projectId: string,
    payload: {
      name?: string;
      dramaticRole?: string;
      visualStyle?: string;
      promptConsistencyTags?: string;
      modelId?: string;
    },
  ): Promise<{
    frontUrl: string;
    sideUrl: string;
    backUrl: string;
    seedUsed: number;
    providerUsed: string;
    modelUsed: string;
    visualSignature: string;
  }> {
    return this.request(`/projects/${projectId}/vault/characters/turnaround-preview`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async generateSavedCharacterTurnaround(
    projectId: string,
    characterId: string,
  ): Promise<{
    character: Character;
    telemetry: {
      seedUsed: number;
      providerUsed: string;
      modelUsed: string;
      visualSignature: string;
    };
  }> {
    return this.request(`/projects/${projectId}/vault/characters/${characterId}/turnaround`, {
      method: 'POST',
    });
  }

  async testImagePipeline(
    projectId: string,
    payload?: { prompt?: string; modelId?: string },
  ): Promise<{
    ok: boolean;
    providerUsed: string;
    modelUsed: string;
    seedUsed: number;
    latencyMs: number;
    isFallback: boolean;
    previewDataUrl: string;
  }> {
    return this.request(`/projects/${projectId}/vault/test-image-pipeline`, {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    });
  }

  async testAllEngines(projectId: string): Promise<{
    text: { status: string; provider: string; model: string; latencyMs: number; error?: string };
    image: { status: string; provider: string; model: string; seedUsed?: number; latencyMs: number; previewUrl?: string; error?: string };
    tts: { status: string; provider: string; model: string; voicesAvailable: number; latencyMs: number; error?: string };
    checkedAt: string;
  }> {
    return this.request(`/projects/${projectId}/vault/test-all-engines`, {
      method: 'POST',
    });
  }

  async generateCharacterFrontCandidates(
    projectId: string,
    payload: {
      characterId?: string;
      name?: string;
      dramaticRole?: string;
      visualStyle?: string;
      origin?: string;
      ageGroup?: string;
      gender?: string;
      promptConsistencyTags?: string;
      modelId?: string;
      useFlowAutopilot?: boolean;
      useFlow?: boolean;
      flowProjectUrl?: string;
    },
    signal?: AbortSignal,
  ): Promise<{
    candidates: Array<{
      index: 0 | 1 | 2;
      archetypeLabel?: string;
      imageUrl: string;
      s3Key: string | null;
      seed: number;
      providerUsed: string;
      modelUsed: string;
    }>;
    urls?: string[];
    provider?: 'FLOW_AUTOPILOT' | 'FLOW_NANO_BANANA_2.1' | 'POLLINATIONS_FALLBACK';
    fallbackReason?: string;
  }> {
    return this.request(`/projects/${projectId}/vault/characters/front-candidates`, {
      method: 'POST',
      body: JSON.stringify(payload),
      signal,
      timeoutMs: 240000,
    });
  }

  async regenerateSingleFrontCandidate(
    projectId: string,
    payload: {
      characterId?: string;
      takeIndex: 0 | 1 | 2;
      name?: string;
      dramaticRole?: string;
      visualStyle?: string;
      origin?: string;
      ageGroup?: string;
      gender?: string;
      promptConsistencyTags?: string;
      modelId?: string;
      seedJitter?: number;
      useFlowAutopilot?: boolean;
      useFlow?: boolean;
      flowProjectUrl?: string;
    },
    signal?: AbortSignal,
  ): Promise<{
    candidate: {
      index: 0 | 1 | 2;
      archetypeLabel?: string;
      imageUrl: string;
      s3Key: string | null;
      seed: number;
      providerUsed: string;
      modelUsed: string;
    };
    urls?: string[];
    provider?: 'FLOW_AUTOPILOT' | 'FLOW_NANO_BANANA_2.1' | 'POLLINATIONS_FALLBACK';
    fallbackReason?: string;
  }> {
    return this.request(`/projects/${projectId}/vault/characters/front-candidate-single`, {
      method: 'POST',
      body: JSON.stringify(payload),
      signal,
      timeoutMs: 180000,
    });
  }

  async generateTurnaroundFromHero(
    projectId: string,
    payload: {
      characterId?: string;
      name?: string;
      dramaticRole?: string;
      visualStyle?: string;
      origin?: string;
      ageGroup?: string;
      gender?: string;
      promptConsistencyTags?: string;
      heroImageUrl: string;
      heroS3Key?: string;
      heroSeed?: number;
      targetAngles?: ('SIDE_90' | 'BACK')[];
      seedJitter?: number;
      modelId?: string;
      useFlowAutopilot?: boolean;
      useFlow?: boolean;
      flowProjectUrl?: string;
    },
    signal?: AbortSignal,
  ): Promise<{
    character?: Character;
    frontUrl: string;
    sideUrl?: string;
    backUrl?: string;
    seed: number;
    visionAnchor: any;
    telemetry: {
      seedUsed: number;
      providerUsed: string;
      modelUsed: string;
      visualSignature: string;
      backViewSignature?: string;
    };
    urls?: string[];
    provider?: 'FLOW_AUTOPILOT' | 'FLOW_NANO_BANANA_2.1' | 'POLLINATIONS_FALLBACK';
    fallbackReason?: string;
  }> {
    return this.request(`/projects/${projectId}/vault/characters/turnaround-from-hero`, {
      method: 'POST',
      body: JSON.stringify(payload),
      signal,
      timeoutMs: 200000,
    });
  }

  async generateLocationConceptArt(
    projectId: string,
    payload: {
      name?: string;
      atmosphere?: string;
      visualStyle?: string;
      aspectRatio?: string;
      useFlowAutopilot?: boolean;
      useFlow?: boolean;
      flowProjectUrl?: string;
      modelId?: string;
    },
    signal?: AbortSignal,
  ): Promise<{
    imageUrl: string;
    s3Key?: string;
    revisedPrompt: string;
    source: 'FLOW_AUTOPILOT' | 'AI_REGISTRY';
    flowProjectUrl?: string;
    costUSD?: number;
    providerUsed?: string;
    modelUsed?: string;
  }> {
    return this.request(`/projects/${projectId}/vault/locations/concept-art`, {
      method: 'POST',
      body: JSON.stringify(payload),
      signal,
      timeoutMs: 180000,
    });
  }

  async generateLocationConceptCandidates(
    projectId: string,
    payload: {
      name?: string;
      atmosphere?: string;
      promptTags?: string;
      visualStyle?: string;
      aspectRatio?: string;
      useFlowAutopilot?: boolean;
      useFlow?: boolean;
      flowProjectUrl?: string;
      modelId?: string;
      seedJitter?: number;
    },
    signal?: AbortSignal,
  ): Promise<{
    candidates: Array<{
      index: 0 | 1 | 2;
      archetypeLabel?: string;
      imageUrl: string;
      s3Key: string | null;
      seed: number;
      providerUsed: string;
      modelUsed: string;
    }>;
    urls?: string[];
    provider?: 'FLOW_AUTOPILOT' | 'FLOW_NANO_BANANA_2.1' | 'POLLINATIONS_FALLBACK';
    fallbackReason?: string;
    craftedPrompt?: string;
  }> {
    return this.request(`/projects/${projectId}/vault/locations/concept-candidates`, {
      method: 'POST',
      body: JSON.stringify(payload),
      signal,
      timeoutMs: 240000,
    });
  }

  async regenerateSingleLocationConceptCandidate(
    projectId: string,
    payload: {
      takeIndex: 0 | 1 | 2;
      name?: string;
      atmosphere?: string;
      promptTags?: string;
      visualStyle?: string;
      aspectRatio?: string;
      useFlowAutopilot?: boolean;
      useFlow?: boolean;
      flowProjectUrl?: string;
      modelId?: string;
      seedJitter?: number;
    },
    signal?: AbortSignal,
  ): Promise<{
    candidate: {
      index: 0 | 1 | 2;
      archetypeLabel?: string;
      imageUrl: string;
      s3Key: string | null;
      seed: number;
      providerUsed: string;
      modelUsed: string;
    };
    urls?: string[];
    provider?: 'FLOW_AUTOPILOT' | 'FLOW_NANO_BANANA_2.1' | 'POLLINATIONS_FALLBACK';
    fallbackReason?: string;
    craftedPrompt?: string;
  }> {
    return this.request(`/projects/${projectId}/vault/locations/concept-candidate-single`, {
      method: 'POST',
      body: JSON.stringify(payload),
      signal,
      timeoutMs: 180000,
    });
  }

  async generatePropConceptCandidates(
    projectId: string,
    payload: {
      name?: string;
      description?: string;
      promptTags?: string;
      visualStyle?: string;
      aspectRatio?: string;
      useFlowAutopilot?: boolean;
      useFlow?: boolean;
      flowProjectUrl?: string;
      modelId?: string;
      seedJitter?: number;
    },
    signal?: AbortSignal,
  ): Promise<{
    candidates: Array<{
      index: 0 | 1 | 2;
      archetypeLabel?: string;
      imageUrl: string;
      s3Key: string | null;
      seed: number;
      providerUsed: string;
      modelUsed: string;
    }>;
    urls?: string[];
    provider?: 'FLOW_AUTOPILOT' | 'FLOW_NANO_BANANA_2.1' | 'POLLINATIONS_FALLBACK';
    fallbackReason?: string;
    craftedPrompt?: string;
  }> {
    return this.request(`/projects/${projectId}/vault/props/concept-candidates`, {
      method: 'POST',
      body: JSON.stringify(payload),
      signal,
      timeoutMs: 240000,
    });
  }

  async regenerateSinglePropConceptCandidate(
    projectId: string,
    payload: {
      takeIndex: 0 | 1 | 2;
      name?: string;
      description?: string;
      promptTags?: string;
      visualStyle?: string;
      aspectRatio?: string;
      useFlowAutopilot?: boolean;
      useFlow?: boolean;
      flowProjectUrl?: string;
      modelId?: string;
      seedJitter?: number;
    },
    signal?: AbortSignal,
  ): Promise<{
    candidate: {
      index: 0 | 1 | 2;
      archetypeLabel?: string;
      imageUrl: string;
      s3Key: string | null;
      seed: number;
      providerUsed: string;
      modelUsed: string;
    };
    urls?: string[];
    provider?: 'FLOW_AUTOPILOT' | 'FLOW_NANO_BANANA_2.1' | 'POLLINATIONS_FALLBACK';
    fallbackReason?: string;
    craftedPrompt?: string;
  }> {
    return this.request(`/projects/${projectId}/vault/props/concept-candidate-single`, {
      method: 'POST',
      body: JSON.stringify(payload),
      signal,
      timeoutMs: 180000,
    });
  }

  async getFlowAutopilotStatus(): Promise<FlowAutopilotStatus> {
    return this.request('/flow-autopilot/status', { timeoutMs: 10000 });
  }

  async connectFlowAutopilot(): Promise<FlowAutopilotStatus> {
    return this.request('/flow-autopilot/connect', {
      method: 'POST',
      timeoutMs: 135000,
    });
  }

  async peekFlowAutopilot(visible: boolean): Promise<FlowAutopilotStatus> {
    return this.request('/flow-autopilot/peek', {
      method: 'POST',
      body: JSON.stringify({ visible }),
      timeoutMs: 20000,
    });
  }

  async disconnectFlowAutopilot(): Promise<FlowAutopilotStatus> {
    return this.request('/flow-autopilot/disconnect', {
      method: 'POST',
      timeoutMs: 15000,
    });
  }

  async craftCharacterPrompt(
    projectId: string,
    payload: {
      name?: string;
      dramaticRole?: string;
      medium?: string;
      origin?: string;
      ageGroup?: string;
      gender?: string;
      roughNotes?: string;
    },
    signal?: AbortSignal,
  ): Promise<{
    craftedPrompt: string;
    source: string;
  }> {
    return this.request(`/projects/${projectId}/vault/characters/craft-prompt`, {
      method: 'POST',
      body: JSON.stringify({
        name: payload.name,
        dramaticRole: payload.dramaticRole,
        visualStyle: payload.medium,
        origin: payload.origin,
        ageGroup: payload.ageGroup,
        gender: payload.gender,
        customNotes: payload.roughNotes,
      }),
      signal,
    });
  }

  async craftVisualAssetPrompt(
    projectId: string,
    payload: {
      assetType: 'LOCATION' | 'PROP';
      name: string;
      description: string;
      visualStyle?: string;
    },
    signal?: AbortSignal,
  ): Promise<{
    craftedPrompt: string;
    source: string;
  }> {
    return this.request(`/projects/${projectId}/vault/assets/craft-prompt`, {
      method: 'POST',
      body: JSON.stringify(payload),
      signal,
    });
  }

  async syncCastMedium(
    projectId: string,
    payload: {
      medium: string;
      characterIds?: string[];
    },
  ): Promise<{
    updatedCount: number;
    medium: string;
    characters: Character[];
  }> {
    return this.request(`/projects/${projectId}/vault/characters/sync-medium`, {
      method: 'POST',
      body: JSON.stringify({
        visualStyle: payload.medium,
      }),
    });
  }
}

export const api = new ApiClient();
export default api;
