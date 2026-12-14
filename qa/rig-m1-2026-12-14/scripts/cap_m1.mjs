// Defender captures for Milestone 1: booth clips (raw retarget, the game's aim points), the anim lab's shipped body
// (rifle aim/shoot/reload, pistol, bandage, death, jog, sprint) and the character-select screen. Tag = v1 | v2.
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(process.env.HOME + '/node_modules/');
const { chromium } = require('playwright');
const tag = process.argv[2];
const OUT = new URL(`./caps/${tag}/`, import.meta.url).pathname; fs.mkdirSync(OUT, { recursive: true });
const BASE = 'http://localhost:5241';
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: 900, height: 900 } });
const errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.type() + ': ' + m.text().slice(0, 200)); });
const SHOTS = [['Idle_FoldArms_Loop', 'front', 0.5], ['Bandage_Loop', '34', 1.0], ['Death01', 'side', 0.5], ['MonsterTransformation', 'front', 1.2],
  ['Pistol_Aim_Neutral', '34', 0.3], ['Jog_Fwd_Loop', 'side', 0.15], ['Sprint_Loop', 'side', 0.15], ['A_TPose', 'front', 0]];
for (const [clip, view, t] of SHOTS) {
  await page.goto(`${BASE}/motion-booth.html?model=defender&clip=${clip}&view=${view}&skeleton=0`);
  await page.waitForFunction(() => window.__booth?.ready, null, { timeout: 120000 });
  await page.waitForTimeout(1200);
  await page.evaluate((t) => window.__booth.seek(t), t);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/booth_${clip}.png` });
}
await page.setViewportSize({ width: 1800, height: 900 });
for (const [name, q, waits] of [
  ['rifle', 'actions=aim,shoot,reload', [1500, 4200, 8200]],
  ['pistol', 'actions=idle,walk', [1500, 4800]],
  ['bandage_death', 'actions=bandage,death', [1800, 6500]],
  ['jog_sprint', 'actions=jog,sprint', [2500, 6000]],
  ['jog_sprint_raw', 'actions=jog,sprint&raw=1', [2500, 6000]],
]) {
  await page.goto(`${BASE}/anim-lab.html?survivor=defender&${q}`);
  await page.waitForFunction(() => window.__lab, null, { timeout: 120000 });
  const t0 = Date.now();
  for (const w of waits) {
    const dt = w - (Date.now() - t0); if (dt > 0) await page.waitForTimeout(dt);
    const act = await page.evaluate(() => window.__lab.action);
    await page.screenshot({ path: `${OUT}/lab_${name}_${w}_${String(act).replace(/\s/g, '-')}.png` });
  }
}
await page.setViewportSize({ width: 1600, height: 900 });
await page.goto(`${BASE}/`);
await page.waitForTimeout(9000);
await page.screenshot({ path: `${OUT}/game_select.png` });
fs.writeFileSync(`${OUT}/errors.json`, JSON.stringify([...new Set(errs)], null, 1));
await browser.close(); console.log('done', tag, 'errors', new Set(errs).size);
