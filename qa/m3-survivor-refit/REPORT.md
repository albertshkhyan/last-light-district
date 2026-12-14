# Survivor rig overhaul, Milestone 3: rollout to Engineer, Fighter and Scout (2026-12-15)

M1 refitted the Defender's joints onto its mesh and re-skinned it (`qa/rig-m1-2026-12-14/REPORT.md`). M3 does the same
for the other three survivors with the same script, `scripts/blender/refit_survivor.py`. It also fixes one thing the
Defender pilot did not expose, and retunes two grip values for the corrected arm lengths.

| Survivor | v1 file (kept) | v2 file (shipped) |
|---|---|---|
| Engineer | `orange_hoodie.glb` | `orange_hoodie_v2.glb` |
| Fighter | `field_jacket.glb` | `field_jacket_v2.glb` |
| Scout | `grey_hoodie.glb` | `grey_hoodie_v2.glb` |

The v1 library and shipped files are backed up with SHA-256 sums in
`library/characters/survivors/baseline/<file>_v1_2026-12-15/`.

## 1. What changed

- **Refit, `CLAVICLE=follow`.** The refit moves each shoulder joint onto the upper arm's centre line. For the Engineer
  that moved it 8.5–9 cm backwards, and with M1's rule (the clavicle keeps its sternal end) the clavicle grew from 18.9
  to 25.3 cm. The game's retarget gives every bone the clip's direction at the body's own length, so the animated
  shoulder landed one clavicle length from the chest: 24 cm instead of the others' 18. The shoulders were about 5 cm
  wider a side, and the left hand missed the pistol by 5.9 cm on the strafe. With `CLAVICLE=follow` the whole clavicle
  moves with the shoulder, keeping its v1 length (Engineer 18.9 cm, Fighter 18.6, Scout 16.3). This is an opt-in
  environment variable, so the Defender still rebuilds exactly as shipped in M1.
- **Shared pistol hold, `reach` 1 → 0.92** (`grips.json`). The gun is placed a share of the arm's length in front of the
  right shoulder. v1 arms were measured with the wrist up inside the sleeve; refitted arms measure 13% longer, which put
  the pistol further out and straightened both arms. Engineer v2 pistol idle elbows were 88°/62° (left/right) against
  v1's 100°/81°. At 0.92 they are 99°/78°. This also applies to the Defender (88°/51° → 99°/70°): it was the only
  survivor already on refitted arms.
- **Fighter rifle override, `reach` 0.5 → 0.54.** The Fighter's tucked bladed stance folded the refitted right arm
  into its 145° elbow limit when the jog moves the shoulder forward. The hand missed the grip by up to 1.16 cm.
- `survivors.ts` points the three survivors at their `_v2` files. `scripts/import-assets.mjs` lists them.

## 2. Joint fit

Joint moves in mm (`library/.../rigged_v2/_checks/<file>_v2/fit.json`, renders `joints_*.png` in the same folder):

| Joint | Defender (M1) | Engineer | Fighter | Scout |
|---|---|---|---|---|
| upper arm L / R | 62 / 61 | 86 / 91 | 43 / 48 | 64 / 65 |
| elbow L / R | 91 / 86 | 82 / 89 | 83 / 84 | 84 / 88 |
| wrist L / R | 111 / 101 | 64 / 63 | 33 / 34 | 62 / 101 |
| hip L / R | 40 / 39 | 57 / 40 | 50 / 52 | 63 / 64 |
| knee L / R | 29 / 30 | 28 / 28 | 28 / 29 | 34 / 33 |

- Left shoulder depth: the joint sits at 0.54 of the shoulder's front-to-back depth (Engineer) and 0.59 (Defender).
  The Engineer's backpack did not pull it back.
- **Fighter wrist [S]:** the Fighter wears long gauntlet gloves with a bulky strap at the wrist. The fit's rule picks
  the narrowest section between cuff and palm, which here is the glove's cuff edge, so its hand measures 0.28 m
  (Engineer and Scout: 0.22). It is still 33 mm closer to the hand than v1's wrist. A tighter wrist rule is possible
  but was not attempted.
- **Scout:** the right wrist moved further than the left (101 vs 62 mm). The renders look correct on both sides.

## 3. Deformation (three.js skinning under the game's clips)

Edge stretch p99.9 / max, v1 → v2 (`data/three_probe_<file>.json`). Skin data is clean on every v2: 65 bones, the same
names, order and hierarchy, 0 unweighted, 0 unnormalised and 0 bad-index vertices.

| Clip | Engineer | Fighter | Scout |
|---|---|---|---|
| Idle | 2.51 → 2.13 / 5.4 → 5.5 | 2.37 → 2.55 / 5.7 → 6.9 | 3.06 → 2.86 / 9.8 → 7.6 |
| Jog | 3.66 → 3.10 / 12.2 → 10.1 | 3.50 → 3.96 / 28.0 → 11.5 | 3.93 → 4.47 / 20.5 → 15.3 |
| Sprint | 3.61 → 2.96 / 12.1 → 10.3 | 3.44 → 3.99 / 26.6 → 11.8 | 3.66 → 4.24 / 17.0 → 16.3 |
| Pistol aim up | 6.31 → 3.37 / 22.8 → 11.8 | 5.40 → 3.86 / 26.3 → 16.8 | 5.99 → 4.23 / 34.5 → 16.2 |
| Death01 | 4.10 → 3.45 / 17.9 → 11.5 | 4.09 → 3.88 / 28.4 → 13.2 | 4.74 → 4.54 / 31.7 → 13.5 |
| Fold arms (select) | 4.58 → 2.47 / 15.9 → 6.3 | 3.58 → 3.19 / 19.8 → 8.0 | 4.27 → 3.27 / 17.1 → 8.5 |
| Bandage | 4.99 → 2.96 / 15.7 → 7.3 | 4.03 → 3.59 / 26.9 → 10.4 | 4.26 → 3.69 / 25.6 → 10.3 |
| MonsterTransformation | 3.76 → 3.40 / 17.1 → 13.6 | 3.10 → 3.87 / 26.0 → 11.7 | 3.74 → 4.88 / 29.6 → 14.5 |

- The worst edges (max) drop in every moving clip, by up to half. Arms, hands and the spine improve on all three.
- **Open [V in numbers, not seen on screen]:** on the Fighter and Scout, p99.9 rises in jog, sprint and
  MonsterTransformation. `scripts/stretch_regions.mjs` locates it: the edges stretched past 3× in the jog moved from
  the upper arms and spine (v1) to the pelvis and thighs (v2). The Engineer shows the same pattern, at a lower level
  than its v1. These are the re-skin's hip/thigh boundary, which M1 also saw at the Defender's crotch. Side, back and
  front booth stills of the jog (`out/*_jog_*.png`) show no visible tearing at the hips. A better hip blend is a
  candidate for the next skinning pass.

## 4. Gameplay audit (all four survivors, final grips)

`qa/gameplay-audit-2026-12-14/scripts/record_audit.mjs` + `analyze.mjs`. Passes: A rifle at walk pace, B pistol at walk
pace, C rifle on keys. Baseline: the same audit on 2026-12-15 before M3 (`qa/m2-armed-motion/out/audit_step4*`).

| Survivor | IK error, every pass (L/R) | Pistol idle elbows L/R, before → M3 | Spike clusters A/B/C, before → M3 | Page errors |
|---|---|---|---|---|
| Defender | 0 / 0 | 88/51 → 99/70 | 7/6/8 → 7/6/9 | 0 |
| Engineer | 0 / 0 | 100/81 → 99/78 | 8/7/7 → 8/6/9 | 0 |
| Fighter | 0 / 0 | 98/74 → 108/82 | 6/5/7 → 7/6/8 | 0 |
| Scout | 0 / 0 | 104/82 → 92/70 | 7/7/7 → 7/7/8 | 0 |

- The extra rifle-on-keys clusters are single-frame steps of one bone at the strafe start and stop (6–7°), alongside
  the same crossfade clusters v1 has.

## 5. Review material (local, not committed)

- `out/<survivor>_v1_v2_rifle.mp4`: in-game, front camera, the audit sequence; left = v1, right = v2.
- `out/<survivor>_v1_v2_pistol.mp4`: the pistol walk to strafe right.
- `out/defender_pistol_reach.mp4`: the Defender with the shared pistol reach 1 (left) and 0.92 (right).
- `out/<survivor>_foldarms_front.png`: the character-select pose in the booth, v1 | v2.

## Files

- **Scripts:**
  - `scripts/blender/refit_survivor.py` (`CLAVICLE=follow`);
  - `scripts/stretch_regions.mjs`, `scripts/booth_compare.mjs`;
  - `qa/rig-m1-2026-12-14/scripts/three_probe.mjs` (`BODY=<file>`);
  - `qa/m2-armed-motion/scripts/game_video.mjs` (multi-file patches; `<file>_v1` and `pistol_reach`).
- **Rebuild one body:**

  ```
  CLAVICLE=follow blender -b --factory-startup -P scripts/blender/refit_survivor.py -- <library>/rigged/<file>.glb <library>/rigged_v2 <file>_v2 full
  ```

  Then copy `<file>_v2.glb` and `_lite.glb` to `public/assets/models/survivors/` and run
  `node scripts/optimize-models.mjs`.
- **Shipped sizes:**
  - Engineer 1.39 MB / 0.52 MB lite;
  - Fighter 1.42 / 0.51;
  - Scout 1.31 / 0.48.
