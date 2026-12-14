// Compares the animation of two GLBs on the same skeleton: per-track max difference of the keyed values, and the
// world-space distance between their bones (feet, knees, pelvis) sampled over the clip. usage: node diff_glb_clips.mjs a.glb b.glb
const REPO = new URL('../../..', import.meta.url).pathname.replace(/\/$/, '');
const THREE = await import(REPO + '/node_modules/three/build/three.module.js');
const { loadGLB } = await import(REPO + '/scripts/anim/gltf-node.mjs');
const [fa, fb] = process.argv.slice(2);
const A = await loadGLB(fa), B = await loadGLB(fb);
const ca = A.animations[0], cb = B.animations[0];
const tracks = [];
for (const ta of ca.tracks) {
  const tb = cb.tracks.find((t) => t.name === ta.name); if (!tb) { tracks.push({ track: ta.name, missing: true }); continue; }
  let m = 0; for (let i = 0; i < Math.min(ta.values.length, tb.values.length); i++) m = Math.max(m, Math.abs(ta.values[i] - tb.values[i]));
  if (m > 1e-6) tracks.push({ track: ta.name, maxAbs: +m.toExponential(3) });
}
tracks.sort((x, y) => (y.maxAbs ?? 0) - (x.maxAbs ?? 0));
const bones = ['pelvis', 'thigh_l', 'calf_l', 'foot_l', 'ball_l', 'thigh_r', 'calf_r', 'foot_r', 'ball_r'];
const run = (g, c) => { const m = new THREE.AnimationMixer(g.scene); const a = m.clipAction(c); a.play(); return (t) => { a.time = t; m.update(0); g.scene.updateMatrixWorld(true); return Object.fromEntries(bones.map((n) => [n, g.scene.getObjectByName(n).getWorldPosition(new THREE.Vector3())])); }; };
const pa = run(A, ca), pb = run(B, cb);
const worst = Object.fromEntries(bones.map((n) => [n, 0]));
for (let i = 0; i <= 80; i++) { const t = (i / 80) * ca.duration * 0.9999; const x = pa(t), y = pb(t); for (const n of bones) worst[n] = Math.max(worst[n], x[n].distanceTo(y[n])); }
console.log(JSON.stringify({ a: fa.split('/').pop(), b: fb.split('/').pop(), changedTracks: tracks.length, ofTracks: ca.tracks.length, topTracks: tracks.slice(0, 12),
  maxWorldDistance_mm: Object.fromEntries(Object.entries(worst).map(([k, v]) => [k, +(v * 1000).toFixed(2)])) }, null, 1));
