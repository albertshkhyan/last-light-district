// Development-only fitting tools for grip profiles (used by the Grip Editor and window.__qa).
// They pose the hand, raycast finger segments against the weapon's meshes and bake the result into the profile, so the
// game never raycasts at runtime.
import * as THREE from 'three';
import type { HandRig, Joint, PoseInput } from '../game/grip/HandRig';
import { FINGERS, type Finger, type FingerPose, type Hand } from '../game/grip/types';

/** Finger radius as a fraction of the hand's wrist-to-knuckle length. */
const RADIUS_K = 0.085;

const _ray = new THREE.Raycaster();
const _b = new THREE.Vector3(), _d = new THREE.Vector3(), _in = new THREE.Vector3();
const _q = new THREE.Quaternion();

export interface FitTarget {
  rig: HandRig;
  input: PoseInput;
  /** The weapon's meshes. */
  meshes: THREE.Mesh[];
}

/** A capsule obstacle: the other hand's finger and palm segments (the support hand wraps over the shooting hand). */
interface Capsule { a: THREE.Vector3; b: THREE.Vector3; r: number }
let obstacles: Capsule[] = [];

function otherHandCapsules(rig: HandRig, hand: Hand): Capsule[] {
  const other: Hand = hand === 'right' ? 'left' : 'right';
  if (!rig.enabled[other]) return [];
  const r = handRadius(rig, other);
  const out: Capsule[] = [];
  for (const f of FINGERS) for (const [a, b] of segments(rig, other, f)) out.push({ a, b, r });
  // palm: wrist to each knuckle, a little thicker
  const a = rig.arms[other];
  const w = a.wrist.getWorldPosition(new THREE.Vector3());
  for (const f of ['index', 'middle', 'pinky'] as const) out.push({ a: w, b: a.fingers[f][0].bone.getWorldPosition(new THREE.Vector3()), r: r * 1.6 });
  return out;
}

const _cp = new THREE.Vector3(), _cs = new THREE.Vector3();
/** First fraction (0..1) of the ray within a capsule (grown by `pad`), or -1. */
function capsuleHit(o: THREE.Vector3, d: THREE.Vector3, far: number, pad = 0) {
  const n = 10;
  for (let i = 1; i <= n; i++) {
    _cp.copy(o).addScaledVector(d, (far * i) / n);
    for (const c of obstacles) {
      const seg = _cs.subVectors(c.b, c.a);
      const t = THREE.MathUtils.clamp(_b.subVectors(_cp, c.a).dot(seg) / Math.max(1e-9, seg.lengthSq()), 0, 1);
      if (_cp.distanceTo(_b.copy(c.a).addScaledVector(seg, t)) < c.r + pad) return i / n;
    }
  }
  return -1;
}

export function weaponMeshes(weapon: THREE.Object3D) {
  const out: THREE.Mesh[] = [];
  weapon.traverse((o) => { if ((o as THREE.Mesh).isMesh && o.visible) out.push(o as THREE.Mesh); });
  return out;
}

/** Run fn with every mesh hit from both sides. */
function doubleSided<T>(meshes: THREE.Mesh[], fn: () => T): T {
  const saved = meshes.map((m) => {
    const mats = (Array.isArray(m.material) ? m.material : [m.material]) as THREE.Material[];
    const sides = mats.map((x) => x.side);
    for (const x of mats) x.side = THREE.DoubleSide;
    return () => mats.forEach((x, i) => { x.side = sides[i]; });
  });
  try { return fn(); } finally { saved.forEach((r) => r()); }
}

function tip(j: Joint) {
  const leaf = j.bone.children.find((c) => (c as THREE.Bone).isBone);
  if (leaf) return leaf.getWorldPosition(new THREE.Vector3());
  // no leaf bone: extend the last segment by 80% of its parent's length
  const p = j.bone.getWorldPosition(new THREE.Vector3());
  const parent = j.bone.parent!.getWorldPosition(new THREE.Vector3());
  return p.clone().add(p.clone().sub(parent).multiplyScalar(0.8));
}

/** The finger's segments in world space, knuckle first: [start, end, joint][]. */
function segments(rig: HandRig, hand: Hand, finger: Finger) {
  const js = rig.arms[hand].fingers[finger];
  return js.map((j, i) => [j.bone.getWorldPosition(new THREE.Vector3()), i + 1 < js.length ? js[i + 1].bone.getWorldPosition(new THREE.Vector3()) : tip(j), j] as const);
}

function handRadius(rig: HandRig, hand: Hand) {
  const a = rig.arms[hand];
  const s = a.wrist.getWorldScale(new THREE.Vector3()).x;
  return a.palmO.length() * 2 * s * RADIUS_K;
}

/**
 * Does a finger segment touch the weapon (or the other hand)? Either its centre line crosses a surface, or the gap
 * from its far end toward the palm side is under the finger's radius. Returns true on contact.
 */
function segmentHit(meshes: THREE.Mesh[], a: THREE.Vector3, b: THREE.Vector3, j: Joint, r: number) {
  _d.subVectors(b, a);
  const len = _d.length();
  _d.divideScalar(len);
  _ray.set(a, _d);
  _ray.far = len;
  if (_ray.intersectObjects(meshes, false).length) return true;
  if (obstacles.length && capsuleHit(a, _d, len, 0) >= 0) return true;
  if (r <= 0) return false;
  // palm side of this segment: the direction its flexion moves it
  j.bone.getWorldQuaternion(_q);
  _in.copy(j.flex).applyQuaternion(_q).cross(_d).normalize();
  _ray.set(b, _in);
  _ray.far = r;
  if (_ray.intersectObjects(meshes, false).length) return true;
  return obstacles.length > 0 && capsuleHit(b, _in, r, 0) >= 0;
}

/**
 * Curl a finger joint by joint until it touches the weapon: each joint flexes from its current angle up to `max`, and
 * stops one step before any segment beyond it would cut into the weapon.
 */
export function autoWrap(t: FitTarget, hand: Hand, finger: Finger, pose: FingerPose,
  opts: { max?: number[]; step?: number; from?: number[] } = {}) {
  const max = opts.max ?? [95, 105, 80], step = opts.step ?? 2;
  const r = handRadius(t.rig, hand);
  t.rig.pose(t.input);
  obstacles = otherHandCapsules(t.rig, hand);
  return doubleSided(t.meshes, () => {
    for (let i = 0; i < pose.length; i++) {
      const start = opts.from?.[i] ?? pose[i][0];
      // curl until the palm-side skin of any segment beyond this joint meets the weapon; a finger that starts out
      // touching is first curled clear of it
      let wasFree = false, chosen = start;
      for (let a = start; a <= max[i]; a += step) {
        pose[i][0] = a;
        t.rig.pose(t.input);
        const segs = segments(t.rig, hand, finger).slice(i);
        const hit = segs.some(([s, e, j]) => segmentHit(t.meshes, s, e, j, r));
        if (!hit) { wasFree = true; chosen = a; } else if (wasFree) break;
      }
      pose[i][0] = chosen;
    }
    t.rig.pose(t.input);
    obstacles = [];
    return pose;
  });
}

/** Finger segments that cut through the weapon (centre line crossing a surface), per hand and finger. */
export function penetration(t: FitTarget) {
  t.rig.pose(t.input);
  return doubleSided(t.meshes, () => {
    const out: string[] = [];
    for (const hand of ['right', 'left'] as const) {
      if (!t.rig.enabled[hand]) continue;
      for (const f of FINGERS) {
        segments(t.rig, hand, f).forEach(([s, e, j], i) => {
          if (segmentHit(t.meshes, s, e, j, 0) && segmentHit(t.meshes, e, s, j, 0)) out.push(`${hand} ${f} ${i + 1}`);
        });
      }
    }
    return out;
  });
}

/**
 * Aim the thumb: search its base joint (and the next joint's flexion) for the pose whose tip is nearest `target`
 * (weapon space) without cutting into the weapon.
 */
export function fitThumb(t: FitTarget, hand: Hand, pose: FingerPose, target: THREE.Vector3) {
  const goal = t.input.weapon.localToWorld(target.clone());
  const r = handRadius(t.rig, hand);
  let best = { cost: Infinity, p: pose.map((j) => [...j] as [number, number]) };
  t.rig.pose(t.input);
  obstacles = otherHandCapsules(t.rig, hand);
  doubleSided(t.meshes, () => {
    for (let opp = -70; opp <= 70; opp += 5) {
      for (let abd = -80; abd <= 60; abd += 5) {
        for (const mid of [-15, 0, 15, 30]) {
          pose[0] = [opp, abd]; pose[1] = [mid, 0]; pose[2] = [mid * 0.5, 0];
          t.rig.pose(t.input);
          const segs = segments(t.rig, hand, 'thumb');
          const end = segs[2][1];
          let cost = end.distanceTo(goal);
          // cutting into the gun is never acceptable; light contact on the skin line is fine
          if (segs.some(([s, e, j]) => segmentHit(t.meshes, s, e, j, 0))) cost += 1;
          else if (segs.some(([s, e, j]) => segmentHit(t.meshes, s, e, j, r * 0.6))) cost += 0.002;
          // prefer small angles (natural)
          cost += (Math.abs(opp) + Math.abs(abd) + Math.abs(mid)) * 1e-5;
          if (cost < best.cost) best = { cost, p: pose.map((j) => [...j] as [number, number]) };
        }
      }
    }
  });
  obstacles = [];
  for (let i = 0; i < pose.length; i++) pose[i] = best.p[i];
  t.rig.pose(t.input);
  return { pose, distance: best.cost };
}
