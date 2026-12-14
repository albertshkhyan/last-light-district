// Anim lab (/anim-lab.html, the game's PlayerModel in the bottom "after" row) per survivor, fix ON vs OFF (same request
// interception as verify_fix.mjs). Collects the lab's per-action planted-foot slide and lock releases.
// usage: node verify_lab.mjs [survivors] [modes] [repeats=2]
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire(process.env.HOME + '/node_modules/');
const { chromium } = require('playwright');
const here = path.dirname(new URL(import.meta.url).pathname);
const out = path.join(here, process.env.LAB_OUT ?? '../out_verify/lab');
fs.mkdirSync(out, { recursive: true });
const [survs = 'defender,engineer,fighter,scout', modes = 'on,off', reps = '2'] = process.argv.slice(2);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu'] });
for (let rep = 1; rep <= +reps; rep++) for (const surv of survs.split(',')) for (const mode of modes.split(',')) {
  const tag = `${surv}_${mode}_r${rep}`;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  let patched = 0;
  await page.route(/\/src\/game\/PlayerModel\.ts/, async (route) => {
    const r = await route.fetch(); let body = await r.text();
    patched = body.split('this.mixerPose.restore();').length - 1;
    if (mode === 'off') body = body.replace('this.mixerPose.restore();', '/* QA: fix off */');
    await route.fulfill({ response: r, body });
  });
  await page.goto(`http://localhost:5241/anim-lab.html?survivor=${surv}${process.env.LAB_ACTIONS ? '&actions=' + process.env.LAB_ACTIONS : ''}`);
  await page.waitForFunction(() => window.__lab?.finished, null, { timeout: 240000, polling: 1000 });
  const results = await page.evaluate(() => window.__lab.results.map((r) => ({ action: r.action, after: r.after, lockReleases: r.lockReleases })));
  fs.writeFileSync(`${out}/${tag}.json`, JSON.stringify({ tag, surv, mode, rep, patched, errs, results }, null, 1));
  console.log(tag, 'patched', patched, 'errors', errs.length, results.length, 'actions');
  await ctx.close();
}
await browser.close();
