# M6: turning in place

## Symptom
When the player stands and the aim moves past the turn limit, the body turns its feet to face the aim. Each such turn snapped the hips 6–13° and the spine 5–9° in a single frame, at the start and again at the end of the turn. This happened on all four survivors, and the forearms carried it (4–9°/frame).

## Cause
Two things in `PlayerModel` switched on and off within one frame:
- **The feet's rotation.** The feet came round at a set 3.5 rad/s, from the first frame to the last, so the hips' turn rate stepped by about 3.4°/frame at the start and at the end.
- **The turn step's share of the blend.** It was driven by the stride speed jumping between 0 and 0.6 m/s. The side-step clip went from 0 to 23% weight in one frame at the start, and dropped 17% in one frame at the end.

## Fix (`src/game/PlayerModel.ts`)
- **The feet follow the aim on a critically damped spring** (`TURN_SPRING` 12, capped at `TURN_SPEED_MAX` 6 rad/s), instead of turning at a set rate.
  - A turn from the 1 rad limit peaks at about 4.4 rad/s and settles in about 0.45 s.
  - The spring keeps running after the turn ends, until it has settled.
- **The turn step's share is sprung in and out** (`TURN_STEP_EASE` 20).
- **`spring()`** is a scalar critically damped step, solved exactly. It is now shared with the hip ground-contact raise (M5).

## Test
`record_audit.mjs` has an opt-in pass D (`STAND=1`): standing with the rifle while the mouse turns the aim.
- a 70° flick over 0.25 s
- a 30° drift over 1.5 s (the late re-squaring turn)
- a 150° swing over 0.6 s

Together with the turn after the strafe stop in pass C, that gives 4 turns per survivor.

## Results
M5 (`out/audit_m5_*`, recorded with pass D) → M6 (`out/audit_m6_*`). The jerk columns are the largest change of angular velocity per frame (deg/frame) from 0.05 s before each turn to 1.2 s after it: hips and spine after the leg turn, forearm as seen. Ranges cover the four survivors (`scripts/turn_jerk.mjs`).

| turn | hips | spine | forearm | turn time (ms) | largest twist from aim |
|---|---|---|---|---|---|
| after strafe stop (C) | 11.7–12.8 → 2.0–2.3 | 8.5–8.9 → 1.3–1.4 | 4.3–7.3 → 0.4–0.7 | 233–250 → 416–433 | 46–51° → 48–54° |
| flick 70° | 5.5–6.5 → 2.8–4.6 | 5.2–5.6 → 1.4–2.3 | 4.4–4.8 → 0.3–0.6 | 333 → 533–550 | 31–33° → 40–41° |
| drift 30° | 11.4–12.5 → 1.4 | 8.5–8.7 → 1.0 | 4.1–7.8 → 0.4–0.6 | 83–100 → 567–583 | 17° → 20° |
| swing 150° | 11.8–12.3 → 2.4–3.8 | 8.6–8.7 → 1.2–1.9 | 4.7–8.6 → 0.4–0.7 | 767–783 → 867–883 | 44–46° → 40° |

How to read the remaining hip jerk on the flick and swing: it is mostly the mouse turning the root, about 4.7°/frame at the flick's start and stop. The hips stay put in the world while the root turns, so in root space the measurement shows that motion.

Other checks:
- The analyzer's spike clusters in pass D fell from 11–12 to 1–3 per survivor.
- In pass C, the largest forearm jerk anywhere was this turn, so it fell too (for example fighter 7.25 → 3.96).
- IK error is 0 on every pass for all four survivors.
- Move-off, stop and strafe kicks, steady running, stance-foot clearance, and the walk-pace and pistol passes are within run-to-run noise of M5.
- The only page errors are the two 404s that were there before.

Trade-offs (reviewed on video and approved):
- Turns take longer: about 420 ms instead of 250 after a strafe stop, and about 580 ms instead of 100 for the small re-squaring turn.
- The hips lag the aim more on a quick flick, up to 40° from it instead of 31°. The turn limit is 57°.
- Grounded-foot slide during the turns, summed over all 16, fell from about 1150 cm to 870 cm. The slow drift turn slides a little more (32–46 → 40–55 cm) because it now lasts longer.

## Reproduce (dev server on 5199)
```sh
PORT=5199 STAND=1 SURVIVOR=fighter node qa/gameplay-audit-2026-12-14/scripts/record_audit.mjs <dir>
node qa/gameplay-audit-2026-12-14/scripts/analyze.mjs <dir>
node qa/m6-turn-in-place/scripts/turn_jerk.mjs <beforeDir> <dir>
# before | after video (the `m6` patch restores the set-rate turn and the switched turn step)
PORT=5199 SEQ=stand VIEW=top node qa/m2-armed-motion/scripts/game_video.mjs m6 out.mp4 fighter rifle
```
