// Per-frame foot heights and foot-vs-hips travel of a UAL1 loop on the mannequin (in-place clip), plus the RM root.
// usage (repo root): node --experimental-strip-types <this> <UAL1_Standard.glb> <UAL1_Standard_RM.glb> [clip] [N]
import path from 'node:path';
import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
const REPO = process.cwd();
const { loadGLB } = await import(path.join(REPO, 'scripts/anim/gltf-node.mjs'));
const [stdPath, rmPath, name = 'Sprint_Loop', NS = '40'] = process.argv.slice(2);
const N = +NS;
const [std, rm] = await Promise.all([loadGLB(stdPath), loadGLB(rmPath)]);
function sample(scene, clip) {
  const copy = SkeletonUtils.clone(scene), mixer = new THREE.AnimationMixer(copy), act = mixer.clipAction(clip).play();
  const B = {}; copy.traverse((o) => { if (o.isBone) B[o.name] = o; });
  return Array.from({ length: N + 1 }, (_, i) => {
    act.time = (i / N) * clip.duration; mixer.update(0); copy.updateMatrixWorld(true);
    const P = {}; for (const k of ['root', 'pelvis', 'foot_l', 'foot_r', 'ball_l', 'ball_r']) P[k] = B[k].getWorldPosition(new THREE.Vector3());
    return P;
  });
}
const c = std.animations.find((a) => a.name === name), r = rm.animations.find((a) => a.name === name);
const S = sample(std.scene, c), R = sample(rm.scene, r), dt = c.duration / N;
const f = (v) => v.z; // forward +Z
console.log(`${name} dur ${c.duration.toFixed(3)} dt ${dt.toFixed(4)}`);
console.log('  i  ballL.y ankL.y  ballL-hips  vBallL | ballR.y ankR.y  ballR-hips  vBallR | rootZ(RM) vRoot');
for (let i = 0; i <= N; i++) {
  const j = Math.min(N, i + 1), k = Math.max(0, i - 1);
  const v = (s) => -((f(S[j][`ball_${s}`]) - f(S[j].pelvis)) - (f(S[k][`ball_${s}`]) - f(S[k].pelvis))) / ((j - k) * dt);
  const vr = (f(R[j].root) - f(R[k].root)) / ((j - k) * dt);
  const row = (s) => `${(S[i][`ball_${s}`].y * 100).toFixed(1).padStart(6)} ${(S[i][`foot_${s}`].y * 100).toFixed(1).padStart(6)} ${((f(S[i][`ball_${s}`]) - f(S[i].pelvis)) * 100).toFixed(1).padStart(10)} ${v(s).toFixed(2).padStart(7)}`;
  console.log(`${String(i).padStart(3)} ${row('l')} | ${row('r')} | ${(f(R[i].root) * 100).toFixed(1).padStart(8)} ${vr.toFixed(2).padStart(6)}`);
}
