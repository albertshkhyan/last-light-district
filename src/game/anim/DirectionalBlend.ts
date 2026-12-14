/**
 * Eight-way locomotion blend: which loops play, and how much, for a direction of travel relative to the body's facing.
 *
 * Loops sit at their authored headings (forward 0, left +90, back-left +135, back 180, ...; + = the body's left). The
 * forward loop, and the back loop when there are no back diagonals, may also be turned at the hips up to 45° toward the
 * travel: that is exactly what the UAL2 diagonal clips are (the forward / back loop with the hips turned 45°, measured in
 * qa/ual2/AUDIT.md), so a body keeps its own forward style (a zombie's mocap walk) on the diagonals.
 *
 * Between two loops the weights are set in velocity, not angle: each loop plays at its own rate (its feet cross the
 * ground at its own speed, in its own direction), and the weights are those for which the blended foot velocity points
 * exactly along the travel. The body then moves at the length of that velocity (`speed`), so the planted feet stay put
 * through the whole circle even where a side-step is much slower than the forward walk.
 */
import * as THREE from 'three';
import { rotateWorld } from '../Rig';

export interface DirectionalSet {
  /** Forward loop (turnable at the hips). Required. */
  F: string;
  L?: string; R?: string;
  /** Back loop (turnable when BL / BR are missing). */
  B?: string;
  BL?: string; BR?: string;
}

/** Hips turn (rad) the forward / back loop may take toward the travel. */
export const MAX_LEG_YAW = Math.PI / 4;

export interface DirectionalResult {
  /** Hips turn (rad, + = left) to apply on top of the blended pose (the legs and pelvis turn, the torso turns back). */
  legYaw: number;
  /** The loop driving travel most, for labels. */
  main: string;
  /**
   * Ground speed of the blend along the travel (m/s, from `speedOf`; 1 per loop without it), with every loop playing at
   * its own rate. Less than the loops' speeds where it travels away from the requested direction.
   */
  speed: number;
}

const D45 = Math.PI / 4, D90 = Math.PI / 2, D135 = (3 * Math.PI) / 4;

/**
 * Weights (summing to 1) for travel at `theta` (rad, relative to the facing, + = left) into `out` (cleared first).
 * `speedOf`: a loop's ground speed on this body at its own rate (m/s). Without side loops the forward / back loops turn
 * as far as they can and the rest is left to the caller (the body turns).
 */
export function directionalWeights(theta: number, set: DirectionalSet, out: Map<string, number>,
  speedOf: (name: string) => number = () => 1): DirectionalResult {
  out.clear();
  const a = Math.atan2(Math.sin(theta), Math.cos(theta));
  const s = a >= 0 ? 1 : -1, abs = Math.abs(a);
  const side = s > 0 ? set.L : set.R;
  const backDiag = s > 0 ? set.BL : set.BR;
  let legYaw = 0, speed = 0;
  const one = (n: string, travel: number) => {
    out.set(n, 1);
    speed = speedOf(n) * Math.cos(abs - travel);
  };
  /** Two loops travelling at t1 <= abs <= t2 (unsigned, hips turn included): weights for an exact blended direction. */
  const pair = (n1: string, t1: number, n2: string, t2: number) => {
    const v1 = speedOf(n1), v2 = speedOf(n2);
    let w1 = v2 * Math.sin(t2 - abs), w2 = v1 * Math.sin(abs - t1);
    const sum = w1 + w2;
    if (sum < 1e-6) { w1 = 1; w2 = 0; } else { w1 /= sum; w2 /= sum; }
    if (w1 > 1e-4) out.set(n1, w1);
    if (w2 > 1e-4) out.set(n2, (out.get(n2) ?? 0) + w2);
    speed = w1 * v1 * Math.cos(abs - t1) + w2 * v2 * Math.cos(t2 - abs);
  };
  if (abs <= D45 || !side) {
    // forward sector (or no side loop): the forward loop turned toward the travel
    if (abs > D90 && set.B && !side) {
      legYaw = clampYaw(a - s * Math.PI);
      one(set.B, Math.PI + s * legYaw);
    } else {
      legYaw = clampYaw(a);
      one(set.F, s * legYaw);
    }
  } else if (abs <= D90) {
    // forward-diagonal to side: the hips turn fades from 45° to 0 across the sector, turning both loops with it
    const y = D90 - abs;
    legYaw = s * y;
    pair(set.F, y, side, D90 + y);
  } else if (backDiag && abs <= D135) {
    pair(side, D90, backDiag, D135);
  } else if (backDiag && set.B) {
    pair(backDiag, D135, set.B, Math.PI);
  } else if (set.B) {
    // no back diagonals: side -> back loop turned 45°, then the back loop turning straight
    if (abs <= D135) {
      const y = abs - D90; // hips turn toward the side (unsigned), growing across the sector
      legYaw = -s * y;
      pair(side, D90 - y, set.B, Math.PI - y);
    } else {
      legYaw = clampYaw(a - s * Math.PI);
      one(set.B, Math.PI + s * legYaw);
    }
  } else {
    one(side, D90);
  }
  let main = set.F, best = -1;
  for (const [n, w] of out) if (w > best) { best = w; main = n; }
  return { legYaw, main, speed: Math.max(0, speed) };
}

const clampYaw = (y: number) => Math.max(-MAX_LEG_YAW, Math.min(MAX_LEG_YAW, y));

const _q = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);

/**
 * Turn the legs by `yaw` (rad, + = left) under a torso that keeps facing forward: the pelvis turns (taking the legs),
 * and the three spine joints turn back by the same total, shared low to high so no joint twists much.
 */
export function applyLegYaw(pelvis: THREE.Object3D, spine: readonly THREE.Object3D[], yaw: number, share: readonly number[] = [0.45, 0.33, 0.22]) {
  if (Math.abs(yaw) < 1e-4) return;
  rotateWorld(pelvis, _q.setFromAxisAngle(_up, yaw));
  for (let i = 0; i < spine.length; i++) rotateWorld(spine[i], _q.setFromAxisAngle(_up, -yaw * share[i]));
}
