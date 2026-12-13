// Attribution for every third-party asset shipped in public/assets. CC BY 4.0 entries are required by licence.
// Keep in sync with scripts/import-assets.mjs.
const by = (title: string, url: string, author: string, authorUrl: string) =>
  `<li>"<a href="${url}" target="_blank" rel="noopener">${title}</a>" by <a href="${authorUrl}" target="_blank" rel="noopener">${author}</a>, ` +
  `<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>, via Sketchfab. Rescaled and reoriented for the game.</li>`;

export const CREDITS_HTML = `
<h3>Game</h3>
<p>Last Light District: design, code and zombie models by the developer. Zombie and survivor models generated with Meshy
(survivors from reference photographs) and rigged on the Quaternius Universal Animation Library skeleton.</p>

<h3>3D models (CC BY 4.0, required)</h3>
<ul>
${by('9mm Pistol', 'https://sketchfab.com/models/43bc09f5aace4346a8a2b6e1580fc03f', 'TORI106', 'https://sketchfab.com/TORI106')}
${by('SPAS Shotgun', 'https://sketchfab.com/models/fea7b12a18d24b8da18d8019f82496b9', 'TORI106', 'https://sketchfab.com/TORI106')}
${by('AK-47 - Game Ready Assault Rifle Weapon', 'https://sketchfab.com/3d-models/ak-47-game-ready-assault-rifle-weapon-dc58144409534abbb60970638d171f9f', 'Billy Jackman', 'https://sketchfab.com/billyjackman3d')}
${by('First Person arms', 'https://sketchfab.com/3d-models/first-person-arms-e3c42c05b22944e5839deb8e003f0987', 'DJMaesen', 'https://sketchfab.com/bumstrum')}
${by('LOW POLY - DUMPSTER', 'https://sketchfab.com/3d-models/low-poly-dumpster-093e5b05faa947729b1be24c013e563b', 'Colin.Greenall', 'https://sketchfab.com/Colin.Greenall')}
${by('Red Brick Pile Rubble Debris', 'https://sketchfab.com/3d-models/red-brick-pile-rubble-debris-a61ea99ff8da40c8998741afb8a57a84', '3DWALKABOUT', 'https://sketchfab.com/3dwalkabout')}
</ul>
<p>In-game weapon names are generic and imply no endorsement. The first-person arms are posed procedurally.</p>

<h3>Motion capture (CC BY 4.0, required)</h3>
<p>Zombie walks, run and idle: <a href="https://zenodo.org/records/8127870" target="_blank" rel="noopener">100STYLE dataset</a> by
Ian Mason, Sebastian Starke and Taku Komura,
<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>. Loops cut, retargeted onto
the game skeleton and layered with procedural motion. The lunge, grab and bite and the alert scream are
hand-keyed for this game.</p>

<h3>Fonts (SIL Open Font License 1.1)</h3>
<p>Creepster, Bebas Neue, Oswald (Google Fonts).</p>

<h3>CC0 / public domain (thank you)</h3>
<p>Quaternius (Universal Animation Library 1 &amp; 2) · Poly Haven (props, HDRI, textures) · ambientCG ·
johndekale (512x512 explosion) · Kenney (Particle Pack, Smoke Particles, Splat Pack, Impact Sounds, Footsteps) · Free Firearm Sound Library ·
OpenGameArt contributors: arcadeparty, artisticdude, AntumDeluge, Zer0sol, springyspringo, Bart, Joth, Greyfrog, Sinestesia, qubodup ·
Freesound CC0 contributors (IDs 213509, 669845, 237329, 568814, 725402, 422504) · Music (OpenGameArt, CC0): "Last Fight" Dead Z. Pandemic by tad · "Bio-Hazard (Menu/Stage)" by centurionofwar ·
"EmptyCity" by yd · stingers by Cleyton Kauffman and XeonFolf.</p>
`;
