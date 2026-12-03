import { ProviderType } from '@prisma/client';

/** In-memory winning model cache per credential ID to avoid repeated discovery latency */
const winningModelCache = new Map<string, string>();

export function getCachedWinningModel(credentialId?: string): string | undefined {
  return credentialId ? winningModelCache.get(credentialId) : undefined;
}

export function setCachedWinningModel(credentialId: string | undefined, model: string): void {
  if (credentialId && model) {
    winningModelCache.set(credentialId, model);
  }
}

/**
 * Ranks concrete versioned Gemini Flash models ahead of unstable `-latest` / `-preview` aliases.
 */
function rankGeminiModel(id: string): number {
  const isAlias = id.endsWith('-latest') || id.includes('-exp');
  const isPreview = id.includes('preview');
  const basePenalty = isAlias ? -30 : isPreview ? -10 : 0;

  if (id.includes('flash') && !id.includes('8b') && !id.includes('lite')) {
    const verMatch = id.match(/gemini-(\d+(?:\.\d+)?)-flash/);
    const ver = verMatch ? parseFloat(verMatch[1]) : 1.0;
    return 100 + ver * 10 + basePenalty;
  }
  if (id.includes('flash')) return 70 + basePenalty;
  if (id.includes('pro')) {
    const verMatch = id.match(/gemini-(\d+(?:\.\d+)?)-pro/);
    const ver = verMatch ? parseFloat(verMatch[1]) : 1.0;
    return 50 + ver * 5 + basePenalty;
  }
  return 10 + basePenalty;
}

export type AiCapability = 'TEXT' | 'IMAGE' | 'AUDIO' | 'VIDEO';

/**
 * Dynamically discovers available Google Gemini models filtered strictly by capability
 * (`TEXT`, `IMAGE`, `AUDIO`, or `VIDEO`) via `GET /v1beta/models`.
 */
export async function discoverGeminiModels(
  apiKey: string,
  capability: AiCapability = 'TEXT',
  customBaseUrl?: string | null,
): Promise<string[]> {
  const trimmedKey = apiKey.trim();
  const base = (customBaseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
  const listUrl = `${base}/models?key=${encodeURIComponent(trimmedKey)}`;
  const res = await fetch(listUrl, {
    method: 'GET',
    signal: AbortSignal.timeout(10000),
  });

  if (!res.ok) {
    const errBody = await res.text();
    let detail = errBody;
    try {
      const parsed = JSON.parse(errBody);
      detail = parsed?.error?.message || errBody;
    } catch {}
    throw new Error(`HTTP ${res.status} (GEMINI models discovery): ${detail}`);
  }

  const data = (await res.json()) as {
    models?: Array<{
      name?: string;
      supportedGenerationMethods?: string[];
    }>;
  };

  const rawModels = (data.models || [])
    .filter((m) => Boolean(m.name))
    .map((m) => ({
      id: (m.name as string).replace(/^models\//, ''),
      methods: Array.isArray(m.supportedGenerationMethods) ? m.supportedGenerationMethods : [],
    }));

  let candidates: string[] = [];

  if (capability === 'TEXT') {
    candidates = rawModels
      .filter((m) => m.methods.includes('generateContent'))
      .map((m) => m.id)
      .filter(
        (id) =>
          id.includes('gemini') &&
          !id.includes('-tts') &&
          !id.includes('-image') &&
          !id.includes('-embedding') &&
          !id.includes('embedding') &&
          !id.includes('-robotics') &&
          !id.includes('-computer-use') &&
          !id.includes('imagen-') &&
          !id.includes('veo-') &&
          !id.includes('audio') &&
          !id.includes('vision'),
      );
  } else if (capability === 'IMAGE') {
    candidates = rawModels
      .map((m) => m.id)
      .filter((id) => id.includes('imagen-') || id.includes('-image'));
  } else if (capability === 'AUDIO') {
    candidates = rawModels
      .map((m) => m.id)
      .filter((id) => id.includes('-tts') || id.includes('audio'));
  } else if (capability === 'VIDEO') {
    candidates = rawModels
      .map((m) => m.id)
      .filter((id) => id.includes('veo-'));
  }

  if (candidates.length === 0) {
    throw new Error(`No Gemini models supporting ${capability} capability are enabled for this API key.`);
  }

  if (capability === 'TEXT') {
    return [...candidates].sort((a, b) => rankGeminiModel(b) - rankGeminiModel(a));
  }
  return candidates;
}

export async function discoverGeminiFlashModels(
  apiKey: string,
  customBaseUrl?: string | null,
): Promise<string[]> {
  return discoverGeminiModels(apiKey, 'TEXT', customBaseUrl);
}

/**
 * Universal live model discovery across Gemini, OpenAI, Anthropic, OpenRouter,
 * and OpenAI-compatible custom providers (`CUSTOM_COMPATIBLE`).
 */
export async function discoverProviderModels(
  provider: ProviderType,
  apiKey: string,
  endpointUrl?: string | null,
  defaultModel?: string | null,
  capability: AiCapability = 'TEXT',
): Promise<string[]> {
  const trimmedKey = apiKey.trim();

  if (provider === ProviderType.GEMINI) {
    const models = await discoverGeminiModels(trimmedKey, capability, endpointUrl);
    const isIncompatibleTextDefault =
      capability === 'TEXT' &&
      Boolean(defaultModel) &&
      /(?:-image|-tts|imagen-|veo-|flux|sdxl|stable-diffusion|whisper)/i.test(defaultModel || '');
    if (defaultModel && !isIncompatibleTextDefault) {
      return [defaultModel, ...models.filter((m) => m !== defaultModel)];
    }
    return models;
  }

  if (provider === ProviderType.ANTHROPIC) {
    const base = (endpointUrl || 'https://api.anthropic.com/v1').replace(/\/+$/, '');
    const res = await fetch(`${base}/models`, {
      headers: {
        'x-api-key': trimmedKey,
        'anthropic-version': '2023-06-01',
      },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      const errBody = await res.text();
      throw new Error(`HTTP ${res.status} (${provider} models discovery): ${errBody}`);
    }
    const body = (await res.json()) as { data?: Array<{ id: string }> };
    const models = (body.data || []).map((m) => m.id).filter(Boolean);
    if (defaultModel) return [defaultModel, ...models.filter((m) => m !== defaultModel)];
    return models.length > 0 ? models : ['claude-3-5-sonnet-latest'];
  }

  if (provider === ProviderType.HUGGINGFACE) {
    const defaults = ['black-forest-labs/FLUX.1-schnell', 'black-forest-labs/FLUX.1-dev'];
    return defaultModel ? [defaultModel, ...defaults.filter((m) => m !== defaultModel)] : defaults;
  }

  if (
    provider === ProviderType.OPENAI ||
    provider === ProviderType.OPENROUTER ||
    provider === ProviderType.CUSTOM_COMPATIBLE
  ) {
    const defaultBase =
      provider === ProviderType.OPENROUTER ? 'https://openrouter.ai/api/v1' : 'https://api.openai.com/v1';
    const base = (endpointUrl || defaultBase).replace(/\/+$/, '');
    const res = await fetch(`${base}/models`, {
      headers: { Authorization: `Bearer ${trimmedKey}` },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      if (
        provider === ProviderType.CUSTOM_COMPATIBLE &&
        (res.status === 404 || res.status === 410) &&
        (base.includes('router.huggingface.co') || Boolean(defaultModel))
      ) {
        return defaultModel ? [defaultModel] : ['black-forest-labs/FLUX.1-schnell'];
      }
      const errBody = await res.text();
      let detail = errBody;
      try {
        const parsed = JSON.parse(errBody);
        detail = parsed?.error?.message || errBody;
      } catch {}
      throw new Error(`HTTP ${res.status} (${provider} models discovery): ${detail}`);
    }
    const body = (await res.json()) as { data?: Array<{ id: string }>; models?: Array<{ id?: string; name?: string }> };
    const rawIds = [
      ...(body.data || []).map((m) => m.id),
      ...(body.models || []).map((m) => m.id || m.name || ''),
    ].filter(Boolean);
    const filtered = rawIds.filter((id) => {
      const lower = id.toLowerCase();
      if (capability === 'TEXT') {
        return (
          !lower.includes('embedding') &&
          !lower.includes('tts') &&
          !lower.includes('whisper') &&
          !lower.includes('dall-e') &&
          !lower.includes('gpt-image') &&
          !lower.includes('sora')
        );
      }
      if (capability === 'IMAGE') {
        return (
          lower.includes('dall-e') ||
          lower.includes('image') ||
          lower.includes('flux') ||
          lower.includes('imagen') ||
          lower.includes('sdxl') ||
          lower.includes('ideogram')
        );
      }
      if (capability === 'AUDIO') {
        return lower.includes('tts') || lower.includes('whisper') || lower.includes('audio');
      }
      if (capability === 'VIDEO') {
        return (
          lower.includes('sora') ||
          lower.includes('veo') ||
          lower.includes('kling') ||
          lower.includes('runway') ||
          lower.includes('luma') ||
          lower.includes('video')
        );
      }
      return true;
    });
    const list = filtered.length > 0 ? filtered : rawIds;
    const isIncompatibleTextDefault =
      capability === 'TEXT' &&
      Boolean(defaultModel) &&
      /(?:flux(?:\.1)?|stable-diffusion|sdxl|dall-e|imagen|gpt-image|ideogram|whisper|-tts)/i.test(
        defaultModel || '',
      );
    if (defaultModel && !isIncompatibleTextDefault) {
      return [defaultModel, ...list.filter((m) => m !== defaultModel)];
    }
    return list;
  }

  return defaultModel ? [defaultModel] : [];
}

/**
 * Executes an async model call across candidate models with exponential backoff
 * (`500ms -> 1500ms`) on HTTP 503 (High Demand), 429 (Rate Limit), or 404 (Model Not Found).
 */
export async function executeWithModelFallback<T>(
  models: string[],
  credentialId: string | undefined,
  fn: (model: string) => Promise<{ ok: boolean; status: number; result?: T; errorText?: string }>,
): Promise<{ model: string; result: T }> {
  const cached = getCachedWinningModel(credentialId);
  const ordered = cached
    ? [cached, ...models.filter((m) => m !== cached)]
    : [...models];

  const backoffsMs = [500, 1500];
  let lastError = 'No candidate models available';

  for (let i = 0; i < ordered.length; i++) {
    const model = ordered[i];
    const attempt = await fn(model);
    if (attempt.ok && attempt.result !== undefined) {
      setCachedWinningModel(credentialId, model);
      return { model, result: attempt.result };
    }

    lastError = attempt.errorText || `HTTP ${attempt.status} on model ${model}`;
    const isRetryable = attempt.status === 503 || attempt.status === 429 || attempt.status === 404;
    if (!isRetryable) {
      throw new Error(lastError);
    }

    if (i < ordered.length - 1) {
      const delay = backoffsMs[Math.min(i, backoffsMs.length - 1)];
      await new Promise((r) => setTimeout(r, delay));
    }
  }

  throw new Error(lastError);
}
