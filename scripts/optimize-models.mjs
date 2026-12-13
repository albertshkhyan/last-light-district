#!/usr/bin/env node
// Compress every GLB under public/assets/models in place: meshopt geometry + WebP textures, capped texture size.
// Files that already use EXT_meshopt_compression are skipped, so it is safe to run after every `npm run assets`.
//   node scripts/optimize-models.mjs [--force]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../public/assets/models');
const force = process.argv.includes('--force');
/** Max texture size per folder: viewmodels are seen up close, props and zombies from a few metres. */
const SIZE = { weapons: 1024, zombies: 1024, props: 512, player: 1024, survivors: 2048 };
/** Large props that fill the screen need more. */
const SIZE_FILE = { 'car_stack.glb': 1024, 'generator.glb': 1024 };
/** Survivors: the full LOD keeps 2048 textures for the face in the select screen; the lite LOD (touch, low quality) 1024. */
const sizeFor = (dir, f) => SIZE_FILE[f] ?? (f.endsWith('_lite.glb') ? 1024 : SIZE[dir] ?? 1024);

const usesMeshopt = (file) => {
  const b = fs.readFileSync(file);
  const json = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString());
  return (json.extensionsUsed ?? []).includes('EXT_meshopt_compression');
};

let before = 0, after = 0, done = 0;
for (const dir of fs.readdirSync(ROOT)) {
  const full = path.join(ROOT, dir);
  if (!fs.statSync(full).isDirectory()) continue;
  for (const f of fs.readdirSync(full).filter((n) => n.endsWith('.glb'))) {
    const file = path.join(full, f);
    if (!force && usesMeshopt(file)) continue;
    const tmp = file.replace(/\.glb$/, '.tmp.glb');
    const size0 = fs.statSync(file).size;
    execFileSync('npx', ['gltf-transform', 'optimize', file, tmp,
      '--compress', 'meshopt',
      '--texture-compress', 'webp',
      '--texture-size', String(sizeFor(dir, f)),
      // keep the authored geometry and node names: zombies are looked up by bone name, props are already low-poly
      '--simplify', 'false', '--flatten', 'false', '--join', 'false', '--instance', 'false', '--palette', 'false',
    ], { stdio: ['ignore', 'ignore', 'inherit'] });
    fs.renameSync(tmp, file);
    const size1 = fs.statSync(file).size;
    before += size0; after += size1; done++;
    console.log(`${dir}/${f}: ${(size0 / 1048576).toFixed(2)} MB -> ${(size1 / 1048576).toFixed(2)} MB`);
  }
}
console.log(done ? `optimized ${done} files: ${(before / 1048576).toFixed(1)} MB -> ${(after / 1048576).toFixed(1)} MB` : 'nothing to do');
