// Records compare/walk-side-by-side.html (served by the dev server) for each view, saves stills at matched stride
// phases and the page's live slide stats, then joins the clips into one MP4 with ffmpeg.
// usage: node record_side_by_side.mjs [out dir=compare/out] [v=1.4] [seconds per view=8]
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
const require = createRequire(process.env.HOME + '/node_modules/');
const { chromium } = require('playwright');
const [out = 'compare/out', v = '1.4', secs = '8'] = process.argv.slice(2);
fs.mkdirSync(`${out}/raw`, { recursive: true });
const size = { width: 1600, height: 800 };
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu'] });
const res = { v: +v, views: {} };
const clips = [];
for (const view of ['side', 'front', '34']) {
  const ctx = await browser.newContext({ viewport: size, recordVideo: { dir: `${out}/raw`, size } });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  const t0 = Date.now();
  await page.goto(`http://localhost:5241/qa/unreal-test-2026-12-14/compare/walk-side-by-side.html?v=${v}&view=${view}`);
  await page.waitForFunction(() => window.__cmp?.ready, null, { timeout: 120000 });
  const lead = (Date.now() - t0) / 1000;
  await page.waitForTimeout(+secs * 1000);
  const fps = await page.evaluate(() => new Promise((r) => { let n = 0; const s = performance.now(); const f = () => { n++; if (performance.now() - s < 1000) requestAnimationFrame(f); else r(n); }; requestAnimationFrame(f); }));
  res.views[view] = { stats: await page.evaluate(() => window.__cmp.stats()), fps, errors: errs };
  for (const u of view === 'side' ? [0, 0.15, 0.25, 0.5, 0.65, 0.75] : view === 'front' ? [0, 0.25] : [0.25]) {
    await page.evaluate((u) => window.__cmp.pause(u), u); await page.waitForTimeout(150);
    await page.screenshot({ path: `${out}/still_${view}_u${u}.png` });
  }
  const vid = page.video(); await ctx.close();
  const raw = await vid.path(); const mp4 = `${out}/raw/${view}.mp4`;
  // drop the loading lead-in and the paused stills at the end; keep the walking
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(lead + 0.5), '-t', String(+secs - 0.5), '-i', raw, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-r', '30', '-crf', '20', mp4]);
  clips.push(mp4);
}
fs.writeFileSync(`${out}/raw/list.txt`, clips.map((c) => `file '${fs.realpathSync(c)}'`).join('\n'));
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', `${out}/raw/list.txt`, '-c', 'copy', `${out}/walk_side_by_side_${v}mps.mp4`]);
fs.writeFileSync(`${out}/page_stats.json`, JSON.stringify(res, null, 1));
console.log(JSON.stringify(res, null, 1));
await browser.close();
