// Kicks at the changes of input (starting, stopping, strafing), from record_audit.mjs frames.json files.
//   node transition_jerk.mjs <auditDir> [<auditDir>...]
// For each pass and each segment start (the script's input changes), the largest jerk in the next 0.6 s: how much a
// bone's angular velocity changes from one frame to the next (deg/frame), in root space. Bones: the mixer's own pose
// (clip stage) for hips and chest, the final pose for the left collarbone and forearm (what is seen).
// Also: from a segment whose name starts with "idle →" (moving off), the time (ms) until idle's blend weight is
// below one half: how quickly the body answers the keys.
import fs from 'node:fs';
import path from 'node:path';

const dirs = process.argv.slice(2);
if (!dirs.length) { console.error('usage: transition_jerk.mjs <auditDir> [<auditDir>...]'); process.exit(1); }
const omega = (a, b) => {
  const [ax, ay, az, aw] = a, bx = -b[0], by = -b[1], bz = -b[2], bw = b[3];
  let x = aw * bx + ax * bw + ay * bz - az * by, y = aw * by - ax * bz + ay * bw + az * bx;
  let z = aw * bz + ax * by - ay * bx + az * bw, w = aw * bw - ax * bx - ay * by - az * bz;
  if (w < 0) { x = -x; y = -y; z = -z; w = -w; }
  const sn = Math.hypot(x, y, z), th = 2 * Math.atan2(sn, w) * 180 / Math.PI;
  return sn < 1e-9 ? [0, 0, 0] : [x / sn * th, y / sn * th, z / sn * th];
};
const BONES = [['clip', 'hips'], ['clip', 'chest'], ['final', 'clavL'], ['final', 'farmL']];
const jerk = (F, i, st, k) => {
  const a = F[i][st]?.[k], b = F[i - 1][st]?.[k], c = F[i - 2][st]?.[k];
  if (!a || !b || !c) return 0;
  const p = omega(a, b), q = omega(b, c);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
};

const rows = {};
for (const dir of dirs) {
  const runs = JSON.parse(fs.readFileSync(path.join(dir, 'frames.json'), 'utf8')).runs;
  for (const [run, F] of Object.entries(runs)) {
    const segs = [];
    for (let i = 2; i < F.length; i++) {
      if (F[i].seg !== F[i - 1].seg) segs.push({ name: F[i].seg, i, t: F[i].t, max: BONES.map(() => 0), answer: null });
      const s = segs.at(-1);
      if (!s || F[i].t - s.t > 0.6) continue;
      BONES.forEach(([st, k], b) => { s.max[b] = Math.max(s.max[b], jerk(F, i, st, k)); });
      if (s.answer === null && /idle →/.test(s.name) && (F[i].acts?.idle?.[0] ?? 0) < 0.5) s.answer = (F[i].t - s.t) * 1000;
    }
    (rows[run] ??= []).push({ dir: path.basename(dir), segs });
  }
}
for (const [run, list] of Object.entries(rows)) {
  console.log(`\n== ${run}   max jerk in the 0.6 s after each input change (deg/frame): ${BONES.map(([s, k]) => `${k}(${s})`).join(' ')}`);
  const names = list[0].segs.map((s) => s.name);
  names.forEach((name, j) => {
    console.log(`  ${name}`);
    for (const r of list) {
      const s = r.segs[j]; if (!s) continue;
      console.log(`    ${r.dir.padEnd(26)}${s.max.map((v) => v.toFixed(2).padStart(7)).join('')}${s.answer !== null ? `   idle < 0.5 after ${s.answer.toFixed(0)} ms` : ''}`);
    }
  });
}
