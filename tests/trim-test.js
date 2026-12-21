const { chromium, devices } = require('playwright');
const fs = require('fs');
const FAKE = fs.readFileSync(__dirname + '/fakefb.js', 'utf8');
const store = {
  extrasPrefs: { d: JSON.stringify({ tint:false, motion:true, hidden:['dates'], datesRetired:true, layoutEven:true, paperLayout:true, seeded:true, seeded2:true }) },
  photoWidgets: { d: JSON.stringify([{ id:'spotify-abc', kind:'spotify', m:1 }, { id:'next-abc', kind:'next', m:1 }, { id:'hours-abc', kind:'hours', m:1 }]) },
};
const ok = (n, c, x) => console.log((c ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  ' + JSON.stringify(x) : ''));
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext(devices['iPhone 13']);
  await ctx.route(/^https?:\/\/(?!localhost)/, r => { const u=r.request().url(); if (u.includes('firebase-app-compat')) return r.fulfill({ contentType: 'text/javascript', body: FAKE }); if (u.includes('firebasejs')) return r.fulfill({ contentType:'text/javascript', body:'' }); return r.abort(); });
  await ctx.addInitScript(s => { if (!sessionStorage.s) { localStorage.setItem('photoWidgets', s.photoWidgets.d); localStorage.setItem('extrasPrefs', s.extrasPrefs.d); sessionStorage.s = 1; } }, store);
  const p = await ctx.newPage(); p.on('pageerror', e => console.log('pageerror', e.message));
  await p.exposeBinding('fakeGetAll', () => JSON.parse(JSON.stringify(store)));
  await p.exposeBinding('fakeSet', (src, id, pl) => { store[id] = pl; });
  await p.exposeBinding('fakeDel', (src, id) => { delete store[id]; });
  await p.goto('http://localhost:8123/index.html'); await p.waitForTimeout(4000);
  const vis = () => p.evaluate(() => [...document.querySelectorAll('#blocks > .block[data-card-id]')].filter(b => getComputedStyle(b).display !== 'none').sort((a,b)=>a.getBoundingClientRect().top-b.getBoundingClientRect().top).map(b => b.dataset.cardId));
  let v = await vis();
  ok('hidden: goals people dailies health spotify', !['goals','people','dailies','health','spotify-abc'].some(x => v.includes(x)), v);
  ok('phone order starts daystrip, header, planner, habits', v.slice(0,4).join() === 'daystrip,header,planner,habits', v.slice(0,4));
  ok('currently then pomodoro at the bottom', v.slice(-2).join() === 'currently,pomodoro', v.slice(-3));
  ok('cloud prefs got the flag', JSON.parse(store.extrasPrefs.d).homeTrim1 === true);
  // un-hide goals, reload: stays visible
  await p.evaluate(() => { const k='extrasPrefs'; const q=JSON.parse(localStorage.getItem(k)); q.hidden=q.hidden.filter(x=>x!=='goals'); localStorage.setItem(k, JSON.stringify(q)); });
  await p.waitForTimeout(1500); await p.reload(); await p.waitForTimeout(4000);
  v = await vis(); ok('goals stays visible after un-hiding', v.includes('goals'));
  await b.close();
})();
