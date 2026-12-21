/* ═══════════════════════════════════════════════════════════════
   BACKUP: save everything to one file, and put it back.

   Opened from Tweaks > Backup. The file holds:
   - data   : every synced key (tasks, classes, notes, goals, settings...)
   - images : this device's photos (IndexedDB, window.dashStore)
   - local  : a few device-only look settings
   Tokens and the calendar feed are never included.

   Restoring only adds and corrects, it never deletes: anything missing
   comes back, anything changed returns to the saved version, and things
   added since the backup stay. Older "dashboard-looks" files (photos and
   looks only) still work.
   ═══════════════════════════════════════════════════════════════ */
(function () {
'use strict';

const SKIP = ['pomoState'];                       // a running timer makes no sense later
const LOCAL_KEYS = ['stickers', 'customIcons'];
const isLocalKey = (k) => LOCAL_KEYS.includes(k) || k.startsWith('cardBg::');
const parse = (raw) => { try { return raw == null ? null : JSON.parse(raw); } catch (e) { return null; } };
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const today = () => new Date().toLocaleDateString('en-CA');

/* ─── Save ─────────────────────────────────────────────────── */
async function build() {
  try { await window.dashStore.ready; } catch (e) {}
  const data = {}, local = {}, images = {};
  window.firebaseSync.backup.keys().forEach((k) => {
    const raw = localStorage.getItem(k);
    if (raw !== null && !SKIP.includes(k)) data[k] = raw;
  });
  Object.keys(localStorage).filter(isLocalKey).forEach((k) => { local[k] = localStorage.getItem(k); });
  window.dashStore.entries().forEach(([k, v]) => { if (typeof v === 'string') images[k] = v; });
  return { type: 'dashboard-backup', version: 1, exportedAt: new Date().toISOString(), data, local, images };
}

async function save() {
  const text = JSON.stringify(await build());
  const name = 'dashboard-backup-' + today() + '.json';
  // The iPhone home-screen app has no downloads, so use the share sheet there
  // ("Save to Files").
  if (window.matchMedia('(pointer: coarse)').matches && navigator.canShare) {
    const file = new File([text], name, { type: 'application/json' });
    if (navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return; }
      catch (e) { if (e && e.name === 'AbortError') return; }
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/* ─── Restore ──────────────────────────────────────────────── */
// The lists inside a synced value: one for most keys, several for goals/currently.
function listsOf(key, val) {
  const { kind, buckets } = window.firebaseSync.backup.shape(key);
  if (kind === 'list') return [Array.isArray(val) ? val : []];
  if (kind === 'buckets') return buckets.map((b) => (val && Array.isArray(val[b])) ? val[b] : []);
  return [];
}
const idsIn = (key, val) => new Set(listsOf(key, val).flat().filter((i) => i && i.id).map((i) => i.id));

// Items finished since the backup should stay finished, not come back as to-dos.
function finishedSince(cur) {
  const log = Array.isArray(cur.taskCompletionLog) ? cur.taskCompletionLog : [];
  return {
    plannerTasks: new Set(log.filter((e) => e && e.taskId).map((e) => e.taskId)),
    currently: idsIn('currentlyArchive', cur.currentlyArchive),
  };
}

// Every device remembers deleted ids for 60 days and removes them on sight, so
// a deleted item can only come back under a new id.
function newIds(saved, cur) {
  const map = new Map();
  const suffix = '-r' + Date.now().toString(36);
  Object.keys(saved).forEach((key) => {
    const have = idsIn(key, cur[key]);
    const dead = new Set(window.firebaseSync.backup.deletedIds(key));
    idsIn(key, saved[key]).forEach((id) => { if (dead.has(id) && !have.has(id)) map.set(id, id + suffix); });
  });
  return map;
}

// Swap old ids for new ones everywhere they are used (a task's classId, a
// note's place in the grid, a habit's history...). Short word-like ids such as
// "gym" are only swapped where an id belongs, so ordinary text is left alone.
function swapIds(val, map, prop) {
  if (!map.size) return val;
  if (typeof val === 'string') {
    if (!map.has(val)) return val;
    const generated = val.length >= 6 && /\d/.test(val);
    return generated || /ids?$/i.test(prop || '') ? map.get(val) : val;
  }
  if (Array.isArray(val)) return val.map((v) => swapIds(v, map, prop));
  if (!isObj(val)) return val;
  const out = {};
  Object.keys(val).forEach((k) => { out[swapInKey(k, map)] = swapIds(val[k], map, k); });
  return out;
}
const swapInKey = (k, map) => k.split(':').map((part) => map.get(part) || part).join(':');

const strip = (i) => { const c = Object.assign({}, i); delete c.m; return c; };

function mergeList(saved, cur, skip) {
  const out = [], seen = new Set();
  saved.forEach((i) => {
    if (!i || (i.id && skip.has(i.id))) return;
    if (i.id) seen.add(i.id);
    out.push(strip(i));
  });
  cur.forEach((i) => { if (i && i.id && !seen.has(i.id)) out.push(i); });
  return out;
}

function mergeKey(key, saved, cur, skip) {
  const { kind, buckets } = window.firebaseSync.backup.shape(key);
  if (kind === 'list') return mergeList(Array.isArray(saved) ? saved : [], Array.isArray(cur) ? cur : [], skip);
  if (kind === 'buckets') {
    const savedIds = idsIn(key, saved), out = {};
    buckets.forEach((b) => {
      // An item that moved to another bucket goes back to its saved one only.
      const now = ((cur && cur[b]) || []).filter((i) => i && !(savedIds.has(i.id) && !skip.has(i.id)));
      out[b] = mergeList((saved && saved[b]) || [], now, skip);
    });
    return out;
  }
  if (kind === 'days') {
    const out = Object.assign({}, isObj(cur) ? cur : {});
    Object.keys(isObj(saved) ? saved : {}).forEach((d) => {
      out[d] = Object.assign({}, out[d], saved[d]); delete out[d]._m;
    });
    return out;
  }
  return saved;
}

// Pure planning step: saved + current values in, new values out.
function plan(file) {
  const saved = {}, cur = {};
  const known = new Set(window.firebaseSync.backup.keys());
  Object.keys(file.data || {}).forEach((k) => {
    if (!known.has(k) || SKIP.includes(k) || typeof file.data[k] !== 'string') return;
    const v = parse(file.data[k]);
    const listLike = window.firebaseSync.backup.shape(k).kind !== 'value';
    if (listLike && (v === null || typeof v !== 'object')) return;   // damaged entry: leave current data alone
    saved[k] = v;
  });
  known.forEach((k) => { cur[k] = parse(localStorage.getItem(k)); });

  const finished = finishedSince(cur);
  const skips = {};
  Object.keys(saved).forEach((k) => {
    const have = idsIn(k, cur[k]);
    skips[k] = new Set([...(finished[k] || [])].filter((id) => !have.has(id)));
  });
  const map = newIds(saved, cur);
  const values = {};
  Object.keys(saved).forEach((k) => {
    if (window.firebaseSync.backup.shape(k).kind === 'value') {
      values[k] = map.size && saved[k] !== null && typeof saved[k] === 'object' ? JSON.stringify(swapIds(saved[k], map)) : file.data[k];
      return;
    }
    const skip = new Set([...skips[k]].map((id) => map.get(id) || id));
    values[k] = JSON.stringify(mergeKey(k, swapIds(saved[k], map), cur[k], skip));
  });
  return { values, map };
}

async function restore(file) {
  if (!file) return;
  let bk;
  try { bk = JSON.parse(await file.text()); } catch (e) { alert('That file could not be read.'); return; }
  if (!bk || !['dashboard-backup', 'dashboard-looks'].includes(bk.type)) { alert('That is not a dashboard backup file.'); return; }
  const full = bk.type === 'dashboard-backup';
  // The cloud knows which ids were deleted. Without that, restored items
  // would vanish again on the next sync.
  if (full && !window.firebaseSync.backup.ready()) {
    alert('Sign in and wait until the top of the page says "Synced", then restore again.');
    return;
  }
  const photos = Object.keys(bk.images || {}).length;
  const when = new Date(bk.exportedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  if (!confirm(full
    ? `Restore the backup from ${when}?\n\nMissing items come back, and items and settings you changed since then return to how they were. Anything you added since stays. This updates all your devices.\n\nTo be able to undo this, save a new backup first.`
    : `Restore ${photos} photo(s) and look settings on this device? Your tasks and synced data are not affected.`)) return;

  try {
    await window.dashStore.ready;
    const { values, map } = full ? plan(bk) : { values: {}, map: new Map() };
    for (const [k, v] of Object.entries(bk.images || {})) await window.dashStore.set(swapInKey(k, map), v);
    Object.entries(bk.local || {}).forEach(([k, v]) => { if (isLocalKey(k)) localStorage.setItem(swapInKey(k, map), v); });
    Object.entries(values).forEach(([k, v]) => localStorage.setItem(k, v));
    if (full) await window.firebaseSync.backup.send();
  } catch (e) {
    console.error('[backup] restore failed', e);
    alert('The restore stopped partway: ' + ((e && e.message) || e) + '\n\nNothing was deleted. You can try again.');
    return;
  }
  location.reload();
}

window.dashBackup = { save, restore, build };
})();
