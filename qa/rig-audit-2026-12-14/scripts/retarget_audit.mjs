// Read-only survivor rig/retarget probe. Uses the game's own Rig.ts. Writes JSON + SVG into the scratchpad only.
// usage: node --experimental-strip-types retarget_audit.mjs <outdir>
import fs from 'node:fs';
import path from 'node:path';
const REPO = '/Users/albert/last-light-district';
const THREE = await import(REPO + '/node_modules/three/build/three.module.js');
const SkeletonUtils = await import(REPO + '/node_modules/three/examples/jsm/utils/SkeletonUtils.js');
const { loadGLB } = await import(REPO + '/scripts/anim/gltf-node.mjs');
const { retargetClips } = await import(REPO + '/src/game/Rig.ts');
// copy of survivors.ts UAL_SKELETON (that file has extensionless imports Node cannot resolve)
const UAL_FINGER = ['thumb', 'index', 'middle', 'ring', 'pinky'];
const UAL_BONES = ['root', 'pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head',
  ...['l', 'r'].flatMap((s) => [`clavicle_${s}`, `upperarm_${s}`, `lowerarm_${s}`, `hand_${s}`, `thigh_${s}`, `calf_${s}`, `foot_${s}`, `ball_${s}`,
    ...UAL_FINGER.flatMap((f) => [1, 2, 3].map((j) => `${f}_0${j}_${s}`))])];
const UAL_SKELETON = {
  retarget: Object.fromEntries(UAL_BONES.map((b) => [b, b])), hips: ['pelvis', 'pelvis'],
  arms: [['upperarm_l', 'upperarm_l'], ['upperarm_r', 'upperarm_r']],
  twist: Object.fromEntries(['l', 'r'].flatMap((s) => { const ref = [`index_01_${s}`, `pinky_01_${s}`];
    return [[`lowerarm_${s}`, [...ref, 0.5]], [`hand_${s}`, ref], ...UAL_FINGER.flatMap((f) => [1, 2, 3].map((j) => [`${f}_0${j}_${s}`, ref]))]; })),
};

const OUT = process.argv[2];
fs.mkdirSync(OUT, { recursive: true });
const LIB = process.env.HOME + '/Downloads/last-light-district-assets/library/animations/quaternius_universal-animation-library-2-source_cc0/UAL2.glb';
const SURV = { engineer: 'orange_hoodie', defender: 'plaid_jacket', fighter: 'field_jacket', scout: 'grey_hoodie' };
const D = 180 / Math.PI;
const r = (x, n = 3) => Math.round(x * 10 ** n) / 10 ** n;

const ual1 = await loadGLB(REPO + '/public/assets/models/player/ual1.glb');
const ual2 = await loadGLB(LIB);
const bonesOf = (root) => { const m = {}; root.traverse((o) => { if (o.isBone) m[o.name] = o; }); return m; };
const wp = (o) => o.getWorldPosition(new THREE.Vector3());

// primary child for direction: the anatomical one
const PRIMARY = { pelvis: 'spine_01', spine_03: 'neck_01', hand_l: 'middle_01_l', hand_r: 'middle_01_r' };
const childOf = (b, bones) => {
  if (PRIMARY[b.name]) return bones[PRIMARY[b.name]];
  return b.children.find((c) => c.isBone && !/leaf/.test(c.name)) ?? null;
};

// ---- mannequin (UAL2 source) posed in A_TPose and rest
function poseAt(gltf, clipName, t) {
  const copy = SkeletonUtils.clone(gltf.scene);
  const mixer = new THREE.AnimationMixer(copy);
  const clip = gltf.animations.find((a) => a.name.replace(/\.\d+$/, '') === clipName);
  if (clip) { const a = mixer.clipAction(clip); a.play(); mixer.setTime(t); }
  copy.updateMatrixWorld(true);
  return copy;
}
const man = poseAt(ual2, 'A_TPose', 0);
const manRest = SkeletonUtils.clone(ual2.scene); manRest.updateMatrixWorld(true);
const mB = bonesOf(man), mRB = bonesOf(manRest);
const top = (bones) => Math.max(...Object.values(bones).map((b) => wp(b).y));
const report = { mannequin: {}, survivors: {} };

function seg(bones, a, b) { return wp(bones[a]).distanceTo(wp(bones[b])); }
function proportions(bones) {
  const H = wp(bones['Head']).y; // head joint height (top of neck), stable
  const o = {
    headJointY: H, hipsY: wp(bones.pelvis).y,
    upperarm: (seg(bones, 'upperarm_l', 'lowerarm_l') + seg(bones, 'upperarm_r', 'lowerarm_r')) / 2,
    forearm: (seg(bones, 'lowerarm_l', 'hand_l') + seg(bones, 'lowerarm_r', 'hand_r')) / 2,
    hand: (seg(bones, 'hand_l', 'middle_01_l') + seg(bones, 'hand_r', 'middle_01_r')) / 2,
    thigh: (seg(bones, 'thigh_l', 'calf_l') + seg(bones, 'thigh_r', 'calf_r')) / 2,
    shin: (seg(bones, 'calf_l', 'foot_l') + seg(bones, 'calf_r', 'foot_r')) / 2,
    foot: (seg(bones, 'foot_l', 'ball_l') + seg(bones, 'foot_r', 'ball_r')) / 2,
    shoulderW: seg(bones, 'upperarm_l', 'upperarm_r'),
    hipW: seg(bones, 'thigh_l', 'thigh_r'),
    clavicle: (seg(bones, 'clavicle_l', 'upperarm_l') + seg(bones, 'clavicle_r', 'upperarm_r')) / 2,
    torso: seg(bones, 'pelvis', 'neck_01'),
    neck: seg(bones, 'neck_01', 'Head'),
    ankleY: (wp(bones.foot_l).y + wp(bones.foot_r).y) / 2,
    kneeY: (wp(bones.calf_l).y + wp(bones.calf_r).y) / 2,
  };
  o.upper_fore = o.upperarm / o.forearm; o.thigh_shin = o.thigh / o.shin;
  return o;
}
report.mannequin.rest = Object.fromEntries(Object.entries(proportions(mRB)).map(([k, v]) => [k, r(v)]));

function symmetry(bones) {
  let worst = { name: '', d: 0 };
  for (const n of Object.keys(bones)) {
    if (!n.endsWith('_l')) continue;
    const m = n.slice(0, -2) + '_r'; if (!bones[m]) continue;
    const a = wp(bones[n]), b = wp(bones[m]); b.x = -b.x;
    const d = a.distanceTo(b);
    if (d > worst.d) worst = { name: n.slice(0, -2), d };
  }
  return { worst: worst.name, mm: r(worst.d * 1000, 1) };
}

// angle between bone->child direction in two posed skeletons
function dirErr(tb, sb, name) {
  const t = tb[name], s = sb[name]; if (!t || !s) return null;
  const tc = childOf(t, tb), sc = childOf(s, sb); if (!tc || !sc) return null;
  const a = wp(tc).sub(wp(t)).normalize(), b = wp(sc).sub(wp(s)).normalize();
  return Math.acos(Math.min(1, Math.max(-1, a.dot(b)))) * D;
}
// palm normal (index->pinky across hand->middle)
function palm(bones, s) {
  const h = wp(bones['hand_' + s]), m = wp(bones['middle_01_' + s]).sub(h).normalize();
  const k = wp(bones['index_01_' + s]).sub(wp(bones['pinky_01_' + s]));
  k.addScaledVector(m, -k.dot(m)).normalize();
  return new THREE.Vector3().crossVectors(m, k).multiplyScalar(s === 'l' ? 1 : -1).normalize();
}
const mixers = new WeakMap();
function sample(target, clip, t) {
  let m = mixers.get(target);
  if (!m) { m = { mixer: new THREE.AnimationMixer(target), clip: null, action: null }; mixers.set(target, m); }
  if (m.clip !== clip) { if (m.action) m.action.stop(); m.action = m.mixer.clipAction(clip); m.action.play(); m.clip = clip; }
  m.action.time = t; m.mixer.update(0);
  target.updateMatrixWorld(true);
}
const CLIPS1 = ['A_TPose', 'Idle_Loop', 'Walk_Loop', 'Jog_Fwd_Loop', 'Sprint_Loop', 'Death01', 'Pistol_Idle_Loop', 'Pistol_Aim_Neutral'];
const CLIPS2 = ['A_TPose', 'Walk_L_Loop', 'Walk_Bwd_Loop', 'Bandage_Loop', 'Idle_FoldArms_Loop', 'Walk_Fwd_Loop'];
const GROUPS = {
  spine: ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01'],
  clav_arm: ['clavicle_l', 'clavicle_r', 'upperarm_l', 'upperarm_r', 'lowerarm_l', 'lowerarm_r'],
  hand: ['hand_l', 'hand_r'],
  leg: ['thigh_l', 'thigh_r', 'calf_l', 'calf_r', 'foot_l', 'foot_r'],
  finger: ['index_01_l', 'middle_02_l', 'thumb_01_l', 'thumb_02_l', 'index_01_r', 'middle_02_r', 'thumb_01_r', 'thumb_02_r'],
};

// skeleton map orders: survivors (UAL_SKELETON.retarget, used for UAL1 clips) vs Ual2.ts (traversal order)
const ual2Map = {}; ual2.scene.traverse((o) => { if (o.isBone) ual2Map[o.name] = o.name; });
const firstChildRule = (map, scene) => {
  const tb = bonesOf(scene);
  const pairs = Object.keys(map).map((n) => tb[n]).filter(Boolean);
  const depth = (o) => { let n = 0; while (o.parent) { n++; o = o.parent; } return n; };
  pairs.sort((a, b) => depth(a) - depth(b));
  const out = {};
  for (const n of ['pelvis', 'spine_03', 'hand_l', 'hand_r', 'Head', 'ball_l', 'index_03_l']) {
    const c = pairs.find((p) => p.parent === tb[n]); out[n] = c ? c.name : '(none: bind orientation kept)';
  }
  return out;
};

const stickFrames = {}; // for the SVG figure
for (const [id, file] of Object.entries(SURV)) {
  const g = await loadGLB(`${REPO}/public/assets/models/survivors/${file}.glb`);
  const scene = g.scene; scene.updateMatrixWorld(true);
  const B = bonesOf(scene);
  const rep = { file };
  // skin: influences, inverse bind consistency, bone scale
  let sm = null; scene.traverse((o) => { if (o.isSkinnedMesh) sm = o; });
  const sk = sm.skeleton;
  // bind-pose test: skinned vertex position vs raw position (world), should be ~0
  let ibErr = 0;
  sm.skeleton.update();
  const vv = new THREE.Vector3(), raw = new THREE.Vector3();
  const pos = sm.geometry.attributes.position;
  for (let v = 0; v < pos.count; v += 7) {
    raw.fromBufferAttribute(pos, v).applyMatrix4(sm.matrixWorld);
    sm.getVertexPosition(v, vv); vv.applyMatrix4(sm.matrixWorld);
    ibErr = Math.max(ibErr, vv.distanceTo(raw));
  }
  const sw = sm.geometry.attributes.skinWeight, si = sm.geometry.attributes.skinIndex;
  let nonNorm = 0, zero = 0, inf = [0, 0, 0, 0, 0];
  for (let v = 0; v < sw.count; v++) {
    let s = 0, n = 0; for (let k = 0; k < 4; k++) { const w = sw.getComponent(v, k); s += w; if (w > 1e-3) n++; }
    if (Math.abs(s - 1) > 0.01) nonNorm++; if (s < 1e-4) zero++; inf[n]++;
  }
  const scl = new THREE.Vector3(); B.pelvis.getWorldScale(scl);
  const rootScl = new THREE.Vector3(); B.root.getWorldScale(rootScl);
  rep.skin = { verts: sw.count, bones: sk.bones.length, inverseBindMaxErr: r(ibErr, 6), nonNormalised: nonNorm, unweighted: zero,
    influenceHistogram: inf, pelvisWorldScale: r(scl.x, 4), rootWorldScale: r(rootScl.x, 4), meshQuat: sm.quaternion.toArray().map((x) => r(x, 3)) };
  rep.symmetry = symmetry(B);
  const P = proportions(B);
  rep.proportions = Object.fromEntries(Object.entries(P).map(([k, v]) => [k, r(v)]));
  // rest arm angle below horizontal (A-pose), mannequin rest for comparison
  const armAng = (bones, s) => { const a = wp(bones['upperarm_' + s]), b = wp(bones['hand_' + s]); return Math.atan2(a.y - b.y, Math.abs(b.x - a.x)) * D; };
  rep.bindArmDropDeg = r((armAng(B, 'l') + armAng(B, 'r')) / 2, 1);
  rep.bindElbowFlexDeg = r(['l', 'r'].map((s) => { const a = wp(B['upperarm_' + s]), e = wp(B['lowerarm_' + s]), h = wp(B['hand_' + s]); return e.clone().sub(a).angleTo(h.clone().sub(e)) * D; }).reduce((x, y) => x + y) / 2, 1);
  rep.bindKneeFlexDeg = r(['l', 'r'].map((s) => { const a = wp(B['thigh_' + s]), e = wp(B['calf_' + s]), h = wp(B['foot_' + s]); return e.clone().sub(a).angleTo(h.clone().sub(e)) * D; }).reduce((x, y) => x + y) / 2, 1);
  // A-pose rest: palm direction relative to mannequin rest palm (both rests; survivor arms down)
  rep.firstChildRule = { survivorUAL1Map: firstChildRule(UAL_SKELETON.retarget, scene), ual2Map: firstChildRule(ual2Map, scene) };

  // retarget like the game: UAL1 clips (survivor map), UAL2 clips (Ual2.ts map)
  const pick = (gl, names) => names.map((n) => gl.animations.find((a) => a.name.replace(/\.\d+$/, '') === n)).filter(Boolean);
  const ref1 = pick(ual1, ['A_TPose'])[0], ref2 = pick(ual2, ['A_TPose'])[0];
  const c1 = pick(ual1, CLIPS1), c2 = pick(ual2, CLIPS2);
  const out1 = retargetClips({ source: ual1.scene, sourceRefClip: ref1, clips: c1, target: SkeletonUtils.clone(scene), map: UAL_SKELETON.retarget,
    hips: UAL_SKELETON.hips, arms: UAL_SKELETON.arms, twist: UAL_SKELETON.twist });
  const out2 = retargetClips({ source: ual2.scene, sourceRefClip: ref2, clips: c2, target: SkeletonUtils.clone(scene), map: ual2Map,
    hips: ['pelvis', 'pelvis'], arms: UAL_SKELETON.arms, twist: UAL_SKELETON.twist });
  rep.fidelity = {};
  const measure = (src, srcClips, outClips, tag) => {
    for (let i = 0; i < srcClips.length; i++) {
      const sc = srcClips[i], tc = outClips[i];
      const sCopy = SkeletonUtils.clone(src.scene), tCopy = SkeletonUtils.clone(scene);
      const sb = bonesOf(sCopy), tb = bonesOf(tCopy);
      const acc = {}; let palmErr = [];
      const N = 12;
      for (let f = 0; f < N; f++) {
        const t = (sc.duration * f) / N;
        sample(sCopy, sc, t); sample(tCopy, tc, t);
        // the survivor faces +Z like UAL? check facing: both upperarm_l on +x side
        for (const [gname, list] of Object.entries(GROUPS)) for (const n of list) {
          const e = dirErr(tb, sb, n); if (e == null) continue;
          (acc[gname] ??= []).push(e);
          (acc['bone:' + n] ??= []).push(e);
        }
        for (const s of ['l', 'r']) palmErr.push(palm(tb, s).angleTo(palm(sb, s)) * D);
        if (id === 'engineer' || true) {
          if (['Walk_Loop', 'Idle_Loop', 'Sprint_Loop', 'Pistol_Aim_Neutral'].includes(sc.name.replace(/\.\d+$/, '')) && (f === 0 || f === 3 || f === 6)) {
            const key = `${sc.name.replace(/\.\d+$/, '')}@${f}`;
            const grab = (bb) => Object.fromEntries(Object.entries(bb).filter(([n]) => !/leaf|_0[23]_/.test(n)).map(([n, o]) => [n, wp(o).toArray().map((x) => r(x, 4))]));
            stickFrames[key] ??= { mannequin: grab(sb) };
            stickFrames[key][id] = grab(tb);
          }
        }
      }
      const summ = {};
      for (const [k, v] of Object.entries(acc)) { const s = [...v].sort((a, b) => a - b); summ[k] = { mean: r(v.reduce((a, b) => a + b) / v.length, 1), max: r(s[s.length - 1], 1) }; }
      const ps = [...palmErr].sort((a, b) => a - b);
      summ.palmNormal = { mean: r(palmErr.reduce((a, b) => a + b) / palmErr.length, 1), max: r(ps[ps.length - 1], 1) };
      rep.fidelity[`${tag}:${sc.name.replace(/\.\d+$/, '')}`] = summ;
    }
  };
  measure(ual1, c1, out1, 'UAL1');
  measure(ual2, c2, out2, 'UAL2');
  report.survivors[id] = rep;
  console.error('done', id);
}
fs.writeFileSync(path.join(OUT, 'retarget_audit.json'), JSON.stringify(report, null, 1));
fs.writeFileSync(path.join(OUT, 'stick_frames.json'), JSON.stringify(stickFrames));
console.log('ok');
