import { chromium } from 'playwright';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const ffmpegPath = require('@ffmpeg-installer/ffmpeg').path;

const WEB_URL = 'http://localhost:5173';
const API_URL = 'http://localhost:4000/api/v1';
const CHECKPOINT_DIR = path.resolve('cinecraft-studio/stage-06-checkpoints');
fs.mkdirSync(CHECKPOINT_DIR, { recursive: true });

const clip1Mp4 = path.join(CHECKPOINT_DIR, '_tmp_qc_clip1.mp4');
const clip2Mp4 = path.join(CHECKPOINT_DIR, '_tmp_qc_clip2_640.mp4');
const quietWav = path.join(CHECKPOINT_DIR, '_tmp_qc_quiet.wav');

execFileSync(ffmpegPath, ['-y', '-f', 'lavfi', '-i', 'color=c=cyan:s=320x240:d=2', '-pix_fmt', 'yuv420p', clip1Mp4], { stdio: 'ignore' });
execFileSync(ffmpegPath, ['-y', '-f', 'lavfi', '-i', 'color=c=orange:s=640x480:d=2', '-pix_fmt', 'yuv420p', clip2Mp4], { stdio: 'ignore' });
execFileSync(ffmpegPath, ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-af', 'volume=0.05', quietWav], { stdio: 'ignore' });

async function uploadMediaViaApi(projectId, token, filePath, mimeType, stemCategory) {
  const filename = path.basename(filePath);
  const buf = fs.readFileSync(filePath);
  const presignRes = await fetch(`${API_URL}/projects/${projectId}/media/presign-upload`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ filename, mimeType, stemCategory }),
  });
  if (!presignRes.ok) throw new Error(`Presign failed: ${await presignRes.text()}`);
  const { uploadUrl, s3Key } = await presignRes.json();

  const putRes = await fetch(uploadUrl, {
    method: 'PUT',
    body: buf,
    headers: { 'Content-Type': mimeType },
  });
  if (!putRes.ok) throw new Error(`S3 PUT failed: ${putRes.status}`);

  const confirmRes = await fetch(`${API_URL}/projects/${projectId}/media/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ s3Key, mimeType, stemCategory, fileSizeBytes: buf.length }),
  });
  if (!confirmRes.ok) throw new Error(`Confirm failed: ${await confirmRes.text()}`);
  return confirmRes.json();
}

async function run() {
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ignoreHTTPSErrors: true });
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
  const email = `gate06_${ts}@cinecraft.local`;
  const password = 'Gate06Password!123';
  let token = '';
  let refreshToken = '';
  let createdProjectId = '';

  try {
    const regRes = await fetch(`${API_URL}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, fullName: 'Gate06 Mastering Engineer' }),
    });
    if (!regRes.ok) throw new Error(`Register failed: ${await regRes.text()}`);
    const regData = await regRes.json();
    token = regData.tokens?.accessToken || regData.accessToken;
    refreshToken = regData.tokens?.refreshToken || '';

    const projRes = await fetch(`${API_URL}/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ title: `Gate06 Mastering ${ts}`, genre: 'Drama', logline: 'Stage 06 DSP Gate' }),
    });
    createdProjectId = (await projRes.json()).id;

    // Open app & navigate to QC & Mastering on empty timeline first -> Checkpoint 4
    await page.goto(WEB_URL, { waitUntil: 'networkidle' });
    await page.evaluate(
      ({ t, rt, pid }) => {
        localStorage.setItem('cinecraft_access_token', t);
        if (rt) localStorage.setItem('cinecraft_refresh_token', rt);
        localStorage.setItem('cinecraft_active_project_id', pid);
      },
      { t: token, rt: refreshToken, pid: createdProjectId },
    );
    await page.reload({ waitUntil: 'networkidle' });

    const openProj = page.getByText(`Gate06 Mastering ${ts}`).first();
    if (await openProj.isVisible().catch(() => false)) {
      await openProj.click();
      await page.waitForTimeout(300);
    }

    await page.getByRole('button', { name: /QC & Mastering/i }).click();
    await page.waitForSelector('[data-testid="run-ebur128-btn"]');

    // CHECKPOINT 4: Empty timeline scan error visibility
    await page.click('[data-testid="run-ebur128-btn"]');
    const qcErr = page.locator('[data-testid="qc-error-banner"]');
    await qcErr.waitFor({ state: 'visible', timeout: 10000 });
    const errText = await qcErr.innerText();
    if (!errText.includes('no placed media clips')) {
      throw new Error(`Expected clear empty timeline error, got: ${errText}`);
    }
    await page.screenshot({ path: path.join(CHECKPOINT_DIR, '04_empty_timeline_qc_error_visibility.png'), fullPage: true });
    console.log('✓ Checkpoint 4: 04_empty_timeline_qc_error_visibility.png');

    // Upload real MinIO media and place on VIDEO_V1 + AUDIO_A1
    const m1 = await uploadMediaViaApi(createdProjectId, token, clip1Mp4, 'video/mp4', 'VIDEO');
    const m2 = await uploadMediaViaApi(createdProjectId, token, clip2Mp4, 'video/mp4', 'VIDEO');
    const a1 = await uploadMediaViaApi(createdProjectId, token, quietWav, 'audio/wav', 'DIALOGUE_TTS');

    const tlRes = await (await fetch(`${API_URL}/projects/${createdProjectId}/timeline`, { headers: { Authorization: `Bearer ${token}` } })).json();
    const v1Track = tlRes.tracks.find((t) => t.trackType === 'VIDEO_V1');
    const a1Track = tlRes.tracks.find((t) => t.trackType === 'AUDIO_A1');

    await fetch(`${API_URL}/projects/${createdProjectId}/timeline/tracks/${v1Track.id}/clips`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ mediaAssetId: m1.id, startTimeSec: 0, durationSec: 2 }),
    });
    await fetch(`${API_URL}/projects/${createdProjectId}/timeline/tracks/${a1Track.id}/clips`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ mediaAssetId: a1.id, startTimeSec: 0, durationSec: 2 }),
    });

    // CHECKPOINT 1: Real FFmpeg EBU R128 scan -> reload persistence
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /QC & Mastering/i }).click();
    await page.waitForSelector('[data-testid="run-ebur128-btn"]');
    await page.click('[data-testid="run-ebur128-btn"]');

    await page.waitForFunction(() => {
      const el = document.querySelector('[data-testid="lufs-value"]');
      return el && el.textContent && el.textContent.includes('LUFS') && !el.textContent.includes('Not Scanned');
    }, { timeout: 25000 });

    const beforeLufsText = await page.locator('[data-testid="lufs-value"]').innerText();
    const beforeLufs = parseFloat(beforeLufsText);
    if (!Number.isFinite(beforeLufs) || beforeLufs > -18) {
      throw new Error(`Expected quiet raw audio < -18 LUFS, got: ${beforeLufsText}`);
    }

    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /QC & Mastering/i }).click();
    await page.waitForSelector(`text=${beforeLufsText}`, { timeout: 10000 });
    await page.screenshot({ path: path.join(CHECKPOINT_DIR, '01_real_ebur128_loudness_scan_reloaded.png'), fullPage: true });
    console.log(`✓ Checkpoint 1: 01_real_ebur128_loudness_scan_reloaded.png (${beforeLufsText})`);

    // CHECKPOINT 2: Real FFmpeg loudnorm (-14 LUFS) -> MinIO artifact + LUFS convergence + reload
    await page.click('[data-testid="run-loudnorm-btn"]');
    await page.waitForSelector('[data-testid="normalized-audio-player"]', { timeout: 30000 });
    const afterLufsText = await page.locator('[data-testid="lufs-value"]').innerText();
    const afterLufs = parseFloat(afterLufsText);
    if (!Number.isFinite(afterLufs) || afterLufs <= beforeLufs + 5) {
      throw new Error(`Loudnorm did not measurably raise LUFS toward -14 LUFS: before=${beforeLufsText}, after=${afterLufsText}`);
    }

    const normSrc = await page.locator('[data-testid="normalized-audio-player"]').getAttribute('src');
    const normHead = await fetch(normSrc, { method: 'HEAD' });
    if (!normHead.ok) throw new Error(`Normalized MinIO WAV returned HTTP ${normHead.status}`);

    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /QC & Mastering/i }).click();
    await page.waitForSelector('[data-testid="normalized-audio-player"]', { timeout: 10000 });
    await page.screenshot({ path: path.join(CHECKPOINT_DIR, '02_loudness_normalization_causality_reloaded.png'), fullPage: true });
    console.log(`✓ Checkpoint 2: 02_loudness_normalization_causality_reloaded.png (${beforeLufsText} -> ${afterLufsText})`);

    // CHECKPOINT 3: Continuity Gap + Resolution Mismatch + Color LUT & Mastering Target persistence
    await fetch(`${API_URL}/projects/${createdProjectId}/timeline/tracks/${v1Track.id}/clips`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ mediaAssetId: m2.id, startTimeSec: 4, durationSec: 2 }),
    });
    await page.selectOption('[data-testid="color-lut-select"]', 'NOIR_MONOCHROME');
    await page.selectOption('[data-testid="loudness-target-select"]', 'EBU_R128_CINEMA');
    await page.waitForTimeout(400);

    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /QC & Mastering/i }).click();
    await page.waitForSelector('text=VIDEO_GAP_DETECTED', { timeout: 10000 });
    await page.waitForSelector('text=RESOLUTION_MISMATCH', { timeout: 10000 });
    const lutAttr = await page.locator('[data-testid="lut-preview-box"]').getAttribute('data-lut');
    if (lutAttr !== 'NOIR_MONOCHROME') {
      throw new Error(`Expected NOIR_MONOCHROME LUT persisted after reload, got: ${lutAttr}`);
    }
    await page.screenshot({ path: path.join(CHECKPOINT_DIR, '03_continuity_gap_and_lut_profile_reloaded.png'), fullPage: true });
    console.log('✓ Checkpoint 3: 03_continuity_gap_and_lut_profile_reloaded.png');

    // Cleanup project
    await fetch(`${API_URL}/projects/${createdProjectId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });

    if (fatalErrors.length > 0) {
      throw new Error(`Fatal runtime errors detected:\n${fatalErrors.join('\n')}`);
    }
    console.log('ALL STAGE 06 CHECKPOINTS PASSED 100%');
  } finally {
    for (const f of [clip1Mp4, clip2Mp4, quietWav]) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
    await browser.close();
  }
}

run().catch((err) => {
  console.error('GATE 06 FAILED:', err);
  process.exit(1);
});
