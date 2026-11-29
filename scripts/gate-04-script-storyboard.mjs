import { chromium } from 'playwright';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const ffmpegPath = require('@ffmpeg-installer/ffmpeg').path;

const WEB_URL = 'http://localhost:5173';
const API_URL = 'http://localhost:4000/api/v1';
const CHECKPOINT_DIR = path.resolve('cinecraft-studio/stage-04-checkpoints');
fs.mkdirSync(CHECKPOINT_DIR, { recursive: true });

const take1Mp4 = path.join(CHECKPOINT_DIR, '_tmp_take1_bridge.mp4');
const take2Mp4 = path.join(CHECKPOINT_DIR, '_tmp_take2_bridge.mp4');

execFileSync(ffmpegPath, ['-y', '-f', 'lavfi', '-i', 'color=c=cyan:s=320x240:d=2', '-pix_fmt', 'yuv420p', take1Mp4], { stdio: 'ignore' });
execFileSync(ffmpegPath, ['-y', '-f', 'lavfi', '-i', 'color=c=magenta:s=320x240:d=1.5', '-pix_fmt', 'yuv420p', take2Mp4], { stdio: 'ignore' });

async function run() {
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    ignoreHTTPSErrors: true,
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const page = await context.newPage();

  const fatalErrors = [];
  page.on('pageerror', (err) => fatalErrors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      if (!txt.includes('400')) {
        fatalErrors.push(`console.error: ${txt}`);
      }
    }
  });
  page.on('response', (res) => {
    if (res.status() >= 500) {
      fatalErrors.push(`HTTP ${res.status()} on ${res.url()}`);
    }
  });

  const ts = Date.now();
  const email = `gate04_${ts}@cinecraft.local`;
  const password = 'Gate04Password!123';
  let token = '';
  let refreshToken = '';
  let createdProjectId = '';
  let charId = '';
  let locId = '';

  try {
    // 1. Register & create project + Vault Character & Location
    const regRes = await fetch(`${API_URL}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, fullName: 'Gate04 Director' }),
    });
    if (!regRes.ok) throw new Error(`Register failed: ${regRes.status} ${await regRes.text()}`);
    const regData = await regRes.json();
    token = regData.tokens?.accessToken || regData.accessToken;
    refreshToken = regData.tokens?.refreshToken || '';

    const projRes = await fetch(`${API_URL}/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        title: `Gate04 Storyboard ${ts}`,
        genre: 'Sci-Fi Noir',
        logline: 'Stage 04 Script & Storyboard verification',
      }),
    });
    if (!projRes.ok) throw new Error(`Create project failed: ${projRes.status} ${await projRes.text()}`);
    createdProjectId = (await projRes.json()).id;

    const charRes = await fetch(`${API_URL}/vaults/characters`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        name: 'Elena Vance',
        role: 'Lead Detective',
        promptTags: 'Cyberpunk detective, rain-soaked trench coat',
      }),
    });
    charId = (await charRes.json()).id;

    const locRes = await fetch(`${API_URL}/vaults/locations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        name: 'Neon Bridge',
        atmosphere: 'Heavy fog, glowing cyan holograms',
        promptTags: 'neon bridge, wet asphalt, volumetric mist',
      }),
    });
    locId = (await locRes.json()).id;

    // 2. Open app & navigate to Script & Storyboard
    await page.goto(WEB_URL, { waitUntil: 'networkidle' });
    await page.evaluate(
      ({ t, rt, pid }) => {
        localStorage.setItem('cinecraft_access_token', t);
        if (rt) localStorage.setItem('cinecraft_refresh_token', rt);
        localStorage.setItem('cinecraft_active_project_id', pid);
        localStorage.setItem('cinecraft_prompt_raw_mode', 'false');
      },
      { t: token, rt: refreshToken, pid: createdProjectId },
    );
    await page.reload({ waitUntil: 'networkidle' });

    const openProj = page.getByText(`Gate04 Storyboard ${ts}`).first();
    if (await openProj.isVisible().catch(() => false)) {
      await openProj.click();
      await page.waitForTimeout(400);
    }

    await page.getByRole('button', { name: /Script & Storyboard/i }).click();
    await page.waitForSelector('[data-testid="breakdown-open-btn"]');

    // CHECKPOINT 4 (first, while user has no AI key): Missing key triggers MissingCredentialModal or breakdown-error
    await page.click('[data-testid="breakdown-open-btn"]');
    await page.fill('[data-testid="breakdown-script-input"]', 'EXT. جسر النيون - NIGHT\nELENA walks across the Neon Bridge in heavy rain.');
    await page.click('[data-testid="breakdown-submit-btn"]');

    await page.waitForFunction(() => {
      const err = document.querySelector('[data-testid="breakdown-error"]');
      const modal = document.body.innerText.includes('Missing AI Provider') || document.body.innerText.includes('API Key');
      return (err && err.textContent && err.textContent.length > 0) || modal;
    }, { timeout: 15000 });
    await page.screenshot({ path: path.join(CHECKPOINT_DIR, '04_missing_key_or_invalid_error.png'), fullPage: true });
    console.log('✓ Checkpoint 4: 04_missing_key_or_invalid_error.png');

    // Close modal/drawer if open
    const closeBtns = page.locator('button:has-text("Cancel"), button:has-text("Dismiss"), button:has-text("Later"), button:has-text("Close")');
    const countClose = await closeBtns.count();
    for (let i = 0; i < countClose; i++) {
      if (await closeBtns.nth(i).isVisible().catch(() => false)) {
        await closeBtns.nth(i).click().catch(() => {});
      }
    }

    // Create real Scene & Shot linked to Vault Character & Location -> reload -> Checkpoint 1
    const sceneRes = await fetch(`${API_URL}/projects/${createdProjectId}/scenes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        sceneNumber: 1,
        heading: 'EXT. NEON BRIDGE (جسر النيون) - NIGHT',
        visualDescription: 'Elena Vance crosses the wet Neon Bridge under cyan holograms.',
        dialogue: 'ELENA: Keep moving.',
        targetDurationSec: 12,
        characterId: charId,
        locationId: locId,
      }),
    });
    if (!sceneRes.ok) throw new Error(`Create scene failed: ${await sceneRes.text()}`);
    const sceneData = await sceneRes.json();

    const shotRes = await fetch(`${API_URL}/scenes/${sceneData.id}/shots`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        shotOrder: 1,
        segmentLabel: '1A: Wide Establishing Bridge',
        durationSec: 6,
        cameraMovement: 'Slow Dolly Push-In',
        cameraAngle: 'WIDE_ESTABLISHING',
        screenPosition: 'CENTER',
        eyelineDirection: 'CAMERA_DIRECT',
        emotionDirection: 'Focused resolve',
        refinedPrompt: 'Elena Vance walks across the neon-lit bridge in torrential rain.',
      }),
    });
    if (!shotRes.ok) throw new Error(`Create shot failed: ${await shotRes.text()}`);

    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /Script & Storyboard/i }).click();
    await page.waitForSelector('text=1A: Wide Establishing Bridge', { timeout: 10000 });
    await page.screenshot({ path: path.join(CHECKPOINT_DIR, '01_screenplay_breakdown_reloaded.png'), fullPage: true });
    console.log('✓ Checkpoint 1: 01_screenplay_breakdown_reloaded.png');

    // CHECKPOINT 2: Prompt Compiler (Vault tokens), Raw Direct mode + Save Prompt + Google Flow Copy Prompt
    await page.waitForSelector('[data-testid="compiled-tokens-badge"]', { timeout: 10000 });
    const tokensText = await page.locator('[data-testid="compiled-tokens-badge"]').innerText();
    if (!tokensText.includes('Elena Vance') || !tokensText.includes('Neon Bridge')) {
      throw new Error(`Expected Vault tokens Elena Vance & Neon Bridge in Prompt Compiler, got: ${tokensText}`);
    }

    await page.click('[data-testid="prompt-mode-raw"]');
    await page.fill('[data-testid="shot-prompt-textarea"]', 'Edited raw prompt for Google Flow Veo shot 1A.');
    await page.click('[data-testid="save-prompt-btn"]');
    await page.waitForTimeout(600);

    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /Script & Storyboard/i }).click();
    await page.waitForSelector('[data-testid="shot-prompt-textarea"]', { timeout: 10000 });
    const savedPromptVal = await page.locator('[data-testid="shot-prompt-textarea"]').inputValue();
    if (!savedPromptVal.includes('Edited raw prompt for Google Flow')) {
      throw new Error(`Prompt edit did not persist across reload. Got: ${savedPromptVal}`);
    }

    const providerOpts = await page.locator('[data-testid="storyboard-provider-select"]').innerText();
    if (!providerOpts.includes('Google Flow / Manual Upload')) {
      throw new Error(`Missing Google Flow option in provider select: ${providerOpts}`);
    }
    await page.click('[data-testid="copy-shot-prompt-btn"]');
    await page.waitForSelector('text=Copied!', { timeout: 5000 });
    await page.screenshot({ path: path.join(CHECKPOINT_DIR, '02_prompt_compiler_and_copy_flow.png'), fullPage: true });
    console.log('✓ Checkpoint 2: 02_prompt_compiler_and_copy_flow.png');

    // CHECKPOINT 3: Upload/Bind two real .mp4 takes -> switch active take in Multi-Take A/B Studio -> reload
    await page.setInputFiles('[data-testid="upload-shot-video-input"]', take1Mp4);
    await page.waitForSelector('[data-testid="take-card"]', { timeout: 15000 });
    await page.setInputFiles('[data-testid="upload-shot-video-input"]', take2Mp4);
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="take-card"]').length >= 2, { timeout: 15000 });

    // Switch active Hero take to the non-active one
    const firstInactiveBtn = page.locator('[data-testid="activate-take-btn"]').first();
    const targetTakeLabel = await firstInactiveBtn.locator('..').locator('span').first().innerText();
    await firstInactiveBtn.click();
    await page.waitForTimeout(600);

    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /Script & Storyboard/i }).click();
    await page.waitForSelector('[data-testid="hero-cut-badge"]', { timeout: 10000 });

    const heroCardText = await page
      .locator('[data-testid="take-card"]', { has: page.locator('[data-testid="hero-cut-badge"]') })
      .innerText();
    if (!heroCardText.includes(targetTakeLabel)) {
      throw new Error(`Switched Hero Take "${targetTakeLabel}" did not persist across reload. Active card: ${heroCardText}`);
    }
    const videoSrc = await page.locator('[data-testid="take-card"] video').first().getAttribute('src');
    if (!videoSrc) throw new Error('Bound video take missing <video src>');
    const headRes = await fetch(videoSrc, { method: 'HEAD' });
    if (!headRes.ok) throw new Error(`Bound video MinIO URL returned ${headRes.status}`);

    await page.screenshot({ path: path.join(CHECKPOINT_DIR, '03_google_flow_bind_and_ab_takes_reloaded.png'), fullPage: true });
    console.log('✓ Checkpoint 3: 03_google_flow_bind_and_ab_takes_reloaded.png');

    // Cleanup all E2E DB rows & MinIO objects (unlink/delete project first or delete takes then media)
    const mediaList = await (await fetch(`${API_URL}/projects/${createdProjectId}/media`, { headers: { Authorization: `Bearer ${token}` } })).json().catch(() => []);
    await fetch(`${API_URL}/projects/${createdProjectId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (charId) await fetch(`${API_URL}/vaults/characters/${charId}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
    if (locId) await fetch(`${API_URL}/vaults/locations/${locId}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
    console.log(`Cleaned up project ${createdProjectId} (${Array.isArray(mediaList) ? mediaList.length : 0} media records).`);

    if (fatalErrors.length > 0) {
      throw new Error(`Fatal runtime errors detected:\n${fatalErrors.join('\n')}`);
    }
    console.log('ALL STAGE 04 CHECKPOINTS PASSED 100%');
  } finally {
    for (const f of [take1Mp4, take2Mp4]) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
    await browser.close();
  }
}

run().catch((err) => {
  console.error('GATE 04 FAILED:', err);
  process.exit(1);
});
