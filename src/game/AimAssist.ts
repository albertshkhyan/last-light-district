import * as THREE from 'three';
import type { Level } from './Level';
import type { Player } from './Player';
import type { Zombie } from './Zombies';

/** Balanced aim assist tuning. */
const AA = {
  range: 40,
  /** Half-width (m) of the "sticky" bubble around a target's body line; turned into an angle by distance. */
  bubble: 0.55,
  minAngle: THREE.MathUtils.degToRad(1.5),
  maxAngle: THREE.MathUtils.degToRad(8),
  /** Look speed is cut by up to this much at the centre of the bubble (hip fire / aiming). */
  slow: 0.35,
  slowAds: 0.45,
  /** Correction: share of the player's own look movement (or walking) that is bent toward the target. */
  pull: 0.22,
  pullAds: 0.32,
  /** Small correction while strafing with no look input (rad/s), so tracking a target while moving feels right. */
  strafePull: 0.05,
};

const _o = new THREE.Vector3(), _f = new THREE.Vector3(), _p = new THREE.Vector3(), _d = new THREE.Vector3();
const _lo = new THREE.Vector3(), _hi = new THREE.Vector3(), _onRay = new THREE.Vector3();
const _q = new THREE.Quaternion(), _qi = new THREE.Quaternion();
const _ray = new THREE.Ray();

/**
 * Optional aim assist for trackpad play: slows the camera while the crosshair is over an infected
 * ("friction") and bends a share of the player's own movement toward the nearest point of its body,
 * from hips to head, so aiming for the head is never dragged down to the chest ("correction").
 * It never moves the camera on its own when the player is still, ignores targets behind walls,
 * and never locks on.
 */
export class AimAssist {
  enabled = false;
  /** The current target, if any (for tests and debugging). */
  target: Zombie | null = null;

  apply(dt: number, look: { yaw: number; pitch: number; raw: number }, player: Player, zombies: readonly Zombie[], level: Level) {
    this.target = null;
    if (!this.enabled || !player.alive) return;
    const cam = player.camera;
    cam.updateMatrixWorld();
    cam.getWorldPosition(_o);
    cam.getWorldQuaternion(_q);
    _f.set(0, 0, -1).applyQuaternion(_q);
    _ray.set(_o, _f);

    // candidates: angular error to the nearest point of the body line, relative to a bubble that shrinks with distance
    const cands: { z: Zombie; r: number; d: number; p: THREE.Vector3 }[] = [];
    for (const z of zombies) {
      if (!z.aimSegment(_lo, _hi)) continue;
      _ray.distanceSqToSegment(_lo, _hi, _onRay, _p);
      _d.copy(_p).sub(_o);
      const dist = _d.length();
      if (dist > AA.range || dist < 0.5 || _d.dot(_f) <= 0) continue;
      const err = _f.angleTo(_d);
      const bubble = THREE.MathUtils.clamp(Math.atan(AA.bubble / dist), AA.minAngle, AA.maxAngle) * (player.aiming ? 0.85 : 1);
      const r = err / bubble;
      if (r < 1) cands.push({ z, r, d: dist, p: _p.clone() });
    }
    cands.sort((a, b) => a.r - b.r);
    // line of sight for the closest few only
    let best: (typeof cands)[number] | null = null;
    for (const c of cands.slice(0, 3)) {
      const dir = _d.copy(c.p).sub(_o).normalize();
      const wall = level.raycast(new THREE.Ray(_o.clone(), dir.clone()), c.d);
      if (wall && wall.dist < c.d - 0.3) continue;
      best = c;
      break;
    }
    if (!best) return;
    this.target = best.z;

    // friction: strongest at the centre of the bubble
    const slow = (player.aiming ? AA.slowAds : AA.slow) * (1 - best.r);
    look.yaw *= 1 - slow;
    look.pitch *= 1 - slow;

    // correction: only while the player is turning or moving
    const drive = look.raw + (player.moving ? AA.strafePull * dt : 0);
    if (drive <= 0) return;
    const local = _p.copy(best.p).sub(_o).applyQuaternion(_qi.copy(_q).invert());
    const yawErr = Math.atan2(local.x, -local.z); // + = target to the right
    const pitchErr = Math.atan2(local.y, Math.hypot(local.x, local.z)); // + = target above
    const errLen = Math.hypot(yawErr, pitchErr);
    if (errLen < 1e-4) return;
    const pull = Math.min(errLen, (player.aiming ? AA.pullAds : AA.pull) * drive);
    look.yaw -= (yawErr / errLen) * pull;
    look.pitch += (pitchErr / errLen) * pull;
  }
}
