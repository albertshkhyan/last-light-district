// Stage a single UAL2 clip for an Unreal import test: the mannequin skeletal mesh (Unreal needs a source mesh for the
// IK Retargeter), A_TPose (to check the retarget pose) and the named clip. Uncompressed glTF so Interchange reads it.
// usage (repo root): node qa/unreal-test-2026-12-14/scripts/stage-ual2-clip.mjs <UAL2.glb> <out.glb> [clip=Walk_Fwd_Loop]
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';
const [src, out, clip = 'Walk_Fwd_Loop'] = process.argv.slice(2);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(src);
const keep = new Set(['A_TPose', clip]);
const anims = doc.getRoot().listAnimations();
if (!anims.some((a) => a.getName() === clip)) throw new Error(`no clip ${clip}`);
// disposing an animation leaves its samplers holding their accessors, so dispose the samplers too; the accessors
// themselves can be shared between clips (time inputs), so prune drops only the ones nothing references any more
for (const a of anims) if (!keep.has(a.getName())) { a.listChannels().forEach((c) => c.dispose()); a.listSamplers().forEach((sm) => sm.dispose()); a.dispose(); }
await doc.transform(prune());
await io.write(out, doc);
const d = doc.getRoot().listAnimations().map((a) => {
  let t = 0; for (const sm of a.listSamplers()) { const arr = sm.getInput().getArray(); t = Math.max(t, arr[arr.length - 1]); }
  return `${a.getName()} ${t.toFixed(3)}s`;
});
console.log('staged', out, d);
