import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const BASE = `${import.meta.env.BASE_URL}assets/`;

export const assetUrl = (path: string) => BASE + path;

/** Loads and caches every file the game uses. */
export class Assets {
  private manager = new THREE.LoadingManager();
  private gltfLoader = new GLTFLoader(this.manager);
  private texLoader = new THREE.TextureLoader(this.manager);
  private gltfs = new Map<string, Promise<GLTF>>();
  private textures = new Map<string, THREE.Texture>();

  onProgress: (loaded: number, total: number, url: string) => void = () => {};

  constructor() {
    // models are meshopt-compressed by scripts/optimize-models.mjs
    this.gltfLoader.setMeshoptDecoder(MeshoptDecoder);
    this.manager.onProgress = (url, loaded, total) => this.onProgress(loaded, total, url);
  }

  gltf(path: string): Promise<GLTF> {
    let p = this.gltfs.get(path);
    if (!p) {
      p = this.gltfLoader.loadAsync(assetUrl(path));
      this.gltfs.set(path, p);
    }
    return p;
  }

  texture(path: string, opts: { srgb?: boolean; repeat?: boolean } = {}): THREE.Texture {
    const key = path + (opts.srgb ? ':s' : '');
    let t = this.textures.get(key);
    if (!t) {
      t = this.texLoader.load(assetUrl(path));
      if (opts.srgb) t.colorSpace = THREE.SRGBColorSpace;
      if (opts.repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 8;
      this.textures.set(key, t);
    }
    return t;
  }

  hdr(path: string): Promise<THREE.DataTexture> {
    return new HDRLoader(this.manager).loadAsync(assetUrl(path));
  }
}

/** Scale, centre and ground a static model so it fits the given size. Returns a wrapper group. */
export function normalizeModel(
  src: THREE.Object3D,
  fit: { height?: number; length?: number; maxDim?: number },
  opts: { castShadow?: boolean; receiveShadow?: boolean } = {},
): THREE.Group {
  const model = src.clone(true);
  const wrapper = new THREE.Group();
  wrapper.add(model);
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  let s = 1;
  if (fit.height) s = fit.height / size.y;
  else if (fit.length) s = fit.length / Math.max(size.x, size.z);
  else if (fit.maxDim) s = fit.maxDim / Math.max(size.x, size.y, size.z);
  model.scale.multiplyScalar(s);
  const center = box.getCenter(new THREE.Vector3()).multiplyScalar(s);
  model.position.set(-center.x, -box.min.y * s, -center.z);
  model.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.castShadow = opts.castShadow ?? false;
      m.receiveShadow = opts.receiveShadow ?? true;
    }
  });
  return wrapper;
}
