// Gameplay audit of Defender v2 from the normal gameplay camera (third person, dev build on :5241).
// Pass A (recorded): rifle, walk pace via the analog stick (1.4 m/s), idle->walk, walk->idle, 90° turn while walking,
// walk->strafe, strafe->idle. Passes B/C (data only): pistol at walk pace; rifle on keys (full walkSpeed).
// Per-frame upper-body snapshots at three stages come from probe.js. Nothing in src/ or public/ is changed.
// usage: node record_audit.mjs [outDir=qa/gameplay-audit-2026-12-14/out]
//   env: PORT (dev server, default 5241); SURVIVOR (default defender); STAND=1 (pass D: standing aim turns);
//        PATCH='<served file>|<exact text>|<replacement>' rewrites a served source in the page only (A/B without disk edits)
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire(process.env.HOME + '/node_modules/');
const { chromium } = require('playwright');
const here = path.dirname(new URL(import.meta.url).pathname);
const out = process.argv[2] ?? path.join(here, '../out');
const FIX = process.env.AUDIT_FIX === '1'; // emulate the proposed fix in the page (verification only)
const PORT = process.env.PORT ?? '5241', SURVIVOR = process.env.SURVIVOR ?? 'defender';
const PATCH = process.env.PATCH?.split('|');
fs.mkdirSync(`${out}/raw`, { recursive: true });
const size = { width: 1600, height: 900 };
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu'] });
const ctx = await browser.newContext({ viewport: size, recordVideo: { dir: `${out}/raw`, size } });
const page = await ctx.newPage();
const errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
const tPage = Date.now();
if (PATCH) await page.route(new RegExp(`/src/game/${PATCH[0].replace('.', '\\.')}`), async (route) => {
  const r = await route.fetch(); const body = await r.text();
  if (!body.includes(PATCH[1])) errs.push(`PATCH text not found in ${PATCH[0]}`);
  await route.fulfill({ response: r, body: body.replace(PATCH[1], PATCH[2]) });
});
await page.goto(`http://localhost:${PORT}/`);
await page.waitForFunction(() => window.__qa && window.__game, null, { timeout: 120000 });
await page.evaluate(async (s) => { await window.__qa.start(true, s); }, SURVIVOR);
await page.evaluate(async () => { await window.__qa.weapon('rifle'); });
await page.addScriptTag({ path: path.join(here, 'probe.js') });
await page.evaluate((fix) => { window.__audit.fix = fix; }, FIX);
const info = await page.evaluate(() => {
  const g = window.__game;
  return { fixEmulated: window.__audit.fix, animatedChannels: window.__audit.animatedCount, survivor: g.survivor.id, model: g.survivor.model, weapon: g.weapons.current, tps: g.thirdPerson, walkSpeed: 4.2 * g.player.mods.moveSpeed,
    sens: g.input.settings.sensX, smoothing: g.input.settings.smoothing, cameraFov: g.player.camera.fov, dpr: devicePixelRatio };
});
const S = 1.4 / info.walkSpeed;
const seqWalk = [
  [0, 'idle (armed, hip)'],
  [2.5, 'idle → walk', { stickY: S }],
  [6.5, 'walk → idle'],
  [9, 'idle → walk', { stickY: S }],
  [11.5, 'walking: 90° turn right (1.0 s)', { stickY: S, turnDeg: 90, turnOver: 1.0 }],
  [13.5, 'walking (new heading)', { stickY: S }],
  [15, 'walk → strafe right', { stickX: S }],
  [19, 'strafe → idle'],
  [21, 'end'],
];
// STAND=1 adds pass D: standing with the rifle, the aim turned by the mouse (turning in place; qa/m6-turn-in-place)
const seqStand = [
  [0, 'idle (armed, hip)'],
  [2, 'aim flick 70° right (0.25 s)', { turnDeg: 70, turnOver: 0.25 }],
  [4.5, 'aim drift 30° left (1.5 s)', { turnDeg: -30, turnOver: 1.5 }],
  [8, 'aim swing 150° left (0.6 s)', { turnDeg: -150, turnOver: 0.6 }],
  [11, 'end'],
];
const seqKeys = seqWalk.map(([t, n, o]) => [t, n, o && { keys: o.stickY ? ['KeyW'] : o.stickX ? ['KeyD'] : [], turnDeg: o.turnDeg, turnOver: o.turnOver }]);
const runs = {};
const reset = () => page.evaluate(() => { const g = window.__game; g.player.position.set(0, 0, 0); g.player.velocity.set(0, 0, 0); g.player.yaw = 0; g.player.pitch = 0; });
await reset(); await page.waitForTimeout(1500);
const lead = (Date.now() - tPage) / 1000;
runs.A_rifle_walkpace = await page.evaluate((seq) => window.__audit.run(seq, (window.__audit.fix ? 'FIX EMULATED · ' : '') + 'A · rifle · stick 1.4 m/s').then(() => window.__audit.frames), seqWalk);
const fps = await page.evaluate(() => new Promise((r) => { let n = 0; const s = performance.now(); const f = () => { n++; if (performance.now() - s < 1000) requestAnimationFrame(f); else r(n); }; requestAnimationFrame(f); }));
await page.evaluate(async () => { await window.__qa.weapon('pistol'); });
await reset(); await page.waitForTimeout(1200);
runs.B_pistol_walkpace = await page.evaluate((seq) => window.__audit.run(seq, 'B · pistol · stick 1.4 m/s').then(() => window.__audit.frames), seqWalk);
await page.evaluate(async () => { await window.__qa.weapon('rifle'); });
await reset(); await page.waitForTimeout(1200);
runs.C_rifle_keys = await page.evaluate((seq) => window.__audit.run(seq, 'C · rifle · keys (full walkSpeed)').then(() => window.__audit.frames), seqKeys);
if (process.env.STAND === '1') {
  await reset(); await page.waitForTimeout(1200);
  runs.D_rifle_stand_turns = await page.evaluate((seq) => window.__audit.run(seq, 'D · rifle · standing, aim turns').then(() => window.__audit.frames), seqStand);
}
const vid = page.video(); await ctx.close();
const raw = await vid.path();
fs.writeFileSync(`${out}/frames.json`, JSON.stringify({ info, fps, errs, S, seqWalk, seqKeys, seqStand, runs }));
// the recorded pass A only, from the moment its clock starts
const mp4 = `${out}/defender_v2_gameplay_audit${FIX ? '_fix_emulated' : ''}.mp4`;
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(lead), '-t', '21.3', '-i', raw, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-r', '30', '-crf', '20', mp4]);
fs.renameSync(raw, `${out}/raw/full_session.webm`);
console.log(JSON.stringify({ info, fps, errs: errs.slice(0, 10), frames: Object.fromEntries(Object.entries(runs).map(([k, v]) => [k, v.length])), lead }, null, 1));
await browser.close();
