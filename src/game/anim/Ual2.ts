/**
 * Universal Animation Library 2 clips at runtime: one small shared file (models/anim/ual2_clips.glb, only the clips
 * gameplay plays; see scripts/anim/extract-ual2.mjs) retargeted onto each body's own skeleton at load time with the same
 * world-space retarget the survivors use (Rig.retargetClips). Every UAL-rigged body (zombies, survivors) has the same
 * 65 joints, so the map is the identity.
 *
 * Speeds come from the root-motion calibration (ual2Calibration.ts): the mannequin's no-slide foot speed scaled by the
 * body's hips height, which matches each body's own measurement within a few percent (qa/ual2/AUDIT.md) and, unlike
 * measuring on every body, is stable for shuffling loops whose swinging foot never leaves the ground.
 */
import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { retargetClips } from '../Rig';
import { UAL2_CAL, UAL2_HIP_HEIGHT, type Ual2Calibration } from './ual2Calibration';

export const UAL2_FILE = 'models/anim/ual2_clips.glb';
export { UAL2_CAL };
export type { Ual2Calibration };

/** Hips height of a body in its bind pose (m, world), the scale for its UAL2 speeds. */
export function hipHeight(scene: THREE.Object3D, hips = 'pelvis') {
  const copy = SkeletonUtils.clone(scene);
  copy.updateMatrixWorld(true);
  const h = copy.getObjectByName(hips);
  return h ? h.getWorldPosition(new THREE.Vector3()).y : UAL2_HIP_HEIGHT;
}

/** No-slide ground speed (m/s) of a UAL2 loop on a body of hips height `hips` at uniform scale `scale`. */
export function ual2Speed(name: string, hips: number, scale = 1) {
  const c = UAL2_CAL[name];
  return c?.footSpeed ? (c.footSpeed * hips) / UAL2_HIP_HEIGHT * scale : 0;
}

/**
 * Make a loop seamless: whatever differs between its last and first key is spread over the whole loop, so the last key
 * equals the first (as scripts/mocap/bake.mjs does for the mocap loops). Zombie_Run_L_Loop's head is 9.7° off at the seam.
 */
export function closeLoop(clip: THREE.AnimationClip) {
  const qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), fix = new THREE.Quaternion(), q = new THREE.Quaternion(), id = new THREE.Quaternion();
  for (const t of clip.tracks) {
    const n = t.times.length;
    if (n < 3) continue;
    const v = t.values, T = t.times[n - 1] - t.times[0];
    if (t instanceof THREE.QuaternionKeyframeTrack) {
      qa.fromArray(v, 0); qb.fromArray(v, (n - 1) * 4);
      if (qa.angleTo(qb) < 1e-4) continue;
      fix.copy(qa).multiply(qb.invert());
      for (let i = 0; i < n; i++) {
        const u = (t.times[i] - t.times[0]) / T;
        q.fromArray(v, i * 4).premultiply(id.identity().slerp(fix, u)).toArray(v, i * 4);
      }
    } else {
      const s = t.getValueSize();
      for (let k = 0; k < s; k++) {
        const d = v[k] - v[(n - 1) * s + k];
        if (Math.abs(d) < 1e-6) continue;
        for (let i = 0; i < n; i++) v[i * s + k] += d * ((t.times[i] - t.times[0]) / T);
      }
    }
  }
  return clip;
}

/**
 * Retarget UAL2 clips (by name) onto `scene`, a body in its bind pose (not modified: a copy is posed). Loops are closed
 * at the seam. `twist` and `aim`: the hand references the survivors need (see survivors.ts UAL_SKELETON); zombies use none.
 */
export function retargetUal2(
  src: GLTF, scene: THREE.Object3D, names: string[], twist?: Record<string, [string, string, number?]>, aim?: Record<string, string[]>,
) {
  const byName = new Map(src.animations.map((c) => [c.name, c]));
  const ref = byName.get('A_TPose');
  const clips = names.map((n) => byName.get(n)).filter((c): c is THREE.AnimationClip => !!c);
  if (!ref || !clips.length) return new Map<string, THREE.AnimationClip>();
  const map: Record<string, string> = {};
  src.scene.traverse((o) => { if ((o as THREE.Bone).isBone) map[o.name] = o.name; });
  const baked = retargetClips({
    source: src.scene, sourceRefClip: ref, clips, target: SkeletonUtils.clone(scene), map, hips: ['pelvis', 'pelvis'],
    arms: [['upperarm_l', 'upperarm_l'], ['upperarm_r', 'upperarm_r']], twist, aim,
  });
  const out = new Map<string, THREE.AnimationClip>();
  for (let i = 0; i < baked.length; i++) {
    const name = clips[i].name;
    baked[i].name = name;
    out.set(name, UAL2_CAL[name]?.loop ?? /_Loop$/.test(name) ? closeLoop(baked[i]) : baked[i]);
  }
  return out;
}

/** Root displacement of a travelling one-shot at normalised time u (model space: x = the body's left, z = forward), m. */
export function rootCurve(name: string, u: number, out = new THREE.Vector2()) {
  const c = UAL2_CAL[name]?.curve;
  if (!c) return out.set(0, 0);
  const x = THREE.MathUtils.clamp(u, 0, 1) * (c.length - 1), i = Math.min(c.length - 2, Math.floor(x)), k = x - i;
  return out.set(c[i][0] + (c[i + 1][0] - c[i][0]) * k, c[i][1] + (c[i + 1][1] - c[i][1]) * k);
}
