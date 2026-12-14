const REPO = '/Users/albert/last-light-district';
const THREE = await import(REPO + '/node_modules/three/build/three.module.js');
const SkeletonUtils = await import(REPO + '/node_modules/three/examples/jsm/utils/SkeletonUtils.js');
const { loadGLB } = await import(REPO + '/scripts/anim/gltf-node.mjs');
const { retargetClips } = await import(REPO + '/src/game/Rig.ts');
const F = ['thumb', 'index', 'middle', 'ring', 'pinky'];
const BONES = ['root', 'pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head', ...['l', 'r'].flatMap((s) => [`clavicle_${s}`, `upperarm_${s}`, `lowerarm_${s}`, `hand_${s}`, `thigh_${s}`, `calf_${s}`, `foot_${s}`, `ball_${s}`, ...F.flatMap((f) => [1, 2, 3].map((j) => `${f}_0${j}_${s}`))])];
const MAP1 = Object.fromEntries(BONES.map((b) => [b, b]));
const TWIST = Object.fromEntries(['l', 'r'].flatMap((s) => { const ref = [`index_01_${s}`, `pinky_01_${s}`]; return [[`lowerarm_${s}`, [...ref, 0.5]], [`hand_${s}`, ref], ...F.flatMap((f) => [1, 2, 3].map((j) => [`${f}_0${j}_${s}`, ref]))]; }));
const [file, clipName] = process.argv.slice(2);
const ual1 = await loadGLB(REPO + '/public/assets/models/player/ual1.glb');
const g = await loadGLB(file); const scene = g.scene; scene.updateMatrixWorld(true);
const clip = ual1.animations.find((a) => a.name.replace(/\.\d+$/, '') === clipName), ref = ual1.animations.find((a) => a.name.replace(/\.\d+$/, '') === 'A_TPose');
const [c] = retargetClips({ source: ual1.scene, sourceRefClip: ref, clips: [clip], target: SkeletonUtils.clone(scene), map: MAP1, hips: ['pelvis', 'pelvis'], arms: [['upperarm_l', 'upperarm_l'], ['upperarm_r', 'upperarm_r']], twist: TWIST, aim: { hand_l: ['middle_01_l'], hand_r: ['middle_01_r'] } });
const tgt = SkeletonUtils.clone(scene); let sm; tgt.traverse((o) => { if (o.isSkinnedMesh) sm = o; });
const idx = sm.geometry.index.array; const P = (i, v) => sm.getVertexPosition(i, v);
const mixer = new THREE.AnimationMixer(tgt); const act = mixer.clipAction(c).play();
tgt.updateMatrixWorld(true);
const n = sm.geometry.attributes.position.count; const B0 = []; for (let i = 0; i < n; i++) { const v = new THREE.Vector3(); P(i, v); B0.push(v); }
act.time = c.duration * 0.25; mixer.update(0); tgt.updateMatrixWorld(true);
const B1 = []; for (let i = 0; i < n; i++) { const v = new THREE.Vector3(); P(i, v); B1.push(v); }
const res = []; const seen = new Set();
for (let i = 0; i < idx.length; i += 3) for (const [a, b] of [[idx[i], idx[i + 1]], [idx[i + 1], idx[i + 2]], [idx[i + 2], idx[i]]]) {
  const k = Math.min(a, b) * 1e6 + Math.max(a, b); if (seen.has(k)) continue; seen.add(k);
  const l0 = B0[a].distanceTo(B0[b]); if (l0 < 1e-4) continue; res.push([B1[a].distanceTo(B1[b]) / l0, a, b, l0]);
}
res.sort((x, y) => y[0] - x[0]);
const names = sm.skeleton.bones.map((b) => b.name), si = sm.geometry.attributes.skinIndex, sw = sm.geometry.attributes.skinWeight;
const wt = (v) => Object.fromEntries([0, 1, 2, 3].filter((k) => sw.getComponent(v, k) > 0.01).map((k) => [names[si.getComponent(v, k)], +sw.getComponent(v, k).toFixed(2)]));
// model space: three y-up, model faces +Z: report as blender-ish (x, -z, y)
const bl = (v) => [v.x, -v.z, v.y].map((x) => +x.toFixed(3));
for (const [s, a, b, l0] of res.slice(0, 14)) console.log(s.toFixed(1), (l0 * 1000).toFixed(1) + 'mm', JSON.stringify(bl(B0[a])), JSON.stringify(wt(a)), '|', JSON.stringify(wt(b)));
