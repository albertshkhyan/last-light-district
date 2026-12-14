# M4: rifle arm jitter on keys

## Symptom
In the keyboard rifle run (3.99 m/s, a 44% walk / 56% jog blend), the left forearm jumped 6–8° between frames, once per step, on all four survivors.

## Cause
The jump came from the ground-contact raise of the hips (`PlayerModel.update`), not from the arm.

- In this blend, the walk pose combined with the jog's lower hips pushes a foot up to 5 cm below the floor. The hips are raised by the amount needed to keep the deepest foot on the floor.
- That raise was recomputed from scratch each frame. When the deepest foot lifted into its swing, the raise fell from about 8 cm to 3 cm in three frames (Fighter, t 2.98–3.03 s).
- The whole upper body dropped with it. The hands are IK'd to a gun that is low-passed and stays steady, so the shoulders moved jerkily while the hands didn't, and the forearms carried the difference.

## Fix
The raise now goes up at once and eases back down at `SINK_RELEASE` = 12/s.

Easing alone made the feet float, up to 3 cm at heel strike, and fewer feet were near the ground for the foot lock to plant (see the `audit_ease_only_*` rows below). So the part of the raise the feet don't need this frame (`sinkSpare`) is passed to `FootLock.update` as `drop`:

- Both legs are solved down by that amount, so each foot lands exactly where the old raise put it.
- Planting is tested at that lowered height.
- Zombies and the motion booth call `FootLock.update` with `drop` = 0, so they are unchanged.

## Results
All numbers are from the C_rifle_keys pass. "Before" = `qa/m3-survivor-refit/out/audit_final_*`, after = `out/audit_m4_*`.

Forearm jerk is the change in angular velocity from one frame to the next, in °/frame. "Steady" counts only steady running: no idle in the blend, not turning in place, and at least 0.6 s into a segment.

| survivor | hip drops > 1 cm/frame | forearm jerk p99 (steady) | forearm jerk max (steady) |
|---|---|---|---|
| defender | 70 → 0 | 2.74 → 2.27 | 3.24 → 2.46 |
| engineer | 63 → 0 | 4.33 → 2.67 | 5.01 → 3.05 |
| fighter  | 73 → 0 | 4.16 → 2.85 | 4.54 → 3.18 |
| scout    | 58 → 0 | 4.66 → 2.93 | 5.35 → 3.60 |

Stance-foot clearance (median, cm) and frames with a foot within 2 cm of the ground, before / ease only / M4:

| survivor | clearance p50 | grounded |
|---|---|---|
| defender | 2.58 / 4.17 / 3.14 | 302 / 229 / 296 |
| engineer | 3.91 / 5.35 / 3.99 | 263 / 212 / 264 |
| fighter  | 3.15 / 4.75 / 3.28 | 281 / 209 / 279 |
| scout    | 5.69 / 6.85 / 5.59 | 224 / 199 / 221 |

Other checks:
- IK error is 0 on every pass for all four survivors.
- Clusters are within ±1.
- The walk-pace rifle and pistol passes are unchanged or slightly better.
- The only page errors are the two 404s that were there before.

## Not fixed
- The arm still moves 7–8° in one frame at the top of each step's raise. The motion is real but now smooth, with no snap back.
- The single largest jerk is now the first frame of moving off from standing: about 8° at t 2.53 s and 9.03 s, as the directional walk blends in (clavicle kick). It was there before and is a separate fix.
- The root cause is the walk/jog blend pushing a foot below the floor. Fixing it in the blend would make the raise unnecessary.

## Reproduce (dev server on 5199)
```sh
PORT=5199 SURVIVOR=fighter node qa/gameplay-audit-2026-12-14/scripts/record_audit.mjs <dir>
node qa/gameplay-audit-2026-12-14/scripts/analyze.mjs <dir>
node qa/m4-rifle-arm-jitter/scripts/jitter_metrics.mjs qa/m3-survivor-refit/out/audit_final_fighter <dir>
node qa/m4-rifle-arm-jitter/scripts/feet_clearance.mjs C_rifle_keys qa/m3-survivor-refit/out/audit_final_fighter <dir>
# before | after video (the `sink` patch restores the instant release)
PORT=5199 SEQ=keys VIEW=side DIST=1.6 node qa/m2-armed-motion/scripts/game_video.mjs sink out.mp4 fighter rifle
```
