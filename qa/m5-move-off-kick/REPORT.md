# M5: the arm kick when moving off, stopping and strafing on keys

## Symptom
When a key is pressed or let go in the keyboard rifle run, the collarbones and forearms jumped 5–9° in a single frame on all four survivors. This happened on moving off, on stopping and on entering a strafe. It was the largest arm jolt left after M4.

## Cause
At a keypress the body's speed steps from 0 to 0.85 m/s in one frame, and the leg blend moves within about four frames to follow it. Three things carried that step up into the arms:

1. **Chest, collarbones and upper arms.** The blend turned the hips and chest 3–4° in one frame. The arm IK (HandRig) starts from the clip's collarbones and keeps its upper-arm twist, so the collarbone and upper arm kicked as well.
2. **The ground-contact raise of the hips.** After M4 it still rose at once, and moving off raised it 1.6 cm in one frame.
3. **The gun anchor's rate.** On a velocity change it stepped from 8/s to 30/s at once, so the gun lurched 1.7 cm on the first frame of stopping.

Two fixes were tried and dropped:
- **Slower blend weights.** Each stage at the base rate cut the kicks by about 65–70%, but the legs then stood still while the body moved off, and the grounded feet skated 28–41 cm (against 5 cm). The legs need the fast blend.
- **Two-stage weights at the same mean delay.** This only reduced the kicks by about 25%. At 60 fps a 70 ms blend lasts too few frames to ease.

## Fix (`src/game/PlayerModel.ts`, `src/game/FootLock.ts`)
- **`QuatSpring`, a critically damped spring on a rotation.** It is solved exactly, so it is stable at any time step. Two uses:
  - The chest's orientation against the root follows one, spread over the three spine joints (`CHEST_SPRING` 30). This happens before the aim pitch, so aiming is never sprung.
  - The collarbones' and upper arms' local rotations follow the same spring before HandRig runs. The gesture takes over from them as it does from the grip.
- **The hip raise is sprung both ways** (`SINK_SPRING` 25, critically damped, mean delay 80 ms). The difference between the raise and what the feet need (`sinkSpare`, now possibly negative) goes to FootLock as `drop`, which can now also raise the feet: where the hips lag below, the knees bend.
- **The gun anchor's rate is eased** between its two values (`GUN_ANCHOR_EASE` 15).

## Results
All numbers are from the C_rifle_keys pass, M4 (`qa/m4-rifle-arm-jitter/out/audit_m4_*`) → M5 (`out/audit_m5_*`). Jerk is the change in angular velocity between frames, in °/frame, taken as the maximum within 0.6 s of each input change.

| survivor | clavL, move-off 2.5 s / 9.0 s | farmL, move-off 2.5 s / 9.0 s | farmL, stop 6.5 s | farmL, strafe 15 s | steady farmL p99 |
|---|---|---|---|---|---|
| defender | 7.08 / 5.01 → 0.90 / 0.81 | 4.60 / 7.60 → 2.43 / 3.48 | 2.70 → 1.65 | 2.22 → 1.22 | 2.27 → 2.01 |
| engineer | 4.32 / 5.79 → 0.62 / 0.86 | 9.13 / 4.89 → 4.03 / 2.85 | 2.28 → 1.74 | 5.04 → 2.48 | 2.67 → 2.20 |
| fighter  | 7.22 / 5.32 → 1.04 / 0.74 | 7.18 / 9.09 → 2.86 / 3.61 | 5.69 → 3.13 | 5.55 → 2.81 | 2.85 → 2.51 |
| scout    | 4.77 / 5.80 → 0.58 / 0.73 | 7.73 / 7.51 → 4.55 / 3.36 | 2.11 → 2.14 | 6.08 → 2.75 | 2.93 → 2.40 |

Other checks:
- IK error is 0 on every pass for all four survivors.
- Stance-foot clearance and the number of grounded frames match M4.
- The legs answer the keys as fast as before: idle falls below 0.5 within 50–67 ms of the keypress.
- The analyzer's spiking bone-frames fell by about half (fighter 239 → 134, scout 250 → 137). The cluster count rose on two passes only because large clusters split into smaller ones.
- The only page errors are the two 404s that were there before.

Foot slide at the transitions (`transition_feet.mjs`) shows no consistent change. It varies by ±15 cm between runs of the same code, depending on the stride phase when the key lands. For example, the fighter's strafe entry measured 18 cm and 33 cm on one build.

## Not fixed
- **Turning in place after a strafe stop (t ≈ 20.4 s).** The step that starts the turn swings the hips 8° and the spine 10° in one frame, already in the clip blend. It was the same in M4.
- **Strafe entry.** The feet slide 30–45 cm on some survivors, as in every earlier version.

## Reproduce (dev server on 5199)
```sh
PORT=5199 SURVIVOR=fighter node qa/gameplay-audit-2026-12-14/scripts/record_audit.mjs <dir>
node qa/gameplay-audit-2026-12-14/scripts/analyze.mjs <dir>
node qa/m5-move-off-kick/scripts/transition_jerk.mjs qa/m4-rifle-arm-jitter/out/audit_m4_fighter <dir>
node qa/m5-move-off-kick/scripts/transition_feet.mjs C_rifle_keys qa/m4-rifle-arm-jitter/out/audit_m4_fighter <dir>
node qa/m4-rifle-arm-jitter/scripts/jitter_metrics.mjs qa/m4-rifle-arm-jitter/out/audit_m4_fighter <dir>
# before | after video (the `m5` patch restores the M4 behaviour)
PORT=5199 SEQ=keys VIEW=side DIST=1.6 node qa/m2-armed-motion/scripts/game_video.mjs m5 out.mp4 fighter rifle
```
