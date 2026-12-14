import * as THREE from 'three';

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _d = new THREE.Vector3();
const _e = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _pq = new THREE.Quaternion();
const _wq = new THREE.Quaternion();

/** Set a bone's world rotation, keeping its parent as is. The parent's matrixWorld must be current. */
export function setWorldQuat(bone: THREE.Object3D, q: THREE.Quaternion) {
  bone.parent!.getWorldQuaternion(_pq);
  bone.quaternion.copy(_pq.invert().multiply(q));
  bone.updateMatrixWorld(true);
}

/** Rotate a bone by a world-space delta (applied on the left of its world rotation). */
export function rotateWorld(bone: THREE.Object3D, delta: THREE.Quaternion) {
  bone.getWorldQuaternion(_wq);
  setWorldQuat(bone, _wq.premultiply(delta));
}

/**
 * Two-bone IK in world space: bends upper -> lower so that `end` lands on `target`,
 * with the middle joint pushed toward `pole`. Matrices of the chain's parents must be current.
 */
export function solveTwoBone(
  upper: THREE.Object3D, lower: THREE.Object3D, end: THREE.Object3D, target: THREE.Vector3, pole: THREE.Vector3,
  /** Elbow flexion range in degrees (0 = straight arm). The target distance is clamped so the elbow stays inside it. */
  flex: [number, number] = [0, 180],
) {
  upper.getWorldPosition(_a);
  lower.getWorldPosition(_b);
  end.getWorldPosition(_c);
  const l1 = _a.distanceTo(_b), l2 = _b.distanceTo(_c);
  const dir = _d.subVectors(target, _a);
  const span = (deg: number) => Math.sqrt(Math.max(0, l1 * l1 + l2 * l2 - 2 * l1 * l2 * Math.cos(Math.PI - THREE.MathUtils.degToRad(deg))));
  const want = dir.length();
  const d = THREE.MathUtils.clamp(want, Math.max(Math.abs(l1 - l2) + 1e-4, span(flex[1])), Math.min((l1 + l2) * 0.999, span(flex[0])));
  dir.normalize();
  const bend = _e.subVectors(pole, _a);
  bend.addScaledVector(dir, -bend.dot(dir));
  if (bend.lengthSq() < 1e-10) bend.set(0, -1, 0);
  bend.normalize();
  const cosA = THREE.MathUtils.clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
  const sinA = Math.sqrt(1 - cosA * cosA);
  // elbow position, reused in _e
  const elbow = bend.multiplyScalar(sinA * l1).addScaledVector(dir, cosA * l1).add(_a);
  _q.setFromUnitVectors(_b.sub(_a).normalize(), _c.copy(elbow).sub(_a).normalize());
  rotateWorld(upper, _q);
  // the goal is the target clamped to reach
  const goal = dir.multiplyScalar(d).add(_a);
  lower.getWorldPosition(_b);
  end.getWorldPosition(_c);
  _q.setFromUnitVectors(_c.sub(_b).normalize(), goal.sub(_b).normalize());
  rotateWorld(lower, _q);
  /** How far the target was beyond what the limits allow (0 when reached). */
  return Math.abs(want - d);
}

/** Rotation whose X axis is `fwd` and whose Y axis is `side` made perpendicular to it. */
export function basisFrom(fwd: THREE.Vector3, side: THREE.Vector3) {
  const x = fwd.clone().normalize();
  const y = side.clone().addScaledVector(x, -side.dot(x)).normalize();
  const z = new THREE.Vector3().crossVectors(x, y);
  return new THREE.Matrix4().makeBasis(x, y, z);
}

/** Remembers bone rest rotations so a procedural pose can start from scratch every frame. */
export class RestPose {
  private rest = new Map<THREE.Object3D, THREE.Quaternion>();
  constructor(root: THREE.Object3D) {
    root.traverse((o) => { if ((o as THREE.Bone).isBone) this.rest.set(o, o.quaternion.clone()); });
  }
  apply() { for (const [b, q] of this.rest) b.quaternion.copy(q); }
  get(b: THREE.Object3D) { return this.rest.get(b)!; }
}

/**
 * Bake clips from one humanoid skeleton onto another with different bone names, axes and rest pose.
 * Each mapped target bone gets the source bone's world-space rotation change from the source reference
 * pose (a T-pose frame), applied on top of the target's own T-pose. Hips translation is scaled by leg length.
 */
export function retargetClips(opts: {
  source: THREE.Object3D; sourceRefClip: THREE.AnimationClip; clips: THREE.AnimationClip[];
  target: THREE.Object3D; map: Record<string, string>; hips: [string, string]; fps?: number;
  /** Left and right upper arms [target, source] pairs, used to check both skeletons face the same way. */
  arms: [[string, string], [string, string]];
  /**
   * Twist references, per target bone: two joints (named the same on both skeletons) whose difference is a direction
   * across the bone, e.g. index knuckle -> pinky knuckle for a hand. Aligning a bone by its direction alone leaves its
   * roll free: a hand whose rest palm faces the thigh (A-pose) would keep that turn in every clip. With a reference the
   * bone is also turned about its axis until that cross direction matches the source's. The optional weight turns it
   * only part of the way (a forearm takes about half of the hand's pronation, as the radius does).
   */
  twist?: Record<string, [string, string, number?]>;
  /**
   * Aim points, per target bone: joints (named the same on both skeletons) whose mean position the bone is turned to
   * point at, in place of its first mapped child. Without it a bone with several children aims at whichever comes first
   * in the map: for a hand that can be the thumb, which turns every hand pose by ~30 degrees (see survivors.ts).
   */
  aim?: Record<string, string[]>;
}): THREE.AnimationClip[] {
  const { source, target, map } = opts;
  const fps = opts.fps ?? 30;
  const sBones = new Map<string, THREE.Object3D>(), tBones = new Map<string, THREE.Object3D>();
  source.traverse((o) => { if ((o as THREE.Bone).isBone) sBones.set(o.name, o); });
  target.traverse((o) => { if ((o as THREE.Bone).isBone) tBones.set(o.name, o); });
  const pairs = Object.entries(map)
    .map(([t, s]) => ({ t: tBones.get(t)!, s: sBones.get(s)! }))
    .filter((p) => p.t && p.s);
  // parents before children, so world rotations can be composed top-down
  const depth = (o: THREE.Object3D) => { let n = 0; while (o.parent) { n++; o = o.parent; } return n; };
  pairs.sort((x, y) => depth(x.t) - depth(y.t));

  const mixer = new THREE.AnimationMixer(source);
  const sample = (clip: THREE.AnimationClip, t: number) => {
    mixer.stopAllAction();
    const a = mixer.clipAction(clip);
    a.reset().play();
    mixer.setTime(t);
    source.updateMatrixWorld(true);
  };

  // reference: the source's T-pose frame. The target's bind pose may differ (arms down), so each target bone is first
  // turned so it points the same way as its source bone does in that frame; only then are source deltas applied.
  sample(opts.sourceRefClip, 0);
  target.updateMatrixWorld(true);
  {
    const side = (bones: Map<string, THREE.Object3D>, l: string, r: string) =>
      bones.get(l)!.getWorldPosition(new THREE.Vector3()).x - bones.get(r)!.getWorldPosition(new THREE.Vector3()).x;
    const [[tl, sl], [tr, sr]] = opts.arms;
    // facing opposite ways: turn the source around for the whole bake
    if (Math.sign(side(tBones, tl, tr)) !== Math.sign(side(sBones, sl, sr))) {
      source.rotation.y += Math.PI;
      source.updateMatrixWorld(true);
    }
  }
  const sRef = new Map<THREE.Object3D, THREE.Quaternion>();
  const tRef = new Map<THREE.Object3D, THREE.Quaternion>();
  const ws = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3());
  const mean = (list: THREE.Object3D[]) => list.reduce((acc, o) => acc.add(ws(o)), new THREE.Vector3()).divideScalar(list.length);
  /** The points a pair's bones point at, on the source and the target: its aim joints if given, else its first mapped child. */
  const aimOf = (p: { t: THREE.Object3D; s: THREE.Object3D }): [THREE.Vector3, THREE.Vector3] | null => {
    const names = opts.aim?.[p.t.name];
    if (names?.length) {
      const ss = names.map((n) => sBones.get(n)), ts = names.map((n) => tBones.get(n));
      if (ss.every(Boolean) && ts.every(Boolean)) return [mean(ss as THREE.Object3D[]), mean(ts as THREE.Object3D[])];
    }
    const child = pairs.find((c) => c.t.parent === p.t);
    return child ? [ws(child.s), ws(child.t)] : null;
  };
  for (const p of pairs) {
    sRef.set(p.s, p.s.getWorldQuaternion(new THREE.Quaternion()).invert());
    const tw = p.t.getWorldQuaternion(new THREE.Quaternion());
    const aim = aimOf(p);
    if (aim) {
      const sDir = aim[0].sub(ws(p.s)).normalize();
      const tDir = aim[1].sub(ws(p.t)).normalize();
      const align = new THREE.Quaternion().setFromUnitVectors(tDir, sDir);
      tw.premultiply(align);
      const ref = opts.twist?.[p.t.name];
      if (ref) {
        const [ja, jb, weight = 1] = ref;
        const ta = tBones.get(ja), tb = tBones.get(jb), sa = sBones.get(ja), sb = sBones.get(jb);
        if (ta && tb && sa && sb) {
          const tc = ws(tb).sub(ws(ta)).applyQuaternion(align);
          const sc = ws(sb).sub(ws(sa));
          const tl = tc.length(), sl = sc.length();
          tc.addScaledVector(sDir, -tc.dot(sDir));
          sc.addScaledVector(sDir, -sc.dot(sDir));
          // a reference nearly along the bone says nothing about its roll (e.g. the knuckle line for some thumbs)
          if (tc.length() < 0.35 * tl || sc.length() < 0.35 * sl) { tRef.set(p.t, tw); continue; }
          tc.normalize(); sc.normalize();
          const ang = Math.atan2(new THREE.Vector3().crossVectors(tc, sc).dot(sDir), tc.dot(sc));
          tw.premultiply(new THREE.Quaternion().setFromAxisAngle(sDir, ang * weight));
        }
      }
    }
    tRef.set(p.t, tw);
  }
  const tParentRest = new Map<THREE.Object3D, THREE.Quaternion>();
  for (const p of pairs) tParentRest.set(p.t, p.t.parent!.getWorldQuaternion(new THREE.Quaternion()));

  const sHips = sBones.get(opts.hips[1])!, tHips = tBones.get(opts.hips[0])!;
  const sHipRest = sHips.getWorldPosition(new THREE.Vector3());
  const tHipParentInv = tHips.parent!.matrixWorld.clone().invert();
  const tHipWorld = tHips.getWorldPosition(new THREE.Vector3());
  const hipScale = tHipWorld.y / Math.max(1e-4, sHipRest.y);

  const out: THREE.AnimationClip[] = [];
  const world = new Map<THREE.Object3D, THREE.Quaternion>();
  for (const clip of opts.clips) {
    const frames = Math.max(2, Math.round(clip.duration * fps) + 1);
    const times = new Float32Array(frames);
    const qv = new Map<THREE.Object3D, Float32Array>();
    for (const p of pairs) qv.set(p.t, new Float32Array(frames * 4));
    const hipPos = new Float32Array(frames * 3);
    for (let f = 0; f < frames; f++) {
      const t = Math.min(clip.duration, f / fps);
      times[f] = t;
      sample(clip, t);
      world.clear();
      for (const p of pairs) {
        // desired target world rotation
        const w = p.s.getWorldQuaternion(new THREE.Quaternion()).multiply(sRef.get(p.s)!).multiply(tRef.get(p.t)!);
        world.set(p.t, w);
        // parent world rotation: the mapped parent baked this frame, else its rest pose (unmapped parents stay put)
        const parentW = world.get(p.t.parent!) ?? tParentRest.get(p.t)!;
        const local = parentW.clone().invert().multiply(w);
        local.toArray(qv.get(p.t)!, f * 4);
      }
      // hips: world offset from rest, scaled, into the hips parent's space
      const sp = sHips.getWorldPosition(new THREE.Vector3()).sub(sHipRest).multiplyScalar(hipScale);
      const wp = tHipWorld.clone().add(sp).applyMatrix4(tHipParentInv);
      wp.toArray(hipPos, f * 3);
    }
    const tracks: THREE.KeyframeTrack[] = [];
    for (const p of pairs) tracks.push(new THREE.QuaternionKeyframeTrack(`${p.t.name}.quaternion`, times, qv.get(p.t)!));
    tracks.push(new THREE.VectorKeyframeTrack(`${tHips.name}.position`, times, hipPos));
    out.push(new THREE.AnimationClip(clip.name, clip.duration, tracks));
  }
  mixer.stopAllAction();
  mixer.uncacheRoot(source);
  source.rotation.y = 0;
  return out;
}
