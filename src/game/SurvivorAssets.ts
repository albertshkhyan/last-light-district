import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { SURVIVOR_UAL2 } from './anim/sets';
import { hipHeight, retargetUal2, UAL2_FILE } from './anim/Ual2';
import { UAL1_STRIDE_CAL, ual1Speed } from './anim/ual1Calibration';
import type { Assets } from './Assets';
import { measureGait, measureLift, type Gait } from './Gait';
import { retargetClips } from './Rig';
import type { SurvivorDef } from './survivors';

/** Clip sources: UAL1 (locomotion, death, idle) and the small UAL2 extract (select-screen poses). */
const SOURCES = ['models/player/ual1.glb', 'models/player/ual2_select.glb'];

export interface SurvivorTemplate {
  def: SurvivorDef;
  /** Bind-pose scene of the model; clone it with instance(). */
  scene: THREE.Object3D;
  clips: Map<string, THREE.AnimationClip>;
  /** Measured locomotion loops (walk, jog, sprint), by clip name: speed, stride and phase on this skeleton. */
  gait: Map<string, Gait>;
  /** Hips lift (m) per clip name that puts its lowest foot on the ground (see Gait.sampleGait). */
  lift: Map<string, number>;
  /** Hips height in the bind pose (m, before the survivor's scale): the scale of its UAL2 loop speeds. */
  hips: number;
  /** Approximate GPU bytes of its textures (for the QA report). */
  textureBytes: number;
}

/** Use the lite LOD: touch devices and ?quality=low. */
export function preferLite() {
  const q = new URLSearchParams(location.search).get('quality');
  if (q === 'high') return false;
  return q === 'low' || matchMedia('(pointer: coarse)').matches;
}

/**
 * Loads survivors on demand and retargets the shared UAL clips onto each skeleton once. The game and the select
 * screen share these templates, so a survivor picked on the select screen is ready when the run starts.
 */
export class SurvivorAssets {
  private templates = new Map<string, Promise<SurvivorTemplate>>();
  constructor(private assets: Assets, readonly lite = preferLite()) {}

  /** Starts loading (if not already) and resolves when the model and its clips are ready. */
  load(def: SurvivorDef): Promise<SurvivorTemplate> {
    let p = this.templates.get(def.id);
    if (!p) {
      p = this.build(def);
      p.catch(() => this.templates.delete(def.id));
      this.templates.set(def.id, p);
    }
    return p;
  }

  isLoaded(def: SurvivorDef) { return this.templates.has(def.id); }

  /**
   * Free the GPU copies (geometry, textures) of every loaded survivor except one, e.g. when a run starts. The CPU data
   * stays cached, so showing one again just uploads it again.
   */
  releaseExcept(id: string) {
    for (const [key, p] of this.templates) {
      if (key === id) continue;
      void p.then((t) => t.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        m.geometry.dispose();
        const mat = m.material as THREE.MeshStandardMaterial;
        for (const tex of [mat.map, mat.normalMap, mat.roughnessMap, mat.metalnessMap]) tex?.dispose();
        mat.dispose();
      })).catch(() => {});
    }
  }

  private async build(def: SurvivorDef): Promise<SurvivorTemplate> {
    const [gltf, ...sources] = await Promise.all([
      this.assets.gltf(this.lite ? def.modelLite : def.model),
      ...SOURCES.map((s) => this.assets.gltf(s)),
    ]);
    const scene = gltf.scene;
    let textureBytes = 0;
    scene.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (!m.isMesh) return;
      m.castShadow = true;
      m.frustumCulled = false;
      const mat = m.material as THREE.MeshStandardMaterial;
      for (const t of [mat.map, mat.normalMap, mat.roughnessMap]) {
        const img = t?.image as { width?: number; height?: number } | undefined;
        if (img?.width && img.height) textureBytes += img.width * img.height * 4 * 1.33;
      }
      if (mat.map) mat.map.anisotropy = 4;
    });

    const want = new Set(Object.values(def.animations));
    // the loco/locomotion source has the T-pose reference; every source has its own A_TPose frame
    const clips = new Map<string, THREE.AnimationClip>();
    for (const src of sources) {
      const byName = new Map(src.animations.map((c) => [c.name.replace(/\.\d+$/, ''), c]));
      const ref = byName.get('A_TPose');
      const pick = [...want].filter((n) => byName.has(n) && !clips.has(n)).map((n) => byName.get(n)!);
      if (!ref || !pick.length) continue;
      // retarget onto a clone in its bind pose at the origin, so nothing the game does to instances affects it
      const target = SkeletonUtils.clone(scene);
      const baked = retargetClips({
        source: src.scene, sourceRefClip: ref, clips: pick, target,
        map: def.skeleton.retarget, hips: def.skeleton.hips, arms: def.skeleton.arms, twist: def.skeleton.twist, aim: def.skeleton.aim,
      });
      for (let i = 0; i < baked.length; i++) {
        baked[i].name = pick[i].name.replace(/\.\d+$/, '');
        clips.set(baked[i].name, baked[i]);
      }
    }
    // UAL2 side-steps and backpedal from the shared clip file (without it the legs turn toward the travel, as before)
    const ual2 = await this.assets.gltf(UAL2_FILE).catch(() => null);
    if (ual2) for (const [n, c] of retargetUal2(ual2, scene, SURVIVOR_UAL2, def.skeleton.twist, def.skeleton.aim)) clips.set(n, c);
    const missing = [...want].filter((n) => !clips.has(n));
    if (missing.length) console.warn(`survivor ${def.id}: clips not found`, missing);
    // measure the loops on this body: its legs set the stride, so the speeds differ per survivor
    const K = def.skeleton;
    const gait = new Map<string, Gait>(), lift = new Map<string, number>();
    const hips = hipHeight(scene, K.hips[0]);
    for (const key of ['walk', 'jog', 'sprint'] as const) {
      const clip = clips.get(def.animations[key]);
      const g = clip && measureGait(scene, clip, K.feet, K.hips[0], K.toes);
      if (!g) continue;
      // a loop measureGait misreads (the sprint): the mannequin's calibrated speed scaled to this body
      const cal = UAL1_STRIDE_CAL[clip.name];
      if (cal) { g.speed = ual1Speed(clip.name, hips); g.cycle = g.speed * clip.duration; g.phase = cal.phase; }
      gait.set(clip.name, g);
      lift.set(clip.name, g.lift);
    }
    for (const name of [def.animations.idle, def.animations.jumpLand, ...SURVIVOR_UAL2]) {
      const clip = clips.get(name);
      if (clip) lift.set(clip.name, measureLift(scene, clip, K.feet, K.hips[0], K.toes));
    }
    return { def, scene, clips, gait, lift, hips, textureBytes };
  }

  /** A posable copy of the survivor, scaled and turned so its -Z faces forward, inside a group at the feet. */
  instance(t: SurvivorTemplate): { root: THREE.Group; model: THREE.Object3D } {
    const model = SkeletonUtils.clone(t.scene);
    model.scale.setScalar(t.def.scale);
    model.rotation.y = t.def.yaw;
    const root = new THREE.Group();
    root.name = `survivor:${t.def.id}`;
    root.add(model);
    return { root, model };
  }
}
