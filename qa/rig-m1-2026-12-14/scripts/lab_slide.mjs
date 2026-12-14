// Planted-foot slide from the anim lab's own meter (the "after" body = the shipped PlayerModel), per survivor and mode.
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(process.env.HOME + '/node_modules/');
const { chromium } = require('playwright');
const [tag, ...runs] = process.argv.slice(2); // runs: survivor:raw
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 800 } });
page.on('pageerror', (e) => console.log('PAGEERR', e.message));
const out = {};
for (const r of runs) {
  const [sv, raw] = r.split(':');
  await page.goto(`http://localhost:5241/anim-lab.html?survivor=${sv}&raw=${raw}&actions=walk,jog,sprint`);
  await page.waitForFunction(() => window.__lab?.finished, null, { timeout: 180000, polling: 500 });
  const res = await page.evaluate(() => window.__lab.results.map((x) => ({ action: x.action, before: x.before.slideMean, after: x.after.slideMean, p50: x.after.slideP50, p90: x.after.slideP90, n: x.after.plantedFrames })));
  out[r] = res; console.log(r, JSON.stringify(res));
}
fs.writeFileSync(`lab_slide_${tag}.json`, JSON.stringify(out, null, 1));
await browser.close();
