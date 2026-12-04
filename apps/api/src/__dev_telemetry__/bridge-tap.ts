import { INestApplication } from '@nestjs/common';
import { AiRegistryService } from '../modules/ai-engine/ai-registry.service';
import { FlowAutopilotService } from '../modules/flow-autopilot/flow-autopilot.service';
import { StorageService } from '../modules/storage/storage.service';
import { StoryboardService } from '../modules/storyboard/storyboard.service';
import { devTelemetryBus } from './event-bus';
import { CdpTargetInfo, TelemetrySource } from './types';

const METHOD_PATCHED_TAG = '__cinecraftDevTelemetryPatched';

type AnyAsyncOrSyncFn = (...args: unknown[]) => unknown;

interface WrapOptions {
  source: TelemetrySource;
  category: string;
  context: string;
  summarizeArgs?: (args: unknown[]) => unknown;
  summarizeResult?: (res: unknown) => unknown;
}

export async function probeCdpSnapshot(): Promise<{
  reachable: boolean;
  browser?: string;
  tabs?: CdpTargetInfo[];
}> {
  try {
    const verRes = await fetch('http://127.0.0.1:9222/json/version', {
      signal: AbortSignal.timeout(350),
    });
    if (!verRes.ok) return { reachable: false };
    const verData = (await verRes.json()) as { Browser?: string };
    let tabs: CdpTargetInfo[] = [];
    try {
      const listRes = await fetch('http://127.0.0.1:9222/json/list', {
        signal: AbortSignal.timeout(350),
      });
      if (listRes.ok) {
        const rawTabs = (await listRes.json()) as CdpTargetInfo[];
        tabs = rawTabs
          .filter((t) => t.type === 'page')
          .slice(0, 10)
          .map((t) => ({ id: t.id, type: t.type, title: t.title, url: t.url }));
      }
    } catch {}
    return { reachable: true, browser: verData.Browser, tabs };
  } catch {
    return { reachable: false };
  }
}

function wrapInstanceMethod(
  instance: object,
  methodName: string,
  opts: WrapOptions,
  restorers: Array<() => void>,
): void {
  const host = instance as Record<string, unknown>;
  const orig = host[methodName];
  if (typeof orig !== 'function') return;
  const origFn = orig as AnyAsyncOrSyncFn & { [METHOD_PATCHED_TAG]?: boolean };
  if (origFn[METHOD_PATCHED_TAG]) return;

  const wrapped: AnyAsyncOrSyncFn & { [METHOD_PATCHED_TAG]?: boolean } = function (
    this: unknown,
    ...args: unknown[]
  ) {
    const startedAt = Date.now();
    const argSummary = opts.summarizeArgs ? opts.summarizeArgs(args) : args;

    devTelemetryBus.emit({
      source: opts.source,
      severity: 'info',
      category: `${opts.category}_START`,
      title: `${opts.context}.${methodName}() started`,
      context: opts.context,
      payload: { phase: 'start', args: argSummary },
    });

    try {
      const rawOut = origFn.apply(this, args);
      if (rawOut && typeof (rawOut as PromiseLike<unknown>).then === 'function') {
        return (rawOut as Promise<unknown>).then(
          (resolved) => {
            const durationMs = Date.now() - startedAt;
            const resSummary = opts.summarizeResult ? opts.summarizeResult(resolved) : resolved;
            devTelemetryBus.emit({
              source: opts.source,
              severity: resolved === null ? 'warn' : 'info',
              category: `${opts.category}_DONE`,
              title: `${opts.context}.${methodName}() completed (+${durationMs}ms)`,
              context: opts.context,
              durationMs,
              payload: { phase: 'done', result: resSummary },
            });
            return resolved;
          },
          (err: unknown) => {
            const durationMs = Date.now() - startedAt;
            devTelemetryBus.emit({
              source: opts.source,
              severity: 'error',
              category: `${opts.category}_ERROR`,
              title: `${opts.context}.${methodName}() failed (+${durationMs}ms)`,
              context: opts.context,
              durationMs,
              payload: { phase: 'error', error: err },
            });
            throw err;
          },
        );
      }

      const durationMs = Date.now() - startedAt;
      const resSummary = opts.summarizeResult ? opts.summarizeResult(rawOut) : rawOut;
      devTelemetryBus.emit({
        source: opts.source,
        severity: 'info',
        category: `${opts.category}_DONE`,
        title: `${opts.context}.${methodName}() returned (+${durationMs}ms)`,
        context: opts.context,
        durationMs,
        payload: { phase: 'done', result: resSummary },
      });
      return rawOut;
    } catch (syncErr) {
      const durationMs = Date.now() - startedAt;
      devTelemetryBus.emit({
        source: opts.source,
        severity: 'error',
        category: `${opts.category}_ERROR`,
        title: `${opts.context}.${methodName}() threw (+${durationMs}ms)`,
        context: opts.context,
        durationMs,
        payload: { phase: 'error', error: syncErr },
      });
      throw syncErr;
    }
  };

  wrapped[METHOD_PATCHED_TAG] = true;
  host[methodName] = wrapped;
  restorers.push(() => {
    host[methodName] = orig;
  });
}

function tryResolve<T>(app: INestApplication, token: new (...args: never[]) => T): T | null {
  try {
    return app.get(token, { strict: false }) ?? null;
  } catch {
    return null;
  }
}

export function installServiceBridgeTaps(app: INestApplication): {
  teardown: () => void;
  getFlowStatus: () => unknown;
} {
  const restorers: Array<() => void> = [];

  const flowSvc = tryResolve(app, FlowAutopilotService as unknown as new (...args: never[]) => FlowAutopilotService);
  const storyboardSvc = tryResolve(app, StoryboardService as unknown as new (...args: never[]) => StoryboardService);
  const aiRegistrySvc = tryResolve(app, AiRegistryService as unknown as new (...args: never[]) => AiRegistryService);
  const storageSvc = tryResolve(app, StorageService as unknown as new (...args: never[]) => StorageService);

  if (flowSvc) {
    wrapInstanceMethod(flowSvc, 'connect', {
      source: 'FLOW_BRIDGE',
      category: 'FLOW_CONNECT',
      context: 'FlowAutopilotService',
    }, restorers);
    wrapInstanceMethod(flowSvc, 'setPeek', {
      source: 'FLOW_BRIDGE',
      category: 'FLOW_PEEK',
      context: 'FlowAutopilotService',
    }, restorers);
    wrapInstanceMethod(flowSvc, 'disconnect', {
      source: 'FLOW_BRIDGE',
      category: 'FLOW_DISCONNECT',
      context: 'FlowAutopilotService',
    }, restorers);
    wrapInstanceMethod(flowSvc, 'generateImages', {
      source: 'FLOW_BRIDGE',
      category: 'FLOW_GENERATE',
      context: 'FlowAutopilotService',
      summarizeArgs: (args) => {
        const opts = (args[0] || {}) as Record<string, unknown>;
        return {
          prompt: opts.prompt,
          count: opts.count,
          aspectRatio: opts.aspectRatio,
          flowProjectUrl: opts.flowProjectUrl,
          exitCharacterStudio: opts.exitCharacterStudio,
          minReferenceMseOverride: opts.minReferenceMseOverride,
          referenceImageUrls: opts.referenceImageUrls || (opts.referenceImageUrl ? [opts.referenceImageUrl] : []),
        };
      },
      summarizeResult: (res) => ({
        output: res,
        flowStatus: flowSvc.getStatus(),
      }),
    }, restorers);
    wrapInstanceMethod(flowSvc, 'measureImageSharpness', {
      source: 'FLOW_BRIDGE',
      category: 'FLOW_SHARPNESS',
      context: 'FlowAutopilotService',
      summarizeArgs: (args) => ({
        bytes: Buffer.isBuffer(args[0]) ? args[0].length : 0,
        mimeType: args[1],
      }),
      summarizeResult: (score) => ({ sharpnessScore: score }),
    }, restorers);
    wrapInstanceMethod(flowSvc, 'computeImageSimilarityMse', {
      source: 'FLOW_BRIDGE',
      category: 'FLOW_MSE',
      context: 'FlowAutopilotService',
      summarizeArgs: (args) => ({
        refBytes: Buffer.isBuffer(args[0]) ? args[0].length : 0,
        candBytes: Buffer.isBuffer(args[2]) ? args[2].length : 0,
      }),
      summarizeResult: (mse) => ({ similarityMse: mse }),
    }, restorers);
  }

  if (storyboardSvc) {
    wrapInstanceMethod(storyboardSvc, 'generateCharacterFrontCandidates', {
      source: 'STORYBOARD',
      category: 'CAST_STAGE1',
      context: 'StoryboardService',
    }, restorers);
    wrapInstanceMethod(storyboardSvc, 'regenerateSingleFrontCandidate', {
      source: 'STORYBOARD',
      category: 'CAST_RETRY_TAKE',
      context: 'StoryboardService',
    }, restorers);
    wrapInstanceMethod(storyboardSvc, 'generateTurnaroundFromHero', {
      source: 'STORYBOARD',
      category: 'CAST_STAGE2_TURNAROUND',
      context: 'StoryboardService',
    }, restorers);
    wrapInstanceMethod(storyboardSvc, 'generateLocationConceptCandidates', {
      source: 'STORYBOARD',
      category: 'CAST_LOCATION_CANDIDATES',
      context: 'StoryboardService',
      summarizeArgs: (args) => ({ projectId: args[0], dto: args[2] }),
    }, restorers);
    wrapInstanceMethod(storyboardSvc, 'generatePropConceptCandidates', {
      source: 'STORYBOARD',
      category: 'CAST_PROP_CANDIDATES',
      context: 'StoryboardService',
      summarizeArgs: (args) => ({ projectId: args[0], dto: args[2] }),
    }, restorers);
    wrapInstanceMethod(storyboardSvc, 'craftCharacterPrompt', {
      source: 'STORYBOARD',
      category: 'CRAFT_CHARACTER_PROMPT',
      context: 'StoryboardService',
      summarizeArgs: (args) => ({ projectId: args[0], dto: args[2] }),
    }, restorers);
    wrapInstanceMethod(storyboardSvc, 'craftVisualAssetPrompt', {
      source: 'STORYBOARD',
      category: 'CRAFT_ASSET_PROMPT',
      context: 'StoryboardService',
      summarizeArgs: (args) => ({ projectId: args[0], dto: args[2] }),
    }, restorers);
  }

  if (aiRegistrySvc) {
    wrapInstanceMethod(aiRegistrySvc, 'executeImageGeneration', {
      source: 'AI_ENGINE',
      category: 'AI_IMAGE',
      context: 'AiRegistryService',
      summarizeArgs: (args) => {
        const opts = (args[7] && typeof args[7] === 'object' ? args[7] : undefined) as
          | Record<string, unknown>
          | undefined;
        return {
          prompt: args[0],
          medium: args[1],
          aspectRatio: args[2],
          provider: args[4],
          credentialId: args[5],
          modelOverride: args[6],
          hasReferenceImage: Boolean(opts?.referenceImageUrl),
          referenceImageUrl: opts?.referenceImageUrl,
          options: opts,
        };
      },
      summarizeResult: (res) => {
        if (!res || typeof res !== 'object') return res;
        const r = res as Record<string, unknown>;
        return {
          providerUsed: r.providerUsed,
          modelUsed: r.modelUsed,
          seedUsed: r.seedUsed,
          isFallback: r.isFallback,
          imageUrl: r.imageUrl,
          metadata: r.metadata,
        };
      },
    }, restorers);
  }

  if (storageSvc) {
    wrapInstanceMethod(storageSvc, 'uploadBuffer', {
      source: 'STORAGE',
      category: 'S3_UPLOAD',
      context: 'StorageService',
      summarizeArgs: (args) => ({
        s3Key: args[0],
        bytes: Buffer.isBuffer(args[1]) ? args[1].length : 0,
        mime: args[2],
      }),
    }, restorers);
  }

  return {
    teardown: () => {
      for (const restore of restorers.reverse()) {
        try {
          restore();
        } catch {}
      }
    },
    getFlowStatus: () => {
      try {
        return flowSvc ? flowSvc.getStatus() : undefined;
      } catch {
        return undefined;
      }
    },
  };
}
