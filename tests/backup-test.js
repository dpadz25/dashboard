// Save a backup, lose data in several ways, restore, and check two devices agree.
const { chromium, devices } = require('playwright');
const fs = require('fs');
const FAKE = fs.readFileSync(__dirname + '/fakefb.js', 'utf8');
const URL = 'http://localhost:8123/index.html';
const J = JSON.stringify;
const store = {
  schoolClasses: { d: J([{ id: 'cls_a1', name: 'Biology', color: '#3d85c6', slots: [] }]) },
  plannerTasks: { d: J([
    { id: 'task01', text: 'Essay', dueDate: '2030-01-05', type: 'essay', classId: 'cls_a1', done: false, m: 1 },
    { id: 'task02', text: 'Original title', dueDate: '2030-01-06', type: '', classId: null, done: false, m: 1 },
    { id: 'task03', text: 'Finished later', dueDate: '2030-01-07', type: '', classId: null, done: false, m: 1 },
  ]) },
  habitsConfig: { d: J([{ id: 'gym', label: 'gym', icon: 'x' }]) },
  habitHistory: { d: J({ '2026-12-01': { gym: true } }) },
  goals: { d: J({ year: [], quarter: [], week: [{ id: 'goal01', text: 'gym', pct: 10 }] }) },
  'dashboard.blocks.notes.v1': { d: J([{ id: 'note-abc-1', title: 'Keep me', content: 'secret plan' }]) },
  tweaksState: { d: J({ theme: 'sky', density: 'compact' }), t: 1 },
};
const pages = [];
let failed = 0;
const check = (name, ok, extra) => { if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' ' + J(extra))); };

async function device(browser, opts) {
  const ctx = await browser.newContext({ ...opts, acceptDownloads: true });
  await ctx.route(/^https?:\/\/(?!localhost)/, (r) => {
    const u = r.request().url();
    if (u.includes('firebase-app-compat')) return r.fulfill({ contentType: 'text/javascript', body: FAKE });
    if (u.includes('firebasejs')) return r.fulfill({ contentType: 'text/javascript', body: '' });
    return r.abort();
  });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => console.log('pageerror', e.message));
  p.dialogs = [];
  p.on('dialog', (d) => { p.dialogs.push(d.message()); d.accept(); });
  await p.exposeBinding('fakeGetAll', () => JSON.parse(J(store)));
  await p.exposeBinding('fakeSet', async (src, id, pl) => {
    store[id] = { ...pl, t: Date.now() };
    for (const o of pages) if (o !== src.page) await o.evaluate((c) => window.__fakeDeliver(c), [{ type: 'modified', id, data: store[id] }]).catch(() => {});
  });
  await p.exposeBinding('fakeDel', (s, id) => { delete store[id]; });
  await p.goto(URL); await p.waitForTimeout(3000);
  pages.push(p);
  return p;
}
const get = (p, k) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), k);
const put = (p, k, v) => p.evaluate(([k, v]) => localStorage.setItem(k, JSON.stringify(v)), [k, v]);
const cloud = (k) => JSON.parse(store[k].d);
async function restore(p, file) {
  await p.evaluate(() => window.tweaks.open());
  await Promise.all([p.waitForNavigation(), p.setInputFiles('#tweakImportBackup', file)]);
  await p.waitForTimeout(4500);
}

(async () => {
  const b = await chromium.launch();
  const laptop = await device(b, { viewport: { width: 1300, height: 900 } });
  const phone = await device(b, devices['iPhone 13']);
  await laptop.evaluate(() => { localStorage.setItem('calSyncToken', 'TOKEN-SECRET'); localStorage.setItem('githubSyncToken', 'TOKEN-SECRET'); });
  await laptop.evaluate(() => window.dashStore.set('pageBg', 'data:image/png;base64,AAAA'));
  await laptop.evaluate(() => window.tweaks.open());
  const [dl] = await Promise.all([laptop.waitForEvent('download'), laptop.click('text=Save backup file')]);
  const file = await dl.path(), json = fs.readFileSync(file, 'utf8');
  check('file is named by date', /^dashboard-backup-\d{4}-\d\d-\d\d\.json$/.test(dl.suggestedFilename()), dl.suggestedFilename());
  check('file has tasks and photos', json.includes('Original title') && json.includes('AAAA'));
  check('file has no tokens', !json.includes('TOKEN-SECRET'));

  // Lose things: delete class, essay, note, habit and goal; edit a task; finish one; add one.
  await put(laptop, 'schoolClasses', []);
  await put(laptop, 'taskCompletionLog', [{ id: 'log1', taskId: 'task03', text: 'Finished later', completedAt: Date.now() }]);
  await put(laptop, 'plannerTasks', [
    { id: 'task02', text: 'Messed up', dueDate: '2030-01-06', type: '', classId: null, done: false },
    { id: 'task04', text: 'Added since', dueDate: '2030-01-08', type: '', classId: null, done: false },
  ]);
  await put(laptop, 'dashboard.blocks.notes.v1', []);
  await laptop.evaluate(() => window.blocks.notes.refresh());
  await put(laptop, 'habitsConfig', []);
  await put(laptop, 'goals', { year: [], quarter: [], week: [] });
  await laptop.evaluate(() => { window.dashStore.del('pageBg'); window.tweaks.set('density', 'comfy'); });
  await laptop.waitForTimeout(2500);
  check('the loss reached the phone', (await get(phone, 'schoolClasses')).length === 0 && !(await get(phone, 'plannerTasks')).some((t) => t.text === 'Essay'));

  await restore(laptop, file);
  for (const [name, p] of [['laptop', laptop], ['phone', phone]]) {
    const tasks = await get(p, 'plannerTasks'), classes = await get(p, 'schoolClasses');
    const essay = tasks.find((t) => t.text === 'Essay');
    check(name + ': deleted class and task are back and still linked', classes.length === 1 && essay && essay.classId === classes[0].id, { tasks, classes });
    check(name + ': edited task has its saved title', tasks.find((t) => t.id === 'task02').text === 'Original title', tasks);
    check(name + ': task added since stays', tasks.some((t) => t.id === 'task04'), tasks);
    check(name + ': finished task stays finished', !tasks.some((t) => t.text === 'Finished later'), tasks);
    const notes = await get(p, 'dashboard.blocks.notes.v1');
    check(name + ': deleted note is back', notes.some((n) => n.content === 'secret plan'), notes);
    const habits = await get(p, 'habitsConfig'), hist = await get(p, 'habitHistory');
    const h = habits.find((x) => x.label === 'gym');
    check(name + ': habit is back with its history', h && hist['2026-12-01'][h.id] === true, { habits, hist });
    const goals = await get(p, 'goals');
    check(name + ': goal is back and its text is untouched', goals.week.length === 1 && goals.week[0].text === 'gym', goals);
  }
  check('setting is back', cloud('tweaksState').density === 'compact', cloud('tweaksState'));
  check('photo is back', await laptop.evaluate(() => window.dashStore.ready.then(() => window.dashStore.getCached('pageBg'))) === 'data:image/png;base64,AAAA');
  check('restored task shows on the page', (await laptop.textContent('#plannerList')).includes('Essay'));

  const before = J((await get(laptop, 'plannerTasks')).map((t) => t.text).sort());
  await laptop.reload(); await laptop.waitForTimeout(3500);
  check('still there after reopening', J((await get(laptop, 'plannerTasks')).map((t) => t.text).sort()) === before);

  // Whole dashboard wiped, cloud included.
  await laptop.evaluate(() => window.tweaks.resetData()); await laptop.waitForTimeout(4500);
  await phone.context().close(); pages.pop();
  await restore(laptop, file);
  const t = await get(laptop, 'plannerTasks');
  check('after a full wipe the saved tasks return', ['Essay', 'Original title'].every((x) => t.some((i) => i.text === x)), t);
  check('and reach the cloud', cloud('plannerTasks').some((i) => i.text === 'Essay'));

  // Wrong file, and signed out, both change nothing.
  laptop.dialogs.length = 0;
  await laptop.evaluate(() => window.dashBackup.restore(new File(['{"type":"other"}'], 'x.json')));
  check('a wrong file is refused', /not a dashboard backup/.test(laptop.dialogs[0]), laptop.dialogs);
  laptop.dialogs.length = 0;
  await laptop.evaluate((j) => { window.firebaseSync.backup.ready = () => false; return window.dashBackup.restore(new File([j], 'x.json')); }, json);
  check('restore waits for sync', /Sign in/.test(laptop.dialogs[0]) && laptop.dialogs.length === 1, laptop.dialogs);
  await b.close();
  process.exitCode = failed ? 1 : 0;
})().catch((e) => { console.log('FAIL crashed', e); process.exit(1); });
