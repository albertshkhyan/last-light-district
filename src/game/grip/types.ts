// Grip profile data. Positions are metres and rotations quaternions [x, y, z, w], in the weapon's own space:
// the normalised viewmodel space built by buildViewmodel (barrel along -Z, model centred, +Y up, +X right).

export type Hand = 'right' | 'left';
export type Finger = 'thumb' | 'index' | 'middle' | 'ring' | 'pinky';
export const FINGERS: Finger[] = ['thumb', 'index', 'middle', 'ring', 'pinky'];
export const HANDS: Hand[] = ['right', 'left'];

/**
 * Where a palm goes on the weapon. The palm frame's +X runs from the wrist to the middle knuckle,
 * +Z is the palm normal pointing into the grip, +Y = Z × X.
 */
export interface Socket {
  pos: [number, number, number];
  rot: [number, number, number, number];
}

/**
 * Per joint [flexion, abduction] in degrees: + flexion curls toward the palm, + abduction spreads toward the thumb side.
 * The thumb's base joint differs: + flexion sweeps it across the palm (opposition), + abduction swings it toward the fingers.
 */
export type FingerPose = [number, number][];
export type HandPose = Record<Finger, FingerPose>;

export interface WeaponGrip {
  sockets: Record<Hand, Socket>;
  /** Support-hand socket at the peak of a reload (mag well, loading port). */
  reload: Socket;
  fingers: Record<Hand, HandPose>;
  /** Support-hand fingers at the peak of a reload. */
  reloadFingers: HandPose;
  /** Elbow pole direction in the body's frame (+X right, +Y up, +Z back), per arm. */
  elbows: Record<Hand, [number, number, number]>;
  /**
   * Where the right palm sits relative to the right shoulder: a direction in the aim frame and a fraction of
   * the arm's length. Weapons are placed from this, so every body proportion gets a reachable grip.
   */
  hold: Hold;
  /**
   * First-person arms: each shoulder is placed from its own palm the same way, in the weapon's steady frame (no recoil),
   * so the arms always reach. `scale` multiplies the character's first-person arm scale for this weapon.
   */
  fp: { scale: number } & Record<Hand, Hold>;
}

export interface Hold {
  dir: [number, number, number];
  reach: number;
  /** Third person: degrees the upper body turns toward the shooting side (bladed long-gun stance); the head turns back. */
  torso?: number;
}

/** Any subset of a weapon grip, for per-character overrides. */
export type GripOverride = {
  sockets?: Partial<Record<Hand, Socket>>;
  reload?: Socket;
  fingers?: Partial<Record<Hand, Partial<HandPose>>>;
  reloadFingers?: Partial<HandPose>;
  elbows?: Partial<Record<Hand, [number, number, number]>>;
  hold?: Partial<Hold>;
  fp?: { scale?: number } & Partial<Record<Hand, Hold>>;
};

export interface CharacterGrip {
  /** Nudges the computed palm centre, metres in the palm frame. */
  palm?: Partial<Record<Hand, [number, number, number]>>;
  weapons?: Record<string, GripOverride>;
}

export interface GripFile {
  version: 1;
  weapons: Record<string, WeaponGrip>;
  characters: Record<string, CharacterGrip>;
}

/** A weapon grip with a character's overrides and palm nudges applied. */
export interface ResolvedGrip extends WeaponGrip {
  palm: Record<Hand, [number, number, number]>;
}
