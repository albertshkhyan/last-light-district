// Visual check with the fix on: QA side camera (window.__qa.view) mid-bandage and after death, per death variant.
import { createRequire } from 'node:module';
import path from 'node:path';
const require = createRequire(process.env.HOME + '/node_modules/');
const { chromium } = require('playwright');
const out = path.join(path.dirname(new URL(import.meta.url).pathname), '../out_verify/shots');
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal'] });
for (const surv of (process.argv[2] ?? 'defender').split(',')) for (const death of ['death', 'transform']) {
  const page = await (await browser.newContext({ viewport: { width: 900, height: 900 } })).newPage();
  await page.goto('http://localhost:5241/');
  await page.waitForFunction(() => window.__qa && window.__game, null, { timeout: 120000 });
  await page.evaluate(async (s) => { await window.__qa.start(true, s); await window.__qa.weapon('rifle'); window.__game.input.locked = true;
    document.querySelectorAll('#hud, .hud, #banner').forEach((e) => { e.style.visibility = 'hidden'; }); await window.__qa.view('side', 2.2); }, surv);
  const keep = setInterval(() => page.evaluate(() => { window.__game.input.locked = true; }).catch(() => {}), 200);
  await page.evaluate(() => { const p = window.__game.player; p.health = p.maxHealth * 0.5; p.bandage(p.maxHealth * 0.3); });
  for (const ms of [500, 1000]) { await page.waitForTimeout(ms === 500 ? 500 : 500); await page.screenshot({ path: `${out}/side_${surv}_bandage_${ms}ms.png` }); }
  await page.waitForTimeout(2500);
  await page.evaluate((d) => { window.__game.body.transformOnDeath = d === 'transform'; window.__game.player.health = 0; }, death);
  await page.waitForTimeout(4500);
  await page.screenshot({ path: `${out}/side_${surv}_${death}_end.png` });
  clearInterval(keep);
  await page.context().close();
}
await browser.close();
console.log('ok');
