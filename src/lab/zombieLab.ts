/**
 * Zombie lab (dev only, /zombie-lab.html): the horde before and after the locomotion variation system, side by side.
 *
 *   left:  BEFORE: the zombie code as it was (src/lab/ZombiesBefore.ts): one clip per kind at a guessed speed,
 *          random start time, no injuries beyond the hit clips
 *   right: AFTER: the game's ZombieManager: seeded profiles, 17 styles, injuries, speed sync, foot locking, LOD
 *
 * Scenes (?scene=):
 *   crowd   24 zombies of every kind walking at the camera on an endless floor, turning every few seconds
 *   injury  a row of zombies taking scripted hits: limp, dragged foot, crawl, broken arm, critical, knock-down
 *   lod     zombies from 5 m to 60 m, labelled with their animation level of detail, with update timings
 *   engage  a player strafing on a slow circle and ten zombies closing in from all sides: eight-way locomotion (facing
 *           the player while side-stepping a neighbour, stepping round one in the way, backing off after a swing,
 *           shuffling round while the next swing recovers). Labels: travel angle from the facing, leg turn, main loop.
 *   emerge  eight zombies coming up round the player one after another: left the old get-up (Rise), right clawing up
 *           out of the ground (Zombie_Spawn) with the cracked earth, clods and dust, facing the player as they come out.
 * Other: ?seed=1 (a different, still reproducible horde), ?labels=0, ?variant=limp_l (force one style).
 */
import * as THREE from 'three';
import { Assets } from '../game/Assets';
import type { Audio } from '../game/Audio';
import { ZOMBIE_KINDS, type ZombieKind } from '../game/config';
import type { Level } from '../game/Level';
import { Effects } from '../game/Effects';
import { type HitRegion, type Zombie, ZombieManager } from '../game/Zombies';
import type { VariantId } from '../game/zombie/variation';
import { ZombieManager as BeforeManager } from './ZombiesBefore';

const q = new URLSearchParams(location.search);
const SCENE = (q.get('scene') ?? 'crowd') as 'crowd' | 'injury' | 'lod' | 'engage' | 'emerge';
const LABELS = q.get('labels') !== '0';
const DURATION = Number(q.get('duration') ?? (SCENE === 'injury' ? 22 : SCENE === 'lod' || SCENE === 'emerge' ? 14 : 24));

// a level with no walls: the zombies walk on open ground
const level = {
  collide() {}, lineOfSight: () => true,
  nav: { update() {}, flow: () => false },
} as unknown as Level;
const audio = { play() {} } as unknown as Audio;

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(1);
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.prepend(renderer.domElement);

function makeScene() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1f2227);
  scene.fog = new THREE.Fog(0x1f2227, 30, 90);
  scene.add(new THREE.HemisphereLight(0xdfe6ff, 0x3a3530, 1.5));
  const sun = new THREE.DirectionalLight(0xffffff, 2.0);
  sun.position.set(6, 12, -4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16, near: 1, far: 50 });
  scene.add(sun, sun.target);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshStandardMaterial({ color: 0x484b50, roughness: 0.95 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  const grid = new THREE.GridHelper(400, 400, 0x8a9098, 0x62666d);
  grid.position.y = 0.002;
  scene.add(grid);
  return scene;
}
const scenes = [makeScene(), makeScene()];
/** The player stand-in (engage scene). */
const players = scenes.map((sc) => {
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 1.1, 4, 12), new THREE.MeshStandardMaterial({ color: 0x3f8cff, roughness: 0.6 }));
  m.castShadow = true; m.visible = SCENE === 'engage' || SCENE === 'emerge'; sc.add(m);
  return m;
});
const cameras = [0, 1].map(() => new THREE.PerspectiveCamera(SCENE === 'lod' ? 40 : 38, 1, 0.1, 200));
const camera = cameras[1];
/** Where each side's crowd is (median position): its camera follows it. */
const centre = [new THREE.Vector3(), new THREE.Vector3()];

const assets = new Assets();
const before = new BeforeManager(assets, level, audio);
const after = new ZombieManager(assets, level, audio);
after.seed = Number(q.get('seed') ?? 1);
after.forceVariant = (q.get('variant') as VariantId) || null;
scenes[0].add(before.root);
scenes[1].add(after.root);
/** Emerge scene: the game's effects on the right, and every beat logged (time, slot, stage). */
const fx = new Effects(assets);
scenes[1].add(fx.root);
const emerges: { t: number; slot: number; stage: number; k: number }[] = [];
after.onEmerge = (z, stage) => {
  fx.emerge(z.position, stage);
  const slot = slots.findIndex((s) => s.a === z);
  emerges.push({ t: +t.toFixed(2), slot, stage, k: +((t - slot * EMERGE_GAP) / 2.83).toFixed(2) });
};
const EMERGE_GAP = 0.6;

interface Slot { kind: ZombieKind; model: string; pos: THREE.Vector3; b?: { position: THREE.Vector3 }; a?: Zombie }
const slots: Slot[] = [];

function layout() {
  const W = ZOMBIE_KINDS.walker.models, R = ZOMBIE_KINDS.runner.models, B = ZOMBIE_KINDS.brute.models;
  if (SCENE === 'crowd') {
    const list: [ZombieKind, string][] = [
      ...W.map((m) => ['walker', m] as [ZombieKind, string]), ...W.map((m) => ['walker', m] as [ZombieKind, string]),
      ...R.map((m) => ['runner', m] as [ZombieKind, string]), ...B.map((m) => ['brute', m] as [ZombieKind, string]), ['brute', B[0]],
    ];
    list.forEach(([kind, model], i) => slots.push({ kind, model, pos: new THREE.Vector3(((i % 6) - 2.5) * 1.7, 0, 2 + Math.floor(i / 6) * 2.4) }));
  } else if (SCENE === 'injury') {
    const list: [ZombieKind, string][] = [['walker', W[0]], ['walker', W[1]], ['walker', W[2]], ['walker', W[3]], ['runner', R[0]], ['walker', W[4]]];
    list.forEach(([kind, model], i) => slots.push({ kind, model, pos: new THREE.Vector3((i - 2.5) * 2.0, 0, 9) }));
  } else if (SCENE === 'engage') {
    const list: [ZombieKind, string][] = [
      ...W.slice(0, 6).map((m) => ['walker', m] as [ZombieKind, string]), ['runner', R[0]], ['runner', R[1 % R.length]], ['brute', B[0]], ['walker', W[6 % W.length]],
    ];
    list.forEach(([kind, model], i) => {
      const a = (i / list.length) * Math.PI * 2;
      slots.push({ kind, model, pos: new THREE.Vector3(Math.sin(a) * 9, 0, Math.cos(a) * 9) });
    });
  } else if (SCENE === 'emerge') {
    const list: [ZombieKind, string][] = [...W.slice(0, 6).map((m) => ['walker', m] as [ZombieKind, string]), ['runner', R[0]], ['runner', R[1 % R.length]]];
    list.forEach(([kind, model], i) => {
      const a = (i / list.length) * Math.PI * 2 + 0.3;
      slots.push({ kind, model, pos: new THREE.Vector3(Math.sin(a) * 7, 0, Math.cos(a) * 7) });
    });
  } else {
    [5, 10, 16, 24, 34, 46, 60].forEach((d, i) => slots.push({ kind: 'walker', model: W[i % W.length], pos: new THREE.Vector3((i % 2 ? 1 : -1) * 1.2, 0, d) }));
  }
}

/** Old spawn picks a random model: make its "random" pick the slot's model, so both sides show the same bodies. */
function spawnBefore(s: Slot, rise = false) {
  const ready = ZOMBIE_KINDS[s.kind].models;
  const idx = ready.indexOf(s.model);
  const rnd = Math.random;
  let first = true;
  Math.random = () => { if (first) { first = false; return (idx + 0.5) / ready.length; } return rnd(); };
  try { return before.spawn(s.kind, s.pos.clone(), rise, SCENE === 'injury' ? 50 : 1, 1); } finally { Math.random = rnd; }
}

// ---------------------------------------------------------------- scripted hits (injury scene)
const HITS: [number, number, HitRegion, string][] = [
  // [time s, slot, region, note]
  [2, 0, 'leg_l', 'left leg: limp'], [6, 0, 'leg_l', 'left leg again: dragged foot'], [10, 0, 'leg_r', 'right leg'], [12, 0, 'leg_r', 'both legs gone: crawl'],
  [3, 1, 'arm_r', 'right arm: broken'],
  [4, 2, 'torso', 'critical: staggering'],
  [3.5, 3, 'leg_r', 'leg shot that knocks it down'],
  [5, 4, 'leg_l', 'runner, leg hit: lurching'],
];
const notes: string[] = [];
function scriptedHits(t: number, dt: number) {
  for (const [at, i, region, note] of HITS) {
    if (!(t >= at && t - dt < at)) continue;
    const s = slots[i];
    const dir = new THREE.Vector3(0, 0, 1);
    if (s.a) {
      const z = s.a;
      if (region === 'torso') { z.hp = z.maxHp * 0.3; z.damage(z.maxHp * 0.1, false, dir, false, 'torso'); }
      else {
        // a hit that counts as a wound (a fifth of full health), then health restored so only the wound shows
        const knock = i === 3;
        z.damage(z.maxHp * 0.2, false, dir, knock, region);
        z.hp = z.maxHp;
      }
    }
    if (s.b) (s.b as unknown as { damage(a: number, h: boolean, d: THREE.Vector3, s: boolean): boolean }).damage(1, false, dir, i === 3);
    notes.push(`${at.toFixed(1)} s · #${i + 1} ${note}`);
  }
}

// ---------------------------------------------------------------- labels
const labels = document.getElementById('labels')!;
const banner = document.getElementById('banner')!;
const head = document.createElement('div');
head.className = 'cell';
labels.appendChild(head);
const head2 = document.createElement('div');
head2.className = 'cell';
labels.appendChild(head2);
const tags: HTMLDivElement[] = [];
function tag(i: number) {
  let d = tags[i];
  if (!d) { d = document.createElement('div'); d.className = 'tag'; labels.appendChild(d); tags[i] = d; }
  return d;
}

// ---------------------------------------------------------------- run
const timing = { before: 0, after: 0, n: 0 };
let t = 0, finished = false;
const target = new THREE.Vector3();
const viewer = new THREE.Vector3();
const _p = new THREE.Vector3();

/** Median position of a side's zombies (robust to the few that run ahead). */
function median(ps: THREE.Vector3[], out: THREE.Vector3) {
  if (!ps.length) return out;
  const xs = ps.map((p) => p.x).sort((a, b) => a - b), zs = ps.map((p) => p.z).sort((a, b) => a - b);
  return out.set(xs[xs.length >> 1], 0, zs[zs.length >> 1]);
}

/** Keep the crowd together: one that gets more than 14 m from the middle is moved to the far side of it. */
function regroup(p: THREE.Vector3, c: THREE.Vector3) {
  if (SCENE === 'lod') return false;
  const dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz);
  if (d < 14) return false;
  p.x = c.x - (dx / d) * 9;
  p.z = c.z - (dz / d) * 9;
  return true;
}

function step(dt: number) {
  t += dt;
  // where they walk: straight at the camera, then swinging left and right every few seconds (crowd)
  const phase = Math.floor(t / 6) % 4;
  if (SCENE === 'crowd') target.set(phase === 1 ? -1000 : phase === 3 ? 1000 : 0, 0, -800);
  else if (SCENE === 'injury') target.set(0, 0, -1000);
  else if (SCENE === 'engage') target.set(Math.sin(t * 0.45) * 2.2, 0, Math.cos(t * 0.45) * 2.2); // strafing, ~1 m/s
  else if (SCENE === 'emerge') {
    target.set(0, 0, 0);
    slots.forEach((s, i) => {
      if (s.a || t < i * EMERGE_GAP) return;
      s.b = spawnBefore(s, true) ?? undefined;
      s.a = after.spawn(s.kind, s.pos.clone(), 'emerge', 1, 1, { model: s.model }) ?? undefined;
    });
  }
  else target.set(0, 0, -1000);
  if (SCENE === 'injury') scriptedHits(t, dt);
  let t0 = performance.now();
  before.update(dt, target);
  timing.before += performance.now() - t0;
  t0 = performance.now();
  after.update(dt, target, viewer);
  timing.after += performance.now() - t0;
  fx.update(dt);
  timing.n++;
  median(slots.flatMap((s) => (s.b ? [s.b.position] : [])), centre[0]);
  median(slots.flatMap((s) => (s.a ? [s.a.position] : [])), centre[1]);
  if (SCENE === 'engage' || SCENE === 'emerge') { centre[0].set(0, 0, 0); centre[1].set(0, 0, 0); for (const m of players) m.position.copy(target).setY(0.85); }
  else for (const s of slots) { if (s.b) regroup(s.b.position, centre[0]); if (s.a && regroup(s.a.position, centre[1])) s.a.motion.feet.reset(); }
  if (SCENE === 'lod') {
    // keep them at their distances, walking on the spot of an endless treadmill
    for (const s of slots) { if (s.a) s.a.position.z = s.pos.z; if (s.b) s.b.position.z = s.pos.z; }
  }
  if (t >= DURATION && !finished) finished = true;
}

function render() {
  const W = innerWidth / 2, H = innerHeight;
  for (let i = 0; i < 2; i++) {
    const cam = cameras[i], c = centre[i];
    cam.aspect = W / H;
    cam.updateProjectionMatrix();
    if (SCENE === 'crowd') { cam.position.set(c.x + 7, 4.2, c.z - 11); cam.lookAt(c.x, 0.6, c.z); }
    else if (SCENE === 'injury') { cam.position.set(c.x + 3.5, 2.6, c.z - 7.5); cam.lookAt(c.x, 0.7, c.z); }
    else if (SCENE === 'engage') { cam.position.set(5.5, 7.5, -9); cam.lookAt(0, 0.4, 0); }
    else if (SCENE === 'emerge') { cam.position.set(3, 11, -17); cam.lookAt(0, 0.2, 0.5); }
    else { cam.position.set(0, 1.7, -2); cam.lookAt(0, 1.2, 20); }
  }
  viewer.copy(camera.position);
  renderer.setScissorTest(true);
  for (let i = 0; i < 2; i++) {
    renderer.setViewport(i * W, 0, W, H);
    renderer.setScissor(i * W, 0, W, H);
    renderer.render(scenes[i], cameras[i]);
  }
  const ms = (k: 'before' | 'after') => (timing.n ? (timing[k] / timing.n).toFixed(2) : '-');
  head.style.left = '0px';
  head.innerHTML = `<b>BEFORE</b> · one clip per kind, guessed speed<br><span class="m">zombie update ${ms('before')} ms/frame</span>`;
  head2.style.left = `${W}px`;
  head2.innerHTML = `<b>AFTER</b> · seeded styles, injuries, speed sync, foot lock, LOD<br><span class="m">zombie update ${ms('after')} ms/frame</span>`
    + (SCENE === 'injury' ? `<br>${notes.slice(-5).join('<br>')}` : '');
  banner.textContent = `${slots.length} zombies · ${SCENE} · ${t.toFixed(1)} s`;
  if (!LABELS) return;
  slots.forEach((s, i) => {
    const z = s.a, d = tag(i);
    if (!z || !z.active) { d.style.display = 'none'; return; }
    z.root.getWorldPosition(_p).setY(z.root.position.y + (z.crawling ? 0.6 : 1.75) * z.root.scale.x);
    if (SCENE === 'crowd' && z.position.distanceTo(cameras[1].position) > 16) { d.style.display = 'none'; return; }
    _p.project(camera);
    if (_p.z > 1 || Math.abs(_p.x) > 0.97 || Math.abs(_p.y) > 0.97) { d.style.display = 'none'; return; }
    d.style.display = '';
    d.style.left = `${W + (_p.x * 0.5 + 0.5) * W}px`;
    d.style.top = `${(-_p.y * 0.5 + 0.5) * H}px`;
    const info = z.info;
    if (SCENE === 'engage') {
      const main = Object.entries(info.loops).sort((x, y) => y[1] - x[1])[0]?.[0] ?? '';
      d.innerHTML = `<i>${info.state}</i> · ${info.travel}°<br>legs ${info.legYaw}° · ${main.replace(/^Zombie_|_Loop$/g, '')}`;
    } else if (SCENE === 'emerge') d.innerHTML = `<i>${info.state}</i>`;
    else d.innerHTML = `<i>${info.move}</i><br>${info.injury} · <u>LOD ${['near', 'mid', 'far'][info.lod]}</u>`;
  });
}

async function main() {
  layout();
  const models = [...new Set(slots.map((s) => s.model))];
  await Promise.all([before.load(models), after.load(models)]);
  for (const s of SCENE === 'emerge' ? [] : slots) {
    s.b = spawnBefore(s) ?? undefined;
    s.a = after.spawn(s.kind, s.pos.clone(), false, SCENE === 'injury' ? 50 : 1, 1, { model: s.model }) ?? undefined;
  }
  (window as unknown as { __zlab: unknown }).__zlab = {
    get finished() { return finished; }, get t() { return t; }, timing, notes, emerges,
    info: () => slots.map((s) => s.a?.info),
    /** The game's zombies themselves (QA probes). */
    zombies: () => slots.map((s) => s.a),
    gaits: () => Object.fromEntries([...(after as unknown as { gaits: Map<string, Map<string, { speed: number; cycle: number }>> }).gaits]
      .map(([m, g]) => [m, Object.fromEntries([...g].map(([k, v]) => [k, { speed: +v.speed.toFixed(2), cycle: +v.cycle.toFixed(2) }]))])),
  };
  banner.textContent = '';
  let last = performance.now();
  const frame = (now: number) => {
    const dt = Math.min(1 / 30, (now - last) / 1000);
    last = now;
    step(dt);
    render();
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
main().catch((e) => { banner.textContent = String(e); console.error(e); });
