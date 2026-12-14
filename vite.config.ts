import { createReadStream, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

const GRIPS = resolve(__dirname, 'src/game/grip/grips.json');

/**
 * Dev server only: lets the Grip Editor write the grip profiles back to src/game/grip/grips.json.
 * POST /__grips with the file's JSON. Not part of production builds.
 */
function gripSave(): Plugin {
  return {
    name: 'grip-save',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__grips', (req, res) => {
        if (req.method === 'GET') { res.setHeader('content-type', 'application/json'); res.end(readFileSync(GRIPS)); return; }
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return; }
        let body = '';
        req.on('data', (c) => { body += c; if (body.length > 1e6) req.destroy(); });
        req.on('end', () => {
          try {
            const v = JSON.parse(body);
            if (v?.version !== 1 || typeof v.weapons !== 'object') throw new Error('not a grip profile file');
            writeFileSync(GRIPS, body.endsWith('\n') ? body : body + '\n');
            res.end('ok');
          } catch (e) {
            res.statusCode = 400;
            res.end(String(e));
          }
        });
      });
    },
  };
}

/**
 * Dev server only: the motion booth previews every Universal Animation Library 2 clip straight from the asset library
 * (source assets never ship; the game loads only public/assets/models/anim/ual2_clips.glb). GET /__ual2lib/UAL2.glb or
 * /__ual2lib/UAL2_RM.glb. The folder can be moved with LLD_UAL2_LIB.
 */
function ual2Library(): Plugin {
  const dir = process.env.LLD_UAL2_LIB
    ?? resolve(homedir(), 'Downloads/last-light-district-assets/library/animations/quaternius_universal-animation-library-2-source_cc0');
  const files = new Set(['UAL2.glb', 'UAL2_RM.glb']);
  return {
    name: 'ual2-library',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__ual2lib/', (req, res) => {
        const name = (req.url ?? '').replace(/^\/+|\?.*$/g, '');
        const file = resolve(dir, name);
        if (!files.has(name) || !existsSync(file)) { res.statusCode = 404; res.end(`not in the UAL2 library: ${name}`); return; }
        res.setHeader('content-type', 'model/gltf-binary');
        createReadStream(file).pipe(res);
      });
    },
  };
}

export default defineConfig({
  base: './',
  server: { port: 5173, open: false },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  plugins: [gripSave(), ual2Library()],
});
