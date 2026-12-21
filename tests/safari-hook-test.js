// Simulates Safari: assigning localStorage.setItem = fn does NOT replace the method.
const { chromium, devices } = require('playwright');
const FAKE = require('fs').readFileSync(__dirname + '/fakefb.js', 'utf8');
const store = { tweaksState: { d: JSON.stringify({ theme: 'sky', density: 'comfy' }), t: 1000 } };
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ ...devices['iPhone 13'] });
  await ctx.route(/^https?:\/\/(?!localhost)/, r => { const u = r.request().url(); if (u.includes('firebase-app-compat')) return r.fulfill({ contentType: 'text/javascript', body: FAKE }); if (u.includes('firebasejs')) return r.fulfill({ contentType: 'text/javascript', body: '' }); return r.abort(); });
  await ctx.addInitScript(() => {
    ['setItem', 'getItem', 'removeItem'].forEach(m => Object.defineProperty(localStorage, m, {
      configurable: true, get() { return Storage.prototype[m]; },
      set(v) { Storage.prototype.setItem.call(localStorage, m, String(v).slice(0, 40)); } // Safari: stored as an item
    }));
  });
  const p = await ctx.newPage(); p.on('pageerror', e => console.log('pageerror', e.message));
  await p.exposeBinding('fakeGetAll', () => JSON.parse(JSON.stringify(store)));
  await p.exposeBinding('fakeSet', (s, id, pl) => { pl.t = Date.now(); store[id] = pl; });
  await p.exposeBinding('fakeDel', () => {});
  await p.goto('http://localhost:8123/index.html'); await p.waitForTimeout(3500);
  await p.evaluate(() => window.dashPalette.pick('sage')); await p.waitForTimeout(1500);
  const cloud = JSON.parse(store.tweaksState.d).palette;
  console.log((cloud === 'sage' ? 'PASS' : 'FAIL') + ' palette pick reaches the cloud', cloud);
  await p.reload(); await p.waitForTimeout(3500);
  const loc = await p.evaluate(() => window.tweaks.getState().palette);
  console.log((loc === 'sage' ? 'PASS' : 'FAIL') + ' palette stays after reopen', loc);
  console.log('junk keys:', await p.evaluate(() => ['setItem','getItem','removeItem'].filter(k => Storage.prototype.getItem.call(localStorage, k) !== null)));
  await b.close();
})();
