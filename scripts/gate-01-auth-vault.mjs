// ============================================================================
// CINECRAFT STUDIO - STAGE 01 CERTIFICATION GATE (AUTH, HUB & AI VAULT)
// Captures 7 full-page Playwright screenshots in stage-01-checkpoints/
// Enforces Rule #7 (Real DOM visibility + page.reload() persistence)
// ============================================================================

import http from 'http';
import fs from 'fs';
import path from 'path';
import { spawn, spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { chromium } from 'playwright';
import { PrismaClient } from '@prisma/client';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootCwd = path.resolve(__dirname, '..');
const apiCwd = path.resolve(rootCwd, 'apps/api');
const webCwd = path.resolve(rootCwd, 'apps/web');
const checkpointDir = path.resolve(rootCwd, 'stage-01-checkpoints');

const API_URL = 'http://localhost:4000/api/v1';
const WEB_URL = 'http://localhost:5173';

const GATE_USER = {
  fullName: 'Stage 01 Gate Director',
  email: 'stage01_gate@cinecraft.local',
  password: 'Password123!Secure',
};

const colors = {
  reset: '\x1b[0m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  cyan: '\x1b[36m',
  bold: '\x1b[1m',
};

function log(msg) {
  console.log(`${colors.cyan}[GATE-01]${colors.reset} ${msg}`);
}
function pass(step, details = '') {
  console.log(`  ${colors.green}✓ PASS:${colors.reset} ${colors.bold}${step}${colors.reset} ${details}`);
}

let apiProcess = null;
let workerProcess = null;
let webProcess = null;
let browser = null;
let localGeminiServer = null;

function killProcesses() {
  for (const proc of [apiProcess, workerProcess, webProcess]) {
    if (proc && !proc.killed) {
      try {
        proc.kill('SIGKILL');
      } catch {}
    }
  }
  if (localGeminiServer) {
    try {
      localGeminiServer.close();
    } catch {}
  }
}

process.on('exit', killProcesses);
process.on('SIGINT', () => {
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
      const r = await fetch(url);
      if (r.status < 500) return true;
    } catch {}
    await sleep(1000);
  }
  throw new Error(`Timeout waiting for ${url}`);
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
  const prisma = new PrismaClient();
  try {
    const existing = await prisma.user.findUnique({ where: { email: GATE_USER.email } });
    if (existing) {
      await prisma.user.delete({ where: { id: existing.id } });
      log(`Cleaned up test user ${GATE_USER.email} and cascading records.`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

async function assertDomVisible(locator, label, timeout = 10000) {
  await locator.first().waitFor({ state: 'visible', timeout });
  const box = await locator.first().boundingBox();
  if (!box || box.width <= 0 || box.height <= 0) {
    throw new Error(`DOM visibility failed for "${label}": ${JSON.stringify(box)}`);
  }
  return box;
}

/**
 * Starts an ephemeral local Gemini-protocol HTTP server on 127.0.0.1 to test
 * dynamic `/v1beta/models` discovery + 503 exponential backoff fallback -> 200 OK
 * when `GEMINI_API_KEY` is not provided in the environment.
 */
function startGeminiProtocolEndpoint() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = req.url || '';
      if (req.method === 'GET' && url.includes('/models')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            models: [
              { name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-flash-latest', supportedGenerationMethods: ['generateContent'] },
            ],
          }),
        );
        return;
      }
      if (req.method === 'POST' && url.includes('gemini-3.8-flash:generateContent')) {
        // Simulate 503 High Demand on primary model to prove fallback
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { code: 503, message: 'Model overloaded (simulated 503)' } }));
        return;
      }
      if (req.method === 'POST' && url.includes('gemini-2.5-flash:generateContent')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'pong' }] } }],
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end('Not found');
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

async function run() {
  console.log('\n=====================================================================');
  console.log('   CINECRAFT STUDIO — STAGE 01 VISUAL CHECKPOINT GATE');
  console.log(`   Screenshots: ${checkpointDir}`);
  console.log('=====================================================================\n');

  fs.mkdirSync(checkpointDir, { recursive: true });
  const consoleErrors = [];
  const pageErrors = [];

  try {
    await releasePortsSafe();
    await cleanupTestData();

    apiProcess = spawn('node', ['dist/main.js'], {
      cwd: apiCwd,
      env: { ...process.env, PORT: '4000', NODE_ENV: 'production' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    workerProcess = spawn('node', ['dist/worker.js'], {
      cwd: apiCwd,
      env: { ...process.env, NODE_ENV: 'production' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    webProcess = spawn('npm.cmd', ['run', 'dev'], {
      cwd: webCwd,
      env: { ...process.env },
      shell: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    await waitForHttp(`${API_URL}/health`);
    await waitForHttp(WEB_URL);
    pass('Boot Stack', 'API Core, BullMQ Worker, and Vite Web Studio ready');

    browser = await chromium.launch({
      channel: 'chrome',
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ignoreHTTPSErrors: true });
    const page = await context.newPage();

    page.on('dialog', async (d) => d.accept());
    page.on('console', (msg) => {
      if (msg.type() === 'error' && !msg.text().includes('favicon.ico') && !msg.text().includes('401')) {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // -------------------------------------------------------------------------
    // CHECKPOINT 01: Login with wrong password -> full untruncated error visible
    // -------------------------------------------------------------------------
    await page.goto(WEB_URL, { waitUntil: 'domcontentloaded' });
    await assertDomVisible(page.locator('text=CineCraft Studio'), 'Auth page');
    await page.fill('input[type="email"]', GATE_USER.email);
    await page.fill('input[type="password"]', 'WrongPassword999!');
    await page.click('button[type="submit"]');
    const authErrBox = page.locator('div.text-rose-300').first();
    await assertDomVisible(authErrBox, 'Untruncated login error message', 8000);
    const authErrText = await authErrBox.innerText();
    await page.screenshot({ path: path.join(checkpointDir, '01_login_invalid_error.png'), fullPage: true });
    pass('Checkpoint 01', `Captured 01_login_invalid_error.png ("${authErrText}")`);

    // -------------------------------------------------------------------------
    // CHECKPOINT 02: Register & land on Project Hub -> session survives reload
    // -------------------------------------------------------------------------
    await page.click('button:has-text("Create Studio Account")');
    await page.fill('input[placeholder="Christopher Nolan"]', GATE_USER.fullName);
    await page.fill('input[type="email"]', GATE_USER.email);
    await page.fill('input[type="password"]', GATE_USER.password);
    await page.click('button:has-text("Register Director Account")');
    await assertDomVisible(page.locator('text=Film Projects & Workstations'), 'Project Hub');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await assertDomVisible(page.locator('text=Film Projects & Workstations'), 'Project Hub after reload');
    await page.screenshot({ path: path.join(checkpointDir, '02_register_and_hub_empty.png'), fullPage: true });
    pass('Checkpoint 02', 'Captured 02_register_and_hub_empty.png');

    // -------------------------------------------------------------------------
    // CHECKPOINT 03: Create project -> return to Hub -> reload -> project card visible
    // -------------------------------------------------------------------------
    await page.click('button:has-text("New Film Project")');
    await page.fill('input[placeholder="e.g. Neon Horizon: 2099"]', 'Stage 01 Gate Cinema');
    await page.fill('input[placeholder="e.g. Cyberpunk Noir Drama"]', 'Sci-Fi Noir');
    await page.click('button:has-text("Create & Launch Studio")');
    await assertDomVisible(page.locator('header :text("Stage 01 Gate Cinema")'), 'Studio Header');

    await page.click('header button:has-text("Hub")');
    await assertDomVisible(page.locator('text=Stage 01 Gate Cinema'), 'Project card in Hub');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await assertDomVisible(page.locator('text=Stage 01 Gate Cinema'), 'Project card in Hub after reload');
    await page.screenshot({ path: path.join(checkpointDir, '03_project_created_and_reloaded.png'), fullPage: true });
    pass('Checkpoint 03', 'Captured 03_project_created_and_reloaded.png');

    // -------------------------------------------------------------------------
    // CHECKPOINT 04: Invalid Gemini key in Vault -> Unverified / Failed + full error
    // -------------------------------------------------------------------------
    await page.click('button:has-text("AI Provider Vault")');
    await assertDomVisible(page.locator('text=Global AI Provider Vault & FinOps'), 'AI Vault');

    await page.click('button:has-text("Add Provider Key")');
    await page.selectOption('select', 'GEMINI');
    await page.fill('input[placeholder="e.g. Studio Runway Primary"]', 'Invalid Gemini Key');
    await page.fill('input[placeholder="sk-... or token"]', 'AIzaInvalidStage01GateKey999');
    await page.click('button:has-text("Encrypt & Save")');
    await assertDomVisible(page.locator('text=Invalid Gemini Key'), 'Invalid Gemini Key row');

    await page.locator('button:has-text("Verify")').first().click();
    await assertDomVisible(page.locator('[data-testid="credential-feedback-panel"]'), 'Full error panel', 15000);
    await assertDomVisible(page.locator('[data-testid="credential-failed-badge"]'), 'Unverified / Failed badge');
    await page.screenshot({ path: path.join(checkpointDir, '04_vault_invalid_key_error.png'), fullPage: true });
    pass('Checkpoint 04', 'Captured 04_vault_invalid_key_error.png');

    // Remove invalid key before Checkpoint 05
    await page.locator('div.divide-y button:has(svg.lucide-trash-2)').first().click();
    await page.waitForTimeout(500);

    // -------------------------------------------------------------------------
    // CHECKPOINT 05: Valid Gemini key + multi-model fallback -> Verified ✓ persists reload
    // -------------------------------------------------------------------------
    const liveKey = process.env.GEMINI_API_KEY;
    let endpointOverride = '';
    if (!liveKey) {
      const started = await startGeminiProtocolEndpoint();
      localGeminiServer = started.server;
      endpointOverride = `http://127.0.0.1:${started.port}/v1beta`;
    }

    await page.click('button:has-text("Add Provider Key")');
    await page.selectOption('select', 'GEMINI');
    await page.fill('input[placeholder="e.g. Studio Runway Primary"]', 'Active Gemini Flash Key');
    await page.fill('input[placeholder="sk-... or token"]', liveKey || 'AIzaStage01LiveFallbackTestKey');
    if (endpointOverride) {
      await page.fill('input[placeholder*="openrouter.ai"]', endpointOverride);
    }
    await page.click('button:has-text("Encrypt & Save")');
    await assertDomVisible(page.locator('text=Active Gemini Flash Key'), 'Active Gemini Flash Key row');

    await page.locator('button:has-text("Verify")').first().click();
    await assertDomVisible(page.locator('[data-testid="credential-verified-badge"]'), 'Verified ✓ badge', 15000);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await assertDomVisible(page.locator('[data-testid="credential-verified-badge"]'), 'Verified ✓ badge after reload');
    await page.screenshot({ path: path.join(checkpointDir, '05_vault_valid_gemini_verified.png'), fullPage: true });
    pass('Checkpoint 05', 'Captured 05_vault_valid_gemini_verified.png');

    // -------------------------------------------------------------------------
    // CHECKPOINT 06: Custom OpenAI-compatible provider (Base URL + Model ID) + reload
    // -------------------------------------------------------------------------
    await page.click('button:has-text("Add Provider Key")');
    await page.selectOption('select', 'CUSTOM_COMPATIBLE');
    await page.fill('input[placeholder="e.g. Studio Runway Primary"]', 'Local Ollama / OpenRouter');
    await page.fill('input[placeholder="sk-... or token"]', 'sk-or-v1-custom-compatible-test-key');
    await page.fill('input[placeholder*="openrouter.ai"]', 'https://openrouter.ai/api/v1');
    await page.fill('input[placeholder*="gemini-2.5-flash"]', 'anthropic/claude-3.5-sonnet');
    await page.click('button:has-text("Encrypt & Save")');
    await assertDomVisible(page.locator('text=Local Ollama / OpenRouter'), 'Custom provider row');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await assertDomVisible(page.locator('text=Local Ollama / OpenRouter'), 'Custom provider persisted after reload');
    await assertDomVisible(page.locator('text=anthropic/claude-3.5-sonnet'), 'Custom Model ID persisted after reload');
    await page.screenshot({ path: path.join(checkpointDir, '06_vault_custom_provider_added.png'), fullPage: true });
    pass('Checkpoint 06', 'Captured 06_vault_custom_provider_added.png');

    // -------------------------------------------------------------------------
    // CHECKPOINT 07: Sync Balance & Delete Key -> reload -> clean removal
    // -------------------------------------------------------------------------
    await page.locator('button:has-text("Sync Balance")').first().click();
    await page.waitForTimeout(800);
    // Delete both keys cleanly
    while ((await page.locator('div.divide-y button:has(svg.lucide-trash-2)').count()) > 0) {
      await page.locator('div.divide-y button:has(svg.lucide-trash-2)').first().click();
      await page.waitForTimeout(500);
    }
    await page.reload({ waitUntil: 'domcontentloaded' });
    await assertDomVisible(page.locator('text=No provider keys stored'), 'Vault empty state after reload');
    await page.screenshot({ path: path.join(checkpointDir, '07_vault_sync_balance_and_delete.png'), fullPage: true });
    pass('Checkpoint 07', 'Captured 07_vault_sync_balance_and_delete.png');

    if (consoleErrors.length > 0 || pageErrors.length > 0) {
      throw new Error(`Console/Page errors: console=${JSON.stringify(consoleErrors)} page=${JSON.stringify(pageErrors)}`);
    }

    console.log('\n=====================================================================');
    console.log(`   ${colors.green}STAGE 01 CERTIFICATION GATE: 7/7 CHECKPOINTS PASSED!${colors.reset}`);
    console.log('=====================================================================\n');
    process.exit(0);
  } catch (err) {
    console.error(`\n${colors.red}[GATE-01 FAILED]${colors.reset} ${err.stack || err.message}`);
    process.exit(1);
  } finally {
    if (browser) await browser.close().catch(() => {});
    killProcesses();
    await cleanupTestData();
  }
}

run();
