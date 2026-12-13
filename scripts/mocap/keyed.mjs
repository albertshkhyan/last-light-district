// Hand-keyed zombie clips (lunge-grab-bite, alert scream), authored as pose keys in the character's own space and
// baked onto each zombie's UAL skeleton on top of its motion-capture Idle (so the breathing carries on underneath).
//
// A key sets any of these channels at time t (s); a channel left out of a key is interpolated through it:
//   hip   [x, y, z]  pelvis offset (m; x = character's left, y = up, z = forward)
//   hipR  [pitch, yaw, roll] (deg; + pitch = forward, + yaw = toward the left, + roll = toward the right)
//   spine, neck, head  [pitch, yaw, roll] (deg; the spine total is shared over spine_01..03)
//   shrug deg (both clavicles up)
//   armL, armR [x, y, z] hand target from that shoulder (m), with armW 0..1 (0 = the Idle's own arm)
//   footL, footR [x, y, z] offset of the foot from where it stands in the Idle (m); the legs are solved with IK
//   wrist deg (hands bent back, claws up) and tremor 0..1 (fast shake of head and hands)
// Distances are for a 0.95 m hip height and scale with each model. Curves are Catmull-Rom through the keys
// (velocity carries through), `hold: true` stops a key dead. The neck, head and hands trail the body by a few frames
// (follow-through), so nothing arrives at once.
import * as THREE from 'three';
import { rotateWorld, setWorldQuat, solveTwoBone } from '../../src/game/Rig.ts';

const D = THREE.MathUtils.degToRad;

/** Lunge, grab, pull in and bite, then let go. Damage lands at `hit` (s). */
const LUNGE = {
  name: 'Attack_Lunge', duration: 1.4, hit: 0.56,
  keys: [
    { t: 0, hip: [0, 0, 0], hipR: [0, 0, 0], spine: [0, 0, 0], neck: [0, 0, 0], head: [0, 0, 0], armW: 0, wrist: 0, footR: [0, 0, 0], footL: [0, 0, 0], shrug: 0, tremor: 0 },
    // anticipation: sink back, chest up and turned, hands rise, chin up on the target
    { t: 0.34, hold: true, hip: [0.01, -0.1, -0.06], hipR: [2, 8, 0], spine: [-2, 9, -2], neck: [-10, -4, 0], head: [-12, -3, 0], shrug: 12,
      armL: [0.3, 0.06, 0.26], armR: [-0.32, 0.1, 0.18], armW: 1, wrist: 25 },
    // the lunge: drive off the back leg, step through with the right foot, both hands out for the grab
    { t: 0.52, hip: [-0.02, -0.13, 0.34], hipR: [12, -8, 0], spine: [40, -10, 2], neck: [-36, 4, 0], head: [-20, 0, 0], shrug: 4,
      armL: [0.18, 0.08, 0.66], armR: [-0.16, 0.1, 0.66], wrist: 35, footR: [-0.03, 0, 0.5] },
    // clutch and pull in: hands come back toward the chest, the head drives forward for the bite
    { t: 0.66, hip: [-0.02, -0.14, 0.3], spine: [42, -4, 0], neck: [-30, 0, 0], head: [6, 0, 0], shrug: 14,
      armL: [0.1, 0.02, 0.58], armR: [-0.08, 0.04, 0.58], wrist: 15, tremor: 0.4 },
    // worry it: the head shakes side to side while the hands hold on
    { t: 0.8, head: [10, 20, -14], spine: [40, -14, 4], armL: [0.06, 0.0, 0.52], armR: [-0.12, 0.06, 0.56], tremor: 1 },
    { t: 0.92, head: [8, -18, 12], spine: [41, 8, -3], armL: [0.12, 0.06, 0.56], armR: [-0.06, 0.0, 0.52] },
    // let go and come back up, the stepping foot returns
    { t: 1.08, hip: [-0.01, -0.06, 0.1], spine: [14, 0, 0], neck: [-12, 0, 0], head: [-4, 0, 0], armL: [0.22, -0.32, 0.22], armR: [-0.22, -0.3, 0.24],
      armW: 0.55, wrist: 5, footR: [-0.01, 0, 0.16], tremor: 0, shrug: 3 },
    { t: 1.4, hip: [0, 0, 0], hipR: [0, 0, 0], spine: [0, 0, 0], neck: [0, 0, 0], head: [0, 0, 0], armW: 0, wrist: 0, footR: [0, 0, 0], footL: [0, 0, 0], shrug: 0 },
  ],
  // the stepping foot lifts on its way forward and back
  lift: { footR: [[0.32, 0.52, 0.13], [0.98, 1.26, 0.07]] },
};

/** Alert: flinch in, throw the head back and scream with the arms out, then drop forward into the charge. */
const SCREAM = {
  name: 'Alert_Scream', duration: 1.75, hit: null,
  keys: [
    { t: 0, hip: [0, 0, 0], hipR: [0, 0, 0], spine: [0, 0, 0], neck: [0, 0, 0], head: [0, 0, 0], armW: 0, wrist: 0, shrug: 0, tremor: 0, footL: [0, 0, 0], footR: [0, 0, 0] },
    // the snap: it sees you, recoils and draws in
    { t: 0.22, hip: [0, -0.05, -0.03], spine: [14, 0, 0], neck: [-14, 0, 0], head: [6, 0, 0], shrug: 14, armL: [0.16, -0.18, 0.2], armR: [-0.16, -0.18, 0.2], armW: 0.8, wrist: 0 },
    // the scream: chest open, head thrown back, arms flung out and clawing, knees bent
    { t: 0.5, hip: [0, -0.1, -0.02], hipR: [-6, 0, 0], spine: [-18, 0, 0], neck: [-12, 0, 0], head: [-26, 0, 0], shrug: 18,
      armL: [0.5, 0.02, 0.12], armR: [-0.5, 0.04, 0.1], armW: 1, wrist: 40, tremor: 0.6, footL: [0.04, 0, 0], footR: [-0.04, 0, 0] },
    { t: 0.85, head: [-30, 8, -6], spine: [-20, 4, 0], armL: [0.52, 0.08, 0.16], armR: [-0.48, 0.0, 0.12], tremor: 1 },
    { t: 1.15, head: [-24, -8, 6], spine: [-16, -4, 0], armL: [0.48, 0.0, 0.1], armR: [-0.52, 0.08, 0.16], tremor: 0.8 },
    // and it comes for you: drop forward, head low and fixed on the target, hands out in front
    { t: 1.45, hip: [0, -0.07, 0.08], hipR: [8, 0, 0], spine: [26, 0, 0], neck: [-22, 0, 0], head: [-8, 0, 0], shrug: 6,
      armL: [0.2, -0.12, 0.45], armR: [-0.2, -0.1, 0.45], armW: 0.9, wrist: 20, tremor: 0, footL: [0, 0, 0], footR: [0, 0, 0] },
    { t: 1.75, hip: [0, -0.04, 0.06], hipR: [6, 0, 0], spine: [20, 0, 0], neck: [-16, 0, 0], head: [-6, 0, 0], shrug: 4,
      armL: [0.2, -0.1, 0.42], armR: [-0.2, -0.1, 0.42], armW: 0.8, wrist: 15 },
  ],
  lift: {},
};

/** Mirror a spec left to right (a lunge led by the other side). */
function mirror(spec, name) {
  const flipRot = (v) => [v[0], -v[1], -v[2]];
  const flipPos = (v) => [-v[0], v[1], v[2]];
  const keys = spec.keys.map((k) => {
    const o = { ...k };
    for (const c of ['hipR', 'spine', 'neck', 'head']) if (k[c]) o[c] = flipRot(k[c]);
    if (k.hip) o.hip = flipPos(k.hip);
    delete o.armL; delete o.armR; delete o.footL; delete o.footR;
    if (k.armR) o.armL = flipPos(k.armR);
    if (k.armL) o.armR = flipPos(k.armL);
    if (k.footR) o.footL = flipPos(k.footR);
    if (k.footL) o.footR = flipPos(k.footL);
    return o;
  });
  const lift = {};
  if (spec.lift.footR) lift.footL = spec.lift.footR;
  if (spec.lift.footL) lift.footR = spec.lift.footL;
  return { ...spec, name, keys, lift };
}

export const KEYED = [LUNGE, mirror(LUNGE, 'Attack_Lunge_M'), SCREAM];

/** Follow-through: these channels are read this much later (s). */
const DELAY = { neck: 0.035, head: 0.06, armL: 0.045, armR: 0.055, wrist: 0.07, shrug: 0.02 };

/** A channel sampled from its keys: Catmull-Rom with non-uniform times, zero velocity at holds and at the ends. */
function channel(keys, name, duration) {
  const pts = keys.filter((k) => k[name] !== undefined).map((k) => ({ t: k.t, v: [].concat(k[name]), hold: !!k.hold }));
  if (!pts.length) return null;
  const n = pts[0].v.length;
  const tan = pts.map((p, i) => {
    if (p.hold || i === 0 || i === pts.length - 1) return new Array(n).fill(0);
    const a = pts[i - 1], b = pts[i + 1];
    return p.v.map((_, j) => (b.v[j] - a.v[j]) / (b.t - a.t));
  });
  return (t) => {
    t = Math.min(Math.max(t, 0), duration);
    if (t <= pts[0].t) return pts[0].v;
    if (t >= pts[pts.length - 1].t) return pts[pts.length - 1].v;
    let i = 0;
    while (pts[i + 1].t < t) i++;
    const a = pts[i], b = pts[i + 1], h = b.t - a.t, u = (t - a.t) / h;
    const h00 = 2 * u ** 3 - 3 * u ** 2 + 1, h10 = u ** 3 - 2 * u ** 2 + u, h01 = -2 * u ** 3 + 3 * u ** 2, h11 = u ** 3 - u ** 2;
    return a.v.map((_, j) => h00 * a.v[j] + h10 * h * tan[i][j] + h01 * b.v[j] + h11 * h * tan[i + 1][j]);
  };
}

const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _v = new THREE.Vector3(), _w = new THREE.Vector3(), _p = new THREE.Vector3();
const U = new THREE.Vector3(0, 1, 0), F = new THREE.Vector3(0, 0, 1), L = new THREE.Vector3(1, 0, 0);

/** World rotation from [pitch, yaw, roll] in degrees about the character's axes (yaw, then pitch, then roll). */
function eul(v, scale = 1) {
  return _q.setFromAxisAngle(U, D(v[1] * scale))
    .multiply(_q2.setFromAxisAngle(L, D(v[0] * scale)))
    .multiply(new THREE.Quaternion().setFromAxisAngle(F, D(v[2] * scale)));
}

/**
 * Bake one keyed spec onto `target` (a three.js tree of the zombie's nodes, character facing +Z) over `base` (the
 * zombie's Idle clip). Returns an AnimationClip with every joint's rotation and the pelvis position at `fps`.
 */
export function authorClip(target, base, spec, joints, fps = 30) {
  const b = (n) => { const o = target.getObjectByName(n); if (!o) throw new Error(`bone ${n} missing`); return o; };
  const B = {
    pelvis: b('pelvis'), sp: [b('spine_01'), b('spine_02'), b('spine_03')], neck: b('neck_01'), head: b('Head'),
    clav: [b('clavicle_l'), b('clavicle_r')], up: [b('upperarm_l'), b('upperarm_r')], lo: [b('lowerarm_l'), b('lowerarm_r')],
    hand: [b('hand_l'), b('hand_r')], mid: [b('middle_01_l'), b('middle_01_r')],
    thigh: [b('thigh_l'), b('thigh_r')], calf: [b('calf_l'), b('calf_r')], foot: [b('foot_l'), b('foot_r')],
  };
  const mixer = new THREE.AnimationMixer(target);
  mixer.clipAction(base).play();
  const pose = (t) => { mixer.setTime(t % base.duration); target.updateMatrixWorld(true); };
  // scale and where the feet stand, from the Idle's first frame
  pose(0);
  const s = B.pelvis.getWorldPosition(_p).y / 0.95;
  const foot0 = B.foot.map((f) => f.getWorldPosition(new THREE.Vector3()));
  const footQ0 = B.foot.map((f) => f.getWorldQuaternion(new THREE.Quaternion()));
  // arm targets are written for a 0.6 m arm (shoulder to wrist); these rigs' arm bones run shorter than the mesh
  // looks, so the targets scale with each side's own bone length (in metres they would always be out of reach)
  const armS = [0, 1].map((i) => (B.up[i].getWorldPosition(_p).distanceTo(B.lo[i].getWorldPosition(_v))
    + B.lo[i].getWorldPosition(_p).distanceTo(B.hand[i].getWorldPosition(_v))) / 0.6);
  const ch = {};
  for (const name of ['hip', 'hipR', 'spine', 'neck', 'head', 'shrug', 'armL', 'armR', 'armW', 'footL', 'footR', 'wrist', 'tremor'])
    ch[name] = channel(spec.keys, name, spec.duration);
  const at = (name, t, fb) => (ch[name] ? ch[name](t - (DELAY[name] ?? 0)) : fb);

  const N = Math.round(spec.duration * fps) + 1;
  const times = new Float32Array(N);
  const rot = new Map(joints.map((j) => [j, new Float32Array(N * 4)]));
  const hipPos = new Float32Array(N * 3);
  for (let f = 0; f < N; f++) {
    const t = f / fps;
    times[f] = t;
    pose(t);
    const tremor = at('tremor', t, [0])[0];
    const shake = (k) => tremor * (Math.sin(t * 47 + k) * 0.6 + Math.sin(t * 29 + 2 * k) * 0.4);
    // hips
    const hip = at('hip', t, [0, 0, 0]);
    const pw = B.pelvis.getWorldPosition(_p).add(_v.set(hip[0], hip[1], hip[2]).multiplyScalar(s));
    B.pelvis.position.copy(B.pelvis.parent.worldToLocal(pw.clone()));
    B.pelvis.updateMatrixWorld(true);
    rotateWorld(B.pelvis, eul(at('hipR', t, [0, 0, 0])));
    // spine, neck, head
    const sp = at('spine', t, [0, 0, 0]);
    [0.3, 0.35, 0.35].forEach((w, j) => rotateWorld(B.sp[j], eul(sp, w)));
    rotateWorld(B.neck, eul(at('neck', t, [0, 0, 0])));
    const hd = at('head', t, [0, 0, 0]);
    rotateWorld(B.head, eul([hd[0] + 4 * shake(1), hd[1] + 5 * shake(2), hd[2] + 3 * shake(3)]));
    // shoulders up
    const shrug = at('shrug', t, [0])[0];
    rotateWorld(B.clav[0], _q.setFromAxisAngle(F, D(shrug)));
    rotateWorld(B.clav[1], _q.setFromAxisAngle(F, D(-shrug)));
    // arms: reach for the keyed hand target from the shoulder, elbows out, down and back
    const armW = Math.min(1, Math.max(0, at('armW', t, [0])[0]));
    for (const [i, side] of [[0, 1], [1, -1]]) {
      if (armW < 1e-3) break;
      const off = at(i === 0 ? 'armL' : 'armR', t, null);
      if (!off) continue;
      const sh = B.up[i].getWorldPosition(new THREE.Vector3());
      const goal = sh.clone().add(_v.set(off[0], off[1], off[2]).multiplyScalar(armS[i])).add(_w.set(shake(4 + i), shake(6 + i), shake(8 + i)).multiplyScalar(0.012 * s));
      const cur = B.hand[i].getWorldPosition(new THREE.Vector3());
      cur.lerp(goal, armW);
      const pole = sh.clone().add(_v.set(side * 0.45, -0.55, -0.35).multiplyScalar(armS[i]));
      solveTwoBone(B.up[i], B.lo[i], B.hand[i], cur, pole, [8, 150]);
      // claws: the wrist bends back so the fingers point up toward the target
      const wrist = at('wrist', t, [0])[0] * armW;
      if (Math.abs(wrist) > 0.1) {
        const fore = B.hand[i].getWorldPosition(new THREE.Vector3()).sub(B.lo[i].getWorldPosition(_p)).normalize();
        const axis = _w.crossVectors(fore, U);
        if (axis.lengthSq() > 1e-6) rotateWorld(B.hand[i], _q.setFromAxisAngle(axis.normalize(), D(wrist)));
      }
    }
    // legs: feet where the keys put them (lifted while stepping), knees forward; feet stay flat
    for (const [i, name] of [[0, 'footL'], [1, 'footR']]) {
      const off = at(name, t, [0, 0, 0]);
      let lift = 0;
      for (const [a, z, h] of spec.lift[name] ?? []) if (t > a && t < z) lift += h * Math.sin(Math.PI * (t - a) / (z - a));
      const goal = foot0[i].clone().add(_v.set(off[0], off[1] + lift, off[2]).multiplyScalar(s));
      const th = B.thigh[i].getWorldPosition(new THREE.Vector3());
      const pole = th.clone().add(_v.set(i === 0 ? 0.1 : -0.1, -0.3, 1).multiplyScalar(s));
      solveTwoBone(B.thigh[i], B.calf[i], B.foot[i], goal, pole, [2, 150]);
      setWorldQuat(B.foot[i], footQ0[i].clone().premultiply(_q.setFromAxisAngle(L, -D(lift / 0.12 * 12))));
    }
    for (const j of joints) {
      const o = target.getObjectByName(j);
      if (o) o.quaternion.toArray(rot.get(j), f * 4);
    }
    B.pelvis.position.toArray(hipPos, f * 3);
  }
  const tracks = [new THREE.VectorKeyframeTrack('pelvis.position', times, hipPos)];
  for (const j of joints) if (target.getObjectByName(j)) tracks.push(new THREE.QuaternionKeyframeTrack(`${j}.quaternion`, times, rot.get(j)));
  mixer.stopAllAction();
  return new THREE.AnimationClip(spec.name, spec.duration, tracks);
}
