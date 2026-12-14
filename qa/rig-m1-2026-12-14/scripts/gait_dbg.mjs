// Per-frame jog sampling on one body: where are the feet relative to the hips, and which frames does measureGait call contact?
const REPO = '/Users/albert/last-light-district';
const SkeletonUtils = await import(REPO + '/node_modules/three/examples/jsm/utils/SkeletonUtils.js');
const { loadGLB } = await import(REPO + '/scripts/anim/gltf-node.mjs');
const { retargetClips } = await import(REPO + '/src/game/Rig.ts');
const { sampleGait, measureGait } = await import(REPO + '/src/game/Gait.ts');
const F = ['thumb', 'index', 'middle', 'ring', 'pinky'];
const BONES = ['root', 'pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head', ...['l', 'r'].flatMap((s) => [`clavicle_${s}`, `upperarm_${s}`, `lowerarm_${s}`, `hand_${s}`, `thigh_${s}`, `calf_${s}`, `foot_${s}`, `ball_${s}`, ...F.flatMap((f) => [1, 2, 3].map((j) => `${f}_0${j}_${s}`))])];
const MAP1 = Object.fromEntries(BONES.map((b) => [b, b]));
const [file, clipName, src = 'target'] = process.argv.slice(2);
const ual1 = await loadGLB(REPO + '/public/assets/models/player/ual1.glb');
const clipIn = (g, n) => g.animations.find((a) => a.name.replace(/\.\d+$/, '') === n);
let scene, clip;
if (src === 'source') { scene = ual1.scene; clip = clipIn(ual1, clipName); }
else {
  const g = await loadGLB(file); scene = g.scene; scene.updateMatrixWorld(true);
  [clip] = retargetClips({ source: ual1.scene, sourceRefClip: clipIn(ual1, 'A_TPose'), clips: [clipIn(ual1, clipName)], target: SkeletonUtils.clone(scene), map: MAP1, hips: ['pelvis', 'pelvis'], arms: [['upperarm_l', 'upperarm_l'], ['upperarm_r', 'upperarm_r']] });
}
let fwd;
if (src === 'source') { const THREE = await import(REPO + '/node_modules/three/build/three.module.js'); fwd = new THREE.Vector3(0, 0, 1); }
const s = sampleGait(scene, clip, ['foot_l', 'foot_r'], 'pelvis', 48, ['ball_l', 'ball_r']);
const g = measureGait(scene, clip, ['foot_l', 'foot_r'], 'pelvis', ['ball_l', 'ball_r'], fwd);
console.log('dur', clip.duration.toFixed(3), 'gait', JSON.stringify(g, (k, v) => typeof v === 'number' ? +v.toFixed(3) : v));
console.log('i  | L ank y  ball y  relZ(ball) | R ank y  ball y  relZ(ball) | hips y');
for (let i = 0; i <= s.N; i++) {
  const r = (P, T) => `${P[i].y.toFixed(3)}  ${T[i].y.toFixed(3)}  ${(T[i].z - s.H[i].z).toFixed(3)}`;
  console.log(String(i).padStart(2), '|', r(s.L, s.TL), '|', r(s.R, s.TR), '|', s.H[i].y.toFixed(3));
}
