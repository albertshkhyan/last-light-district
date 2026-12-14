// Isolated clips, no game logic: each locomotion clip sampled on its SOURCE skeleton (UAL1 / UAL2 mannequin, as the game
// loads them) and as RETARGETED onto Defender v2 (the clips the game plays). Per clip: clavicle swing relative to the
// chest, upper-arm (shoulder joint) excursion relative to the pelvis (cm and % of hip height), chest swing, and how far
// the retargeted root bone's keyed rotation is from its rest rotation (what shows when the mixer skips writing it).
// Throwaway page: the game is paused before sampling. Read-only.
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(process.env.HOME + '/node_modules/');
const { chromium } = require('playwright');
const out = new URL('../out/source_vs_retarget.json', import.meta.url).pathname;
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal'] });
const page = await (await browser.newContext({ viewport: { width: 800, height: 450 } })).newPage();
await page.goto('http://localhost:5241/');
await page.waitForFunction(() => window.__qa && window.__game, null, { timeout: 120000 });
await page.evaluate(async () => { await window.__qa.start(true, 'defender'); });
const res = await page.evaluate(async () => {
  const g = window.__game, body = g.body; g.state = 'paused';
  const Mixer = body.mixer.constructor, Q = body.root.quaternion.constructor, V = body.root.position.constructor;
  const ual1 = await g.survivors.assets.gltf('models/player/ual1.glb');
  const ual2 = await g.survivors.assets.gltf('models/anim/ual2_clips.glb').catch(() => null);
  const find = (root, n) => { let o = null; root.traverse((x) => { if (!o && x.isBone && x.name === n) o = x; }); return o; };
  const angle = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(a.dot(b)))) * 57.2958;
  const measure = (root, clip) => {
    const m = new Mixer(root), a = m.clipAction(clip); a.play();
    const B = (n) => find(root, n);
    const chest = B('spine_03'), pelvis = B('pelvis'), clR = B('clavicle_r'), clL = B('clavicle_l'), uaR = B('upperarm_r'), rootB = B('root');
    const N = 60, cl = [], cll = [], ch = [], sh = [], rq = [];
    root.updateMatrixWorld(true);
    const hipH = pelvis.getWorldPosition(new V()).y - root.getWorldPosition(new V()).y;
    for (let i = 0; i < N; i++) {
      m.setTime((i / N) * clip.duration); root.updateMatrixWorld(true);
      const cw = chest.getWorldQuaternion(new Q()), ci = cw.clone().invert();
      cl.push(ci.clone().multiply(clR.getWorldQuaternion(new Q())));
      cll.push(ci.clone().multiply(clL.getWorldQuaternion(new Q())));
      ch.push(pelvis.getWorldQuaternion(new Q()).invert().multiply(cw));
      // shoulder joint in the pelvis's frame (position relative to pelvis, rotated into root-up world axes)
      sh.push(uaR.getWorldPosition(new V()).sub(pelvis.getWorldPosition(new V())));
      if (rootB) rq.push(rootB.quaternion.clone());
    }
    a.stop(); m.uncacheRoot(root);
    const range = (qs) => { let mx = 0; for (let i = 0; i < qs.length; i++) for (let j = i + 1; j < qs.length; j++) mx = Math.max(mx, angle(qs[i], qs[j])); return +mx.toFixed(1); };
    const ext = (k) => { const v = sh.map((p) => p[k]); return +((Math.max(...v) - Math.min(...v)) * 100).toFixed(1); };
    return { clip: clip.name, dur: +clip.duration.toFixed(3), hipHeightCm: +(hipH * 100).toFixed(1), clavicleSwingDeg: { R: range(cl), L: range(cll) }, chestSwingDeg: range(ch),
      shoulderExcursionCm: { x: ext('x'), y: ext('y'), z: ext('z') }, shoulderExcursionPctHip: +(Math.hypot(ext('x'), ext('y'), ext('z')) / (hipH * 100) * 100).toFixed(1), rootKeyed: rq };
  };
  const out = { source: {}, retargeted: {} };
  const want = { idle: 'Idle_Loop', walk: 'Walk_Loop', jog: 'Jog_Fwd_Loop', walkR: 'Walk_R_Loop', walkL: 'Walk_L_Loop' };
  for (const [k, n] of Object.entries(want)) {
    const src = (ual1.animations.find((c) => c.name === n) ? ual1 : ual2);
    const sc = src?.animations.find((c) => c.name === n);
    if (sc) { const r = measure(src.scene, sc); delete r.rootKeyed; out.source[k] = { ...r, file: src === ual1 ? 'ual1.glb' : 'ual2_clips.glb' }; }
    const act = body.actions.get(k);
    if (act) {
      body.rest.apply();
      const r = measure(body.model, act.getClip());
      const rest = body.rest.get(find(body.model, 'root'));
      r.rootRestVsKeyedDeg = r.rootKeyed.length ? +Math.max(...r.rootKeyed.map((q) => angle(q, rest))).toFixed(2) : null;
      r.rootKeyedRangeDeg = r.rootKeyed.length ? +Math.max(...r.rootKeyed.map((q) => angle(q, r.rootKeyed[0]))).toFixed(4) : null;
      delete r.rootKeyed; out.retargeted[k] = r;
    }
  }
  body.rest.apply();
  return out;
});
fs.writeFileSync(out, JSON.stringify(res, null, 1));
console.log(JSON.stringify(res, null, 1));
await browser.close();
