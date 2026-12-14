// Walk comparison at one ground speed, three.js skinning/skeleton (read-only).
// Rows: the game's current forward walk on Defender v2 (UAL1 Walk_Loop through retargetClips), the game's retarget of
// UAL2 Walk_Fwd_Loop (retargetUal2), the UAL2 mannequin playing its own clip (reference), and any test GLBs given on the
// command line, each playing its own clip as exported (no retarget).
// Every row is played as PlayerModel plays a stride loop: phase advances at v / cycle, cycle = measured speed x
// duration, so each clip's cadence is scaled to the same ground speed v. The hips are raised by the clip's measured lift.
// Metrics per row:
//   slide      planted-foot speed over the ground (cm/s): planted = ball within 2 cm of its standing height, else the
//              ankle within 3 cm (the anim lab's meter); mean, median, p90
//   knee       flexion range per leg (deg, 0 = straight) and hyperextension (bend toward the front: negative flexion)
//   wrist      angle between the forearm (lowerarm -> hand) and the hand (hand -> middle_01), mean / max per side
//   drift      pelvis horizontal travel over one loop at timeScale 1 (m; in-place loops should be ~0) and loop closure
//              (largest bone rotation difference between the first and last frame, deg)
//   steps      planted-foot slide per step (cm): ground distance the planted pivot (ball or ankle) travels during one
//              stance, summed frame to frame; mean / p90 / max over the steps after the first second. 'window' is the
//              whole contact (it includes the last of the swing and toe-off while within the height gate); 'core' drops
//              the first and last 20% of each contact's frames: the slide of the foot while it carries the body
//   root_cm    root drift in cm: pelvis travel over one loop at timeScale 1, and while walking at v the pelvis's
//              peak-to-peak lateral sway and fore-aft surge against the body's steady v*t travel
// usage (repo root): node --experimental-strip-types qa/unreal-test-2026-12-14/scripts/walk_compare.mjs [v=1.4] [test.glb[@clip] ...] > out.json
import fs from 'node:fs';
import os from 'node:os';
import { register } from 'node:module';
// the game's sources import each other without extensions (Vite resolves them); do the same here
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) {
    if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) for (const ext of ['.ts', '.js']) { try { return await next(s + ext, c); } catch {} }
    throw e;
  }
}`));
const REPO = new URL('../../..', import.meta.url).pathname.replace(/\/$/, '');
const THREE = await import(REPO + '/node_modules/three/build/three.module.js');
const SkeletonUtils = await import(REPO + '/node_modules/three/examples/jsm/utils/SkeletonUtils.js');
const { loadGLB } = await import(REPO + '/scripts/anim/gltf-node.mjs');
const { retargetClips } = await import(REPO + '/src/game/Rig.ts');
const { retargetUal2 } = await import(REPO + '/src/game/anim/Ual2.ts');
const { measureGait } = await import(REPO + '/src/game/Gait.ts');
const { UAL_SKELETON } = await import(REPO + '/src/game/survivors.ts');

const args = process.argv.slice(2);
const v = Number(args[0] ?? 1.4);
const tests = args.slice(1);
const LIB = process.env.LLD_UAL2_LIB ?? `${os.homedir()}/Downloads/last-light-district-assets/library/animations/quaternius_universal-animation-library-2-source_cc0`;
const clipIn = (g, n) => g.animations.find((a) => a.name.replace(/\.\d+$/, '') === n);
const deg = (r) => (r * 180) / Math.PI;
const r1 = (x) => Math.round(x * 10) / 10, r3 = (x) => Math.round(x * 1000) / 1000;

const defender = await loadGLB(`${REPO}/public/assets/models/survivors/plaid_jacket_v2.glb`);
defender.scene.updateMatrixWorld(true);
const ual1 = await loadGLB(`${REPO}/public/assets/models/player/ual1.glb`);
const ual2 = await loadGLB(`${LIB}/UAL2.glb`);
const rows = [];
{
  const [c] = retargetClips({ source: ual1.scene, sourceRefClip: clipIn(ual1, 'A_TPose'), clips: [clipIn(ual1, 'Walk_Loop')], target: SkeletonUtils.clone(defender.scene),
    map: UAL_SKELETON.retarget, hips: UAL_SKELETON.hips, arms: UAL_SKELETON.arms, twist: UAL_SKELETON.twist, aim: UAL_SKELETON.aim });
  rows.push({ name: 'current: Defender v2 + UAL1 Walk_Loop (game)', scene: defender.scene, clip: c });
}
{
  const c = retargetUal2(ual2, defender.scene, ['Walk_Fwd_Loop'], UAL_SKELETON.twist, UAL_SKELETON.aim).get('Walk_Fwd_Loop');
  rows.push({ name: 'game retarget: Defender v2 + UAL2 Walk_Fwd_Loop', scene: defender.scene, clip: c });
}
rows.push({ name: 'reference: UAL2 mannequin, own Walk_Fwd_Loop', scene: ual2.scene, clip: clipIn(ual2, 'Walk_Fwd_Loop') });
for (const t of tests) {
  const [file, want] = t.split('@');
  const g = await loadGLB(file); g.scene.updateMatrixWorld(true);
  const loops = g.animations.filter((a) => !/TPose/i.test(a.name));
  const clip = want ? g.animations.find((a) => a.name === want) : loops[0];
  if (!clip) throw new Error(`${file}: no clip ${want ?? '(any)'}; has ${g.animations.map((a) => a.name).join(', ')}`);
  rows.push({ name: `test: ${file.split('/').pop()} @ ${clip.name}`, scene: g.scene, clip });
}

const B = (m, n) => m.getObjectByName(n);
const P = (o) => o.getWorldPosition(new THREE.Vector3());
const out = { speed_mps: v, rows: [] };
for (const row of rows) {
  const { scene, clip } = row;
  const gait = measureGait(scene, clip, ['foot_l', 'foot_r'], 'pelvis', ['ball_l', 'ball_r']);
  const model = SkeletonUtils.clone(scene); model.updateMatrixWorld(true);
  const hipH = P(B(model, 'pelvis')).y;
  const restA = Math.min(P(B(model, 'foot_l')).y, P(B(model, 'foot_r')).y), restT = Math.min(P(B(model, 'ball_l')).y, P(B(model, 'ball_r')).y);
  const mixer = new THREE.AnimationMixer(model);
  const act = mixer.clipAction(clip); act.play();
  // drift and loop closure at timeScale 1
  const bones = []; model.traverse((o) => { if (o.isBone) bones.push(o); });
  const at = (t) => { act.time = t; mixer.update(0); model.updateMatrixWorld(true); };
  at(0); const h0 = P(B(model, 'pelvis')); const q0 = bones.map((b) => b.quaternion.clone());
  at(clip.duration - 1e-4); const h1 = P(B(model, 'pelvis'));
  const closure = Math.max(...bones.map((b, i) => deg(b.quaternion.angleTo(q0[i]))));
  // playback at ground speed v (cadence-scaled like PlayerModel), hips lifted by the measured lift
  const cycle = gait ? gait.speed * clip.duration : NaN, lift = gait?.lift ?? 0;
  const knee = { l: [], r: [] }, wrist = { l: [], r: [] }, slides = [];
  const prev = {};
  const stance = { l: null, r: null }, steps = [], core = []; const lat = [], surge = [];
  let p = 0; const dt = 1 / 60, N = 60 * 6;
  for (let f = 0; f < N; f++) {
    p = (p + (v / cycle) * dt) % 1;
    at(p * clip.duration);
    model.position.set(0, lift, v * f * dt); model.updateMatrixWorld(true);
    for (const s of ['l', 'r']) {
      const th = P(B(model, `thigh_${s}`)), ca = P(B(model, `calf_${s}`)), fo = P(B(model, `foot_${s}`)), ba = P(B(model, `ball_${s}`));
      const a = ca.clone().sub(th).normalize(), b = fo.clone().sub(ca).normalize();
      // signed flexion: + when the shin swings back relative to the thigh (a knee bends forward), about the hips' right axis
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(B(model, 'pelvis').getWorldQuaternion(new THREE.Quaternion()));
      const sign = Math.sign(new THREE.Vector3().crossVectors(a, b).dot(right)) || 1;
      knee[s].push(sign * deg(a.angleTo(b)));
      const la = P(B(model, `lowerarm_${s}`)), ha = P(B(model, `hand_${s}`)), mi = P(B(model, `middle_01_${s}`));
      wrist[s].push(deg(ha.clone().sub(la).normalize().angleTo(mi.clone().sub(ha).normalize())));
      if (f < 60) continue; // settle one second
      const piv = ba.y < restT + lift + 0.02 ? 'b' : fo.y < restA + lift + 0.03 ? 'a' : null, Q = piv === 'b' ? ba : fo, k = s + piv;
      if (piv && prev[k]) { const d = Math.hypot(Q.x - prev[k].x, Q.z - prev[k].z); slides.push(d / dt); if (stance[s]) { stance[s].d += d; stance[s].ds.push(d); } }
      if (piv && !stance[s]) stance[s] = { d: 0, n: 0, ds: [], first: f === 60 };
      if (piv) stance[s].n++;
      if (!piv && stance[s]) { if (!stance[s].first && stance[s].n > 3) { const ds = stance[s].ds, c = Math.floor(ds.length * 0.2); steps.push(stance[s].d); core.push(ds.slice(c, ds.length - c).reduce((a, b) => a + b, 0)); } stance[s] = null; }
      for (const kk of Object.keys(prev)) if (kk[0] === s) delete prev[kk];
      if (piv) prev[k] = Q.clone();
    }
    if (f >= 60) { const pe = P(B(model, 'pelvis')); lat.push(pe.x); surge.push(pe.z - v * f * dt); }
  }
  slides.sort((a, b) => a - b);
  const st = (xs) => { const s = [...xs].sort((a, b) => a - b); return { min: r1(s[0]), max: r1(s[s.length - 1]), mean: r1(xs.reduce((a, b) => a + b, 0) / xs.length) }; };
  out.rows.push({
    name: row.name, duration_s: r3(clip.duration), hip_height_m: r3(hipH),
    gait: gait && { natural_speed_mps: r3(gait.speed), slip: r3(gait.slip), lift_m: r3(gait.lift), footMin_m: r3(gait.footMin) },
    cadence_x: gait ? r3(v / gait.speed) : null,
    slide_cm_s: { mean: r1(100 * slides.reduce((a, b) => a + b, 0) / Math.max(1, slides.length)), p50: r1(100 * (slides[slides.length >> 1] ?? 0)), p90: r1(100 * (slides[Math.floor(slides.length * 0.9)] ?? 0)), planted_frames: slides.length },
    knee_deg: { l: st(knee.l), r: st(knee.r), hyperextension_frames: knee.l.concat(knee.r).filter((x) => x < -2).length },
    wrist_deg: { l: st(wrist.l), r: st(wrist.r) },
    root: { pelvis_drift_m: r3(Math.hypot(h1.x - h0.x, h1.z - h0.z)), loop_closure_deg: r1(closure) },
    steps_slide_cm: Object.fromEntries([['window', steps], ['core', core]].map(([k, xs]) => [k, (() => { const s = [...xs].sort((a, b) => a - b); return { steps: s.length, mean: r1(100 * s.reduce((a, b) => a + b, 0) / Math.max(1, s.length)), p90: r1(100 * (s[Math.floor(s.length * 0.9)] ?? 0)), max: r1(100 * (s[s.length - 1] ?? 0)) }; })()])),
    root_cm: { loop_drift: r1(100 * Math.hypot(h1.x - h0.x, h1.z - h0.z)), lateral_sway_p2p: r1(100 * (Math.max(...lat) - Math.min(...lat))), surge_p2p: r1(100 * (Math.max(...surge) - Math.min(...surge))) },
  });
}
const json = JSON.stringify(out, null, 1);
if (process.env.OUT) fs.writeFileSync(process.env.OUT, json); else console.log(json);
