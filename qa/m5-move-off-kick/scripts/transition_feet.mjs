// Foot skate at the changes of input, from record_audit.mjs frames.json files (feetW: ankles, then balls, world).
//   node transition_feet.mjs <run> <auditDir> [<auditDir>...]
// For each segment start, over the next 0.6 s: the fastest a foot point near the ground (within 2 cm of its lowest
// height in the run) moves over it (cm/s, p90 and max) and the total distance those grounded points slide (cm).
// A blend that lags the body shows here: the legs keep standing while the body has already moved off.
import fs from 'node:fs';
import path from 'node:path';

const [run, ...dirs] = process.argv.slice(2);
if (!run || !dirs.length) { console.error('usage: transition_feet.mjs <run> <auditDir> [<auditDir>...]'); process.exit(1); }
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0; };

const out = [];
for (const dir of dirs) {
  const F = JSON.parse(fs.readFileSync(path.join(dir, 'frames.json'), 'utf8')).runs[run];
  const nb = F[0].feetW.length, rest = [...Array(nb).keys()].map((k) => Math.min(...F.filter((x) => x.alive && x.onGround).map((x) => x.feetW[k][1])));
  const segs = [];
  for (let i = 1; i < F.length; i++) {
    const x = F[i], p = F[i - 1];
    if (x.seg !== p.seg) segs.push({ name: x.seg, t: x.t, v: [], slide: 0 });
    const s = segs.at(-1);
    if (!s || x.t - s.t > 0.6) continue;
    for (let k = 0; k < nb; k++) {
      if (x.feetW[k][1] > rest[k] + 0.02 || p.feetW[k][1] > rest[k] + 0.02) continue;
      const d = Math.hypot(x.feetW[k][0] - p.feetW[k][0], x.feetW[k][2] - p.feetW[k][2]) * 100;
      s.v.push(d / x.dt); s.slide += d;
    }
  }
  out.push({ dir: path.basename(dir), segs });
}
console.log(`== ${run}   grounded foot points, 0.6 s after each input change: speed p90 / max (cm/s), slide (cm)`);
out[0].segs.forEach((seg, j) => {
  console.log(`  ${seg.name}`);
  for (const r of out) { const s = r.segs[j]; if (s) console.log(`    ${r.dir.padEnd(26)}${pct(s.v, 0.9).toFixed(0).padStart(6)}${(s.v.length ? Math.max(...s.v) : 0).toFixed(0).padStart(6)}${s.slide.toFixed(1).padStart(8)}`); }
});
