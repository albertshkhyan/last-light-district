// Per-frame jitter of the armed upper body, from record_audit.mjs frames.json files.
//   node jitter_metrics.mjs <auditDir> [<auditDir>...]
// For each run (pass) and each directory:
//   lift   the hips' raise over the clip pose (torso − clip hips y, cm): per-frame step p99 / max, and drops > 1 cm/frame
//   shL    the left upper arm (shoulder) position step per frame (cm): p99 / max
//   farmL  the left forearm's rotation step per frame (deg): p99 / max, and frames > 4°
//   jerk   how much those steps change from one frame to the next, i.e. the motion's reversals and kicks (a smooth
//          swing has a large step but a small change): shoulder |p₀ − 2p₁ + p₂| (cm) and forearm |ω₀ − ω₁| (deg/frame),
//          p99 / max; "steady" is the forearm's jerk only while running steadily: no idle in the blend, not turning in
//          place, and at least 0.6 s after the start of a segment (so starts, stops and turns of the run are left out)
// Values are in root space, so walking forward does not count; only the body moving against its root does.
import fs from 'node:fs';
import path from 'node:path';

const dirs = process.argv.slice(2);
if (!dirs.length) { console.error('usage: jitter_metrics.mjs <auditDir> [<auditDir>...]'); process.exit(1); }

const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0; };
const ang = (a, b) => { const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]); return 2 * Math.acos(Math.min(1, d)) * 180 / Math.PI; };
const dist = (a, b) => Math.hypot(a[4] - b[4], a[5] - b[5], a[6] - b[6]);
/** Rotation from b to a as a rotation vector (deg), in root space: a · b⁻¹. */
const omega = (a, b) => {
  const [ax, ay, az, aw] = a, bx = -b[0], by = -b[1], bz = -b[2], bw = b[3];
  let x = aw * bx + ax * bw + ay * bz - az * by, y = aw * by - ax * bz + ay * bw + az * bx;
  let z = aw * bz + ax * by - ay * bx + az * bw, w = aw * bw - ax * bx - ay * by - az * bz;
  if (w < 0) { x = -x; y = -y; z = -z; w = -w; }
  const sn = Math.hypot(x, y, z), th = 2 * Math.atan2(sn, w) * 180 / Math.PI;
  return sn < 1e-9 ? [0, 0, 0] : [x / sn * th, y / sn * th, z / sn * th];
};

const all = {};
for (const dir of dirs) {
  const f = JSON.parse(fs.readFileSync(path.join(dir, 'frames.json'), 'utf8'));
  for (const [run, frames] of Object.entries(f.runs)) {
    const lift = [], shL = [], farmL = [], shJ = [], faJ = [], faS = [];
    let segT = -1, segName = null;
    let drops = 0, big = 0, prev = null, pv = null, pw = null;
    for (const fr of frames) {
      if (!fr.final?.farmL || !fr.torso?.hips || !fr.clip?.hips) { prev = pv = pw = null; continue; }
      const l = (fr.torso.hips[5] - fr.clip.hips[5]) * 100;
      if (fr.seg !== segName) { segName = fr.seg; segT = fr.t; }
      const steady = fr.t - segT > 0.6 && !fr.turning && !((fr.acts?.idle?.[0] ?? 0) > 0.01) && Math.hypot(fr.vx ?? 0, fr.vz ?? 0) > 1;
      if (prev && fr.alive !== false) {
        const dl = l - prev.l;
        lift.push(Math.abs(dl)); if (dl < -1) drops++;
        shL.push(dist(fr.final.uarmL, prev.fr.final.uarmL) * 100);
        const a = ang(fr.final.farmL, prev.fr.final.farmL); farmL.push(a); if (a > 4) big++;
        const v = [4, 5, 6].map((i) => (fr.final.uarmL[i] - prev.fr.final.uarmL[i]) * 100);
        const w = omega(fr.final.farmL, prev.fr.final.farmL);
        if (pv) { shJ.push(Math.hypot(v[0] - pv[0], v[1] - pv[1], v[2] - pv[2])); const j = Math.hypot(w[0] - pw[0], w[1] - pw[1], w[2] - pw[2]); faJ.push(j); if (steady) faS.push(j); }
        pv = v; pw = w;
      } else pv = pw = null;
      prev = { l, fr };
    }
    (all[run] ??= []).push({
      dir: path.basename(dir),
      lift: [pct(lift, 0.99), Math.max(...lift)], drops,
      shL: [pct(shL, 0.99), Math.max(...shL)],
      farmL: [pct(farmL, 0.99), Math.max(...farmL)], big,
      shJ: [pct(shJ, 0.99), Math.max(...shJ)], faJ: [pct(faJ, 0.99), Math.max(...faJ)],
      faS: [pct(faS, 0.99), faS.length ? Math.max(...faS) : 0, faS.length],
    });
  }
}
const n = (v, w = 5) => v.toFixed(2).padStart(w);
for (const [run, rows] of Object.entries(all)) {
  console.log(`\n== ${run}`);
  console.log('  '.padEnd(28) + 'lift p99   max  drops>1cm | shL p99   max | farmL p99   max  >4° | jerk sh p99   max | farmL p99   max | steady p99   max  (n)');
  for (const r of rows) console.log(`  ${r.dir.padEnd(26)}${n(r.lift[0], 9)} ${n(r.lift[1])} ${String(r.drops).padStart(10)} | ${n(r.shL[0], 7)} ${n(r.shL[1])} | ${n(r.farmL[0], 9)} ${n(r.farmL[1])} ${String(r.big).padStart(4)} | ${n(r.shJ[0], 11)} ${n(r.shJ[1])} | ${n(r.faJ[0], 9)} ${n(r.faJ[1])} | ${n(r.faS[0], 10)} ${n(r.faS[1])} ${String(r.faS[2]).padStart(4)}`);
}
