// In-game before/after video of a scripted input sequence: one recording with a patch that restores the old code
// (served file only, nothing on disk changes), one with the current code, stacked side by side (left = before).
// usage (repo root): node qa/m2-armed-motion/scripts/game_video.mjs <patch> <out.mp4> [survivor=defender] [weapon=rifle]
//   env: PORT (5199); SEQ=strafe|audit|keys; VIEW=game|side|front|back|top (QA camera) and DIST (its distance factor);
//        BRIGHT=0 keeps the night exposure (default: gamma lifted so the body reads)
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire(process.env.HOME + '/node_modules/');
const { chromium } = require('playwright');
const here = path.dirname(new URL(import.meta.url).pathname);

/** before = the code as it was: [served file pattern, [[exact text, replacement], ...]] (served files are compiled JS). */
const PATCHES = {
  wish: [/\/src\/game\/Game\.ts/, [['wish: p.wishVelocity,', '']]],
  // step 3: no chest steadying, and the gun anchor following the shoulder exactly
  armed: [/\/src\/game\/PlayerModel\.ts/, [['const ARMED_STEADY = .75;', 'const ARMED_STEADY = 0;'],
    ['const GUN_ANCHOR_RATE = 8;', 'const GUN_ANCHOR_RATE = 1e6;'], ['const GUN_ANCHOR_FOLLOW = 30;', 'const GUN_ANCHOR_FOLLOW = 1e6;']]],
  // step 4: no clavicle reach for the support hand
  clavicle: [/\/src\/game\/survivors\.ts/, [['clavicleReach: 20', 'clavicleReach: 0']]],
  // M4: the ground-contact raise of the hips following the feet exactly (as before qa/m4-rifle-arm-jitter)
  sink: [/\/src\/game\/PlayerModel\.ts/, [['this.sinkHeld = _spring[0];', 'this.sinkHeld = sink;']]],
  // M5: as M4 left it (qa/m5-move-off-kick): no chest or arm springs, the raise rising at once and easing down at
  // 12/s, the gun anchor's rate switching at once
  m5: [/\/src\/game\/PlayerModel\.ts/, [['const CHEST_SPRING = 30;', 'const CHEST_SPRING = 1e6;'],
    ['const GUN_ANCHOR_EASE = 15;', 'const GUN_ANCHOR_EASE = 1e6;'],
    ['this.sinkHeld = _spring[0];', 'this.sinkHeld = sink >= this.sinkHeld ? sink : THREE.MathUtils.damp(this.sinkHeld, sink, 12, dt);']]],
  // M6: turning in place as M5 left it (qa/m6-turn-in-place): the feet at a set 3.5 rad/s, the turn step on and off
  m6: [/\/src\/game\/PlayerModel\.ts/, [['this.feetYaw += rel + _spring[0];', 'this.feetYaw += Math.sign(rel) * Math.min(Math.abs(rel), 3.5 * dt); this.turnVel = 0;'],
    ['const vStride = standing ? Math.max(v, .6 * this.turnK) : v;', 'const vStride = this.turning && standing ? .6 : v;']]],
};
const [name, outFile, surv = 'defender', weapon = 'rifle'] = process.argv.slice(2);
// M3: the shared pistol hold as it was before the refitted arms (reach 1)
PATCHES.pistol_reach = [/\/src\/game\/grip\/grips\.json/, [['"hold":{"dir":[-0.3,-0.12,-1],"reach":0.92}', '"hold":{"dir":[-0.3,-0.12,-1],"reach":1}']]];
// M3: <file>_v1 (e.g. grey_hoodie_v1) plays that survivor's original body instead of its refitted _v2
for (const f of ['orange_hoodie', 'field_jacket', 'grey_hoodie']) PATCHES[`${f}_v1`] = [[/\/src\/game\/survivors\.ts/, [[`${f}_v2.glb`, `${f}.glb`], [`${f}_v2_lite.glb`, `${f}_lite.glb`]]]];
const patch = PATCHES[name];
if (!patch) throw new Error(`patch? ${Object.keys(PATCHES).join(', ')}`);
/** [[served file pattern, [[exact text, replacement], ...]], ...]: one entry per served file. */
const patches = patch[0] instanceof RegExp ? [patch] : patch;
const S = 0.3508771929824561;
const SEQS = {
  strafe: [[0, 'idle'], [0.8, 'walk', { stickY: S }], [3, 'walk → strafe right', { stickX: S }], [5.5, 'strafe → idle'], [6.5, 'end']],
  audit: [[0, 'idle (armed, hip)'], [2.5, 'idle → walk', { stickY: S }], [6.5, 'walk → idle'], [9, 'idle → walk', { stickY: S }],
    [11.5, 'walking: 90° turn right (1.0 s)', { stickY: S, turnDeg: 90, turnOver: 1 }], [13.5, 'walking (new heading)', { stickY: S }],
    [15, 'walk → strafe right', { stickX: S }], [19, 'strafe → idle'], [21, 'end']],
};
// standing with the rifle, the aim turned by the mouse (record_audit.mjs pass D; qa/m6-turn-in-place)
SEQS.stand = [[0, 'idle (armed, hip)'], [2, 'aim flick 70° right (0.25 s)', { turnDeg: 70, turnOver: 0.25 }],
  [4.5, 'aim drift 30° left (1.5 s)', { turnDeg: -30, turnOver: 1.5 }], [8, 'aim swing 150° left (0.6 s)', { turnDeg: -150, turnOver: 0.6 }], [11, 'end']];
SEQS.keys = SEQS.audit.map(([t, n, o]) => [t, n, o && { keys: o.stickY ? ['KeyW'] : o.stickX ? ['KeyD'] : [], turnDeg: o.turnDeg, turnOver: o.turnOver }]);
const seq = SEQS[process.env.SEQ ?? 'strafe'];
const size = { width: 960, height: 540 };
const tmp = fs.mkdtempSync(path.join(path.dirname(path.resolve(outFile)), '.rec-'));
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu'] });
const clips = {};
for (const mode of ['before', 'after']) {
  const ctx = await browser.newContext({ viewport: size, recordVideo: { dir: path.join(tmp, mode), size } });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  for (const [re, pairs] of patches) await page.route(re, async (route) => {
    const r = await route.fetch(); let body = await r.text();
    if (mode === 'before') for (const [a, b] of pairs) { if (!body.includes(a)) errs.push(`patch text not found: ${a}`); body = body.replace(a, b); }
    await route.fulfill({ response: r, body });
  });
  const t0 = Date.now();
  await page.goto(`http://localhost:${process.env.PORT ?? '5199'}/`);
  await page.waitForFunction(() => window.__qa && window.__game, null, { timeout: 120000 });
  await page.evaluate(async ([s, w]) => { await window.__qa.start(true, s); await window.__qa.weapon(w); }, [surv, weapon]);
  await page.waitForTimeout(3500); // the wave banner covers the character for its first seconds
  if (process.env.VIEW && process.env.VIEW !== 'game') await page.evaluate(([v, d]) => window.__qa.view(v, d), [process.env.VIEW, +(process.env.DIST ?? 1.2)]);
  await page.addScriptTag({ path: path.join(here, '../../gameplay-audit-2026-12-14/scripts/probe.js') });
  await page.evaluate(([label]) => {
    const g = window.__game; g.player.position.set(0, 0, 0); g.player.velocity.set(0, 0, 0); g.player.yaw = 0;
    const d = document.createElement('div'); d.textContent = label;
    d.style.cssText = 'position:fixed;left:50%;top:8px;transform:translateX(-50%);z-index:99;font:bold 22px system-ui;color:#fff;background:#000a;padding:4px 12px;border-radius:4px';
    document.body.appendChild(d);
  }, [mode === 'before' ? 'BEFORE' : 'AFTER']);
  const start = (Date.now() - t0) / 1000;
  await page.evaluate((q) => window.__audit.run(q, ''), seq);
  const end = (Date.now() - t0) / 1000;
  await ctx.close();
  clips[mode] = { file: await page.video().path(), start, end, errs };
  console.log(mode, 'errors', errs.length ? errs : 0, `sequence ${start.toFixed(1)}–${end.toFixed(1)} s of the recording`);
}
await browser.close();
// trim each recording to its sequence (loading differs between the two), then stack
const len = Math.min(clips.before.end - clips.before.start, clips.after.end - clips.after.start);
execFileSync('ffmpeg', ['-y', '-loglevel', 'error',
  '-ss', String(clips.before.start), '-t', String(len), '-i', clips.before.file,
  '-ss', String(clips.after.start), '-t', String(len), '-i', clips.after.file,
  '-filter_complex', `[0:v][1:v]hstack=inputs=2${process.env.BRIGHT === '0' ? '' : ',eq=gamma=1.9:contrast=1.1'}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', outFile]);
fs.rmSync(tmp, { recursive: true, force: true });
console.log('wrote', outFile, `${len.toFixed(1)} s`);
