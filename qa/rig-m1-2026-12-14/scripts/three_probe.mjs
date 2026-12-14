// three.js-side validation of the shipped Defender GLBs (v1 vs v2): skin data, skinning under the game's retargeted
// clips (SkinnedMesh.getVertexPosition = three's own linear blend skinning), gait. Read-only; writes JSON.
import fs from 'node:fs';
const REPO = '/Users/albert/last-light-district';
const THREE = await import(REPO + '/node_modules/three/build/three.module.js');
const SkeletonUtils = await import(REPO + '/node_modules/three/examples/jsm/utils/SkeletonUtils.js');
const { loadGLB } = await import(REPO + '/scripts/anim/gltf-node.mjs');
const { retargetClips } = await import(REPO + '/src/game/Rig.ts');
const { measureGait } = await import(REPO + '/src/game/Gait.ts');
const F = ['thumb', 'index', 'middle', 'ring', 'pinky'];
const BONES = ['root', 'pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head', ...['l', 'r'].flatMap((s) => [`clavicle_${s}`, `upperarm_${s}`, `lowerarm_${s}`, `hand_${s}`, `thigh_${s}`, `calf_${s}`, `foot_${s}`, `ball_${s}`, ...F.flatMap((f) => [1, 2, 3].map((j) => `${f}_0${j}_${s}`))])];
const MAP1 = Object.fromEntries(BONES.map((b) => [b, b]));
const TWIST = Object.fromEntries(['l', 'r'].flatMap((s) => { const ref = [`index_01_${s}`, `pinky_01_${s}`]; return [[`lowerarm_${s}`, [...ref, 0.5]], [`hand_${s}`, ref], ...F.flatMap((f) => [1, 2, 3].map((j) => [`${f}_0${j}_${s}`, ref]))]; }));
const AIM = { hand_l: ['middle_01_l'], hand_r: ['middle_01_r'] };
const ARMS = [['upperarm_l', 'upperarm_l'], ['upperarm_r', 'upperarm_r']];
const ual1 = await loadGLB(REPO + '/public/assets/models/player/ual1.glb');
const sel = await loadGLB(REPO + '/public/assets/models/player/ual2_select.glb');
const ual2 = await loadGLB(REPO + '/public/assets/models/anim/ual2_clips.glb');
const MAP2 = {}; ual2.scene.traverse((o) => { if (o.isBone) MAP2[o.name] = o.name; });
const clipIn = (g, n) => g.animations.find((a) => a.name.replace(/\.\d+$/, '') === n);
const r3 = (x) => Math.round(x * 1000) / 1000;
const out = {};
// BODY env: the v1 file name (default plaid_jacket, the Defender); v2 is <BODY>_v2 (M3 rolls the refit out to the others)
const BODY = process.env.BODY ?? 'plaid_jacket';
for (const [tag, file] of [['v1', BODY], ['v2', `${BODY}_v2`]]) {
  const g = await loadGLB(`${REPO}/public/assets/models/survivors/${file}.glb`);
  const scene = g.scene; scene.updateMatrixWorld(true);
  let sm; scene.traverse((o) => { if (o.isSkinnedMesh) sm = o; });
  const rep = {};
  // ---- skin data
  const sw = sm.geometry.attributes.skinWeight, si = sm.geometry.attributes.skinIndex, nb = sm.skeleton.bones.length;
  let nonNorm = 0, zero = 0, over4 = 0, badIdx = 0;
  for (let v = 0; v < sw.count; v++) {
    let s = 0; for (let k = 0; k < 4; k++) { const w = sw.getComponent(v, k); s += w; if (w > 0 && si.getComponent(v, k) >= nb) badIdx++; }
    if (Math.abs(s - 1) > 0.01) nonNorm++; if (s < 1e-4) zero++;
  }
  const names = sm.skeleton.bones.map((b) => b.name), parents = Object.fromEntries(sm.skeleton.bones.map((b) => [b.name, b.parent?.name]));
  rep.skin = { verts: sw.count, bones: nb, nonNormalised: nonNorm, unweighted: zero, invalidIndex: badIdx };
  rep._names = names; rep._parents = parents;
  // ---- deformation under the game's clips (three.js skinning)
  const tgt = SkeletonUtils.clone(scene);
  const bake = (src, map, names) => {
    const ref = clipIn(src, 'A_TPose'); const cs = names.map((n) => clipIn(src, n)).filter(Boolean);
    return retargetClips({ source: src.scene, sourceRefClip: ref, clips: cs, target: SkeletonUtils.clone(scene), map, hips: ['pelvis', 'pelvis'], arms: ARMS, twist: TWIST, aim: AIM });
  };
  const clips = [...bake(ual1, MAP1, ['Idle_Loop', 'Walk_Loop', 'Jog_Fwd_Loop', 'Sprint_Loop', 'Pistol_Idle_Loop', 'Pistol_Aim_Neutral', 'Pistol_Aim_Up', 'Death01']),
    ...bake(sel, MAP1, ['Idle_FoldArms_Loop']), ...bake(ual2, MAP2, ['Walk_L_Loop', 'Bandage_Loop', 'MonsterTransformation'])];
  let tsm; tgt.traverse((o) => { if (o.isSkinnedMesh) tsm = o; });
  const idx = tsm.geometry.index.array;
  const edges = new Set(); for (let i = 0; i < idx.length; i += 3) for (const [a, b] of [[idx[i], idx[i + 1]], [idx[i + 1], idx[i + 2]], [idx[i + 2], idx[i]]]) edges.add(a < b ? a * 1e6 + b : b * 1e6 + a);
  const E = [...edges].map((k) => [Math.floor(k / 1e6), k % 1e6]);
  const pos = () => { tgt.updateMatrixWorld(true); const n = tsm.geometry.attributes.position.count, P = new Float32Array(n * 3), v = new THREE.Vector3(); for (let i = 0; i < n; i++) { tsm.getVertexPosition(i, v); P.set([v.x, v.y, v.z], i * 3); } return P; };
  const P0 = pos();
  const len = (P, a, b) => Math.hypot(P[a * 3] - P[b * 3], P[a * 3 + 1] - P[b * 3 + 1], P[a * 3 + 2] - P[b * 3 + 2]);
  const L0 = E.map(([a, b]) => len(P0, a, b));
  const mixer = new THREE.AnimationMixer(tgt);
  rep.deform = {};
  for (const c of clips) {
    const act = mixer.clipAction(c); act.play();
    const st = [];
    for (let f = 0; f < 8; f++) {
      act.time = c.duration * f / 8; mixer.update(0);
      const P = pos();
      for (let e = 0; e < E.length; e++) if (L0[e] > 1e-5) st.push(len(P, E[e][0], E[e][1]) / L0[e]);
    }
    act.stop();
    st.sort((a, b) => a - b);
    rep.deform[c.name] = { p999: r3(st[Math.floor(st.length * 0.999)]), max: r3(st[st.length - 1]), over3_per_frame: Math.round(st.filter((x) => x > 3).length / 8) };
  }
  // ---- gait on this body (what SurvivorAssets measures)
  rep.gait = {};
  for (const n of ['Walk_Loop', 'Jog_Fwd_Loop', 'Sprint_Loop']) {
    const c = clips.find((x) => x.name.replace(/\.\d+$/, '') === n);
    const gt = measureGait(scene, c, ['foot_l', 'foot_r'], 'pelvis', ['ball_l', 'ball_r']);
    rep.gait[n] = gt && { speed: r3(gt.speed), slip: r3(gt.slip), lift: r3(gt.lift), footMin: r3(gt.footMin), drift: r3(gt.drift) };
  }
  out[tag] = rep;
  console.error('done', tag);
}
const same = JSON.stringify(out.v1._names) === JSON.stringify(out.v2._names) && JSON.stringify(out.v1._parents) === JSON.stringify(out.v2._parents);
for (const t of ['v1', 'v2']) { delete out[t]._names; delete out[t]._parents; }
out.sameBoneNamesOrderAndHierarchy = same;
fs.writeFileSync(process.argv[2], JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
