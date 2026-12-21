const { chromium, devices } = require('playwright');
const fs = require('fs');
const FAKE = fs.readFileSync(__dirname + '/fakefb.js', 'utf8');
const store = { tweaksState: { d: JSON.stringify({ theme: 'sky', density: 'comfy', panelOpacity: 86 }), t: 1000 } };
let hangSets = false, clock = 2000;
async function device(b, name, opts) {
  const ctx = await b.newContext(opts);
  await ctx.route(/^https?:\/\/(?!localhost)/, r => { const u = r.request().url(); if (u.includes('firebase-app-compat')) return r.fulfill({ contentType: 'text/javascript', body: FAKE }); if (u.includes('firebasejs')) return r.fulfill({ contentType: 'text/javascript', body: '' }); return r.abort(); });
  const p = await ctx.newPage(); p.on('pageerror', e => console.log(name, 'pageerror', e.message));
  await p.exposeBinding('fakeGetAll', () => JSON.parse(JSON.stringify(store)));
  await p.exposeBinding('fakeSet', async (src, id, pl) => { if (hangSets) return new Promise(() => {}); pl.t = ++clock + Date.now(); store[id] = pl; for (const o of pages) if (o !== p) await o.evaluate(([id, pl]) => window.__fakeDeliver([{ type: 'modified', id, data: pl }]), [id, pl]).catch(() => {}); });
  await p.exposeBinding('fakeDel', (src, id) => { delete store[id]; });
  return p;
}
const pages = [];
const st = p => p.evaluate(() => ({ ls: JSON.parse(localStorage.getItem('tweaksState')), mem: window.tweaks.getState() }));
(async () => {
  const b = await chromium.launch();
  const phone = await device(b, 'phone', { ...devices['iPhone 13'] });
  pages.push(phone);
  await phone.goto('http://localhost:8123/index.html'); await phone.waitForTimeout(3000);

  // 1) change a setting, the cloud write never lands (app closed right away), then reopen
  hangSets = true;
  await phone.evaluate(() => window.tweaks.set('density', 'compact'));
  await phone.waitForTimeout(1500);
  await phone.reload(); hangSets = false; await phone.waitForTimeout(3000);
  let s = await st(phone);
  console.log((s.ls.density === 'compact' && s.mem.density === 'compact' ? 'PASS' : 'FAIL') + ' setting survives reload when the cloud write was lost', s.ls.density, s.mem.density);
  await phone.waitForTimeout(2000);
  console.log((JSON.parse(store.tweaksState.d).density === 'compact' ? 'PASS' : 'FAIL') + ' the kept setting is re-sent to the cloud');

  // 2) laptop open with an old copy in memory; phone changes palette, laptop then moves a slider
  const laptop = await device(b, 'laptop', { viewport: { width: 1400, height: 900 } });
  pages.push(laptop);
  await laptop.goto('http://localhost:8123/index.html'); await laptop.waitForTimeout(3000);
  await phone.evaluate(() => window.tweaks.setMany({ theme: 'sky', palette: 'tide', fontPreset: 'theme', fontPinned: false }));
  await phone.waitForTimeout(2500);
  s = await st(laptop);
  console.log((s.mem.palette === 'tide' ? 'PASS' : 'FAIL') + ' laptop picks up phone change in memory', s.mem.palette, 'attr', await laptop.evaluate(() => document.documentElement.getAttribute('data-palette')));
  await laptop.evaluate(() => window.tweaks.setLive('panelOpacity', 70));
  await laptop.waitForTimeout(2500);
  const cloud = JSON.parse(store.tweaksState.d);
  console.log((cloud.palette === 'tide' && cloud.panelOpacity === 70 ? 'PASS' : 'FAIL') + ' laptop slider does not wipe the phone palette', cloud.palette, cloud.panelOpacity);
  await phone.reload(); await phone.waitForTimeout(3000);
  s = await st(phone);
  console.log((s.mem.palette === 'tide' && s.mem.density === 'compact' ? 'PASS' : 'FAIL') + ' phone keeps its settings after reload', s.mem.palette, s.mem.density);

  // 3) a newer change from the laptop still wins over an old local copy
  await laptop.evaluate(() => window.tweaks.set('density', 'comfy'));
  await laptop.waitForTimeout(2500);
  await phone.reload(); await phone.waitForTimeout(3000);
  s = await st(phone);
  console.log((s.mem.density === 'comfy' ? 'PASS' : 'FAIL') + ' newer laptop change reaches phone', s.mem.density);
  await b.close();
})();
