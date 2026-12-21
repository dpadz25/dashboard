const { chromium } = require('playwright');
const fs = require('fs');
const FAKE = fs.readFileSync(__dirname + '/fakefb.js', 'utf8');
const URL = 'http://localhost:8123/index.html';

const store = {};           // fake Firestore: key -> {d, x, t}
const pages = [];
const log = (...a) => console.log(...a);
let fails = 0;
const check = (name, ok, extra) => { if (!ok) fails++; log((ok ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : '')); };

function seedCloud() {
  const now = Date.now();
  const s = v => JSON.stringify(v);
  store.schoolClasses = { d: s([
    { id: 'cls_tmp', name: 'Throwaway 101', color: '#e07a5f', slots: [{ day: 1, start: '09:00', end: '10:00', room: 'X' }], m: now },
    { id: 'cls_keep', name: 'Keep 200', color: '#3d85c6', slots: [], m: now },
  ]) };
  store.plannerTasks = { d: s([
    { id: 't1', text: 'Tmp essay', dueDate: '2026-12-20', type: 'essay', classId: 'cls_tmp', done: false, m: now },
    { id: 't2', text: 'Tmp quiz', dueDate: '2026-12-21', type: 'quiz', classId: 'cls_tmp', done: false, m: now },
    { id: 't3', text: 'Keep reading', dueDate: '2026-12-22', type: 'reading', classId: 'cls_keep', done: false, m: now },
    { id: 't4', text: 'Loose task', dueDate: '2026-12-23', type: '', classId: null, done: false, m: now },
  ]) };
}

async function device(browser, name, initialLocal) {
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 900 } });
  await ctx.route(/^https?:\/\/(?!localhost)/, r => {
    if (r.request().url().includes('firebase-app-compat')) return r.fulfill({ contentType: 'text/javascript', body: FAKE });
    if (r.request().url().includes('firebasejs')) return r.fulfill({ contentType: 'text/javascript', body: '' });
    return r.abort();
  });
  const page = await ctx.newPage();
  page.dialogQueue = [];
  page.dialogs = [];
  page.on('dialog', d => {
    page.dialogs.push(d.message()); log('  ['+name+'] dialog:', d.type(), JSON.stringify(d.message().slice(0,60)));
    const ans = page.dialogQueue.length ? page.dialogQueue.shift() : true;
    return ans ? d.accept() : d.dismiss();
  });
  page.on('pageerror', e => log(`[${name}] pageerror`, e.message));
  await page.exposeBinding('fakeGetAll', () => JSON.parse(JSON.stringify(store)));
  await page.exposeBinding('fakeSet', async (src, id, p) => {
    store[id] = p;
    for (const other of pages) if (other !== src.page && !other.offline) await other.evaluate(c => window.__fakeDeliver(c), [{ type: 'modified', id, data: p }]).catch(() => {});
  });
  await page.exposeBinding('fakeDel', (src, id) => { delete store[id]; });
  if (initialLocal) await ctx.addInitScript(l => { if (!sessionStorage.getItem('seeded')) { for (const k in l) localStorage.setItem(k, l[k]); sessionStorage.setItem('seeded', 1); } }, initialLocal);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  page.devName = name;
  pages.push(page);
  return page;
}

async function choose(p, label) {
  for (let i = 0; i < 30 && !(await p.evaluate(() => !!document.querySelector('.choice-overlay'))); i++) await p.waitForTimeout(100);
  const txt = await p.evaluate(() => document.querySelector('.choice-overlay').innerText);
  log('  [' + p.devName + '] choice dialog:', JSON.stringify(txt));
  await p.evaluate(l => [...document.querySelectorAll('.choice-overlay .choice-btn')].find(b => b.textContent.startsWith(l)).click(), label);
  await p.waitForTimeout(3000); // cloud writes are batched
}
const state = p => p.evaluate(() => ({
  classes: JSON.parse(localStorage.getItem('schoolClasses') || '[]').map(c => c.id),
  tasks: JSON.parse(localStorage.getItem('plannerTasks') || '[]').map(t => [t.id, t.classId ?? null]),
  tabs: [...document.querySelectorAll('#plannerTabs .tab')].map(b => b.querySelector('.class-tab-label')?.textContent || b.textContent),
  activeTab: document.querySelector('#plannerTabs .tab.active')?.textContent || null,
  classSelect: [...document.querySelectorAll('#taskClass option')].map(o => o.textContent),
  tombsClasses: JSON.parse(localStorage.getItem('__syncTombs::schoolClasses') || '[]').map(t => t.id),
}));

(async () => {
  seedCloud();
  const browser = await chromium.launch();
  const A = await device(browser, 'A');
  const B = await device(browser, 'B');
  let a = await state(A), b = await state(B);
  check('both devices pulled 2 classes', a.classes.length === 2 && b.classes.length === 2, [a.classes, b.classes]);
  check('A shows class tabs', a.tabs.includes('Throwaway 101') && a.tabs.includes('Keep 200'), a.tabs);
  const staleSnapshot = await A.evaluate(() => { const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k); } return o; });

  // B is looking at the Throwaway tab when A removes it.
  await B.evaluate(() => [...document.querySelectorAll('#plannerTabs .class-tab')].find(b => b.textContent.includes('Throwaway')).click());
  b = await state(B);
  check('B switched to Throwaway tab', /Throwaway/.test(b.activeTab), b.activeTab);

  // ── Test 1: tab × on A, cancel the first prompt (nothing should change)
  await A.click('#plannerTabs .class-tab:has-text("Throwaway") .class-tab-x');
  await choose(A, 'Cancel');
  a = await state(A);
  check('× then Cancel on first prompt keeps class', a.classes.includes('cls_tmp'), a.classes);
  check('clicking × did not switch tab', !/Throwaway/.test(a.activeTab || ''), a.activeTab);

  // ── Test 2: × , OK, then Cancel on second (= keep tasks, untagged)
  await A.click('#plannerTabs .class-tab:has-text("Throwaway") .class-tab-x');
  await choose(A, 'Keep task');
  a = await state(A);
  log('  A dialogs:', JSON.stringify(A.dialogs));
  check('A: class removed', !a.classes.includes('cls_tmp') && a.classes.includes('cls_keep'), a.classes);
  check('A: tab removed', !a.tabs.includes('Throwaway 101'), a.tabs);
  check('A: class gone from task class picker', !a.classSelect.includes('Throwaway 101'), a.classSelect);
  check('A: tasks kept, untagged', JSON.stringify(a.tasks) === JSON.stringify([['t1', null], ['t2', null], ['t3', 'cls_keep'], ['t4', null]]), a.tasks);
  check('A: tombstone recorded', a.tombsClasses.includes('cls_tmp'), a.tombsClasses);
  check('cloud: class doc lacks cls_tmp and has tombstone', !store.schoolClasses.d.includes('cls_tmp') && (store.schoolClasses.x || '').includes('cls_tmp'));
  const agendaA = await A.evaluate(() => document.body.innerText.includes('Throwaway 101'));
  check('A: Throwaway no longer appears anywhere on the page', !agendaA);

  b = await state(B);
  check('B: received removal', !b.classes.includes('cls_tmp'), b.classes);
  check('B: tasks untagged', JSON.stringify(b.tasks) === JSON.stringify(a.tasks), b.tasks);
  check('B: tab gone', !b.tabs.includes('Throwaway 101'), b.tabs);
  check('B: some tab is active after its open tab was removed', !!b.activeTab, b.activeTab);
  const bHeader = await B.evaluate(() => document.querySelector('#plannerTabs')?.closest('.card, [data-card-id]')?.innerText.slice(0, 400));
  log('  B planner card text after remote removal:', JSON.stringify(bHeader));

  // Adding a task on B right now: does it get tagged with the dead class?
  await B.evaluate(() => { const i = document.getElementById('taskName'); i.value = 'Added on B after removal'; i.dispatchEvent(new Event('input')); });
  await B.evaluate(() => window.dash.addTask && window.dash.addTask());
  await B.waitForTimeout(1800);
  const newTask = await B.evaluate(() => JSON.parse(localStorage.getItem('plannerTasks')).find(t => t.text === 'Added on B after removal'));
  check('B: task added after remote removal is not tagged with the dead class', newTask && newTask.classId !== 'cls_tmp', newTask);

  // ── Test 3: a stale device that still had the class locally opens later
  const D = await device(browser, 'D', staleSnapshot);
  let d = await state(D);
  check('stale device D: class does not come back', !d.classes.includes('cls_tmp'), d.classes);
  check('stale device D: cloud still lacks cls_tmp after D synced', !store.schoolClasses.d.includes('cls_tmp'));
  check('stale device D: tasks untagged', d.tasks.filter(t => t[0] === 't1' || t[0] === 't2').every(t => t[1] === null), d.tasks);

  // ── Test 4: End of term on B: add a fresh throwaway class with a task first
  await B.evaluate(() => {
    const cs = JSON.parse(localStorage.getItem('schoolClasses')); cs.push({ id: 'cls_tmp2', name: 'Throwaway 102', color: '#aaa', slots: [] });
    localStorage.setItem('schoolClasses', JSON.stringify(cs));
    const ts = JSON.parse(localStorage.getItem('plannerTasks')); ts.push({ id: 't5', text: 'Tmp2 task', dueDate: '2026-12-24', type: 'quiz', classId: 'cls_tmp2', done: false });
    localStorage.setItem('plannerTasks', JSON.stringify(ts));
    window.dash.renderPlannerTabs();
  });
  for (let i = 0; i < 40 && !(await state(A)).classes.includes('cls_tmp2'); i++) await A.waitForTimeout(200); // cloud writes are batched
  a = await state(A);
  check('A got the new class from B', a.classes.includes('cls_tmp2'), a.classes);

  // End of term: Cancel first prompt -> nothing
  await B.evaluate(() => window.dash.openClassesModal());
  await B.evaluate(() => document.querySelector('#classesModal button[onclick*=clearAllClasses]').click());
  await choose(B, 'Cancel');
  b = await state(B);
  check('End of term + Cancel keeps all classes', b.classes.length === 2, b.classes);

  // End of term: OK, OK (delete tasks)
  log('  debug before 2nd click:', JSON.stringify(await B.evaluate(() => ({ overlays: document.querySelectorAll('.choice-overlay').length, modalOpen: document.getElementById('classesModal').className, classes: localStorage.getItem('schoolClasses').length }))));
  await B.evaluate(() => document.querySelector('#classesModal button[onclick*=clearAllClasses]').click());
  await B.waitForTimeout(1800);
  log('  debug after 2nd click:', JSON.stringify(await B.evaluate(() => ({ overlays: [...document.querySelectorAll('.choice-overlay')].map(o => [o.className, getComputedStyle(o).display, getComputedStyle(o).visibility, getComputedStyle(o).opacity, o.getBoundingClientRect().height, document.querySelector('.choice-modal').getBoundingClientRect().height, getComputedStyle(document.querySelector('.choice-modal')).visibility].join(' ')) }))));
  await choose(B, 'Delete');
  b = await state(B);
  log('  B dialogs:', JSON.stringify(B.dialogs));
  check('B: all classes gone', b.classes.length === 0, b.classes);
  check('B: class-tagged tasks deleted, others kept', JSON.stringify(b.tasks.map(t => t[0]).sort()) === JSON.stringify(b.tasks.map(t => t[0]).filter(id => !['t3', 't5'].includes(id)).sort()) && !b.tasks.some(t => t[0] === 't3' || t[0] === 't5'), b.tasks);
  check('B: only All / This week / Priority tabs left', JSON.stringify(b.tabs) === JSON.stringify(['All', 'This week', 'Priority']), b.tabs);
  const modalText = await B.evaluate(() => document.getElementById('classesModal').innerText);
  log('  B classes modal after clear:', JSON.stringify(modalText.slice(0, 300)));

  await A.waitForTimeout(1800);
  a = await state(A); d = await state(D);
  check('A: all classes gone via sync', a.classes.length === 0, a.classes);
  check('A: t3 and t5 deleted via sync', !a.tasks.some(t => t[0] === 't3' || t[0] === 't5'), a.tasks);
  check('D: all classes gone via sync', d.classes.length === 0, d.classes);

  // Fresh device E with empty storage
  for (const p of [A, D]) { pages.splice(pages.indexOf(p),1); await p.context().close(); }
  const E = await device(browser, 'E');
  const e = await state(E);
  check('fresh device E: no classes', e.classes.length === 0, e.classes);
  check('fresh device E: no t3/t5', !e.tasks.some(t => t[0] === 't3' || t[0] === 't5'), e.tasks);

  // End of term with zero classes: button does nothing silently?
  E.dialogs = [];
  await E.evaluate(() => window.dash.openClassesModal());
  await E.evaluate(() => document.querySelector('#classesModal button[onclick*=clearAllClasses]').click());
  await E.waitForTimeout(200);
  log('  E dialogs with zero classes:', JSON.stringify(E.dialogs));

    log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exitCode = fails ? 1 : 0;
  await browser.close();
})();
