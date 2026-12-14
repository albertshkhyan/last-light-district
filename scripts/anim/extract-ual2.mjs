// Write the production clip file the game retargets at load time: the UAL2 skeleton (a 1-triangle skinned stand-in
// instead of the mannequin, so three.js still builds real bones) and only the clips gameplay plays, resampled and
// meshopt-compressed. Source assets stay in the library; this is the only UAL2 file that ships.
//
// usage (repo root): node scripts/anim/extract-ual2.mjs [--lib <folder with UAL2.glb>] [--out public/assets/models/anim/ual2_clips.glb]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, resample } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { UAL2_SHIP } from './ual2-ship.mjs';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const LIB = arg('--lib', path.join(os.homedir(), 'Downloads/last-light-district-assets/library/animations/quaternius_universal-animation-library-2-source_cc0'));
const OUT = path.resolve(REPO, arg('--out', 'public/assets/models/anim/ual2_clips.glb'));

await MeshoptDecoder.ready; await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(path.join(LIB, 'UAL2.glb'));
const root = doc.getRoot();

// clips: A_TPose (every retarget's reference frame) and the gameplay set
const keep = new Set(['A_TPose', ...UAL2_SHIP]);
const have = new Set(root.listAnimations().map((a) => a.getName()));
const missing = [...keep].filter((n) => !have.has(n));
if (missing.length) throw new Error(`clips not in UAL2.glb: ${missing.join(', ')}`);
// dispose dropped clips with their samplers and channels (an animation's dispose leaves them, and their keyframe data,
// behind); prune then drops the accessors nothing uses. Accessors themselves are not disposed here: some keyframe
// time accessors are shared with clips that are kept.
for (const a of root.listAnimations()) {
  if (keep.has(a.getName())) continue;
  for (const s of a.listSamplers()) s.dispose();
  for (const c of a.listChannels()) c.dispose();
  a.dispose();
}

// tracks that only hold a bone at its rest value (most translations and every scale) carry nothing: drop them
const restOf = (node, pathName) => pathName === 'translation' ? node.getTranslation() : pathName === 'rotation' ? node.getRotation() : node.getScale();
let dropped = 0;
for (const a of root.listAnimations()) {
  if (a.getName() === 'A_TPose') continue; // the retarget reference: kept whole even where it equals the rest pose
  for (const c of a.listChannels()) {
    const node = c.getTargetNode(), out = c.getSampler()?.getOutput();
    if (!node || !out) continue;
    const rest = restOf(node, c.getTargetPath()), arr = out.getArray(), n = rest.length;
    let constant = true;
    for (let i = 0; i < arr.length && constant; i++) if (Math.abs(arr[i] - rest[i % n]) > 1e-5) constant = false;
    if (constant) { c.getSampler().dispose(); c.dispose(); dropped++; }
  }
}
console.log(`dropped ${dropped} constant tracks`);

// the mannequin mesh: one skinned triangle on the pelvis instead (bones need a skin to load as THREE.Bone)
const buffer = root.listBuffers()[0];
const skin = root.listSkins()[0];
const pelvisIndex = skin.listJoints().findIndex((j) => j.getName() === 'pelvis');
for (const mesh of root.listMeshes()) {
  for (const prim of mesh.listPrimitives()) {
    const tri = doc.createPrimitive()
      .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array([0, 0.9, 0, 0.01, 0.9, 0, 0, 0.91, 0])).setBuffer(buffer))
      .setAttribute('JOINTS_0', doc.createAccessor().setType('VEC4').setArray(new Uint16Array([pelvisIndex, 0, 0, 0, pelvisIndex, 0, 0, 0, pelvisIndex, 0, 0, 0])).setBuffer(buffer))
      .setAttribute('WEIGHTS_0', doc.createAccessor().setType('VEC4').setArray(new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0])).setBuffer(buffer));
    mesh.removePrimitive(prim);
    prim.dispose();
    mesh.addPrimitive(tri);
  }
}
for (const m of root.listMaterials()) m.dispose();
for (const t of root.listTextures()) t.dispose();
await doc.transform(prune(), dedup(), resample({ tolerance: 1e-4 }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
fs.mkdirSync(path.dirname(OUT), { recursive: true });
await io.write(OUT, doc);
const kept = doc.getRoot().listAnimations().map((a) => a.getName());
console.log(`${path.relative(REPO, OUT)}: ${kept.length} clips, ${(fs.statSync(OUT).size / 1024).toFixed(0)} KB`);
console.log(kept.join(', '));
