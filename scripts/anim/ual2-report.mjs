// Markdown report for scripts/anim/audit-ual2.mjs. Hand-written conclusions go in qa/ual2/findings.md (included first).
import fs from 'node:fs';
import path from 'node:path';

/** Quality thresholds; a clip past one is flagged. */
export const LIMITS = {
  seamDeg: 2, // loop: largest joint mismatch between the last and first key
  seamJump: 3, // loop: a joint's change of angular velocity across the seam, over its usual frame-to-frame change (95th pct)
  slideP90: 30, // cm/s: planted foot speed over the ground (root motion included), 90th percentile (FootLock absorbs less)
  wristBend: 70, // deg change from rest
  jointSpeed: 1800, // deg/s: a pop
  lift: 0.03, // m: feet below the ground (hips must rise) on a retargeted body
};

const f = (x, d = 1) => (x === null || x === undefined || Number.isNaN(x) ? '–' : Number(x).toFixed(d));

function flags(c) {
  const out = [];
  if (c.seam && (c.seam.max > LIMITS.seamDeg || c.seam.velocity > LIMITS.seamJump)) out.push(`seam ${f(c.seam.max)}° / jump ×${f(c.seam.velocity)} (${c.seam.bone})`);
  const slide = Math.max(c.feet.l.slideP90, c.feet.r.slideP90);
  if (slide > LIMITS.slideP90 && c.category !== 'reference pose') out.push(`slide ${f(slide)} cm/s`);
  const wb = Math.max(c.hands.l.bend, c.hands.r.bend);
  if (wb > LIMITS.wristBend) out.push(`wrist ${f(wb, 0)}°`);
  if (c.kneesReversed) out.push(`knee reversed ×${c.kneesReversed}`);
  if (c.maxJointSpeed > LIMITS.jointSpeed) out.push(`pop ${c.maxJointSpeed}°/s ${c.maxJointSpeedBone}`);
  return out;
}

export function writeReport(R) {
  const L = [];
  const p = (s = '') => L.push(s);
  p('# Universal Animation Library 2 [Source]: animation audit and compatibility report');
  p();
  p(`Generated ${R.generated.slice(0, 16).replace('T', ' ')} UTC by \`scripts/anim/audit-ual2.mjs\` from \`${R.lib.replace(/^\/Users\/[^/]+/, '~')}\`. Every number is in \`qa/ual2/audit.json\`.`);
  p();
  const findings = path.join(path.dirname(new URL(import.meta.url).pathname), '../../qa/ual2/findings.md');
  if (fs.existsSync(findings)) { p(fs.readFileSync(findings, 'utf8').trim()); p(); }

  p('## 1. Skeleton compatibility');
  p();
  p(`UAL2 [Source] has **${R.clipCount} clips**; **${R.newCount}** are new (not in the Standard tier). The ${R.standardIdentical} shared clips are identical, key for key, to \`UAL2_Standard.glb\`.`);
  p(`Skeleton: ${R.joints.length} joints (${R.joints.filter((n) => !/^(thumb|index|middle|ring|pinky)_0\d_[lr]$/.test(n)).length} body, ${R.joints.filter((n) => /^(thumb|index|middle|ring|pinky)_0\d_[lr]$/.test(n)).length} finger).`);
  p();
  p('| skeleton | joints | missing | extra | parent mismatches | hips height (m) | thigh | shin | upper arm | forearm | torso |');
  p('|---|---|---|---|---|---|---|---|---|---|---|');
  for (const [k, c] of Object.entries(R.compat)) {
    const r = c.ratios;
    p(`| ${k} | ${c.joints} | ${c.missing.length ? c.missing.join(', ') : 0} | ${c.extra.length ? c.extra.join(', ') : 0} | ${c.parentMismatch.length || 0} | ${f(c.hipHeight, 2)} | ${f(r['thigh_l>calf_l'], 2)} | ${f(r['calf_l>foot_l'], 2)} | ${f(r['upperarm_l>lowerarm_l'], 2)} | ${f(r['lowerarm_l>hand_l'], 2)} | ${f(r['pelvis>neck_01'], 2)} |`);
  }
  p();
  p('Limb columns: bone length relative to the UAL2 mannequin (1.00 = same).');
  p();

  const gameplay = new Set(Object.values(R.gameplay).flat());
  const byName = new Map(R.clips.map((c) => [c.name, c]));
  p('## 2. Gameplay clips in detail (on the UAL2 mannequin)');
  p();
  p('Root motion, contacts and sliding are measured in world space with the root-motion file (`UAL2_RM.glb`). Speed (feet) is the');
  p('planted-foot sweep speed along the travel direction on the in-place file (what `Gait.ts` measures in game); the phase is where');
  p('the left foot lands (normalised); a blend between loops needs matching phases. Slide is the planted foot\'s speed over the');
  p('ground (touchdown and lift-off frames excluded); entry is the reference pose the first frame is closest to.');
  p();
  for (const [group, names] of Object.entries(R.gameplay)) {
    p(`### ${group}`);
    p();
    p('| clip | s | seam ° / jump | travel m | speed RM / feet m/s | heading ° | hips yaw ° | turn ° | L touchdown (RM / feet) | contact L/R | shuffle L/R | slide med / p90 cm/s | max slide cm | lowest joint m | wrist bend L/R ° | wrist twist L/R ° | knees rev | fastest joint °/s | entry (deg) | flags |');
    p('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
    for (const n of names) {
      const c = byName.get(n);
      if (!c) { p(`| ${n} | missing |`); continue; }
      const m = c.rootMotion, ft = c.feet, h = c.hands;
      const e = c.transition[c.nearestEntry].start;
      p(`| ${n}${c.isNew ? ' ★' : ''} | ${f(c.duration, 2)} | ${c.seam ? `${f(c.seam.max, 2)} / ×${f(c.seam.velocity)}` : '–'} | ${f(m.dist, 2)} | ${f(m.speed, 2)} / ${f(c.gait?.speed, 2)} | ${f(m.heading, 0)} | ${f(m.hipsYaw, 0)} | ${f(m.turn, 0)} | ${f(ft.l.touchdown, 2)} / ${f(c.gait?.phase, 2)} | ${f(ft.l.share, 2)} / ${f(ft.r.share, 2)} | ${f(ft.l.lowFast, 2)} / ${f(ft.r.lowFast, 2)} | ${f(Math.max(ft.l.slideMed, ft.r.slideMed))} / ${f(Math.max(ft.l.slideP90, ft.r.slideP90))} | ${f(Math.max(ft.l.slideDistMax, ft.r.slideDistMax))} | ${f(c.heights.lowest, 2)} (${c.heights.lowestBone}) | ${f(h.l.bend, 0)} / ${f(h.r.bend, 0)} | ${f(h.l.twist, 0)} / ${f(h.r.twist, 0)} | ${c.kneesReversed} | ${c.maxJointSpeed} (${c.maxJointSpeedBone}) | ${c.nearestEntry} (${f(e.deg)}) | ${flags(c).join('; ')} |`);
    }
    p();
  }
  const sp = byName.get('Zombie_Spawn');
  if (sp) {
    p(`Zombie_Spawn hips height over the clip (every 10%): ${sp.heights.hipsCurve.join(', ')} m; the head clears the ground at ${f(sp.heights.headAboveGround, 2)} of the clip, both feet at ${f(sp.heights.feetAboveGround, 2)}.`);
    p();
  }

  p('## 3. Retargeted onto the game\'s skeletons');
  p();
  p('Each clip above, retargeted with `retargetClips` (src/game/Rig.ts, A_TPose reference; survivors with the hand twist references');
  p('the game uses) and measured with `Gait.ts` on each body. Ranges are min – max over the targets of that kind.');
  p('Speed ratio = foot speed on that body / on the mannequin (longer legs stride further). RM speed = the mannequin\'s root-motion');
  p('speed x this body\'s hips height / the mannequin\'s (the root-motion calibration); it should match the foot speed. Lift (loops) =');
  p('how far the hips must rise for the lowest foot to sit on the ground (> 3 cm means the pose sinks on that body). Lowest joint =');
  p('the lowest any body joint gets (negative: below the floor, e.g. emerging from the ground).');
  p();
  const kinds = { zombie: Object.keys(R.retarget).filter((k) => k.startsWith('zombie:')), survivor: Object.keys(R.retarget).filter((k) => k.startsWith('survivor:')) };
  const range = (vals, d = 2) => { const v = vals.filter((x) => typeof x === 'number'); return v.length ? `${f(Math.min(...v), d)} – ${f(Math.max(...v), d)}` : '–'; };
  for (const [kind, keys] of Object.entries(kinds)) {
    p(`### On the ${keys.length} ${kind}s`);
    p();
    p('| clip | foot speed m/s | RM speed m/s | speed ratio | slip | left-foot phase (feet) | lift m | lowest joint m | wrist bend change ° (max L/R) | knees reversed (frames) |');
    p('|---|---|---|---|---|---|---|---|---|---|');
    for (const n of [...gameplay]) {
      const rows = keys.map((k) => R.retarget[k][n]).filter(Boolean);
      if (!rows.length) continue;
      p(`| ${n} | ${range(rows.map((r) => r.speed))} | ${range(rows.map((r) => r.rmSpeed))} | ${range(rows.map((r) => r.speedRatio))} | ${range(rows.map((r) => r.slip))} | ${range(rows.map((r) => r.phase))} | ${range(rows.map((r) => r.lift), 3)} | ${range(rows.map((r) => r.lowest), 2)} | ${range(rows.map((r) => Math.max(r.hands.l.bend, r.hands.r.bend)), 0)} | ${range(rows.map((r) => r.kneesReversed), 0)} |`);
    }
    p();
    p('Per body (worst over these clips):');
    p();
    p('| body | max lift m (loops) | max wrist bend change ° | knees reversed (frames) | median slip (loops) |');
    p('|---|---|---|---|---|');
    for (const k of keys) {
      const rows = Object.values(R.retarget[k]);
      const slips = rows.map((r) => r.slip).filter((x) => typeof x === 'number').sort((a, b) => a - b);
      p(`| ${k.split(':')[1]} | ${f(Math.max(...rows.map((r) => r.lift ?? 0)), 3)} | ${f(Math.max(...rows.map((r) => Math.max(r.hands.l.bend, r.hands.r.bend))), 0)} | ${rows.reduce((a, r) => a + r.kneesReversed, 0)} | ${f(slips[Math.floor(slips.length / 2)], 2)} |`);
    }
    p();
  }

  p('## 4. Full catalog (134 clips)');
  p();
  p('★ = new in the Source tier. Travel and speed from root motion. Flags use the thresholds in `scripts/anim/ual2-report.mjs`.');
  p();
  p('| clip | category | s | loop seam ° | travel m | speed m/s | heading ° | slide p90 cm/s | flags | planned use |');
  p('|---|---|---|---|---|---|---|---|---|---|');
  for (const c of R.clips) {
    const m = c.rootMotion;
    p(`| ${c.name}${c.isNew ? ' ★' : ''} | ${c.category} | ${f(c.duration, 2)} | ${c.seam ? f(c.seam.max, 2) : '–'} | ${f(m.dist, 2)} | ${f(m.speed, 2)} | ${f(m.heading, 0)} | ${f(Math.max(c.feet.l.slideP90, c.feet.r.slideP90))} | ${flags(c).join('; ')} | ${c.use ?? ''} |`);
  }
  p();
  return L.join('\n') + '\n';
}
