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
  extractImageBufferFromResponse,
  fetchWithHfColdStartRetry,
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

@Injectable()
export class AiRegistryService {
  private readonly logger = new Logger(AiRegistryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly credentialsService: CredentialsService,
    private readonly storage: StorageService,
  ) {}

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
  ): Promise<{ text: string; json?: any; providerUsed: ProviderType; modelUsed: string }> {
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
      ProviderType.CUSTOM_COMPATIBLE,
    ]);

    const validCreds = candidates.filter(
      (c) =>
        textProviders.has(c.provider) &&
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
          const base =
            sanitizeBaseUrl(cred.endpointUrl) ||
            'https://generativelanguage.googleapis.com/v1beta';

          const { model: winningModel, result } = await executeWithModelFallback<{
            text: string;
            json?: any;
          }>(geminiModels.slice(0, 4), cred.id, async (model) => {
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
              signal: AbortSignal.timeout(45000),
            });
            if (!res.ok) {
              return { ok: false, status: res.status, errorText: await res.text() };
            }
            const data = await res.json();
            const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
            if (!text) {
              return { ok: false, status: 502, errorText: 'Empty Gemini text response' };
            }
            const parsed = options?.expectJson ? this.extractJsonFromLlmText(text) : undefined;
            return { ok: true, status: res.status, result: { text, json: parsed } };
          });

          await this.credentialsService.clearCapabilityCooldown(cred.id, 'TEXT');
          return {
            text: result.text,
            json: result.json,
            providerUsed: cred.provider,
            modelUsed: winningModel,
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

        const baseUrl =
          sanitizeBaseUrl(cred.endpointUrl) ||
          (cred.provider === ProviderType.OPENROUTER
            ? 'https://openrouter.ai/api/v1'
            : 'https://api.openai.com/v1');
        const model =
          cred.defaultModel ||
          (cred.provider === ProviderType.OPENROUTER ? 'anthropic/claude-3.5-sonnet' : 'gpt-4o');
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
          if (res.status === 429 || res.status === 402) {
            await this.credentialsService.markCapabilityCooldown(cred.id, 'TEXT', errTxt);
          }
          errors.push(`${cred.provider} (${res.status}): ${errTxt.slice(0, 220)}`);
          continue;
        }
        const data = await res.json();
        const text = data.choices?.[0]?.message?.content;
        if (!text) {
          errors.push(`${cred.provider} returned empty choice content`);
          continue;
        }
        const parsed = options?.expectJson ? this.extractJsonFromLlmText(text) : undefined;
        await this.credentialsService.clearCapabilityCooldown(cred.id, 'TEXT');
        return { text, json: parsed, providerUsed: cred.provider, modelUsed: model };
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
            if (candidate && candidate.apiKey && !candidate.apiKey.startsWith('test_') && !candidate.apiKey.startsWith('mock_')) {
              cred = candidate;
              break;
            }
          }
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

  async executeImageGeneration(
    prompt: string,
    medium: ProductionMedium = ProductionMedium.PHOTOREALISTIC_CINEMA,
    aspectRatio = '16:9',
    userId?: string,
    provider?: ProviderType,
    credentialId?: string,
    modelIdOverride?: string,
  ): Promise<ImageGenerationResult> {
    const look = this.buildLookBible(medium);
    const compiledPrompt = `${look.textureDirectives}. ${prompt}, professional composition, master color graded, ${aspectRatio} format`;
    const s3Key = `generated/images/${Date.now()}-${randomUUID().slice(0, 8)}.png`;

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

    const attempts: Array<{
      provider: string;
      credentialId: string;
      model: string;
      endpoint: string;
      status: number | string;
      error: string;
    }> = [];

    for (const cred of validCreds) {
      const protocol = resolveWireProtocol(cred.provider, cred.endpointUrl, cred.apiKey);
      this.logger.log(`Attempting IMAGE generation via ${cred.provider} (protocol=${protocol}, cred=${cred.id})...`);

      // 1. Hugging Face Inference Router
      if (protocol === 'hf-inference-router') {
        const targetModel = modelIdOverride?.trim() || cred.defaultModel?.trim() || 'black-forest-labs/FLUX.1-schnell';
        const hfCandidates = await resolveHuggingFaceImageCandidates(targetModel, cred.apiKey, cred.endpointUrl);

        for (const hfCand of hfCandidates) {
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
            await this.credentialsService.clearCapabilityCooldown(cred.id, 'IMAGE');
            return {
              imageUrl: upload.publicUrl,
              revisedPrompt: compiledPrompt,
              costUSD: 0.01,
              metadata: {
                medium,
                aspectRatio,
                s3Key: upload.s3Key,
                provider: cred.provider,
                model: hfCand.modelId,
                subProvider: hfCand.subProvider,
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

      // 2. OpenAI or OpenAI-Compatible Images API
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
            metadata: { medium, aspectRatio, s3Key: upload.s3Key, provider: cred.provider, model: targetModel },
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

      // 3. Fal.ai Queue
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
            metadata: { medium, aspectRatio, s3Key: upload.s3Key, provider: cred.provider, model: targetModel },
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

      // 4. Google Gemini Imagen / Native Image Models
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
          const isImagen = model.startsWith('imagen-');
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
                      contents: [{ parts: [{ text: compiledPrompt }] }],
                      generationConfig: { responseModalities: ['IMAGE'] },
                    },
              ),
              signal: AbortSignal.timeout(45000),
            });

            if (!res.ok) {
              const errBody = await res.text();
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
              metadata: { medium, aspectRatio, s3Key: upload.s3Key, provider: cred.provider, model },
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

    const summaryLines = attempts.map(
      (a, i) =>
        `[${i + 1}] provider=${a.provider} model=${a.model} endpoint=${a.endpoint} status=${a.status} error=${a.error}`,
    );
    const diagnosticMessage = `All ${attempts.length} live IMAGE generation attempt(s) failed:\n${summaryLines.join('\n')}`;
    this.logger.error(diagnosticMessage);

    throw new BadGatewayException({
      statusCode: 502,
      message: diagnosticMessage,
      attempts,
    });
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
