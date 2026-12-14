import * as THREE from 'three';
import { Assets } from './Assets';

/** A fixed-size particle pool drawn as one THREE.Points. */
class ParticlePool {
  readonly points: THREE.Points;
  private pos: Float32Array;
  private col: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private maxLife: Float32Array;
  private base: Float32Array;
  private next = 0;

  constructor(private cap: number, mat: THREE.PointsMaterial, private gravity: number, private drag: number, private fade: boolean) {
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(cap * 3).fill(-9999);
    this.col = new Float32Array(cap * 3);
    this.base = new Float32Array(cap * 3);
    this.vel = new Float32Array(cap * 3);
    this.life = new Float32Array(cap);
    this.maxLife = new Float32Array(cap);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    mat.vertexColors = true;
    this.points = new THREE.Points(g, mat);
    this.points.frustumCulled = false;
  }

  emit(p: THREE.Vector3, v: THREE.Vector3, life: number, color: THREE.Color) {
    const i = this.next;
    this.next = (this.next + 1) % this.cap;
    this.pos.set([p.x, p.y, p.z], i * 3);
    this.vel.set([v.x, v.y, v.z], i * 3);
    this.base.set([color.r, color.g, color.b], i * 3);
    this.col.set([color.r, color.g, color.b], i * 3);
    this.life[i] = this.maxLife[i] = life;
  }

  update(dt: number) {
    const dragK = Math.exp(-this.drag * dt);
    for (let i = 0; i < this.cap; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      const o = i * 3;
      if (this.life[i] <= 0) { this.pos[o + 1] = -9999; continue; }
      this.vel[o] *= dragK; this.vel[o + 2] *= dragK;
      this.vel[o + 1] = this.vel[o + 1] * dragK - this.gravity * dt;
      this.pos[o] += this.vel[o] * dt;
      this.pos[o + 1] += this.vel[o + 1] * dt;
      this.pos[o + 2] += this.vel[o + 2] * dt;
      if (this.pos[o + 1] < 0.02 && this.gravity > 0) { this.pos[o + 1] = 0.02; this.vel[o] = this.vel[o + 1] = this.vel[o + 2] = 0; }
      if (this.fade) {
        const k = this.life[i] / this.maxLife[i];
        this.col[o] = this.base[o] * k; this.col[o + 1] = this.base[o + 1] * k; this.col[o + 2] = this.base[o + 2] * k;
      }
    }
    this.points.geometry.attributes.position.needsUpdate = true;
    this.points.geometry.attributes.color.needsUpdate = true;
  }
}

/** Ring buffer of flat decal quads. */
class DecalPool {
  private meshes: THREE.Mesh[] = [];
  private next = 0;
  constructor(parent: THREE.Object3D, count: number, mats: THREE.Material[], size: [number, number]) {
    const geo = new THREE.PlaneGeometry(1, 1);
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(geo, mats[i % mats.length]);
      m.visible = false;
      m.scale.set(size[0], size[0], 1);
      m.userData.size = size;
      m.renderOrder = 1;
      parent.add(m);
      this.meshes.push(m);
    }
  }
  place(point: THREE.Vector3, normal: THREE.Vector3, scale = 1) {
    const m = this.meshes[this.next];
    this.next = (this.next + 1) % this.meshes.length;
    m.visible = true;
    m.position.copy(point).addScaledVector(normal, 0.012 + Math.random() * 0.004);
    m.lookAt(m.position.clone().add(normal));
    m.rotateZ(Math.random() * Math.PI * 2);
    const [a, b] = m.userData.size as [number, number];
    const s = (a + Math.random() * (b - a)) * scale;
    m.scale.set(s, s, 1);
  }
  clear() { for (const m of this.meshes) m.visible = false; }
}

interface Tracer { line: THREE.Line; life: number }
interface Blast { sprite: THREE.Sprite; tex: THREE.Texture; t: number; size: number }

const BLAST_FRAMES = 60, BLAST_COLS = 8, BLAST_TIME = 1.1;

export class Effects {
  readonly root = new THREE.Group();
  private blood: ParticlePool;
  private sparks: ParticlePool;
  private smoke: ParticlePool;
  private bloodDecals: DecalPool;
  private holes: DecalPool;
  private tracers: Tracer[] = [];
  private tracerIdx = 0;
  readonly flash: THREE.PointLight;
  private flashT = 0;
  private blasts: Blast[] = [];
  private blastIdx = 0;
  private blastLight: THREE.PointLight;
  private blastLightT = 0;
  private scorches: DecalPool;
  /** Broken earth where a zombie clawed its way up. */
  private earth: DecalPool;

  constructor(assets: Assets) {
    const circle = assets.texture('vfx/glow.png', { srgb: true });
    this.blood = new ParticlePool(600, new THREE.PointsMaterial({ map: circle, size: 0.07, transparent: true, depthWrite: false, alphaTest: 0.05 }), 9.8, 1.5, false);
    this.sparks = new ParticlePool(300, new THREE.PointsMaterial({ map: assets.texture('vfx/spark.png', { srgb: true }), size: 0.08, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }), 9.8, 2, true);
    this.smoke = new ParticlePool(200, new THREE.PointsMaterial({ map: assets.texture('vfx/smoke.png', { srgb: true }), size: 0.5, transparent: true, depthWrite: false, opacity: 0.35, blending: THREE.AdditiveBlending }), -0.4, 3, true);
    this.root.add(this.blood.points, this.sparks.points, this.smoke.points);

    const splat = (tex: string) => new THREE.MeshStandardMaterial({
      map: assets.texture(tex, { srgb: true }), color: 0x4a0606, transparent: true, depthWrite: false, roughness: 0.3,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    });
    this.bloodDecals = new DecalPool(this.root, 70, [splat('vfx/splat0.png'), splat('vfx/splat1.png')], [0.6, 1.4]);
    this.holes = new DecalPool(this.root, 80, [new THREE.MeshBasicMaterial({
      map: circle, color: 0x000000, transparent: true, opacity: 0.85, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    })], [0.06, 0.09]);

    for (let i = 0; i < 24; i++) {
      const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]);
      const line = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0xffd28a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
      line.frustumCulled = false;
      this.root.add(line);
      this.tracers.push({ line, life: 0 });
    }

    // a single, always-present light for muzzle flashes (adding lights at runtime recompiles shaders)
    this.flash = new THREE.PointLight(0xffb060, 0, 12, 2);
    this.root.add(this.flash);

    // explosions: a few reusable flipbook sprites and one light
    const atlas = assets.texture('vfx/explosion_atlas.png', { srgb: true });
    for (let i = 0; i < 4; i++) {
      const tex = atlas.clone();
      tex.repeat.set(1 / BLAST_COLS, 1 / BLAST_COLS);
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      sprite.visible = false;
      sprite.renderOrder = 3;
      this.root.add(sprite);
      this.blasts.push({ sprite, tex, t: -1, size: 1 });
    }
    this.blastLight = new THREE.PointLight(0xff7a30, 0, 30, 1.6);
    this.root.add(this.blastLight);
    this.scorches = new DecalPool(this.root, 8, [new THREE.MeshBasicMaterial({
      map: assets.texture('vfx/splat0.png', { srgb: true }), color: 0x000000, transparent: true, opacity: 0.8, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    })], [2.6, 3.4]);
    const soil = (tex: string) => new THREE.MeshStandardMaterial({
      map: assets.texture(tex, { srgb: true }), color: 0x2a1d12, transparent: true, opacity: 0.9, depthWrite: false, roughness: 1,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    });
    this.earth = new DecalPool(this.root, 12, [soil('vfx/splat1.png'), soil('vfx/splat0.png')], [0.9, 1.3]);
  }

  /**
   * A zombie clawing up out of the ground at `at`, beat `stage`: 0 the ground cracks, 1 hands and head break out
   * (a burst of clods and dust), 2 the feet pull free.
   */
  emerge(at: THREE.Vector3, stage: number) {
    const S = [
      { patch: 0.6, clods: 8, up: [0.8, 1.8], out: 0.5, dust: 3 },
      { patch: 1, clods: 26, up: [2, 4], out: 1.4, dust: 9 },
      { patch: 0, clods: 10, up: [0.8, 2], out: 1.0, dust: 6 },
    ][stage];
    if (!S) return;
    if (S.patch) this.earth.place(new THREE.Vector3(at.x, 0, at.z), _up, S.patch);
    const c = new THREE.Color();
    for (let i = 0; i < S.clods; i++) {
      const a = Math.random() * Math.PI * 2, r = Math.random() * 0.35, out = S.out * (0.4 + Math.random() * 0.6);
      _v.set(Math.cos(a) * out, S.up[0] + Math.random() * (S.up[1] - S.up[0]), Math.sin(a) * out);
      const k = 0.7 + Math.random() * 0.6;
      this.blood.emit(_p.set(at.x + Math.cos(a) * r, 0.05 + Math.random() * 0.1, at.z + Math.sin(a) * r), _v, 1.2 + Math.random() * 0.9, c.setRGB(0.2 * k, 0.14 * k, 0.09 * k));
    }
    for (let i = 0; i < S.dust; i++) {
      const a = Math.random() * Math.PI * 2;
      _v.set(Math.cos(a) * (0.3 + Math.random() * 0.6), 0.3 + Math.random() * 0.6, Math.sin(a) * (0.3 + Math.random() * 0.6));
      this.smoke.emit(_p.set(at.x + Math.cos(a) * 0.3, 0.15 + Math.random() * 0.3, at.z + Math.sin(a) * 0.3), _v, 1.4 + Math.random() * 1.2, c.setRGB(0.2, 0.17, 0.13));
    }
  }

  /** Fireball, flash, sparks, smoke and a scorch mark. */
  explosion(at: THREE.Vector3) {
    for (let i = 0; i < 2; i++) {
      const b = this.blasts[this.blastIdx];
      this.blastIdx = (this.blastIdx + 1) % this.blasts.length;
      b.t = 0;
      b.size = i === 0 ? 5.5 : 3.8;
      b.sprite.position.copy(at).add(new THREE.Vector3((Math.random() - 0.5) * 0.6, 1.2 + i * 0.7, (Math.random() - 0.5) * 0.6));
      b.sprite.material.rotation = Math.random() * Math.PI * 2;
      b.sprite.visible = true;
      this.setBlastFrame(b, 0);
    }
    this.blastLight.position.copy(at).setY(at.y + 1.2);
    this.blastLight.intensity = 260;
    this.blastLightT = 0.7;
    const c = new THREE.Color(1, 0.6, 0.25);
    for (let i = 0; i < 70; i++) {
      const v = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.9 + 0.2, Math.random() - 0.5).normalize().multiplyScalar(5 + Math.random() * 11);
      this.sparks.emit(at.clone().setY(at.y + 0.5), v, 0.6 + Math.random() * 0.9, c);
    }
    const sc = new THREE.Color(0.32, 0.29, 0.26);
    for (let i = 0; i < 26; i++) {
      const v = new THREE.Vector3((Math.random() - 0.5) * 3, 1 + Math.random() * 2.5, (Math.random() - 0.5) * 3);
      this.smoke.emit(at.clone().add(new THREE.Vector3((Math.random() - 0.5) * 1.5, 0.4 + Math.random() * 1.5, (Math.random() - 0.5) * 1.5)), v, 2.2 + Math.random() * 1.5, sc);
    }
    this.scorches.place(new THREE.Vector3(at.x, 0, at.z), _up);
  }

  private setBlastFrame(b: Blast, f: number) {
    const col = f % BLAST_COLS, row = Math.floor(f / BLAST_COLS);
    b.tex.offset.set(col / BLAST_COLS, 1 - (row + 1) / BLAST_COLS);
  }

  muzzleFlash(at: THREE.Vector3, strength = 1) {
    this.flash.position.copy(at);
    this.flash.intensity = 25 * strength;
    this.flashT = 0.05;
  }

  bloodHit(p: THREE.Vector3, dir: THREE.Vector3, amount = 1, headshot = false) {
    const c = new THREE.Color();
    const n = Math.round((headshot ? 34 : 16) * amount);
    for (let i = 0; i < n; i++) {
      const v = new THREE.Vector3(dir.x + (Math.random() - 0.5) * 1.6, Math.random() * 1.2 + 0.2, dir.z + (Math.random() - 0.5) * 1.6)
        .multiplyScalar(1.5 + Math.random() * (headshot ? 4 : 2.5));
      c.setRGB(0.25 + Math.random() * 0.2, 0.01, 0.01);
      this.blood.emit(p, v, 0.8 + Math.random() * 0.8, c);
    }
    if (Math.random() < 0.6 * amount) {
      const floor = new THREE.Vector3(p.x + dir.x * (0.5 + Math.random()), 0, p.z + dir.z * (0.5 + Math.random()));
      this.bloodDecals.place(floor, _up, headshot ? 1.3 : 1);
    }
  }

  bloodPool(p: THREE.Vector3) {
    this.bloodDecals.place(new THREE.Vector3(p.x, 0, p.z), _up, 1.8);
  }

  wallHit(p: THREE.Vector3, normal: THREE.Vector3) {
    const c = new THREE.Color(1, 0.75, 0.4);
    for (let i = 0; i < 7; i++) {
      const v = normal.clone().multiplyScalar(2 + Math.random() * 3).add(new THREE.Vector3((Math.random() - 0.5) * 3, Math.random() * 2, (Math.random() - 0.5) * 3));
      this.sparks.emit(p, v, 0.25 + Math.random() * 0.25, c);
    }
    const sc = new THREE.Color(0.25, 0.23, 0.2);
    this.smoke.emit(p.clone().addScaledVector(normal, 0.05), normal.clone().multiplyScalar(0.6), 0.9, sc);
    this.holes.place(p, normal);
  }

  muzzleSmoke(p: THREE.Vector3) {
    this.smoke.emit(p, new THREE.Vector3((Math.random() - 0.5) * 0.3, 0.4, (Math.random() - 0.5) * 0.3), 0.6, new THREE.Color(0.18, 0.17, 0.16));
  }

  tracer(from: THREE.Vector3, to: THREE.Vector3) {
    const t = this.tracers[this.tracerIdx];
    this.tracerIdx = (this.tracerIdx + 1) % this.tracers.length;
    const pos = t.line.geometry.attributes.position as THREE.BufferAttribute;
    // start a little down the barrel line so it reads as a streak, not a laser
    const start = from.clone().lerp(to, Math.min(0.15, 2 / Math.max(from.distanceTo(to), 0.01)));
    pos.setXYZ(0, start.x, start.y, start.z);
    pos.setXYZ(1, to.x, to.y, to.z);
    pos.needsUpdate = true;
    t.life = 0.06;
    (t.line.material as THREE.LineBasicMaterial).opacity = 0.9;
  }

  reset() {
    this.bloodDecals.clear();
    this.holes.clear();
    this.scorches.clear();
    this.earth.clear();
  }

  update(dt: number) {
    this.blood.update(dt);
    this.sparks.update(dt);
    this.smoke.update(dt);
    if (this.flashT > 0) {
      this.flashT -= dt;
      if (this.flashT <= 0) this.flash.intensity = 0;
    }
    for (const b of this.blasts) {
      if (b.t < 0) continue;
      b.t += dt;
      const k = b.t / BLAST_TIME;
      if (k >= 1) { b.t = -1; b.sprite.visible = false; continue; }
      this.setBlastFrame(b, Math.min(BLAST_FRAMES - 1, Math.floor(k * BLAST_FRAMES)));
      const s = b.size * (0.6 + 0.4 * Math.min(1, k * 4));
      b.sprite.scale.set(s, s, 1);
      b.sprite.position.y += dt * 0.6;
    }
    if (this.blastLightT > 0) {
      this.blastLightT -= dt;
      this.blastLight.intensity = Math.max(0, this.blastLightT / 0.7) ** 2 * 260;
    }
    for (const t of this.tracers) {
      if (t.life <= 0) continue;
      t.life -= dt;
      (t.line.material as THREE.LineBasicMaterial).opacity = Math.max(0, t.life / 0.06) * 0.9;
    }
  }
}

const _up = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3();
const _p = new THREE.Vector3();
