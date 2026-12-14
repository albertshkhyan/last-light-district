const REPO = '/Users/albert/last-light-district';
const { loadGLB } = await import(REPO + '/scripts/anim/gltf-node.mjs');
for (const f of ['plaid_jacket_lite', 'plaid_jacket_v2_lite', 'plaid_jacket_v2']) {
  const g = await loadGLB(`${REPO}/public/assets/models/survivors/${f}.glb`); let sm; g.scene.traverse((o) => { if (o.isSkinnedMesh) sm = o; });
  const sw = sm.geometry.attributes.skinWeight, si = sm.geometry.attributes.skinIndex, nb = sm.skeleton.bones.length; let bad = 0, zero = 0, idx = 0;
  for (let v = 0; v < sw.count; v++) { let s = 0; for (let k = 0; k < 4; k++) { const w = sw.getComponent(v, k); s += w; if (w > 0 && si.getComponent(v, k) >= nb) idx++; } if (Math.abs(s - 1) > 0.01) bad++; if (s < 1e-4) zero++; }
  console.log(f, { verts: sw.count, tris: sm.geometry.index.count / 3, bones: nb, nonNormalised: bad, unweighted: zero, invalidIndex: idx });
}
