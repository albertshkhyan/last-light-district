// Animation audit of Universal Animation Library 2 [Source] (134 clips) against the game's skeletons.
//
// Measures every clip on the UAL2 mannequin (its own skeleton), using the root-motion file (UAL2_RM.glb) for travel,
// foot contacts and sliding, then retargets the clips the game could use onto all 15 zombies and all 4 survivors with
// the game's own retarget (src/game/Rig.ts) and gait measurement (src/game/Gait.ts), exactly as they would ship.
//
// usage (repo root):
//   node --experimental-strip-types scripts/anim/audit-ual2.mjs [--lib <folder with UAL2.glb and UAL2_RM.glb>]
// writes qa/ual2/audit.json (every number) and qa/ual2/AUDIT.md (the report).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { loadGLB } from './gltf-node.mjs';
import { retargetClips } from '../../src/game/Rig.ts';
import { measureGait, sampleGait } from '../../src/game/Gait.ts';
import { UAL2_GAMEPLAY, UAL2_USE, ual2Category } from './ual2-catalog.mjs';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const args = process.argv.slice(2);
const libArg = args.indexOf('--lib');
const ANIM = path.join(os.homedir(), 'Downloads/last-light-district-assets/library/animations');
const LIB = libArg >= 0 ? args[libArg + 1] : path.join(ANIM, 'quaternius_universal-animation-library-2-source_cc0');
const STD = path.join(ANIM, 'quaternius_universal-animation-library-2_cc0/UAL2_Standard.glb');
const OUT = path.join(REPO, 'qa/ual2');
const FPS = 30;
const D = 180 / Math.PI;

const ZOMBIES = ['01_schoolgirl', '02_police', '03_clown', '04_fat_brute', '05_punk', '06_ghost_girl', '07_hoodie', '08_doctor',
  '09_soldier', '10_hulk', '11_tentacle', '12_beast', '13_nurse', '14_hardhat', '15_schoolgirl_b'];
const SURVIVORS = ['orange_hoodie', 'plaid_jacket', 'field_jacket', 'grey_hoodie'];

/** Finger joints and the end-of-chain leaf joints (no deformation) are left out of the body measurements. */
const isFinger = (n) => /^(thumb|index|middle|ring|pinky)_0\d_[lr]$/.test(n) || /_leaf_[lr]$/.test(n);
const r1 = (x) => Math.round(x * 10) / 10, r2 = (x) => Math.round(x * 100) / 100, r3 = (x) => Math.round(x * 1000) / 1000;
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const pct = (a, p) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
const yawOf = (v) => Math.atan2(v.x, v.z);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** Local quaternion of every bone at every key, read straight from the tracks (exact first and last keys). */
function trackQuats(clip) {
  const out = new Map();
  for (const t of clip.tracks) {
    const [bn, prop] = t.name.split('.');
    if (prop === 'quaternion') out.set(bn, { times: t.times, v: t.values });
  }
  return out;
}

/** Plays clips on a private copy of a scene and reads world positions / rotations frame by frame. */
class Probe {
  constructor(scene) {
    this.copy = SkeletonUtils.clone(scene);
    this.mixer = new THREE.AnimationMixer(this.copy);
    this.bones = {};
    this.copy.traverse((o) => { if (o.isBone) this.bones[o.name] = o; });
    this.copy.updateMatrixWorld(true);
    this.rest = {};
    for (const [n, b] of Object.entries(this.bones)) this.rest[n] = { y: b.getWorldPosition(new THREE.Vector3()).y, q: b.quaternion.clone() };
  }
  /** frames[f] = { t, P: {bone: Vector3 world}, Q: {bone: Quaternion local} } at FPS (last frame at the clip's end). */
  sample(clip, names, fps = FPS) {
    const a = this.mixer.clipAction(clip);
    a.reset().play();
    const N = Math.max(1, Math.round(clip.duration * fps));
    const frames = [];
    for (let f = 0; f <= N; f++) {
      const t = Math.min(f / fps, clip.duration - 1e-5);
      a.time = t;
      this.mixer.update(0);
      this.copy.updateMatrixWorld(true);
      const P = {}, Q = {}, W = {};
      for (const n of names) {
        const b = this.bones[n];
        if (!b) continue;
        P[n] = b.getWorldPosition(new THREE.Vector3());
        W[n] = b.getWorldQuaternion(new THREE.Quaternion());
        Q[n] = b.quaternion.clone();
      }
      frames.push({ t, P, Q, W });
    }
    a.stop();
    this.mixer.uncacheAction(clip);
    return frames;
  }
}

const KEY = ['root', 'pelvis', 'spine_03', 'Head', 'thigh_l', 'thigh_r', 'calf_l', 'calf_r', 'foot_l', 'foot_r', 'ball_l', 'ball_r',
  'upperarm_l', 'upperarm_r', 'lowerarm_l', 'lowerarm_r', 'hand_l', 'hand_r', 'middle_01_l', 'middle_01_r', 'index_01_l', 'pinky_01_l', 'index_01_r', 'pinky_01_r'];

/** Root motion from the RM file: travel, heading, turning, vertical change. */
function rootMotion(frames, dur) {
  const p0 = frames[0].P.root, p1 = frames.at(-1).P.root;
  const d = new THREE.Vector3().subVectors(p1, p0);
  let pathLen = 0;
  for (let i = 1; i < frames.length; i++) pathLen += Math.hypot(frames[i].P.root.x - frames[i - 1].P.root.x, frames[i].P.root.z - frames[i - 1].P.root.z);
  // facing: the body's left axis is thigh_r -> thigh_l; forward = left x up
  const face = (f) => { const l = new THREE.Vector3().subVectors(f.P.thigh_l, f.P.thigh_r).setY(0).normalize(); return yawOf(new THREE.Vector3(-l.z, 0, l.x)); };
  const yaw0 = face(frames[0]), yaw1 = face(frames.at(-1));
  const dist = Math.hypot(d.x, d.z);
  return {
    dx: r3(d.x), dz: r3(d.z), dy: r3(d.y), dist: r3(dist), path: r3(pathLen), speed: r3(dist / dur),
    // the character faces +Z in the file (the root never turns except in turning clips): heading is in that frame;
    // hipsYaw is how far the hips are turned from it at the start (the diagonal loops turn them toward the travel)
    heading: dist > 0.05 ? r1(yawOf(d) * D) : null, hipsYaw: r1(yaw0 * D), turn: r1(wrap(yaw1 - yaw0) * D),
  };
}

/**
 * Foot contacts and sliding in world space (root motion included). A foot is down while its ball is within 2.5 cm of
 * its lowest point in the clip or its ankle within 3 cm of its lowest (as Gait.ts). The planted point is the ball when
 * it is down, else the ankle; sliding is that point's horizontal speed while down. Touchdown and lift-off frames
 * (the first and last frame of each contact) are left out of the speed figures: they are where the foot eases in.
 */
function feet(frames, dur, bodySpeed) {
  const out = {};
  const dt = dur / Math.max(1, frames.length - 1);
  // a foot only counts as down while it is also nearly still over the ground (as FootLock): shuffling gaits keep the
  // swinging foot within a few cm of the floor, and height alone would call that swing a contact sliding at 3 m/s
  const still = Math.max(0.35, 0.6 * bodySpeed);
  for (const s of ['l', 'r']) {
    const A = frames.map((f) => f.P[`foot_${s}`]), T = frames.map((f) => f.P[`ball_${s}`]);
    const minA = Math.min(...A.map((p) => p.y)), minT = Math.min(...T.map((p) => p.y));
    const ballLow = (i) => T[i].y < minT + 0.025, low = (i) => ballLow(i) || A[i].y < minA + 0.03;
    const hv = (P, i) => { const j = Math.min(frames.length - 1, i + 1), k = Math.max(0, i - 1); return Math.hypot(P[j].x - P[k].x, P[j].z - P[k].z) / ((j - k) * dt); };
    const ballDown = (i) => ballLow(i) && hv(T, i) < still;
    const down = (i) => ballDown(i) || (A[i].y < minA + 0.03 && hv(A, i) < still);
    let lowFast = 0;
    for (let i = 0; i < frames.length; i++) if (low(i) && !down(i)) lowFast++;
    const runs = [];
    let cur = null;
    for (let i = 0; i < frames.length; i++) {
      if (down(i)) { if (!cur) cur = { start: i, end: i }; else cur.end = i; } else if (cur) { runs.push(cur); cur = null; }
    }
    if (cur) runs.push(cur);
    const speeds = [], slides = [];
    let downFrames = 0;
    for (const r of runs) {
      downFrames += r.end - r.start + 1;
      const P = (i) => (ballDown(i) ? T[i] : A[i]);
      let travel = 0;
      for (let i = r.start; i < r.end; i++) {
        const v = Math.hypot(P(i + 1).x - P(i).x, P(i + 1).z - P(i).z) / dt;
        travel += v * dt;
        if (i > r.start && i + 1 < r.end) speeds.push(v);
      }
      if (r.end > r.start) slides.push(travel);
    }
    out[s] = {
      contacts: runs.map((r) => [r2(r.start / (frames.length - 1)), r2(r.end / (frames.length - 1))]),
      share: r2(downFrames / frames.length),
      /** frames with the foot at ground height but moving fast (a shuffle or a skate), as a share of the clip */
      lowFast: r2(lowFast / frames.length),
      /** where this foot's first full contact starts (normalised): the touchdown */
      touchdown: touchdown(runs, frames.length - 1),
      slideMed: r1(median(speeds) * 100), slideP90: r1(pct(speeds, 0.9) * 100), // cm/s
      slideDistMax: r1(Math.max(0, ...slides) * 100), // cm per contact
    };
  }
  return out;
}

/** Start of the longest contact (a loop's last frame is its first, so a contact running over the end continues at 0). */
function touchdown(runs, T) {
  if (!runs.length) return null;
  const rs = runs.map((r) => ({ ...r }));
  if (rs.length > 1 && rs[0].start === 0 && rs.at(-1).end === T) { const last = rs.pop(); rs[0] = { start: last.start, end: rs[0].end + T }; }
  const best = rs.reduce((a, b) => (b.end - b.start > a.end - a.start ? b : a));
  return r2((best.start % T) / T);
}

/** Wrist bend (forearm vs hand direction) and wrist twist (hand roll about the forearm), per side, as change from rest. */
function hands(frames, rest) {
  const res = {};
  for (const s of ['l', 'r']) {
    const bend = (f) => {
      const fa = new THREE.Vector3().subVectors(f.P[`hand_${s}`], f.P[`lowerarm_${s}`]).normalize();
      const hd = new THREE.Vector3().subVectors(f.P[`middle_01_${s}`], f.P[`hand_${s}`]).normalize();
      return Math.acos(THREE.MathUtils.clamp(fa.dot(hd), -1, 1)) * D;
    };
    const twist = (f) => {
      // knuckle line (index -> pinky) projected across the forearm, measured against the forearm's own roll reference
      const fa = new THREE.Vector3().subVectors(f.P[`hand_${s}`], f.P[`lowerarm_${s}`]).normalize();
      const k = new THREE.Vector3().subVectors(f.P[`pinky_01_${s}`], f.P[`index_01_${s}`]);
      k.addScaledVector(fa, -k.dot(fa)).normalize();
      const ref = new THREE.Vector3(0, 0, 1).applyQuaternion(f.W[`lowerarm_${s}`]);
      ref.addScaledVector(fa, -ref.dot(fa)).normalize();
      return Math.atan2(new THREE.Vector3().crossVectors(ref, k).dot(fa), ref.dot(k)) * D;
    };
    const b0 = bend(rest), t0 = twist(rest);
    let bMax = 0, tMax = 0;
    for (const f of frames) { bMax = Math.max(bMax, Math.abs(bend(f) - b0)); tMax = Math.max(tMax, Math.abs(wrap((twist(f) - t0) / D) * D)); }
    res[s] = { bend: r1(bMax), twist: r1(tMax) };
  }
  return res;
}

/** Knee bending the wrong way (shin swinging forward of the thigh line while bent more than 8 deg). */
function knees(frames) {
  let reversed = 0;
  for (const f of frames) {
    const left = new THREE.Vector3().subVectors(f.P.thigh_l, f.P.thigh_r).normalize();
    for (const s of ['l', 'r']) {
      const a = new THREE.Vector3().subVectors(f.P[`calf_${s}`], f.P[`thigh_${s}`]).normalize();
      const b = new THREE.Vector3().subVectors(f.P[`foot_${s}`], f.P[`calf_${s}`]).normalize();
      const ang = Math.acos(THREE.MathUtils.clamp(a.dot(b), -1, 1)) * D;
      if (ang > 8 && new THREE.Vector3().crossVectors(a, b).dot(left) < 0) reversed++;
    }
  }
  return reversed;
}

/** Fastest joint rotation (deg/s, body joints), the joint, and the loop seam. */
function rotations(clip, bodyNames) {
  const tq = trackQuats(clip);
  let maxV = 0, maxBone = '';
  let seamSum = 0, seamMax = 0, seamBone = '', seamN = 0, velSeam = 0;
  const qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), qc = new THREE.Quaternion(), qd = new THREE.Quaternion();
  for (const n of bodyNames) {
    const tr = tq.get(n);
    if (!tr) continue;
    const K = tr.times.length;
    for (let i = 1; i < K; i++) {
      qa.fromArray(tr.v, (i - 1) * 4); qb.fromArray(tr.v, i * 4);
      const v = (qa.angleTo(qb) * D) / Math.max(1e-4, tr.times[i] - tr.times[i - 1]);
      if (v > maxV) { maxV = v; maxBone = n; }
    }
    if (K > 2) {
      qa.fromArray(tr.v, 0); qb.fromArray(tr.v, (K - 1) * 4);
      const s = qa.angleTo(qb) * D;
      seamSum += s; seamN++;
      if (s > seamMax) { seamMax = s; seamBone = n; }
      // angular velocity across the seam (last step vs first step), against this joint's own frame-to-frame changes:
      // a fast joint changes speed a lot every frame, so only a jump well above its usual change is a visible hitch
      const w = [];
      for (let i = 1; i < K; i++) { qa.fromArray(tr.v, (i - 1) * 4); qb.fromArray(tr.v, i * 4); w.push(rotvec(qb.clone().multiply(qa.clone().invert()))); }
      const acc = [];
      for (let i = 1; i < w.length; i++) acc.push(w[i].distanceTo(w[i - 1]));
      const jump = w[0].distanceTo(w.at(-1)), usual = Math.max(pct(acc, 0.95), D ** -1 * 0.5);
      if (jump / usual > velSeam) { velSeam = jump / usual; }
    }
  }
  return { maxVel: Math.round(maxV), maxVelBone: maxBone, seamMean: r2(seamN ? seamSum / seamN : 0), seamMax: r2(seamMax), seamBone, seamVel: r2(velSeam) };
}

/** Rotation vector (axis x angle, rad) of a unit quaternion, shortest way round. */
function rotvec(q) {
  if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w);
  const s = Math.sqrt(Math.max(0, 1 - q.w * q.w));
  const ang = 2 * Math.acos(Math.min(1, q.w));
  return s < 1e-8 ? new THREE.Vector3() : new THREE.Vector3(q.x, q.y, q.z).multiplyScalar(ang / s);
}

/** Lowest joint (any body joint) above the ground per clip, and the hips height at the start, lowest and end (m). */
function heights(frames, names) {
  let low = Infinity, lowBone = '';
  for (const f of frames) for (const n of names) { const p = f.P[n]; if (n !== 'root' && p && p.y < low) { low = p.y; lowBone = n; } }
  const hy = frames.map((f) => f.P.pelvis.y);
  const hipsCurve = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1].map((u) => r2(hy[Math.round(u * (hy.length - 1))]));
  // first moment the head is above the ground and both feet are at or above it (an emerging clip)
  const headUp = frames.findIndex((f) => f.P.Head.y > 0.05), feetUp = frames.findIndex((f) => f.P.foot_l.y > -0.02 && f.P.foot_r.y > -0.02);
  const T = frames.length - 1;
  return { lowest: r3(low), lowestBone: lowBone, hipsCurve, headAboveGround: headUp >= 0 ? r2(headUp / T) : null, feetAboveGround: feetUp >= 0 ? r2(feetUp / T) : null };
}

/** Mean joint-angle distance (deg) between two sampled frames, body joints only, and the hips height difference (cm). */
function poseDist(fa, fb, bodyNames) {
  let s = 0, n = 0;
  for (const b of bodyNames) { if (b === 'root' || b === 'pelvis' || !fa.Q[b] || !fb.Q[b]) continue; s += fa.Q[b].angleTo(fb.Q[b]) * D; n++; }
  return { deg: r1(n ? s / n : 0), hips: r1((fa.P.pelvis.y - fb.P.pelvis.y) * 100) };
}

/**
 * The runtime calibration (src/game/anim/ual2Calibration.ts) for the gameplay clips, from the root-motion file:
 *   footSpeed  planted-foot sweep speed on the mannequin (m/s): x hips-height ratio = the no-slide speed on a body
 *   phase      left-foot touchdown in Gait.ts's convention (so UAL2 loops blend with the measured mocap loops): the clip's
 *              root-motion touchdown relative to its set's forward loop, plus that loop's Gait.ts phase
 *   heading    travel direction (deg, 0 forward, +90 the character's left); hipsYaw: hips turn at the start
 *   curve      one-shots that travel: root displacement (m, model space: x left, z forward) at 16 points over the clip
 */
function calibrationModule(R, pRm, rm) {
  const names = [...new Set(Object.values(R.gameplay).flat())];
  const by = new Map(R.clips.map((c) => [c.name, c]));
  const refOf = (n) => (n.startsWith('Zombie_Run_') ? 'Zombie_Run_Fwd_Loop' : n.startsWith('Zombie_Walk_') || n === 'Zombie_Idle_Loop' ? 'Zombie_Walk_Fwd_Loop' : 'Walk_Fwd_Loop');
  const fract = (x) => x - Math.floor(x);
  const out = {};
  for (const n of names) {
    const c = by.get(n);
    if (!c) continue;
    const e = { duration: c.duration, loop: c.loop, travel: c.rootMotion.dist, heading: c.rootMotion.heading, hipsYaw: c.rootMotion.hipsYaw, turn: c.rootMotion.turn };
    if (c.loop && c.gait) {
      const ref = by.get(refOf(n));
      e.footSpeed = c.gait.speed;
      e.rmSpeed = c.rootMotion.speed;
      e.phase = r2(fract((c.feet.l.touchdown ?? 0) - (ref.feet.l.touchdown ?? 0) + ref.gait.phase));
    }
    if (!c.loop && c.rootMotion.dist > 0.1) {
      const fr = pRm.sample(rm.animations.find((a) => a.name === n), ['root']);
      const p0 = fr[0].P.root;
      e.curve = Array.from({ length: 16 }, (_, k) => {
        const f = fr[Math.round((k / 15) * (fr.length - 1))].P.root;
        return [r3(f.x - p0.x), r3(f.z - p0.z)];
      });
    }
    if (n === 'Zombie_Spawn') Object.assign(e, { headAboveGround: c.heights.headAboveGround, feetAboveGround: c.heights.feetAboveGround, hipsCurve: c.heights.hipsCurve });
    out[n] = e;
  }
  return `// Generated by scripts/anim/audit-ual2.mjs from UAL2_RM.glb: do not edit by hand.
// See the field notes in that script (calibrationModule) and qa/ual2/AUDIT.md.

export interface Ual2Calibration {
  duration: number; loop: boolean; travel: number; heading: number | null; hipsYaw: number; turn: number;
  footSpeed?: number; rmSpeed?: number; phase?: number; curve?: [number, number][];
  headAboveGround?: number; feetAboveGround?: number; hipsCurve?: number[];
}

/** Hips height of the UAL2 mannequin in its bind pose (m): speeds scale by a body's hips height over this. */
export const UAL2_HIP_HEIGHT = ${R.compat.ual2_source.hipHeight};

export const UAL2_CAL: Record<string, Ual2Calibration> = ${JSON.stringify(out, null, 1).replace(/\n\s+(?=[\d\-\]])/g, ' ')};
`;
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const t0 = Date.now();
  const [src, rm, std, ual1] = await Promise.all([
    loadGLB(path.join(LIB, 'UAL2.glb')), loadGLB(path.join(LIB, 'UAL2_RM.glb')), loadGLB(STD), loadGLB(path.join(REPO, 'public/assets/models/player/ual1.glb')),
  ]);
  const clipOf = (g, n) => g.animations.find((c) => c.name === n);
  const stdNames = new Set(std.animations.map((c) => c.name));

  // ---------------------------------------------------------------- skeleton compatibility
  const skel = (scene) => {
    const m = new Map();
    scene.traverse((o) => { if (o.isBone) m.set(o.name, o); });
    return m;
  };
  const S = skel(src.scene);
  const allNames = [...S.keys()];
  const bodyNames = allNames.filter((n) => !isFinger(n));
  const compare = (scene) => {
    const T = skel(scene);
    const missing = allNames.filter((n) => !T.has(n)), extra = [...T.keys()].filter((n) => !S.has(n));
    const parent = allNames.filter((n) => T.has(n) && (T.get(n).parent?.name ?? '') !== (S.get(n).parent?.name ?? ''));
    // bone lengths (child distance) relative to the UAL mannequin, world space
    scene.updateMatrixWorld(true); src.scene.updateMatrixWorld(true);
    const len = (M, a, b) => M.get(a).getWorldPosition(new THREE.Vector3()).distanceTo(M.get(b).getWorldPosition(new THREE.Vector3()));
    const chains = [['thigh_l', 'calf_l'], ['calf_l', 'foot_l'], ['upperarm_l', 'lowerarm_l'], ['lowerarm_l', 'hand_l'], ['pelvis', 'neck_01']];
    const ratios = Object.fromEntries(chains.map(([a, b]) => [`${a}>${b}`, missing.length ? null : r2(len(T, a, b) / len(S, a, b))]));
    const hipH = T.has('pelvis') ? r2(T.get('pelvis').getWorldPosition(new THREE.Vector3()).y) : null;
    return { joints: T.size, missing, extra, parentMismatch: parent, ratios, hipHeight: hipH };
  };
  const compat = { ual2_source: compare(src.scene), ual2_rm: compare(rm.scene), ual2_standard: compare(std.scene), ual1: compare(ual1.scene) };
  // identical clip data for the 43 shared with the Standard tier
  let identical = 0;
  for (const a of std.animations) {
    const b = clipOf(src, a.name);
    let md = 0;
    for (const t of a.tracks) {
      const u = b?.tracks.find((x) => x.name === t.name);
      if (!u || u.values.length !== t.values.length) { md = Infinity; break; }
      for (let i = 0; i < t.values.length; i++) md = Math.max(md, Math.abs(t.values[i] - u.values[i]));
    }
    if (md < 1e-4) identical++;
  }
  const targets = {};
  for (const z of ZOMBIES) targets[`zombie:${z}`] = await loadGLB(path.join(REPO, `public/assets/models/zombies/${z}.glb`));
  for (const s of SURVIVORS) targets[`survivor:${s}`] = await loadGLB(path.join(REPO, `public/assets/models/survivors/${s}.glb`));
  for (const [k, g] of Object.entries(targets)) compat[k] = compare(g.scene);

  // ---------------------------------------------------------------- per clip, on the mannequin
  const pSrc = new Probe(src.scene), pRm = new Probe(rm.scene);
  const refs = {
    zombie_idle: pSrc.sample(clipOf(src, 'Zombie_Idle_Loop'), KEY.concat(bodyNames))[0],
    zombie_walk: pSrc.sample(clipOf(src, 'Zombie_Walk_Fwd_Loop'), KEY.concat(bodyNames))[0],
    idle: new Probe(ual1.scene).sample(clipOf(ual1, 'Idle_Loop'), KEY.concat(bodyNames))[0],
    walk: pSrc.sample(clipOf(src, 'Walk_Fwd_Loop'), KEY.concat(bodyNames))[0],
  };
  const restFrame = pSrc.sample(clipOf(src, 'A_TPose'), KEY)[0];
  const clips = [];
  for (const clip of src.animations) {
    const name = clip.name;
    const loop = /_Loop$/.test(name);
    const rmClip = clipOf(rm, name);
    const fr = pRm.sample(rmClip, KEY.concat(bodyNames));
    const frIn = pSrc.sample(clip, KEY.concat(bodyNames));
    const motion = rootMotion(fr, clip.duration);
    const foot = feet(fr, clip.duration, motion.speed);
    const rot = rotations(clip, bodyNames);
    // natural (foot-measured) speed of a loop, along its own travel direction, on the in-place clip
    let gait = null;
    if (loop && motion.dist > 0.2) {
      const dir = new THREE.Vector3(motion.dx, 0, motion.dz).normalize();
      const g = measureGait(src.scene, clip, ['foot_l', 'foot_r'], 'pelvis', ['ball_l', 'ball_r'], dir);
      if (g) gait = { speed: r2(g.speed), phase: r2(g.phase), slip: r2(g.slip), lift: r3(g.lift) };
    }
    const trans = {};
    for (const [k, ref] of Object.entries(refs)) trans[k] = { start: poseDist(frIn[0], ref, bodyNames), end: poseDist(frIn.at(-1), ref, bodyNames) };
    const nearest = Object.entries(trans).sort((a, b) => a[1].start.deg - b[1].start.deg)[0][0];
    clips.push({
      name, isNew: !stdNames.has(name), category: ual2Category(name), use: UAL2_USE[name] ?? null,
      duration: r2(clip.duration), frames: Math.round(clip.duration * FPS) + 1, loop,
      seam: loop ? { mean: rot.seamMean, max: rot.seamMax, bone: rot.seamBone, velocity: rot.seamVel } : null,
      rootMotion: motion, gait, feet: foot, heights: heights(fr, bodyNames),
      hands: hands(frIn, restFrame), kneesReversed: knees(frIn),
      maxJointSpeed: rot.maxVel, maxJointSpeedBone: rot.maxVelBone,
      transition: trans, nearestEntry: nearest,
    });
  }

  // ---------------------------------------------------------------- retargeted onto the game's skeletons
  const ref = clipOf(src, 'A_TPose');
  const map = Object.fromEntries(allNames.map((n) => [n, n]));
  const twist = Object.fromEntries(['l', 'r'].flatMap((s) => {
    const r = [`index_01_${s}`, `pinky_01_${s}`];
    return [[`lowerarm_${s}`, [...r, 0.5]], [`hand_${s}`, r], ...['thumb', 'index', 'middle', 'ring', 'pinky'].flatMap((f) => [1, 2, 3].map((j) => [`${f}_0${j}_${s}`, r]))];
  }));
  const probeClips = [...new Set(Object.values(UAL2_GAMEPLAY).flat())].filter((n) => clipOf(src, n));
  const retarget = {};
  for (const [key, g] of Object.entries(targets)) {
    const survivor = key.startsWith('survivor:');
    const target = SkeletonUtils.clone(g.scene);
    const baked = retargetClips({
      source: src.scene, sourceRefClip: ref, clips: probeClips.map((n) => clipOf(src, n)), target, map, hips: ['pelvis', 'pelvis'], fps: FPS,
      arms: [['upperarm_l', 'upperarm_l'], ['upperarm_r', 'upperarm_r']], twist: survivor ? twist : undefined,
    });
    const probe = new Probe(g.scene);
    const hipRatio = compat[key].hipHeight / compat.ual2_source.hipHeight;
    const tRest = probe.sample(ref.tracks.length ? retargetClips({
      source: src.scene, sourceRefClip: ref, clips: [ref], target: SkeletonUtils.clone(g.scene), map, hips: ['pelvis', 'pelvis'], fps: FPS,
      arms: [['upperarm_l', 'upperarm_l'], ['upperarm_r', 'upperarm_r']], twist: survivor ? twist : undefined,
    })[0] : ref, KEY)[0];
    const rows = {};
    for (const c of baked) {
      const meta = clips.find((x) => x.name === c.name);
      const fr = probe.sample(c, KEY);
      const row = { hands: hands(fr, tRest), kneesReversed: knees(fr), lowest: heights(probe.sample(c, KEY.concat(bodyNames)), bodyNames).lowest };
      // standing height of the feet over the clip: how far the hips must rise for the lowest foot to touch the ground
      const smp = sampleGait(g.scene, c, ['foot_l', 'foot_r'], 'pelvis', 48, ['ball_l', 'ball_r']);
      row.lift = smp && meta.loop ? r3(smp.lift) : null;
      if (meta.loop && meta.rootMotion.dist > 0.2) {
        const dir = new THREE.Vector3(meta.rootMotion.dx, 0, meta.rootMotion.dz).normalize();
        const gg = measureGait(g.scene, c, ['foot_l', 'foot_r'], 'pelvis', ['ball_l', 'ball_r'], dir);
        if (gg) Object.assign(row, { speed: r2(gg.speed), phase: r2(gg.phase), slip: r2(gg.slip) });
        // the source speed scales with leg length: what the clip "wants" on this body vs the mannequin
        if (gg && meta.gait) row.speedRatio = r2(gg.speed / meta.gait.speed);
        // root-motion calibration: the mannequin's travel scaled by this body's hips height
        row.rmSpeed = r2(meta.rootMotion.speed * hipRatio);
      }
      rows[c.name] = row;
    }
    retarget[key] = rows;
    process.stdout.write('.');
  }
  process.stdout.write('\n');

  const result = { generated: new Date().toISOString(), lib: LIB, fps: FPS, clipCount: clips.length, newCount: clips.filter((c) => c.isNew).length,
    standardIdentical: identical, joints: allNames, compat, gameplay: UAL2_GAMEPLAY, clips, retarget };
  fs.writeFileSync(path.join(OUT, 'audit.json'), JSON.stringify(result, null, 1));
  fs.writeFileSync(path.join(REPO, 'src/game/anim/ual2Calibration.ts'), calibrationModule(result, pRm, rm));
  const { writeReport } = await import('./ual2-report.mjs');
  fs.writeFileSync(path.join(OUT, 'AUDIT.md'), writeReport(result));
  console.log(`audited ${clips.length} clips (${result.newCount} new), ${Object.keys(targets).length} targets, in ${((Date.now() - t0) / 1000).toFixed(1)} s -> qa/ual2/`);
}
await main();
