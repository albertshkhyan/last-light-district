import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { Assets } from './Assets';
import { Audio } from './Audio';
import { WEAPONS, WEAPON_ORDER, type WeaponDef, type WeaponId } from './config';
import { Input } from './Input';
import { Player } from './Player';
import { RestPose } from './Rig';
import { CHARACTERS } from './grip/characters';
import { GripDebug } from './grip/GripDebug';
import { HandRig } from './grip/HandRig';
import { grips } from './grip/profiles';
import type { Hand } from './grip/types';
import type { Modifiers } from './survivors';

/** The first-person arms character in grips.json. */
export const FP_CHARACTER = 'fpArms';
/** arms.glb units to metres, before each weapon's own first-person scale. */
const FP_SCALE = 0.0105;

interface Arms {
  /** In the holder (camera space), following the weapon's steady frame. */
  root: THREE.Group;
  rest: RestPose;
  rig: HandRig;
  /** The left upper arm's rest position, so the left shoulder can be placed on its own. */
  leftShoulderRest: THREE.Vector3;
}

interface Slot {
  def: WeaponDef;
  /** Height of the sights above the model centre. */
  sightY: number;
  /** Viewmodel bounding box in the group's space, for placing the hands. */
  box: THREE.Box3;
  group: THREE.Group;
  flash: THREE.Sprite;
  muzzle: THREE.Object3D;
  mag: number;
  reserve: number;
  unlocked: boolean;
}

/**
 * First-person weapons. The viewmodel is drawn in its own scene and camera after the world,
 * so it never clips into walls.
 */
export class Weapons {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(55, 1, 0.01, 10);
  private holder = new THREE.Group();
  private slots = new Map<WeaponId, Slot>();
  private flashTextures: THREE.Texture[] = [];
  private flashLight: THREE.PointLight;
  current: WeaponId = 'pistol';
  private pending: WeaponId | null = null;
  private switchT = 0; // >0 lowering, <0 raising
  private cooldown = 0;
  reloading = false;
  private reloadT = 0;
  private ads = 0;
  private kick = 0;
  private kickRot = 0;
  private sway = new THREE.Vector2();
  private flashT = 0;
  private bloom = 0;
  private arms: Arms | null = null;
  /** The weapon's pose without recoil and reload motion: the arms' shoulders follow this, the hands follow the weapon. */
  readonly steady = new THREE.Object3D();
  readonly gripDebug = new GripDebug(0.03);
  /** Hide the viewmodel (third-person view). */
  hidden = false;
  /** The survivor's class modifiers: reload time and recoil are applied here, damage by the game. */
  mods: Pick<Modifiers, 'reloadTime' | 'recoil'> = { reloadTime: 1, recoil: 1 };
  /** Reload duration for a weapon with the class modifier. */
  reloadTimeOf(d: WeaponDef) { return d.reloadTime * this.mods.reloadTime; }

  /** Called once per trigger pull with one ray per pellet. */
  onShot: (rays: THREE.Ray[], def: WeaponDef, muzzleWorld: THREE.Vector3) => void = () => {};
  onChange: () => void = () => {};
  /** A locked weapon's key was pressed. */
  onLocked: (def: WeaponDef) => void = () => {};
  /** A switch to another weapon has started. */
  onSwitch: (def: WeaponDef) => void = () => {};

  constructor(private assets: Assets, private audio: Audio) {
    this.scene.add(this.camera);
    this.camera.add(this.holder);
    this.scene.add(new THREE.HemisphereLight(0x8090b0, 0x201810, 1.1));
    const key = new THREE.DirectionalLight(0xfff0dd, 1.6);
    key.position.set(1, 2, 1);
    this.scene.add(key);
    this.flashLight = new THREE.PointLight(0xffaa55, 0, 3, 2);
    this.flashLight.position.set(0.1, -0.05, -0.8);
    this.camera.add(this.flashLight);
    this.holder.add(this.steady);
    this.scene.add(this.gripDebug.group);
  }

  async load() {
    this.flashTextures = ['vfx/muzzle_01.png', 'vfx/muzzle_02.png', 'vfx/muzzle_05.png'].map((p) => this.assets.texture(p, { srgb: true }));
    const env = await this.assets.hdr('textures/env_night.hdr').catch(() => null);
    if (env) { env.mapping = THREE.EquirectangularReflectionMapping; this.scene.environment = env; this.scene.environmentIntensity = 0.5; }
    await Promise.all(WEAPON_ORDER.map(async (id) => {
      const def = WEAPONS[id];
      const gltf = await this.assets.gltf(def.model);
      const { group, muzzle, sightY, box } = buildViewmodel(gltf.scene, def);
      const flash = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this.flashTextures[0], color: 0xffd9a0, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true,
      }));
      flash.visible = false;
      muzzle.add(flash);
      group.visible = false;
      this.holder.add(group);
      this.slots.set(id, { def, sightY, box, group, flash, muzzle, mag: def.magSize, reserve: def.reserve, unlocked: id === 'pistol' });
    }));
    this.arms = await this.loadArms().catch((e) => { console.warn('arms failed to load', e); return null; });
  }

  private async loadArms(): Promise<Arms> {
    const gltf = await this.assets.gltf('models/player/arms.glb');
    const model = SkeletonUtils.clone(gltf.scene);
    model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.frustumCulled = false;
        (m.material as THREE.MeshStandardMaterial).envMapIntensity = 0.6;
      }
    });
    // the rig faces +Z; turn it to look down the barrel (-Z)
    model.rotation.y = Math.PI;
    const root = new THREE.Group();
    root.add(model);
    this.holder.add(root);
    const rest = new RestPose(model);
    const rig = new HandRig(root, CHARACTERS[FP_CHARACTER].rig);
    return { root, rest, rig, leftShoulderRest: rig.arms.left.upper.position.clone() };
  }

  /** The grip profile in use for the current weapon. */
  get grip() { return grips.resolve(FP_CHARACTER, this.current); }
  get handRig() { return this.arms?.rig ?? null; }
  get armsRoot() { return this.arms?.root ?? null; }

  /**
   * Shoulders from the steady frame and the profile's first-person holds, then both hands IK'd to their sockets on the
   * weapon as it is now (with recoil and reload motion).
   */
  private poseArms() {
    const a = this.arms;
    if (!a) return;
    const grip = this.grip, rig = a.rig;
    a.rest.apply();
    rig.arms.left.upper.position.copy(a.leftShoulderRest);
    a.root.position.copy(this.steady.position);
    a.root.quaternion.copy(this.steady.quaternion);
    a.root.scale.setScalar(FP_SCALE * grip.fp.scale);
    this.camera.updateMatrixWorld(true);
    const steadyQ = this.steady.getWorldQuaternion(_q1);
    const shoulderTarget = (h: Hand, out: THREE.Vector3) => {
      const hold = grip.fp[h], p = grip.sockets[h].pos;
      out.set(p[0], p[1], p[2]);
      this.steady.localToWorld(out);
      _v2.set(hold.dir[0], hold.dir[1], hold.dir[2]).normalize().applyQuaternion(steadyQ);
      return out.addScaledVector(_v2, -hold.reach * rig.armLength(h));
    };
    // right shoulder: move the whole rig
    shoulderTarget('right', _v1).sub(rig.arms.right.upper.getWorldPosition(_v3));
    a.root.parent!.getWorldQuaternion(_q2).invert();
    a.root.position.add(_v1.applyQuaternion(_q2));
    a.root.updateMatrixWorld(true);
    // left shoulder on its own (the chest between them is behind the camera)
    const upL = rig.arms.left.upper;
    upL.position.copy(upL.parent!.worldToLocal(shoulderTarget('left', _v1)));
    upL.updateMatrixWorld(true);
    rig.pose({ weapon: this.slot.group, grip, body: steadyQ, reload: this.reloadK });
    this.gripDebug.update(rig, `first person · ${this.current}`);
  }

  reset() {
    for (const s of this.slots.values()) {
      s.mag = s.def.magSize;
      s.reserve = s.def.reserve;
      s.unlocked = s.def.unlockWave <= 1;
      s.group.visible = false;
    }
    this.current = 'pistol';
    this.slots.get('pistol')!.group.visible = true;
    this.pending = null;
    this.switchT = 0;
    this.reloading = false;
    this.cooldown = 0;
    this.ads = 0;
    this.onChange();
  }

  get slot() { return this.slots.get(this.current)!; }
  /** 0..1..0 over a reload, for hand animation. */
  get reloadK() {
    if (!this.reloading) return 0;
    const d = this.def;
    const T = this.reloadTimeOf(d);
    return d.shellReload ? Math.abs(Math.sin((1 - this.reloadT / T) * Math.PI)) : Math.sin(Math.min(1, 1 - this.reloadT / T) * Math.PI);
  }
  get def() { return WEAPONS[this.current]; }
  /** How far the weapon is lowered for a switch: 0 ready, 1 fully down (the swap happens at 1). */
  get switchK() {
    if (this.pending) return THREE.MathUtils.clamp(1 - this.switchT / 0.22, 0, 1);
    return this.switchT < 0 ? -this.switchT / 0.25 : 0;
  }
  get adsAmount() { return this.ads; }
  /** Current cone half-angle in radians, for the crosshair. */
  spreadNow(player: Player) {
    const d = this.def;
    return THREE.MathUtils.lerp(d.spread, d.adsSpread, this.ads) * (player.moving ? 1.5 : 1) * (player.onGround ? 1 : 2) + this.bloom * 0.03;
  }
  isUnlocked(id: WeaponId) { return this.slots.get(id)?.unlocked ?? false; }
  ammo(id: WeaponId) { const s = this.slots.get(id)!; return { mag: s.mag, reserve: s.reserve }; }

  /** Unlock weapons whose wave has come. Returns the newly unlocked ones. */
  unlockForWave(wave: number): WeaponDef[] {
    const out: WeaponDef[] = [];
    for (const s of this.slots.values()) {
      if (!s.unlocked && s.def.unlockWave <= wave) { s.unlocked = true; out.push(s.def); }
    }
    if (out.length) this.onChange();
    return out;
  }

  /** Give ammo to the current weapon (or the emptiest unlocked one). */
  addAmmo(fraction: number) {
    for (const s of this.slots.values()) {
      if (!s.unlocked || !isFinite(s.reserve)) continue;
      s.reserve = Math.min(s.def.maxReserve, s.reserve + Math.ceil(s.def.magSize * fraction * (s.def.id === 'shotgun' ? 1.5 : 1)));
    }
    this.onChange();
  }

  refillAll() {
    for (const s of this.slots.values()) if (s.unlocked && isFinite(s.reserve)) s.reserve = Math.max(s.reserve, s.def.reserve + s.def.magSize);
    this.onChange();
  }

  select(id: WeaponId) {
    if (id === this.current && !this.pending) return;
    if (!this.isUnlocked(id)) { this.onLocked(WEAPONS[id]); return; }
    if (this.pending === id) return;
    this.pending = id;
    this.reloading = false;
    this.switchT = 0.22;
    this.onSwitch(WEAPONS[id]);
    this.audio.play('ui_move', { volume: 0.4 });
  }

  private cycle(dir: number) {
    const unlocked = WEAPON_ORDER.filter((id) => this.isUnlocked(id));
    const i = unlocked.indexOf(this.pending ?? this.current);
    this.select(unlocked[(i + dir + unlocked.length) % unlocked.length]);
  }

  private startReload() {
    const s = this.slot;
    if (this.reloading || s.mag >= s.def.magSize || s.reserve <= 0 || this.pending) return;
    this.reloading = true;
    this.reloadT = this.reloadTimeOf(s.def);
    this.audio.play(s.def.reloadSound, { volume: 0.7, rate: 1 / Math.sqrt(this.mods.reloadTime) });
  }

  update(dt: number, input: Input, player: Player) {
    // input
    if (input.act('weapon1')) this.select('pistol');
    if (input.act('weapon2')) this.select('shotgun');
    if (input.act('weapon3')) this.select('rifle');
    if (input.wheel) this.cycle(input.wheel);
    if (input.act('nextWeapon')) this.cycle(1);
    if (input.act('reload')) this.startReload();

    // switching
    if (this.pending) {
      this.switchT -= dt;
      if (this.switchT <= 0) {
        this.slot.group.visible = false;
        this.current = this.pending;
        this.pending = null;
        this.slot.group.visible = true;
        // the new weapon comes up from where the old one went down
        this.slot.group.position.copy(this.steady.position);
        this.slot.group.quaternion.copy(this.steady.quaternion);
        this.switchT = -0.25;
        this.cooldown = 0.25;
        this.onChange();
      }
    } else if (this.switchT < 0) this.switchT = Math.min(0, this.switchT + dt);

    const s = this.slot;
    const def = s.def;
    this.cooldown -= dt;

    // reloading
    if (this.reloading) {
      this.reloadT -= dt;
      if (def.shellReload && input.firePressedNow && s.mag > 0) this.reloading = false;
      else if (this.reloadT <= 0) {
        if (def.shellReload) {
          s.mag++; if (isFinite(s.reserve)) s.reserve--;
          if (s.mag < def.magSize && s.reserve > 0) { this.reloadT = this.reloadTimeOf(def); this.audio.play(def.reloadSound, { volume: 0.7, pitchVar: 0.05 }); }
          else { this.reloading = false; this.audio.play('shotgun_rack', { volume: 0.7 }); }
        } else {
          const need = def.magSize - s.mag;
          const take = Math.min(need, s.reserve);
          s.mag += take;
          if (isFinite(s.reserve)) s.reserve -= take;
          this.reloading = false;
        }
        this.onChange();
      }
    }

    // aiming
    const wantAds = input.wantAim && !player.sprinting && !this.pending && !(this.reloading && !def.shellReload);
    this.ads = THREE.MathUtils.damp(this.ads, wantAds ? 1 : 0, 14, dt);
    player.aiming = this.ads > 0.5;

    // firing
    // auto-fire (optional): semi-automatic guns repeat at their own rate while the trigger is held
    const trigger = def.auto || input.autoFire ? input.fireHeld : input.firePressedNow;
    if (trigger && this.cooldown <= 0 && !this.pending && this.switchT === 0 && !player.sprinting) {
      if (s.mag <= 0) {
        if (input.firePressedNow) this.audio.play('dryfire', { volume: 0.6 });
        this.cooldown = 0.25;
        this.startReload();
      } else if (!this.reloading || def.shellReload) {
        this.reloading = false;
        this.fire(player);
      }
    }
    if (s.mag === 0 && !this.reloading && s.reserve > 0 && this.cooldown <= -0.15) this.startReload();

    this.bloom = Math.max(0, this.bloom - dt * 3);
    this.animate(dt, input, player);
    if (!this.hidden) this.poseArms();
  }

  private fire(player: Player) {
    const s = this.slot;
    const def = s.def;
    s.mag--;
    this.cooldown = def.fireInterval;
    const spread = this.spreadNow(player);
    this.bloom = Math.min(1, this.bloom + (def.auto ? 0.18 : 0.3));
    const muzzleWorld = this.muzzleWorld(player);
    const rays: THREE.Ray[] = [];
    for (let i = 0; i < def.pellets; i++) rays.push(player.aimRay(spread));
    this.onShot(rays, def, muzzleWorld);
    const adsK = (1 - this.ads * 0.45) * this.mods.recoil;
    player.kick(def.recoil * adsK, (Math.random() - 0.5) * def.recoil * 0.5 * adsK);
    player.addShake(def.pellets > 1 ? 0.35 : 0.1);
    this.kick = Math.min(1, this.kick + (def.pellets > 1 ? 1 : 0.55));
    this.kickRot = Math.min(1, this.kickRot + (def.pellets > 1 ? 1 : 0.6));
    this.audio.play(def.sounds, { volume: def.id === 'pistol' ? 0.55 : 0.7, pitchVar: 0.05 });
    // muzzle flash
    const f = s.flash;
    f.material.map = this.flashTextures[(Math.random() * this.flashTextures.length) | 0];
    f.material.rotation = Math.random() * Math.PI * 2;
    const sz = (def.pellets > 1 ? 0.45 : 0.28) * (0.8 + Math.random() * 0.4);
    f.scale.set(sz, sz, 1);
    f.visible = true;
    this.flashT = 0.045;
    this.flashLight.intensity = 6;
    this.onChange();
  }

  /** Approximate world position of the muzzle (for tracers and the flash light). */
  muzzleWorld(player: Player) {
    const local = this.slot.muzzle.getWorldPosition(new THREE.Vector3()); // in viewmodel camera space (camera at origin)
    player.camera.updateMatrixWorld();
    // the two cameras have different FOVs; this is close enough for effects
    return local.applyMatrix4(player.camera.matrixWorld);
  }

  private animate(dt: number, input: Input, player: Player) {
    const def = this.def;
    // sway lags behind the mouse
    this.sway.x = THREE.MathUtils.damp(this.sway.x, THREE.MathUtils.clamp(-input.mouseDX * 0.0006, -0.04, 0.04), 8, dt);
    this.sway.y = THREE.MathUtils.damp(this.sway.y, THREE.MathUtils.clamp(input.mouseDY * 0.0006, -0.04, 0.04), 8, dt);
    this.kick = THREE.MathUtils.damp(this.kick, 0, 16, dt);
    this.kickRot = THREE.MathUtils.damp(this.kickRot, 0, 11, dt);

    const hip = new THREE.Vector3(...def.hip), adsPos = new THREE.Vector3(def.ads[0], def.ads[1] - this.slot.sightY, def.ads[2]);
    const pos = hip.lerp(adsPos, this.ads);
    const bobK = (1 - this.ads * 0.9) * Math.min(1, player.velocity.length() / 4);
    pos.x += Math.cos(player.bobPhase) * 0.012 * bobK + this.sway.x;
    pos.y += Math.abs(Math.sin(player.bobPhase)) * 0.014 * bobK + this.sway.y;

    const rot = new THREE.Euler(0, 0, 0);
    if (player.sprinting) { pos.y -= 0.05; pos.x -= 0.02; rot.x -= 0.25; rot.y += 0.5; }
    // lower/raise on switch
    const sw = this.pending ? 1 - this.switchT / 0.22 : this.switchT < 0 ? -this.switchT / 0.25 : 0;
    pos.y -= sw * 0.3; rot.x -= sw * 0.6;
    // the steady frame stops here: the arms' shoulders follow it, while recoil and reload move only the weapon
    const follow = (o: THREE.Object3D, p: THREE.Vector3, r: THREE.Euler) => {
      o.position.lerp(p, 1 - Math.exp(-30 * dt));
      o.rotation.x = THREE.MathUtils.damp(o.rotation.x, r.x, 20, dt);
      o.rotation.y = THREE.MathUtils.damp(o.rotation.y, r.y, 12, dt);
      o.rotation.z = THREE.MathUtils.damp(o.rotation.z, r.z, 12, dt);
    };
    follow(this.steady, pos, rot);

    pos.z += this.kick * (def.pellets > 1 ? 0.09 : 0.05);
    rot.x += this.kickRot * (def.pellets > 1 ? 0.22 : 0.1);
    if (this.reloading) {
      const k = def.shellReload ? 0.5 : Math.sin(Math.min(1, 1 - this.reloadT / this.reloadTimeOf(def)) * Math.PI);
      pos.y -= 0.08 * k; rot.x += 0.35 * k; rot.z += 0.4 * k;
    }
    follow(this.slot.group, pos, rot);

    // zoom
    const fov = THREE.MathUtils.lerp(75, def.id === 'rifle' ? 50 : 58, this.ads);
    if (Math.abs(player.camera.fov - fov) > 0.01) { player.camera.fov = fov; player.camera.updateProjectionMatrix(); }
    const vfov = THREE.MathUtils.lerp(55, 42, this.ads);
    if (Math.abs(this.camera.fov - vfov) > 0.01) { this.camera.fov = vfov; this.camera.updateProjectionMatrix(); }

    if (this.flashT > 0) {
      this.flashT -= dt;
      if (this.flashT <= 0) { this.slot.flash.visible = false; this.flashLight.intensity = 0; }
    }
  }

  resize(aspect: number) {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }
}

/** Orient a weapon model so the barrel points down -Z, scale it to its length and find the muzzle. */
export function buildViewmodel(src: THREE.Object3D, def: WeaponDef) {
  const model = src.clone(true);
  const inner = new THREE.Group();
  inner.add(model);
  model.updateMatrixWorld(true);
  let box = new THREE.Box3().setFromObject(model);
  let size = box.getSize(new THREE.Vector3());
  // longest horizontal axis becomes the barrel axis
  if (size.x > size.z) inner.rotation.y = Math.PI / 2;
  if (def.flip) inner.rotation.y += Math.PI;
  inner.updateMatrixWorld(true);
  box = new THREE.Box3().setFromObject(inner);
  size = box.getSize(new THREE.Vector3());
  const s = def.length / size.z;
  inner.scale.setScalar(s);
  inner.updateMatrixWorld(true);
  box = new THREE.Box3().setFromObject(inner);
  const c = box.getCenter(new THREE.Vector3());
  inner.position.sub(c);
  inner.updateMatrixWorld(true);
  box = new THREE.Box3().setFromObject(inner);
  size = box.getSize(new THREE.Vector3());

  inner.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.frustumCulled = false;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mat of mats) (mat as THREE.MeshStandardMaterial).envMapIntensity = 0.6;
    }
  });
  const group = new THREE.Group();
  group.add(inner);
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, box.max.y - size.y * 0.22, box.min.z - 0.03);
  group.add(muzzle);
  group.position.set(...def.hip);
  return { group, muzzle, sightY: box.max.y * 0.94, box: box.clone() };
}

const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
