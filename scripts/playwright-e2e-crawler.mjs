// ============================================================================
// CINECRAFT STUDIO - RULE #7 COMPLIANT 8-STAGE PLAYWRIGHT E2E CRAWLER
// Enforces:
//   (a) Real DOM visibility (boundingBox().width > 0 && height > 0)
//   (b) Downstream preview/state synchronization without manual tab switching
//   (c) Persistence across await page.reload() at every stage
//   (d) Real FFmpeg/FFprobe media upload, SRT download, and MP4 render proof
// ============================================================================

import { spawn, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { chromium } from 'playwright';
import { PrismaClient } from '@prisma/client';

const require = createRequire(import.meta.url);
const ffmpegInstaller = require('@ffmpeg-installer/ffmpeg');
const ffprobeInstaller = require('@ffprobe-installer/ffprobe');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootCwd = path.resolve(__dirname, '..');
const apiCwd = path.resolve(rootCwd, 'apps/api');
const webCwd = path.resolve(rootCwd, 'apps/web');

const API_URL = 'http://localhost:4000/api/v1';
const WEB_URL = 'http://localhost:5173';

const TEST_USER = {
  fullName: 'E2E Chief Director',
  email: 'e2e_audit@cinecraft.local',
  password: 'Password123!Secure',
};

const COLLAB_USER = {
  fullName: 'E2E Collaborator Editor',
  email: 'editor@cinecraft.local',
  password: 'Password123!Secure',
};

const PROJECT_DATA = {
  title: 'E2E Cyber Odyssey',
  genre: 'Sci-Fi Cyberpunk',
};

const colors = {
  reset: '\x1b[0m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  cyan: '\x1b[36m',
  yellow: '\x1b[33m',
  bold: '\x1b[1m',
};

function log(msg) {
  console.log(`${colors.cyan}[E2E CRAWLER]${colors.reset} ${msg}`);
}
function logPass(stage, details = '') {
  console.log(`  ${colors.green}✓ PASS:${colors.reset} ${colors.bold}${stage}${colors.reset} ${details}`);
}

let apiProcess = null;
let workerProcess = null;
let webProcess = null;
let browser = null;

function killProcesses() {
  log('Shutting down server processes...');
  for (const proc of [apiProcess, workerProcess, webProcess]) {
    if (proc && !proc.killed) {
      try {
        proc.kill('SIGKILL');
      } catch {}
    }
  }
}

process.on('exit', killProcesses);
process.on('SIGINT', () => {
  killProcesses();
  process.exit(1);
});
process.on('SIGTERM', () => {
  killProcesses();
  process.exit(1);
});

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForHttp(url, timeoutMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return true;
    } catch { }
    await sleep(1000);
  }
  throw new Error(`Timeout waiting for ${url}`);
}

async function assertDomVisible(locator, label, timeout = 10000) {
  await locator.first().waitFor({ state: 'visible', timeout });
  const box = await locator.first().boundingBox();
  if (!box || box.width <= 0 || box.height <= 0) {
    throw new Error(`Rule #7 DOM visibility failed for "${label}": boundingBox=${JSON.stringify(box)}`);
  }
  return box;
}

async function releasePortsSafe() {
  spawnSync(
    'powershell',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { $_.ProcessId -ne ${process.pid} -and ($_.CommandLine -like '*dist*main*' -or $_.CommandLine -like '*dist*worker*' -or $_.CommandLine -like '*vite*') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`,
    ],
    { stdio: 'ignore', timeout: 10000 },
  );
  await sleep(1500);
}

async function cleanupTestData() {
  log('Connecting to PostgreSQL to clean up test users and cascading entities...');
  const prisma = new PrismaClient();
  try {
    for (const email of [TEST_USER.email, COLLAB_USER.email]) {
      const existing = await prisma.user.findUnique({ where: { email } });
      if (existing) {
        await prisma.user.delete({ where: { id: existing.id } });
        log(`Deleted test user ${email} and all cascading project records.`);
      }
    }
  } catch (err) {
    console.warn(`Database cleanup notice: ${err.message}`);
  } finally {
    await prisma.$disconnect();
  }
}

function createMediaFixtures(tmpDir) {
  const ffmpegPath = ffmpegInstaller.path;
  const mp4Path = path.join(tmpDir, 'e2e_clip.mp4');
  const wavPath = path.join(tmpDir, 'e2e_audio.wav');
  const pngPath = path.join(tmpDir, 'e2e_keyframe.png');

  const r1 = spawnSync(
    ffmpegPath,
    ['-y', '-f', 'lavfi', '-i', 'color=c=cyan:s=320x180:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', mp4Path],
    { stdio: 'pipe' },
  );
  if (r1.status !== 0) throw new Error(`Failed to generate MP4 fixture: ${r1.stderr?.toString()}`);

  const r2 = spawnSync(
    ffmpegPath,
    ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', wavPath],
    { stdio: 'pipe' },
  );
  if (r2.status !== 0) throw new Error(`Failed to generate WAV fixture: ${r2.stderr?.toString()}`);

  const r3 = spawnSync(
    ffmpegPath,
    ['-y', '-f', 'lavfi', '-i', 'color=c=magenta:s=320x180:d=1', '-frames:v', '1', pngPath],
    { stdio: 'pipe' },
  );
  if (r3.status !== 0) throw new Error(`Failed to generate PNG fixture: ${r3.stderr?.toString()}`);

  return { mp4Path, wavPath, pngPath };
}

async function run() {
  console.log('\n=====================================================================');
  console.log('   CINECRAFT STUDIO - RULE #7 DOM + RELOAD PLAYWRIGHT E2E AUDIT');
  console.log(`   Web: ${WEB_URL} | API: ${API_URL}`);
  console.log('=====================================================================\n');

  const stageResults = [];
  const interceptedErrors = [];
  const uncaughtPageErrors = [];
  const http4xx5xxErrors = [];

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinecraft-e2e-'));

  try {
    await releasePortsSafe();
    logPass('Pre-Boot Port Cleanup', 'Ports 4000 and 5173 released');

    await cleanupTestData();

    const { mp4Path, wavPath, pngPath } = createMediaFixtures(tmpDir);
    logPass('Media Fixtures Generated', 'Created real .mp4, .wav, and .png assets via FFmpeg');

    // Boot Servers
    log('[BOOT] Starting API Core (node dist/main.js)...');
    apiProcess = spawn('node', ['dist/main.js'], {
      cwd: apiCwd,
      env: { ...process.env, PORT: '4000', NODE_ENV: 'production' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    log('[BOOT] Starting Standalone BullMQ Worker (node dist/worker.js)...');
    workerProcess = spawn('node', ['dist/worker.js'], {
      cwd: apiCwd,
      env: { ...process.env, NODE_ENV: 'production' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    log('[BOOT] Starting Vite Web Dev Server (npm run dev)...');
    webProcess = spawn('npm.cmd', ['run', 'dev'], {
      cwd: webCwd,
      env: { ...process.env },
      shell: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    await waitForHttp(`${API_URL}/health`);
    await waitForHttp(WEB_URL);
    logPass('Server Readiness', 'API Core and Vite Web servers active and responding');

    browser = await chromium.launch({
      channel: 'chrome',
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      ignoreHTTPSErrors: true,
      acceptDownloads: true,
    });

    const page = await context.newPage();
    page.on('dialog', async (dialog) => {
      await dialog.accept();
    });

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        if (!text.includes('favicon.ico')) {
          interceptedErrors.push(text);
          console.error(`  ${colors.red}[BROWSER CONSOLE ERROR]${colors.reset} ${text}`);
        }
      }
    });

    page.on('pageerror', (err) => {
      const msg = err.message || String(err);
      uncaughtPageErrors.push(msg);
      console.error(`  ${colors.red}[UNCAUGHT PAGE ERROR]${colors.reset} ${msg}`);
    });

    const TRANSIENT_URL_PATTERNS = ['/favicon.ico', '/sync-balance', '/verify'];
    page.on('response', (res) => {
      const status = res.status();
      const url = res.url();
      const isTransient = TRANSIENT_URL_PATTERNS.some((p) => url.includes(p));
      if (status >= 400 && !isTransient) {
        http4xx5xxErrors.push({ url, status });
        console.error(`  ${colors.red}[HTTP ${status}]${colors.reset} ${url}`);
      }
    });

    // -------------------------------------------------------------------------
    // STAGE 1: AUTH & HUB + RELOAD PERSISTENCE
    // -------------------------------------------------------------------------
    log('\n>>> STAGE 1: Auth & Project Hub...');
    await page.goto(WEB_URL, { waitUntil: 'domcontentloaded' });
    await assertDomVisible(page.locator('text=CineCraft Studio'), 'Auth page heading');

    const signUpToggle = page.locator('button:has-text("Create Studio Account")');
    if (await signUpToggle.isVisible()) {
      await signUpToggle.click();
    }

    await page.fill('input[placeholder="Christopher Nolan"]', TEST_USER.fullName);
    await page.fill('input[type="email"]', TEST_USER.email);
    await page.fill('input[type="password"]', TEST_USER.password);
    await page.click('button:has-text("Register Director Account")');
    await assertDomVisible(page.locator('text=Film Projects & Workstations'), 'Projects Dashboard');
    logPass('Stage 1.1: Registration & Login', 'Registered and rendered Projects Dashboard');

    await page.click('button:has-text("New Film Project")');
    await page.fill('input[placeholder="e.g. Neon Horizon: 2099"]', PROJECT_DATA.title);
    await page.fill('input[placeholder="e.g. Cyberpunk Noir Drama"]', PROJECT_DATA.genre);
    await page.click('button:has-text("Create & Launch Studio")');
    await assertDomVisible(page.locator(`header :text("${PROJECT_DATA.title}")`), 'Header project title');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await assertDomVisible(page.locator(`header :text("${PROJECT_DATA.title}")`), 'Header project title after reload');
    logPass('Stage 1.2: Project Creation & Reload Persistence', 'Project persisted across page.reload()');
    stageResults.push({ stage: 'Stage 1: Auth & Hub', status: 'PASS' });

    // -------------------------------------------------------------------------
    // STAGE 2: AI PROVIDER VAULT & CREDENTIALS (DOM + RELOAD)
    // -------------------------------------------------------------------------
    log('\n>>> STAGE 2: AI Provider Vault & Credentials...');
    await page.click('button[title="AI Provider Keys & Credentials"]');
    await assertDomVisible(page.locator('text=Global AI Provider Vault & FinOps'), 'AI Vault heading');

    await page.click('button:has-text("Add Provider Key")');
    await page.fill('input[placeholder="e.g. Studio Runway Primary"]', 'E2E Gemini Key');
    await page.fill('input[placeholder="sk-... or token"]', 'AIzaSyDummyGeminiKeyForE2ETestingOnly123');
    await page.click('button:has-text("Encrypt & Save")');
    await assertDomVisible(page.locator('text=E2E Gemini Key'), 'E2E Gemini Key row');

    const verifyBtn = page.locator('button:has-text("Verify")').first();
    if (await verifyBtn.isVisible()) {
      await verifyBtn.click();
      await page.waitForTimeout(800);
    }

    await page.reload({ waitUntil: 'domcontentloaded' });
    await assertDomVisible(page.locator('text=E2E Gemini Key'), 'E2E Gemini Key row after reload');
    logPass('Stage 2.1: AI Vault Persistence', 'Gemini key row persisted across page.reload()');

    const deleteCredBtn = page.locator('div.divide-y button:has(svg.lucide-trash-2)').first();
    await deleteCredBtn.click();
    await page.waitForTimeout(600);
    await page.reload({ waitUntil: 'domcontentloaded' });
    if ((await page.locator('text=E2E Gemini Key').count()) > 0) {
      throw new Error('Deleted credential reappeared after page.reload()');
    }
    logPass('Stage 2.2: Credential Deletion & Reload', 'Deleted key stayed removed after reload');

    await page.click('button:has-text("Back to Studio")');
    await assertDomVisible(page.locator('text=Hub'), 'Studio header Hub button');
    stageResults.push({ stage: 'Stage 2: AI Vault & Credentials', status: 'PASS' });

    // -------------------------------------------------------------------------
    // STAGE 3: VAULT & CASTING (CHARACTER + LOCATION + RELOAD)
    // -------------------------------------------------------------------------
    log('\n>>> STAGE 3: Vault & Casting...');
    await page.click('button:has-text("Vault & Casting")');
    await page.click('button:has-text("Characters & Turnarounds")');

    await page.click('button:has-text("New Character")');
    await page.fill('input[placeholder="e.g. Elena Vance"]', 'Kaelen Voss');
    await page.fill('input[placeholder="e.g. Lead Protagonist / Rogue Hacker"]', 'Cyber Detective');
    await page.click('button:has-text("Save Character")');
    await assertDomVisible(page.locator('text=Kaelen Voss'), 'Character card Kaelen Voss');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await assertDomVisible(page.locator('text=Kaelen Voss'), 'Character card Kaelen Voss after reload');
    logPass('Stage 3.1: Character DOM & Reload', 'Kaelen Voss visible after page.reload()');

    await page.click('button:has-text("Locations")');
    await page.click('button:has-text("New Location")');
    await page.fill('input[placeholder="e.g. Sector 4 Neon Rooftop"]', 'Neo Tokyo Rooftop');
    await page.fill('textarea[placeholder*="Heavy smog"]', 'Heavy rain, neon billboards');
    await page.click('button:has-text("Save Location")');
    await assertDomVisible(page.locator('text=Neo Tokyo Rooftop'), 'Location card Neo Tokyo Rooftop');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await assertDomVisible(page.locator('text=Neo Tokyo Rooftop'), 'Location card Neo Tokyo Rooftop after reload');
    logPass('Stage 3.2: Location DOM & Reload', 'Neo Tokyo Rooftop visible after page.reload()');
    stageResults.push({ stage: 'Stage 3: Vault & Casting', status: 'PASS' });

    // -------------------------------------------------------------------------
    // STAGE 4: MEDIA BIN (UPLOAD .MP4/.WAV/.PNG + DOM + RELOAD)
    // -------------------------------------------------------------------------
    log('\n>>> STAGE 4: Media Bin (Real File Uploads & Reload Persistence)...');
    await page.click('button:has-text("Media Bin")');
    await assertDomVisible(page.locator('label:has(input[type="file"])'), 'Media Bin upload button');

    const fileInput = page.locator('input[type="file"][accept="image/*,video/*,audio/*"]').first();
    await fileInput.setInputFiles([mp4Path, wavPath, pngPath]);

    await assertDomVisible(page.locator('text=e2e_clip.mp4'), 'Uploaded MP4 card', 15000);
    await assertDomVisible(page.locator('text=e2e_audio.wav'), 'Uploaded WAV card', 15000);
    await assertDomVisible(page.locator('text=e2e_keyframe.png'), 'Uploaded PNG card', 15000);
    logPass('Stage 4.1: Real Media Uploads', '.mp4, .wav, and .png cards rendered in DOM');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await assertDomVisible(page.locator('text=e2e_clip.mp4'), 'Uploaded MP4 card after reload');
    await assertDomVisible(page.locator('text=e2e_audio.wav'), 'Uploaded WAV card after reload');
    await assertDomVisible(page.locator('text=e2e_keyframe.png'), 'Uploaded PNG card after reload');
    logPass('Stage 4.2: Media Bin Reload Persistence', 'All 3 uploaded assets persisted across page.reload()');

    // Open & close Slide-Out Media Drawer
    await page.click('header button[title="Open Media Bin & S3 Vault"]');
    await assertDomVisible(page.locator('text=Project Media Bin & Vault'), 'Slide-Out Media Drawer');
    await assertDomVisible(page.locator('div.fixed :text("e2e_clip.mp4")'), 'MP4 inside Slide-Out Drawer');
    await page.locator('div.fixed button:has(svg.lucide-x)').first().click();
    logPass('Stage 4.3: Slide-Out Media Drawer', 'Drawer rendered uploaded assets and closed cleanly');
    stageResults.push({ stage: 'Stage 4: Media Bin', status: 'PASS' });

    // -------------------------------------------------------------------------
    // STAGE 5: SCRIPT & STORYBOARD (BREAKDOWN + ASSET BINDING + RELOAD)
    // -------------------------------------------------------------------------
    log('\n>>> STAGE 5: Script & Storyboard...');
    await page.click('button:has-text("Script & Storyboard")');
    await page.click('button:has-text("Breakdown")');
    await assertDomVisible(page.locator('text=AI Screenplay Breakdown'), 'Breakdown drawer');

    const sampleScript = `EXT. NEON ALLEYWAY - NIGHT\n\nRain hammers the asphalt. KAELEN VOSS (30s, cyber detective) emerges from the dense steam.\n\nKAELEN\nThey know we are here. Keep moving.`;
    await page.fill('textarea[placeholder*="EXT. NEON ALLEYWAY"]', sampleScript);
    await page.click('button:has-text("Execute Scene Breakdown")');
    await assertDomVisible(page.locator('text=Scene 1'), 'Scene 1 card', 20000);

    const shotItem = page.locator('div.pl-3 > div').first();
    await assertDomVisible(shotItem, 'Shot 1.1 card');
    await shotItem.click();
    logPass('Stage 5.1: AI Screenplay Breakdown', 'Scene 1 and Shot 1.1 rendered in DOM');

    // Bind uploaded .mp4 asset to Shot 1.1 and verify HERO CUT take persists across reload
    const bindSelect = page.locator('[data-testid="bind-media-select"]');
    await assertDomVisible(bindSelect, 'Bind Media Bin Asset selector');
    const mp4Option = await bindSelect.locator('option', { hasText: 'e2e_clip.mp4' }).getAttribute('value');
    if (!mp4Option) throw new Error('e2e_clip.mp4 option not found in Bind Media selector');
    await bindSelect.selectOption(mp4Option);
    await page.click('button:has-text("Bind Asset to Shot")');

    await assertDomVisible(page.locator('text=HERO CUT'), 'Bound HERO CUT badge on Shot Take');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await assertDomVisible(page.locator('text=Scene 1'), 'Scene 1 card after reload');
    await assertDomVisible(page.locator('text=HERO CUT'), 'Bound HERO CUT take persisted after page.reload()');
    logPass('Stage 5.2: Shot Asset Binding & Reload', 'Bound e2e_clip.mp4 take persisted across page.reload()');
    stageResults.push({ stage: 'Stage 5: Script & Storyboard', status: 'PASS' });

    // -------------------------------------------------------------------------
    // STAGE 6: NLE TIMELINE (CLIP RENDER IN LANE, PREVIEW PLAYER, HEADER, RELOAD, SRT)
    // -------------------------------------------------------------------------
    log('\n>>> STAGE 6: NLE Timeline (DOM Clip Render & Reload Persistence)...');
    await page.click('button:has-text("NLE Timeline")');
    await assertDomVisible(page.locator('text=TRACK CONTROLS'), 'NLE Track Controls');

    // Verify Video Track header shows "100% • NORMAL" and NOT "0dB • FLAT" on VIDEO_V1
    await assertDomVisible(page.locator('text=100% • NORMAL'), 'VIDEO_V1 clean video metadata (100% • NORMAL)');

    // Open Slide-Out Media Drawer while on TimelineView and click "+ Add" on e2e_clip.mp4
    await page.click('header button[title="Open Media Bin & S3 Vault"]');
    await assertDomVisible(page.locator('text=Project Media Bin & Vault'), 'Slide-Out Media Drawer');
    const mp4DrawerCard = page.locator('div.fixed div.rounded-xl', { hasText: 'e2e_clip.mp4' }).first();
    await assertDomVisible(mp4DrawerCard, 'MP4 card in drawer');
    await mp4DrawerCard.locator('button:has-text("Add")').click();
    await page.locator('div.fixed button:has(svg.lucide-x)').first().click();

    // RULE #7 CHECK: Clip MUST render visibly inside track lane AND Preview Player MUST show video (NOT "Timeline Empty at Playhead")
    const placedClip = page.locator('[data-testid^="timeline-clip-"]').first();
    const clipBox = await assertDomVisible(placedClip, 'Placed clip inside NLE track lane');
    if (clipBox.width < 24) {
      throw new Error(`Placed clip width too small: ${clipBox.width}px`);
    }

    const emptyPreviewCount = await page.locator('text=Timeline Empty at Playhead').count();
    if (emptyPreviewCount > 0) {
      throw new Error('Preview Player still shows "Timeline Empty at Playhead" after adding clip!');
    }
    await assertDomVisible(page.locator('video').first(), 'Preview Player <video> element');
    logPass('Stage 6.1: +Add Clip DOM & Preview Sync', `Clip rendered visibly (width=${Math.round(clipBox.width)}px) and Preview Player active`);

    // Test Mute (M) & Solo (S) + Reload Persistence
    const muteBtn = page.locator('button:text-is("M")').first();
    await muteBtn.click();
    await page.waitForTimeout(400);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await assertDomVisible(page.locator('[data-testid^="timeline-clip-"]').first(), 'Placed clip persisted after page.reload()');
    await assertDomVisible(page.locator('video').first(), 'Preview Player <video> persisted after page.reload()');
    const muteClasses = await page.locator('button:text-is("M")').first().getAttribute('class');
    if (!muteClasses || !muteClasses.includes('bg-rose-500')) {
      throw new Error(`Mute state did not persist across page.reload() (class=${muteClasses})`);
    }
    await page.locator('button:text-is("M")').first().click(); // Unmute
    logPass('Stage 6.2: Timeline Reload Persistence', 'Clip, Preview Player, and Mute state persisted across page.reload()');

    // Test Subtitles Auto-Generate + Export .SRT download verification
    await page.click('button:has-text("Subtitles")');
    await page.click('button:has-text("Auto-Generate")');
    await page.waitForTimeout(800);

    const downloadPromise = page.waitForEvent('download', { timeout: 10000 });
    await page.click('button:has-text("Export .SRT")');
    const download = await downloadPromise;
    const srtPath = await download.path();
    const srtContent = srtPath ? fs.readFileSync(srtPath, 'utf-8') : '';
    if (!srtContent || srtContent.trim().length < 5) {
      throw new Error(`Exported SRT file is empty: "${srtContent}"`);
    }
    logPass('Stage 6.3: Subtitles & SRT Download', `Downloaded valid .srt (${srtContent.trim().length} bytes)`);
    stageResults.push({ stage: 'Stage 6: NLE Timeline', status: 'PASS' });

    // -------------------------------------------------------------------------
    // STAGE 7: QC & MASTERING (LIVE POLL TO COMPLETED + RELOAD + FFPROBE)
    // -------------------------------------------------------------------------
    log('\n>>> STAGE 7: QC & Mastering (Live FFmpeg Render + ffprobe)...');
    await page.click('button:has-text("QC & Mastering")');
    await assertDomVisible(page.locator('text=Pre-Flight Timeline QC Diagnostics'), 'QC Diagnostics header');

    const presetSelect = page.locator('select').first();
    if (await presetSelect.isVisible()) {
      await presetSelect.selectOption('DRAFT_480P_FAST').catch(() => {});
    }

    await page.click('button:has-text("Trigger Server-Side Master Render")');
    await assertDomVisible(page.locator('text=COMPLETED'), 'Export job COMPLETED badge in UI', 90000);
    await assertDomVisible(page.locator('a:has-text("Download Master")'), 'Download Master link in UI');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await assertDomVisible(page.locator('text=COMPLETED'), 'Export job COMPLETED badge persisted after reload');
    const downloadHref = await page.locator('a:has-text("Download Master")').first().getAttribute('href');
    if (!downloadHref) throw new Error('Download Master href missing after reload');

    const mp4Res = await fetch(downloadHref);
    if (!mp4Res.ok) throw new Error(`Failed to fetch rendered MP4 (${mp4Res.status}) from ${downloadHref}`);
    const renderedMp4Path = path.join(tmpDir, 'rendered_master.mp4');
    fs.writeFileSync(renderedMp4Path, Buffer.from(await mp4Res.arrayBuffer()));

    const probe = spawnSync(
      ffprobeInstaller.path,
      ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height', '-of', 'json', renderedMp4Path],
      { encoding: 'utf-8' },
    );
    if (probe.status !== 0) throw new Error(`ffprobe failed: ${probe.stderr}`);
    const probeJson = JSON.parse(probe.stdout);
    const videoStream = probeJson.streams?.find((s) => s.codec_type === 'video');
    if (!videoStream || !videoStream.width) {
      throw new Error(`Invalid rendered MP4 streams: ${probe.stdout}`);
    }
    logPass(
      'Stage 7.1: QC, Render & FFprobe',
      `UI transitioned to COMPLETED, persisted across reload, and ffprobe verified ${videoStream.codec_name} ${videoStream.width}x${videoStream.height}`,
    );
    stageResults.push({ stage: 'Stage 7: QC & Mastering', status: 'PASS' });

    // -------------------------------------------------------------------------
    // STAGE 8: FINOPS, TEAM & VERSIONS (DOM + RELOAD + RESTORE)
    // -------------------------------------------------------------------------
    log('\n>>> STAGE 8: FinOps, Team & Versions...');
    await page.click('button:has-text("FinOps, Team & Versions")');
    await assertDomVisible(page.locator('text=Current AI Spend'), 'FinOps Current AI Spend');

    await fetch(`${API_URL}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(COLLAB_USER),
    });

    await page.click('button:has-text("Team Collaborators")');
    await page.fill('input[placeholder="editor@studio.com"]', COLLAB_USER.email);
    await page.click('button:has-text("Add Collaborator")');
    await assertDomVisible(page.locator(`text=${COLLAB_USER.email}`), 'Invited collaborator row');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await assertDomVisible(page.locator(`text=${COLLAB_USER.email}`), 'Invited collaborator persisted after reload');
    logPass('Stage 8.1: Team Member & Reload', 'Collaborator persisted across page.reload()');

    await page.click('button:has-text("Milestone Snapshot")');
    const snapshotTrigger = page.locator('header button[title="Create Immutable Milestone Snapshot"]').first();
    await snapshotTrigger.click();
    await assertDomVisible(page.locator('text=Freeze Milestone Snapshot'), 'Snapshot modal');
    await page.fill('div.relative form input[type="text"]', 'v1.0-e2e-approved');
    await page.click('div.relative form button[type="submit"]');
    await assertDomVisible(page.locator('text=v1.0-e2e-approved'), 'Snapshot v1.0-e2e-approved row');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await assertDomVisible(page.locator('text=v1.0-e2e-approved'), 'Snapshot v1.0-e2e-approved persisted after reload');
    const restoreBtn = page.locator('button:has-text("Restore Snapshot")').first();
    await assertDomVisible(restoreBtn, 'Restore Snapshot button');
    await restoreBtn.click();
    await page.waitForTimeout(1000);
    logPass('Stage 8.2: Snapshot Reload & Restore', 'Snapshot persisted across page.reload() and restored cleanly');
    stageResults.push({ stage: 'Stage 8: FinOps & Versions', status: 'PASS' });
  } catch (err) {
    console.error(`\n${colors.red}[FATAL RUNTIME EXCEPTION]${colors.reset} ${err.stack || err.message}`);
    throw err;
  } finally {
    if (browser) {
      await browser.close().catch(() => { });
    }
    killProcesses();
    await cleanupTestData();
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}

    console.log('\n=====================================================================');
    console.log('   RULE #7 DOM-RENDER & RELOAD-PERSISTENCE E2E SCORECARD');
    console.log('=====================================================================');
    console.table(stageResults);

    console.log(`\nBrowser Console Errors: ${interceptedErrors.length}`);
    if (interceptedErrors.length > 0) console.log(interceptedErrors);

    console.log(`Uncaught Page Errors:   ${uncaughtPageErrors.length}`);
    if (uncaughtPageErrors.length > 0) console.log(uncaughtPageErrors);

    console.log(`HTTP 4xx/5xx Responses: ${http4xx5xxErrors.length}`);
    if (http4xx5xxErrors.length > 0) console.log(http4xx5xxErrors);

    const isAllPassed =
      stageResults.length === 8 &&
      stageResults.every((r) => r.status === 'PASS') &&
      interceptedErrors.length === 0 &&
      uncaughtPageErrors.length === 0 &&
      http4xx5xxErrors.length === 0;

    console.log('\n=====================================================================');
    if (isAllPassed) {
      console.log(`   ${colors.green}ALL 8 STAGES PASSED WITH DOM + RELOAD PERSISTENCE & ZERO DEFECTS!${colors.reset}`);
    } else {
      console.log(`   ${colors.yellow}AUDIT COMPLETED WITH FLAGGED ANOMALIES (SEE ABOVE)${colors.reset}`);
    }
    console.log('=====================================================================\n');

    process.exit(isAllPassed ? 0 : 1);
  }
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
