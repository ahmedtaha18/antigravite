import { chromium } from 'playwright';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const ffmpegPath = require('@ffmpeg-installer/ffmpeg').path;

const WEB_URL = 'http://localhost:5173';
const API_URL = 'http://localhost:4000/api/v1';
const CHECKPOINT_DIR = path.resolve('cinecraft-studio/stage-05-checkpoints');
fs.mkdirSync(CHECKPOINT_DIR, { recursive: true });

const shot1Mp4 = path.join(CHECKPOINT_DIR, '_tmp_shot1_cyan.mp4');
const shot2Mp4 = path.join(CHECKPOINT_DIR, '_tmp_shot2_magenta.mp4');
const dialWav = path.join(CHECKPOINT_DIR, '_tmp_dialogue_01.wav');

execFileSync(ffmpegPath, ['-y', '-f', 'lavfi', '-i', 'color=c=cyan:s=320x240:d=2', '-pix_fmt', 'yuv420p', shot1Mp4], { stdio: 'ignore' });
execFileSync(ffmpegPath, ['-y', '-f', 'lavfi', '-i', 'color=c=magenta:s=320x240:d=2', '-pix_fmt', 'yuv420p', shot2Mp4], { stdio: 'ignore' });
execFileSync(ffmpegPath, ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', dialWav], { stdio: 'ignore' });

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
      fatalErrors.push(`console.error: ${msg.text()}`);
    }
  });
  page.on('response', (res) => {
    if (res.status() >= 500) {
      fatalErrors.push(`HTTP ${res.status()} on ${res.url()}`);
    }
  });

  const ts = Date.now();
  const email = `gate05_${ts}@cinecraft.local`;
  const password = 'Gate05Password!123';
  let token = '';
  let refreshToken = '';
  let createdProjectId = '';

  try {
    // 1. Setup User, Project, Scene, 2 Shots with HERO CUT MP4s + 1 WAV in Media Bin
    const regRes = await fetch(`${API_URL}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, fullName: 'Gate05 Editor' }),
    });
    if (!regRes.ok) throw new Error(`Register failed: ${await regRes.text()}`);
    const regData = await regRes.json();
    token = regData.tokens?.accessToken || regData.accessToken;
    refreshToken = regData.tokens?.refreshToken || '';

    const projRes = await fetch(`${API_URL}/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ title: `Gate05 NLE Film ${ts}`, genre: 'Action', logline: 'Stage 05 NLE Causality Gate' }),
    });
    createdProjectId = (await projRes.json()).id;

    const media1 = await uploadMediaViaApi(createdProjectId, token, shot1Mp4, 'video/mp4', 'VIDEO');
    const media2 = await uploadMediaViaApi(createdProjectId, token, shot2Mp4, 'video/mp4', 'VIDEO');
    await uploadMediaViaApi(createdProjectId, token, dialWav, 'audio/wav', 'DIALOGUE_TTS');

    const sceneRes = await fetch(`${API_URL}/projects/${createdProjectId}/scenes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        sceneNumber: 1,
        heading: 'EXT. ROOFTOP - NIGHT',
        visualDescription: 'Two sequential shots.',
        dialogue: 'Bridge crossing at midnight.',
        targetDurationSec: 4,
      }),
    });
    const scene = await sceneRes.json();

    const s1 = await (await fetch(`${API_URL}/scenes/${scene.id}/shots`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ shotOrder: 1, segmentLabel: '1A: Cyan', durationSec: 2, cameraMovement: 'Static', refinedPrompt: 'Shot 1A' }),
    })).json();
    const s2 = await (await fetch(`${API_URL}/scenes/${scene.id}/shots`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ shotOrder: 2, segmentLabel: '1B: Magenta', durationSec: 2, cameraMovement: 'Static', refinedPrompt: 'Shot 1B' }),
    })).json();

    await fetch(`${API_URL}/shots/${s1.id}/takes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ mediaAssetId: media1.id, isActive: true }),
    });
    await fetch(`${API_URL}/shots/${s2.id}/takes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ mediaAssetId: media2.id, isActive: true }),
    });

    // 2. Open NLE Timeline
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

    const openProj = page.getByText(`Gate05 NLE Film ${ts}`).first();
    if (await openProj.isVisible().catch(() => false)) {
      await openProj.click();
      await page.waitForTimeout(300);
    }

    await page.getByRole('button', { name: /NLE Timeline/i }).click();
    await page.waitForSelector('[data-testid="auto-assemble-btn"]');

    // CHECKPOINT 1: Auto-Assemble Cut -> non-overlapping sequence + Preview <video> at 00:00:00:00 + Playback + reload
    await page.click('[data-testid="auto-assemble-btn"]');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid^="timeline-clip-"]').length === 2, { timeout: 10000 });

    const tlState1 = await (await fetch(`${API_URL}/projects/${createdProjectId}/timeline`, { headers: { Authorization: `Bearer ${token}` } })).json();
    const v1Track = tlState1.tracks.find((t) => t.trackType === 'VIDEO_V1');
    if (!v1Track || v1Track.clips.length !== 2) throw new Error('Expected 2 auto-assembled clips on VIDEO_V1');
    const [c0, c1] = v1Track.clips;
    if (c0.startTimelineSec !== 0 || Math.abs(c1.startTimelineSec - c0.endTimelineSec) > 0.01) {
      throw new Error(`Auto-assemble overlap/start mismatch: c0=${c0.startTimelineSec}-${c0.endTimelineSec}, c1=${c1.startTimelineSec}-${c1.endTimelineSec}`);
    }

    // Assert Preview Monitor renders <video> at 00:00:00:00 (not empty state)
    const videoEl = page.locator('video').first();
    await videoEl.waitFor({ state: 'visible', timeout: 5000 });
    await page.click('[data-testid="play-pause-btn"]');
    await page.waitForTimeout(600);
    await page.click('[data-testid="play-pause-btn"]');
    const tcAfterPlay = await page.locator('[data-testid="playhead-timecode"]').innerText();
    if (tcAfterPlay === '00:00:00:00') {
      throw new Error('Playhead timecode did not advance during playback');
    }

    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /NLE Timeline/i }).click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid^="timeline-clip-"]').length === 2, { timeout: 10000 });
    await page.screenshot({ path: path.join(CHECKPOINT_DIR, '01_auto_assemble_and_preview_reloaded.png'), fullPage: true });
    console.log('✓ Checkpoint 1: 01_auto_assemble_and_preview_reloaded.png');

    // CHECKPOINT 2: Blade (B) Split at 1.0s + Ripple Delete -> reload persistence
    // Scrub playhead to 1.0s (default zoom is 40px/s -> 40px from left of canvas)
    const canvasBox = await page.locator('.cursor-crosshair').first().boundingBox();
    await page.mouse.click(canvasBox.x + 40, canvasBox.y + 10);
    await page.waitForTimeout(200);

    // Select first clip [0.0s, 2.0s] & click Blade (B)
    await page.locator(`[data-testid="timeline-clip-${c0.id}"]`).click();
    await page.click('[data-testid="blade-btn"]');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid^="timeline-clip-"]').length === 3, { timeout: 10000 });

    const tlAfterBlade = await (await fetch(`${API_URL}/projects/${createdProjectId}/timeline`, { headers: { Authorization: `Bearer ${token}` } })).json();
    const v1AfterBlade = tlAfterBlade.tracks.find((t) => t.trackType === 'VIDEO_V1');
    if (v1AfterBlade.clips.length !== 3) throw new Error(`Expected 3 clips after Blade split, got ${v1AfterBlade.clips.length}`);
    const splitSecondHalf = v1AfterBlade.clips[1];

    // Select second half & click Ripple (Shift+Del)
    await page.locator(`[data-testid="timeline-clip-${splitSecondHalf.id}"]`).click();
    await page.click('[data-testid="ripple-btn"]');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid^="timeline-clip-"]').length === 2, { timeout: 10000 });

    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /NLE Timeline/i }).click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid^="timeline-clip-"]').length === 2, { timeout: 10000 });
    const tlAfterRipple = await (await fetch(`${API_URL}/projects/${createdProjectId}/timeline`, { headers: { Authorization: `Bearer ${token}` } })).json();
    const v1AfterRipple = tlAfterRipple.tracks.find((t) => t.trackType === 'VIDEO_V1');
    if (Math.abs(v1AfterRipple.clips[1].startTimelineSec - v1AfterRipple.clips[0].endTimelineSec) > 0.05) {
      throw new Error(`Ripple delete did not shift Clip 2 flush with Clip 1: ${JSON.stringify(v1AfterRipple.clips)}`);
    }
    await page.screenshot({ path: path.join(CHECKPOINT_DIR, '02_blade_lift_ripple_reloaded.png'), fullPage: true });
    console.log('✓ Checkpoint 2: 02_blade_lift_ripple_reloaded.png');

    // CHECKPOINT 3: Eye, Mute (M), Solo (S), and dB Gain Real Physical Causality
    // Add dialogue WAV via SlideOutMediaDrawer + Add
    await page.getByRole('button', { name: /^Media$/i }).click();
    const drawer = page.locator('[data-testid="slideout-media-drawer"]');
    await drawer.waitFor({ state: 'visible', timeout: 5000 });
    const wavRow = drawer.locator('div.group', { hasText: '_tmp_dialogue_01.wav' }).first();
    await wavRow.locator('button:has-text("Add")').click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid^="timeline-audio-"]').length === 1, { timeout: 10000 });
    await drawer.locator('button').first().click();

    const a1Track = tlAfterRipple.tracks.find((t) => t.trackType === 'AUDIO_A1');
    const a2Track = tlAfterRipple.tracks.find((t) => t.trackType === 'AUDIO_A2');

    // 3a. Video Eye toggle hides <video>
    await page.click(`[data-testid="video-visibility-${v1Track.id}"]`);
    await page.waitForSelector('[data-testid="preview-empty-state"]', { timeout: 5000 });
    await page.click(`[data-testid="video-visibility-${v1Track.id}"]`);
    await page.locator('video').first().waitFor({ state: 'visible', timeout: 5000 });

    // 3b. Audio Mute (M) sets audio.muted = true
    await page.click(`[data-testid="track-mute-${a1Track.id}"]`);
    await page.waitForFunction(() => document.querySelector('[data-testid^="timeline-audio-"]')?.muted === true, { timeout: 5000 });
    await page.click(`[data-testid="track-mute-${a1Track.id}"]`);
    await page.waitForFunction(() => document.querySelector('[data-testid^="timeline-audio-"]')?.muted === false, { timeout: 5000 });

    // 3c. Audio Solo (S) on A2 mutes A1 audio element
    await page.click(`[data-testid="track-solo-${a2Track.id}"]`);
    await page.waitForFunction(() => document.querySelector('[data-testid^="timeline-audio-"]')?.muted === true, { timeout: 5000 });
    await page.click(`[data-testid="track-solo-${a2Track.id}"]`);
    await page.waitForFunction(() => document.querySelector('[data-testid^="timeline-audio-"]')?.muted === false, { timeout: 5000 });

    // 3d. Audio Gain -6dB scales audio.volume to ~0.501 & persists across reload
    for (let i = 0; i < 6; i++) {
      await page.click(`[data-testid="track-gain-down-${a1Track.id}"]`);
      await page.waitForTimeout(80);
    }
    await page.waitForFunction(() => {
      const el = document.querySelector('[data-testid^="timeline-audio-"]');
      return el && el.volume < 0.55 && el.volume > 0.45;
    }, { timeout: 5000 });

    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /NLE Timeline/i }).click();
    await page.waitForSelector(`[data-testid="track-gain-label-${a1Track.id}"]`, { timeout: 10000 });
    const gainText = await page.locator(`[data-testid="track-gain-label-${a1Track.id}"]`).innerText();
    if (!gainText.includes('-6dB')) throw new Error(`Expected -6dB persisted after reload, got: ${gainText}`);
    await page.screenshot({ path: path.join(CHECKPOINT_DIR, '03_track_eye_mute_solo_gain_causality.png'), fullPage: true });
    console.log('✓ Checkpoint 3: 03_track_eye_mute_solo_gain_causality.png');

    // CHECKPOINT 4: Subtitles SRT Import -> Time-Synced Preview Overlay -> Reload Persistence
    await page.click('[data-testid="subtitles-toggle-btn"]');
    await page.fill('[data-testid="subtitles-srt-input"]', '1\n00:00:00,000 --> 00:00:02,000\nBridge crossing at midnight.');
    await page.click('[data-testid="subtitles-import-btn"]');
    await page.waitForSelector('[data-testid="preview-subtitle-overlay"]', { timeout: 10000 });
    const subText = await page.locator('[data-testid="preview-subtitle-overlay"]').innerText();
    if (!subText.includes('Bridge crossing at midnight.')) throw new Error(`Subtitle overlay mismatch: ${subText}`);

    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /NLE Timeline/i }).click();
    await page.waitForSelector('[data-testid="preview-subtitle-overlay"]', { timeout: 10000 });
    await page.screenshot({ path: path.join(CHECKPOINT_DIR, '04_subtitles_overlay_and_srt_reloaded.png'), fullPage: true });
    console.log('✓ Checkpoint 4: 04_subtitles_overlay_and_srt_reloaded.png');

    // Cleanup project
    await fetch(`${API_URL}/projects/${createdProjectId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });

    if (fatalErrors.length > 0) {
      throw new Error(`Fatal runtime errors detected:\n${fatalErrors.join('\n')}`);
    }
    console.log('ALL STAGE 05 CHECKPOINTS PASSED 100%');
  } finally {
    for (const f of [shot1Mp4, shot2Mp4, dialWav]) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
    await browser.close();
  }
}

run().catch((err) => {
  console.error('GATE 05 FAILED:', err);
  process.exit(1);
});
