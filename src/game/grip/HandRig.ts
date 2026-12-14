import * as THREE from 'three';
import { rotateWorld, setWorldQuat, solveTwoBone } from '../Rig';
import type { HandRigDef } from './characters';
import { FINGERS, HANDS, type Finger, type Hand, type HandPose, type ResolvedGrip, type Socket } from './types';

/** Anatomical elbow range: never locked straight, never folded past what a forearm allows. */
export const ELBOW_FLEX: [number, number] = [6, 145];
/**
 * Elbow bend (degrees) below which the clavicle starts to help (HandRigDef.clavicleReach). Near straight the bend plane
 * is poorly defined and the forearm roll flips from frame to frame (gameplay audit issue 5), so the arm keeps this much.
 */
export const ELBOW_COMFORT = 20;
/** Share of the hand's twist about the forearm that the forearm takes (radius/ulna roll), so wrists never candy-wrap. */
const FOREARM_TWIST = 0.5;

export interface Joint {
  bone: THREE.Bone;
  rest: THREE.Quaternion;
  /** Flexion axis (toward the palm) and abduction axis (toward the thumb), in the bone's own space. */
  flex: THREE.Vector3;
  abd: THREE.Vector3;
  /** Rest bend taken out of `rest` (degrees, + toward the palm); 0 unless the rig asks for straight fingers. */
  curl: number;
}

interface Arm {
  hand: Hand;
  upper: THREE.Bone; lower: THREE.Bone; wrist: THREE.Bone;
  /** The bone above the upper arm, turned toward a far socket (null: clavicle reach off). */
  clavicle: THREE.Bone | null;
  /** Palm frame in the hand bone's space: rotation and origin (hand-local units). */
  palmQ: THREE.Quaternion; palmQInv: THREE.Quaternion; palmO: THREE.Vector3;
  /** Forearm roll axis in the forearm's space, and the hand's rest rotation relative to the forearm. */
  twistAxis: THREE.Vector3;
  wristRestInv: THREE.Quaternion;
  fingers: Record<Finger, Joint[]>;
}

/** What the last pose did, per hand, for the debug view and the editor. World space. */
export interface HandDiag {
  socket: THREE.Vector3; socketQ: THREE.Quaternion;
  palm: THREE.Vector3; palmQ: THREE.Quaternion;
  wristTarget: THREE.Vector3; wrist: THREE.Vector3;
  shoulder: THREE.Vector3; elbow: THREE.Vector3; pole: THREE.Vector3;
  /** Palm centre to socket, metres. */
  error: number;
  /** How far the target lay outside the elbow's range, metres (0 = reachable). */
  overreach: number;
  /** How far the clavicle turned toward the socket, degrees. */
  clavicle: number;
  elbowFlex: number;
  /** Angle between the forearm and the back of the hand, degrees. */
  wristBend: number;
}

export interface PoseInput {
  /** The weapon's frame: sockets are in its space. Its matrixWorld must be current. */
  weapon: THREE.Object3D;
  grip: ResolvedGrip;
  /** World rotation of the body frame the elbow poles are given in (+X right, +Y up, +Z back). */
  body: THREE.Quaternion;
  /** 0..1: the support hand's travel to the reload socket. */
  reload?: number;
}

/**
 * Puts a character's hands on a weapon: two-bone IK with elbow poles and joint limits to the palm sockets, wrist
 * orientation with forearm twist, then a pose per finger joint. It reads the weapon and the shoulders and writes only
 * arm bones, so nothing the weapon depends on is touched (no feedback loops). Run it after animation and recoil.
 */
export class HandRig {
  readonly arms: Record<Hand, Arm>;
  readonly diag: Record<Hand, HandDiag>;
  /** Set false to skip a hand (the editor's preview of one hand). */
  enabled: Record<Hand, boolean> = { right: true, left: true };
  /** HandRigDef.clavicleReach, radians. */
  private readonly clavicleMax: number;

  constructor(root: THREE.Object3D, def: HandRigDef) {
    root.updateMatrixWorld(true);
    const bones = new Map<string, THREE.Bone>();
    root.traverse((o) => { if ((o as THREE.Bone).isBone) bones.set(o.name, o as THREE.Bone); });
    const need = (n: string) => { const b = bones.get(n); if (!b) throw new Error(`bone ${n} missing`); return b; };
    const find = (re: RegExp) => { for (const [n, b] of bones) if (re.test(n)) return b; throw new Error(`no bone matches ${re}`); };
    const build = (hand: Hand): Arm => {
      const a = def.arms[hand];
      const upper = need(a.upper), lower = need(a.lower), wrist = need(a.hand);
      const toHand = wrist.matrixWorld.clone().invert();
      const local = (b: THREE.Object3D) => b.getWorldPosition(new THREE.Vector3()).applyMatrix4(toHand);
      const chain = (f: Finger) => ([1, 2, 3] as const).map((j) => find(def.finger(hand, f, j)));
      const chains = Object.fromEntries(FINGERS.map((f) => [f, chain(f)])) as Record<Finger, THREE.Bone[]>;
      // palm frame: X wrist -> middle knuckle, Z palm normal (out of the palm), Y = Z x X
      const m = local(chains.middle[0]), ix = local(chains.index[0]), pk = local(chains.pinky[0]);
      const x = m.clone().normalize();
      const thumbward = ix.sub(pk);
      thumbward.addScaledVector(x, -thumbward.dot(x)).normalize();
      const z = hand === 'right' ? new THREE.Vector3().crossVectors(thumbward, x) : new THREE.Vector3().crossVectors(x, thumbward);
      z.normalize();
      const y = new THREE.Vector3().crossVectors(z, x);
      const palmQ = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
      const len = m.length();
      const palmO = m.clone().multiplyScalar(0.5).addScaledVector(z, (def.palmDepth ?? 0.2) * len);
      // finger axes, from each bone's direction and the palm normal, taken into the bone's own space
      const fingers = {} as Record<Finger, Joint[]>;
      const hq = wrist.getWorldQuaternion(new THREE.Quaternion());
      for (const f of FINGERS) {
        const dirs: THREE.Vector3[] = [];
        const knuckle = local(chains[f][0]).normalize();
        fingers[f] = chains[f].map((bone, i) => {
          const next = chains[f][i + 1] ?? bone.children.find((c) => (c as THREE.Bone).isBone);
          const d = next ? local(next).sub(local(bone)).normalize() : x.clone();
          let flex: THREE.Vector3, abd: THREE.Vector3;
          if (f === 'thumb' && i === 0) {
            // thumb base: flexion sweeps it across toward the palm (opposition), about the palm's long axis;
            // abduction swings it toward the fingers
            flex = x.clone();
            if (new THREE.Vector3().crossVectors(flex, d).dot(z) < 0) flex.negate();
            abd = new THREE.Vector3().crossVectors(d, x);
            if (abd.lengthSq() < 1e-4) abd = z.clone();
            abd.normalize();
          } else {
            // curl toward the palm about (bone x palm normal); spread toward the thumb about the palm normal. A curled
            // rest pose can point a phalanx past the palm normal, which would flip that axis, so such rigs share one
            // axis per finger, from the metacarpal (wrist -> knuckle), which always lies along the palm.
            flex = new THREE.Vector3().crossVectors(def.straightFingers ? knuckle : d, z);
            if (flex.lengthSq() < 1e-4) flex = y.clone().multiplyScalar(hand === 'right' ? -1 : 1);
            flex.normalize();
            abd = z.clone().multiplyScalar(hand === 'right' ? -1 : 1);
          }
          // the rest bend about the flexion axis, from the previous bone (the palm's long axis at the knuckle)
          let curl = 0;
          if (def.straightFingers && f !== 'thumb') {
            const prev = i === 0 ? knuckle : dirs[i - 1];
            curl = Math.atan2(new THREE.Vector3().crossVectors(prev, d).dot(flex), prev.dot(d));
          }
          dirs[i] = d;
          // hand space -> bone space
          const toBone = bone.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(hq);
          flex.applyQuaternion(toBone);
          abd.applyQuaternion(toBone);
          const rest = bone.quaternion.clone().multiply(new THREE.Quaternion().setFromAxisAngle(flex, -curl));
          return { bone, rest, flex, abd, curl: THREE.MathUtils.radToDeg(curl) };
        });
      }
      return {
        hand, upper, lower, wrist, clavicle: def.clavicleReach && (upper.parent as THREE.Bone)?.isBone ? upper.parent as THREE.Bone : null, palmQ, palmQInv: palmQ.clone().invert(), palmO,
        twistAxis: wrist.position.clone().normalize(), wristRestInv: wrist.quaternion.clone().invert(), fingers,
      };
    };
    this.arms = { right: build('right'), left: build('left') };
    this.clavicleMax = THREE.MathUtils.degToRad(def.clavicleReach ?? 0);
    const d = (): HandDiag => ({
      socket: new THREE.Vector3(), socketQ: new THREE.Quaternion(), palm: new THREE.Vector3(), palmQ: new THREE.Quaternion(),
      wristTarget: new THREE.Vector3(), wrist: new THREE.Vector3(), shoulder: new THREE.Vector3(), elbow: new THREE.Vector3(),
      pole: new THREE.Vector3(), error: 0, overreach: 0, clavicle: 0, elbowFlex: 0, wristBend: 0,
    });
    this.diag = { right: d(), left: d() };
  }

  /** Shoulder-to-wrist length of an arm, world units. */
  armLength(hand: Hand) {
    const a = this.arms[hand];
    a.upper.getWorldPosition(_a); a.lower.getWorldPosition(_b); a.wrist.getWorldPosition(_c);
    return _a.distanceTo(_b) + _b.distanceTo(_c);
  }

  /** World position of a palm socket (with the reload blend for the support hand). */
  socketWorld(input: PoseInput, hand: Hand, outP: THREE.Vector3, outQ: THREE.Quaternion) {
    const s = input.grip.sockets[hand];
    const k = hand === 'left' ? smooth(input.reload ?? 0) : 0;
    readSocket(s, outP, outQ);
    if (k > 0) {
      readSocket(input.grip.reload, _p2, _q2);
      outP.lerp(_p2, k);
      outQ.slerp(_q2, k);
    }
    input.weapon.getWorldQuaternion(_q3);
    outQ.premultiply(_q3);
    input.weapon.localToWorld(outP);
  }

  pose(input: PoseInput) {
    for (const h of HANDS) if (this.enabled[h]) this.poseArm(this.arms[h], input);
  }

  private poseArm(arm: Arm, input: PoseInput) {
    const g = input.grip, D = this.diag[arm.hand];
    this.socketWorld(input, arm.hand, D.socket, D.socketQ);
    // the hand bone's world rotation that lines its palm frame up with the socket
    const qh = _q1.copy(D.socketQ).multiply(arm.palmQInv);
    const s = arm.wrist.getWorldScale(_s).x;
    // wrist target: socket minus the palm offset (and the character's nudge, metres in the palm frame)
    const nudge = g.palm[arm.hand];
    _off.copy(arm.palmO).multiplyScalar(s).applyQuaternion(qh);
    _off.add(_v.set(nudge[0], nudge[1], nudge[2]).applyQuaternion(D.socketQ));
    D.wristTarget.copy(D.socket).sub(_off);
    D.clavicle = arm.clavicle ? this.clavicleToward(arm, D.wristTarget) : 0;

    // elbow pole, in the body's frame from the shoulder
    arm.upper.getWorldPosition(D.shoulder);
    const len = this.armLength(arm.hand);
    const e = g.elbows[arm.hand];
    D.pole.set(e[0], e[1], e[2]).normalize().applyQuaternion(input.body).multiplyScalar(len).add(D.shoulder);
    D.overreach = solveTwoBone(arm.upper, arm.lower, arm.wrist, D.wristTarget, D.pole, ELBOW_FLEX);

    // wrist: final orientation, with part of its roll handed to the forearm
    arm.lower.updateMatrixWorld(true);
    const foreQ = arm.lower.getWorldQuaternion(_q2);
    // the hand's turn away from its rest pose, in the forearm's space
    const rel = _q3.copy(foreQ).invert().multiply(qh).multiply(arm.wristRestInv);
    const t = arm.twistAxis, dot = rel.x * t.x + rel.y * t.y + rel.z * t.z;
    _tw.set(t.x * dot, t.y * dot, t.z * dot, rel.w);
    if (_tw.lengthSq() > 1e-8) {
      _tw.normalize();
      _id.identity().slerp(_tw, FOREARM_TWIST);
      arm.lower.quaternion.multiply(_id);
      arm.lower.updateMatrixWorld(true);
    }
    setWorldQuat(arm.wrist, qh);

    // fingers
    const k = arm.hand === 'left' ? smooth(input.reload ?? 0) : 0;
    this.poseFingers(arm, g.fingers[arm.hand], k > 0 ? g.reloadFingers : null, k);
    arm.wrist.updateMatrixWorld(true);

    // diagnostics
    arm.wrist.getWorldPosition(D.wrist);
    arm.lower.getWorldPosition(D.elbow);
    D.palm.copy(arm.palmO).applyMatrix4(arm.wrist.matrixWorld).add(_v.set(nudge[0], nudge[1], nudge[2]).applyQuaternion(D.socketQ));
    arm.wrist.getWorldQuaternion(D.palmQ).multiply(arm.palmQ);
    D.error = D.palm.distanceTo(D.socket);
    _a.subVectors(D.elbow, D.shoulder).normalize();
    _b.subVectors(D.wrist, D.elbow).normalize();
    D.elbowFlex = THREE.MathUtils.radToDeg(Math.acos(THREE.MathUtils.clamp(_a.dot(_b), -1, 1)));
    _c.set(1, 0, 0).applyQuaternion(D.palmQ);
    D.wristBend = THREE.MathUtils.radToDeg(Math.acos(THREE.MathUtils.clamp(_b.dot(_c), -1, 1)));
  }

  /**
   * Turns the clavicle (about its own joint, in the plane of the shoulder and the target) just far enough that the
   * shoulder comes within ELBOW_COMFORT's reach of the wrist target, up to clavicleReach. Stateless: 0 whenever the
   * arm reaches with a bend, and growing continuously with the distance past that. Returns the turn in degrees.
   */
  private clavicleToward(arm: Arm, target: THREE.Vector3) {
    const c = arm.clavicle!;
    c.getWorldPosition(_c);
    arm.upper.getWorldPosition(_a);
    arm.lower.getWorldPosition(_b);
    const l1 = _a.distanceTo(_b), l2 = _b.distanceTo(arm.wrist.getWorldPosition(_v));
    const bend = Math.PI - THREE.MathUtils.degToRad(ELBOW_COMFORT);
    const reach = Math.sqrt(l1 * l1 + l2 * l2 - 2 * l1 * l2 * Math.cos(bend));
    if (_a.distanceTo(target) <= reach) return 0;
    // |R(t) r - p|^2 = r^2 + p^2 - 2 r p cos(phi - t), with r = shoulder and p = target from the clavicle's joint
    const r = _a.sub(_c), p = _b.subVectors(target, _c);
    const rl = r.length(), pl = p.length();
    const axis = _s.crossVectors(r, p);
    if (axis.lengthSq() < 1e-12 || rl < 1e-6) return 0;
    axis.normalize();
    const phi = r.angleTo(p);
    const cos = (rl * rl + pl * pl - reach * reach) / (2 * rl * pl);
    const t = Math.min(this.clavicleMax, cos >= 1 ? phi : phi - Math.acos(Math.max(-1, cos)));
    if (t <= 0) return 0;
    rotateWorld(c, _q2.setFromAxisAngle(axis, t));
    c.updateMatrixWorld(true);
    return THREE.MathUtils.radToDeg(t);
  }

  private poseFingers(arm: Arm, pose: HandPose, blendTo: HandPose | null, k: number) {
    for (const f of FINGERS) {
      const joints = arm.fingers[f];
      for (let i = 0; i < joints.length; i++) {
        const j = joints[i];
        const p = pose[f]?.[i] ?? ZERO;
        let flex = p[0], abd = p[1];
        if (blendTo) {
          const q = blendTo[f]?.[i] ?? ZERO;
          flex += (q[0] - flex) * k;
          abd += (q[1] - abd) * k;
        }
        j.bone.quaternion.copy(j.rest)
          .multiply(_fq.setFromAxisAngle(j.abd, THREE.MathUtils.degToRad(abd)))
          .multiply(_fq.setFromAxisAngle(j.flex, THREE.MathUtils.degToRad(flex)));
      }
    }
  }

  /** All finger bones of a hand, knuckle first, for the editor. */
  fingerBones(hand: Hand) {
    return FINGERS.map((f) => this.arms[hand].fingers[f].map((j) => j.bone));
  }
}

function readSocket(s: Socket, p: THREE.Vector3, q: THREE.Quaternion) {
  p.set(s.pos[0], s.pos[1], s.pos[2]);
  q.set(s.rot[0], s.rot[1], s.rot[2], s.rot[3]).normalize();
}

const smooth = (k: number) => k * k * (3 - 2 * k);
const ZERO: [number, number] = [0, 0];
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _v = new THREE.Vector3();
const _s = new THREE.Vector3(), _off = new THREE.Vector3(), _p2 = new THREE.Vector3();
const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion();
const _tw = new THREE.Quaternion(), _id = new THREE.Quaternion(), _fq = new THREE.Quaternion();
