import {
  Injectable,
  NotFoundException,
  ConflictException,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CryptoService } from '../../common/crypto/crypto.service';
import { CreateCredentialDto } from './dto/create-credential.dto';
import { UpdateCredentialDto } from './dto/update-credential.dto';
import { Prisma, ProviderType } from '@prisma/client';
import { AiCapability, discoverGeminiModels, discoverProviderModels, executeWithModelFallback } from '../../common/ai/gemini-discovery';
import {
  AutoHealedInfo,
  SELF_HEALING_MODEL_CHAINS,
  clearDeadImageModel,
  isHealableModelError,
  isImageOnlyDiffusionModelId,
  isTextOnlyLlmModelId,
  resolveHuggingFaceImageCandidates,
  resolveWireProtocol,
  sanitizeBaseUrl,
} from '../../common/ai/provider-protocols';
import { ProbeCredentialDto } from './dto/probe-credential.dto';

export interface CapabilityHealthEntry {
  status: 'ACTIVE' | 'COOLDOWN';
  cooldownUntil?: number;
  reason?: string;
  updatedAt?: string;
}

export type CapabilityHealthMap = Partial<Record<AiCapability, CapabilityHealthEntry>>;

@Injectable()
export class CredentialsService implements OnModuleInit {
  private readonly logger = new Logger(CredentialsService.name);
  private readonly inFlightHeals = new Map<string, Promise<AutoHealedInfo | null>>();
  private readonly lastHealedAt = new Map<string, number>();
  private static readonly HEAL_COOLDOWN_MS = 10 * 60 * 1000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
  ) {}

  async persistHealedCredentialModel(
    credentialId: string,
    provider: ProviderType | string,
    fromModel: string,
    toModel: string,
    capability: AiCapability = 'IMAGE',
  ): Promise<AutoHealedInfo | null> {
    if (!credentialId || !toModel || fromModel === toModel) {
      return null;
    }
    const lockKey = `${credentialId}:${capability}`;
    const existingInFlight = this.inFlightHeals.get(lockKey);
    if (existingInFlight) {
      return existingInFlight;
    }

    const lastAt = this.lastHealedAt.get(lockKey);
    if (lastAt && Date.now() - lastAt < CredentialsService.HEAL_COOLDOWN_MS) {
      clearDeadImageModel(String(provider), fromModel);
      clearDeadImageModel(String(provider), toModel);
      return {
        fromModel,
        toModel,
        healedAt: new Date(lastAt).toISOString(),
      };
    }

    const healPromise = (async (): Promise<AutoHealedInfo | null> => {
      try {
        const healedAt = new Date().toISOString();
        await this.prisma.userCredential.update({
          where: { id: credentialId },
          data: {
            defaultModel: toModel,
            lastVerifiedModel: toModel,
            lastVerifiedAt: new Date(),
            isActive: true,
          },
        });
        await this.clearCapabilityCooldown(credentialId, capability);
        clearDeadImageModel(String(provider), fromModel);
        clearDeadImageModel(String(provider), toModel);
        this.lastHealedAt.set(lockKey, Date.now());
        this.logger.log(
          `⚡ Auto-Healed ${provider} (${credentialId}) [${capability}]: ${fromModel} -> ${toModel}`,
        );
        return { fromModel, toModel, healedAt };
      } catch (err: any) {
        this.logger.warn(`Failed to persist healed model for ${credentialId}: ${err?.message || err}`);
        return null;
      } finally {
        this.inFlightHeals.delete(lockKey);
      }
    })();

    this.inFlightHeals.set(lockKey, healPromise);
    return healPromise;
  }

  async onModuleInit() {
    try {
      const creds = await this.prisma.userCredential.findMany({
        where: { endpointUrl: { not: null } },
        select: { id: true, endpointUrl: true },
      });
      let cleanedCount = 0;
      for (const c of creds) {
        const sanitized = sanitizeBaseUrl(c.endpointUrl);
        if (sanitized !== c.endpointUrl) {
          await this.prisma.userCredential.update({
            where: { id: c.id },
            data: { endpointUrl: sanitized },
          });
          cleanedCount++;
        }
      }
      if (cleanedCount > 0) {
        this.logger.log(`Sanitized ${cleanedCount} malformed/Markdown endpointUrl value(s) in user_credentials.`);
      }
    } catch (err: any) {
      this.logger.warn(`Startup endpointUrl hygiene skipped: ${err?.message || err}`);
    }
  }

  async create(userId: string, dto: CreateCredentialDto) {
    const existing = await this.prisma.userCredential.findUnique({
      where: {
        userId_provider_label: {
          userId,
          provider: dto.provider,
          label: dto.label.trim(),
        },
      },
    });

    if (existing) {
      throw new ConflictException(
        `A credential for ${dto.provider} labeled "${dto.label}" already exists`,
      );
    }

    const encryptedApiKey = this.crypto.encrypt(dto.apiKey.trim());
    const maskedKeyHint = this.maskKey(dto.apiKey.trim());

    const initialBal = dto.initialBalanceUsd ?? null;
    const cleanEndpoint = sanitizeBaseUrl(dto.endpointUrl ?? dto.baseUrl);
    const cred = await this.prisma.userCredential.create({
      data: {
        userId,
        provider: dto.provider,
        label: dto.label.trim(),
        encryptedApiKey,
        maskedKeyHint,
        endpointUrl: cleanEndpoint,
        defaultModel: dto.defaultModel?.trim() || null,
        priority: dto.priority ?? 0,
        monthlyBudgetUsd: dto.monthlyBudgetUsd ?? dto.monthlyCapUsd ?? null,
        initialBalanceUsd: initialBal,
        liveRemainingBalanceUsd: initialBal,
        lowBalanceAlertUsd: dto.lowBalanceAlertUsd ?? 5.0,
      },
      select: {
        id: true,
        provider: true,
        label: true,
        maskedKeyHint: true,
        endpointUrl: true,
        defaultModel: true,
        lastVerifiedModel: true,
        priority: true,
        capabilityHealth: true,
        monthlyBudgetUsd: true,
        initialBalanceUsd: true,
        currentSpendUsd: true,
        liveRemainingBalanceUsd: true,
        lowBalanceAlertUsd: true,
        isActive: true,
        lastVerifiedAt: true,
        lastBalanceSyncAt: true,
        createdAt: true,
      },
    });

    this.logger.log(`✓ Stored encrypted credential for ${cred.provider} (${cred.id})`);
    return cred;
  }

  async findAll(userId: string) {
    return this.prisma.userCredential.findMany({
      where: { userId },
      orderBy: [{ priority: 'desc' }, { createdAt: 'desc' }],
      select: {
        id: true,
        provider: true,
        label: true,
        maskedKeyHint: true,
        endpointUrl: true,
        defaultModel: true,
        lastVerifiedModel: true,
        priority: true,
        capabilityHealth: true,
        monthlyBudgetUsd: true,
        initialBalanceUsd: true,
        currentSpendUsd: true,
        liveRemainingBalanceUsd: true,
        lowBalanceAlertUsd: true,
        isActive: true,
        lastVerifiedAt: true,
        lastBalanceSyncAt: true,
        createdAt: true,
        _count: {
          select: { costLogs: true },
        },
      },
    });
  }

  async findOne(userId: string, id: string) {
    const cred = await this.prisma.userCredential.findUnique({
      where: { id },
      select: {
        id: true,
        userId: true,
        provider: true,
        label: true,
        maskedKeyHint: true,
        endpointUrl: true,
        defaultModel: true,
        lastVerifiedModel: true,
        priority: true,
        capabilityHealth: true,
        monthlyBudgetUsd: true,
        initialBalanceUsd: true,
        currentSpendUsd: true,
        liveRemainingBalanceUsd: true,
        lowBalanceAlertUsd: true,
        isActive: true,
        lastVerifiedAt: true,
        lastBalanceSyncAt: true,
        createdAt: true,
      },
    });

    if (!cred || cred.userId !== userId) {
      throw new NotFoundException(`Credential ${id} not found`);
    }

    return cred;
  }

  async getDecryptedKey(
    userId: string,
    credentialId: string,
  ): Promise<{ id: string; apiKey: string; provider: ProviderType; endpointUrl?: string | null; defaultModel?: string | null }> {
    const cred = await this.prisma.userCredential.findUnique({
      where: { id: credentialId },
    });

    if (!cred || cred.userId !== userId) {
      throw new NotFoundException(`Credential ${credentialId} not found`);
    }

    const apiKey = this.crypto.decrypt(cred.encryptedApiKey);
    return { id: cred.id, apiKey, provider: cred.provider, endpointUrl: cred.endpointUrl, defaultModel: cred.defaultModel };
  }

  async findFirstActiveForProvider(userId: string, provider: ProviderType) {
    const cred = await this.prisma.userCredential.findFirst({
      where: { userId, provider, isActive: true },
      orderBy: [{ priority: 'desc' }, { createdAt: 'desc' }],
    });

    if (!cred) return null;
    const apiKey = this.crypto.decrypt(cred.encryptedApiKey);
    return {
      id: cred.id,
      apiKey,
      provider: cred.provider,
      endpointUrl: sanitizeBaseUrl(cred.endpointUrl),
      defaultModel: cred.defaultModel,
    };
  }

  private isCapabilityInCooldown(capabilityHealth: unknown, capability: AiCapability): boolean {
    if (!capabilityHealth || typeof capabilityHealth !== 'object') return false;
    const entry = (capabilityHealth as CapabilityHealthMap)[capability];
    if (!entry || entry.status !== 'COOLDOWN') return false;
    if (typeof entry.cooldownUntil === 'number' && entry.cooldownUntil > Date.now()) {
      return true;
    }
    return false;
  }

  async markCapabilityCooldown(
    credentialId: string,
    capability: AiCapability,
    reason: string,
    cooldownMs = 5 * 60 * 1000,
  ) {
    try {
      const cred = await this.prisma.userCredential.findUnique({
        where: { id: credentialId },
        select: { capabilityHealth: true },
      });
      if (!cred) return;
      const existing: CapabilityHealthMap =
        cred.capabilityHealth && typeof cred.capabilityHealth === 'object'
          ? { ...(cred.capabilityHealth as CapabilityHealthMap) }
          : {};
      existing[capability] = {
        status: 'COOLDOWN',
        cooldownUntil: Date.now() + cooldownMs,
        reason: reason.slice(0, 400),
        updatedAt: new Date().toISOString(),
      };
      await this.prisma.userCredential.update({
        where: { id: credentialId },
        data: { capabilityHealth: existing as Prisma.InputJsonValue },
      });
    } catch (err: any) {
      this.logger.warn(`Failed to mark ${capability} cooldown on ${credentialId}: ${err?.message || err}`);
    }
  }

  async clearCapabilityCooldown(credentialId: string, capability: AiCapability) {
    try {
      const cred = await this.prisma.userCredential.findUnique({
        where: { id: credentialId },
        select: { capabilityHealth: true },
      });
      if (!cred) return;
      const existing: CapabilityHealthMap =
        cred.capabilityHealth && typeof cred.capabilityHealth === 'object'
          ? { ...(cred.capabilityHealth as CapabilityHealthMap) }
          : {};
      if (!existing[capability]) return;
      existing[capability] = {
        status: 'ACTIVE',
        updatedAt: new Date().toISOString(),
      };
      await this.prisma.userCredential.update({
        where: { id: credentialId },
        data: { capabilityHealth: existing as Prisma.InputJsonValue },
      });
    } catch (err: any) {
      this.logger.warn(`Failed to clear ${capability} cooldown on ${credentialId}: ${err?.message || err}`);
    }
  }

  async findAllActiveForCapability(
    userId: string,
    capability: AiCapability,
    preferredProvider?: ProviderType,
    preferredCredentialId?: string,
  ) {
    if (preferredCredentialId) {
      const exact = await this.getDecryptedKey(userId, preferredCredentialId);
      return [
        {
          ...exact,
          endpointUrl: sanitizeBaseUrl(exact.endpointUrl),
          priority: 9999,
          inCooldown: false,
        },
      ];
    }

    const where: Prisma.UserCredentialWhereInput = {
      userId,
      isActive: true,
      ...(preferredProvider ? { provider: preferredProvider } : {}),
    };

    const creds = await this.prisma.userCredential.findMany({
      where,
      orderBy: [{ priority: 'desc' }, { createdAt: 'desc' }],
    });

    const mapped = creds.map((c) => ({
      id: c.id,
      apiKey: this.crypto.decrypt(c.encryptedApiKey),
      provider: c.provider,
      endpointUrl: sanitizeBaseUrl(c.endpointUrl),
      defaultModel: c.defaultModel,
      priority: c.priority ?? 0,
      inCooldown: this.isCapabilityInCooldown(c.capabilityHealth, capability),
    }));

    // Try non-cooled-down credentials first; keep cooled-down ones at the end as last resort
    const healthy = mapped.filter((c) => !c.inCooldown);
    const cooled = mapped.filter((c) => c.inCooldown);
    return healthy.length > 0 ? [...healthy, ...cooled] : cooled;
  }

  async update(userId: string, id: string, dto: UpdateCredentialDto) {
    await this.findOne(userId, id);

    let encryptedApiKey: string | undefined;
    let maskedKeyHint: string | undefined;

    if (dto.apiKey) {
      encryptedApiKey = this.crypto.encrypt(dto.apiKey.trim());
      maskedKeyHint = this.maskKey(dto.apiKey.trim());
    }

    const rawEndpoint = dto.endpointUrl !== undefined ? dto.endpointUrl : dto.baseUrl;
    const sanitizedEndpoint =
      rawEndpoint !== undefined ? sanitizeBaseUrl(rawEndpoint) : undefined;

    const shouldResetHealth =
      dto.apiKey !== undefined ||
      rawEndpoint !== undefined ||
      dto.defaultModel !== undefined ||
      dto.priority !== undefined;

    return this.prisma.userCredential.update({
      where: { id },
      data: {
        label: dto.label?.trim(),
        encryptedApiKey,
        maskedKeyHint,
        endpointUrl: sanitizedEndpoint,
        defaultModel: dto.defaultModel !== undefined ? dto.defaultModel.trim() || null : undefined,
        priority: dto.priority,
        monthlyBudgetUsd: dto.monthlyBudgetUsd ?? dto.monthlyCapUsd,
        initialBalanceUsd: dto.initialBalanceUsd,
        lowBalanceAlertUsd: dto.lowBalanceAlertUsd,
        ...(shouldResetHealth
          ? { capabilityHealth: Prisma.DbNull, isActive: true }
          : {}),
      },
      select: {
        id: true,
        provider: true,
        label: true,
        maskedKeyHint: true,
        endpointUrl: true,
        defaultModel: true,
        lastVerifiedModel: true,
        priority: true,
        capabilityHealth: true,
        monthlyBudgetUsd: true,
        initialBalanceUsd: true,
        currentSpendUsd: true,
        liveRemainingBalanceUsd: true,
        lowBalanceAlertUsd: true,
        isActive: true,
        lastVerifiedAt: true,
        lastBalanceSyncAt: true,
      },
    });
  }

  async remove(userId: string, id: string) {
    await this.findOne(userId, id);

    await this.prisma.userCredential.delete({
      where: { id },
    });

    return { message: `Credential ${id} deleted successfully` };
  }

  async discoverModels(userId: string, id: string) {
    const { apiKey, provider, endpointUrl, defaultModel } = await this.getDecryptedKey(userId, id);
    const cleanEndpoint = sanitizeBaseUrl(endpointUrl);
    const models = await discoverProviderModels(provider, apiKey, cleanEndpoint, defaultModel);
    return { provider, models };
  }

  async verify(userId: string, id: string) {
    const { apiKey, provider, endpointUrl: rawEndpointUrl, defaultModel } = await this.getDecryptedKey(userId, id);
    const endpointUrl = sanitizeBaseUrl(rawEndpointUrl);
    const startMs = Date.now();
    let winningModel = defaultModel || '';
    let discoveredModels: string[] = [];

    try {
      if (!apiKey || apiKey.trim().length < 8) {
        throw new Error('API key is too short or empty (minimum 8 characters required).');
      }

      if (provider === ProviderType.GEMINI) {
        discoveredModels = await discoverProviderModels(provider, apiKey.trim(), endpointUrl, defaultModel);
        const base = endpointUrl || 'https://generativelanguage.googleapis.com/v1beta';
        const prioritized = [
          ...(defaultModel ? [defaultModel] : []),
          'gemini-2.5-flash',
          ...discoveredModels,
        ].filter((m, idx, arr) => Boolean(m) && arr.indexOf(m) === idx);

        try {
          const outcome = await executeWithModelFallback(
            prioritized.slice(0, 4),
            id,
            async (candidateModel) => {
              const url = `${base}/models/${candidateModel}:generateContent?key=${encodeURIComponent(apiKey.trim())}`;
              const res = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  contents: [{ parts: [{ text: 'ping' }] }],
                  generationConfig: { maxOutputTokens: 1 },
                }),
                signal: AbortSignal.timeout(20000),
              });
              if (res.ok) {
                return { ok: true, status: res.status, result: true };
              }
              const errBody = await res.text();
              let detail = errBody;
              try {
                const parsed = JSON.parse(errBody);
                detail = parsed?.error?.message || errBody;
              } catch {}
              return { ok: false, status: res.status, errorText: `HTTP ${res.status} (${provider} ${candidateModel}): ${detail}` };
            },
          );
          winningModel = outcome.model;
        } catch (genErr: any) {
          // If generateContent timed out or rate-limited, verify key directly via lightweight /models auth check
          const modelsRes = await fetch(`${base}/models?key=${encodeURIComponent(apiKey.trim())}`, {
            signal: AbortSignal.timeout(15000),
          });
          if (!modelsRes.ok) {
            throw genErr;
          }
          winningModel = defaultModel || discoveredModels[0] || 'gemini-2.5-flash';
        }
      } else if (
        provider === ProviderType.HUGGINGFACE ||
        apiKey.trim().startsWith('hf_') ||
        (endpointUrl || '').includes('huggingface.co')
      ) {
        const res = await fetch('https://huggingface.co/api/whoami-v2', {
          headers: { Authorization: `Bearer ${apiKey.trim()}` },
          signal: AbortSignal.timeout(12000),
        });
        if (!res.ok) {
          const errBody = await res.text();
          throw new Error(`HTTP ${res.status} (HUGGINGFACE whoami-v2): ${errBody}`);
        }
        const whoami = (await res.json()) as { name?: string };
        discoveredModels = ['black-forest-labs/FLUX.1-schnell', 'black-forest-labs/FLUX.1-dev'];
        winningModel = defaultModel || discoveredModels[0];
        this.logger.log(`Verified Hugging Face token for account "${whoami?.name || 'hf-user'}"`);
      } else if (
        provider === ProviderType.OPENAI ||
        provider === ProviderType.OPENROUTER ||
        provider === ProviderType.CUSTOM_COMPATIBLE
      ) {
        discoveredModels = await discoverProviderModels(provider, apiKey.trim(), endpointUrl, defaultModel);
        winningModel = defaultModel || discoveredModels[0] || 'openai-compatible';
      } else if (provider === ProviderType.ANTHROPIC) {
        discoveredModels = await discoverProviderModels(provider, apiKey.trim(), endpointUrl, defaultModel);
        winningModel = defaultModel || discoveredModels[0] || 'claude-3-5-sonnet';
      } else if (provider === ProviderType.ELEVENLABS) {
        const headers = { 'xi-api-key': apiKey.trim() };
        const userRes = await fetch('https://api.elevenlabs.io/v1/user', {
          headers,
          signal: AbortSignal.timeout(12000),
        });
        if (userRes.ok) {
          winningModel = 'eleven_multilingual_v2';
          discoveredModels = ['eleven_multilingual_v2', 'eleven_turbo_v2_5'];
        } else {
          const userErr = await userRes.text();
          // Support scoped TTS keys lacking `user_read` by falling back to `/v1/voices` or `/v1/models`
          const voicesRes = await fetch('https://api.elevenlabs.io/v1/voices', {
            headers,
            signal: AbortSignal.timeout(12000),
          });
          if (voicesRes.ok) {
            winningModel = 'eleven_multilingual_v2';
            discoveredModels = ['eleven_multilingual_v2', 'eleven_turbo_v2_5'];
          } else {
            const modelsRes = await fetch('https://api.elevenlabs.io/v1/models', {
              headers,
              signal: AbortSignal.timeout(12000),
            });
            if (!modelsRes.ok) {
              throw new Error(`HTTP ${userRes.status} (${provider}): ${userErr}`);
            }
            const modelsJson = (await modelsRes.json()) as Array<{ model_id?: string }>;
            discoveredModels = Array.isArray(modelsJson)
              ? modelsJson.map((m) => m.model_id).filter((id): id is string => Boolean(id))
              : ['eleven_multilingual_v2'];
            winningModel = defaultModel || discoveredModels[0] || 'eleven_multilingual_v2';
          }
        }
      } else if (endpointUrl) {
        winningModel = defaultModel || 'custom-endpoint';
        const res = await fetch(endpointUrl, {
          method: 'HEAD',
          headers: { Authorization: `Bearer ${apiKey.trim()}` },
          signal: AbortSignal.timeout(10000),
        });
        if (res.status === 401 || res.status === 403) {
          throw new Error(`HTTP ${res.status} (${provider}): Unauthorized at ${endpointUrl}`);
        }
      } else {
        winningModel = defaultModel || 'vault-key-format';
      }

      const latencyMs = Date.now() - startMs;
      let autoHealed: AutoHealedInfo | undefined;
      if (defaultModel && winningModel && defaultModel !== winningModel && provider === ProviderType.GEMINI) {
        autoHealed =
          (await this.persistHealedCredentialModel(id, provider, defaultModel, winningModel, 'TEXT')) ||
          undefined;
      } else {
        await this.prisma.userCredential.update({
          where: { id },
          data: { lastVerifiedAt: new Date(), lastVerifiedModel: winningModel || null, isActive: true },
        });
      }

      const message = autoHealed
        ? `⚡ Auto-Healed ${provider}: ${autoHealed.fromModel} → ${autoHealed.toModel} (${latencyMs}ms)`
        : `Verified live ${provider}${winningModel ? ` (${winningModel})` : ''} in ${latencyMs}ms`;

      return {
        success: true,
        valid: true,
        verified: true,
        provider,
        model: winningModel,
        discoveredModels: discoveredModels.slice(0, 8),
        latencyMs,
        message,
        ...(autoHealed ? { autoHealed } : {}),
      };
    } catch (err: any) {
      const latencyMs = Date.now() - startMs;
      const fullError = err?.message || String(err);
      await this.prisma.userCredential.update({
        where: { id },
        data: { lastVerifiedAt: null, lastVerifiedModel: null, isActive: false },
      });
      return {
        success: false,
        valid: false,
        verified: false,
        provider,
        model: winningModel,
        latencyMs,
        message: fullError,
        error: fullError,
      };
    }
  }

  async probe(userId: string, id: string, dto?: ProbeCredentialDto) {
    const credRecord = await this.findOne(userId, id);
    const { apiKey, provider, endpointUrl: rawEndpointUrl, defaultModel } = await this.getDecryptedKey(userId, id);
    const sanitizedBaseUrl = sanitizeBaseUrl(rawEndpointUrl);
    const trimmedKey = apiKey.trim();
    const capability: AiCapability =
      dto?.capability || (provider === ProviderType.ELEVENLABS ? 'AUDIO' : 'IMAGE');
    const targetModel = dto?.modelId?.trim() || defaultModel?.trim() || (
      provider === ProviderType.HUGGINGFACE || trimmedKey.startsWith('hf_') || (sanitizedBaseUrl || '').includes('huggingface.co')
        ? 'black-forest-labs/FLUX.1-schnell'
        : provider === ProviderType.GEMINI
          ? 'imagen-3.0-generate-002'
          : provider === ProviderType.ELEVENLABS
            ? 'eleven_multilingual_v2'
            : 'dall-e-3'
    );
    const protocol = resolveWireProtocol(provider, sanitizedBaseUrl, trimmedKey);

    // 1. Auth / Identity Check
    let auth: { ok: boolean; status: number | string; identity?: string; message: string } = {
      ok: false,
      status: 0,
      message: 'Not checked',
    };

    try {
      if (protocol === 'hf-inference-router') {
        const res = await fetch('https://huggingface.co/api/whoami-v2', {
          headers: { Authorization: `Bearer ${trimmedKey}` },
          signal: AbortSignal.timeout(10000),
        });
        const bodyText = await res.text();
        if (res.ok) {
          let identity = 'hf-user';
          try {
            const parsed = JSON.parse(bodyText);
            identity = parsed?.name || identity;
          } catch {}
          auth = { ok: true, status: res.status, identity, message: `Authenticated as ${identity}` };
        } else {
          auth = { ok: false, status: res.status, message: `HTTP ${res.status} (HF whoami-v2): ${bodyText.slice(0, 240)}` };
        }
      } else if (protocol === 'google-genai') {
        const base = sanitizedBaseUrl || 'https://generativelanguage.googleapis.com/v1beta';
        const res = await fetch(`${base}/models?key=${encodeURIComponent(trimmedKey)}`, {
          signal: AbortSignal.timeout(10000),
        });
        if (res.ok) {
          const data = (await res.json()) as { models?: unknown[] };
          auth = {
            ok: true,
            status: res.status,
            identity: 'gemini-api-key',
            message: `Authenticated (${Array.isArray(data.models) ? data.models.length : 0} models visible)`,
          };
        } else {
          const errText = await res.text();
          auth = { ok: false, status: res.status, message: `HTTP ${res.status} (GEMINI /models): ${errText.slice(0, 240)}` };
        }
      } else if (protocol === 'elevenlabs-tts') {
        const headers = { 'xi-api-key': trimmedKey };
        const userRes = await fetch('https://api.elevenlabs.io/v1/user', {
          headers,
          signal: AbortSignal.timeout(10000),
        });
        if (userRes.ok) {
          auth = { ok: true, status: userRes.status, identity: 'elevenlabs-user', message: 'Authenticated with ElevenLabs (/v1/user)' };
        } else {
          const userErr = await userRes.text();
          // Fallback for scoped TTS keys lacking user_read permission
          const voicesRes = await fetch('https://api.elevenlabs.io/v1/voices', {
            headers,
            signal: AbortSignal.timeout(10000),
          });
          if (voicesRes.ok) {
            auth = {
              ok: true,
              status: voicesRes.status,
              identity: 'elevenlabs-scoped-tts',
              message: 'Authenticated with ElevenLabs scoped TTS key (/v1/voices)',
            };
          } else {
            const modelsRes = await fetch('https://api.elevenlabs.io/v1/models', {
              headers,
              signal: AbortSignal.timeout(10000),
            });
            if (modelsRes.ok) {
              auth = {
                ok: true,
                status: modelsRes.status,
                identity: 'elevenlabs-scoped-tts',
                message: 'Authenticated with ElevenLabs scoped TTS key (/v1/models)',
              };
            } else {
              auth = { ok: false, status: userRes.status, message: `HTTP ${userRes.status} (ElevenLabs): ${userErr.slice(0, 240)}` };
            }
          }
        }
      } else if (protocol === 'openai-images') {
        const base = sanitizedBaseUrl || (provider === ProviderType.OPENROUTER ? 'https://openrouter.ai/api/v1' : 'https://api.openai.com/v1');
        const res = await fetch(`${base}/models`, {
          headers: { Authorization: `Bearer ${trimmedKey}` },
          signal: AbortSignal.timeout(10000),
        });
        if (res.ok) {
          auth = { ok: true, status: res.status, identity: provider, message: `Authenticated at ${base}/models` };
        } else {
          auth = { ok: false, status: res.status, message: `HTTP ${res.status} (${base}/models): ${(await res.text()).slice(0, 240)}` };
        }
      } else {
        auth = {
          ok: trimmedKey.length >= 8,
          status: trimmedKey.length >= 8 ? 200 : 400,
          identity: provider,
          message: trimmedKey.length >= 8 ? 'Key format present' : 'Key too short',
        };
      }
    } catch (err: any) {
      auth = { ok: false, status: 'EXCEPTION', message: err?.message || String(err) };
    }

    // 2. Granular Capability Status
    const allCaps: AiCapability[] = ['TEXT', 'IMAGE', 'AUDIO', 'VIDEO'];
    const healthMap = (credRecord.capabilityHealth || {}) as CapabilityHealthMap;
    const now = Date.now();
    const capabilities = allCaps.map((cap) => {
      const entry = healthMap[cap];
      if (entry?.status === 'COOLDOWN' && typeof entry.cooldownUntil === 'number' && entry.cooldownUntil > now) {
        return {
          capability: cap,
          status: 'COOLDOWN' as const,
          cooldownRemainingSec: Math.ceil((entry.cooldownUntil - now) / 1000),
          reason: entry.reason || 'Rate-limited / quota exhausted',
        };
      }
      return {
        capability: cap,
        status: 'ACTIVE' as const,
        cooldownRemainingSec: 0,
        reason: null as string | null,
      };
    });

    const requestedCapState = capabilities.find((c) => c.capability === capability);

    // 3. Candidate Routes & Sub-Providers Check
    const routes: Array<{
      route: string;
      subProvider: string;
      model: string;
      status: 'READY' | 'BLOCKED';
      httpStatus: number | string;
      reason: string;
    }> = [];

    let effectiveTargetModel = targetModel;
    let autoHealed: AutoHealedInfo | undefined;

    if (protocol === 'hf-inference-router') {
      if (capability === 'TEXT') {
        const textModels = [
          ...(effectiveTargetModel && !isImageOnlyDiffusionModelId(effectiveTargetModel)
            ? [effectiveTargetModel]
            : []),
          ...SELF_HEALING_MODEL_CHAINS.HF_TEXT,
        ].filter((m, idx, arr) => Boolean(m) && arr.indexOf(m) === idx);
        for (const m of textModels) {
          const textUrl = 'https://router.huggingface.co/v1/chat/completions';
          try {
            const probeRes = await fetch(textUrl, {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${trimmedKey}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({ model: m, messages: [{ role: 'user', content: 'ping' }], max_tokens: 1 }),
              signal: AbortSignal.timeout(8000),
            });
            if (probeRes.ok) {
              routes.push({
                route: textUrl,
                subProvider: 'hf-v1-chat',
                model: m,
                status: requestedCapState?.status === 'COOLDOWN' ? 'BLOCKED' : 'READY',
                httpStatus: probeRes.status,
                reason: 'Reachable (OpenAI-compatible /v1/chat/completions)',
              });
              break;
            }
            const errTxt = (await probeRes.text()).slice(0, 180);
            routes.push({
              route: textUrl,
              subProvider: 'hf-v1-chat',
              model: m,
              status: 'BLOCKED',
              httpStatus: probeRes.status,
              reason: `HTTP ${probeRes.status}: ${errTxt}`,
            });
            if (!isHealableModelError(probeRes.status, errTxt)) break;
          } catch (err: any) {
            routes.push({
              route: textUrl,
              subProvider: 'hf-v1-chat',
              model: m,
              status: 'BLOCKED',
              httpStatus: 'EXCEPTION',
              reason: err?.message || String(err),
            });
          }
        }
      } else {
        const initialImageModel = isTextOnlyLlmModelId(effectiveTargetModel)
          ? SELF_HEALING_MODEL_CHAINS.HF_IMAGE[0]
          : effectiveTargetModel;
        const modelChain = [
          initialImageModel,
          ...SELF_HEALING_MODEL_CHAINS.HF_IMAGE,
        ].filter((m, idx, arr) => Boolean(m) && arr.indexOf(m) === idx);

        const attemptedProbeModels = new Set<string>();
        let sawHealableFailure = false;

        for (const candidateModelId of modelChain) {
          if (attemptedProbeModels.has(candidateModelId)) continue;
          attemptedProbeModels.add(candidateModelId);

          const hfCandidates = await resolveHuggingFaceImageCandidates(
            candidateModelId,
            trimmedKey,
            candidateModelId === initialImageModel ? sanitizedBaseUrl : null,
          );

          let foundReadyForModel = false;
          for (const cand of hfCandidates) {
            try {
              // Lightweight non-generative POST validation probe (empty body triggers 400/422 on live routes, 404/410/403 on missing/deprecated/gated routes)
              const probeRes = await fetch(cand.url, {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${trimmedKey}`,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({}),
                signal: AbortSignal.timeout(8000),
              });
              const isAuthBlocked = !auth.ok || probeRes.status === 401;
              const errTxt = probeRes.ok ? '' : (await probeRes.text()).slice(0, 180);
              const isHealable = isHealableModelError(probeRes.status, errTxt);
              const isServerBlocked = probeRes.status >= 500;

              if (isAuthBlocked) {
                routes.push({
                  route: cand.url,
                  subProvider: cand.subProvider,
                  model: cand.modelId,
                  status: 'BLOCKED',
                  httpStatus: !auth.ok ? auth.status : probeRes.status,
                  reason: !auth.ok ? auth.message : `HTTP ${probeRes.status} Unauthorized`,
                });
              } else if (isHealable || probeRes.status === 403 || isServerBlocked) {
                if (isHealable) sawHealableFailure = true;
                routes.push({
                  route: cand.url,
                  subProvider: cand.subProvider,
                  model: cand.modelId,
                  status: 'BLOCKED',
                  httpStatus: probeRes.status,
                  reason: `HTTP ${probeRes.status}${errTxt ? `: ${errTxt}` : ' Route unavailable'}`,
                });
              } else {
                routes.push({
                  route: cand.url,
                  subProvider: cand.subProvider,
                  model: cand.modelId,
                  status: requestedCapState?.status === 'COOLDOWN' ? 'BLOCKED' : 'READY',
                  httpStatus: probeRes.status,
                  reason:
                    requestedCapState?.status === 'COOLDOWN'
                      ? `Capability ${capability} in cooldown (${requestedCapState.cooldownRemainingSec}s)`
                      : `Reachable (${cand.payloadFormat}, HTTP ${probeRes.status})`,
                });
                foundReadyForModel = true;
                break;
              }
            } catch (err: any) {
              routes.push({
                route: cand.url,
                subProvider: cand.subProvider,
                model: cand.modelId,
                status: 'BLOCKED',
                httpStatus: 'EXCEPTION',
                reason: err?.message || String(err),
              });
            }
          }

          if (foundReadyForModel) {
            if (sawHealableFailure && candidateModelId !== initialImageModel && auth.ok) {
              effectiveTargetModel = candidateModelId;
              autoHealed =
                (await this.persistHealedCredentialModel(
                  id,
                  provider,
                  initialImageModel,
                  candidateModelId,
                  'IMAGE',
                )) || undefined;
            }
            break;
          }
        }
      }
    } else if (protocol === 'google-genai') {
      const base = sanitizedBaseUrl || 'https://generativelanguage.googleapis.com/v1beta';
      let models: string[] = [];
      try {
        models = await discoverGeminiModels(trimmedKey, capability, base);
      } catch {}
      const listToReport = models.length > 0 ? models.slice(0, 5) : [...SELF_HEALING_MODEL_CHAINS.GEMINI_TEXT];
      const normalizedTarget = effectiveTargetModel.replace(/^models\//, '');
      const targetMissingInLive =
        auth.ok &&
        defaultModel &&
        models.length > 0 &&
        !models.some((m) => m.replace(/^models\//, '') === normalizedTarget) &&
        capability !== 'IMAGE';
      if (targetMissingInLive) {
        const replacement =
          SELF_HEALING_MODEL_CHAINS.GEMINI_TEXT.find((m) => models.includes(m)) || models[0];
        if (replacement && replacement !== normalizedTarget) {
          effectiveTargetModel = replacement;
          autoHealed =
            (await this.persistHealedCredentialModel(
              id,
              provider,
              normalizedTarget,
              replacement,
              capability,
            )) || undefined;
        }
      }
      for (const m of listToReport) {
        const endpoint = m.startsWith('imagen-') ? `${base}/models/${m}:predict` : `${base}/models/${m}:generateContent`;
        const isReady = auth.ok && requestedCapState?.status !== 'COOLDOWN';
        routes.push({
          route: endpoint,
          subProvider: 'google-genai',
          model: m,
          status: isReady ? 'READY' : 'BLOCKED',
          httpStatus: auth.status,
          reason: !auth.ok
            ? auth.message
            : requestedCapState?.status === 'COOLDOWN'
              ? `Capability ${capability} in cooldown (${requestedCapState.cooldownRemainingSec}s): ${requestedCapState.reason}`
              : 'Discovered and ready',
        });
      }
    } else if (protocol === 'elevenlabs-tts') {
      const endpoint = `https://api.elevenlabs.io/v1/text-to-speech/${targetModel}`;
      const isReady = auth.ok && requestedCapState?.status !== 'COOLDOWN';
      routes.push({
        route: 'https://api.elevenlabs.io/v1/text-to-speech',
        subProvider: 'elevenlabs-tts',
        model: targetModel,
        status: isReady ? 'READY' : 'BLOCKED',
        httpStatus: auth.status,
        reason: !auth.ok
          ? auth.message
          : requestedCapState?.status === 'COOLDOWN'
            ? `Capability ${capability} in cooldown (${requestedCapState.cooldownRemainingSec}s)`
            : `AUDIO TTS endpoint ready (${endpoint})`,
      });
    } else {
      const base = sanitizedBaseUrl || (protocol === 'fal-queue' ? 'https://queue.fal.run' : 'https://api.openai.com/v1');
      const endpoint = protocol === 'fal-queue' ? `${base}/${targetModel}` : `${base}/images/generations`;
      const isReady = auth.ok && requestedCapState?.status !== 'COOLDOWN';
      routes.push({
        route: endpoint,
        subProvider: protocol,
        model: targetModel,
        status: isReady ? 'READY' : 'BLOCKED',
        httpStatus: auth.status,
        reason: !auth.ok
          ? auth.message
          : requestedCapState?.status === 'COOLDOWN'
            ? `Capability ${capability} in cooldown (${requestedCapState.cooldownRemainingSec}s)`
            : 'Endpoint configured and auth valid',
      });
    }

    const readyRoutes = routes.filter((r) => r.status === 'READY').length;
    const blockedRoutes = routes.filter((r) => r.status === 'BLOCKED').length;
    const overallReady = auth.ok && readyRoutes > 0;

    if (overallReady) {
      const firstReadyModel = routes.find((r) => r.status === 'READY')?.model || effectiveTargetModel;
      await this.prisma.userCredential.update({
        where: { id },
        data: {
          lastVerifiedAt: new Date(),
          lastVerifiedModel: firstReadyModel || null,
          isActive: true,
        },
      });
    }

    return {
      credentialId: id,
      provider,
      label: credRecord.label,
      sanitizedBaseUrl,
      targetModel: effectiveTargetModel,
      capability,
      protocol,
      auth,
      capabilities,
      routes,
      summary: {
        readyRoutes,
        blockedRoutes,
        overallReady,
      },
      ...(autoHealed ? { autoHealed } : {}),
    };
  }

  async autoHealAll(userId: string) {
    const creds = await this.prisma.userCredential.findMany({
      where: { userId },
      orderBy: [{ priority: 'desc' }, { createdAt: 'desc' }],
      select: { id: true, provider: true, label: true, defaultModel: true },
    });

    const results: Array<{
      credentialId: string;
      provider: ProviderType;
      label: string;
      overallReady: boolean;
      targetModel: string;
      autoHealed?: AutoHealedInfo;
      error?: string;
    }> = [];

    for (const cred of creds) {
      try {
        const probeRes = await this.probe(userId, cred.id);
        results.push({
          credentialId: cred.id,
          provider: cred.provider,
          label: cred.label,
          overallReady: probeRes.summary.overallReady,
          targetModel: probeRes.targetModel,
          ...(probeRes.autoHealed ? { autoHealed: probeRes.autoHealed } : {}),
        });
      } catch (err: any) {
        results.push({
          credentialId: cred.id,
          provider: cred.provider,
          label: cred.label,
          overallReady: false,
          targetModel: cred.defaultModel || '',
          error: err?.message || String(err),
        });
      }
    }

    const healedCount = results.filter((r) => Boolean(r.autoHealed)).length;
    return {
      healedCount,
      totalChecked: creds.length,
      results,
    };
  }

  async syncBalance(userId: string, id: string) {
    const cred = await this.findOne(userId, id);
    const now = new Date();

    // Calculate remaining headroom against initialBalance / monthlyBudget
    let liveRemaining: number | null = null;
    if (cred.initialBalanceUsd !== null) {
      liveRemaining = Math.max(0, Number(cred.initialBalanceUsd) - Number(cred.currentSpendUsd));
    } else if (cred.monthlyBudgetUsd !== null) {
      liveRemaining = Math.max(0, Number(cred.monthlyBudgetUsd) - Number(cred.currentSpendUsd));
    }

    const updated = await this.prisma.userCredential.update({
      where: { id },
      data: {
        liveRemainingBalanceUsd: liveRemaining !== null ? liveRemaining : undefined,
        lastBalanceSyncAt: now,
      },
      select: {
        id: true,
        provider: true,
        label: true,
        currentSpendUsd: true,
        liveRemainingBalanceUsd: true,
        monthlyBudgetUsd: true,
        lowBalanceAlertUsd: true,
        lastBalanceSyncAt: true,
      },
    });

    const isLow =
      updated.lowBalanceAlertUsd !== null &&
      updated.liveRemainingBalanceUsd !== null &&
      Number(updated.liveRemainingBalanceUsd) <= Number(updated.lowBalanceAlertUsd);

    return {
      ...updated,
      isLowBalanceAlert: isLow,
    };
  }

  async deductSpend(credentialId: string, costUsd: number) {
    if (!credentialId || costUsd <= 0) return;

    try {
      const cred = await this.prisma.userCredential.findUnique({ where: { id: credentialId } });
      if (!cred) return;

      const newSpend = Number(cred.currentSpendUsd) + costUsd;
      let newLiveRemaining = cred.liveRemainingBalanceUsd !== null ? Number(cred.liveRemainingBalanceUsd) - costUsd : null;
      if (newLiveRemaining !== null && newLiveRemaining < 0) newLiveRemaining = 0;

      await this.prisma.userCredential.update({
        where: { id: credentialId },
        data: {
          currentSpendUsd: newSpend,
          liveRemainingBalanceUsd: newLiveRemaining !== null ? newLiveRemaining : undefined,
        },
      });
    } catch (err) {
      this.logger.warn(`Could not update credential spend ledger: ${err.message}`);
    }
  }

  private maskKey(key: string): string {
    if (key.length <= 8) return '****';
    const prefix = key.slice(0, 3);
    const suffix = key.slice(-4);
    return `${prefix}...${suffix}`;
  }
}
