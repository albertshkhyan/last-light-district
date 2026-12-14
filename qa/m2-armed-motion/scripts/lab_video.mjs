// Records the anim lab for one survivor with a patch on and off, then stacks the two side by side (left: off = before).
// usage (repo root): node qa/m2-armed-motion/scripts/lab_video.mjs <patch> <survivor> <actions> <out.mp4>
//   env: PORT (default 5199), RAW=1
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire(process.env.HOME + '/node_modules/');
const { chromium } = require('playwright');
const PATCHES = { sprint: [/\/src\/game\/SurvivorAssets\.ts/, 'if (cal) {', 'if (false) {'] };
const [name, surv, actions, outFile] = process.argv.slice(2);
const patch = PATCHES[name];
const tmp = fs.mkdtempSync(path.join(path.dirname(outFile), '.rec-'));
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu'] });
const vids = {};
for (const mode of ['off', 'on']) {
  const ctx = await browser.newContext({ viewport: { width: 960, height: 540 }, recordVideo: { dir: path.join(tmp, mode), size: { width: 960, height: 540 } } });
  const page = await ctx.newPage();
  await page.route(patch[0], async (route) => {
    const r = await route.fetch(); let body = await r.text();
    if (mode === 'off') body = body.replace(patch[1], patch[2]);
    await route.fulfill({ response: r, body });
  });
  const qs = new URLSearchParams({ survivor: surv, actions });
  if (process.env.RAW === '1') qs.set('raw', '1');
  await page.goto(`http://localhost:${process.env.PORT ?? '5199'}/anim-lab.html?${qs}`);
  await page.waitForFunction(() => window.__lab, null, { timeout: 120000, polling: 200 });
  await page.evaluate((t) => { const d = document.createElement('div'); d.textContent = t;
    d.style.cssText = 'position:fixed;left:50%;top:8px;transform:translateX(-50%);z-index:99;font:bold 20px system-ui;color:#fff;background:#000a;padding:4px 10px;border-radius:4px';
    document.body.appendChild(d); }, mode === 'off' ? 'PATCH OFF (before)' : 'PATCH ON (after)');
  await page.waitForFunction(() => window.__lab?.finished, null, { timeout: 300000, polling: 500 });
  await ctx.close();
  vids[mode] = await page.video().path();
}
await browser.close();
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', vids.off, '-i', vids.on, '-filter_complex',
  '[0:v][1:v]hstack=inputs=2:shortest=1',
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '22', outFile]);
fs.rmSync(tmp, { recursive: true, force: true });
console.log('wrote', outFile);
