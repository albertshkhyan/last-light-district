// Decomposes the raw-mode jog slide: the game's stride blend (PlayerModel.strideWeights + shared phase) replayed
// on the retargeted clips, the body moving forward at v; slide measured as the anim lab does (planted = ball within
// 2 cm of its standing height, else the ankle within 3 cm). Variants: the game's blend; the jog loop alone at v.
const REPO = '/Users/albert/last-light-district';
const THREE = await import(REPO + '/node_modules/three/build/three.module.js');
const SkeletonUtils = await import(REPO + '/node_modules/three/examples/jsm/utils/SkeletonUtils.js');
const { loadGLB } = await import(REPO + '/scripts/anim/gltf-node.mjs');
const { retargetClips } = await import(REPO + '/src/game/Rig.ts');
const { measureGait } = await import(REPO + '/src/game/Gait.ts');
const F = ['thumb', 'index', 'middle', 'ring', 'pinky'];
const BONES = ['root', 'pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head', ...['l', 'r'].flatMap((s) => [`clavicle_${s}`, `upperarm_${s}`, `lowerarm_${s}`, `hand_${s}`, `thigh_${s}`, `calf_${s}`, `foot_${s}`, `ball_${s}`, ...F.flatMap((f) => [1, 2, 3].map((j) => `${f}_0${j}_${s}`))])];
const MAP1 = Object.fromEntries(BONES.map((b) => [b, b]));
const ual1 = await loadGLB(REPO + '/public/assets/models/player/ual1.glb');
const clipIn = (g, n) => g.animations.find((a) => a.name.replace(/\.\d+$/, '') === n);
const fract = (x) => x - Math.floor(x);
const out = {};
for (const file of process.argv.slice(2)) {
  const g = await loadGLB(`${REPO}/public/assets/models/survivors/${file}.glb`); const scene = g.scene; scene.updateMatrixWorld(true);
  const names = ['Walk_Loop', 'Jog_Fwd_Loop', 'Sprint_Loop'];
  const clips = retargetClips({ source: ual1.scene, sourceRefClip: clipIn(ual1, 'A_TPose'), clips: names.map((n) => clipIn(ual1, n)), target: SkeletonUtils.clone(scene), map: MAP1, hips: ['pelvis', 'pelvis'], arms: [['upperarm_l', 'upperarm_l'], ['upperarm_r', 'upperarm_r']], aim: { hand_l: ['middle_01_l'], hand_r: ['middle_01_r'] } });
  const G = clips.map((c) => measureGait(scene, c, ['foot_l', 'foot_r'], 'pelvis', ['ball_l', 'ball_r']));
  const gait = G.map((x, i) => ({ speed: x.speed, cycle: x.speed * clips[i].duration, phase: x.phase }));
  const model = SkeletonUtils.clone(scene); model.updateMatrixWorld(true);
  const restA = Math.min(...['l', 'r'].map((s) => model.getObjectByName(`foot_${s}`).getWorldPosition(new THREE.Vector3()).y));
  const restT = Math.min(...['l', 'r'].map((s) => model.getObjectByName(`ball_${s}`).getWorldPosition(new THREE.Vector3()).y));
  const mixer = new THREE.AnimationMixer(model);
  const acts = clips.map((c) => { const a = mixer.clipAction(c); a.timeScale = 0; a.play(); return a; });
  const run = (v, weights, lift) => {
    let p = 0; const dt = 1 / 60, prev = {}; const sl = [];
    const cyc = weights.reduce((s, w, i) => s + w * gait[i].cycle, 0) / weights.reduce((s, w) => s + w, 0);
    for (let f = 0; f < 60 * 4; f++) {
      p = fract(p + v / cyc * dt);
      acts.forEach((a, i) => { a.setEffectiveWeight(weights[i]); a.time = fract(p + gait[i].phase) * a.getClip().duration; });
      mixer.update(0); model.position.set(0, lift, v * f * dt); model.updateMatrixWorld(true);
      for (const s of ['l', 'r']) {
        const an = model.getObjectByName(`foot_${s}`).getWorldPosition(new THREE.Vector3()), b = model.getObjectByName(`ball_${s}`).getWorldPosition(new THREE.Vector3());
        const piv = b.y < restT + 0.02 ? 'b' : an.y < restA + 0.03 ? 'a' : null, P = piv === 'b' ? b : an, k = s + piv;
        if (piv && prev[k] && f > 30) sl.push(Math.hypot(P.x - prev[k].x, P.z - prev[k].z) / dt);
        for (const kk of Object.keys(prev)) if (kk[0] === s) delete prev[kk];
        if (piv) prev[k] = P.clone();
      }
    }
    sl.sort((a, b) => a - b); const m = sl.reduce((a, b) => a + b, 0) / Math.max(1, sl.length);
    return { meanCm: +(m * 100).toFixed(1), p50Cm: +(sl[sl.length >> 1] * 100 || 0).toFixed(1), planted: sl.length };
  };
  // the game's weights at v (not sprinting): walk/jog by measured speeds
  const sw = gait[0].speed, sj = gait[1].speed, ss = gait[2].speed;
  const wAt = (v, sprint) => v <= sw ? [v / sw, 0, 0] : (v <= sj || !sprint) ? [1 - Math.min(1, (v - sw) / (sj - sw)), Math.min(1, (v - sw) / (sj - sw)), 0] : (() => { const k = Math.min(1, (v - sj) / Math.max(0.1, ss - sj)); return [0, 1 - k, k]; })();
  const lift = (w) => w.reduce((s, x, i) => s + x * G[i].lift, 0) / w.reduce((s, x) => s + x, 0);
  out[file] = {
    speeds: { walk: +sw.toFixed(2), jog: +sj.toFixed(2), sprint: +ss.toFixed(2) },
    jog42_gameBlend: { w: wAt(4.2).map((x) => +x.toFixed(2)), ...run(4.2, wAt(4.2), lift(wAt(4.2))) },
    jog42_jogOnly: run(4.2, [0, 1, 0], G[1].lift),
    walk14_gameBlend: { w: wAt(1.4).map((x) => +x.toFixed(2)), ...run(1.4, wAt(1.4), lift(wAt(1.4))) },
    walk14_walkOnly: run(1.4, [1, 0, 0], G[0].lift),
    sprint7_gameBlend: { w: wAt(7, true).map((x) => +x.toFixed(2)), ...run(7, wAt(7, true), lift(wAt(7, true))) },
    sprint7_sprintOnly: run(7, [0, 0, 1], G[2].lift),
  };
  console.log(file, JSON.stringify(out[file]));
}
