# Universal Animation Library 2 [Source]: animation audit and compatibility report

Generated 2026-12-13 20:26 UTC by `scripts/anim/audit-ual2.mjs` from `~/Downloads/last-light-district-assets/library/animations/quaternius_universal-animation-library-2-source_cc0`. Every number is in `qa/ual2/audit.json`.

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

## 1. Skeleton compatibility

UAL2 [Source] has **134 clips**; **91** are new (not in the Standard tier). The 43 shared clips are identical, key for key, to `UAL2_Standard.glb`.
Skeleton: 65 joints (35 body, 30 finger).

| skeleton | joints | missing | extra | parent mismatches | hips height (m) | thigh | shin | upper arm | forearm | torso |
|---|---|---|---|---|---|---|---|---|---|---|
| ual2_source | 65 | 0 | 0 | 0 | 0.92 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 |
| ual2_rm | 65 | 0 | 0 | 0 | 0.92 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 |
| ual2_standard | 65 | 0 | 0 | 0 | 0.92 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 |
| ual1 | 65 | 0 | 0 | 0 | 0.92 | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 |
| zombie:01_schoolgirl | 65 | 0 | 0 | 1 | 0.84 | 0.92 | 0.92 | 0.61 | 0.61 | 0.93 |
| zombie:02_police | 65 | 0 | 0 | 1 | 0.84 | 0.93 | 0.93 | 0.61 | 0.61 | 0.93 |
| zombie:03_clown | 65 | 0 | 0 | 1 | 0.81 | 0.89 | 0.89 | 0.70 | 0.70 | 0.91 |
| zombie:04_fat_brute | 65 | 0 | 0 | 1 | 0.94 | 1.04 | 1.04 | 0.74 | 0.74 | 1.04 |
| zombie:05_punk | 65 | 0 | 0 | 1 | 0.79 | 0.86 | 0.86 | 0.53 | 0.53 | 0.90 |
| zombie:06_ghost_girl | 65 | 0 | 0 | 1 | 0.83 | 0.90 | 0.90 | 0.54 | 0.54 | 0.92 |
| zombie:07_hoodie | 65 | 0 | 0 | 1 | 0.81 | 0.89 | 0.89 | 0.51 | 0.51 | 0.91 |
| zombie:08_doctor | 65 | 0 | 0 | 1 | 0.79 | 0.86 | 0.86 | 0.44 | 0.44 | 0.90 |
| zombie:09_soldier | 65 | 0 | 0 | 1 | 0.86 | 0.94 | 0.94 | 0.56 | 0.56 | 0.95 |
| zombie:10_hulk | 65 | 0 | 0 | 1 | 0.95 | 1.08 | 1.08 | 0.95 | 0.95 | 1.05 |
| zombie:11_tentacle | 65 | 0 | 0 | 1 | 0.71 | 0.80 | 0.80 | 0.67 | 0.67 | 0.85 |
| zombie:12_beast | 65 | 0 | 0 | 1 | 0.67 | 0.73 | 0.73 | 0.51 | 0.51 | 0.82 |
| zombie:13_nurse | 65 | 0 | 0 | 1 | 0.83 | 0.92 | 0.92 | 0.49 | 0.49 | 0.92 |
| zombie:14_hardhat | 65 | 0 | 0 | 1 | 0.83 | 0.91 | 0.91 | 0.47 | 0.47 | 0.92 |
| zombie:15_schoolgirl_b | 65 | 0 | 0 | 1 | 0.85 | 0.93 | 0.93 | 0.53 | 0.53 | 0.94 |
| survivor:orange_hoodie | 65 | 0 | 0 | 1 | 0.93 | 1.02 | 1.02 | 0.81 | 0.81 | 1.02 |
| survivor:plaid_jacket | 65 | 0 | 0 | 1 | 0.95 | 1.04 | 1.04 | 0.85 | 0.85 | 1.04 |
| survivor:field_jacket | 65 | 0 | 0 | 1 | 0.97 | 1.06 | 1.06 | 0.93 | 0.93 | 1.05 |
| survivor:grey_hoodie | 65 | 0 | 0 | 1 | 0.97 | 1.05 | 1.05 | 0.88 | 0.88 | 1.05 |

Limb columns: bone length relative to the UAL2 mannequin (1.00 = same).

## 2. Gameplay clips in detail (on the UAL2 mannequin)

Root motion, contacts and sliding are measured in world space with the root-motion file (`UAL2_RM.glb`). Speed (feet) is the
planted-foot sweep speed along the travel direction on the in-place file (what `Gait.ts` measures in game); the phase is where
the left foot lands (normalised); a blend between loops needs matching phases. Slide is the planted foot's speed over the
ground (touchdown and lift-off frames excluded); entry is the reference pose the first frame is closest to.

### zombieLocomotion

| clip | s | seam ° / jump | travel m | speed RM / feet m/s | heading ° | hips yaw ° | turn ° | L touchdown (RM / feet) | contact L/R | shuffle L/R | slide med / p90 cm/s | max slide cm | lowest joint m | wrist bend L/R ° | wrist twist L/R ° | knees rev | fastest joint °/s | entry (deg) | flags |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Zombie_Idle_Loop | 1.33 | 1.27 / ×0.4 | 0.00 | 0.00 / – | – | 9 | 0 | 0.00 / – | 1.00 / 1.00 | 0.00 / 0.00 | 0.0 / 0.0 | 0.0 | 0.01 (ball_l) | 31 / 10 | 40 / 1 | 0 | 72 (hand_l) | zombie_idle (0.0) |  |
| Zombie_Walk_Fwd_Loop | 1.33 | 0.03 / ×0.8 | 1.40 | 1.05 / 1.04 | 0 | -1 | 0 | 0.00 / 0.95 | 0.59 / 0.49 | 0.07 / 0.51 | 7.2 / 42.6 | 26.1 | 0.00 (ball_r) | 46 / 35 | 63 / 5 | 0 | 668 (calf_r) | zombie_walk (0.0) | slide 42.6 cm/s |
| Zombie_Walk_Fwd_L_Loop ★ | 1.33 | 0.04 / ×0.8 | 1.41 | 1.06 / 1.04 | 45 | 44 | 0 | 0.00 / 0.95 | 0.59 / 0.49 | 0.07 / 0.51 | 8.2 / 43.5 | 26.8 | 0.00 (ball_r) | 46 / 35 | 63 / 5 | 0 | 738 (calf_r) | zombie_walk (4.5) | slide 43.5 cm/s |
| Zombie_Walk_Fwd_R_Loop ★ | 1.33 | 0.03 / ×0.8 | 1.41 | 1.06 / 1.04 | -45 | -46 | 0 | 0.00 / 0.95 | 0.59 / 0.49 | 0.07 / 0.51 | 8.2 / 43.5 | 26.8 | 0.00 (ball_r) | 46 / 35 | 63 / 5 | 0 | 675 (calf_r) | zombie_walk (2.7) | slide 43.5 cm/s |
| Zombie_Walk_L_Loop ★ | 1.33 | 0.05 / ×0.8 | 1.00 | 0.75 / 0.75 | 90 | 1 | 0 | 0.05 / 0.89 | 0.41 / 0.37 | 0.39 / 0.34 | 25.4 / 27.3 | 12.4 | 0.01 (ball_r) | 35 / 37 | 5 / 58 | 0 | 374 (calf_r) | zombie_walk (17.3) |  |
| Zombie_Walk_R_Loop ★ | 1.33 | 0.04 / ×1.5 | 1.00 | 0.75 / 0.77 | -90 | -1 | 0 | 0.08 / 0.94 | 0.39 / 0.41 | 0.32 / 0.39 | 29.7 / 31.2 | 14.1 | 0.01 (ball_l) | 46 / 35 | 63 / 5 | 0 | 367 (calf_l) | zombie_walk (20.6) | slide 31.2 cm/s |
| Zombie_Walk_Bwd_Loop ★ | 1.33 | 0.05 / ×1.0 | 1.60 | 1.20 / 1.19 | 180 | -4 | 0 | 0.08 / 0.92 | 0.46 / 0.41 | 0.20 / 0.44 | 16.3 / 34.1 | 25.5 | 0.01 (ball_r) | 36 / 19 | 40 / 3 | 0 | 284 (calf_l) | zombie_walk (22.2) | slide 34.1 cm/s |
| Zombie_Walk_Bwd_L_Loop ★ | 1.33 | 0.03 / ×1.3 | 1.77 | 1.33 / 1.01 | 135 | -48 | 0 | 0.08 / 0.74 | 0.39 / 0.39 | 0.61 / 0.61 | 13.8 / 36.3 | 9.7 | 0.00 (ball_r) | 36 / 19 | 63 / 3 | 0 | 373 (foot_l) | zombie_walk (23.3) | slide 36.3 cm/s |
| Zombie_Walk_Bwd_R_Loop ★ | 1.33 | 0.04 / ×2.5 | 1.77 | 1.33 / 1.03 | -135 | 32 | 0 | 0.08 / 0.77 | 0.37 / 0.39 | 0.61 / 0.61 | 13.8 / 36.3 | 9.6 | 0.00 (ball_r) | 36 / 19 | 63 / 3 | 0 | 290 (calf_r) | zombie_idle (26.1) | slide 36.3 cm/s |
| Zombie_Run_Fwd_Loop ★ | 0.73 | 0.04 / ×1.4 | 3.00 | 4.09 / 4.06 | 0 | 0 | 0 | 0.05 / 0.01 | 0.22 / 0.22 | 0.00 / 0.00 | 28.4 / 28.4 | 3.8 | 0.01 (ball_r) | 5 / 25 | 25 / 8 | 0 | 805 (calf_l) | walk (16.8) |  |
| Zombie_Run_Fwd_L_Loop ★ | 0.73 | 0.04 / ×1.4 | 2.83 | 3.86 / 4.06 | 45 | 45 | 0 | 0.05 / 0.01 | 0.22 / 0.22 | 0.00 / 0.00 | 15.9 / 15.9 | 1.5 | 0.01 (ball_r) | 5 / 25 | 25 / 8 | 0 | 805 (calf_l) | walk (17.7) |  |
| Zombie_Run_Fwd_R_Loop ★ | 0.73 | 0.04 / ×1.4 | 2.83 | 3.86 / 4.06 | -45 | -45 | 0 | 0.05 / 0.01 | 0.22 / 0.22 | 0.00 / 0.00 | 15.9 / 15.9 | 1.5 | 0.01 (ball_l) | 5 / 25 | 25 / 8 | 0 | 805 (calf_l) | walk (17.8) |  |
| Zombie_Run_L_Loop ★ | 0.73 | 9.65 / ×1.1 | 1.50 | 2.04 / 1.63 | 90 | 0 | 0 | 0.09 / 0.89 | 0.35 / 0.13 | 0.48 / 0.22 | 21.4 / 26.7 | 7.4 | 0.02 (ball_l) | 5 / 25 | 25 / 8 | 0 | 852 (calf_l) | walk (16.1) | seam 9.7° / jump ×1.1 (Head) |
| Zombie_Run_R_Loop ★ | 0.73 | 0.04 / ×1.8 | 1.70 | 2.32 / 1.55 | -90 | -4 | 0 | 0.14 / 0.99 | 0.26 / 0.35 | 0.35 / 0.48 | 108.4 / 114.8 | 19.0 | 0.01 (ball_l) | 25 / 5 | 8 / 25 | 0 | 1009 (calf_l) | zombie_walk (18.6) | slide 114.8 cm/s |
| Zombie_Run_Bwd_Loop ★ | 0.73 | 0.03 / ×1.9 | 3.00 | 4.09 / 4.09 | 180 | 4 | 0 | 0.27 / 0.27 | 0.22 / 0.22 | 0.00 / 0.00 | 28.4 / 28.4 | 3.8 | 0.01 (ball_l) | 5 / 25 | 25 / 8 | 0 | 824 (calf_l) | zombie_walk (18.2) |  |
| Zombie_Run_Bwd_L_Loop ★ | 0.73 | 0.03 / ×2.6 | 2.83 | 3.86 / 4.07 | 135 | -44 | 0 | 0.32 / 0.30 | 0.17 / 0.22 | 0.00 / 0.00 | 15.9 / 15.9 | 1.5 | 0.01 (ball_l) | 5 / 25 | 25 / 8 | 0 | 868 (calf_l) | zombie_walk (18.9) |  |
| Zombie_Run_Bwd_R_Loop ★ | 0.73 | 0.03 / ×2.9 | 2.83 | 3.86 / 4.03 | -135 | 46 | 0 | 0.23 / 0.24 | 0.26 / 0.26 | 0.00 / 0.00 | 0.1 / 15.9 | 4.0 | 0.01 (ball_l) | 5 / 25 | 25 / 8 | 0 | 868 (calf_l) | zombie_walk (20.5) |  |

### survivorStrafe

| clip | s | seam ° / jump | travel m | speed RM / feet m/s | heading ° | hips yaw ° | turn ° | L touchdown (RM / feet) | contact L/R | shuffle L/R | slide med / p90 cm/s | max slide cm | lowest joint m | wrist bend L/R ° | wrist twist L/R ° | knees rev | fastest joint °/s | entry (deg) | flags |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Walk_Fwd_Loop ★ | 1.33 | 0.04 / ×2.8 | 1.35 | 1.01 / 1.01 | 0 | 2 | 0 | 0.00 / 0.96 | 0.59 / 0.59 | 0.10 / 0.10 | 3.3 / 21.3 | 19.1 | 0.01 (ball_l) | 26 / 26 | 2 / 2 | 0 | 385 (calf_r) | walk (0.0) |  |
| Walk_Fwd_L_Loop ★ | 1.33 | 0.03 / ×2.8 | 1.41 | 1.06 / 1.01 | 45 | 47 | 0 | 0.00 / 0.96 | 0.59 / 0.56 | 0.10 / 0.12 | 8.1 / 16.5 | 21.7 | 0.01 (ball_l) | 26 / 26 | 2 / 2 | 0 | 385 (calf_r) | walk (2.9) |  |
| Walk_Fwd_R_Loop ★ | 1.33 | 0.03 / ×2.8 | 1.41 | 1.06 / 1.01 | -45 | -43 | 0 | 0.00 / 0.96 | 0.59 / 0.56 | 0.10 / 0.12 | 8.1 / 16.5 | 21.7 | 0.01 (ball_l) | 26 / 26 | 2 / 2 | 0 | 385 (calf_r) | walk (2.5) |  |
| Walk_L_Loop ★ | 1.33 | 0.03 / ×4.4 | 0.90 | 0.68 / 0.72 | 90 | -19 | 0 | 0.00 / 0.94 | 0.49 / 0.41 | 0.20 / 0.27 | 11.5 / 18.9 | 7.2 | 0.01 (ball_l) | 26 / 26 | 2 / 2 | 0 | 241 (foot_l) | idle (15.9) | seam 0.0° / jump ×4.4 (ball_l) |
| Walk_R_Loop ★ | 1.33 | 0.03 / ×2.3 | 0.80 | 0.60 / 0.71 | -90 | 21 | 0 | 0.05 / 0.93 | 0.41 / 0.51 | 0.27 / 0.17 | 13.9 / 24.0 | 8.2 | 0.01 (ball_r) | 26 / 26 | 2 / 2 | 0 | 153 (calf_r) | idle (17.6) |  |
| Walk_Bwd_Loop ★ | 1.33 | 0.03 / ×0.9 | 1.40 | 1.05 / 1.28 | 180 | -1 | 0 | 0.05 / 0.91 | 0.49 / 0.46 | 0.20 / 0.22 | 32.6 / 41.4 | 30.1 | 0.01 (ball_l) | 26 / 26 | 2 / 2 | 0 | 592 (calf_l) | idle (15.4) | slide 41.4 cm/s |
| Walk_Bwd_L_Loop ★ | 1.33 | 0.03 / ×0.9 | 1.84 | 1.38 / 1.28 | 135 | -46 | 0 | 0.08 / 0.91 | 0.41 / 0.41 | 0.27 / 0.27 | 9.1 / 25.3 | 24.0 | 0.01 (ball_l) | 26 / 26 | 2 / 2 | 0 | 592 (calf_l) | idle (14.1) |  |
| Walk_Bwd_R_Loop ★ | 1.33 | 0.04 / ×0.9 | 1.84 | 1.38 / 1.28 | -135 | 44 | 0 | 0.08 / 0.91 | 0.41 / 0.41 | 0.27 / 0.27 | 9.1 / 25.3 | 24.0 | 0.01 (ball_l) | 26 / 26 | 2 / 2 | 0 | 592 (calf_l) | walk (17.6) |  |

### zombieSpawn

| clip | s | seam ° / jump | travel m | speed RM / feet m/s | heading ° | hips yaw ° | turn ° | L touchdown (RM / feet) | contact L/R | shuffle L/R | slide med / p90 cm/s | max slide cm | lowest joint m | wrist bend L/R ° | wrist twist L/R ° | knees rev | fastest joint °/s | entry (deg) | flags |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Zombie_Spawn ★ | 2.83 | – | 0.00 | 0.00 / – | – | -13 | 22 | 0.00 / – | 0.07 / 0.13 | 0.00 / 0.00 | 9.4 / 13.0 | 1.6 | -1.64 (ball_r) | 46 / 60 | 101 / 72 | 0 | 1796 (calf_r) | idle (36.0) |  |

### zombieAttack

| clip | s | seam ° / jump | travel m | speed RM / feet m/s | heading ° | hips yaw ° | turn ° | L touchdown (RM / feet) | contact L/R | shuffle L/R | slide med / p90 cm/s | max slide cm | lowest joint m | wrist bend L/R ° | wrist twist L/R ° | knees rev | fastest joint °/s | entry (deg) | flags |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Zombie_Bite ★ | 1.50 | – | 0.00 | 0.00 / – | – | 9 | 0 | 0.11 / – | 0.76 / 1.00 | 0.24 / 0.00 | 0.0 / 0.0 | 0.0 | 0.01 (ball_l) | 27 / 10 | 40 / 1 | 0 | 1123 (thigh_l) | zombie_idle (0.4) |  |
| Zombie_Scratch | 1.80 | – | 0.00 | 0.00 / – | – | 9 | 0 | 0.11 / – | 0.73 / 1.00 | 0.27 / 0.00 | 0.0 / 0.0 | 1.2 | 0.01 (ball_l) | 33 / 50 | 40 / 35 | 0 | 1303 (upperarm_r) | zombie_idle (0.4) |  |

### bandage

| clip | s | seam ° / jump | travel m | speed RM / feet m/s | heading ° | hips yaw ° | turn ° | L touchdown (RM / feet) | contact L/R | shuffle L/R | slide med / p90 cm/s | max slide cm | lowest joint m | wrist bend L/R ° | wrist twist L/R ° | knees rev | fastest joint °/s | entry (deg) | flags |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Bandage_Loop ★ | 0.67 | 0.13 / ×1.0 | 0.00 | 0.00 / – | – | -13 | 0 | 0.00 / – | 1.00 / 1.00 | 0.00 / 0.00 | 0.0 / 0.0 | 0.0 | 0.01 (ball_l) | 26 / 24 | 4 / 46 | 0 | 480 (hand_r) | idle (24.3) |  |

### knockdown

| clip | s | seam ° / jump | travel m | speed RM / feet m/s | heading ° | hips yaw ° | turn ° | L touchdown (RM / feet) | contact L/R | shuffle L/R | slide med / p90 cm/s | max slide cm | lowest joint m | wrist bend L/R ° | wrist twist L/R ° | knees rev | fastest joint °/s | entry (deg) | flags |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Hit_Knockback | 0.83 | – | 3.00 | 3.60 / – | 180 | -12 | 10 | 0.72 / – | 0.31 / 0.31 | 0.04 / 0.04 | 73.2 / 79.9 | 13.3 | -0.04 (hand_l) | 13 / 17 | 9 / 13 | 0 | 1649 (upperarm_r) | zombie_idle (31.9) | slide 79.9 cm/s |
| IdleToLay ★ | 3.00 | – | 0.00 | 0.00 / – | – | -13 | 13 | 0.86 / – | 0.60 / 0.45 | 0.04 / 0.21 | 0.0 / 0.2 | 2.9 | 0.01 (lowerarm_r) | 29 / 24 | 3 / 40 | 0 | 627 (calf_l) | idle (0.3) |  |
| LayToIdle | 1.53 | – | 0.00 | 0.00 / – | – | 0 | -13 | 0.52 / – | 0.40 / 0.55 | 0.17 / 0.32 | 10.8 / 12.5 | 4.7 | -0.05 (lowerarm_l) | 90 / 50 | 68 / 89 | 0 | 1596 (lowerarm_r) | idle (18.7) | wrist 90° |
| KipUp ★ | 1.17 | – | 0.00 | 0.00 / – | – | 0 | -13 | 0.57 / – | 0.47 / 0.50 | 0.08 / 0.08 | 0.0 / 0.0 | 0.0 | -0.01 (lowerarm_r) | 118 / 120 | 58 / 58 | 0 | 2265 (calf_r) | idle (17.9) | wrist 120°; pop 2265°/s calf_r |
| LiftAir_Hit_L ★ | 0.50 | – | 0.00 | 0.00 / – | – | -9 | 0 | 0.80 / – | 0.25 / 0.00 | 0.13 / 0.25 | 0.0 / 0.0 | 4.4 | 0.12 (ball_l) | 14 / 14 | 1 / 1 | 0 | 2498 (upperarm_l) | idle (20.0) | pop 2498°/s upperarm_l |
| LiftAir_Hit_R ★ | 0.50 | – | 0.00 | 0.00 / – | – | -9 | 0 | – / – | 0.00 / 0.00 | 0.06 / 0.56 | 0.0 / 0.0 | 0.0 | 0.12 (ball_r) | 13 / 14 | 1 / 0 | 0 | 2450 (upperarm_l) | idle (20.0) | pop 2450°/s upperarm_l |
| LiftAir_Fall_Impact ★ | 0.67 | – | 0.00 | 0.00 / – | – | -5 | 5 | 0.90 / – | 0.19 / 0.19 | 0.10 / 0.14 | 0.0 / 0.0 | 0.3 | 0.01 (lowerarm_r) | 33 / 15 | 5 / 46 | 0 | 2428 (upperarm_r) | zombie_idle (33.1) | pop 2428°/s upperarm_r |

### transformation

| clip | s | seam ° / jump | travel m | speed RM / feet m/s | heading ° | hips yaw ° | turn ° | L touchdown (RM / feet) | contact L/R | shuffle L/R | slide med / p90 cm/s | max slide cm | lowest joint m | wrist bend L/R ° | wrist twist L/R ° | knees rev | fastest joint °/s | entry (deg) | flags |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| MonsterTransformation ★ | 2.23 | – | 0.00 | 0.00 / – | – | -13 | 0 | 0.00 / – | 1.00 / 0.75 | 0.00 / 0.25 | 0.0 / 0.1 | 15.4 | 0.01 (ball_l) | 44 / 42 | 94 / 95 | 0 | 1459 (upperarm_l) | idle (1.0) |  |

### melee

| clip | s | seam ° / jump | travel m | speed RM / feet m/s | heading ° | hips yaw ° | turn ° | L touchdown (RM / feet) | contact L/R | shuffle L/R | slide med / p90 cm/s | max slide cm | lowest joint m | wrist bend L/R ° | wrist twist L/R ° | knees rev | fastest joint °/s | entry (deg) | flags |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Melee_Hook | 0.47 | – | 0.35 | 0.76 / – | 0 | -1 | -10 | 0.64 / – | 0.40 / 0.00 | 0.40 / 1.00 | 32.4 / 32.5 | 5.1 | 0.01 (ball_l) | 34 / 39 | 12 / 47 | 0 | 2850 (upperarm_r) | idle (26.8) | slide 32.5 cm/s; pop 2850°/s upperarm_r |
| Melee_Hook_Rec | 0.60 | – | 0.00 | 0.00 / – | – | -11 | -2 | 0.17 / – | 0.11 / 0.79 | 0.89 / 0.21 | 6.7 / 8.9 | 2.7 | 0.01 (ball_l) | 14 / 15 | 2 / 0 | 0 | 296 (lowerarm_l) | zombie_walk (34.3) |  |
| Melee_Knee ★ | 0.87 | – | 1.29 | 1.49 / – | 0 | -13 | 12 | 0.31 / – | 0.70 / 0.15 | 0.15 / 0.15 | 7.9 / 19.9 | 16.7 | 0.01 (ball_l) | 37 / 40 | 34 / 11 | 0 | 2425 (thigh_r) | idle (22.4) | pop 2425°/s thigh_r |
| Melee_Knee_Rec ★ | 0.23 | – | 0.00 | 0.00 / – | – | -1 | -12 | 0.00 / – | 1.00 / 1.00 | 0.00 / 0.00 | 0.0 / 0.0 | 0.0 | 0.01 (ball_l) | 14 / 15 | 2 / 0 | 0 | 275 (foot_r) | idle (26.8) |  |
| Melee_Uppercut ★ | 1.07 | – | 0.28 | 0.26 / – | 0 | -13 | 0 | 0.22 / – | 0.61 / 0.45 | 0.36 / 0.55 | 7.4 / 11.3 | 5.3 | 0.01 (ball_r) | 56 / 38 | 79 / 51 | 0 | 2409 (upperarm_l) | idle (22.4) | pop 2409°/s upperarm_l |
| Melee_Combo ★ | 2.27 | – | 1.26 | 0.56 / – | 0 | -13 | 0 | 0.13 / – | 0.64 / 0.33 | 0.25 / 0.39 | 9.4 / 29.5 | 30.9 | 0.01 (ball_r) | 56 / 40 | 79 / 51 | 0 | 2850 (upperarm_r) | idle (22.4) | pop 2850°/s upperarm_r |

### turning

| clip | s | seam ° / jump | travel m | speed RM / feet m/s | heading ° | hips yaw ° | turn ° | L touchdown (RM / feet) | contact L/R | shuffle L/R | slide med / p90 cm/s | max slide cm | lowest joint m | wrist bend L/R ° | wrist twist L/R ° | knees rev | fastest joint °/s | entry (deg) | flags |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Turn180_L ★ | 1.67 | – | 0.00 | 0.00 / – | – | -13 | 180 | 0.16 / – | 0.57 / 0.59 | 0.43 / 0.41 | 0.0 / 0.0 | 28.9 | 0.01 (ball_l) | 13 / 15 | 1 / 0 | 0 | 619 (calf_r) | idle (1.7) |  |
| Turn180_R ★ | 1.67 | – | 0.00 | 0.00 / – | – | -13 | -180 | 0.94 / – | 0.61 / 0.53 | 0.39 / 0.47 | 0.0 / 1.9 | 29.8 | 0.01 (ball_r) | 13 / 15 | 1 / 0 | 0 | 629 (calf_r) | idle (1.7) |  |

Zombie_Spawn hips height over the clip (every 10%): -0.85, -0.76, -0.62, -0.55, -0.49, -0.27, 0.06, 0.3, 0.4, 0.62, 0.74 m; the head clears the ground at 0.32 of the clip, both feet at 0.62.

## 3. Retargeted onto the game's skeletons

Each clip above, retargeted with `retargetClips` (src/game/Rig.ts, A_TPose reference; survivors with the hand twist references
the game uses) and measured with `Gait.ts` on each body. Ranges are min – max over the targets of that kind.
Speed ratio = foot speed on that body / on the mannequin (longer legs stride further). RM speed = the mannequin's root-motion
speed x this body's hips height / the mannequin's (the root-motion calibration); it should match the foot speed. Lift (loops) =
how far the hips must rise for the lowest foot to sit on the ground (> 3 cm means the pose sinks on that body). Lowest joint =
the lowest any body joint gets (negative: below the floor, e.g. emerging from the ground).

### On the 15 zombies

| clip | foot speed m/s | RM speed m/s | speed ratio | slip | left-foot phase (feet) | lift m | lowest joint m | wrist bend change ° (max L/R) | knees reversed (frames) |
|---|---|---|---|---|---|---|---|---|---|
| Zombie_Idle_Loop | – | – | – | – | – | 0.005 – 0.031 | -0.02 – 0.01 | 26 – 33 | 0 – 0 |
| Zombie_Walk_Fwd_Loop | 0.77 – 1.11 | 0.76 – 1.08 | 0.74 – 1.07 | 1.13 – 1.16 | 0.94 – 0.95 | 0.009 – 0.055 | -0.04 – 0.01 | 44 – 48 | 0 – 0 |
| Zombie_Walk_Fwd_L_Loop | 0.77 – 1.11 | 0.77 – 1.10 | 0.74 – 1.07 | 1.13 – 1.16 | 0.94 – 0.95 | 0.006 – 0.053 | -0.04 – 0.01 | 44 – 48 | 0 – 0 |
| Zombie_Walk_Fwd_R_Loop | 0.77 – 1.11 | 0.77 – 1.10 | 0.74 – 1.07 | 1.13 – 1.16 | 0.94 – 0.95 | 0.006 – 0.052 | -0.04 – 0.01 | 44 – 48 | 0 – 0 |
| Zombie_Walk_L_Loop | 0.53 – 0.83 | 0.55 – 0.77 | 0.71 – 1.11 | 0.76 – 0.99 | 0.84 – 0.92 | 0.008 – 0.049 | -0.03 – 0.01 | 35 – 40 | 0 – 0 |
| Zombie_Walk_R_Loop | 0.55 – 0.86 | 0.55 – 0.77 | 0.71 – 1.11 | 0.76 – 1.00 | 0.92 – 0.98 | 0.009 – 0.049 | -0.03 – 0.01 | 44 – 48 | 0 – 0 |
| Zombie_Walk_Bwd_Loop | 0.87 – 1.28 | 0.87 – 1.24 | 0.73 – 1.07 | 0.71 – 0.79 | 0.91 – 0.94 | 0.016 – 0.050 | -0.04 – 0.00 | 25 – 37 | 0 – 0 |
| Zombie_Walk_Bwd_L_Loop | 0.74 – 1.11 | 0.97 – 1.37 | 0.73 – 1.09 | 1.24 – 1.55 | 0.00 – 0.80 | 0.025 – 0.050 | -0.04 – -0.01 | 25 – 37 | 0 – 0 |
| Zombie_Walk_Bwd_R_Loop | 0.77 – 1.13 | 0.97 – 1.37 | 0.75 – 1.10 | 1.15 – 1.47 | 0.76 – 0.84 | 0.015 – 0.046 | -0.03 – -0.00 | 25 – 37 | 0 – 0 |
| Zombie_Run_Fwd_Loop | 3.17 – 4.34 | 2.98 – 4.22 | 0.78 – 1.07 | 0.09 – 0.13 | 0.00 – 0.01 | 0.009 – 0.047 | -0.03 – 0.01 | 24 – 28 | 0 – 0 |
| Zombie_Run_Fwd_L_Loop | 3.17 – 4.34 | 2.81 – 3.98 | 0.78 – 1.07 | 0.09 – 0.13 | 0.00 – 0.01 | 0.009 – 0.047 | -0.03 – 0.01 | 24 – 28 | 0 – 0 |
| Zombie_Run_Fwd_R_Loop | 3.17 – 4.34 | 2.81 – 3.98 | 0.78 – 1.07 | 0.09 – 0.13 | 0.00 – 0.01 | 0.009 – 0.047 | -0.03 – 0.01 | 24 – 28 | 0 – 0 |
| Zombie_Run_L_Loop | 1.21 – 1.77 | 1.49 – 2.11 | 0.74 – 1.08 | 0.77 – 0.90 | 0.88 – 0.92 | 0.016 – 0.056 | -0.04 – 0.00 | 24 – 28 | 0 – 0 |
| Zombie_Run_R_Loop | 1.14 – 1.80 | 1.69 – 2.39 | 0.74 – 1.16 | 0.78 – 0.84 | 0.38 – 0.99 | 0.016 – 0.056 | -0.04 – 0.00 | 24 – 28 | 0 – 0 |
| Zombie_Run_Bwd_Loop | 3.19 – 4.37 | 2.98 – 4.22 | 0.78 – 1.07 | 0.09 – 0.13 | 0.26 – 0.27 | 0.016 – 0.047 | -0.03 – 0.00 | 24 – 28 | 0 – 0 |
| Zombie_Run_Bwd_L_Loop | 3.17 – 4.35 | 2.81 – 3.98 | 0.78 – 1.07 | 0.11 – 0.13 | 0.28 – 0.30 | 0.003 – 0.054 | -0.04 – 0.02 | 24 – 28 | 0 – 0 |
| Zombie_Run_Bwd_R_Loop | 3.08 – 4.31 | 2.81 – 3.98 | 0.76 – 1.07 | 0.10 – 0.11 | 0.23 – 0.24 | 0.007 – 0.059 | -0.04 – 0.01 | 24 – 28 | 0 – 0 |
| Walk_Fwd_Loop | 0.76 – 1.07 | 0.74 – 1.05 | 0.75 – 1.06 | 0.38 – 0.42 | 0.95 – 0.96 | 0.006 – 0.037 | -0.03 – 0.01 | 7 – 23 | 0 – 0 |
| Walk_Fwd_L_Loop | 0.76 – 1.07 | 0.77 – 1.10 | 0.75 – 1.06 | 0.38 – 0.42 | 0.95 – 0.96 | 0.006 – 0.037 | -0.03 – 0.01 | 7 – 23 | 0 – 0 |
| Walk_Fwd_R_Loop | 0.76 – 1.07 | 0.77 – 1.10 | 0.75 – 1.06 | 0.38 – 0.42 | 0.95 – 0.96 | 0.006 – 0.037 | -0.03 – 0.01 | 7 – 23 | 0 – 0 |
| Walk_L_Loop | 0.52 – 0.78 | 0.49 – 0.70 | 0.72 – 1.08 | 0.74 – 0.91 | 0.93 – 0.97 | 0.011 – 0.038 | -0.03 – 0.00 | 7 – 23 | 0 – 0 |
| Walk_R_Loop | 0.51 – 0.77 | 0.44 – 0.62 | 0.72 – 1.08 | 0.75 – 0.91 | 0.91 – 0.97 | 0.009 – 0.034 | -0.02 – 0.01 | 7 – 23 | 0 – 0 |
| Walk_Bwd_Loop | 0.96 – 1.38 | 0.76 – 1.08 | 0.75 – 1.08 | 0.59 – 0.61 | 0.90 – 0.93 | 0.005 – 0.040 | -0.03 – 0.01 | 7 – 23 | 0 – 0 |
| Walk_Bwd_L_Loop | 0.96 – 1.38 | 1.00 – 1.42 | 0.75 – 1.08 | 0.59 – 0.60 | 0.90 – 0.93 | 0.006 – 0.041 | -0.03 – 0.01 | 7 – 23 | 0 – 0 |
| Walk_Bwd_R_Loop | 0.96 – 1.38 | 1.00 – 1.42 | 0.75 – 1.08 | 0.59 – 0.61 | 0.90 – 0.93 | 0.006 – 0.041 | -0.03 – 0.01 | 7 – 23 | 0 – 0 |
| Zombie_Spawn | – | – | – | – | – | – | -1.72 – -1.21 | 52 – 59 | 0 – 0 |
| Zombie_Bite | – | – | – | – | – | – | -0.05 – 0.01 | 23 – 29 | 0 – 0 |
| Zombie_Scratch | – | – | – | – | – | – | -0.06 – 0.01 | 41 – 48 | 0 – 0 |
| Bandage_Loop | – | – | – | – | – | -0.003 – 0.035 | -0.02 – 0.02 | 18 – 22 | 0 – 0 |
| Hit_Knockback | – | – | – | – | – | – | -0.17 – 0.02 | 6 – 14 | 0 – 0 |
| IdleToLay | – | – | – | – | – | – | -0.15 – 0.01 | 9 – 26 | 0 – 0 |
| LayToIdle | – | – | – | – | – | – | -0.19 – -0.04 | 78 – 87 | 0 – 0 |
| KipUp | – | – | – | – | – | – | -0.16 – 0.00 | 110 – 117 | 0 – 0 |
| LiftAir_Hit_L | – | – | – | – | – | – | 0.02 – 0.14 | 1 – 12 | 0 – 0 |
| LiftAir_Hit_R | – | – | – | – | – | – | 0.02 – 0.11 | 1 – 12 | 0 – 0 |
| LiftAir_Fall_Impact | – | – | – | – | – | – | -0.15 – 0.02 | 11 – 30 | 0 – 0 |
| MonsterTransformation | – | – | – | – | – | – | -0.03 – 0.01 | 32 – 45 | 0 – 0 |
| Melee_Hook | – | – | – | – | – | – | -0.03 – 0.00 | 22 – 39 | 0 – 0 |
| Melee_Hook_Rec | – | – | – | – | – | – | -0.04 – 0.00 | 1 – 14 | 0 – 0 |
| Melee_Knee | – | – | – | – | – | – | -0.07 – 0.01 | 30 – 42 | 0 – 0 |
| Melee_Knee_Rec | – | – | – | – | – | – | -0.04 – 0.01 | 1 – 14 | 0 – 0 |
| Melee_Uppercut | – | – | – | – | – | – | -0.05 – -0.01 | 40 – 57 | 0 – 0 |
| Melee_Combo | – | – | – | – | – | – | -0.07 – -0.01 | 40 – 57 | 0 – 0 |
| Turn180_L | – | – | – | – | – | – | -0.03 – 0.01 | 1 – 14 | 0 – 0 |
| Turn180_R | – | – | – | – | – | – | -0.02 – 0.01 | 1 – 14 | 0 – 0 |

Per body (worst over these clips):

| body | max lift m (loops) | max wrist bend change ° | knees reversed (frames) | median slip (loops) |
|---|---|---|---|---|
| 01_schoolgirl | 0.025 | 115 | 0 | 0.76 |
| 02_police | 0.033 | 115 | 0 | 0.76 |
| 03_clown | 0.035 | 117 | 0 | 0.76 |
| 04_fat_brute | 0.055 | 111 | 0 | 0.71 |
| 05_punk | 0.047 | 111 | 0 | 0.76 |
| 06_ghost_girl | 0.025 | 113 | 0 | 0.76 |
| 07_hoodie | 0.048 | 111 | 0 | 0.76 |
| 08_doctor | 0.037 | 110 | 0 | 0.76 |
| 09_soldier | 0.025 | 111 | 0 | 0.75 |
| 10_hulk | 0.055 | 111 | 0 | 0.74 |
| 11_tentacle | 0.059 | 117 | 0 | 0.79 |
| 12_beast | 0.056 | 112 | 0 | 0.74 |
| 13_nurse | 0.044 | 110 | 0 | 0.78 |
| 14_hardhat | 0.029 | 110 | 0 | 0.76 |
| 15_schoolgirl_b | 0.039 | 111 | 0 | 0.78 |

### On the 4 survivors

| clip | foot speed m/s | RM speed m/s | speed ratio | slip | left-foot phase (feet) | lift m | lowest joint m | wrist bend change ° (max L/R) | knees reversed (frames) |
|---|---|---|---|---|---|---|---|---|---|
| Zombie_Idle_Loop | – | – | – | – | – | 0.003 – 0.005 | 0.01 – 0.02 | 20 – 24 | 0 – 0 |
| Zombie_Walk_Fwd_Loop | 1.05 – 1.10 | 1.06 – 1.11 | 1.01 – 1.06 | 1.14 – 1.14 | 0.95 – 0.95 | 0.001 – 0.011 | 0.01 – 0.01 | 34 – 38 | 0 – 0 |
| Zombie_Walk_Fwd_L_Loop | 1.05 – 1.10 | 1.07 – 1.12 | 1.01 – 1.06 | 1.14 – 1.14 | 0.95 – 0.95 | -0.002 – 0.009 | 0.01 – 0.02 | 34 – 38 | 0 – 0 |
| Zombie_Walk_Fwd_R_Loop | 1.05 – 1.10 | 1.07 – 1.12 | 1.01 – 1.06 | 1.14 – 1.14 | 0.95 – 0.95 | -0.002 – 0.009 | 0.01 – 0.02 | 34 – 38 | 0 – 0 |
| Zombie_Walk_L_Loop | 0.78 – 0.81 | 0.76 – 0.79 | 1.05 – 1.08 | 0.77 – 0.84 | 0.90 – 0.93 | -0.004 – 0.005 | 0.01 – 0.02 | 33 – 35 | 0 – 0 |
| Zombie_Walk_R_Loop | 0.80 – 0.83 | 0.76 – 0.79 | 1.04 – 1.08 | 0.79 – 0.85 | 0.94 – 0.94 | -0.004 – 0.005 | 0.01 – 0.02 | 34 – 38 | 0 – 0 |
| Zombie_Walk_Bwd_Loop | 1.21 – 1.26 | 1.21 – 1.27 | 1.01 – 1.06 | 0.74 – 0.74 | 0.92 – 0.93 | 0.009 – 0.031 | -0.01 – 0.01 | 29 – 32 | 0 – 0 |
| Zombie_Walk_Bwd_L_Loop | 1.07 – 1.10 | 1.34 – 1.40 | 1.06 – 1.08 | 1.25 – 1.43 | 0.76 – 0.79 | 0.014 – 0.024 | -0.01 – 0.00 | 29 – 32 | 0 – 0 |
| Zombie_Walk_Bwd_R_Loop | 1.08 – 1.12 | 1.34 – 1.40 | 1.05 – 1.09 | 1.07 – 1.36 | 0.79 – 0.83 | 0.008 – 0.018 | -0.00 – 0.01 | 29 – 32 | 0 – 0 |
| Zombie_Run_Fwd_Loop | 4.13 – 4.30 | 4.14 – 4.31 | 1.02 – 1.06 | 0.09 – 0.09 | 0.01 – 0.01 | -0.001 – 0.004 | 0.02 – 0.02 | 17 – 18 | 0 – 0 |
| Zombie_Run_Fwd_L_Loop | 4.13 – 4.30 | 3.90 – 4.07 | 1.02 – 1.06 | 0.09 – 0.09 | 0.01 – 0.01 | -0.001 – 0.004 | 0.02 – 0.02 | 17 – 18 | 0 – 0 |
| Zombie_Run_Fwd_R_Loop | 4.13 – 4.30 | 3.90 – 4.07 | 1.02 – 1.06 | 0.09 – 0.09 | 0.01 – 0.01 | -0.001 – 0.004 | 0.02 – 0.02 | 17 – 18 | 0 – 0 |
| Zombie_Run_L_Loop | 1.66 – 1.74 | 2.07 – 2.16 | 1.02 – 1.07 | 0.88 – 0.90 | 0.90 – 0.90 | 0.007 – 0.015 | 0.01 – 0.02 | 17 – 18 | 0 – 0 |
| Zombie_Run_R_Loop | 1.58 – 1.76 | 2.34 – 2.44 | 1.02 – 1.14 | 0.79 – 0.81 | 0.99 – 0.99 | 0.007 – 0.015 | 0.01 – 0.02 | 17 – 18 | 0 – 0 |
| Zombie_Run_Bwd_Loop | 4.16 – 4.33 | 4.14 – 4.31 | 1.02 – 1.06 | 0.09 – 0.09 | 0.27 – 0.27 | 0.002 – 0.007 | 0.01 – 0.02 | 17 – 18 | 0 – 0 |
| Zombie_Run_Bwd_L_Loop | 4.13 – 4.30 | 3.90 – 4.07 | 1.01 – 1.06 | 0.11 – 0.11 | 0.30 – 0.30 | 0.006 – 0.037 | -0.02 – 0.01 | 17 – 18 | 0 – 0 |
| Zombie_Run_Bwd_R_Loop | 4.10 – 4.27 | 3.90 – 4.07 | 1.02 – 1.06 | 0.10 – 0.11 | 0.24 – 0.24 | 0.008 – 0.040 | -0.02 – 0.01 | 17 – 18 | 0 – 0 |
| Walk_Fwd_Loop | 1.01 – 1.06 | 1.02 – 1.07 | 1.00 – 1.05 | 0.39 – 0.39 | 0.96 – 0.96 | 0.003 – 0.004 | 0.01 – 0.02 | 26 – 26 | 0 – 0 |
| Walk_Fwd_L_Loop | 1.01 – 1.06 | 1.07 – 1.12 | 1.00 – 1.05 | 0.39 – 0.39 | 0.96 – 0.96 | 0.003 – 0.004 | 0.01 – 0.02 | 26 – 26 | 0 – 0 |
| Walk_Fwd_R_Loop | 1.01 – 1.06 | 1.07 – 1.12 | 1.00 – 1.05 | 0.39 – 0.39 | 0.96 – 0.96 | 0.003 – 0.004 | 0.01 – 0.02 | 26 – 26 | 0 – 0 |
| Walk_L_Loop | 0.73 – 0.77 | 0.68 – 0.71 | 1.01 – 1.07 | 0.78 – 0.80 | 0.95 – 0.96 | 0.005 – 0.007 | 0.01 – 0.01 | 26 – 26 | 0 – 0 |
| Walk_R_Loop | 0.73 – 0.76 | 0.61 – 0.63 | 1.02 – 1.07 | 0.79 – 0.82 | 0.94 – 0.95 | 0.002 – 0.004 | 0.01 – 0.02 | 26 – 26 | 0 – 0 |
| Walk_Bwd_Loop | 1.30 – 1.36 | 1.06 – 1.11 | 1.02 – 1.06 | 0.60 – 0.60 | 0.92 – 0.92 | 0.005 – 0.016 | 0.00 – 0.01 | 26 – 26 | 0 – 0 |
| Walk_Bwd_L_Loop | 1.30 – 1.36 | 1.39 – 1.45 | 1.02 – 1.06 | 0.60 – 0.60 | 0.92 – 0.92 | 0.005 – 0.016 | 0.00 – 0.01 | 26 – 26 | 0 – 0 |
| Walk_Bwd_R_Loop | 1.30 – 1.36 | 1.39 – 1.45 | 1.02 – 1.06 | 0.60 – 0.60 | 0.92 – 0.92 | 0.005 – 0.016 | 0.00 – 0.01 | 26 – 26 | 0 – 0 |
| Zombie_Spawn | – | – | – | – | – | – | -1.74 – -1.67 | 51 – 54 | 0 – 0 |
| Zombie_Bite | – | – | – | – | – | – | -0.03 – 0.01 | 16 – 20 | 0 – 0 |
| Zombie_Scratch | – | – | – | – | – | – | -0.04 – 0.01 | 42 – 45 | 0 – 0 |
| Bandage_Loop | – | – | – | – | – | -0.010 – 0.001 | 0.02 – 0.03 | 25 – 26 | 0 – 0 |
| Hit_Knockback | – | – | – | – | – | – | -0.02 – 0.02 | 17 – 17 | 0 – 0 |
| IdleToLay | – | – | – | – | – | – | -0.04 – 0.02 | 29 – 29 | 0 – 0 |
| LayToIdle | – | – | – | – | – | – | -0.07 – -0.04 | 82 – 87 | 0 – 0 |
| KipUp | – | – | – | – | – | – | -0.07 – -0.00 | 112 – 116 | 0 – 0 |
| LiftAir_Hit_L | – | – | – | – | – | – | 0.05 – 0.11 | 13 – 14 | 0 – 0 |
| LiftAir_Hit_R | – | – | – | – | – | – | 0.05 – 0.11 | 13 – 14 | 0 – 0 |
| LiftAir_Fall_Impact | – | – | – | – | – | – | -0.04 – 0.02 | 32 – 33 | 0 – 0 |
| MonsterTransformation | – | – | – | – | – | – | -0.00 – 0.01 | 36 – 39 | 0 – 0 |
| Melee_Hook | – | – | – | – | – | – | -0.01 – 0.01 | 34 – 37 | 0 – 0 |
| Melee_Hook_Rec | – | – | – | – | – | – | -0.02 – 0.01 | 14 – 15 | 0 – 0 |
| Melee_Knee | – | – | – | – | – | – | -0.03 – 0.01 | 32 – 36 | 0 – 0 |
| Melee_Knee_Rec | – | – | – | – | – | – | -0.02 – 0.01 | 14 – 15 | 0 – 0 |
| Melee_Uppercut | – | – | – | – | – | – | -0.02 – 0.01 | 50 – 53 | 0 – 0 |
| Melee_Combo | – | – | – | – | – | – | -0.03 – 0.01 | 50 – 53 | 0 – 0 |
| Turn180_L | – | – | – | – | – | – | 0.01 – 0.02 | 14 – 15 | 0 – 0 |
| Turn180_R | – | – | – | – | – | – | 0.01 – 0.02 | 14 – 15 | 0 – 0 |

Per body (worst over these clips):

| body | max lift m (loops) | max wrist bend change ° | knees reversed (frames) | median slip (loops) |
|---|---|---|---|---|
| orange_hoodie | 0.040 | 114 | 0 | 0.74 |
| plaid_jacket | 0.015 | 115 | 0 | 0.74 |
| field_jacket | 0.014 | 112 | 0 | 0.74 |
| grey_hoodie | 0.016 | 116 | 0 | 0.74 |

## 4. Full catalog (134 clips)

★ = new in the Source tier. Travel and speed from root motion. Flags use the thresholds in `scripts/anim/ual2-report.mjs`.

| clip | category | s | loop seam ° | travel m | speed m/s | heading ° | slide p90 cm/s | flags | planned use |
|---|---|---|---|---|---|---|---|---|---|
| A_TPose | reference pose | 2.50 | – | 0.00 | 0.00 | – | 0.0 |  | retarget reference frame (required by every retarget) |
| Bandage_Loop ★ | healing | 0.67 | 0.13 | 0.00 | 0.00 | – | 0.0 |  | survivor using a medkit (heal over time instead of an instant pickup heal) |
| Bow_Aim_Down ★ | sword / shield / bow | 1.33 | – | 0.00 | 0.00 | – | 0.0 |  |  |
| Bow_Aim_Neutral ★ | sword / shield / bow | 2.50 | – | 0.00 | 0.00 | – | 0.0 |  |  |
| Bow_Aim_Up ★ | sword / shield / bow | 1.33 | – | 0.00 | 0.00 | – | 0.0 |  |  |
| Bow_Notch ★ | sword / shield / bow | 2.50 | – | 0.00 | 0.00 | – | 0.0 |  |  |
| Bow_RapidShoot_Loop ★ | sword / shield / bow | 0.43 | 0.03 | 0.00 | 0.00 | – | 0.0 |  |  |
| Bow_Shoot ★ | sword / shield / bow | 0.67 | – | 0.00 | 0.00 | – | 0.0 |  |  |
| Chest_Open | interaction / carry / throw | 1.37 | – | 0.00 | 0.00 | – | 0.0 |  |  |
| ClimbUp_1m | traversal | 0.67 | – | 1.68 | 2.52 | 0 | 0.0 | pop 2306°/s thigh_r |  |
| ClimbUp_2m ★ | traversal | 1.30 | – | 1.68 | 1.29 | 0 | 39.9 | slide 39.9 cm/s |  |
| Consume | interaction / carry / throw | 1.33 | – | 0.00 | 0.00 | – | 0.0 |  | already in game as Eat |
| DoubleJump ★ | traversal | 0.90 | – | 0.00 | 0.00 | – | 0.0 | pop 1938°/s foot_l |  |
| Farm_Harvest | farming / fishing / gathering | 2.50 | – | 0.00 | 0.00 | – | 0.0 |  |  |
| Farm_PickingTree ★ | farming / fishing / gathering | 2.23 | – | 0.00 | 0.00 | – | 0.0 |  |  |
| Farm_PlantSeed | farming / fishing / gathering | 2.77 | – | 0.00 | 0.00 | – | 20.9 |  |  |
| Farm_ScatteringSeeds ★ | farming / fishing / gathering | 1.57 | – | 0.00 | 0.00 | – | 0.3 |  |  |
| Farm_Watering | farming / fishing / gathering | 3.80 | – | 0.00 | 0.00 | – | 0.0 |  |  |
| Fish_Cast ★ | farming / fishing / gathering | 1.83 | – | 0.00 | 0.00 | – | 0.0 |  |  |
| Fish_Cast_Idle_Loop ★ | farming / fishing / gathering | 2.33 | 0.03 | 0.00 | 0.00 | – | 0.0 |  |  |
| Fish_OH_Idle_Loop ★ | farming / fishing / gathering | 2.33 | 0.03 | 0.00 | 0.00 | – | 0.0 |  |  |
| Fish_Reel ★ | farming / fishing / gathering | 2.30 | – | 0.00 | 0.00 | – | 0.0 |  |  |
| Fish_Reel_Failed ★ | farming / fishing / gathering | 2.77 | – | 0.00 | 0.00 | – | 0.7 |  |  |
| GetOffWall_2m ★ | traversal | 0.63 | – | 1.46 | 2.30 | 0 | 0.0 |  |  |
| Hit_Knockback | knockdown / airborne / recovery | 0.83 | – | 3.00 | 3.60 | 180 | 79.9 | slide 79.9 cm/s | heavy hit (zombies already have it); survivor knocked down by a brute |
| Idle_FoldArms_Loop | idle / gesture | 2.50 | 0.52 | 0.00 | 0.00 | – | 4.3 |  | already in game (select screen) |
| Idle_Lantern_Loop | idle / gesture | 2.50 | 0.25 | 0.00 | 0.00 | – | 0.0 |  |  |
| Idle_No_Loop | idle / gesture | 2.50 | 0.22 | 0.00 | 0.00 | – | 0.0 |  | already in game (select screen) |
| Idle_Rail_Call | idle / gesture | 2.50 | – | 0.00 | 0.00 | – | 0.0 |  |  |
| Idle_Rail_Loop | idle / gesture | 2.50 | 0.04 | 0.00 | 0.00 | – | 0.0 |  |  |
| Idle_Shield_Break | sword / shield / bow | 1.07 | – | 0.00 | 0.00 | – | 0.1 |  |  |
| Idle_Shield_Loop | sword / shield / bow | 2.50 | 0.39 | 0.00 | 0.00 | – | 0.0 |  |  |
| Idle_TalkingPhone_Loop | idle / gesture | 2.93 | 0.04 | 0.00 | 0.00 | – | 0.0 |  |  |
| IdleToLay ★ | knockdown / airborne / recovery | 3.00 | – | 0.00 | 0.00 | – | 0.2 |  | going down (survivor knockdown; zombie playing dead before a rise) |
| JogToFlip ★ | traversal | 1.20 | – | 5.00 | 4.17 | 0 | 99.7 | slide 99.7 cm/s; pop 2281°/s calf_r |  |
| KipUp ★ | knockdown / airborne / recovery | 1.17 | – | 0.00 | 0.00 | – | 0.0 | wrist 120°; pop 2265°/s calf_r | fast get-up for the survivor after a knockdown |
| LayToIdle | knockdown / airborne / recovery | 1.53 | – | 0.00 | 0.00 | – | 12.5 | wrist 90° | getting up (zombies already have it as Rise) |
| LiftAir ★ | knockdown / airborne / recovery | 0.47 | – | 0.00 | 0.00 | – | 0.0 |  |  |
| LiftAir_Fall ★ | knockdown / airborne / recovery | 0.93 | – | 0.00 | 0.00 | – | 0.0 | pop 2559°/s upperarm_r |  |
| LiftAir_Fall_Air_Loop ★ | knockdown / airborne / recovery | 1.30 | 0.04 | 0.00 | 0.00 | – | 14.4 |  |  |
| LiftAir_Fall_Impact ★ | knockdown / airborne / recovery | 0.67 | – | 0.00 | 0.00 | – | 0.0 | pop 2428°/s upperarm_r | landing flat after being thrown (brute slam) |
| LiftAir_Hit_L ★ | knockdown / airborne / recovery | 0.50 | – | 0.00 | 0.00 | – | 0.0 | pop 2498°/s upperarm_l | hit while airborne, left (brute swat) |
| LiftAir_Hit_R ★ | knockdown / airborne / recovery | 0.50 | – | 0.00 | 0.00 | – | 0.0 | pop 2450°/s upperarm_l | hit while airborne, right |
| LiftAir_Idle_Loop ★ | knockdown / airborne / recovery | 2.00 | 0.03 | 0.00 | 0.00 | – | 12.5 |  |  |
| Melee_Combo ★ | unarmed melee | 2.27 | – | 1.26 | 0.56 | 0 | 29.5 | pop 2850°/s upperarm_r | survivor melee chain |
| Melee_Hook | unarmed melee | 0.47 | – | 0.35 | 0.76 | 0 | 32.5 | slide 32.5 cm/s; pop 2850°/s upperarm_r | survivor shove / punch (zombies already have it as Attack_Hook) |
| Melee_Hook_Rec | unarmed melee | 0.60 | – | 0.00 | 0.00 | – | 8.9 |  | recovery after the hook |
| Melee_Knee ★ | unarmed melee | 0.87 | – | 1.29 | 1.49 | 0 | 19.9 | pop 2425°/s thigh_r | survivor knee to a grabbing zombie (break a grab) |
| Melee_Knee_Rec ★ | unarmed melee | 0.23 | – | 0.00 | 0.00 | – | 0.0 |  | recovery after the knee |
| Melee_Uppercut ★ | unarmed melee | 1.07 | – | 0.28 | 0.26 | 0 | 11.3 | pop 2409°/s upperarm_l | survivor heavy melee |
| Mining_Loop ★ | farming / fishing / gathering | 0.90 | 0.04 | 0.00 | 0.00 | – | 0.0 |  |  |
| MonsterTransformation ★ | transformation | 2.23 | – | 0.00 | 0.00 | – | 0.1 |  | a human turning: player death / game over, or an infected survivor event |
| NinjaJump_Double ★ | traversal | 0.90 | – | 0.00 | 0.00 | – | 0.0 |  |  |
| NinjaJump_Idle_Loop | traversal | 2.00 | 0.04 | 0.00 | 0.00 | – | 0.0 |  |  |
| NinjaJump_Land | traversal | 1.27 | – | 0.00 | 0.00 | – | 0.2 |  |  |
| NinjaJump_Start | traversal | 0.97 | – | 0.00 | 0.00 | – | 0.0 | pop 3211°/s calf_r |  |
| OverhandThrow | interaction / carry / throw | 1.33 | – | 0.00 | 0.00 | – | 2.1 |  |  |
| SafetyVault ★ | traversal | 0.73 | – | 2.90 | 3.96 | 0 | 0.0 |  |  |
| Shield_Dash | sword / shield / bow | 1.10 | – | 1.00 | 0.91 | 0 | 1.7 |  |  |
| Shield_OneShot | sword / shield / bow | 0.83 | – | 0.00 | 0.00 | – | 0.0 |  |  |
| Slide_Exit | traversal | 0.50 | – | 2.00 | 4.00 | 0 | 646.5 | slide 646.5 cm/s |  |
| Slide_Loop | traversal | 2.00 | 0.04 | 9.00 | 4.50 | 0 | 0.0 |  |  |
| Slide_Start | traversal | 0.83 | – | 4.00 | 4.80 | 0 | 0.0 | pop 1892°/s calf_r |  |
| Sprint_Shield_Loop ★ | sword / shield / bow | 0.67 | 0.03 | 5.00 | 7.50 | 0 | 140.5 | slide 140.5 cm/s; pop 2036°/s calf_r |  |
| StepUp ★ | traversal | 0.67 | – | 2.18 | 3.27 | 0 | 14.0 |  |  |
| Surprise ★ | idle / gesture | 2.47 | – | 0.00 | 0.00 | – | 0.0 |  | character select / spotting reaction |
| Sword_Aerial_A ★ | sword / shield / bow | 0.40 | – | 0.00 | 0.00 | – | 27.4 |  |  |
| Sword_Aerial_A_Rec ★ | sword / shield / bow | 0.43 | – | 0.00 | 0.00 | – | 0.0 |  |  |
| Sword_Aerial_B ★ | sword / shield / bow | 0.57 | – | 0.00 | 0.00 | – | 0.0 |  |  |
| Sword_Aerial_Combo_Loop ★ | sword / shield / bow | 1.00 | 9.61 | 0.00 | 0.00 | – | 29.8 | seam 9.6° / jump ×1.1 (foot_l) |  |
| Sword_Aerial_Idle_Loop ★ | sword / shield / bow | 1.07 | 0.37 | 0.00 | 0.00 | – | 0.1 |  |  |
| Sword_Block | sword / shield / bow | 1.23 | – | 0.00 | 0.00 | – | 0.0 | pop 2204°/s upperarm_r |  |
| Sword_Dash | sword / shield / bow | 1.57 | – | 3.69 | 2.36 | 0 | 40.0 | slide 40.0 cm/s; pop 1942°/s upperarm_r |  |
| Sword_GroundPound ★ | sword / shield / bow | 1.17 | – | 0.00 | 0.00 | – | 0.0 | pop 2138°/s calf_r |  |
| Sword_Heavy_A ★ | sword / shield / bow | 0.73 | – | 1.39 | 1.89 | 0 | 447.0 | slide 447.0 cm/s; pop 2642°/s pelvis |  |
| Sword_Heavy_A_Rec ★ | sword / shield / bow | 1.00 | – | 0.34 | 0.34 | 0 | 447.0 | slide 447.0 cm/s |  |
| Sword_Heavy_B ★ | sword / shield / bow | 0.50 | – | 0.75 | 1.50 | 0 | 41.6 | slide 41.6 cm/s; pop 1925°/s thigh_l |  |
| Sword_Heavy_B_Rec ★ | sword / shield / bow | 0.77 | – | 0.12 | 0.16 | 0 | 24.7 |  |  |
| Sword_Heavy_C ★ | sword / shield / bow | 0.70 | – | 1.71 | 2.44 | 0 | 485.9 | slide 485.9 cm/s |  |
| Sword_Heavy_C_Rec ★ | sword / shield / bow | 0.57 | – | 0.00 | 0.00 | – | 5.1 |  |  |
| Sword_Heavy_Combo | sword / shield / bow | 4.33 | – | 5.32 | 1.23 | 0 | 37.2 | slide 37.2 cm/s; pop 2642°/s pelvis |  |
| Sword_Heavy_D ★ | sword / shield / bow | 2.33 | – | 1.41 | 0.60 | 0 | 7.9 |  |  |
| Sword_Light_A ★ | sword / shield / bow | 0.37 | – | 0.31 | 0.86 | 0 | 56.9 | slide 56.9 cm/s |  |
| Sword_Light_A_Rec ★ | sword / shield / bow | 0.50 | – | 0.00 | 0.00 | – | 0.0 |  |  |
| Sword_Light_B ★ | sword / shield / bow | 0.43 | – | 0.36 | 0.84 | 0 | 0.0 |  |  |
| Sword_Light_B_Rec ★ | sword / shield / bow | 0.57 | – | 0.00 | 0.00 | – | 2.4 |  |  |
| Sword_Light_C ★ | sword / shield / bow | 0.87 | – | 1.42 | 1.64 | 0 | 35.2 | slide 35.2 cm/s; pop 1961°/s lowerarm_r |  |
| Sword_Light_C_Rec ★ | sword / shield / bow | 0.70 | – | 0.00 | 0.00 | – | 423.3 | slide 423.3 cm/s |  |
| Sword_Light_Combo ★ | sword / shield / bow | 3.40 | – | 3.79 | 1.11 | 0 | 42.6 | slide 42.6 cm/s; wrist 70°; pop 1961°/s lowerarm_r |  |
| Sword_Light_D ★ | sword / shield / bow | 1.67 | – | 1.65 | 0.99 | 0 | 42.6 | slide 42.6 cm/s; wrist 70° |  |
| Sword_Regular_A | sword / shield / bow | 0.43 | – | 0.82 | 1.90 | 0 | 44.7 | slide 44.7 cm/s |  |
| Sword_Regular_A_Rec | sword / shield / bow | 0.97 | – | 0.31 | 0.32 | 0 | 24.1 | knee reversed ×1 |  |
| Sword_Regular_B | sword / shield / bow | 0.53 | – | 0.05 | 0.10 | 180 | 445.2 | slide 445.2 cm/s; pop 1925°/s upperarm_r |  |
| Sword_Regular_B_Rec | sword / shield / bow | 1.03 | – | 0.37 | 0.36 | 0 | 17.5 |  |  |
| Sword_Regular_C | sword / shield / bow | 2.00 | – | 1.56 | 0.78 | 0 | 0.0 |  |  |
| Sword_Regular_Combo | sword / shield / bow | 3.00 | – | 2.34 | 0.78 | 0 | 0.1 | pop 1925°/s upperarm_r |  |
| Sword_UpperCut ★ | sword / shield / bow | 0.70 | – | 0.00 | 0.00 | – | 0.0 | pop 3258°/s thigh_l |  |
| TreeChopping_Loop | farming / fishing / gathering | 0.97 | 0.04 | 0.00 | 0.00 | – | 0.0 |  |  |
| Turn180_L ★ | turn in place | 1.67 | – | 0.00 | 0.00 | – | 0.0 |  | turn on the spot (zombie or survivor reversing) |
| Turn180_R ★ | turn in place | 1.67 | – | 0.00 | 0.00 | – | 1.9 |  | turn on the spot, right |
| Walk_Bwd_L_Loop ★ | directional walk | 1.33 | 0.03 | 1.84 | 1.38 | 135 | 25.3 |  | survivor back-left |
| Walk_Bwd_Loop ★ | directional walk | 1.33 | 0.03 | 1.40 | 1.05 | 180 | 41.4 | slide 41.4 cm/s | survivor backpedal |
| Walk_Bwd_R_Loop ★ | directional walk | 1.33 | 0.04 | 1.84 | 1.38 | -135 | 25.3 |  | survivor back-right |
| Walk_Carry_Loop | interaction / carry / throw | 2.00 | 0.05 | 1.30 | 0.65 | 0 | 0.4 |  |  |
| Walk_Fwd_L_Loop ★ | directional walk | 1.33 | 0.03 | 1.41 | 1.06 | 45 | 16.5 |  | survivor walk forward-left |
| Walk_Fwd_Loop ★ | directional walk | 1.33 | 0.04 | 1.35 | 1.01 | 0 | 21.3 |  | survivor directional walk hub (aiming / slow movement) |
| Walk_Fwd_R_Loop ★ | directional walk | 1.33 | 0.03 | 1.41 | 1.06 | -45 | 16.5 |  | survivor walk forward-right |
| Walk_L_Loop ★ | directional walk | 1.33 | 0.03 | 0.90 | 0.68 | 90 | 18.9 | seam 0.0° / jump ×4.4 (ball_l) | survivor strafe left |
| Walk_R_Loop ★ | directional walk | 1.33 | 0.03 | 0.80 | 0.60 | -90 | 24.0 |  | survivor strafe right |
| WallRun_Jump_L ★ | traversal | 0.73 | – | 0.00 | 0.00 | – | 0.0 | pop 2837°/s calf_l |  |
| WallRun_Jump_R ★ | traversal | 0.73 | – | 0.00 | 0.00 | – | 0.0 | pop 2837°/s calf_r |  |
| WallRun_L_Loop ★ | traversal | 0.73 | 0.04 | 4.00 | 5.45 | 0 | 0.0 |  |  |
| WallRun_R_Loop ★ | traversal | 0.73 | 0.04 | 4.00 | 5.45 | 0 | 0.0 |  |  |
| Yes | idle / gesture | 2.50 | – | 0.00 | 0.00 | – | 1.3 |  | already in game (select confirm) |
| Zombie_Bite ★ | zombie action | 1.50 | – | 0.00 | 0.00 | – | 0.0 |  | standing bite attack: compare with the custom lunge-grab-bite (Attack_Lunge / Attack_Lunge_M) |
| Zombie_Idle_Loop | zombie action | 1.33 | 1.27 | 0.00 | 0.00 | – | 0.0 |  | zombie idle (already baked as part of the zombie rig set) |
| Zombie_Run_Bwd_L_Loop ★ | zombie directional locomotion | 0.73 | 0.03 | 2.83 | 3.86 | 135 | 15.9 |  | runner back-left |
| Zombie_Run_Bwd_Loop ★ | zombie directional locomotion | 0.73 | 0.03 | 3.00 | 4.09 | 180 | 28.4 |  | runner backing off |
| Zombie_Run_Bwd_R_Loop ★ | zombie directional locomotion | 0.73 | 0.03 | 2.83 | 3.86 | -135 | 15.9 |  | runner back-right |
| Zombie_Run_Fwd_L_Loop ★ | zombie directional locomotion | 0.73 | 0.04 | 2.83 | 3.86 | 45 | 15.9 |  | runner run, forward-left (curving charges) |
| Zombie_Run_Fwd_Loop ★ | zombie directional locomotion | 0.73 | 0.04 | 3.00 | 4.09 | 0 | 28.4 |  | runner run forward (8-way hub for runners) |
| Zombie_Run_Fwd_R_Loop ★ | zombie directional locomotion | 0.73 | 0.04 | 2.83 | 3.86 | -45 | 15.9 |  | runner run, forward-right |
| Zombie_Run_L_Loop ★ | zombie directional locomotion | 0.73 | 9.65 | 1.50 | 2.04 | 90 | 26.7 | seam 9.7° / jump ×1.1 (Head) | runner strafe left (flanking) |
| Zombie_Run_R_Loop ★ | zombie directional locomotion | 0.73 | 0.04 | 1.70 | 2.32 | -90 | 114.8 | slide 114.8 cm/s | runner strafe right |
| Zombie_Scratch | zombie action | 1.80 | – | 0.00 | 0.00 | – | 0.0 |  | already in game as Attack_Scratch |
| Zombie_Spawn ★ | zombie action | 2.83 | – | 0.00 | 0.00 | – | 13.0 |  | climbing out of the ground: wave entrance at open ground points (replaces Rise/LayToIdle for ground spawns) |
| Zombie_Walk_Bwd_L_Loop ★ | zombie directional locomotion | 1.33 | 0.03 | 1.77 | 1.33 | 135 | 36.3 | slide 36.3 cm/s | zombie back-left diagonal |
| Zombie_Walk_Bwd_Loop ★ | zombie directional locomotion | 1.33 | 0.05 | 1.60 | 1.20 | 180 | 34.1 | slide 34.1 cm/s | zombie backing off (after a shove, when crowded, while facing the player) |
| Zombie_Walk_Bwd_R_Loop ★ | zombie directional locomotion | 1.33 | 0.04 | 1.77 | 1.33 | -135 | 36.3 | slide 36.3 cm/s | zombie back-right diagonal |
| Zombie_Walk_Fwd_L_Loop ★ | zombie directional locomotion | 1.33 | 0.04 | 1.41 | 1.06 | 45 | 43.5 | slide 43.5 cm/s | zombie walk, forward-left diagonal (circling, side-stepping around obstacles and the horde) |
| Zombie_Walk_Fwd_Loop | zombie directional locomotion | 1.33 | 0.03 | 1.40 | 1.05 | 0 | 42.6 | slide 42.6 cm/s | zombie walk forward: the hub of the 8-way blend (existing mocap walks stay the forward styles) |
| Zombie_Walk_Fwd_R_Loop ★ | zombie directional locomotion | 1.33 | 0.03 | 1.41 | 1.06 | -45 | 43.5 | slide 43.5 cm/s | zombie walk, forward-right diagonal |
| Zombie_Walk_L_Loop ★ | zombie directional locomotion | 1.33 | 0.05 | 1.00 | 0.75 | 90 | 27.3 |  | zombie side-step left (separation, flanking, circling the player) |
| Zombie_Walk_R_Loop ★ | zombie directional locomotion | 1.33 | 0.04 | 1.00 | 0.75 | -90 | 31.2 | slide 31.2 cm/s | zombie side-step right |

