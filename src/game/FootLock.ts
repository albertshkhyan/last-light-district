import * as THREE from 'three';
import { setWorldQuat, solveTwoBone } from './Rig';

interface Leg {
  thigh: THREE.Object3D; calf: THREE.Object3D; foot: THREE.Object3D; toe: THREE.Object3D;
  /** Standing heights of the ankle and the ball of the foot above the character's feet, at scale 1. */
  restAnkle: number; restToe: number;
  planted: 'ankle' | 'ball' | null; lock: THREE.Vector3; offset: THREE.Vector3;
  /** Animated (uncorrected) ankle and ball positions last update, for their ground speed. */
  prevA: THREE.Vector3; prevT: THREE.Vector3; hasPrev: boolean;
}

/**
 * Foot locking. A foot is planted when the animation puts the ball of the foot or the ankle on the ground; from then
 * until the animation lifts it, the point that is on the ground (the ankle at heel contact, the ball once the heel
 * rises) is held where it touched down: the leg is solved with two-bone IK and the foot keeps its animated rotation.
 * This removes the slide clips have around touchdown and any left by speed sync, a strafe angle or a procedural
 * change to the stride (a limp). When the foot lifts, the remaining offset fades out during the swing. A lock
 * stretched past `maxStretch` (a sudden stop or turn) is let go rather than over-reaching the leg.
 */
export class FootLock {
  readonly legs: Leg[];
  /** Locks let go because they stretched too far, and leg-updates spent planted / in total (QA counters). */
  releases = 0;
  plantedSteps = 0;
  steps = 0;
  maxStretch = 0.35;

  /** `feet`, `toes`: left and right ankle and ball bones. Call with the model in its bind pose, standing on `groundY`. */
  constructor(model: THREE.Object3D, feet: [string, string], toes: [string, string], groundY = 0, scale = 1) {
    model.updateMatrixWorld(true);
    const y = (o: THREE.Object3D) => (o.getWorldPosition(_a).y - groundY) / scale;
    this.legs = [0, 1].map((i) => {
      const foot = model.getObjectByName(feet[i])!, toe = model.getObjectByName(toes[i])!;
      const calf = foot.parent!, thigh = calf.parent!;
      return {
        thigh, calf, foot, toe, restAnkle: y(foot), restToe: y(toe), planted: null, lock: new THREE.Vector3(), offset: new THREE.Vector3(),
        prevA: new THREE.Vector3(), prevT: new THREE.Vector3(), hasPrev: false,
      };
    });
  }

  /** Drop every lock at once (teleport, respawn). */
  reset() { for (const l of this.legs) { l.planted = null; l.offset.set(0, 0, 0); l.hasPrev = false; } }

  /**
   * Run after the animation (and anything else that moves the hips) has posed the legs, with world matrices current.
   * `forward`: the direction the legs face (knees bend toward it). `scale`: the character's uniform scale.
   * `bodySpeed` (m/s): when given, a foot also has to be nearly still over the ground to count as planted. Shuffling
   * gaits (zombies) keep the swinging foot within a few centimetres of the ground, so height alone would lock it.
   * `lift` (m, left and right): a procedural step the caller drives (turning in place on a pose that does not step):
   * a foot with lift > 0 is in swing: it is let go, raised by that much and carried to its animated spot.
   * `drop` (m, world): the hips stand this much higher than the animation's feet need (below 0: lower; a raise of the
   * hips that lags its goal): both feet are moved down by it, so they land where they would without the lag, and are
   * tested for planting there.
   */
  update(dt: number, grounded: boolean, groundY: number, forward: THREE.Vector3, scale = 1, bodySpeed?: number, lift?: readonly [number, number], drop = 0) {
    for (let i = 0; i < 2; i++) {
      const leg = this.legs[i], up = lift ? lift[i] * scale : 0;
      const A = leg.foot.getWorldPosition(_a);
      const T = leg.toe.getWorldPosition(_t);
      // ground speed of the animated (uncorrected) points: a planted foot is still, a swinging one moves ~2x the body
      let still = true;
      if (bodySpeed !== undefined && leg.hasPrev && dt > 0) {
        const max = Math.max(0.3, 0.75 * bodySpeed);
        const vA = Math.hypot(A.x - leg.prevA.x, A.z - leg.prevA.z) / dt, vT = Math.hypot(T.x - leg.prevT.x, T.z - leg.prevT.z) / dt;
        still = Math.min(vA, vT) < max;
      }
      leg.prevA.copy(A); leg.prevT.copy(T); leg.hasPrev = true;
      const pivot = !grounded || !still || up > 0 ? null
        : T.y - drop - groundY < (leg.restToe + 0.02) * scale ? 'ball'
          : A.y - drop - groundY < (leg.restAnkle + 0.03) * scale ? 'ankle' : null;
      const P = pivot === 'ball' ? T : A;
      // (re)lock where the corrected point is now, so a heel-to-ball hand-over does not jump
      if (pivot && pivot !== leg.planted) leg.lock.copy(P).add(leg.offset);
      leg.planted = pivot;
      this.steps++;
      if (pivot) this.plantedSteps++;
      if (pivot) {
        leg.offset.subVectors(leg.lock, P).setY(0);
        const max = this.maxStretch * scale;
        if (leg.offset.lengthSq() > max * max) { leg.planted = null; leg.lock.copy(P); this.releases++; }
      }
      // a driven step moves the foot over the ground while it is up (the travel follows the lift), not as it leaves or lands
      if (!leg.planted) leg.offset.multiplyScalar(Math.exp(-(up > 0 ? 28 * (up / (STEP_LIFT * scale)) ** 2 : 14) * dt));
      if (leg.offset.lengthSq() < 1e-6 && up <= 0 && Math.abs(drop) < 1e-4) continue;
      // the ankle moves with the planted point (the foot's rotation is the animation's, so ankle and ball move together)
      const target = _g.copy(A).add(leg.offset);
      target.y += up - drop;
      leg.foot.getWorldQuaternion(_q);
      const pole = leg.calf.getWorldPosition(_p).addScaledVector(forward, 0.4 * scale);
      solveTwoBone(leg.thigh, leg.calf, leg.foot, target, pole);
      setWorldQuat(leg.foot, _q);
    }
  }
}

/** The lift that counts as a full step for the travel above (callers lift by about this much). */
const STEP_LIFT = 0.07;
const _a = new THREE.Vector3(), _t = new THREE.Vector3(), _g = new THREE.Vector3(), _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
