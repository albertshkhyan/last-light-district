// The UAL2 clips that ship (public/assets/models/anim/ual2_clips.glb): only what gameplay plays. Add a clip here when a
// feature starts using it, then run scripts/anim/extract-ual2.mjs. A_TPose (the retarget reference) is always added.
export const UAL2_SHIP = [
  // 1. eight-direction zombie locomotion: side-steps and backing off (forward stays each zombie's mocap style)
  'Zombie_Walk_L_Loop', 'Zombie_Walk_R_Loop', 'Zombie_Walk_Bwd_Loop', 'Zombie_Walk_Bwd_L_Loop', 'Zombie_Walk_Bwd_R_Loop',
  'Zombie_Run_L_Loop', 'Zombie_Run_R_Loop',
  // 2. survivors: real side-steps and backpedal at walking pace (forward stays UAL1's walk)
  'Walk_L_Loop', 'Walk_R_Loop', 'Walk_Bwd_Loop',
  // 4. zombies clawing up out of the ground (the old Rise, a get-up from lying down, stays for knockdowns)
  'Zombie_Spawn',
  // 6. survivors bandaging a wound (a medkit heals over the gesture)
  'Bandage_Loop',
  // 8. game over in third person: the survivor turns, then stands as one of them
  'MonsterTransformation', 'Zombie_Idle_Loop',
  // 9. brutes' heavy swing
  'Melee_Uppercut',
];
