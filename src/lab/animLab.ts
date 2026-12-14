/**
 * Animation lab (dev only, /anim-lab.html): the survivor's third-person body before and after the animation fixes,
 * driven by the same scripted input, seen from four cameras at once on a 0.5 m grid.
 *
 *   top row:    BEFORE: the old rigged model, the old direction-only retarget and the old locomotion (one clip at a
 *               time, timeScale from fixed authored speeds, restarted on every switch, all leg counter-twist in one joint)
 *   bottom row: AFTER: the game's PlayerModel as it ships
 *
 * Query: ?survivor=engineer&raw=1 (clips only: no aim, stance, gun or hand IK)&actions=walk,jog&loop=1
 * The "before" models are copies of the pre-fix game models in qa/before-models/ (dev server only; outside public/, so never in a build).
 * Feet are measured every frame: slide = how fast the planted foot moves over the ground while it should be still.
 */
import * as THREE from 'three';
import { Assets } from '../game/Assets';
import { WEAPONS, type WeaponId } from '../game/config';
import { sampleGait } from '../game/Gait';
import { PlayerModel } from '../game/PlayerModel';
import { SurvivorAssets } from '../game/SurvivorAssets';
import { SURVIVORS, type SurvivorDef } from '../game/survivors';

const q = new URLSearchParams(location.search);
const survivor = SURVIVORS.find((d) => d.id === (q.get('survivor') ?? 'engineer')) ?? SURVIVORS[0];
const RAW = q.get('raw') === '1';
const LOOP = q.get('loop') === '1';

/** The locomotion PlayerModel had before the fixes, kept here only to show the difference. */
class LegacyModel extends PlayerModel {
  private cur: THREE.AnimationAction | null = null;
  private started = false;
  constructor() { super(); this.spineSplit = [1, 0, 0]; this.legIK = false; }

  private legacyPlay(name: 'idle' | 'walk' | 'jog' | 'sprint' | 'jump' | 'death', fade = 0.2, timeScale = 1) {
    const a = this.actions.get(name);
    if (!a) return;
    a.timeScale = timeScale;
    if (a === this.cur) return;
    a.reset().setEffectiveWeight(1).play();
    if (this.cur) this.cur.crossFadeTo(a, fade, false);
    this.cur = a;
  }

  override reset() {
    super.reset();
    this.started = false;
  }

  protected override locomotion(dt: number, s: { yaw: number; velocity: THREE.Vector3; onGround: boolean; sprinting: boolean; alive: boolean }) {
    if (!this.started) {
      for (const a of this.actions.values()) { a.stop(); a.timeScale = 1; }
      this.cur = null;
      this.started = true;
      this.mode = 'ground';
      this.legacyPlay('idle', 0);
    }
    const CLIP_SPEED = { walk: 1.4, jog: 3.4, sprint: 6.2 };
    const fwdV = -(s.velocity.x * Math.sin(s.yaw) + s.velocity.z * Math.cos(s.yaw));
    const rightV = s.velocity.x * Math.cos(s.yaw) - s.velocity.z * Math.sin(s.yaw);
    const speed = Math.hypot(fwdV, rightV);
    if (!s.alive) {
      if (this.mode !== 'dead') { this.mode = 'dead'; this.legacyPlay('death', 0.15); }
    } else if (!s.onGround) this.legacyPlay('jump', 0.15);
    else if (speed < 0.35) this.legacyPlay('idle', 0.25);
    else {
      let ang = Math.atan2(rightV, fwdV);
      const back = Math.abs(ang) > Math.PI * 0.6;
      if (back) ang = ang - Math.sign(ang) * Math.PI;
      const clip = s.sprinting ? 'sprint' : speed < 2.6 ? 'walk' : 'jog';
      const ts = THREE.MathUtils.clamp(speed / CLIP_SPEED[clip], 0.6, 1.7) * (back ? -1 : 1);
      this.legacyPlay(clip, 0.25, ts);
      this.legYaw = THREE.MathUtils.damp(this.legYaw, THREE.MathUtils.clamp(ang, -1.2, 1.2), 10, dt);
    }
    if (speed < 0.35 || !s.alive) this.legYaw = THREE.MathUtils.damp(this.legYaw, 0, 8, dt);
  }
}

// ---------------------------------------------------------------- scenes
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(1);
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.prepend(renderer.domElement);

function makeScene() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x23262c);
  scene.add(new THREE.HemisphereLight(0xdfe6ff, 0x3a3530, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(3, 6, 2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: 0.5, far: 20 });
  sun.shadow.bias = -0.0005;
  scene.add(sun, sun.target);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshStandardMaterial({ color: 0x4a4d52, roughness: 0.95 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  const grid = new THREE.GridHelper(400, 800, 0x9aa0a8, 0x6d7279);
  grid.position.y = 0.002;
  scene.add(grid);
  return { scene, sun };
}
const rows = [makeScene(), makeScene()];
const bodies: PlayerModel[] = [new LegacyModel(), new PlayerModel()];
bodies.forEach((b, i) => { b.raw = RAW; rows[i].scene.add(b.root); });

const VIEWS = ['front', 'side', 'back', 'third person'] as const;
const cams = rows.map(() => VIEWS.map(() => new THREE.PerspectiveCamera(35, 1, 0.05, 100)));

// ---------------------------------------------------------------- scripted input
const st = {
  pos: new THREE.Vector3(), yaw: 0, pitch: 0, vel: new THREE.Vector3(), vy: 0, onGround: true, sprinting: false, alive: true,
  reloadK: 0, switchK: 0, weapon: 'pistol' as WeaponId, bandaging: false,
};
let want = { fwd: 0, right: 0 };

interface Act { name: string; dur: number; weapon?: WeaponId; tick(t: number, dt: number): void }
const jumpAt = (t: number, dt: number, at: number) => { if (t >= at && t - dt < at) { st.vy = 5.2; st.onGround = false; } };
const ACTS: Act[] = [
  { name: 'idle', dur: 3, tick() { want = { fwd: 0, right: 0 }; } },
  { name: 'walk', dur: 3.5, tick() { want = { fwd: 1.4, right: 0 }; } },
  { name: 'jog', dur: 3.5, tick() { want = { fwd: 4.2, right: 0 }; } },
  { name: 'sprint', dur: 3.5, tick() { want = { fwd: 7, right: 0 }; st.sprinting = true; } },
  { name: 'backward', dur: 3.5, tick() { want = { fwd: -3, right: 0 }; } },
  { name: 'strafe', dur: 4, tick(t) { want = { fwd: 0, right: t < 2 ? 3.5 : -3.5 }; } },
  // walking pace and aiming down sights (0.55 x 4.2 m/s): the UAL2 side-steps and backpedal (PlayerModel DIR_CADENCE)
  { name: 'slow strafe', dur: 4, tick(t) { want = { fwd: 0, right: t < 2 ? 1.0 : -1.0 }; } },
  { name: 'slow back', dur: 3.5, tick() { want = { fwd: -1.3, right: 0 }; } },
  { name: 'slow diagonal', dur: 4, tick(t) { want = t < 2 ? { fwd: 0.8, right: 0.8 } : { fwd: -0.8, right: -0.8 }; } },
  { name: 'ads backpedal', dur: 3.5, tick() { want = { fwd: -2.3, right: 0 }; } },
  { name: 'ads strafe', dur: 4, tick(t) { want = { fwd: 0, right: t < 2 ? 2.3 : -2.3 }; } },
  {
    name: 'turning', dur: 4.5, tick(t) {
      want = { fwd: 0, right: 0 };
      const k = (a: number, b: number) => THREE.MathUtils.smoothstep(t, a, b);
      st.yaw = 2.1 * (k(0.5, 1.5) - k(2.6, 3.6));
    },
  },
  { name: 'jump', dur: 3, tick(t, dt) { want = { fwd: 4.2, right: 0 }; jumpAt(t, dt, 1.0); } },
  {
    name: 'landing', dur: 3, tick(t, dt) {
      want = { fwd: 0, right: 0 };
      if (t >= 0.4 && t - dt < 0.4) { st.pos.y = 1.6; st.vy = 0; st.onGround = false; }
    },
  },
  { name: 'aim', dur: 3.2, weapon: 'rifle', tick(t) { want = { fwd: 0, right: 0 }; st.pitch = 0.6 * Math.sin(t * 2.2); } },
  {
    name: 'shoot', dur: 3, weapon: 'rifle', tick(t, dt) {
      want = { fwd: 0, right: 0 };
      if (t > 0.5 && Math.floor(t / 0.14) !== Math.floor((t - dt) / 0.14)) bodies.forEach((b) => b.shot(WEAPONS[st.weapon]));
    },
  },
  {
    name: 'reload', dur: 3.2, weapon: 'rifle', tick(t) {
      want = { fwd: 0, right: 0 };
      st.reloadK = t > 0.4 && t < 2.6 ? Math.sin(((t - 0.4) / 2.2) * Math.PI) : 0;
    },
  },
  {
    name: 'weapon switch', dur: 3.6, tick(t) {
      want = { fwd: 0, right: 0 };
      // same timing as Weapons: 0.22 s down, swap, 0.25 s up
      const one = (t0: number, to: WeaponId) => {
        if (t >= t0 && t < t0 + 0.22) st.switchK = (t - t0) / 0.22;
        else if (t >= t0 + 0.22 && t < t0 + 0.47) { st.weapon = to; st.switchK = 1 - (t - t0 - 0.22) / 0.25; }
        else if (t >= t0 + 0.47 && t < t0 + 0.5) st.switchK = 0;
      };
      one(0.6, 'rifle');
      one(1.8, 'shotgun');
    },
  },
  {
    // a medkit: bandaging standing, then walking on (the legs keep their loop), a shot that brings the gun back up,
    // and the gesture returning until the heal is done
    name: 'bandage', dur: 5.5, weapon: 'rifle', tick(t, dt) {
      want = t > 1.6 && t < 3.8 ? { fwd: 1.2, right: 0 } : { fwd: 0, right: 0 };
      st.bandaging = t > 0.3 && t < 4.6;
      if (t >= 2.8 && t - dt < 2.8) bodies.forEach((b) => b.shot(WEAPONS[st.weapon]));
    },
  },
  { name: 'death', dur: 3.5, tick(t) { want = { fwd: 0, right: 0 }; if (t > 0.5) st.alive = false; } },
];
const only = q.get('actions')?.split(',');
const playlist = only ? ACTS.filter((a) => only.includes(a.name)) : ACTS;

// ---------------------------------------------------------------- foot measurements
interface FootStats { slides: number[]; big: number[]; toeMin: number; toeMinT: number; prev: Map<string, THREE.Vector3> }
const slideLog: { body: number; act?: string; t: number; side: string; pivot: string; v: number; loco: unknown }[] = [];
const fresh = (): FootStats => ({ slides: [], big: [], toeMin: Infinity, toeMinT: 0, prev: new Map() });
let stats = [fresh(), fresh()];
/** Standing heights of the ankles and balls of the feet, per body (read from the bind pose). */
const restH: { ankle: number; toe: number }[] = [];
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _t = new THREE.Vector3();
/**
 * Foot slide: each frame, for each foot on the ground (the ball within 2 cm of its standing height, else the ankle
 * within 3 cm of its standing height), how fast that planted point moves over the ground. A planted foot should not
 * move at all, so this is the visible slide.
 */
function measure(i: number, dt: number) {
  const root = bodies[i].root, S = stats[i], R = restH[i];
  for (const side of ['l', 'r']) {
    const ankle = root.getObjectByName(`foot_${side}`)!.getWorldPosition(_a);
    const ball = root.getObjectByName(`ball_${side}`)!.getWorldPosition(_b);
    if (ball.y < S.toeMin) { S.toeMin = ball.y; S.toeMinT = actT; }
    if (i === 1 && ball.y < st.pos.y && slideLog.length < 400) slideLog.push({ body: i, act: 'TOE ' + playlist[actI]?.name, t: +actT.toFixed(2), side, pivot: (ball.y - st.pos.y).toFixed(3), v: st.onGround ? 1 : 0, loco: (bodies[i] as PlayerModel).locoState });
    const y0 = st.pos.y;
    const pivot = ball.y - y0 < R.toe + 0.02 ? 'ball' : ankle.y - y0 < R.ankle + 0.03 ? 'ankle' : null;
    const key = `${side}:${pivot}`, p = pivot === 'ball' ? ball : ankle;
    const prev = S.prev.get(key);
    if (pivot && prev && st.onGround && st.alive && dt > 0) {
      const v = _t.copy(p).sub(prev).setY(0).length() / dt;
      S.slides.push(v);
      if (v > 0.25) S.big.push(+actT.toFixed(2));
      if (v > 0.3 && slideLog.length < 400) slideLog.push({ body: i, act: playlist[actI]?.name, t: +actT.toFixed(2), side, pivot, v: +v.toFixed(2), loco: bodies[i] instanceof PlayerModel ? (bodies[i] as PlayerModel).locoState : '' });
    }
    for (const k of [...S.prev.keys()]) if (k.startsWith(`${side}:`)) S.prev.delete(k);
    // a foot only counts as planted while the body is on the ground (an airborne frame is not a slide reference)
    if (pivot && st.onGround) S.prev.set(key, p.clone());
  }
}
const results: Record<string, unknown>[] = [];
function slideSummary(S: FootStats) {
  const v = [...S.slides].sort((a, b) => a - b);
  const cm = (x: number | undefined) => (x === undefined ? null : +(x * 100).toFixed(1));
  return {
    slideMean: cm(v.length ? v.reduce((a, b) => a + b, 0) / v.length : undefined),
    slideP50: cm(v[Math.floor(v.length / 2)]), slideP90: cm(v[Math.floor(v.length * 0.9)]),
    plantedFrames: v.length, toeMinCm: cm(S.toeMin), toeMinAt: +S.toeMinT.toFixed(2),
    /** When in the action a planted foot slid faster than 25 cm/s (s). */
    bigSlides: S.big,
  };
}

// ---------------------------------------------------------------- labels
const labels = document.getElementById('labels')!;
const banner = document.getElementById('banner')!;
const cells: HTMLDivElement[] = [];
for (let r = 0; r < 2; r++) for (let c = 0; c < 4; c++) {
  const d = document.createElement('div');
  d.className = 'cell';
  labels.appendChild(d);
  cells.push(d);
}
function layoutCells() {
  const W = innerWidth / 4, H = innerHeight / 2;
  cells.forEach((d, i) => Object.assign(d.style, { left: `${(i % 4) * W}px`, top: `${Math.floor(i / 4) * H}px`, width: `${W}px` }));
}
layoutCells();
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); layoutCells(); });

// ---------------------------------------------------------------- run
let actI = 0, actT = 0, finished = false;
function startAct() {
  const a = playlist[actI];
  st.yaw = 0; st.pitch = 0; st.sprinting = false; st.reloadK = 0; st.switchK = 0; st.bandaging = false;
  st.weapon = a.weapon ?? 'pistol';
  if (!st.alive) { st.alive = true; bodies.forEach((b) => b.reset()); }
  stats = [fresh(), fresh()];
  actT = 0;
}

function step(dt: number) {
  if (finished) return;
  const a = playlist[actI];
  st.sprinting = false;
  a.tick(actT, dt);
  // velocity follows the wanted speed quickly, like the game's movement
  const fwd = _a.set(-Math.sin(st.yaw), 0, -Math.cos(st.yaw)), right = _b.set(Math.cos(st.yaw), 0, -Math.sin(st.yaw));
  const target = fwd.multiplyScalar(want.fwd).add(right.multiplyScalar(want.right));
  st.vel.x = THREE.MathUtils.damp(st.vel.x, target.x, 10, dt);
  st.vel.z = THREE.MathUtils.damp(st.vel.z, target.z, 10, dt);
  if (!st.onGround) {
    st.vy -= 16 * dt;
    st.pos.y += st.vy * dt;
    if (st.pos.y <= 0) { st.pos.y = 0; st.vy = 0; st.onGround = true; }
  }
  st.vel.y = st.vy;
  if (st.alive) st.pos.addScaledVector(_t.set(st.vel.x, 0, st.vel.z), dt);
  for (let i = 0; i < 2; i++) {
    const b = bodies[i];
    b.setWeapon(st.weapon);
    b.update(dt, {
      position: st.pos, yaw: st.yaw, pitch: st.pitch, velocity: st.vel, onGround: st.onGround, sprinting: st.sprinting,
      alive: st.alive, reloadK: st.reloadK, switchK: i === 0 ? 0 : st.switchK, // the old body had no switch dip
      bandaging: i === 0 ? false : st.bandaging,
    });
    measure(i, dt);
  }
  actT += dt;
  if (actT >= a.dur) {
    results.push({
      action: a.name, lockReleases: bodies[1].lockReleases,
      ...Object.fromEntries(['before', 'after'].map((k, i) => [k, slideSummary(stats[i])])),
    });
    actI++;
    if (actI >= playlist.length) {
      if (LOOP) actI = 0;
      else { finished = true; banner.textContent = `${survivor.name} · done`; return; }
    }
    startAct();
  }
}

function placeCameras() {
  const p = st.pos;
  const yawQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), st.yaw);
  for (const row of cams) {
    const [front, side, back, tps] = row;
    front.position.set(p.x, 1.05, p.z - 3.6); front.lookAt(p.x, 0.95, p.z);
    side.position.set(p.x + 3.6, 1.05, p.z); side.lookAt(p.x, 0.95, p.z);
    back.position.set(p.x, 1.05, p.z + 3.6); back.lookAt(p.x, 0.95, p.z);
    // third person: over the right shoulder, turning with the aim (like the game camera)
    tps.position.copy(_a.set(0.7, 1.75, 3.6).applyQuaternion(yawQ).add(p).setY(1.75 + p.y * 0.5));
    tps.lookAt(_b.set(0.25, 1.0, -3).applyQuaternion(yawQ).add(p).setY(1.0 + p.y * 0.5));
  }
  for (const r of rows) { r.sun.position.set(p.x + 3, 6, p.z + 2); r.sun.target.position.copy(p); }
}

function render() {
  const W = innerWidth / 4, H = innerHeight / 2;
  renderer.setScissorTest(true);
  for (let r = 0; r < 2; r++) for (let c = 0; c < 4; c++) {
    const cam = cams[r][c];
    cam.aspect = W / H;
    cam.updateProjectionMatrix();
    const y = (1 - r) * H;
    renderer.setViewport(c * W, y, W, H);
    renderer.setScissor(c * W, y, W, H);
    renderer.render(rows[r].scene, cam);
  }
  const a = playlist[Math.min(actI, playlist.length - 1)];
  banner.textContent = `${survivor.name} · ${a.name}${RAW ? ' · clips only' : ''}`;
  for (let i = 0; i < 8; i++) {
    const r = Math.floor(i / 4), c = i % 4;
    const sum = slideSummary(stats[r]);
    const metric = c === 0 && sum.slideMean !== null
      ? `<br><span class="${sum.slideMean > 15 ? 'bad' : 'm'}">planted-foot slide ${sum.slideMean.toFixed(0)} cm/s (median ${sum.slideP50?.toFixed(0)})</span>` : '';
    cells[i].innerHTML = `<b>${r ? 'AFTER' : 'BEFORE'}</b> · ${VIEWS[c]}${metric}`;
  }
}

async function main() {
  const assets = new Assets();
  const survivors = new SurvivorAssets(assets, false);
  const beforeDef: SurvivorDef = {
    ...survivor,
    id: `${survivor.id}-before`,
    // (a refitted body, e.g. plaid_jacket_v2, is compared with the original file it was made from)
    model: survivor.model.replace('models/survivors/', '../qa/before-models/').replace(/_v\d+\.glb$/, '.glb'),
    modelLite: survivor.model.replace('models/survivors/', '../qa/before-models/').replace(/_v\d+\.glb$/, '.glb'),
    skeleton: { ...survivor.skeleton, twist: undefined },
  };
  await Promise.all([
    bodies[0].loadGuns(assets).then(() => bodies[0].setSurvivor(survivors, beforeDef)),
    bodies[1].loadGuns(assets).then(() => bodies[1].setSurvivor(survivors, survivor)),
  ]);
  const tpl = await survivors.load(survivor);
  for (const t of [await survivors.load(beforeDef), tpl]) {
    // standing heights of the ankles and balls of the feet in the bind pose
    t.scene.updateMatrixWorld(true);
    const h = (n: string) => t.scene.getObjectByName(n)!.getWorldPosition(new THREE.Vector3()).y;
    restH.push({ ankle: Math.min(h('foot_l'), h('foot_r')), toe: Math.min(h('ball_l'), h('ball_r')) });
  }
  const gait = Object.fromEntries([...tpl.gait].map(([k, g]) => [k, g]));
  /** Raw ankle/hips traces of a loop on this survivor (debugging the gait measurement). */
  const trace = (name: string, n = 48) => {
    const clip = tpl.clips.get(name);
    const sm = clip && sampleGait(tpl.scene, clip, survivor.skeleton.feet, survivor.skeleton.hips[0], n);
    if (!sm || !clip) return null;
    const r = (v: THREE.Vector3) => [+v.x.toFixed(3), +v.y.toFixed(3), +v.z.toFixed(3)];
    return { duration: clip.duration, tracks: clip.tracks.length, L: sm.L.map(r), R: sm.R.map(r), H: sm.H.map(r) };
  };
  startAct();
  (window as unknown as { __lab: unknown }).__lab = {
    get finished() { return finished; }, get action() { return playlist[actI]?.name; }, get t() { return actT; }, results, gait, trace, slideLog,
    get loco() { return bodies[1].locoState; },
  };
  let last = performance.now();
  const frame = (now: number) => {
    const dt = Math.min(1 / 30, (now - last) / 1000);
    last = now;
    step(dt);
    placeCameras();
    render();
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
main().catch((e) => { banner.textContent = String(e); console.error(e); });
