// ============================================================================
// CINECRAFT STUDIO - GOLDEN PATH MP4 RENDER TEST
// Verifies the complete server-side multi-track FFmpeg render pipeline:
//   1. Register test user & create project
//   2. Place a VIDEO_V1 clip (TEXT_CARD) so QC passes
//   3. POST /exports → queued render job (201)
//   4. Poll GET /exports/:exportId until status = COMPLETED or FAILED (2 min timeout)
//   5. If COMPLETED → verify output S3/MinIO URL is non-null
//   6. Clean up test user and all cascading DB records
// ============================================================================

import { PrismaClient } from '@prisma/client';
import { spawn, spawnSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootCwd   = path.resolve(__dirname, '..');
const apiCwd    = path.resolve(rootCwd, 'apps/api');

const API_URL = 'http://localhost:4000/api/v1';

const TEST_USER = {
  fullName: 'Golden Path Render Director',
  email:    'golden_path_render@cinecraft.local',
  password: 'GoldenPath!Render99',
};

const colors = {
  reset:  '\x1b[0m',
  green:  '\x1b[32m',
  red:    '\x1b[31m',
  cyan:   '\x1b[36m',
  yellow: '\x1b[33m',
  bold:   '\x1b[1m',
};

function log(msg)      { console.log(`${colors.cyan}[GOLDEN-PATH]${colors.reset} ${msg}`); }
function pass(step, d) { console.log(`  ${colors.green}✓ PASS${colors.reset} ${colors.bold}${step}${colors.reset} ${d}`); }
function fail(step, e) { console.error(`  ${colors.red}✗ FAIL${colors.reset} ${colors.bold}${step}${colors.reset} → ${e?.message || e}`); }

async function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function waitForHttp(url, timeoutMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.status < 500) return true;
    } catch {}
    await sleep(1000);
  }
  throw new Error(`Timeout waiting for ${url}`);
}

async function cleanupTestUser() {
  const prisma = new PrismaClient();
  try {
    const u = await prisma.user.findUnique({ where: { email: TEST_USER.email } });
    if (u) {
      await prisma.user.delete({ where: { id: u.id } });
      log(`Cleaned up test user ${TEST_USER.email}`);
    }
  } catch (err) {
    log(`Cleanup notice: ${err.message}`);
  } finally {
    await prisma.$disconnect();
  }
}

async function releasePortsSafe() {
  // Kill any stale API or Worker node.exe processes, excluding our own process.pid
  spawnSync('powershell', [
    '-NoProfile', '-NonInteractive', '-Command',
    `Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { $_.ProcessId -ne ${process.pid} -and ($_.CommandLine -like '*dist*main*' -or $_.CommandLine -like '*dist*worker*') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`,
  ], { stdio: 'ignore', timeout: 8000 });
  await sleep(1200);
}

async function runTest() {
  console.log('\n=====================================================================');
  console.log('   CINECRAFT STUDIO — GOLDEN PATH MP4 RENDER TEST');
  console.log('=====================================================================\n');

  let apiProcess    = null;
  let workerProcess = null;
  let passed        = false;
  let exportId      = null;

  try {
    // ── 0. Pre-flight ─────────────────────────────────────────────────────────
    log('Step 0: Pre-flight cleanup...');
    await releasePortsSafe();
    await cleanupTestUser();

    // ── 1. Spawn API + Worker ─────────────────────────────────────────────────
    log('Step 1: Booting API Core and BullMQ Worker...');
    apiProcess = spawn('node', ['dist/main.js'], {
      cwd:   apiCwd,
      env:   { ...process.env, PORT: '4000', NODE_ENV: 'production' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    apiProcess.stderr.on('data', (d) => {
      const line = d.toString().trim();
      if (line) console.log(`  [API STDERR] ${line}`);
    });

    workerProcess = spawn('node', ['dist/worker.js'], {
      cwd:   apiCwd,
      env:   { ...process.env, NODE_ENV: 'production' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    workerProcess.stdout.on('data', (d) => {
      const line = d.toString().trim();
      if (line) console.log(`  [WORKER] ${line}`);
    });

    await waitForHttp(`${API_URL}/health`);
    pass('Step 1', 'API Core and Worker ready');

    // ── 2. Register & Login ───────────────────────────────────────────────────
    log('Step 2: Registering test user...');
    const regRes = await fetch(`${API_URL}/auth/register`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify(TEST_USER),
    });
    if (!regRes.ok) throw new Error(`Register failed ${regRes.status}: ${await regRes.text()}`);
    const { tokens } = await regRes.json();
    const authHeader = { Authorization: `Bearer ${tokens.accessToken}`, 'Content-Type': 'application/json' };
    pass('Step 2', `Registered ${TEST_USER.email}`);

    // ── 3. Create Project ─────────────────────────────────────────────────────
    log('Step 3: Creating project...');
    const projRes = await fetch(`${API_URL}/projects`, {
      method:  'POST',
      headers: authHeader,
      body:    JSON.stringify({ title: 'Golden Path Render Project', genre: 'Action Thriller' }),
    });
    if (!projRes.ok) throw new Error(`Create project failed ${projRes.status}: ${await projRes.text()}`);
    const project = await projRes.json();
    pass('Step 3', `Created project id=${project.id}`);

    // ── 4. Get Timeline & Find VIDEO_V1 Track ─────────────────────────────────
    log('Step 4: Fetching timeline, locating VIDEO_V1 track...');
    const tlRes = await fetch(`${API_URL}/projects/${project.id}/timeline`, { headers: authHeader });
    if (!tlRes.ok) throw new Error(`Get timeline failed ${tlRes.status}`);
    const timeline = await tlRes.json();
    const videoTrack = timeline.tracks.find(t => t.trackType.includes('VIDEO'));
    if (!videoTrack) throw new Error('No VIDEO track found on timeline');
    pass('Step 4', `Found video track id=${videoTrack.id} type=${videoTrack.trackType}`);

    // ── 5. Place Opening Title Card Clip ─────────────────────────────────────
    log('Step 5: Placing TEXT_CARD clip on VIDEO_V1 (startTimeSec=0, durationSec=5)...');
    const clipRes = await fetch(`${API_URL}/projects/${project.id}/timeline/tracks/${videoTrack.id}/clips`, {
      method:  'POST',
      headers: authHeader,
      body:    JSON.stringify({
        startTimeSec:  0,
        durationSec:   5,
        clipType:      'TEXT_CARD',
        textContent:   'GOLDEN PATH: TAKE 1',
        trimInSec:     0,
        trimOutSec:    5,
      }),
    });
    if (!clipRes.ok) throw new Error(`Place clip failed ${clipRes.status}: ${await clipRes.text()}`);
    const clip = await clipRes.json();
    pass('Step 5', `Placed clip id=${clip.id}`);

    // ── 6. Run Pre-Flight QC ─────────────────────────────────────────────────
    log('Step 6: Running Pre-Flight Timeline QC...');
    const qcRes = await fetch(`${API_URL}/projects/${project.id}/timeline/qc`, { headers: authHeader });
    if (!qcRes.ok) throw new Error(`QC failed ${qcRes.status}`);
    const qc = await qcRes.json();
    if (!qc.canExport) throw new Error(`QC blocking export: ${JSON.stringify(qc.errors)}`);
    pass('Step 6', `QC passed — canExport=true, issues=${qc.errors?.length ?? 0}`);

    // ── 7. Queue Master Render Export ─────────────────────────────────────────
    log('Step 7: Queuing server-side FFmpeg master render (POST /exports)...');
    const exportRes = await fetch(`${API_URL}/projects/${project.id}/exports`, {
      method:  'POST',
      headers: authHeader,
      body:    JSON.stringify({ exportPreset: 'DRAFT_480P_FAST' }),
    });
    if (exportRes.status !== 201) {
      const body = await exportRes.text();
      throw new Error(`Export queue failed ${exportRes.status}: ${body}`);
    }
    const exportJob = await exportRes.json();
    exportId = exportJob.exportId ?? exportJob.id;
    pass('Step 7', `Export job queued — id=${exportId} status=${exportJob.status}`);

    // ── 8. Poll for Completion ────────────────────────────────────────────────
    log('Step 8: Polling export job status (max 2 min)...');
    const pollStart   = Date.now();
    const POLL_TIMEOUT = 120_000; // 2 minutes
    let finalStatus   = exportJob.status;
    let outputUrl     = exportJob.outputUrl ?? null;
    let outputSizeBytes = 0;

    while (Date.now() - pollStart < POLL_TIMEOUT) {
      await sleep(2500);
      const pollRes = await fetch(`${API_URL}/exports/${exportId}`, { headers: authHeader });
      if (!pollRes.ok) {
        log(`  Poll HTTP ${pollRes.status} — retrying...`);
        continue;
      }
      const job = await pollRes.json();
      finalStatus = job.status;
      outputUrl   = job.presignedDownloadUrl ?? job.outputUrl ?? null;
      outputSizeBytes = job.outputSizeBytes ?? 0;
      log(`  ... status=${finalStatus} elapsed=${Math.round((Date.now() - pollStart) / 1000)}s`);

      if (finalStatus === 'COMPLETED' || finalStatus === 'FAILED' || finalStatus === 'CANCELLED') break;
    }

    if (finalStatus === 'COMPLETED' && outputUrl) {
      pass('Step 8', `Render COMPLETED — size=${outputSizeBytes} bytes, url=${outputUrl.slice(0, 80)}...`);
      passed = true;
    } else {
      throw new Error(`Render job ended with status=${finalStatus}, outputUrl=${outputUrl}`);
    }

  } catch (err) {
    fail('Golden Path Render Test', err);
    console.error(err.stack || err.message);
  } finally {
    // ── 9. Teardown ───────────────────────────────────────────────────────────
    log('Step 9: Teardown — killing spawned processes and cleaning test data...');
    if (apiProcess    && !apiProcess.killed)    { try { apiProcess.kill('SIGKILL');    } catch {} }
    if (workerProcess && !workerProcess.killed)  { try { workerProcess.kill('SIGKILL'); } catch {} }
    await cleanupTestUser();

    console.log('\n=====================================================================');
    if (passed) {
      console.log(`   ${colors.green}${colors.bold}GOLDEN PATH MP4 RENDER TEST: PASS${colors.reset}`);
    } else {
      console.log(`   ${colors.red}${colors.bold}GOLDEN PATH MP4 RENDER TEST: FAIL${colors.reset}`);
    }
    console.log('=====================================================================\n');

    if (!passed) process.exit(1);
  }
}

runTest().catch(e => { console.error(e); process.exit(1); });
