// Data-only: keyboard player aiming down sights (ADS speed), W then D, to see whether the strafe-entry hand-off
// (directional walk set dropping out, stride loop twisted under the chest) happens in ordinary keyboard play too.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire(process.env.HOME + '/node_modules/');
const { chromium } = require('playwright');
const here = path.dirname(new URL(import.meta.url).pathname);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
await page.goto('http://localhost:5241/');
await page.waitForFunction(() => window.__qa && window.__game, null, { timeout: 120000 });
await page.evaluate(async () => { await window.__qa.start(true, 'defender'); await window.__qa.weapon('rifle'); });
await page.addScriptTag({ path: path.join(here, 'probe.js') });
const seq = [[0, 'idle ADS'], [1.5, 'W ADS', { keys: ['KeyW'] }], [4, 'D ADS (strafe)', { keys: ['KeyD'] }], [7, 'A ADS (strafe back)', { keys: ['KeyA'] }], [10, 'end']];
const F = await page.evaluate(async (seq) => { window.__game.input.aim = true; await new Promise((r) => setTimeout(r, 600)); return window.__audit.run(seq, 'ADS keys').then(() => window.__audit.frames); }, seq);
fs.writeFileSync(path.join(here, '../out/ads_strafe.json'), JSON.stringify({ seq, F }));
const rows = F.filter((f, i) => i % 6 === 0 && ((f.t > 3.8 && f.t < 5.2) || (f.t > 6.8 && f.t < 8.2)));
for (const f of rows) console.log(f.t.toFixed(2), 'v', Math.hypot(f.vx, f.vz).toFixed(2), 'legYaw', (f.legYaw * 57.3).toFixed(0), 'dirK', f.dirK, Object.entries(f.acts).map(([a, v]) => `${a}:${v[0].toFixed(2)}`).join(' '));
const seg = (a, b) => F.filter((f) => f.t > a && f.t < b);
const mx = (fr) => Math.max(...fr.map((f) => Math.abs(f.legYaw * 57.3))).toFixed(0);
console.log('max |legYaw| W->D window 4-5.5s:', mx(seg(4, 5.5)), ' D->A window 7-8.5s:', mx(seg(7, 8.5)), ' steady D 6-7s:', mx(seg(6, 7)));
await browser.close();
