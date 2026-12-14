// Live vs fix-emulated: write-skip frequency, which bones, hips pops, and upper-body/gun spike counts per segment.
import fs from 'node:fs';
const base = new URL('..', import.meta.url).pathname;
const load = (d) => ({ F: JSON.parse(fs.readFileSync(`${base}/${d}/frames.json`)), A: JSON.parse(fs.readFileSync(`${base}/${d}/analysis.json`)) });
const [dA = 'out', dB = 'out_fix', outName = 'compare_fix.json'] = process.argv.slice(2);
const L = load(dA), X = load(dB);
const res = {};
for (const run of Object.keys(L.F.runs)) {
  const o = (res[run] = {});
  for (const [tag, S] of [['live', L], ['fix', X]]) { // live = dA (before), fix = dB (after / emulated)
    const F = S.F.runs[run];
    const seq = run.includes('keys') ? S.F.seqKeys : S.F.seqWalk;
    const segs = {};
    for (let s = 0; s < seq.length - 1; s++) {
      const [t0, name] = seq[s], t1 = seq[s + 1][0];
      const fr = F.filter((f) => f.t >= t0 && f.t < t1);
      const staleFrames = fr.filter((f) => f.stale > 0).length;
      const hipsPos = fr.filter((f) => f.staleHips?.includes('position')).length;
      const bones = {};
      for (const f of fr) for (const b of f.staleBones ?? []) bones[b] = (bones[b] ?? 0) + 1;
      const top = Object.entries(bones).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([b, n]) => `${b}:${n}`);
      // hips height (root space, final) excursion against a 9-frame median: the pop
      const hy = fr.map((f) => f.final?.hips?.[5] ?? f.clip.hips[5]);
      let pop = 0; for (let i = 4; i < hy.length - 4; i++) { const w = hy.slice(i - 4, i + 5).sort((a, b) => a - b)[4]; pop = Math.max(pop, Math.abs(hy[i] - w)); }
      const clusters = S.A[run].clusters.filter((c) => c.t >= t0 && c.t < t1);
      const cnt = (re) => clusters.filter((c) => c.keys.some((k) => re.test(k))).length;
      segs[`${t0}s ${name}`] = { frames: fr.length, staleFrames, staleChannelsPerFrame: +(fr.reduce((a, f) => a + (f.stale ?? 0), 0) / fr.length).toFixed(2), hipsPosStaleFrames: hipsPos,
        hipsPopCm: +(pop * 100).toFixed(2), topStale: top, spikes: { gunOrShoulder: cnt(/^(gun\.pos|shoulderPos)/), finalArm: cnt(/^final\.(uarm|farm|hand)/), chestClav: cnt(/^(final|torso)\.(chest|clav|neck|head)/), clipHands: cnt(/^clip\.hand/) } };
    }
    o[tag] = segs;
  }
}
fs.writeFileSync(`${base}/out/${outName}`, JSON.stringify(res, null, 1));
for (const [run, o] of Object.entries(res)) {
  console.log(`\n=== ${run}`);
  for (const seg of Object.keys(o.live)) {
    const a = o.live[seg], b = o.fix[seg];
    console.log(seg.padEnd(38), `stale fr ${a.staleFrames}/${a.frames} (${a.staleChannelsPerFrame}/fr) hipsPosStale ${a.hipsPosStaleFrames} pop ${a.hipsPopCm}cm | spikes gun/sh ${a.spikes.gunOrShoulder}→${b.spikes.gunOrShoulder} arm ${a.spikes.finalArm}→${b.spikes.finalArm} chest/clav ${a.spikes.chestClav}→${b.spikes.chestClav} clipHands ${a.spikes.clipHands}→${b.spikes.clipHands} | fix pop ${b.hipsPopCm}cm | ${a.topStale.join(' ')}`);
  }
}
