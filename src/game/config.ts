// All tunable game data lives here.

export type WeaponId = 'pistol' | 'shotgun' | 'rifle';

export interface WeaponDef {
  id: WeaponId;
  name: string;
  model: string;
  /** Overall length of the viewmodel in metres after normalisation. */
  length: number;
  /** Flip the model 180° around Y if its muzzle points backwards after auto-orientation. */
  flip: boolean;
  /** Camera-space hip position of the model centre. */
  hip: [number, number, number];
  /** Camera-space aim-down-sights position; y is derived from the model's sight line. */
  ads: [number, number, number];
  damage: number;
  pellets: number;
  /** Seconds between shots. */
  fireInterval: number;
  auto: boolean;
  magSize: number;
  /** Starting reserve ammo; Infinity = never runs out. */
  reserve: number;
  maxReserve: number;
  /** Seconds for a full reload, or per shell when shellReload is true. */
  reloadTime: number;
  shellReload: boolean;
  /** Base spread in radians (hip). */
  spread: number;
  adsSpread: number;
  /** Camera kick per shot (radians). */
  recoil: number;
  range: number;
  headshotMult: number;
  /** Zombies are pushed back / staggered when a single hit deals at least this much. */
  staggerDamage: number;
  sounds: string[];
  reloadSound: string;
  unlockWave: number;
  /** First-person arms: wrist targets as fractions of the viewmodel's bounding box (0..1 on x, y, z; z=0 is the muzzle end). */
  gripR: [number, number, number];
  gripL: [number, number, number];
  /**
   * Hand orientation in the viewmodel's space (-Z is down the barrel): the first three numbers are the direction from
   * the wrist to the knuckles, the last three the knuckle line from index finger to little finger.
   */
  handR: [number, number, number, number, number, number];
  handL: [number, number, number, number, number, number];
  /** Finger curl (radians per joint) for the right and left hand. */
  curl: [number, number];
  /** Position of the arms rig origin in the viewmodel's space, and its scale. */
  armsPos: [number, number, number];
  armsScale: number;
}

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  pistol: {
    id: 'pistol', name: '9mm Sidearm', model: 'models/weapons/pistol.glb', length: 0.2, flip: true,
    hip: [0.12, -0.105, -0.4], ads: [0, 0, -0.3],
    damage: 34, pellets: 1, fireInterval: 0.16, auto: false, magSize: 12, reserve: Infinity, maxReserve: Infinity,
    reloadTime: 1.35, shellReload: false, spread: 0.012, adsSpread: 0.002, recoil: 0.018, range: 120,
    headshotMult: 3.0, staggerDamage: 90,
    sounds: ['pistol_1', 'pistol_2', 'pistol_3'], reloadSound: 'reload_pistol', unlockWave: 1,
    gripR: [1.2, 0.27, 1.2], gripL: [-0.3, 0.2, 1.15], handR: [0, 0.2, -1, 0, -1, 0.3], handL: [0.6, 0.1, -1, 0, -1, 0.3], curl: [0.8, 0.8],
    armsPos: [-0.13, -0.14, 0.2], armsScale: 0.009,
  },
  shotgun: {
    id: 'shotgun', name: 'Combat Shotgun', model: 'models/weapons/shotgun.glb', length: 0.95, flip: true,
    hip: [0.24, -0.23, -0.66], ads: [0, 0, -0.64],
    damage: 18, pellets: 9, fireInterval: 0.85, auto: false, magSize: 6, reserve: 18, maxReserve: 42,
    reloadTime: 0.5, shellReload: true, spread: 0.06, adsSpread: 0.045, recoil: 0.07, range: 45,
    headshotMult: 1.8, staggerDamage: 40,
    sounds: ['shotgun_1', 'shotgun_2'], reloadSound: 'reload_shell', unlockWave: 2,
    gripR: [0.84, 0.2, 0.82], gripL: [-0.3, 0.08, 0.3], handR: [0, 0.2, -1, 0, -1, 0.3], handL: [1, 0.45, -0.2, 0, 0, 1], curl: [0.8, 0.9],
    armsPos: [-0.16, -0.16, 0.16], armsScale: 0.014,
  },
  rifle: {
    id: 'rifle', name: 'Assault Rifle', model: 'models/weapons/rifle.glb', length: 0.85, flip: false,
    hip: [0.22, -0.22, -0.6], ads: [0, 0, -0.52],
    damage: 30, pellets: 1, fireInterval: 0.095, auto: true, magSize: 30, reserve: 90, maxReserve: 240,
    reloadTime: 2.2, shellReload: false, spread: 0.022, adsSpread: 0.006, recoil: 0.013, range: 150,
    headshotMult: 2.2, staggerDamage: 60,
    sounds: ['rifle_1', 'rifle_2', 'rifle_3', 'rifle_4'], reloadSound: 'reload_rifle', unlockWave: 4,
    gripR: [0.84, 0.25, 0.74], gripL: [-0.3, 0.15, 0.35], handR: [0, 0.2, -1, 0, -1, 0.3], handL: [1, 0.45, -0.2, 0, 0, 1], curl: [0.8, 0.9],
    armsPos: [-0.16, -0.16, 0.12], armsScale: 0.014,
  },
};

export const WEAPON_ORDER: WeaponId[] = ['pistol', 'shotgun', 'rifle'];

export type ZombieKind = 'walker' | 'runner' | 'brute';

export interface ZombieKindDef {
  kind: ZombieKind;
  models: string[];
  health: number;
  speed: [number, number];
  /** Locomotion clip and the ground speed (m/s) it was authored for. */
  moveClip: 'Walk' | 'Run' | 'Sprint';
  clipSpeed: number;
  damage: number;
  attackRange: number;
  attackInterval: number;
  scale: number;
  score: number;
  /** Chance a non-lethal hit makes it flinch. */
  flinchChance: number;
}

export const ZOMBIE_KINDS: Record<ZombieKind, ZombieKindDef> = {
  walker: {
    kind: 'walker',
    models: ['02_police', '07_hoodie', '08_doctor', '13_nurse', '14_hardhat', '01_schoolgirl', '09_soldier', '15_schoolgirl_b'],
    health: 100, speed: [1.1, 1.7], moveClip: 'Walk', clipSpeed: 1.25, damage: 14, attackRange: 1.35, attackInterval: 1.5,
    scale: 1, score: 100, flinchChance: 0.7,
  },
  runner: {
    kind: 'runner',
    models: ['05_punk', '06_ghost_girl', '03_clown', '11_tentacle'],
    health: 70, speed: [4.0, 4.8], moveClip: 'Run', clipSpeed: 3.6, damage: 10, attackRange: 1.3, attackInterval: 1.1,
    scale: 1, score: 150, flinchChance: 0.5,
  },
  brute: {
    kind: 'brute',
    models: ['04_fat_brute', '10_hulk', '12_beast'],
    health: 520, speed: [1.7, 2.0], moveClip: 'Walk', clipSpeed: 1.25, damage: 34, attackRange: 1.8, attackInterval: 2.0,
    scale: 1.15, score: 400, flinchChance: 0.08,
  },
};

/** Models loaded before the first wave; the rest stream in while you play. */
export const PRELOAD_ZOMBIES = ['02_police', '07_hoodie', '08_doctor', '13_nurse', '05_punk', '04_fat_brute'];

export const PLAYER = {
  maxHealth: 100,
  height: 1.7,
  radius: 0.35,
  walkSpeed: 4.2,
  sprintSpeed: 7.0,
  adsSpeedMult: 0.55,
  jumpSpeed: 5.2,
  gravity: 16,
  staminaMax: 4,
  staminaRegen: 0.8,
  regenDelay: 5,
  regenRate: 4,
};

export interface WavePlan {
  total: number;
  maxAlive: number;
  spawnInterval: number;
  runnerShare: number;
  brutes: number;
  healthMult: number;
  speedMult: number;
}

export function wavePlan(n: number): WavePlan {
  return {
    // about 20% more than before the mocap walks: most walkers now shamble at 0.5-0.8 m/s instead of 1.1-1.7
    total: Math.round((6 + n * 4 + Math.max(0, n - 5) * 2) * 1.2),
    maxAlive: Math.min(Math.round((8 + n * 2) * 1.2), 26),
    spawnInterval: Math.max(0.45, 1.6 - n * 0.1),
    runnerShare: n < 2 ? 0 : Math.min(0.12 + n * 0.03, 0.4),
    brutes: n < 4 ? 0 : Math.floor((n - 2) / 2),
    healthMult: 1 + (n - 1) * 0.08,
    speedMult: 1 + Math.min((n - 1) * 0.025, 0.3),
  };
}

export const WAVE_BREAK = 10;
export const DROP_CHANCE = { ammo: 0.16, medkit: 0.07 };
