const { chromium, devices } = require('playwright');
const FAKE = require('fs').readFileSync(__dirname + '/fakefb.js', 'utf8');
const store = { tweaksState: { d: JSON.stringify({ theme: 'sky', density: 'comfy' }), t: 1000 } };
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ ...devices['iPhone 13'] });
  await ctx.route(/^https?:\/\/(?!localhost)/, r => { const u = r.request().url(); if (u.includes('firebase-app-compat')) return r.fulfill({ contentType: 'text/javascript', body: FAKE }); if (u.includes('firebasejs')) return r.fulfill({ contentType: 'text/javascript', body: '' }); return r.abort(); });
  await ctx.addInitScript(() => {
    if (localStorage.getItem('__seeded')) return;
    localStorage.setItem('__seeded', '1');
    localStorage.setItem('tweaksState', JSON.stringify({ theme: 'sky', density: 'comfy' }));
    // A few big "cover" data URLs, then top up until storage is full.
    const cover = n => 'data:image/jpeg;base64,' + 'A'.repeat(n);
    const cur = { reading: [{ id: 'c1', title: 'Book', sub: '', img: cover(600000), progress: null, status: 'current' }], watching: [{ id: 'c2', title: 'Show', sub: '', img: cover(600000) }], playing: [] };
    localStorage.setItem('currently', JSON.stringify(cur));
    let pad = 400000; let i = 0;
    while (pad > 20) { try { localStorage.setItem('zz' + i, 'x'.repeat(pad)); i++; } catch (e) { pad = Math.floor(pad / 2); } }
    let c = 0; for (const k of Object.keys(localStorage)) if (k.startsWith('zz')) { const v = localStorage.getItem(k); localStorage.removeItem(k); try { cur.reading[0].img += v.replace(/x/g, 'A'); localStorage.setItem('currently', JSON.stringify(cur)); } catch (e) { cur.reading[0].img = cur.reading[0].img.slice(0, -v.length); localStorage.setItem('currently', JSON.stringify(cur)); try { localStorage.setItem(k, v); } catch (_) {} } }
  });
  const p = await ctx.newPage(); p.on('pageerror', e => console.log('pageerror', e.message));
  await p.exposeBinding('fakeGetAll', () => JSON.parse(JSON.stringify(store)));
  await p.exposeBinding('fakeSet', (s, id, pl) => { pl.t = Date.now(); store[id] = pl; });
  await p.exposeBinding('fakeDel', () => {});
  await p.goto('http://localhost:8123/index.html'); await p.waitForTimeout(4000);
  await p.evaluate(() => { window.tweaks.set('density', 'compact'); window.polish.setMode('dark'); });
  await p.waitForTimeout(1500);
  await p.reload(); await p.waitForTimeout(4000);
  const r = await p.evaluate(() => ({ density: window.tweaks.getState().density, mode: localStorage.getItem('polishMode'),
    curHasImg: /data:image/.test(localStorage.getItem('currently') || ''), idbCover: !!window.dashStore.getCached('cover:c1'),
    coverShown: !!document.querySelector('.cf-cover img'), banner: !!document.getElementById('storageFullBanner') }));
  console.log(JSON.stringify(r));
  console.log((r.density === 'compact' ? 'PASS' : 'FAIL') + ' synced setting stays after reopen');
  console.log((r.mode === 'dark' ? 'PASS' : 'FAIL') + ' device-only setting (dark mode) stays after reopen');
  console.log((!r.curHasImg && r.idbCover ? 'PASS' : 'FAIL') + ' covers moved out of localStorage');
  console.log((r.coverShown ? 'PASS' : 'FAIL') + ' cover still shows');
  await b.close();
})();
