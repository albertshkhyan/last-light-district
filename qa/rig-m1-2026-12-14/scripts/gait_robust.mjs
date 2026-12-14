// Gait.measureGait as shipped vs a candidate with gap-tolerant contacts (scratch only; Gait.ts untouched).
// Candidate: a contact run may bridge gaps of up to 3 samples (of 96) where the ball bobs just above its 2 cm band;
// speed = median of the per-sample sweep speeds over the run's middle 60 % (touchdown/lift-off easing excluded).
const REPO = '/Users/albert/last-light-district';
const THREE = await import(REPO + '/node_modules/three/build/three.module.js');
const SkeletonUtils = await import(REPO + '/node_modules/three/examples/jsm/utils/SkeletonUtils.js');
const { loadGLB } = await import(REPO + '/scripts/anim/gltf-node.mjs');
const { retargetClips } = await import(REPO + '/src/game/Rig.ts');
const { measureGait, sampleGait } = await import(REPO + '/src/game/Gait.ts');
const F = ['thumb', 'index', 'middle', 'ring', 'pinky'];
const BONES = ['root', 'pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head', ...['l', 'r'].flatMap((s) => [`clavicle_${s}`, `upperarm_${s}`, `lowerarm_${s}`, `hand_${s}`, `thigh_${s}`, `calf_${s}`, `foot_${s}`, `ball_${s}`, ...F.flatMap((f) => [1, 2, 3].map((j) => `${f}_0${j}_${s}`))])];
const MAP1 = Object.fromEntries(BONES.map((b) => [b, b]));
const ual1 = await loadGLB(REPO + '/public/assets/models/player/ual1.glb');
const clipIn = (g, n) => g.animations.find((a) => a.name.replace(/\.\d+$/, '') === n);
function robust(scene, clip) {
  const s = sampleGait(scene, clip, ['foot_l', 'foot_r'], 'pelvis', 96, ['ball_l', 'ball_r']);
  const { L, R, H, TL, TR, N, dt } = s; const w = (i) => ((i % N) + N) % N;
  const sp = [];
  for (const [Fo, T] of [[L, TL], [R, TR]]) {
    let m = Infinity, mt = Infinity; for (let i = 0; i < N; i++) { m = Math.min(m, Fo[i].y); mt = Math.min(mt, T[i].y); }
    const on = (i) => Fo[w(i)].y < m + 0.03 || T[w(i)].y < mt + 0.02;
    const onB = (i) => on(i) || [1, 2, 3].some((g) => on(i - g) && on(i + (4 - g)));
    let best = { start: 0, len: 0 };
    for (let i = 0; i < N; i++) { if (!onB(i) || onB(i - 1)) continue; let len = 0; while (len < N && onB(i + len)) len++; if (len > best.len) best = { start: i, len }; }
    const v = [];
    for (let j = Math.floor(best.len * 0.2); j + 1 < Math.ceil(best.len * 0.8); j++) {
      const k = best.start + j, P = T[w(k)].y < mt + 0.02 ? T : Fo;
      v.push(-((P[w(k + 1)].z - H[w(k + 1)].z) - (P[w(k)].z - H[w(k)].z)) / dt);
    }
    sp.push(...v);
  }
  sp.sort((a, b) => a - b); return sp[sp.length >> 1];
}
const files = ['orange_hoodie', 'plaid_jacket', 'plaid_jacket_v2', 'field_jacket', 'grey_hoodie'];
const rows = [];
for (const [tag, scene, clipsOf] of [['mannequin', ual1.scene, (n) => n.map((x) => clipIn(ual1, x))], ...await Promise.all(files.map(async (f) => {
  const g = await loadGLB(`${REPO}/public/assets/models/survivors/${f}.glb`); g.scene.updateMatrixWorld(true);
  return [f, g.scene, (n) => retargetClips({ source: ual1.scene, sourceRefClip: clipIn(ual1, 'A_TPose'), clips: n.map((x) => clipIn(ual1, x)), target: SkeletonUtils.clone(g.scene), map: MAP1, hips: ['pelvis', 'pelvis'], arms: [['upperarm_l', 'upperarm_l'], ['upperarm_r', 'upperarm_r']], aim: { hand_l: ['middle_01_l'], hand_r: ['middle_01_r'] } })];
}))]) {
  const names = ['Walk_Loop', 'Jog_Fwd_Loop', 'Sprint_Loop'], cs = clipsOf(names);
  const r = { body: tag };
  names.forEach((n, i) => { const g = measureGait(scene, cs[i], ['foot_l', 'foot_r'], 'pelvis', ['ball_l', 'ball_r']); r[n] = `${g.speed.toFixed(2)} (slip ${g.slip.toFixed(2)}) | robust ${robust(scene, cs[i]).toFixed(2)}`; });
  rows.push(r); console.log(JSON.stringify(r));
}
