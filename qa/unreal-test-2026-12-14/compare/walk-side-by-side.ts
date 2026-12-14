/**
 * QA page (not part of the game): Defender v2's current game walk next to the Unreal IK Retargeter FK export, both
 * walking through the world at the same ground speed.
 *
 * Left: the game's forward walk on Defender v2 (UAL1 Walk_Loop through the game's retargetClips, as PlayerModel uses).
 * Right: qa/unreal-test-2026-12-14/exports/defender_v2_walk_ue.glb playing its own clip (UAL2 Walk_Fwd_Loop retargeted
 * by UE 5.9's IK Retargeter, FK only), no retarget in three.js.
 *
 * Both bodies are in the same lane on one ground plane and move at v m/s; each clip's stride phase advances at
 * v / cycle (cycle = its measured ground speed x duration), as PlayerModel plays stride loops, with the hips raised by
 * the clip's measured lift. Phases are aligned so the left foot lands at the same moment. Each half of the screen is
 * one camera with the same pose relative to its body, and only sees its own body (layers), so the angles match.
 * A planted foot drops a dot at its ground position every frame: a still foot leaves a tight dot, sliding a streak.
 *
 * URL: ?v=1.4  ?view=side|front|34  ?skin=game|ue (right body: game texture on the UE mesh, or as exported)
 * window.__cmp: ready, pause(u) (both at stride phase u, 0 = left foot down), play(), view(name, dist?, aimY?), stats()
 */
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { retargetClips } from '../../../src/game/Rig';
import { measureGait } from '../../../src/game/Gait';
import { UAL_SKELETON } from '../../../src/game/survivors';

const q = new URLSearchParams(location.search);
const V = Number(q.get('v') ?? 1.4);
let VIEW = q.get('view') ?? 'side';
const SKIN = q.get('skin') ?? 'game';
const UE_GLB = q.get('ue') ?? '/qa/unreal-test-2026-12-14/exports/defender_v2_walk_ue.glb';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.setScissorTest(true);
renderer.shadowMap.enabled = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x07080b);
scene.fog = new THREE.Fog(0x07080b, 9, 22);
scene.add(new THREE.HemisphereLight(0xcfd8ff, 0x2a2620, 1.1));
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(3, 6, 2); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: 0.5, far: 20 });
sun.shadow.camera.layers.enableAll();
scene.add(sun, sun.target);

// one ground plane for both, with a 25 cm grid so sliding against the ground is visible
const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshStandardMaterial({ color: 0x24262b, roughness: 0.92 }));
ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
const grid = new THREE.GridHelper(400, 1600, 0x3b4150, 0x30343d); grid.position.y = 0.002; scene.add(grid);
const metre = new THREE.GridHelper(400, 400, 0x58617a, 0x4a5163); metre.position.y = 0.003; scene.add(metre);

const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder);
const load = (u: string) => new Promise<GLTF>((res, rej) => loader.load(u, res, undefined, rej));
const clipIn = (g: GLTF, n: string) => g.animations.find((a) => a.name.replace(/\.\d+$/, '') === n);

interface Side {
  label: string; sub: string; layer: number; model: THREE.Object3D; mixer: THREE.AnimationMixer; action: THREE.AnimationAction;
  clip: THREE.AnimationClip; cycle: number; phase: number; lift: number; restA: number; restT: number;
  bones: Record<string, THREE.Object3D>; camera: THREE.PerspectiveCamera; dots: THREE.Points; dotN: number;
  stance: Record<'l' | 'r', { ds: number[]; prev: THREE.Vector3 | null; key: string } | null>; steps: { win: number; core: number }[];
}

const [defender, ual1, ue] = await Promise.all([load('/assets/models/survivors/plaid_jacket_v2.glb'), load('/assets/models/player/ual1.glb'), load(UE_GLB)]);
defender.scene.updateMatrixWorld(true);
const [gameWalk] = retargetClips({ source: ual1.scene, sourceRefClip: clipIn(ual1, 'A_TPose')!, clips: [clipIn(ual1, 'Walk_Loop')!],
  target: SkeletonUtils.clone(defender.scene), map: UAL_SKELETON.retarget, hips: UAL_SKELETON.hips, arms: UAL_SKELETON.arms,
  twist: UAL_SKELETON.twist, aim: UAL_SKELETON.aim });
const ueClip = ue.animations.find((a) => !/TPose/i.test(a.name))!;

if (SKIN === 'game') {
  // the commandlet export has no baked texture (NullRHI); give the UE mesh the game's Defender material so the halves
  // read the same (same source mesh and UVs: UE imported this very file)
  let mat: THREE.Material | null = null;
  defender.scene.traverse((o) => { if (!mat && (o as THREE.SkinnedMesh).isSkinnedMesh) mat = (o as THREE.SkinnedMesh).material as THREE.Material; });
  ue.scene.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh && mat) (o as THREE.SkinnedMesh).material = (mat as THREE.Material).clone(); });
}

const P = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3());
function side(label: string, sub: string, src: THREE.Object3D, clip: THREE.AnimationClip, layer: number, color: number): Side {
  const gait = measureGait(src, clip, ['foot_l', 'foot_r'], 'pelvis', ['ball_l', 'ball_r'])!;
  const model = SkeletonUtils.clone(src);
  const bones: Record<string, THREE.Object3D> = {};
  model.traverse((o) => { o.layers.set(layer); if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.frustumCulled = false; } if ((o as THREE.Bone).isBone) bones[o.name] = o; });
  scene.add(model); model.updateMatrixWorld(true);
  const restA = Math.min(P(bones.foot_l).y, P(bones.foot_r).y), restT = Math.min(P(bones.ball_l).y, P(bones.ball_r).y);
  const mixer = new THREE.AnimationMixer(model); const action = mixer.clipAction(clip); action.play();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.05, 100); camera.layers.set(0); camera.layers.enable(layer);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3 * 6000), 3)); g.setDrawRange(0, 0);
  const dots = new THREE.Points(g, new THREE.PointsMaterial({ color, size: 5, sizeAttenuation: false, depthTest: false }));
  dots.layers.set(layer); dots.renderOrder = 5; dots.frustumCulled = false; scene.add(dots);
  return { label, sub, layer, model, mixer, action, clip, cycle: gait.speed * clip.duration, phase: gait.phase, lift: gait.lift ?? 0,
    restA, restT, bones, camera, dots, dotN: 0, stance: { l: null, r: null }, steps: [] };
}
const A = side('current game walk', 'UAL1 Walk_Loop → game retargetClips', defender.scene, gameWalk, 1, 0x6fe08a);
const B = side('Unreal IK Retargeter, FK baseline', 'UAL2 Walk_Fwd_Loop → UE 5.9 → glTF export', ue.scene, ueClip, 2, 0x63b3ff);
const sides = [A, B];

const VIEWS: Record<string, [number, number, number]> = { side: [1, 0.22, 0], front: [0, 0.2, 1], '34': [0.7, 0.28, 0.75] };
let t = 0, paused = false, pausedU = 0, DIST = 4.6, AIM_Y = 0.9;
const fmt = (x: number) => x.toFixed(1);

function poseAt(s: Side, u: number, z: number) {
  s.action.time = (((s.phase + u) % 1) + 1) % 1 * s.clip.duration; s.mixer.update(0);
  s.model.position.set(0, s.lift, z); s.model.updateMatrixWorld(true);
}
function measure(s: Side, dt: number) {
  for (const k of ['l', 'r'] as const) {
    const fo = P(s.bones[`foot_${k}`]), ba = P(s.bones[`ball_${k}`]);
    const piv = ba.y < s.restT + s.lift + 0.02 ? 'b' : fo.y < s.restA + s.lift + 0.03 ? 'a' : null;
    const Q = piv === 'b' ? ba : fo;
    if (!piv) {
      const st = s.stance[k];
      if (st && st.ds.length > 3) { const c = Math.floor(st.ds.length * 0.2); s.steps.push({ win: st.ds.reduce((a, b) => a + b, 0), core: st.ds.slice(c, st.ds.length - c).reduce((a, b) => a + b, 0) }); }
      s.stance[k] = null; continue;
    }
    const st = s.stance[k] ?? (s.stance[k] = { ds: [], prev: null, key: piv });
    if (st.prev && st.key === piv) st.ds.push(Math.hypot(Q.x - st.prev.x, Q.z - st.prev.z));
    st.prev = Q.clone(); st.key = piv;
    if (dt > 0) { const a = s.dots.geometry.getAttribute('position') as THREE.BufferAttribute; a.setXYZ(s.dotN % 6000, Q.x, 0.006, Q.z); a.needsUpdate = true; s.dotN++; s.dots.geometry.setDrawRange(0, Math.min(s.dotN, 6000)); }
  }
}
function label() {
  for (const [s, id] of [[A, 'la'], [B, 'lb']] as const) {
    const st = s.steps.slice(-8), m = (f: (x: { win: number; core: number }) => number) => st.length ? 100 * st.reduce((a, x) => a + f(x), 0) / st.length : 0;
    document.getElementById(id)!.innerHTML = `<b>${s.label}</b><div class="m">${s.sub}</div><div class="m">planted-foot slide per step (last ${st.length}): contact ${fmt(m((x) => x.win))} cm · mid-stance ${fmt(m((x) => x.core))} cm</div>`;
  }
  document.getElementById('hud')!.textContent = `both bodies move at ${V} m/s over one ground plane · 25 cm grid · view ${VIEW} · dots: planted foot positions (tight dot = no slide, streak = slide)`;
}
function render() {
  const w = innerWidth, h = innerHeight, half = Math.floor(w / 2);
  const dir = new THREE.Vector3(...(VIEWS[VIEW] ?? VIEWS.side)).normalize();
  sides.forEach((s, i) => {
    const target = new THREE.Vector3(0, AIM_Y, s.model.position.z);
    s.camera.aspect = half / h; s.camera.updateProjectionMatrix();
    s.camera.position.copy(target).addScaledVector(dir, DIST); s.camera.lookAt(target);
    sun.position.set(3, 6, target.z + 2); sun.target.position.set(0, 0, target.z); sun.target.updateMatrixWorld();
    renderer.setViewport(i * half, 0, half, h); renderer.setScissor(i * half, 0, half, h);
    renderer.render(scene, s.camera);
  });
}
const clock = new THREE.Timer();
renderer.setAnimationLoop(() => {
  clock.update();
  const dt = paused ? 0 : Math.min(clock.getDelta(), 1 / 20);
  t += dt;
  for (const s of sides) { poseAt(s, paused ? pausedU : (t * V) / s.cycle, V * t); if (dt > 0) measure(s, dt); }
  if (dt > 0) label();
  render();
});
addEventListener('resize', () => renderer.setSize(innerWidth, innerHeight));
label();
(window as unknown as { __cmp: unknown }).__cmp = {
  ready: true,
  pause(u: number) { paused = true; pausedU = u; for (const s of sides) poseAt(s, u, s.model.position.z); render(); },
  play() { paused = false; },
  view(v: string, dist = 4.6, aimY = 0.9) { VIEW = v; DIST = dist; AIM_Y = aimY; label(); render(); },
  reset() { t = 0; for (const s of sides) { s.dotN = 0; s.dots.geometry.setDrawRange(0, 0); s.steps.length = 0; s.stance = { l: null, r: null }; } },
  stats: () => sides.map((s) => ({ label: s.label, clip: s.clip.name, cycle_m: +s.cycle.toFixed(3), lift_m: +s.lift.toFixed(3), cadence_x: +((V * s.clip.duration) / s.cycle).toFixed(3),
    steps: s.steps.length, slide_window_cm: +(100 * s.steps.reduce((a, x) => a + x.win, 0) / Math.max(1, s.steps.length)).toFixed(2),
    slide_core_cm: +(100 * s.steps.reduce((a, x) => a + x.core, 0) / Math.max(1, s.steps.length)).toFixed(2) })),
};
