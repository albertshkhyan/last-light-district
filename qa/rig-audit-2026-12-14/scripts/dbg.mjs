const REPO = '/Users/albert/last-light-district';
const THREE = await import(REPO + '/node_modules/three/build/three.module.js');
const { loadGLB } = await import(REPO + '/scripts/anim/gltf-node.mjs');
for (const f of ['public/assets/models/survivors/orange_hoodie.glb']) {
  const g = await loadGLB(REPO + '/' + f); g.scene.updateMatrixWorld(true);
  g.scene.traverse((o) => { if (o.isSkinnedMesh) {
    const sm = o; sm.skeleton.update();
    console.log('mesh', sm.name, 'pos', sm.position.toArray(), 'scale', sm.scale.toArray(), 'parent', sm.parent.name, sm.parent.scale.toArray());
    console.log('bindMatrix==matrixWorld?', sm.bindMatrix.equals(sm.matrixWorld), sm.bindMatrix.elements.slice(12,15), sm.matrixWorld.elements.slice(12,15), 'bindscale', sm.bindMatrix.elements[0], sm.matrixWorld.elements[0]);
    const v = new THREE.Vector3(), raw = new THREE.Vector3();
    for (const i of [0, 1000, 20000]) { raw.fromBufferAttribute(sm.geometry.attributes.position, i); sm.getVertexPosition(i, v); console.log(i, raw.toArray().map(x=>x.toFixed(3)), v.toArray().map(x=>x.toFixed(3))); }
    const b = sm.skeleton.bones[1]; const m = new THREE.Matrix4().multiplyMatrices(b.matrixWorld, sm.skeleton.boneInverses[1]); console.log('bone*inv', m.elements.map(x=>x.toFixed(3)).join(' '));
  }});
}
