// Turning in place (standing, the feet coming round to the aim), from record_audit.mjs frames.json files.
//   node turn_jerk.mjs <auditDir> [<auditDir>...]
// For every turn (the frame `turning` goes true) in every pass, over that frame − 0.05 s to + 1.2 s:
//   jerk   the largest change of a bone's angular velocity between frames (deg/frame), root space: the hips and spine
//          after the leg turn (torso stage), the left collarbone and forearm as seen (final)
//   turn   how long `turning` stayed true (ms) and the legs' largest twist from the aim (|legYaw|, deg)
//   slide  how far the foot points near the ground (within 2 cm of their lowest) moved over it (cm)
import fs from 'node:fs';
import path from 'node:path';

const dirs = process.argv.slice(2);
if (!dirs.length) { console.error('usage: turn_jerk.mjs <auditDir> [<auditDir>...]'); process.exit(1); }
const omega = (a, b) => {
  const [ax, ay, az, aw] = a, bx = -b[0], by = -b[1], bz = -b[2], bw = b[3];
  let x = aw * bx + ax * bw + ay * bz - az * by, y = aw * by - ax * bz + ay * bw + az * bx;
  let z = aw * bz + ax * by - ay * bx + az * bw, w = aw * bw - ax * bx - ay * by - az * bz;
  if (w < 0) { x = -x; y = -y; z = -z; w = -w; }
  const sn = Math.hypot(x, y, z), th = 2 * Math.atan2(sn, w) * 180 / Math.PI;
  return sn < 1e-9 ? [0, 0, 0] : [x / sn * th, y / sn * th, z / sn * th];
};
const BONES = [['torso', 'hips'], ['torso', 'spine'], ['final', 'clavL'], ['final', 'farmL']];
const jerk = (F, i, st, k) => {
  const a = F[i][st]?.[k], b = F[i - 1][st]?.[k], c = F[i - 2][st]?.[k];
  if (!a || !b || !c) return 0;
  const p = omega(a, b), q = omega(b, c);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
};

console.log(`turns: max jerk (deg/frame) ${BONES.map(([s, k]) => `${k}(${s})`).join(' ')} | turn ms, max twist deg | foot slide cm`);
for (const dir of dirs) {
  const runs = JSON.parse(fs.readFileSync(path.join(dir, 'frames.json'), 'utf8')).runs;
  console.log(`  ${path.basename(dir)}`);
  for (const [run, F] of Object.entries(runs)) {
    const nb = F[0].feetW.length, rest = [...Array(nb).keys()].map((k) => Math.min(...F.filter((x) => x.alive && x.onGround).map((x) => x.feetW[k][1])));
    for (let s = 1; s < F.length; s++) {
      if (!F[s].turning || F[s - 1].turning) continue;
      const t0 = F[s].t, max = BONES.map(() => 0);
      let end = null, twist = 0, slide = 0;
      for (let i = Math.max(2, s - 3); i < F.length && F[i].t <= t0 + 1.2; i++) {
        BONES.forEach(([st, k], b) => { max[b] = Math.max(max[b], jerk(F, i, st, k)); });
        if (i >= s && end === null && !F[i].turning) end = F[i].t;
        if (i >= s) twist = Math.max(twist, Math.abs(F[i].legYaw) * 180 / Math.PI);
        for (let k = 0; k < nb; k++) if (F[i].feetW[k][1] < rest[k] + 0.02 && F[i - 1].feetW[k][1] < rest[k] + 0.02)
          slide += Math.hypot(F[i].feetW[k][0] - F[i - 1].feetW[k][0], F[i].feetW[k][2] - F[i - 1].feetW[k][2]) * 100;
      }
      console.log(`    ${run.padEnd(18)} t ${t0.toFixed(2).padStart(6)}  ${F[s].seg.padEnd(22)}${max.map((v) => v.toFixed(2).padStart(7)).join('')} | ${end === null ? '  >1200' : ((end - t0) * 1000).toFixed(0).padStart(7)} ${twist.toFixed(0).padStart(4)} | ${slide.toFixed(1).padStart(6)}`);
    }
  }
}
