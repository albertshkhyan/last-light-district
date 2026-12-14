// Side-by-side table of analyze.mjs results (analysis.json) for several audit recordings: per run and moving segment,
// gun bob (cm, x/y/z), left elbow range (deg), left-hand overreach max (cm), chest / collarbone swing (deg), right
// elbow range, right overreach max, max IK error per hand (cm), spike clusters per run.
// usage (repo root): node qa/m2-armed-motion/scripts/compare_audit.mjs <dirA> <dirB> [...]
import fs from 'node:fs';
const dirs = process.argv.slice(2);
const A = dirs.map((d) => JSON.parse(fs.readFileSync(`${d}/analysis.json`)));
const name = (d) => d.split('/').filter(Boolean).pop();
for (const run of Object.keys(A[0])) {
  console.log(`\n== ${run}   clusters: ${A.map((a, i) => `${name(dirs[i])} ${a[run].clusters.length}`).join(', ')}`);
  for (const seg of Object.keys(A[0][run].segments)) {
    console.log(`  ${seg}`);
    A.forEach((a, i) => {
      const v = a[run].segments[seg]; if (!v) return;
      const g = v.gunBobCm;
      console.log(`    ${name(dirs[i]).padEnd(16)} gun ${[g.x, g.y, g.z].map((x) => x.toFixed(1).padStart(5)).join('')}  Lelbow ${v.L.elbowFlex.map((x) => x.toFixed(0).padStart(4)).join('')}  Lover ${v.L.overreachCm[1].toFixed(2).padStart(5)}  chest ${v.chestSwingDeg.toFixed(1).padStart(5)}  clav ${v.clavSwingDeg.R.toFixed(1).padStart(5)}${v.clavSwingDeg.L.toFixed(1).padStart(6)}  Relbow ${v.R.elbowFlex.map((x) => x.toFixed(0).padStart(4)).join('')}  Rover ${v.R.overreachCm[1].toFixed(2)}  ikErr R/L ${v.R.ikErrCm[1].toFixed(2)}/${v.L.ikErrCm[1].toFixed(2)}`);
    });
  }
}
