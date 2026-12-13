import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

/** What a locomotion loop does on one skeleton, measured from its feet. */
export interface Gait {
  /** Ground speed (m/s) the loop carries the body at when played at timeScale 1. */
  speed: number;
  /** Distance covered by one loop (m): speed x duration. */
  cycle: number;
  /** Normalised time at which the left foot touches down: phase 0 of the shared stride. */
  phase: number;
  /** Forward speed (m/s) of the hips themselves (root motion baked into the loop; 0 for in-place loops). */
  drift: number;
  /** Lowest point either foot reaches above the model origin during the loop (m), as a ground-contact check. */
  footMin: number;
  /** How far (m) the hips must rise so the loop's lowest ankle and toe sit at their standing heights (see sampleGait). */
  lift: number;
  /** Spread of the planted foot's speed over its contact frames, as a fraction of `speed` (lower is a cleaner plant). */
  slip: number;
}

const _p = new THREE.Vector3();

/** Ankle and hips positions over one loop (N + 1 frames, the last equal to the first for a clean loop). */
export function sampleGait(scene: THREE.Object3D, clip: THREE.AnimationClip, feet: [string, string], hips: string, N = 96,
  toes?: [string, string]) {
  const copy = SkeletonUtils.clone(scene);
  const fl = copy.getObjectByName(feet[0]), fr = copy.getObjectByName(feet[1]), hp = copy.getObjectByName(hips);
  if (!fl || !fr || !hp) return null;
  const tl = toes && copy.getObjectByName(toes[0]), tr = toes && copy.getObjectByName(toes[1]);
  copy.updateMatrixWorld(true);
  const rest = {
    ankle: Math.min(fl.getWorldPosition(_p).y, fr.getWorldPosition(_p).y),
    toe: tl && tr ? Math.min(tl.getWorldPosition(_p).y, tr.getWorldPosition(_p).y) : NaN,
  };
  let toeMin = Infinity;
  const mixer = new THREE.AnimationMixer(copy);
  const action = mixer.clipAction(clip).play();
  const dt = clip.duration / N;
  const L: THREE.Vector3[] = [], R: THREE.Vector3[] = [], H: THREE.Vector3[] = [];
  const TL: THREE.Vector3[] = [], TR: THREE.Vector3[] = [];
  for (let i = 0; i <= N; i++) {
    action.time = i * dt;
    mixer.update(0);
    copy.updateMatrixWorld(true);
    L.push(fl.getWorldPosition(new THREE.Vector3()));
    R.push(fr.getWorldPosition(new THREE.Vector3()));
    H.push(hp.getWorldPosition(new THREE.Vector3()));
    if (tl && tr) {
      TL.push(tl.getWorldPosition(new THREE.Vector3()));
      TR.push(tr.getWorldPosition(new THREE.Vector3()));
      toeMin = Math.min(toeMin, TL[i].y, TR[i].y);
    }
  }
  mixer.stopAllAction();
  mixer.uncacheRoot(copy);
  let ankleMin = Infinity;
  for (let i = 0; i <= N; i++) ankleMin = Math.min(ankleMin, L[i].y, R[i].y);
  // Ground contact: in the bind pose the model stands on y = 0. Retargeting scales the hips height by one ratio, but
  // these legs are proportioned differently, so a bent-knee loop can sink the feet into the ground (or float them).
  // lift = how far the hips must rise for the lowest ankle and toe of the loop to sit at their standing heights.
  const lift = Math.max(rest.ankle - ankleMin, Number.isFinite(rest.toe) ? rest.toe - toeMin : -Infinity);
  return { L, R, H, TL, TR, N, dt, lift, rest, ankleMin, toeMin };
}

/**
 * Samples a locomotion loop on a copy of the model and measures it from the feet's ground contacts.
 * `forward` is the model's own forward axis (the survivors face +Z before their yaw is applied).
 */
export function measureGait(scene: THREE.Object3D, clip: THREE.AnimationClip, feet: [string, string], hips: string,
  toes?: [string, string], forward = new THREE.Vector3(0, 0, 1)): Gait | null {
  const smp = sampleGait(scene, clip, feet, hips, 96, toes);
  if (!smp) return null;
  const { L, R, H, N, dt } = smp, dur = clip.duration;
  const f = (v: THREE.Vector3) => v.dot(forward);
  let footMin = Infinity;
  for (let i = 0; i <= N; i++) footMin = Math.min(footMin, L[i].y, R[i].y);
  // Each foot's contact: its longest (cyclic) run of frames where the ankle is within 3 cm of its lowest, or the ball
  // of the foot within 2 cm of its lowest (running is on the forefoot: the heel and ankle rise while the ball stays
  // planted). The planted point (the ball when it is down, else the ankle) travels backward relative to the hips at the
  // ground speed. Clips ease the foot in for a frame or two at touchdown, so the speed is taken from the faster half of
  // the per-frame speeds over both feet's contacts, not the end-to-end average.
  const { TL, TR } = smp;
  const contact = (F: THREE.Vector3[], T: THREE.Vector3[]) => {
    const hasT = T.length === F.length;
    let m = Infinity, mt = Infinity;
    for (let i = 0; i < N; i++) { m = Math.min(m, F[i].y); if (hasT) mt = Math.min(mt, T[i].y); }
    const w = (i: number) => ((i % N) + N) % N;
    const ballDown = (i: number) => hasT && T[w(i)].y < mt + 0.02;
    const on = (i: number) => F[w(i)].y < m + 0.03 || ballDown(i);
    let best = { start: 0, len: 0 };
    for (let i = 0; i < N; i++) {
      if (!on(i) || on(i - 1)) continue;
      let len = 0;
      while (len < N && on(i + len)) len++;
      if (len > best.len) best = { start: i, len };
    }
    if (best.len === 0 && on(0)) best = { start: 0, len: N }; // never lifts (idle-like)
    const rel = (P: THREE.Vector3[], i: number) => f(P[w(i)]) - f(H[w(i)]);
    const vel: number[] = [];
    for (let j = 0; j + 1 < best.len; j++) {
      const k = best.start + j;
      const P = ballDown(k) ? T : F;
      vel.push(-(rel(P, k + 1) - rel(P, k)) / dt);
    }
    return { ...best, vel };
  };
  const cl = contact(L, TL), cr = contact(R, TR);
  if (cl.len < 3 || cr.len < 3) return null;
  // the faster half: the sweep the eye reads as the foot on the ground (eased touchdown frames slide at any speed)
  const vel = [...cl.vel, ...cr.vel].sort((a, b) => a - b);
  const top = vel.slice(Math.floor(vel.length / 2));
  const speed = top.reduce((a, b) => a + b, 0) / top.length;
  const sd = Math.sqrt(vel.reduce((a, b) => a + (b - speed) ** 2, 0) / Math.max(1, vel.length));
  const phase = cl.start / N;
  const drift = (f(H[N]) - f(H[0])) / dur;
  return { speed, cycle: speed * dur, phase, drift, footMin, slip: Math.abs(speed) > 1e-3 ? sd / Math.abs(speed) : 0, lift: smp.lift };
}

/** Ground-contact lift (m) for any clip (idle, landing...): see sampleGait. */
export function measureLift(scene: THREE.Object3D, clip: THREE.AnimationClip, feet: [string, string], hips: string, toes: [string, string]) {
  return sampleGait(scene, clip, feet, hips, 48, toes)?.lift ?? 0;
}
