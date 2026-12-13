# QA report: survivors, animation, zombie locomotion

The videos and screenshots this report points to are kept out of the git repository because of their size
(about 240 MB). They were recorded from the dev labs and the game with Playwright.

Everything here was measured in headless desktop Chrome (Metal/ANGLE) on one Mac, driven by Playwright.
**No real phones or tablets were tested.** The "mobile" and "tablet" captures are desktop Chrome at those viewport
sizes with touch emulation.

Dev-only tools used for this report (not part of the production build: Vite builds only `index.html`):

- `anim-lab.html` / `src/lab/animLab.ts`: before/after survivor animation lab with four cameras and a foot-slide meter
- `zombie-lab.html` / `src/lab/zombieLab.ts`: before/after zombie scenes (crowd, injury, LOD)
- `src/dev/qa.ts`: `window.__qa` hooks used by the capture scripts

---

## 1. Character selection (Task 1)

| What | Where |
|---|---|
| Select screen, entrance, switch and confirm sequences, drag-rotate, interrupt | `qa/survivors/select_*.png` |
| Mobile and tablet viewport layouts (emulated, not real devices) | `qa/survivors/select_mobile_*.png`, `select_tablet_*.png` |
| Third person with every weapon: idle, aim and fire, reload, walk, sprint, jump, switch, death | `qa/survivors/tps_*.png` |
| First person per survivor | `qa/survivors/fps_*.png` |
| Hand-on-weapon grips (12 survivor/weapon pairs, 3 views each) | `qa/survivors/grip_*.png`, `grips_report.json` |
| Persistence across reload | `qa/survivors/persistence.json` |
| Demo video: select, browse, rotate, confirm, gameplay | `qa/survivors/demo.mp4` |

**Locked ability.** The Engineer's *Field Repairs* needs generators, which the game does not have yet. It is shown as
locked and has no effect.

### Survivor models (shipped files, after meshopt and WebP)

The sources are 4 Meshy GLBs (43.4 MB in total, kept unmodified in the asset library). The shipped total is 7.3 MB.

| Survivor | Model | Full: size / triangles / vertices | Lite (menu thumbnails, far LOD): size / triangles / vertices |
|---|---|---|---|
| Engineer | orange_hoodie | 1.47 MB / 49,257 / 41,339 | 0.51 MB / 19,999 / 19,028 |
| Defender | plaid_jacket | 1.33 MB / 49,168 / 36,366 | 0.46 MB / 20,000 / 17,126 |
| Fighter | field_jacket | 1.49 MB / 49,616 / 38,110 | 0.51 MB / 20,000 / 18,213 |
| Scout | grey_hoodie | 1.38 MB / 49,236 / 37,035 | 0.47 MB / 20,000 / 17,182 |

- **Textures:** 2048² WebP base colour, normal and metal-roughness on the full models.
- **Portraits:** 12 KB WebP each.
- **Skeleton:** the 65-bone UAL skeleton shared with the zombies. Animation clips are retargeted at load time.

---

## 2. Character animation audit and fix (Task 2)

**Videos:**
- `qa/animation/animation_<survivor>_before_after.mp4`: top row is BEFORE (old rig, old locomotion), bottom row is
  AFTER. Each row has front, side, back and third-person cameras.
- The 14 actions run in order: idle, walk, jog, sprint, backward, strafe, turning, jump, landing, aim, shoot, reload,
  weapon switch, death.
- The numbers are in `qa/animation/<survivor>_results.json`.

**The slide meter.**
- Every frame, for each foot on the ground, it measures how fast the planted point (the ball of the foot, or the heel
  before the heel rises) moves over the ground. A planted foot should not move at all.
- A foot counts as on the ground when that point is within 2 cm (ball) or 3 cm (heel) of its standing height and the
  body is not airborne.
- "toe min" is the lowest the ball of the foot goes relative to the floor. Below 0 means it is through the floor.

### Root causes, shared by all four (same Meshy-to-UAL pipeline)

| Defect seen | Root cause | Fix |
|---|---|---|
| White spikes from the Engineer's hands; club-like hands on the Fighter and Scout | The auto-rig placed the finger bones outside the glove mesh: only 3–8 of 40 finger joints were inside the hand. About 2,100–2,500 finger vertices were weighted to bones 13–15 cm away, and 18–20 finger bones had no vertices at all. Curling the fingers tore the glove into shards or left a solid mitten. A loop bug in `rig_survivor.py` also left stale vertex groups. | `scripts/blender/hand_fit.py`: fit each finger chain to the mesh contour, fix the bone rolls, then re-skin the hands. The vertex-group loop is fixed. |
| Crossed-arm idle on the select screen: forearms and hands passing through each other (Engineer) | Retargeting matched bone directions only, so the roll of the hand and fingers around the forearm was arbitrary: up to about 50° of twist against the source. Together with the torn hand skin, this pushed the hands into the opposite arm. | `retargetClips` now also aligns the twist, using the knuckle line (index to pinky) as reference: full weight on the hand and fingers, half on the forearm. Checked from rotated views on the select screen. |
| Feet sliding: 45–375 cm/s in every moving action | Walk, jog and sprint played at fixed rates whatever the ground speed. Cross-fades mixed clips that were out of phase. Strafing and backpedalling used the forward clip. | `Gait.ts` measures each clip's real speed, cycle and contact phase on load. One shared stride phase drives the speed-weighted blend. The legs yaw toward the direction of travel and the spine counter-twists. Two-bone IK foot locking (`FootLock.ts`) is pivot-aware: it holds the heel, then the ball. |
| Toes 7–9 cm through the floor | Blending clips with different hip heights. Also the feet reaching down for a landing, in the last airborne frames. | A ground constraint each frame raises the hips if any ankle or toe would go below standing height. In the air it uses the take-off height as the floor, only between that height and 45 cm above it, so stepping off a ledge is not affected. |
| Jump played as a single loop; landing slid | No takeoff or landing states | Added takeoff (`Jump_Start` from the push-off), air, and landing (`Jump_Land`). The standing landing fades with ground speed, so a running landing rolls straight into the stride instead of sliding over planted feet. A running landing also starts the stride at a touchdown, so the landing foot gets a whole stance to stay planted. |
| Turning in place twisted the legs, then snapped | No steps: the idle pose was rotated over planted feet | Turning in place now has steps. Past 57°, the feet step around one at a time, turn side first, each lifted 7 cm and carried to its new spot while it is up. |
| Reversing a strafe swung the hips through 160° over planted feet | The forward/backward leg mapping flipped at once | Hysteresis between the forward and backward mappings near 90°, and the hips turn at most 7 rad/s, so a sharp change of direction is stepped through. |
| Weapon switch had no body motion | — | The gun dips and turns in, driven by the weapon's switch timer. |
| Hands floating off or through the weapons after the re-rig | Grip poses fitted to the old hands | All 12 survivor/weapon grips refitted: wrist error 0 mm, 0 penetrating finger segments (`qa/survivors/grips_report.json`). |

### Per character

| Survivor (model) | Finger joints inside the hand mesh, before → after | Specific notes |
|---|---|---|
| Engineer (orange_hoodie) | 3/40 → 40/40 | Had the white spikes, the worst torn skin. Crossed-arm clipping fixed by the twist alignment plus re-skinned hands. |
| Defender (plaid_jacket) | 4/40 → 37/40 | Thick glove. Three fingertip joints sit on the glove surface rather than inside it, with no visible effect. Largest hand roll correction (67°). |
| Fighter (field_jacket) | 4/40 → 40/40 | Club hands. Its sprint clip measures slower than its jog (6.0 vs 6.4 m/s), which the measured-speed blend handles. Worst landing slide before the landing fade. |
| Scout (grey_hoodie) | 8/40 → 40/40 | Club hands. |

### Measured planted-foot slide, cm/s mean (before → after)

| action | Engineer | Defender | Fighter | Scout |
|---|---|---|---|---|
| idle | 0.4 → 0.4 | 0.5 → 0.5 | 0.5 → 0.6 | 0.5 → 0.5 |
| walk | 57.8 → 1.9 | 56.6 → 2 | 55.1 → 1.3 | 55.8 → 1.3 |
| jog | 300.1 → 0.1 | 311.1 → 0.1 | 327.7 → 0 | 322.4 → 0 |
| sprint | 215.9 → 0 | 220.9 → 0 | 228.5 → 0 | 225.9 → 0 |
| backward | 267.8 → 3.2 | 269.5 → 1.7 | 279.9 → 2.7 | 276.6 → 2.8 |
| strafe | 346.5 → 0.8 | 362.7 → 11.3 | 375.7 → 6.3 | 373.1 → 7.9 |
| turning | 45.5 → 4.8 | 44.6 → 4.7 | 47.1 → 4 | 47.6 → 5.4 |
| jump | 291.6 → 0.1 | 304.8 → 1 | 316.3 → 1.6 | 312.5 → 0.6 |
| landing | 9.4 → 6.3 | 14.3 → 0.8 | 14.9 → 0.2 | 14.4 → 0.2 |
| aim | 0.5 → 0 | 0.5 → 0 | 0.5 → 0 | 0.5 → 0 |
| shoot | 0.5 → 0 | 0.5 → 0 | 0.5 → 0 | 0.5 → 0 |
| reload | 0.5 → 0 | 0.5 → 0 | 0.5 → 0 | 0.5 → 0 |
| weapon switch | 0.5 → 0 | 0.5 → 0 | 0.5 → 0 | 0.5 → 0 |
| death | 0.4 → 0 | 0.5 → 0 | 0.5 → 0 | 0.5 → 0 |
| lowest toe, cm (death excluded) | -8.6 → 1.5 | -7.5 → 1.6 | -7.2 → 1.6 | -7.4 → 1.6 |
| foot-lock releases, whole run (after) | 10 | 10 | 11 | 8 |

- **Medians:** 0 cm/s after, in every moving action for every survivor. What remains in the means is a frame or two of
  catch-up when a lock releases. That happens mostly on the lab's instant input flips (strafe-left straight to
  running forward). Means vary by a few cm/s between identical headless runs.
- **Death:** excluded from the toe figure because the body falls to the floor.
- **Idle:** reads 0.4–0.6 cm/s in both rows. That is the idle clip's own weight shift, within the meter's noise.

---

## 3. Zombie locomotion variation (Task 3)

**Code:**
- `src/game/zombie/variation.ts`: catalogue of styles, a seeded per-zombie profile, and injury → style.
- `src/game/zombie/ZombieMotion.ts`: an additive procedural layer within joint limits, plus the procedural crawl.
- `src/game/Zombies.ts`: speed-synced base clips, injury states, turn-rate limits, foot locking, and animation LOD.

**Styles:** standard walk and run, left and right limp, dragging foot, hunched, staggering, arms-forward, arms-down,
broken arm (left or right), twitching, aggressive, heavy, unstable run, feral sprint, crawl.

**Profile.** Each zombie gets a profile once, at spawn, from its seed: clip, phase, speed, lean, head tilt, shoulder
asymmetry, arm swing, stride and twitch. Nothing is re-randomised per frame.

**Injuries.** Hit regions come from limb capsules and drive the states: healthy, injured, left leg, right leg, arm,
critical, knocked down, crawling. Two leg wounds turn a limp into a dragged foot. Losing both legs (or three leg hits
with HP below half) makes a crawler, which pulls itself along with world-planted hands and lunges to attack.

**Videos** (left half BEFORE, the old single-clip zombies; right half AFTER):

| Video | Scene | Update cost per frame, before → after |
|---|---|---|
| `qa/zombies/zombies_crowd.mp4` | 24 zombies, 12 distinct styles in this seed | 0.36 → 0.83 ms |
| `qa/zombies/zombies_injury.mp4` | Scripted shots: limp → dragged foot → crawl, broken arm, knock-down, critical stagger, a runner shot in the leg | 0.12 → 0.35 ms |
| `qa/zombies/zombies_lod.mp4` | Zombies at 5–60 m | 0.14 → 0.20 ms |

**Measurements:**
- **Foot sliding:** 0 foot-lock releases in all three scenes. A foot counts as planted only while it is nearly still
  over the ground, so a shuffling swing foot is not locked.
- **Planted share:** about 0.55 of steps for walkers and 0.2–0.3 for runners.
- **Animation LOD:**
  - near (< 14 m): every frame, full layer and foot lock
  - medium (< 32 m): 30 fps
  - far: 12 fps, no procedural layer, no foot lock
- **Real gameplay check:** wave 1 with real spawns and auto-aim fire, 0 errors. Leg hits produced limps, crawlers and a
  critical stagger, and kills registered.
