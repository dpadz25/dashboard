const { chromium, devices } = require('playwright');
const fs = require('fs');
const FAKE = fs.readFileSync(__dirname + '/fakefb.js', 'utf8');
const pad = n => String(n).padStart(2,'0');
const key = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const today = key(new Date()), yest = key(new Date(Date.now()-86400000));
const names = ['mary and carson party','talk to aerin about hours','finalize gift ideas for jo','schedule with xavier','idarmy session','Psychodynamic reading or gift of therapy','Gift of therapy for session and plan session kind of','Clean room urgency and reward','Fold clothes urgency and reward'];
const mk = (due, m) => names.map((t,i)=>({id:'t'+i,text:t,dueDate:due,type:i>6?'priority':'',classId:null,done:false,status:'todo',repeat:'',m}));
const store = { plannerTasks: { d: JSON.stringify(mk(yest, 1000)), t: 1 } };
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ ...devices['iPhone 13'] });
  await ctx.route(/^https?:\/\/(?!localhost)/, r => { const u=r.request().url(); if (u.includes('firebase-app-compat')) return r.fulfill({ contentType: 'text/javascript', body: FAKE }); if (u.includes('firebasejs')) return r.fulfill({ contentType:'text/javascript', body:'' }); return r.abort(); });
  const p = await ctx.newPage(); p.on('pageerror', e => console.log('pageerror', e.message));
  await p.exposeBinding('fakeGetAll', () => JSON.parse(JSON.stringify(store)));
  await p.exposeBinding('fakeSet', (src, id, pl) => { store[id] = pl; });
  await p.exposeBinding('fakeDel', (src, id) => { delete store[id]; });
  await p.goto('http://localhost:8123/index.html'); await p.waitForTimeout(3500);
  const chip = () => p.evaluate(() => { const c = document.getElementById('xCarry'); return c && !c.hidden ? c.textContent.trim() : '(hidden)'; });
  console.log('chip after load:', await chip());
  // spacing check on planner rows
  const rows = await p.evaluate(() => {
    const blk = document.querySelector('.block[data-card-id="planner"]');
    const items = [...document.querySelectorAll('#plannerList .task-item')];
    let clipped = 0, overlap = 0;
    items.forEach((el, i) => { if (el.scrollHeight > el.clientHeight + 1) clipped++; if (i) { const a = items[i-1].getBoundingClientRect(), c = el.getBoundingClientRect(); if (c.top < a.bottom - 0.5) overlap++; } });
    return { cls: blk && blk.className, n: items.length, clipped, overlap, h: items.map(e => Math.round(e.getBoundingClientRect().height)) };
  });
  console.log('rows', JSON.stringify(rows));
  const el = p.locator('.block[data-card-id="planner"]'); await el.scrollIntoViewIfNeeded();
  // laptop moves them to today; phone's listener is dead (no delivery)
  store.plannerTasks = { d: JSON.stringify(mk(today, Date.now())), t: 2 };
  await p.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
  await p.waitForTimeout(800);
  console.log('chip after resume:', await chip());
  console.log((JSON.parse(await p.evaluate(() => localStorage.getItem('plannerTasks'))).every(t => t.dueDate === today) ? 'PASS' : 'FAIL') + ' phone caught up on resume');
  // stuck SDK -> reload
  await p.waitForTimeout(4200);
  await p.evaluate(() => { window.__hangGet = true; window.__marker = 1; window.dispatchEvent(new Event('focus')); });
  await p.waitForTimeout(11500);
  const reloaded = await p.evaluate(() => window.__marker === undefined);
  console.log((reloaded ? 'PASS' : 'FAIL') + ' stuck sync reloads the page');
  await p.waitForTimeout(3000);
  await p.evaluate(() => { window.__hangGet = true; window.__marker = 1; window.dispatchEvent(new Event('focus')); });
  await p.waitForTimeout(11500);
  console.log((await p.evaluate(() => window.__marker === 1) ? 'PASS' : 'FAIL') + ' no reload loop within 2 min');
  await b.close();
})();
