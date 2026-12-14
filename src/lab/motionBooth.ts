/**
 * Motion booth (dev only, /motion-booth.html): judge, compare and measure animation on the game's bodies up close.
 *
 * Bodies: any of the 15 zombies and the 4 survivors. Clips: a zombie's own baked clips, UAL1 (survivors) and every clip of
 * Universal Animation Library 2 [Source] straight from the asset library (dev-server route /__ual2lib/), or only the
 * clips that ship (models/anim/ual2_clips.glb), retargeted with the game's code (src/game/anim/Ual2.ts).
 *
 * Modes
 *   clip         one clip on every body; optional clip B on a second row (compare) or blended in (A↔B weight), and a
 *                transition test (A, then a crossfade to B)
 *   direction    the game's eight-way locomotion blend (src/game/anim/DirectionalBlend.ts) at any angle or sweeping
 *                round, with the bodies walking free, circling a post while facing it, or on a treadmill
 * Debug: playback rate, pause and frame step; root motion (UAL2 clips from UAL2_RM.glb, with the travel trail); skeleton;
 * x-ray; FootLock as the zombies use it; and foot sliding, measured live: a foot is planted while at ground height and
 * nearly still, and its speed over the ground then is the slide (cm/s, median and 90th percentile over 4 s).
 *
 * URL (all optional; the panel changes them live):
 *   ?model=09_soldier,engineer    zombie ids, survivor ids or file names; groups: zombies, survivors, all
 *   ?clip=Walk&clipB=Zombie_Bite&compare=1&blend=0.5
 *   ?mode=direction&angle=90&orbit=1&path=free|circle|treadmill&base=Walk
 *   ?src=library|shipped  ?rate=1  ?view=34|side|front|back|top  ?inplace=0  ?rm=1  ?skeleton=1  ?xray=1  ?footlock=1
 *   ?anim=path/to/clips.glb       extra clips on the same skeleton (under public/assets/ or /qa/...)
 *   ?model=defender,test:/qa/x.glb a test asset (any skinned GLB on the game's skeleton, e.g. an Unreal export) as its own
 *                                 body, playing its own clips as they are (no retarget); &testclip=<its clip> plays that
 *                                 clip under the requested clip's name, so it gets the same treadmill speed
 * window.__booth: seek(t) pauses at clip time t and renders; pos(bones); set({...}) changes any option; metrics() returns
 * the foot measurements per body; ready once loaded.
 */
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { applyLegYaw, directionalWeights, type DirectionalSet } from '../game/anim/DirectionalBlend';
import { SURVIVOR_WALK_DIRS, ZOMBIE_RUN_DIRS, ZOMBIE_WALK_DIRS } from '../game/anim/sets';
import { hipHeight, retargetUal2, UAL2_CAL, ual2Speed } from '../game/anim/Ual2';
import { FootLock } from '../game/FootLock';
import { measureGait, type Gait } from '../game/Gait';
import { retargetClips } from '../game/Rig';
import { SURVIVORS, UAL_SKELETON } from '../game/survivors';

const ZOMBIES = ['01_schoolgirl', '02_police', '03_clown', '04_fat_brute', '05_punk', '06_ghost_girl', '07_hoodie', '08_doctor',
  '09_soldier', '10_hulk', '11_tentacle', '12_beast', '13_nurse', '14_hardhat', '15_schoolgirl_b'];
const SURV = SURVIVORS.map((s) => ({ id: s.id, file: s.model.replace(/^.*\/|\.glb$/g, ''), def: s }));
const ZOMBIE_STYLES = ['Walk', 'Run', 'Sprint', 'Walk_LimpL', 'Walk_LimpR', 'Walk_DragL', 'Walk_DragR', 'Walk_Drunk', 'Walk_Stiff', 'Walk_WildArms', 'Walk_Bent', 'Walk_Depressed'];

// ------------------------------------------------------------------ options (URL, then the panel)
const q = new URLSearchParams(location.search);
const opt = {
  model: q.get('model') ?? '09_soldier',
  clip: q.get('clip') ?? 'Walk',
  clipB: q.get('clipB') ?? '',
  compare: q.get('compare') === '1',
  blend: Number(q.get('blend') ?? 0),
  fade: Number(q.get('fade') ?? 0.3),
  mode: (q.get('mode') ?? 'clip') as 'clip' | 'direction',
  angle: Number(q.get('angle') ?? 0),
  orbit: q.get('orbit') === '1',
  path: (q.get('path') ?? 'free') as 'free' | 'circle' | 'treadmill',
  base: q.get('base') ?? 'Walk',
  cadence: Number(q.get('cadence') ?? 1),
  /** Travel speed against the calibrated one (1): a calibration probe; the slide is least at the true speed. */
  travel: Number(q.get('travel') ?? 1),
  src: (q.get('src') ?? 'library') as 'library' | 'shipped',
  rate: Number(q.get('speed') ?? q.get('rate') ?? 1),
  view: q.get('view') ?? '34',
  inplace: q.get('inplace') !== '0',
  rm: q.get('rm') === '1',
  skeleton: q.get('skeleton') === '1',
  xray: q.get('xray') === '1',
  footlock: q.get('footlock') === '1',
  paused: false,
};
const ANIM = q.get('anim');
/** A test asset's own clip that stands in for the requested clip (see ?model=test:...). */
const TESTCLIP = q.get('testclip');

// ------------------------------------------------------------------ scene
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x07080b);
scene.fog = new THREE.FogExp2(0x07080b, 0.035);
scene.add(new THREE.HemisphereLight(0x8fa6c8, 0x2a2018, 1.4));
// warm key from front-left above; a directional light so a line-up of 19 is lit evenly (its shadow box fits the stage)
const key = new THREE.DirectionalLight(0xffd2a0, 4.5);
key.position.set(-4, 9, 7); key.castShadow = true; key.shadow.mapSize.set(4096, 4096); key.shadow.bias = -0.0004;
scene.add(key, key.target);
function fitKey(w: number, d: number) {
  const c = key.shadow.camera, r = Math.max(4, w / 2 + 2, d / 2 + 2);
  c.left = -r; c.right = r; c.top = r; c.bottom = -r; c.near = 0.5; c.far = 40; c.updateProjectionMatrix();
}
const rim = new THREE.DirectionalLight(0x7fb2ff, 3.5); // cold back rim
rim.position.set(2, 3, -4); scene.add(rim);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.MeshStandardMaterial({ color: 0x24262b, roughness: 0.92 }));
ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
const grid = new THREE.GridHelper(80, 160, 0x3a3e46, 0x2c2f35); (grid.material as THREE.Material).opacity = 0.35; (grid.material as THREE.Material).transparent = true;
grid.position.y = 0.001; scene.add(grid);
const camera = new THREE.PerspectiveCamera(35, innerWidth / innerHeight, 0.05, 200);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const cache = new Map<string, Promise<GLTF>>();
const load = (p: string) => {
  const url = p.startsWith('/') || p.startsWith('..') ? p : `/assets/${p}`;
  if (!cache.has(url)) cache.set(url, loader.loadAsync(url));
  return cache.get(url)!;
};
const libFile = (rm: boolean) => (opt.src === 'shipped' && !rm ? 'models/anim/ual2_clips.glb' : `/__ual2lib/UAL2${rm ? '_RM' : ''}.glb`);

// ------------------------------------------------------------------ bodies
const SPREAD = 1.5, ROW = 2.6, TRAIL = 900, COLS = 8;
const _v = new THREE.Vector3(), _w = new THREE.Vector3();

interface FootStat { prev: THREE.Vector3; prevT: THREE.Vector3; has: boolean; planted: boolean; samples: { t: number; v: number }[]; plantedT: number; totalT: number; marker: THREE.Mesh }

class Body {
  readonly root = new THREE.Group();
  model!: THREE.Object3D;
  mixer!: THREE.AnimationMixer;
  own = new Map<string, THREE.AnimationClip>();
  private retargeted = new Map<string, THREE.AnimationClip>();
  hips = 0.92;
  scale = 1;
  feet!: FootLock;
  bones: Record<string, THREE.Object3D> = {};
  helper!: THREE.SkeletonHelper;
  trail: THREE.Line;
  private trailPts: THREE.Vector3[] = [];
  /** Treadmill: the hips' slow drift away from the slot (low-passed), taken off so the loop's own sway stays. */
  readonly drift = new THREE.Vector3();
  /** Clip mode with FootLock: distance really walked from the slot. */
  readonly walked = new THREE.Vector3();
  readonly stats: [FootStat, FootStat];
  /** Distance travelled on the treadmill (added to measured positions so in-place feet are judged moving). */
  readonly virtual = new THREE.Vector3();
  /** Directional mode: shared stride phase and measured forward gaits. */
  strideP = 0;
  legYaw = 0;
  gaits = new Map<string, Gait>();
  label = '';
  slot = new THREE.Vector3();
  materials: THREE.Material[] = [];

  constructor(readonly kind: 'zombie' | 'survivor', readonly id: string, private gltf: GLTF) {
    this.model = SkeletonUtils.clone(gltf.scene);
    this.model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.castShadow = true; m.frustumCulled = false;
        // own materials, so x-ray on one body leaves the shared template alone
        m.material = Array.isArray(m.material) ? m.material.map((x) => x.clone()) : m.material.clone();
        this.materials.push(...(Array.isArray(m.material) ? m.material : [m.material]));
      }
      if ((o as THREE.Bone).isBone) this.bones[o.name] = o;
    });
    this.root.add(this.model);
    scene.add(this.root);
    this.mixer = new THREE.AnimationMixer(this.model);
    for (const c of gltf.animations) this.own.set(c.name.replace(/\.\d+$/, ''), c);
    // a test asset: its chosen clip plays under the requested clip's name (the treadmill speed is looked up by name)
    if (id.startsWith('test:') && TESTCLIP && this.own.has(TESTCLIP) && opt.clip !== TESTCLIP) {
      const c = this.own.get(TESTCLIP)!.clone(); c.name = opt.clip; this.own.set(opt.clip, c);
    }
    this.hips = hipHeight(gltf.scene);
    this.feet = new FootLock(this.model, ['foot_l', 'foot_r'], ['ball_l', 'ball_r'], 0, 1);
    this.helper = new THREE.SkeletonHelper(this.model);
    (this.helper.material as THREE.LineBasicMaterial).depthTest = false;
    this.helper.renderOrder = 10;
    scene.add(this.helper);
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL * 3), 3));
    tg.setDrawRange(0, 0);
    this.trail = new THREE.Line(tg, new THREE.LineBasicMaterial({ color: 0x5fd3ff }));
    this.trail.frustumCulled = false;
    scene.add(this.trail);
    const marker = (c: number) => { const m = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8), new THREE.MeshBasicMaterial({ color: c, depthTest: false })); m.renderOrder = 11; scene.add(m); return m; };
    const stat = (): FootStat => ({ prev: new THREE.Vector3(), prevT: new THREE.Vector3(), has: false, planted: false, samples: [], plantedT: 0, totalT: 0, marker: marker(0x888888) });
    this.stats = [stat(), stat()];
  }

  get template() { return this.gltf.scene; }

  /** A clip by name: the body's own, UAL1, or UAL2 (library or shipped; root motion from UAL2_RM.glb). */
  async clip(name: string, rm = false): Promise<THREE.AnimationClip | null> {
    if (!name) return null;
    // a zombie's baked clip, unless root motion is asked for and UAL2 has the clip (the baked ones are in place)
    if (this.own.has(name) && !(rm && (await isUal2(name)))) return this.own.get(name)!;
    const key = `${rm ? 'rm' : opt.src}:${name}`;
    if (this.retargeted.has(key)) return this.retargeted.get(key)!;
    const twist = this.kind === 'survivor' ? UAL_SKELETON.twist : undefined;
    const aim = this.kind === 'survivor' ? UAL_SKELETON.aim : undefined;
    let out: THREE.AnimationClip | null = null;
    if (await isUal2(name)) {
      const src = await load(libFile(rm));
      out = retargetUal2(src, this.template, [name], twist, aim).get(name) ?? null;
    } else {
      // UAL1 (and the survivors' select clips): the zombies share the skeleton, so they can play these too
      for (const f of ['models/player/ual1.glb', 'models/player/ual2_select.glb']) {
        const src = await load(f);
        const c = src.animations.find((a) => a.name.replace(/\.\d+$/, '') === name);
        const ref = src.animations.find((a) => a.name.replace(/\.\d+$/, '') === 'A_TPose');
        if (!c || !ref) continue;
        [out] = retargetClips({ source: src.scene, sourceRefClip: ref, clips: [c], target: SkeletonUtils.clone(this.template), map: UAL_SKELETON.retarget,
          hips: UAL_SKELETON.hips, arms: UAL_SKELETON.arms, twist, aim });
        out.name = name;
        break;
      }
    }
    if (out) this.retargeted.set(key, out);
    return out;
  }

  /** Measured gait of a forward loop on this body (the game measures its mocap / UAL1 loops the same way). */
  gait(clip: THREE.AnimationClip) {
    if (!this.gaits.has(clip.name)) {
      const g = measureGait(this.template, clip, ['foot_l', 'foot_r'], 'pelvis', ['ball_l', 'ball_r']);
      if (g) this.gaits.set(clip.name, g);
    }
    return this.gaits.get(clip.name);
  }

  place(x: number, z: number) {
    this.slot.set(x, 0, z);
    this.root.position.copy(this.slot);
    this.root.rotation.set(0, 0, 0);
    this.resetMeasure();
  }

  resetMeasure() {
    this.trailPts.length = 0;
    this.trail.geometry.setDrawRange(0, 0);
    this.virtual.set(0, 0, 0);
    this.drift.set(0, 0, 0);
    this.walked.set(0, 0, 0);
    this.feet.reset();
    for (const s of this.stats) { s.has = false; s.planted = false; s.samples.length = 0; s.plantedT = s.totalT = 0; }
  }

  addTrail(p: THREE.Vector3) {
    const last = this.trailPts.at(-1);
    if (last && last.distanceToSquared(p) < 1e-4) return;
    this.trailPts.push(p.clone().setY(0.01));
    if (this.trailPts.length > TRAIL) this.trailPts.shift();
    const a = this.trail.geometry.getAttribute('position') as THREE.BufferAttribute;
    this.trailPts.forEach((q, i) => a.setXYZ(i, q.x, q.y, q.z));
    a.needsUpdate = true;
    this.trail.geometry.setDrawRange(0, this.trailPts.length);
  }

  /**
   * Foot sliding: called after the pose is final (animation, leg yaw, FootLock). `bodySpeed`: the body's ground speed
   * (m/s); the treadmill distance is added so in-place feet are judged against the ground they would cross.
   */
  measure(dt: number, bodySpeed: number, now: number) {
    if (dt <= 0) return;
    const still = Math.max(0.35, 0.6 * bodySpeed);
    for (let i = 0; i < 2; i++) {
      const s = this.stats[i], leg = this.feet.legs[i];
      const A = leg.foot.getWorldPosition(_v).add(this.virtual), T = leg.toe.getWorldPosition(_w).add(this.virtual);
      const sc = this.root.scale.x;
      if (s.has) {
        const vA = Math.hypot(A.x - s.prev.x, A.z - s.prev.z) / dt, vT = Math.hypot(T.x - s.prevT.x, T.z - s.prevT.z) / dt;
        const ballDown = T.y < (leg.restToe + 0.025) * sc && vT < still;
        const ankleDown = A.y < (leg.restAnkle + 0.03) * sc && vA < still;
        const planted = ballDown || ankleDown;
        s.totalT += dt;
        if (planted) {
          s.plantedT += dt;
          // the frame a foot lands eases in: it is not counted
          if (s.planted) s.samples.push({ t: now, v: ballDown ? vT : vA });
        }
        s.planted = planted;
        const v = planted ? (ballDown ? vT : vA) : 0;
        (s.marker.material as THREE.MeshBasicMaterial).color.setHex(!planted ? 0x777777 : v > 0.15 ? 0xff3b30 : v > 0.06 ? 0xffb020 : 0x34d058);
      }
      s.marker.position.copy(T).sub(this.virtual).setY(0.02);
      s.prev.copy(A); s.prevT.copy(T); s.has = true;
      while (s.samples.length && now - s.samples[0].t > 4) s.samples.shift();
    }
  }

  footReport() {
    return this.stats.map((s) => {
      const v = s.samples.map((x) => x.v).sort((a, b) => a - b);
      const at = (p: number) => (v.length ? v[Math.min(v.length - 1, Math.floor(v.length * p))] * 100 : 0);
      return { planted: s.totalT ? s.plantedT / s.totalT : 0, med: at(0.5), p90: at(0.9), n: v.length };
    });
  }

  setXray(on: boolean) {
    for (const m of this.materials) { m.transparent = on; m.opacity = on ? 0.28 : 1; m.depthWrite = !on; m.needsUpdate = true; }
  }

  dispose() {
    scene.remove(this.root, this.helper, this.trail, ...this.stats.map((s) => s.marker));
    this.mixer.stopAllAction();
  }
}

let ual2Names: Set<string> | null = null;
async function isUal2(name: string) {
  if (!ual2Names) {
    // the library's clip list (all 134), or the shipped file's when the library route is unavailable
    try { ual2Names = new Set((await load('/__ual2lib/UAL2.glb')).animations.map((c) => c.name)); }
    catch { ual2Names = new Set((await load('models/anim/ual2_clips.glb')).animations.map((c) => c.name)); }
  }
  return ual2Names.has(name);
}

// ------------------------------------------------------------------ state
let bodies: Body[] = [];
let rowB: Body[] = [];
const actions = new Map<Body, { a?: THREE.AnimationAction; b?: THREE.AnimationAction }>();
let clipInfo = '';
let now = 0;

function resolveModels(spec: string) {
  const out: { kind: 'zombie' | 'survivor'; id: string; file: string }[] = [];
  for (const tok of spec.split(',').map((s) => s.trim()).filter(Boolean)) {
    if (tok === 'zombies' || tok === 'all') out.push(...ZOMBIES.map((z) => ({ kind: 'zombie' as const, id: z, file: `models/zombies/${z}.glb` })));
    if (tok === 'survivors' || tok === 'all') out.push(...SURV.map((s) => ({ kind: 'survivor' as const, id: s.id, file: s.def.model })));
    const z = ZOMBIES.find((x) => x === tok || x.slice(3) === tok);
    if (z) out.push({ kind: 'zombie', id: z, file: `models/zombies/${z}.glb` });
    if (tok.startsWith('test:')) { const f = tok.slice(5); out.push({ kind: 'survivor', id: `test:${f.split('/').pop()!.replace(/\.glb$/, '')}`, file: f }); continue; }
    const s = SURV.find((x) => x.id === tok || x.file === tok);
    if (s) out.push({ kind: 'survivor', id: s.id, file: s.def.model });
  }
  return out.length ? out : [{ kind: 'zombie' as const, id: '09_soldier', file: 'models/zombies/09_soldier.glb' }];
}

async function buildBodies() {
  for (const b of [...bodies, ...rowB]) b.dispose();
  bodies = []; rowB = []; actions.clear();
  const list = resolveModels(opt.model);
  const make = async (rows: number) => {
    const out: Body[] = [];
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      const b = new Body(m.kind, m.id, await load(m.file));
      b.label = m.id;
      out.push(b);
    }
    // a grid of up to COLS a row; clip B's set goes behind clip A's
    const cols = Math.min(COLS, list.length), gridRows = Math.ceil(list.length / cols);
    const cx = ((cols - 1) * SPREAD) / 2;
    out.forEach((b, i) => b.place((i % cols) * SPREAD - cx, -(rows * gridRows + Math.floor(i / cols)) * ROW));
    return out;
  };
  bodies = await make(0);
  if (opt.compare && opt.mode === 'clip' && opt.clipB) rowB = await make(1);
  frameCamera();
}

function frameCamera() {
  const n = Math.max(1, bodies.length), cols = Math.min(COLS, n);
  const rows = Math.ceil(n / cols) * (rowB.length ? 2 : 1);
  const width = (cols - 1) * SPREAD + 1.4, depth = (rows - 1) * ROW;
  fitKey(width, depth);
  key.target.position.set(0, 0, -depth / 2); key.position.set(-4, 9, 7 - depth / 2);
  const views: Record<string, [number, number, number]> = { '34': [0.62, 0.32, 0.86], side: [1, 0.25, 0], front: [0, 0.27, 1], back: [0, 0.3, -1], top: [0.01, 1, 0.12] };
  const dir = new THREE.Vector3(...(views[opt.view] ?? views['34'])).normalize();
  const dist = Math.max(4.4, width * 1.25 + depth * 0.6) * (opt.mode === 'direction' && opt.path !== 'treadmill' ? 1.6 : 1);
  const target = new THREE.Vector3(0, 0.95, -depth / 2);
  camera.position.copy(target).addScaledVector(dir, dist);
  controls.target.copy(target);
  controls.update();
  hasMid = false;
}

/** (Re)start clip mode on every body. */
async function startClips() {
  clipInfo = '';
  for (const [i, set] of [bodies, rowB].entries()) {
    for (const b of set) {
      b.mixer.stopAllAction();
      b.resetMeasure();
      b.root.position.copy(b.slot); b.root.rotation.set(0, 0, 0);
      const extra = ANIM ? (await load(ANIM)).animations : [];
      const nameA = i === 0 ? opt.clip : opt.clipB;
      const ca = extra.find((c) => c.name === nameA) ?? await b.clip(nameA, opt.rm);
      if (!ca) { clipInfo += `<br><i>${b.label}: no ${nameA} (a zombie's own clip; survivors have only UAL1 / UAL2)</i>`; continue; }
      const a = b.mixer.clipAction(ca); a.reset().play(); a.timeScale = opt.rate;
      a.time = opt.inplace && !opt.rm && i === 0 ? (bodies.indexOf(b) * 0.37) % ca.duration : 0;
      let bAct: THREE.AnimationAction | undefined;
      if (i === 0 && !opt.compare && opt.clipB) {
        const cb = extra.find((c) => c.name === opt.clipB) ?? await b.clip(opt.clipB, opt.rm);
        if (cb) { bAct = b.mixer.clipAction(cb); bAct.reset().play(); bAct.timeScale = opt.rate; }
      }
      actions.set(b, { a, b: bAct });
      applyBlend(b);
    }
  }
}

function applyBlend(b: Body) {
  const s = actions.get(b);
  if (!s?.a) return;
  const w = s.b ? opt.blend : 0;
  s.a.setEffectiveWeight(1 - w);
  s.b?.setEffectiveWeight(w);
}

/** Transition test: crossfade every body from A to B over opt.fade seconds. */
async function transition() {
  if (!opt.clipB) return;
  for (const b of bodies) {
    const cb = await b.clip(opt.clipB, opt.rm);
    const s = actions.get(b);
    if (!cb || !s?.a) continue;
    const nb = b.mixer.clipAction(cb);
    nb.reset().setEffectiveWeight(1).play(); nb.timeScale = opt.rate;
    s.a.crossFadeTo(nb, opt.fade, false);
    actions.set(b, { a: nb });
  }
}

// ------------------------------------------------------------------ direction mode
interface DirState { set: DirectionalSet; clips: Map<string, THREE.AnimationClip>; acts: Map<string, THREE.AnimationAction>; info: string }
const dirState = new Map<Body, DirState>();
const weights = new Map<string, number>();

async function startDirection() {
  dirState.clear();
  for (const b of bodies) {
    b.mixer.stopAllAction();
    b.resetMeasure();
    b.root.position.copy(b.slot); b.root.rotation.set(0, 0, 0);
    const zombie = b.kind === 'zombie';
    const fwd = zombie ? (b.own.has(opt.base) ? opt.base : 'Walk') : 'Walk_Loop';
    const dirs = zombie ? (fwd === 'Run' ? ZOMBIE_RUN_DIRS : ZOMBIE_WALK_DIRS) : SURVIVOR_WALK_DIRS;
    const set: DirectionalSet = { F: fwd, ...dirs };
    const clips = new Map<string, THREE.AnimationClip>();
    const acts = new Map<string, THREE.AnimationAction>();
    for (const n of new Set(Object.values(set))) {
      const c = await b.clip(n as string);
      if (!c) continue;
      clips.set(n as string, c);
      const a = b.mixer.clipAction(c); a.play(); a.timeScale = 0; a.setEffectiveWeight(0);
      acts.set(n as string, a);
    }
    dirState.set(b, { set, clips, acts, info: '' });
  }
}

/** One loop's no-slide speed on this body (m/s) and left-foot phase. */
function loopGait(b: Body, name: string, clip: THREE.AnimationClip) {
  if (UAL2_CAL[name]?.footSpeed) return { speed: ual2Speed(name, b.hips, b.root.scale.x), phase: UAL2_CAL[name].phase ?? 0 };
  const g = b.gait(clip);
  return { speed: g ? g.speed * b.root.scale.x : 1, phase: g?.phase ?? 0 };
}

function updateDirection(b: Body, dt: number) {
  const st = dirState.get(b);
  if (!st) return 0;
  const t = now * opt.rate;
  const angle = THREE.MathUtils.degToRad(opt.orbit ? ((t * 30) % 360) - 180 : opt.angle);
  // circle: walk round a post 2.5 m away while facing it; the travel angle relative to the facing is the panel's angle
  // (90 = round to the left), so the facing follows the post and the legs show the blend
  // All loops share one stride phase, so they play at one normalised rate r and a loop's feet cross its cycle length
  // (speed x duration) per loop. The weights depend only on the ratio of those lengths, so they are set from the
  // lengths, r is the weighted blend of the loops' own rates, and the body moves at the blend's length along the travel
  // times r. Cadence plays everything faster and moves the body faster with it (the game's runners), never adding slide.
  const cycleOf = (n: string) => { const c = st.clips.get(n); return c ? loopGait(b, n, c).speed * c.duration : 0; };
  const { legYaw, main, speed: perLoop } = directionalWeights(angle, st.set, weights, cycleOf);
  let rate = 0;
  for (const [n, w] of weights) { const c = st.clips.get(n); if (c) rate += w / c.duration; }
  rate *= opt.cadence;
  const speed = perLoop * rate * opt.travel;
  b.strideP = (b.strideP + rate * dt) % 1;
  for (const [n, a] of st.acts) {
    const w = weights.get(n) ?? 0;
    a.setEffectiveWeight(w);
    const g = loopGait(b, n, st.clips.get(n)!);
    a.time = ((b.strideP + g.phase) % 1) * a.getClip().duration;
  }
  // travel
  const yaw = b.root.rotation.y;
  const dir = _v.set(Math.sin(yaw + angle), 0, Math.cos(yaw + angle));
  if (opt.path === 'treadmill') b.virtual.addScaledVector(dir, speed * dt);
  else if (opt.path === 'free') {
    b.root.position.addScaledVector(dir, speed * dt);
    if (b.root.position.distanceTo(b.slot) > 5) { b.root.position.copy(b.slot); b.resetMeasure(); }
  } else {
    // circle round a post at the slot's left, facing it
    const post = _w.copy(b.slot).add(new THREE.Vector3(-2.5, 0, 0));
    b.root.position.addScaledVector(dir, speed * dt);
    const to = post.clone().sub(b.root.position).setY(0);
    const r = to.length();
    if (r > 1e-3) { b.root.position.addScaledVector(to.normalize(), r - 2.5); b.root.rotation.y = Math.atan2(to.x, to.z); }
  }
  st.info = `${main} · legs ${THREE.MathUtils.radToDeg(legYaw).toFixed(0)}° · ${speed.toFixed(2)} m/s`;
  b.legYaw = legYaw;
  return speed;
}

// ------------------------------------------------------------------ panel
const panel = document.getElementById('panel')!;
const readout = document.getElementById('readout')!;
const cap = document.getElementById('cap')!;
let clipNames: string[] = [];

async function buildPanel() {
  const own = new Set<string>();
  for (const b of bodies) for (const n of b.own.keys()) own.add(n);
  let lib: string[] = [];
  try { lib = (await load(libFile(false))).animations.map((c) => c.name); } catch { lib = []; }
  const ual1 = (await load('models/player/ual1.glb')).animations.map((c) => c.name.replace(/\.\d+$/, ''));
  const newSet = new Set(Object.keys(UAL2_CAL));
  clipNames = [...own, ...lib, ...ual1];
  const options = (sel: string, blank = false) => {
    const group = (label: string, names: string[]) => names.length ? `<optgroup label="${label}">${names.map((n) => `<option ${n === sel ? 'selected' : ''}>${n}</option>`).join('')}</optgroup>` : '';
    return (blank ? `<option value="" ${sel ? '' : 'selected'}>(none)</option>` : '')
      + group('zombie clips (baked)', [...own].sort())
      + group('UAL2 gameplay set', lib.filter((n) => newSet.has(n)))
      + group(`UAL2 (${opt.src})`, lib.filter((n) => !newSet.has(n)))
      + group('UAL1 (survivors)', ual1);
  };
  const bodyOpts = ['zombies', 'survivors', 'all', ...ZOMBIES, ...SURV.map((s) => s.id)];
  panel.innerHTML = `
    <label>bodies <select id="o-model">${bodyOpts.map((n) => `<option ${n === opt.model ? 'selected' : ''}>${n}</option>`).join('')}${bodyOpts.includes(opt.model) ? '' : `<option selected>${opt.model}</option>`}</select></label>
    <label>mode <select id="o-mode"><option ${opt.mode === 'clip' ? 'selected' : ''}>clip</option><option ${opt.mode === 'direction' ? 'selected' : ''}>direction</option></select>
      <select id="o-src"><option ${opt.src === 'library' ? 'selected' : ''}>library</option><option ${opt.src === 'shipped' ? 'selected' : ''}>shipped</option></select></label>
    <fieldset id="f-clip"><legend>clip</legend>
      <label>A <select id="o-clip">${options(opt.clip)}</select></label>
      <label>B <select id="o-clipB">${options(opt.clipB, true)}</select></label>
      <label><input type="checkbox" id="o-compare" ${opt.compare ? 'checked' : ''}> B on a second row</label>
      <label>A↔B <input type="range" id="o-blend" min="0" max="1" step="0.01" value="${opt.blend}"></label>
      <label>fade <input type="number" id="o-fade" min="0" max="2" step="0.05" value="${opt.fade}"> s <button id="o-trans">A → B</button></label>
      <label><input type="checkbox" id="o-inplace" ${opt.inplace ? 'checked' : ''}> treadmill</label>
      <label>time <input type="range" id="o-time" min="0" max="1" step="0.001" value="0"></label>
    </fieldset>
    <fieldset id="f-dir"><legend>direction</legend>
      <label>angle <input type="range" id="o-angle" min="-180" max="180" step="1" value="${opt.angle}"> <span id="v-angle">${opt.angle}°</span></label>
      <label><input type="checkbox" id="o-orbit" ${opt.orbit ? 'checked' : ''}> sweep round</label>
      <label>path <select id="o-path">${['free', 'circle', 'treadmill'].map((p) => `<option ${p === opt.path ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
      <label>zombie forward <select id="o-base">${ZOMBIE_STYLES.map((s) => `<option ${s === opt.base ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
      <label>cadence <input type="range" id="o-cadence" min="0.6" max="1.8" step="0.05" value="${opt.cadence}"> <span id="v-cadence">${opt.cadence}</span></label>
      <label title="travel speed against the calibrated speed: the slide is least at the true speed">travel × <input type="range" id="o-travel" min="0.5" max="1.5" step="0.01" value="${opt.travel}"> <span id="v-travel">${opt.travel}</span></label>
    </fieldset>
    <fieldset><legend>playback & debug</legend>
      <label>rate <input type="range" id="o-rate" min="0" max="2" step="0.05" value="${opt.rate}"> <span id="v-rate">${opt.rate}</span></label>
      <label><button id="o-pause">${opt.paused ? 'play' : 'pause'}</button> <button id="o-back">◀ frame</button> <button id="o-step">frame ▶</button></label>
      <label><input type="checkbox" id="o-rm" ${opt.rm ? 'checked' : ''}> root motion (UAL2_RM)</label>
      <label><input type="checkbox" id="o-skeleton" ${opt.skeleton ? 'checked' : ''}> skeleton</label>
      <label><input type="checkbox" id="o-xray" ${opt.xray ? 'checked' : ''}> x-ray</label>
      <label><input type="checkbox" id="o-footlock" ${opt.footlock ? 'checked' : ''}> FootLock (as in game)</label>
      <label>view <select id="o-view">${['34', 'side', 'front', 'back', 'top'].map((v) => `<option ${v === opt.view ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    </fieldset>`;
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const on = (id: string, ev: string, f: (el: HTMLInputElement) => void) => $(id).addEventListener(ev, (e) => f(e.target as HTMLInputElement));
  on('o-model', 'change', (e) => void set({ model: e.value }));
  on('o-mode', 'change', (e) => void set({ mode: e.value as 'clip' | 'direction' }));
  on('o-src', 'change', (e) => void set({ src: e.value as 'library' | 'shipped' }));
  on('o-clip', 'change', (e) => void set({ clip: e.value }));
  on('o-clipB', 'change', (e) => void set({ clipB: e.value }));
  on('o-compare', 'change', (e) => void set({ compare: e.checked }));
  on('o-blend', 'input', (e) => { opt.blend = +e.value; for (const b of bodies) applyBlend(b); });
  on('o-fade', 'change', (e) => { opt.fade = +e.value; });
  $('o-trans').addEventListener('click', () => void transition());
  on('o-inplace', 'change', (e) => void set({ inplace: e.checked }));
  on('o-time', 'input', (e) => seekNorm(+e.value));
  on('o-angle', 'input', (e) => { opt.angle = +e.value; $('v-angle').textContent = `${opt.angle}°`; for (const b of bodies) b.resetMeasure(); });
  on('o-orbit', 'change', (e) => { opt.orbit = e.checked; });
  on('o-path', 'change', (e) => void set({ path: e.value as 'free' | 'circle' | 'treadmill' }));
  on('o-base', 'change', (e) => void set({ base: e.value }));
  on('o-cadence', 'input', (e) => { opt.cadence = +e.value; $('v-cadence').textContent = e.value; });
  on('o-travel', 'input', (e) => { opt.travel = +e.value; $('v-travel').textContent = e.value; for (const b of bodies) b.resetMeasure(); });
  on('o-rate', 'input', (e) => { opt.rate = +e.value; $('v-rate').textContent = e.value; for (const s of actions.values()) { if (s.a) s.a.timeScale = opt.rate; if (s.b) s.b.timeScale = opt.rate; } });
  $('o-pause').addEventListener('click', () => { opt.paused = !opt.paused; $('o-pause').textContent = opt.paused ? 'play' : 'pause'; });
  $('o-step').addEventListener('click', () => step(1 / 30));
  $('o-back').addEventListener('click', () => step(-1 / 30));
  on('o-rm', 'change', (e) => void set({ rm: e.checked }));
  on('o-skeleton', 'change', (e) => { opt.skeleton = e.checked; });
  on('o-xray', 'change', (e) => { opt.xray = e.checked; for (const b of [...bodies, ...rowB]) b.setXray(opt.xray); });
  on('o-footlock', 'change', (e) => { opt.footlock = e.checked; for (const b of bodies) b.resetMeasure(); });
  on('o-view', 'change', (e) => { opt.view = e.value; frameCamera(); });
  $<HTMLElement>('f-clip').style.display = opt.mode === 'clip' ? '' : 'none';
  $<HTMLElement>('f-dir').style.display = opt.mode === 'direction' ? '' : 'none';
}

/** Change options; rebuilds what needs rebuilding. A failure (a clip file not built yet) is shown, not thrown. */
async function set(o: Partial<typeof opt>) {
  try { await apply(o); } catch (e) {
    console.warn(e);
    cap.innerHTML += `<br><i style="color:#ff6b5f">${opt.src === 'shipped' ? 'models/anim/ual2_clips.glb is not built yet (node scripts/anim/extract-ual2.mjs)' : String(e)}</i>`;
  }
}
async function apply(o: Partial<typeof opt>) {
  const prev = { ...opt };
  Object.assign(opt, o);
  const url = new URL(location.href);
  for (const [k, v] of Object.entries(o)) url.searchParams.set(k, typeof v === 'boolean' ? (v ? '1' : '0') : String(v));
  history.replaceState(null, '', url);
  if (opt.model !== prev.model || opt.compare !== prev.compare || (opt.compare && opt.clipB !== prev.clipB) || opt.mode !== prev.mode) await buildBodies();
  for (const b of [...bodies, ...rowB]) b.setXray(opt.xray);
  if (opt.mode === 'clip') await startClips(); else await startDirection();
  await buildPanel();
}

/** Pause every body at a fraction of its clip (the scrubber), or at clip time t in seconds (__booth.seek). */
function seekNorm(u: number) { seekWith((a) => u * a.getClip().duration); }
function seekTime(t: number) { seekWith((a) => Math.min(t, a.getClip().duration)); }
function seekWith(at: (a: THREE.AnimationAction) => number) {
  opt.paused = true;
  for (const s of actions.values()) for (const a of [s.a, s.b]) if (a) a.time = at(a);
  for (const b of [...bodies, ...rowB]) b.mixer.update(0);
  pose(0);
  renderer.render(scene, camera);
}

function step(dt: number) {
  opt.paused = true;
  for (const s of actions.values()) {
    for (const a of [s.a, s.b]) if (a) a.time = THREE.MathUtils.euclideanModulo(a.time + dt * Math.sign(a.timeScale || 1), a.getClip().duration);
  }
  if (opt.mode === 'direction') { now += dt; for (const b of bodies) updateDirection(b, dt); }
  for (const b of [...bodies, ...rowB]) b.mixer.update(0);
  pose(Math.abs(dt));
  renderer.render(scene, camera);
}

/** Everything after the mixer: treadmill, leg yaw, FootLock, the root-motion trail and the foot measurement. */
function pose(dt: number, speeds?: Map<Body, number>) {
  for (const b of [...bodies, ...rowB]) {
    b.root.updateMatrixWorld(true);
    const hips = b.bones.pelvis;
    if (opt.mode === 'clip' && opt.inplace && !opt.rm && hips) {
      // treadmill: keep the hips over the body's spot. Only their slow drift is taken off (clips that travel, such as
      // lunges); pinning them every frame would remove the loop's own sway and show it as foot sliding.
      const off = hips.getWorldPosition(_v).sub(b.root.position).setY(0);
      if (b.drift.lengthSq() === 0) b.drift.copy(off); else if (dt > 0) b.drift.lerp(off, 1 - Math.exp(-dt / 0.8));
      b.root.position.set(b.slot.x - b.drift.x, 0, b.slot.z - b.drift.z);
      b.root.updateMatrixWorld(true);
    }
    const legYaw = opt.mode === 'direction' ? b.legYaw : 0;
    if (opt.mode === 'direction' && hips) {
      applyLegYaw(hips, [b.bones.spine_01, b.bones.spine_02, b.bones.spine_03], legYaw);
    }
    const speed = speeds?.get(b) ?? clipSpeed(b);
    // treadmill distance for in-place loops in clip mode, from the clip's calibrated (or measured) speed and heading
    if (opt.mode === 'clip' && dt > 0 && !opt.rm && speed > 0) {
      const name = actions.get(b)?.a?.getClip().name ?? '';
      const h = THREE.MathUtils.degToRad(UAL2_CAL[name]?.heading ?? 0);
      const step = _w.set(Math.sin(h), 0, Math.cos(h)).applyQuaternion(b.root.quaternion).multiplyScalar(speed * dt);
      if (opt.footlock) {
        // FootLock pins feet in the world, so it needs the body to really travel: walk it, and bring it back after 3 m
        b.walked.add(step);
        if (b.walked.length() > 3) { b.walked.set(0, 0, 0); b.resetMeasure(); }
        b.root.position.add(b.walked);
        b.root.updateMatrixWorld(true);
      } else b.virtual.add(step);
    }
    if (opt.footlock && dt > 0) {
      const fwd = _w.set(0, 0, 1).applyAxisAngle(_v.set(0, 1, 0), b.root.rotation.y + legYaw);
      b.feet.update(dt, true, 0, fwd, b.root.scale.x, speed);
    }
    if (hips) b.addTrail(hips.getWorldPosition(_v));
    b.helper.visible = opt.skeleton;
    b.measure(dt, speed, now);
  }
}

/** Ground speed an in-place clip stands for (m/s): UAL2 calibration, or the measured gait of a baked loop. */
function clipSpeed(b: Body) {
  if (opt.mode !== 'clip' || opt.rm) return 0;
  const c = actions.get(b)?.a?.getClip();
  if (!c) return 0;
  if (UAL2_CAL[c.name]?.footSpeed) return ual2Speed(c.name, b.hips, b.root.scale.x) * Math.abs(opt.rate);
  if (/^(Walk|Run|Sprint)(_|$)/.test(c.name) || /_Loop$/.test(c.name)) { const g = b.gait(c); return g ? g.speed * Math.abs(opt.rate) : 0; }
  return 0;
}

/** Bodies that really travel (free path, circle, FootLock walks): the camera keeps their middle in view. */
const _mid = new THREE.Vector3(), _lastMid = new THREE.Vector3();
let hasMid = false;
function follow() {
  const all = [...bodies, ...rowB];
  if (!all.length) return;
  _mid.set(0, 0, 0);
  for (const b of all) _mid.add(b.root.position);
  _mid.divideScalar(all.length);
  if (hasMid) {
    _v.subVectors(_mid, _lastMid);
    camera.position.add(_v);
    controls.target.add(_v);
  }
  _lastMid.copy(_mid); hasMid = true;
}

function report() {
  const rows = [...bodies, ...rowB].map((b) => {
    const [l, r] = b.footReport();
    const st = dirState.get(b);
    const a = actions.get(b)?.a;
    const what = opt.mode === 'direction' ? st?.info ?? '' : `${a?.getClip().name ?? '–'} ${a ? (a.time).toFixed(2) + ' s' : ''}`;
    const bad = Math.max(l.p90, r.p90) > 15 ? ' class="bad"' : '';
    return `<tr><td>${b.label}</td><td>${what}</td><td${bad}>${l.med.toFixed(0)} / ${l.p90.toFixed(0)}</td><td${bad}>${r.med.toFixed(0)} / ${r.p90.toFixed(0)}</td><td>${(l.planted * 100).toFixed(0)}% / ${(r.planted * 100).toFixed(0)}%</td><td>${b.feet.releases}</td></tr>`;
  }).join('');
  readout.innerHTML = `<table><tr><th>body</th><th>playing</th><th>L slide med/p90</th><th>R slide</th><th>planted L/R</th><th>lock rel.</th></tr>${rows}</table><div class="m">slide in cm/s over the last 4 s · green planted · amber 6–15 · red &gt; 15 cm/s · grey swing</div>`;
  cap.innerHTML = `<b>${opt.mode === 'clip' ? opt.clip + (opt.clipB ? (opt.compare ? ' | ' : ' ↔ ') + opt.clipB : '') : 'eight-way locomotion'}</b> · ${opt.model} · ${opt.src}${opt.rm ? ' · root motion' : ''}${opt.footlock ? ' · FootLock' : ''}${clipInfo}`;
}

// ------------------------------------------------------------------ main
async function main() {
  await buildBodies();
  for (const b of bodies) b.setXray(opt.xray);
  if (opt.mode === 'clip') await startClips(); else await startDirection();
  await buildPanel();
  const pos = (names: string[]) => Object.fromEntries(names.map((n) => {
    const o = bodies[0]?.model.getObjectByName(n);
    return [n, o ? o.getWorldPosition(new THREE.Vector3()).toArray().map((x) => +x.toFixed(3)) : null];
  }));
  const metrics = () => [...bodies, ...rowB].map((b) => ({ body: b.label, clip: actions.get(b)?.a?.getClip().name ?? null, info: dirState.get(b)?.info ?? null, feet: b.footReport(), releases: b.feet.releases }));
  const seek = (t: number) => seekTime(t);
  (window as unknown as { __booth: unknown }).__booth = { ready: true, seek, pos, set, metrics, opt, step, clips: () => clipNames };
  const timer = new THREE.Timer();
  let reportT = 0;
  renderer.setAnimationLoop(() => {
    timer.update();
    const dt = Math.min(timer.getDelta(), 1 / 20);
    controls.update();
    if (!opt.paused) {
      now += dt;
      const speeds = new Map<Body, number>();
      if (opt.mode === 'direction') for (const b of bodies) speeds.set(b, updateDirection(b, dt));
      for (const b of [...bodies, ...rowB]) b.mixer.update(opt.mode === 'direction' ? 0 : dt);
      pose(dt, opt.mode === 'direction' ? speeds : undefined);
      follow();
      const a = actions.get(bodies[0])?.a;
      const scrub = document.getElementById('o-time') as HTMLInputElement | null;
      if (a && scrub && document.activeElement !== scrub) scrub.value = String(a.time / a.getClip().duration);
    }
    if ((reportT -= dt) <= 0) { reportT = 0.25; report(); }
    renderer.render(scene, camera);
  });
}
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); });
main().catch((e) => { cap.textContent = String(e); console.error(e); });
