// QA ONLY: the zombie code as it was before the locomotion variation system, kept to record before/after comparisons
// in the zombie lab (/zombie-lab.html). Not used by the game.
import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { Assets } from '../game/Assets';
import { Audio } from '../game/Audio';
import { ZOMBIE_KINDS, type ZombieKind, type ZombieKindDef } from '../game/config';
import { Level } from '../game/Level';

/** Offset between the rigged models' forward axis and our yaw convention (both +Z, checked in game). */
const MODEL_YAW = 0;
const RADIUS = 0.32;

type State = 'rise' | 'chase' | 'attack' | 'stagger' | 'dead';

export interface HitResult {
  zombie: Zombie;
  dist: number;
  point: THREE.Vector3;
  head: boolean;
}

export class Zombie {
  readonly root = new THREE.Group();
  readonly model: THREE.Object3D;
  readonly mixer: THREE.AnimationMixer;
  private actions = new Map<string, THREE.AnimationAction>();
  private current: THREE.AnimationAction | null = null;
  private bones: Record<'head' | 'neck' | 'pelvis' | 'spine' | 'calfL' | 'calfR', THREE.Object3D>;

  def!: ZombieKindDef;
  hp = 100;
  maxHp = 100;
  speed = 1;
  state: State = 'chase';
  stateT = 0;
  attackCd = 0;
  active = false;
  private attackDone = false;
  private attackLen = 1;
  private los = false;
  private losT = 0;
  private groanT = 0;
  private knock = new THREE.Vector3();
  readonly vel = new THREE.Vector3();
  readonly steer = new THREE.Vector3();
  private deadT = 0;
  /** Procedural hit jolt layered on top of the clips: amplitude, decays to 0. */
  private flinch = 0;
  /** Knocked down: get up with the Rise clip when the stagger ends. */
  private down = false;
  private flinchHead = 0;
  private flinchAxis = new THREE.Vector3(1, 0, 0);

  constructor(readonly modelName: string, gltf: GLTF) {
    this.model = SkeletonUtils.clone(gltf.scene);
    this.model.rotation.y = MODEL_YAW;
    this.model.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (m.isMesh) {
        m.castShadow = true;
        m.receiveShadow = true;
        m.frustumCulled = false;
      }
    });
    this.root.add(this.model);
    this.mixer = new THREE.AnimationMixer(this.model);
    for (const clip of gltf.animations) this.actions.set(clip.name, this.mixer.clipAction(clip));
    const find = (n: string) => {
      const b = this.model.getObjectByName(n);
      if (!b) throw new Error(`bone ${n} missing in ${modelName}`);
      return b;
    };
    this.bones = { head: find('Head'), neck: find('neck_01'), pelvis: find('pelvis'), spine: find('spine_02'), calfL: find('calf_l'), calfR: find('calf_r') };
    this.root.visible = false;
  }

  get position() { return this.root.position; }
  get alive() { return this.active && this.state !== 'dead'; }

  spawn(def: ZombieKindDef, pos: THREE.Vector3, rise: boolean, healthMult: number, speedMult: number) {
    this.def = def;
    this.maxHp = this.hp = def.health * healthMult;
    this.speed = THREE.MathUtils.lerp(def.speed[0], def.speed[1], Math.random()) * speedMult;
    this.root.position.copy(pos);
    this.root.scale.setScalar(def.scale * (0.95 + Math.random() * 0.1));
    this.root.rotation.y = Math.random() * Math.PI * 2;
    this.root.visible = true;
    this.active = true;
    this.attackCd = 0.5;
    this.vel.set(0, 0, 0);
    this.knock.set(0, 0, 0);
    this.groanT = 1 + Math.random() * 5;
    this.deadT = 0;
    this.flinch = this.flinchHead = 0;
    this.down = false;
    this.mixer.stopAllAction();
    this.current = null;
    if (rise) {
      this.setState('rise');
      this.play('Rise', { loop: false, fade: 0 });
    } else {
      this.setState('chase');
      this.playMove();
    }
    // desync identical clips
    this.mixer.update(Math.random() * 0.5);
  }

  despawn() {
    this.active = false;
    this.root.visible = false;
    this.mixer.stopAllAction();
  }

  private setState(s: State) {
    this.state = s;
    this.stateT = 0;
  }

  private play(name: string, o: { loop?: boolean; fade?: number; timeScale?: number } = {}) {
    const a = this.actions.get(name);
    if (!a) return 0;
    a.reset();
    a.setLoop(o.loop === false ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    a.clampWhenFinished = o.loop === false;
    a.timeScale = o.timeScale ?? 1;
    a.enabled = true;
    a.setEffectiveWeight(1);
    if (this.current && this.current !== a && (o.fade ?? 0.2) > 0) a.crossFadeFrom(this.current, o.fade ?? 0.2, false);
    else if (this.current && this.current !== a) this.current.stop();
    a.play();
    this.current = a;
    return a.getClip().duration / a.timeScale;
  }

  private playMove() {
    const clip = this.def.moveClip;
    const a = this.actions.get(clip);
    const ts = this.speed / this.def.clipSpeed;
    if (this.current === a && a) { a.timeScale = ts; return; }
    this.play(clip, { timeScale: ts, fade: 0.3 });
  }

  /** Upper chest in world space, for aim assist; null while dead or still rising out of the ground. */
  aimPoint(out: THREE.Vector3): THREE.Vector3 | null {
    if (!this.alive || this.state === 'rise') return null;
    this.bones.pelvis.getWorldPosition(_a);
    this.bones.neck.getWorldPosition(out);
    return out.lerp(_a, 0.35);
  }

  /** Body line from the hips to the centre of the head (world space), for aim assist; false while dead or rising. */
  aimSegment(lo: THREE.Vector3, hi: THREE.Vector3): boolean {
    if (!this.alive || this.state === 'rise') return false;
    this.bones.pelvis.getWorldPosition(lo);
    this.bones.head.getWorldPosition(_h);
    this.bones.neck.getWorldPosition(_n);
    hi.copy(_h).sub(_n).multiplyScalar(0.9).add(_h); // same head centre as the hit sphere
    lo.lerp(_n, 0.15);
    return true;
  }

  // --------------------------------------------------------------- hit volumes
  hitTest(ray: THREE.Ray, maxDist: number): { dist: number; head: boolean } | null {
    if (!this.alive) return null;
    const s = this.root.scale.x * (this.def.kind === 'brute' ? 1.35 : 1);
    // quick reject with a bounding sphere around the torso
    this.bones.pelvis.getWorldPosition(_a);
    if (ray.distanceSqToPoint(_a) > 1.6 * 1.6 * s * s) return null;

    this.bones.head.getWorldPosition(_h);
    this.bones.neck.getWorldPosition(_n);
    const headC = _hc.copy(_h).sub(_n).multiplyScalar(0.9).add(_h);
    const headR = 0.15 * s;
    let best: { dist: number; head: boolean } | null = null;
    const dh = raySphere(ray, headC, headR);
    if (dh !== null && dh < maxDist) best = { dist: dh, head: true };

    const db = rayCapsule(ray, _a, _n, 0.24 * s);
    if (db !== null && db < maxDist && (!best || db < best.dist - 0.05)) best = { dist: db, head: false };
    this.bones.calfL.getWorldPosition(_l1);
    this.bones.calfR.getWorldPosition(_l2);
    _l1.add(_l2).multiplyScalar(0.5);
    _l1.y = Math.max(this.root.position.y + 0.1, _l1.y - 0.35);
    const dl = rayCapsule(ray, _a, _l1, 0.17 * s);
    if (dl !== null && dl < maxDist && (!best || dl < best.dist - 0.05)) best = { dist: dl, head: false };
    return best;
  }

  /** Returns true if this hit killed it. */
  damage(amount: number, head: boolean, dir: THREE.Vector3, stagger: boolean): boolean {
    if (!this.alive) return false;
    this.hp -= amount;
    if (this.hp <= 0) {
      this.setState('dead');
      this.play('Death', { loop: false, fade: 0.1, timeScale: 1.1 });
      this.knock.copy(dir).setY(0).normalize().multiplyScalar(stagger ? 2.5 : 1);
      return true;
    }
    if (this.state === 'rise') return false;
    const canFlinch = Math.random() < this.def.flinchChance || (head && this.def.kind !== 'brute') || stagger;
    // every hit jolts the body a little on top of the animation; a flinch also plays a hit clip and stops it
    this.kickBody(dir, head, canFlinch ? 0.45 : 0.35);
    if (canFlinch && this.state !== 'stagger' && this.state !== 'attack') {
      const big = stagger && this.def.kind !== 'brute';
      this.setState('stagger');
      const len = this.play(big ? 'Hit_Knockback' : head ? 'Hit_Head' : 'Hit_Chest', { loop: false, fade: 0.06, timeScale: big ? 1.15 : 1.2 });
      this.stateT = -len;
      this.down = big;
      if (big) this.knock.copy(dir).setY(0).normalize().multiplyScalar(3);
    }
    return false;
  }

  private kickBody(dir: THREE.Vector3, head: boolean, k: number) {
    // rotate about the horizontal axis perpendicular to the shot so the torso bends away from it
    this.flinchAxis.set(dir.z, 0, -dir.x).normalize();
    this.flinch = Math.min(1, this.flinch + 0.6 * k);
    if (head) this.flinchHead = Math.min(1, this.flinchHead + 0.9 * k);
  }

  /** Apply the flinch on top of the animated pose (call after mixer.update). */
  private applyFlinch(dt: number) {
    if (this.flinch < 0.01 && this.flinchHead < 0.01) return;
    const rotate = (bone: THREE.Object3D, angle: number) => {
      bone.parent!.getWorldQuaternion(_pq);
      _q.setFromAxisAngle(this.flinchAxis, angle);
      // local = parent^-1 * world * parent * local
      bone.quaternion.premultiply(_pq.clone().invert().multiply(_q).multiply(_pq));
    };
    const e = (x: number) => Math.sin(Math.min(1, x) * Math.PI * 0.5);
    rotate(this.bones.spine, 0.45 * e(this.flinch));
    rotate(this.bones.head, 0.7 * e(this.flinchHead) + 0.15 * e(this.flinch));
    this.flinch *= Math.exp(-7 * dt);
    this.flinchHead *= Math.exp(-6 * dt);
  }

  update(dt: number, target: THREE.Vector3, level: Level, onAttack: (z: Zombie) => void, audio: Audio) {
    this.mixer.update(dt);
    if (this.state !== 'dead') this.applyFlinch(dt);
    this.stateT += dt;
    const pos = this.root.position;

    if (this.state === 'dead') {
      pos.addScaledVector(this.knock, dt);
      this.knock.multiplyScalar(Math.exp(-5 * dt));
      level.collide(pos, RADIUS * 0.8);
      this.deadT += dt;
      if (this.deadT > 4) pos.y -= dt * 0.35;
      if (this.deadT > 6.5) this.despawn();
      return;
    }

    this.attackCd -= dt;
    this.groanT -= dt;
    const toT = _t.copy(target).sub(pos).setY(0);
    const dist = toT.length();
    if (this.groanT < 0) {
      this.groanT = 3 + Math.random() * 7;
      if (dist < 30) audio.play(['z_moan_1', 'z_moan_2', 'z_moan_3', 'z_moan_4', 'z_moan_5', 'z_moan_6', 'z_undead_1', 'z_undead_2', 'z_undead_3', 'z_undead_4'],
        { at: pos.clone().setY(1.6), volume: 0.7, pitchVar: 0.1, refDistance: 2.5 });
    }

    switch (this.state) {
      case 'rise': {
        const len = this.actions.get('Rise')!.getClip().duration;
        if (this.stateT >= len * 0.95) { this.setState('chase'); this.playMove(); }
        return;
      }
      case 'stagger': {
        pos.addScaledVector(this.knock, dt);
        this.knock.multiplyScalar(Math.exp(-6 * dt));
        level.collide(pos, RADIUS);
        if (this.stateT >= 0) {
          if (this.down) {
            // Hit_Knockback ends on the ground; Rise starts there
            this.down = false;
            this.stateT = -this.play('Rise', { loop: false, fade: 0.1, timeScale: 1.3 }) * 0.92;
          } else { this.setState('chase'); this.playMove(); }
        }
        return;
      }
      case 'attack': {
        this.face(toT, dt, 10);
        if (!this.attackDone && this.stateT > this.attackLen * 0.45) {
          this.attackDone = true;
          if (dist < this.def.attackRange * this.root.scale.x + 0.6) onAttack(this);
        }
        if (this.stateT >= this.attackLen) { this.setState('chase'); this.playMove(); }
        return;
      }
      case 'chase': {
        const reach = this.def.attackRange * this.root.scale.x;
        this.losT -= dt;
        if (this.losT <= 0) {
          this.losT = 0.25 + Math.random() * 0.2;
          this.los = dist < 14 && level.lineOfSight(pos, target);
        }
        if (dist < reach && this.attackCd <= 0 && this.los) {
          this.setState('attack');
          this.attackDone = false;
          this.attackCd = this.def.attackInterval;
          const hook = Math.random() < 0.4;
          this.attackLen = this.play(hook ? 'Attack_Hook' : 'Attack_Scratch', { loop: false, fade: 0.12, timeScale: hook ? 0.85 : 1.25 });
          audio.play(['z_yell_1', 'z_yell_2', 'z_yell_3', 'z_yell_4', 'z_yell_5', 'z_yell_6', 'z_attack'], { at: pos.clone().setY(1.6), volume: 0.8, pitchVar: 0.1 });
          return;
        }
        // desired direction: straight at the player when visible, otherwise follow the flow field
        const desired = _d.set(0, 0, 0);
        if (this.los || dist < 1.5) desired.copy(toT).normalize();
        else if (!level.nav.flow(pos, desired)) desired.copy(toT).normalize();
        desired.addScaledVector(this.steer, 1.2);
        if (desired.lengthSq() > 1e-6) desired.normalize();
        const stop = dist < reach * 0.8;
        const sp = stop ? 0 : this.speed;
        this.vel.lerp(desired.multiplyScalar(sp), 1 - Math.exp(-6 * dt));
        pos.addScaledVector(this.vel, dt);
        level.collide(pos, RADIUS);
        this.face(this.vel.lengthSq() > 0.04 && !stop ? this.vel : toT, dt, 6);
        this.playMove();
        return;
      }
    }
  }

  private face(dir: THREE.Vector3, dt: number, rate: number) {
    if (dir.lengthSq() < 1e-6) return;
    const want = Math.atan2(dir.x, dir.z);
    let d = want - this.root.rotation.y;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    this.root.rotation.y += d * (1 - Math.exp(-rate * dt));
  }
}

export class ZombieManager {
  readonly root = new THREE.Group();
  readonly zombies: Zombie[] = [];
  private templates = new Map<string, GLTF>();
  private navT = 0;
  onAttack: (z: Zombie) => void = () => {};

  constructor(private assets: Assets, private level: Level, private audio: Audio) {}

  async load(names: string[]) {
    await Promise.all(names.map(async (n) => {
      if (this.templates.has(n)) return;
      this.templates.set(n, await this.assets.gltf(`models/zombies/${n}.glb`));
    }));
  }

  /** Load the remaining models in the background. */
  streamRest() {
    const all = new Set(Object.values(ZOMBIE_KINDS).flatMap((k) => k.models));
    let chain = Promise.resolve();
    for (const n of all) {
      if (this.templates.has(n)) continue;
      chain = chain.then(() => this.load([n])).catch(() => {});
    }
  }

  get aliveCount() {
    let c = 0;
    for (const z of this.zombies) if (z.alive) c++;
    return c;
  }

  spawn(kind: ZombieKind, pos: THREE.Vector3, rise: boolean, healthMult: number, speedMult: number) {
    const def = ZOMBIE_KINDS[kind];
    const ready = def.models.filter((m) => this.templates.has(m));
    if (!ready.length) return null;
    const name = ready[(Math.random() * ready.length) | 0];
    let z = this.zombies.find((q) => !q.active && q.modelName === name);
    if (!z) {
      z = new Zombie(name, this.templates.get(name)!);
      this.zombies.push(z);
      this.root.add(z.root);
    }
    z.spawn(def, pos, rise, healthMult, speedMult);
    return z;
  }

  update(dt: number, target: THREE.Vector3) {
    this.navT -= dt;
    if (this.navT <= 0) {
      this.navT = 0.25;
      this.level.nav.update(target);
    }
    // separation so the horde doesn't collapse into a single point
    const live = this.zombies.filter((z) => z.alive);
    for (const z of live) z.steer.set(0, 0, 0);
    for (let i = 0; i < live.length; i++) {
      for (let j = i + 1; j < live.length; j++) {
        const a = live[i], b = live[j];
        const dx = a.position.x - b.position.x, dz = a.position.z - b.position.z;
        const d2 = dx * dx + dz * dz;
        const min = 0.8;
        if (d2 > min * min || d2 < 1e-6) continue;
        const d = Math.sqrt(d2), k = (min - d) / min;
        a.steer.x += (dx / d) * k; a.steer.z += (dz / d) * k;
        b.steer.x -= (dx / d) * k; b.steer.z -= (dz / d) * k;
        // hard push so they never overlap
        const push = (min * 0.6 - d) * 0.5;
        if (push > 0) {
          a.position.x += (dx / d) * push; a.position.z += (dz / d) * push;
          b.position.x -= (dx / d) * push; b.position.z -= (dz / d) * push;
        }
      }
    }
    for (const z of this.zombies) {
      if (z.active) z.update(dt, target, this.level, this.onAttack, this.audio);
    }
  }

  hitscan(ray: THREE.Ray, maxDist: number): HitResult | null {
    let best: HitResult | null = null;
    for (const z of this.zombies) {
      const h = z.hitTest(ray, best ? best.dist : maxDist);
      if (h) best = { zombie: z, dist: h.dist, head: h.head, point: ray.at(h.dist, new THREE.Vector3()) };
    }
    return best;
  }

  clear() {
    for (const z of this.zombies) z.despawn();
  }
}

// ---------------------------------------------------------------- geometry helpers
const _a = new THREE.Vector3(), _h = new THREE.Vector3(), _n = new THREE.Vector3(), _hc = new THREE.Vector3();
const _l1 = new THREE.Vector3(), _l2 = new THREE.Vector3(), _t = new THREE.Vector3(), _d = new THREE.Vector3();
const _w = new THREE.Vector3(), _u = new THREE.Vector3();
const _q = new THREE.Quaternion(), _pq = new THREE.Quaternion();

function raySphere(ray: THREE.Ray, c: THREE.Vector3, r: number): number | null {
  const oc = _w.copy(ray.origin).sub(c);
  const b = oc.dot(ray.direction);
  const cc = oc.lengthSq() - r * r;
  const disc = b * b - cc;
  if (disc < 0) return null;
  const t = -b - Math.sqrt(disc);
  return t >= 0 ? t : null;
}

/** Approximate ray vs capsule: distance along the ray to the first point within r of the segment. */
function rayCapsule(ray: THREE.Ray, a: THREE.Vector3, b: THREE.Vector3, r: number): number | null {
  const pRay = new THREE.Vector3(), pSeg = new THREE.Vector3();
  const d2 = ray.distanceSqToSegment(a, b, pRay, pSeg);
  if (d2 > r * r) return null;
  const tClose = _u.copy(pRay).sub(ray.origin).dot(ray.direction);
  const t = tClose - Math.sqrt(r * r - d2);
  return t >= 0 ? t : tClose >= 0 ? 0 : null;
}
