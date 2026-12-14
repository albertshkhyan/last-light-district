// Survivor switch in one session: after each swap, every MixerPose channel must belong to the CURRENT model's bones,
// the root tilt must be that body's own keyed value, and idle must stay free of hip pops. Read-only.
import { createRequire } from 'node:module';
const require = createRequire(process.env.HOME + '/node_modules/');
const { chromium } = require('playwright');
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal'] });
const page = await (await browser.newContext({ viewport: { width: 1000, height: 600 } })).newPage();
const errs = []; page.on('pageerror', (e) => errs.push(e.message));
await page.goto('http://localhost:5241/');
await page.waitForFunction(() => window.__qa && window.__game, null, { timeout: 120000 });
await page.evaluate(async () => { await window.__qa.start(true, 'defender'); });
for (const id of ['engineer', 'defender', 'scout', 'fighter', 'defender']) {
  const r = await page.evaluate(async (id) => {
    const g = window.__game, body = g.body; g.input.locked = true;
    await window.__qa.survivor(id);
    await new Promise((res) => setTimeout(res, 400));
    const mp = body.mixerPose, own = new Set();
    body.model.traverse((o) => { if (o.isBone) { own.add(o.quaternion); own.add(o.position); own.add(o.scale); } });
    const foreign = mp.channels.filter((c) => !own.has(c.value)).length;
    // idle for 3 s: root tilt and hips height excursions
    const root = body.model.getObjectByName('root'), hips = body.bones.hips, V = hips.position.constructor;
    const tilt = [], hy = [];
    const upd = body.mixer.update.bind(body.mixer);
    body.mixer.update = (dt) => { const x = upd(dt); const q = root.quaternion, r0 = body.rest.get(root); tilt.push(2 * Math.acos(Math.min(1, Math.abs(q.x * r0.x + q.y * r0.y + q.z * r0.z + q.w * r0.w))) * 57.2958); return x; };
    const t0 = performance.now();
    await new Promise((res) => { const f = () => { hy.push(body.root.worldToLocal(hips.getWorldPosition(new V())).y); if (performance.now() - t0 < 3000) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); });
    body.mixer.update = upd;
    let pop = 0; for (let i = 4; i < hy.length - 4; i++) { const w = hy.slice(i - 4, i + 5).sort((a, b) => a - b)[4]; pop = Math.max(pop, Math.abs(hy[i] - w)); }
    return { id, survivor: g.survivor.id, channels: mp.channels.length, foreignChannels: foreign, tiltMin: +Math.min(...tilt).toFixed(2), tiltMax: +Math.max(...tilt).toFixed(2), idlePopCm: +(pop * 100).toFixed(2), frames: hy.length };
  }, id);
  console.log(JSON.stringify(r));
}
console.log('page errors:', errs.length, errs.slice(0, 3));
await browser.close();
