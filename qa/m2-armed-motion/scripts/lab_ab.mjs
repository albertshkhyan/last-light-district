// Anim lab A/B for M2 changes without touching disk: a named patch is applied to a served source file in the "off" runs
// (Playwright page.route), as qa/gameplay-audit-2026-12-14/scripts/verify_lab.mjs does for the mixer-pose fix.
// Collects the template gait table (__lab.gait) and the lab's per-action planted-foot slide (the "after" row = the game's
// PlayerModel).
// usage (repo root): node qa/m2-armed-motion/scripts/lab_ab.mjs <patch> [survivors] [modes=on,off] [repeats=2]
//   env: PORT (dev server, default 5199), RAW=1 (clips only), LAB_ACTIONS (comma list), LAB_OUT (folder under ../out)
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire(process.env.HOME + '/node_modules/');
const { chromium } = require('playwright');

/** off = the code before the change: [served file pattern, exact text, replacement]. */
const PATCHES = {
  sprint: [/\/src\/game\/SurvivorAssets\.ts/, 'if (cal) {', 'if (false) {'],
};
const [patchName, survs = 'defender,engineer,fighter,scout', modes = 'on,off', reps = '2'] = process.argv.slice(2);
const patch = PATCHES[patchName];
if (!patch) throw new Error(`patch? ${Object.keys(PATCHES).join(', ')}`);
const here = path.dirname(new URL(import.meta.url).pathname);
const out = path.join(here, '../out', process.env.LAB_OUT ?? `lab_${patchName}${process.env.RAW === '1' ? '_raw' : ''}`);
fs.mkdirSync(out, { recursive: true });
const port = process.env.PORT ?? '5199';
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu'] });
for (let rep = 1; rep <= +reps; rep++) for (const surv of survs.split(',')) for (const mode of modes.split(',')) {
  const tag = `${surv}_${mode}_r${rep}`;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  let found = 0;
  await page.route(patch[0], async (route) => {
    const r = await route.fetch(); let body = await r.text();
    found = body.split(patch[1]).length - 1;
    if (mode === 'off') body = body.replace(patch[1], patch[2]);
    await route.fulfill({ response: r, body });
  });
  const qs = new URLSearchParams({ survivor: surv });
  if (process.env.RAW === '1') qs.set('raw', '1');
  if (process.env.LAB_ACTIONS) qs.set('actions', process.env.LAB_ACTIONS);
  await page.goto(`http://localhost:${port}/anim-lab.html?${qs}`);
  await page.waitForFunction(() => window.__lab?.finished, null, { timeout: 300000, polling: 1000 });
  const data = await page.evaluate(() => ({
    gait: Object.fromEntries(Object.entries(window.__lab.gait).map(([k, g]) => [k, { speed: +g.speed.toFixed(3), phase: +g.phase.toFixed(3), slip: +g.slip.toFixed(3) }])),
    results: window.__lab.results.map((r) => ({ action: r.action, after: r.after, lockReleases: r.lockReleases })),
  }));
  fs.writeFileSync(`${out}/${tag}.json`, JSON.stringify({ tag, surv, mode, rep, raw: process.env.RAW === '1', found, errs, ...data }, null, 1));
  const sl = data.results.map((r) => `${r.action} ${r.after?.slideMean ?? '-'}`).join(', ');
  console.log(tag, 'found', found, 'errors', errs.length, '| sprint', data.gait.Sprint_Loop?.speed, 'jog', data.gait.Jog_Fwd_Loop?.speed, '|', sl);
  await ctx.close();
}
await browser.close();
