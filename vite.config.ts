import { readFileSync, writeFileSync } from 'node:fs';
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

export default defineConfig({
  base: './',
  server: { port: 5173, open: false },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  plugins: [gripSave()],
});
