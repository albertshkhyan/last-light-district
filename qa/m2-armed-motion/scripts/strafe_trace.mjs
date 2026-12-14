// Frame-by-frame trace of the walk -> strafe-right entry at walk pace (stick 0.35 = 1.4 m/s), with directional()'s
// cadence test exposed by a debug line added to the served PlayerModel.ts (nothing on disk changes).
// usage (repo root): node qa/m2-armed-motion/scripts/strafe_trace.mjs [survivor=defender] [out.json]
//   env: PORT (5199); OFF=1 drops the input target from Game.ts (the model estimates it, as before step 2);
//        SEQ=audit plays the gameplay audit's stick sequence (idle, walk, 90° turn, strafe), SEQ=keys the same on W/D
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire(process.env.HOME + '/node_modules/');
const { chromium } = require('playwright');
const here = path.dirname(new URL(import.meta.url).pathname);
const [surv = 'defender', outFile = path.join(here, '../out/strafe_trace.json')] = process.argv.slice(2);
const FITS = /(const fits = [^\n]*;)/;
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
const errs = []; page.on('pageerror', (e) => errs.push(e.message));
let found = 0;
await page.route(/\/src\/game\/PlayerModel\.ts/, async (route) => {
  const r = await route.fetch(); let body = await r.text();
  found = FITS.test(body) ? 1 : 0;
  body = body.replace(FITS, '$1\n      this.dbg = { fits, ratio: Math.hypot(wishF, wishR) / Math.max(0.05, wish.speed), wishSpeed: wish.speed, wishF, wishR, dirOn: this.dirOn, dirOnT: this.dirOnT };');
  await route.fulfill({ response: r, body });
});
if (process.env.OFF === '1') await page.route(/\/src\/game\/Game\.ts/, async (route) => {
  const r = await route.fetch(); const body = await r.text();
  if (!body.includes('wish: p.wishVelocity,')) errs.push('OFF patch not found');
  await route.fulfill({ response: r, body: body.replace('wish: p.wishVelocity,', '') });
});
await page.goto(`http://localhost:${process.env.PORT ?? '5199'}/`);
await page.waitForFunction(() => window.__qa && window.__game, null, { timeout: 120000 });
await page.evaluate(async (s) => { await window.__qa.start(true, s); await window.__qa.weapon('rifle'); }, surv);
await page.addScriptTag({ path: path.join(here, '../../gameplay-audit-2026-12-14/scripts/probe.js') });
await page.evaluate(() => {
  const b = window.__game.body, upd = b.update.bind(b);
  window.__dbg = [];
  b.update = (dt, s) => { upd(dt, s); if (window.__audit.rec) window.__dbg.push({ ...(b.dbg ?? {}), v: Math.hypot(s.velocity.x, s.velocity.z) }); };
  const g = window.__game; g.player.position.set(0, 0, 0); g.player.velocity.set(0, 0, 0); g.player.yaw = 0;
});
const S = 0.3508771929824561;
const audit = [[0, 'idle (armed, hip)'], [2.5, 'idle → walk', { stickY: S }], [6.5, 'walk → idle'], [9, 'idle → walk', { stickY: S }],
  [11.5, 'walking: 90° turn right (1.0 s)', { stickY: S, turnDeg: 90, turnOver: 1 }], [13.5, 'walking (new heading)', { stickY: S }],
  [15, 'walk → strafe right', { stickX: S }], [19, 'strafe → idle'], [21, 'end']];
// the audit's keyboard pass: the same segments on W / D (full walkSpeed)
const keys = audit.map(([t, n, o]) => [t, n, o && { keys: o.stickY ? ['KeyW'] : o.stickX ? ['KeyD'] : [], turnDeg: o.turnDeg, turnOver: o.turnOver }]);
const seq = process.env.SEQ === 'keys' ? keys : process.env.SEQ === 'audit'
  ? [[0, 'idle (armed, hip)'], [2.5, 'idle → walk', { stickY: S }], [6.5, 'walk → idle'], [9, 'idle → walk', { stickY: S }],
    [11.5, 'walking: 90° turn right (1.0 s)', { stickY: S, turnDeg: 90, turnOver: 1 }], [13.5, 'walking (new heading)', { stickY: S }],
    [15, 'walk → strafe right', { stickX: S }], [19, 'strafe → idle'], [21, 'end']]
  : [[0, 'idle'], [1, 'walk', { stickY: S }], [4, 'walk -> strafe right', { stickX: S }], [6.5, 'end']];
await page.evaluate((q) => window.__audit.run(q, 'strafe trace'), seq);
const frames = await page.evaluate(() => window.__audit.frames.map((f, i) => ({ t: f.t, seg: f.seg, vx: f.vx, vz: f.vz, yaw: f.yaw, legYaw: f.legYaw, dirK: f.dirK, acts: f.acts, dbg: window.__dbg[i] })));
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify({ surv, found, errs, frames }, null, 1));
console.log('found', found, 'errors', errs.length, 'frames', frames.length, '->', outFile);
await browser.close();
