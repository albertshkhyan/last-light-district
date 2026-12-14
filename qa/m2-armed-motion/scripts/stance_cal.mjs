// Ball-contact stance calibration of the UAL1 stride loops on the mannequin, against Gait.ts measureGait.
// Stance = frames where the ball of the foot is within 2 cm of its lowest. Speed = median backward speed of the ball
// relative to the hips over those frames (touchdown/lift-off frames dropped). Phase = left ball touchdown / duration.
// Also compares the shipped ual1.glb clips with the library ones by sampled bone rotation (angle, sign-safe).
// usage (repo root): node --experimental-strip-types <this> <UAL1_Standard.glb>
import path from 'node:path';
import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
const REPO = process.cwd();
const { loadGLB } = await import(path.join(REPO, 'scripts/anim/gltf-node.mjs'));
const { measureGait } = await import(path.join(REPO, 'src/game/Gait.ts'));
const [stdPath] = process.argv.slice(2);
const [std, ual1] = await Promise.all([loadGLB(stdPath), loadGLB(path.join(REPO, 'public/assets/models/player/ual1.glb'))]);
const N = 240;
const TH = +(process.argv[3] ?? 0.02);
function sample(scene, clip, bones) {
  const copy = SkeletonUtils.clone(scene), mixer = new THREE.AnimationMixer(copy), act = mixer.clipAction(clip).play();
  const B = {}; copy.traverse((o) => { if (o.isBone) B[o.name] = o; });
  return Array.from({ length: N + 1 }, (_, i) => {
    act.time = (i / N) * clip.duration; mixer.update(0); copy.updateMatrixWorld(true);
    const P = {}, Q = {};
    for (const k of bones ?? Object.keys(B)) { P[k] = B[k].getWorldPosition(new THREE.Vector3()); Q[k] = B[k].quaternion.clone(); }
    return { P, Q };
  });
}
for (const name of ['Walk_Loop', 'Jog_Fwd_Loop', 'Sprint_Loop']) {
  const a = std.animations.find((c) => c.name === name), b = ual1.animations.find((c) => c.name === name);
  // shipped vs library: max local rotation angle over all bones and frames
  const SA = sample(std.scene, a), SB = sample(std.scene, b);
  let maxDeg = 0, at = '';
  for (let i = 0; i <= N; i++) for (const k of Object.keys(SA[i].Q)) { const d = SA[i].Q[k].angleTo(SB[i].Q[k]) * 180 / Math.PI; if (d > maxDeg) { maxDeg = d; at = k; } }
  let maxPos = 0; for (let i = 0; i <= N; i++) maxPos = Math.max(maxPos, SA[i].P.pelvis.distanceTo(SB[i].P.pelvis));
  const dt = a.duration / N, w = (i) => ((i % N) + N) % N;
  const res = {};
  for (const s of ['l', 'r']) {
    const T = SA.map((f) => f.P[`ball_${s}`]), H = SA.map((f) => f.P.pelvis);
    const m = Math.min(...T.slice(0, N).map((p) => p.y));
    const down = (i) => T[w(i)].y < m + TH;
    let best = { start: 0, len: 0 };
    for (let i = 0; i < N; i++) { if (!down(i) || down(i - 1)) continue; let L = 0; while (L < N && down(i + L)) L++; if (L > best.len) best = { start: i, len: L }; }
    const v = [];
    for (let j = 1; j + 2 < best.len; j++) { const k = best.start + j; v.push(-((T[w(k + 1)].z - H[w(k + 1)].z) - (T[w(k)].z - H[w(k)].z)) / dt); }
    v.sort((x, y) => x - y);
    res[s] = { td: best.start / N, share: best.len / N, med: v[Math.floor(v.length / 2)], p25: v[Math.floor(v.length / 4)], p75: v[Math.floor(v.length * 3 / 4)] };
  }
  const g = measureGait(std.scene, a, ['foot_l', 'foot_r'], 'pelvis', ['ball_l', 'ball_r']);
  const f2 = (x) => x.toFixed(2);
  console.log(`${name}: shipped vs library max ${maxDeg.toFixed(3)}° (${at}), pelvis ${(maxPos * 1000).toFixed(2)} mm`);
  console.log(`   ball stance L td ${f2(res.l.td)} share ${f2(res.l.share)} speed ${f2(res.l.med)} [${f2(res.l.p25)}..${f2(res.l.p75)}] | R td ${f2(res.r.td)} share ${f2(res.r.share)} speed ${f2(res.r.med)} [${f2(res.r.p25)}..${f2(res.r.p75)}]`);
  console.log(`   measureGait speed ${f2(g.speed)} phase ${f2(g.phase)} slip ${f2(g.slip)}`);
}
