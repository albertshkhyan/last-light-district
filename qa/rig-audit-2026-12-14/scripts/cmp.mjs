const REPO = '/Users/albert/last-light-district';
const THREE = await import(REPO + '/node_modules/three/build/three.module.js');
const { loadGLB } = await import(REPO + '/scripts/anim/gltf-node.mjs');
const LIB = process.env.HOME + '/Downloads/last-light-district-assets/library/characters/survivors/rigged/';
for (const n of ['orange_hoodie', 'plaid_jacket', 'field_jacket', 'grey_hoodie']) {
  const a = await loadGLB(REPO + `/public/assets/models/survivors/${n}.glb`), b = await loadGLB(LIB + n + '.glb');
  a.scene.updateMatrixWorld(true); b.scene.updateMatrixWorld(true);
  const pa = {}, pb = {}; a.scene.traverse((o) => { if (o.isBone) pa[o.name] = o.getWorldPosition(new THREE.Vector3()); });
  b.scene.traverse((o) => { if (o.isBone) pb[o.name] = o.getWorldPosition(new THREE.Vector3()); });
  let mx = 0; for (const k in pa) mx = Math.max(mx, pa[k].distanceTo(pb[k]));
  let tris = 0, sm; a.scene.traverse((o) => { if (o.isSkinnedMesh) { sm = o; tris = o.geometry.index.count / 3; } });
  console.log(n, 'max joint diff mm', (mx * 1000).toFixed(3), 'tris', tris);
}
