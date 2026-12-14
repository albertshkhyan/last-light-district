// Isolates the idle hip/shoulder flicker: per frame, compares what the mixer leaves on the hips (and right hand) with the
// value the playing clip's own track gives at the action's time. Live game, idle, rifle, no input. Read-only probe.
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(process.env.HOME + '/node_modules/');
const { chromium } = require('playwright');
const out = new URL(`../${process.argv[2] ?? 'out/mixer_probe.json'}`, import.meta.url).pathname;
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
await page.goto('http://localhost:5241/');
await page.waitForFunction(() => window.__qa && window.__game, null, { timeout: 120000 });
await page.evaluate(async () => { await window.__qa.start(true, 'defender'); await window.__qa.weapon('rifle'); });
const res = await page.evaluate(() => new Promise((done) => {
  const g = window.__game, body = g.body, hips = body.bones.hips, hand = body.rig.arms.right.wrist;
  g.input.locked = true;
  const idle = body.actions.get('idle'), clip = idle.getClip();
  const tr = (name) => clip.tracks.find((t) => t.name === name);
  const hp = tr(`${hips.name}.position`), hq = tr(`${hand.name}.quaternion`);
  const ip = hp.createInterpolant(), iq = hq?.createInterpolant();
  const rows = [];
  const upd = body.mixer.update.bind(body.mixer);
  body.mixer.update = (dt) => {
    const before = hips.position.toArray();
    const handBefore = hand.quaternion.toArray();
    const r = upd(dt);
    const after = hips.position.toArray(), want = Array.from(ip.evaluate(idle.time));
    const handAfter = hand.quaternion.toArray(), handWant = iq ? Array.from(iq.evaluate(idle.time)) : null;
    const qd = (a, b) => (b ? 2 * Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]))) * 57.2958 : null);
    rows.push({ t: +idle.time.toFixed(4), w: +idle.getEffectiveWeight().toFixed(3), before: before.map((v) => +(v * 100).toFixed(2)), after: after.map((v) => +(v * 100).toFixed(2)),
      clip: want.map((v) => +(v * 100).toFixed(2)), hipErrCm: +(Math.hypot(after[0] - want[0], after[1] - want[1], after[2] - want[2]) * 100).toFixed(2),
      handErrDeg: qd(handAfter, handWant) && +qd(handAfter, handWant).toFixed(2), handVsRestDeg: +qd(handAfter, body.rest.get(hand).toArray()).toFixed(2) });
    if (rows.length >= 240) { body.mixer.update = upd; done({ hipsName: hips.name, handName: hand.name, hipScale: hips.scale.toArray(), parentScale: hips.parent.getWorldScale(hips.position.clone()).toArray(),
      clipName: clip.name, fps: (hp.times.length - 1) / clip.duration, keysHip: hp.times.length, handTrack: !!hq, rows }); }
    return r;
  };
}));
fs.writeFileSync(out, JSON.stringify(res, null, 1));
const R = res.rows, bad = R.filter((r) => r.hipErrCm > 0.05);
console.log(JSON.stringify({ clip: res.clipName, keyFps: res.fps, keysHip: res.keysHip, frames: R.length, hipsWrongFrames: bad.length,
  maxHipErrCm: Math.max(...R.map((r) => r.hipErrCm)), handTrack: res.handTrack, handErrDegMax: Math.max(...R.map((r) => r.handErrDeg ?? 0)),
  handErrFrames: R.filter((r) => (r.handErrDeg ?? 0) > 1).length, parentScale: res.parentScale }, null, 1));
for (const r of R.slice(0, 24)) console.log(r.t, 'before', r.before.join(','), 'after', r.after.join(','), 'clip', r.clip.join(','), 'err', r.hipErrCm, 'hand', r.handErrDeg, r.handVsRestDeg);
await browser.close();
