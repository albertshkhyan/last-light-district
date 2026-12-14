// Where a body's stretched edges are: for one UAL1 clip, the edges stretched past THRESH x their bind length, per frame
// (16 frames over the clip), grouped by the bone with the largest weight on the edge's two vertices. v1 vs v2 of a body.
// Same retarget and skinning as three_probe.mjs (three.js's own linear blend skinning). Read-only.
// usage (repo root): node --experimental-strip-types qa/m3-survivor-refit/scripts/stretch_regions.mjs <body file> <clip> [thresh=3]
const REPO = '/Users/albert/last-light-district';
const THREE = await import(REPO + '/node_modules/three/build/three.module.js');
const SkeletonUtils = await import(REPO + '/node_modules/three/examples/jsm/utils/SkeletonUtils.js');
const { loadGLB } = await import(REPO + '/scripts/anim/gltf-node.mjs');
const { retargetClips } = await import(REPO + '/src/game/Rig.ts');
const F = ['thumb', 'index', 'middle', 'ring', 'pinky'];
const BONES = ['root', 'pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head', ...['l', 'r'].flatMap((s) => [`clavicle_${s}`, `upperarm_${s}`, `lowerarm_${s}`, `hand_${s}`, `thigh_${s}`, `calf_${s}`, `foot_${s}`, `ball_${s}`, ...F.flatMap((f) => [1, 2, 3].map((j) => `${f}_0${j}_${s}`))])];
const MAP1 = Object.fromEntries(BONES.map((b) => [b, b]));
const TWIST = Object.fromEntries(['l', 'r'].flatMap((s) => { const ref = [`index_01_${s}`, `pinky_01_${s}`]; return [[`lowerarm_${s}`, [...ref, 0.5]], [`hand_${s}`, ref], ...F.flatMap((f) => [1, 2, 3].map((j) => [`${f}_0${j}_${s}`, ref]))]; }));
const [body, clipName, th = '3'] = process.argv.slice(2);
const THRESH = +th, FRAMES = 16;
const ual1 = await loadGLB(REPO + '/public/assets/models/player/ual1.glb');
const clip = ual1.animations.find((a) => a.name.replace(/\.\d+$/, '') === clipName);
const ref = ual1.animations.find((a) => a.name.replace(/\.\d+$/, '') === 'A_TPose');
if (!clip) throw new Error(`no clip ${clipName}`);
const out = {};
for (const file of [body, `${body}_v2`]) {
  const g = await loadGLB(`${REPO}/public/assets/models/survivors/${file}.glb`); g.scene.updateMatrixWorld(true);
  const [c] = retargetClips({ source: ual1.scene, sourceRefClip: ref, clips: [clip], target: SkeletonUtils.clone(g.scene), map: MAP1, hips: ['pelvis', 'pelvis'], arms: [['upperarm_l', 'upperarm_l'], ['upperarm_r', 'upperarm_r']], twist: TWIST, aim: { hand_l: ['middle_01_l'], hand_r: ['middle_01_r'] } });
  const tgt = SkeletonUtils.clone(g.scene); let sm; tgt.traverse((o) => { if (o.isSkinnedMesh) sm = o; });
  const idx = sm.geometry.index.array, n = sm.geometry.attributes.position.count;
  const names = sm.skeleton.bones.map((b) => b.name), si = sm.geometry.attributes.skinIndex, sw = sm.geometry.attributes.skinWeight;
  const top = new Array(n); for (let v = 0; v < n; v++) { let bw = -1, bi = 0; for (let k = 0; k < 4; k++) { const w = sw.getComponent(v, k); if (w > bw) { bw = w; bi = si.getComponent(v, k); } } top[v] = [names[bi], bw]; }
  const pos = () => { tgt.updateMatrixWorld(true); const a = new Float32Array(n * 3), v = new THREE.Vector3(); for (let i = 0; i < n; i++) { sm.getVertexPosition(i, v); a[i * 3] = v.x; a[i * 3 + 1] = v.y; a[i * 3 + 2] = v.z; } return a; };
  const B0 = pos();
  const edges = []; const seen = new Set();
  for (let i = 0; i < idx.length; i += 3) for (const [a, b] of [[idx[i], idx[i + 1]], [idx[i + 1], idx[i + 2]], [idx[i + 2], idx[i]]]) {
    const k = Math.min(a, b) * 1e6 + Math.max(a, b); if (seen.has(k)) continue; seen.add(k);
    const l0 = Math.hypot(B0[a * 3] - B0[b * 3], B0[a * 3 + 1] - B0[b * 3 + 1], B0[a * 3 + 2] - B0[b * 3 + 2]); if (l0 > 1e-4) edges.push([a, b, l0]);
  }
  const mixer = new THREE.AnimationMixer(tgt); const act = mixer.clipAction(c).play();
  const region = {}; let total = 0; const shortE = { under3mm: 0, all: 0 };
  for (let f = 0; f < FRAMES; f++) {
    act.time = c.duration * (f + 0.5) / FRAMES; mixer.update(0);
    const B = pos();
    for (const [a, b, l0] of edges) {
      const l = Math.hypot(B[a * 3] - B[b * 3], B[a * 3 + 1] - B[b * 3 + 1], B[a * 3 + 2] - B[b * 3 + 2]);
      if (l / l0 <= THRESH) continue;
      const bone = top[a][1] >= top[b][1] ? top[a][0] : top[b][0];
      region[bone] = (region[bone] ?? 0) + 1 / FRAMES; total += 1 / FRAMES;
      shortE.all++; if (l0 < 0.003) shortE.under3mm++;
    }
  }
  out[file] = { total: +total.toFixed(1), shareUnder3mm: +(shortE.under3mm / Math.max(1, shortE.all)).toFixed(2), region: Object.fromEntries(Object.entries(region).sort((x, y) => y[1] - x[1]).slice(0, 8).map(([k, v]) => [k, +v.toFixed(1)])) };
}
console.log(JSON.stringify({ clip: clipName, thresh: THRESH, ...out }));
