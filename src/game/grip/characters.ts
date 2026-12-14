import type { Finger, Hand } from './types';

/**
 * How to find a character's arm and finger bones. Everything else the grip system needs (palm frames, finger
 * axes, arm lengths) is measured from the skeleton itself, so a new character only needs these names.
 * Names are as three.js sees them (it drops characters like ':' from glTF node names).
 */
export interface HandRigDef {
  arms: Record<Hand, { upper: string; lower: string; hand: string }>;
  /** Matches one finger joint (1 = knuckle .. 3 = tip joint). */
  finger: (hand: Hand, finger: Finger, joint: 1 | 2 | 3) => RegExp;
  /** Distance from the hand bone's axis to the palm skin, as a fraction of the wrist-to-knuckle length. */
  palmDepth?: number;
  /**
   * The rig's rest pose has curled fingers (a relaxed fist, as Mixamo toon rigs ship): measure each finger joint's
   * rest bend and take it out, so a finger pose of 0 degrees means a straight finger on every character.
   */
  straightFingers?: boolean;
  /**
   * Largest turn (degrees) of the bone above each upper arm, the clavicle, toward a palm socket the arm would reach
   * only with an almost straight elbow: the shoulder comes forward as a shooter's does, so the elbow keeps a bend.
   * Third-person bodies only; first-person arms are placed from their palms and never need it. 0 or unset: off.
   */
  clavicleReach?: number;
}

export interface CharacterDef {
  id: string;
  name: string;
  rig: HandRigDef;
  /**
   * Weapon size per weapon for this character's third-person body. Stylised proportions need it: oversized hands
   * want a bigger pistol grip, short arms a shorter long gun, so the grips keep believable proportions and reach.
   */
  weaponScale?: Record<string, number>;
}

const FP_FINGER: Record<Finger, string> = { thumb: 'thumb', index: 'point', middle: 'middle', ring: 'ring', pinky: 'pink' };

/**
 * First-person rigs. Third-person bodies are the playable survivors: their hand rigs live in survivors.ts (SkeletonDef).
 */
export const CHARACTERS: Record<string, CharacterDef> = {
  /** First-person arms (DJMaesen). */
  fpArms: {
    id: 'fpArms', name: 'First-person arms',
    rig: {
      arms: {
        right: { upper: 'R_arm_025', lower: 'R_elbow_026', hand: 'R_wrist_027' },
        left: { upper: 'L_arm_02', lower: 'L_elbow_03', hand: 'L_wrist_04' },
      },
      finger: (h, f, j) => new RegExp(`^${h === 'right' ? 'R' : 'L'}_${FP_FINGER[f]}${j}_\\d+$`),
      palmDepth: 0.15,
    },
  },
};
