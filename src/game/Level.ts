import * as THREE from 'three';
import { Assets, normalizeModel } from './Assets';

/** Half-size of the area the player can walk in. Street ends beyond this hold zombie spawns. */
export const ARENA = 38;
const WORLD = 56;
const ROAD = 5; // road half-width
const BLOCK = 12; // building blocks start here (|x| or |z|)
const LOT = 32; // the open parking lot (+x,+z quadrant) spans BLOCK..LOT

const rand = (a: number, b: number) => a + Math.random() * (b - a);

/** A red barrel that blows up when shot. */
export interface Explosive {
  obj: THREE.Object3D;
  box: THREE.Box3;
  /** Centre of the barrel. */
  pos: THREE.Vector3;
  hp: number;
  alive: boolean;
}

interface StreetLight {
  light: THREE.SpotLight;
  bulb: THREE.SpriteMaterial;
  base: number;
  flicker: boolean;
  t: number;
}

export class Level {
  readonly root = new THREE.Group();
  readonly colliders: THREE.Box3[] = [];
  readonly explosives: Explosive[] = [];
  readonly nav: NavGrid;
  readonly edgeSpawns: THREE.Vector3[] = [];
  /** Broken ground (the rubble piles): where zombies claw up out of the earth. */
  readonly emergeSpots: THREE.Vector3[] = [];
  readonly playerSpawn = new THREE.Vector3(0, 0, 4);
  private lights: StreetLight[] = [];
  private fire?: { light: THREE.PointLight; sprite: THREE.Sprite; embers: THREE.Points; t: number };

  constructor(private assets: Assets) {
    this.nav = new NavGrid(WORLD, 1);
  }

  async build(scene: THREE.Scene) {
    scene.add(this.root);
    this.buildGround();
    this.buildBlocks();
    await Promise.all([this.buildStreetLights(), this.buildProps()]);
    this.nav.bake(this.colliders, 0.35);
  }

  // ---------------------------------------------------------------- ground
  private buildGround() {
    const a = this.assets;
    const asphalt = new THREE.MeshStandardMaterial({
      map: a.texture('textures/asphalt_02/diff.jpg', { srgb: true, repeat: true }),
      normalMap: a.texture('textures/asphalt_02/nor_gl.jpg', { repeat: true }),
      roughnessMap: a.texture('textures/asphalt_02/rough.jpg', { repeat: true }),
      color: 0x8a8a8a,
    });
    const size = WORLD * 2 + 20;
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(size, size), asphalt);
    scaleUV(ground.geometry, size / 4, size / 4);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.root.add(ground);

    // sidewalks: concrete strips along the building faces
    const concrete = new THREE.MeshStandardMaterial({
      map: a.texture('textures/cracked_concrete/diff.jpg', { srgb: true, repeat: true }),
      normalMap: a.texture('textures/cracked_concrete/nor_gl.jpg', { repeat: true }),
      roughness: 0.95, color: 0x9a9690,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    });
    const strip = (x: number, z: number, w: number, d: number) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), concrete);
      scaleUV(m.geometry, w / 3, d / 3);
      m.rotation.x = -Math.PI / 2;
      m.position.set(x, 0.005, z);
      m.receiveShadow = true;
      this.root.add(m);
    };
    const len = WORLD - BLOCK;
    const mid = BLOCK + len / 2;
    const sw = BLOCK - ROAD - 1; // sidewalk width
    const swc = ROAD + 1 + sw / 2;
    for (const s of [-1, 1]) {
      for (const t of [-1, 1]) {
        strip(s * mid, t * swc, len, sw); // along E-W road
        strip(t * swc, s * mid, sw, len); // along N-S road
      }
    }
    // corner squares
    for (const s of [-1, 1]) for (const t of [-1, 1]) strip(s * swc, t * swc, sw, sw);

    // lane markings
    const lineMat = new THREE.MeshBasicMaterial({ color: 0x6b5a2a, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const dash = new THREE.PlaneGeometry(0.18, 2.2);
    const dashes = new THREE.InstancedMesh(dash, lineMat, 200);
    let i = 0;
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    for (let p = -WORLD; p <= WORLD; p += 4.5) {
      if (Math.abs(p) < ROAD + 1) continue;
      q.setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
      dashes.setMatrixAt(i++, m4.compose(new THREE.Vector3(0, 0.01, p), q, new THREE.Vector3(1, 1, 1)));
      q.setFromEuler(new THREE.Euler(-Math.PI / 2, 0, Math.PI / 2));
      dashes.setMatrixAt(i++, m4.compose(new THREE.Vector3(p, 0.01, 0), q, new THREE.Vector3(1, 1, 1)));
    }
    dashes.count = i;
    this.root.add(dashes);
  }

  // ---------------------------------------------------------------- buildings
  private buildBlocks() {
    const a = this.assets;
    const brick = (name: string, tint: number) => new THREE.MeshStandardMaterial({
      map: a.texture(`textures/${name}/diff.jpg`, { srgb: true, repeat: true }),
      normalMap: a.texture(`textures/${name}/nor_gl.jpg`, { repeat: true }),
      roughness: 0.9, color: tint,
    });
    const mats = [
      brick('dark_brick_wall', 0x9a8f88),
      brick('broken_brick_wall', 0x8c8580),
      brick('cracked_concrete', 0x7d7a78),
      brick('dark_brick_wall', 0x6f7a86),
    ];
    const shutterMat = new THREE.MeshStandardMaterial({
      map: a.texture('textures/rusty_corrugated_iron/diff.jpg', { srgb: true, repeat: true }),
      normalMap: a.texture('textures/rusty_corrugated_iron/nor_gl.jpg', { repeat: true }),
      roughness: 0.7, metalness: 0.4, color: 0x8a8580,
    });

    const windows: THREE.Matrix4[] = [];
    const litWindows: THREE.Matrix4[] = [];

    const building = (x0: number, x1: number, z0: number, z1: number, h: number) => {
      const w = x1 - x0, d = z1 - z0;
      const geo = new THREE.BoxGeometry(w, h, d);
      worldBoxUV(geo, w, h, d, 3);
      const mesh = new THREE.Mesh(geo, mats[(Math.random() * mats.length) | 0]);
      mesh.position.set((x0 + x1) / 2, h / 2, (z0 + z1) / 2);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.root.add(mesh);
      this.colliders.push(new THREE.Box3(new THREE.Vector3(x0, 0, z0), new THREE.Vector3(x1, h, z1)));

      // windows on the four faces, from the 2nd floor up
      const faces: [THREE.Vector3, THREE.Vector3, number][] = [
        [new THREE.Vector3(x1, 0, (z0 + z1) / 2), new THREE.Vector3(1, 0, 0), d],
        [new THREE.Vector3(x0, 0, (z0 + z1) / 2), new THREE.Vector3(-1, 0, 0), d],
        [new THREE.Vector3((x0 + x1) / 2, 0, z1), new THREE.Vector3(0, 0, 1), w],
        [new THREE.Vector3((x0 + x1) / 2, 0, z0), new THREE.Vector3(0, 0, -1), w],
      ];
      for (const [c, n, span] of faces) {
        // skip faces that are buried against another building or far outside
        const probe = c.clone().addScaledVector(n, 1.5);
        if (Math.abs(probe.x) > WORLD || Math.abs(probe.z) > WORLD) continue;
        if (this.colliders.some((b) => b.containsPoint(probe.setY(2)))) continue;
        const tangent = new THREE.Vector3(-n.z, 0, n.x);
        const bays = Math.floor(span / 3.2);
        const rot = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
        for (let fy = 4.6; fy < h - 1.5; fy += 3.4) {
          for (let b = 0; b < bays; b++) {
            const off = (b - (bays - 1) / 2) * 3.2;
            const pos = c.clone().addScaledVector(tangent, off).addScaledVector(n, 0.03).setY(fy);
            const mtx = new THREE.Matrix4().compose(pos, rot, new THREE.Vector3(1, 1, 1));
            (Math.random() < 0.06 ? litWindows : windows).push(mtx);
          }
        }
        // rolled-down shutters on the ground floor of street-facing walls
        if (span > 6) {
          const sh = new THREE.Mesh(new THREE.BoxGeometry(Math.min(span - 2, 9), 3, 0.12), shutterMat);
          worldBoxUV(sh.geometry, Math.min(span - 2, 9), 3, 0.12, 2.5);
          sh.position.copy(c).addScaledVector(n, 0.06).setY(1.5);
          sh.quaternion.copy(rot);
          sh.receiveShadow = true;
          this.root.add(sh);
        }
      }
    };

    // quadrant layouts; sign flips mirror them. The +x,+z quadrant is an open parking lot.
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const X = (a0: number, a1: number) => (sx > 0 ? [a0, a1] : [-a1, -a0]) as [number, number];
        const Z = (a0: number, a1: number) => (sz > 0 ? [a0, a1] : [-a1, -a0]) as [number, number];
        if (sx > 0 && sz > 0) {
          building(...X(LOT, WORLD), ...Z(BLOCK, WORLD), rand(14, 20));
          building(...X(BLOCK, LOT), ...Z(LOT, WORLD), rand(10, 16));
          continue;
        }
        const split = rand(22, 30);
        building(...X(BLOCK, split), ...Z(BLOCK, rand(24, 32)), rand(9, 18));
        building(...X(split, WORLD), ...Z(BLOCK, rand(20, 28)), rand(12, 22));
        building(...X(BLOCK, WORLD), ...Z(30, WORLD), rand(14, 24));
      }
    }
    // end walls closing the four street corridors far beyond the barricades
    for (const s of [-1, 1]) {
      building(...(s > 0 ? [WORLD - 2, WORLD + 4] : [-WORLD - 4, -WORLD + 2]) as [number, number], -BLOCK, BLOCK, 18);
      building(-BLOCK, BLOCK, ...(s > 0 ? [WORLD - 2, WORLD + 4] : [-WORLD - 4, -WORLD + 2]) as [number, number], 18);
    }

    const winGeo = new THREE.PlaneGeometry(1.5, 2);
    const dark = new THREE.InstancedMesh(winGeo, new THREE.MeshStandardMaterial({ color: 0x0b0e12, roughness: 0.15, metalness: 0.8 }), windows.length);
    windows.forEach((m, i) => dark.setMatrixAt(i, m));
    const lit = new THREE.InstancedMesh(winGeo, new THREE.MeshBasicMaterial({ color: 0xffc070 }), litWindows.length);
    litWindows.forEach((m, i) => {
      lit.setMatrixAt(i, m);
      lit.setColorAt(i, new THREE.Color().setHSL(rand(0.08, 0.12), 0.8, rand(0.3, 0.6)));
    });
    this.root.add(dark, lit);
  }

  // ---------------------------------------------------------------- lights
  private async buildStreetLights() {
    // street_lamp.glb: base at the origin, arm along +X, 7 m tall, head at about (3.0, 6.2, 0)
    const lamp = (await this.assets.gltf('models/props/street_lamp.glb')).scene;
    lamp.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
    const glowTex = this.assets.texture('vfx/glow.png', { srgb: true });
    const spots: [number, number, boolean][] = [
      [ROAD + 1.5, -18, false], [-(ROAD + 1.5), 16, true], [20, ROAD + 1.5, false], [-22, -(ROAD + 1.5), false],
      [-(ROAD + 1.5), -30, true], [30, -(ROAD + 1.5), false],
    ];
    for (const [x, z, flicker] of spots) {
      const g = new THREE.Group();
      g.position.set(x, 0, z);
      // the arm points toward the road centre
      const toRoad = new THREE.Vector3(Math.abs(x) < Math.abs(z) ? -Math.sign(x) : 0, 0, Math.abs(z) < Math.abs(x) ? -Math.sign(z) : 0);
      const model = lamp.clone();
      model.rotation.y = Math.atan2(-toRoad.z, toRoad.x); // +X onto toRoad
      g.add(model);
      const head = toRoad.clone().multiplyScalar(2.9).setY(6.15);
      // a warm glow under the lamp head; its colour doubles as the "bulb" that flickers
      const bulb = new THREE.SpriteMaterial({ map: glowTex, color: 0xffd9a0, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false });
      const glow = new THREE.Sprite(bulb);
      glow.scale.setScalar(1.3);
      glow.position.copy(head).setY(6.0);
      const light = new THREE.SpotLight(0xffc98a, 90, 26, 0.95, 0.55, 1.6);
      light.position.copy(head).setY(5.95);
      light.target.position.copy(toRoad).multiplyScalar(4.5);
      g.add(glow, light, light.target);
      this.root.add(g);
      this.colliders.push(new THREE.Box3().setFromCenterAndSize(new THREE.Vector3(x, 3.5, z), new THREE.Vector3(0.4, 7, 0.4)));
      this.lights.push({ light, bulb, base: 90, flicker, t: Math.random() * 10 });
    }
  }

  // ---------------------------------------------------------------- props
  private async buildProps() {
    const a = this.assets;
    const names = ['barrel', 'barrel_stove', 'concrete_barrier', 'crate', 'tyre', 'trashbag', 'dumpster', 'rubble', 'car_stack'] as const;
    const loaded = await Promise.all(names.map((n) => a.gltf(`models/props/${n}.glb`)));
    const src = Object.fromEntries(names.map((n, i) => [n, loaded[i].scene])) as unknown as Record<(typeof names)[number], THREE.Object3D>;

    const fits: Record<string, { height?: number; length?: number }> = {
      barrel: { height: 0.9 }, barrel_stove: { height: 0.86 }, concrete_barrier: { length: 1.6 }, crate: { length: 1.2 },
      tyre: { height: 0.6 }, trashbag: { height: 0.55 }, dumpster: { length: 2.0 }, rubble: { length: 2.4 },
      car_stack: { length: 5.2 },
    };
    const solid = new Set(['barrel', 'barrel_stove', 'concrete_barrier', 'crate', 'dumpster', 'car_stack']);
    const place = (name: keyof typeof src, x: number, z: number, rotY = Math.random() * Math.PI * 2, tilt = 0) => {
      const obj = normalizeModel(src[name], fits[name], { castShadow: true });
      obj.position.set(x, 0, z);
      obj.rotation.set(tilt, rotY, 0);
      this.root.add(obj);
      obj.updateMatrixWorld(true);
      if (solid.has(name)) {
        const box = new THREE.Box3().setFromObject(obj);
        box.expandByVector(new THREE.Vector3(0.02, 0, 0.02));
        this.colliders.push(box);
        if (name === 'barrel') {
          paintHazard(obj);
          this.explosives.push({ obj, box, pos: box.getCenter(new THREE.Vector3()), hp: 25, alive: true });
        }
      }
      return obj;
    };

    // barricades across the four street ends, each with a gap the dead squeeze through
    for (const s of [-1, 1]) {
      for (const axis of ['x', 'z'] as const) {
        const gap = rand(-6, 6);
        // one wrecked-car pile per barricade, on the wider side of the gap
        const carT = gap > 0 ? rand(-BLOCK + 3, gap - 4.6) : rand(gap + 4.6, BLOCK - 3);
        place('car_stack', ...(axis === 'x' ? [s * (ARENA + 0.6), carT] : [carT, s * (ARENA + 0.6)]) as [number, number],
          (axis === 'x' ? Math.PI / 2 : 0) + rand(-0.12, 0.12) + (Math.random() < 0.5 ? Math.PI : 0));
        for (let t = -BLOCK + 0.8; t <= BLOCK - 0.8; t += 1.62) {
          if (Math.abs(t - gap) < 1.9 || Math.abs(t - carT) < 3) continue;
          const [x, z] = axis === 'x' ? [s * ARENA, t] : [t, s * ARENA];
          const r = Math.random();
          const rot = axis === 'x' ? Math.PI / 2 : 0;
          if (r < 0.7) place('concrete_barrier', x, z, rot + rand(-0.08, 0.08));
          else if (r < 0.85) { place('dumpster', x, z, rot + Math.PI / 2); t += 0.6; }
          else place('crate', x, z, rot);
        }
        // spawn points beyond the barricade
        for (let k = 0; k < 3; k++) {
          const d = rand(44, 50), w = rand(-4, 4);
          this.edgeSpawns.push(axis === 'x' ? new THREE.Vector3(s * d, 0, w) : new THREE.Vector3(w, 0, s * d));
        }
      }
    }

    // the parking lot: cover, junk and a burning barrel
    place('barrel_stove', 22, 22, 0);
    place('car_stack', 27, 27.5, 0.6);
    this.makeFire(new THREE.Vector3(22, 0.95, 22));
    for (let i = 0; i < 7; i++) place('barrel', rand(14, 30), rand(14, 30));
    place('dumpster', 30.5, 18, Math.PI / 2);
    place('dumpster', 18, 30.5, 0);
    for (let i = 0; i < 6; i++) place('crate', rand(15, 29), rand(15, 29), rand(0, 3));
    for (let i = 0; i < 6; i++) place('tyre', rand(14, 30), rand(14, 30), rand(0, 6), Math.PI / 2);
    place('concrete_barrier', 13.5, 16, Math.PI / 2);
    place('concrete_barrier', 16, 13.5, 0);

    // street clutter
    const clutter: [keyof typeof src, number, number][] = [
      ['dumpster', -10.5, -16], ['dumpster', 10.6, 20], ['dumpster', -20, 10.6],
      ['concrete_barrier', -2.5, -12], ['concrete_barrier', 2.8, 14], ['concrete_barrier', 13, -2.2], ['concrete_barrier', -15, 2],
      ['crate', -9, 22], ['crate', 9.5, -26], ['barrel', -8.5, -24], ['barrel', 26, -9], ['barrel', -26, 9.4],
      ['rubble', -14, -9], ['rubble', 24, -10], ['rubble', -9.5, 30],
    ];
    place('car_stack', -31, -8.6, 0.08);
    place('car_stack', 8.8, 27, Math.PI / 2 - 0.1);
    for (const [n, x, z] of clutter) {
      const axisRot = Math.abs(x) > Math.abs(z) ? Math.PI / 2 : 0;
      place(n, x, z, n === 'concrete_barrier' ? axisRot + rand(-0.3, 0.3) : undefined);
      if (n === 'rubble') this.emergeSpots.push(new THREE.Vector3(x, 0, z));
    }
    for (let i = 0; i < 22; i++) {
      const along = rand(-ARENA, ARENA), side = (Math.random() < 0.5 ? -1 : 1) * rand(ROAD + 1.5, BLOCK - 0.4);
      const [x, z] = Math.random() < 0.5 ? [along, side] : [side, along];
      if (Math.abs(x) < BLOCK && Math.abs(z) < BLOCK) continue;
      place(Math.random() < 0.7 ? 'trashbag' : 'tyre', x, z, undefined, Math.random() < 0.3 ? Math.PI / 2 : 0);
    }
  }

  private makeFire(pos: THREE.Vector3) {
    const light = new THREE.PointLight(0xff7a2a, 12, 14, 1.6);
    light.position.copy(pos).setY(pos.y + 0.6);
    const glowTex = this.assets.texture('vfx/glow.png', { srgb: true });
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xff8a30, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    sprite.scale.set(1.2, 1.6, 1);
    sprite.position.copy(pos).setY(pos.y + 0.35);
    const n = 40;
    const geo = new THREE.BufferGeometry();
    const p = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { p[i * 3] = rand(-0.2, 0.2); p[i * 3 + 1] = Math.random() * 2.5; p[i * 3 + 2] = rand(-0.2, 0.2); }
    geo.setAttribute('position', new THREE.BufferAttribute(p, 3));
    const embers = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xffa040, size: 0.05, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
    embers.position.copy(pos);
    this.root.add(light, sprite, embers);
    this.fire = { light, sprite, embers, t: 0 };
  }

  update(dt: number) {
    for (const l of this.lights) {
      if (!l.flicker) continue;
      l.t -= dt;
      if (l.t < 0) {
        const off = Math.random() < 0.35;
        l.light.intensity = off ? 0 : l.base * rand(0.6, 1);
        l.bulb.color.setHex(off ? 0x222222 : 0xffd9a0);
        l.t = off ? rand(0.03, 0.2) : rand(0.05, 1.8);
      }
    }
    if (this.fire) {
      const f = this.fire;
      f.t += dt;
      f.light.intensity = 10 + Math.sin(f.t * 13) * 2 + Math.sin(f.t * 31) * 1.5 + Math.random() * 1.5;
      f.sprite.scale.set(1.1 + Math.sin(f.t * 9) * 0.1, 1.5 + Math.sin(f.t * 11) * 0.15, 1);
      const pos = f.embers.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        let y = pos.getY(i) + dt * (0.8 + (i % 5) * 0.2);
        if (y > 2.5) y = 0;
        pos.setY(i, y);
        pos.setX(i, pos.getX(i) + Math.sin(f.t * 3 + i) * dt * 0.1);
      }
      pos.needsUpdate = true;
    }
  }

  /**
   * A spot beside a rubble pile, at least `minDist` from `from` and walkable, for a zombie clawing up out of the broken
   * ground; null when every pile is too close.
   */
  emergePoint(from: THREE.Vector3, minDist: number): THREE.Vector3 | null {
    const spots = this.emergeSpots.filter((s) => s.distanceTo(from) > minDist + 2.5);
    for (let i = spots.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [spots[i], spots[j]] = [spots[j], spots[i]]; }
    for (const s of spots) {
      for (let k = 0; k < 10; k++) {
        const a = Math.random() * Math.PI * 2, r = rand(1.3, 2.2);
        const p = new THREE.Vector3(s.x + Math.cos(a) * r, 0, s.z + Math.sin(a) * r);
        if (Math.abs(p.x) > ARENA - 2 || Math.abs(p.z) > ARENA - 2 || p.distanceTo(from) < minDist) continue;
        if (!this.nav.walkable(p.x, p.z) || this.collide(p.clone(), 0.45)) continue;
        return p;
      }
    }
    return null;
  }

  /** Pick a free spot inside the arena at least `minDist` from `from` (for zombies rising from the ground). */
  randomOpenPoint(from: THREE.Vector3, minDist: number): THREE.Vector3 | null {
    for (let i = 0; i < 40; i++) {
      const p = new THREE.Vector3(rand(-ARENA + 2, ARENA - 2), 0, rand(-ARENA + 2, ARENA - 2));
      const inStreet = Math.abs(p.x) < BLOCK - 0.5 || Math.abs(p.z) < BLOCK - 0.5;
      const inLot = p.x > BLOCK + 0.5 && p.z > BLOCK + 0.5 && p.x < LOT - 0.5 && p.z < LOT - 0.5;
      if (!inStreet && !inLot) continue;
      if (p.distanceTo(from) < minDist) continue;
      if (!this.nav.walkable(p.x, p.z)) continue;
      return p;
    }
    return null;
  }

  /** Push a circle at `pos` (XZ) out of every collider it overlaps. Returns true if it hit something. */
  collide(pos: THREE.Vector3, radius: number, height = 1.8): boolean {
    let hit = false;
    for (const b of this.colliders) {
      if (pos.y > b.max.y - 0.05 || pos.y + height < b.min.y) continue;
      const cx = Math.max(b.min.x, Math.min(pos.x, b.max.x));
      const cz = Math.max(b.min.z, Math.min(pos.z, b.max.z));
      let dx = pos.x - cx, dz = pos.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= radius * radius) continue;
      hit = true;
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2);
        pos.x += (dx / d) * (radius - d);
        pos.z += (dz / d) * (radius - d);
      } else {
        // centre is inside the box: push out along the shallowest axis
        const pen = [pos.x - b.min.x, b.max.x - pos.x, pos.z - b.min.z, b.max.z - pos.z];
        const k = pen.indexOf(Math.min(...pen));
        if (k === 0) pos.x = b.min.x - radius; else if (k === 1) pos.x = b.max.x + radius;
        else if (k === 2) pos.z = b.min.z - radius; else pos.z = b.max.z + radius;
      }
    }
    return hit;
  }

  explosiveFor(box: THREE.Box3 | undefined) {
    return box ? this.explosives.find((e) => e.alive && e.box === box) : undefined;
  }

  /** Take a blown-up barrel out of the world, its collision and the zombies' nav grid. */
  removeExplosive(e: Explosive) {
    e.alive = false;
    e.obj.removeFromParent();
    const i = this.colliders.indexOf(e.box);
    if (i >= 0) this.colliders.splice(i, 1);
    this.nav.bake(this.colliders, 0.35);
    this.nav.invalidate();
  }

  /** Put every barrel back (new game). */
  resetExplosives() {
    let changed = false;
    for (const e of this.explosives) {
      e.hp = 25;
      if (e.alive) continue;
      e.alive = true;
      this.root.add(e.obj);
      this.colliders.push(e.box);
      changed = true;
    }
    if (changed) { this.nav.bake(this.colliders, 0.35); this.nav.invalidate(); }
  }

  /** Closest collider or ground hit along a ray. */
  raycast(ray: THREE.Ray, maxDist: number): { dist: number; point: THREE.Vector3; normal: THREE.Vector3; box?: THREE.Box3 } | null {
    let best = maxDist;
    let bestBox: THREE.Box3 | null = null;
    for (const b of this.colliders) {
      const p = ray.intersectBox(b, _hit);
      if (!p) continue;
      const d = p.distanceTo(ray.origin);
      if (d < best) { best = d; bestBox = b; }
    }
    let normal: THREE.Vector3;
    if (ray.direction.y < -1e-4) {
      const dg = -ray.origin.y / ray.direction.y;
      if (dg < best) { best = dg; bestBox = null; }
    }
    if (best >= maxDist) return null;
    const point = ray.at(best, new THREE.Vector3());
    if (bestBox) {
      const c = bestBox.getCenter(new THREE.Vector3());
      const h = bestBox.getSize(new THREE.Vector3()).multiplyScalar(0.5);
      const d = point.clone().sub(c);
      const ax = Math.abs(d.x / h.x), ay = Math.abs(d.y / h.y), az = Math.abs(d.z / h.z);
      normal = ax > ay && ax > az ? new THREE.Vector3(Math.sign(d.x), 0, 0)
        : ay > az ? new THREE.Vector3(0, Math.sign(d.y), 0) : new THREE.Vector3(0, 0, Math.sign(d.z));
    } else normal = new THREE.Vector3(0, 1, 0);
    return { dist: best, point, normal, box: bestBox ?? undefined };
  }

  /** True if the straight XZ segment between a and b is not blocked by a tall collider. */
  lineOfSight(a: THREE.Vector3, b: THREE.Vector3): boolean {
    _ray.origin.set(a.x, 1.2, a.z);
    _ray.direction.set(b.x - a.x, 0, b.z - a.z);
    const len = _ray.direction.length();
    if (len < 1e-4) return true;
    _ray.direction.divideScalar(len);
    for (const bx of this.colliders) {
      if (bx.max.y < 1.2) continue;
      const p = _ray.intersectBox(bx, _hit);
      if (p && p.distanceTo(_ray.origin) < len) return false;
    }
    return true;
  }
}

const _hit = new THREE.Vector3();
const _ray = new THREE.Ray();

/** Tint a barrel hazard red with a yellow band so it reads as explosive. */
function paintHazard(obj: THREE.Object3D) {
  obj.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const mat = (m.material as THREE.MeshStandardMaterial).clone();
    mat.color.set(0xd02a1a);
    mat.emissive = new THREE.Color(0x3a0500);
    mat.emissiveIntensity = 0.6;
    mat.onBeforeCompile = (sh) => {
      // a yellow warning band around the middle, in object space
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vHazY;\nuniform vec3 hazAxis;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHazY = dot(position, hazAxis);');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vHazY;\nuniform float hazLo;\nuniform float hazHi;')
        .replace('#include <map_fragment>', '#include <map_fragment>\nif (vHazY > hazLo && vHazY < hazHi) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.6, 1.25, 0.1) * max(max(diffuseColor.r, diffuseColor.g), 0.25), 0.85);');
      sh.uniforms.hazLo = { value: m.userData.hazLo };
      sh.uniforms.hazHi = { value: m.userData.hazHi };
      sh.uniforms.hazAxis = { value: m.userData.hazAxis };
    };
    // the band runs around the barrel's long axis, whichever axis that is in the mesh's own space
    m.geometry.computeBoundingBox();
    const bb = m.geometry.boundingBox!;
    const size = bb.getSize(new THREE.Vector3());
    const k = size.x > size.y && size.x > size.z ? 'x' : size.y > size.z ? 'y' : 'z';
    m.userData.hazAxis = new THREE.Vector3(k === 'x' ? 1 : 0, k === 'y' ? 1 : 0, k === 'z' ? 1 : 0);
    m.userData.hazLo = bb.min[k] + size[k] * 0.42;
    m.userData.hazHi = bb.min[k] + size[k] * 0.58;
    mat.customProgramCacheKey = () => 'hazard';
    m.material = mat;
  });
}

/** Grid flow field toward the player for zombie pathing. */
export class NavGrid {
  readonly n: number;
  private blocked: Uint8Array;
  private dist: Float32Array;
  private heap: Int32Array;
  private target = -1;

  constructor(readonly half: number, readonly cell: number) {
    this.n = Math.ceil((half * 2) / cell);
    this.blocked = new Uint8Array(this.n * this.n);
    this.dist = new Float32Array(this.n * this.n).fill(Infinity);
    this.heap = new Int32Array(this.n * this.n * 8);
  }

  idx(x: number, z: number) {
    const i = Math.floor((x + this.half) / this.cell), j = Math.floor((z + this.half) / this.cell);
    if (i < 0 || j < 0 || i >= this.n || j >= this.n) return -1;
    return j * this.n + i;
  }

  center(k: number, out: THREE.Vector3) {
    return out.set((k % this.n + 0.5) * this.cell - this.half, 0, (Math.floor(k / this.n) + 0.5) * this.cell - this.half);
  }

  walkable(x: number, z: number) {
    const k = this.idx(x, z);
    return k >= 0 && !this.blocked[k];
  }

  /** Force the next update() to recompute the field. */
  invalidate() { this.target = -1; }

  bake(colliders: THREE.Box3[], inflate: number) {
    this.blocked.fill(0);
    for (const b of colliders) {
      if (b.max.y < 0.3) continue;
      const i0 = Math.max(0, Math.floor((b.min.x - inflate + this.half) / this.cell));
      const i1 = Math.min(this.n - 1, Math.floor((b.max.x + inflate + this.half) / this.cell));
      const j0 = Math.max(0, Math.floor((b.min.z - inflate + this.half) / this.cell));
      const j1 = Math.min(this.n - 1, Math.floor((b.max.z + inflate + this.half) / this.cell));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) this.blocked[j * this.n + i] = 1;
    }
  }

  /** Dijkstra from the target cell; call a few times per second. */
  update(target: THREE.Vector3) {
    let t = this.idx(target.x, target.z);
    if (t < 0) return;
    if (this.blocked[t]) {
      // player hugging a wall: start from the nearest open neighbour
      const alt = this.neighbours(t).find((k) => !this.blocked[k]);
      if (alt === undefined) return;
      t = alt;
    }
    if (t === this.target) return;
    this.target = t;
    const { n, dist, blocked, heap } = this;
    dist.fill(Infinity);
    dist[t] = 0;
    // binary heap of (cell) keyed by dist
    let size = 0;
    const push = (k: number) => {
      let i = size++;
      heap[i] = k;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (dist[heap[p]] <= dist[heap[i]]) break;
        [heap[p], heap[i]] = [heap[i], heap[p]];
        i = p;
      }
    };
    const pop = () => {
      const top = heap[0];
      heap[0] = heap[--size];
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < size && dist[heap[l]] < dist[heap[m]]) m = l;
        if (r < size && dist[heap[r]] < dist[heap[m]]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
      return top;
    };
    push(t);
    while (size > 0) {
      const k = pop();
      const x = k % n, z = (k / n) | 0, d = dist[k];
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dz) continue;
          const nx = x + dx, nz = z + dz;
          if (nx < 0 || nz < 0 || nx >= n || nz >= n) continue;
          const nk = nz * n + nx;
          if (blocked[nk]) continue;
          if (dx && dz && (blocked[z * n + nx] || blocked[nz * n + x])) continue; // no corner cutting
          const nd = d + (dx && dz ? 1.4142 : 1);
          if (nd < dist[nk]) {
            dist[nk] = nd;
            if (size < heap.length) push(nk);
          }
        }
      }
    }
  }

  /** Direction (XZ, normalised) to walk from `pos` toward the target, or null if unreachable. */
  flow(pos: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 | null {
    const k = this.idx(pos.x, pos.z);
    if (k < 0) return null;
    let best = this.dist[k], bestK = -1;
    for (const nk of this.neighbours(k)) {
      if (this.dist[nk] < best) { best = this.dist[nk]; bestK = nk; }
    }
    if (bestK < 0) return null;
    this.center(bestK, out).sub(pos).setY(0);
    return out.lengthSq() > 1e-6 ? out.normalize() : null;
  }

  private neighbours(k: number) {
    const n = this.n, x = k % n, z = (k / n) | 0;
    const out: number[] = [];
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dz) continue;
      const nx = x + dx, nz = z + dz;
      if (nx >= 0 && nz >= 0 && nx < n && nz < n) out.push(nz * n + nx);
    }
    return out;
  }
}

function scaleUV(geo: THREE.BufferGeometry, su: number, sv: number) {
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
}

/** Give a BoxGeometry UVs in world units so textures tile at `tile` metres on every face. */
function worldBoxUV(geo: THREE.BufferGeometry, w: number, h: number, d: number, tile: number) {
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  // BoxGeometry face order: +x, -x, +y, -y, +z, -z (4 vertices each)
  const spans: [number, number][] = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) {
    for (let v = 0; v < 4; v++) {
      const i = f * 4 + v;
      uv.setXY(i, (uv.getX(i) * spans[f][0]) / tile, (uv.getY(i) * spans[f][1]) / tile);
    }
  }
}
