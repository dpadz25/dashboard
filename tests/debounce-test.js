const { chromium } = require('playwright');
const fs = require('fs');
const FAKE = fs.readFileSync(__dirname + '/fakefb.js', 'utf8');
const store = {}; const writes = [];
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1300, height: 900 } });
  await ctx.route(/^https?:\/\/(?!localhost)/, r => { const u=r.request().url(); if (u.includes('firebase-app-compat')) return r.fulfill({ contentType: 'text/javascript', body: FAKE }); if (u.includes('firebasejs')) return r.fulfill({ contentType:'text/javascript', body:'' }); return r.abort(); });
  await ctx.addInitScript(() => { if (!sessionStorage.s) { localStorage.setItem('dashboard.blocks.notes.v1', JSON.stringify([{id:'note-test1',title:'Test',content:'x'}])); sessionStorage.s=1; } });
  const p = await ctx.newPage(); p.on('pageerror', e => console.log('pageerror', e.message));
  await p.exposeBinding('fakeGetAll', () => JSON.parse(JSON.stringify(store)));
  await p.exposeBinding('fakeSet', (src, id, pl) => { store[id] = pl; writes.push([Date.now(), id]); });
  await p.exposeBinding('fakeDel', (src, id) => { delete store[id]; });
  await p.goto('http://localhost:8123/index.html'); await p.waitForTimeout(3500);
  writes.length = 0;
  // 1) typing burst into a note card
  const body = p.locator('.block-note .note-body').first();
  if (!(await body.count())) { console.log('no note card'); }
  else { await body.click(); await p.keyboard.type('hello world this is a typing test', { delay: 40 }); await p.waitForTimeout(1600);
    const n = writes.filter(w => w[1] === 'dashboard.blocks.notes.v1').length;
    console.log((n >= 1 && n <= 3 ? 'PASS' : 'FAIL') + ' note typing writes (34 keystrokes): ' + n);
    console.log((JSON.parse(store['dashboard.blocks.notes.v1'].d).some(x => (x.content||'').includes('typing test')) ? 'PASS' : 'FAIL') + ' final text reached cloud'); }
  // 2) long continuous typing still syncs within max wait
  writes.length = 0; await p.keyboard.type(' more more more more more more more more more more more more more more more more', { delay: 60 });
  const ws = writes.filter(w => w[1] === 'dashboard.blocks.notes.v1').length; console.log((ws >= 1 ? 'PASS' : 'FAIL') + ' writes during ~5s nonstop typing: ' + ws);
  // 3) hide flushes immediately
  writes.length = 0;
  await p.evaluate(() => { localStorage.setItem('clockFormat24', 'true'); Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await p.waitForTimeout(150); console.log((writes.some(w => w[1] === 'clockFormat24') ? 'PASS' : 'FAIL') + ' queued write flushed when hidden');
  // 4) remote change to non-merge key while local change queued is ignored
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); localStorage.setItem('clockFormat24', 'false'); window.__fakeDeliver([{ type: 'modified', id: 'clockFormat24', data: { d: 'true', t: 1 } }]); });
  console.log((await p.evaluate(() => localStorage.getItem('clockFormat24')) === 'false' ? 'PASS' : 'FAIL') + ' queued local value kept over remote');
  await p.waitForTimeout(1300); console.log((store.clockFormat24.d === 'false' ? 'PASS' : 'FAIL') + ' local value uploaded');
  await b.close();
})();
