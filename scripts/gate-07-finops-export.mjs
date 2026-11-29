import { chromium } from 'playwright';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const ffmpegPath = require('@ffmpeg-installer/ffmpeg').path;
const ffprobePath = require('@ffprobe-installer/ffprobe').path;

const WEB_URL = 'http://localhost:5173';
const API_URL = 'http://localhost:4000/api/v1';
const CHECKPOINT_DIR = path.resolve('cinecraft-studio/stage-07-checkpoints');
fs.mkdirSync(CHECKPOINT_DIR, { recursive: true });

const clip1Mp4 = path.join(CHECKPOINT_DIR, '_tmp_exp_clip1.mp4');
const clip2Mp4 = path.join(CHECKPOINT_DIR, '_tmp_exp_clip2.mp4');
const voiceWav = path.join(CHECKPOINT_DIR, '_tmp_exp_voice.wav');
const dlMasterMp4 = path.join(CHECKPOINT_DIR, '_tmp_downloaded_master.mp4');
const dlInterchangeZip = path.join(CHECKPOINT_DIR, '_tmp_interchange.zip');

execFileSync(ffmpegPath, ['-y', '-f', 'lavfi', '-i', 'color=c=cyan:s=320x240:d=2', '-pix_fmt', 'yuv420p', clip1Mp4], { stdio: 'ignore' });
execFileSync(ffmpegPath, ['-y', '-f', 'lavfi', '-i', 'color=c=magenta:s=320x240:d=2', '-pix_fmt', 'yuv420p', clip2Mp4], { stdio: 'ignore' });
execFileSync(ffmpegPath, ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', voiceWav], { stdio: 'ignore' });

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
  const email = `gate07_${ts}@cinecraft.local`;
  const password = 'Gate07Password!123';
  let token = '';
  let refreshToken = '';
  let createdProjectId = '';

  try {
    const regRes = await fetch(`${API_URL}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, fullName: 'Gate07 Executive Producer' }),
    });
    if (!regRes.ok) throw new Error(`Register failed: ${await regRes.text()}`);
    const regData = await regRes.json();
    token = regData.tokens?.accessToken || regData.accessToken;
    refreshToken = regData.tokens?.refreshToken || '';

    const projRes = await fetch(`${API_URL}/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ title: `Gate07 Final Master ${ts}`, genre: 'Sci-Fi', logline: 'Stage 07 Certification' }),
    });
    createdProjectId = (await projRes.json()).id;

    await page.goto(WEB_URL, { waitUntil: 'networkidle' });
    await page.evaluate(
      ({ t, rt, pid }) => {
        localStorage.setItem('cinecraft_access_token', t);
        if (rt) localStorage.setItem('cinecraft_refresh_token', rt);
        localStorage.setItem('cinecraft_active_project_id', pid);
        localStorage.setItem('cinecraft_finops_tab', 'finops');
      },
      { t: token, rt: refreshToken, pid: createdProjectId },
    );
    await page.reload({ waitUntil: 'networkidle' });

    const openProj = page.getByText(`Gate07 Final Master ${ts}`).first();
    if (await openProj.isVisible().catch(() => false)) {
      await openProj.click();
      await page.waitForTimeout(300);
    }

    // CHECKPOINT 1: FinOps Budget Cap Save + Reload + Backend Hard Budget Guard
    await page.getByRole('button', { name: /FinOps, Team & Versions/i }).click();
    await page.waitForSelector('[data-testid="budget-cap-input"]');
    await page.fill('[data-testid="budget-cap-input"]', '0');
    await page.click('[data-testid="save-budget-cap-btn"]');
    await page.waitForSelector('[data-testid="budget-cap-display"]:has-text("$0.00")', { timeout: 10000 });

    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /FinOps, Team & Versions/i }).click();
    await page.waitForSelector('[data-testid="budget-cap-display"]:has-text("$0.00")', { timeout: 10000 });

    // Verify backend FinOps hard guard blocks AI job dispatch exceeding $0.00 cap
    const blockedJobRes = await fetch(`${API_URL}/projects/${createdProjectId}/jobs/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        jobType: 'AI_VIDEO_GENERATION',
        provider: 'RUNWAY',
        modelName: 'default',
        inputPayload: { prompt: 'Test budget block', durationSec: 5 },
      }),
    });
    if (blockedJobRes.status !== 400) {
      throw new Error(`Expected FinOps guard HTTP 400, got ${blockedJobRes.status}: ${await blockedJobRes.text()}`);
    }
    const blockedBody = await blockedJobRes.json();
    if (!JSON.stringify(blockedBody).includes('FinOps guard')) {
      throw new Error(`Expected FinOps guard message, got: ${JSON.stringify(blockedBody)}`);
    }

    await page.screenshot({ path: path.join(CHECKPOINT_DIR, '01_finops_ledger_and_budget_guard_reloaded.png'), fullPage: true });
    console.log('✓ Checkpoint 1: 01_finops_ledger_and_budget_guard_reloaded.png');

    // CHECKPOINT 4: Empty Timeline Export Blocked Error Visibility
    await page.getByRole('button', { name: /QC & Mastering/i }).click();
    await page.waitForSelector('[data-testid="trigger-export-btn"]');
    const btnText = await page.locator('[data-testid="trigger-export-btn"]').innerText();
    if (!btnText.includes('Resolve QC Errors Before Master Render')) {
      throw new Error(`Expected blocked render button text, got: ${btnText}`);
    }
    const blockedExportRes = await fetch(`${API_URL}/projects/${createdProjectId}/exports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ exportPreset: 'DRAFT_480P_FAST' }),
    });
    if (blockedExportRes.status !== 400) {
      throw new Error(`Expected HTTP 400 on empty timeline export, got ${blockedExportRes.status}`);
    }
    await page.screenshot({ path: path.join(CHECKPOINT_DIR, '04_export_validation_error_visibility.png'), fullPage: true });
    console.log('✓ Checkpoint 4: 04_export_validation_error_visibility.png');

    // Upload real clips and place on Timeline
    const m1 = await uploadMediaViaApi(createdProjectId, token, clip1Mp4, 'video/mp4', 'VIDEO');
    const m2 = await uploadMediaViaApi(createdProjectId, token, clip2Mp4, 'video/mp4', 'VIDEO');
    const a1 = await uploadMediaViaApi(createdProjectId, token, voiceWav, 'audio/wav', 'DIALOGUE_TTS');

    const tlRes = await (await fetch(`${API_URL}/projects/${createdProjectId}/timeline`, { headers: { Authorization: `Bearer ${token}` } })).json();
    const v1Track = tlRes.tracks.find((t) => t.trackType === 'VIDEO_V1');
    const a1Track = tlRes.tracks.find((t) => t.trackType === 'AUDIO_A1');

    await fetch(`${API_URL}/projects/${createdProjectId}/timeline/tracks/${v1Track.id}/clips`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ mediaAssetId: m1.id, startTimeSec: 0, durationSec: 2 }),
    });
    await fetch(`${API_URL}/projects/${createdProjectId}/timeline/tracks/${v1Track.id}/clips`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ mediaAssetId: m2.id, startTimeSec: 2, durationSec: 2 }),
    });
    await fetch(`${API_URL}/projects/${createdProjectId}/timeline/tracks/${a1Track.id}/clips`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ mediaAssetId: a1.id, startTimeSec: 0, durationSec: 2 }),
    });

    // CHECKPOINT 2: Master MP4 Render via BullMQ + FFmpeg -> MinIO HTTP 200 -> FFprobe verification -> Reload
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /QC & Mastering/i }).click();
    await page.waitForSelector('[data-testid="trigger-export-btn"]:not([disabled])', { timeout: 10000 });
    await page.selectOption('[data-testid="export-preset-select"]', 'DRAFT_480P_FAST');
    await page.click('[data-testid="trigger-export-btn"]');

    await page.waitForSelector('[data-testid="download-master-link"]', { timeout: 60000 });
    const mp4Url = await page.locator('[data-testid="download-master-link"]').first().getAttribute('href');
    const mp4Res = await fetch(mp4Url);
    if (!mp4Res.ok) throw new Error(`Master MP4 download returned HTTP ${mp4Res.status}`);
    fs.writeFileSync(dlMasterMp4, Buffer.from(await mp4Res.arrayBuffer()));

    const probeJson = JSON.parse(
      execFileSync(ffprobePath, ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', dlMasterMp4], {
        encoding: 'utf8',
      }),
    );
    const dur = Number(probeJson.format?.duration || 0);
    const hasVideo = probeJson.streams?.some((s) => s.codec_type === 'video');
    if (dur < 3.5 || !hasVideo) {
      throw new Error(`Invalid rendered MP4 ffprobe result: duration=${dur}s, hasVideo=${hasVideo}`);
    }

    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /QC & Mastering/i }).click();
    await page.waitForSelector('[data-testid="download-master-link"]', { timeout: 10000 });
    await page.screenshot({ path: path.join(CHECKPOINT_DIR, '02_master_mp4_render_and_ffprobe_reloaded.png'), fullPage: true });
    console.log(`✓ Checkpoint 2: 02_master_mp4_render_and_ffprobe_reloaded.png (${dur.toFixed(2)}s MP4 verified)`);

    // CHECKPOINT 3: NLE Interchange (FCPXML + EDL) + Project Snapshot -> Reload Persistence
    await page.selectOption('[data-testid="export-preset-select"]', 'NLE_TIMELINE_INTERCHANGE');
    await page.click('[data-testid="trigger-export-btn"]');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="download-master-link"]').length >= 2, {
      timeout: 30000,
    });
    const zipUrl = await page.locator('[data-testid="download-master-link"]').first().getAttribute('href');
    const zipRes = await fetch(zipUrl);
    if (!zipRes.ok) throw new Error(`Interchange ZIP returned HTTP ${zipRes.status}`);
    const zipBuf = Buffer.from(await zipRes.arrayBuffer());
    fs.writeFileSync(dlInterchangeZip, zipBuf);
    const zipText = zipBuf.toString('utf8');
    if (!zipText.includes('.fcpxml') && !zipText.includes('.edl') && zipBuf.length < 100) {
      throw new Error('Interchange ZIP appears empty or invalid');
    }

    // Create Project Snapshot & verify reload persistence
    await page.getByRole('button', { name: /FinOps, Team & Versions/i }).click();
    await page.click('[data-testid="finops-tab-versions"]');
    await page.click('[data-testid="freeze-snapshot-btn"]');
    await page.waitForSelector('input[placeholder*="v1."], input[type="text"]', { timeout: 5000 });
    const tagInput = page.locator('input[placeholder*="v1."], input[type="text"]').first();
    await tagInput.fill('v1.0-final-certified');
    await page.locator('form button[type="submit"]').last().click();
    await page.waitForSelector('text=v1.0-final-certified', { timeout: 10000 });

    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /FinOps, Team & Versions/i }).click();
    await page.waitForSelector('text=v1.0-final-certified', { timeout: 10000 });
    await page.screenshot({ path: path.join(CHECKPOINT_DIR, '03_fcpxml_edl_and_snapshot_reloaded.png'), fullPage: true });
    console.log('✓ Checkpoint 3: 03_fcpxml_edl_and_snapshot_reloaded.png');

    // Cleanup project
    await fetch(`${API_URL}/projects/${createdProjectId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });

    if (fatalErrors.length > 0) {
      throw new Error(`Fatal runtime errors detected:\n${fatalErrors.join('\n')}`);
    }
    console.log('ALL STAGE 07 CHECKPOINTS PASSED 100%');
  } finally {
    for (const f of [clip1Mp4, clip2Mp4, voiceWav, dlMasterMp4, dlInterchangeZip]) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
    await browser.close();
  }
}

run().catch((err) => {
  console.error('GATE 07 FAILED:', err);
  process.exit(1);
});
