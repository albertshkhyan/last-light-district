// Retarget motion-capture loops (100STYLE BVH, see mocap-src/CREDITS.md) onto each zombie GLB (UAL skeleton) and write
// them into the GLB as clips, replacing clips of the same name; mesh, skin and the other clips are left as they are.
// Each source take is long, so the cleanest cycle is found automatically: walking straight at a steady speed, start and
// end poses matching. The loop is made in-place (travel removed), faced forward and closed at the seam, then retargeted
// with src/game/Rig.ts (the same world-space retarget the game uses) and recompressed like scripts/optimize-models.mjs.
//
// usage (from the repo root; mocap-src/ holds the raw downloads, not committed):
//   node --experimental-strip-types scripts/mocap/bake.mjs                 # every zombie, in place
//   node --experimental-strip-types scripts/mocap/bake.mjs 01_schoolgirl   # one zombie
import fs from 'node:fs';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import * as THREE from 'three';
import { BVHLoader } from 'three/examples/jsm/loaders/BVHLoader.js';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { retargetClips } from '../../src/game/Rig.ts';
import { KEYED, authorClip } from './keyed.mjs';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const SRC = path.join(REPO, 'mocap-src');
const ZDIR = path.join(REPO, 'public/assets/models/zombies');
const MAP_100 = { pelvis: 'Hips', spine_01: 'Chest', spine_02: 'Chest2', spine_03: 'Chest4', neck_01: 'Neck', Head: 'Head',
  clavicle_l: 'LeftCollar', upperarm_l: 'LeftShoulder', lowerarm_l: 'LeftElbow', hand_l: 'LeftWrist',
  clavicle_r: 'RightCollar', upperarm_r: 'RightShoulder', lowerarm_r: 'RightElbow', hand_r: 'RightWrist',
  thigh_l: 'LeftHip', calf_l: 'LeftKnee', foot_l: 'LeftAnkle', ball_l: 'LeftToe',
  thigh_r: 'RightHip', calf_r: 'RightKnee', foot_r: 'RightAnkle', ball_r: 'RightToe' };
const MAP_ACCAD = { pelvis: 'Hips', spine_01: 'ToSpine', spine_02: 'Spine', spine_03: 'Spine1', neck_01: 'Neck', Head: 'Head',
  clavicle_l: 'LeftShoulder', upperarm_l: 'LeftArm', lowerarm_l: 'LeftForeArm', hand_l: 'LeftHand',
  clavicle_r: 'RightShoulder', upperarm_r: 'RightArm', lowerarm_r: 'RightForeArm', hand_r: 'RightHand',
  thigh_l: 'LeftUpLeg', calf_l: 'LeftLeg', foot_l: 'LeftFoot', ball_l: 'LeftToeBase',
  thigh_r: 'RightUpLeg', calf_r: 'RightLeg', foot_r: 'RightFoot', ball_r: 'RightToeBase' };

// name, source file, map, kind, cycle length range (s)
const SPECS = [
  ['Walk', '100style/Zombie/Zombie_FW.bvh', MAP_100, 'loop', [0.9, 2.6]],
  ['Run', '100style/Zombie/Zombie_FR.bvh', MAP_100, 'loop', [0.5, 1.5]],
  ['Idle', '100style/Zombie/Zombie_ID.bvh', MAP_100, 'idle', [2.5, 5]],
  ['Walk_LimpL', '100style/LimpLeft/LimpLeft_FW.bvh', MAP_100, 'loop', [0.9, 2.4]],
  ['Walk_LimpR', '100style/LimpRight/LimpRight_FW.bvh', MAP_100, 'loop', [0.9, 2.4]],
  ['Walk_DragL', '100style/DragLeftLeg/DragLeftLeg_FW.bvh', MAP_100, 'loop', [0.9, 2.6]],
  ['Walk_DragR', '100style/DragRightLeg/DragRightLeg_FW.bvh', MAP_100, 'loop', [0.9, 2.6]],
  ['Walk_Drunk', '100style/Drunk/Drunk_FW.bvh', MAP_100, 'loop', [0.9, 2.6]],
  ['Walk_Stiff', '100style/Stiff/Stiff_FW.bvh', MAP_100, 'loop', [0.9, 2.4]],
  ['Walk_WildArms', '100style/WildArms/WildArms_FW.bvh', MAP_100, 'loop', [0.8, 2.2]],
  ['Walk_Bent', '100style/BentForward/BentForward_FW.bvh', MAP_100, 'loop', [0.9, 2.4]],
  ['Walk_Depressed', '100style/Depressed/Depressed_FW.bvh', MAP_100, 'loop', [0.9, 2.6]],
];

const qa = new THREE.Quaternion(), qb = new THREE.Quaternion();
const yawQ = (h) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), h);

/** Parse a BVH; return per-frame arrays: hips position (N*3) and local quaternions per bone (N*4). */
function loadBVH(file) {
  const r = new BVHLoader().parse(fs.readFileSync(file, 'utf8'));
  const bones = r.skeleton.bones;
  const N = r.clip.tracks[0].times.length;
  const dt = r.clip.tracks[0].times[1] - r.clip.tracks[0].times[0];
  const q = {}; let pos = null;
  for (const t of r.clip.tracks) {
    const [bn, prop] = t.name.split('.');
    if (prop === 'quaternion') q[bn] = t.values;
    else if (prop === 'position' && bn === bones[0].name) pos = t.values;
  }
  return { bones, N, dt, q, pos, root: bones[0].name };
}

function angle(a, ai, b, bi) {
  const d = Math.abs(a[ai] * b[bi] + a[ai + 1] * b[bi + 1] + a[ai + 2] * b[bi + 2] + a[ai + 3] * b[bi + 3]);
  return 2 * Math.acos(Math.min(1, d));
}

/** Choose the cleanest cycle [i, j]: matching poses and velocity, walking straight at a steady speed. */
function findCycle(m, kind, [Lmin, Lmax]) {
  const { N, dt, q, pos, root } = m;
  const names = Object.keys(q).filter((n) => n !== root);
  const vel = new Float32Array(N * 2);
  const w = Math.round(0.25 / dt);
  for (let f = 0; f < N; f++) {
    const a = Math.max(0, f - w), b = Math.min(N - 1, f + w);
    vel[f * 2] = (pos[b * 3] - pos[a * 3]) / ((b - a) * dt);
    vel[f * 2 + 1] = (pos[b * 3 + 2] - pos[a * 3 + 2]) / ((b - a) * dt);
  }
  const speed = (f) => Math.hypot(vel[f * 2], vel[f * 2 + 1]);
  const head = (f) => Math.atan2(vel[f * 2], vel[f * 2 + 1]);
  const sp = [...Array(N).keys()].map(speed).sort((x, y) => x - y);
  const med = sp[Math.floor(N * 0.6)];
  const lo = Math.round(Lmin / dt), hi = Math.round(Lmax / dt);
  let best = { cost: Infinity };
  const edge = Math.round(1 / dt);
  for (let i = edge; i + hi < N - edge; i += 2) {
    if (kind === 'loop' && (speed(i) < 0.6 * med)) continue;
    for (let L = lo; L <= hi; L++) {
      const j = i + L;
      let c = 0;
      for (const n of names) c += angle(q[n], i * 4, q[n], j * 4);
      c /= names.length;
      // root tilt (not yaw): compare after removing heading
      if (kind === 'loop') {
        let maxTurn = 0, minS = Infinity, maxS = 0;
        for (let f = i; f <= j; f += 3) {
          const d = Math.atan2(Math.sin(head(f) - head(i)), Math.cos(head(f) - head(i)));
          maxTurn = Math.max(maxTurn, Math.abs(d)); const s = speed(f); minS = Math.min(minS, s); maxS = Math.max(maxS, s);
        }
        if (maxTurn > 0.26 || minS < 0.65 * med || maxS > 1.5 * med) continue;
        const dv = Math.hypot(vel[i * 2] - vel[j * 2], vel[i * 2 + 1] - vel[j * 2 + 1]) / med;
        c += 0.1 * dv + 0.02 * maxTurn;
      } else {
        c += 0.002 * Math.hypot(pos[i * 3] - pos[j * 3], pos[i * 3 + 2] - pos[j * 3 + 2]); // cm
      }
      c += Math.abs(pos[i * 3 + 1] - pos[j * 3 + 1]) * 0.002;
      if (c < best.cost) best = { cost: c, i, j };
    }
  }
  if (!Number.isFinite(best.cost)) throw new Error('no cycle found med='+med.toFixed(1));
  return best;
}

/** Build an in-place, heading-aligned, seamless loop clip on the BVH bones. */
function loopClip(m, { i, j }, kind, name) {
  const { dt, q, pos, root } = m;
  const L = j - i, T = L * dt;
  const times = new Float32Array(L + 1);
  for (let k = 0; k <= L; k++) times[k] = k * dt;
  const dx = pos[j * 3] - pos[i * 3], dz = pos[j * 3 + 2] - pos[i * 3 + 2];
  const h = kind === 'loop' ? Math.atan2(dx, dz) : 0;
  const unyaw = yawQ(-h);
  const tracks = [];
  // hips position: remove the travel (straight-line trend), keep the bounce and sway, face +Z
  const pv = new Float32Array((L + 1) * 3);
  let cx = 0, cz = 0;
  for (let k = 0; k <= L; k++) {
    const f = i + k, u = k / L;
    const v = new THREE.Vector3(pos[f * 3] - (pos[i * 3] + dx * u), pos[f * 3 + 1] + (pos[j * 3 + 1] - pos[i * 3 + 1]) * -u,
      pos[f * 3 + 2] - (pos[i * 3 + 2] + dz * u)).applyQuaternion(unyaw);
    v.toArray(pv, k * 3); cx += v.x; cz += v.z;
  }
  cx /= L + 1; cz /= L + 1;
  for (let k = 0; k <= L; k++) { pv[k * 3] -= cx; pv[k * 3 + 2] -= cz; }
  tracks.push(new THREE.VectorKeyframeTrack(`${root}.position`, times, pv));
  for (const [n, vals] of Object.entries(q)) {
    const out = new Float32Array((L + 1) * 4);
    // seam: spread the end/start mismatch over the loop so the last frame equals the first
    qa.fromArray(vals, i * 4); qb.fromArray(vals, j * 4);
    if (n === root) { qa.premultiply(unyaw); qb.premultiply(unyaw); }
    const fix = qa.clone().multiply(qb.clone().invert());
    const id = new THREE.Quaternion();
    for (let k = 0; k <= L; k++) {
      const v = new THREE.Quaternion().fromArray(vals, (i + k) * 4);
      if (n === root) v.premultiply(unyaw);
      v.premultiply(id.clone().slerp(fix, k / L));
      v.toArray(out, k * 4);
    }
    tracks.push(new THREE.QuaternionKeyframeTrack(`${n}.quaternion`, times, out));
  }
  return new THREE.AnimationClip(name, T, tracks);
}

/** The BVH bones posed at rest (T-pose), hips at standing height: the retarget reference. */
function refClip(m, hipY) {
  const tracks = [new THREE.VectorKeyframeTrack(`${m.root}.position`, [0], [0, hipY, 0])];
  for (const n of Object.keys(m.q)) tracks.push(new THREE.QuaternionKeyframeTrack(`${n}.quaternion`, [0], [0, 0, 0, 1]));
  return new THREE.AnimationClip('ref', 0, tracks);
}

/** A three.js node tree from the glTF scene, so retargeting sees the same rest pose the game does. */
function treeFromDoc(doc) {
  const scene = doc.getRoot().listScenes()[0];
  const group = new THREE.Group();
  const skin = doc.getRoot().listSkins()[0];
  const joints = new Set(skin.listJoints());
  const build = (n, parent) => {
    const o = joints.has(n) ? new THREE.Bone() : new THREE.Object3D();
    o.name = n.getName();
    o.position.fromArray(n.getTranslation()); o.quaternion.fromArray(n.getRotation()); o.scale.fromArray(n.getScale());
    parent.add(o);
    for (const c of n.listChildren()) build(c, o);
  };
  for (const n of scene.listChildren()) build(n, group);
  group.updateMatrixWorld(true);
  return group;
}

async function main() {
  const only = process.argv.slice(2);
  const files = fs.readdirSync(ZDIR).filter((f) => /^\d\d_.*\.glb$/.test(f) && (!only.length || only.includes(f.replace(/\.glb$/, ''))))
    .map((f) => path.join(ZDIR, f));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zbake-'));
  await MeshoptDecoder.ready; await MeshoptEncoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
  // source loops, once
  const sources = [];
  const report = [];
  for (const [name, file, map, kind, range] of SPECS) {
    const m = loadBVH(path.join(SRC, file));
    let cyc; try { cyc = findCycle(m, kind, range); } catch (e) { throw new Error(name + ': ' + e.message); }
    const clip = loopClip(m, cyc, kind, name);
    let hipY = 0; for (let f = 0; f < m.N; f++) hipY += m.pos[f * 3 + 1]; hipY /= m.N;
    const group = new THREE.Group(); group.add(m.bones[0]);
    sources.push({ name, map, clip, ref: refClip(m, kind === 'idle' ? hipY : hipY * 1.03), group, rootName: m.root });
    const dist = Math.hypot(m.pos[cyc.j * 3] - m.pos[cyc.i * 3], m.pos[cyc.j * 3 + 2] - m.pos[cyc.i * 3 + 2]) / 100;
    report.push(`${name}: frames ${cyc.i}-${cyc.j} (${clip.duration.toFixed(2)} s, ${dist.toFixed(2)} m travelled, ${(dist / clip.duration).toFixed(2)} m/s, cost ${cyc.cost.toFixed(3)})`);
  }
  console.log(report.join('\n'));
  for (const file of files) {
    // always start from the committed model (not last bake's output), so textures are never re-encoded twice
    const rel = path.relative(REPO, file);
    const pristine = path.join(tmpDir, 'src_' + path.basename(file));
    fs.writeFileSync(pristine, execFileSync('git', ['show', `HEAD:${rel}`], { cwd: REPO, maxBuffer: 1 << 28 }));
    const doc = await io.read(pristine);
    const target = treeFromDoc(doc);
    const byName = new Map(doc.getRoot().listNodes().map((n) => [n.getName(), n]));
    const baked = [];
    for (const s of sources) {
      const [c] = retargetClips({
        source: s.group, sourceRefClip: s.ref, clips: [s.clip], target, map: s.map, hips: ['pelvis', s.rootName], fps: 30,
        arms: [['upperarm_l', s.map.upperarm_l], ['upperarm_r', s.map.upperarm_r]],
      });
      baked.push(c);
    }
    // hand-keyed clips (scripts/mocap/keyed.mjs), over this zombie's own retargeted Idle
    const idle = baked.find((c) => c.name === 'Idle');
    const joints = doc.getRoot().listSkins()[0].listJoints().map((j) => j.getName());
    for (const spec of KEYED) baked.push(authorClip(treeFromDoc(doc), idle, spec, joints));
    // replace same-named clips, keep the rest
    const names = new Set(baked.map((c) => c.name));
    for (const a of doc.getRoot().listAnimations()) if (names.has(a.getName())) a.dispose();
    const buffer = doc.getRoot().listBuffers()[0];
    for (const c of baked) {
      const anim = doc.createAnimation(c.name);
      for (const t of c.tracks) {
        const [bn, prop] = t.name.split('.');
        const node = byName.get(bn); if (!node) continue;
        const input = doc.createAccessor().setType('SCALAR').setArray(new Float32Array(t.times)).setBuffer(buffer);
        const output = doc.createAccessor().setType(prop === 'quaternion' ? 'VEC4' : 'VEC3').setArray(new Float32Array(t.values)).setBuffer(buffer);
        const sampler = doc.createAnimationSampler().setInput(input).setOutput(output).setInterpolation('LINEAR');
        anim.addSampler(sampler);
        anim.addChannel(doc.createAnimationChannel().setTargetNode(node).setTargetPath(prop === 'quaternion' ? 'rotation' : 'translation').setSampler(sampler));
      }
    }
    const tmp = path.join(tmpDir, path.basename(file));
    await io.write(tmp, doc);
    // as scripts/optimize-models.mjs, but the committed textures (already 1024 WebP) pass through untouched; resamples the new clips
    execFileSync('npx', ['gltf-transform', 'optimize', tmp, file, '--compress', 'meshopt', '--texture-compress', 'false', '--simplify', 'false', '--flatten', 'false', '--join', 'false', '--instance', 'false', '--palette', 'false'],
    { stdio: ['ignore', 'ignore', 'inherit'], cwd: REPO });
    console.log('baked', path.basename(file), (fs.statSync(file).size / 1e6).toFixed(2), 'MB');
  }
}
await main();
