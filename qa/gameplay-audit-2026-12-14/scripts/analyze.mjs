// Upper-body snap / motion analysis of out/frames.json (from record_audit.mjs). Root (character) space throughout.
// For every bone and stage (clip = mixer output, torso = after spine/pitch/blade overrides, final = after arm IK):
// per-frame rotation step (deg) and its spike against the local median; per-segment ranges of the arm diagnostics.
import fs from 'node:fs';
const dir = process.argv[2] ?? new URL('../out', import.meta.url).pathname;
const D = JSON.parse(fs.readFileSync(`${dir}/frames.json`));
const ang = (a, b) => { const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]); return 2 * Math.acos(Math.min(1, d)) * 180 / Math.PI; };
const dist = (a, b) => Math.hypot(a[4] - b[4], a[5] - b[5], a[6] - b[6]);
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[s.length >> 1] ?? 0; };
const BONES = ['hips', 'spine', 'chest', 'neck', 'head', 'clavR', 'clavL', 'uarmR', 'uarmL', 'farmR', 'farmL', 'handR', 'handL'];
const STAGES = ['clip', 'torso', 'final'];
const segOf = (seq, t) => { let s = seq[0][1]; for (const [t0, n] of seq) if (t >= t0) s = n; return s; };
const report = {};
for (const [run, F] of Object.entries(D.runs)) {
  const seq = run.includes('keys') ? D.seqKeys : D.seqWalk;
  const r = (report[run] = { events: [], segments: {}, transitions: {} });
  // per-frame steps (deg/frame normalised to 60 fps; cm/frame for positions)
  const step = {};
  for (const st of STAGES) for (const b of BONES) {
    const xs = [0];
    for (let i = 1; i < F.length; i++) {
      const a = F[i - 1][st]?.[b], c = F[i][st]?.[b];
      xs.push(a && c ? ang(a, c) * (1 / 60) / Math.max(1e-3, F[i].dt) : 0);
    }
    step[`${st}.${b}`] = xs;
  }
  for (const k of ['gun']) {
    const xs = [0], rs = [0];
    for (let i = 1; i < F.length; i++) { const a = F[i - 1][k], c = F[i][k]; xs.push(a && c ? dist(a, c) * 100 * (1 / 60) / F[i].dt : 0); rs.push(a && c ? ang(a, c) * (1 / 60) / F[i].dt : 0); }
    step['gun.pos'] = xs; step['gun.rot'] = rs;
  }
  for (const h of ['R', 'L']) {
    step[`shoulderPos${h}`] = F.map((f, i) => (i && f.torso && F[i - 1].torso ? dist(F[i - 1].torso[`uarm${h}`], f.torso[`uarm${h}`]) * 100 * (1 / 60) / f.dt : 0));
  }
  // spikes: a frame step >= 2.5 (deg or cm) and >= 4x the median of the surrounding +-12 frames
  for (const [k, xs] of Object.entries(step)) {
    for (let i = 2; i < xs.length - 2; i++) {
      const win = xs.slice(Math.max(1, i - 12), i + 13).filter((_, j, arr) => arr[j] !== xs[i]);
      const m = median(win);
      if (xs[i] >= 2.5 && xs[i] >= 4 * Math.max(m, 0.25)) r.events.push({ t: F[i].t, seg: segOf(seq, F[i].t), key: k, step: +xs[i].toFixed(2), localMedian: +m.toFixed(2), dt: F[i].dt });
    }
  }
  // transitions: peak step within +-0.6 s of each segment boundary vs the steady peak of the segment before it
  for (const [t0, name] of seq.slice(1, -1)) {
    const near = (i) => Math.abs(F[i].t - t0) <= 0.6;
    const steady = (i) => F[i].t > t0 - 2.2 && F[i].t < t0 - 0.8;
    const o = {};
    for (const k of ['clip.chest', 'torso.chest', 'clip.clavR', 'clip.clavL', 'torso.uarmR', 'final.uarmR', 'final.farmR', 'final.handR', 'final.uarmL', 'final.farmL', 'final.handL', 'gun.pos', 'gun.rot', 'final.head']) {
      const xs = step[k]; let pk = 0, pkT = 0, sp = 0;
      for (let i = 1; i < F.length; i++) { if (near(i) && xs[i] > pk) { pk = xs[i]; pkT = F[i].t; } if (steady(i)) sp = Math.max(sp, xs[i]); }
      o[k] = { peak: +pk.toFixed(2), at: +pkT.toFixed(2), steadyBefore: +sp.toFixed(2) };
    }
    r.transitions[`${t0}s ${name}`] = o;
  }
  // per segment: arm diagnostics and motion ranges
  for (let s = 0; s < seq.length - 1; s++) {
    const [t0, name] = seq[s], t1 = seq[s + 1][0];
    const fr = F.filter((f) => f.t >= t0 + 0.7 && f.t < t1 && f.final); // settled part
    if (!fr.length) continue;
    const rng = (fn) => { const v = fr.map(fn); return [+Math.min(...v).toFixed(2), +Math.max(...v).toFixed(2)]; };
    const ampl = (fn) => { const [a, b] = rng(fn); return +(b - a).toFixed(2); };
    // clavicle swing: angle from its segment mean (first frame as reference is enough for a range)
    const ref = fr[0];
    r.segments[`${t0}s ${name}`] = {
      frames: fr.length,
      R: { ikErrCm: rng((f) => f.diag.R[0]), overreachCm: rng((f) => f.diag.R[1]), elbowFlex: rng((f) => f.diag.R[2]), wristBend: rng((f) => f.diag.R[3]) },
      L: { ikErrCm: rng((f) => f.diag.L[0]), overreachCm: rng((f) => f.diag.L[1]), elbowFlex: rng((f) => f.diag.L[2]), wristBend: rng((f) => f.diag.L[3]) },
      clavSwingDeg: { R: ampl((f) => ang(ref.torso.clavR, f.torso.clavR)), L: ampl((f) => ang(ref.torso.clavL, f.torso.clavL)) },
      chestSwingDeg: ampl((f) => ang(ref.torso.chest, f.torso.chest)),
      shoulderRBobCm: { x: ampl((f) => f.torso.uarmR[4] * 100), y: ampl((f) => f.torso.uarmR[5] * 100), z: ampl((f) => f.torso.uarmR[6] * 100) },
      gunBobCm: { x: ampl((f) => f.gun[4] * 100), y: ampl((f) => f.gun[5] * 100), z: ampl((f) => f.gun[6] * 100) },
      handLvsGunCm: ampl((f) => Math.hypot(f.final.handL[4] - f.gun[4], f.final.handL[5] - f.gun[5], f.final.handL[6] - f.gun[6]) * 100),
      peakStep: Object.fromEntries(['final.uarmR', 'final.farmR', 'final.handR', 'final.uarmL', 'final.farmL', 'final.handL', 'torso.chest', 'gun.pos'].map((k) => {
        const xs = fr.map((f) => step[k][F.indexOf(f)]); return [k, +Math.max(...xs).toFixed(2)];
      })),
    };
  }
  // cluster events by time (within 50 ms) so one snap shows once with the stages it appears in
  const cl = [];
  for (const e of r.events.sort((a, b) => a.t - b.t)) {
    const c = cl.find((c) => Math.abs(c.t - e.t) < 0.05);
    if (c) c.keys.push(`${e.key}:${e.step}/${e.localMedian}`); else cl.push({ t: e.t, seg: e.seg, dt: e.dt, keys: [`${e.key}:${e.step}/${e.localMedian}`] });
  }
  r.clusters = cl; delete r.events;
}
fs.writeFileSync(`${dir}/analysis.json`, JSON.stringify(report, null, 1));
for (const [run, r] of Object.entries(report)) {
  console.log(`\n=== ${run}: ${r.clusters.length} spike clusters`);
  for (const c of r.clusters) console.log(c.t.toFixed(2).padStart(6), `dt=${c.dt}`, c.seg.padEnd(32), c.keys.join('  '));
}
