/* ═══════════════════════════════════════════════════════════════
   SYNC CALENDAR: runs inside the scheduled "Sync calendar" GitHub Action.

   Pulls events from Google Calendar (secret iCal links) and from one
   shared TimeTree calendar (exported to .ics by the unofficial
   timetree-exporter tool, run by the workflow before this script), then
   writes them to Firestore doc users/<uid>/dashboard/calendarFeed.

   The dashboard's normal sync already downloads every doc in that
   collection into localStorage, so the feed shows up on every device as
   the `calendarFeed` key. It is NOT in SYNCED_KEYS on purpose: the
   dashboard only reads it, it never writes it back. Only this script
   writes it.

   The repo is public, so nothing here is ever written to the repo.

   Env:
   - FIREBASE_SERVICE_ACCOUNT : service-account JSON (shared with notify.yml)
   - GCAL_ICS_URLS            : Google "Secret address in iCal format" links,
                                one per line (optional)
   - TIMETREE_ICS             : path of the .ics file the workflow exported
                                (optional; missing file = TimeTree failed)
   - DASH_UID                 : Firestore user id (optional, same rule as
                                export-tasks.mjs)
   - DASH_TZ                  : fallback timezone (default America/New_York;
                                notifySettings.tz wins when set)

   Safety: if one source fails, that source keeps its events from the
   last good run, so a TimeTree hiccup never empties the agenda.
   ═══════════════════════════════════════════════════════════════ */
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const PAST_DAYS = 1;      // keep yesterday so "today" is never cut short
const FUTURE_DAYS = 400;  // how far ahead the agenda can see (was 60, which
                          // hid anything past ~2 months, e.g. February events)
const MAX_EVENTS = 3000;  // soonest events win if a calendar has more
const MAX_DOC_BYTES = 900000; // Firestore docs cap at 1MB
const MAX_SPAN_DAYS = 14; // a multi-day event shows on at most this many days

/* ── Helpers ─────────────────────────────────────────────────── */
function partsIn(date, tz) {
  const f = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}
// Full-day dates come out of node-ical as local midnight of this process.
function localDateKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function addDays(key, n) {
  const d = new Date(key + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function text(v) {
  if (v == null) return '';
  if (typeof v === 'object' && 'val' in v) return String(v.val);
  return String(v);
}
function shortId(...parts) {
  return 'cal_' + createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 16);
}

/* ── ICS → feed events ───────────────────────────────────────── */
// src: 'gcal' | 'timetree'. cal: calendar name shown on the card.
export function eventsFromICS(ical, body, { src, calName, tz, from, to }) {
  const data = ical.sync.parseICS(body);
  const cal = calName || text(data.vcalendar && data.vcalendar['WR-CALNAME']) || (src === 'timetree' ? 'TimeTree' : 'Google');
  const fromKey = partsIn(from, tz).date;
  const toKey = partsIn(to, tz).date;
  const out = [];

  for (const ev of Object.values(data)) {
    if (!ev || ev.type !== 'VEVENT') continue;
    if (ev.recurrenceid) continue; // overrides are applied by the base event
    if (String(ev.status || '').toUpperCase() === 'CANCELLED') continue;
    let instances;
    try {
      instances = ical.expandRecurringEvent(ev, { from, to, expandOngoing: true });
    } catch (e) {
      console.warn(`Skipped one ${cal} event: ${e.message}`);
      continue;
    }
    for (const inst of instances) {
      if (String((inst.event && inst.event.status) || '').toUpperCase() === 'CANCELLED') continue;
      const label = text(inst.summary).trim() || '(No title)';
      const base = { label, src, cal };
      // TimeTree labels (e.g. Delan green, Jo blue) come through as COLOR +
      // CATEGORIES; keep them so the agenda can color each person's events.
      const src_ev = inst.event || ev;
      const color = text(src_ev.color || ev.color).trim();
      if (/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(color)) base.color = color.slice(0, 7);
      const cats = [].concat(src_ev.categories || ev.categories || []).map(text).filter(Boolean);
      if (cats.length) base.tag = cats[0];
      if (inst.isFullDay) {
        const first = localDateKey(inst.start);
        // DTEND is exclusive for all-day events.
        let last = inst.end ? addDays(localDateKey(inst.end), -1) : first;
        if (last < first) last = first;
        for (let i = 0, k = first; k <= last && i < MAX_SPAN_DAYS; i++, k = addDays(k, 1)) {
          if (k < fromKey || k > toKey) continue;
          out.push({ id: shortId(src, ev.uid, first, k), ...base, date: k });
        }
      } else {
        const s = partsIn(inst.start, tz);
        const e = inst.end ? partsIn(inst.end, tz) : null;
        if (s.date < fromKey || s.date > toKey) {
          // Started before the window but still running: show it today.
          if (!(inst.end && inst.end > from && s.date < fromKey)) continue;
        }
        const item = { id: shortId(src, ev.uid, inst.start.toISOString()), ...base, date: s.date, start: s.time };
        if (e && e.date === s.date && e.time !== s.time) item.end = e.time;
        out.push(item);
      }
    }
  }
  return out;
}

/* ── People colors ───────────────────────────────────────────
   In the shared TimeTree calendar Delan's label is green and Jo's is blue.
   Anything else (a shared label, or no label) is "together" and shows pink.
   Going by hue, not label name, so renaming a label doesn't break it. */
export const TOGETHER_PINK = '#d9668f';
function hueOf(hex) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex || '');
  if (!m) return null;
  const [r, g, b] = m.slice(1).map((x) => parseInt(x, 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d < 0.08) return null; // grey: no real hue
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60; return h < 0 ? h + 360 : h;
}
// 'D' (Delan, green), 'J' (Jo, blue) or 'DJ' (together, everything else).
export function personOf(hex) {
  const h = hueOf(hex);
  if (h != null && h >= 75 && h < 170) return 'D';
  if (h != null && h >= 170 && h < 260) return 'J';
  return 'DJ';
}
export function personColor(hex) {
  return personOf(hex) === 'DJ' ? TOGETHER_PINK : hex;
}

/* ── Google copies of TimeTree events ────────────────────────
   Delan wants a Google event dropped when the same thing is already in
   TimeTree: same day, same start (or both all-day) and matching title. */
function normTitle(t) { return String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
export function dropGoogleDuplicates(events) {
  const tt = events.filter((e) => e.src === 'timetree');
  if (!tt.length) return events;
  const keyOf = (e) => e.date + '|' + (e.start || 'allday');
  const byKey = new Map();
  tt.forEach((e) => { const k = keyOf(e); if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(normTitle(e.label)); });
  return events.filter((e) => {
    if (e.src !== 'gcal') return true;
    const titles = byKey.get(keyOf(e));
    if (!titles) return true;
    const t = normTitle(e.label);
    return !titles.some((x) => x && t && (x === t || x.includes(t) || t.includes(x)));
  });
}

function sortEvents(list) {
  return list.sort((a, b) =>
    a.date.localeCompare(b.date) ||
    (a.start || '').localeCompare(b.start || '') ||
    a.label.localeCompare(b.label));
}

function parseDoc(snap) {
  if (!snap.exists) return null;
  const d = snap.data().d;
  if (typeof d !== 'string') return null;
  try { return JSON.parse(d); } catch { return null; }
}

/* ── Main ────────────────────────────────────────────────────── */
async function main() {
  const saRaw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!saRaw) { console.log('FIREBASE_SERVICE_ACCOUNT is not configured. Nothing to do.'); return; }

  const { default: ical } = await import('node-ical');
  const { default: admin } = await import('firebase-admin');
  admin.initializeApp({ credential: admin.credential.cert(JSON.parse(saRaw)) });
  const db = admin.firestore();

  // Every dashboard user gets the feed. Picking only the user with the
  // newest plannerTasks (the old rule) flipped between sign-ins: runs then
  // wrote to an account the dashboard wasn't reading, so the agenda stayed
  // stuck on an old copy ("Calendars synced Dec 18, 11:43 PM").
  // The newest one still supplies settings and the last-good fallback.
  let best = null;
  const targets = [];
  const wanted = process.env.DASH_UID || '';
  for (const userRef of await db.collection('users').listDocuments()) {
    if (wanted && userRef.id !== wanted) continue;
    const snap = await userRef.collection('dashboard').doc('plannerTasks').get();
    if (!snap.exists) continue;
    const t = snap.data().t;
    const when = t && typeof t.toMillis === 'function' ? t.toMillis() : 0;
    targets.push(userRef);
    if (!best || when > best.when) best = { userRef, when };
  }
  if (!best) throw new Error('No dashboard user found in Firestore.');
  console.log(`Dashboard users found: ${targets.length}.`);
  const col = best.userRef.collection('dashboard');

  const notify = parseDoc(await col.doc('notifySettings').get()) || {};
  const tz = notify.tz || process.env.DASH_TZ || 'America/New_York';
  const now = Date.now();
  const from = new Date(now - PAST_DAYS * 86400000);
  from.setUTCHours(0, 0, 0, 0);
  const to = new Date(now + FUTURE_DAYS * 86400000);

  const prev = parseDoc(await col.doc('calendarFeed').get()) || {};
  const prevEvents = Array.isArray(prev.events) ? prev.events : [];
  const events = [];
  const errors = [];
  const sources = {};

  // Google: a failed link keeps its events from the last good run.
  const urls = (process.env.GCAL_ICS_URLS || '').split(/\s+/).map((s) => s.trim()).filter((s) => /^https:\/\//.test(s));
  let gOk = 0;
  for (const url of urls) {
    // Which link an event came from, as a short one-way hash (not the URL).
    const k = createHash('sha1').update(url).digest('hex').slice(0, 8);
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'dashboard-calendar-sync' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const got = eventsFromICS(ical, await res.text(), { src: 'gcal', tz, from, to });
      events.push(...got.map((ev) => ({ ...ev, k })));
      gOk++;
    } catch (e) {
      // Never print the URL: it is a secret. Keep that link's last events.
      errors.push(`A Google calendar link failed (${e.message}).`);
      events.push(...prevEvents.filter((ev) => ev.src === 'gcal' && ev.k === k));
    }
  }
  sources.gcal = { links: urls.length, ok: gOk };

  // TimeTree: the workflow already ran timetree-exporter.
  const ttPath = process.env.TIMETREE_ICS || '';
  if (ttPath) {
    try {
      if (!existsSync(ttPath)) throw new Error('export did not produce a file');
      const got = eventsFromICS(ical, readFileSync(ttPath, 'utf8'), { src: 'timetree', calName: process.env.TIMETREE_NAME || 'TimeTree', tz, from, to });
      events.push(...got);
      // Log which label colors were seen and who each maps to (colors only,
      // no titles: Actions logs on a public repo are public).
      const seenColors = {};
      got.forEach((ev) => {
        const raw = ev.color || 'none';
        ev.who = personOf(ev.color);
        ev.color = personColor(ev.color);
        seenColors[raw + ' -> ' + ev.who] = (seenColors[raw + ' -> ' + ev.who] || 0) + 1;
      });
      console.log('TimeTree label colors: ' + Object.entries(seenColors).map(([k, n]) => `${k} (${n})`).join(', '));
      sources.timetree = { ok: true, count: got.length };
    } catch (e) {
      errors.push(`TimeTree failed (${e.message}). Showing its events from the last good run.`);
      events.push(...prevEvents.filter((ev) => ev.src === 'timetree'));
      sources.timetree = { ok: false };
    }
  }

  // De-duplicate (same id from a re-run of a kept source) and trim.
  const seen = new Set();
  const fromKey = partsIn(from, tz).date;
  const final = sortEvents(dropGoogleDuplicates(events).filter((e) => {
    if (!e || seen.has(e.id) || e.date < fromKey) return false;
    seen.add(e.id); return true;
  })).slice(0, MAX_EVENTS);
  // Stay under Firestore's doc size limit by dropping the furthest-out events.
  while (final.length && JSON.stringify(final).length > MAX_DOC_BYTES) final.splice(Math.floor(final.length * 0.9));

  const payload = { updated: new Date(now).toISOString(), tz, events: final, errors, sources };
  const doc = { d: JSON.stringify(payload), t: admin.firestore.FieldValue.serverTimestamp() };
  let wrote = 0;
  for (const userRef of targets) {
    const ref = userRef.collection('dashboard').doc('calendarFeed');
    const old = userRef === best.userRef ? prev : (parseDoc(await ref.get()) || {});
    const same = JSON.stringify(final) === JSON.stringify(old.events || []) &&
                 JSON.stringify(errors) === JSON.stringify(old.errors || []);
    if (same) continue;
    await ref.set(doc);
    wrote++;
  }
  const last = final.length ? final[final.length - 1].date : 'none';
  console.log(wrote
    ? `Wrote ${final.length} calendar events (through ${last}) to ${wrote} of ${targets.length} user(s).`
    : `No calendar changes (${final.length} events).`);
  errors.forEach((e) => console.warn(e));
  // Fail the run loudly only if every configured source failed.
  const anyConfigured = urls.length || ttPath;
  const anyOk = gOk || (sources.timetree && sources.timetree.ok);
  if (anyConfigured && !anyOk) throw new Error('Every calendar source failed this run.');
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().then(() => process.exit(0)).catch((e) => { console.error(e.message || e); process.exit(1); });
}
