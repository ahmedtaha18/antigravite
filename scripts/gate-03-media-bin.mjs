import { chromium } from 'playwright';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const ffmpegPath = require('@ffmpeg-installer/ffmpeg').path;

const WEB_URL = 'http://localhost:5173';
const API_URL = 'http://localhost:4000/api/v1';
const CHECKPOINT_DIR = path.resolve('cinecraft-studio/stage-03-checkpoints');
fs.mkdirSync(CHECKPOINT_DIR, { recursive: true });

const arabicMp4 = path.join(CHECKPOINT_DIR, 'مشهد_الجسر_01.mp4');
const unusedMp4 = path.join(CHECKPOINT_DIR, 'unused_clip_02.mp4');
const sampleWav = path.join(CHECKPOINT_DIR, 'voice_sample_01.wav');
const samplePng = path.join(CHECKPOINT_DIR, 'keyframe_01.png');

// Generate real physical media files with FFmpeg
execFileSync(ffmpegPath, ['-y', '-f', 'lavfi', '-i', 'color=c=cyan:s=320x240:d=2', '-pix_fmt', 'yuv420p', arabicMp4], { stdio: 'ignore' });
execFileSync(ffmpegPath, ['-y', '-f', 'lavfi', '-i', 'color=c=magenta:s=320x240:d=1.5', '-pix_fmt', 'yuv420p', unusedMp4], { stdio: 'ignore' });
execFileSync(ffmpegPath, ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1.5', sampleWav], { stdio: 'ignore' });
execFileSync(ffmpegPath, ['-y', '-f', 'lavfi', '-i', 'color=c=blue:s=320x240:d=1', '-frames:v', '1', samplePng], { stdio: 'ignore' });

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
      // Ignore expected 400/409 from intentional invalid URL & referential guard tests
      if (!txt.includes('400') && !txt.includes('409')) {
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
  const email = `gate03_${ts}@cinecraft.local`;
  const password = 'Gate03Password!123';
  let token = '';
  let refreshToken = '';
  let createdProjectId = '';

  try {
    // 1. Register & create project via real API
    const regRes = await fetch(`${API_URL}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, fullName: 'Gate03 Producer' }),
    });
    if (!regRes.ok) throw new Error(`Register failed: ${regRes.status} ${await regRes.text()}`);
    const regData = await regRes.json();
    token = regData.tokens?.accessToken || regData.accessToken;
    refreshToken = regData.tokens?.refreshToken || '';

    const projRes = await fetch(`${API_URL}/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        title: `Gate03 Media Bin ${ts}`,
        genre: 'Thriller',
        logline: 'Stage 03 Media Bin & MinIO S3 verification',
      }),
    });
    if (!projRes.ok) throw new Error(`Create project failed: ${projRes.status} ${await projRes.text()}`);
    const projData = await projRes.json();
    createdProjectId = projData.id;

    // 2. Open app & navigate to Media Bin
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

    const openProj = page.getByText(`Gate03 Media Bin ${ts}`).first();
    if (await openProj.isVisible().catch(() => false)) {
      await openProj.click();
      await page.waitForTimeout(400);
    }

    await page.getByRole('button', { name: /Media Bin/i }).click();
    await page.waitForSelector('[data-testid="media-upload-input"]', { state: 'attached' });

    // CHECKPOINT 1: Upload Arabic & English real media files -> reload -> verify FFprobe + MinIO URLs
    await page.setInputFiles('[data-testid="media-upload-input"]', [arabicMp4, unusedMp4, sampleWav, samplePng]);
    await page.waitForSelector('text=مشهد_الجسر_01.mp4', { timeout: 20000 });
    await page.waitForSelector('text=unused_clip_02.mp4', { timeout: 10000 });
    await page.waitForSelector('text=voice_sample_01.wav', { timeout: 10000 });
    await page.waitForSelector('text=keyframe_01.png', { timeout: 10000 });

    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /Media Bin/i }).click();
    await page.waitForSelector('text=مشهد_الجسر_01.mp4', { timeout: 15000 });

    const mediaItems = await (
      await fetch(`${API_URL}/projects/${createdProjectId}/media`, {
        headers: { Authorization: `Bearer ${token}` },
      })
    ).json();

    if (mediaItems.length !== 4) {
      throw new Error(`Expected 4 persisted MediaAssets, got ${mediaItems.length}`);
    }
    const arabicItem = mediaItems.find((m) => m.s3Key.includes('مشهد_الجسر_01.mp4'));
    const unusedItem = mediaItems.find((m) => m.s3Key.includes('unused_clip_02.mp4'));
    if (!arabicItem || !unusedItem) {
      throw new Error(`Arabic or unused item missing in DB: ${JSON.stringify(mediaItems.map((m) => m.s3Key))}`);
    }
    if (!arabicItem.durationSec || arabicItem.durationSec <= 0 || arabicItem.width !== 320 || arabicItem.height !== 240) {
      throw new Error(`FFprobe metadata missing/invalid on arabicItem: ${JSON.stringify(arabicItem)}`);
    }
    const headRes = await fetch(arabicItem.publicUrl, { method: 'HEAD' });
    if (!headRes.ok) {
      throw new Error(`MinIO publicUrl returned HTTP ${headRes.status}: ${arabicItem.publicUrl}`);
    }

    await page.screenshot({ path: path.join(CHECKPOINT_DIR, '01_upload_arabic_english_assets.png'), fullPage: true });
    console.log('✓ Checkpoint 1: 01_upload_arabic_english_assets.png');

    // CHECKPOINT 2: Filter tabs, search, and SlideOutMediaDrawer live sync
    await page.click('[data-testid="media-filter-VIDEO"]');
    await page.waitForTimeout(200);
    if (await page.getByText('keyframe_01.png').isVisible().catch(() => false)) {
      throw new Error('VIDEO filter failed to hide PNG asset');
    }
    await page.click('[data-testid="media-filter-ALL"]');
    await page.fill('[data-testid="media-search-input"]', 'مشهد');
    await page.waitForSelector('text=مشهد_الجسر_01.mp4');
    await page.fill('[data-testid="media-search-input"]', '');

    // Open SlideOutMediaDrawer from top header "Media" button
    await page.getByRole('button', { name: /^Media$/i }).click();
    const drawer = page.locator('[data-testid="slideout-media-drawer"]');
    await drawer.waitFor({ state: 'visible', timeout: 5000 });
    const drawerHasArabic = await drawer.getByText('مشهد_الجسر_01.mp4').isVisible();
    if (!drawerHasArabic) throw new Error('SlideOutMediaDrawer did not sync Arabic asset');

    await page.screenshot({ path: path.join(CHECKPOINT_DIR, '02_filter_search_and_preview.png'), fullPage: true });
    console.log('✓ Checkpoint 2: 02_filter_search_and_preview.png');

    // Close drawer
    await drawer.locator('button').first().click();

    // CHECKPOINT 3: Invalid/unreachable URL in Ingest URL -> untruncated error banner
    await page.click('[data-testid="ingest-url-toggle-btn"]');
    await page.fill('[data-testid="ingest-url-input"]', 'https://nonexistent.invalid/broken-clip.mp4');
    await page.click('[data-testid="ingest-url-submit-btn"]');
    const errBanner = page.locator('[data-testid="media-bin-error"]');
    await errBanner.waitFor({ state: 'visible', timeout: 15000 });
    const errText = await errBanner.innerText();
    if (!errText.toLowerCase().includes('unreachable') && !errText.toLowerCase().includes('http')) {
      throw new Error(`Expected clear Ingest URL error message, got: ${errText}`);
    }
    await page.screenshot({ path: path.join(CHECKPOINT_DIR, '03_ingest_url_invalid_error.png'), fullPage: true });
    console.log('✓ Checkpoint 3: 03_ingest_url_invalid_error.png');

    // CHECKPOINT 4: Referential guard blocks deleting in-use asset; unused asset deletes from UI, Postgres, and MinIO S3
    const tlRes = await (
      await fetch(`${API_URL}/projects/${createdProjectId}/timeline`, {
        headers: { Authorization: `Bearer ${token}` },
      })
    ).json();
    const v1Track = tlRes.tracks.find((t) => t.trackType === 'VIDEO_V1');
    const addClipRes = await fetch(`${API_URL}/projects/${createdProjectId}/timeline/tracks/${v1Track.id}/clips`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        mediaAssetId: arabicItem.id,
        startTimeSec: 0,
        durationSec: arabicItem.durationSec,
      }),
    });
    if (!addClipRes.ok) throw new Error(`Failed to attach clip for referential guard test: ${await addClipRes.text()}`);
    const createdClip = await addClipRes.json();

    // Attempt to delete the in-use Arabic asset via UI Delete button
    const arabicCard = page.locator('div.group', { hasText: 'مشهد_الجسر_01.mp4' }).first();
    await arabicCard.locator('[data-testid="delete-media-btn"]').click();
    await errBanner.waitFor({ state: 'visible', timeout: 5000 });
    const guardText = await errBanner.innerText();
    if (!guardText.includes('Timeline Clip')) {
      throw new Error(`Expected referential guard warning, got: ${guardText}`);
    }

    // Delete the unused clip via UI Delete button
    const unusedCard = page.locator('div.group', { hasText: 'unused_clip_02.mp4' }).first();
    await unusedCard.locator('[data-testid="delete-media-btn"]').click();
    await page.waitForSelector('text=unused_clip_02.mp4', { state: 'detached', timeout: 10000 });

    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /Media Bin/i }).click();
    await page.waitForSelector('text=مشهد_الجسر_01.mp4', { timeout: 10000 });
    const unusedStillVisible = await page.getByText('unused_clip_02.mp4').isVisible().catch(() => false);
    if (unusedStillVisible) throw new Error('Deleted unused_clip_02.mp4 reappeared after reload');

    // Verify MinIO physical deletion (HEAD must return 404)
    const deletedS3Check = await fetch(unusedItem.publicUrl, { method: 'HEAD' });
    if (deletedS3Check.status !== 404) {
      throw new Error(`Expected MinIO S3 HEAD 404 after delete, got ${deletedS3Check.status}`);
    }

    // Re-trigger referential guard warning so screenshot 04 visibly proves both blocked guard & deleted card
    const arabicCardAfter = page.locator('div.group', { hasText: 'مشهد_الجسر_01.mp4' }).first();
    await arabicCardAfter.locator('[data-testid="delete-media-btn"]').click();
    await errBanner.waitFor({ state: 'visible', timeout: 5000 });

    await page.screenshot({ path: path.join(CHECKPOINT_DIR, '04_safe_delete_and_reload.png'), fullPage: true });
    console.log('✓ Checkpoint 4: 04_safe_delete_and_reload.png');

    // Cleanup all remaining E2E DB rows & MinIO S3 objects
    await fetch(`${API_URL}/projects/${createdProjectId}/timeline/clips/${createdClip.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    const remaining = await (
      await fetch(`${API_URL}/projects/${createdProjectId}/media`, {
        headers: { Authorization: `Bearer ${token}` },
      })
    ).json();
    for (const item of remaining) {
      await fetch(`${API_URL}/projects/${createdProjectId}/media/${item.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
    }
    await fetch(`${API_URL}/projects/${createdProjectId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });

    if (fatalErrors.length > 0) {
      throw new Error(`Fatal runtime errors detected:\n${fatalErrors.join('\n')}`);
    }
    console.log('ALL STAGE 03 CHECKPOINTS PASSED 100%');
  } finally {
    for (const f of [arabicMp4, unusedMp4, sampleWav, samplePng]) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
    await browser.close();
  }
}

run().catch((err) => {
  console.error('GATE 03 FAILED:', err);
  process.exit(1);
});
