/**
 * The procedural layer that turns a zombie's authored loop into its own way of moving (see variation.ts), and the
 * procedural crawl. It runs after the animation mixer, on the pose the clips produced:
 *
 *   hips      sway, limp hip-hike, heavy roll, stumbles
 *   legs      stride length, stiff (limping) knee, dragged foot
 *   torso     lean, hunch with the neck extended to keep the eyes forward, lean over a hurt leg, turn lean
 *   shoulders one shoulder higher
 *   arms      reaching forward, hanging limp with a pendulum lag, a broken arm hanging dead and twisted
 *   look      head, neck and chest turn to track the player (eased, so the head trails a fast-moving target)
 *   twitches  short jerks of the head, shoulders and arms on a schedule drawn from the zombie's seed
 *   feet      foot locking (no sliding), near and medium distance only
 *
 * Moving in a direction other than the facing (eight-way locomotion, see anim/DirectionalBlend.ts): the legs and pelvis
 * turn by `legYaw` under a torso that keeps facing, and the leg terms (stride, drag, the knee pole of the foot lock)
 * work in the legs' frame, the torso, arms and look in the body's.
 *
 * Every rotation is applied in world space about the body's own axes and kept inside joint limits (the clamps below),
 * and every random choice comes from the zombie's seed, so a zombie moves the same way every time it is seen.
 * Nothing is re-randomised per frame: the "noise" is a deterministic function of the seed and the clock.
 */
import * as THREE from 'three';
import { applyLegYaw } from '../anim/DirectionalBlend';
import { FootLock } from '../FootLock';
import { rotateWorld, setWorldQuat, solveTwoBone } from '../Rig';
import { hash, NEUTRAL, rng, type Style, type ZombieProfile } from './variation';

const D = (deg: number) => (deg * Math.PI) / 180;
const clamp = THREE.MathUtils.clamp;
/** Joint limits for the procedural offsets (rad). */
const LOOK = { yaw: D(75), up: D(30), down: D(35) };
const LIMIT = { spine: D(22), neck: D(35), headRoll: D(22), clavicle: D(12), pelvisRoll: D(12), thigh: D(30), foot: D(40), turnLean: D(12) };

type B = THREE.Object3D;
const BONES = ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head', 'clavicle_l', 'clavicle_r', 'upperarm_l', 'upperarm_r',
  'lowerarm_l', 'lowerarm_r', 'hand_l', 'hand_r', 'thigh_l', 'thigh_r', 'calf_l', 'calf_r', 'foot_l', 'foot_r', 'middle_01_l', 'middle_01_r'] as const;
type BoneName = typeof BONES[number];

interface Twitch { bone: B; axis: THREE.Vector3; t: number; dur: number; amp: number }

export interface MotionInput {
  /** Shared stride phase 0..1 (left foot down at 0). */
  phase: number;
  /** Ground speed (m/s) and turn rate (rad/s, + = turning left). */
  speed: number; turn: number;
  /** 0 near, 1 medium, 2 far. */
  lod: 0 | 1 | 2;
  /** On its feet and walking or standing (foot locking applies). */
  grounded: boolean;
  /** Eight-way locomotion: hips turn of the legs (rad, + = left) and the forward loop's share of the blend (default 1). */
  legYaw?: number;
  forward?: number;
}

export class ZombieMotion {
  private b: Record<BoneName, B>;
  private profile!: ZombieProfile;
  /** The style in use, blended toward `target` so injuries come on over a moment instead of popping. */
  readonly style: Style = { ...NEUTRAL };
  private target: Style = { ...NEUTRAL };
  private time = 0;
  private twitches: Twitch[] = [];
  private nextTwitch = 0;
  private twitchK = 0;
  private nextStumble = 0;
  private stumbleT = -1;
  private stumbleSide = 1;
  readonly feet: FootLock;
  /** Crawl blend (0 standing .. 1 prone) and its own stroke phase. */
  crawl = 0;
  private crawlTarget = 0;
  private crawlP = 0;
  private hands = [new THREE.Vector3(), new THREE.Vector3()];
  private handPlanted = [false, false];
  private lift = [new THREE.Vector3(), new THREE.Vector3()];
  /** A crawler's lunge (0..1 envelope), set by the zombie when it attacks from the ground. */
  lunge = 0;
  /** Where to look (world) and how much (0..1), set by the zombie each frame; eased here. */
  readonly lookAt = new THREE.Vector3();
  lookWant = 0;
  private lookW = 0;
  private lookYaw = 0;
  private lookPitch = 0;
  /** Bind-pose world rotations relative to the zombie's root, for building the prone pose. */
  private restQ = new Map<B, THREE.Quaternion>();
  /** How much the current stumble slows the zombie (0..1), for the movement code. */
  get stumbleSlow() { return this.stumbleT >= 0 ? Math.sin(Math.min(1, this.stumbleT / 0.7) * Math.PI) * 0.6 : 0; }

  constructor(model: THREE.Object3D, private root: THREE.Object3D) {
    const find = (n: string) => {
      const o = model.getObjectByName(n);
      if (!o) throw new Error(`zombie bone ${n} missing`);
      return o;
    };
    this.b = Object.fromEntries(BONES.map((n) => [n, find(n)])) as Record<BoneName, B>;
    // the root is untransformed when the zombie is built, so world rotations are relative to it
    root.updateMatrixWorld(true);
    for (const o of Object.values(this.b)) this.restQ.set(o, o.getWorldQuaternion(new THREE.Quaternion()));
    this.feet = new FootLock(model, ['foot_l', 'foot_r'], ['ball_l', 'ball_r'], root.position.y, 1);
  }

  setProfile(p: ZombieProfile) {
    this.profile = p;
    this.time = 0;
    this.twitches.length = 0;
    const r = rng(hash(p.seed, 7));
    this.nextTwitch = 0.5 + r() * 2;
    this.nextStumble = 1 + r() * 3;
    this.stumbleT = -1;
    this.crawl = this.crawlTarget = 0;
    this.lookW = this.lookWant = this.lookYaw = this.lookPitch = 0;
    this.feet.reset();
  }

  /** The style to move with; `instant` skips the blend (at spawn). */
  setStyle(s: Style, instant = false) {
    this.target = { ...s };
    if (instant) Object.assign(this.style, s);
  }

  setCrawl(on: boolean, instant = false) {
    this.crawlTarget = on ? 1 : 0;
    if (instant) this.crawl = this.crawlTarget;
    if (on) this.handPlanted = [false, false];
  }

  /**
   * Limp timing: maps the shared stride phase to the clip's own phase so the stance on the hurt leg is hurried and
   * the good leg carries the body longer. `leftDown` is the clip phase where the left foot lands.
   */
  clipPhase(p: number, leftDown: number) {
    const a = 0.22 * this.style.limp;
    if (a < 1e-3) return fract(p + leftDown);
    const q = fract(p);
    // the hurt leg's stance is the first half for the left leg, the second for the right
    const h = this.style.limpSide > 0 ? 0.5 * (1 - a) : 0.5 * (1 + a);
    const u = q < h ? (0.5 * q) / h : 0.5 + (0.5 * (q - h)) / (1 - h);
    return fract(u + leftDown);
  }

  /** Apply the layer to the pose the mixer just produced. `dt` is the time since the last application. */
  apply(dt: number, i: MotionInput) {
    this.time += dt;
    // blend the style (injuries come on over ~0.5 s)
    const k = 1 - Math.exp(-4 * dt);
    for (const key of Object.keys(this.target) as (keyof Style)[]) {
      // sides switch at once (blending a side sign through 0 would mean nothing)
      if (key.endsWith('Side')) this.style[key] = this.target[key];
      else this.style[key] += (this.target[key] - this.style[key]) * k;
    }
    this.crawl += (this.crawlTarget - this.crawl) * (1 - Math.exp(-3.5 * dt));
    if (Math.abs(this.crawl - this.crawlTarget) < 0.01) this.crawl = this.crawlTarget;

    const S = this.style, P = this.profile;
    const U = _U.set(0, 1, 0);
    const F = _F.set(0, 0, 1).applyQuaternion(this.root.quaternion).setY(0).normalize();
    const L = _L.crossVectors(U, F).normalize();
    const p = i.phase, tau = Math.PI * 2;
    const far = i.lod === 2;
    // the legs' frame: turned by the directional blend's hips turn (the same as the body's when walking forward)
    const legYaw = this.crawl < 0.5 ? i.legYaw ?? 0 : 0;
    if (Math.abs(legYaw) > 1e-4) applyLegYaw(this.b.pelvis, [this.b.spine_01, this.b.spine_02, this.b.spine_03], legYaw);
    const Fl = _Fl.copy(F).applyAxisAngle(U, legYaw), Ll = _Ll.crossVectors(U, Fl).normalize();
    // stride and drag shape a forward walk: they fade out as side-steps and back-steps take over
    const fw = i.forward ?? 1;

    if (this.crawl < 0.999 && !far) {
      // ---------------------------------------------------------- hips
      this.updateStumble(dt, S);
      const stumble = this.stumbleT >= 0 ? Math.sin(Math.min(1, this.stumbleT / 0.7) * Math.PI) : 0;
      // the hurt leg: its swing is when the other foot is down (left foot down in the first half of the stride)
      const side = S.limpSide;
      const hurtSwing = bump(fract(p + (side > 0 ? 0 : 0.5)), 0.5, 1);
      const hurtStance = bump(fract(p + (side > 0 ? 0 : 0.5)), 0, 0.5);
      let roll = S.sway * Math.sin(tau * p) + S.heavy * D(5) * Math.sin(tau * p);
      roll += side * S.limp * D(7) * hurtSwing;
      roll += this.stumbleSide * S.sway * 1.5 * stumble;
      roll = clamp(roll, -LIMIT.pelvisRoll, LIMIT.pelvisRoll);
      if (Math.abs(roll) > 1e-4) rotateWorld(this.b.pelvis, _q.setFromAxisAngle(Fl, roll));

      // ---------------------------------------------------------- legs
      for (const s of [1, -1]) {
        const thigh = s > 0 ? this.b.thigh_l : this.b.thigh_r, calf = s > 0 ? this.b.calf_l : this.b.calf_r;
        const foot = s > 0 ? this.b.foot_l : this.b.foot_r;
        // stride length: scale the thigh's swing about straight down (the cadence is scaled to match)
        const dThigh = dir(thigh, calf, _v1);
        const swing = Math.atan2(dThigh.dot(Fl), -dThigh.dot(U));
        let pitch = -swing * (P.stride - 1) * fw;
        // the dragged leg: barely lifted in its swing, knee straight, toes down and scraping
        const own = s === S.dragSide ? S.drag * fw : 0;
        const legSwing = bump(fract(p + (s > 0 ? 0 : 0.5)), 0.5, 1);
        if (own > 0) pitch += own * D(18) * legSwing;
        if (Math.abs(pitch) > 1e-4) rotateWorld(thigh, _q.setFromAxisAngle(Ll, clamp(pitch, -LIMIT.thigh, LIMIT.thigh)));
        // a limping knee stays stiff; a dragged one nearly straight
        const stiff = (s === side ? S.limp * 0.55 : 0) + own * 0.75 * legSwing;
        if (stiff > 0.01) unbend(thigh, calf, foot, 1 - Math.min(0.9, stiff));
        if (own > 0) rotateWorld(foot, _q.setFromAxisAngle(Ll, own * LIMIT.foot * legSwing));
        // heavy: feet a little wider apart
        if (S.heavy > 0.01) rotateWorld(thigh, _q.setFromAxisAngle(Fl, -s * S.heavy * D(5)));
      }

      // ---------------------------------------------------------- torso
      const lean = S.lean + P.lean + D(25) * stumble;
      const sideLean = -side * S.limp * D(9) * hurtStance - S.dragSide * S.drag * D(6) - roll * 0.6
        + clamp(i.turn * 0.06 * Math.min(1, i.speed), -LIMIT.turnLean, LIMIT.turnLean);
      const spine = [this.b.spine_01, this.b.spine_02, this.b.spine_03];
      const share = [0.45, 0.33, 0.22];
      for (let j = 0; j < 3; j++) {
        const fwd = clamp(lean * share[j] + S.hunch * share[j], -LIMIT.spine, LIMIT.spine);
        if (Math.abs(fwd) > 1e-4) rotateWorld(spine[j], _q.setFromAxisAngle(L, fwd));
        // heavy: the chest rolls with each step
        const r2 = sideLean * share[j] + S.heavy * D(4) * Math.sin(tau * p + 0.6) * share[j];
        if (Math.abs(r2) > 1e-4) rotateWorld(spine[j], _q.setFromAxisAngle(F, r2));
      }
      // eyes forward: the neck takes back most of the lean and hunch, plus the zombie's own head carriage
      const neck = clamp(-(S.hunch * 0.7 + lean * 0.5) + P.headPitch, -LIMIT.neck, LIMIT.neck);
      rotateWorld(this.b.neck_01, _q.setFromAxisAngle(L, neck));
      rotateWorld(this.b.Head, _q.setFromAxisAngle(F, clamp(P.headTilt, -LIMIT.headRoll, LIMIT.headRoll)));
      this.look(dt, F, L);

      // ---------------------------------------------------------- shoulders and arms
      const sh = clamp(P.shoulder, -LIMIT.clavicle, LIMIT.clavicle) - S.heavy * D(5);
      rotateWorld(this.b.clavicle_l, _q.setFromAxisAngle(F, sh));
      rotateWorld(this.b.clavicle_r, _q.setFromAxisAngle(F, sh));
      if (!far) this.arms(S, P, F, L, U, p);

      // ---------------------------------------------------------- twitches
      this.updateTwitches(dt, S.twitch + P.twitch);
    }

    if (this.crawl > 0.001) this.crawlPose(dt, i, F, L, U);
    else if (i.lod < 2) this.feet.update(dt, i.grounded, this.root.position.y, Fl, this.root.scale.x, i.speed);
  }

  /**
   * Track the look target: yaw shared chest 25% / neck 35% / head 40%, pitch neck 40% / head 60%, both measured from
   * the body's heading and the horizontal. The angles ease toward the target (the head trails a strafing player) and
   * stop at 75 deg to either side and 35 deg down / 30 deg up: past that the zombie turns its body instead.
   */
  private look(dt: number, F: THREE.Vector3, L: THREE.Vector3) {
    this.lookW += (this.lookWant - this.lookW) * (1 - Math.exp(-3 * dt));
    const d = _look.copy(this.lookAt).sub(this.b.Head.getWorldPosition(_p));
    const yaw = clamp(Math.atan2(d.dot(L), d.dot(F)), -LOOK.yaw, LOOK.yaw);
    const pitch = clamp(-Math.atan2(d.y, Math.hypot(d.x, d.z)), -LOOK.up, LOOK.down);
    const k = 1 - Math.exp(-7 * dt);
    this.lookYaw += (yaw - this.lookYaw) * k;
    this.lookPitch += (pitch - this.lookPitch) * k;
    const w = this.lookW * (1 - this.crawl);
    if (w < 0.01) return;
    const up = _v5.set(0, 1, 0);
    const chain: [B, number, number][] = [[this.b.spine_03, 0.25, 0], [this.b.neck_01, 0.35, 0.4], [this.b.Head, 0.4, 0.6]];
    for (const [bone, ys, ps] of chain) {
      rotateWorld(bone, _q.setFromAxisAngle(up, this.lookYaw * ys * w));
      if (ps > 0) rotateWorld(bone, _q.setFromAxisAngle(_v4.copy(L).applyAxisAngle(up, this.lookYaw * w), this.lookPitch * ps * w));
    }
  }

  private arms(S: Style, P: ZombieProfile, F: THREE.Vector3, L: THREE.Vector3, U: THREE.Vector3, p: number) {
    const tau = Math.PI * 2;
    for (const s of [1, -1]) {
      const up = s > 0 ? this.b.upperarm_l : this.b.upperarm_r, lo = s > 0 ? this.b.lowerarm_l : this.b.lowerarm_r;
      const hand = s > 0 ? this.b.hand_l : this.b.hand_r, mid = s > 0 ? this.b.middle_01_l : this.b.middle_01_r;
      const broken = s === S.brokenSide ? S.broken : 0;
      const hangW = clamp(Math.max(S.hang, (1 - P.armSwing) * 0.7 * (1 - S.keepArms)) * (1 - S.reach), 0, 1);
      const reachW = S.reach * (1 - broken);
      // hanging: down, a little forward and out, swinging like a pendulum behind the stride
      const lag = broken ? 0.42 : 0.25;
      const hangDir = _v2.copy(U).multiplyScalar(-1).addScaledVector(F, 0.12 + (broken ? 0.22 : 0.14) * Math.sin(tau * (p + lag) + (s > 0 ? 0 : Math.PI)))
        .addScaledVector(L, s * 0.13).normalize();
      // reaching: forward, slightly out and down, bobbing with the steps
      const reachDir = _v3.copy(F).addScaledVector(U, -0.12 + 0.05 * Math.sin(tau * 2 * p)).addScaledVector(L, s * 0.1).normalize();
      aimBone(up, lo, hangDir, Math.max(hangW, broken));
      if (reachW > 0.01) aimBone(up, lo, reachDir, reachW);
      // forearm: hanging arms straighten, reaching arms almost straight, a broken one dead straight
      const straight = Math.max(hangW * 0.5, reachW * 0.6, broken * 0.9);
      if (straight > 0.01) unbend(up, lo, hand, 1 - straight);
      if (broken > 0.01) {
        // the broken arm turns in on itself and the wrist hangs
        rotateWorld(up, _q.setFromAxisAngle(dir(up, lo, _v1), -s * D(65) * broken));
        rotateWorld(hand, _q.setFromAxisAngle(L, D(45) * broken));
      } else if (reachW > 0.3) {
        // reaching hands: wrists bent back a little, fingers toward the target
        aimBone(hand, mid, reachDir, reachW * 0.6);
      }
    }
  }

  private updateStumble(dt: number, S: Style) {
    if (this.stumbleT >= 0) {
      this.stumbleT += dt;
      if (this.stumbleT > 0.7) this.stumbleT = -1;
      return;
    }
    if (S.stumble < 0.01) return;
    this.nextStumble -= dt * S.stumble;
    if (this.nextStumble <= 0) {
      const r = rng(hash(this.profile.seed, 11, Math.floor(this.time * 10)));
      this.stumbleT = 0;
      this.stumbleSide = r() < 0.5 ? -1 : 1;
      this.nextStumble = 0.6 + r() * 1.6;
    }
  }

  private updateTwitches(dt: number, rate: number) {
    this.twitchK = rate;
    for (let j = this.twitches.length - 1; j >= 0; j--) {
      const t = this.twitches[j];
      t.t += dt;
      if (t.t >= t.dur) { this.twitches.splice(j, 1); continue; }
      // a jerk: fast in, slower out
      const x = t.t / t.dur;
      const env = x < 0.25 ? x / 0.25 : 1 - (x - 0.25) / 0.75;
      rotateWorld(t.bone, _q.setFromAxisAngle(t.axis, t.amp * env));
    }
    if (rate < 0.01) return;
    this.nextTwitch -= dt * rate * 1.6;
    if (this.nextTwitch <= 0 && this.twitches.length < 3) {
      const r = rng(hash(this.profile.seed, 23, Math.floor(this.time * 20)));
      const pool = [this.b.Head, this.b.Head, this.b.neck_01, this.b.clavicle_l, this.b.clavicle_r, this.b.upperarm_l, this.b.upperarm_r, this.b.spine_03];
      const bone = pool[Math.floor(r() * pool.length)];
      const axis = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize();
      const big = bone === this.b.upperarm_l || bone === this.b.upperarm_r;
      this.twitches.push({ bone, axis, t: 0, dur: 0.12 + r() * 0.16, amp: D(big ? 18 + r() * 14 : 8 + r() * 16) * Math.min(1, 0.5 + rate) });
      this.nextTwitch = 0.25 + r() * 1.4;
    }
  }

  /**
   * Prone crawl, pulled along by the arms: the body lies face down with the chest lifted and the head up, legs
   * trailing; each hand reaches forward, plants on the ground and stays planted (world-locked) while the body is
   * dragged over it, then lifts and reaches again, the arms alternating. Blended in over `crawl` from the clip's pose.
   */
  private crawlPose(dt: number, i: MotionInput, F: THREE.Vector3, L: THREE.Vector3, U: THREE.Vector3) {
    const w = this.crawl, s = this.root.scale.x;
    const stroke = 0.4 * s;
    this.crawlP = fract(this.crawlP + (i.speed / stroke) * dt * 0.5);
    const pull = Math.sin(this.crawlP * Math.PI * 4);
    const yawQ = _yaw.setFromUnitVectors(_v1.set(0, 0, 1), F);
    // prone: tip the standing body forward onto its front (about its left axis), then lift the chest
    const prone = _prone.setFromAxisAngle(_v2.set(1, 0, 0), Math.PI / 2);
    const chain: [B, number][] = [
      [this.b.pelvis, 0], [this.b.spine_01, D(10)], [this.b.spine_02, D(22)], [this.b.spine_03, D(36) + D(4) * pull + D(10) * this.lunge],
      [this.b.neck_01, D(58)], [this.b.Head, D(72)],
      [this.b.thigh_l, D(-4)], [this.b.thigh_r, D(-4)], [this.b.calf_l, D(-22)], [this.b.calf_r, D(-14)], [this.b.foot_l, D(-30)], [this.b.foot_r, D(-30)],
    ];
    for (const [bone, arch] of chain) {
      _t.setFromAxisAngle(_v2.set(1, 0, 0), -arch);
      // spread the legs a little
      if (bone === this.b.thigh_l || bone === this.b.thigh_r) _t.premultiply(_q.setFromAxisAngle(_v3.set(0, 1, 0), bone === this.b.thigh_l ? D(-9) : D(9)));
      _target.copy(yawQ).multiply(_t).multiply(prone).multiply(this.restQ.get(bone)!);
      bone.getWorldQuaternion(_cur);
      setWorldQuat(bone, _cur.slerp(_target, w));
    }
    // hips on the ground, a little behind the zombie's position so the torso lies over it
    const pel = this.b.pelvis;
    const cur = pel.getWorldPosition(_v1);
    const want = _v2.copy(this.root.position).addScaledVector(F, -0.35 * s).addScaledVector(U, (0.17 + 0.015 * pull) * s);
    cur.lerp(want, w);
    pel.position.copy(pel.parent!.worldToLocal(cur));
    pel.updateMatrixWorld(true);

    // arms: plant, pull, reach
    for (const [j, side] of [[0, 1], [1, -1]] as const) {
      const up = side > 0 ? this.b.upperarm_l : this.b.upperarm_r, lo = side > 0 ? this.b.lowerarm_l : this.b.lowerarm_r;
      const hand = side > 0 ? this.b.hand_l : this.b.hand_r;
      const a = fract(this.crawlP + (side > 0 ? 0 : 0.5));
      const shoulder = up.getWorldPosition(_v3);
      const ahead = _v4.copy(shoulder).setY(this.root.position.y + 0.04 * s).addScaledVector(F, (0.32 + 0.25 * this.lunge) * s).addScaledVector(L, side * 0.2 * s);
      if (a < 0.6) {
        if (!this.handPlanted[j]) { this.handPlanted[j] = true; this.hands[j].copy(ahead); }
      } else {
        if (this.handPlanted[j]) { this.handPlanted[j] = false; this.lift[j].copy(this.hands[j]); }
        const t = (a - 0.6) / 0.4, e = t * t * (3 - 2 * t);
        this.hands[j].copy(this.lift[j]).lerp(ahead, e).addScaledVector(U, 0.12 * s * Math.sin(Math.PI * t));
      }
      const goal = hand.getWorldPosition(_v5).lerp(this.hands[j], w);
      const pole = _v1.copy(shoulder).addScaledVector(L, side * 0.5 * s).addScaledVector(U, 0.35 * s);
      solveTwoBone(up, lo, hand, goal, pole);
      // fingers forward and down onto the ground
      const mid = side > 0 ? this.b.middle_01_l : this.b.middle_01_r;
      aimBone(hand, mid, _v2.copy(F).addScaledVector(U, -0.45).normalize(), w * 0.85);
    }
  }

  /** Debug: what the layer is doing. */
  get debug() {
    return { stumble: this.stumbleT >= 0, twitches: this.twitches.length, twitchRate: +this.twitchK.toFixed(2), crawl: +this.crawl.toFixed(2) };
  }
}

/** Unit direction from bone a to bone b (world). */
function dir(a: B, b: B, out: THREE.Vector3) {
  return b.getWorldPosition(out).sub(a.getWorldPosition(_p));
}

/** Turn `bone` so its segment toward `child` points along `want` (unit, world), by `w` of the way. */
function aimBone(bone: B, child: B, want: THREE.Vector3, w: number) {
  if (w < 1e-3) return;
  const d = dir(bone, child, _v1).normalize();
  _q.setFromUnitVectors(d, want);
  _id.identity();
  rotateWorld(bone, _id.slerp(_q, Math.min(1, w)));
}

/** Reduce the bend at `mid` (between a -> mid and mid -> end) to `keep` of what it is (0 = straight). Never hyperextends. */
function unbend(a: B, mid: B, end: B, keep: number) {
  const u = dir(a, mid, _v1).normalize();
  const v = dir(mid, end, _v4).normalize();
  const ang = Math.acos(clamp(u.dot(v), -1, 1));
  if (ang < D(3)) return;
  const axis = _v5.crossVectors(u, v);
  if (axis.lengthSq() < 1e-10) return;
  axis.normalize();
  rotateWorld(mid, _q.setFromAxisAngle(axis, -ang * (1 - keep)));
}

/** 1 in the middle of [a, b), 0 at its ends and outside. */
function bump(x: number, a: number, b: number) {
  if (x < a || x >= b) return 0;
  return Math.sin(((x - a) / (b - a)) * Math.PI);
}
const fract = (x: number) => x - Math.floor(x);

const _U = new THREE.Vector3(), _F = new THREE.Vector3(), _L = new THREE.Vector3(), _Fl = new THREE.Vector3(), _Ll = new THREE.Vector3();
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3(), _v5 = new THREE.Vector3();
const _p = new THREE.Vector3(), _look = new THREE.Vector3();
const _q = new THREE.Quaternion(), _id = new THREE.Quaternion(), _t = new THREE.Quaternion(), _target = new THREE.Quaternion();
const _cur = new THREE.Quaternion(), _yaw = new THREE.Quaternion(), _prone = new THREE.Quaternion();
