import { ProviderType } from '@prisma/client';

export type WireProtocol =
  | 'hf-inference-router'
  | 'openai-images'
  | 'google-genai'
  | 'fal-queue'
  | 'elevenlabs-tts';

export interface AutoHealedInfo {
  fromModel: string;
  toModel: string;
  healedAt: string;
}

export const DEAD_IMAGE_MODEL_TTL_MS = 15 * 60 * 1000;
export const deadImageModelCache = new Map<string, { until: number; reason: string }>();

export function clearDeadImageModelCache(): void {
  deadImageModelCache.clear();
}

export function clearDeadImageModel(provider: string, model: string): void {
  deadImageModelCache.delete(`${provider}:${model}`);
}

export const SELF_HEALING_MODEL_CHAINS = {
  HF_IMAGE: [
    'black-forest-labs/FLUX.1-schnell',
    'stabilityai/stable-diffusion-xl-base-1.0',
    'ByteDance/SDXL-Lightning',
    'runwayml/stable-diffusion-v1-5',
  ],
  GEMINI_TEXT: ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'],
  HF_TEXT: [
    'Qwen/Qwen2.5-72B-Instruct',
    'meta-llama/Llama-3.3-70B-Instruct',
    'mistralai/Mistral-7B-Instruct-v0.3',
  ],
} as const;

export function isImageOnlyDiffusionModelId(modelId?: string | null): boolean {
  const m = (modelId || '').toLowerCase();
  if (!m) return false;
  return /(?:flux(?:\.1)?|stable-diffusion|sdxl|dall-e|imagen|gpt-image|ideogram|midjourney)/i.test(m);
}

export function isTextOnlyLlmModelId(modelId?: string | null): boolean {
  const m = (modelId || '').toLowerCase();
  if (!m) return false;
  return /(?:instruct|chat|llama|qwen|mistral|deepseek|gemma|claude|gpt-4|gpt-3|gemini)/i.test(m);
}

export function isHealableModelError(status?: number | string, errorText = ''): boolean {
  const numericStatus = typeof status === 'number' ? status : Number(status);
  const lower = (errorText || '').toLowerCase();
  if (numericStatus === 410 || numericStatus === 404) {
    return true;
  }
  if (
    numericStatus === 403 &&
    (/gated|license|authorized|access|permission|accept|forbidden/i.test(lower) || !lower)
  ) {
    return true;
  }
  return /no longer supported|model\s+not\s+supported|not\s+supported\s+by\s+provider|model_not_found|does not exist|deprecated|not found|gated/i.test(
    lower,
  );
}

export interface HuggingFaceCandidate {
  url: string;
  modelId: string;
  baseModelId: string;
  subProvider: string;
  payloadFormat: 'hf-inputs' | 'openai-images';
}

export interface ExtractedImagePayload {
  buffer: Buffer;
  contentType: string;
}

/**
 * Strips Markdown link syntax `[text](url)` or `<url>`, whitespace, and trailing slashes.
 * Returns `null` when the resulting string is empty.
 */
export function sanitizeBaseUrl(url?: string | null): string | null {
  if (url === null || url === undefined) return null;
  let cleaned = String(url).trim();
  if (!cleaned) return null;

  // Match Markdown link `[label](https://...)` anywhere in the string
  const mdLinkMatch = cleaned.match(/\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/i);
  if (mdLinkMatch && mdLinkMatch[1]) {
    cleaned = mdLinkMatch[1].trim();
  } else {
    // Strip incomplete trailing markdown link artifacts like `https://router.huggingface.co/v1](https://...`
    cleaned = cleaned.replace(/\]\(https?:\/\/.*$/i, '').trim();
    // Strip wrapping angle brackets `<https://...>` or stray brackets/parens
    cleaned = cleaned.replace(/^<+(https?:\/\/[^>]+)>+$/i, '$1').trim();
    // If string still looks like `[https://...](https://...)` without protocol match above
    const anyParenUrl = cleaned.match(/\((https?:\/\/[^)\s]+)\)/i);
    if (cleaned.startsWith('[') && anyParenUrl?.[1]) {
      cleaned = anyParenUrl[1].trim();
    }
  }

  // Strip surrounding quotes and trailing slashes
  cleaned = cleaned.replace(/^['"]+|['"]+$/g, '').trim().replace(/\/+$/, '');
  return cleaned.length > 0 ? cleaned : null;
}

/**
 * Decouples ProviderType identity from the underlying wire protocol adapter.
 */
export function resolveWireProtocol(
  provider: ProviderType,
  endpointUrl?: string | null,
  apiKey?: string | null,
): WireProtocol {
  const cleanUrl = (sanitizeBaseUrl(endpointUrl) || '').toLowerCase();
  const cleanKey = (apiKey || '').trim();

  if (
    provider === ProviderType.HUGGINGFACE ||
    cleanUrl.includes('router.huggingface.co') ||
    cleanUrl.includes('huggingface.co') ||
    cleanKey.startsWith('hf_')
  ) {
    return 'hf-inference-router';
  }

  if (provider === ProviderType.GEMINI || cleanUrl.includes('generativelanguage.googleapis.com')) {
    return 'google-genai';
  }

  if (provider === ProviderType.FAL_AI || cleanUrl.includes('fal.run')) {
    return 'fal-queue';
  }

  if (provider === ProviderType.ELEVENLABS || cleanUrl.includes('elevenlabs.io')) {
    return 'elevenlabs-tts';
  }

  return 'openai-images';
}

/**
 * Resolves ordered Hugging Face Inference Router candidate endpoints for a given modelId.
 * Supports `modelId` and `modelId:subProvider` syntax, queries Hugging Face's
 * `inferenceProviderMapping` metadata, and always appends the standard
 * `https://router.huggingface.co/hf-inference/models/<baseModelId>` fallback.
 */
export async function resolveHuggingFaceImageCandidates(
  rawModelId: string,
  apiKey?: string,
  customEndpointUrl?: string | null,
): Promise<HuggingFaceCandidate[]> {
  const trimmedModel = (rawModelId || 'black-forest-labs/FLUX.1-schnell').trim();
  const colonIdx = trimmedModel.indexOf(':');
  const baseModelId = colonIdx > 0 ? trimmedModel.slice(0, colonIdx).trim() : trimmedModel;
  const requestedSubProvider = colonIdx > 0 ? trimmedModel.slice(colonIdx + 1).trim() : null;

  const candidates: HuggingFaceCandidate[] = [];
  const seenUrls = new Set<string>();

  const pushCandidate = (
    url: string,
    subProvider: string,
    modelId = baseModelId,
    payloadFormat: 'hf-inputs' | 'openai-images' = 'hf-inputs',
  ) => {
    const clean = url.replace(/\/+$/, '');
    if (!seenUrls.has(clean)) {
      seenUrls.add(clean);
      candidates.push({ url: clean, subProvider, modelId, baseModelId, payloadFormat });
    }
  };

  // If user configured a custom HF-compatible router base URL that includes `/models/`, honor it first
  const cleanEndpoint = sanitizeBaseUrl(customEndpointUrl);
  if (cleanEndpoint && cleanEndpoint.includes('router.huggingface.co') && cleanEndpoint.includes('/models/')) {
    pushCandidate(cleanEndpoint, 'custom-endpoint', baseModelId, 'hf-inputs');
  }

  // 1. If explicit `:subProvider` suffix was passed, prioritize it first
  if (requestedSubProvider) {
    pushCandidate(
      `https://router.huggingface.co/${encodeURIComponent(requestedSubProvider)}/models/${baseModelId}`,
      requestedSubProvider,
      trimmedModel,
      'hf-inputs',
    );
  }

  // 2. Query Hugging Face Hub API for active inferenceProviderMapping
  try {
    const headers: Record<string, string> = {};
    if (apiKey?.trim()) {
      headers.Authorization = `Bearer ${apiKey.trim()}`;
    }
    const metaUrl = `https://huggingface.co/api/models/${encodeURIComponent(baseModelId)}?expand[]=inferenceProviderMapping`;
    const metaRes = await fetch(metaUrl, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(8000),
    });

    if (metaRes.ok) {
      const metaJson = (await metaRes.json()) as {
        inferenceProviderMapping?: Record<
          string,
          { status?: string; providerId?: string; task?: string }
        >;
      };
      const mapping = metaJson?.inferenceProviderMapping;
      if (mapping && typeof mapping === 'object') {
        for (const [subProvider, info] of Object.entries(mapping)) {
          if (info?.status && info.status !== 'live' && info.status !== 'staging') {
            continue;
          }
          const targetModel = info?.providerId || baseModelId;
          if (subProvider === 'hf-inference') {
            pushCandidate(
              `https://router.huggingface.co/hf-inference/models/${baseModelId}`,
              'hf-inference',
              baseModelId,
              'hf-inputs',
            );
          } else {
            pushCandidate(
              `https://router.huggingface.co/${encodeURIComponent(subProvider)}/models/${targetModel}`,
              subProvider,
              `${baseModelId}:${subProvider}`,
              'hf-inputs',
            );
          }
        }
      }
    }
  } catch {
    // Metadata lookup is best-effort; fallback endpoints are always appended below
  }

  // 3. Standard HF Inference Router fallback
  pushCandidate(
    `https://router.huggingface.co/hf-inference/models/${baseModelId}`,
    'hf-inference',
    baseModelId,
    'hf-inputs',
  );

  return candidates;
}

/**
 * Executes a POST fetch with `x-wait-for-model: true` and performs one bounded
 * cold-start retry (up to 15s) if the provider returns HTTP 503 with loading/estimated_time.
 */
export async function fetchWithHfColdStartRetry(
  url: string,
  init: RequestInit,
  maxWaitMs = 15000,
): Promise<{ res: Response; rawTextIfError?: string }> {
  const mergedHeaders = {
    ...(init.headers as Record<string, string> | undefined),
    'x-wait-for-model': 'true',
  };

  let res = await fetch(url, {
    ...init,
    headers: mergedHeaders,
    signal: AbortSignal.timeout(45000),
  });

  if (res.status === 503) {
    const bodyText = await res.text();
    let waitMs = 0;
    try {
      const parsed = JSON.parse(bodyText);
      const estSec = Number(parsed?.estimated_time);
      const isLoading =
        String(parsed?.error || '').toLowerCase().includes('loading') ||
        Number.isFinite(estSec);
      if (isLoading) {
        waitMs = Number.isFinite(estSec) && estSec > 0 ? Math.min(Math.ceil(estSec * 1000), maxWaitMs) : 2500;
      } else {
        waitMs = 2500;
      }
    } catch {
      waitMs = 2500;
    }

    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      res = await fetch(url, {
        ...init,
        headers: mergedHeaders,
        signal: AbortSignal.timeout(45000),
      });
      if (!res.ok) {
        return { res, rawTextIfError: await res.text() };
      }
      return { res };
    }

    return { res, rawTextIfError: bodyText };
  }

  return { res };
}

/**
 * Extracts real image bytes from either binary `image/*` responses or JSON payloads
 * (`data[0].b64_json`, `image`, `data[0].url`, `images[0].url`, `output[0]`).
 * Never saves raw JSON as an image.
 */
export async function extractImageBufferFromResponse(
  res: Response,
  providerLabel: string,
): Promise<ExtractedImagePayload> {
  const rawCt = (res.headers.get('content-type') || '').toLowerCase();

  if (rawCt.startsWith('image/')) {
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length === 0) {
      throw new Error(`${providerLabel} returned empty binary image payload.`);
    }
    return { buffer, contentType: rawCt.split(';')[0].trim() };
  }

  // Handle JSON or ambiguous content-type
  const text = await res.text();
  let parsed: any;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`${providerLabel} returned non-image response (${rawCt || 'unknown'}): ${text.slice(0, 300)}`);
  }

  const b64Candidate: string | undefined =
    parsed?.data?.[0]?.b64_json ||
    parsed?.b64_json ||
    (typeof parsed?.image === 'string' && !parsed.image.startsWith('http') ? parsed.image : undefined) ||
    parsed?.predictions?.[0]?.bytesBase64Encoded;

  if (b64Candidate) {
    const cleanedB64 = b64Candidate.replace(/^data:image\/[^;]+;base64,/, '');
    const buffer = Buffer.from(cleanedB64, 'base64');
    if (buffer.length === 0) {
      throw new Error(`${providerLabel} returned empty base64 image data.`);
    }
    return { buffer, contentType: 'image/png' };
  }

  const urlCandidate: string | undefined =
    parsed?.data?.[0]?.url ||
    parsed?.images?.[0]?.url ||
    (Array.isArray(parsed?.output) ? parsed.output[0] : undefined) ||
    (typeof parsed?.image === 'string' && parsed.image.startsWith('http') ? parsed.image : undefined) ||
    (typeof parsed?.url === 'string' && parsed.url.startsWith('http') ? parsed.url : undefined);

  if (urlCandidate) {
    const imgRes = await fetch(urlCandidate, { signal: AbortSignal.timeout(25000) });
    if (!imgRes.ok) {
      throw new Error(`${providerLabel} image URL download failed (HTTP ${imgRes.status}) from ${urlCandidate}`);
    }
    const imgCt = (imgRes.headers.get('content-type') || 'image/png').split(';')[0].trim();
    if (!imgCt.startsWith('image/')) {
      throw new Error(`${providerLabel} image URL did not return an image content-type (${imgCt})`);
    }
    const buffer = Buffer.from(await imgRes.arrayBuffer());
    if (buffer.length === 0) {
      throw new Error(`${providerLabel} downloaded empty image from ${urlCandidate}`);
    }
    return { buffer, contentType: imgCt };
  }

  throw new Error(`${providerLabel} JSON response did not contain recognizable image bytes or URL: ${text.slice(0, 300)}`);
}
