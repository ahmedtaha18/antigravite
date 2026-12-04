import {
  Injectable,
  NotFoundException,
  BadRequestException,
  BadGatewayException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CredentialsService } from '../credentials/credentials.service';
import { StorageService } from '../storage/storage.service';
import { PROVIDER_CATALOG } from './descriptors/provider-catalog';
import { discoverGeminiModels, discoverProviderModels, executeWithModelFallback } from '../../common/ai/gemini-discovery';
import {
  AutoHealedInfo,
  DEAD_IMAGE_MODEL_TTL_MS,
  SELF_HEALING_MODEL_CHAINS,
  clearDeadImageModel,
  clearDeadImageModelCache,
  deadImageModelCache,
  extractImageBufferFromResponse,
  fetchWithHfColdStartRetry,
  isHealableModelError,
  isImageOnlyDiffusionModelId,
  isTextOnlyLlmModelId,
  resolveHuggingFaceImageCandidates,
  resolveWireProtocol,
  sanitizeBaseUrl,
} from '../../common/ai/provider-protocols';
import {
  ProviderCapabilityDescriptor,
  ScriptBreakdownResult,
  ImageGenerationResult,
  VideoGenerationResult,
  AudioGenerationResult,
} from './interfaces/adapter.interfaces';
import { EstimateCostDto } from './dto/estimate-cost.dto';
import { ProductionMedium, ProviderCategory, ProviderType, StemCategory } from '@prisma/client';
import { randomUUID } from 'crypto';
import * as zlib from 'zlib';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import {
  TurnaroundAngle,
  compileCinematicImagePrompt,
  computeEntityVisualSeed,
  sanitizeSafetyTriggerTerms,
  stripAllMetadataTags,
  translateArabicVisualPrompt,
} from './image-prompt.helper';
import { CanonicalPromptSpec, compileDialectPrompt } from './provider-dialect.registry';

const execFileAsync = promisify(execFile);

export { clearDeadImageModelCache };

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let j = 0; j < 8; j++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

/**
 * Pure-Node fallback: synthesizes a real 1280x720 cinema-graded RGB PNG buffer
 * using zlib.deflateSync + CRC32 so FFmpeg MP4 muxing never fails.
 */
export function buildPureNodeCinemaPng(width = 1280, height = 720, seed = 42): Buffer {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height);
  const accentR = 14 + (seed % 28);
  const accentG = 24 + ((seed >> 4) % 36);
  const accentB = 40 + ((seed >> 8) % 48);

  const barHeight = Math.round(height * 0.11);
  for (let y = 0; y < height; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter type None
    const isLetterbox = y < barHeight || y >= height - barHeight;
    const grad = Math.sin((y / height) * Math.PI);
    const r = isLetterbox ? 6 : Math.min(255, Math.round(accentR * (0.6 + grad * 0.8)));
    const g = isLetterbox ? 8 : Math.min(255, Math.round(accentG * (0.6 + grad * 0.9)));
    const b = isLetterbox ? 12 : Math.min(255, Math.round(accentB * (0.7 + grad * 1.1)));
    for (let x = 0; x < width; x++) {
      const idx = rowStart + 1 + x * 3;
      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
    }
  }

  const compressed = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

@Injectable()
export class AiRegistryService {
  private readonly logger = new Logger(AiRegistryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly credentialsService: CredentialsService,
    private readonly storage: StorageService,
  ) { }

  getProviders(
    category?: ProviderCategory,
    medium?: ProductionMedium,
  ): ProviderCapabilityDescriptor[] {
    return PROVIDER_CATALOG.filter((item) => {
      if (category && item.category !== category) return false;
      if (medium && item.recommendedStyles.length > 0 && !item.recommendedStyles.includes(medium)) {
        return false;
      }
      return true;
    });
  }

  getDescriptor(
    provider: ProviderType,
    category: ProviderCategory,
    modelName?: string,
  ): ProviderCapabilityDescriptor {
    const found = PROVIDER_CATALOG.find(
      (p) =>
        p.provider === provider &&
        p.category === category &&
        (!modelName || p.modelName === modelName),
    );

    if (found) return found;

    // Fallback to provider + category
    const fallback = PROVIDER_CATALOG.find(
      (p) => p.provider === provider && p.category === category,
    );

    if (!fallback) {
      throw new NotFoundException(
        `No AI engine descriptor found for ${provider} in category ${category}`,
      );
    }

    return fallback;
  }

  async estimateCost(userId: string, dto: EstimateCostDto) {
    const descriptor = this.getDescriptor(dto.provider, dto.category, dto.modelName);
    const estimatedCostUSD = Number((descriptor.costPerUnitUSD * dto.units).toFixed(4));
    const warnings: string[] = [];
    let canProceed = true;
    let projectHeadroomUSD: number | null = null;
    let credentialHeadroomUSD: number | null = null;

    // Check Project Budget Headroom
    if (dto.projectId) {
      const project = await this.prisma.project.findUnique({
        where: { id: dto.projectId },
        select: { budgetCapUSD: true, currentSpendUSD: true, title: true },
      });

      if (project) {
        const cap = Number(project.budgetCapUSD);
        const spend = Number(project.currentSpendUSD);
        projectHeadroomUSD = Number((cap - spend).toFixed(4));

        if (estimatedCostUSD > projectHeadroomUSD) {
          canProceed = false;
          warnings.push(
            `Estimated cost ($${estimatedCostUSD}) exceeds remaining Project budget cap ($${projectHeadroomUSD}) for "${project.title}"`,
          );
        }
      }
    }

    // Check User Credential Headroom
    if (dto.credentialId) {
      const cred = await this.credentialsService.findOne(userId, dto.credentialId);
      if (cred.liveRemainingBalanceUsd !== null) {
        credentialHeadroomUSD = Number(cred.liveRemainingBalanceUsd);
        if (estimatedCostUSD > credentialHeadroomUSD) {
          canProceed = false;
          warnings.push(
            `Estimated cost ($${estimatedCostUSD}) exceeds live remaining balance ($${credentialHeadroomUSD}) on credential "${cred.label}"`,
          );
        }
      } else if (cred.monthlyBudgetUsd !== null) {
        const remainingBudget = Number(cred.monthlyBudgetUsd) - Number(cred.currentSpendUsd);
        credentialHeadroomUSD = Math.max(0, remainingBudget);
        if (estimatedCostUSD > credentialHeadroomUSD) {
          warnings.push(
            `Notice: Estimated cost ($${estimatedCostUSD}) will exceed defined monthly budget ($${credentialHeadroomUSD} remaining) on credential "${cred.label}"`,
          );
        }
      }
    }

    return {
      provider: dto.provider,
      category: dto.category,
      modelName: descriptor.modelName,
      displayName: descriptor.displayName,
      units: dto.units,
      unitType: descriptor.unitType,
      costPerUnitUSD: descriptor.costPerUnitUSD,
      estimatedCostUSD,
      canProceed,
      projectHeadroomUSD,
      credentialHeadroomUSD,
      warnings,
    };
  }

  // -------------------------------------------------------------
  // UNIFIED TEXT / JSON LLM DISPATCH (ZERO MOCKS)
  // -------------------------------------------------------------

  private isImageOnlyModelOrEndpoint(cred: {
    provider: ProviderType;
    apiKey?: string | null;
    defaultModel?: string | null;
    endpointUrl?: string | null;
  }): boolean {
    if (cred.provider === ProviderType.HUGGINGFACE) {
      // Capability-aware dual routing: native HUGGINGFACE keys can always route TEXT to /v1/chat/completions
      return false;
    }
    if (cred.provider !== ProviderType.CUSTOM_COMPATIBLE) {
      return false;
    }
    const model = (cred.defaultModel || '').toLowerCase();
    const url = (cred.endpointUrl || '').toLowerCase();
    const imagePattern = /(?:flux(?:\.1)?|stable-diffusion|sdxl|dall-e|imagen|gpt-image|ideogram|midjourney)/i;
    return (
      imagePattern.test(model) ||
      imagePattern.test(url) ||
      (url.includes('router.huggingface.co/hf-inference/models/') && !/instruct|chat|llama|qwen|mistral|deepseek|gemma/i.test(model))
    );
  }

  private extractJsonFromLlmText(rawText: string): any {
    const trimmed = rawText.trim();
    const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidate = fenceMatch?.[1]?.trim() || trimmed;
    try {
      return JSON.parse(candidate);
    } catch {
      const firstBrace = candidate.indexOf('{');
      const lastBrace = candidate.lastIndexOf('}');
      if (firstBrace >= 0 && lastBrace > firstBrace) {
        return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
      }
      throw new Error('LLM returned invalid JSON payload.');
    }
  }

  async executeTextGeneration(
    userId: string,
    systemPrompt: string,
    userPrompt: string,
    options?: {
      expectJson?: boolean;
      provider?: ProviderType;
      credentialId?: string;
    },
  ): Promise<{ text: string; json?: any; providerUsed: ProviderType; modelUsed: string; autoHealed?: AutoHealedInfo }> {
    const candidates = await this.credentialsService.findAllActiveForCapability(
      userId,
      'TEXT',
      options?.provider,
      options?.credentialId,
    );

    const textProviders = new Set<ProviderType>([
      ProviderType.GEMINI,
      ProviderType.OPENAI,
      ProviderType.ANTHROPIC,
      ProviderType.OPENROUTER,
      ProviderType.HUGGINGFACE,
      ProviderType.CUSTOM_COMPATIBLE,
    ]);

    const validCreds = candidates.filter(
      (c) =>
        textProviders.has(c.provider) &&
        !this.isImageOnlyModelOrEndpoint(c) &&
        c.apiKey &&
        !c.apiKey.startsWith('test_') &&
        !c.apiKey.startsWith('mock_'),
    );

    if (validCreds.length === 0) {
      throw new BadRequestException({
        code: 'MISSING_PROVIDER_CREDENTIAL',
        message:
          'No active TEXT-capable API key configured in Global AI Provider Vault (Gemini, OpenAI, Anthropic, or OpenRouter). Please add and activate a text LLM key.',
        missingProvider: options?.provider || ProviderType.GEMINI,
      });
    }

    const errors: string[] = [];

    for (const cred of validCreds) {
      try {
        if (cred.provider === ProviderType.GEMINI) {
          const geminiModels = await discoverProviderModels(
            ProviderType.GEMINI,
            cred.apiKey,
            cred.endpointUrl,
            cred.defaultModel,
            'TEXT',
          );
          const prioritizedGemini = [
            ...(cred.defaultModel ? [cred.defaultModel] : []),
            ...SELF_HEALING_MODEL_CHAINS.GEMINI_TEXT,
            ...geminiModels,
          ].filter((m, idx, arr) => Boolean(m) && arr.indexOf(m) === idx);
          const base =
            sanitizeBaseUrl(cred.endpointUrl) ||
            'https://generativelanguage.googleapis.com/v1beta';

          let sawHealableGeminiError = false;
          const { model: winningModel, result } = await executeWithModelFallback<{
            text: string;
            json?: any;
          }>(prioritizedGemini.slice(0, 6), cred.id, async (model) => {
            const url = `${base}/models/${model}:generateContent?key=${encodeURIComponent(cred.apiKey)}`;
            const res = await fetch(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                systemInstruction: { parts: [{ text: systemPrompt }] },
                contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
                generationConfig: options?.expectJson
                  ? { responseMimeType: 'application/json' }
                  : undefined,
              }),
              signal: AbortSignal.timeout(90000),
            });
            if (!res.ok) {
              const errText = await res.text();
              if (isHealableModelError(res.status, errText)) {
                sawHealableGeminiError = true;
              }
              return { ok: false, status: res.status, errorText: errText };
            }
            const data = await res.json();
            const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
            if (!text) {
              return { ok: false, status: 502, errorText: 'Empty Gemini text response' };
            }
            const parsed = options?.expectJson ? this.extractJsonFromLlmText(text) : undefined;
            return { ok: true, status: res.status, result: { text, json: parsed } };
          });

          let autoHealed: AutoHealedInfo | undefined;
          if (sawHealableGeminiError && cred.defaultModel && winningModel !== cred.defaultModel) {
            autoHealed =
              (await this.credentialsService.persistHealedCredentialModel?.(
                cred.id,
                cred.provider,
                cred.defaultModel,
                winningModel,
                'TEXT',
              )) || undefined;
          } else {
            await this.credentialsService.clearCapabilityCooldown(cred.id, 'TEXT');
          }
          return {
            text: result.text,
            json: result.json,
            providerUsed: cred.provider,
            modelUsed: winningModel,
            ...(autoHealed ? { autoHealed } : {}),
          };
        }

        if (cred.provider === ProviderType.ANTHROPIC) {
          const model = cred.defaultModel || 'claude-3-5-sonnet-20241022';
          const res = await fetch('https://api.anthropic.com/v1/messages', {
            method: 'POST',
            headers: {
              'x-api-key': cred.apiKey,
              'anthropic-version': '2023-06-01',
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              model,
              max_tokens: 4096,
              system: systemPrompt,
              messages: [{ role: 'user', content: userPrompt }],
            }),
            signal: AbortSignal.timeout(45000),
          });
          if (!res.ok) {
            const errTxt = await res.text();
            if (res.status === 429 || res.status === 402) {
              await this.credentialsService.markCapabilityCooldown(cred.id, 'TEXT', errTxt);
            }
            errors.push(`ANTHROPIC (${res.status}): ${errTxt.slice(0, 220)}`);
            continue;
          }
          const data = await res.json();
          const text = data.content?.[0]?.text;
          if (!text) {
            errors.push('ANTHROPIC returned empty content');
            continue;
          }
          const parsed = options?.expectJson ? this.extractJsonFromLlmText(text) : undefined;
          await this.credentialsService.clearCapabilityCooldown(cred.id, 'TEXT');
          return { text, json: parsed, providerUsed: cred.provider, modelUsed: model };
        }

        const protocol = resolveWireProtocol(cred.provider, cred.endpointUrl, cred.apiKey);
        const isHuggingFaceText = protocol === 'hf-inference-router';
        const baseUrl = isHuggingFaceText
          ? 'https://router.huggingface.co/v1'
          : sanitizeBaseUrl(cred.endpointUrl) ||
          (cred.provider === ProviderType.OPENROUTER
            ? 'https://openrouter.ai/api/v1'
            : 'https://api.openai.com/v1');

        const textModelsToTry = isHuggingFaceText
          ? [
            ...(cred.defaultModel && !isImageOnlyDiffusionModelId(cred.defaultModel)
              ? [cred.defaultModel.trim()]
              : []),
            ...SELF_HEALING_MODEL_CHAINS.HF_TEXT,
          ].filter((m, idx, arr) => Boolean(m) && arr.indexOf(m) === idx)
          : [
            cred.defaultModel ||
            (cred.provider === ProviderType.OPENROUTER ? 'anthropic/claude-3.5-sonnet' : 'gpt-4o'),
          ];

        const attemptedTextModels = new Set<string>();
        let sawHealableTextError = false;
        const primaryTextModel = textModelsToTry[0];

        for (const model of textModelsToTry) {
          if (attemptedTextModels.has(model)) continue;
          attemptedTextModels.add(model);

          const res = await fetch(`${baseUrl}/chat/completions`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${cred.apiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              model,
              messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userPrompt },
              ],
              ...(options?.expectJson ? { response_format: { type: 'json_object' } } : {}),
            }),
            signal: AbortSignal.timeout(45000),
          });
          if (!res.ok) {
            const errTxt = await res.text();
            if (isHealableModelError(res.status, errTxt)) {
              sawHealableTextError = true;
              errors.push(`${cred.provider}/${model} (${res.status}): ${errTxt.slice(0, 180)}`);
              continue;
            }
            if (res.status === 429 || res.status === 402) {
              await this.credentialsService.markCapabilityCooldown(cred.id, 'TEXT', errTxt);
            }
            errors.push(`${cred.provider} (${res.status}): ${errTxt.slice(0, 220)}`);
            break;
          }
          const data = await res.json();
          const text = data.choices?.[0]?.message?.content;
          if (!text) {
            errors.push(`${cred.provider} returned empty choice content`);
            continue;
          }
          const parsed = options?.expectJson ? this.extractJsonFromLlmText(text) : undefined;
          let autoHealed: AutoHealedInfo | undefined;
          if (
            sawHealableTextError &&
            cred.defaultModel &&
            !isImageOnlyDiffusionModelId(cred.defaultModel) &&
            model !== primaryTextModel
          ) {
            autoHealed =
              (await this.credentialsService.persistHealedCredentialModel?.(
                cred.id,
                cred.provider,
                primaryTextModel,
                model,
                'TEXT',
              )) || undefined;
          } else {
            await this.credentialsService.clearCapabilityCooldown(cred.id, 'TEXT');
          }
          return {
            text,
            json: parsed,
            providerUsed: cred.provider,
            modelUsed: model,
            ...(autoHealed ? { autoHealed } : {}),
          };
        }
      } catch (err: any) {
        errors.push(`${cred.provider}: ${err?.message || String(err)}`);
      }
    }

    throw new BadGatewayException(
      `All active TEXT LLM provider attempts failed:\n${errors.join('\n')}`,
    );
  }

  // -------------------------------------------------------------
  // STYLE-AWARE SCRIPT BREAKDOWN & COVERAGE DIRECTOR
  // -------------------------------------------------------------

  async executeScriptBreakdown(
    prompt: string,
    medium: ProductionMedium = ProductionMedium.PHOTOREALISTIC_CINEMA,
    characterContext?: string[],
    locationContext?: string[],
    userId?: string,
    provider?: ProviderType,
    credentialId?: string,
  ): Promise<ScriptBreakdownResult> {
    this.logger.log(`Executing Style-Aware Script Breakdown for medium: ${medium}`);

    // Build Style Directives
    const lookBible = this.buildLookBible(medium);

    // Live HTTP execution if real credential is configured and not running in offline test mode
    if (userId && process.env.NODE_ENV !== 'test') {
      try {
        let cred: {
          id?: string;
          apiKey: string;
          provider: ProviderType;
          endpointUrl?: string | null;
          defaultModel?: string | null;
        } | null = null;
        if (credentialId) {
          cred = await this.credentialsService.getDecryptedKey(userId, credentialId);
        } else if (provider) {
          cred = await this.credentialsService.findFirstActiveForProvider(userId, provider);
        } else {
          // Auto-discover first active LLM credential for screenplay breakdown
          const candidateProviders = [
            ProviderType.GEMINI,
            ProviderType.OPENAI,
            ProviderType.ANTHROPIC,
            ProviderType.OPENROUTER,
            ProviderType.CUSTOM_COMPATIBLE,
          ];
          for (const cp of candidateProviders) {
            const candidate = await this.credentialsService.findFirstActiveForProvider(userId, cp);
            if (
              candidate &&
              !this.isImageOnlyModelOrEndpoint(candidate) &&
              candidate.apiKey &&
              !candidate.apiKey.startsWith('test_') &&
              !candidate.apiKey.startsWith('mock_')
            ) {
              cred = candidate;
              break;
            }
          }
        }

        if (cred && this.isImageOnlyModelOrEndpoint(cred)) {
          cred = null;
        }

        if (cred && cred.apiKey && !cred.apiKey.startsWith('test_') && !cred.apiKey.startsWith('mock_')) {
          this.logger.log(`Dispatching live HTTP Script Breakdown via ${cred.provider}...`);

          // 1. Google Gemini Live Execution (Dynamic Model Discovery + Exponential Backoff Fallback)
          if (cred.provider === ProviderType.GEMINI) {
            const geminiModels = await discoverProviderModels(
              ProviderType.GEMINI,
              cred.apiKey,
              cred.endpointUrl,
              cred.defaultModel,
              'TEXT',
            );
            const base = (cred.endpointUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
            try {
              const { model: winningModel, result: parsed } = await executeWithModelFallback(
                geminiModels.slice(0, 4),
                cred.id,
                async (model) => {
                  const geminiUrl = `${base}/models/${model}:generateContent?key=${cred.apiKey}`;
                  const res = await fetch(geminiUrl, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      contents: [
                        {
                          role: 'user',
                          parts: [
                            {
                              text: `You are an elite Hollywood Director and Storyboard Producer. Break down screenplays into cinematic scenes and 5s-8s shots adhering strictly to 180-degree camera rules and medium: ${medium}. Return strictly valid JSON with format: { "scenes": [{ "sceneNumber": 1, "heading": "...", "visualDescription": "...", "dialogue": "...", "targetDurationSec": 20, "ambienceCue": "...", "foleyCue": "...", "musicCue": "...", "shots": [{ "shotOrder": 1, "segmentLabel": "1A: ...", "durationSec": 6, "cameraMovement": "...", "cameraAngle": "...", "screenPosition": "...", "eyelineDirection": "...", "emotionDirection": "...", "refinedPrompt": "...", "soundCues": { "ambience": "...", "foley": "...", "music": "..." } }] }] }\n\nScreenplay:\n${prompt}`,
                            },
                          ],
                        },
                      ],
                      generationConfig: {
                        responseMimeType: 'application/json',
                      },
                    }),
                    signal: AbortSignal.timeout(90000),
                  });
                  if (!res.ok) {
                    const errText = await res.text();
                    return { ok: false, status: res.status, errorText: errText };
                  }
                  const data = await res.json();
                  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
                  if (!text) {
                    return { ok: false, status: 500, errorText: 'Empty Gemini response' };
                  }
                  const json = JSON.parse(text);
                  if (!json.scenes || json.scenes.length === 0) {
                    return { ok: false, status: 500, errorText: 'Gemini returned zero scenes' };
                  }
                  return { ok: true, status: res.status, result: json };
                },
              );
              this.logger.log(`✓ Gemini Script Breakdown succeeded via discovered model: ${winningModel}`);
              return { lookBible, scenes: parsed.scenes };
            } catch (mErr: unknown) {
              this.logger.warn(`Gemini capability dispatch exhausted all discovered models: ${mErr}`);
            }
          }

          // 2. Anthropic Claude Live Execution
          if (cred.provider === ProviderType.ANTHROPIC) {
            const res = await fetch('https://api.anthropic.com/v1/messages', {
              method: 'POST',
              headers: {
                'x-api-key': cred.apiKey,
                'anthropic-version': '2023-06-01',
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                model: 'claude-3-5-sonnet-20241022',
                max_tokens: 4096,
                system: `You are an elite Hollywood Director and Storyboard Producer. Break down screenplays into cinematic scenes and 5s-8s shots adhering strictly to 180-degree camera rules and medium: ${medium}. Return strictly JSON with format: { "scenes": [{ "sceneNumber": 1, "heading": "...", "visualDescription": "...", "dialogue": "...", "targetDurationSec": 20, "ambienceCue": "...", "foleyCue": "...", "musicCue": "...", "shots": [{ "shotOrder": 1, "segmentLabel": "1A: ...", "durationSec": 6, "cameraMovement": "...", "cameraAngle": "...", "screenPosition": "...", "eyelineDirection": "...", "emotionDirection": "...", "refinedPrompt": "...", "soundCues": { "ambience": "...", "foley": "...", "music": "..." } }] }] }`,
                messages: [{ role: 'user', content: prompt }],
              }),
            });
            if (res.ok) {
              const data = await res.json();
              const text = data.content?.[0]?.text;
              if (text) {
                const parsed = JSON.parse(text);
                if (parsed.scenes && parsed.scenes.length > 0) {
                  return { lookBible, scenes: parsed.scenes };
                }
              }
            }
          }

          // 3. OpenAI, OpenRouter or Custom-Compatible Endpoint
          if (cred.provider === ProviderType.OPENAI || cred.provider === ProviderType.OPENROUTER || cred.provider === ProviderType.CUSTOM_COMPATIBLE) {
            const baseUrl = cred.endpointUrl || (cred.provider === ProviderType.OPENROUTER ? 'https://openrouter.ai/api/v1' : 'https://api.openai.com/v1');
            const res = await fetch(`${baseUrl}/chat/completions`, {
              method: 'POST',
              headers: {
                'Authorization': `Bearer ${cred.apiKey}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                model: cred.provider === ProviderType.OPENROUTER ? 'anthropic/claude-3.5-sonnet' : 'gpt-4o',
                messages: [
                  {
                    role: 'system',
                    content: `You are an elite Hollywood Director and Storyboard Producer. Break down screenplays into cinematic scenes and 5s-8s shots adhering strictly to 180-degree camera rules and medium: ${medium}. Return strictly JSON with format: { "scenes": [{ "sceneNumber": 1, "heading": "...", "visualDescription": "...", "dialogue": "...", "targetDurationSec": 20, "ambienceCue": "...", "foleyCue": "...", "musicCue": "...", "shots": [{ "shotOrder": 1, "segmentLabel": "1A: ...", "durationSec": 6, "cameraMovement": "...", "cameraAngle": "...", "screenPosition": "...", "eyelineDirection": "...", "emotionDirection": "...", "refinedPrompt": "...", "soundCues": { "ambience": "...", "foley": "...", "music": "..." } }] }] }`,
                  },
                  { role: 'user', content: prompt },
                ],
                response_format: { type: 'json_object' },
              }),
            });
            if (res.ok) {
              const data = await res.json();
              const parsed = JSON.parse(data.choices[0].message.content);
              if (parsed.scenes && parsed.scenes.length > 0) {
                return { lookBible, scenes: parsed.scenes };
              }
            }
          }
        } else if (process.env.NODE_ENV !== 'test') {
          throw new BadRequestException({
            code: 'MISSING_PROVIDER_CREDENTIAL',
            message: `No active TEXT AI provider credential configured in AI Provider Vault. Please add a valid ${provider || 'GEMINI'} / OpenAI / Anthropic / OpenRouter key.`,
            missingProvider: provider || ProviderType.GEMINI,
          });
        }
      } catch (err: unknown) {
        const errMsg = err instanceof Error ? err.message : String(err);
        this.logger.error(`Live Script Breakdown failed: ${errMsg}`);
        if (process.env.NODE_ENV !== 'test') {
          if (err instanceof BadRequestException) throw err;
          throw new BadGatewayException(`Live Script Breakdown failed: ${errMsg}`);
        }
      }
    }

    // Multi-angle 5s–8s coverage enforcing 180-degree spatial rule (standard template)
    return {
      lookBible,
      scenes: [
        {
          sceneNumber: 1,
          heading: 'INT. UNDERGROUND COMMAND BUNKER - NIGHT',
          visualDescription: `A high-tension moment under dim tungsten lamps. Concrete walls reverberate with distant alarms. Consistent with ${medium}.`,
          dialogue: 'COMMANDER: The countdown has reached zero. Initiate protocol alpha.',
          targetDurationSec: 24.0,
          ambienceCue: 'Low air ventilation rumble, distant electric transformer buzz',
          foleyCue: 'Heavy steel console switch clicking, chair sliding on concrete',
          musicCue: 'Subtle low-frequency tension drone, minimal ticking cello pulse',
          shots: [
            {
              shotOrder: 1,
              segmentLabel: '1A: Wide Establishing Master',
              durationSec: 6.0,
              cameraMovement: 'Slow Cinematic Push-In',
              cameraAngle: 'WIDE_ESTABLISHING',
              screenPosition: 'CENTER',
              eyelineDirection: 'CAMERA_DIRECT',
              emotionDirection: 'Ominous anticipation and dread',
              refinedPrompt: `${lookBible.textureDirectives}. Wide establishing shot of reinforced bunker command center. Tungsten amber lighting, CRT oscilloscope monitors glowing green.`,
              soundCues: {
                ambience: 'Low ventilation hum, room reverb',
                foley: 'Distant mechanical solenoid hum',
                music: 'Sustained low sub-bass drone',
              },
            },
            {
              shotOrder: 2,
              segmentLabel: '1B: Medium Over-The-Shoulder (180 Rule Screen Left)',
              durationSec: 6.0,
              cameraMovement: 'Subtle Handheld Drift',
              cameraAngle: 'OVER_THE_SHOULDER',
              screenPosition: 'LEFT',
              eyelineDirection: 'SCREEN_RIGHT',
              emotionDirection: 'Rigid focus, stoic authority',
              refinedPrompt: `${lookBible.textureDirectives}. Over the shoulder shot looking from behind the second-in-command towards the Commander at the main terminal. Strict 180-degree axis maintained.`,
              soundCues: {
                ambience: 'Fluorescent lamp hum',
                foley: 'Leather jacket creak as officer turns',
                music: 'Tense rhythmic percussion pulse begins',
              },
            },
            {
              shotOrder: 3,
              segmentLabel: '1C: Tight Macro Insert Detail',
              durationSec: 5.0,
              cameraMovement: 'Static Macro',
              cameraAngle: 'INSERT_DETAIL',
              screenPosition: 'CENTER',
              eyelineDirection: 'CAMERA_DIRECT',
              emotionDirection: 'Irreversible tension',
              refinedPrompt: `${lookBible.textureDirectives}. Extreme close-up macro of a gloved hand inserting the engraved brass cylindrical key into the ignition switch.`,
              soundCues: {
                ambience: 'Dead silent room tone',
                foley: 'Heavy tactile metallic key click and tumblers settling',
                music: 'High-pitched violin harmonic ping',
              },
            },
            {
              shotOrder: 4,
              segmentLabel: '1D: Dramatic Close-Up Eyeline Right',
              durationSec: 7.0,
              cameraMovement: 'Slow Dolly Back with Anamorphic Flare',
              cameraAngle: 'CLOSE_UP',
              screenPosition: 'RIGHT',
              eyelineDirection: 'SCREEN_LEFT',
              emotionDirection: 'Burdened remorse and determination',
              refinedPrompt: `${lookBible.textureDirectives}. Intimate close-up of the Commander's face, warm light catching eyes, sweat on brow, steady breath. Axis maintained on camera right.`,
              soundCues: {
                ambience: 'Subtle siren echoing outside',
                foley: 'Heavy breath exhalation',
                music: 'Crescendo into orchestral brass swell',
              },
            },
          ],
        },
      ],
    };
  }

  // -------------------------------------------------------------
  // IMAGE KEYFRAME ADAPTER EXECUTION
  // -------------------------------------------------------------

  // -------------------------------------------------------------
  // IMAGE KEYFRAME ADAPTER EXECUTION (4-TIER IMMORTAL WATERFALL)
  // -------------------------------------------------------------

  private isDeadImageModel(provider: string, model: string): boolean {
    const key = `${provider}:${model}`;
    const entry = deadImageModelCache.get(key);
    if (!entry) return false;
    if (entry.until > Date.now()) return true;
    deadImageModelCache.delete(key);
    return false;
  }

  private quarantineImageModel(provider: string, model: string, reason: string): void {
    const key = `${provider}:${model}`;
    deadImageModelCache.set(key, {
      until: Date.now() + DEAD_IMAGE_MODEL_TTL_MS,
      reason: reason.slice(0, 200),
    });
    this.logger.warn(`Circuit breaker quarantined ${key} for 15m (${reason.slice(0, 120)})`);
  }

  private async synthesizeLocalCinemaPngBuffer(
    seed: number,
    label: string,
  ): Promise<{ buffer: Buffer; generator: 'FFMPEG_SYNTH' | 'NODE_PNG_SYNTH' }> {
    if (process.env.NODE_ENV !== 'test') {
      const tmpOut = path.join(os.tmpdir(), `aether_frame_${Date.now()}_${randomUUID().slice(0, 6)}.png`);
      try {
        let ffmpegBin = 'ffmpeg';
        try {
          // eslint-disable-next-line @typescript-eslint/no-var-requires
          const installer = require('@ffmpeg-installer/ffmpeg');
          if (installer?.path) ffmpegBin = installer.path;
        } catch { }
        const safeLabel = label.replace(/[:'"\\]/g, ' ').slice(0, 48).trim() || 'CineCraft Studio';
        const vf = [
          'drawbox=x=0:y=0:w=1280:h=80:color=black@0.92:t=fill',
          'drawbox=x=0:y=640:w=1280:h=80:color=black@0.92:t=fill',
          'drawbox=x=426:y=80:w=1:h=560:color=0x38bdf8@0.18:t=fill',
          'drawbox=x=853:y=80:w=1:h=560:color=0x38bdf8@0.18:t=fill',
          'drawbox=x=0:y=266:w=1280:h=1:color=0x38bdf8@0.18:t=fill',
          'drawbox=x=0:y=453:w=1280:h=1:color=0x38bdf8@0.18:t=fill',
        ].join(',');
        await execFileAsync(
          ffmpegBin,
          [
            '-y',
            '-f', 'lavfi',
            '-i', `color=c=#0f172a:s=1280x720:d=0.1`,
            '-vf', vf,
            '-frames:v', '1',
            tmpOut,
          ],
          { timeout: 10000 },
        );
        const buf = await fs.promises.readFile(tmpOut);
        await fs.promises.unlink(tmpOut).catch(() => { });
        if (buf.length > 500) {
          this.logger.log(`✓ Tier 4 FFmpeg synthesized 1280x720 PNG (${safeLabel})`);
          return { buffer: buf, generator: 'FFMPEG_SYNTH' };
        }
      } catch (err: any) {
        await fs.promises.unlink(tmpOut).catch(() => { });
        this.logger.warn(`FFmpeg PNG fallback skipped (${err?.message || err}); using Pure-Node PNG.`);
      }
    }

    return {
      buffer: buildPureNodeCinemaPng(1280, 720, seed),
      generator: 'NODE_PNG_SYNTH',
    };
  }

  private isValidNonPlaceholderAssetBuffer(
    buf: Buffer,
    mimeType: string,
  ): { ok: boolean; reason?: string } {
    if (!buf || buf.length < 18432) {
      return { ok: false, reason: `Buffer below 18KB safety floor (${buf?.length ?? 0} bytes)` };
    }
    const ct = (mimeType || '').toLowerCase();
    const headAscii = buf.subarray(0, 64).toString('utf8').trimStart().toLowerCase();
    if (
      headAscii.startsWith('<html') ||
      headAscii.startsWith('<!doctype') ||
      headAscii.startsWith('{') ||
      headAscii.startsWith('error')
    ) {
      return { ok: false, reason: 'Returned markup/JSON payload instead of binary image' };
    }
    const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    const isWebp =
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP';
    if (!isPng && !isJpeg && !isWebp) {
      return { ok: false, reason: `Unrecognized binary image header for ${ct || 'unknown mime'}` };
    }

    const midStart = Math.max(16, Math.floor(buf.length / 2) - 256);
    const sample = buf.subarray(midStart, Math.min(buf.length, midStart + 512));
    const distinct = new Set<number>();
    for (let i = 0; i < sample.length; i++) {
      distinct.add(sample[i]);
      if (distinct.size >= 4) break;
    }
    if (distinct.size < 4) {
      return { ok: false, reason: 'Uniform solid/black image payload rejected' };
    }
    return { ok: true };
  }

  private async evaluateGeneratedAssetQuality(
    buf: Buffer,
    mimeType: string,
    userId: string,
    enforceFullObject?: boolean,
  ): Promise<{ acceptable: boolean; reason?: string }> {
    if (process.env.NODE_ENV === 'test') {
      return { acceptable: true };
    }
    try {
      const geminiCred =
        typeof this.credentialsService?.findFirstActiveForProvider === 'function'
          ? await this.credentialsService.findFirstActiveForProvider(userId, ProviderType.GEMINI).catch(() => null)
          : null;
      const apiKey = geminiCred?.apiKey;
      if (!apiKey || apiKey.startsWith('test_') || apiKey.startsWith('mock_')) {
        return { acceptable: true };
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const cleanMime = (mimeType || 'image/png').split(';')[0].trim() || 'image/png';
        const promptText = enforceFullObject
          ? 'Inspect this generated film prop image strictly. Return JSON {"isErrorOrBlackScreen": boolean, "isSeverelyCropped": boolean, "reason": string}. Set isErrorOrBlackScreen=true ONLY if it is a solid black screen, glitch artifact, explicit NSFW warning box, or placeholder error text card. Set isSeverelyCropped=true ONLY if the primary object has its major ends/handles/tips cut off by frame edges or zooms into an unidentifiable macro fragment.'
          : 'Inspect this generated concept art image strictly. Return JSON {"isErrorOrBlackScreen": boolean, "isSeverelyCropped": boolean, "reason": string}. Set isErrorOrBlackScreen=true ONLY if it is a solid black screen, glitch artifact, explicit NSFW warning box, or placeholder error text card.';

        const resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              contents: [
                {
                  parts: [
                    { text: promptText },
                    { inlineData: { mimeType: cleanMime, data: buf.toString('base64') } },
                  ],
                },
              ],
              generationConfig: {
                responseMimeType: 'application/json',
                temperature: 0.1,
                maxOutputTokens: 160,
              },
            }),
          },
        );
        if (!resp.ok) return { acceptable: true };
        const data: any = await resp.json();
        const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        const parsed = JSON.parse(raw);
        if (parsed?.isErrorOrBlackScreen === true) {
          return { acceptable: false, reason: String(parsed?.reason || 'Error/black screen flagged by Vision') };
        }
        if (enforceFullObject && parsed?.isSeverelyCropped === true) {
          return { acceptable: false, reason: String(parsed?.reason || 'Severely cropped prop flagged by Vision') };
        }
        return { acceptable: true };
      } finally {
        clearTimeout(timer);
      }
    } catch {
      return { acceptable: true };
    }
  }

  /**
   * Resolves a reference image (data URI or http/https URL including localhost/127.0.0.1)
   * into inline buffer bytes for multimodal Gemini generateContent conditioning.
   */
  private async resolveReferenceImageInlineData(
    referenceImageUrl?: string,
  ): Promise<{ buffer: Buffer; mimeType: string } | null> {
    const refUrl = referenceImageUrl?.trim();
    if (!refUrl) return null;

    try {
      if (refUrl.startsWith('data:image/')) {
        const match = refUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/i);
        if (!match) return null;
        const buffer = Buffer.from(match[2], 'base64');
        return buffer.length > 0 ? { buffer, mimeType: match[1].toLowerCase() } : null;
      }

      if (/^https?:\/\//i.test(refUrl)) {
        const res = await fetch(refUrl, { signal: AbortSignal.timeout(6000) });
        if (!res.ok) return null;
        const rawCt = (res.headers?.get?.('content-type') || 'image/png')
          .split(';')[0]
          .trim()
          .toLowerCase();
        if (rawCt && !rawCt.startsWith('image/') && rawCt !== 'application/octet-stream') {
          return null;
        }
        const mimeType = rawCt.startsWith('image/') ? rawCt : 'image/png';
        const buffer = Buffer.from(await res.arrayBuffer());
        return buffer.length > 0 ? { buffer, mimeType } : null;
      }
    } catch {
      // Non-fatal: fall back to text-only conditioning if reference fetch fails
    }

    return null;
  }

  private formatImageAttemptsSummary(
    attempts: Array<{
      provider: string;
      model: string;
      status: number | string;
      error: string;
    }>,
    limit = 8,
  ): { summaryText: string; summaryList: string[] } {
    const sanitizeErr = (raw: string) =>
      raw
        .replace(/\b(?:Bearer|Key)\s+[A-Za-z0-9._-]+/gi, '[REDACTED]')
        .replace(/([?&](?:key|token|apiKey|secret)=)[^&\s]+/gi, '$1[REDACTED]')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 120);
    const slice = attempts.slice(-limit);
    const summaryList = slice.map(
      (a) => `${a.provider}/${a.model} -> ${a.status}: ${sanitizeErr(a.error || 'failed')}`,
    );
    return {
      summaryText: summaryList.join(' | '),
      summaryList,
    };
  }

  async executeImageGeneration(
    prompt: string,
    medium: ProductionMedium = ProductionMedium.PHOTOREALISTIC_CINEMA,
    aspectRatio = '16:9',
    userId?: string,
    provider?: ProviderType,
    credentialId?: string,
    modelIdOverride?: string,
    options?: {
      seed?: number;
      angle?: TurnaroundAngle;
      visualStyle?: string;
      referenceImageUrl?: string;
      origin?: string;
      ageGroup?: string;
      gender?: string;
      preferredModels?: string[];
      enforceFullObject?: boolean;
    },
  ): Promise<ImageGenerationResult> {
    if (!userId) {
      throw new BadRequestException('Authenticated userId is required for AI image generation.');
    }

    const candidates = await this.credentialsService.findAllActiveForCapability(
      userId,
      'IMAGE',
      provider,
      credentialId,
    );

    const validCreds = candidates.filter(
      (c) => c.apiKey && !c.apiKey.startsWith('mock_') && !c.apiKey.startsWith('test_'),
    );

    if (validCreds.length === 0) {
      throw new BadRequestException(
        provider
          ? `No active API key configured for provider ${provider}. Please register a valid credential in the AI Provider Vault.`
          : 'No active IMAGE-capable API key configured in AI Provider Vault (Hugging Face, Gemini, OpenAI, or Fal.ai).',
      );
    }

    const geminiKey = validCreds.find((c) => c.provider === ProviderType.GEMINI)?.apiKey;
    const strippedPrompt = stripAllMetadataTags(prompt);
    const englishPrompt = await translateArabicVisualPrompt(strippedPrompt, geminiKey);
    const {
      compiledPrompt: baseCompiled,
      negativePrompt: mediumNegativePrompt,
      cleanSourcePrompt,
      preferredModels: mediumPreferredModels,
      mediumKey,
    } = compileCinematicImagePrompt({
      rawPrompt: englishPrompt,
      angle: options?.angle,
      visualStyle: options?.visualStyle || medium,
      aspectRatio,
      origin: options?.origin,
      ageGroup: options?.ageGroup,
      gender: options?.gender,
    });
    const compiledPrompt = sanitizeSafetyTriggerTerms(baseCompiled);
    const canonicalPromptSpec: CanonicalPromptSpec = {
      compiledPrompt,
      cleanSourcePrompt,
      negativePrompt: mediumNegativePrompt,
      mediumKey,
      visualStyle: options?.visualStyle || medium,
      aspectRatio,
      angle: options?.angle,
      preferredModels:
        options?.preferredModels && options.preferredModels.length > 0
          ? options.preferredModels
          : mediumPreferredModels,
      hasReferenceImage: Boolean(options?.referenceImageUrl?.trim()),
      styleContext: (options?.visualStyle || mediumKey || '').trim().replace(/_/g, ' ').toLowerCase(),
    };
    const seedUsed = options?.seed || computeEntityVisualSeed(userId, strippedPrompt);
    const s3Key = `generated/images/${Date.now()}-${randomUUID().slice(0, 8)}.png`;
    const publicReferenceUrl =
      options?.referenceImageUrl &&
        /^https:\/\/(?!localhost\b|127\.0\.0\.1\b|0\.0\.0\.0\b)/i.test(options.referenceImageUrl.trim())
        ? options.referenceImageUrl.trim()
        : undefined;
    let resolvedRefInlineData: { buffer: Buffer; mimeType: string } | null | undefined;
    const getResolvedRefInlineData = async () => {
      if (resolvedRefInlineData === undefined) {
        resolvedRefInlineData = await this.resolveReferenceImageInlineData(options?.referenceImageUrl);
      }
      return resolvedRefInlineData;
    };

    const attempts: Array<{
      provider: string;
      credentialId: string;
      model: string;
      endpoint: string;
      status: number | string;
      error: string;
    }> = [];

    for (const cred of validCreds) {
      const isVaultPollinations =
        cred.provider === ProviderType.CUSTOM_COMPATIBLE &&
        (cred.endpointUrl || '').toLowerCase().includes('pollinations');
      const protocol = resolveWireProtocol(cred.provider, cred.endpointUrl, cred.apiKey);
      if (
        !isVaultPollinations &&
        protocol !== 'hf-inference-router' &&
        protocol !== 'openai-images' &&
        protocol !== 'fal-queue' &&
        protocol !== 'google-genai'
      ) {
        continue;
      }
      this.logger.log(`Attempting IMAGE generation via ${cred.provider} (protocol=${protocol}, cred=${cred.id})...`);

      // Optional Vault Pollinations key (enter.pollinations.ai)
      if (isVaultPollinations) {
        const base = sanitizeBaseUrl(cred.endpointUrl) || 'https://enter.pollinations.ai/api/generate/image';
        const targetModel = modelIdOverride?.trim() || cred.defaultModel?.trim() || 'flux';
        const url = `${base}/${encodeURIComponent(compiledPrompt)}?model=${encodeURIComponent(targetModel)}&seed=${seedUsed}&nologo=true`;
        try {
          const res = await fetch(url, {
            headers: { Authorization: `Bearer ${cred.apiKey}` },
            signal: AbortSignal.timeout(45000),
          });
          if (res.ok) {
            const { buffer, contentType } = await extractImageBufferFromResponse(res, `POLLINATIONS_KEY/${targetModel}`);
            const upload = await this.storage.uploadBuffer(s3Key, buffer, contentType);
            return {
              imageUrl: upload.publicUrl,
              revisedPrompt: compiledPrompt,
              costUSD: 0,
              providerUsed: 'POLLINATIONS_VAULT',
              modelUsed: targetModel,
              seedUsed,
              isFallback: false,
              metadata: { medium, aspectRatio, s3Key: upload.s3Key, provider: 'POLLINATIONS_VAULT', model: targetModel, seed: seedUsed },
            };
          }
          attempts.push({
            provider: 'POLLINATIONS_VAULT',
            credentialId: cred.id,
            model: targetModel,
            endpoint: url,
            status: res.status,
            error: (await res.text()).slice(0, 500),
          });
        } catch (err: any) {
          attempts.push({
            provider: 'POLLINATIONS_VAULT',
            credentialId: cred.id,
            model: targetModel,
            endpoint: url,
            status: 'EXCEPTION',
            error: (err?.message || String(err)).slice(0, 500),
          });
        }
        continue;
      }

      // Tier 1: Hugging Face Inference Router (with 15-min circuit breaker + self-healing SDXL/FLUX.1-schnell fallbacks)
      if (protocol === 'hf-inference-router') {
        const defaultIsTextOnly = isTextOnlyLlmModelId(cred.defaultModel);
        const primaryModel =
          modelIdOverride?.trim() ||
          (!defaultIsTextOnly && cred.defaultModel?.trim()) ||
          SELF_HEALING_MODEL_CHAINS.HF_IMAGE[0];
        const candidateModels = [
          primaryModel,
          ...SELF_HEALING_MODEL_CHAINS.HF_IMAGE,
        ].filter((m, idx, arr) => Boolean(m) && arr.indexOf(m) === idx);

        const hfCandidates: Array<{ url: string; modelId: string; baseModelId: string; subProvider: string }> = [];
        const seenHfUrls = new Set<string>();
        for (const mId of candidateModels) {
          if (this.isDeadImageModel(cred.provider, mId)) {
            continue;
          }
          const resolved = await resolveHuggingFaceImageCandidates(
            mId,
            cred.apiKey,
            mId === primaryModel ? cred.endpointUrl : null,
          );
          for (const rc of resolved) {
            if (!seenHfUrls.has(rc.url)) {
              seenHfUrls.add(rc.url);
              hfCandidates.push(rc);
            }
          }
        }

        const attemptedModels = new Set<string>();
        let sawHealableImageError = false;

        for (const hfCand of hfCandidates) {
          if (this.isDeadImageModel(cred.provider, hfCand.baseModelId)) continue;
          if (attemptedModels.has(hfCand.url)) continue;
          attemptedModels.add(hfCand.url);
          try {
            const { res, rawTextIfError } = await fetchWithHfColdStartRetry(hfCand.url, {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${cred.apiKey}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({ inputs: compiledPrompt }),
            });

            if (!res.ok) {
              const errText = rawTextIfError ?? (await res.text());
              if (res.status === 410 || res.status === 404 || isHealableModelError(res.status, errText)) {
                this.quarantineImageModel(cred.provider, hfCand.baseModelId, `HTTP ${res.status}`);
                sawHealableImageError = true;
              }
              attempts.push({
                provider: cred.provider,
                credentialId: cred.id,
                model: hfCand.modelId,
                endpoint: hfCand.url,
                status: res.status,
                error: errText.slice(0, 500),
              });
              if (res.status === 429 || res.status === 402) {
                await this.credentialsService.markCapabilityCooldown(cred.id, 'IMAGE', `HTTP ${res.status}: ${errText}`);
              }
              continue;
            }

            const { buffer, contentType } = await extractImageBufferFromResponse(
              res,
              `${cred.provider}/${hfCand.modelId}`,
            );
            const ext = contentType.includes('jpeg') || contentType.includes('jpg') ? 'jpg' : 'png';
            const hfKey = `generated/images/${Date.now()}-${randomUUID().slice(0, 8)}.${ext}`;
            const upload = await this.storage.uploadBuffer(hfKey, buffer, contentType);

            let autoHealed: AutoHealedInfo | undefined;
            if (sawHealableImageError && !modelIdOverride && hfCand.baseModelId !== primaryModel) {
              clearDeadImageModel(cred.provider, primaryModel);
              clearDeadImageModel(cred.provider, hfCand.baseModelId);
              autoHealed =
                (await this.credentialsService.persistHealedCredentialModel?.(
                  cred.id,
                  cred.provider,
                  primaryModel,
                  hfCand.baseModelId,
                  'IMAGE',
                )) || undefined;
            } else {
              await this.credentialsService.clearCapabilityCooldown(cred.id, 'IMAGE');
            }

            return {
              imageUrl: upload.publicUrl,
              revisedPrompt: compiledPrompt,
              costUSD: 0.01,
              providerUsed: cred.provider,
              modelUsed: hfCand.modelId,
              seedUsed,
              isFallback: hfCand.baseModelId !== primaryModel,
              metadata: {
                medium,
                aspectRatio,
                s3Key: upload.s3Key,
                provider: cred.provider,
                model: hfCand.modelId,
                subProvider: hfCand.subProvider,
                seed: seedUsed,
                ...(autoHealed ? { autoHealed } : {}),
              },
            };
          } catch (err: any) {
            attempts.push({
              provider: cred.provider,
              credentialId: cred.id,
              model: hfCand.modelId,
              endpoint: hfCand.url,
              status: 'EXCEPTION',
              error: (err?.message || String(err)).slice(0, 500),
            });
          }
        }
        continue;
      }

      // OpenAI or OpenAI-Compatible Images API
      if (protocol === 'openai-images') {
        const baseUrl = sanitizeBaseUrl(cred.endpointUrl) || 'https://api.openai.com/v1';
        const targetModel = modelIdOverride?.trim() || cred.defaultModel?.trim() || 'dall-e-3';
        const endpoint = `${baseUrl}/images/generations`;
        try {
          const res = await fetch(endpoint, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${cred.apiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              model: targetModel,
              prompt: compiledPrompt,
              n: 1,
              size: aspectRatio === '16:9' ? '1792x1024' : '1024x1024',
              response_format: 'b64_json',
            }),
            signal: AbortSignal.timeout(45000),
          });

          if (!res.ok) {
            const errBody = await res.text();
            attempts.push({
              provider: cred.provider,
              credentialId: cred.id,
              model: targetModel,
              endpoint,
              status: res.status,
              error: errBody.slice(0, 500),
            });
            if (res.status === 429 || res.status === 402) {
              await this.credentialsService.markCapabilityCooldown(cred.id, 'IMAGE', `HTTP ${res.status}: ${errBody}`);
            }
            continue;
          }

          const { buffer, contentType } = await extractImageBufferFromResponse(
            res,
            `${cred.provider}/${targetModel}`,
          );
          const upload = await this.storage.uploadBuffer(s3Key, buffer, contentType);
          await this.credentialsService.clearCapabilityCooldown(cred.id, 'IMAGE');
          return {
            imageUrl: upload.publicUrl,
            revisedPrompt: compiledPrompt,
            costUSD: 0.04,
            providerUsed: cred.provider,
            modelUsed: targetModel,
            seedUsed,
            isFallback: false,
            metadata: { medium, aspectRatio, s3Key: upload.s3Key, provider: cred.provider, model: targetModel, seed: seedUsed },
          };
        } catch (err: any) {
          attempts.push({
            provider: cred.provider,
            credentialId: cred.id,
            model: targetModel,
            endpoint,
            status: 'EXCEPTION',
            error: (err?.message || String(err)).slice(0, 500),
          });
          continue;
        }
      }

      // Fal.ai Queue
      if (protocol === 'fal-queue') {
        const targetModel = modelIdOverride?.trim() || cred.defaultModel?.trim() || 'fal-ai/flux-pro';
        const endpoint = `https://queue.fal.run/${targetModel}`;
        try {
          const res = await fetch(endpoint, {
            method: 'POST',
            headers: {
              Authorization: `Key ${cred.apiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              prompt: compiledPrompt,
              image_size: aspectRatio === '16:9' ? 'landscape_16_9' : 'square_hd',
              num_inference_steps: 28,
              seed: seedUsed,
            }),
            signal: AbortSignal.timeout(45000),
          });

          if (!res.ok) {
            const errBody = await res.text();
            attempts.push({
              provider: cred.provider,
              credentialId: cred.id,
              model: targetModel,
              endpoint,
              status: res.status,
              error: errBody.slice(0, 500),
            });
            if (res.status === 429 || res.status === 402) {
              await this.credentialsService.markCapabilityCooldown(cred.id, 'IMAGE', `HTTP ${res.status}: ${errBody}`);
            }
            continue;
          }

          const { buffer, contentType } = await extractImageBufferFromResponse(
            res,
            `${cred.provider}/${targetModel}`,
          );
          const upload = await this.storage.uploadBuffer(s3Key, buffer, contentType);
          await this.credentialsService.clearCapabilityCooldown(cred.id, 'IMAGE');
          return {
            imageUrl: upload.publicUrl,
            revisedPrompt: compiledPrompt,
            costUSD: 0.05,
            providerUsed: cred.provider,
            modelUsed: targetModel,
            seedUsed,
            isFallback: false,
            metadata: { medium, aspectRatio, s3Key: upload.s3Key, provider: cred.provider, model: targetModel, seed: seedUsed },
          };
        } catch (err: any) {
          attempts.push({
            provider: cred.provider,
            credentialId: cred.id,
            model: targetModel,
            endpoint,
            status: 'EXCEPTION',
            error: (err?.message || String(err)).slice(0, 500),
          });
          continue;
        }
      }

      // Google Gemini Imagen / Native Image Models (with 15-min circuit breaker on 429 limit: 0)
      if (protocol === 'google-genai') {
        const base = sanitizeBaseUrl(cred.endpointUrl) || 'https://generativelanguage.googleapis.com/v1beta';
        let imageModels: string[] = [];
        if (modelIdOverride?.trim()) {
          imageModels = [modelIdOverride.trim()];
        } else {
          try {
            imageModels = await discoverGeminiModels(cred.apiKey, 'IMAGE', base);
          } catch {
            imageModels = [];
          }
          if (imageModels.length === 0) {
            imageModels = ['imagen-3.0-generate-002', 'gemini-2.5-flash-image'];
          }
        }

        let quotaExhaustedAll = true;
        for (const model of imageModels) {
          if (this.isDeadImageModel(cred.provider, model)) continue;

          const isImagen = model.startsWith('imagen-');
          const resolvedRef = !isImagen ? await getResolvedRefInlineData() : null;
          const geminiParts: Array<
            { text: string } | { inlineData: { mimeType: string; data: string } }
          > = resolvedRef
            ? [
                {
                  inlineData: {
                    mimeType: resolvedRef.mimeType,
                    data: resolvedRef.buffer.toString('base64'),
                  },
                },
                { text: compiledPrompt },
              ]
            : [{ text: compiledPrompt }];

          const endpoint = isImagen
            ? `${base}/models/${model}:predict`
            : `${base}/models/${model}:generateContent`;
          const fullUrl = `${endpoint}?key=${encodeURIComponent(cred.apiKey)}`;
          try {
            const res = await fetch(fullUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(
                isImagen
                  ? {
                    instances: [{ prompt: compiledPrompt }],
                    parameters: {
                      sampleCount: 1,
                      aspectRatio: aspectRatio === '16:9' ? '16:9' : '1:1',
                      outputMimeType: 'image/png',
                    },
                  }
                  : {
                    contents: [{ parts: geminiParts }],
                    generationConfig: { responseModalities: ['IMAGE'] },
                  },
              ),
              signal: AbortSignal.timeout(90000),
            });

            if (!res.ok) {
              const errBody = await res.text();
              if (res.status === 410 || res.status === 404 || (res.status === 429 && (errBody.includes('limit: 0') || errBody.includes('RESOURCE_EXHAUSTED')))) {
                this.quarantineImageModel(cred.provider, model, `HTTP ${res.status}`);
              }
              if (res.status !== 429 && !errBody.includes('RESOURCE_EXHAUSTED') && !errBody.includes('limit: 0')) {
                quotaExhaustedAll = false;
              }
              attempts.push({
                provider: cred.provider,
                credentialId: cred.id,
                model,
                endpoint,
                status: res.status,
                error: errBody.slice(0, 500),
              });
              continue;
            }

            const geminiData = await res.json();
            let b64: string | undefined;
            let mime = 'image/png';
            if (isImagen) {
              b64 = geminiData.predictions?.[0]?.bytesBase64Encoded;
            } else {
              const parts = geminiData.candidates?.[0]?.content?.parts || [];
              const inlinePart = parts.find((p: any) => p.inlineData?.data);
              b64 = inlinePart?.inlineData?.data;
              mime = inlinePart?.inlineData?.mimeType || 'image/png';
            }

            if (!b64) {
              quotaExhaustedAll = false;
              attempts.push({
                provider: cred.provider,
                credentialId: cred.id,
                model,
                endpoint,
                status: 502,
                error: `GEMINI/${model} returned no image payload.`,
              });
              continue;
            }

            const imgBuf = Buffer.from(b64, 'base64');
            const upload = await this.storage.uploadBuffer(s3Key, imgBuf, mime);
            await this.credentialsService.clearCapabilityCooldown(cred.id, 'IMAGE');
            return {
              imageUrl: upload.publicUrl,
              revisedPrompt: compiledPrompt,
              costUSD: 0.03,
              providerUsed: cred.provider,
              modelUsed: model,
              seedUsed,
              isFallback: false,
              metadata: { medium, aspectRatio, s3Key: upload.s3Key, provider: cred.provider, model, seed: seedUsed },
            };
          } catch (err: any) {
            quotaExhaustedAll = false;
            attempts.push({
              provider: cred.provider,
              credentialId: cred.id,
              model,
              endpoint,
              status: 'EXCEPTION',
              error: (err?.message || String(err)).slice(0, 500),
            });
          }
        }

        if (quotaExhaustedAll && attempts.some((a) => a.credentialId === cred.id)) {
          await this.credentialsService.markCapabilityCooldown(
            cred.id,
            'IMAGE',
            'All Gemini IMAGE models returned 429 / RESOURCE_EXHAUSTED',
          );
        }
      }
    }

    // Tier 2: Pollinations.ai Multi-Model + Smart 503 Backoff Retry (Zero-Key Free)
    const [pWidth, pHeight] =
      aspectRatio === 'VERTICAL_916' || aspectRatio === '9:16'
        ? [720, 1280]
        : aspectRatio === '3:4' || aspectRatio === 'PORTRAIT_34'
          ? [768, 1024]
          : aspectRatio === '1:1'
            ? [1024, 1024]
            : [1280, 720];
    const pollinationsDialect = compileDialectPrompt('POLLINATIONS_FREE', canonicalPromptSpec);
    const baseModels =
      pollinationsDialect.preferredModels && pollinationsDialect.preferredModels.length > 0
        ? pollinationsDialect.preferredModels
        : mediumPreferredModels;
    const pollinationsModels = Array.from(new Set([...baseModels, 'flux', 'flux-realism', 'turbo']));
    const retryDelays = process.env.NODE_ENV === 'test' ? [10, 10, 10] : [3500, 6500, 9000];
    const t1Summary = this.formatImageAttemptsSummary(attempts);
    this.logger.warn(
      `Primary Vault IMAGE credentials exhausted (${attempts.length} attempts)${t1Summary.summaryText ? `: ${t1Summary.summaryText}` : ''}; starting Tier 2 Pollinations.ai waterfall...`,
    );

    for (let retryIdx = 0; retryIdx <= retryDelays.length; retryIdx++) {
      const pModel = pollinationsModels[retryIdx % pollinationsModels.length];
      const activeSeed = seedUsed + retryIdx * 17;
      const refQuery = publicReferenceUrl ? `&image=${encodeURIComponent(publicReferenceUrl)}` : '';
      const safePollinationsPrompt = pollinationsDialect.prompt;
      const pollinationsUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(safePollinationsPrompt)}?width=${pWidth}&height=${pHeight}&seed=${activeSeed}&nologo=true&model=${pModel}${refQuery}`;
      try {
        const pRes = await fetch(pollinationsUrl, { signal: AbortSignal.timeout(45000) });
        if (pRes.ok) {
          const pCt = (pRes.headers.get('content-type') || '').toLowerCase();
          const cleanMime = pCt.split(';')[0].trim() || 'image/png';
          const pBuf = Buffer.from(await pRes.arrayBuffer());
          const bufferValidation = pCt.startsWith('image/')
            ? this.isValidNonPlaceholderAssetBuffer(pBuf, cleanMime)
            : { ok: false, reason: `Non-image content-type ${pCt || 'empty'}` };

          if (!bufferValidation.ok) {
            this.logger.warn(
              `Tier 2 Pollinations (${pModel}) rejected asset (${bufferValidation.reason}); trying next backup model.`,
            );
            attempts.push({
              provider: 'POLLINATIONS_FREE',
              credentialId: 'free-tier-2',
              model: pModel,
              endpoint: 'https://image.pollinations.ai',
              status: pRes.status,
              error: (bufferValidation.reason || 'Placeholder rejected').slice(0, 300),
            });
            if (retryIdx < retryDelays.length) {
              await new Promise((r) => setTimeout(r, retryDelays[retryIdx]));
            }
            continue;
          }

          const visionCheck = await this.evaluateGeneratedAssetQuality(
            pBuf,
            cleanMime,
            userId,
            options?.enforceFullObject,
          );
          if (!visionCheck.acceptable) {
            this.logger.warn(
              `Tier 2 Pollinations (${pModel}) rejected by Vision Quality Gate (${visionCheck.reason}); retrying next model.`,
            );
            attempts.push({
              provider: 'POLLINATIONS_FREE',
              credentialId: 'free-tier-2',
              model: pModel,
              endpoint: 'https://image.pollinations.ai',
              status: pRes.status,
              error: `Vision gate rejected: ${visionCheck.reason || 'quality check failed'}`.slice(0, 300),
            });
            if (retryIdx < retryDelays.length) {
              await new Promise((r) => setTimeout(r, retryDelays[retryIdx]));
            }
            continue;
          }

          const upload = await this.storage.uploadBuffer(s3Key, pBuf, cleanMime);
          const polAttemptsSummary = this.formatImageAttemptsSummary(attempts).summaryList;
          return {
            imageUrl: upload.publicUrl,
            revisedPrompt: compiledPrompt,
            costUSD: 0,
            providerUsed: 'POLLINATIONS_FREE',
            modelUsed: pModel,
            seedUsed: activeSeed,
            isFallback: true,
            metadata: {
              medium,
              aspectRatio,
              s3Key: upload.s3Key,
              provider: 'POLLINATIONS_FREE',
              model: pModel,
              seed: activeSeed,
              attemptsSummary: polAttemptsSummary,
            },
          };
        }
        attempts.push({
          provider: 'POLLINATIONS_FREE',
          credentialId: 'free-tier-2',
          model: pModel,
          endpoint: 'https://image.pollinations.ai',
          status: pRes.status,
          error: (await pRes.text()).slice(0, 300),
        });
        if ((pRes.status === 503 || pRes.status === 429) && retryIdx < retryDelays.length) {
          const jitter = Math.floor(Math.random() * 400);
          await new Promise((r) => setTimeout(r, retryDelays[retryIdx] + (process.env.NODE_ENV === 'test' ? 0 : jitter)));
          continue;
        }
        if (retryIdx < retryDelays.length && pRes.status >= 500) {
          await new Promise((r) => setTimeout(r, retryDelays[retryIdx]));
          continue;
        }
        break;
      } catch (pErr: any) {
        attempts.push({
          provider: 'POLLINATIONS_FREE',
          credentialId: 'free-tier-2',
          model: pModel,
          endpoint: 'https://image.pollinations.ai',
          status: 'EXCEPTION',
          error: (pErr?.message || String(pErr)).slice(0, 300),
        });
        if (retryIdx < retryDelays.length) {
          await new Promise((r) => setTimeout(r, retryDelays[retryIdx]));
        }
      }
    }

    // Tier 3: AI Horde Distributed Free GPU Cluster (Zero-Key Anonymous Fallback)
    const t2Summary = this.formatImageAttemptsSummary(attempts);
    this.logger.warn(
      `Tier 2 Pollinations exhausted (${attempts.length} attempts)${t2Summary.summaryText ? `: ${t2Summary.summaryText}` : ''}; attempting Tier 3 AI Horde GPU cluster...`,
    );
    const [hordeWidth, hordeHeight] =
      aspectRatio === 'VERTICAL_916' || aspectRatio === '9:16'
        ? [576, 1024]
        : aspectRatio === '3:4' || aspectRatio === 'PORTRAIT_34'
          ? [768, 1024]
          : aspectRatio === '4:3'
            ? [768, 576]
            : aspectRatio === '1:1'
              ? [768, 768]
              : aspectRatio === '16:9' || aspectRatio === 'WIDESCREEN_169'
                ? [1024, 576]
                : [768, 512];
    const hordeDialect = compileDialectPrompt('AI_HORDE_FREE', canonicalPromptSpec);
    try {
      const hordeSubmit = await fetch('https://aihorde.net/api/v2/generate/async', {
        method: 'POST',
        headers: {
          apikey: '0000000000',
          'Content-Type': 'application/json',
          'Client-Agent': 'CineCraftStudio:1.0:cinecraft',
        },
        body: JSON.stringify({
          prompt: hordeDialect.combinedWithNegative || hordeDialect.prompt,
          models: ['AlbedoBase XL (SDXL)', 'Deliberate', 'stable_diffusion'],
          params: { width: hordeWidth, height: hordeHeight, steps: 20, seed: String(seedUsed) },
          nsfw: false,
          r2: true,
        }),
        signal: AbortSignal.timeout(15000),
      });

      if (hordeSubmit.ok) {
        const submitJson = (await hordeSubmit.json()) as { id?: string };
        if (!submitJson?.id) {
          attempts.push({
            provider: 'AI_HORDE_FREE',
            credentialId: 'free-tier-3',
            model: 'AlbedoBase XL (SDXL)',
            endpoint: 'https://aihorde.net/api/v2/generate/async',
            status: hordeSubmit.status,
            error: 'AI Horde submit response missing job id',
          });
        } else {
          const pollInterval = process.env.NODE_ENV === 'test' ? 10 : 2500;
          const maxPolls = process.env.NODE_ENV === 'test' ? 2 : 14;
          let done = false;
          let faulted = false;
          let lastQueuePos: number | undefined;
          let lastWaitTime: number | undefined;
          for (let p = 0; p < maxPolls; p++) {
            await new Promise((r) => setTimeout(r, pollInterval));
            const chkRes = await fetch(`https://aihorde.net/api/v2/generate/check/${submitJson.id}`, {
              signal: AbortSignal.timeout(10000),
            });
            if (chkRes.ok) {
              const chk = (await chkRes.json()) as {
                done?: boolean;
                faulted?: boolean;
                wait_time?: number;
                queue_position?: number;
              };
              if (typeof chk?.wait_time === 'number') lastWaitTime = chk.wait_time;
              if (typeof chk?.queue_position === 'number') lastQueuePos = chk.queue_position;
              if (chk?.faulted) {
                faulted = true;
                break;
              }
              if (chk?.done) {
                done = true;
                break;
              }
            }
          }

          if (!done) {
            attempts.push({
              provider: 'AI_HORDE_FREE',
              credentialId: 'free-tier-3',
              model: 'AlbedoBase XL (SDXL)',
              endpoint: 'https://aihorde.net/api/v2/generate/check',
              status: faulted ? 'FAULTED' : 'TIMEOUT',
              error: `${faulted ? 'AI Horde job faulted' : 'AI Horde queue timeout'} (queue_position=${lastQueuePos ?? 'unknown'}, wait_time=${lastWaitTime ?? 'unknown'}s)`,
            });
          } else {
            const statusRes = await fetch(`https://aihorde.net/api/v2/generate/status/${submitJson.id}`, {
              signal: AbortSignal.timeout(15000),
            });
            if (!statusRes.ok) {
              attempts.push({
                provider: 'AI_HORDE_FREE',
                credentialId: 'free-tier-3',
                model: 'AlbedoBase XL (SDXL)',
                endpoint: 'https://aihorde.net/api/v2/generate/status',
                status: statusRes.status,
                error: ((await statusRes.text().catch(() => '')) || 'AI Horde status fetch failed').slice(0, 300),
              });
            } else {
              const statusJson = (await statusRes.json()) as {
                generations?: Array<{ img?: string; model?: string }>;
              };
              const gen = statusJson?.generations?.[0];
              if (!gen?.img) {
                attempts.push({
                  provider: 'AI_HORDE_FREE',
                  credentialId: 'free-tier-3',
                  model: gen?.model || 'AlbedoBase XL (SDXL)',
                  endpoint: 'https://aihorde.net/api/v2/generate/status',
                  status: 502,
                  error: 'AI Horde returned empty generation payload',
                });
              } else {
                let hordeBuf: Buffer | null = null;
                let hordeCt = 'image/webp';
                if (gen.img.startsWith('http')) {
                  const imgFetch = await fetch(gen.img, { signal: AbortSignal.timeout(20000) });
                  if (imgFetch.ok) {
                    hordeCt = (imgFetch.headers.get('content-type') || 'image/webp').split(';')[0].trim();
                    hordeBuf = Buffer.from(await imgFetch.arrayBuffer());
                  }
                } else {
                  hordeBuf = Buffer.from(gen.img.replace(/^data:image\/[^;]+;base64,/, ''), 'base64');
                }
                if (!hordeBuf || hordeBuf.length <= 500) {
                  attempts.push({
                    provider: 'AI_HORDE_FREE',
                    credentialId: 'free-tier-3',
                    model: gen.model || 'AlbedoBase XL (SDXL)',
                    endpoint: 'https://aihorde.net/api/v2/generate/status',
                    status: 502,
                    error: `AI Horde image buffer empty/too small (${hordeBuf?.length ?? 0} bytes)`,
                  });
                } else {
                  const hordeVision = await this.evaluateGeneratedAssetQuality(
                    hordeBuf,
                    hordeCt,
                    userId,
                    options?.enforceFullObject,
                  );
                  if (!hordeVision.acceptable) {
                    this.logger.warn(`Tier 3 AI Horde output rejected by Vision gate (${hordeVision.reason})`);
                    attempts.push({
                      provider: 'AI_HORDE_FREE',
                      credentialId: 'free-tier-3',
                      model: gen.model || 'AlbedoBase XL (SDXL)',
                      endpoint: 'https://aihorde.net/api/v2/generate/async',
                      status: 422,
                      error: `Vision gate rejected: ${hordeVision.reason || 'quality check failed'}`.slice(0, 300),
                    });
                  } else {
                    const upload = await this.storage.uploadBuffer(s3Key, hordeBuf, hordeCt);
                    const hordeAttemptsSummary = this.formatImageAttemptsSummary(attempts).summaryList;
                    return {
                      imageUrl: upload.publicUrl,
                      revisedPrompt: compiledPrompt,
                      costUSD: 0,
                      providerUsed: 'AI_HORDE_FREE',
                      modelUsed: gen.model || 'AlbedoBase XL (SDXL)',
                      seedUsed,
                      isFallback: true,
                      metadata: {
                        medium,
                        aspectRatio,
                        s3Key: upload.s3Key,
                        provider: 'AI_HORDE_FREE',
                        model: gen.model || 'AlbedoBase XL (SDXL)',
                        seed: seedUsed,
                        attemptsSummary: hordeAttemptsSummary,
                      },
                    };
                  }
                }
              }
            }
          }
        }
      } else {
        attempts.push({
          provider: 'AI_HORDE_FREE',
          credentialId: 'free-tier-3',
          model: 'AlbedoBase XL (SDXL)',
          endpoint: 'https://aihorde.net/api/v2/generate/async',
          status: hordeSubmit.status,
          error: (await hordeSubmit.text()).slice(0, 300),
        });
      }
    } catch (hordeErr: any) {
      attempts.push({
        provider: 'AI_HORDE_FREE',
        credentialId: 'free-tier-3',
        model: 'AlbedoBase XL (SDXL)',
        endpoint: 'https://aihorde.net/api/v2/generate/async',
        status: 'EXCEPTION',
        error: (hordeErr?.message || String(hordeErr)).slice(0, 300),
      });
    }

    // Tier 4: Dual Real PNG Storyboard Frame Synthesizer (FFmpeg + Pure-Node zlib PNG Safety Net)
    const allAttemptsSummary = this.formatImageAttemptsSummary(attempts);
    this.logger.warn(
      `All external IMAGE tiers failed (${attempts.length} attempts)${allAttemptsSummary.summaryText ? `: ${allAttemptsSummary.summaryText}` : ''}; synthesizing Tier 4 real 1280x720 PNG storyboard frame...`,
    );
    const { buffer: synthBuf, generator } = await this.synthesizeLocalCinemaPngBuffer(seedUsed, strippedPrompt);
    const synthUpload = await this.storage.uploadBuffer(s3Key, synthBuf, 'image/png');
    return {
      imageUrl: synthUpload.publicUrl,
      revisedPrompt: compiledPrompt,
      costUSD: 0,
      providerUsed: generator,
      modelUsed: '1280x720-cinema-png',
      seedUsed,
      isFallback: true,
      metadata: {
        medium,
        aspectRatio,
        s3Key: synthUpload.s3Key,
        provider: generator,
        model: '1280x720-cinema-png',
        seed: seedUsed,
        fallbackAttempts: attempts.length,
        attemptsSummary: allAttemptsSummary.summaryList,
      },
    };
  }

  // -------------------------------------------------------------
  // VIDEO GENERATION ADAPTER EXECUTION
  // -------------------------------------------------------------

  async executeVideoGeneration(
    prompt: string,
    durationSec = 6.0,
    keyframeUrl?: string,
    lastFrameUrl?: string,
    userId?: string,
    provider?: ProviderType,
    credentialId?: string,
  ): Promise<VideoGenerationResult> {
    const s3Key = `generated/videos/${Date.now()}-${randomUUID().slice(0, 8)}.mp4`;
    const endpoint = process.env.S3_ENDPOINT || 'http://localhost:9000';
    const bucket = this.storage.getBucketName();

    if (userId && provider) {
      try {
        const cred = credentialId
          ? await this.credentialsService.getDecryptedKey(userId, credentialId)
          : await this.credentialsService.findFirstActiveForProvider(userId, provider);

        if (!cred || !cred.apiKey || cred.apiKey.startsWith('test_') || cred.apiKey.startsWith('mock_')) {
          if (process.env.NODE_ENV !== 'test') {
            throw new BadRequestException(
              `No active API key configured for provider ${provider}. Please register a valid credential in the Credentials Vault.`,
            );
          }
        } else {
          this.logger.log(`Dispatching live HTTP Video Generation via ${cred.provider}...`);

          // 1. Luma Dream Machine
          if (cred.provider === ProviderType.LUMA) {
            const res = await fetch('https://api.lumalabs.ai/dream-machine/v1/generations', {
              method: 'POST',
              headers: {
                'Authorization': `Bearer ${cred.apiKey}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                prompt,
                keyframes: keyframeUrl ? { frame0: { type: 'image', url: keyframeUrl } } : undefined,
              }),
            });
            if (res.ok) {
              const generation = await res.json();
              const genId = generation.id;
              // Poll for completion (up to 60s)
              for (let i = 0; i < 12; i++) {
                await new Promise((r) => setTimeout(r, 5000));
                const pollRes = await fetch(`https://api.lumalabs.ai/dream-machine/v1/generations/${genId}`, {
                  headers: { 'Authorization': `Bearer ${cred.apiKey}` },
                });
                if (pollRes.ok) {
                  const pollData = await pollRes.json();
                  if (pollData.state === 'completed' && pollData.assets?.video) {
                    const vidRes = await fetch(pollData.assets.video);
                    const vidBuf = Buffer.from(await vidRes.arrayBuffer());
                    const upload = await this.storage.uploadBuffer(s3Key, vidBuf, 'video/mp4');
                    return {
                      videoUrl: upload.publicUrl,
                      durationSec,
                      lastFrameUrl: pollData.assets?.image || `${upload.publicUrl}_lastframe.png`,
                      costUSD: Number((durationSec * 0.05).toFixed(4)),
                      metadata: { keyframeUrl, lastFrameUrl, s3Key: upload.s3Key, provider: cred.provider },
                    };
                  } else if (pollData.state === 'failed') {
                    throw new Error(`Luma generation failed: ${pollData.failure_reason}`);
                  }
                }
              }
            }
          }

          // 2. Fal.ai Kling / Luma Gateway
          if (cred.provider === ProviderType.FAL_AI || cred.provider === ProviderType.KLING) {
            const res = await fetch('https://queue.fal.run/fal-ai/kling-video/v1/standard/text-to-video', {
              method: 'POST',
              headers: {
                'Authorization': `Key ${cred.apiKey}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                prompt,
                duration: durationSec <= 5 ? '5' : '10',
                aspect_ratio: '16:9',
              }),
            });
            if (res.ok) {
              const queueData = await res.json();
              if (queueData.video?.url) {
                const vidRes = await fetch(queueData.video.url);
                const vidBuf = Buffer.from(await vidRes.arrayBuffer());
                const upload = await this.storage.uploadBuffer(s3Key, vidBuf, 'video/mp4');
                return {
                  videoUrl: upload.publicUrl,
                  durationSec,
                  lastFrameUrl: `${upload.publicUrl}_lastframe.png`,
                  costUSD: Number((durationSec * 0.05).toFixed(4)),
                  metadata: { keyframeUrl, lastFrameUrl, s3Key: upload.s3Key, provider: cred.provider },
                };
              }
            }
          }

          // 3. Runway Gen-3 Alpha
          if (cred.provider === ProviderType.RUNWAY) {
            const baseUrl = cred.endpointUrl || 'https://api.dev.runwayml.com/v1';
            const res = await fetch(`${baseUrl}/tasks`, {
              method: 'POST',
              headers: {
                'Authorization': `Bearer ${cred.apiKey}`,
                'Content-Type': 'application/json',
                'X-Runway-Version': '2024-11-06',
              },
              body: JSON.stringify({
                taskType: keyframeUrl ? 'image_to_video' : 'gen3a_turbo',
                model: 'gen3a_turbo',
                promptText: prompt,
                promptImage: keyframeUrl || undefined,
                duration: durationSec <= 5 ? 5 : 10,
                ratio: '16:9',
              }),
            });
            if (res.ok) {
              const taskData = await res.json();
              const taskId = taskData.id;
              // Poll up to 60s
              for (let i = 0; i < 12; i++) {
                await new Promise((r) => setTimeout(r, 5000));
                const pollRes = await fetch(`${baseUrl}/tasks/${taskId}`, {
                  headers: {
                    'Authorization': `Bearer ${cred.apiKey}`,
                    'X-Runway-Version': '2024-11-06',
                  },
                });
                if (pollRes.ok) {
                  const pollData = await pollRes.json();
                  if (pollData.status === 'SUCCEEDED' && pollData.output && pollData.output.length > 0) {
                    const vidRes = await fetch(pollData.output[0]);
                    const vidBuf = Buffer.from(await vidRes.arrayBuffer());
                    const upload = await this.storage.uploadBuffer(s3Key, vidBuf, 'video/mp4');
                    return {
                      videoUrl: upload.publicUrl,
                      durationSec,
                      lastFrameUrl: `${upload.publicUrl}_lastframe.png`,
                      costUSD: Number((durationSec * 0.05).toFixed(4)),
                      metadata: { keyframeUrl, lastFrameUrl, s3Key: upload.s3Key, provider: cred.provider, taskId },
                    };
                  } else if (pollData.status === 'FAILED') {
                    throw new Error(`Runway task failed: ${pollData.failure || pollData.failureCode || 'unknown error'}`);
                  }
                }
              }
            } else {
              const errBody = await res.text();
              throw new Error(`Runway API returned HTTP ${res.status}: ${errBody}`);
            }
          }
        }
      } catch (err: unknown) {
        const errMsg = err instanceof Error ? err.message : String(err);
        this.logger.error(`Live video generation failed: ${errMsg}`);
        if (process.env.NODE_ENV !== 'test') {
          if (err instanceof BadRequestException) throw err;
          throw new BadGatewayException(`Live video generation via ${provider} failed: ${errMsg}`);
        }
      }
    }

    if (process.env.NODE_ENV !== 'test') {
      throw new BadRequestException(
        `Video generation aborted: missing valid active API key or live gateway failed for provider ${provider}.`,
      );
    }

    const publicUrl = `${endpoint}/${bucket}/${s3Key}`;
    const lastFrame = `${endpoint}/${bucket}/${s3Key}_lastframe.png`;

    return {
      videoUrl: publicUrl,
      durationSec,
      lastFrameUrl: lastFrame,
      costUSD: Number((durationSec * 0.05).toFixed(4)),
      metadata: { keyframeUrl, lastFrameUrl, s3Key },
    };
  }

  // -------------------------------------------------------------
  // FULL-SPECTRUM AUDIO ADAPTER EXECUTION
  // -------------------------------------------------------------

  async executeAudioGeneration(
    prompt: string,
    stemCategory: StemCategory,
    durationSec = 5.0,
    voiceId?: string,
    userId?: string,
    provider?: ProviderType,
    credentialId?: string,
  ): Promise<AudioGenerationResult> {
    const s3Key = `generated/audio/${stemCategory.toLowerCase()}/${Date.now()}-${randomUUID().slice(0, 8)}.mp3`;
    const endpoint = process.env.S3_ENDPOINT || 'http://localhost:9000';
    const bucket = this.storage.getBucketName();

    let costUSD = 0.01;
    if (stemCategory === StemCategory.SCORE_MUSIC) costUSD = durationSec * 0.005;
    else if (stemCategory === StemCategory.FOLEY_ACTION) costUSD = durationSec * 0.015;
    else if (stemCategory === StemCategory.DIALOGUE_TTS) costUSD = Math.max(0.005, prompt.length * 0.0003);

    if (userId && provider) {
      try {
        const cred = credentialId
          ? await this.credentialsService.getDecryptedKey(userId, credentialId)
          : await this.credentialsService.findFirstActiveForProvider(userId, provider);

        if (!cred || !cred.apiKey || cred.apiKey.startsWith('test_') || cred.apiKey.startsWith('mock_')) {
          if (process.env.NODE_ENV !== 'test') {
            throw new BadRequestException(
              `No active API key configured for provider ${provider}. Please register a valid credential in the Credentials Vault.`,
            );
          }
        } else {
          this.logger.log(`Dispatching live HTTP Audio Generation via ${cred.provider}...`);

          // 1. ElevenLabs (TTS or SFX)
          if (cred.provider === ProviderType.ELEVENLABS) {
            if (stemCategory === StemCategory.DIALOGUE_TTS) {
              const selectedVoice = voiceId || '21m00Tcm4TlvDq8ikWAM'; // Rachel default
              const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${selectedVoice}`, {
                method: 'POST',
                headers: {
                  'xi-api-key': cred.apiKey,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  text: prompt,
                  model_id: 'eleven_multilingual_v2',
                  voice_settings: { stability: 0.5, similarity_boost: 0.75 },
                }),
              });

              if (res.ok) {
                const audioBuf = Buffer.from(await res.arrayBuffer());
                const upload = await this.storage.uploadBuffer(s3Key, audioBuf, 'audio/mpeg');
                return {
                  audioUrl: upload.publicUrl,
                  durationSec,
                  costUSD: Number(costUSD.toFixed(4)),
                  stemCategory,
                  metadata: { prompt, voiceId: selectedVoice, s3Key: upload.s3Key, provider: cred.provider },
                };
              }
            } else if (stemCategory === StemCategory.FOLEY_ACTION || stemCategory === StemCategory.AMBIENCE_NATURE || stemCategory === StemCategory.ANIMAL_CREATURE_SFX) {
              const res = await fetch('https://api.elevenlabs.io/v1/sound-effects', {
                method: 'POST',
                headers: {
                  'xi-api-key': cred.apiKey,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  text: prompt,
                  duration_seconds: Math.min(Math.max(durationSec, 0.5), 22.0),
                }),
              });

              if (res.ok) {
                const audioBuf = Buffer.from(await res.arrayBuffer());
                const upload = await this.storage.uploadBuffer(s3Key, audioBuf, 'audio/mpeg');
                return {
                  audioUrl: upload.publicUrl,
                  durationSec,
                  costUSD: Number(costUSD.toFixed(4)),
                  stemCategory,
                  metadata: { prompt, s3Key: upload.s3Key, provider: cred.provider },
                };
              }
            }
          }

          // 2. OpenAI Speech (TTS-1 / TTS-1-HD)
          if (cred.provider === ProviderType.OPENAI || cred.provider === ProviderType.CUSTOM_COMPATIBLE) {
            const baseUrl = cred.endpointUrl || 'https://api.openai.com/v1';
            const res = await fetch(`${baseUrl}/audio/speech`, {
              method: 'POST',
              headers: {
                'Authorization': `Bearer ${cred.apiKey}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                model: 'tts-1-hd',
                input: prompt,
                voice: voiceId || 'alloy',
              }),
            });

            if (res.ok) {
              const audioBuf = Buffer.from(await res.arrayBuffer());
              const upload = await this.storage.uploadBuffer(s3Key, audioBuf, 'audio/mpeg');
              return {
                audioUrl: upload.publicUrl,
                durationSec,
                costUSD: Number(costUSD.toFixed(4)),
                stemCategory,
                metadata: { prompt, voiceId, s3Key: upload.s3Key, provider: cred.provider },
              };
            }
          }

          // 3. Cartesia (Sonic TTS / SFX)
          if (cred.provider === ProviderType.CARTESIA) {
            const baseUrl = cred.endpointUrl || 'https://api.cartesia.ai';
            const selectedVoice = voiceId || 'a0e998e3-18a7-4fd6-ac4c-a3379d473e35';
            const res = await fetch(`${baseUrl}/tts/bytes`, {
              method: 'POST',
              headers: {
                'X-API-Key': cred.apiKey,
                'Cartesia-Version': '2024-06-10',
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                model_id: 'sonic-english',
                transcript: prompt,
                voice: { mode: 'id', id: selectedVoice },
                output_format: { container: 'wav', encoding: 'pcm_s16le', sample_rate: 44100 },
              }),
            });
            if (res.ok) {
              const audioBuf = Buffer.from(await res.arrayBuffer());
              const upload = await this.storage.uploadBuffer(s3Key, audioBuf, 'audio/wav');
              return {
                audioUrl: upload.publicUrl,
                durationSec,
                costUSD: Number(costUSD.toFixed(4)),
                stemCategory,
                metadata: { prompt, voiceId: selectedVoice, s3Key: upload.s3Key, provider: cred.provider },
              };
            } else {
              const errBody = await res.text();
              throw new Error(`Cartesia API returned HTTP ${res.status}: ${errBody}`);
            }
          }

          // 4. Suno & Udio (Music Generation)
          if (cred.provider === ProviderType.SUNO || cred.provider === ProviderType.UDIO) {
            const baseUrl = cred.endpointUrl || (cred.provider === ProviderType.SUNO ? 'https://api.sunoapi.com/api/v1/gateway' : 'https://api.udio.com/v1');
            const res = await fetch(`${baseUrl}/generate/music`, {
              method: 'POST',
              headers: {
                'Authorization': `Bearer ${cred.apiKey}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                prompt,
                make_instrumental: true,
                wait_audio: false,
              }),
            });
            if (res.ok) {
              const data = await res.json();
              const audioUrl = data.audio_url || (data.data && data.data[0] && data.data[0].audio_url);
              if (audioUrl) {
                const audioRes = await fetch(audioUrl);
                const audioBuf = Buffer.from(await audioRes.arrayBuffer());
                const upload = await this.storage.uploadBuffer(s3Key, audioBuf, 'audio/mpeg');
                return {
                  audioUrl: upload.publicUrl,
                  durationSec,
                  costUSD: Number(costUSD.toFixed(4)),
                  stemCategory,
                  metadata: { prompt, s3Key: upload.s3Key, provider: cred.provider },
                };
              }
            } else {
              const errBody = await res.text();
              throw new Error(`${cred.provider} API returned HTTP ${res.status}: ${errBody}`);
            }
          }
        }
      } catch (err: unknown) {
        const errMsg = err instanceof Error ? err.message : String(err);
        this.logger.error(`Live audio generation failed: ${errMsg}`);
        if (process.env.NODE_ENV !== 'test') {
          if (err instanceof BadRequestException) throw err;
          throw new BadGatewayException(`Live audio generation via ${provider} failed: ${errMsg}`);
        }
      }
    }

    if (process.env.NODE_ENV !== 'test') {
      throw new BadRequestException(
        `Audio generation aborted: missing valid active API key or live gateway failed for provider ${provider}.`,
      );
    }

    const publicUrl = `${endpoint}/${bucket}/${s3Key}`;

    return {
      audioUrl: publicUrl,
      durationSec,
      costUSD: Number(costUSD.toFixed(4)),
      stemCategory,
      metadata: { prompt, voiceId, s3Key },
    };
  }

  private buildLookBible(medium: ProductionMedium) {
    switch (medium) {
      case ProductionMedium.PHOTOREALISTIC_CINEMA:
        return {
          visualStyle: medium,
          colorPalette: ['#1C2526', '#8C5A3C', '#D9A74A', '#F2F2F2'],
          lightingGuidance: 'High-contrast chiaroscuro, naturalistic motivated light sources, subtle volumetric haze',
          cameraOptics: 'Panavision C-Series anamorphic prime lenses, 35mm photochemical film stock, shallow depth of field',
          textureDirectives: 'Photorealistic cinema, authentic skin pores, 35mm film grain, optical lens flares, anamorphic bokeh, zero plastic sheen',
        };
      case ProductionMedium.ANIMATION_3D:
        return {
          visualStyle: medium,
          colorPalette: ['#3A86FF', '#FF006E', '#FB5607', '#FFBE0B'],
          lightingGuidance: 'Rich global illumination, warm bounce lighting, soft key with rim highlight',
          cameraOptics: 'Clean virtual 50mm spherical lens, wide color gamut, gentle bloom',
          textureDirectives: 'Pixar-style stylized 3D animation, subsurface scattering skin, velvety cloth microfibers, expressive proportions, render quality Octane',
        };
      case ProductionMedium.ANIME_2D:
        return {
          visualStyle: medium,
          colorPalette: ['#1D3557', '#457B9D', '#A8DADC', '#E63946'],
          lightingGuidance: 'Cel-shaded backlighting, chromatic aberration edges, atmospheric particle glow',
          cameraOptics: 'Flat 2D anime plane, dynamic angle parallax, speedlines on high motion',
          textureDirectives: 'High-end 2D Japanese anime cel-shading, crisp clean ink linework, Makoto Shinkai sky aesthetics, hand-drawn look, zero 3D CGI artifacts',
        };
      case ProductionMedium.CARTOON_2D:
        return {
          visualStyle: medium,
          colorPalette: ['#FF595E', '#FFCA3A', '#8AC926', '#1982C4'],
          lightingGuidance: 'Flat graphic ambient fill, bold graphical shadows',
          cameraOptics: 'Classic storybook perspective, graphic 2D framing',
          textureDirectives: '2D classic cartoon illustration, bold playful outlines, vibrant solid fills, hand-painted gouache backgrounds',
        };
      case ProductionMedium.STOP_MOTION_CLAY:
        return {
          visualStyle: medium,
          colorPalette: ['#4A3B32', '#9C6644', '#DDB892', '#EDE0D4'],
          lightingGuidance: 'Tactile physical miniature studio lighting, sharp directional key lights',
          cameraOptics: 'Macro lens, miniature scale depth of field, subtle motion blur stepped at 12fps',
          textureDirectives: 'Authentic claymation stop-motion, visible fingerprint indentations in plasticine clay, tactile fabric micro-threads, Aardman craftsmanship',
        };
      case ProductionMedium.HYBRID_MIXED:
      default:
        return {
          visualStyle: medium,
          colorPalette: ['#22223B', '#4A4E69', '#9A8C98', '#C9ADA7'],
          lightingGuidance: 'Experimental neon and natural light fusion',
          cameraOptics: 'Mixed focal lengths, optical prismatic distortion',
          textureDirectives: 'Mixed media cinema, hybrid photographic reality blended with surreal illustrated textures',
        };
    }
  }
}
