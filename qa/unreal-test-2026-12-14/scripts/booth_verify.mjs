// Motion booth load check for a test GLB: loads ?model=defender,test:<glb>&clip=<clip>&testclip=<its clip>, saves the
// booth's live metrics after 6 s (side view), and two paused frames at different clip times to show the skeleton moves.
// usage: node booth_verify.mjs <test path under /qa> <clip> <testclip> <out dir>
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(process.env.HOME + '/node_modules/');
const { chromium } = require('playwright');
const [test, clip, testclip, out] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const errs = [], logs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`${m.type()}: ${m.text()}`); });
await page.goto(`http://localhost:5241/motion-booth.html?model=defender,test:${test}&clip=${clip}&testclip=${testclip}&view=side&skeleton=1`);
await page.waitForFunction(() => window.__booth?.ready, null, { timeout: 120000 });
await page.waitForTimeout(6000);
const res = { url: page.url(), clips: await page.evaluate(() => window.__booth.clips?.()), metrics: await page.evaluate(() => window.__booth.metrics()) };
await page.screenshot({ path: `${out}/booth_live_side.png` });
for (const t of [0.15, 0.82]) { await page.evaluate((t) => window.__booth.seek(t), t); await page.waitForTimeout(300); await page.screenshot({ path: `${out}/booth_seek_${t}.png` }); }
res.errors = errs; res.console = logs.slice(0, 20);
fs.writeFileSync(`${out}/booth_verify.json`, JSON.stringify(res, null, 1));
console.log(JSON.stringify({ ...res, clips: undefined }, null, 1).slice(0, 3000));
await browser.close();
