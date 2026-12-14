// What each Universal Animation Library 2 [Source] clip is, and what Last Light District could use it for.
// Shared by the audit (scripts/anim/audit-ual2.mjs) and the motion booth (src/lab/motionBooth.ts reads ual2-catalog.json).

/** Clip groups the game has a use for, by integration step; these are retargeted onto every zombie and survivor. */
export const UAL2_GAMEPLAY = {
  zombieLocomotion: ['Zombie_Idle_Loop', 'Zombie_Walk_Fwd_Loop', 'Zombie_Walk_Fwd_L_Loop', 'Zombie_Walk_Fwd_R_Loop', 'Zombie_Walk_L_Loop',
    'Zombie_Walk_R_Loop', 'Zombie_Walk_Bwd_Loop', 'Zombie_Walk_Bwd_L_Loop', 'Zombie_Walk_Bwd_R_Loop',
    'Zombie_Run_Fwd_Loop', 'Zombie_Run_Fwd_L_Loop', 'Zombie_Run_Fwd_R_Loop', 'Zombie_Run_L_Loop', 'Zombie_Run_R_Loop',
    'Zombie_Run_Bwd_Loop', 'Zombie_Run_Bwd_L_Loop', 'Zombie_Run_Bwd_R_Loop'],
  survivorStrafe: ['Walk_Fwd_Loop', 'Walk_Fwd_L_Loop', 'Walk_Fwd_R_Loop', 'Walk_L_Loop', 'Walk_R_Loop', 'Walk_Bwd_Loop', 'Walk_Bwd_L_Loop', 'Walk_Bwd_R_Loop'],
  zombieSpawn: ['Zombie_Spawn'],
  zombieAttack: ['Zombie_Bite', 'Zombie_Scratch'],
  bandage: ['Bandage_Loop'],
  knockdown: ['Hit_Knockback', 'IdleToLay', 'LayToIdle', 'KipUp', 'LiftAir_Hit_L', 'LiftAir_Hit_R', 'LiftAir_Fall_Impact'],
  transformation: ['MonsterTransformation'],
  melee: ['Melee_Hook', 'Melee_Hook_Rec', 'Melee_Knee', 'Melee_Knee_Rec', 'Melee_Uppercut', 'Melee_Combo'],
  turning: ['Turn180_L', 'Turn180_R'],
};

export function ual2Category(n) {
  if (n === 'A_TPose') return 'reference pose';
  if (/^Zombie_(Walk|Run)_/.test(n)) return 'zombie directional locomotion';
  if (/^Zombie_/.test(n)) return 'zombie action';
  if (n === 'MonsterTransformation') return 'transformation';
  if (/^Walk_(Fwd|Bwd|L|R)/.test(n)) return 'directional walk';
  if (/^(Hit_Knockback|IdleToLay|LayToIdle|KipUp|LiftAir)/.test(n)) return 'knockdown / airborne / recovery';
  if (/^Melee_/.test(n)) return 'unarmed melee';
  if (n === 'Bandage_Loop') return 'healing';
  if (/^Turn180/.test(n)) return 'turn in place';
  if (/^(ClimbUp|GetOffWall|SafetyVault|StepUp|WallRun|NinjaJump|DoubleJump|JogToFlip|Slide_)/.test(n)) return 'traversal';
  if (/^(Sword|Shield|Idle_Shield|Sprint_Shield|Bow)_/.test(n)) return 'sword / shield / bow';
  if (/^(Farm|Fish|Mining|TreeChopping)/.test(n)) return 'farming / fishing / gathering';
  if (/^(Idle_|Yes$|Surprise$)/.test(n)) return 'idle / gesture';
  return 'interaction / carry / throw';
}

/** Specific gameplay uses (clips not listed have no planned use; see the category). */
export const UAL2_USE = {
  Zombie_Idle_Loop: 'zombie idle (already baked as part of the zombie rig set)',
  Zombie_Walk_Fwd_Loop: 'zombie walk forward: the hub of the 8-way blend (existing mocap walks stay the forward styles)',
  Zombie_Walk_Fwd_L_Loop: 'zombie walk, forward-left diagonal (circling, side-stepping around obstacles and the horde)',
  Zombie_Walk_Fwd_R_Loop: 'zombie walk, forward-right diagonal',
  Zombie_Walk_L_Loop: 'zombie side-step left (separation, flanking, circling the player)',
  Zombie_Walk_R_Loop: 'zombie side-step right',
  Zombie_Walk_Bwd_Loop: 'zombie backing off (after a shove, when crowded, while facing the player)',
  Zombie_Walk_Bwd_L_Loop: 'zombie back-left diagonal',
  Zombie_Walk_Bwd_R_Loop: 'zombie back-right diagonal',
  Zombie_Run_Fwd_Loop: 'runner run forward (8-way hub for runners)',
  Zombie_Run_Fwd_L_Loop: 'runner run, forward-left (curving charges)',
  Zombie_Run_Fwd_R_Loop: 'runner run, forward-right',
  Zombie_Run_L_Loop: 'runner strafe left (flanking)',
  Zombie_Run_R_Loop: 'runner strafe right',
  Zombie_Run_Bwd_Loop: 'runner backing off',
  Zombie_Run_Bwd_L_Loop: 'runner back-left',
  Zombie_Run_Bwd_R_Loop: 'runner back-right',
  Zombie_Spawn: 'climbing out of the ground: wave entrance at open ground points (replaces Rise/LayToIdle for ground spawns)',
  Zombie_Bite: 'standing bite attack: compare with the custom lunge-grab-bite (Attack_Lunge / Attack_Lunge_M)',
  Zombie_Scratch: 'already in game as Attack_Scratch',
  MonsterTransformation: 'a human turning: player death / game over, or an infected survivor event',
  Walk_Fwd_Loop: 'survivor directional walk hub (aiming / slow movement)',
  Walk_Fwd_L_Loop: 'survivor walk forward-left', Walk_Fwd_R_Loop: 'survivor walk forward-right',
  Walk_L_Loop: 'survivor strafe left', Walk_R_Loop: 'survivor strafe right',
  Walk_Bwd_Loop: 'survivor backpedal', Walk_Bwd_L_Loop: 'survivor back-left', Walk_Bwd_R_Loop: 'survivor back-right',
  Bandage_Loop: 'survivor using a medkit (heal over time instead of an instant pickup heal)',
  Hit_Knockback: 'heavy hit (zombies already have it); survivor knocked down by a brute',
  IdleToLay: 'going down (survivor knockdown; zombie playing dead before a rise)',
  LayToIdle: 'getting up (zombies already have it as Rise)',
  KipUp: 'fast get-up for the survivor after a knockdown',
  LiftAir_Hit_L: 'hit while airborne, left (brute swat)', LiftAir_Hit_R: 'hit while airborne, right',
  LiftAir_Fall_Impact: 'landing flat after being thrown (brute slam)',
  Melee_Hook: 'survivor shove / punch (zombies already have it as Attack_Hook)', Melee_Hook_Rec: 'recovery after the hook',
  Melee_Knee: 'survivor knee to a grabbing zombie (break a grab)', Melee_Knee_Rec: 'recovery after the knee',
  Melee_Uppercut: 'survivor heavy melee', Melee_Combo: 'survivor melee chain',
  Turn180_L: 'turn on the spot (zombie or survivor reversing)', Turn180_R: 'turn on the spot, right',
  Surprise: 'character select / spotting reaction', Idle_FoldArms_Loop: 'already in game (select screen)', Yes: 'already in game (select confirm)',
  Idle_No_Loop: 'already in game (select screen)', Consume: 'already in game as Eat',
  A_TPose: 'retarget reference frame (required by every retarget)',
};
