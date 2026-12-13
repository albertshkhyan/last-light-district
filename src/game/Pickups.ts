import * as THREE from 'three';
import { Assets, normalizeModel } from './Assets';

export type PickupKind = 'ammo' | 'medkit';

interface Pickup {
  kind: PickupKind;
  obj: THREE.Group;
  life: number;
  active: boolean;
  t: number;
}

/** Floating ammo boxes and medkits dropped by the dead. */
export class Pickups {
  readonly root = new THREE.Group();
  private items: Pickup[] = [];
  private templates = new Map<PickupKind, THREE.Object3D>();
  private glowTex!: THREE.Texture;

  constructor(private assets: Assets) {}

  async load() {
    const [ammo, med] = await Promise.all([this.assets.gltf('models/props/ammo_box.glb'), this.assets.gltf('models/props/medkit.glb')]);
    this.templates.set('ammo', normalizeModel(ammo.scene, { maxDim: 0.42 }));
    this.templates.set('medkit', normalizeModel(med.scene, { maxDim: 0.5 }));
    this.glowTex = this.assets.texture('vfx/glow.png', { srgb: true });
  }

  spawn(kind: PickupKind, at: THREE.Vector3) {
    let p = this.items.find((i) => !i.active && i.kind === kind);
    if (!p) {
      const obj = new THREE.Group();
      const model = this.templates.get(kind)!.clone(true);
      model.position.y = 0.25;
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this.glowTex, color: kind === 'ammo' ? 0xffc040 : 0x40ff70, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0.6,
      }));
      glow.scale.setScalar(1.1);
      glow.position.y = 0.35;
      obj.add(model, glow);
      p = { kind, obj, life: 0, active: false, t: 0 };
      this.items.push(p);
      this.root.add(obj);
    }
    p.active = true;
    p.life = 25;
    p.t = Math.random() * 6;
    p.obj.visible = true;
    p.obj.position.set(at.x, 0, at.z);
  }

  /** Returns the kinds collected this frame. */
  update(dt: number, player: THREE.Vector3): PickupKind[] {
    const got: PickupKind[] = [];
    for (const p of this.items) {
      if (!p.active) continue;
      p.life -= dt;
      p.t += dt;
      const model = p.obj.children[0];
      model.rotation.y += dt * 1.6;
      model.position.y = 0.25 + Math.sin(p.t * 3) * 0.06;
      p.obj.visible = p.life > 4 || Math.sin(p.life * 20) > 0; // blink before vanishing
      if (p.life <= 0) { p.active = false; p.obj.visible = false; continue; }
      const dx = player.x - p.obj.position.x, dz = player.z - p.obj.position.z;
      if (dx * dx + dz * dz < 1.3 * 1.3) {
        p.active = false;
        p.obj.visible = false;
        got.push(p.kind);
      }
    }
    return got;
  }

  clear() {
    for (const p of this.items) { p.active = false; p.obj.visible = false; }
  }
}
