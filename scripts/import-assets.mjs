#!/usr/bin/env node
// Copies the curated subset of the asset library into public/assets.
// .ogg files are converted to .mp3 (iOS Safari). Re-run any time; existing files are skipped unless --force.
//   node scripts/import-assets.mjs [--force] [--src /path/to/last-light-district-assets]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
const force = args.includes('--force');
const srcIdx = args.indexOf('--src');
const SRC = srcIdx >= 0 ? args[srcIdx + 1] : path.join(process.env.HOME, 'Downloads/last-light-district-assets/library');
const OUT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../public/assets');

const zombies = ['01_schoolgirl', '02_police', '03_clown', '04_fat_brute', '05_punk', '06_ghost_girl', '07_hoodie',
  '08_doctor', '09_soldier', '10_hulk', '11_tentacle', '12_beast', '13_nurse', '14_hardhat', '15_schoolgirl_b'];

/** [source relative to SRC, destination relative to OUT] */
const files = [
  ...zombies.map((z) => [`characters/zombies/meshy-lineup-split/rigged_v2/${z}.glb`, `models/zombies/${z}.glb`]),

  ['weapons/sketchfab_cc-by/pistol_9mm.glb', 'models/weapons/pistol.glb'],
  ['weapons/sketchfab_cc-by/shotgun_spas.glb', 'models/weapons/shotgun.glb'],
  ['weapons/sketchfab_cc-by/rifle_ak47.glb', 'models/weapons/rifle.glb'],

  // player: first-person arms and the UAL animation clips the survivors' bodies use
  ['characters/survivors/sketchfab_djmaesen-fps-arms_cc-by/first_person_arms.glb', 'models/player/arms.glb'],
  ['animations/quaternius_universal-animation-library-1_cc0/UAL1_Standard.glb', 'models/player/ual1.glb'],
  // playable survivors (Meshy, rigged on the UAL skeleton by scripts/blender/rig_survivor.py): full and lite LODs,
  // portraits rendered from the rigged models, and the UAL2 clips the character-select screen uses
  ...['orange_hoodie', 'grey_hoodie', 'plaid_jacket', 'field_jacket'].flatMap((n) => [
    [`characters/survivors/rigged/${n}.glb`, `models/survivors/${n}.glb`],
    [`characters/survivors/rigged/${n}_lite.glb`, `models/survivors/${n}_lite.glb`],
    [`characters/survivors/rigged/portraits/${n}.png`, `ui/survivors/${n}.webp`, 'portrait'],
  ]),
  // survivor rig overhaul (qa/rig-m1): joints refitted onto the body and re-skinned by scripts/blender/refit_survivor.py.
  // Versioned next to the v1 files, which stay as the baseline; survivors.ts picks which one each survivor loads.
  ...['plaid_jacket_v2', 'orange_hoodie_v2', 'field_jacket_v2', 'grey_hoodie_v2'].flatMap((n) => [
    [`characters/survivors/rigged_v2/${n}.glb`, `models/survivors/${n}.glb`],
    [`characters/survivors/rigged_v2/${n}_lite.glb`, `models/survivors/${n}_lite.glb`],
  ]),
  ['characters/survivors/rigged/ual2_select.glb', 'models/player/ual2_select.glb'],
  ['props/polyhaven_cc0/portable_generator.glb', 'models/props/generator.glb'],
  ['props/polyhaven_cc0/plastic_jerrycan.glb', 'models/props/jerrycan.glb'],

  ['props/polyhaven_cc0/barrel_01.glb', 'models/props/barrel.glb'],
  ['props/polyhaven_cc0/barrel_stove.glb', 'models/props/barrel_stove.glb'],
  ['props/polyhaven_cc0/concrete_road_barrier_02.glb', 'models/props/concrete_barrier.glb'],
  ['props/polyhaven_cc0/wooden_crate_02.glb', 'models/props/crate.glb'],
  ['props/polyhaven_cc0/old_tyre.glb', 'models/props/tyre.glb'],
  ['props/polyhaven_cc0/trashbag.glb', 'models/props/trashbag.glb'],
  ['props/polyhaven_cc0/medical_box.glb', 'models/props/medkit.glb'],
  ['weapons/polyhaven_cc0/ammo_box.glb', 'models/props/ammo_box.glb'],
  ['props/sketchfab_cc-by/dumpster.glb', 'models/props/dumpster.glb'],
  ['props/sketchfab_cc-by/rubble_brick_pile.glb', 'models/props/rubble.glb'],
  ['environment/meshy-web/car_stack.glb', 'models/props/car_stack.glb'],
  ['environment/meshy-web/street_lamp.glb', 'models/props/street_lamp.glb'],

  ...['asphalt_02', 'dark_brick_wall', 'broken_brick_wall', 'cracked_concrete', 'rusty_corrugated_iron'].flatMap((t) =>
    fs.existsSync(path.join(SRC, `environment/textures/${t}/textures`))
      ? fs.readdirSync(path.join(SRC, `environment/textures/${t}/textures`))
          .filter((f) => /_(diff|nor_gl|rough)_1k\.jpg$/.test(f))
          .map((f) => [`environment/textures/${t}/textures/${f}`, `textures/${t}/${f.replace(/_1k/, '').replace(`${t}_`, '')}`])
      : []),
  ['environment/hdri/rooftop_night_1k.hdr', 'textures/env_night.hdr'],

  ['vfx/kenney-particle-pack/muzzle_01.png', 'vfx/muzzle_01.png'],
  ['vfx/kenney-particle-pack/muzzle_02.png', 'vfx/muzzle_02.png'],
  ['vfx/kenney-particle-pack/muzzle_05.png', 'vfx/muzzle_05.png'],
  ['vfx/oga-explosion-512-johndekale/explosion_atlas_8x8_256px.png', 'vfx/explosion_atlas.png', 'half'],
  ['vfx/kenney-particle-pack/spark_01.png', 'vfx/spark.png'],
  ['vfx/kenney-particle-pack/circle_05.png', 'vfx/glow.png'],
  ['vfx/kenney-smoke-particles/white_puff/whitePuff00.png', 'vfx/smoke.png'],
  ['vfx/oga-blood/sinestesia_blood_splatter_sheet_red.png', 'vfx/blood_sheet.png'],
  ['environment/decals/kenney_splat-pack_cc0/splat00.png', 'vfx/splat0.png'],
  ['environment/decals/kenney_splat-pack_cc0/splat03.png', 'vfx/splat1.png'],
  ['ui/hud-overlays/oga-health-overlay-greyfrog/health_blotches.png', 'ui/blood_overlay.png'],

  ['ui/fonts/creepster/Creepster-Regular.ttf', 'fonts/Creepster-Regular.ttf'],
  ['ui/fonts/bebas-neue/BebasNeue-Regular.ttf', 'fonts/BebasNeue-Regular.ttf'],
  ['ui/fonts/oswald/Oswald-VariableFont_wght.ttf', 'fonts/Oswald.ttf'],

  // --- audio ---
  ...[1, 2, 3].map((i) => [`audio/sfx/weapons/free-firearm-sound-library/pistol_9mm_ppq_near_0${i}.mp3`, `audio/pistol_${i}.mp3`]),
  ...[1, 2].map((i) => [`audio/sfx/weapons/free-firearm-sound-library/shotgun_12ga_pump_cd_near_0${i}.mp3`, `audio/shotgun_${i}.mp3`]),
  ...[1, 2, 3, 4].map((i) => [`audio/sfx/weapons/free-firearm-sound-library/rifle_762_ak47_single_near_0${i}.mp3`, `audio/rifle_${i}.mp3`]),
  ['audio/sfx/weapons/oga-gun-reloads/zer0sol_handgun_reload.mp3', 'audio/reload_pistol.mp3'],
  ['audio/sfx/weapons/oga-gun-reloads/zer0sol_shotgun_shell_in_chamber.mp3', 'audio/reload_shell.mp3'],
  ['audio/sfx/weapons/oga-gun-reloads/zer0sol_shotgun_rack.mp3', 'audio/shotgun_rack.mp3'],
  ['audio/sfx/weapons/oga-gun-reloads/springyspringo_assaultriflereload1_0.mp3', 'audio/reload_rifle.mp3'],
  ['audio/sfx/weapons/freesound-casings-dryfire/dryfire_rifle_fs725402.ogg', 'audio/dryfire.mp3'],
  ['audio/sfx/weapons/freesound-melee-whoosh/swing_strong_02_fs422504.ogg', 'audio/swing.mp3'],

  ...[1, 2, 3, 4, 5, 6].map((i) => [`audio/sfx/zombies/oga-zombie-voice-arcadeparty/zombieyell${i}.mp3`, `audio/z_yell_${i}.mp3`]),
  ...[1, 2, 3, 4].map((i) => [`audio/sfx/zombies/oga-zombie-voice-arcadeparty/zombiedeath${i}.mp3`, `audio/z_death_${i}.mp3`]),
  ...[1, 2, 3, 4, 5, 6].map((i) => [`audio/sfx/zombies/oga-zombies-sound-pack-artisticdude/zombie_${i}.mp3`, `audio/z_moan_${i}.mp3`]),
  ...[1, 2, 3, 4].map((i) => [`audio/sfx/zombies/oga-undead-moans-antumdeluge/undead_${i}.ogg`, `audio/z_undead_${i}.mp3`]),
  ['audio/sfx/zombies/freesound-zombies/zombie_attack_fs213509.ogg', 'audio/z_attack.mp3'],
  ['audio/sfx/zombies/freesound-zombies/horde_distant_30s_fs669845.ogg', 'audio/horde_distant.mp3'],
  ['audio/sfx/zombies/gore-impacts/qubodup_splatter_crack11.mp3', 'audio/gore_1.mp3'],
  ['audio/sfx/zombies/gore-impacts/qubodup_splatter_crack12.mp3', 'audio/gore_2.mp3'],

  ...[0, 1, 2, 3, 4].map((i) => [`audio/sfx/player/kenney-footsteps/footstep_concrete_00${i}.ogg`, `audio/step_${i}.mp3`]),
  ...[1, 2, 3].map((i) => [`audio/sfx/player/oga-human-hurt-arcadeparty/humanyell${i}.mp3`, `audio/hurt_${i}.mp3`]),
  ['audio/sfx/player/oga-human-hurt-arcadeparty/humandeath1.mp3', 'audio/player_death.mp3'],
  ['audio/sfx/player/oga-heartbeat-bart/heartbeat_fast.mp3', 'audio/heartbeat.mp3'],
  ['audio/sfx/player/oga-pickup-joth/item_pickup.mp3', 'audio/pickup.mp3'],
  ['audio/sfx/player/oga-pickup-joth/menu_confirm.mp3', 'audio/ui_confirm.mp3'],
  ['audio/sfx/player/oga-pickup-joth/menu_move.mp3', 'audio/ui_move.mp3'],

  ['audio/sfx/ui/stingers/dark_stinger_xeonfolf.mp3', 'audio/stinger_wave.mp3'],
  ['audio/sfx/ui/stingers/game_over_no_hope_cleyton.mp3', 'audio/stinger_gameover.mp3'],

  ['audio/music/menu/biohazard_v3.mp3', 'audio/music_menu.mp3'],
  ['audio/music/menu/biohazard_opening.mp3', 'audio/music_intro.mp3'],
  ['audio/music/combat/last_fight.mp3', 'audio/music_combat.mp3'],
  ['audio/music/calm/empty_city.mp3', 'audio/music_calm.mp3'],
  ['audio/ambience/freesound-night-city/night_city_atmosphere_fs237329.ogg', 'audio/amb_city.mp3'],
  ['audio/ambience/wind/a_cold_wind_umplix.mp3', 'audio/amb_wind.mp3'],
  ['audio/ambience/sirens/sirens_distant_urban_echo_fs568814.ogg', 'audio/amb_sirens.mp3'],
];

let copied = 0, skipped = 0, missing = [];
for (const [rel, dest, convert] of files) {
  const src = path.join(SRC, rel);
  const out = path.join(OUT, dest);
  if (!fs.existsSync(src)) { missing.push(rel); continue; }
  if (!force && fs.existsSync(out)) { skipped++; continue; }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  if (convert === 'metalrough') {
    // three.js dropped KHR_materials_pbrSpecularGlossiness
    execFileSync('npx', ['gltf-transform', 'metalrough', src, out], { stdio: ['ignore', 'ignore', 'inherit'] });
  } else if (convert === 'portrait') {
    execFileSync('cwebp', ['-quiet', '-q', '86', '-alpha_q', '90', '-resize', '320', '400', src, '-o', out]);
  } else if (convert === 'half') {
    execFileSync('sips', ['-Z', '1024', src, '--out', out], { stdio: 'ignore' });
  } else if (src.endsWith('.ogg') && out.endsWith('.mp3')) {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', src, '-codec:a', 'libmp3lame', '-q:a', '4', out]);
  } else {
    fs.copyFileSync(src, out);
  }
  copied++;
}
// generated: the barrel explosion (brown-noise boom + a crack + a slowed shotgun blast from the CC0 firearm library)
const boom = path.join(OUT, 'audio/explosion.mp3');
if (force || !fs.existsSync(boom)) {
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error',
    '-f', 'lavfi', '-t', '2.8', '-i', 'anoisesrc=color=brown:amplitude=1:seed=7',
    '-f', 'lavfi', '-t', '0.5', '-i', 'anoisesrc=color=white:amplitude=0.8:seed=3',
    '-i', path.join(OUT, 'audio/shotgun_1.mp3'),
    '-filter_complex', '[0]lowpass=f=260,afade=t=out:st=0.05:d=2.7:curve=exp,volume=7[boom];' +
      '[1]highpass=f=900,afade=t=out:st=0:d=0.35:curve=exp,volume=0.8[crack];' +
      '[2]asetrate=44100*0.55,aresample=44100,lowpass=f=1800,volume=1.6[thud];' +
      '[boom][crack][thud]amix=inputs=3:normalize=0,alimiter=limit=0.95,aformat=channel_layouts=stereo',
    '-codec:a', 'libmp3lame', '-q:a', '4', boom]);
  copied++;
}

// generated: the title "power on" hit (a breaker click + the first low hit of the dark stinger, faded)
const hit = path.join(OUT, 'audio/intro_hit.mp3');
if (force || !fs.existsSync(hit)) {
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error',
    '-i', path.join(SRC, 'audio/sfx/ui/kenney-interface-sounds/switch_003.ogg'),
    '-i', path.join(SRC, 'audio/sfx/ui/stingers/dark_stinger_xeonfolf.mp3'),
    '-filter_complex', '[0]atrim=0:0.3,volume=1.4,aformat=channel_layouts=stereo[click];' +
      '[1]atrim=0:2.2,adelay=60|60,volume=3.2,afade=t=out:st=1.1:d=1.1[boom];' +
      '[click][boom]amix=inputs=2:normalize=0:duration=longest,alimiter=limit=0.9',
    '-codec:a', 'libmp3lame', '-q:a', '4', hit]);
  copied++;
}

// generated: rain on the select screen (filtered noise for the hiss, sparse crackle for drops on puddles and metal)
const rain = path.join(OUT, 'audio/amb_rain.mp3');
if (force || !fs.existsSync(rain)) {
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error',
    '-f', 'lavfi', '-t', '12', '-i', 'anoisesrc=color=pink:amplitude=0.6:seed=11',
    '-f', 'lavfi', '-t', '12', '-i', 'anoisesrc=color=white:amplitude=1:seed=5',
    '-filter_complex', '[0]highpass=f=400,lowpass=f=6500,volume=0.9[hiss];' +
      // drops: white noise gated down to short ticks, band-limited so they sound wet, not digital
      "[1]highpass=f=1800,lowpass=f=5200,volume='if(lt(random(0),0.004),3.5,0)':eval=frame,afade=t=in:d=0.01[drops];" +
      '[hiss][drops]amix=inputs=2:normalize=0,afade=t=in:d=1,afade=t=out:st=11:d=1,aformat=channel_layouts=stereo',
    '-codec:a', 'libmp3lame', '-q:a', '5', rain]);
  copied++;
}

console.log(`assets: ${copied} copied, ${skipped} already present, ${missing.length} missing -> ${OUT}`);
if (missing.length) { console.log('missing:\n  ' + missing.join('\n  ')); process.exitCode = 1; }
