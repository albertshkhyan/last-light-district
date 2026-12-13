/**
 * Motion booth (dev only, /motion-booth.html): one zombie and one clip, in place, under a cinematic light, for judging
 * animation quality up close (and comparing clip sources side by side).
 *
 *   ?model=09_soldier          zombie model in public/assets/models/zombies/ (several: model=09_soldier,02_police)
 *   ?clip=Walk                 clip name in the model (or in ?anim=)
 *   ?anim=path/to/clips.glb    optional GLB with extra clips on the same skeleton (under public/assets/ or /qa/...)
 *   ?view=34|side|front|back   camera; ?speed=1 playback rate
 *   ?inplace=0                 keep the clip's own travel (attacks, lunges); default: on a treadmill
 * Root motion is removed (the hips stay over the origin horizontally) so a walk plays on a treadmill.
 * window.__booth.seek(t) pauses playback at clip time t (s) and renders, for exact contact sheets.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

const q = new URLSearchParams(location.search);
const MODELS = (q.get('model') ?? '09_soldier').split(',');
const CLIP = q.get('clip') ?? 'Walk';
const ANIM = q.get('anim');
const VIEW = q.get('view') ?? '34';
const SPEED = Number(q.get('speed') ?? 1);
const INPLACE = q.get('inplace') !== '0';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x07080b);
scene.fog = new THREE.FogExp2(0x07080b, 0.06);
scene.add(new THREE.HemisphereLight(0x8fa6c8, 0x2a2018, 1.4));
const key = new THREE.SpotLight(0xffd2a0, 140, 24, 0.75, 0.5, 1.4); // warm street light from front-left above
key.position.set(-2.5, 4.5, 3); key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0004;
scene.add(key, key.target);
const rim = new THREE.DirectionalLight(0x7fb2ff, 2.2); // cold back rim
rim.position.set(2, 3, -4); rim.intensity = 3.5; scene.add(rim);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshStandardMaterial({ color: 0x24262b, roughness: 0.92 }));
ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
const grid = new THREE.GridHelper(40, 80, 0x3a3e46, 0x2c2f35); (grid.material as THREE.Material).opacity = 0.35; (grid.material as THREE.Material).transparent = true;
grid.position.y = 0.001; scene.add(grid);

const camera = new THREE.PerspectiveCamera(35, innerWidth / innerHeight, 0.05, 100);
const views: Record<string, [number, number, number]> = { '34': [2.6, 1.35, 3.6], side: [4.4, 1.2, 0], front: [0, 1.3, 4.4], back: [0, 1.4, -4.4] };
const spread = 1.3;
const cx = ((MODELS.length - 1) * spread) / 2;
camera.position.set(...views[VIEW] ?? views['34']).add(new THREE.Vector3(cx, 0, MODELS.length > 1 ? MODELS.length * 0.35 : 0));
camera.lookAt(cx, 0.95, 0);

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const load = (p: string) => loader.loadAsync(p.startsWith('/') || p.startsWith('..') ? p : `/assets/${p}`);
const mixers: THREE.AnimationMixer[] = [];
const hipsList: { hips: THREE.Object3D; root: THREE.Object3D; x: number }[] = [];
const _h = new THREE.Vector3();
const cap = document.getElementById('cap')!;

async function main() {
  const extra = ANIM ? await load(ANIM) : null;
  for (let i = 0; i < MODELS.length; i++) {
    const g = await load(`models/zombies/${MODELS[i]}.glb`);
    const root = SkeletonUtils.clone(g.scene);
    root.position.x = i * spread;
    root.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.frustumCulled = false; } });
    scene.add(root);
    const clip = (extra?.animations ?? []).concat(g.animations).find((c) => c.name === CLIP);
    if (!clip) { cap.innerHTML = `no clip <b>${CLIP}</b>; have ${g.animations.map((c) => c.name).join(', ')}`; continue; }
    const mixer = new THREE.AnimationMixer(root);
    const a = mixer.clipAction(clip); a.timeScale = SPEED; a.time = INPLACE ? (i * 0.37) % clip.duration : 0; a.play();
    mixers.push(mixer);
    const hips = root.getObjectByName('pelvis') ?? root.getObjectByName('Hips');
    if (hips) hipsList.push({ hips, root, x: i * spread });
  }
  cap.innerHTML = `<b>${CLIP}</b> · ${MODELS.join(', ')}${ANIM ? ` · ${ANIM.split('/').pop()}` : ''}`;
  let paused = false;
  const treadmill = () => {
    if (!INPLACE) return;
    // treadmill: move the whole model so the hips stay over its spot (world space; the rig's local axes differ)
    for (const h of hipsList) {
      h.root.updateMatrixWorld(true);
      h.hips.getWorldPosition(_h);
      h.root.position.x += h.x - _h.x;
      h.root.position.z += 0 - _h.z;
    }
  };
  const seek = (t: number) => {
    paused = true;
    for (const m of mixers) { m.setTime(t / SPEED); }
    treadmill();
    renderer.render(scene, camera);
  };
  // world positions of bones of the first model (QA probes)
  const pos = (names: string[]) => Object.fromEntries(names.map((n) => {
    const o = hipsList[0]?.root.getObjectByName(n);
    return [n, o ? o.getWorldPosition(new THREE.Vector3()).toArray().map((x) => +x.toFixed(3)) : null];
  }));
  (window as unknown as { __booth: unknown }).__booth = { ready: true, seek, pos };
  const clock = new THREE.Clock();
  renderer.setAnimationLoop(() => {
    const dt = Math.min(clock.getDelta(), 1 / 20);
    if (paused) return;
    for (const m of mixers) m.update(dt);
    treadmill();
    renderer.render(scene, camera);
  });
}
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); });
main().catch((e) => { cap.textContent = String(e); console.error(e); });
