// Read-only captures from the dev labs (port 5241, my own server). Screenshots into the scratchpad.
import { createRequire } from 'node:module';
const require = createRequire(process.env.HOME + '/node_modules/');
const { chromium } = require('playwright');
const OUT = '/private/tmp/claude-501/s/625265173368/scratchpad/audit/out/web';
import fs from 'node:fs'; fs.mkdirSync(OUT, { recursive: true });
const BASE = 'http://localhost:5241';
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: 1800, height: 900 } });
page.on('pageerror', (e) => console.log('PAGEERR', e.message));
const which = process.argv[2] ?? 'booth';

async function booth(tag, params, times) {
  const q = new URLSearchParams({ model: 'survivors', skeleton: '0', ...params });
  await page.goto(`${BASE}/motion-booth.html?${q}`);
  await page.waitForFunction(() => window.__booth?.ready, null, { timeout: 120000 });
  await page.waitForTimeout(2500);
  for (const t of times) {
    await page.evaluate((t) => window.__booth.seek(t), t);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/booth_${tag}_t${t}.png` });
  }
}
if (which === 'booth') {
  await booth('walk_side', { clip: 'Walk_Loop', view: 'side' }, [0.2, 0.55]);
  await booth('walk_front', { clip: 'Walk_Loop', view: 'front' }, [0.2]);
  await booth('walk_side_skel', { clip: 'Walk_Loop', view: 'side', skeleton: '1', xray: '1' }, [0.2]);
  await booth('jog_side', { clip: 'Jog_Fwd_Loop', view: 'side' }, [0.15]);
  await booth('sprint_side', { clip: 'Sprint_Loop', view: 'side' }, [0.15]);
  await booth('foldarms_front', { clip: 'Idle_FoldArms_Loop', view: 'front' }, [0.5]);
  await booth('pistolaim_34', { clip: 'Pistol_Aim_Neutral', view: '34' }, [0.3]);
  await booth('transform_front', { clip: 'MonsterTransformation', view: 'front' }, [0.6, 1.2]);
}
if (which === 'lab') {
  for (const [tag, q, waits] of [
    ['fighter_walk', 'survivor=fighter&actions=walk,jog&loop=1', [1600, 4800]],
    ['fighter_walk_raw', 'survivor=fighter&actions=walk,jog&loop=1&raw=1', [1600, 4800]],
    ['fighter_rifle', 'survivor=fighter&actions=aim,reload,slow strafe&loop=1', [1500, 5000, 8000]],
    ['defender_rifle', 'survivor=defender&actions=aim,shoot,reload&loop=1', [1500, 5000]],
    ['scout_sprint', 'survivor=scout&actions=sprint,backward&loop=1', [1800, 5200]],
  ]) {
    await page.goto(`${BASE}/anim-lab.html?${q}`);
    await page.waitForFunction(() => window.__lab, null, { timeout: 120000 });
    const t0 = Date.now();
    for (const w of waits) {
      const dt = w - (Date.now() - t0); if (dt > 0) await page.waitForTimeout(dt);
      const act = await page.evaluate(() => window.__lab.action);
      await page.screenshot({ path: `${OUT}/lab_${tag}_${w}_${act.replace(/\s/g, '-')}.png` });
    }
  }
}
await browser.close();
console.log('CAPTURE_DONE', which);
