<div align="center">

# 🔦 Last Light District

**The power is gone. Your flashlight is all that's left. Hold the district until dawn.**

A 3D zombie survival shooter that runs in your browser, with no download or install.

### [▶ Play now: last-light-district.albertshkhyan.me](https://last-light-district.albertshkhyan.me/)

<img src="docs/media/gameplay.gif" alt="Third-person gameplay: a survivor fires an assault rifle at zombies coming down a dark street" width="720">

</div>

---

## Pick your survivor

Four survivors, each with their own stats and passive abilities that change how a run plays.

<p align="center">
  <img src="docs/media/select.gif" alt="Character select: browsing the Engineer, Defender, Fighter and Scout in a rainy night scene" width="640">
</p>

| Survivor | Plays like | Passives |
|---|---|---|
| **The Engineer** | Resourceful | *Scavenger*: ammo boxes give +50% ammo, medkits heal +30%. *Field Repairs* is locked for now (it needs generators, which are coming later). |
| **The Defender** | Tank | *Hardened*: +30% maximum health. *Braced*: 15% less damage from every source. |
| **The Fighter** | Gunner | *Quick Hands*: reloads 25% faster. *Efficient*: +10% weapon damage, 15% less recoil. |
| **The Scout** | Runner | *Fleet-footed*: +12% movement speed. *Second Wind*: +40% stamina, recovers 30% faster. |

Your pick is saved in the browser, so it's waiting for you next time.

## What's inside

- 🧟 **Every zombie moves differently.** Each one gets its own gait at spawn: limping, dragging a foot, hunched,
  staggering, twitching, arms out, a broken arm, heavy, a feral sprint. Shoot a leg and it limps. Shoot both and it
  crawls after you, pulling itself along with its hands.
- 🎯 **Hits land where you aim.** Headshots, leg shots that slow a zombie down, arm shots that leave an arm hanging.
- 🔫 **Three weapons, unlocked by wave:** a 9mm sidearm, a combat shotgun (wave 2) and an assault rifle (wave 4), with
  aiming down sights, recoil and reloads.
- 👀 **First or third person:** press **V** to switch at any time.
- 🦶 **Grounded animation.** Feet plant on the ground instead of sliding. Survivors and zombies turn on the spot,
  jump and land, and their hands grip the weapons properly.
- 🌧️ **A dark city block at night:** street lights, fog, sirens and rain in the distance, and a flashlight you'll be
  glad to have.
- 🎮 **Play your way:** mouse and keyboard, a MacBook trackpad profile (with optional auto-fire and aim assist), or
  on-screen touch controls for phones and tablets. A short training run teaches the basics.

<p align="center">
  <img src="docs/media/gameplay.jpg" alt="Third person: the Fighter scores a headshot on a zombie under a street light" width="49%">
  <img src="docs/media/first-person.jpg" alt="First person with the combat shotgun on the empty street" width="49%">
</p>

## Built with

[three.js](https://threejs.org/) · TypeScript · [Vite](https://vite.dev/) · Web Audio · Blender. No game engine and no
physics engine: the movement, animation blending, foot IK, hit detection and zombie navigation are all custom code.

---

## Development

```bash
npm install
npm run dev      # http://localhost:5173 (use --port to change)
npm run build    # type-check + production build in dist/
```

The game assets in `public/assets` are committed, so the commands above are all you need. To rebuild them from a
local asset library, run `npm run assets -- --src /path/to/library`. That copies the curated assets, encodes the
title clip and compresses the models (meshopt + WebP); add `--force` to re-copy. `.ogg` sources are converted to MP3
with ffmpeg for iOS Safari.

**Deploying (Vercel):** `vercel build --prod && vercel deploy --prebuilt --prod`.

### Controls
Three input profiles, picked by the player (browsers cannot reliably tell a trackpad from a mouse). Play asks once on a
computer; Controls (menu or pause) switches any time. Everything is saved in `localStorage` (`lld.controls.v1`).

**Mouse & keyboard** (unchanged): WASD move · mouse look · LMB shoot · hold RMB aim · R reload · 1/2/3 or wheel switch ·
hold Shift sprint · Space jump · F flashlight · V first/third person · Esc pause

**Trackpad & keyboard** (MacBook without a mouse): glide to look (OS pointer acceleration kept, 10 ms smoothing) ·
Q toggles aim (two-finger click also aims) · click or F shoots · Shift toggles sprint · E next weapon (two-finger
scroll switching is off by default) · T flashlight · R reload · optional auto-fire and balanced aim assist ·
separate horizontal / vertical / aiming sensitivity · invert Y · every key remappable

**Training** (menu): five steps in the real level (look, move, aim, shoot, reload) using the active profile's keys.

Touch (phones/tablets, or any browser with `?touch=1`): left thumb moves (floating stick), drag the right half to look,
FIRE (drag on it to aim while shooting), AIM toggle, R, ⇄ switch, ⤒ jump, RUN, ☀ flashlight, II pause.

### Code map
| File | What |
|---|---|
| `src/game/config.ts` | All tuning: weapons, zombie archetypes, wave formula, player |
| `src/game/Game.ts` | Loop, states (menu/playing/paused/gameover), waves, shooting, scoring |
| `src/game/Level.ts` | Night city block built from textured boxes + props, colliders, street lights, flow-field nav grid |
| `src/game/Zombies.ts` | Zombie AI (rise → chase → attack → flinch → death), hit volumes from bones, pooling |
| `src/game/zombie/variation.ts` | Zombie locomotion styles, the seeded per-zombie profile, injury (wounds) → style |
| `src/game/zombie/ZombieMotion.ts` | Additive procedural layer (limp, drag, hunch, arms, twitch) and the procedural crawl |
| `src/game/survivors.ts` | Survivor registry: classes, stats, passives, skeleton and clip map, saved selection |
| `src/game/PlayerModel.ts` | Third-person survivor: speed-synced stride blend, leg yaw, jump states, turn steps, weapon dip |
| `src/game/Gait.ts` | Measures each clip's speed, cycle and foot-contact phase on load |
| `src/game/FootLock.ts` | Two-bone IK foot locking, shared by survivors and zombies |
| `scripts/blender/` | Survivor rigging: `rig_survivor.py`, `hand_fit.py` (finger fit and hand skinning), `audit_survivor.py` |
| `src/game/Weapons.ts` | Viewmodel scene (drawn after the world), fire/reload/ADS, procedural sway/kick |
| `src/game/Player.ts` | FPS controller, collision, stamina, regen, flashlight |
| `src/game/Effects.ts` | Blood, sparks, smoke, decals, tracers, muzzle light |
| `src/game/Audio.ts` | Web Audio SFX (3D for zombies), streamed music |
| `src/game/Controls.ts` | Input profiles (mouse / trackpad / touch), bindings, settings, localStorage |
| `src/game/SettingsUI.ts` | Controls screen: profile cards, sliders, toggles, key rebinding, pointer-lock test pad |
| `src/game/AimAssist.ts` | Optional balanced aim assist: friction over a target + small correction while the player turns or moves |
| `src/game/Tutorial.ts` | Training run: step detection and the HUD card |
| `src/game/Intro.ts` | Title-screen clip (looped, muted until the first key/tap), press-any-key gate, power-on title |
| `src/game/TouchControls.ts` | On-screen joystick, look drag and buttons for touch devices |
| `scripts/encode-intro.mjs` | Encodes the title clip into a seamless loop (1080p/720p MP4 + poster); `--src` to swap the clip |
| `scripts/mocap/bake.mjs` | Retargets the 100STYLE loops and bakes the keyed clips onto all 15 zombies (raw mocap in `mocap-src/`, not committed); starts from the committed GLBs |
| `scripts/mocap/keyed.mjs` | Hand-keyed zombie clips as pose keys: `Attack_Lunge` (and mirrored), `Alert_Scream` |
| `scripts/optimize-models.mjs` | gltf-transform pass over public/assets/models (skips files already compressed) |
| `scripts/rebake_hits.py` | Blender: re-bakes the three hit clips of a rigged zombie (fixes the original rig bug) |
| `src/game/credits.ts` | In-game credits; CC BY entries are required, keep in sync with the import script |

In dev builds the game is on `window.__game` for console debugging.

Dev-only labs (served by `npm run dev`, not built): `/anim-lab.html?survivor=engineer` shows survivor animation
before and after the fix, with a foot-slide meter. `/zombie-lab.html?scene=crowd|injury|lod` shows the zombie
locomotion variation. The QA report is `qa/REPORT.md`; its videos and screenshots are kept out of the repository.

### Asset fixes made for the game (2026-12-13)
- **Zombie hit clips:** the original `rig_zombie.py` exported `Hit_Chest`, `Hit_Head` and `Hit_Knockback` as empty rest-pose
  clips (the bake took its source's name, Blender renamed it `.001`, and the clean-up deleted it). Fixed in `rig_zombie.py`;
  all 15 zombies re-baked with `scripts/rebake_hits.py` into `meshy-lineup-split/rigged_v2/` (originals untouched).
  `Hit_Knockback` ends lying down, so the game chains it into `Rise`.
- **Models:** 62.5 MB → 19 MB with meshopt + WebP. Each zombie still embeds the shared 1024² atlas (~0.7 MB × 15).
- **Meshy dioramas:** the rusty car stack (24k tris) and one plain lamp cut from the streetlight lineup (no "Toronto"/"King St W"
  branding) are in `library/environment/meshy-web/` and used in the level.

### Next steps
- Feel pass with real mouse and real phone play: sensitivity, recoil, zombie speed and wave pacing in `config.ts`.
- Share the zombie texture atlas across the 15 models (one file instead of 15 copies) to cut another ~10 MB.
- `Eat` clip is unused; zombies could feed on corpses between waves.

## Credits and licences

The survivor and zombie models were generated with Meshy (the survivors from reference photographs) and rigged on
the Quaternius Universal Animation Library skeleton. Third-party assets keep their own licences:

- **CC BY 4.0, via Sketchfab:**
  - 9mm Pistol and SPAS Shotgun by TORI106
  - AK-47 by Billy Jackman
  - First Person arms by DJMaesen
  - Low Poly Dumpster by Colin.Greenall
  - Red Brick Pile by 3DWALKABOUT
- **CC BY 4.0, motion capture:** the zombie walks, run and idle are cut from the
  [100STYLE dataset](https://zenodo.org/records/8127870) by Ian Mason, Sebastian Starke and Taku Komura, retargeted onto
  the game skeleton (`scripts/mocap/bake.mjs`). The lunge-grab-bite and the alert scream are hand-keyed for this game
  (`scripts/mocap/keyed.mjs`).
- **SIL Open Font License 1.1:** Creepster, Bebas Neue and Oswald. The licence texts are in `public/assets/fonts/`.
- **CC0:** Quaternius, Poly Haven, ambientCG, Kenney, OpenGameArt and Freesound contributors, and the music by tad,
  centurionofwar, yd, Cleyton Kauffman and XeonFolf.

The full list is in the game's Credits screen (`src/game/credits.ts`).
