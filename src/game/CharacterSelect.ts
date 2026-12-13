import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { assetUrl, type Assets } from './Assets';
import type { Audio } from './Audio';
import { rotateWorld } from './Rig';
import type { SurvivorAssets, SurvivorTemplate } from './SurvivorAssets';
import { SURVIVORS, isPassiveActive, survivorStats, type SurvivorDef } from './survivors';

// ------------------------------------------------------------------------------------------------ staging
/** Where the chosen survivor stands; the camera looks at it from +Z. */
const MARK = new THREE.Vector3(0, 0, 0);
/** New survivors walk out of the fog from here; outgoing ones walk off into the dark there. */
const ENTRY = new THREE.Vector3(2.3, 0, -6.6);
const EXIT = new THREE.Vector3(-3.4, 0, -7.4);
/** The generator floodlight mast, behind and to the right of the mark. */
const FLOOD_MAST = new THREE.Vector3(4.6, 0, -2.6);
const WALK_SPEED = 1.55;
/** Seconds between the outgoing survivor turning away and the next one starting to walk in. */
const SWAP_DELAY = 0.55;
const FOG = 0.05;
/** Fog and light during a swap: the yard darkens and fills with fog while one survivor replaces another. */
const SWAP_FOG = 0.085, SWAP_DIM = 0.4;
const STEPS = ['step_0', 'step_1', 'step_2', 'step_3', 'step_4'];

type Phase = 'enter' | 'idle' | 'exit' | 'ready';

const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);
const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const dampAngle = (a: number, b: number, k: number, dt: number) => a + wrapAngle(b - a) * (1 - Math.exp(-k * dt));
/** Yaw that turns a survivor (forward -Z) to face along (dx, dz). */
const yawFor = (dx: number, dz: number) => Math.atan2(-dx, -dz);
const FACE_CAMERA = Math.PI;

/** One survivor on the stage. Plays one clip at a time (cross-faded), so its animations never stack up. */
class Actor {
  readonly mixer: THREE.AnimationMixer;
  private current: THREE.AnimationAction | null = null;
  private currentName = '';
  phase: Phase = 'enter';
  readonly pos = new THREE.Vector3();
  yaw = 0;
  /** Yaw the player dragged in (360° turntable), on top of facing the camera. */
  spin = 0;
  goal = MARK.clone();
  gone = false;
  private stepT = 0;
  private head: THREE.Bone | null;
  private neck: THREE.Bone | null;
  private look = new THREE.Vector2();
  private lookGoal = new THREE.Vector2();
  private glanceT = 2.5;
  private age = 0;

  constructor(readonly def: SurvivorDef, readonly root: THREE.Object3D, model: THREE.Object3D, private clips: Map<string, THREE.AnimationClip>) {
    this.mixer = new THREE.AnimationMixer(model);
    this.head = model.getObjectByName(def.skeleton.body.head) as THREE.Bone | null;
    this.neck = model.getObjectByName(def.skeleton.body.neck) as THREE.Bone | null;
  }

  play(name: string, fade = 0.35, once = false, timeScale = 1) {
    const clip = this.clips.get(name);
    if (!clip) return;
    if (name === this.currentName && this.current) { this.current.timeScale = timeScale; return; }
    const a = this.mixer.clipAction(clip);
    a.reset();
    a.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    a.clampWhenFinished = once;
    a.timeScale = timeScale;
    a.setEffectiveWeight(1).play();
    if (this.current) this.current.crossFadeTo(a, fade, false);
    this.current = a;
    this.currentName = name;
  }

  enterFrom(from: THREE.Vector3) {
    this.phase = 'enter';
    this.pos.copy(from);
    this.goal.copy(MARK);
    this.yaw = yawFor(MARK.x - from.x, MARK.z - from.z);
    this.play(this.def.animations.walk, 0);
  }

  placeIdle() {
    this.phase = 'idle';
    this.pos.copy(MARK);
    this.yaw = FACE_CAMERA;
    this.play(this.def.animations.selectIdle, 0);
  }

  exit() {
    if (this.phase === 'exit') return;
    this.phase = 'exit';
    this.goal.copy(EXIT).add(_v.set((Math.random() - 0.5) * 1.2, 0, 0));
    this.spin = 0;
  }

  ready() {
    this.phase = 'ready';
    this.spin = 0;
    this.play(this.def.animations.ready, 0.3, true);
  }

  update(dt: number, audio: Audio, reduced: boolean, lookAt: THREE.Vector2) {
    this.age += dt;
    const dx = this.goal.x - this.pos.x, dz = this.goal.z - this.pos.z;
    const dist = Math.hypot(dx, dz);
    if (this.phase === 'enter' || this.phase === 'exit') {
      if (dist > 0.04) {
        const want = yawFor(dx, dz);
        this.yaw = dampAngle(this.yaw, want, this.phase === 'exit' ? 5 : 7, dt);
        // turn first, then walk: speed ramps up as the body comes round to its heading
        const facing = Math.cos(wrapAngle(want - this.yaw));
        const v = WALK_SPEED * THREE.MathUtils.clamp((facing - 0.25) / 0.65, 0, 1) * (reduced ? 2 : 1);
        // slow into the mark so the walk settles into the idle instead of stopping dead
        const arrive = this.phase === 'enter' ? THREE.MathUtils.clamp(dist / 0.9, 0.35, 1) : 1;
        const step = Math.min(dist, v * arrive * dt);
        this.pos.x += (dx / dist) * step;
        this.pos.z += (dz / dist) * step;
        this.play(this.def.animations.walk, 0.3, false, Math.max(0.7, (v * arrive) / 1.4));
        this.stepT -= dt * Math.max(0.7, (v * arrive) / 1.4);
        if (v > 0.3 && this.stepT <= 0) {
          this.stepT = 0.53;
          audio.play(STEPS, { volume: 0.14, pitchVar: 0.08, at: this.pos.clone().setY(0.1) });
        }
      } else if (this.phase === 'enter') {
        this.phase = 'idle';
        this.play(this.def.animations.selectIdle, 0.6);
      } else {
        this.gone = true;
      }
    }
    if (this.phase === 'idle' || this.phase === 'ready') this.yaw = dampAngle(this.yaw, FACE_CAMERA + this.spin, 6, dt);
    this.root.position.copy(this.pos);
    this.root.rotation.y = this.yaw;
    this.mixer.update(dt);
    this.root.updateMatrixWorld(true);
    this.headLook(dt, lookAt);
  }

  /** Subtle head life on top of the idle: follows the pointer a little and glances around now and then. */
  private headLook(dt: number, pointer: THREE.Vector2) {
    if (!this.head || !this.neck || this.phase === 'exit') { this.look.set(0, 0); return; }
    this.glanceT -= dt;
    if (this.glanceT <= 0) {
      this.glanceT = 2.5 + Math.random() * 4;
      this.lookGoal.set((Math.random() - 0.5) * 0.5, (Math.random() - 0.5) * 0.12);
    }
    const settled = this.phase === 'idle' ? THREE.MathUtils.clamp((this.age - 1) / 1.5, 0, 1) : 0;
    const gx = (this.lookGoal.x * 0.5 + pointer.x * 0.35) * settled, gy = (this.lookGoal.y + pointer.y * 0.12) * settled;
    this.look.x = THREE.MathUtils.damp(this.look.x, gx, 2.5, dt);
    this.look.y = THREE.MathUtils.damp(this.look.y, gy, 2.5, dt);
    const right = _v.set(1, 0, 0).applyQuaternion(this.root.getWorldQuaternion(_q));
    for (const [bone, k] of [[this.neck, 0.4], [this.head, 0.6]] as const) {
      rotateWorld(bone, _q.setFromAxisAngle(_up, this.look.x * k));
      rotateWorld(bone, _q.setFromAxisAngle(right, -this.look.y * k));
    }
  }

  dispose() {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.mixer.getRoot());
    this.root.parent?.remove(this.root);
  }
}

// ------------------------------------------------------------------------------------------------ the screen
interface StageLight { light: THREE.Light; base: number; flicker: number; t: number }

/**
 * "Select your survivor": a small rainy yard at night with the survivor under a generator floodlight, and the DOM
 * panel (#select) beside it. Survivors swap with a walk-off / walk-on, and confirming plays a short ready beat before
 * the game starts. Rendered with the game's renderer while the game is in its 'select' state.
 */
export class CharacterSelect {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(30, 1, 0.1, 260);
  /** Called with the confirmed survivor once the closing shot has played. */
  onConfirm: (def: SurvivorDef) => void = () => {};
  onBack: () => void = () => {};
  /** Called when the player clicks Confirm (inside the gesture), e.g. to request pointer lock. */
  onConfirmClick: () => void = () => {};

  private root = document.getElementById('select')!;
  private fade = this.root.querySelector<HTMLElement>('.sel-fade')!;
  private cards: HTMLButtonElement[] = [];
  private built = false;
  private active = false;
  private index = 0;
  private actors: Actor[] = [];
  private pending: { token: number; t: SurvivorTemplate; at: number } | null = null;
  private token = 0;
  private time = 0;
  private openT = 0;
  private confirming = false;
  private confirmT = 0;
  private wantConfirm = false;
  private reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  private lights: StageLight[] = [];
  private rim!: THREE.SpotLight;
  private rimBoost = 0;
  private dim = 1;
  private power = 0;
  private fogDensity = 0.16;
  private rain!: THREE.LineSegments;
  private rainMat!: THREE.ShaderMaterial;
  private fogCards: { s: THREE.Sprite; v: number; base: number }[] = [];
  private glows: { s: THREE.Sprite; base: number; light: StageLight }[] = [];
  private zombies: { root: THREE.Object3D; mixer: THREE.AnimationMixer; dir: number; speed: number; z: number }[] = [];
  private reflector: Reflector | null = null;
  private lampFaces: THREE.Mesh[] = [];
  private camPos = new THREE.Vector3(0, 1.3, 6);
  private camLook = new THREE.Vector3(0, 1, 0);
  private pointer = new THREE.Vector2();
  private drag: { id: number; x0: number; x: number; t: number; moved: number } | null = null;
  private statEls: { fill: HTMLElement; num: HTMLElement; shown: number; target: number; unit: string; decimals: number }[] = [];
  private loadingEl: HTMLElement;
  private aspect = 1;
  private size = new THREE.Vector2(1, 1);

  /** k = 1: survivor framed beside the panel; k = 0: centred (the confirm close-up, once the panel has gone). */
  private applyFraming(k: number) {
    const { x: w, y: h } = this.size;
    if (this.aspect < 0.95) this.camera.setViewOffset(w, h, 0, h * 0.13 * k, w, h);
    else this.camera.setViewOffset(w, h, -w * 0.17 * k, 0, w, h);
  }

  constructor(private assets: Assets, private survivors: SurvivorAssets, private audio: Audio, private touch: boolean) {
    this.loadingEl = this.root.querySelector<HTMLElement>('.sel-loading')!;
    this.buildDom();
  }

  get isOpen() { return this.active; }
  get selected() { return SURVIVORS[this.index]; }

  // ---------------------------------------------------------------------------------------------- DOM
  private buildDom() {
    const row = this.root.querySelector<HTMLElement>('.sel-card-row')!;
    row.innerHTML = '';
    SURVIVORS.forEach((def, i) => {
      const b = document.createElement('button');
      b.className = 'sel-card';
      b.type = 'button';
      b.setAttribute('role', 'option');
      b.setAttribute('aria-label', `${def.name}, ${def.className}`);
      b.style.setProperty('--i', String(i));
      b.innerHTML = `<img src="${assetUrl(def.portrait)}" alt="" draggable="false"><span>${def.className}</span><i class="sel-spin"></i>`;
      b.addEventListener('click', () => { if (i !== this.index) { this.audio.play('ui_move', { volume: 0.5 }); this.select(i); } });
      row.appendChild(b);
      this.cards.push(b);
    });
    const stats = this.root.querySelector<HTMLElement>('.sel-stats')!;
    stats.innerHTML = '';
    for (const s of survivorStats(SURVIVORS[0])) {
      const li = document.createElement('li');
      li.innerHTML = `<span class="sel-stat-label">${s.label}</span><span class="sel-bar"><i></i></span><b></b>`;
      stats.appendChild(li);
      this.statEls.push({ fill: li.querySelector('i')!, num: li.querySelector('b')!, shown: 0, target: 0, unit: s.unit, decimals: s.decimals });
    }
    const on = (sel: string, fn: () => void) => this.root.querySelector(sel)!.addEventListener('click', fn);
    on('.sel-arrow.prev', () => { this.audio.play('ui_move', { volume: 0.5 }); this.step(-1); });
    on('.sel-arrow.next', () => { this.audio.play('ui_move', { volume: 0.5 }); this.step(1); });
    on('.sel-back', () => { this.audio.play('ui_confirm', { volume: 0.5 }); this.close(); this.onBack(); });
    on('.sel-confirm', () => this.confirm());
    this.root.querySelector('.sel-hints')!.textContent = this.touch
      ? 'Swipe or tap a card to choose · drag the survivor to turn them'
      : '← → or A D  choose   ·   drag to turn   ·   Enter  confirm   ·   Esc  back';

    window.addEventListener('keydown', (e) => {
      if (!this.active || this.confirming) return;
      if (e.code === 'ArrowLeft' || e.code === 'KeyA') { this.audio.play('ui_move', { volume: 0.5 }); this.step(-1); }
      else if (e.code === 'ArrowRight' || e.code === 'KeyD') { this.audio.play('ui_move', { volume: 0.5 }); this.step(1); }
      else if (e.code === 'Enter' || e.code === 'NumpadEnter') this.confirm();
      else if (e.code === 'Escape' || e.code === 'Backspace') { this.audio.play('ui_confirm', { volume: 0.5 }); this.close(); this.onBack(); }
      else return;
      e.preventDefault();
    });
  }

  /** Pointer handling on the canvas: drag turns the survivor, a quick horizontal swipe changes survivor. */
  attach(canvas: HTMLElement) {
    canvas.addEventListener('pointerdown', (e) => {
      if (!this.active || this.confirming || this.drag) return;
      this.drag = { id: e.pointerId, x0: e.clientX, x: e.clientX, t: performance.now(), moved: 0 };
      try { canvas.setPointerCapture?.(e.pointerId); } catch { /* pointer already gone */ }
    });
    canvas.addEventListener('pointermove', (e) => {
      this.pointer.set((e.clientX / innerWidth) * 2 - 1, -((e.clientY / innerHeight) * 2 - 1));
      const d = this.drag;
      if (!d || d.id !== e.pointerId) return;
      const dx = e.clientX - d.x;
      d.moved += Math.abs(dx);
      d.x = e.clientX;
      const a = this.focusActor();
      if (a && (a.phase === 'idle' || a.phase === 'enter')) a.spin += dx * 0.012;
    });
    const end = (e: PointerEvent) => {
      const d = this.drag;
      if (!d || d.id !== e.pointerId) return;
      this.drag = null;
      // touch: a short fast swipe flips to the next survivor and undoes the turn it caused
      const dt = performance.now() - d.t;
      const dx = e.clientX - d.x0;
      if (this.touch && dt < 320 && Math.abs(dx) > 60) {
        const a = this.focusActor();
        if (a) a.spin = 0;
        this.audio.play('ui_move', { volume: 0.5 });
        this.step(dx < 0 ? 1 : -1);
      }
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
  }

  private showInfo(def: SurvivorDef) {
    const q = <T extends HTMLElement>(s: string) => this.root.querySelector<T>(s)!;
    const info = q('.sel-info');
    info.classList.remove('swap');
    void info.offsetWidth; // restart the text transition
    info.classList.add('swap');
    q('.sel-class').textContent = `Class · ${def.className}`;
    q('.sel-name').textContent = def.name;
    q('.sel-tagline').textContent = def.tagline;
    q('.sel-bio').textContent = def.bio;
    q('.sel-passives').innerHTML = def.passives.map((p) => {
      const on = isPassiveActive(p);
      return `<div class="sel-passive${on ? '' : ' locked'}"><b>${on ? '' : '<i class="sel-lock" aria-hidden="true"></i>'}${p.name}</b>` +
        `<span>${p.text}${on ? '' : ' <em>Not active yet: needs the generator system, which is not in this build.</em>'}</span></div>`;
    }).join('');
    survivorStats(def).forEach((s, i) => {
      const el = this.statEls[i];
      el.fill.style.width = `${Math.round(s.k * 100)}%`;
      el.target = s.value;
    });
    this.cards.forEach((c, i) => { c.classList.toggle('active', i === this.index); c.setAttribute('aria-selected', String(i === this.index)); });
  }

  // ---------------------------------------------------------------------------------------------- flow
  async open(initial: SurvivorDef) {
    this.index = Math.max(0, SURVIVORS.indexOf(initial));
    if (!this.built) await this.build();
    this.active = true;
    this.confirming = false;
    this.wantConfirm = false;
    this.rimBoost = 0;
    this.openT = 0;
    this.power = 0;
    this.fogDensity = this.reduced ? FOG : 0.16;
    this.applyFraming(1);
    for (const a of this.actors) a.dispose();
    this.actors = [];
    this.pending = null;
    this.root.classList.remove('hidden', 'out', 'in');
    this.fade.classList.remove('clear', 'black');
    void this.root.offsetWidth;
    this.root.classList.add('in');
    requestAnimationFrame(() => this.fade.classList.add('clear'));
    for (const el of this.statEls) el.shown = 0;
    this.showInfo(this.selected);
    this.audio.loop('amb_rain', 0.32);
    // the first survivor walks out of the fog once the lights have come up
    this.spawn(this.selected, this.reduced ? 0 : 0.9, !this.reduced);
    this.preloadNeighbours();
  }

  close() {
    this.active = false;
    this.root.classList.add('hidden');
    this.audio.stopLoop('amb_rain');
    for (const a of this.actors) a.dispose();
    this.actors = [];
    this.pending = null;
    this.drag = null;
  }

  private step(d: number) { this.select((this.index + d + SURVIVORS.length) % SURVIVORS.length); }

  /** Switch survivor. Interruptible: the newest choice always wins and at most two survivors are ever on stage. */
  select(i: number) {
    if (!this.active || this.confirming || i === this.index) return;
    this.index = i;
    this.showInfo(this.selected);
    // everyone on stage leaves; if someone was already leaving, they vanish into the fog now
    for (const a of this.actors) {
      if (a.phase === 'exit') { a.gone = true; continue; }
      a.exit();
    }
    this.spawn(this.selected, this.reduced ? 0 : SWAP_DELAY, !this.reduced);
    this.preloadNeighbours();
  }

  private spawn(def: SurvivorDef, delay: number, walk: boolean) {
    const token = ++this.token;
    this.pending = null;
    const ready = this.survivors.isLoaded(def);
    this.cards[this.index]?.classList.toggle('loading', !ready);
    this.loadingEl.classList.toggle('show', !ready);
    this.survivors.load(def).then((t) => {
      if (token !== this.token || !this.active) return;
      this.cards[SURVIVORS.indexOf(def)]?.classList.remove('loading');
      this.loadingEl.classList.remove('show');
      this.pending = { token, t, at: this.time + delay };
      this.pendingWalk = walk;
    }).catch((e) => {
      console.error(e);
      this.loadingEl.textContent = `Could not load ${def.name}`;
    });
  }
  private pendingWalk = true;

  private placeActor(t: SurvivorTemplate, walk: boolean) {
    const { root, model } = this.survivors.instance(t);
    const a = new Actor(t.def, root, model, t.clips);
    if (walk) a.enterFrom(ENTRY); else a.placeIdle();
    this.scene.add(root);
    this.actors.push(a);
    // never more than one survivor leaving plus the one arriving
    const leaving = this.actors.filter((x) => x.phase === 'exit');
    while (leaving.length > 1) leaving.shift()!.gone = true;
  }

  private preloadNeighbours() {
    // after the current one, quietly fetch the next and previous so switching rarely waits
    const cur = this.selected;
    this.survivors.load(cur).then(() => {
      for (const d of [1, -1]) {
        const n = SURVIVORS[(this.index + d + SURVIVORS.length) % SURVIVORS.length];
        setTimeout(() => { if (this.active) void this.survivors.load(n); }, 400);
      }
    }).catch(() => {});
  }

  private confirm() {
    if (!this.active || this.confirming) return;
    this.audio.play('shotgun_rack', { volume: 0.6 });
    this.onConfirmClick();
    const a = this.focusActor();
    if (!a || a.phase !== 'idle') { this.wantConfirm = true; this.root.classList.add('out'); return; }
    this.beginConfirm(a);
  }

  private beginConfirm(a: Actor) {
    this.confirming = true;
    this.wantConfirm = false;
    this.confirmT = 0;
    a.ready();
    this.root.classList.add('out');
    this.audio.play('ui_confirm', { volume: 0.4 });
  }

  /** The survivor being shown (arriving or standing), not one walking away. */
  private focusActor() {
    for (let i = this.actors.length - 1; i >= 0; i--) if (this.actors[i].phase !== 'exit' && !this.actors[i].gone) return this.actors[i];
    return null;
  }

  // ---------------------------------------------------------------------------------------------- per frame
  update(dt: number) {
    if (!this.active) return;
    this.time += dt;
    this.openT += dt;
    if (this.pending && this.time >= this.pending.at) {
      const p = this.pending;
      this.pending = null;
      if (p.token === this.token) this.placeActor(p.t, this.pendingWalk);
    }

    // power-on: the lights stutter up over the first second and a half
    const pt = this.reduced ? 1 : THREE.MathUtils.clamp(this.openT / 1.6, 0, 1);
    this.power = pt >= 1 ? 1 : pt * (Math.sin(this.openT * 37) > -0.2 || pt > 0.8 ? 1 : 0.25);
    const swapping = this.actors.some((a) => a.phase === 'exit') || (!!this.pending && this.actors.length > 0);
    this.dim = THREE.MathUtils.damp(this.dim, swapping ? SWAP_DIM : 1, swapping ? 5 : 2.2, dt);
    const fogWant = swapping ? SWAP_FOG : FOG;
    this.fogDensity = THREE.MathUtils.damp(this.fogDensity, fogWant, this.openT < 3 ? 1.2 : 3, dt);
    (this.scene.fog as THREE.FogExp2).density = this.fogDensity;
    this.rimBoost = THREE.MathUtils.damp(this.rimBoost, this.confirming ? 1 : 0, 3, dt);

    for (const L of this.lights) {
      L.t += dt;
      let f = 1;
      if (L.flicker > 0) {
        // mostly steady with occasional sputters, like a generator under load
        const n = Math.sin(L.t * 23.1) * Math.sin(L.t * 7.3 + 1.7) * Math.sin(L.t * 2.1);
        f = 1 - L.flicker * Math.max(0, n * 1.6 - 0.35) - (Math.random() < 0.006 ? 0.5 * L.flicker : 0);
      }
      L.light.intensity = L.base * f * this.power * (L.light === this.rim ? this.dim * (1 + this.rimBoost * 1.6) : this.dim);
    }
    for (const g of this.glows) {
      g.s.material.opacity = g.base * (g.light.light.intensity / Math.max(1e-3, g.light.base));
    }

    for (const a of this.actors) a.update(dt, this.audio, this.reduced, this.pointer);
    for (let i = this.actors.length - 1; i >= 0; i--) if (this.actors[i].gone) { this.actors[i].dispose(); this.actors.splice(i, 1); }
    const focus = this.focusActor();
    if (this.wantConfirm && focus && focus.phase === 'idle') this.beginConfirm(focus);

    this.rainMat.uniforms.time.value = this.time;
    if (this.reflector) (this.reflector.material as THREE.ShaderMaterial).uniforms.time.value = this.time;
    this.rainMat.uniforms.camPos.value.copy(this.camera.position);
    for (const c of this.fogCards) {
      c.s.position.x += c.v * dt;
      if (c.s.position.x > 14) c.s.position.x = -14;
      if (c.s.position.x < -14) c.s.position.x = 14;
      c.s.material.opacity = c.base * (0.75 + 0.25 * Math.sin(this.time * 0.3 + c.s.position.z));
    }
    for (const z of this.zombies) {
      z.root.position.x += z.dir * z.speed * dt;
      if (Math.abs(z.root.position.x) > 17) z.root.position.x = -Math.sign(z.root.position.x) * 17;
      z.mixer.update(dt);
    }

    this.updateCamera(dt, focus);
    this.updateStats(dt);

    if (this.confirming) {
      this.confirmT += dt;
      const fadeAt = this.reduced ? 0.3 : 1.9;
      if (this.confirmT >= fadeAt && !this.fade.classList.contains('black')) this.fade.classList.add('black');
      if (this.confirmT >= fadeAt + 0.65) {
        const def = this.selected;
        this.close();
        this.onConfirm(def);
      }
    }
  }

  private updateStats(dt: number) {
    for (const el of this.statEls) {
      if (Math.abs(el.shown - el.target) < 0.05) el.shown = el.target;
      else el.shown = THREE.MathUtils.damp(el.shown, el.target, 7, dt);
      const v = el.shown.toFixed(el.decimals);
      el.num.innerHTML = `${v}${el.unit ? `<small>${el.unit}</small>` : ''}`;
    }
  }

  private updateCamera(dt: number, focus: Actor | null) {
    const portrait = this.aspect < 0.95;
    const def = this.selected;
    const dist = def.camera.distance * (portrait ? 1.55 : 1);
    const t = this.time;
    // a slow handheld drift keeps the shot alive
    const sway = this.reduced ? 0 : 1;
    const want = _v.set(MARK.x + Math.sin(t * 0.21) * 0.12 * sway, def.camera.height + Math.sin(t * 0.33) * 0.04 * sway, MARK.z + dist);
    const look = _v2.set(MARK.x, portrait ? 1.1 : 1.12, MARK.z);
    if (focus && focus.phase !== 'exit') {
      // follow the arriving survivor a little, so the camera finds them as they come out of the fog
      look.x += (focus.pos.x - MARK.x) * 0.35;
      look.z += (focus.pos.z - MARK.z) * 0.25;
    }
    if (this.openT < 2.5 && !this.reduced) want.z += (1 - this.openT / 2.5) ** 2 * 1.6;
    if (this.confirming && !this.reduced) {
      // push in toward the face
      const k = THREE.MathUtils.smoothstep(this.confirmT, 0.25, 2.2);
      want.lerp(_v.set(MARK.x - 0.1, def.camera.face + 0.04, MARK.z + 1.6), k);
      look.lerp(new THREE.Vector3(MARK.x, def.camera.face - 0.04, MARK.z), k);
      this.applyFraming(1 - k);
    }
    const k = this.confirming ? 3.2 : 2.6;
    this.camPos.x = THREE.MathUtils.damp(this.camPos.x, want.x, k, dt);
    this.camPos.y = THREE.MathUtils.damp(this.camPos.y, want.y, k, dt);
    this.camPos.z = THREE.MathUtils.damp(this.camPos.z, want.z, k, dt);
    this.camLook.x = THREE.MathUtils.damp(this.camLook.x, look.x, 3, dt);
    this.camLook.y = THREE.MathUtils.damp(this.camLook.y, look.y, 3, dt);
    this.camLook.z = THREE.MathUtils.damp(this.camLook.z, look.z, 3, dt);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
  }

  /** Frame the survivor beside the panel: right of centre on wide screens, upper centre on tall ones. */
  resize(w: number, h: number) {
    this.aspect = w / h;
    this.size.set(w, h);
    this.camera.aspect = this.aspect;
    this.applyFraming(1);
    this.camera.fov = this.aspect < 0.95 ? 38 : 30;
    this.camera.updateProjectionMatrix();
    this.reflector?.getRenderTarget().setSize(Math.round(w * 0.5), Math.round(h * 0.5));
  }

  // ---------------------------------------------------------------------------------------------- the yard
  private async build() {
    this.built = true;
    const s = this.scene;
    s.background = skyTexture();
    s.fog = new THREE.FogExp2(0x0a111c, this.fogDensity);
    this.assets.hdr('textures/env_night.hdr').then((t) => {
      t.mapping = THREE.EquirectangularReflectionMapping;
      s.environment = t;
      s.environmentIntensity = 0.22;
    }).catch(() => {});

    // ground: wet asphalt, darker than dry, with glossy puddles
    const a = this.assets;
    const tex = (p: string, srgb = false) => { const t = a.texture(p, { srgb, repeat: true }).clone(); t.repeat.set(10, 10); t.needsUpdate = true; return t; };
    const puddles = puddleTexture();
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.MeshStandardMaterial({
      map: tex('textures/asphalt_02/diff.jpg', true), normalMap: tex('textures/asphalt_02/nor_gl.jpg'),
      roughnessMap: puddles, color: 0x6a6c72, roughness: 1, metalness: 0, normalScale: new THREE.Vector2(0.6, 0.6),
    }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    s.add(ground);
    if (!this.survivors.lite) {
      // real reflections in the puddles (half resolution; skipped on the lite path)
      const r = new Reflector(new THREE.PlaneGeometry(80, 80), {
        textureWidth: Math.round(innerWidth * 0.5), textureHeight: Math.round(innerHeight * 0.5), multisample: 0, clipBias: 0.003,
        shader: puddleReflectionShader(),
      });
      const rm = r.material as THREE.ShaderMaterial;
      rm.uniforms.tMask.value = puddles;
      rm.transparent = true;
      rm.depthWrite = false;
      r.rotation.x = -Math.PI / 2;
      r.position.y = 0.004;
      s.add(r);
      this.reflector = r;
    }
    // soft contact shadow under the survivor
    const blob = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.6), new THREE.MeshBasicMaterial({
      map: radialTexture('rgba(0,0,0,0.75)', 'rgba(0,0,0,0)'), transparent: true, depthWrite: false,
    }));
    blob.rotation.x = -Math.PI / 2;
    blob.position.set(MARK.x, 0.006, MARK.z);
    s.add(blob);

    this.buildSkyline();
    await this.buildProps();
    this.buildLights();
    this.buildRain();
    this.buildFog();
    await this.buildZombies();
  }

  private buildSkyline() {
    const s = this.scene;
    const windows = windowTexture();
    const wallMat = (w: number, h: number) => {
      const t = windows.clone();
      t.repeat.set(Math.max(1, Math.round(w / 3.2)), Math.max(1, Math.round(h / 3.4)));
      t.needsUpdate = true;
      // unlit silhouettes against the sky; the fog cards in front of them give the depth
      return new THREE.MeshBasicMaterial({ map: t, fog: false });
    };
    // two rows of ruined blocks behind the yard, darker toward the middle so the survivor reads against them
    // low in the middle so the moon sits above the roofline behind the survivor, taller toward the edges
    const blocks: [number, number, number, number, number][] = [
      [-26, -30, 14, 21, 10], [-12, -36, 11, 7, 12], [3, -38, 14, 3.2, 10], [17, -33, 13, 15, 10], [32, -27, 11, 22, 10],
      [-38, -22, 10, 26, 10], [-22, -50, 16, 24, 12], [24, -52, 16, 28, 12],
    ];
    const roofMat = new THREE.MeshBasicMaterial({ color: 0x080a0f, fog: false });
    for (const [x, z, w, h, d] of blocks) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat(w, h));
      m.position.set(x, h / 2, z);
      s.add(m);
      // broken roofline
      for (let i = 0; i < 3; i++) {
        const cw = 1.5 + Math.random() * 3, ch = 0.8 + Math.random() * 2.5;
        const c = new THREE.Mesh(new THREE.BoxGeometry(cw, ch, d * 0.6), roofMat);
        c.position.set(x - w / 2 + Math.random() * w, h + ch / 2, z);
        s.add(c);
      }
    }
    // water tower and a radio mast on the roofs, silhouetted against the moon
    const dark = new THREE.MeshBasicMaterial({ color: 0x07080c, fog: false });
    const tower = new THREE.Group();
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 3.2, 16), dark);
    tank.position.y = 4.2;
    const cap = new THREE.Mesh(new THREE.ConeGeometry(2.5, 1.4, 16), dark);
    cap.position.y = 6.5;
    tower.add(tank, cap);
    for (let i = 0; i < 4; i++) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 2.8), dark);
      const a = (i / 4) * Math.PI * 2 + 0.4;
      leg.position.set(Math.cos(a) * 1.6, 1.4, Math.sin(a) * 1.6);
      tower.add(leg);
    }
    tower.position.set(-9, 12, -36);
    s.add(tower);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.35, 9, 4), dark);
    mast.position.set(5, 13.5, -38);
    s.add(mast);

    // the moon: large, low and orange, with a haze around it; never fogged, and kept out of tone mapping, which would
    // wash the orange out to yellow (and to olive under the blue-grey clouds)
    const moon = new THREE.Sprite(new THREE.SpriteMaterial({ map: moonTexture(), fog: false, depthWrite: false, transparent: true, toneMapped: false }));
    moon.position.set(2.5, 16.5, -110);
    moon.scale.setScalar(20);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: radialTexture('rgba(255,120,40,0.55)', 'rgba(255,90,20,0)'), fog: false, depthWrite: false, transparent: true, blending: THREE.AdditiveBlending,
      toneMapped: false,
    }));
    halo.position.copy(moon.position).add(new THREE.Vector3(0, 0, 1));
    halo.scale.setScalar(95);
    moon.renderOrder = -2; halo.renderOrder = -1;
    s.add(halo, moon);
    // low clouds drifting over the moon
    const smoke = this.assets.texture('vfx/smoke.png', { srgb: true });
    for (let i = 0; i < 7; i++) {
      const c = new THREE.Sprite(new THREE.SpriteMaterial({ map: smoke, color: 0x17121a, opacity: 0.8, fog: false, depthWrite: false, transparent: true }));
      c.position.set(-40 + i * 13 + Math.random() * 6, 18 + Math.random() * 16, -108);
      c.scale.set(40 + Math.random() * 20, 16 + Math.random() * 8, 1);
      c.material.rotation = Math.random() * Math.PI;
      s.add(c);
      this.fogCards.push({ s: c, v: 0.25 + Math.random() * 0.3, base: 0.75 });
    }
  }

  private async buildProps() {
    const s = this.scene;
    const load = async (name: string, size: number, pos: [number, number, number], rotY = 0, axis: 'height' | 'length' | 'maxDim' = 'maxDim') => {
      const g = await this.assets.gltf(`models/props/${name}.glb`);
      const o = g.scene.clone(true);
      const box = new THREE.Box3().setFromObject(o);
      const sz = box.getSize(new THREE.Vector3());
      const cur = axis === 'height' ? sz.y : axis === 'length' ? Math.max(sz.x, sz.z) : Math.max(sz.x, sz.y, sz.z);
      const k = size / cur;
      o.scale.setScalar(k);
      // centred on its footprint with its base on the ground, then placed and turned as a whole
      const c = box.getCenter(new THREE.Vector3());
      o.position.set(-c.x * k, -box.min.y * k, -c.z * k);
      o.traverse((m) => { if ((m as THREE.Mesh).isMesh) { (m as THREE.Mesh).castShadow = true; (m as THREE.Mesh).receiveShadow = true; } });
      const w = new THREE.Group();
      w.add(o);
      w.position.set(pos[0], pos[1], pos[2]);
      w.rotation.y = rotY;
      s.add(w);
      return w;
    };
    await Promise.all([
      load('generator', 1.5, [3.0, 0, -1.6], -0.5, 'length'),
      load('jerrycan', 0.48, [2.0, 0, -0.9], 0.4, 'height'),
      load('jerrycan', 0.48, [3.9, 0, -0.4], -1.1, 'height'),
      load('concrete_barrier', 2.0, [-4.3, 0, 0.4], 1.25, 'length'),
      load('concrete_barrier', 2.0, [5.4, 0, -0.2], -1.1, 'length'),
      load('car_stack', 5.2, [-7.5, 0, -9.5], 0.35, 'length'),
      load('barrel_stove', 0.95, [-4.4, 0, -4.2], 0, 'height'),
      load('rubble', 2.0, [-2.6, 0, -2.6], 0.6, 'length'),
      load('tyre', 0.8, [1.4, 0, -2.6], 0.3, 'maxDim'),
      load('street_lamp', 7, [-9.5, 0, -6], 0.4, 'height'),
      load('dumpster', 2.2, [7.5, 0, -6.5], -0.6, 'length'),
    ]);

    // chain-link fence along the left foreground, with a sagging gap
    const fenceTex = fenceTexture();
    const fenceMat = new THREE.MeshStandardMaterial({ map: fenceTex, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.6, metalness: 0.6, color: 0x9aa0a8 });
    const post = new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.7, metalness: 0.5 });
    const fence = new THREE.Group();
    for (let i = 0; i < 3; i++) {
      const t = fenceTex.clone(); t.repeat.set(3, 1.6); t.needsUpdate = true;
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(3, 2.4), fenceMat.clone());
      (panel.material as THREE.MeshStandardMaterial).map = t;
      panel.position.set(i * 3 + 1.5, 1.2, 0);
      panel.rotation.y = (i === 1 ? 0.12 : 0) + (i === 2 ? -0.05 : 0);
      panel.castShadow = true;
      fence.add(panel);
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 2.6, 6), post);
      p.position.set(i * 3, 1.3, 0);
      fence.add(p);
    }
    fence.position.set(-13, 0, -5.5);
    fence.rotation.y = 0.3;
    s.add(fence);

    // the generator's floodlight mast: two lamps on a crossbar, aimed at the survivor
    const mast = new THREE.Group();
    const steel = new THREE.MeshStandardMaterial({ color: 0x2a2c30, roughness: 0.6, metalness: 0.7 });
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 4.4, 8), steel);
    pole.position.y = 2.2;
    const bar = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.07, 0.07), steel);
    bar.position.y = 4.3;
    mast.add(pole, bar);
    const lampFace = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xffc27a, emissiveIntensity: 6 });
    for (const x of [-0.38, 0.38]) {
      const housing = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.34, 0.2), steel);
      housing.position.set(x, 4.55, 0);
      housing.rotation.x = 0.35;
      const face = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.26), lampFace);
      face.position.set(x, 4.55 - 0.035, 0.1);
      face.rotation.x = 0.35;
      mast.add(housing, face);
      this.lampFaces.push(face);
    }
    mast.position.copy(FLOOD_MAST);
    mast.lookAt(MARK.x, 0, MARK.z + 1.5);
    s.add(mast);
    mast.updateMatrixWorld(true);
  }

  private buildLights() {
    const s = this.scene;
    const add = (light: THREE.Light, base: number, flicker = 0) => {
      s.add(light);
      const L = { light, base, flicker, t: Math.random() * 10 };
      this.lights.push(L);
      return L;
    };
    s.add(new THREE.HemisphereLight(0x33476e, 0x07080b, 0.55));
    // moonlight from behind: a cold edge on shoulders and hair
    const moon = new THREE.DirectionalLight(0x9db4ff, 0.9);
    moon.position.set(-4, 9, -12);
    moon.target.position.copy(MARK);
    s.add(moon, moon.target);

    // the floodlight: warm key from behind-right, casting the survivor's long soft shadow toward the camera
    const flood = new THREE.SpotLight(0xffb46a, 160, 22, 0.55, 0.6, 1.6);
    const faces = this.lampFaces.map((f) => f.getWorldPosition(new THREE.Vector3()));
    flood.position.copy(faces[0]).add(faces[1]).multiplyScalar(0.5);
    flood.target.position.set(MARK.x, 0.9, MARK.z);
    flood.castShadow = true;
    flood.shadow.mapSize.set(this.survivors.lite ? 512 : 1024, this.survivors.lite ? 512 : 1024);
    flood.shadow.bias = -0.0006;
    flood.shadow.normalBias = 0.02;
    flood.shadow.radius = 4;
    flood.shadow.camera.near = 1; flood.shadow.camera.far = 20;
    s.add(flood.target);
    this.rim = flood;
    const floodL = add(flood, 160, 0.35);

    // orange rim from the burning barrel behind-left
    const fire = new THREE.PointLight(0xff6a1e, 14, 9, 1.6);
    fire.position.set(-4.4, 1.6, -4.2);
    const fireL = add(fire, 14, 0.5);
    // cold blue fill from the front left, so the face reads without warming it
    const fill = new THREE.SpotLight(0x6d8ee0, 70, 16, 0.5, 0.8, 1.4);
    fill.position.set(-3.6, 3.2, 5.2);
    fill.target.position.set(MARK.x, 1.3, MARK.z);
    s.add(fill.target);
    add(fill, 70);
    // the generator's own panel lamp
    const gen = new THREE.PointLight(0xff9a3a, 5, 4, 1.8);
    gen.position.set(2.6, 1.2, -1.0);
    const genL = add(gen, 5, 0.8);

    const glow = this.assets.texture('vfx/glow.png', { srgb: true });
    const sprite = (color: number, scale: number, pos: THREE.Vector3, light: StageLight, base: number) => {
      const g = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: base }));
      g.position.copy(pos);
      g.scale.setScalar(scale);
      s.add(g);
      this.glows.push({ s: g, base, light });
    };
    for (const f of this.lampFaces) {
      const p = f.getWorldPosition(new THREE.Vector3());
      sprite(0xffc27a, 2.4, p.add(new THREE.Vector3(0, 0, 0.12).applyQuaternion(f.getWorldQuaternion(new THREE.Quaternion()))), floodL, 0.9);
    }
    sprite(0xff7a2a, 1.8, new THREE.Vector3(-4.4, 1.25, -4.2), fireL, 0.8);
    sprite(0xffa040, 0.7, new THREE.Vector3(2.6, 0.95, -1.15), genL, 0.9);
  }

  /** Rain: streaks that fall through a box around the stage, animated entirely in the vertex shader. */
  private buildRain() {
    const N = this.survivors.lite ? 1600 : 3500;
    const pos = new Float32Array(N * 2 * 3), end = new Float32Array(N * 2), seed = new Float32Array(N * 2);
    for (let i = 0; i < N; i++) {
      const x = (Math.random() - 0.5) * 22, y = Math.random() * 12, z = -14 + Math.random() * 20, r = Math.random();
      for (let k = 0; k < 2; k++) {
        pos.set([x, y, z], (i * 2 + k) * 3);
        end[i * 2 + k] = k;
        seed[i * 2 + k] = r;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('end', new THREE.BufferAttribute(end, 1));
    g.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
    this.rainMat = new THREE.ShaderMaterial({
      uniforms: { time: { value: 0 }, camPos: { value: new THREE.Vector3() } },
      vertexShader: /* glsl */`
        attribute float end; attribute float seed;
        uniform float time; uniform vec3 camPos;
        varying float vA;
        void main() {
          vec3 p = position;
          float speed = 11.0 + seed * 5.0;
          p.y = mod(p.y - time * speed, 12.0);
          p.x += p.y * 0.08;                       // a little wind
          p.y -= end * (0.28 + seed * 0.2);         // streak length
          p.x -= end * 0.025;
          vA = (1.0 - end * 0.7) * (0.25 + seed * 0.3) * exp(-distance(p, camPos) * 0.06);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */`
        varying float vA;
        void main() { gl_FragColor = vec4(vec3(0.62, 0.7, 0.85) * vA, vA); }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.rain = new THREE.LineSegments(g, this.rainMat);
    this.rain.frustumCulled = false;
    this.scene.add(this.rain);
  }

  /** Ground fog: big soft cards hugging the asphalt, thickest where survivors walk in and out. */
  private buildFog() {
    const smoke = this.assets.texture('vfx/smoke.png', { srgb: true });
    const cards: [number, number, number, number, number][] = [
      // x, y, z, scale, opacity
      [2.5, 0.7, -6.5, 9, 0.32], [-3.5, 0.6, -7.5, 10, 0.32], [-8, 0.9, -10, 12, 0.28], [7, 0.9, -9, 11, 0.26],
      [0, 1.2, -12, 16, 0.22], [-1.5, 0.35, -3.5, 7, 0.16], [3.5, 0.3, -2.5, 6, 0.14], [-4, 0.25, 1.5, 6, 0.1],
      [5, 1.6, -15, 18, 0.2], [-10, 1.4, -15, 18, 0.2],
    ];
    for (const [x, y, z, sc, op] of cards) {
      const m = new THREE.SpriteMaterial({ map: smoke, color: 0x36425a, opacity: op, depthWrite: false, transparent: true });
      m.rotation = Math.random() * Math.PI * 2;
      const sp = new THREE.Sprite(m);
      sp.position.set(x, y, z);
      sp.scale.set(sc, sc * 0.45, 1);
      this.scene.add(sp);
      this.fogCards.push({ s: sp, v: (Math.random() - 0.5) * 0.35, base: op });
    }
  }

  /** A few infected shambling through the fog in the distance: silhouettes, not a threat. */
  private async buildZombies() {
    const files = ['07_hoodie', '02_police', '13_nurse', '09_soldier', '14_hardhat'];
    const spots: [number, number, number][] = [[-12, -15, 1], [-6, -18, 1], [-15, -11, 1], [9, -19, -1], [13, -14, -1]];
    await Promise.all(files.map(async (f, i) => {
      try {
        const g = await this.assets.gltf(`models/zombies/${f}.glb`);
        const root = SkeletonUtils.clone(g.scene);
        root.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).frustumCulled = false; });
        const [x, z, dir] = spots[i];
        root.position.set(x, 0, z);
        root.rotation.y = Math.atan2(dir, 0.15 * (Math.random() - 0.5)) ;
        const mixer = new THREE.AnimationMixer(root);
        const clip = g.animations.find((c) => c.name === 'Walk') ?? g.animations[0];
        if (clip) { const a = mixer.clipAction(clip); a.timeScale = 1.1 + Math.random() * 0.3; a.time = Math.random() * clip.duration; a.play(); }
        this.scene.add(root);
        this.zombies.push({ root, mixer, dir, speed: 0.55 + Math.random() * 0.25, z });
      } catch { /* a missing zombie model only thins the crowd */ }
    }));
  }
}

// ------------------------------------------------------------------------------------------------ textures
function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')!] as const;
}

function skyTexture() {
  const [c, g] = canvas(4, 256);
  const grd = g.createLinearGradient(0, 0, 0, 256);
  grd.addColorStop(0, '#03050a');
  grd.addColorStop(0.45, '#0b1322');
  grd.addColorStop(0.72, '#1a2232');
  grd.addColorStop(1, '#0a0d14');
  g.fillStyle = grd; g.fillRect(0, 0, 4, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function radialTexture(inner: string, outer: string) {
  const [c, g] = canvas(128, 128);
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, inner); grd.addColorStop(1, outer);
  g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function moonTexture() {
  const [c, g] = canvas(256, 256);
  const grd = g.createRadialGradient(118, 112, 10, 128, 128, 118);
  grd.addColorStop(0, '#f2a25c'); grd.addColorStop(0.7, '#e06a24'); grd.addColorStop(1, '#b2420f');
  g.beginPath(); g.arc(128, 128, 118, 0, Math.PI * 2); g.fillStyle = grd; g.fill();
  g.save(); g.clip();
  // maria and craters
  for (let i = 0; i < 26; i++) {
    const x = 40 + Math.random() * 176, y = 40 + Math.random() * 176, r = 6 + Math.random() * 30;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2);
    g.fillStyle = `rgba(150, 50, 10, ${0.08 + Math.random() * 0.14})`; g.fill();
  }
  g.restore();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Dark facade with a few lit windows (one 2x2 window tile, repeated). */
function windowTexture() {
  const [c, g] = canvas(64, 64);
  g.fillStyle = '#0b0e15'; g.fillRect(0, 0, 64, 64);
  for (const [x, y] of [[10, 12], [38, 12], [10, 40], [38, 40]]) {
    const r = Math.random();
    g.fillStyle = r < 0.1 ? '#c8641e' : r < 0.13 ? '#3b4c70' : '#080a10';
    g.fillRect(x, y, 16, 14);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.NearestFilter;
  return t;
}

function fenceTexture() {
  const [c, g] = canvas(128, 128);
  g.clearRect(0, 0, 128, 128);
  g.strokeStyle = 'rgba(220,225,232,1)';
  g.lineWidth = 5;
  for (let i = -128; i < 256; i += 32) {
    g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 128, 128); g.stroke();
    g.beginPath(); g.moveTo(i + 128, 0); g.lineTo(i, 128); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Roughness for the wet ground: rough asphalt (light) with glossy puddles (dark). Also the reflection mask (inverted). */
function puddleTexture() {
  const [c, g] = canvas(512, 512);
  g.fillStyle = '#b0b0b0'; g.fillRect(0, 0, 512, 512);
  // fine wet sheen everywhere, puddles in the dips
  for (let i = 0; i < 2600; i++) {
    const v = 120 + Math.random() * 90;
    g.fillStyle = `rgba(${v},${v},${v},0.25)`;
    g.fillRect(Math.random() * 512, Math.random() * 512, 3 + Math.random() * 8, 3 + Math.random() * 8);
  }
  g.filter = 'blur(6px)';
  for (let i = 0; i < 46; i++) {
    const x = Math.random() * 512, y = Math.random() * 512, rx = 14 + Math.random() * 60, ry = 8 + Math.random() * 34;
    g.beginPath(); g.ellipse(x, y, rx, ry, Math.random() * Math.PI, 0, Math.PI * 2);
    g.fillStyle = `rgba(14,14,14,${0.7 + Math.random() * 0.3})`; g.fill();
  }
  g.filter = 'none';
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(5, 5);
  return t;
}

/** Reflector shader for puddles: the reflection only where the ground is glossy, rippled by the rain, fading with angle. */
function puddleReflectionShader() {
  return {
    name: 'PuddleReflection',
    uniforms: {
      color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null },
      tMask: { value: null }, time: { value: 0 },
    },
    vertexShader: /* glsl */`
      uniform mat4 textureMatrix;
      varying vec4 vUv; varying vec2 vMaskUv; varying vec3 vWorld;
      void main() {
        vUv = textureMatrix * vec4(position, 1.0);
        vMaskUv = uv * 5.0;
        vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D tDiffuse; uniform sampler2D tMask; uniform float time;
      varying vec4 vUv; varying vec2 vMaskUv; varying vec3 vWorld;
      void main() {
        float wet = 1.0 - texture2D(tMask, vMaskUv).g;          // roughness map: dark = puddle
        float puddle = smoothstep(0.35, 0.85, wet);
        // rain ripples wobble the reflection
        vec2 w = vec2(sin(vWorld.x * 9.0 + time * 3.0) + sin(vWorld.z * 13.0 - time * 2.3), cos(vWorld.z * 8.0 + time * 2.7)) * 0.004;
        vec4 uv = vUv; uv.xy += w * uv.w;
        vec3 refl = texture2DProj(tDiffuse, uv).rgb;
        float view = clamp(1.0 - normalize(cameraPosition - vWorld).y, 0.0, 1.0);
        float k = mix(0.08, 0.55, puddle) * (0.35 + 0.65 * view);
        gl_FragColor = vec4(refl * k, k);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  };
}
