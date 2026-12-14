import { createRequire } from 'node:module';
const require = createRequire(process.env.HOME + '/node_modules/');
const { chromium } = require('playwright');
const OUT = new URL('./web/', import.meta.url).pathname;
const BASE = 'http://localhost:5241';
const model = process.argv[2] ?? 'defender', prefix = process.argv[3] ?? 'hand';
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: 900, height: 900 } });
page.on('pageerror', (e) => console.log('PAGEERR', e.message));
const SHOTS = [['Idle_FoldArms_Loop', 'front', 0.5], ['Yes', 'front', 0.6], ['Bandage_Loop', '34', 1.0], ['Death01', 'side', 0.5], ['MonsterTransformation', 'front', 1.2], ['Pistol_Aim_Neutral', '34', 0.3], ['Pistol_Idle_Loop', '34', 0.3]];
for (const mode of ['before', 'after']) for (const [clip, view, t] of SHOTS) {
  const first = mode === 'before' ? 'A_TPose' : clip;
  await page.goto(`${BASE}/motion-booth.html?model=${model}&clip=${first}&view=${view}&skeleton=0`);
  await page.waitForFunction(() => window.__booth?.ready, null, { timeout: 120000 });
  if (mode === 'before') {
    // HEAD behaviour: no aim points (hands aimed at their first mapped child, the thumb)
    await page.evaluate(async (clip) => { const m = await import('/src/game/survivors.ts'); delete m.UAL_SKELETON.aim; await window.__booth.set({ clip }); }, clip);
  }
  await page.waitForTimeout(1500);
  await page.evaluate((t) => window.__booth.seek(t), t);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/${prefix}_${clip}_${mode}.png` });
}
await browser.close(); console.log('done');
