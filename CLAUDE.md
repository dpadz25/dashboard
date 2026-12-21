# CLAUDE.md — dashboard

## What this is
Delan's personal dashboard, hosted on GitHub Pages at
https://dpadz25.github.io/dashboard. GitHub repo: dpadz25/dashboard.
Plain HTML/CSS/JS, no build step.

## Key facts
- This folder (`E:\dashboard-hosted`) is the real location. It's linked
  into `E:\dev\dashboard` as a junction for workspace convenience — edits
  here and edits through the junction are the same files.
- `firebase-sync.js` exists only in this hosted repo, never in design
  exports. Never overwrite or drop it when merging new exports.
- Data syncs via Firestore, keyed by localStorage keys. Any new feature
  that adds a localStorage key must add that key to `SYNCED_KEYS` in
  `firebase-sync.js`, or it won't sync. Images are the exception: they
  live in IndexedDB (`window.dashStore`) and stay device-local because
  they blow Firestore's 1MB doc limit.
- List-shaped keys (tasks, events, dates, goals, lists, people, classes,
  habits, currently, the completion log) sync via a per-item merge in
  `firebase-sync.js`, not whole-array overwrite — see the "Per-item merge"
  block at the top of that file. If a new key holds an array of
  `{id, ...}` items (or a goals/currently-style bucket object), add it to
  `ID_ARRAY_KEYS` (or `BUCKET_KEYS`) there too, or it'll fall back to
  last-write-wins and can silently drop another device's edit.
- The remote sometimes has commits pushed from another machine (Delan's
  Mac). Always fetch and compare before pushing.
- New design exports land in Downloads (e.g. `Downloads\dashboard (1)`).
  The newest HTML version becomes `index.html` when merging an export in.
- Bump the `?v=` query param in `index.html` for every JS/CSS file you
  change. This matters even more now: `sw.js` serves any `?v=` file from
  its cache forever (cache-first), so a change without a bump never
  reaches devices that already have the file. index.html itself is
  network-first.
- Cloud writes are batched: `pushOne` in `firebase-sync.js` queues a key
  and sends its current value 1s after the last change (4s max), and
  flushes right away when the page is hidden. A queued non-merged key
  ignores incoming remote values until it has been sent.
- Non-merged keys (tweaksState, extrasPrefs, ...) get a device-local
  stamp in `__syncLocalEdits` on every local change, cleared when the
  cloud confirms the write. A cloud copy older than an unsent local change
  is ignored and the local value re-sent (the "Tweaks setting didn't stay
  on the phone" bug). tweaks.js keeps settings in memory, so `rerender()`
  calls `window.tweaks.reload()` to pick up remote changes.
- The sync hook is installed on `Storage.prototype` (setItem/getItem/removeItem,
  only when `this === localStorage`). Never assign `localStorage.setItem = fn`:
  Safari stores that as an item named "setItem" and keeps the real method, so
  the iPhone app never uploaded anything (settings reverted on every pull).
- localStorage writes go through `safeSet` in firebase-sync.js: on a quota
  error it clears rebuildable caches and retries, else shows a banner and
  still sends synced keys to the cloud from memory. Tweaks shows saved-data size.

## Modules (script files)
- `dashboard.js` — core widgets (planner, agenda, dates, goals, habits,
  currently, health, people), per-card background system, image utils
  (`window.dashImg`), shared utils (`window.dashUtil`).
- `blocks.js` — drag/resize card grid. Wraps every card's content in a
  `.block-scale` div (matters for CSS flex chains). Notes live here.
- `tweaks.js` — settings panel (themes, fonts, backgrounds, module
  toggles, stickers UI, notification UI).
- `stickers.js` — scrapbook PNG overlays (free or pinned to card corners).
- `library.js` — full-page Reading/Watching/Playing database view.
- `daystrip.js` — 7-day carousel card + day view modal.
- `today.js` — full-page "Today" / "This Week" overlay (condensed daily
  summary + weekly review), opened from the header. Reuses `.library-page`
  for the overlay chrome.
- `search.js` — global search modal (header icon or `/`), searches across
  tasks/events/dates/goals/lists/people/currently/notes and jumps to the
  card that holds a result via `window.dashUtil.scrollToCard`.
- `noteeditor.js` - shared smart-list editor for notes (`- ` bullet, `[] ` checkbox, `1. ` numbering,
  Enter continues, Tab indents). Content stays plain text, so storage/search/sync are unchanged.
- `notes.js` - full-page Notes view (list + editor) opened from the side rail "Notes" space. Reads and
  writes through `window.blocks.notes`, so it shares the exact notes the grid cards use.
- `palette.js` + `palette.css` - color themes (Lavender Dusk, Tide, Rosewater, Sage & Clay, Midnight, Sunrise,
  Matcha, Arctic, Graphite) and the Custom color picker in Tweaks. A palette is a few seed colors on top of the
  Sky layout; every other shade and the dark mode version are derived (`buildCss`). Stored in `tweaksState`
  (synced) as `palette` ('' = plain Sky/Forest, an id, or 'custom') and `customPal` {top, bottom, hero, card,
  accent, pop}. A dark custom widget color forces dark mode (`polish.isDark` asks `dashPalette.forcesDark`).
- `calsync.js` - refresh icon next to the Agenda title. Starts the Sync calendar workflow (workflow_dispatch)
  with a fine-grained token (Actions read/write on this repo only) kept device-local in `calSyncToken`
  (NOT in SYNCED_KEYS), follows the run, then calls `firebaseSync.resync`.
- `notify.js` + `sw.js` — PWA push notifications (see below). notify.js now registers
  `sw.js` for everyone on load, because sw.js also caches the versioned files.
- `backup.js` - Tweaks > Backup: one file with every synced key, this device's photos and looks (no tokens, no
  calendar feed). Restore merges, never deletes; ids that were deleted since come back under new ids, because
  every device drops deleted ids for 60 days. Reads key shapes from `window.firebaseSync.backup`.
- `firebase-sync.js` — cloud sync. Never overwrite.

## localStorage data model (all synced unless noted)
- `plannerTasks` — [{id, text, dueDate, type, classId, done, status,
  repeat?}] where `repeat` is `''`/`'daily'`/`'weekdays'`/`'weekly'`.
  Completing a repeating task advances its own `dueDate` forward instead
  of deleting it (see `nextRepeatDate` in dashboard.js).
- `taskCompletionLog` — [{id, taskId, text, classId, type, completedAt}],
  one entry per task completion (repeating or not), age-pruned at 90 days.
  Feeds the "Done This Week" list in today.js — completed one-off tasks
  are otherwise deleted outright, so this is the only record of them.
- `schoolClasses` — [{id, name, color, slots:[{day, start, end, room}]}]
- `agendaEvents` / `importantDates` — [{id, label, date, start?, end?}]
  (no `start` = all-day; times are 'HH:MM' 24h)
- `habitsConfig` — [{id, label, icon, color?, min?}]; `habitHistory` — {date: {habitId: true|'min'}}.
  `min` is an optional "bare minimum" version; completing it stores `'min'` (still counts as done).
  Streaks use "never miss twice" (`streakFrom` in dashboard.js): one missed day is forgiven.
- `dailiesConfig` — [{id, label, icon, group, min?}]; `dailiesHistory` shares habitHistory's shape
- `goals` — {year: [], quarter: [], week: []}, goal = {id, text, pct, next?, focus?, parentId?, upd}.
  `next` is the next step, `focus` marks the single Today focus goal, `parentId` links a week goal to a
  quarter goal (or quarter to year), `upd` is the last-moved time used for "stuck". Progress is derived:
  tasks with `goalId` (also copied onto `taskCompletionLog` entries), else sub-goal average, else `pct`.
- `people` — [{id, name, lastCheckin, cadence?, bday? ('MM-DD'), notes?, hist?}], cadence in days
  (default 30). Due logic lives in `personStatus` (dashboard.js) and is mirrored in
  `scripts/send-notifications.mjs`, keep the two in step.
- `lifeItems`, `shoppingItems` — simple arrays
- `currently` — {reading: [], watching: [], playing: []}, entries
  {id, title, sub, img, progress, status?} where status 'queued' hides an
  entry from the widget carousel; `currentlyArchive` — finished entries.
  Covers live in IndexedDB as `cover:<id>` (device-local, read via
  `dashImg.cover(item)`); old inline `img` data URLs are moved there on load
  (`migrateCovers`), because they filled Safari's ~5 MB localStorage and then
  every save on the phone failed silently.
- `todayLayout` — {order: [sectionId], hidden: [sectionId], density: 'cozy'|'compact'}, set from the
  Customize sheet in today.js. Section ids: strip, focus, due, rhythm, habits, dailies, events, people,
  goals. Plain object, last-write-wins (not in ID_ARRAY_KEYS/BUCKET_KEYS on purpose).
- `notifySettings` — {enabled, time1, time2, tz} (times 'HH:MM', tz IANA)
- `calendarFeed` — {updated, tz, events:[{id, label, date, start?, end?, src:'gcal'|'timetree', cal, color?, tag?, k?}], errors}.
  TimeTree `color`/`tag` come from the event's label: green (Delan) and blue (Jo) are kept, anything else
  becomes pink (together), see `personColor`. Google events that duplicate a TimeTree event (same day, start,
  matching title) are dropped (`dropGoogleDuplicates`).
  Written ONLY by `.github/workflows/sync-calendar.yml` (`scripts/sync-calendar.mjs`) into Firestore;
  firebase-sync pulls every doc in the collection, so it lands in localStorage without being in
  SYNCED_KEYS. Keep it out of SYNCED_KEYS so the dashboard never pushes a stale copy back. Read via
  `getFeedEvents()` / `window.dashUtil.feedEvents()`; shown read only in the agenda, day view, Today, search.
- `dashboard.blocks.layout.v3` / `.notes.v1` / `.mheights.v1` /
  `.tabheights.v1` — grid layout, notes {id, title, content}, phone
  heights, per-tab agenda heights
- Device-local (NOT in SYNCED_KEYS, on purpose): `stickers`,
  `notifyDeviceId`, `calSyncToken`, `paletteCache` (built palette CSS, painted by the inline script in index.html before
  anything loads), `railState` ('open'|'collapsed', side rail pin/collapse, set by the toggle in
  extras.js; unset follows the theme default), `weatherCache`, `notesBgSettings` (the Notes page's own photo settings; the photo itself is IndexedDB key `notesBg`, separate from the dashboard's `pageBg`), `cardBg::*` metadata, `customIcons`, `peopleView` (due-only filter)

## Push notifications (PWA web push)
- Client: `notify.js` (Tweaks → Task Notifications) registers `sw.js`,
  subscribes, and writes the subscription to Firestore doc
  `users/<uid>/dashboard/pushSubs` as `{deviceId: {sub, ua, t}}`.
- Timing: GitHub starts scheduled jobs hours late, so on-time runs come from `scripts/outside-timer.gs` (a Google
  Apps Script in Delan's account, starts notify every 15 min and the calendar sync every 30). A late run still sends
  a missed reminder up to 3 hours after its time (`scripts/notify-schedule.mjs`).
- Sender: `.github/workflows/notify.yml` →
  `scripts/send-notifications.mjs` reads `notifySettings`, `plannerTasks`,
  and `pushSubs`, sends a summary at the two configured times (morning: tasks due, people due, focus goal;
  evening: tasks plus unchecked non-negotiables and dailies),
  and records sends in `users/<uid>/dashboard/notifyLog`.
- Repo Actions secrets: `VAPID_PRIVATE_KEY` (set), `FIREBASE_SERVICE_ACCOUNT`
  (service-account JSON from Firebase console). The VAPID public key is
  committed in `notify.js` and `notify.yml` — that's safe by design; the
  private key must never be committed.
- iPhone only receives push as a home-screen app (Safari → Share →
  Add to Home Screen), iOS 16.4+.

## Calendar sync (Google + TimeTree)
- `sync-calendar.yml` asks for a run every 30 min, 7 AM to 11 PM Eastern (no overnight runs, Delan's ask);
  GitHub drops most scheduled runs here, so expect a few a day. Looks 400 days ahead. Writes the feed to
  every Firestore user with a plannerTasks doc (picking only the newest one left the agenda stuck).
- Google: secret iCal links in Actions secret `GCAL_ICS_URLS` (one per line). TimeTree: no official API;
  the unofficial `timetree-exporter` signs in with secrets `TIMETREE_EMAIL`, `TIMETREE_PASSWORD`,
  `TIMETREE_CALENDAR_CODE`. If a source fails, its events from the last good run are kept.
- The repo is public: calendar data goes to Firestore only, never into `data/`.

## Planner snapshot + Morning Brief
- `data/tasks.json` is a PUBLIC snapshot of the planner (title, due date,
  class, type). Titles can name practicum clients, so `publicTitle` only keeps them for regular classes;
  practicum tasks and tasks with no class get a generic title. Never loosen this. `.github/workflows/sync-tasks.yml` runs twice an hour ->
  `scripts/export-tasks.mjs` reads `plannerTasks` + `schoolClasses` from
  Firestore (same `FIREBASE_SERVICE_ACCOUNT` secret as notify) and commits
  the file only when it changed. The dashboard's manual "GitHub" button
  (`github-sync.js`) writes the same file in the same shape; keep
  `buildTasks` in both files identical.
- Those bot commits land on `main`, so always fetch before pushing.
- The Morning Brief is a claude.ai artifact refreshed by a scheduled task
  (about 7:45 AM and 8:45 PM Eastern). It reads the snapshot from
  `raw.githubusercontent.com` (the `dpadz25.github.io` host is blocked from
  cloud sessions) plus Google Calendar, and only swaps the JSON data block
  in the page. `brief/template.html` is the backup copy of that page's
  design, with no personal data in it.

## Tests
- `node tests/run.mjs [filter]` runs everything in `tests/` (Playwright + a fake Firestore, needs `playwright`).
  `.github/workflows/tests.yml` runs them on every pull request and push to main. Add one for each sync bug fixed.

## Workflow notes
- Use the `dashboard-update` skill when merging a new design export.
  Design exports know nothing about the hosted-only files
  (`firebase-sync.js`, `stickers.js`, `library.js`, `daystrip.js`,
  `today.js`, `search.js`, `notify.js`, `sw.js`, `manifest.json`, icons,
  `backup.js`, `scripts/`, `tests/`, `.github/`) — keep them all when merging.
- Follow the general rules in `E:\dev\CLAUDE.md` (plan first, confirm
  before pushing, no em dashes, etc).
