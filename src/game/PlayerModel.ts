import * as THREE from 'three';
import { directionalWeights, type DirectionalSet } from './anim/DirectionalBlend';
import { SURVIVOR_BANDAGE, SURVIVOR_TURN, SURVIVOR_WALK_DIRS } from './anim/sets';
import { UAL2_CAL, ual2Speed } from './anim/Ual2';
import { Assets } from './Assets';
import { WEAPONS, WEAPON_ORDER, type WeaponDef, type WeaponId } from './config';
import { FootLock } from './FootLock';
import { RestPose, rotateWorld } from './Rig';
import type { SurvivorAssets, SurvivorTemplate } from './SurvivorAssets';
import type { SurvivorDef } from './survivors';
import { buildViewmodel } from './Weapons';
import { GripDebug } from './grip/GripDebug';
import { HandRig } from './grip/HandRig';
import { grips } from './grip/profiles';

type ClipKey = 'idle' | 'walk' | 'jog' | 'sprint' | 'jumpStart' | 'jump' | 'jumpLand' | 'death' | 'transform' | 'zombieIdle' | DirKey;
type Stride = 'walk' | 'jog' | 'sprint';
const STRIDES: Stride[] = ['walk', 'jog', 'sprint'];
/**
 * Real side-steps and backpedal (UAL2 Walk_L / Walk_R / Walk_Bwd around the UAL1 walk; the diagonals are the walk with
 * the hips turned up to 45°, which is what UAL2's diagonal clips are). They are walking clips: they take over while
 * the ground speed needs less than DIR_CADENCE[0] times their own pace (slow moves, backing off while aiming: Walk_Bwd
 * at 2.3 m/s is 1.8x) and hand back to the stride loops turned toward the travel above DIR_CADENCE[1]. Either one or
 * the other plays, with a short crossfade: the two step in opposite directions when backpedalling, so a lasting mix
 * would slide. The choice is made on the speed the body is heading for (the velocity plus its trend), so a quick start
 * or a reversal at running speed never switches to the walk on the way through. The directional loops keep their own
 * stride phase (walkF is its own copy of the walk loop), set from the stride loops' when it takes over.
 * There are no jogging side-steps in UAL2.
 */
type DirKey = 'walkF' | 'walkL' | 'walkR' | 'walkB';
const DIR_KEYS: DirKey[] = ['walkF', 'walkL', 'walkR', 'walkB'];
const DIR_CLIP: Record<Exclude<DirKey, 'walkF'>, string> = { walkL: SURVIVOR_WALK_DIRS.L!, walkR: SURVIVOR_WALK_DIRS.R!, walkB: SURVIVOR_WALK_DIRS.B! };
const DIR_SET: DirectionalSet = { F: 'walkF', L: 'walkL', R: 'walkR', B: 'walkB' };
/** The ground acceleration rate of Player (1/s) the trend is read with: wish ≈ velocity + acceleration / rate. */
const WISH_RATE = 12;
const DIR_SETTLE = 0.1;
const DIR_CADENCE = [1.95, 2.2] as const;
const CLIP_KEYS: ClipKey[] = ['idle', 'walk', 'jog', 'sprint', 'jumpStart', 'jump', 'jumpLand', 'death', 'transform', 'zombieIdle', ...DIR_KEYS];
/** The UAL2 clips behind the game-over keys (see SURVIVOR_TURN). */
const TURN_CLIP: Partial<Record<ClipKey, string>> = { transform: SURVIVOR_TURN.transform, zombieIdle: SURVIVOR_TURN.after };
/** Fallback ground speeds (m/s) if a loop could not be measured on the skeleton. */
const FALLBACK_SPEED: Record<Stride, number> = { walk: 1.4, jog: 3.4, sprint: 6.2 };
/** Below this the body stands; above it the stride loops take over. */
const STAND = 0.3;
/** The legs may turn this far (rad) from the aim before the body has to step around. */
const TURN_LIMIT = 1.0;
/** Furthest the legs turn from the aim when strafing (rad); the spine takes the rest back to the aim. */
const LEG_YAW_MAX = 1.4;
/** How much of the standing landing clip to use when touching down at ground speed v (m/s). */
/** Turning in place: step cycles per second (two steps each) and the swing foot's lift (m). */
const TURN_STEP_RATE = 1.4;
/** Fastest the legs re-aim at a change of direction (rad/s). */
const LEG_YAW_RATE = 7;
const _lift: [number, number] = [0, 0];
const TURN_STEP_LIFT = 0.07;
const landWeight = (v: number) => THREE.MathUtils.clamp(1 - (v - 1) / 3.5, 0.12, 1);
/** How long the landing state holds before locomotion takes over. */
const landHold = (v: number) => 0.12 + 0.22 * landWeight(v);
type Mode = 'ground' | 'takeoff' | 'air' | 'land' | 'dead';

interface Gun { group: THREE.Group; muzzle: THREE.Object3D; box: THREE.Box3; flash: THREE.Sprite }

/** The player's body for the third-person camera: the survivor picked on the select screen. */
export class PlayerModel {
  /** At the player's feet, turned to the aim yaw; its -Z is forward. */
  readonly root = new THREE.Group();
  private model: THREE.Object3D | null = null;
  protected mixer!: THREE.AnimationMixer;
  protected actions = new Map<ClipKey, THREE.AnimationAction>();
  /** Current blend weight of each action (they always sum to 1). */
  protected weights = new Map<ClipKey, number>();
  /** Measured stride loops: ground speed, distance per loop, left-foot-down phase. */
  private gait = new Map<Stride | DirKey, { speed: number; cycle: number; phase: number }>();
  /** Share of the directional walk in the blend (0: stride loops turned toward the travel), eased; and the choice. */
  private dirK = 0;
  private dirOn = false;
  private dirP = 0;
  /** How long the walk has qualified (it takes over after DIR_SETTLE s, so the first frames of a start decide nothing). */
  private dirOnT = 0;
  private readonly prevVel = new THREE.Vector3();
  private readonly accel = new THREE.Vector3();
  private readonly dirW = new Map<string, number>();
  private readonly dirCycle = (k: string) => this.gait.get(k as Stride | DirKey)?.cycle ?? 0;
  /** Shared stride phase (0..1, left foot down at 0) that every stride loop follows, so blends never cross feet. */
  private strideP = 0;
  /** The floor under the feet: where they are when grounded, where they left it while in the air. */
  private floorY = 0;
  /** The ground-contact raise of the hips (m), sprung, and its rate (m/s) (see update, SINK_SPRING). */
  private sinkHeld = 0;
  private sinkVel = 0;
  /** How much higher sinkHeld holds the hips than the feet need this frame (m; below 0: lower): the leg IK takes it out. */
  private sinkSpare = 0;
  /** The gun anchor's share of its steady (slow) rate, eased (see GUN_ANCHOR_EASE). */
  private anchorK = 0;
  /** The chest's orientation against the root, sprung (see CHEST_SPRING). */
  private readonly chestSpring = new QuatSpring();
  /** The collarbones' and upper arms' own (local) rotations, sprung the same way: left and right collarbone, then arm. */
  private readonly armSprings = [new QuatSpring(), new QuatSpring(), new QuatSpring(), new QuatSpring()];
  /** Turning in place: the step cycle (left swings in [0, 0.4), right in [0.5, 0.9)) and each foot's lift (m). */
  private turnP = 0;
  private stepping = false;
  private readonly turnLift: [number, number] = [0, 0];
  /** Measured hips lift per clip that keeps its lowest foot on the ground. */
  private lift = new Map<ClipKey, number>();
  /** Ankles and toes, with their standing heights above the feet (for the ground-contact constraint). */
  private contacts: { bone: THREE.Object3D; rest: number }[] = [];
  /** Foot locking: a planted foot is held where it touched down until the clip lifts it. */
  private feet!: FootLock;
  /** Gameplay leg layer: ground constraint and foot locking (the lab turns it off to show the clips alone). */
  protected legIK = true;
  /** Locks let go because they stretched too far (QA counter). */
  get lockReleases() { return this.feet?.releases ?? 0; }
  protected mode: Mode = 'ground';
  private modeT = 0;
  private airT = 0;
  /** World yaw the feet point along while standing (they stay planted while the aim turns). */
  private feetYaw = 0;
  private turning = false;
  /** The feet's turning speed toward the aim while standing (rad/s; see TURN_SPRING). */
  private turnVel = 0;
  /** The turn step's share (0..1) and its rate, sprung (see TURN_STEP_EASE). */
  private turnK = 0;
  private turnKVel = 0;
  private standT = 0;
  private strideDir = 1;
  private rest!: RestPose;
  private mixerPose!: MixerPose;
  private steady!: ArmedSteady;
  /** The gun's anchor: the right shoulder in root space, low-passed (two cascaded stages); `anchorOn` false = reseed it. */
  private readonly anchor = [new THREE.Vector3(), new THREE.Vector3()];
  private anchorOn = false;
  private bones!: Record<'hips' | 'spine' | 'spine1' | 'spine2' | 'neck' | 'head', THREE.Bone>;
  /** Hands on the weapon. */
  rig!: HandRig;
  /**
   * Animation-lab switches. raw: show only the clips (and the legs turned toward the travel direction), without the
   * aim, the bladed stance, the gun or the hand IK, to check the retargeted animation on its own.
   */
  raw = false;
  /** Share of the counter-twist (legs back to the aim) taken by spine, spine1 and spine2. */
  protected spineSplit: [number, number, number] = [0.5, 0.3, 0.2];
  readonly gripDebug = new GripDebug(0.05);
  private guns = new Map<WeaponId, Gun>();
  private weapon: WeaponId = 'pistol';
  protected legYaw = 0;
  private kick = 0;
  private sprintK = 0;
  private torso = 0;
  private flashT = 0;
  /**
   * Upper-body gesture (bandaging): its action holds only the chest-up tracks, so the legs keep walking under it. `k`
   * is its share, eased; while it shows the gun is put away and the arms and head blend from the grip back to the clip
   * (`gestureBones`, their clip pose kept in `gestureSnap` before the aim and hand IK run). A shot takes the gun back.
   */
  private gesture: THREE.AnimationAction | null = null;
  private gestureK = 0;
  private gestureHold = 0;
  private gestureBones: THREE.Bone[] = [];
  private readonly gestureSnap: THREE.Quaternion[] = [];
  /**
   * Killed by the horde: turn into one of them (MonsterTransformation, then the zombie idle) instead of falling.
   * Game clears it for a death that is not a bite (a blast); reset() sets it again.
   */
  transformOnDeath = true;
  private dying: 'death' | 'transform' = 'death';
  /** The survivor in use; its id is the grips.json character key. */
  survivor: SurvivorDef | null = null;
  private gunsLoaded = false;
  get loaded() { return this.gunsLoaded && !!this.model; }
  /** grips.json character key of the current survivor. */
  get gripId() { return this.survivor?.grip ?? 'fpArms'; }

  /** The three third-person guns (shared by every survivor; scaled per survivor). */
  async loadGuns(assets: Assets) {
    for (const id of WEAPON_ORDER) {
      const def = WEAPONS[id];
      const gltf = await assets.gltf(def.model);
      const { group, muzzle, box } = buildViewmodel(gltf.scene, def);
      group.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = true; });
      group.visible = false;
      const flash = new THREE.Sprite(new THREE.SpriteMaterial({
        map: assets.texture('vfx/muzzle_01.png', { srgb: true }), color: 0xffd9a0, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true,
      }));
      flash.visible = false;
      flash.scale.setScalar(0.35);
      muzzle.add(flash);
      this.root.add(group);
      this.guns.set(id, { group, muzzle, box, flash });
    }
    this.gunsLoaded = true;
    this.setWeapon(this.weapon);
  }

  /** Swap the body to another survivor (loads it if needed). The previous body's GPU resources are kept in the shared cache. */
  async setSurvivor(survivors: SurvivorAssets, def: SurvivorDef) {
    if (this.survivor?.id === def.id && this.model) return;
    const t = await survivors.load(def);
    this.use(survivors, t);
  }

  private use(survivors: SurvivorAssets, t: SurvivorTemplate) {
    if (this.model) { this.mixer.stopAllAction(); this.mixer.uncacheRoot(this.model); this.model.parent?.remove(this.model); }
    const { model } = survivors.instance(t);
    // the instance wrapper is not needed here: the model goes straight under root, which follows the player
    this.model = model;
    this.survivor = t.def;
    this.root.add(model);
    this.root.updateMatrixWorld(true);
    const S = t.def.skeleton;
    const b = (n: string) => {
      const bone = model.getObjectByName(n) as THREE.Bone | undefined;
      if (!bone) throw new Error(`survivor ${t.def.id}: bone ${n} missing`);
      return bone;
    };
    this.bones = {
      hips: b(S.body.hips), spine: b(S.body.spine), spine1: b(S.body.spine1), spine2: b(S.body.spine2), neck: b(S.body.neck), head: b(S.body.head),
    };
    this.rig = new HandRig(model, S.hands);
    const restY = (o: THREE.Object3D) => o.getWorldPosition(_v1).y - this.root.position.y;
    this.contacts = [...S.feet, ...S.toes].map((n) => ({ bone: b(n), rest: restY(b(n)) }));
    this.feet = new FootLock(model, S.feet, S.toes, this.root.position.y);
    this.rest = new RestPose(model);
    this.mixer = new THREE.AnimationMixer(model);
    this.actions.clear();
    this.weights.clear();
    this.gait.clear();
    const clipName = (key: ClipKey) => key === 'walkF' ? t.def.animations.walk : TURN_CLIP[key]
      ?? ((DIR_KEYS as string[]).includes(key) ? DIR_CLIP[key as Exclude<DirKey, 'walkF'>] : t.def.animations[key as Exclude<ClipKey, DirKey | 'transform' | 'zombieIdle'>]);
    for (const key of CLIP_KEYS) {
      let clip = t.clips.get(clipName(key));
      if (!clip) continue;
      if (key === 'walkF') clip = clip.clone(); // its own action, on the directional walk's phase
      const a = this.mixer.clipAction(clip);
      if (key === 'death' || key === 'transform' || key === 'jumpStart' || key === 'jumpLand') { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
      // the stride loops are driven by the shared phase, not by the mixer's clock
      if ((STRIDES as string[]).includes(key) || (DIR_KEYS as string[]).includes(key)) a.timeScale = 0;
      a.setEffectiveWeight(0).play();
      this.actions.set(key, a);
      this.weights.set(key, 0);
    }
    this.lift.clear();
    for (const key of CLIP_KEYS) {
      const name = clipName(key);
      const l = t.lift.get(name);
      if (l !== undefined) this.lift.set(key, l);
    }
    for (const key of STRIDES) {
      const clip = t.clips.get(t.def.animations[key]);
      const g = clip && t.gait.get(clip.name);
      const speed = g && g.speed > 0.2 ? g.speed : FALLBACK_SPEED[key];
      this.gait.set(key, { speed, cycle: speed * (clip?.duration ?? 1), phase: g?.phase ?? 0 });
    }
    // the UAL2 steps: speed from the root-motion calibration scaled to this body, phase from the same
    if (this.gait.has('walk')) this.gait.set('walkF', { ...this.gait.get('walk')! });
    for (const key of DIR_KEYS) {
      if (key === 'walkF') continue;
      const clip = t.clips.get(DIR_CLIP[key]);
      if (!clip) continue;
      const speed = ual2Speed(clip.name, t.hips, t.def.scale);
      this.gait.set(key, { speed, cycle: speed * clip.duration, phase: UAL2_CAL[clip.name]?.phase ?? 0 });
    }
    this.dirK = 0;
    // the bandaging gesture: chest-up tracks only (spine1 and every bone under it)
    const upper = new Set<string>();
    this.bones.spine1.traverse((o) => upper.add(o.name));
    const band = t.clips.get(SURVIVOR_BANDAGE);
    this.gesture = null;
    this.gestureK = 0;
    if (band) {
      const tracks = band.tracks.filter((tr) => tr.name.endsWith('.quaternion') && upper.has(tr.name.slice(0, tr.name.lastIndexOf('.'))));
      this.gesture = this.mixer.clipAction(new THREE.AnimationClip(`${band.name}_upper`, band.duration, tracks));
      this.gesture.setEffectiveWeight(0).play();
    }
    // the bones it gives back to the clip over the aim and the grip: neck, head and both arms from the collarbone down
    this.gestureBones = [];
    const keep = (o: THREE.Object3D) => o.traverse((c) => { if ((c as THREE.Bone).isBone) this.gestureBones.push(c as THREE.Bone); });
    keep(this.bones.neck);
    for (const h of ['left', 'right'] as const) keep(this.rig.arms[h].upper.parent!);
    while (this.gestureSnap.length < this.gestureBones.length) this.gestureSnap.push(new THREE.Quaternion());
    for (const [id, g] of this.guns) g.group.scale.setScalar(t.def.weaponScale?.[id] ?? 1);
    // the raw mixer pose of this body and these actions (the gesture's included), from its bind pose
    this.mixerPose = new MixerPose(model, [...this.actions.values(), ...(this.gesture ? [this.gesture] : [])]);
    this.anchorOn = false;
    // the chest chain the armed steadying holds: the three spine joints and both collarbones
    this.steady = new ArmedSteady([this.bones.spine, this.bones.spine1, this.bones.spine2, this.rig.arms.left.upper.parent as THREE.Bone, this.rig.arms.right.upper.parent as THREE.Bone],
      [...STRIDES, ...DIR_KEYS].map((k) => this.actions.get(k)).filter((a): a is THREE.AnimationAction => !!a));
    this.enter('ground');
    this.weights.set('idle', 1);
  }

  /** The weapon in the hands now. */
  get gun() { return this.guns.get(this.weapon)!.group; }
  get weaponId() { return this.weapon; }

  setWeapon(id: WeaponId) {
    this.weapon = id;
    for (const [k, g] of this.guns) g.group.visible = k === id;
  }

  protected enter(mode: Mode) {
    this.mode = mode;
    this.modeT = 0;
    if (mode === 'dead') this.dying = this.transformOnDeath && this.actions.has('transform') && this.actions.has('zombieIdle') ? 'transform' : 'death';
    const once: Partial<Record<Mode, ClipKey>> = { takeoff: 'jumpStart', land: 'jumpLand', dead: this.dying };
    const key = once[mode];
    if (key) this.actions.get(key)?.reset().play();
  }

  /** Locomotion blend for a ground speed: idle and the stride loops, weighted between their measured speeds. */
  private strideWeights(v: number, sprinting: boolean, out: Map<ClipKey, number>) {
    const sw = this.gait.get('walk')!.speed, sj = this.gait.get('jog')!.speed, ss = this.gait.get('sprint')!.speed;
    // not sprinting: the jog loop is the fastest one (it just steps quicker at higher speed)
    const top = sprinting ? ss : sj;
    if (v <= sw) { out.set('idle', 1 - v / sw); out.set('walk', v / sw); }
    else if (v <= sj || !sprinting) { const k = Math.min(1, (v - sw) / (sj - sw)); out.set('walk', 1 - k); out.set('jog', k); }
    else { const k = Math.min(1, (v - sj) / Math.max(0.1, top - sj)); out.set('jog', 1 - k); out.set('sprint', k); }
  }

  /** Fired a shot: recoil and a muzzle flash on the third-person gun. */
  shot(def: WeaponDef) {
    this.gestureHold = GESTURE_HOLD;
    this.kick = Math.min(1, this.kick + (def.pellets > 1 ? 1 : 0.5));
    const g = this.guns.get(this.weapon);
    if (!g) return;
    g.flash.visible = true;
    g.flash.material.rotation = Math.random() * Math.PI * 2;
    this.flashT = 0.05;
  }

  muzzleWorld(out = new THREE.Vector3()) {
    const g = this.guns.get(this.weapon);
    return g ? g.muzzle.getWorldPosition(out) : this.root.getWorldPosition(out).setY(1.4);
  }

  reset() {
    this.legYaw = 0;
    this.anchorOn = false;
    this.feet?.reset();
    this.floorY = this.root.position.y;
    this.sinkHeld = this.sinkVel = this.sinkSpare = 0;
    this.chestSpring.reset();
    for (const a of this.armSprings) a.reset();
    this.turning = false;
    this.turnVel = this.turnK = this.turnKVel = 0;
    this.actions.get('death')?.stop();
    this.actions.get('transform')?.stop();
    this.transformOnDeath = true;
    for (const k of this.weights.keys()) this.weights.set(k, k === 'idle' ? 1 : 0);
    this.enter('ground');
  }

  /**
   * Picks the animation state and blends it. Stride loops (walk, jog, sprint) share one phase advanced by the real
   * ground speed over the blended stride length, so the planted foot moves at the speed the body does (no sliding)
   * and a walk-to-jog blend keeps both loops on the same foot. Standing, the feet stay planted while the aim turns;
   * past TURN_LIMIT (or after standing twisted a moment) they step around to the aim.
   */
  protected locomotion(dt: number, s: { yaw: number; velocity: THREE.Vector3; wish?: THREE.Vector3; onGround: boolean; sprinting: boolean; alive: boolean }) {
    const fwdV = -(s.velocity.x * Math.sin(s.yaw) + s.velocity.z * Math.cos(s.yaw));
    const rightV = s.velocity.x * Math.cos(s.yaw) - s.velocity.z * Math.sin(s.yaw);
    const v = Math.hypot(fwdV, rightV);
    this.modeT += dt;
    // where the velocity is heading: the input's own target when the caller has it. Else estimated (Player eases the
    // velocity toward the input at a fixed rate), but the smoothed estimate lags a change of direction and then
    // overshoots it: a walk turned into a strafe read as 1.7 m/s slightly backward for 0.2 s, which pushed the
    // side-step past its cadence limit and swung the hips 79° (qa/m2-armed-motion/REPORT.md, step 2).
    if (dt > 0) this.accel.lerp(_v2.subVectors(s.velocity, this.prevVel).setY(0).divideScalar(dt), 1 - Math.exp(-20 * dt));
    this.prevVel.copy(s.velocity);
    const wx = s.wish ? s.wish.x : s.velocity.x + this.accel.x / WISH_RATE;
    const wz = s.wish ? s.wish.z : s.velocity.z + this.accel.z / WISH_RATE;
    const wishF = -(wx * Math.sin(s.yaw) + wz * Math.cos(s.yaw)), wishR = wx * Math.cos(s.yaw) - wz * Math.sin(s.yaw);

    // state
    if (!s.alive) { if (this.mode !== 'dead') this.enter('dead'); }
    else if (this.mode === 'dead') this.enter('ground');
    else if (!s.onGround) {
      this.airT += dt;
      if (this.mode === 'ground' || this.mode === 'land') {
        // a jump (rising fast) takes off at once; walking off a ledge or a step waits a moment before it counts
        if (s.velocity.y > 1.5 && this.actions.has('jumpStart')) {
          this.enter('takeoff');
          // the game's jump leaves the ground at once: skip the clip's crouch and start at the push-off
          const a = this.actions.get('jumpStart')!;
          a.time = a.getClip().duration * TAKEOFF_AT;
        } else if (this.airT > 0.15) this.enter('air');
      } else if (this.mode === 'takeoff') {
        const a = this.actions.get('jumpStart')!;
        if (a.time >= a.getClip().duration * 0.98 || (s.velocity.y < 0 && this.modeT > 0.15)) this.enter('air');
      }
    } else {
      if (this.mode === 'takeoff' || this.mode === 'air') {
        this.enter(this.airT > 0.3 && this.actions.has('jumpLand') ? 'land' : 'ground');
        // touch down at the start of a stance (strideP 0 / 0.5 are the left / right touchdowns), so the landing foot
        // gets a whole stance to stay planted; the phase stood still in the air and could be at the end of one
        if (v > STAND) this.strideP = this.strideP < 0.25 || this.strideP >= 0.75 ? 0 : 0.5;
      } else if (this.mode === 'land' && this.modeT > landHold(v)) this.enter('ground');
      this.airT = 0;
    }

    // legs
    const standing = v < STAND;
    if (this.mode === 'ground' && !standing) {
      let ang = Math.atan2(rightV, fwdV);
      // facing the legs forward or backward along the motion: past 108° always backward; between 72° and 108°
      // whichever needs less hip rotation from where the legs are (a strafe that reverses backpedals for a moment
      // instead of swinging the hips through 160° over planted feet), with the current choice kept (hysteresis)
      const abs = Math.abs(ang), angB = ang - Math.sign(ang) * Math.PI;
      let back = abs > Math.PI * 0.6;
      if (!back && abs > Math.PI * 0.4) {
        const turnF = Math.abs(wrapAngle(ang - this.legYaw)), turnB = Math.abs(wrapAngle(angB - this.legYaw));
        back = this.strideDir < 0 ? turnB < turnF + 0.4 : turnB + 0.4 < turnF;
      }
      if (back) ang = angB;
      this.strideDir = back ? -1 : 1;
      // the hips turn at most LEG_YAW_RATE so a sharp change of direction is stepped through, not twisted over planted feet
      // (toward the stride loops' angle, or the directional walk's, by its share)
      const dir = this.directional(fwdV, rightV, wishF, wishR, s.sprinting, dt);
      const goal = THREE.MathUtils.lerp(THREE.MathUtils.clamp(ang, -LEG_YAW_MAX, LEG_YAW_MAX), dir, this.dirK);
      const want = THREE.MathUtils.damp(this.legYaw, goal, 10, dt);
      this.legYaw += THREE.MathUtils.clamp(want - this.legYaw, -LEG_YAW_RATE * dt, LEG_YAW_RATE * dt);
      this.feetYaw = s.yaw - this.legYaw;
      this.turning = false;
      this.turnVel = 0;
      this.standT = 0;
    } else if (this.mode === 'ground' || this.mode === 'land') {
      // slowing through a stop or a reversal: the directional walk's weights still follow the way the body moves
      if (this.mode === 'ground' && v > 0.05) this.directional(fwdV, rightV, wishF, wishR, s.sprinting, dt);
      this.standT += dt;
      const rel = wrapAngle(s.yaw - this.feetYaw);
      if (!this.turning && (Math.abs(rel) > TURN_LIMIT || (this.standT > 1.2 && Math.abs(rel) > 0.35))) {
        this.turning = true;
        // step with the foot on the side of the turn first (yaw grows turning left)
        if (!this.stepping) { this.turnP = rel > 0 ? 0 : 0.5; this.stepping = true; }
      }
      // the feet come round to the aim on a spring, not at a set rate: that started and stopped the hips' turn
      // within a frame (3.4°/frame on, then off). It keeps running after the turn ends until it has settled.
      if (this.turning || Math.abs(this.turnVel) > 0.05) {
        spring(-rel, this.turnVel, 0, TURN_SPRING, dt);
        this.turnVel = THREE.MathUtils.clamp(_spring[1], -TURN_SPEED_MAX, TURN_SPEED_MAX);
        this.feetYaw += rel + _spring[0];
        if (this.turning && Math.abs(wrapAngle(s.yaw - this.feetYaw)) < 0.03) { this.turning = false; this.standT = 0; }
      }
      this.strideDir = 1;
      this.legYaw = wrapAngle(s.yaw - this.feetYaw);
    } else {
      this.legYaw = THREE.MathUtils.damp(this.legYaw, 0, 6, dt);
      this.feetYaw = s.yaw - this.legYaw;
      this.turnVel = 0;
    }
    // the turn step's share, sprung in and out (it stepped the stride speed between 0 and 0.6 m/s within a frame)
    spring(this.turnK, this.turnKVel, this.turning ? 1 : 0, TURN_STEP_EASE, dt);
    this.turnK = THREE.MathUtils.clamp(_spring[0], 0, 1); this.turnKVel = _spring[1];

    // off the ground the stride loops take over; standing (a stop, a reversal) keeps the choice made while moving
    if (this.mode !== 'ground') { this.dirOn = false; this.dirOnT = 0; this.dirK = THREE.MathUtils.damp(this.dirK, 0, 12, dt); if (this.dirK < 0.01) this.dirK = 0; }

    // turn steps: the idle pose does not step, so while turning in place each foot is lifted and carried in turn;
    // a step in progress finishes after the turn ends
    // (a step cut short, by moving off or jumping, sets the foot down over a few frames rather than dropping it)
    const lift = _lift; lift[0] = lift[1] = 0;
    if (this.stepping) {
      const inSwing = (u: number) => (u < 0.4 ? u / 0.4 : u >= 0.5 && u < 0.9 ? (u - 0.5) / 0.4 : -1);
      if (!this.turning && inSwing(this.turnP) < 0 || this.mode !== 'ground' && this.mode !== 'land' || !standing) this.stepping = false;
      else {
        this.turnP = fract(this.turnP + TURN_STEP_RATE * dt);
        const f = inSwing(this.turnP);
        if (f >= 0) lift[this.turnP < 0.5 ? 0 : 1] = TURN_STEP_LIFT * Math.sin(Math.PI * f);
      }
    }
    for (let i = 0; i < 2; i++) this.turnLift[i] = this.stepping ? lift[i] : THREE.MathUtils.damp(this.turnLift[i], 0, 25, dt);

    // target weights
    const target = _target;
    for (const k of CLIP_KEYS) target.set(k, 0);
    let rate = 10;
    // stepping around in place: a short, low-weight stride
    const vStride = standing ? Math.max(v, 0.6 * this.turnK) : v;
    switch (this.mode) {
      case 'dead': {
        if (this.dying === 'death') { target.set('death', 1); rate = 8; break; }
        // the turn, then standing as one of them: a slow crossfade (the two poses are ~32° apart, audit)
        const len = this.actions.get('transform')!.getClip().duration;
        if (this.modeT < len * TURN_HANDOFF) { target.set('transform', 1); rate = 8; } else { target.set('zombieIdle', 1); rate = 3; }
        break;
      }
      case 'takeoff': target.set('jumpStart', 1); rate = 22; break;
      case 'air': target.set('jump', 1); rate = 12; break;
      case 'land': {
        // Jump_Land is a standing landing (feet stop together): at running speed the body would slide over planted
        // feet, so it fades with ground speed and the stride carries the landing (a rolling landing)
        const k = landWeight(v);
        this.strideWeights(vStride, s.sprinting, target);
        for (const key of CLIP_KEYS) target.set(key, target.get(key)! * (1 - k));
        target.set('jumpLand', k);
        rate = 25;
        break;
      }
      default: {
        this.strideWeights(vStride, s.sprinting, target);
        rate = this.modeT < 0.25 ? 14 : 10;
        if (this.dirK > 1e-3) {
          // the directional walk's share: its loops by the eight-way weights, with idle below their own pace
          const m = THREE.MathUtils.clamp(vStride / Math.max(0.1, this.dirSpeed), 0, 1);
          for (const k of CLIP_KEYS) target.set(k, target.get(k)! * (1 - this.dirK));
          target.set('idle', target.get('idle')! + this.dirK * (1 - m));
          for (const [k, w] of this.dirW) target.set(k as ClipKey, target.get(k as ClipKey)! + this.dirK * m * w);
        }
      }
    }
    let sum = 0;
    for (const k of CLIP_KEYS) {
      if (!this.actions.has(k)) continue;
      // the directional walk's loops follow the travel direction closely: a lagging side-step would step the old way
      const w = THREE.MathUtils.damp(this.weights.get(k) ?? 0, target.get(k)!, (DIR_KEYS as string[]).includes(k) ? Math.max(rate, 25) : rate, dt);
      this.weights.set(k, w);
      sum += w;
    }
    for (const [k, a] of this.actions) a.setEffectiveWeight(sum > 1e-6 ? this.weights.get(k)! / sum : k === 'idle' ? 1 : 0);

    // stride phases: the stride loops' (by their blended cycle; backward when backpedalling) and the directional
    // walk's (by its distance per loop along the travel; always forward, Walk_Bwd steps back by itself)
    let wsum = 0, cyc = 0;
    for (const k of STRIDES) { const w = this.weights.get(k) ?? 0; wsum += w; cyc += w * this.gait.get(k)!.cycle; }
    if (wsum > 1e-4) this.strideP = fract(this.strideP + this.strideDir * vStride / (cyc / wsum) * dt);
    if (this.dirWeightSum() > 1e-4) this.dirP = fract(this.dirP + vStride / this.dirPerLoop * dt);
    for (const k of STRIDES) {
      const a = this.actions.get(k);
      if (a) a.time = fract(this.strideP + this.gait.get(k)!.phase) * a.getClip().duration;
    }
    for (const k of DIR_KEYS) {
      const a = this.actions.get(k), g = this.gait.get(k);
      if (a && g) a.time = fract(this.dirP + g.phase) * a.getClip().duration;
    }
  }

  /** Directional walk at the walking end: its pace and distance per loop along the travel, set by directional(). */
  private dirSpeed = 1;
  private dirPerLoop = 1;
  private dirWeightSum() { let s = 0; for (const k of DIR_KEYS) s += this.weights.get(k) ?? 0; return s; }

  /**
   * The directional walk for travel (fwdV, rightV) at speed v: updates its share (dirK) from the pace the clips would
   * need, its weights, and returns its leg turn (rad, + = right, this class's convention).
   */
  private directional(fwdV: number, rightV: number, wishF: number, wishR: number, sprinting: boolean, dt: number) {
    let want = 0, legYaw = 0;
    if (DIR_KEYS.every((k) => this.actions.has(k))) {
      // the choice: the pace the walk would need at the speed and direction the body is heading for
      const pace = (f: number, r: number, out: Map<string, number>) => {
        const res = directionalWeights(-Math.atan2(r, f), DIR_SET, out, this.dirCycle); // + = left there
        let rate = 0;
        for (const [k, w] of out) rate += w / this.actions.get(k as ClipKey)!.getClip().duration;
        return { res, perLoop: Math.max(0.05, res.speed), speed: rate * Math.max(0.05, res.speed) };
      };
      const wish = pace(wishF, wishR, _wishW);
      const fits = !sprinting && Math.hypot(wishF, wishR) / Math.max(0.05, wish.speed) < DIR_CADENCE[this.dirOn ? 1 : 0];
      this.dirOnT = fits ? this.dirOnT + dt : 0;
      const on = fits && (this.dirOn || this.dirOnT >= DIR_SETTLE);
      // taking over: start on the stride loops' phase, so the forward walk (the same clip) carries on unbroken
      if (on && !this.dirOn && this.dirK < 0.05) this.dirP = this.strideP;
      if (!on && this.dirOn && this.dirK > 0.95) this.strideP = this.dirP;
      this.dirOn = on;
      want = on ? 1 : 0;
      // the pose: the actual travel
      const now = pace(fwdV, rightV, this.dirW);
      this.dirPerLoop = now.perLoop;
      this.dirSpeed = now.speed;
      legYaw = -now.res.legYaw;
    } else this.dirOn = false;
    // in quickly; out faster still (the stride loops take over turning the legs toward the travel, and a long mix of
    // the two would step two ways at once)
    this.dirK = THREE.MathUtils.damp(this.dirK, want, want > this.dirK ? 16 : 30, dt);
    if (Math.abs(this.dirK - want) < 0.01) this.dirK = want;
    if (this.dirK < 1e-3) this.dirW.clear();
    return legYaw;
  }

  /** Debug and QA: the blend and stride state. */
  get locoState() {
    return {
      mode: this.mode, turning: this.turning, lockReleases: this.lockReleases, legYaw: this.legYaw, strideP: this.strideP, dirK: this.dirK,
      weights: Object.fromEntries(this.weights), gait: Object.fromEntries(this.gait), gesture: +this.gestureK.toFixed(2),
    };
  }

  update(dt: number, s: {
    position: THREE.Vector3; yaw: number; pitch: number; velocity: THREE.Vector3; onGround: boolean; sprinting: boolean; alive: boolean;
    reloadK: number; switchK?: number; bandaging?: boolean;
    /** The velocity the input asks for (Player.wishVelocity); without it, it is estimated from the velocity's change. */
    wish?: THREE.Vector3;
  }) {
    if (!this.loaded || !this.model) return;
    this.root.position.copy(s.position);
    this.root.rotation.y = s.yaw;

    this.locomotion(dt, s);
    // the gesture's share k is its weight against the locomotion's 1 on the chest-up bones: w = k / (1 - k)
    this.gestureHold = Math.max(0, this.gestureHold - dt);
    const wantG = s.bandaging && this.gestureHold <= 0 && (this.mode === 'ground' || this.mode === 'land') && !this.raw ? 1 : 0;
    this.gestureK = THREE.MathUtils.damp(this.gestureK, wantG, GESTURE_RATE, dt);
    if (this.gestureK < 0.005) this.gestureK = 0;
    const gk = Math.min(this.gestureK, 0.995);
    this.gesture?.setEffectiveWeight(gk / (1 - gk));
    this.rest.apply();
    // the mixer writes only the channels whose value changed: start them from its last output, not from rest
    this.mixerPose.restore();
    this.mixer.update(dt);
    // its new output, before the hip lift, the leg turn, the aim and the hand IK change the bones
    this.mixerPose.capture();
    this.root.updateMatrixWorld(true);
    // ground contact: raise (or lower) the hips by the blended, measured lift of the clips playing
    let lift = 0;
    for (const [k, l] of this.lift) lift += (this.actions.get(k)?.getEffectiveWeight() ?? 0) * l;
    // and never through the ground, whatever the blend does: a walk pose blended with the jog's lower hips can push
    // a foot below the floor that neither clip puts there. Only raises (flight phases are left alone).
    const legIK = this.legIK && !this.raw;
    // In the air the floor is taken as the height the feet left (jumps land where they took off, near enough), so
    // the feet reaching down for the landing do not dip through it in the last frames before touchdown (only between
    // the take-off height and 45 cm above it: below it the body has stepped off a ledge and that floor is gone).
    if (s.onGround) this.floorY = this.root.position.y;
    if (legIK && this.mode !== 'dead' && (s.onGround || Math.abs(this.root.position.y - this.floorY - 0.2) < 0.25)) {
      let sink = 0;
      for (const c of this.contacts) sink = Math.max(sink, c.rest - (c.bone.getWorldPosition(_v1).y + lift - this.floorY));
      // Sprung, not followed: the raise follows the deepest foot, and when that foot left for its swing it fell ~5 cm
      // in three frames (once per step on keys: the walk/jog blend dips a foot 5 cm), and on moving off it rose 1.6 cm
      // in one; the whole upper body went with it and the IK'd arms carried the jolt. The hips take the sprung raise,
      // and the leg IK moves both feet by the difference (sinkSpare: down where the hips are higher than needed, up
      // where lower), so the feet stay where the raise alone would put them: on the floor, never through it.
      spring(this.sinkHeld, this.sinkVel, sink, SINK_SPRING, dt);
      this.sinkHeld = _spring[0]; this.sinkVel = _spring[1];
      this.sinkSpare = this.sinkHeld - sink;
      lift += this.sinkHeld;
    } else this.sinkHeld = this.sinkVel = this.sinkSpare = 0;
    if (Math.abs(lift) > 1e-4) {
      const h = this.bones.hips;
      h.getWorldPosition(_v1).y += lift;
      h.position.copy(h.parent!.worldToLocal(_v1));
      h.updateMatrixWorld(true);
    }
    if (this.mode === 'dead') { this.guns.get(this.weapon)!.group.visible = false; this.chestSpring.reset(); for (const a of this.armSprings) a.reset(); return; }
    // the gun goes away while the hands bandage
    this.guns.get(this.weapon)!.group.visible = gk < GESTURE_GUN;
    if (gk > 0) for (let i = 0; i < this.gestureBones.length; i++) this.gestureSnap[i].copy(this.gestureBones[i].quaternion);
    // armed: the chest chain toward the locomotion's mean pose (the clips are unarmed and swing it; the gun hangs off
    // the right shoulder). The gesture takes over from it as it does from the grip.
    if (!this.raw) this.steady.apply(ARMED_STEADY * (1 - gk));

    const B = this.bones;
    // legs follow the movement direction, the torso stays on the aim
    _q1.setFromAxisAngle(_up, -this.legYaw);
    rotateWorld(B.hips, _q1);
    // the spine turns back to the aim over three joints, so no single joint twists more than half of it
    const [s0, s1, s2] = this.spineSplit;
    rotateWorld(B.spine, _q1.setFromAxisAngle(_up, this.legYaw * s0));
    rotateWorld(B.spine1, _q1.setFromAxisAngle(_up, this.legYaw * s1));
    rotateWorld(B.spine2, _q1.setFromAxisAngle(_up, this.legYaw * s2));
    // the chest's orientation against the root, through a spring: a change of blend at a keypress (moving off,
    // stopping) turned the hips and chest 3-4° in one frame and the arms, hanging the gun from the shoulders, kicked
    // 7-9°. The legs keep the blend's own timing (slowing it skated the feet 30-40 cm); the chest follows it smoothly.
    // Before the aim pitch, so the aim is not sprung. The gesture takes over from it as it does from the grip.
    if (!this.raw) {
      const rootQ = this.root.getWorldQuaternion(_q2), chest = B.spine2.getWorldQuaternion(_q3);
      const goal = _q4.copy(rootQ).invert().multiply(chest); // root space
      const q = this.chestSpring.step(goal, CHEST_SPRING, dt);
      // the world rotation from the chest as posed to the sprung one, spread over the three spine joints
      const delta = _q5.copy(rootQ).multiply(q).multiply(chest.invert());
      if (delta.w < 0) delta.set(-delta.x, -delta.y, -delta.z, -delta.w);
      if (1 - delta.w > 1e-9) {
        const k = 1 - gk;
        rotateWorld(B.spine, _q1.identity().slerp(delta, s0 * k));
        rotateWorld(B.spine1, _q1.identity().slerp(delta, s1 * k));
        rotateWorld(B.spine2, _q1.identity().slerp(delta, s2 * k));
      }
      // the arms are the gun's (HandRig), but they start from the clip's collarbones and keep its upper-arm twist,
      // which kicked the same way: those rotations, against their parents, through the same spring
      const arms = this.rig.arms, bones = [arms.left.upper.parent!, arms.right.upper.parent!, arms.left.upper, arms.right.upper];
      for (let i = 0; i < 4; i++) {
        const b = bones[i], q = this.armSprings[i].step(b.quaternion, CHEST_SPRING, dt);
        b.quaternion.slerp(q, 1 - gk);
        b.updateMatrixWorld(true);
      }
    }
    if (legIK) {
      _v3.set(-Math.sin(this.feetYaw), 0, -Math.cos(this.feetYaw));
      this.feet.update(dt, s.onGround && (this.mode === 'ground' || this.mode === 'land'), this.root.position.y, _v3, 1, undefined, this.stepping || this.turnLift[0] + this.turnLift[1] > 1e-3 ? this.turnLift : undefined, this.sinkSpare);
    }
    if (this.raw) { this.guns.get(this.weapon)!.group.visible = false; return; }
    // bend the spine and head with the aim pitch
    _right.set(1, 0, 0).applyQuaternion(this.root.quaternion);
    for (const [bone, k] of [[B.spine1, 0.25], [B.spine2, 0.25], [B.neck, 0.2], [B.head, 0.2]] as const) {
      rotateWorld(bone, _q1.setFromAxisAngle(_right, s.pitch * k * (1 - gk)));
    }

    // bladed stance for long guns: the chest turns toward the shooting side, the head stays on the aim
    const grip0 = grips.resolve(this.gripId, this.weapon);
    this.torso = THREE.MathUtils.damp(this.torso, THREE.MathUtils.degToRad(grip0.hold.torso ?? 0) * (1 - gk), 8, dt);
    if (Math.abs(this.torso) > 1e-4) {
      _q1.setFromAxisAngle(_up, -this.torso * 0.5);
      rotateWorld(B.spine1, _q1);
      rotateWorld(B.spine2, _q1);
      rotateWorld(B.neck, _q1.setFromAxisAngle(_up, this.torso * 0.6));
      rotateWorld(B.head, _q1.setFromAxisAngle(_up, this.torso * 0.4));
    }

    // The gun: aim rotation (pitch, recoil climb, low-ready while sprinting), placed so the right palm sits where the
    // profile's hold puts it from the right shoulder. It reads the animated shoulder, never the hands, through a
    // low-pass: the stride's bounce (the hips rise and fall 16 cm per step in the jog) stays in the body and the arms
    // take it up, as a shooter's do, instead of carrying the gun with it. Aim, recoil and the switch dip are not filtered.
    this.kick = THREE.MathUtils.damp(this.kick, 0, 14, dt);
    this.sprintK = THREE.MathUtils.damp(this.sprintK, s.sprinting ? 1 : 0, 8, dt);
    const grip = grips.resolve(this.gripId, this.weapon);
    const gun = this.guns.get(this.weapon)!;
    const g = gun.group;
    // weapon switch: the gun dips and turns in toward the chest, the new one comes back up from there
    const sw = Math.sin(Math.min(1, s.switchK ?? 0) * Math.PI / 2);
    g.quaternion.setFromEuler(_e.set(s.pitch + this.kick * 0.12 - this.sprintK * 0.6 - sw * 0.9, this.sprintK * 0.45 + sw * 0.5, 0, 'YXZ'));
    const raw = this.root.worldToLocal(this.rig.arms.right.upper.getWorldPosition(_v1));
    const [a0, a1] = this.anchor;
    if (!this.anchorOn || dt > 0.25) { a0.copy(raw); a1.copy(raw); this.anchorOn = true; this.anchorK = 0; }
    // slow while moving steadily (the bounce), fast while standing, starting, stopping or turning the travel: those
    // shift the posture (the walk leans the shoulder 8-22 cm forward of the idle's), and a gun lagging behind it
    // stretched the arms past their reach (Player accelerates at up to ~50 m/s²; a steady stride reads ~0)
    const steadyK = THREE.MathUtils.smoothstep(Math.hypot(s.velocity.x, s.velocity.z), 0.3, 1)
      * (1 - THREE.MathUtils.smoothstep(Math.hypot(this.accel.x, this.accel.z), 1.5, 5));
    // eased: the acceleration steps at a keypress, and the rate stepping 8 -> 30 with it lurched the gun 1.7 cm in a frame
    this.anchorK = THREE.MathUtils.damp(this.anchorK, steadyK, GUN_ANCHOR_EASE, dt);
    const ka = 1 - Math.exp(-THREE.MathUtils.lerp(GUN_ANCHOR_FOLLOW, GUN_ANCHOR_RATE, this.anchorK) * dt);
    a0.lerp(raw, ka);
    const shoulder = a1.lerp(a0, ka);
    const h = grip.hold, sp = grip.sockets.right.pos;
    _v2.set(h.dir[0], h.dir[1], h.dir[2]).normalize().multiplyScalar(h.reach * this.rig.armLength('right'));
    _v3.set(sp[0], sp[1], sp[2]).multiplyScalar(g.scale.x);
    g.position.copy(_v2).sub(_v3).applyQuaternion(g.quaternion).add(shoulder);
    if (sw > 0) g.position.y -= sw * 0.12;
    // recoil shoves the gun back along its bore; the hands ride it
    g.position.add(_v4.set(0, 0, this.kick * 0.05).applyQuaternion(g.quaternion));
    g.updateMatrixWorld(true);
    if (gk < 0.995) this.rig.pose({ weapon: g, grip, body: this.root.quaternion, reload: s.reloadK });
    // the gesture's share of the arms and head: back from the aim and the grip toward its own pose
    if (gk > 0) for (let i = 0; i < this.gestureBones.length; i++) this.gestureBones[i].quaternion.slerp(this.gestureSnap[i], gk);
    this.gripDebug.update(this.rig, `third person · ${this.weapon}`);

    if (this.flashT > 0 && (this.flashT -= dt) <= 0) gun.flash.visible = false;
  }
}

/**
 * Share of the locomotion's chest swing taken out while armed (0 = the clips' unarmed swing, 1 = their mean pose). The
 * UAL loops are unarmed: on keys the jog swings the chest 46° and the collarbones 51° per stride, and the gun, hung from
 * the right shoulder, bobbed 15/18/11 cm (qa/gameplay-audit-2026-12-14/REPORT.md, issue 3).
 */
const ARMED_STEADY = 0.75;
/**
 * Rate (1/s) of each of the two low-pass stages between the right shoulder and the gun. The response at the stride's
 * bounce (twice per cycle: ~9 rad/s at the walk, ~16 in the jog) is rate² / (rate² + ω²): about 40% and 20% at 8/s.
 * Only while moving steadily: otherwise the rate is GUN_ANCHOR_FOLLOW.
 */
const GUN_ANCHOR_RATE = 8;
/** The same stages' rate while standing or changing velocity (see update): the gun follows a change of posture. */
const GUN_ANCHOR_FOLLOW = 30;
/** Rate (1/s) at which the anchor's rate moves between the two (qa/m5-move-off-kick). */
const GUN_ANCHOR_EASE = 15;
/**
 * Natural rate (1/s) of the critically damped spring the chest's orientation and the arms' starting pose follow
 * (see update). A change of
 * angular velocity is spread over ~2 / rate instead of one frame; the stride's sway (8-16 rad/s, already mostly taken
 * out by ARMED_STEADY) is kept at rate² / (rate² + ω²) of itself (qa/m5-move-off-kick).
 */
const CHEST_SPRING = 30;
/**
 * Natural rate (1/s) of the critically damped spring the ground-contact raise of the hips follows: a mean delay of
 * 2 / rate (80 ms), with no jump in its speed (qa/m4-rifle-arm-jitter: an eased release; qa/m5-move-off-kick: both ways).
 */
const SINK_SPRING = 25;
/**
 * Natural rate (1/s) of the spring the feet turn to the aim on while standing: from the 1 rad that starts a turn, a
 * top speed of ~4.4 rad/s and settled in ~0.45 s (it was a set 3.5 rad/s, started and stopped within a frame;
 * qa/m6-turn-in-place). Capped at TURN_SPEED_MAX for a large swing of the aim.
 */
const TURN_SPRING = 12;
const TURN_SPEED_MAX = 6;
/** Natural rate (1/s) of the spring the turn step's share follows. */
const TURN_STEP_EASE = 20;

/**
 * Pulls a few bones toward the mean pose of the locomotion clips that are playing, by their blend weights: the clip's
 * lean and posture stay, its oscillation around them shrinks. Each clip's mean is taken from its keys once (the
 * retargeted clips are baked at a fixed rate). The share of the blend held by other actions (idle, jumps) keeps the
 * bone's current rotation. Stateless: no lag on a change of gait.
 */
/**
 * A critically damped spring on a rotation: follows a goal with continuous angular velocity (the exact solution, so any
 * time step is stable). Snaps to the goal on the first step after reset() or after a long gap.
 */
class QuatSpring {
  readonly q = new THREE.Quaternion();
  private readonly w = new THREE.Vector3();
  private live = false;

  reset() { this.live = false; }

  step(goal: THREE.Quaternion, rate: number, dt: number) {
    if (!this.live || dt > 0.1) { this.q.copy(goal); this.w.set(0, 0, 0); this.live = true; return this.q; }
    // offset from the goal as a rotation vector: q = exp(j0) · goal
    const d = _sq.copy(this.q).multiply(_sg.copy(goal).invert());
    if (d.w < 0) d.set(-d.x, -d.y, -d.z, -d.w);
    const sn = Math.hypot(d.x, d.y, d.z), th = 2 * Math.atan2(sn, d.w);
    const j0 = sn > 1e-9 ? _sv.set(d.x, d.y, d.z).multiplyScalar(th / sn) : _sv.set(0, 0, 0);
    const j1 = _sw.copy(this.w).addScaledVector(j0, rate);
    const e = Math.exp(-rate * dt);
    j0.addScaledVector(j1, dt).multiplyScalar(e);
    this.w.addScaledVector(j1, -rate * dt).multiplyScalar(e);
    const a = j0.length();
    if (a > 1e-9) d.setFromAxisAngle(j0.divideScalar(a), a); else d.identity();
    return this.q.copy(d).multiply(goal);
  }
}
const _sq = new THREE.Quaternion(), _sg = new THREE.Quaternion(), _sv = new THREE.Vector3(), _sw = new THREE.Vector3();

class ArmedSteady {
  /** Per action: each bone's mean local rotation over the clip, or null where the clip has no track for it. */
  private readonly means: { action: THREE.AnimationAction; q: (THREE.Quaternion | null)[] }[] = [];

  constructor(private readonly bones: THREE.Bone[], actions: THREE.AnimationAction[]) {
    for (const action of actions) {
      const tracks = action.getClip().tracks;
      this.means.push({
        action, q: bones.map((b) => {
          const t = tracks.find((tr) => tr.name === `${b.name}.quaternion`);
          if (!t || t.values.length < 4) return null;
          const v = t.values, m = new THREE.Quaternion(0, 0, 0, 0);
          for (let i = 0; i < v.length; i += 4) {
            const sg = v[i] * v[0] + v[i + 1] * v[1] + v[i + 2] * v[2] + v[i + 3] * v[3] < 0 ? -1 : 1;
            m.x += sg * v[i]; m.y += sg * v[i + 1]; m.z += sg * v[i + 2]; m.w += sg * v[i + 3];
          }
          return m.normalize();
        }),
      });
    }
  }

  apply(k: number) {
    if (k <= 1e-3) return;
    for (let i = 0; i < this.bones.length; i++) {
      const cur = this.bones[i].quaternion;
      let wl = 0;
      _acc.set(0, 0, 0, 0);
      for (const m of this.means) {
        const q = m.q[i], w = m.action.getEffectiveWeight();
        if (!q || w < 1e-4) continue;
        addAligned(_acc, q, w, cur);
        wl += w;
      }
      if (wl < 1e-3) continue;
      if (wl < 1) addAligned(_acc, cur, 1 - wl, cur);
      cur.slerp(_acc.normalize(), k);
    }
  }
}

const _acc = new THREE.Quaternion();
/** acc += w * q, with q on cur's side of the double cover. */
function addAligned(acc: THREE.Quaternion, q: THREE.Quaternion, w: number, cur: THREE.Quaternion) {
  const sg = q.dot(cur) < 0 ? -w : w;
  acc.x += sg * q.x; acc.y += sg * q.y; acc.z += sg * q.z; acc.w += sg * q.w;
}

/**
 * The mixer's raw output, kept from one frame to the next. three.js's PropertyMixer writes a channel only when its blended
 * value changed since its last write, but update() resets the bones to the rest pose (and lifts the hips) before the mixer
 * runs. So a channel whose clip value holds still showed the rest pose instead of the clip (the root bone's constant key
 * is 1.09° off rest: a whole-body twitch whenever a blend made it change), and the hips position kept last frame's lift,
 * which then stacked (an idle hip pop of up to 6.7 cm). Restored before the mixer runs, every channel it skips is at its
 * clip value. A channel no scheduled action drives any more (its actions stopped) is left as the mixer leaves it: rest
 * rotation, bind position. Audit: qa/gameplay-audit-2026-12-14/REPORT.md.
 */
class MixerPose {
  private readonly channels: { value: THREE.Quaternion | THREE.Vector3; raw: number[]; bind: number[]; quat: boolean; actions: THREE.AnimationAction[] }[] = [];

  /** `model` must be in its bind pose (a fresh instance) and no action applied yet. */
  constructor(model: THREE.Object3D, actions: THREE.AnimationAction[]) {
    const byKey = new Map<string, MixerPose['channels'][number]>();
    for (const a of actions) {
      for (const track of a.getClip().tracks) {
        const { nodeName, propertyName } = THREE.PropertyBinding.parseTrackName(track.name);
        if (propertyName !== 'quaternion' && propertyName !== 'position' && propertyName !== 'scale') continue;
        const node = THREE.PropertyBinding.findNode(model, nodeName) as THREE.Object3D | null;
        if (!node) continue;
        const key = `${node.uuid}.${propertyName}`;
        let c = byKey.get(key);
        if (!c) {
          const value = node[propertyName as 'quaternion' | 'position' | 'scale'];
          c = { value, raw: value.toArray(), bind: value.toArray(), quat: propertyName === 'quaternion', actions: [] };
          byKey.set(key, c);
        }
        if (!c.actions.includes(a)) c.actions.push(a);
      }
    }
    this.channels.push(...byKey.values());
  }

  /** Before mixer.update: each channel at the mixer's last output (after RestPose.apply). */
  restore() {
    for (const c of this.channels) {
      if (c.actions.some((a) => a.isScheduled())) c.value.fromArray(c.raw);
      else if (!c.quat) c.value.fromArray(c.bind);
    }
  }

  /** Right after mixer.update, before anything procedural touches the bones. */
  capture() {
    for (const c of this.channels) c.value.toArray(c.raw);
  }
}

/** Gesture crossfade rate (1/s; 0.25 s to most of the way, the audit's idle-to-bandage blend), the share above which
 * the gun is put away, and how long a shot keeps the gun up before a bandaging gesture comes back (s). */
const GESTURE_RATE = 9;
/** Share of MonsterTransformation played before the zombie idle takes over (its last frames return to a human idle). */
const TURN_HANDOFF = 0.82;
const GESTURE_GUN = 0.35;
const GESTURE_HOLD = 0.8;
/** Where in Jump_Start the take-off begins (the clip opens with a crouch the game's instant jump has no time for). */
const TAKEOFF_AT = 0.35;
const _target = new Map<ClipKey, number>();
const _wishW = new Map<string, number>();
const fract = (x: number) => x - Math.floor(x);
/** Out of spring(): position, velocity. */
const _spring: [number, number] = [0, 0];
/**
 * One step of a critically damped spring of natural rate `rate` (1/s) from x moving at v toward goal, solved exactly
 * (stable at any step; no overshoot from rest). Writes the new position and velocity to _spring.
 */
function spring(x: number, v: number, goal: number, rate: number, dt: number) {
  const j0 = x - goal, j1 = v + j0 * rate, e = Math.exp(-rate * dt);
  _spring[0] = e * (j0 + j1 * dt) + goal;
  _spring[1] = e * (v - j1 * rate * dt);
}
const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const _up = new THREE.Vector3(0, 1, 0);
const _right = new THREE.Vector3();
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion(), _q4 = new THREE.Quaternion(), _q5 = new THREE.Quaternion();
const _e = new THREE.Euler();
