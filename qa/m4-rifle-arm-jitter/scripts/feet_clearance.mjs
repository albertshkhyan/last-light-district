// Where the feet are while running steadily, from record_audit.mjs frames.json files (feetW: ankles, then balls, world).
//   node feet_clearance.mjs <run> <auditDir> [<auditDir>...]      (run: A_rifle_walkpace | B_pistol_walkpace | C_rifle_keys)
//   clearance  the stance foot's height over the ground (cm): the lower foot, by its lower point (ankle or ball) above
//              that point's lowest height in the run; p50 / p90 / p99 / max. Higher = feet floating.
//   grounded   frames × feet with a point within 2 cm of the ground (fewer = fewer feet the foot lock can plant)
// Steady running: no idle in the blend, not turning in place, moving over 1 m/s, at least 0.6 s into a segment.
import fs from 'node:fs';
import path from 'node:path';

const [run, ...dirs] = process.argv.slice(2);
if (!run || !dirs.length) { console.error('usage: feet_clearance.mjs <run> <auditDir> [<auditDir>...]'); process.exit(1); }
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0; };

console.log(`== ${run}`.padEnd(40) + 'clearance p50   p90   p99   max | grounded');
for (const dir of dirs) {
  const F = JSON.parse(fs.readFileSync(path.join(dir, 'frames.json'), 'utf8')).runs[run];
  const nb = F[0].feetW.length, rest = [...Array(nb).keys()].map((k) => Math.min(...F.filter((x) => x.alive && x.onGround).map((x) => x.feetW[k][1])));
  const clear = []; let grounded = 0, segT = 0, seg = null;
  for (const x of F) {
    if (x.seg !== seg) { seg = x.seg; segT = x.t; }
    const steady = x.t - segT > 0.6 && !x.turning && !((x.acts?.idle?.[0] ?? 0) > 0.01) && Math.hypot(x.vx, x.vz) > 1;
    if (!steady || !x.onGround) continue;
    const c = [0, 1].map((s) => Math.min(x.feetW[s][1] - rest[s], x.feetW[s + 2][1] - rest[s + 2]));
    clear.push(Math.min(...c) * 100);
    for (const v of c) if (v < 0.02) grounded++;
  }
  console.log(`  ${path.basename(dir).padEnd(36)}${[0.5, 0.9, 0.99].map((p) => pct(clear, p).toFixed(2).padStart(6)).join('')}${Math.max(...clear).toFixed(2).padStart(6)} | ${String(grounded).padStart(8)}`);
}
