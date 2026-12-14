/**
 * QA page (not part of the game): Defender v2's forward walk three ways, all moving through the world at v m/s.
 *   Game              UAL1 Walk_Loop through the game's retargetClips (what PlayerModel plays)
 *   Unreal FK         exports/defender_v2_walk_ue.glb (UE 5.9 IK Retargeter, no IK goals)
 *   Unreal FK+foot IK exports/defender_v2_walk_ue_foot_ik.glb (same retargeter settings + left/right foot goals)
 * Playback as PlayerModel / foot_ik_compare.mjs: stride phase advances at v / cycle (cycle = the clip's measured
 * no-slide speed x duration), hips raised by the clip's measured lift, left foot down at phase 0 for every body.
 * One ground plane (25 cm and 1 m grid); every body is in the same lane and each pane's camera has the same pose
 * relative to its body and sees only its body (layers). Planted feet drop dots (tight = still, streak = slide).
 * Mid-stance slide per step: each contact minus its first and last 20% of frames (as foot_ik_compare.mjs).
 *
 * URL: ?v=1.4  ?view=side|front|34|feet|game  (game: the gameplay over-the-shoulder camera, FOV 75, 2x2 panes at 16:9)
 * window.__cmp: ready, pause(u), play(), view(name), stats()
 */
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { retargetClips } from '../../../src/game/Rig';
import { measureGait } from '../../../src/game/Gait';
import { UAL_SKELETON } from '../../../src/game/survivors';
import { PLAYER } from '../../../src/game/config';

const q = new URLSearchParams(location.search);
const V = Number(q.get('v') ?? 1.4);
let VIEW = q.get('view') ?? 'side';
const EXP = '/qa/unreal-test-2026-12-14/exports';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.setScissorTest(true);
renderer.shadowMap.enabled = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x07080b);
scene.fog = new THREE.Fog(0x07080b, 9, 26);
scene.add(new THREE.HemisphereLight(0xcfd8ff, 0x2a2620, 1.1));
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: 0.5, far: 20 });
sun.shadow.camera.layers.enableAll();
scene.add(sun, sun.target);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshStandardMaterial({ color: 0x24262b, roughness: 0.92 }));
ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
const grid = new THREE.GridHelper(400, 1600, 0x3b4150, 0x30343d); grid.position.y = 0.002; scene.add(grid);
const metre = new THREE.GridHelper(400, 400, 0x58617a, 0x4a5163); metre.position.y = 0.003; scene.add(metre);

const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder);
const load = (u: string) => new Promise<GLTF>((res, rej) => loader.load(u, res, undefined, rej));
const clipIn = (g: GLTF, n: string) => g.animations.find((a) => a.name.replace(/\.\d+$/, '') === n);
const [defender, ual1, ueFK, ueIK] = await Promise.all([load('/assets/models/survivors/plaid_jacket_v2.glb'), load('/assets/models/player/ual1.glb'),
  load(`${EXP}/defender_v2_walk_ue.glb`), load(`${EXP}/defender_v2_walk_ue_foot_ik.glb`)]);
defender.scene.updateMatrixWorld(true);
const [gameWalk] = retargetClips({ source: ual1.scene, sourceRefClip: clipIn(ual1, 'A_TPose')!, clips: [clipIn(ual1, 'Walk_Loop')!],
  target: SkeletonUtils.clone(defender.scene), map: UAL_SKELETON.retarget, hips: UAL_SKELETON.hips, arms: UAL_SKELETON.arms,
  twist: UAL_SKELETON.twist, aim: UAL_SKELETON.aim });
// the commandlet exports carry no baked texture (NullRHI): give them the game's Defender material (same mesh and UVs)
let gameMat: THREE.Material | null = null;
defender.scene.traverse((o) => { if (!gameMat && (o as THREE.SkinnedMesh).isSkinnedMesh) gameMat = (o as THREE.SkinnedMesh).material as THREE.Material; });
for (const g of [ueFK, ueIK]) g.scene.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh && gameMat) (o as THREE.SkinnedMesh).material = (gameMat as THREE.Material).clone(); });

interface Step { win: number; core: number }
interface Side {
  label: string; sub: string; model: THREE.Object3D; mixer: THREE.AnimationMixer; action: THREE.AnimationAction; clip: THREE.AnimationClip;
  cycle: number; phase: number; lift: number; restA: number; restT: number; bones: Record<string, THREE.Object3D>;
  camera: THREE.PerspectiveCamera; dots: THREE.Points; dotN: number;
  stance: Record<'l' | 'r', { ds: number[]; prev: THREE.Vector3 | null; key: string; first: boolean } | null>; steps: Record<'l' | 'r', Step[]>;
}
const P = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3());
function side(label: string, sub: string, src: THREE.Object3D, clip: THREE.AnimationClip, layer: number, color: number): Side {
  const gait = measureGait(src, clip, ['foot_l', 'foot_r'], 'pelvis', ['ball_l', 'ball_r'])!;
  const model = SkeletonUtils.clone(src); const bones: Record<string, THREE.Object3D> = {};
  model.traverse((o) => { o.layers.set(layer); if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.frustumCulled = false; } if ((o as THREE.Bone).isBone) bones[o.name] = o; });
  scene.add(model); model.updateMatrixWorld(true);
  const restA = Math.min(P(bones.foot_l).y, P(bones.foot_r).y), restT = Math.min(P(bones.ball_l).y, P(bones.ball_r).y);
  const mixer = new THREE.AnimationMixer(model); const action = mixer.clipAction(clip); action.play();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.05, 100); camera.layers.set(0); camera.layers.enable(layer);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3 * 8000), 3)); g.setDrawRange(0, 0);
  const dots = new THREE.Points(g, new THREE.PointsMaterial({ color, size: 5, sizeAttenuation: false, depthTest: false }));
  dots.layers.set(layer); dots.renderOrder = 5; dots.frustumCulled = false; scene.add(dots);
  return { label, sub, model, mixer, action, clip, cycle: gait.speed * clip.duration, phase: gait.phase, lift: gait.lift ?? 0, restA, restT, bones, camera, dots, dotN: 0,
    stance: { l: null, r: null }, steps: { l: [], r: [] } };
}
const sides = [
  side('Game', 'UAL1 Walk_Loop → game retargetClips', defender.scene, gameWalk, 1, 0x6fe08a),
  side('Unreal FK', 'UAL2 Walk_Fwd_Loop → UE IK Retargeter (no goals)', ueFK.scene, ueFK.animations[0], 2, 0x63b3ff),
  side('Unreal FK + foot IK', 'same retargeter + LeftFootIK / RightFootIK', ueIK.scene, ueIK.animations[0], 3, 0xff8a5c),
];

const labs = document.getElementById('labs')!;
const labEls = sides.map(() => { const d = document.createElement('div'); d.className = 'lab'; labs.appendChild(d); return d; });
const seps = [0, 1, 2].map(() => { const d = document.createElement('div'); d.className = 'sep'; labs.appendChild(d); return d; });

let t = 0, paused = false, pausedU = 0;
function poseAt(s: Side, u: number, z: number) {
  s.action.time = (((s.phase + u) % 1) + 1) % 1 * s.clip.duration; s.mixer.update(0);
  s.model.position.set(0, s.lift, z); s.model.updateMatrixWorld(true);
}
function measure(s: Side) {
  for (const k of ['l', 'r'] as const) {
    const fo = P(s.bones[`foot_${k}`]), ba = P(s.bones[`ball_${k}`]);
    const piv = ba.y < s.restT + s.lift + 0.02 ? 'b' : fo.y < s.restA + s.lift + 0.03 ? 'a' : null;
    const Q = piv === 'b' ? ba : fo;
    if (!piv) {
      const st = s.stance[k];
      if (st && !st.first && st.ds.length > 3) { const c = Math.floor(st.ds.length * 0.2); s.steps[k].push({ win: st.ds.reduce((a, b) => a + b, 0), core: st.ds.slice(c, st.ds.length - c).reduce((a, b) => a + b, 0) }); }
      s.stance[k] = null; continue;
    }
    // a contact already under way when playback starts is cut short: skip it (as foot_ik_compare.mjs does)
    const st = s.stance[k] ?? (s.stance[k] = { ds: [], prev: null, key: piv, first: t < 0.05 });
    st.ds.push(st.prev && st.key === piv ? Math.hypot(Q.x - st.prev.x, Q.z - st.prev.z) : 0);
    st.prev = Q.clone(); st.key = piv;
    const a = s.dots.geometry.getAttribute('position') as THREE.BufferAttribute; a.setXYZ(s.dotN % 8000, Q.x, 0.006, Q.z); a.needsUpdate = true; s.dotN++; s.dots.geometry.setDrawRange(0, Math.min(s.dotN, 8000));
  }
}
const avg = (xs: Step[]) => (xs.length ? (100 * xs.reduce((a, x) => a + x.core, 0)) / xs.length : 0);
const mx = (xs: Step[]) => (xs.length ? 100 * Math.max(...xs.map((x) => x.core)) : 0);
function panes(): { x: number; y: number; w: number; h: number }[] {
  const W = innerWidth, H = innerHeight;
  if (VIEW === 'game') { const w = Math.floor(W / 2), h = Math.floor(H / 2); return [{ x: 0, y: h, w, h }, { x: w, y: h, w, h }, { x: 0, y: 0, w, h }]; }
  const w = Math.floor(W / 3); return [0, 1, 2].map((i) => ({ x: i * w, y: 0, w, h: H }));
}
function label() {
  const ps = panes(), H = innerHeight;
  sides.forEach((s, i) => {
    const p = ps[i], el = labEls[i];
    Object.assign(el.style, { left: `${p.x}px`, width: `${p.w}px`, top: `${H - p.y - p.h + 8}px` });
    const n = s.steps.l.length + s.steps.r.length;
    el.innerHTML = `<b>${s.label}</b><div class="m">${s.sub}</div><div class="m">mid-stance slide/step · L ${avg(s.steps.l).toFixed(1)} (max ${mx(s.steps.l).toFixed(1)}) · R ${avg(s.steps.r).toFixed(1)} (max ${mx(s.steps.r).toFixed(1)}) cm · ${n} steps</div>`;
  });
  const W = innerWidth;
  if (VIEW === 'game') { Object.assign(seps[0].style, { left: `${Math.floor(W / 2)}px`, top: '0', width: '1px', height: `${H}px` }); Object.assign(seps[1].style, { left: '0', top: `${Math.floor(H / 2)}px`, width: `${W}px`, height: '1px' }); seps[2].style.display = 'none'; }
  else { [1, 2].forEach((i, j) => Object.assign(seps[j].style, { left: `${Math.floor((W / 3) * i)}px`, top: '0', width: '1px', height: `${H}px` })); seps[2].style.display = 'none'; }
  document.getElementById('hud')!.textContent = `${V} m/s for every body · one ground plane, 25 cm grid · view ${VIEW === 'game' ? 'gameplay camera (FOV 75, over the shoulder)' : VIEW} · dots: planted foot positions`;
}
const VIEWS: Record<string, { dir: [number, number, number]; dist: number; aimY: number; fov: number }> = {
  side: { dir: [1, 0.22, 0], dist: 5.2, aimY: 0.9, fov: 32 },
  front: { dir: [0, 0.2, 1], dist: 5.2, aimY: 0.9, fov: 32 },
  '34': { dir: [0.7, 0.28, 0.75], dist: 5.2, aimY: 0.9, fov: 32 },
  feet: { dir: [1, 0.35, -0.25], dist: 1.6, aimY: 0.12, fov: 32 },
};
function render() {
  const ps = panes();
  sides.forEach((s, i) => {
    const p = ps[i], z = s.model.position.z;
    s.camera.aspect = p.w / p.h;
    if (VIEW === 'game') {
      // Player.ts: head at PLAYER.height, camera offset in head space (0.55 right, 0.22 up, 2.6 back), pitch 0; the
      // body walks +z here, so "back" is -z and "right" is -x
      s.camera.fov = 75; s.camera.position.set(-0.55, PLAYER.height + 0.22, z - 2.6); s.camera.lookAt(-0.55, PLAYER.height + 0.22, z + 10);
    } else {
      const v = VIEWS[VIEW] ?? VIEWS.side; s.camera.fov = v.fov;
      const target = new THREE.Vector3(0, v.aimY, z);
      s.camera.position.copy(target).addScaledVector(new THREE.Vector3(...v.dir).normalize(), v.dist); s.camera.lookAt(target);
    }
    s.camera.updateProjectionMatrix();
    sun.position.set(3, 6, z + 2); sun.target.position.set(0, 0, z); sun.target.updateMatrixWorld();
    renderer.setViewport(p.x, p.y, p.w, p.h); renderer.setScissor(p.x, p.y, p.w, p.h);
    renderer.render(scene, s.camera);
  });
}
const clock = new THREE.Timer();
renderer.setAnimationLoop(() => {
  clock.update();
  const dt = paused ? 0 : Math.min(clock.getDelta(), 1 / 20);
  t += dt;
  for (const s of sides) { poseAt(s, paused ? pausedU : (t * V) / s.cycle, V * t); if (dt > 0) measure(s); }
  if (dt > 0) label();
  render();
});
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); label(); });
label();
(window as unknown as { __cmp: unknown }).__cmp = {
  ready: true,
  pause(u: number) { paused = true; pausedU = u; for (const s of sides) poseAt(s, u, s.model.position.z); render(); },
  play() { paused = false; },
  view(v: string) { VIEW = v; label(); render(); },
  stats: () => sides.map((s) => ({ label: s.label, clip: s.clip.name, cadence_x: +((V * s.clip.duration) / s.cycle).toFixed(3), lift_m: +s.lift.toFixed(3),
    l: { steps: s.steps.l.length, avg_cm: +avg(s.steps.l).toFixed(2), max_cm: +mx(s.steps.l).toFixed(2) }, r: { steps: s.steps.r.length, avg_cm: +avg(s.steps.r).toFixed(2), max_cm: +mx(s.steps.r).toFixed(2) } })),
};
