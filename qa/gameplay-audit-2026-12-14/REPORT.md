# Defender v2 — upper-body gameplay audit (2026-12-14)

Audit only. The live Defender walk, all assets and all gameplay code are unchanged; everything here lives under
`qa/gameplay-audit-2026-12-14/`. The game ran on the dev build (Vite :5241). It was driven through `window.__qa` /
`window.__game`, and observed by a probe injected into the page at runtime (`scripts/probe.js`). The probe wraps the live
`PlayerModel`'s `mixer.update` and `HandRig.pose`. It changes nothing on disk, and in live mode it leaves the game's
behaviour unchanged (see "Method").

## The video

`out/defender_v2_gameplay_audit.mp4` is 21.3 s, 1600×900, from the normal gameplay camera: third person, FOV 75, boom
0.55 / 0.22 / 2.6, HUD on. Defender v2 holds the rifle from the hip and moves with the analog stick at 1.4 m/s, the
speed of the walk clip. A burned-in clock shows the time, segment, speed, leg yaw, directional share and the clip weights.

| t (s) | segment |
|---|---|
| 0.0 | idle, armed (hip) |
| 2.5 | idle → walk |
| 6.5 | walk → idle |
| 9.0 | idle → walk |
| 11.5 | 90° turn right while walking (mouse, over 1.0 s) |
| 13.5 | walking on the new heading |
| 15.0 | walk → strafe right |
| 19.0 | strafe → idle |

The night lighting is the game's own, so the body is dark at this camera. `out/stills/*_brightened.png` are crops of the
same video with the brightness lifted, as an inspection aid only.

The same sequence was also logged with no video:

- **B:** the pistol at 1.4 m/s.
- **C:** the rifle on keys, at full walkSpeed of 3.99 m/s, where the stride is 44% walk and 56% jog.
- **ADS:** the rifle on keys while aiming, at 2.19 m/s (`out/ads_strafe.json`).

The capture ran at 61 fps with 1261 frames per pass, and the page threw no errors.

## Findings

These are measured in character (root) space. A "spike" is a per-frame step at least 4× the local median and at least
2.5° or 2.5 cm, normalised to 60 fps. At 1080p, the gameplay camera shows about 260 px per metre at the character.

| # | Issue | Where it is visible | Size | Cause |
|---|---|---|---|---|
| 1 | **Single-frame body twitch / gun jump**: the whole body flips between two tilts | every state, mostly idle → walk and walking | gun and shoulders jump 2.6–3 cm in one frame (≈ 7–8 px), **63 times in 21 s** (pass A) | **blending / playback**: `RestPose.apply()` every frame × three.js's write-on-change mixer (below) |
| 2 | **Idle hip pop**: the hips rise 2.1 cm per frame for 3 frames, then drop back | idle, twice per Idle_Loop cycle (clip time ≈ 0.04 s and 1.30 s) | up to **6.2–6.7 cm** (≈ 16 px), gun follows | same mechanism; the hip lift adds onto a hips position the mixer did not rewrite |
| 3 | **Gun sway and support-elbow pumping** while moving | continuous; strongest at keyboard speed | gun bob x/y/z **15 / 18 / 11 cm** on keys (8 / 6 / 7 cm at 1.4 m/s); left elbow **26° ↔ 132°** every stride on keys (75–107° at walk) | **source clip** (unarmed UAL locomotion: Jog_Fwd_Loop chest swing 80°, shoulder excursion 30% of hip height) carried by the **upper-body override**, which places the gun from the animated right shoulder |
| 4 | **Strafe entry hands off through a 79° hip swing**: for ~0.5 s the forward walk is turned under the aimed chest, then it unwinds while Walk_R_Loop fades in | walk → strafe at walk pace (analog stick) | legYaw 0 → 79° → 0 over 15.05–16.1 s; visible in `out/stills/strafe_entry_14.9-16.2s_brightened.png` | **animation blending**: the directional walk set drops out (dirK 1 → 0 in 0.2 s) during the diagonal and only comes back at 15.55 s |
| 5 | **Pistol support hand leaves the gun / forearm roll flips** while strafing right | pistol, strafe at walk pace | left-hand IK overreach > 1 cm in 98 of 240 frames, max **4.5 cm**; 74 forearm steps > 2.5°/frame, all with the elbow nearly straight (6–25°) | **upper-body pose override** (arm IK at full extension: the bend plane is poorly defined), driven by the source Walk_R shoulder excursion (4 cm sideways) |

### What checked out clean

- **Right wrist / main hand.** Rifle and pistol both have zero IK error in every segment, with no overreach. Wrist bend is
  constant: rifle 19.4°, pistol 41.2°. The gun's rotation is locked to the aim, with zero rotational steps.
- **Rifle support hand.** Zero IK error in every segment. Wrist bend is 24–32°.
- **90° turn while walking.** No snap. Leg yaw peaks at −6°, and the per-frame peaks during the turn match steady
  walking.
- **Idle ↔ walk crossfades.** The chest and clavicles peak at 2.5–3.8°/frame against ~0.5 at rest. That is the crossfade
  itself (rate 14), smooth, with no reversal.
- **Retargeting.** It is faithful. On the source rig and on Defender, clavicle and chest swing match to 0.1°, and shoulder
  excursion is within 0.5 cm (the hip-height difference). See `out/source_vs_retarget.json`.
- **Static pose note, not motion.** The pistol support wrist bends 73° at idle. That comes from the grip profile, not
  the animation. It is worth a look in the grip editor some time.
- **Keyboard strafing.** At 3.99 and 2.19 m/s (hip and ADS) the side-step loops never engage, because dirK stays 0. Every
  keyboard strafe is a forward walk/jog with the legs turned the full 80° (LEG_YAW_MAX). This is by design, a gap in clip
  coverage rather than a glitch, and it is lower body.

## How each issue was isolated

**Three snapshot stages per frame.**

- `clip`: right after `mixer.update`, which is clip sampling plus blend weights.
- `torso`: right before `HandRig.pose`, after the leg-yaw counter-twist, aim pitch and bladed stance.
- `final`: after the arm IK.

An issue first seen in `clip` is in the clips or the blend. One first seen in `torso` comes from PlayerModel's torso
overrides. One first seen in `final` comes from the arm IK.

**Issues 1–2 appear in `clip`. They are not in the clips: they come from how the clips are applied.**

- three.js's `PropertyMixer.apply` writes a bone only when its mixed value changed since its last write.
- `PlayerModel.update` resets every bone's rotation to rest each frame (`this.rest.apply()`,
  `src/game/PlayerModel.ts:557`) before `mixer.update`. It also rewrites the hips position afterwards (the
  ground-contact lift, `:578`).
- So any channel whose clip value holds still is not rewritten. Its rotation shows the **rest pose** for those frames;
  its hips position **keeps last frame's lifted value**, and the lift stacks on top of it.

**Probes that confirmed it.**

- `scripts/probe_mixer.mjs` compares the mixer's output with the clip track evaluated at the action's time, in idle.
  Over 240 frames, the hips were wrong in 9 frames by up to 6.73 cm, in stacking +2.06 cm steps. The right hand sat at
  rest instead of the clip in 129 frames, 20° off.
- The probe marks every animated channel before the mixer runs and lists the ones it did not write. 12–17 of the 66
  channels go unwritten every frame. Most are leaf bones and fingers, which are harmless: the arm IK overrides the
  fingers while armed. The one that matters is `root.quaternion`.
- The retargeted root key is constant, **1.09° from the root's rest rotation**, in every locomotion clip. So the root sits
  at rest, and jumps to its keyed value only on frames where a blend makes it change. That toggle is issue 1:
  **81 root write/no-write flips fall within ±1 frame of the 63 gun/shoulder spike clusters.**

**Issue 3.** The motion is already in `clip`. The same clips sampled alone, on the source mannequin and on Defender
(`scripts/source_vs_retarget.mjs`), carry the same swing, so it is source content. The override then hangs the gun on
it, which turns an unarmed shoulder swing into gun motion.

**Issue 4.** First visible in the blend state: `dirK`, the leg yaw, and the weights in `out/frames.json` at 15.0–16.2 s.
That the cadence test in `directional()` (`fits`, `PlayerModel.ts:511`) is what fails on the diagonal is my reading of
the code. I did not trace it frame by frame.

**Issue 5.** First seen in `final`. The `clip` and `torso` stages are smooth at those frames, and every forearm flip
happens at near-straight elbow flex.

## Recommendation: one fix

**Fix the mixer write-skip in PlayerModel (issues 1 and 2).** At the start of each frame, restore the mixer's last
output instead of the rest pose:

- after `mixer.update`, snapshot the local quaternion and position of every bone the clips animate;
- before the next `mixer.update`, put that snapshot back for those bones, where `rest.apply()` is now;
- bones no clip animates keep the rest reset.

A channel the mixer skips then shows its true, unchanged clip value. The hips position is also put back to its
pre-lift value, so the lift no longer stacks. This is about 15 lines in `PlayerModel.ts`, survivors only: zombies do not
use RestPose.

**Why this one.**

- It is the only source of real upper-body snaps. It is the only finding that is a bug rather than a tuning or
  clip-coverage choice.
- It affects every survivor in every state.
- It is cheap, and its effect is already demonstrated (below).
- It also corrupts any later upper-body tuning, issue 3's included: that work would otherwise be tuned on a body that
  flickers between two tilts and pops at idle.

**The trade-off.** Issue 3 is the largest continuous visible deviation at keyboard speed, and it is the right next fix:
anchor the gun to a damped chest frame instead of the raw animated shoulder, or cut the clavicle and spine swing while
armed. But it changes feel, and I have not verified a fix for it.

### Already verified by emulation (runtime only, no code change)

`AUDIT_FIX=1 scripts/record_audit.mjs` replays the same sequence with the probe putting back the mixer's last written
value for skipped channels. That is the proposed fix, emulated. Outputs:

- `out_fix/defender_v2_gameplay_audit_fix_emulated.mp4`
- `out/compare_fix.json`

| | live | fix emulated |
|---|---|---|
| all spike clusters, pass A / B / C | 95 / 46 / 36 | **7 / 14 / 8** |
| gun or shoulder spike clusters, A / B / C | 63 / 12 / 9 | **1 / 0 / 3** |
| idle hips pop, A / B / C | 6.18 / 4.12 / 6.17 cm | **0.02 / 0.01 / 0.01 cm** |
| clip-stage hand flicker clusters, idle, A | 32 | **0** |
| new spikes introduced | — | none; the arm and chest clusters left over are issues 4 and 5 and the normal crossfades |

One steady-state change to expect: the root now stays at its keyed 1.09° instead of mostly at rest. That is a constant
lean of ~1°, which matches what `measureGait` and the motion booth already sample, since they use fresh mixers.

### How I would verify the real fix

1. **Same capture, no emulation.**
   - Run `node qa/gameplay-audit-2026-12-14/scripts/record_audit.mjs qa/gameplay-audit-2026-12-14/out_after`, then
     `scripts/analyze.mjs out_after`, then `scripts/compare_fix.mjs` after pointing it at `out_after`.
   - Pass criteria: unwritten channels still show up (the mixer behaves the same) but no longer produce spikes. Gun or
     shoulder clusters ≤ 3 per pass. Idle hips pop < 0.1 cm. Clip-stage hand clusters 0. No new `final.*` or `torso.*`
     clusters against the emulated run.
2. **Mixer probe.** `scripts/probe_mixer.mjs` must report 0 frames with hips wrong and 0 frames with the hand off the
   clip, out of 240.
3. **Lean regression.**
   - Re-run `qa/unreal-test-2026-12-14/scripts/foot_ik_compare.mjs`. The game row's mid-stance slide should stay within
     noise of L 2.16/2.39, R 2.27/2.47 cm.
   - The FootLock planted height should still show no penetration.
4. **Other bodies.** Repeat step 1 with `__qa.start(true, id)` for engineer, fighter and scout, then a bandage gesture
   and a death. The gesture and death clips drive the arms directly, so the hand-at-rest flicker would be visible there
   if it is not fixed.
5. **Eyes.** Compare the new video with this one side by side at idle 0–2.5 s and idle → walk 2.5–4 s, from the gameplay
   camera and from `__qa.view('side', 1.2)`. The twitch is 7–16 px at 1080p, easier to see in the brighter side view.

## Files

Paths are relative to `qa/gameplay-audit-2026-12-14/`.

- **`scripts/probe.js`**: in-page probe. Three-stage snapshots, write-skip detection, the optional fix emulation, the
  scripted input and the on-screen clock.
- **`scripts/record_audit.mjs`**: video plus passes A, B and C. Set `AUDIT_FIX=1` for the emulated fix.
- **`scripts/analyze.mjs`**: spikes, transitions and per-segment metrics (`analysis.json`).
- **`scripts/compare_fix.mjs`**: live against the fix emulation (`compare_fix.json`).
- **`scripts/probe_mixer.mjs`**: mixer output against the clip track (`mixer_probe.json`).
- **`scripts/source_vs_retarget.mjs`**: isolated clips on the source rig and on Defender (`source_vs_retarget.json`).
- **`scripts/ads_strafe.mjs`**: keyboard ADS strafe (`ads_strafe.json`).
- **`out/`**:
  - the video;
  - `frames.json`: every frame of all three passes;
  - `stills/`: contact sheet, brightened strafe-entry and idle crops, live-against-fix strips;
  - `raw/full_session.webm`: all three passes, uncut.
- **`out_fix/`**: the same, with the fix emulated.

---

# Fix implemented: survivor MixerPose (2026-12-14, second pass)

The change is confined to `src/game/PlayerModel.ts`. Gun sway, strafe blending, pistol IK and sprint calibration are
untouched.

**What it does.** A small `MixerPose` class at the bottom of the file holds the mixer's raw output: the
quaternion, position and scale of every channel any action animates, the bandage gesture included. `update()` now runs
these steps:

1. `rest.apply()`, unchanged.
2. `mixerPose.restore()`: every animated channel goes back to last frame's raw mixer value.
3. `mixer.update(dt)`.
4. `mixerPose.capture()`: the new raw output is saved, immediately after the mixer and before the hip lift, leg yaw,
   aim, bladed stance, gesture blend and hand IK.

A channel no scheduled action drives any more (its actions were stopped) is left as the mixer leaves it: rest rotation,
bind position. A stopped action therefore cannot freeze a bone at its last clip value.

**Refresh on model change.** The cache is built in `use()` from the fresh instance's bind pose, after the actions and the
gesture exist. `use()` is the only place a model or skeleton is swapped. `tsc --noEmit` passes.

## Verification

**Fix on and off.** "Off" is the same served module with its one `this.mixerPose.restore();` call blanked by Playwright
request interception. That is exactly the old behaviour, and nothing on disk changes.

### Gameplay capture

`out_after/`: same script, sequence and camera as the audit. `out_after/before_left_after_right.mp4` puts the two
captures side by side: before on the left, after on the right.

| spike clusters (all / gun+shoulder) | before | emulated | **after** |
|---|---|---|---|
| A: rifle at 1.4 m/s | 95 / 63 | 7 / 1 | **7 / 0** |
| B: pistol at 1.4 m/s | 46 / 12 | 14 / 0 | **14 / 0** |
| C: rifle on keys | 36 / 9 | 8 / 3 | **6 / 4** |
| idle hips pop, A / B / C (cm) | 6.18 / 4.12 / 6.17 | 0.02 / 0.01 / 0.01 | **0.01 / 0.01 / 0.01** |

What is left is the issues this pass leaves alone: the strafe entry, the pistol support-arm IK, and the normal
crossfades. The mixer still skips the same channels, but a skipped channel is now harmless. The two 404s in the page log
were there before the change.

**Mixer probe** (`out_after/mixer_probe.json`): hips off the clip in 0 of 240 frames (was 9, up to 6.73 cm). Hand off the
clip in 0 of 240 frames (was 129, 20°).

### All four survivors

`out_verify/`, `scripts/verify_fix.mjs`, `scripts/verify_analyze.mjs`. Each run covers idle, a 1.4 m/s walk, idle,
bandage and death, in both death variants: 16 runs, 0 page errors, and every run ended in mode `dead`.

| | Defender | Engineer | Fighter | Scout |
|---|---|---|---|---|
| idle hips pop, off → on (cm) | 4.1–6.2 → 0.01 | 2.66 → 0.01 | 0.93 → 0.00 | 0.38–0.75 → 0.00 |
| bandage hips pop, off → on (cm) | 6.73 → 0.03 | 2.66 → 0.02 | 0.98 → 0.03 | 1.15 → 0.03 |
| root tilt off (min–max, toggles while walking) | 0.03–1.09°, 56–64 | 0.03–0.07°, 0 | 0.03–0.20°, 0 | 0.03–0.17°, 0 |
| **root tilt on (constant, every phase)** | **1.09°** | **0.07°** | **0.20°** | **0.17°** |
| walk shoulder spikes, off → on | 30–47 → 0 | 0 → 0 | 0 → 0 | 0 → 0 |
| idle clip-stage arm spikes, off → on | 55–59 → 0 | 55 → 0 | 49–50 → 0 | 54 → 0 |
| bandage arm spikes, off → on | 84–87 → 15 | 88–90 → 17 | 83–85 → 15–17 | 86–88 → 13–15 |
| Death01 arm spikes, off → on | 57 → 0 | 50 → 0 | 52 → 0 | 53 → 0 |
| MonsterTransformation arm spikes, off → on | 47 → 48 | 46 → 45 | 46 → 48 | 48 → 45 |

- **The lean.** The expected constant lean is confirmed: Defender holds a steady **1.09°** root tilt, the retargeted key,
  in every state, instead of flickering between 0.03° and 1.09°. The other three survivors' keyed roots are within 0.2°
  of rest, which is why the twitch was Defender-specific.
- **Remaining bandage spikes.** The 13–17 left in bandage all fall in one 70 ms window: the gesture fading out (weight
  0.86 → 0.48) through fast left-arm motion. They are identical with the fix off, so this is the existing gesture
  crossfade.
- **Remaining transform spikes.** The MonsterTransformation spikes are the clip's own convulsions, the same on and off.

### Death and bandage

- **Death01 had a second bug.** With the fix off, once Death01 clamps on its last frame its held channels stop being
  rewritten, and about 4 s after death a leg pokes **87 cm through the floor** (lowest foot −0.867 m, hips unchanged).
  With the fix on, the corpse holds at hips 5.4 cm and lowest foot 6.2 cm for 8 s (`scripts/verify_death_sink.mjs`).
- **Images.** `out_verify/death01_fix_on_views.png` (top view) shows the body lying flat; the side views miss it only
  because the QA camera's 30° FOV is centred at chest height. `out_verify/side_bandage_death_defender.png` shows
  mid-bandage, with both hands on the wrist and the gun put away, and the transform's end pose (zombie idle).

### Survivor switch in one session

`scripts/verify_switch.mjs` runs defender → engineer → defender → scout → fighter → defender. After every swap:

- all 66 cached channels belong to the current model's bones (0 left from the previous body);
- the tilt is that body's own constant value;
- the idle hips pop is ≤ 0.01 cm;
- the page throws no errors.

### Foot sliding

`scripts/verify_lab.mjs`: the anim lab's planted-foot slide on the game's PlayerModel, 4 survivors × 20 actions × on/off
× 2 repeats (`out_verify/lab/`). Two cells were then re-run at 4 repeats each (`out_verify/lab_rep/`).

- **No action shows a systematic change.** Every on/off difference falls inside the run-to-run spread, and the
  differences go both ways. Two cells looked worse in both of the first two repeats (Scout `strafe` and
  `slow diagonal`); at 4 repeats their medians match: 21.5 vs 21.1 and 9.7 vs 9.9 cm/s.
- **The only consistent shift:** Defender's walk is **+0.2 cm/s** (median 2.1 vs 1.9; 2.0–2.2 vs 1.9–2.1 across 4
  repeats). It is plausibly the now-constant 1.09° lean. It is far below anything visible, and below the lab's usual
  noise.

## Regressions

None found. One expected change: Defender now leans a constant 1.09° and other survivors ≤ 0.2°, which is the clip's own
root key. One behaviour change that is a further fix, not a regression: Death01 corpses no longer push a leg through the
floor.
