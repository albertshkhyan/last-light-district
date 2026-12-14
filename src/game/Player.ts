import * as THREE from 'three';
import { PLAYER } from './config';
import { Input } from './Input';
import { Level } from './Level';
import { BASE_MODS, type Modifiers } from './survivors';

/** How long a medkit's bandaging takes (s): three loops of the survivors' Bandage_Loop. */
export const BANDAGE_TIME = 2;

export class Player {
  /** Feet position; yaw lives here. */
  readonly body = new THREE.Object3D();
  /** Eye pivot; pitch lives here. */
  readonly head = new THREE.Object3D();
  readonly camera: THREE.PerspectiveCamera;
  readonly flashlight: THREE.SpotLight;

  yaw = 0;
  pitch = 0;
  private recoilPitch = 0;
  private recoilYaw = 0;
  private vy = 0;
  onGround = true;
  health: number = PLAYER.maxHealth;
  stamina = PLAYER.staminaMax;
  private sinceHurt = 99;
  sprinting = false;
  moving = false;
  bobPhase = 0;
  private shake = 0;
  private stepT = 0;
  readonly velocity = new THREE.Vector3();
  /** The velocity the input asks for this frame (m/s, world); `velocity` eases toward it. */
  readonly wishVelocity = new THREE.Vector3();
  aiming = false;
  flashlightOn = true;
  /** Over-the-shoulder camera instead of the eyes. */
  thirdPerson = false;
  /** Current camera boom length (shortened by walls). */
  private boom = 0;

  onStep: () => void = () => {};
  /** The survivor's class modifiers (health, damage taken, speed, stamina). Set before reset(). */
  mods: Modifiers = BASE_MODS;
  get maxHealth() { return PLAYER.maxHealth * this.mods.maxHealth; }
  get staminaMax() { return PLAYER.staminaMax * this.mods.staminaMax; }

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(75, aspect, 0.05, 220);
    this.body.add(this.head);
    this.head.position.y = PLAYER.height;
    this.head.add(this.camera);

    // the flashlight is the main light source; it casts the only dynamic shadows besides the moon
    this.flashlight = new THREE.SpotLight(0xfff1dc, 140, 38, 0.42, 0.45, 1.5);
    this.flashlight.position.set(0.25, -0.2, 0.1);
    this.flashlight.castShadow = true;
    this.flashlight.shadow.mapSize.set(1024, 1024);
    this.flashlight.shadow.camera.near = 0.3;
    this.flashlight.shadow.camera.far = 38;
    this.flashlight.shadow.bias = -0.0005;
    this.flashlight.shadow.normalBias = 0.02;
    this.flashlight.target.position.set(0, 0, -10);
    this.camera.add(this.flashlight, this.flashlight.target);
  }

  get position() { return this.body.position; }
  get alive() { return this.health > 0; }

  reset(spawn: THREE.Vector3) {
    this.body.position.copy(spawn);
    this.yaw = 0; // camera looks down -z (the long street)
    this.pitch = 0;
    this.recoilPitch = this.recoilYaw = 0;
    this.vy = 0;
    this.health = this.maxHealth;
    this.healLeft = 0;
    this.stamina = this.staminaMax;
    this.sinceHurt = 99;
    this.shake = 0;
    this.velocity.set(0, 0, 0);
    this.applyRotation();
  }

  kick(pitch: number, yaw: number) {
    this.recoilPitch += pitch;
    this.recoilYaw += yaw;
  }

  addShake(a: number) { this.shake = Math.min(1, this.shake + a); }

  hurt(amount: number) {
    if (!this.alive) return;
    this.health = Math.max(0, this.health - amount * this.mods.damageTaken);
    this.sinceHurt = 0;
    this.addShake(0.5);
  }

  heal(amount: number) { this.health = Math.min(this.maxHealth, this.health + amount); }

  /** Health still to come from bandaging, and how fast it comes (per s). */
  private healLeft = 0;
  private healRate = 0;
  /** A medkit: `amount` health over `time` s while the survivor bandages the wound (stacks with one under way). */
  bandage(amount: number, time = BANDAGE_TIME) {
    this.healLeft = Math.min(this.maxHealth, this.healLeft + amount);
    this.healRate = this.healLeft / time;
  }
  get bandaging() { return this.healLeft > 0; }

  /** `look` is this frame's camera turn in radians (Input.look, plus aim assist). */
  update(dt: number, input: Input, level: Level, look: { yaw: number; pitch: number }) {
    // look
    this.yaw += look.yaw;
    this.pitch += look.pitch;
    this.pitch = THREE.MathUtils.clamp(this.pitch, -1.45, 1.45);
    // recoil recovers toward zero
    const rec = 1 - Math.exp(-9 * dt);
    this.recoilPitch -= this.recoilPitch * rec;
    this.recoilYaw -= this.recoilYaw * rec;

    // move
    const { f, s } = input.moveAxis();
    const wish = new THREE.Vector3(s, 0, -f);
    this.moving = wish.lengthSq() > 0.01;
    // analog sticks keep their magnitude (slow walk); keys always give full speed
    if (this.moving) wish.normalize().multiplyScalar(Math.min(1, Math.hypot(f, s))).applyAxisAngle(_up, this.yaw);
    else wish.set(0, 0, 0);
    this.sprinting = input.wantSprint && f > 0.5 && this.stamina > 0.1 && !this.aiming;
    if (this.sprinting) this.stamina = Math.max(0, this.stamina - dt);
    else this.stamina = Math.min(this.staminaMax, this.stamina + dt * PLAYER.staminaRegen * this.mods.staminaRegen * (this.moving ? 0.6 : 1));
    let speed = (this.sprinting ? PLAYER.sprintSpeed : PLAYER.walkSpeed) * this.mods.moveSpeed;
    if (this.aiming) speed *= PLAYER.adsSpeedMult;
    const accel = this.onGround ? 14 : 3;
    this.wishVelocity.copy(wish.multiplyScalar(speed));
    this.velocity.lerp(wish, 1 - Math.exp(-accel * dt));

    if (this.onGround && input.act('jump')) { this.vy = PLAYER.jumpSpeed; this.onGround = false; }
    this.vy -= PLAYER.gravity * dt;
    const p = this.body.position;
    p.addScaledVector(this.velocity, dt);
    p.y += this.vy * dt;
    if (p.y <= 0) {
      if (!this.onGround && this.vy < -4) this.onStep();
      p.y = 0; this.vy = 0; this.onGround = true;
    }
    level.collide(p, PLAYER.radius, PLAYER.height);

    // head bob and footsteps
    const hSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    if (this.onGround && hSpeed > 0.5) {
      this.bobPhase += dt * hSpeed * 1.9;
      this.stepT -= dt * hSpeed;
      if (this.stepT <= 0) { this.stepT = 2.1; this.onStep(); }
    }
    const bobAmt = this.aiming ? 0.15 : 1;
    this.head.position.y = PLAYER.height + Math.abs(Math.sin(this.bobPhase)) * 0.045 * bobAmt * Math.min(1, hSpeed / 4);

    // health regen
    this.sinceHurt += dt;
    if (this.alive && this.sinceHurt > PLAYER.regenDelay && this.health < this.maxHealth) this.heal(PLAYER.regenRate * dt);
    if (this.healLeft > 0) {
      const h = this.alive && this.health < this.maxHealth ? Math.min(this.healLeft, this.healRate * dt) : this.healLeft;
      this.heal(h);
      this.healLeft -= h;
    }

    this.shake = Math.max(0, this.shake - dt * 2.5);
    this.applyRotation();
    this.updateBoom(dt, level);
  }

  /** Over-the-shoulder offset in head space; closer in when aiming. */
  private tpsOffset(out: THREE.Vector3) {
    const k = this.aiming ? 1 : 0;
    return out.set(THREE.MathUtils.lerp(0.55, 0.62, k), THREE.MathUtils.lerp(0.22, 0.2, k), THREE.MathUtils.lerp(2.6, 1.6, k));
  }

  /** Pull the third-person camera in so walls never come between it and the player. */
  private updateBoom(dt: number, level: Level) {
    if (!this.thirdPerson) { this.boom = 0; this.camera.position.set(0, 0, 0); return; }
    this.head.updateMatrixWorld(true);
    const off = this.tpsOffset(_v1);
    const from = this.head.localToWorld(_v2.set(off.x * 0.4, 0, 0));
    const to = this.head.localToWorld(_v3.copy(off));
    const len = from.distanceTo(to);
    const hit = level.raycast(new THREE.Ray(from.clone(), to.clone().sub(from).normalize()), len);
    const want = hit ? Math.max(0.15, (hit.dist - 0.25) / len) : 1;
    // snap in fast, ease back out
    this.boom = want < this.boom ? want : THREE.MathUtils.damp(this.boom, want, 4, dt);
    this.applyRotation();
  }

  private applyRotation() {
    this.body.rotation.y = this.yaw + this.recoilYaw;
    this.head.rotation.x = this.pitch + this.recoilPitch;
    const sh = this.shake * this.shake * 0.04;
    this.camera.position.set((Math.random() - 0.5) * sh, (Math.random() - 0.5) * sh, 0);
    // the flashlight stays at the player's eyes; in third person it is moved back from the camera
    this.flashlight.position.set(0.25, -0.2, 0.1);
    if (this.thirdPerson) {
      const off = this.tpsOffset(_v1).multiplyScalar(this.boom);
      this.camera.position.add(off);
      // ahead of the arms, like a weapon light: a lamp at the eyes would burn out the support hand a few cm away
      this.flashlight.position.sub(off).add(_v2.set(-0.15, -0.05, -0.85));
    }
    this.camera.rotation.z = Math.sin(this.bobPhase * 0.5) * 0.004 * Math.min(1, this.velocity.length() / 4);
  }

  /** World-space ray from the eye through the crosshair. */
  aimRay(spread: number): THREE.Ray {
    this.camera.updateMatrixWorld();
    const origin = this.camera.getWorldPosition(new THREE.Vector3());
    const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * spread;
    const dir = new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, -1).normalize().applyQuaternion(this.camera.getWorldQuaternion(new THREE.Quaternion()));
    if (this.thirdPerson) {
      // start level with the player, so nothing between the camera and the body can be hit
      const head = this.head.getWorldPosition(_v2);
      origin.addScaledVector(dir, Math.max(0, head.sub(origin).dot(dir)));
    }
    return new THREE.Ray(origin, dir);
  }
}

const _up = new THREE.Vector3(0, 1, 0);
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
