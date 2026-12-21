const { chromium, devices } = require('playwright');
const FAKE = require('fs').readFileSync(__dirname + '/fakefb.js', 'utf8');
const feed = { updated: Date.now(), tz: 'America/New_York', events: Array.from({ length: 256 }, (_, i) => ({ id: 'e' + i, label: 'Event ' + i, date: '2026-12-2' + (i % 9), src: 'gcal', cal: 'x' })), errors: [] };
const store = { tweaksState: { d: JSON.stringify({ theme: 'sky', density: 'comfy' }), t: 1000 }, calendarFeed: { d: JSON.stringify(feed), t: 1000 } };
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ ...devices['iPhone 13'] });
  await ctx.route(/^https?:\/\/(?!localhost)/, r => { const u = r.request().url(); if (u.includes('firebase-app-compat')) return r.fulfill({ contentType: 'text/javascript', body: FAKE }); if (u.includes('firebasejs')) return r.fulfill({ contentType: 'text/javascript', body: '' }); return r.abort(); });
  await ctx.addInitScript(() => {
    if (localStorage.getItem('__seeded')) return;
    localStorage.setItem('__seeded', '1');
    localStorage.setItem('tweaksState', JSON.stringify({ theme: 'sky', density: 'comfy' }));
    localStorage.setItem('calendarFeed', JSON.stringify({ updated: 1, events: [], errors: [] }));
    let pad = 1000000, i = 0;
    while (pad > 4) { try { localStorage.setItem('junk' + i, 'x'.repeat(pad)); i++; } catch (e) { pad = Math.floor(pad / 2); } }
  });
  const p = await ctx.newPage(); p.on('pageerror', e => console.log('pageerror', e.message));
  await p.exposeBinding('fakeGetAll', () => JSON.parse(JSON.stringify(store)));
  await p.exposeBinding('fakeSet', (s, id, pl) => { pl.t = Date.now(); store[id] = pl; });
  await p.exposeBinding('fakeDel', () => {});
  await p.goto('http://localhost:8123/index.html'); await p.waitForTimeout(4000);
  const r1 = await p.evaluate(() => ({ feedN: (JSON.parse(localStorage.getItem('calendarFeed')) || {}).events.length, banner: !!document.getElementById('storageFullBanner'), full: window.firebaseSync.storageFull() }));
  console.log(JSON.stringify(r1));
  console.log((r1.feedN === 256 ? 'PASS' : 'FAIL') + ' current calendar feed readable while storage is full');
  console.log((r1.banner ? 'PASS' : 'FAIL') + ' full-storage banner shown');
  await p.evaluate(() => window.tweaks.set('density', 'compact')); await p.waitForTimeout(1200);
  const r2 = await p.evaluate(() => window.tweaks.getState().density);
  console.log((JSON.parse(store.tweaksState.d).density === 'compact' && r2 === 'compact' ? 'PASS' : 'FAIL') + ' setting still reaches the cloud while storage is full');
  await p.reload(); await p.waitForTimeout(4000);
  console.log((await p.evaluate(() => window.tweaks.getState().density)) === 'compact' ? 'PASS setting back after reopen (from cloud)' : 'FAIL setting back after reopen');
  await b.close();
})();
