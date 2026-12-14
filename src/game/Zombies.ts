import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { directionalWeights, type DirectionalSet } from './anim/DirectionalBlend';
import { BRUTE_UAL2, ZOMBIE_EMERGE, ZOMBIE_RUN_DIRS, ZOMBIE_UAL2, ZOMBIE_WALK_DIRS } from './anim/sets';
import { hipHeight, retargetUal2, UAL2_CAL, UAL2_FILE, ual2Speed } from './anim/Ual2';
import { Assets } from './Assets';
import { Audio } from './Audio';
import { ZOMBIE_KINDS, type ZombieKind, type ZombieKindDef } from './config';
import type { Gait } from './Gait';
import { measureGait } from './Gait';
import { Level } from './Level';
import { hash, isLocoClip, makeProfile, rng, styleFor, VARIANTS, type BaseClip, type Injury, type VariantId, type Wounds, type ZombieProfile } from './zombie/variation';
import { ZombieMotion } from './zombie/ZombieMotion';

/** Offset between the rigged models' forward axis and our yaw convention (both +Z, checked in game). */
const MODEL_YAW = 0;
const RADIUS = 0.32;

type State = 'rise' | 'chase' | 'alert' | 'attack' | 'stagger' | 'dead';
/** How a zombie enters: walking in, getting up off the ground (Rise) or clawing up out of it ('emerge'). */
export type RiseMode = boolean | 'emerge';
export type EmergeHandler = (z: Zombie, stage: number) => void;
/**
 * Zombie_Spawn's timing (fractions of the clip, from qa/ual2/AUDIT.md): the head clears the ground at 0.32 and the feet
 * at 0.62. Beats: the ground cracks just before the hands break through, then the head, then the feet. Until `hidden`
 * nothing shows above ground, so the body can still be turned to face the player; the clip itself turns `turn` rad.
 */
const EMERGE = { beats: [0.14, 0.3, 0.6], hidden: 0.2, turn: 0 };
// (measured in the zombie lab's emerge scene: the hips end the clip ~10° off its facing, a small turn the crossfade into
// the walk takes up, so `turn` stays 0)

export interface HitResult {
  zombie: Zombie;
  dist: number;
  point: THREE.Vector3;
  head: boolean;
  region: HitRegion;
}

export type HitRegion = 'head' | 'torso' | 'leg_l' | 'leg_r' | 'arm_l' | 'arm_r';

/** Animation level of detail by distance: near = every frame, full layer, foot locking; far = 12 fps, clips only. */
export const ZOMBIE_LOD = { near: 14, medium: 32 } as const;
const LOD_STEP = [0, 1 / 30, 1 / 12] as const;
/** Turn rate limits (rad/s): heavier zombies swing round slower and slow down to do it. */
const TURN_RATE = { walker: 2.6, runner: 4.2, brute: 1.7, crawl: 1.3 } as const;
/** How quickly a zombie's velocity follows where it wants to go (1/s): runners carry momentum and overshoot. */
const ACCEL = { walker: 6, runner: 2.6, brute: 4 } as const;
/**
 * Spotting the player: the first clear sight within this range may set off a scream (Alert_Scream) and then a charge
 * (a speed boost for a few seconds). Chance by kind; at most one scream starts per SCREAM_GAP seconds across the horde.
 */
const ALERT = { range: 14, minDist: 3.2, chance: { walker: 0.3, runner: 0.9, brute: 1 }, boost: { walker: 0.2, runner: 0.3, brute: 0.25 }, charge: { walker: 1.5, runner: 2.5, brute: 2 } } as const;
const SCREAM_GAP = 1.2;
let lastScream = -Infinity;
/** Standing attacks: the clip, how likely, playback rate, and when in the clip the blow lands (fraction). */
const ATTACKS = [
  { clip: 'Attack_Lunge', w: 0.32, rate: 1, hit: 0.4 },
  { clip: 'Attack_Lunge_M', w: 0.32, rate: 1, hit: 0.4 },
  { clip: 'Attack_Scratch', w: 0.36, rate: 1.25, hit: 0.45 },
] as const;
/**
 * Brutes: the lunges and a heavy uppercut (UAL2 Melee_Uppercut, 1.07 s: the fist passes chin height at 0.6-0.7 of the
 * clip, 1.0-1.1 m out; it ends with the hips back over the feet). Not their Attack_Hook: a 0.47 s jab that slides its
 * feet 32 cm/s and ends with the hips 0.3 m ahead (qa/ual2/AUDIT.md, motion booth).
 */
const BRUTE_ATTACKS = [
  { clip: 'Attack_Lunge', w: 0.3, rate: 1, hit: 0.4 },
  { clip: 'Attack_Lunge_M', w: 0.3, rate: 1, hit: 0.4 },
  { clip: 'Melee_Uppercut', w: 0.4, rate: 1, hit: 0.6 },
] as const;
type Attack = { clip: string; w: number; rate: number; hit: number };
/** Eye height of the player above their feet, for the zombies' look target. */
const PLAYER_EYE = 1.45;
/**
 * Eight-way locomotion (UAL2 side-steps and back-steps around the zombie's own forward style). Within `engage` metres of
 * a player it can see, a zombie keeps facing them and moves in whatever direction it decides: sidestepping a neighbour
 * (separation), stepping round one that blocks its way (flank), backing off after an attack (backoff, chance by kind),
 * or shuffling round the player while its attack recovers (circle, chance by kind). Limping, dragging, crawling and
 * charging zombies never do: they turn and go. Speeds off the facing are capped against the forward speed (`cap`: side,
 * back), the loops slowing to match so the feet stay planted.
 */
const DIRECTIONAL = {
  engage: 7,
  cap: { side: 0.75, back: 0.65 },
  backoff: { chance: { walker: 0.3, runner: 0.45, brute: 0 }, time: [0.5, 1.1] },
  circle: { chance: { walker: 0.35, runner: 0.6, brute: 0 }, pace: 0.6 },
  flank: { ahead: 2.2, lateral: 0.6, hold: 0.7, strength: 0.9 },
} as const;

type BoneKey = 'head' | 'neck' | 'pelvis' | 'spine' | 'calfL' | 'calfR' | 'thighL' | 'thighR' | 'footL' | 'footR'
  | 'upperarmL' | 'upperarmR' | 'lowerarmL' | 'lowerarmR' | 'handL' | 'handR';

export class Zombie {
  readonly root = new THREE.Group();
  readonly model: THREE.Object3D;
  readonly mixer: THREE.AnimationMixer;
  private actions = new Map<string, THREE.AnimationAction>();
  /** Blend weights the actions are moving toward, and how fast (1 / fade time). */
  private targets = new Map<THREE.AnimationAction, number>();
  private fadeRate = 5;
  private bones: Record<BoneKey, THREE.Object3D>;
  /** Procedural layer and crawl (see zombie/ZombieMotion.ts). */
  readonly motion: ZombieMotion;

  def!: ZombieKindDef;
  profile!: ZombieProfile;
  hp = 100;
  maxHp = 100;
  speed = 1;
  state: State = 'chase';
  stateT = 0;
  attackCd = 0;
  active = false;
  private attackDone = false;
  private attackLen = 1;
  private attackHit = 0.45;
  /** Has seen the player (the alert happens once); seconds of charge boost left after a scream. */
  private alerted = false;
  private charge = 0;
  private los = false;
  private losT = 0;
  private groanT = 0;
  /** The rise one-shot playing: Rise (a get-up from lying down) or ZOMBIE_EMERGE (clawing up out of the ground). */
  private riseClip = 'Rise';
  /** Emerge beats passed so far (see EMERGE). */
  private emergeStage = 0;
  private knock = new THREE.Vector3();
  readonly vel = new THREE.Vector3();
  readonly steer = new THREE.Vector3();
  private deadT = 0;
  /** Procedural hit jolt layered on top of the clips: amplitude, decays to 0. */
  private flinch = 0;
  /** Knocked down: get up with the Rise clip when the stagger ends (or start crawling, legs gone). */
  private down = false;
  private flinchHead = 0;
  private flinchAxis = new THREE.Vector3(1, 0, 0);
  /** Wounds so far and the movement they give (see zombie/variation.ts styleFor). */
  readonly wounds: Wounds = { legL: 0, legR: 0, armL: 0, armR: 0, hp: 1, down: false };
  injury: Injury = 'healthy';
  moveLabel = '';
  private base: BaseClip | null = 'Walk';
  /** Eight-way set around the base loop (null without the UAL2 clips, or for a crawler), and its current blend. */
  private dirSet: DirectionalSet | null = null;
  private dirW = new Map<string, number>();
  /** Every loop the locomotion may show (the base and, with a set, its UAL2 steps), cached at restyle. */
  private locoLoops: string[] = [];
  private dirPerLoop = 1;
  private legYaw = 0;
  private travelYaw = 0;
  /** Ground velocity actually covered (after collisions and the horde's pushes), smoothed: what the legs show. */
  private readonly gv = new THREE.Vector3();
  private readonly lastPos = new THREE.Vector3();
  /** Forward speed over the base loop's own pace (the variant's cadence and the wave's speed-up). */
  private cadence = 1;
  /** AI: something is in the way toward the player (set by the manager), the side to step round it, and for how long. */
  blocked = false;
  private flankT = 0;
  private flankSide = 1;
  private backT = 0;
  private circler = false;
  private circleSide = 1;
  /** Shared stride phase (left foot down at 0), advanced by the ground speed over the measured stride. */
  private strideP = 0;
  private yawPrev = 0;
  private turnRate = 0;
  lod: 0 | 1 | 2 = 0;
  private animAcc = 0;
  private time = 0;

  constructor(readonly modelName: string, gltf: GLTF, private gait: Map<string, Gait>,
    extra: Map<string, THREE.AnimationClip> = new Map(), private hips = 0.92) {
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
    for (const [name, clip] of extra) if (!this.actions.has(name)) this.actions.set(name, this.mixer.clipAction(clip));
    const find = (n: string) => {
      const b = this.model.getObjectByName(n);
      if (!b) throw new Error(`bone ${n} missing in ${modelName}`);
      return b;
    };
    this.bones = {
      head: find('Head'), neck: find('neck_01'), pelvis: find('pelvis'), spine: find('spine_02'), calfL: find('calf_l'), calfR: find('calf_r'),
      thighL: find('thigh_l'), thighR: find('thigh_r'), footL: find('foot_l'), footR: find('foot_r'),
      upperarmL: find('upperarm_l'), upperarmR: find('upperarm_r'), lowerarmL: find('lowerarm_l'), lowerarmR: find('lowerarm_r'),
      handL: find('hand_l'), handR: find('hand_r'),
    };
    this.motion = new ZombieMotion(this.model, this.root);
    this.root.visible = false;
  }

  get position() { return this.root.position; }
  get alive() { return this.active && this.state !== 'dead'; }

  /**
   * Bring this zombie into play. Everything about how it moves comes from `profile` (drawn from a seed), so the same
   * seed gives the same zombie: speed, size, facing, posture, stride and its locomotion style.
   */
  spawn(def: ZombieKindDef, pos: THREE.Vector3, rise: RiseMode, healthMult: number, speedMult: number, profile: ZombieProfile) {
    this.def = def;
    this.profile = profile;
    const r = rng(hash(profile.seed, 3));
    this.maxHp = this.hp = def.health * healthMult;
    this.speed = THREE.MathUtils.lerp(def.speed[0], def.speed[1], r()) * profile.speedMul * speedMult;
    this.root.position.copy(pos);
    this.root.scale.setScalar(def.scale * (0.95 + r() * 0.1));
    this.root.rotation.y = this.yawPrev = r() * Math.PI * 2;
    this.root.visible = true;
    this.active = true;
    this.attackCd = 0.5;
    this.alerted = false;
    this.charge = 0;
    this.vel.set(0, 0, 0);
    this.knock.set(0, 0, 0);
    this.groanT = 1 + Math.random() * 5;
    this.deadT = 0;
    this.flinch = this.flinchHead = 0;
    this.down = false;
    Object.assign(this.wounds, { legL: 0, legR: 0, armL: 0, armR: 0, hp: 1, down: false });
    this.strideP = profile.phase;
    this.time = 0;
    this.animAcc = 0;
    this.motion.setProfile(profile);
    this.restyle(true);
    // ground speed from the loop's own pace (its measured stride over its length), so the feet never play sped up;
    // the wave's speed-up only half applies for the same reason
    const g = this.base ? this.gait.get(this.base) : undefined;
    const loop = this.base ? this.actions.get(this.base) : undefined;
    if (g && loop && g.cycle > 0.05) {
      const [c0, c1] = VARIANTS[profile.variant].cadence ?? [1.1, 1.35];
      const natural = (g.cycle / loop.getClip().duration) * this.root.scale.x * profile.stride;
      this.speed = natural * THREE.MathUtils.lerp(c0, c1, rng(hash(profile.seed, 5))()) * (1 + (speedMult - 1) * 0.5);
    }
    this.cadence = g && loop && g.cycle > 0.05 ? this.speed / ((g.cycle / loop.getClip().duration) * this.root.scale.x * profile.stride) : 1;
    const ar = rng(hash(profile.seed, 41));
    this.circler = ar() < DIRECTIONAL.circle.chance[def.kind];
    this.circleSide = ar() < 0.5 ? 1 : -1;
    this.blocked = false; this.flankT = this.backT = 0;
    this.legYaw = this.travelYaw = 0;
    this.gv.set(0, 0, 0);
    this.lastPos.copy(pos);
    this.mixer.stopAllAction();
    for (const a of this.actions.values()) a.setEffectiveWeight(0);
    this.targets.clear();
    this.riseClip = rise === 'emerge' && this.actions.has(ZOMBIE_EMERGE) ? ZOMBIE_EMERGE : 'Rise';
    this.emergeStage = 0;
    if (rise) {
      this.setState('rise');
      this.play(this.riseClip, { loop: false, fade: 0 });
      // pose it now: a far zombie's first animation step can be a few frames away (LOD), and until then it would show
      // its last pose standing above the ground
      this.blend(0);
      this.mixer.update(0);
    } else {
      this.setState('chase');
      this.playMove(true);
    }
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

  /** The movement style from the born variant and the wounds so far. */
  private restyle(instant = false) {
    const st = styleFor(this.profile.variant, this.wounds);
    this.base = st.base;
    this.injury = st.injury;
    this.moveLabel = st.label;
    this.motion.setStyle(st.style, instant);
    this.motion.setCrawl(st.base === null, instant);
    // the eight-way set: the base loop forward, UAL2 for the rest (runners back off with the walking set)
    const dirs = st.base === 'Run' || st.base === 'Sprint' ? ZOMBIE_RUN_DIRS : ZOMBIE_WALK_DIRS;
    const set: DirectionalSet | null = st.base && this.actions.has(st.base) ? { F: st.base } : null;
    if (set) for (const [k, n] of Object.entries(dirs) as [keyof DirectionalSet, string][]) if (this.actions.has(n)) set[k] = n;
    // a limp or a dragged leg keeps its own forward loop and turns to go (the UAL2 steps are two good legs)
    this.dirSet = set && set.L && set.R && !/Limp|Drag/.test(st.base ?? '') ? set : null;
    this.locoLoops = this.dirSet ? [...new Set(Object.values(this.dirSet) as string[])] : st.base ? [st.base] : [];
  }

  /** Something is in the way, `lateral` m to the left (< 0: right): step round it on the far side, keeping to one side. */
  flankAround(lateral: number) {
    if (!this.blocked && this.flankT <= 0) this.flankSide = Math.abs(lateral) < 0.08 ? (this.profile.seed & 1 ? 1 : -1) : lateral > 0 ? -1 : 1;
    this.blocked = true;
  }

  /** Can turn its legs away from its facing: on its feet with both legs working, not charging. */
  private get canStrafe() {
    const S = this.motion.style;
    return this.dirSet !== null && !this.crawling && S.limp < 0.15 && S.drag < 0.15 && this.charge <= 0;
  }

  /** Distance a loop's feet cover per loop on this body (m): the base loop measured, UAL2 from its calibration. */
  private readonly cycleOf = (n: string) => {
    const a = this.actions.get(n);
    if (!a) return 0;
    if (n === this.base) {
      const g = this.gait.get(n);
      return (g && g.cycle > 0.05 ? g.cycle : this.def.clipSpeed * a.getClip().duration) * this.root.scale.x * this.profile.stride;
    }
    return ual2Speed(n, this.hips, this.root.scale.x) * a.getClip().duration;
  };

  /**
   * The eight-way blend for travel at `theta` (rad from the facing, + = left) into `out`: its hips turn, the distance
   * one loop covers along the travel, the loops' own pace there (loops/s), and the fastest it may go that way (m/s).
   */
  private directional(theta: number, out: Map<string, number>) {
    const r = directionalWeights(theta, this.dirSet!, out, this.cycleOf);
    let rate = 0;
    for (const [n, w] of out) rate += w / this.actions.get(n)!.getClip().duration;
    const a = Math.abs(Math.atan2(Math.sin(theta), Math.cos(theta)));
    const C = DIRECTIONAL.cap;
    const cap = a <= Math.PI / 2 ? 1 - (1 - C.side) * (a / (Math.PI / 2)) : C.side - (C.side - C.back) * ((a - Math.PI / 2) / (Math.PI / 2));
    return { legYaw: r.legYaw, perLoop: r.speed, max: Math.min(this.cadence * rate * r.speed, this.speed * cap) };
  }

  get crawling() { return this.base === null; }

  /** Start a clip on its own (one-shots: rise, attacks, hits, death), fading the others out over `fade` seconds. */
  private play(name: string, o: { loop?: boolean; fade?: number; timeScale?: number } = {}) {
    const a = this.actions.get(name);
    if (!a) return 0;
    a.reset();
    a.setLoop(o.loop === false ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    a.clampWhenFinished = o.loop === false;
    a.timeScale = o.timeScale ?? 1;
    a.play();
    this.targets.clear();
    this.targets.set(a, 1);
    const fade = o.fade ?? 0.2;
    this.fadeRate = fade > 0 ? 3 / fade : Infinity;
    return a.getClip().duration / a.timeScale;
  }

  /**
   * Locomotion: the style's base loop (its clock driven by the stride phase, not the mixer) blended with Idle by the
   * ground speed, so a zombie that stops stands instead of walking in place. A crawler lies on top of Idle.
   */
  private playMove(instant = false) {
    const idle = this.actions.get('Idle');
    this.targets.clear();
    if (idle) { idle.timeScale = 1; idle.setLoop(THREE.LoopRepeat, Infinity); if (!idle.isRunning()) idle.play(); }
    this.fadeRate = instant ? Infinity : 3 / 0.3;
    if (!this.dirSet || !this.dirW.size) { this.dirW.clear(); if (this.base) this.dirW.set(this.base, 1); }
    this.updateLocoTargets();
  }

  /** Locomotion loops (clocks driven by the stride phase) weighted by the eight-way blend, and Idle by the speed. */
  private updateLocoTargets() {
    const idle = this.actions.get('Idle');
    const k = this.base ? THREE.MathUtils.clamp(Math.hypot(this.gv.x, this.gv.z) / 0.5, 0, 1) : 0;
    this.targets.clear();
    let any = false;
    for (const [n, w] of this.dirW) {
      const a = this.actions.get(n);
      if (!a) continue;
      // (isRunning() is always false here: the loops' clocks are driven by hand at timeScale 0)
      if (!a.isScheduled()) { a.timeScale = 0; a.setLoop(THREE.LoopRepeat, Infinity); a.setEffectiveWeight(0); a.play(); }
      this.targets.set(a, (idle ? k : 1) * w);
      any = true;
    }
    if (idle) this.targets.set(idle, any ? 1 - k : 1);
  }

  /** Move every action's weight toward its target and keep the total at 1 (no blending toward the bind pose). */
  private blend(dt: number) {
    const k = Number.isFinite(this.fadeRate) ? 1 - Math.exp(-this.fadeRate * dt) : 1;
    let sum = 0;
    for (const a of this.actions.values()) {
      const w0 = a.getEffectiveWeight();
      const goal = this.targets.get(a) ?? 0;
      if (w0 === 0 && goal === 0) continue;
      let w = w0 + (goal - w0) * k;
      if (goal === 0 && w < 0.01) { w = 0; a.stop(); }
      a.setEffectiveWeight(w);
      sum += w;
    }
    if (sum > 1e-4 && Math.abs(sum - 1) > 1e-3) for (const a of this.actions.values()) {
      const w = a.getEffectiveWeight();
      if (w > 0) a.setEffectiveWeight(w / sum);
    }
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
  /** Nearest hit along the ray: head sphere, torso capsule, and a capsule per upper/lower limb segment. */
  hitTest(ray: THREE.Ray, maxDist: number): { dist: number; head: boolean; region: HitRegion } | null {
    if (!this.alive) return null;
    const s = this.root.scale.x * (this.def.kind === 'brute' ? 1.35 : 1);
    // quick reject with a bounding sphere around the torso (a crawler lies along the ground: a bigger sphere)
    this.bones.pelvis.getWorldPosition(_a);
    if (ray.distanceSqToPoint(_a) > 1.7 * 1.7 * s * s) return null;

    this.bones.head.getWorldPosition(_h);
    this.bones.neck.getWorldPosition(_n);
    const headC = _hc.copy(_h).sub(_n).multiplyScalar(0.9).add(_h);
    const headR = 0.15 * s;
    let best: { dist: number; head: boolean; region: HitRegion } | null = null;
    const dh = raySphere(ray, headC, headR);
    if (dh !== null && dh < maxDist) best = { dist: dh, head: true, region: 'head' };
    const consider = (d: number | null, region: HitRegion) => {
      if (d !== null && d < maxDist && (!best || d < best.dist - (best.head ? 0.05 : 0))) best = { dist: d, head: false, region };
    };
    consider(rayCapsule(ray, _a, _n, 0.24 * s), 'torso');
    const B = this.bones;
    const seg = (x: THREE.Object3D, y: THREE.Object3D, r: number, region: HitRegion) =>
      consider(rayCapsule(ray, x.getWorldPosition(_l1), y.getWorldPosition(_l2), r * s), region);
    seg(B.thighL, B.calfL, 0.12, 'leg_l'); seg(B.calfL, B.footL, 0.085, 'leg_l');
    seg(B.thighR, B.calfR, 0.12, 'leg_r'); seg(B.calfR, B.footR, 0.085, 'leg_r');
    seg(B.upperarmL, B.lowerarmL, 0.075, 'arm_l'); seg(B.lowerarmL, B.handL, 0.06, 'arm_l');
    seg(B.upperarmR, B.lowerarmR, 0.075, 'arm_r'); seg(B.lowerarmR, B.handR, 0.06, 'arm_r');
    return best;
  }

  /** Returns true if this hit killed it. `region` (where it was hit) drives the injury states. */
  damage(amount: number, head: boolean, dir: THREE.Vector3, stagger: boolean, region?: HitRegion): boolean {
    if (!this.alive) return false;
    this.hp -= amount;
    if (this.hp <= 0) {
      this.setState('dead');
      this.play('Death', { loop: false, fade: 0.1, timeScale: 1.1 });
      this.motion.setCrawl(false, true);
      this.knock.copy(dir).setY(0).normalize().multiplyScalar(stagger ? 2.5 : 1);
      return true;
    }
    // wounds: a limb counts a hit when the shot carried real damage (a fifth of full health, or a stagger)
    const w = this.wounds;
    w.hp = this.hp / this.maxHp;
    const counts = stagger || amount >= this.maxHp * 0.2;
    if (counts && region === 'leg_l') w.legL++;
    else if (counts && region === 'leg_r') w.legR++;
    else if (counts && region === 'arm_l') w.armL++;
    else if (counts && region === 'arm_r') w.armR++;
    const wasCrawling = this.crawling;
    this.restyle();
    if (this.state === 'rise') return false;
    const canFlinch = Math.random() < this.def.flinchChance || (head && this.def.kind !== 'brute') || stagger;
    // every hit jolts the body a little on top of the animation; a flinch also plays a hit clip and stops it
    this.kickBody(dir, head, canFlinch ? 0.45 : 0.35);
    if (this.crawling) {
      // a crawler only jolts; one that just lost its legs drops where it stands
      if (!wasCrawling) { this.setState('chase'); this.playMove(); }
      return false;
    }
    // a leg shot that staggers takes the legs out from under it
    const legShot = region === 'leg_l' || region === 'leg_r';
    if (canFlinch && this.state !== 'stagger' && this.state !== 'attack') {
      const big = (stagger || (legShot && counts && Math.random() < 0.35)) && this.def.kind !== 'brute';
      this.setState('stagger');
      const len = this.play(big ? 'Hit_Knockback' : head ? 'Hit_Head' : 'Hit_Chest', { loop: false, fade: 0.06, timeScale: big ? 1.15 : 1.2 });
      this.stateT = -len;
      this.down = big;
      w.down = big;
      if (big) { this.knock.copy(dir).setY(0).normalize().multiplyScalar(3); this.restyle(); }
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

  /**
   * Pose the body: blend weights, the stride loop's clock, the mixer, the hit jolt and the procedural layer. Runs every
   * frame near the camera, at 30 fps at medium range and 12 fps far away (the pose holds in between).
   */
  private animate(dt: number) {
    this.animAcc += dt;
    if (this.animAcc < LOD_STEP[this.lod]) return;
    const step = this.animAcc;
    this.animAcc = 0;
    const ground = Math.hypot(this.gv.x, this.gv.z);
    const locomoting = this.state === 'chase';
    // the eight-way blend follows where the body actually goes relative to where it faces (held while nearly still)
    let legYaw = 0;
    if (locomoting && this.dirSet) {
      if (ground > 0.08) {
        const t = Math.atan2(this.gv.x, this.gv.z) - this.root.rotation.y;
        this.travelYaw = Math.atan2(Math.sin(t), Math.cos(t));
      }
      const d = this.directional(this.travelYaw, this.dirW);
      legYaw = d.legYaw;
      this.dirPerLoop = d.perLoop;
    } else if (locomoting) {
      this.dirW.clear();
      if (this.base) this.dirW.set(this.base, 1);
      this.dirPerLoop = this.base ? this.cycleOf(this.base) : 1;
    }
    this.legYaw = THREE.MathUtils.damp(this.legYaw, legYaw, 10, step);
    if (locomoting) this.updateLocoTargets();
    this.blend(step);
    if (locomoting && this.dirPerLoop > 0.05) this.strideP = fract(this.strideP + (ground / this.dirPerLoop) * step);
    // every locomotion loop still showing keeps to the shared stride (the base loop with the limp's timing)
    let fwd = 1;
    for (const n of this.locoLoops) {
      const a = this.actions.get(n);
      if (!a || a.getEffectiveWeight() <= 0) continue;
      const ph = n === this.base ? this.motion.clipPhase(this.strideP, this.gait.get(n)?.phase ?? 0) : fract(this.strideP + (UAL2_CAL[n]?.phase ?? 0));
      a.time = ph * a.getClip().duration;
    }
    if (locomoting && this.base) fwd = this.dirW.get(this.base) ?? 0;
    this.mixer.update(step);
    if (this.state !== 'dead') {
      this.applyFlinch(step);
      this.motion.apply(step, {
        phase: this.strideP, speed: ground, turn: this.turnRate, lod: this.lod,
        grounded: this.state === 'chase' || this.state === 'attack' || this.state === 'alert',
        legYaw: this.legYaw, forward: fwd,
      });
    }
  }

  update(dt: number, target: THREE.Vector3, level: Level, onAttack: (z: Zombie) => void, audio: Audio, onEmerge: EmergeHandler = () => {}) {
    this.time += dt;
    // ground covered since last frame, every push included
    if (dt > 0) {
      _w.subVectors(this.root.position, this.lastPos).setY(0).divideScalar(dt);
      if (_w.lengthSq() > 100) _w.set(0, 0, 0); // a teleport (spawn, despawn), not movement
      this.gv.lerp(_w, 1 - Math.exp(-10 * dt));
    }
    this.lastPos.copy(this.root.position);
    this.animate(dt);
    this.stateT += dt;
    const pos = this.root.position;
    const yaw = this.root.rotation.y;
    this.turnRate = THREE.MathUtils.damp(this.turnRate, Math.atan2(Math.sin(yaw - this.yawPrev), Math.cos(yaw - this.yawPrev)) / Math.max(dt, 1e-4), 8, dt);
    this.yawPrev = yaw;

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
        { at: pos.clone().setY(this.crawling ? 0.4 : 1.6), volume: 0.7, pitchVar: 0.1, refDistance: 2.5 });
    }

    // look at the player while it can see them (less during clips that aim the head themselves)
    this.motion.lookAt.set(target.x, target.y + PLAYER_EYE, target.z);
    this.motion.lookWant = !this.los || dist > 16 ? 0
      : this.state === 'chase' ? 1 : this.state === 'attack' ? 0.6 : this.state === 'alert' ? 0.35 : 0;

    switch (this.state) {
      case 'alert': {
        // stand and scream at the player, turning to face them; then the charge
        this.vel.multiplyScalar(Math.exp(-8 * dt));
        this.face(toT, dt, 8, TURN_RATE[this.def.kind] * 1.5);
        if (this.stateT >= this.attackLen * 0.85) {
          this.charge = ALERT.charge[this.def.kind];
          this.setState('chase');
          this.playMove();
        }
        return;
      }
      case 'rise': {
        const len = this.actions.get(this.riseClip)!.getClip().duration;
        if (this.riseClip === ZOMBIE_EMERGE) {
          const k = this.stateT / len;
          // still underground: turn to come up facing the player (unseen); once on its feet, keep turning to them
          if (k < EMERGE.hidden) this.root.rotation.y = Math.atan2(toT.x, toT.z) - EMERGE.turn;
          else if (k > EMERGE.beats[2]) this.face(toT, dt, 3, TURN_RATE[this.def.kind] * 0.6);
          while (this.emergeStage < 3 && k >= EMERGE.beats[this.emergeStage]) {
            onEmerge(this, this.emergeStage);
            if (this.emergeStage === 1 && dist < 30) {
              audio.play(['z_undead_1', 'z_undead_2', 'z_undead_3', 'z_undead_4'], { at: pos.clone().setY(0.6), volume: 0.9, pitchVar: 0.1, refDistance: 4 });
            }
            this.emergeStage++;
          }
        }
        if (this.stateT >= len * 0.95) { this.setState('chase'); this.playMove(); }
        return;
      }
      case 'stagger': {
        pos.addScaledVector(this.knock, dt);
        this.knock.multiplyScalar(Math.exp(-6 * dt));
        level.collide(pos, RADIUS);
        if (this.stateT >= 0) {
          this.wounds.down = false;
          if (this.down && !this.crawling) {
            // Hit_Knockback ends on the ground; Rise starts there
            this.down = false;
            this.restyle();
            this.stateT = -this.play('Rise', { loop: false, fade: 0.1, timeScale: 1.3 }) * 0.92;
          } else { this.down = false; this.restyle(); this.setState('chase'); this.playMove(); }
        }
        return;
      }
      case 'attack': {
        this.face(toT, dt, 10, TURN_RATE.crawl * 3);
        if (this.crawling) this.motion.lunge = Math.sin(Math.min(1, this.stateT / this.attackLen) * Math.PI);
        if (!this.attackDone && this.stateT > this.attackLen * this.attackHit) {
          this.attackDone = true;
          const reach = this.crawling ? 1.0 : this.def.attackRange * this.root.scale.x + 0.6;
          if (dist < reach) onAttack(this);
        }
        if (this.stateT >= this.attackLen) {
          this.motion.lunge = 0;
          // some step back after a swing, still facing the player (never brutes)
          const B = DIRECTIONAL.backoff;
          if (this.canStrafe && Math.random() < B.chance[this.def.kind]) this.backT = THREE.MathUtils.lerp(B.time[0], B.time[1], Math.random());
          this.setState('chase');
          this.playMove();
        }
        return;
      }
      case 'chase': {
        const reach = this.crawling ? 0.85 : this.def.attackRange * this.root.scale.x;
        this.losT -= dt;
        if (this.losT <= 0) {
          this.losT = 0.25 + Math.random() * 0.2;
          this.los = dist < 14 && level.lineOfSight(pos, target);
        }
        // first sight: some zombies stop and scream before they come for you (not when already close)
        if (!this.alerted && this.los && dist < ALERT.range) {
          this.alerted = true;
          const now = performance.now() / 1000;
          const screams = !this.crawling && dist > ALERT.minDist && this.actions.has('Alert_Scream')
            && rng(hash(this.profile.seed, 31))() < ALERT.chance[this.def.kind] && now - lastScream > SCREAM_GAP;
          if (screams) {
            lastScream = now;
            this.setState('alert');
            const rate = this.def.kind === 'runner' ? 1.15 : this.def.kind === 'brute' ? 0.9 : 1;
            this.attackLen = this.play('Alert_Scream', { loop: false, fade: 0.18, timeScale: rate });
            audio.play(['z_yell_1', 'z_yell_2', 'z_yell_3', 'z_yell_4', 'z_yell_5', 'z_yell_6'], { at: pos.clone().setY(1.6), volume: 1, pitchVar: 0.12, refDistance: 4 });
            return;
          }
        }
        if (dist < reach && this.attackCd <= 0 && this.los) {
          this.setState('attack');
          this.attackDone = false;
          this.attackCd = this.def.attackInterval;
          if (this.crawling) { this.attackLen = 0.9; this.attackHit = 0.45; } // a lunge and a grab from the ground (procedural)
          else {
            // lunge-grab-bite (either side) or a scratch; models without the keyed clips fall back to the scratch
            const set: readonly Attack[] = this.def.kind === 'brute' && this.actions.has(BRUTE_ATTACKS[2].clip) ? BRUTE_ATTACKS : ATTACKS;
            let r = Math.random(), a: Attack = ATTACKS[ATTACKS.length - 1];
            for (const c of set) { if ((r -= c.w) < 0) { a = c; break; } }
            if (!this.actions.has(a.clip)) a = ATTACKS[ATTACKS.length - 1];
            const rate = a.rate * (this.def.kind === 'runner' ? 1.12 : this.def.kind === 'brute' ? 0.9 : 1);
            this.attackLen = this.play(a.clip, { loop: false, fade: 0.12, timeScale: rate });
            this.attackHit = a.hit;
          }
          audio.play(['z_yell_1', 'z_yell_2', 'z_yell_3', 'z_yell_4', 'z_yell_5', 'z_yell_6', 'z_attack'], { at: pos.clone().setY(1.6), volume: 0.8, pitchVar: 0.1 });
          return;
        }
        // desired direction: straight at the player when visible, otherwise follow the flow field
        const desired = _d.set(0, 0, 0);
        if (this.los || dist < 1.5) desired.copy(toT).normalize();
        else if (!level.nav.flow(pos, desired)) desired.copy(toT).normalize();
        // staggering zombies weave along their path (a slow, seeded wobble, not per-frame noise)
        const weave = this.motion.style.weave;
        if (weave > 1e-3 && dist > 2) desired.applyAxisAngle(_up, weave * Math.sin(this.time * 0.9 + this.profile.seed % 7));
        // engaged: close to a player it can see, it keeps facing them and its feet go where it decides (eight-way)
        this.charge = Math.max(0, this.charge - dt);
        this.backT -= dt;
        this.flankT = this.blocked ? DIRECTIONAL.flank.hold : this.flankT - dt;
        const engaged = this.canStrafe && this.los && dist < DIRECTIONAL.engage && dist > 0.3;
        let stop = dist < reach * 0.8, intent = 1;
        if (engaged) {
          const toward = _n.copy(toT).divideScalar(dist), left = _l1.set(toward.z, 0, -toward.x);
          if (this.backT > 0) {
            // backing off after a swing
            desired.copy(toward).negate();
            stop = false;
          } else if (this.circler && this.attackCd > 0.25 && dist < reach * 1.8) {
            // waiting for the next swing: shuffle round the player, holding the distance
            desired.copy(left).multiplyScalar(this.circleSide).addScaledVector(toward, THREE.MathUtils.clamp((dist - reach * 0.95) * 2, -1, 1));
            stop = false;
            intent = DIRECTIONAL.circle.pace;
          } else if (this.flankT > 0) {
            // a neighbour in the way: step round it
            desired.addScaledVector(left, this.flankSide * DIRECTIONAL.flank.strength);
          }
          desired.addScaledVector(this.steer, 1.2);
        } else desired.addScaledVector(this.steer, 1.2);
        if (desired.lengthSq() > 1e-6) desired.normalize();
        // slower while turning hard (or, engaged, going off the facing), stumbling, or hurt; crawlers drag themselves along
        const heading = Math.atan2(desired.x, desired.z) - this.root.rotation.y;
        const off = Math.atan2(Math.sin(heading), Math.cos(heading));
        const pace = this.motion.style.pace * (1 - this.motion.stumbleSlow) * (engaged ? intent : Math.max(0.35, Math.cos(off)));
        // after a scream: the charge, a burst of speed that wears off
        const boost = 1 + ALERT.boost[this.def.kind] * Math.min(1, this.charge);
        const fast = engaged ? this.directional(off, _dirW).max : this.speed;
        const sp = stop ? 0 : this.crawling ? 0.45 * this.root.scale.x * pace : fast * pace * boost;
        this.vel.lerp(desired.multiplyScalar(sp), 1 - Math.exp(-(this.crawling ? 6 : ACCEL[this.def.kind]) * dt));
        pos.addScaledVector(this.vel, dt);
        level.collide(pos, RADIUS);
        const rate = this.crawling ? TURN_RATE.crawl : TURN_RATE[this.def.kind];
        this.face(engaged || this.vel.lengthSq() <= 0.04 || stop ? toT : this.vel, dt, 6, rate);
        return;
      }
    }
  }

  /** Turn toward `dir`, eased (`rate`) and never faster than `max` rad/s. */
  private face(dir: THREE.Vector3, dt: number, rate: number, max = Infinity) {
    if (dir.lengthSq() < 1e-6) return;
    const want = Math.atan2(dir.x, dir.z);
    let d = want - this.root.rotation.y;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    const step = THREE.MathUtils.clamp(d * (1 - Math.exp(-rate * dt)), -max * dt, max * dt);
    this.root.rotation.y += step;
  }

  /** Debug and QA: what this zombie is doing. */
  get info() {
    return {
      model: this.modelName, variant: this.profile.variant, move: this.moveLabel, injury: this.injury, lod: this.lod,
      speed: +Math.hypot(this.vel.x, this.vel.z).toFixed(2), state: this.state, ...this.motion.debug,
      ground: +Math.hypot(this.gv.x, this.gv.z).toFixed(2), travel: Math.round(THREE.MathUtils.radToDeg(this.travelYaw)), legYaw: Math.round(THREE.MathUtils.radToDeg(this.legYaw)),
      loops: Object.fromEntries([...this.dirW].map(([n, w]) => [n, +w.toFixed(2)])), footLockReleases: this.motion.feet.releases,
      plantedShare: this.motion.feet.steps ? +(this.motion.feet.plantedSteps / this.motion.feet.steps).toFixed(2) : 0,
    };
  }
}

export class ZombieManager {
  readonly root = new THREE.Group();
  readonly zombies: Zombie[] = [];
  private templates = new Map<string, GLTF>();
  /** Measured locomotion loops per model (Walk*, Run, Sprint): stride length and left-foot phase, for speed sync. */
  private gaits = new Map<string, Map<string, Gait>>();
  /** UAL2 loops retargeted onto each model (eight-way locomotion), and its hips height (their speed scale). */
  private extras = new Map<string, Map<string, THREE.AnimationClip>>();
  private hips = new Map<string, number>();
  private ual2: Promise<GLTF | null> | null = null;
  /** Spawn counter: the seed of each zombie's profile, so a run's zombies are the same every time. */
  private spawnCount = 0;
  /** Seed base (change for a different but still reproducible horde). */
  seed = 1;
  /** Debug and QA: give every new zombie this locomotion style instead of drawing one. */
  forceVariant: VariantId | null = null;
  private navT = 0;
  onAttack: (z: Zombie) => void = () => {};
  /** An emerging zombie reached beat `stage` of EMERGE (0 ground cracks, 1 hands and head break out, 2 feet clear). */
  onEmerge: EmergeHandler = () => {};

  constructor(private assets: Assets, private level: Level, private audio: Audio) {}

  async load(names: string[]) {
    await Promise.all(names.map(async (n) => {
      if (this.templates.has(n)) return;
      const gltf = await this.assets.gltf(`models/zombies/${n}.glb`);
      const gait = new Map<string, Gait>();
      for (const clip of gltf.animations) {
        if (!isLocoClip(clip.name)) continue;
        const g = measureGait(gltf.scene, clip, ['foot_l', 'foot_r'], 'pelvis', ['ball_l', 'ball_r']);
        if (g) gait.set(clip.name, g);
      }
      // the shared UAL2 clip file: without it zombies only walk forward, as before
      this.ual2 ??= this.assets.gltf(UAL2_FILE).catch((e) => { console.warn('UAL2 clips unavailable', e); return null; });
      const src = await this.ual2;
      const brute = (ZOMBIE_KINDS.brute.models as readonly string[]).includes(n);
      this.extras.set(n, src ? retargetUal2(src, gltf.scene, brute ? [...ZOMBIE_UAL2, ...BRUTE_UAL2] : ZOMBIE_UAL2) : new Map());
      this.hips.set(n, hipHeight(gltf.scene));
      this.gaits.set(n, gait);
      this.templates.set(n, gltf);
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

  spawn(kind: ZombieKind, pos: THREE.Vector3, rise: RiseMode, healthMult: number, speedMult: number, opts: { model?: string; variant?: VariantId } = {}) {
    const def = ZOMBIE_KINDS[kind];
    const ready = def.models.filter((m) => this.templates.has(m));
    if (!ready.length) return null;
    const seed = hash(this.seed, ++this.spawnCount);
    const name = opts.model && this.templates.has(opts.model) ? opts.model : ready[rng(seed)() * ready.length | 0];
    let z = this.zombies.find((q) => !q.active && q.modelName === name);
    if (!z) {
      z = new Zombie(name, this.templates.get(name)!, this.gaits.get(name)!, this.extras.get(name), this.hips.get(name));
      this.zombies.push(z);
      this.root.add(z.root);
    }
    z.spawn(def, pos, rise, healthMult, speedMult, makeProfile(seed, kind, opts.variant ?? this.forceVariant ?? undefined));
    return z;
  }

  /** `viewer`: where the camera is (animation level of detail by distance); defaults to the target. */
  update(dt: number, target: THREE.Vector3, viewer: THREE.Vector3 = target) {
    this.navT -= dt;
    if (this.navT <= 0) {
      this.navT = 0.25;
      this.level.nav.update(target);
    }
    // separation so the horde doesn't collapse into a single point
    const live = this.zombies.filter((z) => z.alive);
    for (const z of live) { z.steer.set(0, 0, 0); z.blocked = false; }
    const F = DIRECTIONAL.flank;
    for (let i = 0; i < live.length; i++) {
      for (let j = i + 1; j < live.length; j++) {
        const a = live[i], b = live[j];
        const dx = a.position.x - b.position.x, dz = a.position.z - b.position.z;
        const d2 = dx * dx + dz * dz;
        // in the way: one stands between the other and the player (it may step round; see Zombie.update)
        if (d2 < F.ahead * F.ahead) { blocks(a, b, target); blocks(b, a, target); }
        const min = 0.8;
        if (d2 > min * min || d2 < 1e-6) continue;
        const d = Math.sqrt(d2), k = (min - d) / min;
        a.steer.x += (dx / d) * k; a.steer.z += (dz / d) * k;
        b.steer.x -= (dx / d) * k; b.steer.z -= (dz / d) * k;
        // hard push so they never overlap (one still coming up out of the ground is rooted: the other gives way)
        const push = (min * 0.6 - d) * 0.5;
        if (push > 0) {
          const ra = a.state === 'rise', rb = b.state === 'rise', ka = ra === rb ? 1 : ra ? 0 : 2, kb = 2 - ka;
          a.position.x += (dx / d) * push * ka; a.position.z += (dz / d) * push * ka;
          b.position.x -= (dx / d) * push * kb; b.position.z -= (dz / d) * push * kb;
        }
      }
    }
    for (const z of this.zombies) {
      if (!z.active) continue;
      const d2 = z.position.distanceToSquared(viewer);
      z.lod = d2 < ZOMBIE_LOD.near ** 2 ? 0 : d2 < ZOMBIE_LOD.medium ** 2 ? 1 : 2;
      z.update(dt, target, this.level, this.onAttack, this.audio, this.onEmerge);
    }
  }

  hitscan(ray: THREE.Ray, maxDist: number): HitResult | null {
    let best: HitResult | null = null;
    for (const z of this.zombies) {
      const h = z.hitTest(ray, best ? best.dist : maxDist);
      if (h) best = { zombie: z, dist: h.dist, head: h.head, region: h.region, point: ray.at(h.dist, new THREE.Vector3()) };
    }
    return best;
  }

  clear() {
    for (const z of this.zombies) z.despawn();
  }
}

/** Is `b` in `a`'s way to the target (ahead, close to the line)? Picks the side to step round it the first time. */
function blocks(a: Zombie, b: Zombie, target: THREE.Vector3) {
  const tx = target.x - a.position.x, tz = target.z - a.position.z, tl = Math.hypot(tx, tz);
  if (tl < 1.2) return;
  const bx = b.position.x - a.position.x, bz = b.position.z - a.position.z;
  // lateral > 0: b is to a's left (+X when facing +Z is the left in this game's convention)
  const ahead = (bx * tx + bz * tz) / tl, lateral = (bx * tz - bz * tx) / tl;
  if (ahead < 0.2 || ahead > Math.min(DIRECTIONAL.flank.ahead, tl - 0.3) || Math.abs(lateral) > DIRECTIONAL.flank.lateral) return;
  a.flankAround(lateral);
}

// ---------------------------------------------------------------- geometry helpers
const _a = new THREE.Vector3(), _h = new THREE.Vector3(), _n = new THREE.Vector3(), _hc = new THREE.Vector3();
const _l1 = new THREE.Vector3(), _l2 = new THREE.Vector3(), _t = new THREE.Vector3(), _d = new THREE.Vector3();
const _w = new THREE.Vector3(), _u = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
const fract = (x: number) => x - Math.floor(x);
const _q = new THREE.Quaternion(), _pq = new THREE.Quaternion();
const _dirW = new Map<string, number>();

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
