import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { spawn } from 'child_process';
import { createHash, randomUUID } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { devTelemetryBus } from '../../__dev_telemetry__/event-bus';
import {
  ensureTraceFlightDir,
  formatFlightTimestampPart,
  resolveFlightRecorderRootDir,
  writeFlightReportFiles,
} from '../../__dev_telemetry__/flight-report';
import { getActiveDevTraceId } from '../../__dev_telemetry__/trace-context';
import { StorageService } from '../storage/storage.service';

class AsyncMutex {
  private queue: Promise<void> = Promise.resolve();

  async runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const prev = this.queue;
    this.queue = prev.then(() => next);
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }
}

const FLOW_ENTRY_URL = 'https://labs.google/fx/tools/flow';
const FLOW_CDP_ENDPOINT = 'http://127.0.0.1:9222';
const FLOW_TAB_URL_RE =
  /(?:flow\.google\.com|labs\.google\/fx\/(?:[a-z]{2}\/)?tools\/flow|labs\.google\/fx\/(?:[a-z]{2}\/)?project)/i;
const FLOW_PROJECT_URL_RE = /\/project(?:\/|$|\?)/i;
const FLOW_IMAGE_HOST_RE = /(?:googleusercontent\.com|storage\.googleapis\.com|labs\.google|flow\.google\.com)/i;
const FLOW_PER_TAKE_TIMEOUT_MS = 45000;
const FLOW_MIN_IMAGE_BYTES = 95000;
const FLOW_MIN_WEBP_BYTES = 15000;
const FLOW_MIN_IMAGE_DIM = 320;
const FLOW_MIN_SHORT_DIM = 240;
const FLOW_CHARACTER_STUDIO_RE = /(\/project\/[^/?#]+)\/character(?:\/|$|\?)/i;
const FLOW_COMPOSER_PRIORITY_SELECTOR =
  '[aria-label*="What do you want to create"], [placeholder*="What do you want to create"], [aria-label*="What do you want to change"], [placeholder*="What do you want to change"]';
const FLOW_COMPOSER_SELECTOR =
  `${FLOW_COMPOSER_PRIORITY_SELECTOR}, textarea, [role="textbox"], [contenteditable="true"], [contenteditable=""]`;
const FLOW_SAFETY_REJECTION_RE =
  /(?:unable to generate|violates(?:\s+our)?|safety\s+policy|content\s+policy|usage\s+policy|not\s+allowed|something\s+went\s+wrong|cannot\s+generate|can't\s+generate)/i;

export type FlowAutopilotState = 'connected' | 'awaiting_login' | 'launching' | 'disconnected';

interface CdpLocator {
  count(): Promise<number>;
  isVisible(): Promise<boolean>;
  click(options?: { timeout?: number }): Promise<void>;
  hover?(options?: { timeout?: number }): Promise<void>;
  locator?(selector: string): CdpLocator;
  first(): CdpLocator;
  last(): CdpLocator;
  nth(index: number): CdpLocator;
  innerText(): Promise<string>;
  scrollIntoViewIfNeeded(): Promise<void>;
  setInputFiles(files: string | string[]): Promise<void>;
  evaluate<R>(fn: (el: Element) => R): Promise<R>;
}

interface CdpFrame {
  url(): string;
  locator(selector: string): CdpLocator;
  evaluate<R, A = unknown>(fn: (arg?: A) => R, arg?: A): Promise<R>;
}

interface CdpPage {
  url(): string;
  isClosed?(): boolean;
  goto(url: string, options?: { waitUntil?: string; timeout?: number }): Promise<unknown>;
  close?(): Promise<void>;
  waitForTimeout(ms: number): Promise<void>;
  waitForEvent?(event: string, options?: { timeout?: number }): Promise<any>;
  bringToFront(): Promise<void>;
  screenshot?(options?: { type?: 'png' | 'jpeg'; quality?: number; timeout?: number }): Promise<Buffer>;
  locator(selector: string): CdpLocator;
  frameLocator(selector: string): { locator(selector: string): CdpLocator };
  frames(): CdpFrame[];
  mainFrame?(): CdpFrame;
  on(event: string, listener: (...args: unknown[]) => void): void;
  off?(event: string, listener: (...args: unknown[]) => void): void;
  mouse?: {
    move?(x: number, y: number): Promise<void>;
  };
  keyboard: {
    press(key: string): Promise<void>;
    type(text: string, options?: { delay?: number }): Promise<void>;
  };
  evaluate<R, A = unknown>(fn: (arg?: A) => R, arg?: A): Promise<R>;
}

interface CdpSessionHandle {
  send(method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>>;
  detach?(): Promise<void>;
}

interface CdpContext {
  pages(): CdpPage[];
  newPage(): Promise<CdpPage>;
  newCDPSession?(page: CdpPage): Promise<CdpSessionHandle>;
  cookies(urls?: string | string[]): Promise<Array<{ name: string }>>;
  request: {
    get(url: string, options?: { timeout?: number }): Promise<{ ok(): boolean; body(): Promise<Buffer> }>;
  };
  close?(): Promise<void>;
}

interface CdpBrowser {
  contexts(): CdpContext[];
  isConnected?(): boolean;
  on?(event: string, listener: () => void): void;
  disconnect?(): Promise<void>;
  close?(): Promise<void>;
}

interface FlowWorkspaceSnapshot {
  imgSrcs: Set<string>;
  bgUrls: Set<string>;
  canvasSigs: Set<string>;
  canvasDataUrls: Set<string>;
  videoCount: number;
  alertTexts: Set<string>;
}

interface FlowCandidateOutput {
  key: string;
  kind: 'url' | 'dataUrl';
  src?: string;
  dataUrl?: string;
  width?: number;
  height?: number;
}

function sha256Hex(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

function normalizeParentProjectUrl(rawUrl: string): string {
  if (!rawUrl) return FLOW_ENTRY_URL;
  const projectMatch = rawUrl.match(/^(https?:\/\/[^?#]*\/project\/[^/?#]+)\/character(?:\/[^?#]*)?(?:[?#].*)?$/i);
  if (projectMatch && projectMatch[1]) {
    return projectMatch[1];
  }
  return FLOW_CHARACTER_STUDIO_RE.test(rawUrl) ? FLOW_ENTRY_URL : rawUrl;
}

function parseImageDimensions(buf: Buffer): { width: number; height: number } | null {
  if (!buf || buf.length < 24) return null;
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    return width > 0 && height > 0 ? { width, height } : null;
  }
  // WEBP
  if (
    buf.length >= 30 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    const chunk = buf.subarray(12, 16).toString('ascii');
    if (chunk === 'VP8 ') {
      const width = buf.readUInt16LE(26) & 0x3fff;
      const height = buf.readUInt16LE(28) & 0x3fff;
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (chunk === 'VP8L') {
      const bits = buf.readUInt32LE(21);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >> 14) & 0x3fff) + 1;
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (chunk === 'VP8X') {
      const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
      const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
      return width > 0 && height > 0 ? { width, height } : null;
    }
  }
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < buf.length) {
      while (offset < buf.length && buf[offset] !== 0xff) offset++;
      while (offset < buf.length && buf[offset] === 0xff) offset++;
      if (offset >= buf.length) break;
      const marker = buf[offset];
      if (marker === 0xd9 || marker === 0xda) break;
      if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset++;
        continue;
      }
      if (
        marker >= 0xc0 &&
        marker <= 0xcf &&
        marker !== 0xc4 &&
        marker !== 0xc8 &&
        marker !== 0xcc
      ) {
        if (offset + 8 >= buf.length) break;
        const height = buf.readUInt16BE(offset + 4);
        const width = buf.readUInt16BE(offset + 6);
        return width > 0 && height > 0 ? { width, height } : null;
      }
      if (offset + 2 >= buf.length) break;
      const segLen = buf.readUInt16BE(offset + 1);
      if (segLen < 2) break;
      offset += 1 + segLen;
    }
  }
  return null;
}

interface ImageValidationInspection {
  asset: ImageBufferAsset | null;
  reason: string;
  byteLength: number;
  width?: number;
  height?: number;
  mime?: string;
}

interface FlowDomCandidateDiagnostic {
  urlOrKey: string;
  width?: number;
  height?: number;
  reason: string;
  extra?: string;
}

function formatTelemetryUrlSummary(rawUrl: string): string {
  const s = String(rawUrl || '');
  if (s.startsWith('data:')) return s.slice(0, 48);
  try {
    const u = new URL(s);
    return `${u.host}${u.pathname.slice(0, 60)}`;
  } catch {
    return s.slice(0, 80);
  }
}

export function inspectImageBufferAsset(
  buf: Buffer | null | undefined,
  domWidth?: number,
  domHeight?: number,
): ImageValidationInspection {
  const byteLength = buf?.length ?? 0;
  if (!buf || byteLength === 0) {
    return { asset: null, reason: 'EMPTY_BUFFER', byteLength, width: domWidth, height: domHeight };
  }
  const magic = hasValidImageMagicBytes(buf);
  if (!magic.valid) {
    return {
      asset: null,
      reason: 'INVALID_MAGIC_BYTES',
      byteLength,
      width: domWidth,
      height: domHeight,
      mime: magic.mime,
    };
  }
  const minBytes = magic.mime === 'image/webp' ? FLOW_MIN_WEBP_BYTES : FLOW_MIN_IMAGE_BYTES;
  const parsed = parseImageDimensions(buf);
  const width = parsed?.width ?? domWidth;
  const height = parsed?.height ?? domHeight;
  if (byteLength < minBytes) {
    return {
      asset: null,
      reason: `BYTES_BELOW_${minBytes}`,
      byteLength,
      width,
      height,
      mime: magic.mime,
    };
  }
  const longDim = Math.max(width ?? 0, height ?? 0);
  const shortDim = Math.min(width ?? 0, height ?? 0);
  if (parsed) {
    if (longDim < FLOW_MIN_IMAGE_DIM || shortDim < FLOW_MIN_SHORT_DIM) {
      return {
        asset: null,
        reason: `DIM_BELOW_${FLOW_MIN_IMAGE_DIM}`,
        byteLength,
        width: parsed.width,
        height: parsed.height,
        mime: magic.mime,
      };
    }
  } else if (longDim < FLOW_MIN_IMAGE_DIM || shortDim < FLOW_MIN_SHORT_DIM) {
    return {
      asset: null,
      reason: `DIM_BELOW_${FLOW_MIN_IMAGE_DIM}`,
      byteLength,
      width: domWidth,
      height: domHeight,
      mime: magic.mime,
    };
  }
  return {
    asset: {
      buf,
      ext: magic.ext,
      mime: magic.mime,
      hash: sha256Hex(buf),
      width,
      height,
    },
    reason: 'VALID',
    byteLength,
    width,
    height,
    mime: magic.mime,
  };
}

function buildValidatedImageAsset(
  buf: Buffer | null | undefined,
  domWidth?: number,
  domHeight?: number,
): ImageBufferAsset | null {
  return inspectImageBufferAsset(buf, domWidth, domHeight).asset;
}

interface ImageBufferAsset {
  buf: Buffer;
  ext: string;
  mime: string;
  hash: string;
  width?: number;
  height?: number;
  sharpnessScore?: number | null;
  sourceUrl?: string;
}

function stripAnsi(msg: string): string {
  return String(msg || '').replace(/\u001b\[[0-9;]*m/g, '').trim();
}

function hasValidImageMagicBytes(buf: Buffer): { valid: boolean; ext: string; mime: string } {
  if (buf.length < 12) return { valid: false, ext: 'bin', mime: 'application/octet-stream' };
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { valid: true, ext: 'png', mime: 'image/png' };
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { valid: true, ext: 'jpg', mime: 'image/jpeg' };
  }
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { valid: true, ext: 'webp', mime: 'image/webp' };
  }
  return { valid: false, ext: 'bin', mime: 'application/octet-stream' };
}

export interface FlowGeneratedImage {
  imageUrl: string;
  s3Key: string;
}

export interface FlowGenerationOutput {
  images: FlowGeneratedImage[];
  flowProjectUrl?: string;
}

@Injectable()
export class FlowAutopilotService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FlowAutopilotService.name);
  private readonly mutex = new AsyncMutex();
  private flowExecutionQueue: Promise<unknown> = Promise.resolve();
  private readonly sessionDir: string;
  private cdpBrowser: CdpBrowser | null = null;
  private activeContext: CdpContext | null = null;
  private ensurePromise: Promise<CdpContext> | null = null;
  private flowPage: CdpPage | null = null;
  private readonly ownedPages = new Set<CdpPage>();
  private idleTimer: NodeJS.Timeout | null = null;
  private static readonly IDLE_CLOSE_MS = 15 * 60 * 1000;
  private busy = false;
  private visible = false;
  private peekMode = false;
  private flowState: FlowAutopilotState = 'disconnected';
  private cdpConnected = false;
  private cdpReachable = false;
  private manuallyDisconnected = false;
  private abortSignInWait = false;
  private lastCdpProbeAt = 0;
  private cdpProbeInFlight: Promise<void> | null = null;
  private currentStep: string | null = null;
  private lastError: string | null = null;
  private lastVerifiedAt: string | undefined;
  private readonly drainedStateByPage = new WeakMap<
    CdpPage,
    { urls: Set<string>; hashes: Set<string> }
  >();

  constructor(private readonly storage: StorageService) {
    const cwd = process.cwd();
    this.sessionDir = fs.existsSync(path.join(cwd, 'apps', 'api'))
      ? path.join(cwd, 'apps', 'api', '.flow-session')
      : path.join(cwd, '.flow-session');
    this.hydrateLastVerifiedAt();
  }

  onModuleInit() {
    if (!process.env.JEST_WORKER_ID) {
      this.triggerCdpProbe();
    }
  }

  async onModuleDestroy() {
    this.clearIdleTimer();
    await this.closeActiveContext();
  }

  private clearIdleTimer() {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private resetIdleTimer() {
    this.clearIdleTimer();
    this.idleTimer = setTimeout(() => {
      void this.mutex.runExclusive(async () => {
        if (!this.busy && this.activeContext) {
          this.logger.log('Detaching idle Flow CDP client after 15m inactivity.');
          await this.closeActiveContext();
        }
      });
    }, FlowAutopilotService.IDLE_CLOSE_MS);
    if (typeof this.idleTimer.unref === 'function') {
      this.idleTimer.unref();
    }
  }

  private getMetaFilePath(): string {
    return path.join(this.sessionDir, '.flow-connected.json');
  }

  private hydrateLastVerifiedAt() {
    try {
      const metaPath = this.getMetaFilePath();
      if (fs.existsSync(metaPath)) {
        const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        if (parsed?.lastVerifiedAt) {
          this.lastVerifiedAt = String(parsed.lastVerifiedAt);
          this.cdpConnected = true;
          this.flowState = 'connected';
        }
      }
    } catch { }
  }

  protected getProfileDir(): string {
    return path.join(os.homedir(), '.cinecraft-chrome-profile');
  }

  protected getCdpWaitTimeoutMs(): number {
    return 15000;
  }

  protected async probeCdpVersion(timeoutMs = 600): Promise<boolean> {
    try {
      const res = await fetch(`${FLOW_CDP_ENDPOINT}/json/version`, {
        signal: AbortSignal.timeout(timeoutMs),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  protected findChromeExecutable(): string | null {
    const candidates = [
      process.env.CHROME_PATH || '',
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      process.env.LOCALAPPDATA
        ? path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe')
        : '',
    ].filter(Boolean);
    for (const exe of candidates) {
      try {
        if (fs.existsSync(exe)) return exe;
      } catch { }
    }
    return null;
  }

  protected spawnChromeProcess(profileDir: string): void {
    const chromePath = this.findChromeExecutable();
    if (!chromePath) {
      throw new Error(
        'Google Chrome executable not found. Set CHROME_PATH or install Chrome in Program Files.',
      );
    }
    const child = spawn(
      chromePath,
      [
        '--remote-debugging-port=9222',
        `--user-data-dir=${profileDir}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--window-position=100,80',
        '--window-size=1280,860',
        FLOW_ENTRY_URL,
      ],
      { detached: true, stdio: 'ignore' },
    );
    child.unref();
  }

  private triggerCdpProbe() {
    if (process.env.JEST_WORKER_ID || this.manuallyDisconnected) return;
    const now = Date.now();
    if (this.cdpProbeInFlight || now - this.lastCdpProbeAt < 3000) return;
    this.lastCdpProbeAt = now;
    this.cdpProbeInFlight = (async () => {
      try {
        this.cdpReachable = await this.probeCdpVersion(600);
      } catch {
        this.cdpReachable = false;
      } finally {
        this.cdpProbeInFlight = null;
      }
    })();
  }

  isConnected(): boolean {
    if (this.manuallyDisconnected) return false;
    if (this.flowState === 'launching' || this.flowState === 'awaiting_login') return false;
    if (this.flowState === 'connected' || this.cdpConnected) return true;
    if (this.activeContext && (this.cdpBrowser?.isConnected?.() ?? true)) {
      return true;
    }
    if (this.cdpReachable) return true;
    try {
      if (fs.existsSync(this.getMetaFilePath())) return true;
    } catch { }
    return false;
  }

  getStatus(): {
    connected: boolean;
    state: FlowAutopilotState;
    busy: boolean;
    visible: boolean;
    currentStep: string | null;
    lastError: string | null;
    lastVerifiedAt?: string;
  } {
    if (!this.activeContext && !this.manuallyDisconnected && !this.ensurePromise) {
      this.triggerCdpProbe();
    }
    const connected = this.isConnected();
    const effectiveState: FlowAutopilotState =
      this.flowState === 'launching' || this.flowState === 'awaiting_login'
        ? this.flowState
        : connected
          ? 'connected'
          : 'disconnected';
    return {
      connected,
      state: effectiveState,
      busy: this.busy,
      visible: this.visible,
      currentStep: this.currentStep,
      lastError: this.lastError,
      ...(this.lastVerifiedAt ? { lastVerifiedAt: this.lastVerifiedAt } : {}),
    };
  }

  /**
   * Disconnect only the Playwright client and close autopilot-owned tabs;
   * never call browser.close() or context.close() on the user's CDP Chrome.
   */
  private async closeActiveContext() {
    this.clearIdleTimer();
    for (const owned of Array.from(this.ownedPages)) {
      try {
        if (!owned.isClosed?.()) {
          await owned.close?.();
        }
      } catch { }
    }
    this.ownedPages.clear();
    if (this.cdpBrowser && typeof this.cdpBrowser.disconnect === 'function') {
      try {
        await this.cdpBrowser.disconnect();
      } catch { }
    }
    this.flowPage = null;
    this.activeContext = null;
    this.cdpBrowser = null;
    this.visible = false;
  }

  private async ensureWarmContext(_visibleOnLaunch = this.peekMode): Promise<CdpContext> {
    if (this.activeContext && (this.cdpBrowser?.isConnected?.() ?? true)) {
      try {
        this.activeContext.pages();
        this.resetIdleTimer();
        return this.activeContext;
      } catch {
        this.activeContext = null;
        this.cdpBrowser = null;
      }
    }

    if (this.ensurePromise) {
      return this.ensurePromise;
    }

    this.ensurePromise = (async (): Promise<CdpContext> => {
      if (this.flowState !== 'connected') {
        this.flowState = 'launching';
      }
      if (!this.currentStep) {
        this.currentStep = 'Launching Chrome CDP (:9222)...';
      }

      const profileDir = this.getProfileDir();
      let reachable = await this.probeCdpVersion(600);
      if (!reachable) {
        fs.mkdirSync(profileDir, { recursive: true });
        for (const lockName of ['SingletonLock', 'SingletonCookie', 'SingletonSocket']) {
          const lockPath = path.join(profileDir, lockName);
          try {
            if (fs.existsSync(lockPath)) {
              fs.rmSync(lockPath, { recursive: true, force: true });
            }
          } catch { }
        }

        this.spawnChromeProcess(profileDir);

        const cdpDeadline = Date.now() + this.getCdpWaitTimeoutMs();
        while (Date.now() < cdpDeadline) {
          await new Promise((r) => setTimeout(r, 400));
          reachable = await this.probeCdpVersion(600);
          if (reachable) break;
        }
        if (!reachable) {
          this.cdpReachable = false;
          this.cdpConnected = false;
          this.flowState = 'disconnected';
          throw new Error(
            'Chrome Debug Port 9222 did not respond within 15s. Verify Google Chrome can launch with --remote-debugging-port=9222.',
          );
        }
      }

      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { chromium } = require('playwright');
      let browser: CdpBrowser;
      try {
        browser = await chromium.connectOverCDP(FLOW_CDP_ENDPOINT, { timeout: 6000 });
      } catch (err: any) {
        this.cdpReachable = false;
        this.cdpConnected = false;
        this.flowState = 'disconnected';
        throw new Error(`Failed to attach Playwright over CDP (:9222): ${err?.message || err}`);
      }

      const contexts = typeof browser?.contexts === 'function' ? browser.contexts() : [];
      const ctx = contexts[0];
      if (!ctx) {
        this.cdpReachable = false;
        this.cdpConnected = false;
        this.flowState = 'disconnected';
        throw new Error('Connected Chrome CDP (:9222) returned no browser contexts.');
      }

      if (typeof browser.on === 'function') {
        browser.on('disconnected', () => {
          if (this.cdpBrowser === browser) {
            this.cdpBrowser = null;
            this.activeContext = null;
            this.flowPage = null;
            this.ownedPages.clear();
            this.cdpReachable = false;
            this.cdpConnected = false;
            this.flowState = 'disconnected';
          }
        });
      }

      this.cdpBrowser = browser;
      this.activeContext = ctx;
      this.cdpReachable = true;
      this.manuallyDisconnected = false;
      this.resetIdleTimer();
      return ctx;
    })().finally(() => {
      this.ensurePromise = null;
    });

    return this.ensurePromise;
  }

  private findExistingFlowPage(ctx: CdpContext, preferProjectOnly = false): CdpPage | null {
    const pages = (typeof ctx.pages === 'function' ? ctx.pages() : []).filter(
      (p) => p && !(typeof p.isClosed === 'function' && p.isClosed()),
    );
    const getUrl = (p: CdpPage): string => {
      try {
        return String(p.url() || '');
      } catch {
        return '';
      }
    };

    const projectTab = pages.find((p) => {
      const u = getUrl(p);
      return FLOW_TAB_URL_RE.test(u) && FLOW_PROJECT_URL_RE.test(u);
    });
    if (projectTab) return projectTab;
    if (preferProjectOnly) return null;

    if (this.flowPage && !(this.flowPage.isClosed?.()) && FLOW_TAB_URL_RE.test(getUrl(this.flowPage))) {
      return this.flowPage;
    }
    return pages.find((p) => FLOW_TAB_URL_RE.test(getUrl(p))) || null;
  }

  private async resolveFlowPage(
    ctx: CdpContext,
    options?: { flowProjectUrl?: string; reuseAnyFlowTab?: boolean },
  ): Promise<{ page: CdpPage; navigated: boolean }> {
    const pages = (typeof ctx.pages === 'function' ? ctx.pages() : []).filter(
      (p) => p && !(typeof p.isClosed === 'function' && p.isClosed()),
    );
    const getUrl = (p: CdpPage): string => {
      try {
        return String(p.url() || '');
      } catch {
        return '';
      }
    };

    const desiredProjectUrl = options?.flowProjectUrl?.trim();
    if (desiredProjectUrl) {
      const exactTab = pages.find((p) => {
        const u = getUrl(p);
        return u === desiredProjectUrl || u.startsWith(desiredProjectUrl);
      });
      if (exactTab) {
        this.flowPage = exactTab;
        return { page: exactTab, navigated: false };
      }
    }

    // Reuse an already-open Flow project tab (/project/...) directly without navigating away
    const existingProjectTab = this.findExistingFlowPage(ctx, true);
    if (existingProjectTab) {
      if (desiredProjectUrl && !getUrl(existingProjectTab).includes(desiredProjectUrl)) {
        await existingProjectTab.goto(desiredProjectUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await existingProjectTab.waitForTimeout(1200);
        this.flowPage = existingProjectTab;
        return { page: existingProjectTab, navigated: true };
      }
      this.flowPage = existingProjectTab;
      return { page: existingProjectTab, navigated: false };
    }

    // Reuse an autopilot-created Flow tab or, if Peek requested any Flow tab, bring it up directly
    const reusableTab = options?.reuseAnyFlowTab
      ? this.findExistingFlowPage(ctx, false)
      : Array.from(this.ownedPages).find(
        (p) => !(typeof p.isClosed === 'function' && p.isClosed()) && FLOW_TAB_URL_RE.test(getUrl(p)),
      ) || null;
    if (reusableTab) {
      if (desiredProjectUrl && !getUrl(reusableTab).includes(desiredProjectUrl)) {
        await reusableTab.goto(desiredProjectUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await reusableTab.waitForTimeout(1200);
        this.flowPage = reusableTab;
        return { page: reusableTab, navigated: true };
      }
      this.flowPage = reusableTab;
      return { page: reusableTab, navigated: false };
    }

    // If Chrome just launched with a single blank startup tab, wait briefly for startup URL commit
    if (pages.length === 1 && !desiredProjectUrl) {
      const firstUrl = getUrl(pages[0]);
      if (!firstUrl || firstUrl === 'about:blank') {
        await new Promise((r) => setTimeout(r, 500));
        const committedUrl = getUrl(pages[0]);
        if (FLOW_TAB_URL_RE.test(committedUrl)) {
          this.flowPage = pages[0];
          return { page: pages[0], navigated: false };
        }
        await pages[0].goto(FLOW_ENTRY_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await pages[0].waitForTimeout(1200);
        this.flowPage = pages[0];
        return { page: pages[0], navigated: true };
      }
    }

    // Open a new tab inside the authenticated CDP context and navigate to Flow
    const newPage = await ctx.newPage();
    this.ownedPages.add(newPage);
    const targetUrl = desiredProjectUrl || FLOW_ENTRY_URL;
    await newPage.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await newPage.waitForTimeout(1200);
    this.flowPage = newPage;
    return { page: newPage, navigated: true };
  }

  private async focusFlowTab(page: CdpPage) {
    await page.bringToFront().catch(() => { });
    if (this.activeContext && typeof this.activeContext.newCDPSession === 'function') {
      const cdp = await this.activeContext.newCDPSession(page).catch(() => null);
      if (cdp) {
        try {
          const targetRes = await cdp.send('Target.getTargetInfo').catch(() => null);
          const targetId = (targetRes?.targetInfo as { targetId?: string } | undefined)?.targetId;
          const win = await cdp
            .send('Browser.getWindowForTarget', targetId ? { targetId } : {})
            .catch(() => null);
          const windowId = typeof win?.windowId === 'number' ? win.windowId : null;
          const windowState = (win?.bounds as { windowState?: string } | undefined)?.windowState;
          if (windowId !== null && windowState === 'minimized') {
            await cdp
              .send('Browser.setWindowBounds', {
                windowId,
                bounds: { windowState: 'normal' },
              })
              .catch(() => { });
          }
          await page.bringToFront().catch(() => { });
        } finally {
          await cdp.detach?.().catch(() => { });
        }
      }
    }
    this.visible = true;
    if (typeof page.evaluate === 'function') {
      await Promise.resolve(page.evaluate(() => window.focus())).catch(() => { });
    }
  }

  private async isSignInRequired(page: CdpPage): Promise<boolean> {
    const currentUrl = String(page.url() || '');
    if (currentUrl.includes('accounts.google.com')) return true;
    return page
      .locator('button:has-text("Sign in"), a:has-text("Sign in"), button:has-text("تسجيل الدخول"), a:has-text("تسجيل الدخول")')
      .first()
      .isVisible()
      .catch(() => false);
  }

  private async waitForGoogleSignIn(ctx: CdpContext, page: CdpPage): Promise<boolean> {
    this.abortSignInWait = false;
    const deadline = Date.now() + 120000;
    let broughtToFront = false;

    while (Date.now() < deadline) {
      if (this.abortSignInWait) return false;
      const currentUrl = String(page.url() || '');
      const signInNeeded = await this.isSignInRequired(page);

      if (!signInNeeded) {
        const cookies = await ctx.cookies('https://labs.google').catch(() => []);
        const googleCookies = await ctx.cookies('https://accounts.google.com').catch(() => []);
        const allCookies = [...cookies, ...googleCookies];
        const hasAuthCookie = allCookies.some((c) =>
          ['SID', 'HSID', '__Secure-1PSID', '__Secure-3PSID'].includes(c.name),
        );
        const composerVisible = await page
          .locator(FLOW_COMPOSER_SELECTOR)
          .first()
          .isVisible()
          .catch(() => false);
        const newProjVisible = await page
          .locator(
            'button:has-text("New project"), button:has-text("مشروع جديد"), button:has-text("Create with Flow"), button:has-text("ابدأ"), a[href*="/flow/project"]',
          )
          .first()
          .isVisible()
          .catch(() => false);

        if (composerVisible || (FLOW_TAB_URL_RE.test(currentUrl) && (hasAuthCookie || newProjVisible))) {
          return true;
        }
      }

      this.flowState = 'awaiting_login';
      this.cdpConnected = false;
      this.visible = true;
      this.currentStep = 'Waiting for Google Sign-In in Chrome...';
      if (!broughtToFront || signInNeeded) {
        await this.focusFlowTab(page);
        broughtToFront = true;
      }
      for (let step = 0; step < 8 && !this.abortSignInWait; step++) {
        await new Promise((r) => setTimeout(r, 250));
      }
    }

    return false;
  }

  async setPeek(visible: boolean) {
    this.peekMode = visible;
    this.visible = visible;
    if (!visible) {
      return this.getStatus();
    }

    this.manuallyDisconnected = false;
    if (this.busy && (this.activeContext || this.ensurePromise)) {
      try {
        const ctx = this.activeContext || (await this.ensureWarmContext(true));
        const page = this.findExistingFlowPage(ctx, false) || this.flowPage;
        if (page) {
          await this.focusFlowTab(page);
        }
      } catch (err: any) {
        this.lastError = stripAnsi(err?.message || String(err));
      }
      return this.getStatus();
    }

    return this.mutex.runExclusive(async () => {
      try {
        const ctx = await this.ensureWarmContext(true);
        const { page } = await this.resolveFlowPage(ctx, { reuseAnyFlowTab: true });
        await this.focusFlowTab(page);
        this.visible = true;
        if (this.flowState === 'launching') {
          const signInNeeded = await this.isSignInRequired(page);
          this.flowState = signInNeeded ? 'awaiting_login' : 'connected';
          this.cdpConnected = !signInNeeded;
          this.currentStep = signInNeeded ? 'Waiting for Google Sign-In in Chrome...' : null;
        }
        return this.getStatus();
      } catch (err: any) {
        this.visible = false;
        this.lastError = stripAnsi(err?.message || String(err));
        this.logger.warn(`Flow Peek failed: ${this.lastError}`);
        return this.getStatus();
      }
    });
  }

  async connect() {
    if (this.busy && (this.flowState === 'awaiting_login' || this.flowState === 'launching')) {
      const page = this.activeContext ? this.findExistingFlowPage(this.activeContext, false) || this.flowPage : null;
      if (page) await this.focusFlowTab(page);
      return this.getStatus();
    }
    return this.mutex.runExclusive(async () => {
      this.busy = true;
      this.abortSignInWait = false;
      this.lastError = null;
      this.manuallyDisconnected = false;
      this.flowState = 'launching';
      this.currentStep = 'Launching Chrome CDP (:9222)...';
      try {
        const ctx = await this.ensureWarmContext(true);
        const { page } = await this.resolveFlowPage(ctx, { reuseAnyFlowTab: true });
        await this.focusFlowTab(page);

        const authenticated = await this.waitForGoogleSignIn(ctx, page);

        if (authenticated) {
          this.lastVerifiedAt = new Date().toISOString();
          this.cdpConnected = true;
          this.cdpReachable = true;
          this.flowState = 'connected';
          fs.mkdirSync(this.sessionDir, { recursive: true });
          fs.writeFileSync(
            this.getMetaFilePath(),
            JSON.stringify({ lastVerifiedAt: this.lastVerifiedAt, cdpEndpoint: FLOW_CDP_ENDPOINT }),
            'utf8',
          );
        } else {
          this.cdpConnected = false;
          this.flowState = 'disconnected';
          this.lastError = 'Timed out waiting for Google Sign-In in Chrome (:9222).';
        }
        return this.getStatus();
      } catch (err: any) {
        this.cdpConnected = false;
        this.flowState = 'disconnected';
        this.lastError = stripAnsi(err?.message || String(err));
        this.logger.warn(`Flow Autopilot connect failed: ${this.lastError}`);
        return this.getStatus();
      } finally {
        this.currentStep = null;
        this.busy = false;
      }
    });
  }

  async disconnect() {
    this.abortSignInWait = true;
    return this.mutex.runExclusive(async () => {
      this.busy = true;
      try {
        await this.closeActiveContext();
        this.manuallyDisconnected = true;
        this.cdpConnected = false;
        this.cdpReachable = false;
        this.flowState = 'disconnected';
        this.peekMode = false;
        if (fs.existsSync(this.sessionDir)) {
          fs.rmSync(this.sessionDir, { recursive: true, force: true });
        }
        this.lastVerifiedAt = undefined;
        this.lastError = null;
        this.currentStep = null;
        return this.getStatus();
      } finally {
        this.busy = false;
      }
    });
  }

  protected getCaptureSettleMs(takeIndex = 0): number {
    return process.env.JEST_WORKER_ID ? 120 : takeIndex === 0 ? 2400 : 1500;
  }

  protected getMinSharpnessScore(): number {
    return 2.0;
  }

  protected getPeriodicScreenshotIntervalMs(): number {
    return process.env.JEST_WORKER_ID ? 100 : 10000;
  }

  protected getPostSubmitScreenshotDelayMs(): number {
    return process.env.JEST_WORKER_ID ? 50 : 5000;
  }

  protected getFlightRecorderRootDir(): string {
    return resolveFlightRecorderRootDir();
  }

  protected getAttachmentReadyTimeoutMs(): number {
    return process.env.JEST_WORKER_ID ? 120 : 5000;
  }

  protected getPostSubmitNetworkDelayMs(): number {
    return process.env.JEST_WORKER_ID ? 0 : 800;
  }

  /**
   * Measures luminance edge gradient on a 64x64 offscreen canvas using a data: URI
   * so cross-origin Flow image URLs never trigger canvas security tainting.
   */
  protected async measureImageSharpness(
    buffer: Buffer,
    mimeType: string,
    page: CdpPage | null = this.flowPage,
  ): Promise<number | null> {
    if (!buffer || buffer.length === 0 || !page || typeof page.evaluate !== 'function') {
      return null;
    }
    const safeMime = /^image\/(png|jpeg|jpg|webp)$/i.test(mimeType) ? mimeType : 'image/png';
    const dataUri = `data:${safeMime};base64,${buffer.toString('base64')}`;
    const result = await page
      .evaluate(async (uri?: string) => {
        if (!uri || typeof Image === 'undefined') return null;
        return await new Promise<number | null>((resolve) => {
          const img = new Image();
          img.onload = () => {
            try {
              const size = 64;
              const canvas = document.createElement('canvas');
              canvas.width = size;
              canvas.height = size;
              const ctx = canvas.getContext('2d');
              if (!ctx) return resolve(null);
              ctx.drawImage(img, 0, 0, size, size);
              const pixels = ctx.getImageData(0, 0, size, size).data;
              let gradSum = 0;
              let count = 0;
              const luma = (x: number, y: number) => {
                const idx = (y * size + x) * 4;
                return 0.299 * pixels[idx] + 0.587 * pixels[idx + 1] + 0.114 * pixels[idx + 2];
              };
              for (let y = 0; y < size; y++) {
                for (let x = 0; x < size; x++) {
                  const base = luma(x, y);
                  if (x + 1 < size) {
                    gradSum += Math.abs(base - luma(x + 1, y));
                    count++;
                  }
                  if (y + 1 < size) {
                    gradSum += Math.abs(base - luma(x, y + 1));
                    count++;
                  }
                }
              }
              resolve(count > 0 ? gradSum / count : null);
            } catch {
              resolve(null);
            }
          };
          img.onerror = () => resolve(null);
          img.src = uri;
        });
      }, dataUri)
      .catch(() => null);

    return typeof result === 'number' && Number.isFinite(result) ? result : null;
  }

  private getPageIsolationState(page: CdpPage): { urls: Set<string>; hashes: Set<string> } {
    let state = this.drainedStateByPage.get(page);
    if (!state) {
      state = { urls: new Set<string>(), hashes: new Set<string>() };
      this.drainedStateByPage.set(page, state);
    }
    return state;
  }

  private enqueueFlowExecution<T>(work: () => Promise<T>): Promise<T> {
    const run = this.flowExecutionQueue.then(work, work);
    this.flowExecutionQueue = run.catch(() => undefined);
    return run;
  }

  async generateImages(options: {
    prompt: string;
    count?: number;
    referenceImageUrl?: string;
    referenceImageUrls?: string[];
    flowProjectUrl?: string;
    aspectRatio?: string;
    exitCharacterStudio?: boolean;
  }): Promise<FlowGenerationOutput | null> {
    return this.enqueueFlowExecution(async () => {
      if (!this.isConnected() && !this.manuallyDisconnected && !process.env.JEST_WORKER_ID) {
        this.cdpReachable = await this.probeCdpVersion(600);
      }
    if (!this.isConnected() && !this.manuallyDisconnected) {
      // Attempt single-flight connect on demand unless user explicitly disconnected
      try {
        await this.ensureWarmContext(this.peekMode || this.visible);
      } catch (err: any) {
        this.lastError = stripAnsi(err?.message || String(err));
        return null;
      }
    }
    if (this.manuallyDisconnected) {
      this.lastError = 'Flow session is disconnected. Click Connect Flow to attach.';
      return null;
    }

    const desiredCount = Math.max(1, Math.min(4, options.count ?? 1));
    const refs = [
      ...(Array.isArray(options.referenceImageUrls) ? options.referenceImageUrls : []),
      ...(options.referenceImageUrl ? [options.referenceImageUrl] : []),
    ].filter((u, idx, arr) => Boolean(u?.trim()) && arr.indexOf(u) === idx);
    const requestedProjectUrl =
      options.exitCharacterStudio && options.flowProjectUrl
        ? normalizeParentProjectUrl(options.flowProjectUrl)
        : options.flowProjectUrl;

    return this.mutex.runExclusive(async () => {
      const generateStartedAt = Date.now();
      const traceId = getActiveDevTraceId() || `tr-flow-${generateStartedAt.toString(36)}`;
      this.busy = true;
      this.lastError = null;
      this.currentStep = 'Connecting to Chrome CDP (:9222) Flow workspace...';
      const tempFiles: string[] = [];
      const uploadedImages: FlowGeneratedImage[] = [];
      const seenHashes = new Set<string>();
      const preExistingUrls = new Set<string>();
      let screenshotSeq = 0;
      let screenshotsCaptured = 0;
      let screenshotChain: Promise<void> = Promise.resolve();
      let activeFlowPage: CdpPage | null = null;
      let resolvedTraceDir: string | null = null;

      const captureFlightScreenshot = (milestone: string, takeIdx = 0): Promise<void> => {
        const targetPage = activeFlowPage;
        if (!targetPage || typeof targetPage.screenshot !== 'function') {
          return Promise.resolve();
        }
        const task = screenshotChain.then(async () => {
          try {
            if (targetPage.isClosed?.()) return;
            const buf = await targetPage.screenshot?.({ type: 'jpeg', quality: 75, timeout: 5000 });
            if (!buf || buf.length === 0) return;
            const info = ensureTraceFlightDir(this.getFlightRecorderRootDir(), traceId);
            resolvedTraceDir = info.traceDir;
            screenshotSeq += 1;
            screenshotsCaptured += 1;
            const now = new Date();
            const elapsedMs = Date.now() - generateStartedAt;
            const safeMilestone = milestone.replace(/[^a-zA-Z0-9_-]/g, '_');
            const fileName = `${String(screenshotSeq).padStart(3, '0')}_${formatFlightTimestampPart(now)}_${safeMilestone}.jpg`;
            const filePath = path.join(info.traceDir, fileName);
            const relativePath = `${info.relativeDir}${fileName}`;
            fs.writeFileSync(filePath, buf);
            devTelemetryBus.emit({
              source: 'FLOW_BRIDGE',
              severity: milestone === 'TIMEOUT' ? 'warn' : 'info',
              category: 'FLOW_SCREENSHOT',
              title: `[FlowScreenshot] ${milestone} (+${elapsedMs}ms) -> ${fileName}`,
              traceId,
              durationMs: elapsedMs,
              context: FlowAutopilotService.name,
              payload: {
                seq: screenshotSeq,
                milestone,
                takeIndex: takeIdx + 1,
                elapsedMs,
                fileName,
                filePath,
                relativePath,
                traceDir: info.traceDir,
                pageUrl: String(targetPage.url() || ''),
              },
            });
          } catch {
            // Screenshot failures must never abort Flow image generation
          }
        });
        screenshotChain = task.catch(() => { });
        return task;
      };

      try {
        const ctx = await this.ensureWarmContext(this.peekMode || this.visible);
        const { page, navigated } = await this.resolveFlowPage(ctx, {
          flowProjectUrl: requestedProjectUrl,
        });
        activeFlowPage = page;
        await this.focusFlowTab(page);
        const pageState = this.getPageIsolationState(page);
        for (const u of pageState.urls) preExistingUrls.add(u);
        for (const h of pageState.hashes) seenHashes.add(h);

        if (navigated) {
          await page.waitForTimeout(800);
        }
        await this.dismissBlockingOverlays(page);
        await captureFlightScreenshot('SESSION_START', 0);

        // Wait seamlessly if Google Sign-In is required in Chrome
        if (await this.isSignInRequired(page)) {
          const signedIn = await this.waitForGoogleSignIn(ctx, page);
          if (!signedIn) {
            this.flowState = 'disconnected';
            throw new Error('Timed out waiting for Google Sign-In in Chrome (:9222).');
          }
          this.flowState = 'connected';
          this.cdpConnected = true;
        } else {
          this.flowState = 'connected';
          this.cdpConnected = true;
        }

        // Stage 2 turnaround must exit Character Studio (/character/...) back to parent workspace
        let landedUrl = String(page.url() || '');
        if (options.exitCharacterStudio && FLOW_CHARACTER_STUDIO_RE.test(landedUrl)) {
          const parentWorkspaceUrl = normalizeParentProjectUrl(landedUrl);
          this.currentStep = 'Exiting Character Studio to parent Flow project workspace...';
          await page.goto(parentWorkspaceUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
          await page.waitForTimeout(1200);
          await this.dismissBlockingOverlays(page);
          await this.focusFlowTab(page);
          landedUrl = String(page.url() || '');
        }

        // Bilingual EN + AR New Project / Create with Flow trigger only if landing outside a project tab
        if (!requestedProjectUrl && !FLOW_PROJECT_URL_RE.test(landedUrl)) {
          await this.dismissBlockingOverlays(page);
          const newProjBtn = page
            .locator(
              'button:has-text("New project"), button:has-text("مشروع جديد"), button:has-text("Create with Flow"), button:has-text("ابدأ"), [aria-label*="New"], [aria-label*="مشروع"], a[href*="/flow/project"], a[href*="/project"], button:has-text("Flow"), button:has-text("مشروع"), button:has-text("Create"), button:has-text("إنشاء")',
            )
            .first();
          if ((await newProjBtn.count()) > 0 && (await newProjBtn.isVisible().catch(() => false))) {
            await newProjBtn.click({ timeout: 5000 }).catch(() => { });
            await page.waitForTimeout(1800);
          }
        }

        // Focus composer first so Flow renders its bottom mode toolbar before switching to Images
        await this.dismissBlockingOverlays(page);
        const initialComposer = await this.findVisibleComposer(page, 25000);
        await initialComposer.scrollIntoViewIfNeeded().catch(() => { });
        await initialComposer.click().catch(() => { });
        await page.waitForTimeout(250);

        this.currentStep = 'Enforcing Google Flow Image mode (Nano Banana 2.1)...';
        await this.ensureImageModeAndModel(page, options.aspectRatio);
        await this.clearStaleComposerAttachments(page);

        if (refs.length > 0) {
          this.currentStep = `Attaching ${refs.length} reference image(s) in Flow...`;
          await this.dismissBlockingOverlays(page);
          for (const refUrl of refs) {
            const tmp = await this.downloadReferenceToTempFile(refUrl);
            if (tmp) {
              tempFiles.push(tmp);
              try {
                const refHash = sha256Hex(fs.readFileSync(tmp));
                seenHashes.add(refHash);
                pageState.hashes.add(refHash);
              } catch { }
            }
          }
          if (tempFiles.length > 0) {
            await this.attachReferenceFiles(page, tempFiles);
            await this.recordComposerAttachmentUrls(page, preExistingUrls, pageState);
          }
        }

        const fullPrompt = `${options.prompt}${options.aspectRatio ? `, ${options.aspectRatio} framing` : ''}`;

        // Sequential take-by-take generation loop (up to 45000ms per individual take)
        for (let takeIdx = 0; takeIdx < desiredCount && uploadedImages.length < desiredCount; takeIdx++) {
          this.currentStep =
            desiredCount > 1
              ? `Generating Flow Take ${takeIdx + 1}/${desiredCount} (Nano Banana 2.1)...`
              : 'Submitting prompt to Nano Banana 2.1...';

          try {
            const takeAssets = await this.executeSingleTakeCapture(
              ctx,
              page,
              fullPrompt,
              desiredCount - uploadedImages.length,
              preExistingUrls,
              seenHashes,
              pageState,
              takeIdx,
              takeIdx === 0 ? generateStartedAt : Date.now(),
              (milestone) => captureFlightScreenshot(milestone, takeIdx),
            );
            for (const capturedAsset of takeAssets) {
              let asset = capturedAsset;
              const upgraded = await this.tryCaptureFullResDownload(page, capturedAsset.sourceUrl);
              if (upgraded) {
                const currentArea = (capturedAsset.width ?? 0) * (capturedAsset.height ?? 0);
                const upgradedArea = (upgraded.width ?? 0) * (upgraded.height ?? 0);
                if (upgradedArea > currentArea) {
                  this.logger.log(
                    `[FlowDownload:UPGRADE] dims=${capturedAsset.width || '?'}x${capturedAsset.height || '?'} (${capturedAsset.buf.length}B) -> ${upgraded.width || '?'}x${upgraded.height || '?'} (${upgraded.buf.length}B)`,
                  );
                  asset = upgraded;
                }
              }
              seenHashes.add(asset.hash);
              pageState.hashes.add(asset.hash);
              const s3Key = `generated/flow-autopilot/${Date.now()}-${randomUUID().slice(0, 8)}.${asset.ext}`;
              const uploaded = await this.storage.uploadBuffer(s3Key, asset.buf, asset.mime);
              uploadedImages.push({ imageUrl: uploaded.publicUrl, s3Key: uploaded.s3Key });
              if (uploadedImages.length >= desiredCount) break;
            }
          } catch (takeErr: any) {
            const msg = stripAnsi(takeErr?.message || String(takeErr));
            this.lastError = msg;
            this.logger.warn(
              `Flow Autopilot Take ${takeIdx + 1}/${desiredCount} ended: ${msg}`,
            );
            // Preserve partial-success renders if >= 1 Flow image was already captured
            break;
          }
        }

        if (uploadedImages.length === 0) {
          if (!this.lastError) {
            this.lastError = 'Flow Autopilot timed out before capturing full-resolution output.';
          }
          return null;
        }

        const currentUrl = String(page.url() || '');
        const flowProjectUrl =
          currentUrl && FLOW_TAB_URL_RE.test(currentUrl) && FLOW_PROJECT_URL_RE.test(currentUrl)
            ? currentUrl
            : options.flowProjectUrl;

        this.resetIdleTimer();
        return { images: uploadedImages, flowProjectUrl };
      } catch (err: any) {
        this.lastError = stripAnsi(err?.message || String(err));
        this.logger.warn(`Flow Autopilot generation fallback triggered: ${this.lastError}`);
        return null;
      } finally {
        await screenshotChain.catch(() => { });
        if (screenshotsCaptured > 0 || (resolvedTraceDir && !process.env.JEST_WORKER_ID) || (!process.env.JEST_WORKER_ID && process.env.NODE_ENV !== 'test')) {
          try {
            writeFlightReportFiles(traceId, devTelemetryBus.getEvents(), this.getFlightRecorderRootDir());
          } catch { }
        }
        for (const tmp of tempFiles) {
          try {
            if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
          } catch { }
        }
        this.currentStep = null;
        this.busy = false;
      }
    });
    });
  }

  private async clearStaleComposerAttachments(page: CdpPage): Promise<void> {
    const removeSelectors = [
      '[class*="composer" i] button[aria-label*="Remove" i]',
      '[class*="composer" i] button[aria-label*="Delete" i]',
      '[class*="prompt" i] button[aria-label*="Remove" i]',
      '[class*="prompt" i] button[aria-label*="Delete" i]',
      '[class*="chip" i] button[aria-label*="Remove" i]',
      '[class*="chip" i] button[aria-label*="Delete" i]',
      '[class*="attachment" i] button[aria-label*="Remove" i]',
      '[class*="attachment" i] button[aria-label*="Delete" i]',
      '[class*="reference" i] button[aria-label*="Remove" i]',
      '[class*="reference" i] button[aria-label*="Delete" i]',
      'form button[aria-label*="Remove" i]',
      'form button[aria-label*="Delete" i]',
    ];
    for (const scope of this.getPageScopes(page)) {
      for (const selector of removeSelectors) {
        for (let pass = 0; pass < 6; pass++) {
          const btn = scope.locator(selector).first();
          const count = await btn.count().catch(() => 0);
          if (count === 0) break;
          const isVisible = await btn.isVisible().catch(() => false);
          if (!isVisible) break;
          const safeToClick = await btn
            .evaluate((el: Element) => !el.closest('header, nav, [role="navigation"], [class*="gallery" i]'))
            .catch(() => true);
          if (!safeToClick) break;
          await this.dismissBlockingOverlays(page);
          await btn.click({ timeout: 2500 }).catch(() => { });
          await page.waitForTimeout(200);
        }
      }
    }
  }

  private async pasteReferenceFilesIntoComposer(page: CdpPage, tempFiles: string[]): Promise<boolean> {
    if (tempFiles.length === 0 || typeof page.evaluate !== 'function') return false;
    const composer = await this.findVisibleComposer(page, 10000).catch(() => null);
    if (!composer) return false;
    await composer.scrollIntoViewIfNeeded().catch(() => { });
    await composer.click().catch(() => { });

    let pastedAny = false;
    for (const filePath of tempFiles) {
      try {
        const buf = fs.readFileSync(filePath);
        if (!buf || buf.length === 0) continue;
        const magic = hasValidImageMagicBytes(buf);
        const mime = magic.valid ? magic.mime : 'image/png';
        const b64 = buf.toString('base64');

        const wroteNativeClipboard = await page
          .evaluate(
            async (payload?: { b64: string; mime: string }) => {
              if (!payload?.b64) return false;
              const bin = atob(payload.b64);
              const bytes = new Uint8Array(bin.length);
              for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
              let blob = new Blob([bytes], { type: payload.mime || 'image/png' });
              if ((payload.mime || 'image/png') !== 'image/png' && typeof createImageBitmap === 'function') {
                try {
                  const bmp = await createImageBitmap(blob);
                  const canvas = document.createElement('canvas');
                  canvas.width = bmp.width;
                  canvas.height = bmp.height;
                  canvas.getContext('2d')?.drawImage(bmp, 0, 0);
                  blob = await new Promise<Blob>((resolve) =>
                    canvas.toBlob((out) => resolve(out || blob), 'image/png'),
                  );
                } catch { }
              }
              if (
                typeof navigator !== 'undefined' &&
                navigator.clipboard &&
                typeof navigator.clipboard.write === 'function' &&
                typeof ClipboardItem !== 'undefined'
              ) {
                try {
                  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
                  return true;
                } catch { }
              }
              return false;
            },
            { b64, mime },
          )
          .catch(() => false);

        if (wroteNativeClipboard) {
          await page.keyboard.press('ControlOrMeta+v').catch(() => { });
          await page.waitForTimeout(1500);
          pastedAny = true;
          continue;
        }

        // Dispatch synthetic ClipboardEvent paste when native clipboard permissions are unavailable
        const dispatchedSynthetic = await page
          .evaluate(
            async (payload?: { b64: string; mime: string }) => {
              if (!payload?.b64) return false;
              try {
                const bin = atob(payload.b64);
                const bytes = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
                const mimeType = payload.mime || 'image/png';
                const file = new File([bytes], `reference.${mimeType.includes('jpeg') ? 'jpg' : 'png'}`, {
                  type: mimeType,
                });
                const dt = new DataTransfer();
                dt.items.add(file);
                const pasteEvent = new ClipboardEvent('paste', {
                  clipboardData: dt,
                  bubbles: true,
                  cancelable: true,
                });
                const target = document.activeElement || document.body;
                target?.dispatchEvent(pasteEvent);
                return true;
              } catch {
                return false;
              }
            },
            { b64, mime },
          )
          .catch(() => false);

        if (dispatchedSynthetic) {
          await page.waitForTimeout(1500);
          pastedAny = true;
        }
      } catch { }
    }
    return pastedAny;
  }

  private async inspectComposerAttachmentState(
    page: CdpPage,
  ): Promise<{ attachmentCount: number; hasSpinner: boolean } | null> {
    const scopes = this.getPageScopes(page);
    let totalCount = 0;
    let anySpinner = false;
    let validObservation = false;

    for (const scope of scopes) {
      const state = await scope
        .evaluate(() => {
          const roots = Array.from(
            document.querySelectorAll(
              'form, [class*="composer" i], [class*="prompt" i], [class*="input-area" i], [class*="attachment" i], [class*="reference" i], [class*="chip" i]',
            ),
          ).filter((r) => !r.closest('header, nav, [role="navigation"], [class*="gallery" i]'));

          const imgs = new Set<Element>();
          const removeBtns = new Set<Element>();
          let hasSpinner = false;

          for (const root of roots) {
            for (const img of Array.from(root.querySelectorAll('img'))) {
              const el = img as HTMLImageElement;
              if (el.complete && el.naturalWidth > 0 && (el.currentSrc || el.src)) {
                imgs.add(el);
              }
            }
            for (const item of Array.from(
              root.querySelectorAll('[role="listitem"], [class*="chip" i], [class*="attachment" i]'),
            )) {
              if (item.querySelector('img')) imgs.add(item);
            }
            for (const btn of Array.from(
              root.querySelectorAll('button[aria-label*="Remove" i], button[aria-label*="Delete" i]'),
            )) {
              removeBtns.add(btn);
            }
            for (const spin of Array.from(
              root.querySelectorAll(
                '[role="progressbar"], mat-spinner, mat-progress-bar, mat-progress-spinner, [class*="spinner" i], [class*="loading" i], [class*="uploading" i], [aria-busy="true"]',
              ),
            )) {
              const rect = spin.getBoundingClientRect();
              const style = window.getComputedStyle(spin);
              if (
                rect.width > 0 &&
                rect.height > 0 &&
                style.display !== 'none' &&
                style.visibility !== 'hidden'
              ) {
                hasSpinner = true;
              }
            }
          }

          return {
            attachmentCount: Math.max(imgs.size, removeBtns.size),
            hasSpinner,
          };
        })
        .catch(() => null);

      if (
        state &&
        typeof state === 'object' &&
        !Array.isArray(state) &&
        typeof (state as { attachmentCount?: unknown }).attachmentCount === 'number'
      ) {
        validObservation = true;
        const typed = state as { attachmentCount: number; hasSpinner?: boolean };
        totalCount += typed.attachmentCount;
        if (typed.hasSpinner) anySpinner = true;
      }
    }

    return validObservation ? { attachmentCount: totalCount, hasSpinner: anySpinner } : null;
  }

  private async waitForReferenceAttachmentReady(page: CdpPage, baselineCount: number): Promise<void> {
    const timeoutMs = this.getAttachmentReadyTimeoutMs();
    const pollMs = process.env.JEST_WORKER_ID ? 30 : 300;
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      const state = await this.inspectComposerAttachmentState(page);
      if (state && state.attachmentCount > baselineCount && !state.hasSpinner) {
        await page.waitForTimeout(process.env.JEST_WORKER_ID ? 20 : 250);
        return;
      }
      await new Promise((r) => setTimeout(r, pollMs));
    }

    if (!process.env.JEST_WORKER_ID) {
      this.logger.warn(
        `Reference attachment chip did not settle within ${timeoutMs}ms; submitting with current composer state.`,
      );
    }
  }

  /**
   * Snapshots any img/background-image URLs currently inside Flow's composer or attachment
   * containers into preExistingUrls so the attached Hero thumbnail is never captured as output.
   */
  private async recordComposerAttachmentUrls(
    page: CdpPage,
    preExistingUrls: Set<string>,
    pageState: { urls: Set<string>; hashes: Set<string> },
  ): Promise<void> {
    for (const scope of this.getPageScopes(page)) {
      const res = await scope
        .evaluate(() => {
          const rootSet = new Set<Element>();
          const explicitRoots = Array.from(
            document.querySelectorAll(
              'form, [class*="composer" i], [class*="prompt" i], [class*="input-area" i], [class*="attachment" i], [class*="reference" i], [class*="chip" i], [data-testid*="attachment" i], [data-testid*="composer" i]',
            ),
          ).filter((r) => !r.closest('header, nav, [role="navigation"], [class*="gallery" i]'));
          for (const r of explicitRoots) rootSet.add(r);

          const inputs = Array.from(
            document.querySelectorAll(
              'textarea, [contenteditable="true"], [role="textbox"], [aria-label*="What do you want to" i], [placeholder*="What do you want to" i]',
            ),
          ).filter((el) => !el.closest('header, nav, [role="navigation"], [class*="gallery" i]'));
          for (const inputEl of inputs) {
            let cur: Element | null = inputEl.parentElement;
            for (let depth = 0; depth < 4 && cur; depth++, cur = cur.parentElement) {
              const tag = cur.tagName.toUpperCase();
              if (tag === 'BODY' || tag === 'HTML' || tag === 'MAIN' || tag === 'HEADER' || tag === 'NAV') break;
              if (cur.closest('header, nav, [role="navigation"], [class*="gallery" i]')) break;
              const cls = typeof cur.className === 'string' ? cur.className : '';
              if (/gallery|result|history|feed|grid-outputs/i.test(cls)) break;
              rootSet.add(cur);
            }
          }

          const urls = new Set<string>();
          for (const root of Array.from(rootSet)) {
            for (const img of Array.from(root.querySelectorAll('img'))) {
              const el = img as HTMLImageElement;
              const src = el.currentSrc || el.src || el.getAttribute('src') || '';
              if (src && !src.startsWith('data:image/svg') && !/\.svg(\?|$)/i.test(src)) {
                urls.add(src);
              }
            }
            for (const item of Array.from(
              root.querySelectorAll('[role="listitem"], [class*="chip" i], [class*="attachment" i], [data-testid*="attachment" i], [class*="reference" i]'),
            )) {
              const bg = window.getComputedStyle(item).backgroundImage || '';
              const m = bg.match(/url\(["']?([^"')]+)["']?\)/i);
              if (m && m[1] && !m[1].startsWith('data:image/svg')) urls.add(m[1]);
            }
          }
          return { composerAttachmentUrls: Array.from(urls) };
        })
        .catch(() => null);

      if (
        res &&
        typeof res === 'object' &&
        !Array.isArray(res) &&
        Array.isArray((res as { composerAttachmentUrls?: unknown }).composerAttachmentUrls)
      ) {
        for (const u of (res as { composerAttachmentUrls: unknown[] }).composerAttachmentUrls) {
          if (typeof u === 'string' && u) {
            preExistingUrls.add(u);
            pageState.urls.add(u);
          }
        }
      }
    }
  }

  private async attachReferenceFiles(page: CdpPage, tempFiles: string[]) {
    await this.clearStaleComposerAttachments(page);
    const baselineState = await this.inspectComposerAttachmentState(page);
    const baselineCount = baselineState?.attachmentCount ?? 0;

    let fileInputCount = await page.locator('input[type="file"]').count().catch(() => 0);
    if (fileInputCount === 0) {
      const addMediaBtn = page
        .locator(
          'button:has-text("Add"), button:has-text("إضافة"), button[aria-label*="Add"], button[aria-label*="Attach" i], button[aria-label*="Upload" i], button:has-text("+")',
        )
        .first();
      if ((await addMediaBtn.count().catch(() => 0)) > 0) {
        await this.dismissBlockingOverlays(page);
        await addMediaBtn.click({ timeout: 5000 }).catch(() => { });
        await page.waitForTimeout(600);
        fileInputCount = await page.locator('input[type="file"]').count().catch(() => 0);
      }
    }

    if (fileInputCount > 0) {
      try {
        const targetInput = page.locator('input[type="file"]').last();
        await targetInput.setInputFiles(tempFiles.length === 1 ? tempFiles[0] : tempFiles);
        await this.waitForReferenceAttachmentReady(page, baselineCount);
        return;
      } catch { }
    }

    for (const frame of page.frames()) {
      const fCount = await frame.locator('input[type="file"]').count().catch(() => 0);
      if (fCount > 0) {
        try {
          await frame
            .locator('input[type="file"]')
            .last()
            .setInputFiles(tempFiles.length === 1 ? tempFiles[0] : tempFiles);
          await this.waitForReferenceAttachmentReady(page, baselineCount);
          return;
        } catch { }
      }
    }

    const pasted = await this.pasteReferenceFilesIntoComposer(page, tempFiles);
    if (pasted) {
      await this.waitForReferenceAttachmentReady(page, baselineCount);
    }
  }

  private async recordSnapshotUrlsAndHashes(
    ctx: CdpContext,
    page: CdpPage,
    snapshot: FlowWorkspaceSnapshot,
    preExistingUrls: Set<string>,
    seenHashes: Set<string>,
    pageState: { urls: Set<string>; hashes: Set<string> },
    options?: { skipNetworkUrls?: Set<string> },
  ): Promise<void> {
    for (const existingSrc of snapshot.imgSrcs) {
      preExistingUrls.add(existingSrc);
      pageState.urls.add(existingSrc);
    }
    for (const existingBg of snapshot.bgUrls) {
      preExistingUrls.add(existingBg);
      pageState.urls.add(existingBg);
    }
    for (const canvasSig of snapshot.canvasSigs) {
      preExistingUrls.add(canvasSig);
      pageState.urls.add(canvasSig);
    }

    for (const dataUrl of snapshot.canvasDataUrls) {
      const m = dataUrl.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
      if (!m || m[1].toLowerCase().includes('svg')) continue;
      const rawBuf = Buffer.from(m[2], 'base64');
      if (rawBuf.length > 0) {
        const h = sha256Hex(rawBuf);
        seenHashes.add(h);
        pageState.hashes.add(h);
      }
    }

    const existingUrls = new Set<string>([...snapshot.imgSrcs, ...snapshot.bgUrls]);
    for (const url of existingUrls) {
      if (!url || /\.svg(\?|$)/i.test(url) || /googleusercontent\.com\/(?:a\/|a-\/)|avatar|favicon/i.test(url)) {
        continue;
      }
      if (options?.skipNetworkUrls?.has(url)) continue;
      if (url.startsWith('data:image/')) {
        const m = url.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
        if (m && !m[1].toLowerCase().includes('svg')) {
          const rawBuf = Buffer.from(m[2], 'base64');
          if (rawBuf.length > 0) {
            const h = sha256Hex(rawBuf);
            seenHashes.add(h);
            pageState.hashes.add(h);
          }
        }
        continue;
      }
      const rawBuf = await this.fetchRawBufferFromContext(ctx, page, url);
      if (rawBuf && rawBuf.length > 0) {
        const h = sha256Hex(rawBuf);
        seenHashes.add(h);
        pageState.hashes.add(h);
      }
    }
  }

  private async drainRemainingBatchOutputs(
    ctx: CdpContext,
    page: CdpPage,
    priorUrls: Set<string>,
    preExistingUrls: Set<string>,
    seenHashes: Set<string>,
    pageState: { urls: Set<string>; hashes: Set<string> },
    interceptedNetworkAssets: Array<{ url: string; asset: ImageBufferAsset; receivedAt: number }>,
    networkBufferByUrl: Map<string, ImageBufferAsset>,
  ): Promise<void> {
    for (const netItem of interceptedNetworkAssets) {
      preExistingUrls.add(netItem.url);
      pageState.urls.add(netItem.url);
      seenHashes.add(netItem.asset.hash);
      pageState.hashes.add(netItem.asset.hash);
    }

    const candidates = await this.findCandidateRenderedOutputs(page).catch(() => []);
    for (const c of candidates) {
      preExistingUrls.add(c.key);
      pageState.urls.add(c.key);
      if (c.src) {
        preExistingUrls.add(c.src);
        pageState.urls.add(c.src);
        const buffered = networkBufferByUrl.get(c.src);
        if (buffered) {
          seenHashes.add(buffered.hash);
          pageState.hashes.add(buffered.hash);
        } else if (!priorUrls.has(c.src)) {
          const rawBuf = await this.fetchRawBufferFromContext(ctx, page, c.src);
          if (rawBuf && rawBuf.length > 0) {
            const h = sha256Hex(rawBuf);
            seenHashes.add(h);
            pageState.hashes.add(h);
          }
        }
      } else if (c.kind === 'dataUrl' && c.dataUrl && !priorUrls.has(c.key)) {
        const m = c.dataUrl.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
        if (m && !m[1].toLowerCase().includes('svg')) {
          const rawBuf = Buffer.from(m[2], 'base64');
          if (rawBuf.length > 0) {
            const h = sha256Hex(rawBuf);
            seenHashes.add(h);
            pageState.hashes.add(h);
          }
        }
      }
    }

    const postSnapshot = await this.collectWorkspaceSnapshot(page).catch(() => null);
    if (postSnapshot) {
      await this.recordSnapshotUrlsAndHashes(
        ctx,
        page,
        postSnapshot,
        preExistingUrls,
        seenHashes,
        pageState,
        { skipNetworkUrls: priorUrls },
      );
    }
  }

  private async executeSingleTakeCapture(
    ctx: CdpContext,
    page: CdpPage,
    fullPrompt: string,
    maxCollect: number,
    preExistingUrls: Set<string>,
    seenHashes: Set<string>,
    pageState: { urls: Set<string>; hashes: Set<string> },
    takeIndex = 0,
    setupStartedAt = Date.now(),
    screenshotHook?: (milestone: string) => Promise<void>,
  ): Promise<ImageBufferAsset[]> {
    const composer = await this.findVisibleComposer(page, 15000);
    await this.dismissBlockingOverlays(page);

    const preCanvasSigs = new Set<string>(preExistingUrls);
    const preSnapshot = await this.collectWorkspaceSnapshot(page);
    for (const canvasSig of preSnapshot.canvasSigs) preCanvasSigs.add(canvasSig);
    const urlsBeforePreSeed = new Set<string>(preExistingUrls);
    await this.recordSnapshotUrlsAndHashes(
      ctx,
      page,
      preSnapshot,
      preExistingUrls,
      seenHashes,
      pageState,
      { skipNetworkUrls: urlsBeforePreSeed },
    );

    const networkBufferByUrl = new Map<string, ImageBufferAsset>();
    const interceptedNetworkAssets: Array<{ url: string; asset: ImageBufferAsset; receivedAt: number }> = [];
    const sharpnessByHash = new Map<string, number | null>();
    const loggedCandidateEvents = new Set<string>();
    const minSharpnessScore = this.getMinSharpnessScore();
    let captureArmed = true;
    let submitClickAt = 0;
    let candidateEvaluatedScreenshotTaken = false;
    let periodicTimer: NodeJS.Timeout | null = null;
    let postSubmitTimer: NodeJS.Timeout | null = null;
    const postSubmitNetworkDelayMs = this.getPostSubmitNetworkDelayMs();

    const triggerCandidateEvaluatedScreenshot = () => {
      if (candidateEvaluatedScreenshotTaken || !screenshotHook) return;
      candidateEvaluatedScreenshotTaken = true;
      void screenshotHook('CANDIDATE_EVALUATED');
    };

    const logCandidateEvent = (info: {
      channel: 'NET' | 'DOM';
      urlOrKey: string;
      width?: number | null;
      height?: number | null;
      byteLength?: number | null;
      contentType?: string | null;
      sharpness?: number | null;
      reason: string;
      extra?: string;
    }) => {
      const target = formatTelemetryUrlSummary(info.urlOrKey);
      const dims = info.width && info.height ? `${info.width}x${info.height}` : 'unknown';
      const bytes = typeof info.byteLength === 'number' ? String(info.byteLength) : 'unknown';
      const ct = info.contentType || 'unknown';
      const sharp = typeof info.sharpness === 'number' ? info.sharpness.toFixed(2) : 'n/a';
      const sig = `${info.channel}|${target}|${dims}|${bytes}|${ct}|${sharp}|${info.reason}`;
      if (loggedCandidateEvents.has(sig)) return;
      loggedCandidateEvents.add(sig);
      const suffix = info.extra ? `, ${info.extra}` : '';
      this.logger.log(
        `[FlowCandidate:${info.channel}] reason=${info.reason}, url=${target}, dims=${dims}, bytes=${bytes}, contentType=${ct}, sharpness=${sharp}${suffix}`,
      );
    };

    const getCachedSharpness = async (asset: ImageBufferAsset): Promise<number | null> => {
      if (sharpnessByHash.has(asset.hash)) {
        const cached = sharpnessByHash.get(asset.hash) ?? null;
        asset.sharpnessScore = cached;
        return cached;
      }
      const score = await this.measureImageSharpness(asset.buf, asset.mime, page);
      sharpnessByHash.set(asset.hash, score);
      asset.sharpnessScore = score;
      return score;
    };

    const responseHandler = async (rawResponse: unknown) => {
      try {
        if (!captureArmed) return;
        const response = rawResponse as {
          url?: () => string;
          headers?: () => Record<string, string>;
          body?: () => Promise<Buffer>;
        };
        const receivedAt = Date.now();
        const url = String(response.url?.() || '');
        const ct = String(response.headers?.()?.['content-type'] || '').toLowerCase();
        if (!/^image\//i.test(ct)) return;
        if (submitClickAt === 0 || receivedAt < submitClickAt + postSubmitNetworkDelayMs) {
          if (url) {
            logCandidateEvent({
              channel: 'NET',
              urlOrKey: url,
              contentType: ct,
              reason: 'POST_SUBMIT_DELAY',
            });
          }
          return;
        }
        if (!url || networkBufferByUrl.has(url)) return;
        if (preExistingUrls.has(url)) {
          logCandidateEvent({ channel: 'NET', urlOrKey: url, contentType: ct, reason: 'PRE_EXISTING_URL' });
          return;
        }
        if (!FLOW_IMAGE_HOST_RE.test(url)) {
          logCandidateEvent({ channel: 'NET', urlOrKey: url, contentType: ct, reason: 'DISALLOWED_HOST' });
          return;
        }
        if (/googleusercontent\.com\/(?:a\/|a-\/)|avatar|favicon|\.svg(\?|$)/i.test(url)) {
          logCandidateEvent({ channel: 'NET', urlOrKey: url, contentType: ct, reason: 'EXCLUDED_URL' });
          return;
        }
        if (!/^image\/(png|jpeg|jpg|webp)\b/i.test(ct)) {
          logCandidateEvent({
            channel: 'NET',
            urlOrKey: url,
            contentType: ct,
            reason: 'UNSUPPORTED_CONTENT_TYPE',
          });
          return;
        }
        const buf = await response.body?.();
        const inspection = inspectImageBufferAsset(buf);
        const asset = inspection.asset;
        if (!asset) {
          triggerCandidateEvaluatedScreenshot();
          logCandidateEvent({
            channel: 'NET',
            urlOrKey: url,
            width: inspection.width,
            height: inspection.height,
            byteLength: inspection.byteLength,
            contentType: inspection.mime || ct,
            reason: inspection.reason,
          });
          return;
        }
        const netSharpness = await getCachedSharpness(asset).catch(() => null);
        if (seenHashes.has(asset.hash)) {
          triggerCandidateEvaluatedScreenshot();
          logCandidateEvent({
            channel: 'NET',
            urlOrKey: url,
            width: asset.width,
            height: asset.height,
            byteLength: asset.buf.length,
            contentType: asset.mime || ct,
            sharpness: netSharpness,
            reason: 'DUPLICATE_HASH',
          });
          return;
        }
        networkBufferByUrl.set(url, asset);
        interceptedNetworkAssets.push({ url, asset, receivedAt });
        triggerCandidateEvaluatedScreenshot();
        logCandidateEvent({
          channel: 'NET',
          urlOrKey: url,
          width: asset.width,
          height: asset.height,
          byteLength: asset.buf.length,
          contentType: asset.mime || ct,
          sharpness: netSharpness,
          reason: 'NET_BUFFERED',
        });
      } catch { }
    };
    const responseListener = (arg: unknown) => {
      void responseHandler(arg);
    };
    page.on('response', responseListener);

    try {
      if (screenshotHook) {
        periodicTimer = setInterval(() => {
          if (captureArmed) void screenshotHook('PERIODIC_10S');
        }, this.getPeriodicScreenshotIntervalMs());
        periodicTimer.unref?.();
      }
      await composer.scrollIntoViewIfNeeded().catch(() => { });
      await composer.click();
      const existingComposerText = (await composer.innerText().catch(() => '')).trim();
      if (existingComposerText.length > 0) {
        await page.keyboard.press('Control+a').catch(() => { });
        await page.keyboard.press('Backspace').catch(() => { });
      }
      await page.keyboard.type(fullPrompt, { delay: 8 });
      await this.recordComposerAttachmentUrls(page, preExistingUrls, pageState);
      const prePollSetupMs = Date.now() - setupStartedAt;
      this.logger.log(
        `Flow Take ${takeIndex + 1} submitting via Enter (url=${String(page.url() || '')}, prePollSetupMs=${prePollSetupMs}, promptChars=${fullPrompt.length}, fullPrompt=${JSON.stringify(fullPrompt)})`,
      );
      await screenshotHook?.('PRE_SUBMIT');
      submitClickAt = Date.now();
      await page.keyboard.press('Enter');
      if (screenshotHook) {
        postSubmitTimer = setTimeout(() => {
          if (captureArmed) void screenshotHook('POST_SUBMIT_5S');
        }, this.getPostSubmitScreenshotDelayMs());
        postSubmitTimer.unref?.();
      }

      this.currentStep = 'Capturing crisp full-resolution output...';
      const capturedBuffers: ImageBufferAsset[] = [];
      const pendingByKey = new Map<string, { hash: string; firstSeenAt: number; asset: ImageBufferAsset }>();
      const settleMs = this.getCaptureSettleMs(takeIndex);
      const deadline = Date.now() + FLOW_PER_TAKE_TIMEOUT_MS;
      let lastGrowthAt = 0;

      while (Date.now() < deadline && capturedBuffers.length < maxCollect) {
        const rejection = await this.detectPolicyRejectionToast(page, preSnapshot.alertTexts);
        if (rejection) {
          throw new Error(`Flow rejected prompt: ${rejection}`);
        }

        const now = Date.now();
        const candidates = await this.findCandidateRenderedOutputs(page, (diag) => {
          logCandidateEvent({
            channel: 'DOM',
            urlOrKey: diag.urlOrKey,
            width: diag.width,
            height: diag.height,
            reason: diag.reason,
            extra: diag.extra,
          });
        });
        const activeKeys = new Set(candidates.map((c) => c.key));
        for (const pendingKey of Array.from(pendingByKey.keys())) {
          if (!activeKeys.has(pendingKey)) {
            pendingByKey.delete(pendingKey);
          }
        }

        const readyThisTick: Array<{ key: string; src?: string; asset: ImageBufferAsset }> = [];
        for (const candidate of candidates) {
          if (
            preExistingUrls.has(candidate.key) ||
            (candidate.src && preExistingUrls.has(candidate.src)) ||
            preCanvasSigs.has(candidate.key)
          ) {
            logCandidateEvent({
              channel: 'DOM',
              urlOrKey: candidate.src || candidate.key,
              width: candidate.width,
              height: candidate.height,
              reason: 'PRE_EXISTING_URL',
            });
            continue;
          }
          let extracted: ImageBufferAsset | null = null;
          let failedInspection: ImageValidationInspection | null = null;
          if (candidate.kind === 'dataUrl' && candidate.dataUrl) {
            const ins = this.inspectDataImageUrl(candidate.dataUrl, candidate.width, candidate.height);
            extracted = ins.asset;
            if (!extracted) failedInspection = ins;
          } else if (candidate.src) {
            const buffered = networkBufferByUrl.get(candidate.src);
            if (buffered) {
              extracted = buffered;
            } else {
              const ins = await this.inspectFullResFromContext(
                ctx,
                page,
                candidate.src,
                candidate.width,
                candidate.height,
              );
              extracted = ins.asset;
              if (!extracted) failedInspection = ins;
            }
          }
          if (!extracted) {
            pendingByKey.delete(candidate.key);
            triggerCandidateEvaluatedScreenshot();
            logCandidateEvent({
              channel: 'DOM',
              urlOrKey: candidate.src || candidate.key,
              width: failedInspection?.width ?? candidate.width,
              height: failedInspection?.height ?? candidate.height,
              byteLength: failedInspection?.byteLength,
              contentType: failedInspection?.mime,
              reason: failedInspection?.reason || 'INVALID_OR_UNFETCHABLE',
            });
            continue;
          }
          const sharpnessScore = await getCachedSharpness(extracted);
          if (seenHashes.has(extracted.hash)) {
            pendingByKey.delete(candidate.key);
            triggerCandidateEvaluatedScreenshot();
            logCandidateEvent({
              channel: 'DOM',
              urlOrKey: candidate.src || candidate.key,
              width: extracted.width,
              height: extracted.height,
              byteLength: extracted.buf.length,
              contentType: extracted.mime,
              sharpness: sharpnessScore,
              reason: 'DUPLICATE_HASH',
            });
            continue;
          }

          if (sharpnessScore !== null && sharpnessScore < minSharpnessScore) {
            pendingByKey.delete(candidate.key);
            triggerCandidateEvaluatedScreenshot();
            logCandidateEvent({
              channel: 'DOM',
              urlOrKey: candidate.src || candidate.key,
              width: extracted.width,
              height: extracted.height,
              byteLength: extracted.buf.length,
              contentType: extracted.mime,
              sharpness: sharpnessScore,
              reason: `SHARPNESS_BELOW_${minSharpnessScore}`,
            });
            continue;
          }

          const pending = pendingByKey.get(candidate.key);
          if (!pending || pending.hash !== extracted.hash) {
            pendingByKey.set(candidate.key, {
              hash: extracted.hash,
              firstSeenAt: Date.now(),
              asset: extracted,
            });
            continue;
          }

          pending.asset = extracted;
          if (Date.now() - pending.firstSeenAt >= settleMs) {
            readyThisTick.push({ key: candidate.key, src: candidate.src, asset: pending.asset });
          }
        }

        // Prefer largest pixel area, then highest edge sharpness, then largest byte buffer
        readyThisTick.sort((a, b) => {
          const areaA = (a.asset.width ?? 0) * (a.asset.height ?? 0);
          const areaB = (b.asset.width ?? 0) * (b.asset.height ?? 0);
          if (areaB !== areaA) return areaB - areaA;
          const sharpA = a.asset.sharpnessScore ?? 0;
          const sharpB = b.asset.sharpnessScore ?? 0;
          if (sharpB !== sharpA) return sharpB - sharpA;
          return b.asset.buf.length - a.asset.buf.length;
        });

        // If a newer larger/sharper candidate is still settling inside this window, let it settle first
        let waitForSharperInFlight = false;
        if (readyThisTick.length > 0 && capturedBuffers.length === 0 && maxCollect === 1 && deadline - now > settleMs) {
          const bestReady = readyThisTick[0].asset;
          const bestReadyArea = (bestReady.width ?? 0) * (bestReady.height ?? 0);
          const bestReadySharp = bestReady.sharpnessScore ?? 0;
          for (const pendingItem of pendingByKey.values()) {
            if (now - pendingItem.firstSeenAt >= settleMs) continue;
            const pArea = (pendingItem.asset.width ?? 0) * (pendingItem.asset.height ?? 0);
            const pSharp = pendingItem.asset.sharpnessScore ?? 0;
            if (
              pArea > bestReadyArea ||
              pSharp > bestReadySharp ||
              pendingItem.asset.buf.length > bestReady.buf.length
            ) {
              waitForSharperInFlight = true;
              break;
            }
          }
        }

        if (!waitForSharperInFlight) {
          for (const item of readyThisTick) {
            if (capturedBuffers.length >= maxCollect) break;
            if (seenHashes.has(item.asset.hash) || preExistingUrls.has(item.key)) continue;
            pendingByKey.delete(item.key);
            seenHashes.add(item.asset.hash);
            pageState.hashes.add(item.asset.hash);
            preExistingUrls.add(item.key);
            pageState.urls.add(item.key);
            if (item.src) {
              preExistingUrls.add(item.src);
              pageState.urls.add(item.src);
            }
            capturedBuffers.push({ ...item.asset, sourceUrl: item.src });
            triggerCandidateEvaluatedScreenshot();
            logCandidateEvent({
              channel: 'DOM',
              urlOrKey: item.src || item.key,
              width: item.asset.width,
              height: item.asset.height,
              byteLength: item.asset.buf.length,
              contentType: item.asset.mime,
              sharpness: item.asset.sharpnessScore,
              reason: 'ACCEPTED',
            });
            lastGrowthAt = Date.now();
          }
        }

        if (capturedBuffers.length === 0 && interceptedNetworkAssets.length > 0) {
          const settledNet: Array<{ url: string; asset: ImageBufferAsset; receivedAt: number }> = [];
          for (const n of interceptedNetworkAssets) {
            if (
              preExistingUrls.has(n.url) ||
              seenHashes.has(n.asset.hash) ||
              n.receivedAt < submitClickAt + postSubmitNetworkDelayMs ||
              now - n.receivedAt < settleMs
            ) {
              continue;
            }
            const sharpScore = await getCachedSharpness(n.asset);
            if (sharpScore !== null && sharpScore < minSharpnessScore) {
              triggerCandidateEvaluatedScreenshot();
              logCandidateEvent({
                channel: 'NET',
                urlOrKey: n.url,
                width: n.asset.width,
                height: n.asset.height,
                byteLength: n.asset.buf.length,
                contentType: n.asset.mime,
                sharpness: sharpScore,
                reason: `SHARPNESS_BELOW_${minSharpnessScore}`,
              });
              continue;
            }
            settledNet.push(n);
          }
          settledNet.sort((a, b) => {
            const areaA = (a.asset.width ?? 0) * (a.asset.height ?? 0);
            const areaB = (b.asset.width ?? 0) * (b.asset.height ?? 0);
            if (areaB !== areaA) return areaB - areaA;
            const sharpA = a.asset.sharpnessScore ?? 0;
            const sharpB = b.asset.sharpnessScore ?? 0;
            if (sharpB !== sharpA) return sharpB - sharpA;
            return b.asset.buf.length - a.asset.buf.length;
          });
          for (const netItem of settledNet) {
            seenHashes.add(netItem.asset.hash);
            pageState.hashes.add(netItem.asset.hash);
            preExistingUrls.add(netItem.url);
            pageState.urls.add(netItem.url);
            capturedBuffers.push({ ...netItem.asset, sourceUrl: netItem.url });
            triggerCandidateEvaluatedScreenshot();
            logCandidateEvent({
              channel: 'NET',
              urlOrKey: netItem.url,
              width: netItem.asset.width,
              height: netItem.asset.height,
              byteLength: netItem.asset.buf.length,
              contentType: netItem.asset.mime,
              sharpness: netItem.asset.sharpnessScore,
              reason: 'ACCEPTED',
            });
            lastGrowthAt = Date.now();
            if (capturedBuffers.length >= maxCollect) break;
          }
        }

        if (capturedBuffers.length >= maxCollect) break;
        const stabilizeWaitMs = process.env.JEST_WORKER_ID ? 120 : 2500;
        const pollIntervalMs = process.env.JEST_WORKER_ID ? 40 : 800;
        // Once >= 1 settled rendered image stabilizes without additional variants, return immediately
        if (capturedBuffers.length >= 1 && lastGrowthAt > 0 && Date.now() - lastGrowthAt >= stabilizeWaitMs) {
          break;
        }
        await new Promise((r) => setTimeout(r, pollIntervalMs));
      }

      if (capturedBuffers.length === 0) {
        await screenshotHook?.('TIMEOUT');
        throw new Error(`Timed out after ${FLOW_PER_TAKE_TIMEOUT_MS}ms waiting for Flow take output.`);
      }

      // Post-Take Batch Drain: consume all remaining batch variants before the next take or angle
      await this.drainRemainingBatchOutputs(
        ctx,
        page,
        preExistingUrls,
        preExistingUrls,
        seenHashes,
        pageState,
        interceptedNetworkAssets,
        networkBufferByUrl,
      );

      await screenshotHook?.('TAKE_DONE');
      return capturedBuffers;
    } finally {
      captureArmed = false;
      if (periodicTimer) clearInterval(periodicTimer);
      if (postSubmitTimer) clearTimeout(postSubmitTimer);
      if (typeof page.off === 'function') {
        try {
          page.off('response', responseListener);
        } catch { }
      }
    }
  }

  private async detectPolicyRejectionToast(
    page: CdpPage,
    preAlertTexts: Set<string>,
  ): Promise<string | null> {
    const scopes = this.getPageScopes(page);
    for (const scope of scopes) {
      const texts: string[] = await scope
        .evaluate(() => {
          const nodes = Array.from(
            document.querySelectorAll(
              '[role="alert"], [role="status"], .mat-mdc-snack-bar-container, .cdk-overlay-pane [class*="snack" i], .cdk-overlay-pane [class*="toast" i], [class*="error" i], [class*="rejection" i], [aria-live="assertive"]',
            ),
          );
          return nodes
            .map((el) => (el.textContent || '').replace(/\s+/g, ' ').trim())
            .filter(Boolean);
        })
        .catch(() => []);
      for (const txt of texts) {
        if (typeof txt !== 'string' || preAlertTexts.has(txt)) continue;
        if (FLOW_SAFETY_REJECTION_RE.test(txt)) {
          return txt;
        }
      }
    }
    return null;
  }

  private async dismissBlockingOverlays(page: CdpPage): Promise<void> {
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const backdrop = page.locator('.cdk-overlay-backdrop-showing').first();
        const isVisible =
          (await backdrop.count().catch(() => 0)) > 0 &&
          (await backdrop.isVisible().catch(() => false));
        if (!isVisible) break;
        await page.keyboard.press('Escape').catch(() => { });
        await page.waitForTimeout(300);
      }
    } catch { }
  }

  private getPageScopes(page: CdpPage): Array<CdpPage | CdpFrame> {
    const mainFrame = typeof page.mainFrame === 'function' ? page.mainFrame() : null;
    const extraFrames = typeof page.frames === 'function' ? page.frames().filter((f) => f !== mainFrame) : [];
    return [page, ...extraFrames];
  }

  private async ensureImageModeAndModel(page: CdpPage, aspectRatio?: string): Promise<void> {
    await this.dismissBlockingOverlays(page);
    const scopes = this.getPageScopes(page);

    const imageSelectors = [
      '[role="tab"]:has-text("Images"), [role="tab"]:has-text("Image"), [role="tab"]:has-text("Portrait"), [role="tab"]:has-text("صور")',
      'button:has-text("Create image"), button:has-text("Images"), button:has-text("Portrait"), button:has-text("Image"), button:has-text("صور")',
      '[aria-label*="Image"]',
    ];

    let switchedToImage = false;
    for (const scope of scopes) {
      if (switchedToImage) break;
      for (const selector of imageSelectors) {
        const candidates = scope.locator(selector);
        const count = Math.min(10, await candidates.count().catch(() => 0));
        for (let i = 0; i < count; i++) {
          const item = candidates.nth(i);
          if (!(await item.isVisible().catch(() => false))) continue;
          const meta = await item
            .evaluate((el: Element) => {
              const tag = el.tagName.toUpperCase();
              const role = (el.getAttribute('role') || '').toLowerCase();
              const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
              const aria = (el.getAttribute('aria-label') || '').trim();
              const selected =
                el.getAttribute('aria-selected') === 'true' ||
                el.getAttribute('aria-pressed') === 'true' ||
                el.getAttribute('aria-checked') === 'true';
              const insideOverlay = Boolean(el.closest('.cdk-overlay-pane'));
              const interactive =
                tag === 'BUTTON' ||
                ['tab', 'button', 'radio', 'menuitem', 'option', 'switch'].includes(role);
              return { tag, role, text, aria, selected, insideOverlay, interactive };
            })
            .catch(() => null);
          if (!meta || meta.insideOverlay || !meta.interactive) continue;
          const combined = `${meta.text} ${meta.aria}`;
          if (
            /upload|reference|add\s+image|attach|import|export|download|ratio|aspect|settings|outputs|per\s+prompt|count|quality|delete|remove|close|preview|gallery|history|video|veo|فيديو|تحميل|رفع|إضافة/i.test(
              combined,
            )
          ) {
            continue;
          }
          if (!meta.selected) {
            await this.dismissBlockingOverlays(page);
            await item.click({ timeout: 5000 }).catch(() => { });
            await page.waitForTimeout(350);
          }
          switchedToImage = true;
          break;
        }
        if (switchedToImage) break;
      }

      if (!switchedToImage) {
        const modeDropdown = scope
          .locator(
            'button:has-text("Videos"), button:has-text("Frames to Video"), button:has-text("Text to Video"), button:has-text("Video"), button:has-text("فيديو"), [role="combobox"]:has-text("Videos"), [role="combobox"]:has-text("Video")',
          )
          .first();
        if ((await modeDropdown.count().catch(() => 0)) > 0 && (await modeDropdown.isVisible().catch(() => false))) {
          await this.dismissBlockingOverlays(page);
          await modeDropdown.click({ timeout: 5000 }).catch(() => { });
          await page.waitForTimeout(350);
          const modeOptions = page.locator(
            '.cdk-overlay-pane [role="option"], .cdk-overlay-pane [role="menuitem"], .cdk-overlay-pane button, [role="listbox"] [role="option"], [role="menu"] [role="menuitem"]',
          );
          const optCount = Math.min(20, await modeOptions.count().catch(() => 0));
          for (let j = 0; j < optCount; j++) {
            const opt = modeOptions.nth(j);
            if (!(await opt.isVisible().catch(() => false))) continue;
            const optText = (await opt.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
            if (!optText || /video|veo|upload|reference|فيديو/i.test(optText)) continue;
            if (/create\s+image|images?|portrait|صور/i.test(optText)) {
              await opt.click({ timeout: 5000 }).catch(() => { });
              await page.waitForTimeout(300);
              switchedToImage = true;
              break;
            }
          }
          await page.keyboard.press('Escape').catch(() => { });
          await page.waitForTimeout(250);
        }
      }
    }

    for (const scope of scopes) {
      const triggerLocator = scope.locator(
        '[aria-label*="Model"], [aria-label*="النموذج"], button:has-text("Nano Banana"), button:has-text("Imagen"), button:has-text("Veo"), [role="combobox"]',
      );
      const count = Math.min(12, await triggerLocator.count().catch(() => 0));
      let modelSelected = false;
      for (let i = 0; i < count; i++) {
        const trigger = triggerLocator.nth(i);
        if (!(await trigger.isVisible().catch(() => false))) continue;
        const meta = await trigger
          .evaluate((el: Element) => {
            const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
            const aria = (el.getAttribute('aria-label') || '').trim();
            const insideOverlay = Boolean(el.closest('.cdk-overlay-pane'));
            return { text, aria, insideOverlay };
          })
          .catch(() => null);
        if (!meta || meta.insideOverlay) continue;
        const combined = `${meta.text} ${meta.aria}`;
        if (!/model|nano\s*banana|imagen|veo|نموذج/i.test(combined)) continue;

        if (/nano\s*banana\s*2\.1/i.test(combined)) {
          modelSelected = true;
          break;
        }

        await this.dismissBlockingOverlays(page);
        await trigger.click({ timeout: 5000 }).catch(() => { });
        await page.waitForTimeout(350);

        const options = page.locator(
          '.cdk-overlay-pane [role="option"], .cdk-overlay-pane [role="menuitem"], .cdk-overlay-pane button, [role="listbox"] [role="option"], [role="menu"] [role="menuitem"]',
        );
        const optCount = Math.min(25, await options.count().catch(() => 0));
        let bestIdx = -1;
        let bestRank = 99;
        for (let j = 0; j < optCount; j++) {
          const opt = options.nth(j);
          if (!(await opt.isVisible().catch(() => false))) continue;
          const optText = (await opt.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
          if (!optText || /veo|video|فيديو/i.test(optText)) continue;
          if (/nano\s*banana\s*2\.1/i.test(optText)) {
            bestIdx = j;
            bestRank = 1;
            break;
          }
          if (/nano\s*banana/i.test(optText) && bestRank > 2) {
            bestIdx = j;
            bestRank = 2;
          } else if (/imagen/i.test(optText) && bestRank > 3) {
            bestIdx = j;
            bestRank = 3;
          }
        }
        if (bestIdx >= 0) {
          await options.nth(bestIdx).click({ timeout: 5000 }).catch(() => { });
          await page.waitForTimeout(300);
          modelSelected = true;
        }
        await page.keyboard.press('Escape').catch(() => { });
        await page.waitForTimeout(250);
        await this.dismissBlockingOverlays(page);
        if (modelSelected) break;
      }
      if (modelSelected) break;
    }

    const hasOpenOverlay = await page
      .locator('.cdk-overlay-backdrop-showing, [role="listbox"], [role="menu"]')
      .first()
      .isVisible()
      .catch(() => false);
    if (hasOpenOverlay) {
      await page.keyboard.press('Escape').catch(() => { });
      await page.waitForTimeout(250);
      await this.dismissBlockingOverlays(page);
    }

    if (aspectRatio) {
      await this.ensureAspectRatioSelection(page, aspectRatio);
    }

    // Verify composer remains visible and interactive after mode/model switch
    await this.findVisibleComposer(page, 10000);
  }

  private async ensureAspectRatioSelection(page: CdpPage, aspectRatio?: string): Promise<void> {
    const normalized = String(aspectRatio || '').trim();
    if (!normalized) return;

    try {
      const ratioMap: Record<string, { exactRe: RegExp; orientRe?: RegExp }> = {
        '16:9': { exactRe: /\b16\s*[:/×x]\s*9\b/i, orientRe: /\b(?:landscape|widescreen|horizontal)\b|أفقي/i },
        '9:16': { exactRe: /\b9\s*[:/×x]\s*16\b/i, orientRe: /\b(?:portrait|vertical)\b|عمودي/i },
        '3:4': { exactRe: /\b3\s*[:/×x]\s*4\b/i, orientRe: /\bportrait\b|عمودي/i },
        '4:3': { exactRe: /\b4\s*[:/×x]\s*3\b/i, orientRe: /\blandscape\b|أفقي/i },
        '1:1': { exactRe: /\b1\s*[:/×x]\s*1\b/i, orientRe: /\bsquare\b|مربع/i },
      };
      const escapedRatio = normalized.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(':', '\\s*[:/×x]\\s*');
      const matcher = ratioMap[normalized] || { exactRe: new RegExp(`\\b${escapedRatio}\\b`, 'i') };
      const skipControlRe =
        /video|veo|upload|attach|reference|download|delete|remove|close|gallery|history|nano\s*banana|imagen|2k|4k|upscale|ترقية|فيديو|تحميل|رفع|إضافة/i;
      const ratioControlRe =
        /ratio|aspect|orient|settings|tune|16\s*[:/×x]\s*9|9\s*[:/×x]\s*16|3\s*[:/×x]\s*4|4\s*[:/×x]\s*3|1\s*[:/×x]\s*1|landscape|portrait|square|نسبة|أفقي|عمودي|مربع/i;

      const scopes = this.getPageScopes(page);
      const triggerSelectors = [
        '[aria-label*="ratio" i]',
        '[aria-label*="aspect" i]',
        '[aria-label*="orient" i]',
        '[aria-label*="نسبة" i]',
        '[aria-label*="Settings" i]',
        '[aria-label*="Tune" i]',
        'button:has-text("16:9")',
        'button:has-text("9:16")',
        'button:has-text("3:4")',
        'button:has-text("4:3")',
        'button:has-text("1:1")',
        'button:has-text("Landscape")',
        'button:has-text("Portrait")',
        'button:has-text("Square")',
        'button:has-text("أفقي")',
        'button:has-text("عمودي")',
        'button:has-text("مربع")',
        '[role="combobox"]',
        '[role="tab"]',
        '[role="radio"]',
      ].join(', ');

      const dropdownTriggers: CdpLocator[] = [];

      for (const scope of scopes) {
        const controls = scope.locator(triggerSelectors);
        const count = Math.min(25, await controls.count().catch(() => 0));
        for (let i = 0; i < count; i++) {
          const item = controls.nth(i);
          if (!(await item.isVisible().catch(() => false))) continue;
          const meta = await item
            .evaluate((el: Element) => {
              const tag = el.tagName.toUpperCase();
              const role = (el.getAttribute('role') || '').toLowerCase();
              const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
              const aria = (el.getAttribute('aria-label') || '').trim();
              const insideOverlay = Boolean(el.closest('.cdk-overlay-pane'));
              const selected =
                el.getAttribute('aria-selected') === 'true' ||
                el.getAttribute('aria-pressed') === 'true' ||
                el.getAttribute('aria-checked') === 'true';
              const hasPopup =
                role === 'combobox' ||
                Boolean(el.getAttribute('aria-haspopup')) ||
                el.getAttribute('aria-expanded') !== null;
              return { tag, role, text, aria, insideOverlay, selected, hasPopup };
            })
            .catch(() => null);
          if (!meta || meta.insideOverlay) continue;
          const combined = `${meta.text} ${meta.aria}`.trim();
          if (!combined || skipControlRe.test(combined) || !ratioControlRe.test(combined)) continue;

          const matchesDesired =
            matcher.exactRe.test(combined) || Boolean(matcher.orientRe && matcher.orientRe.test(combined));
          if (matchesDesired) {
            if (meta.selected || (meta.hasPopup && matcher.exactRe.test(combined))) {
              this.logger.log(`[FlowAspectRatio] ratio=${normalized} already active (${combined.slice(0, 60)})`);
              return;
            }
            if (!meta.hasPopup) {
              await this.dismissBlockingOverlays(page);
              await item.click({ timeout: 2500 }).catch(() => { });
              await page.waitForTimeout(200);
              this.logger.log(`[FlowAspectRatio] selected ratio=${normalized} via direct control (${combined.slice(0, 60)})`);
              return;
            }
          }

          dropdownTriggers.push(item);
        }
      }

      for (const trigger of dropdownTriggers.slice(0, 5)) {
        await this.dismissBlockingOverlays(page);
        await trigger.click({ timeout: 2500 }).catch(() => { });
        await page.waitForTimeout(250);

        const options = page.locator(
          '.cdk-overlay-pane [role="option"], .cdk-overlay-pane [role="menuitem"], .cdk-overlay-pane [role="radio"], .cdk-overlay-pane [role="tab"], .cdk-overlay-pane button, [role="listbox"] [role="option"], [role="menu"] [role="menuitem"], [role="dialog"] button, [role="dialog"] [role="radio"]',
        );
        const optCount = Math.min(25, await options.count().catch(() => 0));
        let bestIdx = -1;
        let bestRank = 99;
        let bestLabel = '';
        for (let j = 0; j < optCount; j++) {
          const opt = options.nth(j);
          if (!(await opt.isVisible().catch(() => false))) continue;
          const optText = (await opt.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
          if (!optText || skipControlRe.test(optText)) continue;
          if (matcher.exactRe.test(optText)) {
            bestIdx = j;
            bestRank = 1;
            bestLabel = optText;
            break;
          }
          if (matcher.orientRe && matcher.orientRe.test(optText) && bestRank > 2) {
            bestIdx = j;
            bestRank = 2;
            bestLabel = optText;
          }
        }
        if (bestIdx >= 0) {
          await options.nth(bestIdx).click({ timeout: 2500 }).catch(() => { });
          await page.waitForTimeout(200);
          await page.keyboard.press('Escape').catch(() => { });
          await this.dismissBlockingOverlays(page);
          this.logger.log(`[FlowAspectRatio] selected ratio=${normalized} via menu (${bestLabel.slice(0, 60)})`);
          return;
        }
        await page.keyboard.press('Escape').catch(() => { });
        await page.waitForTimeout(150);
      }
    } catch {
      // Non-fatal: continue generation even if Flow composer aspect-ratio control layout differs
    }
  }

  private async tryCaptureFullResDownload(
    page: CdpPage,
    candidateUrl?: string,
  ): Promise<ImageBufferAsset | null> {
    if (!candidateUrl || candidateUrl.startsWith('data:') || typeof page.waitForEvent !== 'function') {
      return null;
    }

    const totalBudgetMs = 6000;
    const deadline = Date.now() + totalBudgetMs;
    const remainingMs = () => Math.max(0, deadline - Date.now());
    const quotaGuardRe = /\b(?:2k|4k)\b|upscale|ترقية/i;
    const downloadTriggerSelector =
      'button[aria-label*="Download" i], button:has-text("Download"), a[download], button[aria-label*="تحميل" i], button:has-text("تحميل")';

    try {
      const scopes = this.getPageScopes(page);
      for (const scope of scopes) {
        if (remainingMs() < 500) break;

        const targetInfo = await scope
          .evaluate((targetUrl?: string) => {
            if (!targetUrl) return { found: false };
            const stripQuery = (u: string) => u.split('?')[0];
            const cleanTarget = stripQuery(targetUrl);
            const collectImgs = (root: Document | ShadowRoot): HTMLImageElement[] => {
              const arr = Array.from(root.querySelectorAll('img')) as HTMLImageElement[];
              for (const el of Array.from(root.querySelectorAll('*'))) {
                const sr = (el as Element & { shadowRoot?: ShadowRoot }).shadowRoot;
                if (sr) arr.push(...collectImgs(sr));
              }
              return arr;
            };
            for (const prev of Array.from(document.querySelectorAll('[data-cinecraft-dl-card]'))) {
              prev.removeAttribute('data-cinecraft-dl-card');
            }
            const img = collectImgs(document).find((el) => {
              const src = el.currentSrc || el.src || '';
              return src === targetUrl || (cleanTarget && stripQuery(src) === cleanTarget);
            });
            if (!img) return { found: false };
            const card =
              img.closest(
                '[class*="card" i], [class*="tile" i], [class*="item" i], [class*="generation" i], [class*="media" i], [role="listitem"], figure, li',
              ) || img.parentElement;
            if (!card) return { found: false };
            card.setAttribute('data-cinecraft-dl-card', '1');
            const rect = card.getBoundingClientRect();
            return {
              found: true,
              x: Math.round(rect.left + rect.width / 2),
              y: Math.round(rect.top + rect.height / 2),
            };
          }, candidateUrl)
          .catch(() => ({ found: false }));

        if (!targetInfo || !(targetInfo as { found?: boolean }).found) continue;

        const cardLocator = scope.locator('[data-cinecraft-dl-card="1"]').first();
        await cardLocator.scrollIntoViewIfNeeded().catch(() => { });
        await cardLocator.hover?.({ timeout: 1500 }).catch(() => { });
        const coords = targetInfo as { x?: number; y?: number };
        if (typeof coords.x === 'number' && typeof coords.y === 'number' && page.mouse?.move) {
          await page.mouse.move(coords.x, coords.y).catch(() => { });
        }
        await page.waitForTimeout(150);

        const dlBtns = scope.locator(`[data-cinecraft-dl-card="1"] button, [data-cinecraft-dl-card="1"] a[download]`);
        const btnCount = Math.min(12, await dlBtns.count().catch(() => 0));
        let triggerBtn: CdpLocator | null = null;
        for (let i = 0; i < btnCount; i++) {
          const btn = dlBtns.nth(i);
          if (!(await btn.isVisible().catch(() => false))) continue;
          const meta = await btn
            .evaluate((el: Element) => ({
              text: (el.textContent || '').replace(/\s+/g, ' ').trim(),
              aria: (el.getAttribute('aria-label') || '').trim(),
              hasDownloadAttr: el.hasAttribute('download'),
            }))
            .catch(() => null);
          if (!meta) continue;
          const combined = `${meta.text} ${meta.aria}`.trim();
          if (quotaGuardRe.test(combined)) continue;
          if (meta.hasDownloadAttr || /download|تحميل/i.test(combined)) {
            triggerBtn = btn;
            break;
          }
        }

        if (!triggerBtn) {
          const fallbackBtn = cardLocator.locator?.(downloadTriggerSelector) ?? scope.locator(downloadTriggerSelector);
          if ((await fallbackBtn.count().catch(() => 0)) > 0) {
            const firstFallback = fallbackBtn.first();
            const txt = (await firstFallback.innerText().catch(() => '')).trim();
            if (!quotaGuardRe.test(txt) && (await firstFallback.isVisible().catch(() => false))) {
              triggerBtn = firstFallback;
            }
          }
        }

        if (!triggerBtn || remainingMs() < 300) {
          await scope
            .evaluate(() => {
              for (const el of Array.from(document.querySelectorAll('[data-cinecraft-dl-card]'))) {
                el.removeAttribute('data-cinecraft-dl-card');
              }
            })
            .catch(() => { });
          continue;
        }

        const dlTimeout = Math.min(4500, remainingMs());
        const downloadPromise = page.waitForEvent('download', { timeout: dlTimeout }).catch(() => null);
        await triggerBtn.click({ timeout: 2000 }).catch(() => { });

        // Give direct download 400ms first before scanning any resolution submenu (e.g., 1K / Original)
        let settledDownload = await Promise.race([
          downloadPromise.then((dl) => ({ kind: 'dl' as const, dl })),
          page.waitForTimeout(400).then(() => ({ kind: 'tick' as const, dl: null })),
        ]);

        if (settledDownload.kind === 'tick' && remainingMs() > 400) {
          const menuItems = page.locator(
            '.cdk-overlay-pane [role="menuitem"], .cdk-overlay-pane [role="option"], .cdk-overlay-pane button, [role="menu"] [role="menuitem"], [role="listbox"] [role="option"]',
          );
          const itemCount = Math.min(15, await menuItems.count().catch(() => 0));
          for (let j = 0; j < itemCount; j++) {
            const item = menuItems.nth(j);
            if (!(await item.isVisible().catch(() => false))) continue;
            const text = (await item.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
            if (!text || quotaGuardRe.test(text)) continue;
            if (/\b1k\b|original|download|png|jpg|webp|تحميل/i.test(text)) {
              await item.click({ timeout: 2000 }).catch(() => { });
              break;
            }
          }
          const dl = await Promise.race([
            downloadPromise,
            page.waitForTimeout(Math.max(100, remainingMs())).then(() => null),
          ]);
          settledDownload = { kind: 'dl', dl };
        } else if (settledDownload.kind === 'tick') {
          settledDownload = { kind: 'dl', dl: await downloadPromise };
        }

        await page.keyboard.press('Escape').catch(() => { });
        await scope
          .evaluate(() => {
            for (const el of Array.from(document.querySelectorAll('[data-cinecraft-dl-card]'))) {
              el.removeAttribute('data-cinecraft-dl-card');
            }
          })
          .catch(() => { });

        const dlObj = settledDownload.dl as {
          path?: () => Promise<string | null>;
          delete?: () => Promise<void>;
        } | null;
        if (dlObj && typeof dlObj.path === 'function') {
          const dlPath = await dlObj.path().catch(() => null);
          if (dlPath && fs.existsSync(dlPath)) {
            const buf = fs.readFileSync(dlPath);
            await dlObj.delete?.().catch(() => { });
            const inspected = inspectImageBufferAsset(buf);
            if (inspected.asset) {
              return { ...inspected.asset, sourceUrl: candidateUrl };
            }
          }
        }
        return null;
      }
    } catch {
      // Non-fatal: keep already-captured candidate buffer
    }
    return null;
  }

  private async collectWorkspaceSnapshot(page: CdpPage): Promise<FlowWorkspaceSnapshot> {
    const snapshot: FlowWorkspaceSnapshot = {
      imgSrcs: new Set<string>(),
      bgUrls: new Set<string>(),
      canvasSigs: new Set<string>(),
      canvasDataUrls: new Set<string>(),
      videoCount: 0,
      alertTexts: new Set<string>(),
    };
    const scopes = this.getPageScopes(page);

    for (const scope of scopes) {
      const res = await scope
        .evaluate(() => {
          const collectAll = <T extends Element>(root: Document | ShadowRoot, selector: string): T[] => {
            const items = Array.from(root.querySelectorAll(selector)) as T[];
            for (const el of Array.from(root.querySelectorAll('*'))) {
              const sr = (el as Element & { shadowRoot?: ShadowRoot }).shadowRoot;
              if (sr) items.push(...collectAll<T>(sr, selector));
            }
            return items;
          };

          const imgSrcs: string[] = [];
          for (const img of collectAll<HTMLImageElement>(document, 'img')) {
            if (img.currentSrc) imgSrcs.push(img.currentSrc);
            if (img.src) imgSrcs.push(img.src);
            const attr = img.getAttribute('src');
            if (attr) imgSrcs.push(attr);
          }

          const canvasSigs: string[] = [];
          const canvasDataUrls: string[] = [];
          for (const canvas of collectAll<HTMLCanvasElement>(document, 'canvas')) {
            const rect = canvas.getBoundingClientRect();
            const w = Math.max(canvas.width || 0, Math.round(rect.width || 0));
            const h = Math.max(canvas.height || 0, Math.round(rect.height || 0));
            if (w >= 120 && h >= 120) {
              try {
                const d = canvas.toDataURL('image/png');
                if (d) {
                  canvasSigs.push(`${d.slice(0, 128)}:${d.length}`);
                  if (d.startsWith('data:image/')) canvasDataUrls.push(d);
                }
              } catch { }
            }
          }

          const bgUrls: string[] = [];
          for (const el of collectAll<HTMLElement>(document, '*')) {
            const rect = el.getBoundingClientRect();
            if (rect.width < 120 || rect.height < 120) continue;
            const bg = window.getComputedStyle(el).backgroundImage || '';
            const m = bg.match(/url\(["']?([^"')]+)["']?\)/i);
            if (m && m[1]) bgUrls.push(m[1]);
          }

          const alertTexts = Array.from(
            document.querySelectorAll(
              '[role="alert"], [role="status"], .mat-mdc-snack-bar-container, .cdk-overlay-pane [class*="snack" i], .cdk-overlay-pane [class*="toast" i], [class*="error" i], [class*="rejection" i], [aria-live="assertive"]',
            ),
          )
            .map((el) => (el.textContent || '').replace(/\s+/g, ' ').trim())
            .filter(Boolean);

          const videoCount = collectAll<HTMLVideoElement>(document, 'video').length;
          return { imgSrcs, bgUrls, canvasSigs, canvasDataUrls, videoCount, alertTexts };
        })
        .catch(() => null);

      if (!res) continue;
      if (Array.isArray(res)) {
        for (const u of res) {
          if (typeof u === 'string' && u) snapshot.imgSrcs.add(u);
        }
      } else {
        for (const u of res.imgSrcs || []) if (u) snapshot.imgSrcs.add(u);
        for (const u of res.bgUrls || []) if (u) snapshot.bgUrls.add(u);
        for (const s of res.canvasSigs || []) if (s) snapshot.canvasSigs.add(s);
        for (const d of res.canvasDataUrls || []) if (d) snapshot.canvasDataUrls.add(d);
        for (const a of res.alertTexts || []) if (a) snapshot.alertTexts.add(a);
        snapshot.videoCount += Number(res.videoCount || 0);
      }
    }
    return snapshot;
  }

  private async findCandidateRenderedOutputs(
    page: CdpPage,
    onDiagnostic?: (diag: FlowDomCandidateDiagnostic) => void,
  ): Promise<FlowCandidateOutput[]> {
    const out: FlowCandidateOutput[] = [];
    const seen = new Set<string>();
    const scopes = this.getPageScopes(page);

    for (const scope of scopes) {
      const rawRes = await scope
        .evaluate(() => {
          const minLongDim = 320;
          const minShortDim = 240;
          const meetsMinDim = (w: number, h: number): boolean =>
            Math.max(w, h) >= minLongDim && Math.min(w, h) >= minShortDim;
          const collectAll = <T extends Element>(root: Document | ShadowRoot, selector: string): T[] => {
            const found = Array.from(root.querySelectorAll(selector)) as T[];
            for (const el of Array.from(root.querySelectorAll('*'))) {
              const sr = (el as Element & { shadowRoot?: ShadowRoot }).shadowRoot;
              if (sr) found.push(...collectAll<T>(sr, selector));
            }
            return found;
          };

          const isExcludedContainer = (el: Element): boolean => {
            if (
              el.closest(
                'header, nav, [role="navigation"], [aria-label*="Google Account" i], [aria-label*="Account" i], [class*="avatar" i], [class*="favicon" i], [contenteditable], form, [class*="chip" i], [class*="reference" i], [data-testid*="attachment" i], [class*="attachment" i], [class*="composer" i], [class*="prompt" i], video',
              )
            ) {
              return true;
            }
            const container =
              el.closest(
                '[class*="card" i], [class*="tile" i], [class*="item" i], [class*="generation" i], [class*="media" i], [role="listitem"], figure, li',
              ) || el.parentElement;
            if (container) {
              if (container.querySelector('video')) return true;
              if (
                container.querySelector(
                  '[aria-label*="Play" i], [aria-label*="Video" i], [data-testid*="video" i], [class*="video-badge" i]',
                )
              ) {
                return true;
              }
              const icons = Array.from(
                container.querySelectorAll('mat-icon, .material-icons, .material-symbols-outlined'),
              );
              if (
                icons.some((ic) =>
                  /^(play_arrow|play_circle|videocam|movie)$/i.test((ic.textContent || '').trim()),
                )
              ) {
                return true;
              }
            }
            return false;
          };

          const isBadUrl = (src: string): boolean => {
            if (!src || src.startsWith('data:image/svg') || /\.svg(\?|$)/i.test(src)) return true;
            if (/googleusercontent\.com\/(?:a\/|a-\/)|favicon/i.test(src)) return true;
            return false;
          };

          const results: Array<{
            key: string;
            kind: 'url' | 'dataUrl';
            src?: string;
            dataUrl?: string;
            width?: number;
            height?: number;
          }> = [];
          const diagnostics: Array<{
            urlOrKey: string;
            width?: number;
            height?: number;
            reason: string;
          }> = [];

          // 1. Crisp <img> elements (max(w,h) >= 320 && min(w,h) >= 240)
          for (const img of collectAll<HTMLImageElement>(document, 'img')) {
            const src = img.currentSrc || img.src || '';
            const rect = img.getBoundingClientRect();
            const hasVisibleOrMediumDim =
              img.naturalWidth >= 64 || img.naturalHeight >= 64 || rect.width >= 64 || rect.height >= 64;
            if (!img.complete || !meetsMinDim(img.naturalWidth, img.naturalHeight)) {
              if (src && hasVisibleOrMediumDim) {
                diagnostics.push({
                  urlOrKey: src,
                  width: img.naturalWidth,
                  height: img.naturalHeight,
                  reason: !img.complete ? 'INCOMPLETE_IMG' : 'DIM_BELOW_320',
                });
              }
              continue;
            }
            if (isBadUrl(src)) {
              if (src && hasVisibleOrMediumDim) {
                diagnostics.push({
                  urlOrKey: src,
                  width: img.naturalWidth,
                  height: img.naturalHeight,
                  reason: 'EXCLUDED_URL',
                });
              }
              continue;
            }
            const altAndAria = `${img.alt || ''} ${img.getAttribute('aria-label') || ''}`.trim();
            if (/^(user\s+avatar|profile\s+picture|google\s+account)$/i.test(altAndAria)) {
              diagnostics.push({
                urlOrKey: src,
                width: img.naturalWidth,
                height: img.naturalHeight,
                reason: 'EXCLUDED_CONTAINER',
              });
              continue;
            }
            const clsAndTestId = [
              typeof img.className === 'string' ? img.className : '',
              img.getAttribute('data-testid') || '',
            ].join(' ');
            if (/avatar|favicon|profile-pic|user-icon|video-poster|video-thumb/i.test(clsAndTestId)) {
              diagnostics.push({
                urlOrKey: src,
                width: img.naturalWidth,
                height: img.naturalHeight,
                reason: 'EXCLUDED_CONTAINER',
              });
              continue;
            }
            if (rect.width > 0 && rect.height > 0 && rect.width < 120 && rect.height < 120) {
              diagnostics.push({
                urlOrKey: src,
                width: img.naturalWidth,
                height: img.naturalHeight,
                reason: 'SMALL_RENDERED_RECT',
              });
              continue;
            }
            if (isExcludedContainer(img)) {
              diagnostics.push({
                urlOrKey: src,
                width: img.naturalWidth,
                height: img.naturalHeight,
                reason: 'EXCLUDED_CONTAINER',
              });
              continue;
            }
            results.push({
              key: src,
              kind: 'url',
              src,
              width: img.naturalWidth,
              height: img.naturalHeight,
            });
          }

          // 2. Crisp visible <canvas> elements (max(w,h) >= 320 && min(w,h) >= 240)
          for (const canvas of collectAll<HTMLCanvasElement>(document, 'canvas')) {
            const style = window.getComputedStyle(canvas);
            if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue;
            const rect = canvas.getBoundingClientRect();
            const w = Math.max(canvas.width || 0, Math.round(rect.width || 0));
            const h = Math.max(canvas.height || 0, Math.round(rect.height || 0));
            if (rect.width <= 0 || rect.height <= 0 || !meetsMinDim(w, h)) {
              if (w >= 120 && h >= 120) {
                diagnostics.push({ urlOrKey: 'canvas:element', width: w, height: h, reason: 'DIM_BELOW_320' });
              }
              continue;
            }
            if (isExcludedContainer(canvas)) {
              diagnostics.push({ urlOrKey: 'canvas:element', width: w, height: h, reason: 'EXCLUDED_CONTAINER' });
              continue;
            }
            try {
              const dataUrl = canvas.toDataURL('image/png');
              if (dataUrl && dataUrl.startsWith('data:image/png;base64,') && dataUrl.length > 2000) {
                const key = `${dataUrl.slice(0, 128)}:${dataUrl.length}`;
                results.push({ key, kind: 'dataUrl', dataUrl, width: w, height: h });
              }
            } catch { }
          }

          // 3. Crisp cards with background-image: url(...) (max(w,h) >= 320 && min(w,h) >= 240)
          for (const el of collectAll<HTMLElement>(document, '*')) {
            const rect = el.getBoundingClientRect();
            if (!meetsMinDim(rect.width, rect.height)) continue;
            const style = window.getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden') continue;
            const bg = style.backgroundImage || '';
            const match = bg.match(/url\(["']?([^"')]+)["']?\)/i);
            if (!match || !match[1]) continue;
            const bgUrl = match[1].trim();
            if (isBadUrl(bgUrl)) {
              diagnostics.push({
                urlOrKey: bgUrl,
                width: Math.round(rect.width),
                height: Math.round(rect.height),
                reason: 'EXCLUDED_URL',
              });
              continue;
            }
            if (isExcludedContainer(el)) {
              diagnostics.push({
                urlOrKey: bgUrl,
                width: Math.round(rect.width),
                height: Math.round(rect.height),
                reason: 'EXCLUDED_CONTAINER',
              });
              continue;
            }
            results.push({
              key: bgUrl,
              kind: 'url',
              src: bgUrl,
              width: Math.round(rect.width),
              height: Math.round(rect.height),
            });
          }

          return { candidates: results, diagnostics };
        })
        .catch(() => []);

      const items = Array.isArray(rawRes)
        ? rawRes
        : rawRes && Array.isArray((rawRes as { candidates?: unknown[] }).candidates)
          ? (rawRes as { candidates: unknown[] }).candidates
          : [];
      const diagnostics =
        rawRes &&
        !Array.isArray(rawRes) &&
        Array.isArray((rawRes as { diagnostics?: FlowDomCandidateDiagnostic[] }).diagnostics)
          ? (rawRes as { diagnostics: FlowDomCandidateDiagnostic[] }).diagnostics
          : [];

      if (onDiagnostic) {
        for (const diag of diagnostics) {
          if (diag && diag.urlOrKey) onDiagnostic(diag);
        }
      }

      if (!Array.isArray(items)) continue;
      for (const raw of items) {
        if (typeof raw === 'string') {
          if (raw && !seen.has(raw)) {
            seen.add(raw);
            out.push({ key: raw, kind: 'url', src: raw });
          }
        } else if (raw && raw.key && !seen.has(raw.key)) {
          seen.add(raw.key);
          out.push(raw);
        }
      }
    }
    return out;
  }

  private async findVisibleComposer(page: CdpPage, timeoutMs: number): Promise<CdpLocator> {
    const deadline = Date.now() + timeoutMs;
    const selectorsToTry = [FLOW_COMPOSER_PRIORITY_SELECTOR, FLOW_COMPOSER_SELECTOR];
    while (Date.now() < deadline) {
      await this.dismissBlockingOverlays(page);
      for (const selector of selectorsToTry) {
        const mainLoc = page.locator(selector).first();
        if ((await mainLoc.count().catch(() => 0)) > 0 && (await mainLoc.isVisible().catch(() => false))) {
          return mainLoc;
        }
        for (const frame of page.frames()) {
          const fLoc = frame.locator(selector).first();
          if ((await fLoc.count().catch(() => 0)) > 0 && (await fLoc.isVisible().catch(() => false))) {
            return fLoc;
          }
        }
        const iframeLoc = page.frameLocator('iframe').locator(selector).first();
        if ((await iframeLoc.count().catch(() => 0)) > 0 && (await iframeLoc.isVisible().catch(() => false))) {
          return iframeLoc;
        }
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error(
      `Flow prompt composer not found within ${timeoutMs}ms at ${page.url()} — click Peek to verify Flow workspace`,
    );
  }

  private inspectDataImageUrl(
    src: string,
    domWidth?: number,
    domHeight?: number,
  ): ImageValidationInspection {
    const match = src.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
    if (!match || match[1].toLowerCase().includes('svg')) {
      return {
        asset: null,
        reason: 'EXCLUDED_URL',
        byteLength: 0,
        width: domWidth,
        height: domHeight,
        mime: match ? `image/${match[1].toLowerCase()}` : undefined,
      };
    }
    const buf = Buffer.from(match[2], 'base64');
    return inspectImageBufferAsset(buf, domWidth, domHeight);
  }

  private decodeDataImageUrl(
    src: string,
    domWidth?: number,
    domHeight?: number,
  ): ImageBufferAsset | null {
    return this.inspectDataImageUrl(src, domWidth, domHeight).asset;
  }

  private async fetchRawBufferFromContext(
    ctx: CdpContext,
    page: CdpPage,
    src: string,
  ): Promise<Buffer | null> {
    try {
      let buf: Buffer | null = null;
      // Use authenticated in-page fetch() first so session cookies are included
      if ((src.startsWith('blob:') || /^https?:\/\//i.test(src)) && typeof page.evaluate === 'function') {
        const b64 = await page
          .evaluate(async (targetUrl?: string) => {
            if (!targetUrl) return null;
            try {
              const r = await fetch(targetUrl, { credentials: 'include' });
              if (!r.ok) return null;
              const arr = new Uint8Array(await r.arrayBuffer());
              let bin = '';
              for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
              return btoa(bin);
            } catch {
              return null;
            }
          }, src)
          .catch(() => null);
        if (typeof b64 === 'string' && b64.length > 100) {
          buf = Buffer.from(b64, 'base64');
        }
      }
      // Fall back to Playwright context request (bypasses browser CORS if needed)
      if (!buf && /^https?:\/\//i.test(src) && ctx?.request?.get) {
        const res = await ctx.request.get(src, { timeout: 15000 });
        if (res.ok()) {
          buf = await res.body();
        }
      }
      return buf;
    } catch {
      return null;
    }
  }

  private async inspectFullResFromContext(
    ctx: CdpContext,
    page: CdpPage,
    src: string,
    domWidth?: number,
    domHeight?: number,
  ): Promise<ImageValidationInspection> {
    if (src.startsWith('data:image/')) {
      return this.inspectDataImageUrl(src, domWidth, domHeight);
    }
    const buf = await this.fetchRawBufferFromContext(ctx, page, src);
    return inspectImageBufferAsset(buf, domWidth, domHeight);
  }

  private async fetchFullResFromContext(
    ctx: CdpContext,
    page: CdpPage,
    src: string,
    domWidth?: number,
    domHeight?: number,
  ): Promise<ImageBufferAsset | null> {
    return (await this.inspectFullResFromContext(ctx, page, src, domWidth, domHeight)).asset;
  }

  private async downloadReferenceToTempFile(referenceImageUrl: string): Promise<string | null> {
    try {
      let buf: Buffer | null = null;
      let ext = 'png';
      if (referenceImageUrl.startsWith('data:image/')) {
        const m = referenceImageUrl.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
        if (m) {
          ext = m[1].includes('jpeg') ? 'jpg' : 'png';
          buf = Buffer.from(m[2], 'base64');
        }
      } else if (/^https?:\/\//i.test(referenceImageUrl)) {
        const res = await fetch(referenceImageUrl, { signal: AbortSignal.timeout(15000) });
        if (res.ok) {
          const ct = res.headers.get('content-type') || '';
          if (ct.includes('jpeg') || ct.includes('jpg')) ext = 'jpg';
          buf = Buffer.from(await res.arrayBuffer());
        }
      }
      if (!buf || buf.length === 0) return null;
      const tmpPath = path.join(os.tmpdir(), `flow-ref-${Date.now()}-${randomUUID().slice(0, 6)}.${ext}`);
      fs.writeFileSync(tmpPath, buf);
      return tmpPath;
    } catch {
      return null;
    }
  }
}
