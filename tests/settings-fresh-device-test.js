const { chromium, devices } = require('playwright');
const FAKE = require('fs').readFileSync(__dirname + '/fakefb.js', 'utf8');
const store = {
  tweaksState: { d: JSON.stringify({ theme: 'sky', density: 'compact', palette: 'tide' }), t: 1000 },
  extrasPrefs: { d: JSON.stringify({ tint: true, motion: false, hidden: ['goals'], datesRetired: true, homeTrim1: true }), t: 1000 },
};
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ ...devices['iPhone 13'] });
  await ctx.route(/^https?:\/\/(?!localhost)/, r => { const u = r.request().url(); if (u.includes('firebase-app-compat')) return r.fulfill({ contentType: 'text/javascript', body: FAKE }); if (u.includes('firebasejs')) return r.fulfill({ contentType: 'text/javascript', body: '' }); return r.abort(); });
  const p = await ctx.newPage();
  await p.exposeBinding('fakeGetAll', () => JSON.parse(JSON.stringify(store)));
  await p.exposeBinding('fakeSet', (s, id, pl) => { pl.t = Date.now(); store[id] = pl; });
  await p.exposeBinding('fakeDel', () => {});
  await p.goto('http://localhost:8123/index.html'); await p.waitForTimeout(4000);
  const ex = JSON.parse(store.extrasPrefs.d), tw = JSON.parse(store.tweaksState.d);
  console.log((ex.tint === true && ex.motion === false ? 'PASS' : 'FAIL') + ' fresh device keeps cloud extrasPrefs', JSON.stringify(ex));
  console.log((tw.density === 'compact' && tw.palette === 'tide' ? 'PASS' : 'FAIL') + ' fresh device keeps cloud tweaksState');
  console.log('edits stamps', await p.evaluate(() => localStorage.getItem('__syncLocalEdits')));
  await b.close();
})();
