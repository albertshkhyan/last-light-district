// Death01 (non-bite death), fix ON vs OFF: lowest foot and hips height (world, m) every second for 8 s after death,
// plus the body's visibility. Read-only; OFF is served by request interception as in verify_fix.mjs.
import { createRequire } from 'node:module';
const require = createRequire(process.env.HOME + '/node_modules/');
const { chromium } = require('playwright');
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal'] });
for (const mode of ['on', 'off']) {
  const page = await (await browser.newContext({ viewport: { width: 800, height: 600 } })).newPage();
  await page.route(/\/src\/game\/PlayerModel\.ts/, async (route) => { const r = await route.fetch(); let b = await r.text(); if (mode === 'off') b = b.replace('this.mixerPose.restore();', '/* off */'); await route.fulfill({ response: r, body: b }); });
  await page.goto('http://localhost:5241/');
  await page.waitForFunction(() => window.__qa && window.__game, null, { timeout: 120000 });
  const rows = await page.evaluate(async () => {
    await window.__qa.start(true, 'defender'); const g = window.__game, body = g.body; g.input.locked = true;
    const keep = setInterval(() => { g.input.locked = true; }, 100);
    await new Promise((r) => setTimeout(r, 800));
    body.transformOnDeath = false; g.player.health = 0;
    const V = body.root.position.constructor, out = [];
    for (let s = 1; s <= 8; s++) {
      await new Promise((r) => setTimeout(r, 1000));
      const sk = g.survivor.skeleton, ys = [...sk.feet, ...sk.toes].map((n) => body.model.getObjectByName(n).getWorldPosition(new V()).y);
      out.push({ s, state: g.state, hipsY: +body.bones.hips.getWorldPosition(new V()).y.toFixed(3), lowestFootY: +Math.min(...ys).toFixed(3), rootY: +body.root.position.y.toFixed(3), visible: body.model.visible && body.root.visible });
    }
    clearInterval(keep); return out;
  });
  console.log(mode, JSON.stringify(rows));
  await page.context().close();
}
await browser.close();
