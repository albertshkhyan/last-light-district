// Verification of the MixerPose fix (src/game/PlayerModel.ts) in the live game, per survivor, fix ON (as served) vs
// fix OFF (the same served module with its one `this.mixerPose.restore();` call blanked by request interception: the
// old behaviour, nothing on disk changes). Sequence: idle, walk 1.4 m/s, idle, bandage (standing), death.
// usage: node verify_fix.mjs [survivors=defender,engineer,fighter,scout] [modes=on,off] [deaths=transform,death]
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire(process.env.HOME + '/node_modules/');
const { chromium } = require('playwright');
const here = path.dirname(new URL(import.meta.url).pathname);
const out = path.join(here, '../out_verify');
fs.mkdirSync(`${out}/shots`, { recursive: true });
const [survs = 'defender,engineer,fighter,scout', modes = 'on,off', deaths = 'transform,death'] = process.argv.slice(2);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu'] });
const seq = (S) => [
  [0, 'idle'], [2.5, 'idle → walk', { stickY: S }], [6, 'walk → idle'], [8.5, 'bandage (standing)'], [13.5, 'death'], [18, 'end'],
];
for (const surv of survs.split(',')) for (const mode of modes.split(',')) for (const death of deaths.split(',')) {
  const tag = `${surv}_${mode}_${death}`;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) errs.push(m.text()); });
  let patched = null;
  await page.route(/\/src\/game\/PlayerModel\.ts/, async (route) => {
    const r = await route.fetch(); let body = await r.text();
    const n = body.split('this.mixerPose.restore();').length - 1;
    if (mode === 'off') body = body.replace('this.mixerPose.restore();', '/* QA: fix off */');
    patched = { restoreCalls: n, off: mode === 'off' };
    await route.fulfill({ response: r, body });
  });
  await page.goto('http://localhost:5241/');
  await page.waitForFunction(() => window.__qa && window.__game, null, { timeout: 120000 });
  await page.evaluate(async (s) => { await window.__qa.start(true, s); await window.__qa.weapon('rifle'); }, surv);
  await page.addScriptTag({ path: path.join(here, 'probe.js') });
  const info = await page.evaluate(() => { const g = window.__game; g.player.position.set(0, 0, 0); g.player.velocity.set(0, 0, 0); g.player.yaw = 0; return { walkSpeed: 4.2 * g.player.mods.moveSpeed, model: g.survivor.model, animated: window.__audit.animatedCount }; });
  await page.waitForTimeout(1200);
  const S = 1.4 / info.walkSpeed;
  const shotsAt = [11, 17.5];
  const runP = page.evaluate(([sq, death]) => {
    const g = window.__game, P = window.__audit;
    // bandage at 8.5 s (needs missing health), death at 13.5 s
    setTimeout(() => { g.player.health = g.player.maxHealth * 0.5; g.player.bandage(g.player.maxHealth * 0.3); }, 8500);
    setTimeout(() => { g.body.transformOnDeath = death === 'transform'; g.player.health = 0; }, 13500);
    return P.run(sq, 'verify').then(() => ({ frames: P.frames, state: g.state, mode: g.body.locoState.mode }));
  }, [seq(S), death]);
  for (const t of shotsAt) { await page.waitForTimeout(t === 11 ? 11000 : 6500); await page.screenshot({ path: `${out}/shots/${tag}_t${t}.png` }); }
  const res = await runP;
  fs.writeFileSync(`${out}/${tag}.json`, JSON.stringify({ tag, surv, mode, death, patched, info, errs, end: { state: res.state, mode: res.mode }, frames: res.frames }));
  console.log(tag, 'frames', res.frames.length, 'patched', JSON.stringify(patched), 'end', res.state, res.mode, 'errors', errs.length, errs.slice(0, 3).join(' | '));
  await ctx.close();
}
await browser.close();
