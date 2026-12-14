// The playable survivors: one registry entry per character. Everything the select screen shows and everything a
// class changes in play comes from here. To add a fifth survivor: rig it with scripts/blender/rig_survivor.py, add it
// to scripts/import-assets.mjs, and add an entry to SURVIVORS (and optionally a grips.json character block).
import type { HandRigDef } from './grip/characters';
import { PLAYER } from './config';

/**
 * What a class changes, as multipliers on the base game (1 = no change). Every field is read by gameplay code:
 * Player (health, damage taken, speed, stamina), Weapons (damage, reload, recoil) and Game (pickups).
 */
export interface Modifiers {
  maxHealth: number;
  /** Damage the player takes. */
  damageTaken: number;
  /** Walk and sprint speed. */
  moveSpeed: number;
  staminaMax: number;
  staminaRegen: number;
  /** Weapon damage per hit. */
  damage: number;
  /** Reload duration (below 1 is faster). */
  reloadTime: number;
  /** Camera kick per shot. */
  recoil: number;
  /** Ammo from ammo boxes. */
  ammoPickup: number;
  /** Health from medkits. */
  medkitHeal: number;
}

export const BASE_MODS: Modifiers = {
  maxHealth: 1, damageTaken: 1, moveSpeed: 1, staminaMax: 1, staminaRegen: 1,
  damage: 1, reloadTime: 1, recoil: 1, ammoPickup: 1, medkitHeal: 1,
};

/** A gameplay system a passive depends on. A passive whose system is not in the game is shown locked and does nothing. */
export type GameSystem = 'generator';
/** Systems that exist in this build. */
export const AVAILABLE_SYSTEMS: ReadonlySet<GameSystem> = new Set<GameSystem>([]);

export interface Passive {
  name: string;
  text: string;
  /** Present only when the passive needs a system: until AVAILABLE_SYSTEMS has it, it is locked. */
  requires?: GameSystem;
}

/** Bone names the third-person body needs, beyond the hand rig. */
export interface SkeletonDef {
  body: Record<'hips' | 'spine' | 'spine1' | 'spine2' | 'neck' | 'head', string>;
  hands: HandRigDef;
  /** Target bone -> source (UAL) bone, for retargeting the shared clips. */
  retarget: Record<string, string>;
  /** [target, source] hips, and left/right upper arms (used to check both skeletons face the same way). */
  hips: [string, string];
  arms: [[string, string], [string, string]];
  /** Left and right ankle bones, for measuring the locomotion loops (see Gait.ts). */
  feet: [string, string];
  /** Left and right toe (ball) bones, for the ground-contact check. */
  toes: [string, string];
  /** Roll references for the retarget (see retargetClips): target bone -> [joint a, joint b, weight]. */
  twist?: Record<string, [string, string, number?]>;
  /** Aim points for the retarget (see retargetClips): target bone -> joints whose mean it points at, instead of its first child. */
  aim?: Record<string, string[]>;
}

/** UAL clip names a survivor plays. Locomotion and death come from UAL1 (models/player/ual1.glb). */
export interface AnimationSet {
  idle: string; walk: string; jog: string; sprint: string; jump: string; death: string;
  /** Take-off and landing around the jump loop. */
  jumpStart: string; jumpLand: string;
  /** Character select: the pose it holds on the stage, and the beat it plays when confirmed. */
  selectIdle: string;
  ready: string;
}

export interface SurvivorDef {
  id: string;
  /** Shown as the survivor's name. Class titles only: the models are based on real people, so no invented names. */
  name: string;
  className: string;
  /** One line about the role, shown under the name. */
  tagline: string;
  /** Short role description (about the class, not the person). */
  bio: string;
  /** Full LOD (desktop, select screen) and lite LOD (touch, low quality). */
  model: string;
  modelLite: string;
  portrait: string;
  mods: Partial<Modifiers>;
  passives: Passive[];
  skeleton: SkeletonDef;
  animations: AnimationSet;
  /** Character key in grip/grips.json (per-character grip overrides); falls back to the base profiles. */
  grip: string;
  /** Per-weapon scale of the third-person gun (1 for real-world proportions). */
  weaponScale?: Partial<Record<string, number>>;
  /** Uniform scale applied to the model (the rigged files are in metres). */
  scale: number;
  /** The model's forward axis is +Z; the game's is -Z. */
  yaw: number;
  /** Character select camera framing: eye height and distance of the full-body shot, and the face close-up height. */
  camera: { height: number; distance: number; face: number };
}

const UAL_FINGER = { thumb: 'thumb', index: 'index', middle: 'middle', ring: 'ring', pinky: 'pinky' } as const;
const UAL_BONES = [
  'root', 'pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head',
  ...['l', 'r'].flatMap((s) => [
    `clavicle_${s}`, `upperarm_${s}`, `lowerarm_${s}`, `hand_${s}`, `thigh_${s}`, `calf_${s}`, `foot_${s}`, `ball_${s}`,
    ...Object.values(UAL_FINGER).flatMap((f) => [1, 2, 3].map((j) => `${f}_0${j}_${s}`)),
  ]),
];

/** Survivors rigged by rig_survivor.py share the UAL skeleton (joints moved to fit each body, names kept). */
export const UAL_SKELETON: SkeletonDef = {
  body: { hips: 'pelvis', spine: 'spine_01', spine1: 'spine_02', spine2: 'spine_03', neck: 'neck_01', head: 'Head' },
  hands: {
    arms: {
      right: { upper: 'upperarm_r', lower: 'lowerarm_r', hand: 'hand_r' },
      left: { upper: 'upperarm_l', lower: 'lowerarm_l', hand: 'hand_l' },
    },
    finger: (h, f, j) => new RegExp(`^${UAL_FINGER[f]}_0${j}_${h === 'right' ? 'r' : 'l'}$`),
    palmDepth: 0.22,
    clavicleReach: 20,
  },
  retarget: Object.fromEntries(UAL_BONES.map((b) => [b, b])),
  hips: ['pelvis', 'pelvis'],
  arms: [['upperarm_l', 'upperarm_l'], ['upperarm_r', 'upperarm_r']],
  feet: ['foot_l', 'foot_r'],
  toes: ['ball_l', 'ball_r'],
  // The Meshy bodies were modelled with palms facing the thighs; the UAL rest has them facing down. Direction-only
  // alignment kept that 50-70 degree turn in every clip (fingers curling sideways). The knuckle line (index -> pinky)
  // fixes the roll of the hand and fingers; the forearm takes half of it so the wrist does not wring.
  twist: Object.fromEntries(['l', 'r'].flatMap((s) => {
    const ref: [string, string] = [`index_01_${s}`, `pinky_01_${s}`];
    return [
      [`lowerarm_${s}`, [...ref, 0.5]],
      [`hand_${s}`, ref],
      ...Object.values(UAL_FINGER).flatMap((f) => [1, 2, 3].map((j) => [`${f}_0${j}_${s}`, ref])),
    ];
  })),
  // A hand's first mapped child is the thumb: aimed at it, every clip turned the hand ~30 degrees (palm and wrist).
  // The middle knuckle is the hand's long axis (third metacarpal); the knuckle line above still sets its roll.
  aim: { hand_l: ['middle_01_l'], hand_r: ['middle_01_r'] },
};

const UAL_ANIMS: AnimationSet = {
  idle: 'Idle_Loop', walk: 'Walk_Loop', jog: 'Jog_Fwd_Loop', sprint: 'Sprint_Loop', jump: 'Jump_Loop', death: 'Death01',
  jumpStart: 'Jump_Start', jumpLand: 'Jump_Land',
  selectIdle: 'Idle_Loop', ready: 'Yes',
};

const meshy = (file: string) => ({
  model: `models/survivors/${file}.glb`, modelLite: `models/survivors/${file}_lite.glb`, portrait: `ui/survivors/${file}.webp`,
  skeleton: UAL_SKELETON, scale: 1, yaw: Math.PI, camera: { height: 1.2, distance: 5.4, face: 1.68 },
});

export const SURVIVORS: SurvivorDef[] = [
  {
    id: 'engineer', name: 'The Engineer', className: 'Engineer', grip: 'engineer',
    tagline: 'Keeps the last lights burning',
    bio: 'Knows every breaker, cable run and fuel line in the district. Wastes nothing: a box of rounds goes further in these hands.',
    // V2: joints fitted to the mesh and re-skinned, as the Defender's (qa/m3-survivor-refit; v1 kept as orange_hoodie.glb)
    ...meshy('orange_hoodie'),
    model: 'models/survivors/orange_hoodie_v2.glb', modelLite: 'models/survivors/orange_hoodie_v2_lite.glb',
    mods: { ammoPickup: 1.5, medkitHeal: 1.3 },
    passives: [
      { name: 'Scavenger', text: 'Ammo boxes give +50% ammo, medkits heal +30%.' },
      { name: 'Field Repairs', text: 'Repairs generators 40% faster.', requires: 'generator' },
    ],
    animations: { ...UAL_ANIMS, selectIdle: 'Idle_FoldArms_Loop' },
  },
  {
    id: 'defender', name: 'The Defender', className: 'Defender', grip: 'defender',
    tagline: 'Holds the line when it breaks',
    bio: 'Stands between the horde and everyone else. Heavier on the feet, but takes a beating that would drop anyone else.',
    // V2: the same body and 65-bone skeleton with its joints fitted to the mesh and re-skinned
    // (scripts/blender/refit_survivor.py; v1 kept as plaid_jacket.glb). The portrait is unchanged.
    ...meshy('plaid_jacket'),
    model: 'models/survivors/plaid_jacket_v2.glb', modelLite: 'models/survivors/plaid_jacket_v2_lite.glb',
    mods: { maxHealth: 1.3, damageTaken: 0.85, moveSpeed: 0.95 },
    passives: [
      { name: 'Hardened', text: '+30% maximum health.' },
      { name: 'Braced', text: 'Takes 15% less damage from every source.' },
    ],
    animations: { ...UAL_ANIMS, selectIdle: 'Idle_FoldArms_Loop' },
  },
  {
    id: 'fighter', name: 'The Fighter', className: 'Fighter', grip: 'fighter',
    tagline: 'Never caught with an empty mag',
    bio: 'Fast hands and steady aim. Reloads before the last shell hits the ground and makes every round count.',
    // V2: joints fitted to the mesh and re-skinned, as the Defender's (qa/m3-survivor-refit; v1 kept as field_jacket.glb)
    ...meshy('field_jacket'),
    model: 'models/survivors/field_jacket_v2.glb', modelLite: 'models/survivors/field_jacket_v2_lite.glb',
    mods: { reloadTime: 0.75, damage: 1.1, recoil: 0.85 },
    passives: [
      { name: 'Quick Hands', text: 'Reloads 25% faster.' },
      { name: 'Efficient', text: '+10% weapon damage, 15% less recoil.' },
    ],
    animations: { ...UAL_ANIMS },
  },
  {
    id: 'scout', name: 'The Scout', className: 'Scout', grip: 'scout',
    tagline: 'First in, last caught',
    bio: 'Travels light and runs the streets nobody else will. Outpaces the runners, but cannot soak up as much punishment.',
    // V2: joints fitted to the mesh and re-skinned, as the Defender's (qa/m3-survivor-refit; v1 kept as grey_hoodie.glb)
    ...meshy('grey_hoodie'),
    model: 'models/survivors/grey_hoodie_v2.glb', modelLite: 'models/survivors/grey_hoodie_v2_lite.glb',
    mods: { moveSpeed: 1.12, staminaMax: 1.4, staminaRegen: 1.3, maxHealth: 0.9 },
    passives: [
      { name: 'Fleet-footed', text: '+12% movement speed.' },
      { name: 'Second Wind', text: '+40% stamina, recovers 30% faster.' },
    ],
    animations: { ...UAL_ANIMS },
  },
];

export const DEFAULT_SURVIVOR = 'defender';
const KEY = 'lld.survivor';

export function survivorById(id: string | null | undefined): SurvivorDef {
  return SURVIVORS.find((s) => s.id === id) ?? SURVIVORS.find((s) => s.id === DEFAULT_SURVIVOR)!;
}

export function loadSelectedSurvivor(): SurvivorDef {
  try { return survivorById(localStorage.getItem(KEY)); } catch { return survivorById(null); }
}

export function saveSelectedSurvivor(id: string) {
  try { localStorage.setItem(KEY, id); } catch { /* private mode: selection lasts for this session only */ }
}

export function isPassiveActive(p: Passive) { return !p.requires || AVAILABLE_SYSTEMS.has(p.requires); }

/** The class's multipliers on top of the base game. */
export function resolveMods(def: SurvivorDef): Modifiers {
  return { ...BASE_MODS, ...def.mods };
}

/** The numbers the select screen shows, computed from the same values gameplay uses. */
export function survivorStats(def: SurvivorDef) {
  const m = resolveMods(def);
  return [
    { label: 'Health', value: Math.round(PLAYER.maxHealth * m.maxHealth), unit: '', decimals: 0, k: (m.maxHealth / m.damageTaken - 0.6) / 1.1 },
    { label: 'Stamina', value: PLAYER.staminaMax * m.staminaMax, unit: 's', decimals: 1, k: (m.staminaMax * Math.sqrt(m.staminaRegen) - 0.6) / 1.1 },
    { label: 'Speed', value: PLAYER.walkSpeed * m.moveSpeed, unit: 'm/s', decimals: 1, k: (m.moveSpeed - 0.8) / 0.4 },
    { label: 'Damage', value: Math.round(m.damage * 100), unit: '%', decimals: 0, k: (m.damage / Math.sqrt(m.recoil) - 0.8) / 0.45 },
    { label: 'Reload', value: Math.round(100 / m.reloadTime), unit: '%', decimals: 0, k: (1 / m.reloadTime - 0.8) / 0.6 },
  ].map((s) => ({ ...s, k: Math.min(1, Math.max(0.05, s.k)) }));
}
