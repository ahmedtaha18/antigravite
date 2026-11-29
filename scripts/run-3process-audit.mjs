import { spawn, execSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import { S3Client, ListObjectsV2Command, DeleteObjectsCommand } from '@aws-sdk/client-s3';
import { PrismaClient } from '@prisma/client';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootCwd = path.resolve(__dirname, '..');
const apiCwd = path.resolve(rootCwd, 'apps/api');
const webCwd = path.resolve(rootCwd, 'apps/web');

console.log('=====================================================================');
console.log('   CINECRAFT STUDIO v1.1 - 3-PROCESS FULL-STACK E2E AUDIT');
console.log('=====================================================================\n');

let apiProcess = null;
let workerProcess = null;
let webProcess = null;

let apiPid = null;
let workerPid = null;

const workerLogs = [];
const apiLogs = [];

function killProcesses() {
  console.log('\n[TEARDOWN] Terminating 3 application processes...');
  if (apiProcess && !apiProcess.killed) {
    try { process.kill(apiProcess.pid, 'SIGKILL'); } catch (e) {}
  }
  if (workerProcess && !workerProcess.killed) {
    try { process.kill(workerProcess.pid, 'SIGKILL'); } catch (e) {}
  }
  if (webProcess && !webProcess.killed) {
    try { process.kill(webProcess.pid, 'SIGKILL'); } catch (e) {}
  }
}

process.on('exit', killProcesses);
process.on('SIGINT', () => { killProcesses(); process.exit(1); });
process.on('SIGTERM', () => { killProcesses(); process.exit(1); });

async function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function main() {
  // 1. Launch API Core
  console.log('[1/5] Booting CineCraft API Core (node dist/main.js)...');
  apiProcess = spawn('node', ['dist/main.js'], {
    cwd: apiCwd,
    env: { ...process.env, PORT: '4000', NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  apiProcess.stdout.on('data', (d) => {
    const str = d.toString();
    apiLogs.push(str);
    const m = str.match(/\[API_SERVER_PID=(\d+)\]/);
    if (m) {
      apiPid = m[1];
      console.log(`  >>> API LOG: Captured API_SERVER_PID = ${apiPid}`);
    }
  });

  // 2. Launch Standalone BullMQ Worker
  console.log('[2/5] Booting CineCraft Standalone BullMQ Worker (node dist/worker.js)...');
  workerProcess = spawn('node', ['dist/worker.js'], {
    cwd: apiCwd,
    env: { ...process.env, NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  workerProcess.stdout.on('data', (d) => {
    const str = d.toString();
    workerLogs.push(str);
    const m = str.match(/\[BULLMQ_WORKER_PID=(\d+)\]/);
    if (m) {
      workerPid = m[1];
      console.log(`  >>> WORKER LOG: Captured BULLMQ_WORKER_PID = ${workerPid}`);
    }
    if (str.includes('[JobsProcessor]') || str.includes('[ExportProcessor]')) {
      console.log(`  >>> WORKER EVENT: ${str.trim()}`);
    }
  });

  // 3. Launch Web Server
  console.log('[3/5] Booting CineCraft Web Studio (npm run dev)...');
  webProcess = spawn('npm.cmd', ['run', 'dev'], {
    cwd: webCwd,
    env: { ...process.env },
    shell: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  // 4. Verify Endpoints Health
  console.log('[4/5] Verifying API (port 4000) and Web (port 5173) readiness...');
  let apiHealthy = false;
  let webHealthy = false;

  for (let i = 0; i < 40; i++) {
    await sleep(500);
    if (!apiHealthy) {
      try {
        const res = await fetch('http://localhost:4000/api/v1/health');
        if (res.ok) apiHealthy = true;
      } catch (e) {}
    }
    if (!webHealthy) {
      try {
        const res = await fetch('http://localhost:5173');
        if (res.ok) webHealthy = true;
      } catch (e) {}
    }
    if (apiHealthy && webHealthy) break;
  }

  if (!apiHealthy) throw new Error('API server failed to become healthy on port 4000');
  if (!webHealthy) throw new Error('Web Studio failed to become healthy on port 5173');

  console.log(`  ✓ API Health: http://localhost:4000/api/v1/health (200 OK)`);
  console.log(`  ✓ Web Studio: http://localhost:5173 (200 OK)`);
  console.log(`  ✓ Process Isolation Proof: API_SERVER_PID=${apiPid || apiProcess.pid} !== BULLMQ_WORKER_PID=${workerPid || workerProcess.pid}`);

  if ((apiPid || apiProcess.pid) === (workerPid || workerProcess.pid)) {
    throw new Error('FATAL: API and Worker PIDs must be distinct!');
  }

  // 5. Run 8-Stage E2E Audit Script
  console.log('\n[5/5] Executing scripts/live-e2e-audit.mjs against 3-process stack...\n');
  const auditPromise = new Promise((resolve, reject) => {
    const auditProc = spawn('node', ['scripts/live-e2e-audit.mjs'], {
      cwd: rootCwd,
      env: { ...process.env, API_URL: 'http://localhost:4000/api/v1' },
      stdio: 'inherit',
    });

    auditProc.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Audit script exited with non-zero exit code: ${code}`));
    });
  });

  await auditPromise;
  console.log('\n✓ LIVE 8-STAGE E2E AUDIT PASSED 100% ACROSS ALL STAGES!\n');

  // Verify Worker activity
  const jobsProcessed = workerLogs.some(l => l.includes('[JobsProcessor]'));
  const exportsProcessed = workerLogs.some(l => l.includes('[ExportProcessor]'));
  console.log(`  - BullMQ Worker executed AI Jobs:       ${jobsProcessed}`);
  console.log(`  - BullMQ Worker executed FFmpeg Export: ${exportsProcessed}`);

  killProcesses();

  // Pristine Reset
  console.log('\n=====================================================================');
  console.log('   PRISTINE WORKSPACE RESET & TEARDOWN VERIFICATION');
  console.log('=====================================================================\n');

  const prisma = new PrismaClient({
    datasources: {
      db: {
        url: 'postgresql://cinecraft:cinecraft_secure_password@localhost:5432/cinecraft_db?schema=public',
      },
    },
  });

  console.log('Resetting PostgreSQL database schema via prisma migrate reset...');
  execSync('npx prisma migrate reset --force', {
    cwd: apiCwd,
    stdio: 'inherit',
    env: { ...process.env },
  });

  console.log('Purging MinIO S3 bucket (cinecraft-assets)...');
  const s3 = new S3Client({
    endpoint: 'http://localhost:9000',
    region: 'us-east-1',
    credentials: {
      accessKeyId: 'minio_admin',
      secretAccessKey: 'minio_secure_password',
    },
    forcePathStyle: true,
  });

  const listRes = await s3.send(new ListObjectsV2Command({ Bucket: 'cinecraft-assets' }));
  if (listRes.Contents && listRes.Contents.length > 0) {
    const deleteObjects = listRes.Contents.map(obj => ({ Key: obj.Key }));
    await s3.send(new DeleteObjectsCommand({
      Bucket: 'cinecraft-assets',
      Delete: { Objects: deleteObjects },
    }));
    console.log(`  ✓ Deleted ${deleteObjects.length} objects from MinIO bucket.`);
  }

  // Count verification
  const userCount = await prisma.user.count();
  const projCount = await prisma.project.count();
  const mediaCount = await prisma.mediaAsset.count();
  const postList = await s3.send(new ListObjectsV2Command({ Bucket: 'cinecraft-assets' }));
  const s3Count = postList.KeyCount || 0;

  console.log('\nVerification Counts (Target: 0):');
  console.log(`  - Users in DB:         ${userCount}`);
  console.log(`  - Projects in DB:      ${projCount}`);
  console.log(`  - Media Assets in DB:  ${mediaCount}`);
  console.log(`  - MinIO Objects in S3: ${s3Count}`);

  await prisma.$disconnect();

  if (userCount !== 0 || projCount !== 0 || mediaCount !== 0 || s3Count !== 0) {
    throw new Error('Workspace reset failed: Non-zero entities remain!');
  }

  console.log('\n✓ PRISTINE RESET VERIFIED: EXACTLY ZERO ARTIFACTS REMAIN.');
  process.exit(0);
}

main().catch((err) => {
  console.error('\n❌ 3-PROCESS AUDIT FAILED:', err);
  killProcesses();
  process.exit(1);
});
