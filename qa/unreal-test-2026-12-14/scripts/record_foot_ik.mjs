// Records compare/walk-foot-ik.html (Game | Unreal FK | Unreal FK + foot IK) at v m/s: feet close-up, side and the
// gameplay camera, ~secs each, stills at matched stride phases, live per-foot stats; joins the clips into one MP4.
// usage: node record_foot_ik.mjs [out dir=compare/out_foot_ik] [v=1.4] [secs=8]
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
const require = createRequire(process.env.HOME + '/node_modules/');
const { chromium } = require('playwright');
const [out = 'compare/out_foot_ik', v = '1.4', secs = '8'] = process.argv.slice(2);
fs.mkdirSync(`${out}/raw`, { recursive: true }); fs.mkdirSync(`${out}/stills`, { recursive: true });
const size = { width: 1920, height: 1080 };
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu'] });
const res = { v: +v, views: {} }, clips = [];
const stills = { feet: [0, 0.1, 0.2, 0.3, 0.6, 0.7, 0.8], side: [0, 0.25, 0.5, 0.75], game: [0, 0.25, 0.5, 0.75] };
for (const view of ['feet', 'side', 'game']) {
  const ctx = await browser.newContext({ viewport: size, recordVideo: { dir: `${out}/raw`, size } });
  const page = await ctx.newPage(); const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  const t0 = Date.now();
  await page.goto(`http://localhost:5241/qa/unreal-test-2026-12-14/compare/walk-foot-ik.html?v=${v}&view=${view}`);
  await page.waitForFunction(() => window.__cmp?.ready, null, { timeout: 120000 });
  const lead = (Date.now() - t0) / 1000;
  await page.waitForTimeout(+secs * 1000);
  const fps = await page.evaluate(() => new Promise((r) => { let n = 0; const s = performance.now(); const f = () => { n++; if (performance.now() - s < 1000) requestAnimationFrame(f); else r(n); }; requestAnimationFrame(f); }));
  res.views[view] = { stats: await page.evaluate(() => window.__cmp.stats()), fps, errors: errs };
  for (const u of stills[view]) { await page.evaluate((u) => window.__cmp.pause(u), u); await page.waitForTimeout(150); await page.screenshot({ path: `${out}/stills/${view}_u${u}.png` }); }
  const vid = page.video(); await ctx.close();
  const raw = await vid.path(), mp4 = `${out}/raw/${view}.mp4`;
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(lead + 0.5), '-t', String(+secs - 0.5), '-i', raw, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-r', '30', '-crf', '22', mp4]);
  fs.rmSync(raw); clips.push(mp4);
}
fs.writeFileSync(`${out}/raw/list.txt`, clips.map((c) => `file '${fs.realpathSync(c)}'`).join('\n'));
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', `${out}/raw/list.txt`, '-c', 'copy', `${out}/walk_foot_ik_${v}mps.mp4`]);
fs.writeFileSync(`${out}/page_stats.json`, JSON.stringify(res, null, 1));
console.log(JSON.stringify(res, null, 1));
await browser.close();
