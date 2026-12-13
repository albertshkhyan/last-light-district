/**
 * Zombie locomotion variation: a catalogue of movement styles and a deterministic per-zombie profile.
 *
 * Every style is one of the zombie's three authored loops (Walk, Run, Sprint) plus a procedural layer described by a
 * Style (see ZombieMotion), or the procedural crawl. A zombie's profile is drawn once, at spawn, from a seeded random
 * generator: the same seed always gives the same zombie, and nothing is re-randomised per frame. Injuries change the
 * style a zombie moves with (blended over time), never its profile.
 */
import type { ZombieKind } from '../config';

export type VariantId =
  | 'walk' | 'limp_l' | 'limp_r' | 'drag_l' | 'drag_r' | 'hunched' | 'stagger' | 'arms_forward' | 'arms_down'
  | 'broken_arm_l' | 'broken_arm_r' | 'twitch' | 'aggressive' | 'heavy' | 'run' | 'unstable_run' | 'feral_sprint' | 'crawl';

export type BaseClip = 'Walk' | 'Run' | 'Sprint';

/** Procedural layer parameters. 0 everywhere = the authored clip as it is. Angles in radians. */
export interface Style {
  /** Speed relative to the zombie's own speed. */
  pace: number;
  /** Forward lean of the whole torso. */
  lean: number;
  /** Spine flexion (split over the three spine joints), with the neck extended to keep the eyes forward. */
  hunch: number;
  /** 0..1 pull of the arms toward reaching forward. */
  reach: number;
  /** 0..1 pull of the arms toward hanging limp (suppresses the clip's arm swing). */
  hang: number;
  /** 0..1 limp; side +1 = left leg hurt, -1 = right. */
  limp: number; limpSide: number;
  /** 0..1 dragged foot (stiff leg trailing, toes on the ground). */
  drag: number; dragSide: number;
  /** 0..1 broken arm hanging dead and twisted. */
  broken: number; brokenSide: number;
  /** Side-to-side sway of hips and torso (rad), and how often it stumbles (per second). */
  sway: number; stumble: number;
  /** 0..1 twitch: sudden jerks of the head, shoulders and arms. */
  twitch: number;
  /** 0..1 heavy: wider stance, rolling torso, sunk shoulders. */
  heavy: number;
  /** Heading wobble (rad) of the path itself: staggering zombies weave. */
  weave: number;
}

export const NEUTRAL: Style = {
  pace: 1, lean: 0, hunch: 0, reach: 0, hang: 0, limp: 0, limpSide: 1, drag: 0, dragSide: 1, broken: 0, brokenSide: 1,
  sway: 0, stumble: 0, twitch: 0, heavy: 0, weave: 0,
};

export interface VariantDef { base: BaseClip | null; style: Partial<Style>; label: string }

const D = (deg: number) => (deg * Math.PI) / 180;

/** The catalogue. `base: null` is the procedural crawl. */
export const VARIANTS: Record<VariantId, VariantDef> = {
  walk: { base: 'Walk', label: 'standard walk', style: {} },
  limp_l: { base: 'Walk', label: 'left-leg limp', style: { pace: 0.8, limp: 1, limpSide: 1 } },
  limp_r: { base: 'Walk', label: 'right-leg limp', style: { pace: 0.8, limp: 1, limpSide: -1 } },
  drag_l: { base: 'Walk', label: 'dragging left foot', style: { pace: 0.65, drag: 1, dragSide: 1, lean: D(6) } },
  drag_r: { base: 'Walk', label: 'dragging right foot', style: { pace: 0.65, drag: 1, dragSide: -1, lean: D(6) } },
  hunched: { base: 'Walk', label: 'hunched walk', style: { pace: 0.9, hunch: D(20), hang: 0.5 } },
  stagger: { base: 'Walk', label: 'staggering walk', style: { pace: 0.85, sway: D(9), stumble: 0.35, weave: D(14) } },
  arms_forward: { base: 'Walk', label: 'arms-forward walk', style: { reach: 0.85, lean: D(5) } },
  arms_down: { base: 'Walk', label: 'arms-down walk', style: { hang: 0.9, hunch: D(4) } },
  broken_arm_l: { base: 'Walk', label: 'broken left arm', style: { broken: 1, brokenSide: 1, lean: D(4) } },
  broken_arm_r: { base: 'Walk', label: 'broken right arm', style: { broken: 1, brokenSide: -1, lean: D(4) } },
  twitch: { base: 'Walk', label: 'twitching walk', style: { twitch: 1 } },
  aggressive: { base: 'Walk', label: 'aggressive walk', style: { pace: 1.25, lean: D(9), reach: 0.55, hunch: D(4) } },
  heavy: { base: 'Walk', label: 'heavy walk', style: { pace: 0.9, heavy: 1, hunch: D(6), hang: 0.35 } },
  run: { base: 'Run', label: 'standard run', style: {} },
  unstable_run: { base: 'Run', label: 'unstable run', style: { sway: D(8), stumble: 0.5, weave: D(10), lean: D(6) } },
  feral_sprint: { base: 'Sprint', label: 'feral sprint', style: { lean: D(14), hunch: D(8), pace: 1.1 } },
  crawl: { base: null, label: 'crawl', style: { pace: 1 } },
};

/** Which styles each kind can be born with, and how likely each is. Runners never limp; brutes are heavy. */
const POOL: Record<ZombieKind, [VariantId, number][]> = {
  walker: [
    ['walk', 3], ['limp_l', 1], ['limp_r', 1], ['drag_l', 0.6], ['drag_r', 0.6], ['hunched', 1.2], ['stagger', 1.2],
    ['arms_forward', 1.4], ['arms_down', 1.2], ['broken_arm_l', 0.6], ['broken_arm_r', 0.6], ['twitch', 0.9], ['aggressive', 0.9],
  ],
  runner: [['run', 1.5], ['unstable_run', 2], ['feral_sprint', 1.5]],
  brute: [['heavy', 3], ['hunched', 1], ['aggressive', 0.6]],
};

/** Per-zombie constants, drawn once at spawn. */
export interface ZombieProfile {
  seed: number;
  variant: VariantId;
  /** Stride phase offset (0..1): two zombies with the same clip never step together. */
  phase: number;
  /** Speed multiplier on top of the kind's speed. */
  speedMul: number;
  /** Constant posture: forward lean (rad), head tilt (roll) and pitch (rad), one shoulder higher (rad, signed). */
  lean: number; headTilt: number; headPitch: number; shoulder: number;
  /** Arm swing kept from the clip (0.4..1; the rest hangs). */
  armSwing: number;
  /** Stride length relative to the clip (0.88..1.12); cadence follows so the feet stay planted. */
  stride: number;
  /** Background twitchiness (0..0.35) on top of the style's. */
  twitch: number;
}

/** Small, fast, seedable generator (mulberry32). */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Integer hash of a few numbers (for seeds and deterministic event schedules). */
export function hash(...n: number[]) {
  let h = 0x811c9dc5;
  for (const x of n) { h ^= Math.floor(x) | 0; h = Math.imul(h, 0x01000193); h ^= h >>> 13; }
  return h >>> 0;
}

export function makeProfile(seed: number, kind: ZombieKind, force?: VariantId): ZombieProfile {
  const r = rng(seed);
  const pool = POOL[kind];
  let variant: VariantId = pool[0][0];
  if (force) variant = force;
  else {
    const total = pool.reduce((a, [, w]) => a + w, 0);
    let x = r() * total;
    for (const [v, w] of pool) { if ((x -= w) <= 0) { variant = v; break; } }
  }
  const span = (lo: number, hi: number) => lo + (hi - lo) * r();
  return {
    seed, variant,
    phase: r(),
    speedMul: span(0.88, 1.12),
    // the authored zombie loops already stoop: the profile only nudges it either way
    lean: D(span(-6, 6)),
    headTilt: D(span(-14, 14)),
    headPitch: D(span(-8, 12)),
    shoulder: D(span(-9, 9)),
    armSwing: span(0.4, 1),
    stride: span(0.88, 1.12),
    twitch: r() < 0.3 ? span(0.1, 0.35) : 0,
  };
}

/** Injury states, from the combat system. */
export type Injury = 'healthy' | 'injured' | 'leg_l' | 'leg_r' | 'arm_l' | 'arm_r' | 'critical' | 'knocked_down' | 'crawling';

/** What a zombie's body has taken so far (hit counts per region, health fraction). */
export interface Wounds { legL: number; legR: number; armL: number; armR: number; hp: number; down: boolean }

/**
 * The style a zombie moves with: its born variant with its injuries laid over. A hurt leg limps (a second wound on
 * it drags the foot); both legs gone, it crawls; a hurt arm hangs broken; low health staggers.
 */
export function styleFor(variant: VariantId, w: Wounds): { base: BaseClip | null; style: Style; injury: Injury; label: string } {
  const v = VARIANTS[variant];
  const s: Style = { ...NEUTRAL, ...v.style };
  let injury: Injury = 'healthy';
  let label = v.label;
  if (variant === 'crawl' || (w.legL >= 2 && w.legR >= 2) || (w.legL + w.legR >= 3 && w.hp < 0.5)) {
    return { base: null, style: { ...NEUTRAL, ...VARIANTS.crawl.style }, injury: 'crawling', label: 'crawl (legs gone)' };
  }
  const leg = w.legL > w.legR ? 1 : w.legR > w.legL ? -1 : 0;
  const legHits = Math.max(w.legL, w.legR);
  if (leg && v.base !== 'Sprint' && v.base !== 'Run') {
    const which = leg > 0 ? 'left' : 'right';
    if (legHits >= 2) { s.drag = 1; s.dragSide = leg; s.limp = 0; s.pace = Math.min(s.pace, 0.6); label += ` + dragging ${which} foot`; }
    else { s.limp = Math.max(s.limp, 1); s.limpSide = leg; s.pace = Math.min(s.pace, 0.78); label += ` + ${which}-leg limp`; }
    injury = leg > 0 ? 'leg_l' : 'leg_r';
  } else if (leg) {
    // a running zombie with a hurt leg slows to an unstable, lurching run
    s.sway = Math.max(s.sway, D(9)); s.stumble = Math.max(s.stumble, 0.6); s.pace = Math.min(s.pace, 0.75);
    injury = leg > 0 ? 'leg_l' : 'leg_r';
    label += ' + lurching';
  }
  const arm = w.armL > w.armR ? 1 : w.armR > w.armL ? -1 : 0;
  if (arm) {
    s.broken = 1; s.brokenSide = arm;
    if (injury === 'healthy') injury = arm > 0 ? 'arm_l' : 'arm_r';
    label += ` + broken ${arm > 0 ? 'left' : 'right'} arm`;
  }
  if (w.hp < 0.25) {
    s.sway = Math.max(s.sway, D(8)); s.stumble = Math.max(s.stumble, 0.4); s.weave = Math.max(s.weave, D(10));
    s.pace *= 0.85;
    injury = 'critical';
    label += ' (critical)';
  } else if (w.hp < 0.6 && injury === 'healthy') {
    s.sway = Math.max(s.sway, D(4));
    injury = 'injured';
  }
  if (w.down) injury = 'knocked_down';
  return { base: v.base, style: s, injury, label };
}
