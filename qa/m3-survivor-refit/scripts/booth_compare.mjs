// Motion booth stills of one survivor, original body (v1, left) against the refitted one (v2, right): the same clip, view
// and clip times, full body, no gun or hand IK (the booth plays the retargeted clip alone). One PNG per view, a row per time.
// usage (repo root): node qa/m3-survivor-refit/scripts/booth_compare.mjs <survivor> <file> <clip> <views> <times> <out prefix>
//   e.g. scout grey_hoodie Jog_Fwd_Loop side,back 0.1,0.3 qa/m3-survivor-refit/out/scout_jog   env: PORT (5199)
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire(process.env.HOME + '/node_modules/');
const { chromium } = require('playwright');
const [surv, file, clip, views, times, prefix] = process.argv.slice(2);
if (!prefix) throw new Error('usage: booth_compare.mjs <survivor> <file> <clip> <views> <times> <out prefix>');
const tmp = fs.mkdtempSync(path.join(path.dirname(path.resolve(prefix)), '.booth-'));
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu'] });
const errs = [];
for (const tag of ['v1', 'v2']) {
  const page = await browser.newPage({ viewport: { width: 700, height: 900 } });
  page.on('pageerror', (e) => errs.push(`${tag}: ${e.message}`));
  if (tag === 'v1') await page.route(/\/src\/game\/survivors\.ts/, async (route) => {
    const r = await route.fetch(); let body = await r.text();
    for (const ext of ['.glb', '_lite.glb']) { const a = `${file}_v2${ext}`; if (!body.includes(a)) errs.push(`patch text not found: ${a}`); body = body.replace(a, `${file}${ext}`); }
    await route.fulfill({ response: r, body });
  });
  for (const view of views.split(',')) {
    await page.goto(`http://localhost:${process.env.PORT ?? '5199'}/motion-booth.html?model=${surv}&clip=${clip}&view=${view}&skeleton=0`);
    await page.waitForFunction(() => window.__booth?.ready, null, { timeout: 120000 });
    await page.waitForTimeout(1200);
    for (const [i, t] of times.split(',').entries()) {
      await page.evaluate((t) => window.__booth.seek(t), +t);
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${tmp}/${view}_${i}_${tag}.png` });
    }
  }
  await page.close();
}
await browser.close();
for (const view of views.split(',')) {
  const n = times.split(',').length, inputs = [], rows = [];
  for (let i = 0; i < n; i++) { inputs.push('-i', `${tmp}/${view}_${i}_v1.png`, '-i', `${tmp}/${view}_${i}_v2.png`); rows.push(`[${2 * i}][${2 * i + 1}]hstack[r${i}]`); }
  const stack = n > 1 ? `;${Array.from({ length: n }, (_, i) => `[r${i}]`).join('')}vstack=${n}` : '';
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...inputs, '-filter_complex', rows.join(';') + stack + (n > 1 ? '' : ''), ...(n > 1 ? [] : ['-map', '[r0]']), `${prefix}_${view}.png`]);
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`errors ${errs.length}${errs.length ? ' ' + JSON.stringify(errs.slice(0, 3)) : ''}; wrote ${views.split(',').map((v) => `${prefix}_${v}.png`).join(', ')}`);
