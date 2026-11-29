import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

const ROOT_OUT = path.resolve('cinecraft-studio/full-studio-walkthrough');
const SCREENSHOT_DIR = path.join(ROOT_OUT, 'screenshots');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT_OUT, 'audit-manifest.json'), 'utf8'));

const GROUPS = [
  {
    out: 'grid_01_stages_1_2.png',
    title: 'CineCraft Studio — Stages 01 & 02 (Auth, Hub, AI Vault & World Bible)',
    filter: (s) => Number(s.stepId) >= 1 && Number(s.stepId) <= 6,
  },
  {
    out: 'grid_02_stages_3_4.png',
    title: 'CineCraft Studio — Stages 03 & 04 (Media Bin, Script, Storyboard & Google Flow)',
    filter: (s) => Number(s.stepId) >= 7 && Number(s.stepId) <= 13,
  },
  {
    out: 'grid_03_stages_5_6.png',
    title: 'CineCraft Studio — Stages 05 & 06 (NLE Timeline, Subtitles, QC & EBU R128 DSP)',
    filter: (s) => Number(s.stepId) >= 14 && Number(s.stepId) <= 21,
  },
  {
    out: 'grid_04_stage_7.png',
    title: 'CineCraft Studio — Stage 07 (FinOps Guard, Snapshots, MP4 Render & FCPXML/EDL)',
    filter: (s) => Number(s.stepId) >= 22 && Number(s.stepId) <= 27,
  },
];

async function run() {
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });
  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();

  try {
    for (const grp of GROUPS) {
      const steps = manifest.steps.filter(grp.filter);
      const tilesHtml = steps
        .map((s) => {
          const b64 = fs.readFileSync(path.join(ROOT_OUT, s.screenshotFile)).toString('base64');
          return `
          <div class="tile">
            <div class="tile-head">
              <span class="step-badge">STEP ${s.stepId}</span>
              <span class="stage-badge">${s.stage}</span>
              <span class="ctrl">${s.controlExercised}</span>
            </div>
            <img src="data:image/png;base64,${b64}" />
          </div>`;
        })
        .join('\n');

      const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; }
  body { margin: 0; padding: 28px; background: #07090f; color: #f1f5f9; font-family: ui-sans-serif, system-ui, sans-serif; }
  h1 { margin: 0 0 20px; font-size: 24px; color: #22d3ee; letter-spacing: 0.3px; }
  .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 20px; }
  .tile { background: #0f172a; border: 2px solid #1e293b; border-radius: 12px; overflow: hidden; }
  .tile-head { display: flex; align-items: center; gap: 10px; padding: 10px 14px; background: #020617; border-bottom: 1px solid #1e293b; }
  .step-badge { background: #22d3ee; color: #020617; font-weight: 800; font-size: 13px; padding: 3px 9px; border-radius: 6px; font-family: monospace; }
  .stage-badge { background: #1e293b; color: #38bdf8; font-weight: 700; font-size: 12px; padding: 3px 8px; border-radius: 6px; font-family: monospace; }
  .ctrl { font-size: 13px; font-weight: 600; color: #e2e8f0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  img { width: 100%; display: block; }
</style>
</head>
<body>
  <h1>${grp.title}</h1>
  <div class="grid">${tilesHtml}</div>
</body>
</html>`;

      await page.setContent(html, { waitUntil: 'load' });
      const outPath = path.join(ROOT_OUT, grp.out);
      await page.screenshot({ path: outPath, fullPage: true });
      console.log(`✓ Generated ${grp.out} (${steps.length} tiles)`);
    }
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
