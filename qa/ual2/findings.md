## Conclusions

**Compatibility: drop-in.** All 134 clips (91 new) use the same 65-joint skeleton as UAL1, UAL2 Standard, the 15 zombies and
the 4 survivors: same joint names and hierarchy (the one "parent mismatch" is the `root` joint's parent, the armature node,
which nothing animates). The UAL2 rest pose equals UAL1's within 0.05°. The 43 clips shared with the Standard tier are
identical key for key. Every gameplay clip retargets onto all 19 bodies with the game's own `retargetClips`: no knee bends
backward in any frame, and the wrist bend on each body follows the source within a few degrees.

**Proportions decide speed.** Zombie legs are 0.73 to 1.08 times the mannequin's, the survivors' 1.02 to 1.06. Zombie arm bones
are short (0.44 to 0.95), as noted before. Foot speed on a body = mannequin foot speed x hips-height ratio, within 1 to 3%
(median) of each body's own measurement and at worst 11% (Zombie_Run_R on one body). That is the root-motion calibration
used in game. It replaces measuring shuffling loops on every body, where `Gait.ts` is unreliable: the left-foot phase of
Zombie_Walk_Bwd_L ranges from 0.00 to 0.80 across bodies because the swinging foot never leaves the ground.

**The 8 directions are authored in sync.** Every directional walk and run is 1.33 s (runs 0.73 s), and the root-motion
touchdown of the left foot is at 0.00 to 0.08 of the cycle in all of them. They blend on one shared stride phase. The diagonal
clips are the forward / backward loop with the hips turned 45° (identical foot statistics); the side-steps turn the hips about
20°. So the forward diagonals add nothing over the forward loop with a hips yaw, which `PlayerModel` already does and which
keeps each zombie's own mocap forward style.

**Root motion and feet disagree in a few clips.** The authored travel is 20 to 50% off the feet in Walk_Bwd (1.05 vs 1.28 m/s),
Walk_R (0.60 vs 0.71), Zombie_Walk_Bwd_L/R (1.33 vs 1.01-1.03), Zombie_Run_L (2.04 vs 1.63) and Zombie_Run_R (2.32 vs
1.55, the planted foot slides 1.1 m/s in its own root motion). Played in place at the foot speed, as the game does, they do not
slide; their root motion is used for direction only.

### Verdicts

| group | clips | verdict | notes |
|---|---|---|---|
| zombie side-steps / backing off | Zombie_Walk_L, _R, _Bwd, _Bwd_L, _Bwd_R | **ship** | seams ≤ 0.05°; speeds on zombies L/R 0.53-0.86, Bwd 0.87-1.28 m/s; shuffle (foot low and moving) up to 61% of frames on the back diagonals, so FootLock's speed gate matters |
| zombie forward diagonals | Zombie_Walk_Fwd_L/R, Zombie_Run_Fwd_L/R | not shipped | hips-turned forward loops; the mocap forward style + hips yaw does the same and keeps each zombie's gait |
| runner side-runs | Zombie_Run_L, _R | **ship, with fixes** | Run_L: 9.7° head seam (closed at load); both use foot speed (1.2-1.8 m/s on zombies), not root motion |
| runner run / back-run | Zombie_Run_Fwd, _Bwd (+ diagonals) | not shipped | clean but 3.2-4.3 m/s: faster than the game's runners (mocap Run, 2.1-2.7 m/s), and backing off at 4 m/s looks wrong; runners back off with the walk set |
| zombie spawn | Zombie_Spawn | **ship** | starts underground: hips at -0.85 m, feet 1.6 m below the floor; head clears at 32% (0.9 s), both feet at 62% (1.76 s); ends 3° from Zombie_Idle. Ground constraint and foot locking stay off until 62%; dirt burst from 25 to 65% |
| zombie bite | Zombie_Bite | **ship for comparison** | 1.5 s, starts and ends at Zombie_Idle (0.4°), feet planted, no travel; the custom lunge-grab-bite travels and grabs. Compared in the motion booth before it replaces anything |
| survivor strafe / backpedal | Walk_L, Walk_R, Walk_Bwd | **ship** | seams ≤ 0.04° (Walk_L: a 4.4x velocity jump in the toe at the seam, invisible); on survivors L/R 0.73-0.77, Bwd 1.30-1.36 m/s |
| survivor diagonals | Walk_Fwd_L/R, Walk_Bwd_L/R | not shipped | hips-turned; PlayerModel's leg yaw over Walk / Walk_Bwd gives the same |
| bandage | Bandage_Loop | **ship** | 0.67 s loop, seam 0.13°, feet planted, 24° from idle (0.25 s crossfade) |
| knockdown / recovery | IdleToLay, KipUp (+ Hit_Knockback, LayToIdle already in game for zombies) | **ship** | Hit_Knockback: 3 m back at 3.6 m/s (the zombies' knock velocity, 3 m/s, matches); KipUp: wrists 118-120° (palms flat, pushing off the ground: a real pose at the limit, watched in the booth), exits 0.1° from idle |
| airborne hits | LiftAir_* | not shipped yet | arm flails at 2450-2500°/s (impact), no throw mechanic to drive them |
| transformation | MonsterTransformation | **ship** | starts and ends at the human idle (1°): a convulsion that returns to standing, not an end pose as a zombie; wrists twist 94° (clawing). Game over plays it, then crossfades to Zombie_Idle (32° apart) |
| melee | Melee_Knee, Melee_Uppercut (Melee_Hook already in game for zombies) | **ship** | punches peak at 2400-2850°/s (normal for strikes); Melee_Knee travels 1.29 m forward in its root motion, so the game moves the body with it instead of kneeing in place |
| turning | Turn180_L/R | not shipped | in place, feet planted; the existing turn-in-place steps already cover it |
| out of scope | 39 sword / shield / bow, 10 farming / fishing / gathering, 17 traversal, misc idles | not shipped | no matching gameplay system |

### How it ships

- One production file, `public/assets/models/anim/ual2_clips.glb`: the skeleton on a one-triangle skinned stand-in, only the
  clips above, constant rest-value tracks dropped, resampled and meshopt-compressed (`scripts/anim/extract-ual2.mjs`, the list
  in `scripts/anim/ual2-ship.mjs`). About 25 KB per clip, loaded once and retargeted per body at load time with `Rig.ts`, as the
  survivors already do. Retargeting from it matches retargeting from the 21 MB source within 0.09°. Baking the same clips into
  each of the 15 zombie files would cost 15 times as much.
- Source assets stay in the library (`library/animations/quaternius_universal-animation-library-2-source_cc0/`: UAL2.glb,
  UAL2_RM.glb, blender/UAL2.blend, blender/root_motion_toggle.py).
- The calibration table (speed, heading, phase per clip) is generated from the root-motion file and shipped as data.
- Existing mocap loops, gait profiles, injury styles, FootLock, ZombieMotion and LOD stay as they are: directional clips blend
  in under the forward style only when the AI moves a zombie off its facing.

### Integration status (validated in the labs)

| # | improvement | status | where | validation |
|---|---|---|---|---|
| 1 | eight-way zombie locomotion | done | Zombies.ts (AI: separation, flank round a blocker, back off after a swing, circle while the swing recovers), ZombieMotion legYaw, DirectionalBlend | zombie lab `engage`: 0 lock releases (baseline 8), planted share 0.47-0.62; crowd/injury scenes match the committed code within 0.02 |
| 2 | survivor strafe / backpedal | done (walking pace) | PlayerModel `directional()` | anim lab: backward 13.1 → 2.4 cm/s, ADS backpedal 11.7 → 3.6; jog-speed strafes keep the leg-yaw scheme (UAL2 has no jogging side-steps) |
| 3 | root-motion gait calibration | done for loops | ual2Calibration.ts, `ual2Speed` | motion booth direction mode: 0-90° slide halved by the velocity-consistent blend; 0 slide with FootLock |
| 4 | Zombie_Spawn | done | `RiseMode 'emerge'`, Level.emergePoint (beside rubble), Effects.emerge, Game.spawnOne | zombie lab `emerge`: head clears at 0.26-0.31, feet at 0.59-0.68 of the clip; posed at spawn (no pop at far LOD); 0 drift, 0 releases |
| 5 | Zombie_Bite vs custom attack | kept the custom attack | — | booth: Bite's hands reach 0.33-0.38 m at waist height (0.72-0.91 m) vs Attack_Lunge 0.83-1.15 m at chest height; Zombie_Scratch matches Attack_Scratch within 2-4 cm (same motion). Neither ships |
| 6 | bandage | done | Player.bandage (35 hp over 2 s), PlayerModel upper-body gesture | anim lab `bandage`: legs keep walking, gun away above 35%, a shot brings it back for 0.8 s; no added slide (control run identical) |
| 7 | survivor knockdown / recovery | proposed, not built | — | changes combat (control loss, first-person camera); needs a decision |
| 8 | monster transformation | done (third person) | PlayerModel `transformOnDeath`; a blast death keeps Death01 | anim lab `death`: hands over to Zombie_Idle at 82% over ~0.6 s; 0 slide |
| 9 | heavy melee | done for brutes | BRUTE_ATTACKS: Melee_Uppercut (fist at chin height at 0.6-0.7, 1.0-1.1 m reach) | zombie lab `engage`: brutes mix lunges and uppercuts, 0 releases. Not Attack_Hook (= Melee_Hook: 32 cm/s slide, ends 0.3 m ahead). Survivor melee needs a key binding: proposed |

Shipped file: 15 clips + A_TPose, 450 KB (`ual2_clips.glb`).
