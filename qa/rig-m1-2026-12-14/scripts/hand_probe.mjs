// Hand/finger retarget probe. Uses the game's Rig.ts (and HEAD's for the zombie no-regression check).
// usage: node --experimental-strip-types hand_probe.mjs <out.json> <survivorGlb>...   (env ZOMBIE=<glb> for the regression check)
import fs from 'node:fs';
const REPO = '/Users/albert/last-light-district';
const THREE = await import(REPO + '/node_modules/three/build/three.module.js');
const SkeletonUtils = await import(REPO + '/node_modules/three/examples/jsm/utils/SkeletonUtils.js');
const { loadGLB } = await import(REPO + '/scripts/anim/gltf-node.mjs');
const NEW = await import(REPO + '/src/game/Rig.ts');
const OLD = await import(new URL('./Rig_head.ts', import.meta.url).href);
const F = ['thumb', 'index', 'middle', 'ring', 'pinky'];
const BONES = ['root', 'pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head', ...['l', 'r'].flatMap((s) => [`clavicle_${s}`, `upperarm_${s}`, `lowerarm_${s}`, `hand_${s}`, `thigh_${s}`, `calf_${s}`, `foot_${s}`, `ball_${s}`, ...F.flatMap((f) => [1, 2, 3].map((j) => `${f}_0${j}_${s}`))])];
const MAP1 = Object.fromEntries(BONES.map((b) => [b, b]));
const TWIST = Object.fromEntries(['l', 'r'].flatMap((s) => { const ref = [`index_01_${s}`, `pinky_01_${s}`]; return [[`lowerarm_${s}`, [...ref, 0.5]], [`hand_${s}`, ref], ...F.flatMap((f) => [1, 2, 3].map((j) => [`${f}_0${j}_${s}`, ref]))]; }));
const ARMS = [['upperarm_l', 'upperarm_l'], ['upperarm_r', 'upperarm_r']];
const VARIANTS = {
  baseline: undefined,
  middle01: { hand_l: ['middle_01_l'], hand_r: ['middle_01_r'] },
  knuckles4: Object.fromEntries(['l', 'r'].map((s) => [`hand_${s}`, ['index', 'middle', 'ring', 'pinky'].map((f) => `${f}_01_${s}`)])),
};
const D = 180 / Math.PI, r1 = (x) => Math.round(x * 10) / 10;
const bonesOf = (root) => { const m = {}; root.traverse((o) => { if (o.isBone) m[o.name] = o; }); return m; };
const wp = (o) => o.getWorldPosition(new THREE.Vector3());
const ual1 = await loadGLB(REPO + '/public/assets/models/player/ual1.glb');
const sel = await loadGLB(REPO + '/public/assets/models/player/ual2_select.glb');
const ual2 = await loadGLB(REPO + '/public/assets/models/anim/ual2_clips.glb');
const MAP2 = {}; ual2.scene.traverse((o) => { if (o.isBone) MAP2[o.name] = o.name; });
const clipIn = (g, n) => g.animations.find((a) => a.name.replace(/\.\d+$/, '') === n);
const SETS = [
  { tag: 'UAL1', g: ual1, map: MAP1, clips: ['Idle_Loop', 'Walk_Loop', 'Jog_Fwd_Loop', 'Sprint_Loop', 'Death01', 'Pistol_Idle_Loop', 'Pistol_Aim_Neutral', 'Pistol_Shoot'] },
  { tag: 'SELECT', g: sel, map: MAP1, clips: ['Idle_FoldArms_Loop', 'Yes', 'Idle_No'] },
  { tag: 'UAL2', g: ual2, map: MAP2, clips: ['Walk_L_Loop', 'Walk_Bwd_Loop', 'Bandage_Loop', 'MonsterTransformation', 'Zombie_Idle_Loop'] },
];
const mixers = new WeakMap();
function sample(target, clip, t) {
  let m = mixers.get(target);
  if (!m) { m = { mixer: new THREE.AnimationMixer(target), clip: null, action: null }; mixers.set(target, m); }
  if (m.clip !== clip) { if (m.action) m.action.stop(); m.action = m.mixer.clipAction(clip); m.action.play(); m.clip = clip; }
  m.action.time = t; m.mixer.update(0); target.updateMatrixWorld(true);
}
const ang = (a, b) => Math.acos(Math.min(1, Math.max(-1, a.dot(b)))) * D;
const dir = (B, a, b) => wp(B[b]).sub(wp(B[a])).normalize();
function palm(B, s) {
  const h = wp(B['hand_' + s]), m = wp(B['middle_01_' + s]).sub(h).normalize();
  const k = wp(B['index_01_' + s]).sub(wp(B['pinky_01_' + s])); k.addScaledVector(m, -k.dot(m)).normalize();
  return new THREE.Vector3().crossVectors(m, k).normalize();
}
// finger curl plane normal (01->02 x 02->03); null when the finger is nearly straight
function curl(B, f, s) {
  const a = dir(B, `${f}_01_${s}`, `${f}_02_${s}`), b = dir(B, `${f}_02_${s}`, `${f}_03_${s}`);
  const n = new THREE.Vector3().crossVectors(a, b); return n.length() > 0.17 ? n.normalize() : null;
}
// fingertip (03) position in the hand's frame, as a share of hand length: catches finger placement errors after the hand turns
function measure(src, srcClip, tgtScene, outClip) {
  const sC = SkeletonUtils.clone(src.scene), tC = SkeletonUtils.clone(tgtScene);
  const sb = bonesOf(sC), tb = bonesOf(tC);
  const acc = { handDir: [], palm: [], fingerDir: [], thumbDir: [], curl: [] };
  const N = 16;
  for (let f = 0; f < N; f++) {
    const t = (srcClip.duration * f) / N; sample(sC, srcClip, t); sample(tC, outClip, t);
    for (const s of ['l', 'r']) {
      acc.handDir.push(ang(dir(tb, 'hand_' + s, 'middle_01_' + s), dir(sb, 'hand_' + s, 'middle_01_' + s)));
      acc.palm.push(ang(palm(tb, s), palm(sb, s)));
      for (const fi of F) for (const j of [1, 2]) {
        const e = ang(dir(tb, `${fi}_0${j}_${s}`, `${fi}_0${j + 1}_${s}`), dir(sb, `${fi}_0${j}_${s}`, `${fi}_0${j + 1}_${s}`));
        (fi === 'thumb' ? acc.thumbDir : acc.fingerDir).push(e);
        }
      for (const fi of F) { const a = curl(tb, fi, s), b = curl(sb, fi, s); if (a && b) acc.curl.push(ang(a, b)); }
    }
  }
  const st = (v) => { if (!v.length) return null; const s = [...v].sort((a, b) => a - b); return { mean: r1(v.reduce((a, b) => a + b) / v.length), p95: r1(s[Math.floor(0.95 * (s.length - 1))]), max: r1(s[s.length - 1]) }; };
  return Object.fromEntries(Object.entries(acc).map(([k, v]) => [k, st(v)]));
}
const out = { survivors: {}, zombieRegression: null };
for (const file of process.argv.slice(3)) {
  const g = await loadGLB(file); const scene = g.scene; scene.updateMatrixWorld(true);
  const rep = {};
  for (const [vn, aim] of Object.entries(VARIANTS)) {
    rep[vn] = {};
    for (const set of SETS) {
      const ref = clipIn(set.g, 'A_TPose'); const clips = set.clips.map((n) => clipIn(set.g, n)).filter(Boolean);
      const baked = NEW.retargetClips({ source: set.g.scene, sourceRefClip: ref, clips, target: SkeletonUtils.clone(scene), map: set.map, hips: ['pelvis', 'pelvis'], arms: ARMS, twist: TWIST, aim });
      clips.forEach((c, i) => { rep[vn][`${set.tag}:${c.name.replace(/\.\d+$/, '')}`] = measure(set.g, c, scene, baked[i]); });
    }
  }
  out.survivors[file.split('/').pop()] = rep;
  console.error('done', file);
}
// zombie: new Rig.ts with no aim (as Zombies.ts calls it) must bake exactly what HEAD's did
if (process.env.ZOMBIE) {
  const z = await loadGLB(process.env.ZOMBIE); z.scene.updateMatrixWorld(true);
  const ref = clipIn(ual2, 'A_TPose'); const clips = ['Zombie_Walk_L_Loop', 'Zombie_Run_L_Loop', 'Zombie_Spawn'].map((n) => clipIn(ual2, n)).filter(Boolean);
  const a = OLD.retargetClips({ source: ual2.scene, sourceRefClip: ref, clips, target: SkeletonUtils.clone(z.scene), map: MAP2, hips: ['pelvis', 'pelvis'], arms: ARMS });
  const b = NEW.retargetClips({ source: ual2.scene, sourceRefClip: ref, clips, target: SkeletonUtils.clone(z.scene), map: MAP2, hips: ['pelvis', 'pelvis'], arms: ARMS });
  let maxDiff = 0, n = 0;
  a.forEach((c, i) => c.tracks.forEach((tr, k) => { const v2 = b[i].tracks[k].values; tr.values.forEach((v, j) => { maxDiff = Math.max(maxDiff, Math.abs(v - v2[j])); n++; }); }));
  out.zombieRegression = { model: process.env.ZOMBIE.split('/').pop(), clips: clips.map((c) => c.name), values: n, maxAbsDiff: maxDiff };
}
fs.writeFileSync(process.argv[2], JSON.stringify(out, null, 1));
console.log('ok');
