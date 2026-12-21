const { chromium, devices } = require('playwright');
const FAKE = require('fs').readFileSync(__dirname + '/fakefb2.js', 'utf8');
const feed = (u, n) => JSON.stringify({ updated: u, tz: 'America/New_York', events: Array.from({ length: n }, (_, i) => ({ id: 'e' + i, label: 'E' + i, date: '2026-12-20', src: 'gcal', cal: 'x' })), errors: [] });
const server = { tweaksState: { d: JSON.stringify({ theme: 'sky', density: 'compact', palette: 'tide' }), t: 5000 }, calendarFeed: { d: feed(2000, 256), t: 5000 } };
const cache  = { tweaksState: { d: JSON.stringify({ theme: 'sky', density: 'comfy' }), t: 1000 }, calendarFeed: { d: feed(1000, 77), t: 1000 } };
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ ...devices['iPhone 13'] });
  await ctx.route(/^https?:\/\/(?!localhost)/, r => { const u = r.request().url(); if (u.includes('firebase-app-compat')) return r.fulfill({ contentType: 'text/javascript', body: FAKE }); if (u.includes('firebasejs')) return r.fulfill({ contentType: 'text/javascript', body: '' }); return r.abort(); });
  await ctx.addInitScript(() => {
    window.__serverDown = !sessionStorage.getItem('__up');
    if (localStorage.getItem('__seeded')) return;
    localStorage.setItem('__seeded', '1');
    localStorage.setItem('tweaksState', JSON.stringify({ theme: 'sky', density: 'compact', palette: 'tide' }));
    localStorage.setItem('polishMode', 'dark');
    localStorage.setItem('calendarFeed', cacheFeed = JSON.stringify({ updated: 1000, events: [], errors: [] }));
  });
  const p = await ctx.newPage(); p.on('pageerror', e => console.log('pageerror', e.message));
  await p.exposeBinding('fakeGetAll', () => JSON.parse(JSON.stringify(server)));
  await p.exposeBinding('fakeGetCache', () => JSON.parse(JSON.stringify(cache)));
  await p.exposeBinding('fakeSet', (s, id, pl) => { pl.t = Date.now(); server[id] = pl; });
  await p.exposeBinding('fakeDel', () => {});
  await p.goto('http://localhost:8123/index.html'); await p.waitForTimeout(17000);
  let r = await p.evaluate(() => ({ d: window.tweaks.getState().density, pal: window.tweaks.getState().palette, mode: localStorage.getItem('polishMode'), flag: !!localStorage.getItem('__syncNoCache'), pill: document.getElementById('syncBtn').textContent.trim() }));
  console.log(JSON.stringify(r));
  console.log((r.d === 'compact' && r.pal === 'tide' ? 'PASS' : 'FAIL') + ' stale cache does not overwrite settings while server is unreachable');
  console.log((r.flag ? 'PASS' : 'FAIL') + ' device marked to run without offline cache next time');
  console.log((/error/i.test(r.pill) ? 'PASS' : 'FAIL') + ' pill shows a sync error instead of Synced');
  // server comes back; app comes to front
  await p.evaluate(() => { window.__serverDown = false; sessionStorage.setItem('__up', '1'); document.dispatchEvent(new Event('visibilitychange')); });
  await p.waitForTimeout(1500);
  r = await p.evaluate(() => ({ n: (JSON.parse(localStorage.getItem('calendarFeed')) || {}).events.length, pill: document.getElementById('syncBtn').textContent.trim() }));
  console.log((r.n === 256 ? 'PASS' : 'FAIL') + ' calendar feed catches up once the server answers', r.n, r.pill);
  await p.evaluate(() => window.tweaks.set('density', 'comfy')); await p.waitForTimeout(1000);
  console.log((JSON.parse(server.tweaksState.d).density === 'comfy' ? 'PASS' : 'FAIL') + ' new setting reaches the cloud');
  await b.close();
})();
