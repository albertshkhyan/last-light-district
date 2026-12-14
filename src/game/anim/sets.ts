/**
 * Which UAL2 clips each kind of body uses (all of them ship in models/anim/ual2_clips.glb; see scripts/anim/ual2-ship.mjs).
 * The forward loop of every directional set is the body's own (a zombie's mocap style, a survivor's UAL1 walk); UAL2
 * adds the side-steps and backing off. The runs' own back loops are 4 m/s (qa/ual2/AUDIT.md), so runners back off
 * with the walking set.
 */
import type { DirectionalSet } from './DirectionalBlend';

export const ZOMBIE_WALK_DIRS: Omit<DirectionalSet, 'F'> = {
  L: 'Zombie_Walk_L_Loop', R: 'Zombie_Walk_R_Loop', B: 'Zombie_Walk_Bwd_Loop', BL: 'Zombie_Walk_Bwd_L_Loop', BR: 'Zombie_Walk_Bwd_R_Loop',
};
export const ZOMBIE_RUN_DIRS: Omit<DirectionalSet, 'F'> = {
  L: 'Zombie_Run_L_Loop', R: 'Zombie_Run_R_Loop', B: 'Zombie_Walk_Bwd_Loop', BL: 'Zombie_Walk_Bwd_L_Loop', BR: 'Zombie_Walk_Bwd_R_Loop',
};
/** Survivors at walking speed: real side-steps and backpedal (the diagonals are the leg yaw over these). */
export const SURVIVOR_WALK_DIRS: Omit<DirectionalSet, 'F'> = { L: 'Walk_L_Loop', R: 'Walk_R_Loop', B: 'Walk_Bwd_Loop' };

/** A zombie clawing its way up out of the ground (an emerging spawn). */
export const ZOMBIE_EMERGE = 'Zombie_Spawn';
/** UAL2 clips retargeted onto every zombie at load. */
export const ZOMBIE_UAL2 = [...new Set([...Object.values(ZOMBIE_WALK_DIRS), ...Object.values(ZOMBIE_RUN_DIRS), ZOMBIE_EMERGE])] as string[];
/** Survivors bandaging a wound (upper body, over whatever the legs are doing). */
export const SURVIVOR_BANDAGE = 'Bandage_Loop';
/** Game over to the horde: the survivor convulses and turns (it ends at the human idle), then stands as a zombie. */
export const SURVIVOR_TURN = { transform: 'MonsterTransformation', after: 'Zombie_Idle_Loop' } as const;
/** Brutes' heavy swing (retargeted onto the brute models only). */
export const BRUTE_UAL2 = ['Melee_Uppercut'];
/** UAL2 clips retargeted onto every survivor at load. */
export const SURVIVOR_UAL2 = [...Object.values(SURVIVOR_WALK_DIRS), SURVIVOR_BANDAGE, SURVIVOR_TURN.transform, SURVIVOR_TURN.after] as string[];
