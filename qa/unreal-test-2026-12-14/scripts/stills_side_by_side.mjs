// Paused stills of compare/walk-side-by-side.html at matched stride phases (0 = left foot down): full body side view,
// knees close up (side), wrists close up (front and 3/4). usage: node stills_side_by_side.mjs [out dir=compare/out/stills]
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(process.env.HOME + '/node_modules/');
const { chromium } = require('playwright');
const [out = 'compare/out/stills'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 800 } });
await page.goto('http://localhost:5241/qa/unreal-test-2026-12-14/compare/walk-side-by-side.html?v=1.4&view=side');
await page.waitForFunction(() => window.__cmp?.ready, null, { timeout: 120000 });
await page.waitForTimeout(3000);
const shots = [
  ['body_side', 'side', 4.6, 0.9, [0, 0.25, 0.5, 0.75]],
  ['knees_side', 'side', 2.1, 0.45, [0, 0.15, 0.3, 0.65, 0.8]],
  ['wrists_front', 'front', 1.9, 1.0, [0, 0.25, 0.5, 0.75]],
  ['wrists_34', '34', 1.9, 1.0, [0.25, 0.75]],
];
for (const [name, view, dist, y, us] of shots) for (const u of us) {
  await page.evaluate(([v, d, y, u]) => { window.__cmp.view(v, d, y); window.__cmp.pause(u); }, [view, dist, y, u]);
  await page.waitForTimeout(120);
  await page.screenshot({ path: `${out}/${name}_u${u}.png` });
}
await browser.close();
console.log(fs.readdirSync(out).join('\n'));
