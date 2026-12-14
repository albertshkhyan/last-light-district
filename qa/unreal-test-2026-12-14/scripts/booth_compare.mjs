// Side-by-side in the motion booth: the game's Defender v2 and a test asset, one clip, same treadmill; screenshots
// (side, front) and the booth's live foot metrics after 6 s. usage: node booth_compare.mjs <test path under /qa> <clip> <out dir> [testclip]
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(process.env.HOME + '/node_modules/');
const { chromium } = require('playwright');
const [test, clip = 'Walk_Fwd_Loop', out, testclip] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const errs = []; page.on('pageerror', (e) => errs.push(e.message));
const base = `http://localhost:5241/motion-booth.html?model=defender,test:${test}&clip=${clip}${testclip ? `&testclip=${testclip}` : ''}`;
const res = {};
for (const view of ['front', '34', 'side']) {
  await page.goto(`${base}&view=${view}&skeleton=1`);
  await page.waitForFunction(() => window.__booth?.ready, null, { timeout: 120000 });
  await page.waitForTimeout(6000);
  if (view === 'side') res.metrics = await page.evaluate(() => window.__booth.metrics());
  await page.screenshot({ path: `${out}/booth_${clip}_${view}.png` });
}
res.errors = errs;
fs.writeFileSync(`${out}/booth_${clip}.json`, JSON.stringify(res, null, 1));
console.log(JSON.stringify(res).slice(0, 1500));
await browser.close();
