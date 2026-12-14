import { createRequire } from 'node:module';
const require = createRequire(process.env.HOME + '/node_modules/');
const { chromium } = require('playwright');
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 800 } });
await page.goto(`http://localhost:5241/anim-lab.html?survivor=defender&raw=1&actions=walk,jog`);
await page.waitForFunction(() => window.__lab?.finished, null, { timeout: 180000, polling: 500 });
const r = await page.evaluate(() => ({ res: window.__lab.results.map((x) => ({ a: x.action, big: x.after.bigSlides })), log: window.__lab.slideLog.filter((e) => e.body === 1 && !String(e.act).startsWith('TOE')) }));
for (const x of r.res) { const h = {}; for (const t of x.big) { const b = (Math.floor(t * 2) / 2).toFixed(1); h[b] = (h[b] ?? 0) + 1; } console.log(x.a, 'big-slide frames per 0.5 s:', JSON.stringify(h)); }
const j = r.log.filter((e) => e.act === 'jog'); const piv = {}; for (const e of j) piv[e.pivot] = (piv[e.pivot] ?? 0) + 1;
console.log('jog >30cm/s by pivot', JSON.stringify(piv), 'loco', JSON.stringify([...new Set(j.map((e) => JSON.stringify(e.loco)))].slice(0, 3)));
await browser.close();
