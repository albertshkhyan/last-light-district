// Summarises out_verify/*.json (verify_fix.mjs): per survivor and mode (fix on / off), per phase:
// idle hips pop, root-bone tilt from rest (mean / min / max / toggles), upper-body spike counts, planted-foot slide.
import fs from 'node:fs';
const dir = new URL('../out_verify', import.meta.url).pathname;
const ang = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]))) * 57.2958;
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0; };
const pct = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : null; };
const PH = { idle1: [0.7, 2.5], walk: [3.2, 6], idle2: [6.8, 8.5], bandage: [9.2, 13.4], death: [13.6, 18] };
const rows = [];
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json') && x !== 'summary.json').sort()) {
  const D = JSON.parse(fs.readFileSync(`${dir}/${f}`)), F = D.frames;
  const r = { tag: D.tag, errors: D.errs.length, end: D.end.mode };
  // per-frame steps normalised to 60 fps
  const stepQ = (stage, b) => F.map((x, i) => (i && x[stage]?.[b] && F[i - 1][stage]?.[b] ? ang(F[i - 1][stage][b], x[stage][b]) / 60 / x.dt : 0));
  const stepP = (stage, b) => F.map((x, i) => (i && x[stage]?.[b] && F[i - 1][stage]?.[b] ? Math.hypot(...[4, 5, 6].map((k) => x[stage][b][k] - F[i - 1][stage][b][k])) * 100 / 60 / x.dt : 0));
  const spikes = (xs, lo, hi, floor = 2.5) => { let n = 0; for (let i = 2; i < xs.length - 2; i++) { if (F[i].t < lo || F[i].t >= hi) continue; const w = xs.slice(Math.max(1, i - 12), i + 13); const m = median(w); if (xs[i] >= floor && xs[i] >= 4 * Math.max(m, 0.25)) n++; } return n; };
  const sh = stepP('clip', 'uarmR'), hipsP = stepP('clip', 'hips');
  const arms = ['uarmR', 'uarmL', 'farmR', 'farmL', 'handR', 'handL', 'clavR', 'clavL', 'chest', 'neck', 'head'];
  for (const [ph, [a, b]] of Object.entries(PH)) {
    const fr = F.filter((x) => x.t >= a && x.t < b);
    const o = {};
    // hips pop: final hips height (root space) vs a 9-frame running median
    const hy = fr.map((x) => (x.final ?? x.clip).hips[5]);
    let pop = 0; for (let i = 4; i < hy.length - 4; i++) pop = Math.max(pop, Math.abs(hy[i] - median(hy.slice(i - 4, i + 5))));
    o.hipPopCm = +(pop * 100).toFixed(2);
    const tl = fr.map((x) => x.rootTilt).filter((v) => v != null);
    let tog = 0; for (let i = 1; i < tl.length; i++) if (Math.abs(tl[i] - tl[i - 1]) > 0.5) tog++;
    o.rootTilt = tl.length ? { mean: +(tl.reduce((s, v) => s + v, 0) / tl.length).toFixed(2), min: +Math.min(...tl).toFixed(2), max: +Math.max(...tl).toFixed(2), toggles: tog } : null;
    o.spikes = { shoulderPos: spikes(sh, a, b), hipsPos: spikes(hipsP, a, b), clipArms: arms.reduce((s, bn) => s + spikes(stepQ('clip', bn), a, b), 0) };
    // final-stage arms exist only while the hand IK runs; in the gesture and death the clip stage is what shows (plus gesture blend)
    // planted-foot slide: balls (last two foot bones) within 2 cm of their run minimum height, on the ground, alive
    const nb = F[0].feetW.length, balls = [nb - 2, nb - 1];
    const minY = balls.map((k) => Math.min(...F.filter((x) => x.alive).map((x) => x.feetW[k][1])));
    const v = [];
    for (let i = 1; i < F.length; i++) {
      const x = F[i], p = F[i - 1];
      if (x.t < a || x.t >= b || !x.alive || !x.onGround) continue;
      balls.forEach((k, j) => { if (x.feetW[k][1] < minY[j] + 0.02 && p.feetW[k][1] < minY[j] + 0.02) v.push(Math.hypot(x.feetW[k][0] - p.feetW[k][0], x.feetW[k][2] - p.feetW[k][2]) / x.dt * 100); });
    }
    o.slideCmS = v.length ? { mean: +(v.reduce((s, x) => s + x, 0) / v.length).toFixed(1), p50: +pct(v, 0.5).toFixed(1), p90: +pct(v, 0.9).toFixed(1), n: v.length } : null;
    r[ph] = o;
  }
  rows.push(r);
}
fs.writeFileSync(`${dir}/summary.json`, JSON.stringify(rows, null, 1));
for (const r of rows) {
  console.log(`\n${r.tag}  errors ${r.errors}  end ${r.end}`);
  for (const ph of Object.keys(PH)) { const o = r[ph]; console.log(`  ${ph.padEnd(8)} pop ${String(o.hipPopCm).padStart(5)} cm | tilt ${o.rootTilt ? `${o.rootTilt.mean}° [${o.rootTilt.min}-${o.rootTilt.max}] tog ${o.rootTilt.toggles}` : '-'} | spikes sh ${o.spikes.shoulderPos} hips ${o.spikes.hipsPos} arms ${o.spikes.clipArms} | slide ${o.slideCmS ? `${o.slideCmS.mean}/${o.slideCmS.p50}/${o.slideCmS.p90} (n${o.slideCmS.n})` : '-'}`); }
}
