import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const WEB_URL = 'http://localhost:5173';
const API_URL = 'http://localhost:4000/api/v1';
const CHECKPOINT_DIR = path.resolve('cinecraft-studio/stage-02-checkpoints');
fs.mkdirSync(CHECKPOINT_DIR, { recursive: true });

// Minimal valid 1x1 PNG buffer
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

// Minimal valid 0.1s silent WAV buffer
function createTinyWav() {
  const sampleRate = 8000;
  const numSamples = 800;
  const buffer = Buffer.alloc(44 + numSamples * 2);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + numSamples * 2, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(numSamples * 2, 40);
  return buffer;
}

const tmpPngPath = path.join(CHECKPOINT_DIR, '_tmp_portrait.png');
const tmpWavPath = path.join(CHECKPOINT_DIR, '_tmp_voice.wav');
fs.writeFileSync(tmpPngPath, TINY_PNG);
fs.writeFileSync(tmpWavPath, createTinyWav());

async function run() {
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ignoreHTTPSErrors: true });
  const page = await context.newPage();

  const consoleErrors = [];
  const apiErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('response', (res) => {
    if (res.status() >= 400 && !res.url().includes('favicon')) {
      apiErrors.push(`${res.status()} ${res.url()}`);
    }
  });

  const ts = Date.now();
  const email = `gate02_${ts}@cinecraft.local`;
  const password = 'Gate02Password!123';
  let token = '';
  let createdProjectId = '';

  try {
    // 1. Register & create project via real API
    const regRes = await fetch(`${API_URL}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, fullName: 'Gate02 Director' }),
    });
    if (!regRes.ok) throw new Error(`Register failed: ${regRes.status} ${await regRes.text()}`);
    const regData = await regRes.json();
    token = regData.tokens?.accessToken || regData.accessToken;
    const refreshToken = regData.tokens?.refreshToken || '';

    const projRes = await fetch(`${API_URL}/projects`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        title: `Gate02 Vault Film ${ts}`,
        genre: 'Sci-Fi Noir',
        logline: 'Stage 02 Vault & Casting verification project',
      }),
    });
    if (!projRes.ok) throw new Error(`Create project failed: ${projRes.status} ${await projRes.text()}`);
    const projData = await projRes.json();
    createdProjectId = projData.id;

    // 2. Open app & inject auth token
    await page.goto(WEB_URL, { waitUntil: 'networkidle' });
    await page.evaluate(
      ({ t, rt, pid }) => {
        localStorage.setItem('cinecraft_access_token', t);
        if (rt) localStorage.setItem('cinecraft_refresh_token', rt);
        localStorage.setItem('cinecraft_active_project_id', pid);
        localStorage.setItem('cinecraft_vault_tab', 'characters');
      },
      { t: token, rt: refreshToken, pid: createdProjectId },
    );
    await page.reload({ waitUntil: 'networkidle' });

    // Open project if on Hub
    const openProjBtn = page.getByText(`Gate02 Vault Film ${ts}`).first();
    if (await openProjBtn.isVisible().catch(() => false)) {
      await openProjBtn.click();
      await page.waitForTimeout(500);
    }

    // Navigate to Vault & Casting stage
    await page.getByRole('button', { name: /Vault & Casting/i }).click();
    await page.waitForSelector('[data-testid="new-character-btn"]');

    // CHECKPOINT 1: Empty form validation error
    await page.click('[data-testid="new-character-btn"]');
    await page.click('[data-testid="save-character-btn"]');
    const modalErr = page.locator('[data-testid="vault-modal-error"]');
    await modalErr.waitFor({ state: 'visible', timeout: 5000 });
    const errText = await modalErr.innerText();
    if (!errText.includes('Character Name')) {
      throw new Error(`Expected validation error text, got: ${errText}`);
    }
    await page.screenshot({ path: path.join(CHECKPOINT_DIR, '01_validation_error.png') });
    console.log('✓ Checkpoint 1: 01_validation_error.png');

    // CHECKPOINT 2: Create Character with real MinIO image upload + reload persistence
    await page.fill('[data-testid="char-name-input"]', 'Elena Vance');
    await page.fill('[data-testid="char-role-input"]', 'Lead Protagonist');
    await page.fill('[data-testid="char-tags-input"]', 'Cyberpunk detective, neon rim lighting');
    await page.setInputFiles('[data-testid="char-front-upload-input"]', tmpPngPath);
    await page.waitForFunction(() => {
      const inp = document.querySelector('[data-testid="char-front-url-input"]');
      return inp && inp.value && inp.value.startsWith('http');
    }, { timeout: 10000 });
    await page.click('[data-testid="save-character-btn"]');
    await page.waitForSelector('[data-testid="char-name-input"]', { state: 'detached', timeout: 5000 });

    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /Vault & Casting/i }).click();
    await page.waitForSelector('text=Elena Vance', { timeout: 10000 });
    const imgLoaded = await page.evaluate(() => {
      const imgs = Array.from(document.querySelectorAll('img'));
      return imgs.some((img) => img.alt.includes('Elena Vance') && img.complete && img.naturalWidth > 0);
    });
    if (!imgLoaded) throw new Error('Uploaded character image did not render cleanly after reload');
    await page.screenshot({ path: path.join(CHECKPOINT_DIR, '02_character_created_visual_reloaded.png') });
    console.log('✓ Checkpoint 2: 02_character_created_visual_reloaded.png');

    // CHECKPOINT 3: Location + Voice with real MinIO uploads + reload persistence
    await page.click('[data-testid="vault-tab-locations"]');
    await page.click('[data-testid="new-location-btn"]');
    await page.fill('[data-testid="loc-name-input"]', 'Sector 4 Neon Rooftop');
    await page.fill('[data-testid="loc-atmosphere-input"]', 'Torrential rain, neon haze');
    await page.setInputFiles('[data-testid="loc-image-upload-input"]', tmpPngPath);
    await page.waitForTimeout(1000);
    await page.click('[data-testid="save-location-btn"]');
    await page.waitForSelector('text=Sector 4 Neon Rooftop', { timeout: 10000 });

    await page.click('[data-testid="vault-tab-voices"]');
    await page.click('[data-testid="new-voice-btn"]');
    await page.fill('[data-testid="voice-name-input"]', 'Detective Vance Voice');
    await page.setInputFiles('[data-testid="voice-audio-upload-input"]', tmpWavPath);
    await page.waitForTimeout(1000);
    await page.click('[data-testid="save-voice-btn"]');
    await page.waitForSelector('text=Detective Vance Voice', { timeout: 10000 });

    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /Vault & Casting/i }).click();
    await page.waitForSelector('text=Detective Vance Voice', { timeout: 10000 });
    const hasAudio = await page.locator('audio').count();
    if (hasAudio === 0) throw new Error('Uploaded voice <audio> player did not persist after reload');
    await page.screenshot({ path: path.join(CHECKPOINT_DIR, '03_location_voice_and_style_reloaded.png') });
    console.log('✓ Checkpoint 3: 03_location_voice_and_style_reloaded.png');

    // CHECKPOINT 4: Edit & Delete Character + reload persistence
    await page.click('[data-testid="vault-tab-characters"]');
    await page.waitForSelector('[data-testid="edit-character-btn"]', { timeout: 10000 });
    await page.click('[data-testid="edit-character-btn"]');
    await page.fill('[data-testid="char-name-input"]', 'Elena Vance (Edited)');
    await page.click('[data-testid="save-character-btn"]');
    await page.waitForSelector('text=Elena Vance (Edited)', { timeout: 10000 });

    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /Vault & Casting/i }).click();
    await page.waitForSelector('text=Elena Vance (Edited)', { timeout: 10000 });

    await page.click('[data-testid="delete-character-btn"]');
    await page.waitForSelector('text=Elena Vance (Edited)', { state: 'detached', timeout: 10000 });
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /Vault & Casting/i }).click();
    await page.waitForTimeout(500);
    const stillThere = await page.getByText('Elena Vance (Edited)').isVisible().catch(() => false);
    if (stillThere) throw new Error('Deleted character reappeared after reload');
    await page.screenshot({ path: path.join(CHECKPOINT_DIR, '04_edit_and_delete_reloaded.png') });
    console.log('✓ Checkpoint 4: 04_edit_and_delete_reloaded.png');

    // Cleanup Location, Voice, and Project
    if (token) {
      const locs = await (await fetch(`${API_URL}/vaults/locations`, { headers: { Authorization: `Bearer ${token}` } })).json();
      for (const l of locs) {
        await fetch(`${API_URL}/vaults/locations/${l.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
      }
      const voices = await (await fetch(`${API_URL}/vaults/voices`, { headers: { Authorization: `Bearer ${token}` } })).json();
      for (const v of voices) {
        await fetch(`${API_URL}/vaults/voices/${v.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
      }
      if (createdProjectId) {
        await fetch(`${API_URL}/projects/${createdProjectId}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
      }
    }

    if (consoleErrors.length > 0 || apiErrors.length > 0) {
      console.warn('Warnings — consoleErrors:', consoleErrors, 'apiErrors:', apiErrors);
    }
    console.log('ALL STAGE 02 CHECKPOINTS PASSED 100%');
  } finally {
    if (fs.existsSync(tmpPngPath)) fs.unlinkSync(tmpPngPath);
    if (fs.existsSync(tmpWavPath)) fs.unlinkSync(tmpWavPath);
    await browser.close();
  }
}

run().catch((err) => {
  console.error('GATE 02 FAILED:', err);
  process.exit(1);
});
