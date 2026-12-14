import { NodeIO } from '@gltf-transform/core';
const f = process.argv[2];
const doc = await new NodeIO().read(f); const root = doc.getRoot();
console.log('extensionsUsed', root.listExtensionsUsed().map(e=>e.extensionName));
console.log('scenes', root.listScenes().map(s=>s.listChildren().map(n=>n.getName())));
for (const s of root.listSkins()) { const j=s.listJoints(); console.log('skin joints', j.length, j.slice(0,6).map(n=>n.getName()), 'skeleton', s.getSkeleton()?.getName()); }
for (const m of root.listMeshes()) for (const p of m.listPrimitives()) console.log('prim', m.getName(), p.listSemantics(), p.getAttribute('POSITION').getCount(), 'J', p.getAttribute('JOINTS_0')?.getComponentType(), 'W', p.getAttribute('WEIGHTS_0')?.getComponentType(), 'mat', p.getMaterial()?.getName(), 'tex', !!p.getMaterial()?.getBaseColorTexture());
for (const a of root.listAnimations()) { let tmax=0, paths={}; for (const c of a.listChannels()) { paths[c.getTargetPath()]=(paths[c.getTargetPath()]||0)+1; const i=c.getSampler().getInput(); tmax=Math.max(tmax,i.getMax([])[0]); } console.log('anim', a.getName(), a.listChannels().length, paths, 'dur', tmax, 'keys', a.listChannels()[0].getSampler().getInput().getCount()); }
const byName = Object.fromEntries(root.listNodes().map(n=>[n.getName(),n]));
for (const n of ['root','pelvis','foot_l']) { const x=byName[n]; if (x) console.log(n, 'T', x.getTranslation().map(v=>+v.toFixed(4)), 'R', x.getRotation().map(v=>+v.toFixed(4)), 'S', x.getScale(), 'parent', x.getParentNode()?.getName()); }
const top = root.listScenes()[0].listChildren(); for (const t of top) console.log('top', t.getName(), 'R', t.getRotation().map(v=>+v.toFixed(4)), 'S', t.getScale(), 'kids', t.listChildren().map(c=>c.getName()));
