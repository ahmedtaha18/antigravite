import {
  TurnaroundAngle,
  VisualMediumKey,
  sanitizeSafetyTriggerTerms,
} from './image-prompt.helper';

export interface CanonicalPromptSpec {
  compiledPrompt: string;
  cleanSourcePrompt?: string;
  negativePrompt?: string;
  mediumKey: VisualMediumKey;
  visualStyle?: string;
  aspectRatio?: string;
  angle?: TurnaroundAngle;
  preferredModels?: string[];
  hasReferenceImage?: boolean;
  styleContext?: string;
}

export interface CompiledDialectPrompt {
  providerKey: string;
  prompt: string;
  negativePrompt?: string;
  preferredModels?: string[];
  combinedWithNegative?: string;
  metadata?: Record<string, unknown>;
}

export interface ProviderDialectAdapter {
  readonly key: string;
  readonly aliases?: readonly string[];
  readonly maxPromptChars?: number;
  format(spec: CanonicalPromptSpec): CompiledDialectPrompt;
}

export function clampAtWordBoundary(text: string, maxLen: number): string {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  const budget = Math.max(1, maxLen - 3);
  const sliced = clean.slice(0, budget);
  const withoutTrailingPartial = sliced.replace(/\s+\S*$/, '').trim();
  return withoutTrailingPartial || sliced.trim();
}

export class DefaultDialectAdapter implements ProviderDialectAdapter {
  readonly key = 'DEFAULT';
  readonly maxPromptChars = 1200;

  format(spec: CanonicalPromptSpec): CompiledDialectPrompt {
    const prompt = clampAtWordBoundary(spec.compiledPrompt, this.maxPromptChars);
    return {
      providerKey: this.key,
      prompt,
      negativePrompt: spec.negativePrompt?.trim() || undefined,
      preferredModels: spec.preferredModels,
    };
  }
}

export class FlowDialectAdapter implements ProviderDialectAdapter {
  readonly key = 'FLOW';
  readonly maxPromptChars = 1000;

  format(spec: CanonicalPromptSpec): CompiledDialectPrompt {
    let prompt = String(spec.compiledPrompt || '').replace(/\s+/g, ' ').trim();
    const ratio = spec.aspectRatio?.trim();
    if (ratio && !prompt.toLowerCase().includes(ratio.toLowerCase())) {
      prompt = prompt ? `${prompt}, ${ratio} framing` : `${ratio} framing`;
    }
    return {
      providerKey: this.key,
      prompt: clampAtWordBoundary(prompt, this.maxPromptChars),
      negativePrompt: undefined,
      preferredModels: spec.preferredModels,
      metadata: ratio ? { aspectRatio: ratio } : undefined,
    };
  }
}

export class PollinationsDialectAdapter implements ProviderDialectAdapter {
  readonly key = 'POLLINATIONS';
  readonly aliases = ['POLLINATIONS_FREE', 'POLLINATIONS_VAULT'] as const;
  readonly maxPromptChars = 850;

  format(spec: CanonicalPromptSpec): CompiledDialectPrompt {
    let prompt = String(spec.compiledPrompt || '').replace(/\s+/g, ' ').trim();
    const needsColorClarity =
      spec.mediumKey === 'LIVE_ACTION' || spec.mediumKey === 'PERIOD_DRAMA';
    if (needsColorClarity) {
      const hasFullColor = /\bfull[-\s]color\b/i.test(prompt);
      const hasColorPalette = /\b(?:natural warm skin tones|color palette|rich natural color)\b/i.test(prompt);
      if (!hasFullColor) {
        prompt = prompt ? `Full-color, ${prompt}` : 'Full-color, rich natural color palette';
      }
      if (!hasColorPalette && prompt.length <= 800) {
        prompt = `${prompt}, rich natural color palette`;
      }
    }
    return {
      providerKey: this.key,
      prompt: clampAtWordBoundary(prompt, this.maxPromptChars),
      negativePrompt: undefined,
      preferredModels: spec.preferredModels,
    };
  }
}

export class AiHordeDialectAdapter implements ProviderDialectAdapter {
  readonly key = 'AI_HORDE';
  readonly aliases = ['AI_HORDE_FREE'] as const;
  readonly maxPromptChars = 950;

  format(spec: CanonicalPromptSpec): CompiledDialectPrompt {
    const base = String(spec.compiledPrompt || '').replace(/\s+/g, ' ').trim();
    const styleCtx = spec.styleContext?.trim();
    const positiveRaw = styleCtx ? `${base}, ${styleCtx} visual style` : base;
    const prompt = clampAtWordBoundary(positiveRaw, this.maxPromptChars);

    const rawNegTokens = [
      ...(spec.negativePrompt ? spec.negativePrompt.split(',') : []),
      'no watermark',
      'no text',
      'no deformed anatomy',
    ];
    const seenNeg = new Set<string>();
    const dedupedNeg: string[] = [];
    for (const token of rawNegTokens) {
      const cleanToken = token.trim();
      if (!cleanToken) continue;
      const lower = cleanToken.toLowerCase();
      if (!seenNeg.has(lower)) {
        seenNeg.add(lower);
        dedupedNeg.push(cleanToken);
      }
    }
    const negativePrompt = dedupedNeg.join(', ') || undefined;

    return {
      providerKey: this.key,
      prompt,
      negativePrompt,
      preferredModels: spec.preferredModels,
      combinedWithNegative: negativePrompt ? `${prompt} ### ${negativePrompt}` : prompt,
    };
  }
}

export class GeminiDialectAdapter implements ProviderDialectAdapter {
  readonly key = 'GEMINI';
  readonly aliases = ['GOOGLE_GENAI'] as const;
  readonly maxPromptChars = 1200;

  format(spec: CanonicalPromptSpec): CompiledDialectPrompt {
    let prompt = String(spec.compiledPrompt || '').replace(/\s+/g, ' ').trim();
    if (spec.hasReferenceImage && !/\breference image\b/i.test(prompt)) {
      prompt = prompt
        ? `${prompt}, matching exact subject identity, hair, and wardrobe from attached reference image`
        : 'matching exact subject identity, hair, and wardrobe from attached reference image';
    }
    return {
      providerKey: this.key,
      prompt: clampAtWordBoundary(prompt, this.maxPromptChars),
      negativePrompt: spec.negativePrompt?.trim() || undefined,
      preferredModels: spec.preferredModels,
      metadata: { hasReferenceImage: Boolean(spec.hasReferenceImage) },
    };
  }
}

export class ProviderDialectRegistry {
  private readonly adapters = new Map<string, ProviderDialectAdapter>();

  constructor(initialAdapters: ProviderDialectAdapter[] = []) {
    for (const adapter of initialAdapters) {
      this.registerAdapter(adapter);
    }
  }

  registerAdapter(adapter: ProviderDialectAdapter): void {
    this.adapters.set(this.normalizeKey(adapter.key), adapter);
    for (const alias of adapter.aliases || []) {
      this.adapters.set(this.normalizeKey(alias), adapter);
    }
  }

  resolveAdapter(providerKey?: string | null): ProviderDialectAdapter {
    const norm = this.normalizeKey(providerKey || 'DEFAULT');
    return this.adapters.get(norm) || this.adapters.get('DEFAULT') || new DefaultDialectAdapter();
  }

  compile(providerKey: string, spec: CanonicalPromptSpec): CompiledDialectPrompt {
    const adapter = this.resolveAdapter(providerKey);
    const formatted = adapter.format(spec);
    const maxLen = adapter.maxPromptChars ?? 1200;
    const sanitizedPrompt = clampAtWordBoundary(
      sanitizeSafetyTriggerTerms(formatted.prompt),
      maxLen,
    );
    const sanitizedNegative = formatted.negativePrompt
      ? sanitizeSafetyTriggerTerms(formatted.negativePrompt)
      : undefined;

    return {
      ...formatted,
      providerKey: this.normalizeKey(providerKey || formatted.providerKey),
      prompt: sanitizedPrompt,
      negativePrompt: sanitizedNegative,
      combinedWithNegative: sanitizedNegative
        ? `${sanitizedPrompt} ### ${sanitizedNegative}`
        : sanitizedPrompt,
    };
  }

  private normalizeKey(key: string): string {
    return String(key || '').trim().toUpperCase();
  }
}

export const providerDialectRegistry = new ProviderDialectRegistry([
  new DefaultDialectAdapter(),
  new FlowDialectAdapter(),
  new PollinationsDialectAdapter(),
  new AiHordeDialectAdapter(),
  new GeminiDialectAdapter(),
]);

export function compileDialectPrompt(
  providerKey: string,
  spec: CanonicalPromptSpec,
): CompiledDialectPrompt {
  return providerDialectRegistry.compile(providerKey, spec);
}
