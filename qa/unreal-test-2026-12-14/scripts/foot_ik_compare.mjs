// Foot IK comparison at one ground speed (three.js, read-only on game files).
// Rows: Game (Defender v2 + UAL1 Walk_Loop through the game's retargetClips), Unreal FK, Unreal FK + foot IK, and for
// context the game's own retarget of the same source clip the Unreal rows use (UAL2 Walk_Fwd_Loop).
// Playback exactly as walk_compare.mjs / PlayerModel: the body moves at v m/s, the stride phase advances at v / cycle
// (cycle = the clip's measured no-slide speed x duration), hips raised by the clip's measured lift, 60 Hz.
// Planted: ball within 2 cm of its standing height, else ankle within 3 cm. Mid-stance window: each contact minus its
// first and last 20% of frames (same as walk_compare.mjs and the side-by-side page).
// Per foot: mid-stance slide per step (cm, average and max); pivot height against its standing height over the
// mid-stance frames, in the world after the hip lift (cm; negative = into the ground, positive = above its
// standing contact height; the gate caps it near 2 cm ball / 3 cm ankle above the lifted rest); knee flexion speed and its frame-to-frame
// change (pops); loop seam in clip space (bone jump and velocity break across the wrap).
// Diagnostics: (1) world-speed sweep: cadence fixed, world speed scaled by k; where the mid-stance slide is least shows
// whether v and the playback rate are paired right; (2) signed decomposition per step: net slide along the travel
// (a pairing error moves every step the same way) vs path length; (3) the planted foot's backward speed inside the
// baked clip (no world motion): if it is not constant through mid-stance, no single constant speed can plant it.
// usage (repo root): node --experimental-strip-types qa/unreal-test-2026-12-14/scripts/foot_ik_compare.mjs [v=1.4] > out.json
import fs from 'node:fs';
import os from 'node:os';
import { register } from 'node:module';
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) {
    if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) for (const ext of ['.ts', '.js']) { try { return await next(s + ext, c); } catch {} }
    throw e;
  }
}`));
const REPO = new URL('../../..', import.meta.url).pathname.replace(/\/$/, '');
const QA = `${REPO}/qa/unreal-test-2026-12-14`;
const THREE = await import(REPO + '/node_modules/three/build/three.module.js');
const SkeletonUtils = await import(REPO + '/node_modules/three/examples/jsm/utils/SkeletonUtils.js');
const { loadGLB } = await import(REPO + '/scripts/anim/gltf-node.mjs');
const { retargetClips } = await import(REPO + '/src/game/Rig.ts');
const { retargetUal2 } = await import(REPO + '/src/game/anim/Ual2.ts');
const { measureGait } = await import(REPO + '/src/game/Gait.ts');
const { UAL_SKELETON } = await import(REPO + '/src/game/survivors.ts');

const V = Number(process.argv[2] ?? 1.4);
const LIB = process.env.LLD_UAL2_LIB ?? `${os.homedir()}/Downloads/last-light-district-assets/library/animations/quaternius_universal-animation-library-2-source_cc0`;
const clipIn = (g, n) => g.animations.find((a) => a.name.replace(/\.\d+$/, '') === n);
const deg = (r) => (r * 180) / Math.PI;
const r1 = (x) => Math.round(x * 10) / 10, r2 = (x) => Math.round(x * 100) / 100, r3 = (x) => Math.round(x * 1000) / 1000;
const B = (m, n) => m.getObjectByName(n);
const P = (o) => o.getWorldPosition(new THREE.Vector3());

const defender = await loadGLB(`${REPO}/public/assets/models/survivors/plaid_jacket_v2.glb`); defender.scene.updateMatrixWorld(true);
const ual1 = await loadGLB(`${REPO}/public/assets/models/player/ual1.glb`);
const ual2 = await loadGLB(`${LIB}/UAL2.glb`);
const ueFK = await loadGLB(`${QA}/exports/defender_v2_walk_ue.glb`); ueFK.scene.updateMatrixWorld(true);
const ueIK = await loadGLB(`${QA}/exports/defender_v2_walk_ue_foot_ik.glb`); ueIK.scene.updateMatrixWorld(true);
const [gameWalk] = retargetClips({ source: ual1.scene, sourceRefClip: clipIn(ual1, 'A_TPose'), clips: [clipIn(ual1, 'Walk_Loop')], target: SkeletonUtils.clone(defender.scene),
  map: UAL_SKELETON.retarget, hips: UAL_SKELETON.hips, arms: UAL_SKELETON.arms, twist: UAL_SKELETON.twist, aim: UAL_SKELETON.aim });
const gameUal2 = retargetUal2(ual2, defender.scene, ['Walk_Fwd_Loop'], UAL_SKELETON.twist, UAL_SKELETON.aim).get('Walk_Fwd_Loop');
const rows = [
  { key: 'game', name: 'Game: Defender v2 + UAL1 Walk_Loop (game retargetClips)', scene: defender.scene, clip: gameWalk },
  { key: 'ue_fk', name: 'Unreal FK (UAL2 Walk_Fwd_Loop)', scene: ueFK.scene, clip: ueFK.animations[0] },
  { key: 'ue_fk_footik', name: 'Unreal FK + foot IK (UAL2 Walk_Fwd_Loop)', scene: ueIK.scene, clip: ueIK.animations[0] },
  { key: 'context_game_ual2', name: 'context: game retarget of UAL2 Walk_Fwd_Loop (same source as the Unreal rows)', scene: defender.scene, clip: gameUal2 },
];

const pct = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : NaN; };
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);

/** Plays a row at world speed v*k with the cadence of speed v; returns per-foot steps and per-frame samples. */
function play(row, k = 1, seconds = 10) {
  const { scene, clip } = row;
  const gait = row.gait ??= measureGait(scene, clip, ['foot_l', 'foot_r'], 'pelvis', ['ball_l', 'ball_r']);
  const model = SkeletonUtils.clone(scene); model.updateMatrixWorld(true);
  const restA = Math.min(P(B(model, 'foot_l')).y, P(B(model, 'foot_r')).y), restT = Math.min(P(B(model, 'ball_l')).y, P(B(model, 'ball_r')).y);
  const mixer = new THREE.AnimationMixer(model); const act = mixer.clipAction(clip); act.play();
  const cycle = gait.speed * clip.duration, lift = gait.lift ?? 0;
  const dt = 1 / 60, N = Math.round(60 * (seconds + 1));
  const feet = { l: { steps: [], knee: [] }, r: { steps: [], knee: [] } };
  const cur = { l: null, r: null };
  for (let f = 0; f < N; f++) {
    const u = (f * dt * V) / cycle;
    act.time = (((gait.phase + u) % 1) + 1) % 1 * clip.duration; mixer.update(0);
    model.position.set(0, lift, V * k * f * dt); model.updateMatrixWorld(true);
    for (const s of ['l', 'r']) {
      const th = P(B(model, `thigh_${s}`)), ca = P(B(model, `calf_${s}`)), fo = P(B(model, `foot_${s}`)), ba = P(B(model, `ball_${s}`));
      const a = ca.clone().sub(th).normalize(), b = fo.clone().sub(ca).normalize();
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(B(model, 'pelvis').getWorldQuaternion(new THREE.Quaternion()));
      const knee = (Math.sign(new THREE.Vector3().crossVectors(a, b).dot(right)) || 1) * deg(a.angleTo(b));
      if (f >= 60) feet[s].knee.push(knee);
      const piv = ba.y < restT + lift + 0.02 ? 'b' : fo.y < restA + lift + 0.03 ? 'a' : null;
      const Q = piv === 'b' ? ba : fo;
      if (!piv) { if (cur[s] && !cur[s].first && cur[s].fr.length > 3) feet[s].steps.push(cur[s]); cur[s] = null; continue; }
      if (!cur[s]) cur[s] = { first: f < 61, fr: [] };
      const prev = cur[s].fr[cur[s].fr.length - 1];
      cur[s].fr.push({ x: Q.x, z: Q.z, piv, h: Q.y - (piv === 'b' ? restT : restA), d: prev && prev.piv === piv ? Math.hypot(Q.x - prev.x, Q.z - prev.z) : 0, dz: prev && prev.piv === piv ? Q.z - prev.z : 0 });
    }
  }
  for (const s of ['l', 'r']) for (const st of feet[s].steps) {
    const c = Math.floor(st.fr.length * 0.2), core = st.fr.slice(c, st.fr.length - c);
    st.core = core.reduce((a, x) => a + x.d, 0); st.coreNet = core.slice(1).reduce((a, x) => a + x.dz, 0);
    st.hMin = Math.min(...core.map((x) => x.h)); st.hMax = Math.max(...core.map((x) => x.h));
  }
  return { feet, gait, cycle, lift };
}

/** The clip on its own (no world motion, timeScale 1): seams and the planted foot's speed profile. */
function clipSpace(row) {
  const { scene, clip } = row; const model = SkeletonUtils.clone(scene); model.updateMatrixWorld(true);
  const mixer = new THREE.AnimationMixer(model); const act = mixer.clipAction(clip); act.play();
  const at = (t) => { act.time = Math.min(t, clip.duration - 1e-5); mixer.update(0); model.updateMatrixWorld(true); };
  const names = ['foot_l', 'foot_r', 'ball_l', 'ball_r', 'calf_l', 'calf_r', 'hand_l', 'hand_r', 'pelvis'];
  const h = 1 / 30, n = Math.round(clip.duration / h);
  const pos = []; for (let i = 0; i <= n; i++) { at(i * h); pos.push(names.map((nm) => P(B(model, nm)))); }
  const vel = (i) => names.map((_, j) => pos[i + 1][j].clone().sub(pos[i][j]));
  const interior = []; for (let i = 1; i < n - 1; i++) { const a = vel(i - 1), b = vel(i); interior.push(Math.max(...a.map((v, j) => v.distanceTo(b[j])))); }
  // seam: the last sampled frame (t = n*h, clamped just under the duration) against frame 0, and the velocity across the wrap
  const jump = Math.max(...names.map((_, j) => pos[n][j].distanceTo(pos[0][j])));
  const vEnd = names.map((_, j) => pos[n][j].clone().sub(pos[n - 1][j])), vStart = vel(0);
  const vBreak = Math.max(...vEnd.map((v, j) => v.distanceTo(vStart[j])));
  // per bone: velocity change across the wrap against the largest frame-to-frame velocity change inside the loop
  const perBone = names.map((nm, j) => { let mx = 0; for (let i = 1; i < n - 1; i++) { const a = pos[i][j].clone().sub(pos[i - 1][j]), b = pos[i + 1][j].clone().sub(pos[i][j]); mx = Math.max(mx, a.distanceTo(b)); }
    return { bone: nm, seam_mm: r2(vEnd[j].distanceTo(vStart[j]) * 1000), interior_max_mm: r2(mx * 1000) }; }).sort((a, b) => b.seam_mm - a.seam_mm).slice(0, 4);
  // planted foot's backward speed inside the clip, per foot, over its mid-stance (ball/ankle gate as above, in place)
  const prof = {};
  for (const [s, fj, bj] of [['l', 0, 2], ['r', 1, 3]]) {
    const ys = pos.map((p) => p[bj].y), ya = pos.map((p) => p[fj].y), minB = Math.min(...ys), minA = Math.min(...ya);
    const planted = pos.map((_, i) => ys[i] < minB + 0.02 || ya[i] < minA + 0.03);
    const sp = []; for (let i = 0; i < n; i++) if (planted[i] && planted[i + 1]) { const piv = ys[i] < minB + 0.02 ? bj : fj; sp.push(-(pos[i + 1][piv].z - pos[i][piv].z) / h); }
    const c = Math.floor(sp.length * 0.2), core = sp.slice(c, sp.length - c);
    prof[s] = { mean_mps: r3(mean(core)), min_mps: r3(Math.min(...core)), max_mps: r3(Math.max(...core)), cv: r3(Math.sqrt(mean(core.map((x) => (x - mean(core)) ** 2))) / mean(core)) };
  }
  return { seam_jump_mm: r2(jump * 1000), seam_velocity_break_mm_per_frame: r2(vBreak * 1000), interior_velocity_change_p99_mm_per_frame: r2(pct(interior, 0.99) * 1000), seam_by_bone: perBone, planted_foot_speed_in_clip: prof };
}

const out = { speed_mps: V, rows: [] };
for (const row of rows) {
  const base = play(row);
  const per = {};
  for (const s of ['l', 'r']) {
    const st = base.feet[s].steps, kn = base.feet[s].knee;
    const dk = kn.slice(1).map((x, i) => x - kn[i]), ddk = dk.slice(1).map((x, i) => x - dk[i]);
    per[s] = {
      steps: st.length,
      midstance_slide_cm: { avg: r2(100 * mean(st.map((x) => x.core))), max: r2(100 * Math.max(...st.map((x) => x.core))) },
      midstance_net_along_travel_cm: { avg: r2(100 * mean(st.map((x) => x.coreNet))) },
      planted_height_cm: { min: r2(100 * Math.min(...st.map((x) => x.hMin))), max: r2(100 * Math.max(...st.map((x) => x.hMax))) },
      knee: { flex_min_deg: r1(Math.min(...kn)), flex_max_deg: r1(Math.max(...kn)), speed_max_deg_s: r1(60 * Math.max(...dk.map(Math.abs))),
        accel_max_deg_per_frame2: r2(Math.max(...ddk.map(Math.abs))), accel_p99_deg_per_frame2: r2(pct(ddk.map(Math.abs), 0.99)),
        hyperextension_frames: kn.filter((x) => x < -2).length },
    };
  }
  // world-speed sweep: cadence stays paired to v, world speed is v*k
  const sweep = [];
  for (const k of [0.85, 0.9, 0.95, 0.98, 1, 1.02, 1.05, 1.1, 1.15]) {
    const r = play(row, k, 6); const all = [...r.feet.l.steps, ...r.feet.r.steps];
    sweep.push({ k, world_mps: r3(V * k), midstance_slide_cm: r2(100 * mean(all.map((x) => x.core))), net_cm: r2(100 * mean(all.map((x) => x.coreNet))) });
  }
  const best = sweep.reduce((a, b) => (b.midstance_slide_cm < a.midstance_slide_cm ? b : a));
  out.rows.push({ key: row.key, name: row.name, duration_s: r3(row.clip.duration), natural_speed_mps: r3(base.gait.speed), cadence_x: r3(V / base.gait.speed), lift_cm: r1(100 * base.lift),
    feet: per, clip_space: clipSpace(row), speed_sweep: sweep, least_slide_at_k: best.k });
}
const json = JSON.stringify(out, null, 1);
if (process.env.OUT) fs.writeFileSync(process.env.OUT, json); else console.log(json);
