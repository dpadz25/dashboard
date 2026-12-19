/* ═══════════════════════════════════════════════════════════════
   DASHBOARD — modules + state (v3)
   ═══════════════════════════════════════════════════════════════ */
(function () {
'use strict';
const ICONS = window.ICONS;
const ICON_KEYS = window.ICON_KEYS;

// ─── UTILS ────────────────────────────────────────────────────
const $  = id => document.getElementById(id);
const $$ = sel => document.querySelectorAll(sel);
function uid()  { return Math.random().toString(36).slice(2,10); }
function esc(s) { return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function load(k, fb) { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? fb; } catch { return fb; } }
function save(k, v)  { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { console.warn('Storage error', e); } }
function dateKey(d) {
  // Local date, not UTC — toISOString() would flip to tomorrow's date
  // during the evening in US time zones (habits, streaks, pomodoro).
  return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
}
function todayStr()  { return dateKey(new Date()); }
// "14:30" → "2:30p" (empty/blank in → empty out)
function fmtTime(t) {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  if (isNaN(h)) return '';
  const ampm = h >= 12 ? 'p' : 'a';
  const hh = (h % 12) || 12;
  return m ? `${hh}:${String(m).padStart(2,'0')}${ampm}` : `${hh}${ampm}`;
}
// Scroll a card into view and give it a brief highlight pulse — used by
// search results to jump to a widget that isn't independently addressable.
function scrollToCard(cardId) {
  const card = document.querySelector(`[data-card-id="${cardId}"]`);
  if (!card) return;
  card.scrollIntoView({ behavior: 'smooth', block: 'center' });
  card.classList.remove('search-flash'); void card.offsetWidth; // restart animation if re-triggered
  card.classList.add('search-flash');
  setTimeout(() => card.classList.remove('search-flash'), 1600);
}

window.dashUtil = { $, $$, uid, esc, load, save, todayStr, fmtTime, scrollToCard, feedEvents: getFeedEvents };

/* ─── IMAGE STORE (IndexedDB) ──────────────────────────────────
   Big background photos are far too large for localStorage's ~5 MB
   quota — once a couple of high-res images are saved, every further
   save silently fails (that's why "some images don't upload").
   IndexedDB gives us hundreds of MB, so photos save reliably and can
   be much higher resolution. We keep a synchronous in-memory cache so
   the existing render code stays simple: preload everything at boot,
   then read with getCached() and write with set()/del() (async, but
   the cache updates immediately). Small metadata stays in localStorage. */
const dashStore = (function () {
  const DB = 'dashUserImages', STORE = 'img', VER = 1;
  const cache = new Map();
  let dbp = null;
  function openDB() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      let r;
      try { r = indexedDB.open(DB, VER); }
      catch (e) { return rej(e); }
      r.onupgradeneeded = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }
  function rawSet(key, val) {
    return openDB().then(db => new Promise((res, rej) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(val, key);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    }));
  }
  function rawDel(key) {
    return openDB().then(db => new Promise((res, rej) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(key);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    }));
  }
  function rawGetAll() {
    return openDB().then(db => new Promise((res, rej) => {
      const tx = db.transaction(STORE, 'readonly');
      const os = tx.objectStore(STORE);
      const keysReq = os.getAllKeys();
      const valsReq = os.getAll();
      tx.oncomplete = () => {
        const ks = keysReq.result || [], vs = valsReq.result || [];
        const m = new Map();
        ks.forEach((k, i) => m.set(k, vs[i]));
        res(m);
      };
      tx.onerror = () => rej(tx.error);
    }));
  }
  function getCached(key) { return cache.has(key) ? cache.get(key) : null; }
  async function set(key, val) {
    cache.set(key, val);
    // Nudge other same-origin frames (e.g. the phone preview) to reload,
    // since IndexedDB writes don't fire 'storage' events the way localStorage does.
    try { localStorage.setItem('imgRev', String(Date.now())); } catch (e) {}
    try { await rawSet(key, val); } catch (e) { console.warn('image store set failed', e); }
  }
  async function del(key) {
    cache.delete(key);
    try { localStorage.setItem('imgRev', String(Date.now())); } catch (e) {}
    try { await rawDel(key); } catch (e) { /* ignore */ }
  }
  async function clearAll() {
    cache.clear();
    try {
      const db = await openDB();
      await new Promise((res, rej) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).clear();
        tx.oncomplete = () => res();
        tx.onerror = () => rej(tx.error);
      });
    } catch (e) { /* ignore */ }
  }
  async function migrateLegacy() {
    if (localStorage.getItem('imgMigrated_v2')) return;
    const readLS = k => { try { const v = JSON.parse(localStorage.getItem(k)); return (typeof v === 'string' && v.startsWith('data:')) ? v : null; } catch { return null; } };
    // page + rail backgrounds
    for (const k of ['pageBg', 'sideRailBg']) {
      const v = readLS(k);
      if (v) { await set(k, v); localStorage.removeItem(k); }
    }
    // legacy single headerBg → per-card system
    const legacyHeader = readLS('headerBg');
    if (legacyHeader && !cache.has('cardimg:cardBg::header') && !localStorage.getItem('cardBg::header')) {
      await set('cardimg:cardBg::header', legacyHeader);
      save('cardBg::header', { hasImg: true, intensity: 70, posX: 50, posY: 50, zoom: 100 });
      localStorage.removeItem('headerBg');
    }
    // per-card backgrounds: pull embedded .img out into IndexedDB
    Object.keys(localStorage).filter(k => k.startsWith('cardBg::')).forEach(k => {
      let cfg; try { cfg = JSON.parse(localStorage.getItem(k)); } catch { return; }
      if (cfg && cfg.img) {
        const img = cfg.img;
        delete cfg.img;
        cfg.hasImg = true;
        // queue (sync localStorage now; IDB set below)
        save(k, cfg);
        cache.set('cardimg:' + k, img);
        rawSet('cardimg:' + k, img).catch(() => {});
      }
    });
    localStorage.setItem('imgMigrated_v2', '1');
  }
  const ready = (async () => {
    if (!('indexedDB' in window)) return;
    try {
      const m = await rawGetAll();
      m.forEach((v, k) => cache.set(k, v));
    } catch (e) { console.warn('image store load failed', e); }
    try { await migrateLegacy(); } catch (e) { console.warn('image migration failed', e); }
  })();
  // Ask the browser to mark this site's storage as persistent. Without it,
  // Chrome treats IndexedDB + localStorage as "best effort" and can wipe
  // them when the disk runs low, which is how device-local photos vanished.
  // Chrome grants it silently for engaged / bookmarked / installed sites.
  const persisted = (async () => {
    try {
      if (!navigator.storage || !navigator.storage.persist) return false;
      if (await navigator.storage.persisted()) return true;
      return await navigator.storage.persist();
    } catch (e) { return false; }
  })();
  function entries() { return Array.from(cache.entries()); }
  // Like set(), but rejects if IndexedDB didn't take it (for moving data out of localStorage).
  async function setStrict(key, val) { await rawSet(key, val); cache.set(key, val); }
  return { ready, persisted, getCached, set, setStrict, del, clearAll, entries };
})();
window.dashStore = dashStore;

// ─── Custom icons (uploaded data URLs) ──────────────────────
function getCustomIcons() { return load('customIcons', {}); }
function saveCustomIcons(c) { save('customIcons', c); }
function iconRender(key) {
  if (!key) return ICONS.star;
  if (key.startsWith('custom:')) {
    const cid = key.slice(7);
    const custom = getCustomIcons()[cid];
    if (custom) return `<img src="${custom}" alt="" class="custom-icon-img"/>`;
    return ICONS.star;
  }
  return ICONS[key] || ICONS.star;
}
window.dashIcons = { iconRender, getCustomIcons, saveCustomIcons };

// ─── HEADER ───────────────────────────────────────────────────
const QUOTES = [
  "small steps, every day.",
  "do what you can, with what you have.",
  "the days are long, but the years are short.",
  "you are the average of the five things you repeat.",
  "tend to the garden — it is yours.",
  "show up, even when it's quiet.",
  "what you do today, you become tomorrow.",
  "this is your one wild and precious life.",
];

function initHeader() {
  const now  = new Date();
  const h    = now.getHours();
  const tone = h < 5 ? 'Still up' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : h < 21 ? 'Good evening' : 'Hey night owl';
  const name = (load('tweaksState', {}) || {}).name || 'Delan';
  const tEl = $('greetingTone'); if (tEl) tEl.textContent = tone;
  $('greeting').innerHTML = `${esc(name)}<span class="greeting-dot">.</span>`;
  const DAYS   = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  $('dateLine').innerHTML =
    `<span class="date-dot">●</span><span>${DAYS[now.getDay()]} ${MONTHS[now.getMonth()]} ${now.getDate()}</span>`;
  const seed = Math.floor((+now - new Date(now.getFullYear(),0,1)) / 86400000);
  $('quoteLine').textContent = QUOTES[seed % QUOTES.length];

  const wb = $('weekNum');
  if (wb) wb.textContent = 'Week ' + isoWeekNum(now);
}

// ISO-8601 week number (weeks start Monday; week 1 contains the year's first Thursday)
function isoWeekNum(d) {
  const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = (date.getUTCDay() + 6) % 7;      // Mon=0 … Sun=6
  date.setUTCDate(date.getUTCDate() - day + 3); // nearest Thursday
  const firstThu = new Date(Date.UTC(date.getUTCFullYear(), 0, 4));
  const firstDay = (firstThu.getUTCDay() + 6) % 7;
  firstThu.setUTCDate(firstThu.getUTCDate() - firstDay + 3);
  return 1 + Math.round((date - firstThu) / (7 * 86400000));
}

// Header "Week N" button → jump to the agenda's This Week view
function jumpToWeek() {
  const tab = document.querySelector('.agenda-tab');
  if (tab) switchAgendaView('week', tab);
  const agenda = document.querySelector('[data-card-id="agenda"]');
  if (agenda) {
    const y = agenda.getBoundingClientRect().top + window.pageYOffset - 12;
    window.scrollTo({ top: y, behavior: 'smooth' });
  }
}

// ─── WEATHER ──────────────────────────────────────────────────
const WMO = {
  0:'Clear', 1:'Mainly clear', 2:'Partly cloudy', 3:'Overcast',
  45:'Foggy', 48:'Foggy', 51:'Drizzle', 53:'Drizzle', 55:'Drizzle',
  61:'Rain', 63:'Rain', 65:'Heavy rain', 71:'Snow', 73:'Snow', 75:'Snow',
  80:'Showers', 81:'Showers', 82:'Showers', 95:'Storm', 96:'Storm', 99:'Storm'
};

function initWeather() {
  const cached = load('weatherCache', null);
  if (cached && Date.now() - cached.t < 30*60*1000) { $('wText').textContent = cached.text; return; }
  // Location is optional: if the browser blocks it (or takes too long), use the last place we
  // knew, then a home default, so the pill never gets stuck on "unavailable".
  const HOME = { latitude: 39.3632, longitude: -74.5521 };   // Northfield, NJ
  const go = (c) => { save('weatherCoords', { latitude: c.latitude, longitude: c.longitude }); fetchWeather(c.latitude, c.longitude); };
  const fallback = () => fetchWeather((load('weatherCoords', null) || HOME).latitude, (load('weatherCoords', null) || HOME).longitude);
  if (!navigator.geolocation) { fallback(); return; }
  let done = false;
  const t = setTimeout(() => { if (!done) { done = true; fallback(); } }, 6000);
  navigator.geolocation.getCurrentPosition(
    pos => { if (done) return; done = true; clearTimeout(t); go(pos.coords); },
    () => { if (done) return; done = true; clearTimeout(t); fallback(); },
    { timeout: 5000, maximumAge: 6 * 3600 * 1000 }
  );
}
function fetchWeather(lat, lon, tries = 0) {
  fetch(`https://api.open-meteo.com/v1/forecast?latitude=${(+lat).toFixed(4)}&longitude=${(+lon).toFixed(4)}&current_weather=true&temperature_unit=fahrenheit`)
    .then(r => { if (!r.ok) throw new Error('weather ' + r.status); return r.json(); })
    .then(d => {
      const { temperature, weathercode } = d.current_weather;
      const text = `${WMO[weathercode] ?? 'Weather'} \u00b7 ${Math.round(temperature)}\u00b0F`;
      $('wText').textContent = text;
      save('weatherCache', { t: Date.now(), text });
    })
    .catch(() => {
      if (tries < 2) setTimeout(() => fetchWeather(lat, lon, tries + 1), 1500 * (tries + 1));
      else weatherRetryState('Unavailable \u00b7 retry', 'Click to try again');
    });
}

// Failed weather pill becomes a click-to-retry instead of a dead end.
function weatherRetryState(label, tip) {
  const pill = $('weatherPill'), el = $('wText');
  if (!pill || !el) return;
  el.textContent = label;
  pill.style.cursor = 'pointer';
  pill.title = tip;
  pill.onclick = () => {
    pill.onclick = null; pill.style.cursor = ''; pill.title = '';
    el.textContent = 'Loading…';
    initWeather();
  };
}

// ─── SIDE RAIL (Quick Links) ──────────────────────────────────
const DEFAULT_QLINKS = [
  { id:'claude',   label:'Claude',   url:'https://claude.ai', icon:'claude', kbd:'A' },
  { id:'obsidian', label:'Obsidian', url:'obsidian://open', icon:'obsidian', kbd:'O' },
  { id:'notion',   label:'Notion',   url:'https://www.notion.so/394fbd098667463d8714324f21d44eba?pvs=1', icon:'notion', kbd:'N' },
  { id:'gcal',     label:'Calendar', url:'https://calendar.google.com', icon:'gcal', kbd:'C' },
  { id:'gmail',    label:'Gmail',    url:'https://mail.google.com/mail/u/0/#inbox', icon:'gmail', kbd:'M' },
  { id:'spotify',  label:'Spotify',  url:'https://open.spotify.com',    icon:'spotify', kbd:'S' },
];

/* Curated icon choices for quick links — brand chips (colored) + line icons.
   Picking one stores it as link.icon; the rail renders linkChipInner(). */
const LINK_ICON_BRANDS = {
  claude:1, obsidian:1, notion:1, gmail:1, gcal:1, spotify:1, github:1, youtube:1, figma:1
};
const LINK_BRAND_ICON = {
  claude:'claude', obsidian:null, notion:'notion', gmail:'mail', gcal:'cal',
  spotify:'music', github:'code', youtube:'film', figma:'palette'
};
const LINK_ICON_OPTIONS = [
  'claude','obsidian','notion','gmail','gcal','spotify','github','youtube','figma',
  'globe','link','mail','cloud','terminal','code','message','book','graduation',
  'music','film','gamepad','camera','palette','briefcase','coffee','heart',
  'cart','bookmark','folder','cal','clock','flag','star'
];

// Inner content for a rail-link-icon chip given an icon key.
function linkChipInner(key) {
  if (LINK_ICON_BRANDS[key]) {
    const ico = LINK_BRAND_ICON[key];
    return (ico && ICONS[ico]) ? ICONS[ico] : key.slice(0,1).toUpperCase();
  }
  return ICONS[key] || (key || '?').slice(0,1).toUpperCase();
}

// One-time: make sure long-time users get a Claude link in their side rail.
function ensureClaudeLink() {
  if (load('claudeLinkAdded_v1', false)) { return; }
  const links = getQlinks().slice();
  const has = links.some(l => l.id === 'claude' || /claude\.ai/i.test(l.url || ''));
  if (!has) {
    links.unshift({ id:'claude', label:'Claude', url:'https://claude.ai', icon:'claude', kbd:'A' });
    saveQlinks(links);
  }
  save('claudeLinkAdded_v1', true);
}

let qlinkEditMode = false;

function getQlinks() { return load('qlinks', DEFAULT_QLINKS); }
function saveQlinks(v) { save('qlinks', v); }

function openLink(url) {
  if (!url) { return; }
  // http(s) → open in a NEW tab (synthetic anchor click works reliably even
  // inside an iframe and leaves this dashboard tab untouched).
  if (/^https?:\/\//i.test(url)) {
    const a = document.createElement('a');
    a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer';
    document.body.appendChild(a); a.click(); a.remove();
    return;
  }
  // Custom schemes (obsidian://, etc.) — hand off via the current frame.
  try { window.location.href = url; } catch (_) {}
}

/* ── Quick link reorder: drag a link (mouse or pen) or press Alt+Up / Alt+Down on a focused link.
   Rows hop to the slot under the pointer while dragging; the order is saved on release. A short move
   below the threshold stays a normal click, and the click that ends a drag is swallowed. ── */
let qlinkJustDragged = false;
function reorderQlinks(ids) {
  const cur = getQlinks(), byId = new Map(cur.map(l => [l.id, l]));
  const next = ids.map(id => byId.get(id)).filter(Boolean);
  cur.forEach(l => { if (!ids.includes(l.id)) next.push(l); });
  saveQlinks(next);
  renderQlinks();
}
function qlinkPointerDown(e, a) {
  if (e.button !== 0 || e.pointerType === 'touch') return;
  if (e.target.closest('.rail-link-edit, .rail-link-del')) return;
  const card = a.parentNode, sy = e.clientY;
  let dragging = false;
  const move = ev => {
    if (!dragging) {
      if (Math.abs(ev.clientY - sy) < 6) return;
      dragging = true;
      a.classList.add('qdragging');
      document.body.classList.add('qdrag-active');
    }
    for (const r of card.querySelectorAll('a.rail-link')) {
      if (r === a) continue;
      const b = r.getBoundingClientRect(), mid = b.top + b.height / 2;
      const before = a.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_PRECEDING;
      if (ev.clientY > b.top && ev.clientY < b.bottom) {
        if (before && ev.clientY < mid) card.insertBefore(a, r);
        else if (!before && ev.clientY > mid) card.insertBefore(a, r.nextSibling);
      }
    }
  };
  const up = () => {
    document.removeEventListener('pointermove', move);
    document.removeEventListener('pointerup', up);
    document.removeEventListener('pointercancel', up);
    document.body.classList.remove('qdrag-active');
    a.classList.remove('qdragging');
    if (!dragging) return;
    qlinkJustDragged = true;
    setTimeout(() => { qlinkJustDragged = false; }, 0);
    reorderQlinks(Array.from(card.querySelectorAll('a.rail-link')).map(r => r.dataset.id));
  };
  document.addEventListener('pointermove', move);
  document.addEventListener('pointerup', up);
  document.addEventListener('pointercancel', up);
}
function qlinkKey(e, id) {
  if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
  e.preventDefault();
  const ids = getQlinks().map(l => l.id), i = ids.indexOf(id), j = i + (e.key === 'ArrowUp' ? -1 : 1);
  if (i < 0 || j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  reorderQlinks(ids);
  const moved = document.querySelector('#sideRail a.rail-link[data-id="' + id + '"]');
  if (moved) moved.focus();
}

function renderQlinks() {
  const wrap = $('sideRailInner');
  if (!wrap) return;
  const links = getQlinks();
  const rail = $('sideRail');
  rail.classList.toggle('editing', qlinkEditMode);
  const userName = (load('tweaksState', {}) || {}).name || 'D';
  const brandMark = (userName.trim()[0] || 'D').toUpperCase();

  wrap.innerHTML = `
    <div class="side-rail-brand">
      <div class="side-rail-brand-mark">${esc(brandMark)}</div>
      <div class="side-rail-brand-text">Dashboard</div>
    </div>`;

  // Quick links live in their own frosted card (see "SIDE RAIL CONTRAST" in polish.css).
  const card = document.createElement('div');
  card.className = 'rail-card rail-card-links';
  card.setAttribute('role', 'group');
  card.setAttribute('aria-label', 'Quick links');
  card.innerHTML = '<div class="x-glabel">Quick links</div>';

  links.forEach(l => {
    const useCustom = l.customIcon && l.customIcon.startsWith('custom:');
    const iconHTML = useCustom
      ? iconRender(l.customIcon)
      : (l.icon ? linkChipInner(l.icon) : (l.label || '?').slice(0,1).toUpperCase());
    const a = document.createElement('a');
    a.className = 'rail-link';
    a.href = l.url;
    a.title = l.label || '';
    a.dataset.id = l.id;
    a.draggable = false;
    a.addEventListener('pointerdown', ev => qlinkPointerDown(ev, a));
    a.addEventListener('keydown', ev => qlinkKey(ev, l.id));
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.onclick = e => {
      if (qlinkJustDragged) { e.preventDefault(); return; }
      const url = l.url || '';
      // http(s): let the native target="_blank" open a new tab and keep the
      // dashboard here. Only custom schemes (obsidian://, …) need JS.
      if (/^https?:\/\//i.test(url)) { return; }
      e.preventDefault();
      openLink(url);
    };
    a.innerHTML = `
      <span class="rail-link-icon ${l.icon || ''}${useCustom?' has-custom':''}">${iconHTML}</span>
      <span class="rail-link-text">
        <span>${esc(l.label)}</span>
        ${l.kbd ? `<span class="rail-kbd">⌥${esc(l.kbd)}</span>` : ''}
      </span>
      <button class="rail-link-edit" onclick="event.preventDefault();event.stopPropagation();window.dash.editQlinkIcon('${l.id}')" title="Custom icon">${ICONS.image}</button>
      <button class="rail-link-del" onclick="event.preventDefault();event.stopPropagation();window.dash.deleteQlink('${l.id}')" title="Delete">×</button>`;
    card.appendChild(a);
  });

  const addBtn = document.createElement('button');
  addBtn.className = 'rail-add';
  addBtn.innerHTML = `<span class="rail-add-icon">${ICONS.plus}</span><span class="rail-link-text">Add link</span>`;
  addBtn.onclick = openQlinkModal;
  card.appendChild(addBtn);

  const editToggle = document.createElement('button');
  editToggle.className = 'rail-edit-toggle';
  editToggle.innerHTML = `<span class="rail-edit-toggle-icon">${qlinkEditMode ? ICONS.check : ICONS.edit}</span><span class="rail-link-text">${qlinkEditMode ? 'Done' : 'Edit links'}</span>`;
  editToggle.onclick = () => { qlinkEditMode = !qlinkEditMode; renderQlinks(); };
  card.appendChild(editToggle);
  wrap.appendChild(card);
}

function deleteQlink(id) {
  saveQlinks(getQlinks().filter(l => l.id !== id));
  renderQlinks();
}

/* ── LINK ICON PICKER ─────────────────────────────────────────
   A visual popup of choosable icons (brand chips + line icons), plus an
   Upload option. Used both when adding a new link (inline grid in the Add
   modal) and when editing an existing link's icon (standalone modal). */
let iconPickerTarget = null;   // { mode:'link', id } when editing an existing link
let pendingNewIcon = '';       // selected icon key for the link being added
let pendingNewCustom = null;   // 'custom:<id>' if an uploaded icon was chosen

function iconGridHTML(selectedKey, customPreview) {
  let html = '';
  if (customPreview) {
    html += `<button type="button" class="icon-pick-opt selected" title="Your uploaded icon">
      <span class="rail-link-icon has-custom"><img src="${customPreview}" class="custom-icon-img" alt=""/></span>
    </button>`;
  }
  html += LINK_ICON_OPTIONS.map(key => {
    const brand = LINK_ICON_BRANDS[key] ? key : '';
    const sel = (!customPreview && key === selectedKey) ? ' selected' : '';
    return `<button type="button" class="icon-pick-opt${sel}" data-icon="${key}" title="${key}" onclick="window.dash.pickLinkIcon('${key}')">
      <span class="rail-link-icon ${brand}">${linkChipInner(key)}</span>
    </button>`;
  }).join('');
  html += `<button type="button" class="icon-pick-opt upload" title="Upload your own" onclick="window.dash.uploadLinkIcon()">
    <span class="rail-link-icon upload-chip">${ICONS.upload}</span>
  </button>`;
  return html;
}

function renderQlmIconGrid() {
  const g = $('qlmIconGrid'); if (!g) return;
  const preview = pendingNewCustom ? getCustomIcons()[pendingNewCustom.slice(7)] : null;
  g.innerHTML = iconGridHTML(pendingNewIcon, preview);
}

function editQlinkIcon(id) { openIconPicker({ mode:'link', id }); }

function openIconPicker(target) {
  const grid = $('iconPickerGrid'), modal = $('iconPickerModal');
  if (!grid || !modal) return;   // older archived layouts don't have this modal
  iconPickerTarget = target;
  let cur = '';
  if (target && target.mode === 'link') {
    const l = getQlinks().find(x => x.id === target.id);
    cur = (l && !l.customIcon) ? (l.icon || '') : '';
  }
  grid.innerHTML = iconGridHTML(cur, null);
  modal.classList.add('open');
}
function closeIconPicker() { const m = $('iconPickerModal'); if (m) m.classList.remove('open'); iconPickerTarget = null; }

function pickLinkIcon(key) {
  if (iconPickerTarget && iconPickerTarget.mode === 'link') {
    const links = getQlinks();
    const l = links.find(x => x.id === iconPickerTarget.id);
    if (l) { l.icon = key; l.customIcon = null; saveQlinks(links); renderQlinks(); }
    closeIconPicker();
  } else {
    pendingNewIcon = key;
    pendingNewCustom = null;
    renderQlmIconGrid();
  }
}

function uploadLinkIcon() {
  const input = document.createElement('input');
  input.type = 'file'; input.accept = 'image/*';
  input.onchange = e => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    compressImage(file, 128, dataUrl => {
      const customs = getCustomIcons();
      const cid = uid();
      customs[cid] = dataUrl;
      saveCustomIcons(customs);
      const ckey = 'custom:' + cid;
      if (iconPickerTarget && iconPickerTarget.mode === 'link') {
        const links = getQlinks();
        const l = links.find(x => x.id === iconPickerTarget.id);
        if (l) { l.customIcon = ckey; saveQlinks(links); renderQlinks(); }
        closeIconPicker();
      } else {
        pendingNewCustom = ckey;
        pendingNewIcon = '';
        renderQlmIconGrid();
      }
    });
  };
  input.click();
}

function openQlinkModal() {
  ['qlmLabel','qlmUrl','qlmKbd'].forEach(id => $(id).value = '');
  pendingNewIcon = '';
  pendingNewCustom = null;
  renderQlmIconGrid();
  $('qlinkModal').classList.add('open');
  setTimeout(()=>$('qlmLabel').focus(), 100);
}
function closeQlinkModal() { $('qlinkModal').classList.remove('open'); }

function submitQlink() {
  const label = $('qlmLabel').value.trim();
  const url = $('qlmUrl').value.trim();
  if (!label || !url) return;
  const links = getQlinks();
  links.push({
    id: uid(), label, url,
    icon: pendingNewCustom ? '' : (pendingNewIcon || ''),
    customIcon: pendingNewCustom || null,
    kbd: $('qlmKbd').value.trim().toUpperCase().slice(0,1) || ''
  });
  saveQlinks(links);
  closeQlinkModal();
  renderQlinks();
}

function toggleMobileLinks() {
  $('sideRail').classList.toggle('mobile-open');
}

function pickSideRailBg(done) {
  const input = document.createElement('input');
  input.type = 'file'; input.accept = 'image/*,.heic,.heif,.avif';
  input.onchange = e => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    // Side rail spans full viewport height — needs a high-res source so
    // it stays sharp when scaled to cover the column and zoomed in.
    compressImage(file, IMG_CAPS.sideRailBg, dataUrl => {
      window.dashStore.set('sideRailBg', dataUrl);
      applySideRailBg();
      if (typeof done === 'function') done();
    });
  };
  input.click();
}
function clearSideRailBg() { window.dashStore.del('sideRailBg'); applySideRailBg(); }
function applySideRailBg() {
  const rail = $('sideRail'); if (!rail) return;
  const data = window.dashStore.getCached('sideRailBg');
  const url = window.dashImg.cssUrl('sideRailBg', data);
  if (url) { rail.style.setProperty('--rail-bg', `url("${url}")`); rail.setAttribute('data-has-bg','1'); }
  else { rail.style.removeProperty('--rail-bg'); rail.removeAttribute('data-has-bg'); }
}

document.addEventListener('click', e => {
  // Close mobile rail when clicking outside
  if (window.innerWidth <= 720 && !e.target.closest('.side-rail') && !e.target.closest('.qlinks-fab')) {
    $('sideRail').classList.remove('mobile-open');
  }
  // Close card bg popovers when clicking outside
  if (!e.target.closest('.card-bg-popover') && !e.target.closest('.card-bg-btn')) {
    $$('.card-bg-popover.open').forEach(p => p.classList.remove('open'));
  }
});

// Keyboard shortcuts (Alt+Letter)
document.addEventListener('keydown', e => {
  if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.length === 1) {
    const k = e.key.toUpperCase();
    const link = getQlinks().find(l => l.kbd === k);
    if (link) { e.preventDefault(); openLink(link.url); }
  }
});

// ─── HABITS ───────────────────────────────────────────────────
const DEFAULT_HABITS = [
  { id:'gym',      label:'Gym',      icon:'dumbbell'  },
  { id:'cook',     label:'Cook',     icon:'utensils'  },
  { id:'jo',       label:'Jo Time',  icon:'heart'     },
  { id:'sleep',    label:'Sleep 8h', icon:'moon'      },
  { id:'read',     label:'Read',     icon:'book'      },
  { id:'learn',    label:'Learn',    icon:'lightbulb' },
  { id:'meditate', label:'Meditate', icon:'leaf'      },
];

const CIRCUM = 2 * Math.PI * 17;

function getHabits()         { return load('habitsConfig', DEFAULT_HABITS); }
function saveHabitsConfig(h) { save('habitsConfig', h); }
function getHabitHistory()   { return load('habitHistory', {}); }
function saveHabitHistory(h) { save('habitHistory', h); }
function getTodayHabitState(){ return getHabitHistory()[todayStr()] || {}; }
function setHabitToday(id, done) {
  const hist = getHabitHistory();
  const k = todayStr();
  if (!hist[k]) hist[k] = {};
  hist[k][id] = done;
  saveHabitHistory(hist);
}

// "Never miss twice": a single missed day is forgiven, two in a row end the
// run. Today not being done yet is not a miss, so an unchecked morning never
// kills the streak. Only days actually done are counted.
function streakFrom(hist, id) {
  const d = new Date(); d.setHours(0,0,0,0);
  const doneOn = k => !!(hist[k] && hist[k][id]);
  if (!doneOn(dateKey(d))) d.setDate(d.getDate() - 1);
  let streak = 0, misses = 0;
  for (let i = 0; i < 365; i++) {
    if (doneOn(dateKey(d))) { streak++; misses = 0; }
    else if (++misses >= 2) break;
    d.setDate(d.getDate() - 1);
  }
  return streak;
}
function habitStreak(habitId) { return streakFrom(getHabitHistory(), habitId); }
function dailyStreak(id)      { return streakFrom(getDailyHistory(), id); }

// Last 7 days as small dots: full, bare-minimum (hollow-ish) or empty.
function weekDotsHtml(hist, id) {
  const d = new Date(); d.setHours(0,0,0,0); d.setDate(d.getDate() - 6);
  let out = '';
  for (let i = 0; i < 7; i++) {
    const v = hist[dateKey(d)] && hist[dateKey(d)][id];
    out += `<i class="${v === 'min' ? 'min' : v ? 'on' : ''}"></i>`;
    d.setDate(d.getDate() + 1);
  }
  return `<span class="hdots" aria-hidden="true">${out}</span>`;
}

// Paper palette for habits that have no color of their own (display only, never saved).
const HABIT_DEFAULTS = ['#b8553a', '#c98a2e', '#b8456f', '#4a55a2', '#3f7a58', '#2e7f78', '#a68a3a'];
function habitColorFor(h) {
  if (h.color) return h.color;
  const i = getHabits().findIndex(x => x.id === h.id);
  return HABIT_DEFAULTS[(i < 0 ? 0 : i) % HABIT_DEFAULTS.length];
}

function renderHabits() {
  if (editingTileKind === 'habit') return;  // inline rename open, see inlineRename()
  const habits = getHabits();
  const hist   = getHabitHistory();
  const state  = hist[todayStr()] || {};
  const grid   = $('habitsGrid');
  grid.innerHTML = '';
  habits.forEach(h => {
    const isMin = state[h.id] === 'min';
    const done = !!state[h.id];
    const streak = streakFrom(hist, h.id);
    const el   = document.createElement('div');
    el.className = `habit-item${done ? ' done' : ''}${isMin ? ' minimal' : ''} has-color`;
    el.style.setProperty('--hc', habitColorFor(h));
    el.innerHTML = `
      <div class="hcheck"></div>
      <div class="habit-icon">${iconRender(h.icon)}</div>
      <div class="habit-label" onclick="window.dash.startTileRename('habit','${h.id}',event)" title="Click to rename">${esc(h.label)}</div>
      ${streak >= 2 ? `<div class="habit-streak" title="${streak} days (one missed day is forgiven)">${streak}d</div>` : ''}
      ${weekDotsHtml(hist, h.id)}
      ${isMin ? `<span class="hmin-badge" title="Bare minimum counted">min</span>` : ''}
      ${h.min && !done ? `<button class="hmin" title="Bare minimum: ${esc(h.min)}" onclick="event.stopPropagation();window.dash.setHabitMin('${h.id}')">min</button>` : ''}`;
    el.onclick = () => { setHabitToday(h.id, !state[h.id]); renderHabits(); renderHabitHeat(); };
    grid.appendChild(el);
  });
  const doneCount = habits.filter(h => !!state[h.id]).length;
  const total = habits.length;
  const pct = total ? Math.round(doneCount / total * 100) : 0;
  if ($('habitRing')) $('habitRing').style.strokeDashoffset = total ? CIRCUM - (doneCount / total) * CIRCUM : CIRCUM;
  if ($('habitPct')) $('habitPct').textContent = pct + '%';
  if ($('habitSummary')) $('habitSummary').textContent = `${doneCount} of ${total} done`;
}

let habitEditOpen = false;
function toggleHabitEdit() {
  habitEditOpen = !habitEditOpen;
  $('habitEditPanel').classList.toggle('open', habitEditOpen);
  $('editHabitBtn').classList.toggle('active', habitEditOpen);
  if (habitEditOpen) renderHabitEditRows();
}

function renderHabitEditRows() {
  const habits = getHabits();
  const rows   = $('habitEditRows');
  rows.innerHTML = '';
  habits.forEach(h => {
    const row = document.createElement('div');
    row.className = 'habit-edit-row';
    row.innerHTML = `
      <div class="habit-edit-icon-wrap" id="wrap-${h.id}">
        <div class="habit-edit-icon-btn" onclick="window.dash.toggleIconPicker('${h.id}')">${iconRender(h.icon)}</div>
        <div class="icon-picker-grid" id="grid-${h.id}">
          ${ICON_KEYS.map(k=>`<div class="icon-option${k===h.icon?' selected':''}" onclick="window.dash.selectIcon('${h.id}','${k}')" title="${k}">${ICONS[k]}</div>`).join('')}
          <div class="icon-option upload-icon-option" onclick="window.dash.uploadHabitIcon('${h.id}')" title="Upload custom">${ICONS.upload}</div>
        </div>
      </div>
      <input class="t-input" style="flex:1" value="${esc(h.label)}" onchange="window.dash.updateHabitLabel('${h.id}',this.value)"/>
      <input class="habit-color-input" type="color" value="${h.color || '#7caa6a'}" title="Habit color" onchange="window.dash.setHabitColor('${h.id}',this.value)"/>
      <button class="del-btn" style="opacity:1;padding:4px 8px" onclick="window.dash.deleteHabit('${h.id}')">${ICONS.trash}</button>
      <input class="t-input habit-min-input" placeholder="Bare minimum version (optional), e.g. 1 minute" value="${esc(h.min || '')}" onchange="window.dash.setHabitMinText('${h.id}',this.value)"/>`;
    rows.appendChild(row);
  });
}

function uploadHabitIcon(habitId) {
  const input = document.createElement('input');
  input.type = 'file'; input.accept = 'image/*';
  input.onchange = e => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    compressImage(file, 128, dataUrl => {
      const customs = getCustomIcons();
      const cid = uid();
      customs[cid] = dataUrl;
      saveCustomIcons(customs);
      const habits = getHabits();
      const h = habits.find(x => x.id === habitId);
      if (h) { h.icon = 'custom:' + cid; saveHabitsConfig(habits); }
      $(`grid-${habitId}`).classList.remove('open');
      renderHabits(); renderHabitEditRows(); renderHabitHeat();
    });
  };
  input.click();
}

function toggleIconPicker(id) {
  $$('.icon-picker-grid').forEach(g => { if (g.id !== `grid-${id}`) g.classList.remove('open'); });
  $(`grid-${id}`).classList.toggle('open');
}
function selectIcon(habitId, iconKey) {
  const habits = getHabits();
  const h = habits.find(h => h.id === habitId);
  if (h) { h.icon = iconKey; saveHabitsConfig(habits); renderHabits(); renderHabitEditRows(); renderHabitHeat(); }
  $(`grid-${habitId}`).classList.remove('open');
}
function updateHabitLabel(id, label) {
  const habits = getHabits();
  const h = habits.find(h => h.id === id);
  if (h) { h.label = label.trim() || h.label; saveHabitsConfig(habits); renderHabits(); renderHabitHeat(); }
}
function deleteHabit(id) {
  saveHabitsConfig(getHabits().filter(h => h.id !== id));
  renderHabits(); renderHabitEditRows(); renderHabitHeat();
}
function setHabitMin(id) { setHabitToday(id, 'min'); renderHabits(); renderHabitHeat(); }
function setHabitMinText(id, text) {
  const habits = getHabits();
  const h = habits.find(x => x.id === id);
  if (!h) return;
  h.min = text.trim();
  saveHabitsConfig(habits);
  renderHabits();
}
function setHabitColor(id, color) {
  const habits = getHabits();
  const h = habits.find(x => x.id === id);
  if (!h) return;
  h.color = color;
  saveHabitsConfig(habits);
  renderHabits(); renderHabitHeat();
}

function addHabit() {
  const inp = $('newHabitLabel');
  const label = inp.value.trim();
  if (!label) return;
  const habits = getHabits();
  habits.push({ id: uid(), label, icon: 'star' });
  saveHabitsConfig(habits);
  inp.value = '';
  renderHabits(); renderHabitEditRows(); renderHabitHeat();
}

// ─── DAILIES ──────────────────────────────────────────────────
const DAILY_GROUPS = [
  { key:'morning',   label:'Morning',   icon:'sun'    },
  { key:'afternoon', label:'Afternoon', icon:'coffee' },
  { key:'evening',   label:'Evening',   icon:'moon'   },
];

const DEFAULT_DAILIES = [
  { id:'dm1', label:'Make bed',   icon:'sun',    group:'morning'   },
  { id:'dm2', label:'Stretch',    icon:'leaf',   group:'morning'   },
  { id:'da1', label:'Eat lunch',  icon:'utensils', group:'afternoon' },
  { id:'da2', label:'Walk',       icon:'heart',  group:'afternoon' },
  { id:'de1', label:'Journal',    icon:'book',   group:'evening'   },
  { id:'de2', label:'Wind down',  icon:'moon',   group:'evening'   },
];

function getDailies()         { return load('dailiesConfig', DEFAULT_DAILIES); }
function saveDailiesConfig(d) { save('dailiesConfig', d); }
function getDailyHistory()    { return load('dailiesHistory', {}); }
function saveDailyHistory(h)  { save('dailiesHistory', h); }
function getTodayDailyState() { return getDailyHistory()[todayStr()] || {}; }
function setDailyToday(id, done) {
  const hist = getDailyHistory();
  const k = todayStr();
  if (!hist[k]) hist[k] = {};
  hist[k][id] = done;
  saveDailyHistory(hist);
}

// Which routine block the clock is in right now (before noon / before 5pm / later).
function dailyBlockNow() {
  const h = new Date().getHours();
  return h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening';
}
function setDailyMin(id) { setDailyToday(id, 'min'); renderDailies(); }
function setDailyMinText(id, text) {
  const items = getDailies();
  const it = items.find(i => i.id === id);
  if (!it) return;
  it.min = text.trim();
  saveDailiesConfig(items);
  renderDailies();
}

function renderDailies() {
  if (editingTileKind === 'daily') return;  // inline rename open, see inlineRename()
  const items = getDailies();
  const hist  = getDailyHistory();
  const state = hist[todayStr()] || {};
  const nowKey = dailyBlockNow();
  DAILY_GROUPS.forEach(g => {
    const wrap = document.querySelector(`.daily-group[data-group="${g.key}"]`);
    if (wrap) wrap.classList.toggle('now', g.key === nowKey);
    const list = $(`daily-${g.key}-list`);
    if (!list) return;
    const groupItems = items.filter(i => i.group === g.key);
    list.innerHTML = '';
    groupItems.forEach(it => {
      const done = !!state[it.id];
      const el = document.createElement('div');
      el.className = `habit-item${done ? ' done' : ''}`;
      const isMin = state[it.id] === 'min';
      const streak = streakFrom(hist, it.id);
      if (isMin) el.classList.add('minimal');
      el.innerHTML = `
        <div class="hcheck"></div>
        <div class="habit-icon">${iconRender(it.icon)}</div>
        <div class="habit-label" onclick="window.dash.startTileRename('daily','${it.id}',event)" title="Click to rename">${esc(it.label)}</div>
        <span class="daily-meta">
          ${isMin ? `<span class="hmin-badge" title="Bare minimum counted">min</span>` : ''}
          ${it.min && !done ? `<button class="hmin" title="Bare minimum: ${esc(it.min)}" onclick="event.stopPropagation();window.dash.setDailyMin('${it.id}')">min</button>` : ''}
          ${streak >= 2 ? `<span class="dm-streak" title="${streak} days (one missed day is forgiven)">${streak}d</span>` : ''}
          ${weekDotsHtml(hist, it.id)}
        </span>`;
      el.onclick = () => { setDailyToday(it.id, !state[it.id]); renderDailies(); };
      list.appendChild(el);
    });
    const doneCount = groupItems.filter(i => !!state[i.id]).length;
    const pctEl = $(`daily-${g.key}-pct`);
    if (pctEl) pctEl.textContent = groupItems.length ? `${doneCount}/${groupItems.length}` : '';
  });
  const total = items.length;
  const doneTotal = items.filter(i => !!state[i.id]).length;
  if ($('dailyRing')) $('dailyRing').style.strokeDashoffset = total ? CIRCUM - (doneTotal / total) * CIRCUM : CIRCUM;
  if ($('dailyPct')) $('dailyPct').textContent = (total ? Math.round(doneTotal / total * 100) : 0) + '%';
  if ($('dailySummary')) {
    const nowLabel = (DAILY_GROUPS.find(g => g.key === nowKey) || {}).label || '';
    $('dailySummary').textContent = `${doneTotal} of ${total} done` + (doneTotal < total && nowLabel ? ` \u00B7 ${nowLabel.toLowerCase()} now` : '');
  }
}

let dailyEditOpen = false;
function toggleDailyEdit() {
  dailyEditOpen = !dailyEditOpen;
  $('dailyEditPanel').classList.toggle('open', dailyEditOpen);
  $('editDailyBtn').classList.toggle('active', dailyEditOpen);
  if (dailyEditOpen) renderDailyEditRows();
}

function renderDailyEditRows() {
  const items = getDailies();
  DAILY_GROUPS.forEach(g => {
    const rows = $(`dailyEditRows-${g.key}`);
    if (!rows) return;
    rows.innerHTML = '';
    items.filter(i => i.group === g.key).forEach(it => {
      const row = document.createElement('div');
      row.className = 'habit-edit-row';
      row.innerHTML = `
        <div class="habit-edit-icon-wrap" id="wrap-${it.id}">
          <div class="habit-edit-icon-btn" onclick="window.dash.toggleIconPicker('${it.id}')">${iconRender(it.icon)}</div>
          <div class="icon-picker-grid" id="grid-${it.id}">
            ${ICON_KEYS.map(k=>`<div class="icon-option${k===it.icon?' selected':''}" onclick="window.dash.selectDailyIcon('${it.id}','${k}')" title="${k}">${ICONS[k]}</div>`).join('')}
          </div>
        </div>
        <input class="t-input" style="flex:1" value="${esc(it.label)}" onchange="window.dash.updateDailyLabel('${it.id}',this.value)"/>
        <button class="del-btn" style="opacity:1;padding:4px 8px" onclick="window.dash.deleteDailyItem('${it.id}')">${ICONS.trash}</button>
        <input class="t-input habit-min-input" placeholder="Bare minimum version (optional)" value="${esc(it.min || '')}" onchange="window.dash.setDailyMinText('${it.id}',this.value)"/>`;
      rows.appendChild(row);
    });
  });
}

function selectDailyIcon(id, iconKey) {
  const items = getDailies();
  const it = items.find(i => i.id === id);
  if (it) { it.icon = iconKey; saveDailiesConfig(items); renderDailies(); renderDailyEditRows(); }
  const grid = $(`grid-${id}`);
  if (grid) grid.classList.remove('open');
}
function updateDailyLabel(id, label) {
  const items = getDailies();
  const it = items.find(i => i.id === id);
  if (it) { it.label = label.trim() || it.label; saveDailiesConfig(items); renderDailies(); }
}
function deleteDailyItem(id) {
  saveDailiesConfig(getDailies().filter(i => i.id !== id));
  renderDailies(); renderDailyEditRows();
}
function addDailyItem(group) {
  const inp = $(`newDailyLabel-${group}`);
  const label = inp.value.trim();
  if (!label) return;
  const items = getDailies();
  items.push({ id: uid(), label, icon: 'star', group });
  saveDailiesConfig(items);
  inp.value = '';
  renderDailies(); renderDailyEditRows();
}

document.addEventListener('click', e => {
  if (!e.target.closest('.habit-edit-icon-wrap'))
    $$('.icon-picker-grid').forEach(g => g.classList.remove('open'));
});

// ─── SCHOOL CLASSES ───────────────────────────────────────────
const DEFAULT_CLASSES = [];

function getClasses() { return load('schoolClasses', DEFAULT_CLASSES); }
function saveClasses(c) { save('schoolClasses', c); }
function getClass(id) { return getClasses().find(c => c.id === id); }

function openClassesModal() {
  $('classesModal').classList.add('open');
  renderClassesEdit();
}
function closeClassesModal() { $('classesModal').classList.remove('open'); }

function renderClassesEdit() {
  const el = $('classesEditList');
  const classes = getClasses();
  if (!classes.length) {
    el.innerHTML = `<div class="empty" style="padding:0.5rem 0">No classes yet. Add one below.</div>`;
    return;
  }
  el.innerHTML = classes.map(c => {
    const slots = c.slots || [];
    const slotRows = slots.map((s, i) => `
      <div class="sched-slot-row">
        <select class="t-select sched-slot-day" onchange="window.dash.updateScheduleBlock('${c.id}',${i},'day',this.value)">
          ${['mon','tue','wed','thu','fri'].map(d => `<option value="${d}"${s.day===d?' selected':''}>${d.toUpperCase()}</option>`).join('')}
        </select>
        <input class="t-input" type="time" value="${s.start || ''}" onchange="window.dash.updateScheduleBlock('${c.id}',${i},'start',this.value)"/>
        <span class="sched-slot-dash">–</span>
        <input class="t-input" type="time" value="${s.end || ''}" onchange="window.dash.updateScheduleBlock('${c.id}',${i},'end',this.value)"/>
        <input class="t-input" placeholder="Room" value="${esc(s.room || '')}" onchange="window.dash.updateScheduleBlock('${c.id}',${i},'room',this.value)"/>
        <button class="del-btn" style="opacity:1" onclick="window.dash.delScheduleBlock('${c.id}',${i})">${ICONS.trash}</button>
      </div>
    `).join('');
    return `
      <div class="class-edit-card">
        <div class="class-edit-row">
          <input type="color" class="class-edit-swatch" value="${c.color}" onchange="window.dash.updateClass('${c.id}','color',this.value)"/>
          <input class="t-input" style="flex:1" value="${esc(c.name)}" onchange="window.dash.updateClass('${c.id}','name',this.value)"/>
          <button class="del-btn" style="opacity:1;padding:4px 8px" title="Remove class" onclick="window.dash.removeClassTab('${c.id}')">${ICONS.trash}</button>
        </div>
        <div class="sched-slots">
          ${slots.length ? slotRows : `<div class="sched-slots-empty">No meeting times set.</div>`}
          <button class="sched-slot-add" onclick="window.dash.addScheduleBlock('${c.id}')">+ Add time slot</button>
        </div>
      </div>
    `;
  }).join('');
}

function addClass() {
  const name = $('classNewName').value.trim();
  const color = $('classNewColor').value;
  if (!name) return;
  const classes = getClasses();
  classes.push({ id: uid(), name, color });
  saveClasses(classes);
  $('classNewName').value = '';
  renderClassesEdit();
  renderPlannerTabs();
  renderPlanner();
  renderTaskClassSelect();
}

function updateClass(id, field, value) {
  const classes = getClasses();
  const c = classes.find(x => x.id === id);
  if (c) { c[field] = value; saveClasses(classes); renderPlannerTabs(); renderPlanner(); renderTaskClassSelect(); }
}

// Small in-page choice dialog (replaces chained confirm() popups, whose
// OK/Cancel can't express three outcomes). Resolves to the chosen button's
// value, or null if dismissed (Cancel, backdrop tap, Escape).
function askChoice({ title, message, choices }) {
  return new Promise(resolve => {
    const ov = document.createElement('div');
    ov.className = 'modal-overlay open choice-overlay';
    ov.innerHTML = `
      <div class="modal choice-modal" role="dialog" aria-modal="true" aria-labelledby="choiceTitle">
        <div class="modal-title" id="choiceTitle"></div>
        <p class="choice-msg"></p>
        <div class="choice-btns"></div>
      </div>`;
    ov.querySelector('.modal-title').textContent = title;
    const msg = ov.querySelector('.choice-msg');
    if (message) msg.textContent = message; else msg.remove();
    const done = v => { document.removeEventListener('keydown', onKey, true); ov.remove(); resolve(v); };
    const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } };
    const btns = ov.querySelector('.choice-btns');
    [...choices, { label: 'Cancel', value: null, kind: 'cancel' }].forEach(c => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'choice-btn' + (c.kind ? ' choice-' + c.kind : '');
      b.textContent = c.label;
      b.onclick = () => done(c.value);
      btns.appendChild(b);
    });
    ov.onclick = e => { if (e.target === ov) done(null); };
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(ov);
    btns.querySelector('.choice-cancel').focus();
  });
}

// What happens to the tasks of removed classes: one dialog, three clear exits.
async function askRemoveClasses(title, taskCount, what) {
  const s = taskCount === 1 ? '' : 's';
  if (!taskCount) {
    return askChoice({ title, message: `No tasks are tagged with ${what}, so nothing else changes.`,
      choices: [{ label: 'Remove', value: 'keep', kind: 'danger' }] });
  }
  return askChoice({
    title,
    message: `${taskCount} task${s} ${taskCount === 1 ? 'is' : 'are'} tagged with ${what}. Keep ${taskCount === 1 ? 'it' : 'them'} (untagged) or delete ${taskCount === 1 ? 'it' : 'them'}?`,
    choices: [
      { label: `Keep task${s}`, value: 'keep', kind: 'primary' },
      { label: `Delete ${taskCount} task${s}`, value: 'delete', kind: 'danger' },
    ],
  });
}

async function removeClassTab(id) {
  const c = getClass(id);
  if (!c) return;
  const taskCount = getTasks().filter(t => t.classId === id).length;
  const choice = await askRemoveClasses(`Remove "${c.name}"?`, taskCount, 'this class');
  if (!choice || !getClass(id)) return; // cancelled, or already gone
  // If we're removing the class that's currently filtered, fall back to All.
  if (activeTab === 'class:' + id) activeTab = 'all';
  deleteClass(id, choice === 'delete');
}

async function clearAllClasses() {
  const classes = getClasses();
  if (!classes.length) return;
  const ids = new Set(classes.map(c => c.id));
  const n = getTasks().filter(t => ids.has(t.classId)).length;
  const choice = await askRemoveClasses(`End of term: remove all ${classes.length} class${classes.length === 1 ? '' : 'es'}?`, n, classes.length === 1 ? 'this class' : 'these classes');
  if (!choice) return;
  const deleteTasks = choice === 'delete';
  if (activeTab.startsWith('class:')) activeTab = 'all';
  saveClasses([]);
  let tasks = getTasks();
  tasks = deleteTasks ? tasks.filter(t => !ids.has(t.classId)) : tasks.map(t => (ids.has(t.classId) ? { ...t, classId: null } : t));
  saveTasks(tasks);
  renderClassesEdit(); renderPlannerTabs(); renderPlanner(); renderTaskClassSelect(); renderAgenda();
}

function deleteClass(id, deleteTasks) {
  saveClasses(getClasses().filter(c => c.id !== id));
  let tasks = getTasks();
  if (deleteTasks) tasks = tasks.filter(t => t.classId !== id);       // remove the class's tasks too
  else tasks.forEach(t => { if (t.classId === id) t.classId = null; }); // keep tasks, just un-tag
  saveTasks(tasks);
  renderClassesEdit();
  renderPlannerTabs();
  renderPlanner();
  renderTaskClassSelect();
  renderAgenda(); // class meeting times show in the agenda's Schedule tab
}

function renderPlannerTabs() {
  const tabsEl = $('plannerTabs');
  const classes = getClasses();
  // The open class tab can vanish underneath us (removed on another device,
  // or by End of term): fall back to All so new tasks don't get tagged with
  // a class that no longer exists.
  if (activeTab.startsWith('class:') && !classes.some(c => 'class:' + c.id === activeTab)) {
    activeTab = 'all';
    updateTaskFormForTab();
    refreshTabbedBg('planner');
  }
  // Build: All + class tabs + Priority
  tabsEl.innerHTML = '';
  const allBtn = document.createElement('button');
  allBtn.className = 'tab planner-tab' + (activeTab === 'all' ? ' active' : '');
  allBtn.textContent = 'All';
  allBtn.onclick = e => switchTab('all', e.currentTarget);
  tabsEl.appendChild(allBtn);

  const weekBtn = document.createElement('button');
  weekBtn.className = 'tab planner-tab' + (activeTab === 'week' ? ' active' : '');
  weekBtn.textContent = 'This week';
  weekBtn.title = 'Every task due in the next 7 days';
  weekBtn.onclick = e => switchTab('week', e.currentTarget);
  tabsEl.appendChild(weekBtn);

  classes.forEach(c => {
    const b = document.createElement('button');
    b.className = 'tab planner-tab class-tab' + (activeTab === 'class:'+c.id ? ' active' : '');
    b.style.setProperty('--class-color', c.color);
    b.onclick = e => { if (e.target.closest('.class-tab-x')) return; switchTab('class:'+c.id, e.currentTarget); };

    const label = document.createElement('span');
    label.className = 'class-tab-label';
    label.textContent = c.name;
    b.appendChild(label);

    const x = document.createElement('span');
    x.className = 'class-tab-x';
    x.setAttribute('role', 'button');
    x.setAttribute('aria-label', 'Remove ' + c.name);
    x.title = 'Remove class';
    x.textContent = '×';
    x.onclick = e => { e.stopPropagation(); removeClassTab(c.id); };
    b.appendChild(x);
    tabsEl.appendChild(b);
  });

  const priBtn = document.createElement('button');
  priBtn.className = 'tab planner-tab' + (activeTab === 'priority' ? ' active' : '');
  priBtn.textContent = 'Priority';
  priBtn.onclick = e => switchTab('priority', e.currentTarget);
  tabsEl.appendChild(priBtn);
}

function renderTaskClassSelect() {
  const sel = $('taskClass');
  const classes = getClasses();
  // Default class based on active tab
  let preferred = '';
  if (activeTab.startsWith('class:')) preferred = activeTab.slice(6);
  sel.innerHTML = `<option value="">Class</option>` + classes.map(c =>
    `<option value="${c.id}"${preferred===c.id?' selected':''}>${esc(c.name)}</option>`
  ).join('');
  if (preferred) sel.value = preferred;
}

// ─── PLANNER / TASKS ──────────────────────────────────────────
let activeTab = 'all';

const PRIORITY_TYPES = ['priority'];

function getCategory(type) {
  if (!type) return 'default';
  const t = type.toLowerCase();
  if (PRIORITY_TYPES.includes(t))          return 'priority';
  if (['exam','quiz','test'].includes(t))  return 'exam';
  if (['essay','project'].includes(t))     return 'essay';
  if (['meeting','interview'].includes(t)) return 'meeting';
  return 'school';
}

function getDaysPill(dueDate) {
  if (!dueDate) return null;
  const today = new Date(); today.setHours(0,0,0,0);
  const due   = new Date(dueDate + 'T00:00:00');
  const diff  = Math.round((due - today) / 86400000);
  if (diff === 0) return { cls:'today',  label:'Today' };
  if (diff < 0)   return { cls:'past',   label:`${Math.abs(diff)}d ago` };
  if (diff === 1) return { cls:'urgent', label:'Tomorrow' };
  if (diff <= 3)  return { cls:'urgent', label:`${diff}d` };
  if (diff <= 7)  return { cls:'soon',   label:`${diff}d` };
  return { cls:'far', label:`${diff}d` };
}

// Planner due label like the mockup: Overdue / Today / Tomorrow / Tue / Oct 20.
function plannerDueLabel(dueDate) {
  const p = getDaysPill(dueDate);
  if (!p) return null;
  const today = new Date(); today.setHours(0,0,0,0);
  const due = new Date(dueDate + 'T00:00:00');
  const diff = Math.round((due - today) / 86400000);
  let label = p.label;
  if (diff < 0) label = 'Overdue';
  else if (diff >= 2 && diff <= 6) label = due.toLocaleDateString(undefined, { weekday: 'short' });
  else if (diff >= 7) label = due.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return { cls: diff < 0 ? 'overdue ' + p.cls : p.cls, label };
}

function getTasks() { return load('plannerTasks', []); }
function saveTasks(t) { save('plannerTasks', t); }

// ── Completion history (for the weekly review view) ──────────────
// toggleTask() logs one entry here every time a task is completed,
// since completed one-off tasks are otherwise deleted outright.
// Defined further down with the goals; hoisted function declarations make this safe.
function touchGoalSoon(id) { touchGoal(id); setTimeout(() => { if (window.dash) renderGoals(); }, 700); }
function getTaskLog() { return load('taskCompletionLog', []); }
function logTaskCompletion(t) {
  // Age-pruned, not count-capped: a count cap would make old-but-still-
  // valid entries "disappear" between saves, which the sync layer reads
  // as a deletion and tombstones — age-pruning drops them the same way
  // on every device instead, so nothing gets falsely tombstoned.
  const cutoff = Date.now() - 90 * 24 * 60 * 60 * 1000;
  const log = getTaskLog().filter(e => e.completedAt > cutoff);
  log.unshift({ id: uid(), taskId: t.id, text: t.text, classId: t.classId || null, type: t.type || '', goalId: t.goalId || null, completedAt: Date.now() });
  if (t.goalId) touchGoalSoon(t.goalId);
  save('taskCompletionLog', log);
}

// ── Recurring tasks ────────────────────────────────────────────
// 'daily' / 'weekdays' / 'weekly' advance the SAME task's due date
// forward instead of deleting it, so it reappears unchecked next
// time instead of needing to be re-added.
function nextRepeatDate(dueDate, repeat) {
  const base = dueDate ? new Date(dueDate + 'T00:00:00') : new Date();
  base.setHours(0,0,0,0);
  if (repeat === 'weekly') { base.setDate(base.getDate() + 7); return dateKey(base); }
  if (repeat === 'monthly') {
    // Same day next month; clamp so Jan 31 lands on Feb 28/29, not March.
    const day = base.getDate();
    base.setDate(1); base.setMonth(base.getMonth() + 1);
    base.setDate(Math.min(day, new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate()));
    return dateKey(base);
  }
  // daily & weekdays both step by one day; weekdays additionally skips Sat/Sun.
  base.setDate(base.getDate() + 1);
  if (repeat === 'weekdays') {
    while (base.getDay() === 0 || base.getDay() === 6) base.setDate(base.getDate() + 1);
  }
  return dateKey(base);
}

const REPEAT_LABELS = { daily: 'Daily', weekdays: 'Weekdays', weekly: 'Weekly', monthly: 'Monthly' };

// Hover text for a due-date pill, e.g. "Due Fri, Oct 2 · click to change".
// The pill itself only shows relative time (2d, Today), so this is the
// one place the actual date is visible without opening the menu.
function dueTitle(dueDate) {
  const [y, m, d] = dueDate.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const opts = { weekday: 'short', month: 'short', day: 'numeric' };
  if (y !== new Date().getFullYear()) opts.year = 'numeric';
  return `Due ${date.toLocaleDateString(undefined, opts)} · click to change`;
}

let plannerGroup = (function () { try { return localStorage.getItem('plannerGroup') === 'class' ? 'class' : 'day'; } catch (_) { return 'day'; } })();
function setPlannerGroup(mode) {
  plannerGroup = mode === 'class' ? 'class' : 'day';
  try { localStorage.setItem('plannerGroup', plannerGroup); } catch (_) {}
  renderPlanner();
}
function updatePlannerHead() {
  const t = $('plannerTitle');
  if (t) {
    let txt = 'Everything on your plate';
    if (activeTab === 'week') txt = 'This week';
    else if (activeTab === 'priority') txt = 'Priority';
    else if (activeTab.startsWith('class:')) { const c = getClass(activeTab.slice(6)); txt = c ? c.name : 'Class'; }
    t.textContent = txt;
  }
  const d = $('plannerByDay'), c = $('plannerByClass');
  if (d) d.classList.toggle('active', plannerGroup === 'day');
  if (c) c.classList.toggle('active', plannerGroup === 'class');
}

function renderGlance() {
  const el = $('hdrGlance');
  if (!el) return;
  const today = todayStr(), t = new Date(); t.setDate(t.getDate() + 1);
  const tom = dateKey(t);
  const open = getTasks().filter(x => !x.done && taskStatus(x) !== 'done');
  const due = open.filter(x => x.dueDate === today).length;
  const tm  = open.filter(x => x.dueDate === tom).length;
  const od  = open.filter(x => x.dueDate && x.dueDate < today).length;
  el.innerHTML = `<div class="gl"><b>${due}</b><em>Due today</em></div><div class="gl"><b>${tm}</b><em>Tomorrow</em></div><div class="gl"><b>${open.length}</b><em>Open</em></div>${od ? `<div class="gl od"><b>${od}</b><em>Overdue</em></div>` : ''}`;
}

function renderPlanner() {
  renderGlance();
  if (editingTaskId) return;  // inline rename open, see inlineRename()
  const el = $('plannerList');
  updatePlannerHead();
  let tasks = getTasks();

  if (activeTab === 'priority') tasks = tasks.filter(t => PRIORITY_TYPES.includes((t.type||'').toLowerCase()));
  else if (activeTab === 'week') {
    const horizon = new Date(); horizon.setHours(0,0,0,0);
    horizon.setDate(horizon.getDate() + 7);
    const k7 = dateKey(horizon);
    tasks = tasks.filter(t => !t.done && t.dueDate && t.dueDate <= k7);
  }
  else if (activeTab.startsWith('class:')) {
    const cid = activeTab.slice(6);
    tasks = tasks.filter(t => t.classId === cid);
  }

  const classOrder = getClasses().map(c => c.id);
  tasks.sort((a,b) => {
    if (plannerGroup === 'class') {
      const ia = classOrder.indexOf(a.classId), ib = classOrder.indexOf(b.classId);
      const ra = ia < 0 ? 999 : ia, rb = ib < 0 ? 999 : ib;
      if (ra !== rb) return ra - rb;
    }
    if (a.done !== b.done) return a.done ? 1 : -1;
    if (!a.dueDate && !b.dueDate) return 0;
    if (!a.dueDate) return 1;
    if (!b.dueDate) return -1;
    return a.dueDate.localeCompare(b.dueDate);
  });

  if (!tasks.length) {
    const msg = activeTab === 'week'
      ? 'Nothing due in the next 7 days.'
      : 'Nothing here yet — add your first task above.';
    el.innerHTML = `<div class="empty">${msg}</div>`;
    return;
  }
  el.innerHTML = '';

  // Group headers (Overdue / Today / Tomorrow / dated days) with a "n left" count.
  const groupOf = t => {
    if (plannerGroup === 'class') {
      const gc = t.classId ? getClass(t.classId) : null;
      return gc ? { key: 'c:' + gc.id, label: gc.name, dot: gc.color } : { key: 'c:none', label: 'Other', dot: '' };
    }
    if (taskStatus(t) === 'done') return { key: 'done', label: 'Done' };
    if (!t.dueDate) return { key: 'none', label: 'No date' };
    const pillInfo = getDaysPill(t.dueDate);
    const [yy, mm, dd] = t.dueDate.split('-').map(Number);
    const dt = new Date(yy, mm - 1, dd);
    const nice = dt.toLocaleDateString(undefined, { weekday: 'short' }) + ' ' + dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    if (t.dueDate < todayStr()) return { key: 'over', label: 'Overdue' };
    if (t.dueDate === todayStr()) return { key: t.dueDate, label: 'Today, ' + nice };
    if (pillInfo && pillInfo.label === 'Tomorrow') return { key: t.dueDate, label: 'Tomorrow, ' + nice };
    return { key: t.dueDate, label: nice };
  };
  const groupCounts = {};
  tasks.forEach(t => { const g = groupOf(t).key; groupCounts[g] = (groupCounts[g] || 0) + 1; });
  let lastGroup = null;

  tasks.forEach(t => {
    const grp = groupOf(t);
    if (grp.key !== lastGroup) {
      lastGroup = grp.key;
      const h = document.createElement('div');
      h.className = 'task-group-label' + (grp.key === 'over' ? ' over' : '');
      const nLeft = tasks.filter(x => groupOf(x).key === grp.key && taskStatus(x) !== 'done').length;
      h.innerHTML = `<span>${grp.dot ? `<i class="gl-dot" style="background:${grp.dot}"></i>` : ''}${esc(grp.label)}</span><em>${grp.key === 'done' ? groupCounts[grp.key] + ' done' : nLeft + ' left'}</em>`;
      el.appendChild(h);
    }
    const cat  = getCategory(t.type);
    const pill = plannerDueLabel(t.dueDate);
    const cls  = t.classId ? getClass(t.classId) : null;
    const st   = taskStatus(t);
    const done = st === 'done';
    const div  = document.createElement('div');
    div.className = `task-item st-${st}${done ? ' completed' : ''}`;
    div.dataset.id = t.id;
    if (cls) div.style.setProperty('--cc', cls.color);
    const classBadge = cls
      ? `<span class="class-badge" style="background:${cls.color}22;color:${cls.color};border:1px solid ${cls.color}44">${esc(cls.name.split(' ')[0])}</span>`
      : '';
    // Sub line: class (if any), time, repeat. Unclassed tasks show no class text at all.
    const subParts = [];
    if (cls) subParts.push(`<i class="task-sub-dot" style="background:${cls.color}"></i>${esc(cls.name)}`);
    if (t.dueTime) subParts.push(fmtTime(t.dueTime));
    if (t.repeat) subParts.push(`\u21bb ${REPEAT_LABELS[t.repeat] || t.repeat}`);
    const subLine = subParts.join(' \u00b7 ');
    const meta = STATUS_META[st];
    div.innerHTML = `
      <div class="tcheck${done ? ' checked' : ''}" onclick="window.dash.toggleTask('${t.id}')" title="Tap to complete &amp; clear"></div>
      <span class="task-main">
        <span class="task-txt" onclick="window.dash.startTaskRename('${t.id}',event)" title="Click to rename">${esc(t.text)}</span>
        ${subLine ? `<span class="task-sub">${subLine}</span>` : ''}
      </span>
      <span class="task-meta">
      <button class="status-pill st-${st}" onclick="window.dash.openStatusMenu('${t.id}',event)" title="Change status">
        <span class="status-dot"></span>
        <span class="status-lbl">${meta.label}</span>
        <svg class="status-caret" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>
      </button>
        ${classBadge ? classBadge.replace('<span class="class-badge"', `<span class="class-badge editable" onclick="window.dash.openTypeMenu('${t.id}',event)" title="Change class or type"`) : ''}
        <span class="type-badge editable ${cat}${t.type ? '' : ' empty'}" onclick="window.dash.openTypeMenu('${t.id}',event)" title="Change type or class">${t.type ? esc(t.type) : '+ type'}</span>
        ${t.repeat ? `<span class="repeat-badge" title="Repeats: ${REPEAT_LABELS[t.repeat] || t.repeat}">↻</span>` : ''}
        ${pill
          ? `<button class="days-pill ${pill.cls}" onclick="window.dash.openDueMenu('${t.id}',event)" title="${dueTitle(t.dueDate)}">${pill.label}</button>`
          : `<button class="days-pill add-date" onclick="window.dash.openDueMenu('${t.id}',event)" title="Set a due date">+ date</button>`}
      </span>
      <button class="del-btn" onclick="window.dash.delTask('${t.id}')">×</button>`;
    el.appendChild(div);
  });
}

// ── Task status: not started → in progress → completed ──────────
const STATUS_META = {
  todo:  { label: 'Not started' },
  doing: { label: 'In progress' },
  done:  { label: 'Completed' },
};
function taskStatus(t) { return t.status || (t.done ? 'done' : 'todo'); }

function openStatusMenu(id, ev) {
  if (ev) { ev.stopPropagation(); }
  const tasks = getTasks();
  const t = tasks.find(x => x.id === id);
  if (!t) return;
  const cur = taskStatus(t);
  closeStatusMenu();
  const menu = document.createElement('div');
  menu.className = 'status-menu';
  menu.id = 'statusMenu';
  const opts = [
    ['todo',  'Not started'],
    ['doing', 'In progress'],
    ['done',  'Completed'],
  ];
  menu.innerHTML = opts.map(([val, lbl]) =>
    `<button class="status-opt st-${val}${val === cur ? ' active' : ''}" onclick="window.dash.setTaskStatus('${id}','${val}')">
       <span class="status-dot"></span><span>${lbl}</span>
       ${val === cur ? '<svg class="status-check" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>' : ''}
     </button>`).join('');
  document.body.appendChild(menu);

  // Anchor below the pill that was clicked
  const pill = ev && ev.currentTarget ? ev.currentTarget
    : document.querySelector(`#plannerList .task-item[data-id="${id}"] .status-pill`);
  const r = pill.getBoundingClientRect();
  const mw = menu.offsetWidth, mh = menu.offsetHeight;
  let left = r.left;
  if (left + mw > window.innerWidth - 8) left = window.innerWidth - mw - 8;
  let top = r.bottom + 6;
  if (top + mh > window.innerHeight - 8) top = r.top - mh - 6; // flip up if no room
  menu.style.left = Math.max(8, left) + 'px';
  menu.style.top  = Math.max(8, top) + 'px';
  requestAnimationFrame(() => menu.classList.add('open'));

  setTimeout(() => document.addEventListener('click', closeStatusMenu, { once: true }), 0);
}

function closeStatusMenu() {
  const m = document.getElementById('statusMenu');
  if (m) m.remove();
}

// ── Due-date popover: click a task's days-left pill to change its date ──
function openDueMenu(id, ev) {
  if (ev) ev.stopPropagation();
  const t = getTasks().find(x => x.id === id);
  if (!t) return;
  closeStatusMenu();
  closeDueMenu();
  const menu = document.createElement('div');
  menu.className = 'status-menu due-menu';
  menu.id = 'dueMenu';
  menu.onclick = e => e.stopPropagation();
  menu.innerHTML = `
    <div class="due-menu-title">Due date</div>
    <input class="t-input" type="date" id="dueMenuDate" value="${t.dueDate || ''}"/>
    <input class="t-input" type="time" id="dueMenuTime" value="${t.dueTime || ''}" title="Optional time"/>
    <div class="due-menu-actions">
      <button class="btn-ghost" onclick="window.dash.clearDueDate('${id}')">Clear</button>
      <button class="btn-add" onclick="window.dash.saveDueDate('${id}')">Save</button>
    </div>`;
  document.body.appendChild(menu);

  // Anchor below the pill that was clicked (same math as the status menu).
  const pill = ev && ev.currentTarget ? ev.currentTarget
    : document.querySelector(`#plannerList .task-item[data-id="${id}"] .days-pill`);
  const r = pill.getBoundingClientRect();
  const mw = menu.offsetWidth, mh = menu.offsetHeight;
  let left = r.left;
  if (left + mw > window.innerWidth - 8) left = window.innerWidth - mw - 8;
  let top = r.bottom + 6;
  if (top + mh > window.innerHeight - 8) top = r.top - mh - 6;
  menu.style.left = Math.max(8, left) + 'px';
  menu.style.top  = Math.max(8, top) + 'px';
  requestAnimationFrame(() => menu.classList.add('open'));
  setTimeout(() => document.addEventListener('click', closeDueMenu, { once: true }), 0);
}

function closeDueMenu() {
  const m = document.getElementById('dueMenu');
  if (m) m.remove();
}

// ── Type / class popover: click a task's type or class badge ──────
// Pick a type from the list (same options as the add form) or type your own.
function openTypeMenu(id, ev) {
  if (ev) ev.stopPropagation();
  const t = getTasks().find(x => x.id === id);
  if (!t) return;
  closeStatusMenu(); closeDueMenu(); closeTypeMenu();
  const typeSel = $('taskType');
  const types = typeSel ? Array.from(typeSel.options).map(o => ({ v: o.value, l: o.textContent })) : [];
  const classes = getClasses();
  const menu = document.createElement('div');
  menu.className = 'status-menu due-menu type-menu';
  menu.id = 'typeMenu';
  menu.onclick = e => e.stopPropagation();
  menu.innerHTML = `
    <div class="due-menu-title">Class</div>
    <select class="t-select" id="typeMenuClass">
      <option value="">None</option>
      ${classes.map(c => `<option value="${esc(c.id)}"${c.id === t.classId ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}
    </select>
    <div class="due-menu-title">Type</div>
    <input class="t-input" id="typeMenuType" list="typeMenuList" placeholder="Type or pick…" value="${esc(t.type || '')}"/>
    <datalist id="typeMenuList">${types.map(o => `<option value="${esc(o.v)}">${esc(o.l)}</option>`).join('')}</datalist>
    <div class="type-menu-chips">${types.filter(o => o.v).map(o => `<button type="button" class="type-chip${(t.type||'').toLowerCase() === o.v ? ' active' : ''}" data-v="${esc(o.v)}">${esc(o.l)}</button>`).join('')}</div>
    <div class="due-menu-actions">
      <button class="btn-ghost" onclick="window.dash.saveTaskType('${id}','')">No type</button>
      <button class="btn-add" onclick="window.dash.saveTaskType('${id}')">Save</button>
    </div>`;
  menu.querySelectorAll('.type-chip').forEach(b => b.addEventListener('click', () => saveTaskType(id, b.dataset.v)));
  const inp = menu.querySelector('#typeMenuType');
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') saveTaskType(id); else if (e.key === 'Escape') closeTypeMenu(); });
  document.body.appendChild(menu);

  const pill = ev && ev.currentTarget ? ev.currentTarget
    : document.querySelector(`#plannerList .task-item[data-id="${id}"] .type-badge`);
  const r = pill.getBoundingClientRect();
  const mw = menu.offsetWidth, mh = menu.offsetHeight;
  let left = r.left;
  if (left + mw > window.innerWidth - 8) left = window.innerWidth - mw - 8;
  let top = r.bottom + 6;
  if (top + mh > window.innerHeight - 8) top = r.top - mh - 6;
  menu.style.left = Math.max(8, left) + 'px';
  menu.style.top  = Math.max(8, top) + 'px';
  requestAnimationFrame(() => { menu.classList.add('open'); inp.focus(); });
  setTimeout(() => document.addEventListener('click', closeTypeMenu, { once: true }), 0);
}

function closeTypeMenu() {
  const m = document.getElementById('typeMenu');
  if (m) m.remove();
}

// typeOverride: a string to use as the type; undefined = read the text box.
function saveTaskType(id, typeOverride) {
  const clsEl = document.getElementById('typeMenuClass');
  const typeEl = document.getElementById('typeMenuType');
  const type = (typeOverride !== undefined ? typeOverride : (typeEl ? typeEl.value : '')).trim().toLowerCase();
  const classId = clsEl ? (clsEl.value || null) : undefined;
  closeTypeMenu();
  const tasks = getTasks();
  const t = tasks.find(x => x.id === id);
  if (!t) return;
  t.type = type;
  if (classId !== undefined) t.classId = classId;
  saveTasks(tasks);
  renderPlanner(); renderAgenda();
}

function saveDueDate(id) {
  const inp = document.getElementById('dueMenuDate');
  const val = inp ? inp.value : '';
  closeDueMenu();
  const tasks = getTasks();
  const t = tasks.find(x => x.id === id);
  if (!t) return;
  t.dueDate = val || null;
  const tm = document.getElementById('dueMenuTime');
  t.dueTime = (val && tm && tm.value) || null;
  saveTasks(tasks);
  renderPlanner(); renderAgenda();
}

function clearDueDate(id) {
  closeDueMenu();
  const tasks = getTasks();
  const t = tasks.find(x => x.id === id);
  if (!t) return;
  t.dueDate = null;
  t.dueTime = null;
  saveTasks(tasks);
  renderPlanner(); renderAgenda();
}

function setTaskStatus(id, status) {
  closeStatusMenu();
  const tasks = getTasks();
  const t = tasks.find(x => x.id === id);
  if (!t) return;
  t.status = status;
  t.done = (status === 'done');
  saveTasks(tasks);
  renderPlanner(); renderAgenda();
}

function addTask() {
  let name = $('taskName').value.trim();
  if (!name) return;
  // Smart entry: "read ch 6 #dev tomorrow 5pm daily" fills date/time/class/repeat.
  if (window.extras && window.extras.parseCapture) {
    const p = window.extras.parseCapture(name);
    if (p.text && p.text !== name) {
      name = p.text;
      if (p.date) $('taskDue').value = p.date;
      if (p.time && $('taskTime')) $('taskTime').value = p.time;
      if (p.classId) $('taskClass').value = p.classId;
      if (p.repeat && $('taskRepeat')) $('taskRepeat').value = p.repeat;
    }
  }
  const tasks = getTasks();
  const isPriority = activeTab === 'priority';
  // Default class = currently filtered class if user is on a class tab
  let classId = isPriority ? null : ($('taskClass').value || null);
  if (!classId && activeTab.startsWith('class:') && getClass(activeTab.slice(6))) classId = activeTab.slice(6);
  const repeatEl = $('taskRepeat');
  tasks.unshift({
    id: uid(),
    text: name,
    dueDate: $('taskDue').value || null,
    dueTime: ($('taskDue').value && $('taskTime') && $('taskTime').value) || null,
    type: isPriority ? 'priority' : $('taskType').value,
    classId,
    done: false,
    status: 'todo',
    repeat: (repeatEl && repeatEl.value) || '',
    createdAt: Date.now()
  });
  saveTasks(tasks);
  $('taskName').value = '';
  if (repeatEl) repeatEl.value = '';
  if ($('taskTime')) $('taskTime').value = '';
  renderPlanner(); renderAgenda();
}

function toggleTask(id) {
  const tasks = getTasks();
  const t = tasks.find(t => t.id === id);
  if (!t) return;
  if (taskStatus(t) !== 'done') {
    logTaskCompletion(t);
    if (t.repeat) {
      // Recurring: advance to the next occurrence instead of deleting it.
      t.dueDate = nextRepeatDate(t.dueDate, t.repeat);
      t.status = 'todo';
      t.done = false;
      saveTasks(tasks);
      renderPlanner(); renderAgenda();
      return;
    }
    // Check the box: remove it from storage right away (so a backgrounded
    // phone tab can't leave it stuck as "done"), then play the exit animation.
    saveTasks(tasks.filter(x => x.id !== id));
    renderAgenda();
    const node = document.querySelector(`#plannerList .task-item[data-id="${id}"]`);
    const check = node && node.querySelector('.tcheck');
    if (check) check.classList.add('checked');
    if (node) {
      node.classList.add('finishing');
      setTimeout(() => { renderPlanner(); }, 480);
    } else {
      renderPlanner();
    }
  } else {
    // Already done (e.g. set via status menu): unchecking clears it immediately.
    saveTasks(getTasks().filter(x => x.id !== id));
    renderPlanner(); renderAgenda();
  }
}

// ── Inline rename ───────────────────────────────────────────────
// Clicking a task title or a habit/daily tile label swaps the text for a
// real input, reusing the same .t-input styling the Manage classes modal
// uses for class names. Enter or blur commits, Escape reverts. While one
// is open, its widget's render function bails early (see the guards at
// the top of renderPlanner / renderHabits / renderDailies) so a cloud
// sync landing mid-typing can't wipe the input out from under the cursor.
let editingTaskId = null;
let editingTileKind = null;  // 'habit' | 'daily'

// Swap `el` for an input holding `value`. onClose(next) gets the trimmed
// new text, or null when cancelled / blank / unchanged.
function inlineRename(el, value, ev, extraClass, onClose) {
  // Put the caret where the click landed, so renaming feels like editing
  // text rather than replacing it. Falls back to select-all.
  const caret = caretOffsetFromPoint(el, ev);
  const input = document.createElement('input');
  input.className = 't-input ' + extraClass;
  input.value = value;
  el.replaceWith(input);
  input.focus();
  if (caret === null) input.select();
  else input.setSelectionRange(caret, caret);

  let closed = false;
  const close = commit => {
    if (closed) return;
    closed = true;
    const next = input.value.trim();
    onClose(commit && next && next !== value ? next : null);
  };
  input.onkeydown = e => {
    if (e.key === 'Enter')  { e.preventDefault(); close(true); }
    if (e.key === 'Escape') { e.preventDefault(); close(false); }
  };
  input.onblur = () => close(true);
  // The row/tile's own click handlers (checkbox, habit toggle) shouldn't
  // fire from clicks inside the input.
  input.onclick = e => e.stopPropagation();
}

function startTaskRename(id, ev) {
  if (ev) ev.stopPropagation();
  if (editingTaskId) return;
  const span = document.querySelector(`#plannerList .task-item[data-id="${id}"] .task-txt`);
  const t = getTasks().find(x => x.id === id);
  if (!span || !t) return;
  editingTaskId = id;
  inlineRename(span, t.text, ev, 'task-txt-input', next => {
    editingTaskId = null;
    if (next) renameTask(id, next);
    else { renderPlanner(); renderAgenda(); }
  });
}

// kind is 'habit' or 'daily'; both render .habit-item tiles.
function startTileRename(kind, id, ev) {
  if (ev) ev.stopPropagation();
  if (editingTileKind) return;
  const label = ev && ev.currentTarget;
  const item = (kind === 'habit' ? getHabits() : getDailies()).find(x => x.id === id);
  if (!label || !item) return;
  editingTileKind = kind;
  inlineRename(label, item.label, ev, 'habit-label-input', next => {
    editingTileKind = null;
    if (kind === 'habit') {
      if (next) updateHabitLabel(id, next); else renderHabits();
      if (habitEditOpen) renderHabitEditRows();
    } else {
      if (next) updateDailyLabel(id, next); else renderDailies();
      if (dailyEditOpen) renderDailyEditRows();
    }
  });
}

// Character offset of a click inside a single-text-node element.
// Returns null when the browser can't resolve one, meaning "select all".
function caretOffsetFromPoint(el, ev) {
  if (!ev || ev.clientX == null) return null;
  try {
    let node = null, offset = 0;
    if (document.caretRangeFromPoint) {
      const r = document.caretRangeFromPoint(ev.clientX, ev.clientY);
      if (r) { node = r.startContainer; offset = r.startOffset; }
    } else if (document.caretPositionFromPoint) {
      const p = document.caretPositionFromPoint(ev.clientX, ev.clientY);
      if (p) { node = p.offsetNode; offset = p.offset; }
    }
    if (node && node.nodeType === 3 && el.contains(node)) return offset;
  } catch (e) { /* unsupported — fall through to select-all */ }
  return null;
}

function renameTask(id, text) {
  const tasks = getTasks();
  const t = tasks.find(x => x.id === id);
  // The task may have been deleted on another device mid-rename; still
  // re-render so the orphaned input doesn't linger.
  if (t) { t.text = text; saveTasks(tasks); }
  renderPlanner(); renderAgenda();
}

function delTask(id) {
  saveTasks(getTasks().filter(t => t.id !== id));
  renderPlanner(); renderAgenda();
}

function switchTab(tab, el) {
  activeTab = tab;
  $$('.planner-tab').forEach(t => t.classList.remove('active'));
  if (el) el.classList.add('active');
  renderPlanner();
  renderTaskClassSelect();
  updateTaskFormForTab();
  setTaskDueDefault();
  refreshTabbedBg('planner');
}

// Priority tab only ever holds priority-typed tasks, so the class/type
// pickers are redundant there — hide them and auto-tag on add instead.
// The quick-add placeholder names where a new task will land, since the
// details row (date/class/type/repeat) is collapsed by default.
function updateTaskFormForTab() {
  const isPriority = activeTab === 'priority';
  const classSel = $('taskClass');
  const typeSel  = $('taskType');
  if (classSel) classSel.style.display = isPriority ? 'none' : '';
  if (typeSel)  typeSel.style.display  = isPriority ? 'none' : '';
  const name = $('taskName');
  if (!name) return;
  let where = '';
  if (isPriority) where = ' to Priority';
  else if (activeTab.startsWith('class:')) {
    const c = getClasses().find(x => x.id === activeTab.slice(6));
    if (c) where = ' to ' + c.name;
  }
  name.placeholder = where ? 'Add a task' + where + '. Try: read ch 6 tomorrow 5pm' : 'Add a task. Try: read ch 6 #dev tomorrow 5pm';
}

// The ⋯ button beside quick-add reveals the full date/class/type/repeat
// row. Collapsed, a new task just uses those fields' defaults.
function toggleTaskDetails(force) {
  const box = $('taskAddDetails'), btn = $('taskMoreBtn');
  if (!box) return;
  const open = typeof force === 'boolean' ? force : !box.classList.contains('open');
  box.classList.toggle('open', open);
  if (btn) { btn.classList.toggle('active', open); btn.setAttribute('aria-expanded', open); }
}

// Convenience: default the due-date field to today on load/tab switch,
// while leaving it fully editable for the user.
function setTaskDueDefault() {
  const due = $('taskDue');
  if (due) due.value = todayStr();
}

// ─── LIFE CHECKLIST ───────────────────────────────────────────
// Items live in `lifeItems` as {id, text, done, cat, list?}. `cat` picks the
// page (tab). Packing items also carry `list`, the id of one of the
// reusable lists in `lifeLists` ({id, name}). Page order/names are fixed;
// the packing lists and every item (seeded or not) are fully editable.
const LIFE_FIXED_PAGES = [
  { id: 'health',    name: 'Health' },
  { id: 'house',     name: 'House' },
  { id: 'money',     name: 'Money' },
  { id: 'packing',   name: 'Packing',      check: true },
  { id: 'school',    name: 'School',       check: true },
  { id: 'practicum', name: 'Practicum',    check: true },
  { id: 'errands',   name: 'Errands & Car' },
];
const LIFE_BASICS = ['Phone charger', 'Meds', 'Laptop + charger', 'Toiletries'];
const LIFE_SEED = {
  'pk-south': { name: 'South', items: LIFE_BASICS },
  'pk-north': { name: 'North', items: LIFE_BASICS },
  'pk-trip':  { name: 'Trip',  items: [...LIFE_BASICS, 'ID + wallet', 'Travel pouch'] },
};

function getLife() { return load('lifeItems', []); }
function saveLife(l) { save('lifeItems', l); }
function getLifeLists() { return load('lifeLists', []); }
function saveLifeLists(l) { save('lifeLists', l); }
function lifeUI() { return load('lifeUI', { tab: 'all', list: '' }); }
function saveLifeUI(u) { save('lifeUI', u); }
// Your own filters live in `lifePages` ({id, name, check?}) and show after the built-in ones.
function getLifePages() { return load('lifePages', []); }
function saveLifePages(l) { save('lifePages', l); }
function lifePages() { return [...LIFE_FIXED_PAGES, ...getLifePages()]; }
function lifePage(id) { return lifePages().find(p => p.id === id); }
function isCustomLifePage(id) { return getLifePages().some(p => p.id === id); }

// Seed the three starter packing lists once. Ids are fixed so two devices
// seeding at the same time merge instead of duplicating.
function seedLife() {
  if (!localStorage.getItem('lifePagesSeeded')) {
    const pages = getLifePages();
    if (!pages.some(p => p.id === 'pg-job')) pages.push({ id: 'pg-job', name: 'Job' });
    saveLifePages(pages);
    save('lifePagesSeeded', 1);
  }
  if (localStorage.getItem('lifeSeeded')) return;
  const lists = getLifeLists(), items = getLife();
  Object.entries(LIFE_SEED).forEach(([id, s]) => {
    if (!lists.some(l => l.id === id)) lists.push({ id, name: s.name });
    s.items.forEach((text, n) => {
      const iid = id + '-' + n;
      if (!items.some(i => i.id === iid)) items.push({ id: iid, text, done: false, cat: 'packing', list: id, t: n });
    });
  });
  saveLifeLists(lists);
  saveLife(items);
  save('lifeSeeded', 1);
}

function lifeTargets() {
  // [{value, label}] for the add dropdown on the All tab
  const out = [{ value: 'general', label: 'General' }];
  lifePages().forEach(p => {
    if (p.id === 'packing') return; // packing lists stay off the All tab
    out.push({ value: p.id, label: p.name });
  });
  return out;
}

// Life search + duplicate detection. Duplicate = same wording (ignoring case,
// spacing and punctuation) in the same page and, for packing, the same list.
let lifeQuery = '';
// Letters and digits in any language count; if an item has none (an emoji-only
// item, say) fall back to its raw text so it isn't treated as blank.
const lifeNorm = t => { const s = String(t || '').toLowerCase(); return s.replace(/[^\p{L}\p{N}]+/gu, ' ').trim() || s.replace(/\s+/g, ' ').trim(); };
const lifeKey = i => (i.cat || 'general') + '|' + (i.cat === 'packing' ? (i.list || '') : '') + '|' + lifeNorm(i.text);
function lifeDupKeys(items) {
  const seen = {}, dups = new Set();
  items.forEach(i => { const k = lifeKey(i); if (seen[k]) dups.add(k); seen[k] = 1; });
  return dups;
}
function setLifeSearch(v) { lifeQuery = v || ''; renderLife(); }
// Picking a tab or list ends a search, otherwise the tap looks like it did nothing.
function clearLifeSearch() { lifeQuery = ''; const s = $('lifeSearch'); if (s) s.value = ''; }

function lifeLabel(item) {
  if (item.cat === 'packing') {
    const l = getLifeLists().find(x => x.id === item.list);
    return 'Packing' + (l ? ' · ' + l.name : '');
  }
  const p = lifePage(item.cat);
  return p ? p.name : 'General';
}

const LIFE_CHIP_COLORS = ['#f28b6c', '#6fb1f2', '#b996f0', '#5fcdbd', '#f08bbd', '#f5a35c', '#8f9ff5', '#b6d86a', '#e7d36a', '#78d0f0'];
function renderLife() {
  const el = $('lifeList');
  if (!el) return;
  seedLife();
  const ui = lifeUI();
  const lists = getLifeLists();
  if (ui.tab !== 'all' && ui.tab !== 'starred' && !lifePage(ui.tab)) ui.tab = 'all';
  if (ui.tab === 'packing' && !lists.some(l => l.id === ui.list)) ui.list = lists[0] ? lists[0].id : '';
  const tab = ui.tab;

  // tabs
  const counts = {};
  getLife().forEach(i => { if (!i.done) counts[i.cat || 'general'] = (counts[i.cat || 'general'] || 0) + 1; });
  const totalLeft = getLife().filter(i => !i.done && i.cat !== 'packing').length;
  // Each filter gets its own color, shown when it's the selected one.
  const tabBtn = (id, name, n, color) => `<button class="life-tab${tab === id ? ' active' : ''}" style="--chip:${color}" onclick="window.dash.setLifeTab('${id}')">${esc(name)}${n ? `<span class="life-tab-n">${n}</span>` : ''}</button>`;
  const starLeft = getLife().filter(i => i.star && !i.done).length;
  $('lifeTabs').innerHTML = tabBtn('all', 'All', totalLeft, '#8fcf72') + tabBtn('starred', '★ Starred', starLeft, '#f2c14e')
    + lifePages().map((p, i) => tabBtn(p.id, p.name, counts[p.id], LIFE_CHIP_COLORS[i % LIFE_CHIP_COLORS.length])).join('')
    + `<button class="life-tab add" onclick="window.dash.addLifePage()" title="New filter">+</button>`;

  // packing sub-list pills
  const pills = $('lifePills');
  if (tab === 'packing') {
    pills.style.display = '';
    pills.innerHTML = lists.map(l => `<button class="life-pill${ui.list === l.id ? ' active' : ''}" onclick="window.dash.setLifeList('${l.id}')" ondblclick="window.dash.renameLifeList('${l.id}')" title="Double-click to rename">${esc(l.name)}</button>`).join('')
      + `<button class="life-pill add" onclick="window.dash.addLifeList()" title="New list">+</button>`
      + (ui.list ? `<button class="life-pill add" onclick="window.dash.renameLifeList('${ui.list}')" title="Rename this list">✎</button><button class="life-pill add" onclick="window.dash.delLifeList('${ui.list}')" title="Delete this list">×</button>` : '');
  } else if (isCustomLifePage(tab)) {
    pills.style.display = '';
    pills.innerHTML = `<button class="life-pill add" onclick="window.dash.renameLifePage('${tab}')" title="Rename this filter">✎ Rename</button><button class="life-pill add" onclick="window.dash.delLifePage('${tab}')" title="Delete this filter">× Delete</button>`;
  } else {
    pills.style.display = 'none';
  }

  // add row: dropdown only on All
  const sel = $('lifeTarget');
  if (tab === 'all') {
    const cur = sel.value;
    sel.innerHTML = lifeTargets().map(t => `<option value="${esc(t.value)}">${esc(t.label)}</option>`).join('');
    if ([...sel.options].some(o => o.value === cur)) sel.value = cur;
    sel.style.display = '';
  } else {
    sel.style.display = 'none';
  }
  $('lifeInput').placeholder = tab === 'packing' && !lists.length ? 'add a list first (+)' : tab === 'all' ? 'something to do' : tab === 'starred' ? 'add a starred item' : 'add to ' + (lifePage(tab).name);

  // header actions: Uncheck all (keeps items) and Clear completed (deletes
  // checked items). Both show on every tab.
  const btn = $('lifeAction');
  btn.title = 'Clear completed (deletes checked items)';
  btn.onclick = () => window.dash.clearDoneLife();

  // items
  let items = getLife();
  if (tab === 'starred') items = items.filter(i => i.star);
  else if (tab === 'all') items = items.filter(i => i.cat !== 'packing'); // packing lists live on their own tab
  else items = items.filter(i => (i.cat || 'general') === tab);
  if (tab === 'packing') items = items.filter(i => i.list === ui.list);
  const dupKeys = lifeDupKeys(getLife());
  const q = lifeNorm(lifeQuery);
  const searching = !!q;
  // A search looks through every page and packing list, not just the open tab.
  if (searching) items = getLife().filter(i => lifeNorm(i.text).includes(q) || lifeNorm(lifeLabel(i)).includes(q));
  if (!items.length) {
    el.innerHTML = `<div class="life-empty">${searching ? 'No matches.' : tab === 'packing' && !lists.length ? 'No packing lists yet.' : 'Nothing on the list.'}</div>`;
    return;
  }
  const order = ['general', ...lifePages().map(p => p.id)];
  // Tie-break on creation time so every device shows the same order after a
  // sync (array order can differ between devices). Checklists read oldest
  // first, to-dos newest first.
  const isCheck = i => !!(lifePage(i.cat) && lifePage(i.cat).check);
  const sorted = [...items].sort((a, b) => (a.done ? 1 : 0) - (b.done ? 1 : 0)
    || (b.star ? 1 : 0) - (a.star ? 1 : 0)
    || (tab === 'all' || tab === 'starred' ? order.indexOf(a.cat || 'general') - order.indexOf(b.cat || 'general') : 0)
    || ((a.t || 0) - (b.t || 0)) * (isCheck(a) ? 1 : -1));
  el.innerHTML = '';
  sorted.forEach(item => {
    const div = document.createElement('div');
    const isDup = dupKeys.has(lifeKey(item));
    div.className = 'life-item' + (item.done ? ' done' : '') + (isDup ? ' dup' : '');
    div.dataset.id = item.id;
    div.innerHTML = `
      <div class="life-check${item.done?' checked':''}" onclick="window.dash.toggleLife('${item.id}')"></div>
      <input class="life-txt" value="${esc(item.text)}" onchange="window.dash.updateLife('${item.id}',this.value)" onkeydown="if(event.key==='Enter')this.blur()"/>
      ${isDup ? '<span class="life-dup-tag" title="Same item appears more than once here">duplicate</span>' : ''}
      ${tab === 'all' || tab === 'starred' || searching ? `<span class="life-tag">${esc(lifeLabel(item))}</span>` : ''}
      <button class="life-star${item.star?' on':''}" onclick="window.dash.toggleLifeStar('${item.id}')" title="${item.star?'Unstar':'Star'}">${item.star?'★':'☆'}</button>
      <button class="del-btn" onclick="window.dash.delLife('${item.id}')">×</button>`;
    el.appendChild(div);
  });
}

function addLifePage() {
  const name = (prompt('Name for the new filter?') || '').trim();
  if (!name) return;
  const check = confirm('Make it a reusable checklist (Reset button instead of Clear done)?\n\nOK = checklist, Cancel = normal to-do list');
  const pages = getLifePages();
  const id = 'pg-' + uid();
  pages.push({ id, name, ...(check ? { check: true } : {}) });
  saveLifePages(pages);
  setLifeTab(id);
}

function renameLifePage(id) {
  const pages = getLifePages();
  const p = pages.find(x => x.id === id);
  if (!p) return;
  const name = (prompt('Rename filter', p.name) || '').trim();
  if (!name) return;
  p.name = name;
  saveLifePages(pages);
  renderLife();
}

function delLifePage(id) {
  const p = getLifePages().find(x => x.id === id);
  if (!p) return;
  const n = getLife().filter(i => i.cat === id).length;
  if (!confirm(`Delete the "${p.name}" filter${n ? ` and its ${n} item${n>1?'s':''}` : ''}?`)) return;
  saveLifePages(getLifePages().filter(x => x.id !== id));
  saveLife(getLife().filter(i => i.cat !== id));
  setLifeTab('all');
}

function toggleLifeStar(id) {
  const items = getLife();
  const i = items.find(x => x.id === id);
  if (!i) return;
  i.star = !i.star;
  saveLife(items);
  renderLife();
}

function setLifeTab(id) { clearLifeSearch(); const u = lifeUI(); u.tab = id; saveLifeUI(u); renderLife(); }
function setLifeList(id) { clearLifeSearch(); const u = lifeUI(); u.list = id; saveLifeUI(u); renderLife(); }

function addLife() {
  const inp = $('lifeInput');
  const text = inp.value.trim();
  if (!text) return;
  const ui = lifeUI();
  let cat = ui.tab, list, star = false;
  if (cat === 'starred') { cat = 'general'; star = true; }
  else if (cat === 'all') {
    const [c, l] = $('lifeTarget').value.split(':');
    cat = c; list = l;
  } else if (cat === 'packing') {
    list = ui.list;
    if (!list) return;
  }
  const item = { id: uid(), text, done: false, cat, t: Date.now() };
  if (list) item.list = list;
  if (star) item.star = true;
  const items = getLife();
  if (items.some(x => lifeKey(x) === lifeKey(item)) && !confirm(`"${text}" is already on this list. Add it again?`)) return;
  // checklist pages read top-down in the order you add them; to-dos stack newest first
  if (lifePage(cat) && lifePage(cat).check) items.push(item); else items.unshift(item);
  saveLife(items);
  inp.value = '';
  clearLifeSearch();   // so the new item is visible
  renderLife();
}

function toggleLife(id) {
  // Checked items stay (struck through, sink to bottom) like the shopping
  // list — clearDoneLife() removes them. No more auto-delete on check.
  const items = getLife();
  const i = items.find(x => x.id === id);
  if (!i) return;
  i.done = !i.done;
  saveLife(items);
  renderLife();
}

function updateLife(id, text) {
  const items = getLife();
  const i = items.find(x => x.id === id);
  if (i) {
    const next = text.trim() || i.text;
    const clash = items.some(x => x.id !== id && lifeKey(x) === lifeKey({ ...i, text: next }));
    if (clash && !confirm(`"${next}" is already on this list. Keep the duplicate?`)) { renderLife(); return; }
    i.text = next; saveLife(items); renderLife();
  }
}

function delLife(id) {
  saveLife(getLife().filter(x => x.id !== id));
  renderLife();
}

function clearDoneLife() {
  // On All and Starred, checked items on checklist pages (packing etc.) are
  // left alone so one tap doesn't empty your packing lists. Open the page
  // itself to delete its checked items.
  const ui = lifeUI();
  const broad = ui.tab === 'all' || ui.tab === 'starred';
  const keep = i => !i.done || (broad && lifePage(i.cat) && lifePage(i.cat).check);
  const inScope = i => ui.tab === 'all' ? i.cat !== 'packing' : (ui.tab === 'starred' ? !!i.star : (i.cat || 'general') === ui.tab);
  const done = getLife().filter(i => inScope(i) && !keep(i)).length;
  if (!done) return;
  if (!confirm(`Clear ${done} completed item${done>1?'s':''}?`)) return;
  saveLife(getLife().filter(i => !inScope(i) || keep(i)));
  renderLife();
}

function resetLife() {
  // Unchecks everything in view and keeps every item. On All it unchecks
  // every item on every page.
  const ui = lifeUI();
  const items = getLife();
  items.forEach(i => {
    if (ui.tab === 'starred') { if (!i.star) return; }
    else if (ui.tab === 'all') { if (i.cat === 'packing') return; }
    else {
      if ((i.cat || 'general') !== ui.tab) return;
      if (ui.tab === 'packing' && i.list !== ui.list) return;
    }
    i.done = false;
  });
  saveLife(items);
  renderLife();
}

function addLifeList() {
  const name = (prompt('Name for the new packing list?') || '').trim();
  if (!name) return;
  const lists = getLifeLists();
  const id = 'pk-' + uid();
  lists.push({ id, name });
  saveLifeLists(lists);
  setLifeList(id);
}

function renameLifeList(id) {
  const lists = getLifeLists();
  const l = lists.find(x => x.id === id);
  if (!l) return;
  const name = (prompt('Rename list', l.name) || '').trim();
  if (!name) return;
  l.name = name;
  saveLifeLists(lists);
  renderLife();
}

function delLifeList(id) {
  const l = getLifeLists().find(x => x.id === id);
  if (!l) return;
  if (!confirm(`Delete the "${l.name}" list and all its items?`)) return;
  saveLifeLists(getLifeLists().filter(x => x.id !== id));
  saveLife(getLife().filter(i => i.list !== id));
  const u = lifeUI(); u.list = ''; saveLifeUI(u);
  renderLife();
}

// ─── SHOPPING LIST ────────────────────────────────────────────
// Fixed category set (not user-editable, unlike classes/habits) — keeps
// the add form simple and the grouping predictable across devices.
const SHOP_CATEGORIES = [
  { id: 'food',        label: 'Food & Groceries',     color: 'green',  icon: '<circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/>' },
  { id: 'toiletries',  label: 'Toiletries & Care',    color: 'blue',   icon: '<path d="M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7z"/>' },
  { id: 'household',   label: 'Household & Utilities', color: 'accent', icon: '<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>' },
  { id: 'electronics', label: 'Electronics & Tech',   color: 'purple', icon: '<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 14h3M1 9h3M1 14h3"/>' },
  { id: 'online',      label: 'Online Orders',        color: 'teal',   icon: '<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>' },
  { id: 'other',       label: 'Other',                color: 'muted',  icon: '<path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r="1.5"/>' },
];
function getShopping()  { return load('shoppingItems', []); }
function saveShopping(l) { save('shoppingItems', l); }

function renderShopCategorySelect() {
  const sel = $('shopCategory');
  if (!sel) return;
  sel.innerHTML = SHOP_CATEGORIES.map(c => `<option value="${c.id}">${esc(c.label)}</option>`).join('');
}

// Collapsed category groups are a view preference, not data — kept in
// memory only (resets on reload) so it doesn't need a synced storage key.
const collapsedShopCats = new Set();
function toggleShopCategoryGroup(catId) {
  if (collapsedShopCats.has(catId)) collapsedShopCats.delete(catId);
  else collapsedShopCats.add(catId);
  renderShopping();
}

function renderShopping() {
  const el = $('shoppingList');
  if (!el) return;
  const items = getShopping();
  if (!items.length) {
    el.innerHTML = `<div class="life-empty">Nothing to buy.</div>`;
    return;
  }
  el.innerHTML = '';
  SHOP_CATEGORIES.forEach(cat => {
    const inCat = items.filter(i => (i.category || 'other') === cat.id);
    if (!inCat.length) return;
    // Unchecked stay on top; checked items sink to the bottom, within each category.
    inCat.sort((a,b) => (a.done?1:0) - (b.done?1:0));
    const openCount = inCat.filter(i => !i.done).length;
    const collapsed = collapsedShopCats.has(cat.id);

    const group = document.createElement('div');
    group.className = 'shop-cat-group';
    group.innerHTML = `
      <div class="shop-cat-header" style="--cat-color:var(--${cat.color})" onclick="window.dash.toggleShopCategoryGroup('${cat.id}')">
        <svg class="shop-cat-icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${cat.icon}</svg>
        <span class="shop-cat-label">${esc(cat.label)}</span>
        <span class="shop-cat-count">${openCount}</span>
        <svg class="shop-cat-chev${collapsed ? ' collapsed' : ''}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>
      </div>
      <div class="shop-cat-items"${collapsed ? ' style="display:none"' : ''}></div>`;
    const itemsEl = group.querySelector('.shop-cat-items');
    inCat.forEach(item => {
      const div = document.createElement('div');
      div.className = 'shop-item' + (item.done ? ' done' : '');
      div.dataset.id = item.id;
      div.innerHTML = `
        <div class="shop-check${item.done?' checked':''}" onclick="window.dash.toggleShopping('${item.id}')"></div>
        <input class="shop-txt" value="${esc(item.text)}" onchange="window.dash.updateShopping('${item.id}',this.value)" onkeydown="if(event.key==='Enter')this.blur()"/>
        <button class="del-btn" onclick="window.dash.delShopping('${item.id}')">×</button>`;
      itemsEl.appendChild(div);
    });
    el.appendChild(group);
  });
  if (!el.children.length) el.innerHTML = `<div class="life-empty">Nothing to buy.</div>`;
}

function addShopping() {
  const inp = $('shopInput');
  const text = inp.value.trim();
  if (!text) return;
  const items = getShopping();
  const catSel = $('shopCategory');
  const category = (catSel && catSel.value) || 'other';
  items.unshift({ id: uid(), text, category, done: false, t: Date.now() });
  saveShopping(items);
  inp.value = '';
  renderShopping();
}

function toggleShopping(id) {
  const items = getShopping();
  const i = items.find(x => x.id === id);
  if (!i) return;
  i.done = !i.done;
  saveShopping(items);
  renderShopping();
}

function updateShopping(id, text) {
  const items = getShopping();
  const i = items.find(x => x.id === id);
  if (i) { i.text = text.trim() || i.text; saveShopping(items); renderShopping(); }
}

function delShopping(id) {
  saveShopping(getShopping().filter(x => x.id !== id));
  renderShopping();
}

function clearDoneShopping() {
  const done = getShopping().filter(i => i.done).length;
  if (!done) return;
  if (!confirm(`Clear ${done} checked item${done>1?'s':''}?`)) return;
  saveShopping(getShopping().filter(i => !i.done));
  renderShopping();
}

// ─── AGENDA ───────────────────────────────────────────────────
let agendaView = 'week';
let calYear, calMonth;

function switchAgendaView(view, el) {
  agendaView = view;
  $$('.agenda-tab').forEach(t => t.classList.remove('active'));
  el.classList.add('active');
  centerTab(el);
  renderAgenda();
  refreshTabbedBg('agenda');
  // Each agenda view keeps its own height — re-apply it for the new tab.
  if (window.blocks && window.blocks.applyTabHeight) window.blocks.applyTabHeight('agenda');
}

// Smoothly bring a tab into view within its scrollable strip
function centerTab(el) {
  const strip = el && el.closest('.agenda-tabs');
  if (!strip) return;
  const target = el.offsetLeft - (strip.clientWidth - el.offsetWidth) / 2;
  const max = strip.scrollWidth - strip.clientWidth;
  strip.scrollTo({ left: Math.max(0, Math.min(max, target)), behavior: 'smooth' });
}

// ─── DRAGGABLE TAB CAROUSEL ───────────────────────────────────
// Lets the agenda (and other) tab strips be scrubbed left↔right by
// dragging with a mouse/finger, with soft fade hints at the edges
// to signal there's more to scan. Touch already scrolls natively;
// this adds pointer-drag for the desktop phone-preview.
function initTabCarousel() {
  document.querySelectorAll('.agenda-tabs, .tabs, #currentlyTabs').forEach(setupDragScroll);
}

function setupDragScroll(el) {
  if (!el || el.__dragInit) return;
  el.__dragInit = true;

  const updateEdges = () => {
    const max = el.scrollWidth - el.clientWidth;
    el.classList.toggle('can-left',  el.scrollLeft > 2);
    el.classList.toggle('can-right', el.scrollLeft < max - 2);
  };

  let down = false, startX = 0, startScroll = 0, moved = false, captured = false, pid = null;

  el.addEventListener('pointerdown', (e) => {
    // ignore non-primary buttons
    if (e.button && e.button !== 0) return;
    // Touch (and pen) scroll the strip natively via overflow-x — leave them
    // alone so a tap reliably reaches the tab button underneath. Only mouse
    // gets the click-drag-to-scroll affordance.
    if (e.pointerType && e.pointerType !== 'mouse') return;
    down = true; moved = false; captured = false; pid = e.pointerId;
    startX = e.clientX; startScroll = el.scrollLeft;
  });

  el.addEventListener('pointermove', (e) => {
    if (!down) return;
    const dx = e.clientX - startX;
    // Only start an actual drag (and capture the pointer) once the cursor
    // has moved past a small threshold — a stationary press stays a click.
    if (!moved && Math.abs(dx) > 4) {
      moved = true;
      el.classList.add('dragging');
      try { el.setPointerCapture(pid); captured = true; } catch (_) {}
    }
    if (moved) {
      el.scrollLeft = startScroll - dx;
      updateEdges();
    }
  });

  const end = (e) => {
    if (!down) return;
    down = false;
    el.classList.remove('dragging');
    if (captured) { try { el.releasePointerCapture(pid); } catch (_) {} }
    captured = false;
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);

  // Swallow the click that ends a drag so we don't accidentally switch tabs.
  el.addEventListener('click', (e) => {
    if (moved) { e.preventDefault(); e.stopPropagation(); moved = false; }
  }, true);

  el.addEventListener('scroll', updateEdges, { passive: true });
  window.addEventListener('resize', updateEdges);
  updateEdges();
}

function renderAgenda() {
  if (agendaView === 'week')     renderWeekView();
  if (agendaView === 'tomorrow') renderTomorrow();
  if (agendaView === 'schedule') renderClassSchedule();
  if (agendaView === 'month')    renderMonthView();
  if (agendaView === 'events')   renderEventsView();
  if (agendaView === 'habits')   renderHabitHeat();
  $$('.agenda-body > div').forEach(d => d.style.display = 'none');
  const body = $(`agenda-${agendaView}`);
  if (body) body.style.display = '';
  // The 7-day strip shows the same tasks/events — keep it in step with
  // every agenda refresh (adds, deletes, cloud sync).
  if (window.daystrip && window.daystrip.render) window.daystrip.render();
}

// ─── SCHEDULE (Mon–Fri timetable) ────────────────────────────
function addScheduleBlock(classId) {
  const classes = getClasses();
  const c = classes.find(x => x.id === classId);
  if (!c) return;
  c.slots = c.slots || [];
  c.slots.push({ day: 'mon', start: '09:00', end: '10:15', room: '' });
  saveClasses(classes);
  renderClassesEdit();
  if (agendaView === 'schedule') renderClassSchedule();
}

function delScheduleBlock(classId, idx) {
  const classes = getClasses();
  const c = classes.find(x => x.id === classId);
  if (!c || !c.slots) return;
  c.slots.splice(idx, 1);
  saveClasses(classes);
  renderClassesEdit();
  if (agendaView === 'schedule') renderClassSchedule();
}

function updateScheduleBlock(classId, idx, field, value) {
  const classes = getClasses();
  const c = classes.find(x => x.id === classId);
  if (!c || !c.slots || !c.slots[idx]) return;
  c.slots[idx][field] = value;
  saveClasses(classes);
  if (agendaView === 'schedule') renderClassSchedule();
}

function renderClassSchedule() {
  const el = $('scheduleBody'); if (!el) return;
  const classes  = getClasses();
  const DAYS     = ['mon','tue','wed','thu','fri'];
  const DAY_LBLS = ['Mon','Tue','Wed','Thu','Fri'];

  // Collect all slots so we can compute the visible time window.
  const allSlots = [];
  classes.forEach(c => (c.slots || []).forEach(s => allSlots.push({ ...s, _class: c })));

  if (!allSlots.length) {
    el.innerHTML = `
      <div class="sched-empty">
        <div class="sched-empty-title">No class times set yet.</div>
        <div class="sched-empty-sub">Open <button class="btn-ghost" onclick="window.dash.openClassesModal()">Manage classes</button> and add a meeting time to each class.</div>
      </div>`;
    return;
  }

  const toMin = t => { const [h,m] = (t||'00:00').split(':').map(Number); return h*60 + (m||0); };
  const fmt   = t => {
    const [h,m] = (t||'00:00').split(':').map(Number);
    const ampm = h >= 12 ? 'p' : 'a';
    const hh = (h % 12) || 12;
    return m ? `${hh}:${String(m).padStart(2,'0')}${ampm}` : `${hh}${ampm}`;
  };

  let minMin =  9 * 60, maxMin = 17 * 60;
  allSlots.forEach(s => { minMin = Math.min(minMin, toMin(s.start)); maxMin = Math.max(maxMin, toMin(s.end)); });
  // pad and snap to whole hours
  const startHour = Math.max(0, Math.floor((minMin - 30) / 60));
  const endHour   = Math.min(24, Math.ceil ((maxMin + 30) / 60));
  const HOUR_PX   = 44;
  const totalPx   = (endHour - startHour) * HOUR_PX;
  const mToY      = m => (m - startHour * 60) / 60 * HOUR_PX;

  const now = new Date();
  const todayDayIdx = now.getDay() - 1; // mon=0
  const isWeekday   = todayDayIdx >= 0 && todayDayIdx <= 4;
  const nowMin      = now.getHours() * 60 + now.getMinutes();
  const nowInRange  = nowMin >= startHour*60 && nowMin <= endHour*60;

  // Time labels
  let hourLabels = '';
  let hourLines  = '';
  for (let h = startHour; h <= endHour; h++) {
    const y = (h - startHour) * HOUR_PX;
    const lbl = ((h % 12) || 12) + (h < 12 || h === 24 ? 'a' : 'p');
    hourLabels += `<div class="sched-hour-lbl" style="top:${y}px">${lbl}</div>`;
    if (h > startHour) hourLines += `<div class="sched-hour-line" style="top:${y}px"></div>`;
  }

  const cols = DAYS.map((day, i) => {
    const slots = allSlots.filter(s => s.day === day)
      .sort((a,b) => toMin(a.start) - toMin(b.start));
    const blocks = slots.map(s => {
      const top    = mToY(toMin(s.start));
      const height = Math.max(26, mToY(toMin(s.end)) - top);
      const c      = s._class;
      const name   = c.name.split(/[—–-]/)[0].trim();
      return `<div class="sched-block"
        style="top:${top}px;height:${height}px;background:${c.color}1a;border-left:3px solid ${c.color};color:${c.color}"
        title="${esc(c.name)} · ${s.start}–${s.end}${s.room?' · '+esc(s.room):''}">
        <div class="sched-block-name">${esc(name)}</div>
        <div class="sched-block-time">${fmt(s.start)}–${fmt(s.end)}${s.room?` · ${esc(s.room)}`:''}</div>
      </div>`;
    }).join('');
    const isToday = i === todayDayIdx;
    const nowLine = (isToday && nowInRange) ? `<div class="sched-now-line" style="top:${mToY(nowMin)}px"></div>` : '';
    return `<div class="sched-col${isToday?' today':''}">
      <div class="sched-col-head">${DAY_LBLS[i]}</div>
      <div class="sched-col-body" style="height:${totalPx}px">
        ${hourLines}
        ${nowLine}
        ${blocks}
      </div>
    </div>`;
  }).join('');

  el.innerHTML = `
    <div class="sched-grid">
      <div class="sched-time-col">
        <div class="sched-col-head">&nbsp;</div>
        <div class="sched-time-body" style="height:${totalPx}px">${hourLabels}</div>
      </div>
      ${cols}
    </div>
    <div class="sched-foot">
      <button class="btn-ghost" onclick="window.dash.openClassesModal()">Edit class times →</button>
    </div>
  `;
}

// ─── TOMORROW (evening tee-up) ───────────────────────
function tomorrowKey() {
  const d = new Date(); d.setHours(0,0,0,0); d.setDate(d.getDate() + 1);
  return dateKey(d);
}

function fmt12(t) {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  if (isNaN(h)) return '';
  return `${(h % 12) || 12}:${String(m || 0).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}
function renderTomorrow() {
  const el = $('tomorrowBody'); if (!el) return;
  const tKey = tomorrowKey();
  const tasks  = getTasks().filter(x => !x.done && x.dueDate === tKey);
  const events = getAllCalendarItems().filter(e => e.date === tKey);
  const items = [
    ...events.map(e => ({ kind: 'event', id: e.id, ek: e._kind, title: (e._kind === 'starred' ? '\u2605 ' : '') + e.label, time: e.start || '', sub: e._kind === 'starred' ? 'Important date' : (e._kind === 'feed' ? [e.cal || 'Calendar', e.tag].filter(Boolean).join(' · ') : 'Event'), color: (e.color && /^#[0-9a-f]{6}$/i.test(e.color)) ? e.color : (e.src === 'timetree' ? 'var(--tt-color)' : 'var(--accent)') })),
    ...tasks.map(x => { const c = x.classId ? getClass(x.classId) : null; return { kind: 'task', id: x.id, title: x.text, time: x.dueTime || '', sub: c ? c.name : (x.type ? x.type.charAt(0).toUpperCase() + x.type.slice(1) : ''), color: c ? c.color : '#9b8c78' }; }),
  ].sort((p, q) => (p.time ? 0 : 1) - (q.time ? 0 : 1) || p.time.localeCompare(q.time));
  el.innerHTML = `
    <div class="tmr-list">
      ${items.length ? items.map((it, i) => `
        <div class="tmr-row" style="--i:${i}">
          <div class="tmr-when">${it.time ? fmt12(it.time) : (it.kind === 'event' ? 'All day' : 'Due')}</div>
          <div class="tmr-main">
            <div class="tmr-title">${esc(it.title)}</div>
            ${it.sub ? `<div class="tmr-sub"><i class="tmr-dot" style="background:${it.color}"></i>${esc(it.sub)}</div>` : ''}
          </div>
          <div class="tmr-act">
            ${it.kind === 'task' ? `<button type="button" class="tmr-btn" title="Mark done" aria-label="Mark done" onclick="window.dash.toggleTask('${it.id}')"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg></button>` : ''}
            ${it.kind === 'task' ? `<button type="button" class="tmr-btn" title="Delete" aria-label="Delete" onclick="window.dash.delTask('${it.id}')">\u00d7</button>` : (it.ek === 'agenda' ? `<button type="button" class="tmr-btn" title="Delete" aria-label="Delete" onclick="window.dash.delAgendaEvent('${it.id}')">\u00d7</button>` : '')}
          </div>
        </div>`).join('') : `<div class="tmr-empty">Nothing planned for tomorrow yet.</div>`}
    </div>
    <div class="tmr-add">
      <input class="t-input" id="tmrNew" placeholder="Add something for tomorrow" onkeydown="if(event.key==='Enter')window.dash.addTomorrowItem('task')"/>
      <input class="t-input tmr-time" id="tmrTime" type="time" title="Time (optional)"/>
      <button class="btn-add" type="button" onclick="window.dash.addTomorrowItem('task')">Task</button>
      <button class="btn-add ghost" type="button" onclick="window.dash.addTomorrowItem('event')">Event</button>
    </div>`;
}

function addTomorrowItem(kind) {
  const inp = $('tmrNew'); const name = ((inp && inp.value) || '').trim();
  if (!name) return;
  const time = ($('tmrTime') && $('tmrTime').value) || '';
  if (kind === 'event') {
    const evs = getAgendaEvents(); const e = { id: uid(), label: name, date: tomorrowKey() };
    if (time) e.start = time;
    evs.push(e); saveAgendaEvents(evs);
  } else {
    const tasks = getTasks();
    const t = { id: uid(), text: name, dueDate: tomorrowKey(), type: '', classId: null, done: false, createdAt: Date.now() };
    if (time) t.dueTime = time;
    tasks.unshift(t); saveTasks(tasks);
  }
  renderTomorrow(); renderPlanner();
}

function addTomorrowTask() {
  const name = ($('tmrTaskName').value || '').trim();
  if (!name) return;
  const tasks = getTasks();
  tasks.unshift({
    id: uid(),
    text: name,
    dueDate: tomorrowKey(),
    type: '',
    classId: null,
    done: false,
    createdAt: Date.now(),
  });
  saveTasks(tasks);
  $('tmrTaskName').value = '';
  renderTomorrow(); renderPlanner();
}

function addTomorrowEvent() {
  const name = ($('tmrEventName').value || '').trim();
  if (!name) return;
  const evs = getAgendaEvents();
  const e = { id: uid(), label: name, date: tomorrowKey() };
  const start = $('tmrEventTime') ? $('tmrEventTime').value : '';
  if (start) e.start = start;
  evs.push(e);
  saveAgendaEvents(evs);
  $('tmrEventName').value = '';
  renderTomorrow();
}

function openTomorrow()  { agendaView = 'tomorrow'; $$('.agenda-tab').forEach(t => t.classList.remove('active')); document.querySelectorAll('.agenda-tab').forEach(b => { if ((b.textContent || '').trim() === 'Tomorrow') b.classList.add('active'); }); renderAgenda(); if (window.blocks && window.blocks.applyTabHeight) window.blocks.applyTabHeight('agenda'); }

function getWeekDates() {
  const today = new Date(); today.setHours(0,0,0,0);
  const start = new Date(today); start.setDate(today.getDate() - today.getDay());
  return Array.from({length:7}, (_,i) => { const d = new Date(start); d.setDate(start.getDate()+i); return d; });
}

/* Agenda has its OWN events (not stockpiled into "Important Dates"). 
   Important Dates are starred milestones. Agenda events are regular calendar items. */
function getAgendaEvents() { return load('agendaEvents', []); }
function saveAgendaEvents(e) { save('agendaEvents', e); }
function getStarredDates() { return load('importantDates', []); }
/* Synced calendars (Google + TimeTree). Written only by the "Sync calendar"
   GitHub Action into Firestore doc calendarFeed; firebase-sync pulls it into
   localStorage like any other doc. Read only here: it is deliberately NOT in
   SYNCED_KEYS, so the dashboard never pushes it back. */
function getFeed() { const f = load('calendarFeed', null); return (f && typeof f === 'object') ? f : { events: [] }; }
function getFeedEvents() {
  const evs = Array.isArray(getFeed().events) ? getFeed().events : [];
  // Shared TimeTree events say whose they are: "D: Gym" (Delan), "J: Work" (Jo).
  return evs.filter(e => e && e.date && e.label).map(e => ({
    ...e, _kind: 'feed',
    label: (e.src === 'timetree' && (e.who === 'D' || e.who === 'J')) ? `${e.who}: ${e.label}` : e.label,
  }));
}
// Chip class for any calendar item (starred / timetree / everything else).
function calChipCls(e) { return e._kind === 'starred' ? 'event' : (e.src === 'timetree' ? 'agenda-event tt' : 'agenda-event'); }
// Per-event color from a TimeTree label (whose event it is), as a CSS var.
// --cc is the dot color the Sky/Forest themes use for week chips.
function calChipStyle(e) {
  if (e.color && /^#[0-9a-f]{6}$/i.test(e.color)) return ` style="--tt-color:${e.color};--tt-dim:${e.color}24;--cc:${e.color}"`;
  return e.src === 'timetree' ? ` style="--cc:var(--tt-color)"` : '';
}
function getAllCalendarItems() {
  return [
    ...getFeedEvents(),
    ...getAgendaEvents().map(e => ({ ...e, _kind: 'agenda' })),
    ...getStarredDates().map(e => ({ ...e, _kind: 'starred' })),
  ];
}

function quickAddAgendaEvent() {
  const label = ($('agendaQuickLabel').value || '').trim();
  const date  = $('agendaQuickDate').value;
  if (!label || !date) return;
  const evs = getAgendaEvents();
  evs.push({ id: uid(), label, date });
  saveAgendaEvents(evs);
  $('agendaQuickLabel').value = '';
  $('agendaQuickDate').value  = '';
  renderAgenda();
}

function delAgendaEvent(id) {
  saveAgendaEvents(getAgendaEvents().filter(e => e.id !== id));
  renderAgenda();
}

function renderWeekView() {
  const strip = $('weekStrip'); if (!strip) return;
  const tasks = getTasks().filter(t => !t.done && t.dueDate);
  const items = getAllCalendarItems();
  const today = new Date(); today.setHours(0,0,0,0);
  const DAYS  = ['SUN','MON','TUE','WED','THU','FRI','SAT'];
  strip.innerHTML = '';
  getWeekDates().forEach((d, i) => {
    const dStr = dateKey(d);
    const isToday = d.getTime() === today.getTime();
    const isPast  = d < today;
    const dayTasks  = tasks.filter(t => t.dueDate === dStr);
    const dayEvents = items.filter(e => e.date === dStr)
      .sort((a,b) => (a.start || '').localeCompare(b.start || '')); // all-day first, then by time
    const div = document.createElement('div');
    div.className = `week-day${isToday?' today':''}${isPast?' past':''}`;
    div.innerHTML = `
      <div class="week-day-head">
        <span class="week-day-lbl">${DAYS[i]}</span>
        <span class="week-day-mon">${d.toLocaleDateString(undefined,{month:'short'})}</span>
        <span class="week-day-num">${d.getDate()}</span>
      </div>
      <div class="week-day-items${(dayTasks.length + dayEvents.length) ? '' : ' is-empty'}">
        ${dayTasks.slice(0,8).map(t => { const wc = t.classId ? getClass(t.classId) : null; return `<div class="week-chip ${getCategory(t.type)}" style="--cc:${wc ? wc.color : '#8a7c6b'}" title="${esc(t.text)}">${esc(t.text)}</div>`; }).join('')}
        ${dayEvents.slice(0,4).map(e => `<div class="week-chip ${calChipCls(e)}"${calChipStyle(e)} title="${esc(e.label)}${e.cal ? ' · ' + esc(e.cal) : ''}">${e._kind==='starred'?'★ ':''}${e.start?`${fmtTime(e.start)} · `:''}${esc(e.label)}</div>`).join('')}
      </div>`;
    strip.appendChild(div);
  });
}

function ensureCalDate() {
  if (calYear == null) { const n = new Date(); calYear = n.getFullYear(); calMonth = n.getMonth(); }
}

function calNavMonth(dir) {
  ensureCalDate();
  calMonth += dir;
  if (calMonth > 11) { calMonth = 0; calYear++; }
  if (calMonth < 0)  { calMonth = 11; calYear--; }
  renderMonthView();
}

// Month view. Each day shows its items in time order (all-day first, then
// by start time). When a day has more than fits, the last row is a "+N more"
// button; tapping it, or the day itself, opens the day sheet with the full,
// lined-up list (calDayItems / renderCalDaySheet below).
const CAL_CAT_COLOR = { school: 'var(--teal)', life: 'var(--green)', priority: 'var(--accent)', exam: 'var(--red)', essay: 'var(--purple)', default: 'var(--muted)' };
function calItemColor(it) {
  if (it.kind === 'task') return CAL_CAT_COLOR[getCategory(it.type)] || 'var(--muted)';
  if (it._kind === 'starred') return 'var(--purple)';
  if (it.color && /^#[0-9a-f]{6}$/i.test(it.color)) return it.color;
  return it.src === 'timetree' ? 'var(--tt-color)' : 'var(--blue)';
}
// Everything on one day, as one list: all-day items (starred dates, all-day
// events, due tasks) first, then timed events by start time.
function calDayItems(dStr, tasks, items) {
  tasks = tasks || getTasks().filter(t => t.dueDate && !t.done);
  items = items || getAllCalendarItems();
  const evs = items.filter(e => e.date === dStr).map(e => ({ ...e, kind: 'event' }));
  const tks = tasks.filter(t => t.dueDate === dStr).map(t => ({ id: t.id, label: t.text, kind: 'task', type: t.type, classId: t.classId }));
  const rank = it => it.start ? 3 : (it._kind === 'starred' ? 0 : it.kind === 'event' ? 1 : 2);
  return [...evs, ...tks].sort((x, y) => (rank(x) - rank(y)) || (x.start || '').localeCompare(y.start || '') || (x.end || '').localeCompare(y.end || ''));
}
function calChipHtml(it) {
  const cls = it.kind === 'task' ? getCategory(it.type) : calChipCls(it);
  const style = it.kind === 'task' ? '' : calChipStyle(it);
  const time = it.start ? `<span class="cal-chip-time">${fmtTime(it.start)}</span>` : '';
  return `<div class="cal-task-chip ${cls}${it.kind === 'task' ? ' is-task' : ''}"${style}>${time}${it._kind === 'starred' ? '★ ' : ''}${esc(it.label)}</div>`;
}

function renderMonthView() {
  ensureCalDate();
  const titleEl = $('monthTitle'); if (!titleEl) return;
  const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  titleEl.textContent = `${MONTHS[calMonth]} ${calYear}`;
  const tasks = getTasks().filter(t => t.dueDate && !t.done);
  const items = getAllCalendarItems();
  const firstDay = new Date(calYear, calMonth, 1);
  const lastDay  = new Date(calYear, calMonth+1, 0);
  const today    = new Date(); today.setHours(0,0,0,0);
  const todayBtn = $('calTodayBtn');
  if (todayBtn) todayBtn.hidden = (calYear === today.getFullYear() && calMonth === today.getMonth());
  // Phone cells are ~45px wide, so fewer rows fit.
  const cap = window.matchMedia('(max-width: 720px)').matches ? 3 : 4;
  const grid = $('calGrid'); grid.innerHTML = '';
  bindCalSwipe(grid);
  for (let i = 0; i < firstDay.getDay(); i++) {
    const prev = new Date(calYear, calMonth, -firstDay.getDay()+i+1);
    const c = document.createElement('div');
    c.className = 'cal-cell other-month';
    c.innerHTML = `<div class="cal-cell-num">${prev.getDate()}</div>`;
    grid.appendChild(c);
  }
  for (let d = 1; d <= lastDay.getDate(); d++) {
    const thisDate = new Date(calYear, calMonth, d);
    const dStr = dateKey(thisDate);
    const isToday = thisDate.getTime() === today.getTime();
    const isPast = thisDate < today;
    const dayItems = calDayItems(dStr, tasks, items);
    const c = document.createElement('div');
    c.className = `cal-cell${isToday ? ' today' : ''}${isPast ? ' past' : ''}${dayItems.length ? ' has-items' : ''}`;
    c.dataset.date = dStr;
    c.setAttribute('role', 'button');
    c.setAttribute('aria-label', `${MONTHS[calMonth]} ${d}${dayItems.length ? `, ${dayItems.length} item${dayItems.length > 1 ? 's' : ''}` : ''}`);
    c.onclick = (e) => { e.stopPropagation(); openCalDay(dStr); };
    const shown = dayItems.length > cap ? dayItems.slice(0, cap - 1) : dayItems;
    const moreN = dayItems.length - shown.length;
    let chips = shown.map(calChipHtml).join('');
    if (moreN) chips += `<button type="button" class="cal-more" title="See all ${dayItems.length}">+${moreN}<span class="cal-more-w"> more</span></button>`;
    c.innerHTML = `<div class="cal-cell-num"><span>${d}</span></div><div class="cal-cell-tasks">${chips}</div>`;
    grid.appendChild(c);
  }
  const total = firstDay.getDay() + lastDay.getDate();
  const trailing = (7 - (total % 7)) % 7;
  for (let i = 1; i <= trailing; i++) {
    const c = document.createElement('div');
    c.className = 'cal-cell other-month';
    c.innerHTML = `<div class="cal-cell-num">${i}</div>`;
    grid.appendChild(c);
  }
  if (calSheetDate) renderCalDaySheet();
}

function calGoToday() {
  const t = new Date(); calYear = t.getFullYear(); calMonth = t.getMonth();
  renderMonthView();
}

// Swipe left/right on the month grid to change months (phone).
function bindCalSwipe(grid) {
  if (grid._swipe) return; grid._swipe = 1;
  let x0 = null, y0 = 0;
  grid.addEventListener('touchstart', e => { const t = e.touches[0]; x0 = t.clientX; y0 = t.clientY; }, { passive: true });
  grid.addEventListener('touchend', e => {
    if (x0 === null) return;
    const t = e.changedTouches[0], dx = t.clientX - x0, dy = t.clientY - y0;
    x0 = null;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) calNavMonth(dx < 0 ? 1 : -1);
  }, { passive: true });
}

// ── Month day sheet: the full list for one day, lined up by time ──
let calSheetDate = null;
function openCalDay(dStr) {
  closeDayQuickAdd();
  calSheetDate = dStr;
  let ov = $('calDaySheet');
  if (!ov) {
    ov = document.createElement('div');
    ov.className = 'modal-overlay cal-sheet-overlay';
    ov.id = 'calDaySheet';
    ov.onclick = e => { if (e.target === ov) closeCalDay(); };
    ov.innerHTML = `<div class="modal cal-sheet" id="calDaySheetBody" role="dialog" aria-modal="true"></div>`;
    document.body.appendChild(ov);
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && calSheetDate && !document.querySelector('.cal-sheet input:focus')) closeCalDay(); });
  }
  renderCalDaySheet();
  ov.classList.add('open');
}
function closeCalDay() {
  calSheetDate = null;
  const ov = $('calDaySheet'); if (ov) ov.classList.remove('open');
}
function calSheetStep(dir) {
  if (!calSheetDate) return;
  const d = new Date(calSheetDate + 'T00:00:00'); d.setDate(d.getDate() + dir);
  calSheetDate = dateKey(d);
  // Keep the grid behind in step when stepping into another month.
  if (d.getFullYear() !== calYear || d.getMonth() !== calMonth) { calYear = d.getFullYear(); calMonth = d.getMonth(); renderMonthView(); }
  else renderCalDaySheet();
}
function calDuration(s, e) {
  const toM = t => { const [h, m] = t.split(':').map(Number); return h * 60 + (m || 0); };
  const n = toM(e) - toM(s); if (n <= 0) return '';
  const h = Math.floor(n / 60), m = n % 60;
  return h && m ? `${h} hr ${m} min` : h ? `${h} hr` : `${m} min`;
}
function renderCalDaySheet() {
  const body = $('calDaySheetBody'); if (!body || !calSheetDate) return;
  const dStr = calSheetDate;
  const d = new Date(dStr + 'T00:00:00');
  const today = new Date(); today.setHours(0,0,0,0);
  const diff = Math.round((d - today) / 86400000);
  const eyebrow = diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : diff === -1 ? 'Yesterday' : d.toLocaleDateString(undefined, { weekday: 'long' });
  const title = d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  const list = calDayItems(dStr);
  const classes = getClasses();
  const allDay = list.filter(it => !it.start), timed = list.filter(it => it.start);
  let lastEnd = '';
  const row = it => {
    const color = calItemColor(it);
    let time, sub = [];
    if (it.start) {
      time = `<span class="cds-start">${fmtTime(it.start)}</span>${it.end ? `<span class="cds-end">${fmtTime(it.end)}</span>` : ''}`;
      if (it.end) { const dur = calDuration(it.start, it.end); if (dur) sub.push(dur); }
    } else time = `<span class="cds-start cds-allday">${it.kind === 'task' ? 'Due' : 'All day'}</span>`;
    let overlap = false;
    if (it.start) { if (lastEnd && it.start < lastEnd) overlap = true; const end = it.end || it.start; if (end > lastEnd) lastEnd = end; }
    if (it.kind === 'task') {
      const c = it.classId && classes.find(x => x.id === it.classId);
      sub.push(c ? esc(c.name) : 'Task');
      if (it.type) sub.push(esc(it.type));
    } else if (it._kind === 'starred') sub.push('Important date');
    else if (it._kind === 'agenda') sub.push('Added here');
    else if (it.cal) sub.push(esc(it.cal));
    const action = it.kind === 'task'
      ? `<button type="button" class="cds-act cds-check" title="Mark done" aria-label="Mark done" onclick="event.stopPropagation();window.dash.toggleTask('${esc(it.id)}')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg></button>`
      : it._kind === 'agenda'
        ? `<button type="button" class="cds-act" title="Delete" aria-label="Delete" onclick="event.stopPropagation();window.dash.delAgendaEvent('${esc(it.id)}')">\u00d7</button>` : '';
    return `<div class="cds-row${it.kind === 'task' ? ' task' : ''}" style="--c:${color}">
      <div class="cds-time">${time}</div>
      <div class="cds-bar"></div>
      <div class="cds-main">
        <div class="cds-label">${it._kind === 'starred' ? '★ ' : ''}${esc(it.label)}</div>
        <div class="cds-sub">${sub.join(' · ')}${overlap ? ' <span class="cds-overlap">overlaps</span>' : ''}</div>
      </div>
      ${action}
    </div>`;
  };
  const n = list.length;
  body.innerHTML = `
    <div class="cds-head">
      <button type="button" class="icon-btn cds-nav" title="Previous day" aria-label="Previous day" onclick="window.dash.calSheetStep(-1)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg></button>
      <div class="cds-titles">
        <div class="cds-eyebrow">${esc(eyebrow)}${n ? ` · ${n} item${n > 1 ? 's' : ''}` : ''}</div>
        <div class="cds-title">${esc(title)}</div>
      </div>
      <button type="button" class="icon-btn cds-nav" title="Next day" aria-label="Next day" onclick="window.dash.calSheetStep(1)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg></button>
      <button type="button" class="modal-close" title="Close" aria-label="Close" onclick="window.dash.closeCalDay()"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
    </div>
    <div class="cds-list">
      ${n ? '' : `<div class="cds-empty">Nothing planned yet.</div>`}
      ${allDay.length ? `<div class="cds-group">${allDay.map(row).join('')}</div>` : ''}
      ${timed.length ? `<div class="cds-group">${timed.map(row).join('')}</div>` : ''}
    </div>
    <div class="cds-add">
      <input class="t-input" id="cdsLabel" placeholder="Add an event…" onkeydown="if(event.key==='Enter')window.dash.calSheetAdd()"/>
      <div class="cds-add-row">
        <input class="t-input" type="time" id="cdsStart" title="Start (optional)" aria-label="Start time"/>
        <span>–</span>
        <input class="t-input" type="time" id="cdsEnd" title="End (optional)" aria-label="End time"/>
        <button type="button" class="btn-add" onclick="window.dash.calSheetAdd()">Add</button>
      </div>
      ${window.daystrip ? `<button type="button" class="cds-timeline" onclick="window.dash.calSheetTimeline()">Open timeline view</button>` : ''}
    </div>`;
}
function calSheetAdd() {
  const label = ($('cdsLabel') ? $('cdsLabel').value : '').trim();
  if (!label || !calSheetDate) { const i = $('cdsLabel'); if (i) i.focus(); return; }
  const start = $('cdsStart').value, end = $('cdsEnd').value;
  const e = { id: uid(), label, date: calSheetDate };
  if (start) { e.start = start; if (end) e.end = end; }
  const evs = getAgendaEvents(); evs.push(e); saveAgendaEvents(evs);
  renderAgenda();
  renderCalDaySheet();
}
function calSheetTimeline() {
  const d = calSheetDate; closeCalDay();
  if (d && window.daystrip) window.daystrip.openDay(d);
}

// Month view: click a day → small anchored form (label + optional times)
// instead of the old prompt(), so events can be time-blocked.
function quickAddToDay(dateStr, ev) {
  closeDayQuickAdd();
  const menu = document.createElement('div');
  menu.className = 'status-menu due-menu day-quick-add';
  menu.id = 'dayQuickAdd';
  menu.onclick = e => e.stopPropagation();
  const dt = new Date(dateStr + 'T00:00:00');
  const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  menu.innerHTML = `
    <div class="due-menu-title">New event · ${MONTHS[dt.getMonth()]} ${dt.getDate()}</div>
    <input class="t-input" id="dqaLabel" placeholder="Event name…"
           onkeydown="if(event.key==='Enter')window.dash.submitDayQuickAdd('${dateStr}')"/>
    <div class="dqa-time-row">
      <input class="t-input" type="time" id="dqaStart" title="Start (optional)"/>
      <span>–</span>
      <input class="t-input" type="time" id="dqaEnd" title="End (optional)"/>
    </div>
    <div class="due-menu-actions">
      <button class="btn-ghost" onclick="window.dash.closeDayQuickAdd()">Cancel</button>
      <button class="btn-add" onclick="window.dash.submitDayQuickAdd('${dateStr}')">Add</button>
    </div>`;
  document.body.appendChild(menu);

  const anchor = ev && ev.currentTarget ? ev.currentTarget : document.querySelector(`.cal-cell[data-date="${dateStr}"]`);
  const r = anchor ? anchor.getBoundingClientRect() : { left: innerWidth/2, bottom: innerHeight/2, top: innerHeight/2 };
  const mw = menu.offsetWidth, mh = menu.offsetHeight;
  let left = r.left;
  if (left + mw > window.innerWidth - 8) left = window.innerWidth - mw - 8;
  let top = r.bottom + 6;
  if (top + mh > window.innerHeight - 8) top = r.top - mh - 6;
  menu.style.left = Math.max(8, left) + 'px';
  menu.style.top  = Math.max(8, top) + 'px';
  requestAnimationFrame(() => menu.classList.add('open'));
  setTimeout(() => {
    document.addEventListener('click', closeDayQuickAdd, { once: true });
    const inp = $('dqaLabel'); if (inp) inp.focus();
  }, 0);
}

function closeDayQuickAdd() {
  const m = document.getElementById('dayQuickAdd');
  if (m) m.remove();
}

function submitDayQuickAdd(dateStr) {
  const label = ($('dqaLabel') ? $('dqaLabel').value : '').trim();
  if (!label) return;
  const start = $('dqaStart') ? $('dqaStart').value : '';
  const end   = $('dqaEnd')   ? $('dqaEnd').value   : '';
  closeDayQuickAdd();
  const evs = getAgendaEvents();
  const e = { id: uid(), label, date: dateStr };
  if (start) { e.start = start; if (end) e.end = end; }
  evs.push(e);
  saveAgendaEvents(evs);
  renderAgenda();
}

function renderEventsView() {
  const el = $('eventsBody'); if (!el) return;
  const items = getAllCalendarItems()
    .map(d => ({ ...d, _t: new Date(d.date+'T00:00:00').getTime() }))
    .sort((a,b) => (a._t - b._t) || (a.start || '').localeCompare(b.start || ''));
  const today = new Date(); today.setHours(0,0,0,0);
  const upcoming = items.filter(e => new Date(e.date+'T00:00:00') >= today);
  if (!upcoming.length) { el.innerHTML = `<div class="empty">No upcoming events. Click a day in Month view to add one.</div>`; return; }
  const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const feed = getFeed();
  let synced = '';
  if (feed.updated) {
    const u = new Date(feed.updated);
    const sameDay = u.toDateString() === new Date().toDateString();
    synced = `<div class="feed-synced">Calendars synced ${sameDay ? '' : u.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ', '}${u.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}${(feed.errors || []).length ? ` <span class="feed-warn" title="${esc(feed.errors.join(' '))}">· one calendar didn't update</span>` : ''}</div>`;
  }
  el.innerHTML = synced + upcoming.map(e => {
    const diff = Math.round((new Date(e.date+'T00:00:00') - today) / 86400000);
    let cls, label;
    if (diff === 0)      { cls='today'; label='Today'; }
    else if (diff === 1) { cls='soon';  label='Tomorrow'; }
    else if (diff <= 30) { cls='soon';  label=`In ${diff}d`; }
    else                 { cls='far';   label=`${Math.round(diff/30)} mo`; }
    const dt = new Date(e.date+'T00:00:00');
    const delAction = e._kind === 'agenda'
      ? `<button class="del-btn" style="opacity:1" onclick="window.dash.delAgendaEvent('${e.id}')">×</button>`
      : e._kind === 'feed'
        ? `<span class="agenda-event-source feed${e.src === 'timetree' ? ' tt' : ''}"${calChipStyle(e)} title="From ${esc(e.src === 'timetree' ? 'TimeTree' : 'Google Calendar')}">${esc(e.tag || e.cal || '')}</span>`
        : `<span class="agenda-event-source" title="From Important Dates">★</span>`;
    return `<div class="date-item">
      <span class="dbadge ${cls}">${label}</span>
      <span class="date-lbl">${esc(e.label)}</span>
      ${e.start ? `<span class="event-time-chip">${fmtTime(e.start)}${e.end ? '–' + fmtTime(e.end) : ''}</span>` : ''}
      <span style="font-size:0.7rem;color:var(--muted)">${MONTHS[dt.getMonth()]} ${dt.getDate()}</span>
      ${delAction}
    </div>`;
  }).join('');
}

function toggleHabitDay(id, ds) {
  const hist = getHabitHistory();
  if (!hist[ds]) hist[ds] = {};
  hist[ds][id] = !hist[ds][id];
  saveHabitHistory(hist);
  renderHabits(); renderHabitHeat(ds + '|' + id);
}
function renderHabitHeat(popKey) {
  const el = $('habitsBody'); if (!el) return;
  const habits = getHabits();
  const hist = getHabitHistory();
  const today = new Date(); today.setHours(0,0,0,0);
  const todayStrV = todayStr();
  const NAMES = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  const weekDates = getWeekDates();
  if (!habits.length) { el.innerHTML = `<div class="empty">Add some habits to track them here.</div>`; return; }
  const CHECK = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
  el.innerHTML = `<div class="hh-grid${popKey ? ' no-enter' : ''}">
    <span class="hh-corner"></span>
    ${weekDates.map(d => `<span class="hh-day${dateKey(d) === todayStrV ? ' is-today' : ''}">${NAMES[d.getDay()]}</span>`).join('')}
    ${habits.map((h, r) => {
      const hc = habitColorFor(h);
      return `<span class="hh-name" style="--i:${r}"><i style="background:${hc}"></i>${esc(h.label)}</span>` + weekDates.map((d, c) => {
        const ds = dateKey(d);
        const done = !!(hist[ds] && hist[ds][h.id]);
        const future = d > today;
        const pop = popKey === ds + '|' + h.id ? ' pop' : '';
        return `<button type="button" class="hh-cell${done ? ' done' : ''}${future ? ' future' : ''}${pop}" style="--hc:${hc};--i:${r + c}" ${future ? 'disabled' : ''} title="${esc(h.label)}, ${ds}" aria-pressed="${done}" onclick="window.dash.toggleHabitDay('${h.id}','${ds}')">${done ? CHECK : ''}</button>`;
      }).join('');
    }).join('')}
  </div>`;
}

// ─── IMPORTANT DATES ──────────────────────────────────────────
function renderDates() {
  const el = $('datesList');
  const dates = load('importantDates', []);
  if (!dates.length) { el.innerHTML = `<div class="empty">No starred dates yet — birthdays, exams, trips.</div>`; return; }
  const today = new Date(); today.setHours(0,0,0,0);
  el.innerHTML = '';
  [...dates]
    .map(d => ({ ...d, _t: new Date(d.date+'T00:00:00').getTime() }))
    .sort((a,b) => a._t - b._t)
    .forEach(d => {
      const diff = Math.round((new Date(d.date+'T00:00:00') - today) / 86400000);
      let cls, label;
      if (diff === 0)      { cls='today'; }
      else if (diff < 0)   { cls='past'; }
      else if (diff <= 30) { cls='soon'; }
      else                 { cls='far'; }
      label = new Date(d.date + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' }).toUpperCase();
      const div = document.createElement('div');
      div.className = 'date-item';
      div.innerHTML = `
        <span class="dbadge ${cls}">${label}</span>
        <span class="date-lbl">${esc(d.label)}</span>
        ${d.start ? `<span class="event-time-chip">${fmtTime(d.start)}${d.end ? '–' + fmtTime(d.end) : ''}</span>` : ''}
        <button class="del-btn" onclick="window.dash.delDate('${d.id}')">×</button>`;
      el.appendChild(div);
    });
}

// The "+ time" toggle under the Important Dates inputs reveals optional
// start/end fields. No time = an all-day event (the old behavior).
function toggleDateTimeRow() {
  const row = $('dateTimeRow');
  const btn = $('dateTimeToggle');
  if (!row) return;
  const open = row.style.display !== 'none';
  row.style.display = open ? 'none' : '';
  if (open) { $('dateStart').value = ''; $('dateEnd').value = ''; }
  if (btn) btn.textContent = open ? '+ time' : '× all-day';
}

function addDate() {
  const label = $('dateLabel').value.trim();
  const date  = $('dateDate').value;
  if (!label || !date) return;
  const dates = load('importantDates', []);
  const start = $('dateStart') ? $('dateStart').value : '';
  const end   = $('dateEnd')   ? $('dateEnd').value   : '';
  const ev = { id: uid(), label, date };
  if (start) { ev.start = start; if (end) ev.end = end; }
  dates.push(ev);
  save('importantDates', dates);
  $('dateLabel').value = ''; $('dateDate').value = '';
  if ($('dateStart')) $('dateStart').value = '';
  if ($('dateEnd'))   $('dateEnd').value = '';
  const row = $('dateTimeRow');
  if (row && row.style.display !== 'none') toggleDateTimeRow();
  renderDates(); renderAgenda();
}
function delDate(id) {
  save('importantDates', load('importantDates', []).filter(d => d.id !== id));
  renderDates(); renderAgenda();
}

// ─── GOALS ────────────────────────────────────────────────────
// A goal: {id, text, pct, next?, focus?, parentId?, upd}
//  - next      the very next physical step (shown under the goal)
//  - focus     the one goal that also leads the Today view
//  - parentId  a goal one scope up (week -> quarter -> year) this slice feeds
//  - upd       last time anything moved, used to flag stuck goals
// Progress is derived when it can be: from tasks tagged with goalId, else
// from the average of child goals, else the manual percent.
let goalScope = 'year';
const GOAL_SCOPES = ['year', 'quarter', 'week'];
const GOAL_PARENT_SCOPE = { quarter: 'year', week: 'quarter' };
function getGoals() { return load('goals', { year: [], quarter: [], week: [] }); }
function saveGoals(g) { save('goals', g); }

function goalsFlat(all) {
  return GOAL_SCOPES.flatMap(sc => (all[sc] || []).map(g => ({ g, scope: sc })));
}
function findGoal(all, id) {
  for (const sc of GOAL_SCOPES) {
    const g = (all[sc] || []).find(x => x.id === id);
    if (g) return { g, scope: sc };
  }
  return null;
}
function goalTaskStats(id) {
  const open = load('plannerTasks', []).filter(t => t.goalId === id).length;
  const done = getTaskLog().filter(e => e.goalId === id).length;
  return { open, done, total: open + done };
}
function goalEff(g, all, depth) {
  const st = goalTaskStats(g.id);
  if (st.total) return { pct: Math.round(st.done / st.total * 100), auto: `${st.done}/${st.total} tasks` };
  if ((depth || 0) < 3) {
    const kids = goalsFlat(all).filter(x => x.g.parentId === g.id);
    if (kids.length) {
      const sum = kids.reduce((n, k) => n + goalEff(k.g, all, (depth || 0) + 1).pct, 0);
      return { pct: Math.round(sum / kids.length), auto: `${kids.length} sub-goal${kids.length > 1 ? 's' : ''}` };
    }
  }
  return { pct: Math.min(100, +g.pct || 0), auto: '' };
}
const GOAL_STUCK_DAYS = { week: 5, quarter: 14, year: 30 };
function goalStuckDays(g, scope) {
  if (!g.upd || (+g.pct || 0) >= 100) return 0;
  const days = Math.floor((Date.now() - g.upd) / 86400000);
  return days >= GOAL_STUCK_DAYS[scope] ? days : 0;
}
function touchGoal(id) {
  const all = getGoals(), hit = findGoal(all, id);
  if (!hit) return;
  hit.g.upd = Date.now();
  saveGoals(all);
}
// Goals made before this existed get a starting stamp so "stuck" counts from now.
function normalizeGoals() {
  const all = getGoals();
  let changed = false;
  goalsFlat(all).forEach(({ g }) => { if (!g.upd) { g.upd = Date.now(); changed = true; } });
  if (changed) saveGoals(all);
}

function switchGoalScope(scope, el) {
  goalScope = scope;
  $$('.goals-tab').forEach(t => t.classList.remove('active'));
  el.classList.add('active');
  renderGoals();
  refreshTabbedBg('goals');
}

// Which row has an inline editor open: {id, mode:'next'|'task'}
let goalEdit = null;

function renderGoalParentSelect(all) {
  const sel = $('goalParent');
  if (!sel) return;
  const ps = GOAL_PARENT_SCOPE[goalScope];
  if (!ps) { sel.style.display = 'none'; sel.innerHTML = ''; return; }
  const taken = new Set((all[goalScope] || []).map(g => g.parentId).filter(Boolean));
  const opts = (all[ps] || []).filter(g => !taken.has(g.id));
  sel.style.display = '';
  const cur = sel.value;
  sel.innerHTML = `<option value="">${ps === 'year' ? 'Link to a year goal' : 'Link to a quarter goal'}</option>` +
    opts.map(g => `<option value="${g.id}">${esc(g.text.length > 38 ? g.text.slice(0, 36) + '…' : g.text)}</option>`).join('');
  if (opts.some(g => g.id === cur)) sel.value = cur;
}

function renderGoals() {
  normalizeGoals();
  const all = getGoals();
  renderGoalParentSelect(all);
  const goals = all[goalScope] || [];
  const el = $('goalsList');
  if (!goals.length) { el.innerHTML = `<div class="empty">No goals for this stretch yet. Add one, then give it a next step.</div>`; return; }
  el.innerHTML = goals.map(g => {
    const eff = goalEff(g, all);
    const pct = eff.pct;
    const full = pct >= 100;
    const parent = g.parentId ? (findGoal(all, g.parentId) || {}).g : null;
    const stuck = goalStuckDays(g, goalScope);
    const st = goalTaskStats(g.id);
    const editing = goalEdit && goalEdit.id === g.id ? goalEdit.mode : null;
    const nextLine = editing === 'next'
      ? `<input class="t-input goal-inline" id="goalInline" placeholder="The very next step" value="${esc(g.next || '')}" onkeydown="window.dash.goalInlineKey(event)" onblur="window.dash.saveGoalInline('${g.id}',this)"/>`
      : `<div class="goal-next${g.next ? '' : ' empty-next'}" onclick="window.dash.editGoal('${g.id}','next')" title="Edit next step">${g.next ? `<b>Next</b> ${esc(g.next)}` : '+ add a next step'}</div>`;
    const taskLine = editing === 'task'
      ? `<input class="t-input goal-inline" id="goalInline" placeholder="Task for this goal" onkeydown="window.dash.goalInlineKey(event)" onblur="window.dash.saveGoalInline('${g.id}',this)"/>`
      : '';
    return `<div class="goal-item${g.focus ? ' focus' : ''}${stuck ? ' stuck' : ''}">
      <div class="goal-pct${full?' full':''}" onclick="window.dash.cycleGoal('${g.id}')" title="${eff.auto ? 'Calculated from ' + eff.auto : 'Click to increment'}">${pct}%</div>
      <div class="goal-body">
        <div class="goal-txt">${esc(g.text)}</div>
        ${parent ? `<div class="goal-parent">↑ ${esc(parent.text)}</div>` : ''}
        ${nextLine}
        ${taskLine}
        <div class="goal-bar"><div class="goal-bar-fill${full?' full':''}" style="width:${Math.min(100,pct)}%"></div></div>
        <div class="goal-meta">
          ${eff.auto ? `<span class="goal-chip">${esc(eff.auto)}</span>` : ''}
          ${stuck ? `<span class="goal-chip warn" title="No movement for ${stuck} days">stuck ${stuck}d</span>` : ''}
          <button class="goal-mini" onclick="window.dash.editGoal('${g.id}','task')" title="Add a task that counts toward this goal">+ task</button>
          <button class="goal-mini${g.focus ? ' on' : ''}" onclick="window.dash.toggleGoalFocus('${g.id}')" title="Focus goal, shown first in Today">${g.focus ? '★ focus' : '☆ focus'}</button>
        </div>
      </div>
      <button class="del-btn" onclick="window.dash.delGoal('${g.id}')">×</button>
    </div>`;
  }).join('');
  if (goalEdit) { const i = $('goalInline'); if (i && document.activeElement !== i) i.focus(); }
}

function cycleGoal(id) {
  const all = getGoals();
  const hit = findGoal(all, id);
  if (!hit) return;
  if (goalEff(hit.g, all).auto) return;       // derived from tasks / sub-goals
  hit.g.pct = ((+hit.g.pct || 0) + 25) % 125;
  hit.g.upd = Date.now();
  saveGoals(all);
  renderGoals();
}
function addGoal() {
  const parentId = ($('goalParent') && $('goalParent').value) || '';
  let text = $('goalInput').value.trim();
  const all = getGoals();
  if (!text && parentId) { const par = findGoal(all, parentId); if (par) text = par.g.text; }
  if (!text) return;
  if (!all[goalScope]) all[goalScope] = [];
  const g = { id: uid(), text, pct: 0, upd: Date.now() };
  if (parentId) g.parentId = parentId;
  all[goalScope].push(g);
  saveGoals(all);
  $('goalInput').value = '';
  if ($('goalParent')) $('goalParent').value = '';
  renderGoals();
}
function delGoal(id) {
  const all = getGoals();
  GOAL_SCOPES.forEach(sc => { all[sc] = (all[sc] || []).filter(x => x.id !== id); });
  // children and tasks keep working, they just lose their parent
  goalsFlat(all).forEach(({ g }) => { if (g.parentId === id) delete g.parentId; });
  saveGoals(all);
  const ts = load('plannerTasks', []);
  if (ts.some(t => t.goalId === id)) { ts.forEach(t => { if (t.goalId === id) delete t.goalId; }); saveTasks(ts); renderPlanner(); }
  renderGoals();
}
function setGoalNext(id, text) {
  const all = getGoals(), hit = findGoal(all, id);
  if (!hit) return;
  hit.g.next = text.trim();
  hit.g.upd = Date.now();
  saveGoals(all);
}
function toggleGoalFocus(id) {
  const all = getGoals();
  const hit = findGoal(all, id);
  if (!hit) return;
  const on = !hit.g.focus;
  goalsFlat(all).forEach(({ g }) => { if (g.focus) delete g.focus; });   // only one focus goal
  if (on) hit.g.focus = true;
  saveGoals(all);
  renderGoals();
}
function getFocusGoal() {
  const hit = goalsFlat(getGoals()).find(x => x.g.focus);
  return hit ? { ...hit.g, scope: hit.scope, pct: goalEff(hit.g, getGoals()).pct } : null;
}
function editGoal(id, mode) { goalEdit = { id, mode }; renderGoals(); }
function goalInlineKey(e) {
  if (e.key === 'Enter') e.target.blur();
  else if (e.key === 'Escape') { e.target.dataset.cancel = '1'; e.target.blur(); }
}
function saveGoalInline(id, input) {
  const mode = goalEdit && goalEdit.mode;
  const val = input.value.trim();
  const cancelled = input.dataset.cancel === '1';
  goalEdit = null;
  if (!cancelled && mode === 'next') setGoalNext(id, val);
  if (!cancelled && mode === 'task' && val) {
    const all = getGoals(), hit = findGoal(all, id);
    const tasks = getTasks();
    tasks.unshift({ id: uid(), text: val, dueDate: null, dueTime: null, type: '', classId: null, done: false, status: 'todo', repeat: '', goalId: id, createdAt: Date.now() });
    saveTasks(tasks);
    if (hit) { hit.g.upd = Date.now(); saveGoals(all); }
    renderPlanner(); renderAgenda();
  }
  renderGoals();
}
// Used by the Today weekly review: goals that moved this week vs. ones gone quiet.
function getGoalReview() {
  const all = getGoals();
  const weekAgo = Date.now() - 7 * 86400000;
  return goalsFlat(all).filter(x => (+x.g.pct || 0) < 100 || x.g.upd > weekAgo).map(({ g, scope }) => ({
    id: g.id, text: g.text, scope, next: g.next || '', focus: !!g.focus,
    pct: goalEff(g, all).pct, moved: !!g.upd && g.upd > weekAgo, stuck: goalStuckDays(g, scope),
  }));
}

// ─── CURRENTLY CAROUSEL ───────────────────────────────────────
const CUR_KINDS = {
  reading:  { tag:'NOW READING',  icon:'book',    label:'Reading',  placeholder:'Add a book' },
  watching: { tag:'NOW WATCHING', icon:'film',    label:'Watching', placeholder:'Add a show' },
  playing:  { tag:'NOW PLAYING',  icon:'gamepad', label:'Playing',  placeholder:'Add a game' },
};

let curKind = 'reading';
let curIdx = 0;

function renderCurrentlyTabs() {
  const tabs = $('currentlyTabs');
  if (!tabs) return;
  tabs.innerHTML = '';
  Object.entries(CUR_KINDS).forEach(([key, meta]) => {
    const b = document.createElement('button');
    b.className = 'tab cur-tab' + (curKind === key ? ' active' : '');
    b.innerHTML = `<span class="cur-tab-icon">${ICONS[meta.icon]}</span><span>${meta.label}</span>`;
    b.onclick = e => switchCurKind(key, e.currentTarget);
    tabs.appendChild(b);
  });
}

function getCurrentlyAll() {
  const raw = load('currently', null);
  if (raw && !Array.isArray(raw.reading)) {
    const migrated = { reading: [], watching: [], playing: [] };
    ['reading','watching','playing'].forEach(k => {
      if (raw[k]) migrated[k].push(raw[k]);
    });
    save('currently', migrated);
    return migrated;
  }
  return raw || { reading: [], watching: [], playing: [] };
}
function saveCurrentlyAll(c) { save('currently', c); }

function switchCurKind(kind, el) {
  curKind = kind;
  curIdx = 0;
  curPanel = '';
  $$('.cur-tab').forEach(t => t.classList.remove('active'));
  if (el) el.classList.add('active');
  renderCurrently();
  refreshTabbedBg('currently');
}

// The widget carousel only shows what you're actively on — entries marked
// 'queued' (via the Library page) wait there instead of cluttering the
// carousel. filter() keeps object references, so edits write through.
function curVisible(all) {
  return (all[curKind] || []).filter(i => i.status !== 'queued');
}

// Floating-cover layout (polish.css). curPanel: '' | 'track' | 'add'.
let curPanel = '';
const CUR_UNITS = {
  reading:  { unit: 'Page',    plural: 'pages',    step: 1 },
  watching: { unit: 'Episode', plural: 'episodes', step: 1 },
  playing:  { unit: 'Progress', plural: '',        step: 5, percent: true },
};
const CF_ICON = {
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>',
  plus:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  prev:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>',
  next:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>',
  x:     '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
};

// Works out progress for an entry. Reading / watching count pages / episodes
// (cur of total); playing is a plain percent. Older entries that only have a
// percent still show it.
function curProgressInfo(item, kind) {
  const u = CUR_UNITS[kind];
  if (u.percent) {
    const pct = Math.max(0, Math.min(100, Math.round(+item.progress || 0)));
    return { pct, done: pct >= 100, summary: pct ? `${pct}% complete` : 'Not started', calc: pct >= 100 ? 'Finished' : `${100 - pct}% left to go` };
  }
  const cur = Math.max(0, +item.cur || 0), total = Math.max(0, +item.total || 0);
  if (total > 0) {
    const pct = Math.min(100, Math.round((cur / total) * 100));
    const left = Math.max(0, total - cur);
    const one = u.plural.slice(0, -1);
    return { pct, done: cur >= total, summary: `${u.unit} ${cur} of ${total} · ${pct}%`,
      calc: cur >= total ? `Finished, all ${total} ${u.plural}` : `${pct}% done · ${left} ${left === 1 ? one : u.plural} left` };
  }
  if (item.progress != null && !cur) return { pct: +item.progress, done: +item.progress >= 100, summary: `${item.progress}%`, calc: `Add the total ${u.plural} to count them` };
  return { pct: 0, done: false, summary: cur ? `${u.unit} ${cur}` : 'Not started', calc: `Add the total ${u.plural} to see your percent` };
}

function curAddRow(meta) {
  return `<div class="cf-addrow">
      <input id="curAddInput" placeholder="${esc(meta.placeholder)}" aria-label="${esc(meta.placeholder)}"
             onkeydown="if(event.key==='Enter')window.dash.curAddSubmit();if(event.key==='Escape')window.dash.curSetPanel('')"/>
      <button class="cf-pill" type="button" onclick="window.dash.curAddSubmit()">Add</button>
      ${curPanel === 'add' ? `<button class="cf-ic" type="button" onclick="window.dash.curSetPanel('')" aria-label="Cancel" title="Cancel">${CF_ICON.x}</button>` : ''}
    </div>`;
}

function renderCurrently() {
  const all = getCurrentlyAll();
  const items = curVisible(all);
  const meta = CUR_KINDS[curKind];
  const wrap = $('currentlyCarousel');
  if (!wrap) return;
  if (!items.length) {
    wrap.innerHTML = `<div class="cur-empty">${ICONS[meta.icon]}<div>nothing in your ${curKind} queue.<br>add one below.</div></div>${curAddRow(meta)}`;
    renderCurDots(0, 0);
    if ($('curPrev')) $('curPrev').disabled = true;
    if ($('curNext')) $('curNext').disabled = true;
    return;
  }
  if (curIdx >= items.length) curIdx = items.length - 1;
  if (curIdx < 0) curIdx = 0;
  const item = items[curIdx];
  const u = CUR_UNITS[curKind];
  const p = curProgressInfo(item, curKind);
  const many = items.length > 1;

  const actions = curPanel === 'add' ? curAddRow(meta) : `
      <div class="cf-actions">
        <button class="cf-pill" type="button" onclick="window.dash.curSetPanel('track')" aria-expanded="${curPanel === 'track'}">Track progress</button>
        <button class="cf-ic" type="button" onclick="window.dash.finishCur()" aria-label="Mark finished" title="Mark finished">${CF_ICON.check}</button>
        <button class="cf-ic" type="button" onclick="window.dash.curSetPanel('add')" aria-label="Add a title" title="Add a title">${CF_ICON.plus}</button>
        <span class="cf-sp"></span>
        <button class="cf-ic" type="button" onclick="window.dash.curPrev()" aria-label="Previous" title="Previous" ${many ? '' : 'disabled'}>${CF_ICON.prev}</button>
        <button class="cf-ic" type="button" onclick="window.dash.curNext()" aria-label="Next" title="Next" ${many ? '' : 'disabled'}>${CF_ICON.next}</button>
      </div>`;

  const pop = curPanel !== 'track' ? '' : `
    <div class="cf-pop" role="dialog" aria-label="Track progress">
      <div class="cf-pop-h"><span>Track progress</span><button type="button" onclick="window.dash.curSetPanel('')" aria-label="Close">×</button></div>
      ${u.percent ? `
      <div class="cf-row"><label for="cfCur">Progress</label>
        <button class="cf-step" type="button" onclick="window.dash.curStep(-1)" aria-label="Back ${u.step} percent">−</button>
        <input id="cfCur" type="number" min="0" max="100" inputmode="numeric" value="${p.pct}" onchange="window.dash.curSetProgress(this.value)"/>
        <button class="cf-step" type="button" onclick="window.dash.curStep(1)" aria-label="Forward ${u.step} percent">+</button>
        <span>%</span></div>` : `
      <div class="cf-row"><label for="cfCur">${u.unit}</label>
        <button class="cf-step" type="button" onclick="window.dash.curStep(-1)" aria-label="Back one">−</button>
        <input id="cfCur" type="number" min="0" inputmode="numeric" value="${+item.cur || 0}" onchange="window.dash.curSetProgress(this.value, null)"/>
        <button class="cf-step" type="button" onclick="window.dash.curStep(1)" aria-label="Forward one">+</button></div>
      <div class="cf-row"><label for="cfTotal">Out of</label>
        <input id="cfTotal" type="number" min="0" inputmode="numeric" value="${+item.total || ''}" style="width:96px" onchange="window.dash.curSetProgress(null, this.value)"/>
        <span>${u.plural}</span></div>`}
      <div class="cf-quick">
        <button type="button" onclick="window.dash.curResetProgress()">Start over</button>
        <button type="button" onclick="window.dash.curCompleteProgress()">Mark finished</button>
      </div>
      <div class="cf-calc">${esc(p.calc)}</div>
    </div>`;

  wrap.innerHTML = `
    <div class="cf">
      <div class="cf-cover" onclick="window.dash.pickCurImage()" title="Change cover">
        ${coverOf(item) ? `<img src="${coverOf(item)}" alt="">` : `<span>Add<br>cover</span>`}
      </div>
      <div class="cf-body">
        <div class="cf-tag">${meta.tag} · ${curIdx + 1} of ${items.length}${p.done ? '<span class="cf-badge">Finished</span>' : ''}</div>
        <input class="cur-title" value="${esc(item.title||'')}" placeholder="Title" aria-label="Title"
               oninput="window.dash.updateCur('title',this.value)"/>
        <input class="cur-sub" value="${esc(item.sub||'')}" aria-label="${curKind==='reading'?'Author':'Details'}" placeholder="${curKind==='reading'?'Author':curKind==='watching'?'Season / studio':'Platform / studio'}"
               oninput="window.dash.updateCur('sub',this.value)"/>
        <div class="cf-prog"><div class="cf-bar"><i style="width:${p.pct}%"></i></div><span>${esc(p.summary)}</span></div>
        ${actions}
      </div>
      ${pop}
    </div>`;

  renderCurDots(curIdx, items.length);
  if ($('curPrev')) $('curPrev').disabled = !many;
  if ($('curNext')) $('curNext').disabled = !many;
  if (curPanel === 'add') { const i = $('curAddInput'); if (i) i.focus(); }
}

function curSetPanel(p) {
  curPanel = (curPanel === p) ? '' : p;
  renderCurrently();
}
function curAddSubmit() {
  const i = $('curAddInput');
  const v = i ? i.value.trim() : '';
  if (!v) return;
  curPanel = '';
  curAdd(v);
}
function curSetProgress(curVal, totalVal) {
  const all = getCurrentlyAll();
  const item = curVisible(all)[curIdx];
  if (!item) return;
  const u = CUR_UNITS[curKind];
  if (u.percent) {
    const n = parseInt(curVal, 10);
    item.progress = Math.max(0, Math.min(100, isNaN(n) ? 0 : n));
  } else {
    let cur = curVal == null ? (+item.cur || 0) : parseInt(curVal, 10);
    let total = totalVal == null ? (+item.total || 0) : parseInt(totalVal, 10);
    cur = Math.max(0, isNaN(cur) ? 0 : cur);
    total = Math.max(0, isNaN(total) ? 0 : total);
    if (total > 0) cur = Math.min(cur, total);
    item.cur = cur;
    item.total = total || null;
    item.progress = total > 0 ? Math.round((cur / total) * 100) : (cur ? item.progress : null);
  }
  saveCurrentlyAll(all);
  renderCurrently();
}
function curStep(dir) {
  const item = curVisible(getCurrentlyAll())[curIdx];
  if (!item) return;
  const u = CUR_UNITS[curKind];
  if (u.percent) curSetProgress((+item.progress || 0) + dir * u.step);
  else curSetProgress((+item.cur || 0) + dir * u.step, null);
}
function curResetProgress() {
  if (CUR_UNITS[curKind].percent) curSetProgress(0);
  else curSetProgress(0, null);
}
function curCompleteProgress() {
  const item = curVisible(getCurrentlyAll())[curIdx];
  if (!item) return;
  if (CUR_UNITS[curKind].percent) curSetProgress(100);
  else if (+item.total > 0) curSetProgress(item.total, null);
  else {
    const all = getCurrentlyAll();
    const it = curVisible(all)[curIdx];
    it.progress = 100;
    saveCurrentlyAll(all);
    renderCurrently();
  }
}

function renderCurDots(active, total) {
  const dots = $('curDots');
  if (!total) { dots.innerHTML = ''; return; }
  dots.innerHTML = Array.from({length: total}, (_, i) =>
    `<button class="carousel-dot${i===active?' active':''}" onclick="window.dash.curGoTo(${i})" aria-label="Item ${i+1}"></button>`
  ).join('');
}

function curPrev() {
  const items = curVisible(getCurrentlyAll());
  if (items.length <= 1) return;
  curIdx = (curIdx - 1 + items.length) % items.length;
  curPanel = '';
  renderCurrently();
}
function curNext() {
  const items = curVisible(getCurrentlyAll());
  if (items.length <= 1) return;
  curIdx = (curIdx + 1) % items.length;
  curPanel = '';
  renderCurrently();
}
function curGoTo(i) { curIdx = i; renderCurrently(); }

function curAdd(given) {
  const meta = CUR_KINDS[curKind];
  const title = (typeof given === 'string') ? given : prompt(meta.placeholder);
  if (!title) return;
  const all = getCurrentlyAll();
  all[curKind] = all[curKind] || [];
  all[curKind].unshift({ id: uid(), title: title.trim(), sub: '', img: null, progress: null, startedAt: Date.now() });
  saveCurrentlyAll(all);
  curIdx = 0;
  renderCurrently();
}

function updateCur(field, value) {
  const all = getCurrentlyAll();
  const item = curVisible(all)[curIdx];
  if (!item) return;
  item[field] = value;
  saveCurrentlyAll(all);
}

function cycleCurProgress() {
  const all = getCurrentlyAll();
  const item = curVisible(all)[curIdx];
  if (!item) return;
  const cur = item.progress;
  if (cur == null) item.progress = 25;
  else if (cur < 100) item.progress = Math.min(100, cur + 25);
  else item.progress = null;
  saveCurrentlyAll(all);
  renderCurrently();
}

function finishCur() {
  const all = getCurrentlyAll();
  const item = curVisible(all)[curIdx];
  if (!item) return;
  if (!confirm(`Mark "${item.title}" as finished?`)) return;
  const archive = load('currentlyArchive', []);
  const copy = { ...item, kind: curKind, finishedAt: Date.now() };
  delete copy.status;
  archive.unshift(copy);
  save('currentlyArchive', archive.slice(0, 200));
  all[curKind].splice(all[curKind].indexOf(item), 1);
  saveCurrentlyAll(all);
  const left = curVisible(all).length;
  if (curIdx >= left) curIdx = Math.max(0, left - 1);
  renderCurrently();
}

function pickCurImage() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*,.heic,.heif,.avif';
  input.onchange = e => {
    const file = e.target.files && e.target.files[0];
    if (file) compressImage(file, 1400, dataUrl => {
      const all = getCurrentlyAll();
      const item = curVisible(all)[curIdx];
      if (!item) return;
      // Covers live in IndexedDB (see migrateCovers), not in localStorage.
      if (!item.id) { item.img = dataUrl; saveCurrentlyAll(all); renderCurrently(); return; }
      dashStore.set('cover:' + item.id, dataUrl).then(() => {
        if (item.img) { delete item.img; saveCurrentlyAll(all); }
        renderCurrently();
      });
    });
  };
  input.click();
}

// ─── IMAGE UTILITIES ──────────────────────────────────────────
function compressImage(file, maxDim, cb) {
  // Animated GIFs (and anything we can't redraw) pass through untouched.
  if (file.type === 'image/gif') {
    const r = new FileReader();
    r.onload = e => cb(e.target.result);
    r.readAsDataURL(file);
    return;
  }
  const reader = new FileReader();
  reader.onload = e => {
    const raw = e.target.result;
    const img = new Image();
    // If the browser can't decode the format (e.g. some HEIC), keep the
    // original data URL so the upload still "takes" rather than silently failing.
    img.onerror = () => cb(raw);
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        let w = img.width, h = img.height;
        // Only downscale; if the source is smaller than maxDim, keep it sharp.
        let ratio = Math.min(1, maxDim / Math.max(w, h));
        // CANVAS AREA CEILING — the real reason big Unsplash photos "won't
        // upload". Browsers cap a single canvas's area (Safari/iOS at
        // ~16.78 M px²); a full-res 6000×4000 download is 24 MP and blows
        // past it, so drawImage/toDataURL silently yields a BLANK image and
        // we save nothing visible. Clamp total area under that ceiling (with
        // headroom) so the photo actually renders. This caps every caller.
        const MAX_AREA = 14000000; // px² — safely under the 16.78M Safari limit
        const scaledArea = (w * ratio) * (h * ratio);
        if (scaledArea > MAX_AREA) ratio *= Math.sqrt(MAX_AREA / scaledArea);
        w = Math.max(1, Math.round(w * ratio)); h = Math.max(1, Math.round(h * ratio));
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, w, h);
        // PNG keeps every pixel sharp when the source is reasonably small;
        // for bigger images we use high-quality JPEG (IndexedDB has the room).
        const area = w * h;
        const useJpeg = area > 1000 * 1000;
        cb(useJpeg ? canvas.toDataURL('image/jpeg', 0.95) : canvas.toDataURL('image/png'));
      } catch (err) {
        cb(raw);
      }
    };
    img.src = raw;
  };
  reader.readAsDataURL(file);
}
/* CSS can't hold a multi-MB data URL: assigning one to a custom property or
   background-image is SILENTLY dropped by Chrome (oversized inline style
   value), so big photos "upload" but never render. Convert the stored data
   URL to a short blob: object URL — those work in CSS at any size. Cache one
   live URL per logical key and revoke the old one when the source changes. */
const _cssObjUrls = {};
function dataUrlToBlob(d) {
  const comma = d.indexOf(',');
  const head = d.slice(0, comma), body = d.slice(comma + 1);
  const mime = (head.match(/data:([^;]+)/) || [])[1] || 'image/jpeg';
  if (!/;base64/i.test(head)) return new Blob([decodeURIComponent(body)], { type: mime });
  const bin = atob(body);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}
function cssUrl(key, dataUrl) {
  const slot = _cssObjUrls[key];
  if (!dataUrl) {
    if (slot) { try { URL.revokeObjectURL(slot.url); } catch (e) {} delete _cssObjUrls[key]; }
    return null;
  }
  if (slot && slot.src === dataUrl) return slot.url;
  if (slot) { try { URL.revokeObjectURL(slot.url); } catch (e) {} }
  let url;
  try { url = URL.createObjectURL(dataUrlToBlob(dataUrl)); }
  catch (e) { url = dataUrl; } // tiny images still work inline as a fallback
  _cssObjUrls[key] = { url, src: dataUrl };
  return url;
}
/* Photos used to be saved very large (page background up to ~4600px, card
   photos 3000px). A decoded 4600x3000 photo is ~55MB of memory, and on iPhone
   that pushed the page past its memory budget, so Safari dropped photos and
   cards while scrolling and redrew them a moment later (the blank flash).
   These caps are still sharper than any screen shows them, zoom included. */
const IMG_CAPS = { pageBg: 3200, sideRailBg: 3200, notesBg: 3200, cardimg: 2400 };
function capFor(key) {
  if (IMG_CAPS[key]) return IMG_CAPS[key];
  if (key.startsWith('cardimg:')) return IMG_CAPS.cardimg;
  return 0;
}
// Re-encode a stored data URL so its longest side is at most maxDim.
// Resolves to the smaller data URL, or null when it is already small enough.
function shrinkDataUrl(dataUrl, maxDim) {
  return new Promise((resolve) => {
    const m = /^data:image\/(jpeg|jpg|png|webp);/i.exec(dataUrl || '');
    if (!m) return resolve(null); // GIFs and anything unusual stay as they are
    const img = new Image();
    img.onerror = () => resolve(null);
    img.onload = () => {
      try {
        const w0 = img.naturalWidth, h0 = img.naturalHeight;
        const ratio = maxDim / Math.max(w0, h0);
        if (!(ratio < 1)) return resolve(null);
        const w = Math.max(1, Math.round(w0 * ratio)), h = Math.max(1, Math.round(h0 * ratio));
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, w, h);
        const out = m[1].toLowerCase() === 'png' ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.92);
        canvas.width = canvas.height = 0; // free the bitmap right away (iOS)
        resolve(out && out.length > 32 ? out : null);
      } catch (e) { resolve(null); }
    };
    img.src = dataUrl;
  });
}
// Cover art used to be saved inside the 'currently' lists in localStorage.
// A few 1400px covers fill Safari's ~5 MB localStorage quota, and after that
// EVERY save on the device fails silently (settings, dark mode, tasks: they
// look changed, then revert on the next open). Covers now live in IndexedDB
// under 'cover:<id>'; this moves any old ones out on each load.
function coverOf(item) {
  if (!item) return '';
  return (item.id && dashStore.getCached('cover:' + item.id)) || item.img || '';
}
async function migrateCovers() {
  try { await dashStore.ready; } catch (e) { return; }
  const moveAll = async (list) => {
    let moved = false;
    for (const it of list) {
      if (!it || !it.id || !it.img) continue;
      try { await dashStore.setStrict('cover:' + it.id, it.img); } catch (e) { continue; }
      delete it.img; moved = true;
    }
    return moved;
  };
  const cur = load('currently', null);
  if (cur && typeof cur === 'object') {
    let moved = false;
    for (const k of Object.keys(cur)) if (Array.isArray(cur[k]) && await moveAll(cur[k])) moved = true;
    if (moved) save('currently', cur);
  }
  const arch = load('currentlyArchive', null);
  if (Array.isArray(arch) && await moveAll(arch)) save('currentlyArchive', arch);
}
migrateCovers();

// One time per device: shrink photos saved before the caps existed. Runs a few
// seconds after load, one photo at a time, so it never slows the first paint.
async function shrinkStoredImages() {
  const FLAG = 'imgShrunk_v1';
  try { if (localStorage.getItem(FLAG)) return; } catch (e) { return; }
  try { await dashStore.ready; } catch (e) {}
  let changed = 0;
  for (const [key, val] of dashStore.entries()) {
    const cap = capFor(key);
    if (!cap || typeof val !== 'string') continue;
    const smaller = await shrinkDataUrl(val, cap);
    if (smaller && dashStore.getCached(key) === val) { await dashStore.set(key, smaller); changed++; }
  }
  try { localStorage.setItem(FLAG, '1'); } catch (e) {}
  if (changed) {
    applyAllCardBgs();
    window.dispatchEvent(new CustomEvent('dash:images-shrunk'));
  }
}
setTimeout(() => { shrinkStoredImages().catch(() => {}); }, 5000);

/* Wait (up to `ms`) until the photos on screen are decoded, so the loading
   screen lifts onto finished cards instead of photos popping in after. */
function whenDecoded(ms) {
  const jobs = [];
  document.querySelectorAll('img.card-bg-img, .x-photo-img img').forEach((img) => {
    if (img.src && img.decode) jobs.push(img.decode().catch(() => {}));
  });
  const page = dashStore.getCached('pageBg');
  if (page) {
    const im = new Image();
    im.src = cssUrl('pageBg', page); // same URL tweaks.js uses, so this warms it
    if (im.decode) jobs.push(im.decode().catch(() => {}));
  }
  if (!jobs.length) return Promise.resolve();
  return Promise.race([Promise.all(jobs), new Promise((r) => setTimeout(r, ms || 1500))]);
}
window.dashImg = { compressImage, cssUrl, whenDecoded, cover: coverOf };

// ─── PER-CARD BACKGROUNDS ─────────────────────────────────────
/* Each .card with [data-card-id] gets its own optional bg image,
   stored as cardBg::<id>:  { img, intensity, posX, posY, zoom }
   - intensity: 10-100  (opacity of the image layer behind the scrim)
   - posX/posY: 0-100   (object-position percentages)
   - zoom:     100-400  (scale of the image — 100 = cover) */

const CARD_BG_DEFAULTS = { intensity: 100, posX: 50, posY: 50, zoom: 100 };

/* Some cards have sub-tabs (Currently → reading/watching/playing, Planner →
   class filter, Agenda → view, Goals → scope). We let users save a DIFFERENT
   background per sub-tab — the storage key becomes `cardBg::<id>::<tab>` when
   a tab is active, otherwise plain `cardBg::<id>`. */

function currentTabFor(id) {
  if (id === 'currently') return curKind;            // reading | watching | playing
  if (id === 'planner')   return activeTab;          // all | class:xxx | priority
  if (id === 'agenda')    return agendaView;         // week | tomorrow | schedule | month | events | habits
  if (id === 'goals')     return goalScope;          // year | quarter | week
  return null;
}

function tabLabelFor(id, tab) {
  if (!tab) return '';
  if (id === 'currently') return ({reading:'Reading',watching:'Watching',playing:'Playing'})[tab] || tab;
  if (id === 'planner') {
    if (tab === 'all') return 'All tasks';
    if (tab === 'week') return 'This Week';
    if (tab === 'priority') return 'Priority';
    if (tab.startsWith('class:')) {
      const c = getClass(tab.slice(6));
      return c ? c.name.split(/[—–-]/)[0].trim() : 'Class';
    }
    return tab;
  }
  if (id === 'agenda') return ({week:'This Week',tomorrow:'Tomorrow',schedule:'Schedule',month:'Month',events:'Events',habits:'Habits'})[tab] || tab;
  if (id === 'goals')  return ({year:'Year',quarter:'Quarter',week:'Week'})[tab] || tab;
  return tab;
}

function bgKeyFor(id) {
  const tab = currentTabFor(id);
  return tab ? `cardBg::${id}::${tab}` : `cardBg::${id}`;
}

function getCardBg(id) { return load(bgKeyFor(id), null); }
// The image itself lives in IndexedDB (large quota); the localStorage config
// only carries metadata + a hasImg flag.
function cardImgKey(id) { return 'cardimg:' + bgKeyFor(id); }
function getCardImg(id)  { return window.dashStore.getCached(cardImgKey(id)); }
function cardHasImg(id)  { const c = getCardBg(id); return !!(c && c.hasImg && getCardImg(id)); }
function saveCardBg(id, val) {
  const key = bgKeyFor(id);
  if (val) save(key, val);
  else localStorage.removeItem(key);
}
function applyAllCardBgs() {
  $$('[data-card-id]').forEach(el => applyCardBg(el));
}

/* Re-apply a tabbed card's bg + popover state after the user switches sub-tab,
   so each tab can have its own image. Triggered by switchTab/switchCurKind/etc. */
function refreshTabbedBg(id) {
  const el = document.querySelector(`[data-card-id="${id}"]`);
  if (!el) return;
  applyCardBg(el);
  ensureCardBgUI(id);
}

/* Cards whose original look is the full photo keep it; everything else defaults to the banner. */
const FULL_PHOTO_CARDS = ['pomodoro', 'clock', 'currently', 'habits'];
function defaultLookFor(id) { return (FULL_PHOTO_CARDS.includes(id) || String(id).startsWith('next-')) ? 'full' : 'banner'; }

function applyCardBg(el) {
  const id = el.dataset.cardId;
  const cfg = getCardBg(id);
  const isCard = el.classList.contains('card');
  const imgSrc = (cfg && cfg.hasImg && !cfg.off) ? getCardImg(id) : null;
  let layer = el.querySelector(':scope > .card-bg-layer');
  // Dark card works with or without a photo.
  if (isCard && cfg && cfg.dark) el.setAttribute('data-card-dark', '1'); else el.removeAttribute('data-card-dark');
  if (cfg && imgSrc) {
    if (!layer) {
      layer = document.createElement('div');
      layer.className = 'card-bg-layer';
      const img = document.createElement('img');
      img.className = 'card-bg-img';
      img.alt = '';
      layer.appendChild(img);
      el.insertBefore(layer, el.firstChild);
    }
    const img = layer.querySelector('img');
    // A blob URL, not the data URL itself: Safari keeps one decoded copy per
    // URL and doesn't have to re-parse a multi-MB string on every re-apply.
    const url = cssUrl(cardImgKey(id), imgSrc) || imgSrc;
    if (img.src !== url) img.src = url;
    const intensity = cfg.intensity ?? CARD_BG_DEFAULTS.intensity;
    const posX = cfg.posX ?? CARD_BG_DEFAULTS.posX;
    const posY = cfg.posY ?? CARD_BG_DEFAULTS.posY;
    const zoom = cfg.zoom ?? CARD_BG_DEFAULTS.zoom;
    img.style.objectPosition = `${posX}% ${posY}%`;
    img.style.transform = `scale(${zoom / 100})`;
    img.style.transformOrigin = `${posX}% ${posY}%`;
    layer.style.opacity = String(intensity / 100);
    el.setAttribute('data-has-bg', '1');
    if (isCard) {
      // How the photo and the card text share the space: banner (default), sheet, or glass.
      const lk = cfg.look || defaultLookFor(id);
      el.setAttribute('data-bg-look', lk);
      el.style.setProperty('--bg-dim', String((cfg.dim ?? (lk === 'full' ? 0 : 25)) / 100));
      measureBgStrip(el);
      watchBgStrip(el);
    }
  } else {
    if (layer) layer.remove();
    el.removeAttribute('data-has-bg');
    el.removeAttribute('data-bg-look');
    el.style.removeProperty('--bg-dim');
    el.style.removeProperty('--bg-strip-h');
  }
}

/* Banner look: the photo strip ends just under the card's title row. */
function measureBgStrip(el) {
  if (el.getAttribute('data-bg-look') !== 'banner') return;
  const scale = el.querySelector(':scope > .block-scale') || el;
  // Cards with a big headline number (Practicum hours) keep that number inside the photo too.
  const hd = scale.querySelector('.x-hr-top') || [...scale.children].find(c => c.matches('.sec-label-row, .x-head, .planner-head, .sec-label, .card-head'));
  // Life's filter chips sit fully inside the photo, on the solid line that ends it.
  const shelf = scale.querySelector(':scope > .life-tabs');
  let h = 78;
  if (shelf && shelf.offsetHeight) {
    const er = el.getBoundingClientRect(), sr = shelf.getBoundingClientRect();
    const z = el.offsetWidth ? er.width / el.offsetWidth : 1;
    h = Math.max(78, (sr.bottom - er.top) / z);
  } else if (hd) {
    const er = el.getBoundingClientRect(), hr = hd.getBoundingClientRect();
    const z = el.offsetWidth ? er.width / el.offsetWidth : 1;
    h = Math.max(78, (hr.bottom - er.top) / z + (hd.matches('.x-hr-top') ? 18 : 16));
  }
  el.style.setProperty('--bg-strip-h', Math.round(h) + 'px');
}
const bgWatched = new WeakSet();
function watchBgStrip(el) {
  if (bgWatched.has(el) || typeof ResizeObserver === 'undefined') return;
  bgWatched.add(el);
  new ResizeObserver(() => measureBgStrip(el)).observe(el);
}

/* Look settings (style, dimming, dark card, photo on/off) live in the same cardBg config. */
function setCardLook(id, prop, value) {
  const cur = getCardBg(id) || { ...CARD_BG_DEFAULTS };
  cur[prop] = value;
  saveCardBg(id, cur);
  const el = document.querySelector(`[data-card-id="${id}"]`);
  if (el) applyCardBg(el);
  const lbl = document.querySelector(`.card-bg-popover[data-card-id="${id}"] [data-prop-label="dim"]`);
  if (prop === 'dim' && lbl) lbl.textContent = Math.round(value) + '%';
  else ensureCardBgUI(id);
}
function setCardPhotoOn(id, on) {
  if (on && !cardHasImg(id)) { pickCardImage(id); return; }
  setCardLook(id, 'off', !on);
}

function pickCardImage(id) {
  const input = document.createElement('input');
  input.type = 'file'; input.accept = 'image/*,.heic,.heif,.avif';
  input.onchange = e => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    compressImage(file, IMG_CAPS.cardimg, dataUrl => {
      const cur = getCardBg(id) || { ...CARD_BG_DEFAULTS };
      cur.hasImg = true; cur.off = false;
      delete cur.img;
      window.dashStore.set(cardImgKey(id), dataUrl);
      saveCardBg(id, cur);
      const el = document.querySelector(`[data-card-id="${id}"]`);
      if (el) applyCardBg(el);
      ensureCardBgUI(id);
    });
  };
  input.click();
}

function setCardBgProp(id, prop, value) {
  const cur = getCardBg(id);
  if (!cur || !cardHasImg(id)) return;
  cur[prop] = +value;
  saveCardBg(id, cur);
  const el = document.querySelector(`[data-card-id="${id}"]`);
  if (el) applyCardBg(el);
  // update value label in popover live
  const pop = document.querySelector(`.card-bg-popover[data-card-id="${id}"]`);
  if (pop) {
    const lbl = pop.querySelector(`[data-prop-label="${prop}"]`);
    if (lbl) lbl.textContent = Math.round(cur[prop]) + (prop === 'zoom' ? '%' : '%');
  }
}

function resetCardBgPosition(id) {
  const cur = getCardBg(id);
  if (!cur || !cardHasImg(id)) return;
  cur.posX = 50; cur.posY = 50; cur.zoom = 100;
  saveCardBg(id, cur);
  const el = document.querySelector(`[data-card-id="${id}"]`);
  if (el) applyCardBg(el);
  ensureCardBgUI(id);
}

function clearCardBg(id) {
  cssUrl(cardImgKey(id), null); // release the old photo's blob URL
  window.dashStore.del(cardImgKey(id));
  const prevCfg = getCardBg(id);
  saveCardBg(id, prevCfg && prevCfg.dark ? { dark: true } : null);
  const el = document.querySelector(`[data-card-id="${id}"]`);
  if (el) applyCardBg(el);
  ensureCardBgUI(id);
  // also turn off reposition mode
  if (el) el.classList.remove('reposition-mode');
}

function toggleCardBgPopover(id) {
  $$('.card-bg-popover.open').forEach(p => { if (p.dataset.cardId !== id) p.classList.remove('open'); });
  $$('.card.reposition-mode, .header-card.reposition-mode').forEach(c => {
    if (c.dataset.cardId !== id) c.classList.remove('reposition-mode');
  });
  const pop = document.querySelector(`.card-bg-popover[data-card-id="${id}"]`);
  if (!pop) return;
  const willOpen = !pop.classList.contains('open');
  if (willOpen) {
    ensureCardBgUI(id);          // fill content first so we can measure it
    positionCardBgPopover(id);   // anchor to the button, flipping at edges
    pop.classList.add('open');
  } else {
    pop.classList.remove('open');
  }
  ensureCardBgUI(id);
}

/* Anchor the (body-mounted, fixed) popover just below its card's bg button,
   keeping it fully on-screen no matter how small the card is. */
function positionCardBgPopover(id) {
  const pop = document.querySelector(`.card-bg-popover[data-card-id="${id}"]`);
  const card = document.querySelector(`[data-card-id="${id}"]`);
  if (!pop || !card) return;
  const btn = card.querySelector(':scope > .card-bg-btn');
  const anchor = btn || card;
  const r = anchor.getBoundingClientRect();
  // Measure off-screen-safe: it's display:flex once .open, but we measure pre-open.
  const prevDisp = pop.style.display;
  pop.style.visibility = 'hidden';
  pop.style.display = 'flex';
  const pw = pop.offsetWidth, ph = pop.offsetHeight;
  pop.style.display = prevDisp;
  pop.style.visibility = '';
  const M = 8;
  // Right-align the popover to the button, clamp into the viewport.
  let left = r.right - pw;
  if (left + pw > window.innerWidth - M) left = window.innerWidth - pw - M;
  if (left < M) left = M;
  // Below the button by default; flip above if it would overflow the bottom.
  let top = r.bottom + 6;
  if (top + ph > window.innerHeight - M) {
    const above = r.top - ph - 6;
    top = above >= M ? above : Math.max(M, window.innerHeight - ph - M);
  }
  pop.style.left = left + 'px';
  pop.style.top = top + 'px';
}

function toggleRepositionMode(id) {
  const el = document.querySelector(`[data-card-id="${id}"]`);
  if (!el) return;
  el.classList.toggle('reposition-mode');
  ensureCardBgUI(id);
}

function ensureCardBgUI(id) {
  const pop = document.querySelector(`.card-bg-popover[data-card-id="${id}"]`);
  if (!pop) return;
  const cur = getCardBg(id);
  const has = cardHasImg(id);
  const imgSrc = has ? getCardImg(id) : null;
  const cardEl = document.querySelector(`[data-card-id="${id}"]`);
  const reposActive = cardEl && cardEl.classList.contains('reposition-mode');
  const intensity = (cur && cur.intensity != null) ? cur.intensity : CARD_BG_DEFAULTS.intensity;
  const posX = (cur && cur.posX != null) ? cur.posX : CARD_BG_DEFAULTS.posX;
  const posY = (cur && cur.posY != null) ? cur.posY : CARD_BG_DEFAULTS.posY;
  const zoom = (cur && cur.zoom != null) ? cur.zoom : CARD_BG_DEFAULTS.zoom;

  const tab = currentTabFor(id);
  const tabLabel = tabLabelFor(id, tab);
  const tabChip = tab ? `<span class="card-bg-tab-chip">${esc(tabLabel)}</span>` : '';
  const tabHint = tab ? `<div class="card-bg-popover-hint">Each sub-tab keeps its own background — switch tabs above to set another.</div>` : '';

  const isCard = cardEl && cardEl.classList.contains('card');
  const photoOn = has && !(cur && cur.off);
  const look = (cur && cur.look) || defaultLookFor(id);
  const dim = (cur && cur.dim != null) ? cur.dim : (look === 'full' ? 0 : 25);
  const dark = !!(cur && cur.dark);
  const looks = [['banner', 'Banner', 'linear-gradient(180deg,#c86a5a 0 40%,var(--card) 40%)'], ['full', 'Full photo', 'radial-gradient(circle at 70% 25%,#f2866a,#6a3a4a 70%)'], ['sheet', 'Sheet', 'linear-gradient(var(--card),var(--card)) center/72% 58% no-repeat,linear-gradient(160deg,#c86a5a,#6a3a4a)'], ['glass', 'Dark glass', 'linear-gradient(160deg,#4a2a30,#1c1218)']];

  pop.innerHTML = `
    <div class="card-bg-popover-title-row">
      <div class="card-bg-popover-title">Card look</div>
      ${tabChip}
    </div>
    ${tabHint}
    ${isCard ? `
    <div class="card-bg-seg" role="group" aria-label="Background">
      <button type="button" class="${photoOn ? '' : 'on'}" onclick="window.dash.setCardPhotoOn('${id}', false)">Plain</button>
      <button type="button" class="${photoOn ? 'on' : ''}" onclick="window.dash.setCardPhotoOn('${id}', true)">Photo</button>
    </div>` : ''}
    ${photoOn && isCard ? `
    <div class="card-bg-sub">Photo style</div>
    <div class="card-bg-looks">
      ${looks.map(([k, label, thumb]) => `<button type="button" class="${look === k ? 'on' : ''}" onclick="window.dash.setCardLook('${id}','look','${k}')"><i style="background:${thumb}"></i>${label}</button>`).join('')}
    </div>
    <div class="card-bg-slider-wrap">
      <span class="card-bg-slider-label">Dimming</span>
      <input type="range" min="0" max="90" value="${dim}" class="card-bg-slider"
             oninput="window.dash.setCardLook('${id}','dim',+this.value)"/>
      <span class="card-bg-slider-val" data-prop-label="dim">${Math.round(dim)}%</span>
    </div>` : ''}
    ${isCard ? `
    <label class="card-bg-switch"><span><b>Dark card</b><em>Light text on a dark surface</em></span>
      <input type="checkbox" ${dark ? 'checked' : ''} onchange="window.dash.setCardLook('${id}','dark',this.checked)"/></label>` : ''}
    ${has ? `<div class="card-bg-preview" style="background-image:url('${imgSrc}')"></div>` : `<div class="card-bg-preview empty">no image</div>`}
    <button class="card-bg-action" onclick="window.dash.pickCardImage('${id}')">${has?'Change photo':'Upload photo'}</button>

    ${has ? `
      <button class="card-bg-action ${reposActive?'active':''}" onclick="window.dash.toggleRepositionMode('${id}')">
        ${reposActive ? '✓ Done repositioning' : 'Drag to reposition'}
      </button>

      <div class="card-bg-slider-wrap">
        <span class="card-bg-slider-label">Zoom</span>
        <input type="range" min="100" max="400" step="5" value="${zoom}" class="card-bg-slider"
               oninput="window.dash.setCardBgProp('${id}','zoom',this.value)"/>
        <span class="card-bg-slider-val" data-prop-label="zoom">${Math.round(zoom)}%</span>
      </div>

      <div class="card-bg-slider-wrap">
        <span class="card-bg-slider-label">Pos X</span>
        <input type="range" min="0" max="100" value="${posX}" class="card-bg-slider"
               oninput="window.dash.setCardBgProp('${id}','posX',this.value)"/>
        <span class="card-bg-slider-val" data-prop-label="posX">${Math.round(posX)}%</span>
      </div>

      <div class="card-bg-slider-wrap">
        <span class="card-bg-slider-label">Pos Y</span>
        <input type="range" min="0" max="100" value="${posY}" class="card-bg-slider"
               oninput="window.dash.setCardBgProp('${id}','posY',this.value)"/>
        <span class="card-bg-slider-val" data-prop-label="posY">${Math.round(posY)}%</span>
      </div>

      <div class="card-bg-slider-wrap">
        <span class="card-bg-slider-label">Strength</span>
        <input type="range" min="10" max="100" value="${intensity}" class="card-bg-slider"
               oninput="window.dash.setCardBgProp('${id}','intensity',this.value)"/>
        <span class="card-bg-slider-val" data-prop-label="intensity">${Math.round(intensity)}%</span>
      </div>

      <div class="card-bg-actions-row">
        <button class="card-bg-action small" onclick="window.dash.resetCardBgPosition('${id}')">Reset position</button>
        <button class="card-bg-action small danger" onclick="window.dash.clearCardBg('${id}')">Remove</button>
      </div>
    ` : ''}
  `;
  // If it's currently open, content height may have changed (image added/
  // removed) — re-anchor so it stays on-screen.
  if (pop.classList.contains('open')) positionCardBgPopover(id);
}

function injectCardBgButtons() {
  // Keep any open popover anchored to its button as the page scrolls/resizes.
  if (!window.__cardBgReanchorBound) {
    window.__cardBgReanchorBound = true;
    const reanchor = () => {
      const open = document.querySelector('.card-bg-popover.open');
      if (open) positionCardBgPopover(open.dataset.cardId);
    };
    window.addEventListener('scroll', reanchor, true);
    window.addEventListener('resize', reanchor);
  }
  $$('[data-card-id]').forEach(el => {
    if (el.querySelector(':scope > .card-bg-btn')) return;
    const id = el.dataset.cardId;
    const btn = document.createElement('button');
    btn.className = 'card-bg-btn';
    btn.title = 'Customize background';
    btn.innerHTML = ICONS.image;
    btn.onclick = e => { e.stopPropagation(); toggleCardBgPopover(id); };
    el.appendChild(btn);

    const pop = document.createElement('div');
    pop.className = 'card-bg-popover';
    pop.dataset.cardId = id;
    pop.onclick = e => e.stopPropagation();
    // Mounted on <body>, not the card: a small card with overflow:hidden (and
    // the lingering fade-in transform) would otherwise clip the popover. It's
    // anchored to the button via fixed-position math in toggleCardBgPopover().
    document.body.appendChild(pop);
    ensureCardBgUI(id);

    // Drag-to-reposition: when the card has .reposition-mode, mouse-drag on
    // the bg layer adjusts posX/posY.
    let dragging = false, startX = 0, startY = 0, startPosX = 0, startPosY = 0, rect = null;
    el.addEventListener('mousedown', e => {
      if (!el.classList.contains('reposition-mode')) return;
      if (e.target.closest('.card-bg-popover') || e.target.closest('.card-bg-btn')) return;
      const cfg = getCardBg(id);
      if (!cfg || !cardHasImg(id)) return;
      dragging = true;
      startX = e.clientX; startY = e.clientY;
      startPosX = cfg.posX ?? 50;
      startPosY = cfg.posY ?? 50;
      rect = el.getBoundingClientRect();
      el.classList.add('repositioning');
      e.preventDefault();
    });
    document.addEventListener('mousemove', e => {
      if (!dragging || !rect) return;
      // Dragging right moves image right → object-position decreases.
      const dx = (e.clientX - startX) / rect.width  * 100;
      const dy = (e.clientY - startY) / rect.height * 100;
      const newX = Math.max(0, Math.min(100, startPosX - dx));
      const newY = Math.max(0, Math.min(100, startPosY - dy));
      const cur = getCardBg(id) || { ...CARD_BG_DEFAULTS };
      cur.posX = newX; cur.posY = newY;
      saveCardBg(id, cur);
      applyCardBg(el);
    });
    document.addEventListener('mouseup', () => {
      if (dragging) {
        dragging = false;
        el.classList.remove('repositioning');
        ensureCardBgUI(id); // refresh slider values
      }
    });
  });
}

// ─── APPLE HEALTH ─────────────────────────────────────────────
function getHealth() { return load('health', { sleep:null, steps:null, energy:null, heart:null }); }
function saveHealth(h) { save('health', h); }
function getHealthHistory() { return load('healthHistory', {}); }
function saveHealthHistory(h) { save('healthHistory', h); }

function renderHealth() {
  const h = getHealth();
  const tiles = [
    { key:'sleep',  name:'Sleep',  unit:'h',    icon:'moon',     val: h.sleep },
    { key:'steps',  name:'Steps',  unit:'',     icon:'activity', val: h.steps },
    { key:'energy', name:'Active Energy', unit:'kcal', icon:'flame',    val: h.energy },
    { key:'heart',  name:'Resting HR',unit:'bpm',  icon:'heart',    val: h.heart },
  ];
  const hist = getHealthHistory();
  const dates = getLast7Dates();

  $('healthGrid').innerHTML = tiles.map(t => {
    const sparks = dates.map(d => {
      const day = hist[d] || {};
      return day[t.key] != null ? +day[t.key] : 0;
    });
    const max = Math.max(...sparks, 1);
    const spark = sparks.map(v => {
      const pct = v ? Math.max(8, (v/max)*100) : 0;
      return `<span class="${v ? 'f' : ''}" style="height:${pct}%"></span>`;
    }).join('');
    const fmt = t.val == null
      ? `<div class="health-val empty">—</div>`
      : `<div class="health-val">${t.key === 'steps' ? Math.round(t.val).toLocaleString() : (Math.round(t.val * 10) / 10)}<span class="u">${t.unit}</span></div>`;
    return `<div class="health-tile ${t.key}">
      <div class="health-tile-head">${ICONS[t.icon]} <span>${t.name}</span></div>
      ${fmt}
      <div class="health-spark">${spark}</div>
    </div>`;
  }).join('');

  // Status
  const last = load('healthLastSync', null);
  const statusEl = $('healthStatus');
  if (last) {
    const mins = Math.floor((Date.now() - last) / 60000);
    statusEl.textContent = mins < 1 ? 'Just synced' : mins < 60 ? `${mins}m ago` : `${Math.floor(mins/60)}h ago`;
    statusEl.classList.add('synced');
  } else {
    statusEl.textContent = 'Not synced';
    statusEl.classList.remove('synced');
  }
}

function getLast7Dates() {
  const arr = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(); d.setHours(0,0,0,0); d.setDate(d.getDate() - i);
    arr.push(dateKey(d));
  }
  return arr;
}

function openHealthModal() { $('healthModal').classList.add('open'); setTimeout(()=>$('healthJson').focus(), 100); }
function closeHealthModal() { $('healthModal').classList.remove('open'); }

function toggleHealth() {
  const card = $('healthCard'); if (!card) return;
  const collapsed = card.classList.toggle('collapsed');
  save('healthCollapsed', collapsed);
  const btn = $('healthToggle');
  if (btn) btn.setAttribute('aria-expanded', String(!collapsed));
}

function applyHealthCollapsed() {
  const card = $('healthCard'); if (!card) return;
  const collapsed = load('healthCollapsed', false);
  card.classList.toggle('collapsed', !!collapsed);
  const btn = $('healthToggle');
  if (btn) btn.setAttribute('aria-expanded', String(!collapsed));
}

function syncHealth() {
  const raw = $('healthJson').value.trim();
  if (!raw) return;
  let parsed;
  try { parsed = JSON.parse(raw); } catch { alert('Invalid JSON. Make sure it looks like {"sleep":7.5,"steps":8431,"energy":420,"heart":64}'); return; }

  const h = getHealth();
  ['sleep','steps','energy','heart'].forEach(k => {
    if (parsed[k] != null) h[k] = +parsed[k];
  });
  saveHealth(h);

  const hist = getHealthHistory();
  const today = todayStr();
  hist[today] = { ...(hist[today]||{}), ...Object.fromEntries(['sleep','steps','energy','heart'].filter(k => parsed[k] != null).map(k => [k, +parsed[k]])) };
  saveHealthHistory(hist);

  save('healthLastSync', Date.now());
  $('healthJson').value = '';
  closeHealthModal();
  renderHealth();
}

function openManualHealth() {
  closeHealthModal();
  const h = getHealth();
  $('hm_sleep').value  = h.sleep  != null ? h.sleep  : '';
  $('hm_steps').value  = h.steps  != null ? h.steps  : '';
  $('hm_energy').value = h.energy != null ? h.energy : '';
  $('hm_heart').value  = h.heart  != null ? h.heart  : '';
  $('healthManualModal').classList.add('open');
}
function closeManualHealth() { $('healthManualModal').classList.remove('open'); }

function saveManualHealth() {
  const h = getHealth();
  const fields = { sleep: $('hm_sleep').value, steps: $('hm_steps').value, energy: $('hm_energy').value, heart: $('hm_heart').value };
  const hist = getHealthHistory();
  const today = todayStr();
  hist[today] = hist[today] || {};
  Object.entries(fields).forEach(([k,v]) => {
    if (v !== '') {
      const num = +v;
      h[k] = num;
      hist[today][k] = num;
    }
  });
  saveHealth(h);
  saveHealthHistory(hist);
  save('healthLastSync', Date.now());
  closeManualHealth();
  renderHealth();
}

// ─── PEOPLE CHECK-INS ─────────────────────────────────────────
// A person: {id, name, lastCheckin, cadence?, bday?, notes?, hist?}
//  - cadence  how often (days) you want to be in touch, default 30
//  - bday     'MM-DD', counts as due for the week around it
//  - notes    what to ask or bring up next time
//  - hist     recent reach-out timestamps (last 20), for the monthly count
function getPeople() { return load('people', []); }
function savePeople(p) { save('people', p); }

const CADENCES = [[7, 'Weekly'], [14, 'Every 2 weeks'], [30, 'Monthly'], [60, 'Every 2 months'], [90, 'Quarterly']];
let peopleView = 'all';            // 'all' | 'due', remembered per device
try { peopleView = localStorage.getItem('peopleView') === 'due' ? 'due' : 'all'; } catch (_) {}
let personEditId = null;

function bdayInDays(p) {
  if (!p.bday) return null;
  const [m, d] = p.bday.split('-').map(Number);
  if (!m || !d) return null;
  const t = new Date(); t.setHours(0,0,0,0);
  let next = new Date(t.getFullYear(), m - 1, d);
  if (next < t) next = new Date(t.getFullYear() + 1, m - 1, d);
  return Math.round((next - t) / 86400000);
}
function personStatus(p) {
  const cadence = +p.cadence || 30;
  const days = p.lastCheckin ? Math.floor((Date.now() - p.lastCheckin) / 86400000) : null;
  const bd = bdayInDays(p);
  const bdaySoon = bd != null && bd <= 7;
  const overdue = days == null ? Infinity : days - cadence;     // >= 0 means due
  const due = overdue >= 0 || bdaySoon;
  let cls, label;
  if (days == null)        { cls = 'never'; label = 'Check in!'; }
  else if (overdue >= 0)   { cls = 'cold';  label = overdue === 0 ? 'due today' : `${overdue}d overdue`; }
  else if (days / cadence > 0.6) { cls = 'stale'; label = days === 0 ? 'Today' : `${days}d ago`; }
  else                     { cls = 'fresh'; label = days === 0 ? 'Today' : `${days}d ago`; }
  return { cadence, days, bd, bdaySoon, overdue, due, cls, label };
}
// Most overdue first (never-contacted on top, birthdays this week next).
function personRank(p, st) {
  if (st.bdaySoon && st.overdue < 0) return 1e6 - st.bd;
  return st.overdue === Infinity ? 1e9 : st.overdue;
}
function getPeopleDue() {
  return getPeople().map(p => ({ p, st: personStatus(p) })).filter(x => x.st.due)
    .sort((a, b) => personRank(b.p, b.st) - personRank(a.p, a.st))
    .map(({ p, st }) => ({ id: p.id, name: p.name, notes: p.notes || '', label: st.bdaySoon && st.overdue < 0 ? (st.bd === 0 ? 'birthday today' : `birthday in ${st.bd}d`) : st.label, cls: st.cls }));
}
function reachedThisMonth(people) {
  const cut = Date.now() - 30 * 86400000;
  return people.reduce((n, p) => n + (p.hist || []).filter(t => t > cut).length, 0);
}

function setPeopleView(v) {
  peopleView = v;
  try { localStorage.setItem('peopleView', v); } catch (_) {}
  renderPeople();
}

function renderPeople() {
  const list = $('peopleList');
  const people = getPeople();
  const filterBtn = $('peopleFilter');
  if (!people.length) {
    list.innerHTML = `<div class="empty">Add the few people you really want to stay close to, then set how often.</div>`;
    if (filterBtn) filterBtn.innerHTML = '';
    return;
  }
  const rows = people.map(p => ({ p, st: personStatus(p) }));
  const dueN = rows.filter(r => r.st.due).length;
  const month = reachedThisMonth(people);
  if (filterBtn) {
    filterBtn.innerHTML = `<span class="pf-count">${dueN ? `${dueN} due` : 'all caught up'}${month ? ` · ${month} this month` : ''}</span>
      <button class="pf-toggle" onclick="window.dash.setPeopleView('${peopleView === 'due' ? 'all' : 'due'}')">${peopleView === 'due' ? 'show all' : 'due only'}</button>`;
  }
  const shown = (peopleView === 'due' ? rows.filter(r => r.st.due) : rows)
    .sort((a, b) => personRank(b.p, b.st) - personRank(a.p, a.st));
  list.innerHTML = '';
  if (!shown.length) { list.innerHTML = `<div class="empty">Nobody is due. Nice.</div>`; return; }
  shown.forEach(({ p, st }) => {
    const initial = (p.name || '?').trim().split(/\s+/).map(s=>s[0]).join('').slice(0,2).toUpperCase();
    const bdayTag = st.bdaySoon ? `<span class="person-bday" title="Birthday">🎂 ${st.bd === 0 ? 'today' : st.bd + 'd'}</span>` : '';
    const div = document.createElement('div');
    div.className = 'person-item' + (st.due ? ' is-due' : '') + (personEditId === p.id ? ' editing' : '');
    div.innerHTML = `
      <div class="person-avatar">${initial}</div>
      <div class="person-main" onclick="window.dash.editPerson('${p.id}')" title="Cadence, birthday and notes">
        <span class="person-name">${esc(p.name)} ${bdayTag}</span>
        ${p.notes ? `<span class="person-notes">${esc(p.notes)}</span>` : ''}
      </div>
      <span class="person-since ${st.cls}">${st.label}</span>
      <button class="checkin-btn" onclick="window.dash.checkin('${p.id}')" title="I reached out">${ICONS.check}</button>
      <button class="del-btn" onclick="window.dash.delPerson('${p.id}')">×</button>
      ${personEditId === p.id ? `<div class="person-edit" onclick="event.stopPropagation()">
        <label>Stay in touch<select class="t-input" onchange="window.dash.setPersonField('${p.id}','cadence',+this.value)">
          ${CADENCES.map(([d, l]) => `<option value="${d}"${st.cadence === d ? ' selected' : ''}>${l}</option>`).join('')}
        </select></label>
        <label>Birthday<input class="t-input" type="date" value="${p.bday ? '2000-' + p.bday : ''}" onchange="window.dash.setPersonField('${p.id}','bday',this.value ? this.value.slice(5) : '')"/></label>
        <label class="pe-wide">Next time, ask or bring up<input class="t-input" value="${esc(p.notes || '')}" placeholder="e.g. ask how the interview went" onchange="window.dash.setPersonField('${p.id}','notes',this.value.trim())"/></label>
      </div>` : ''}`;
    list.appendChild(div);
  });
}

function editPerson(id) { personEditId = personEditId === id ? null : id; renderPeople(); }
function setPersonField(id, field, value) {
  const people = getPeople();
  const p = people.find(x => x.id === id);
  if (!p) return;
  p[field] = value;
  savePeople(people);
  renderPeople();
}

function addPerson() {
  const name = $('personName').value.trim();
  if (!name) return;
  const people = getPeople();
  people.push({ id: uid(), name, lastCheckin: null, cadence: 30 });
  savePeople(people);
  $('personName').value = '';
  renderPeople();
}

function checkin(id) {
  const people = getPeople();
  const p = people.find(x => x.id === id);
  if (!p) return;
  const prev = { lastCheckin: p.lastCheckin, hist: (p.hist || []).slice() };
  p.lastCheckin = Date.now();
  p.hist = (p.hist || []).concat(p.lastCheckin).slice(-20);
  savePeople(people);
  renderPeople();
  const t = window.xToastUndo;
  if (t) t(`Reached out to ${p.name}`, () => {
    const ps = getPeople(), q = ps.find(x => x.id === id);
    if (q) { q.lastCheckin = prev.lastCheckin; q.hist = prev.hist; savePeople(ps); renderPeople(); }
  });
}

function delPerson(id) {
  savePeople(getPeople().filter(p => p.id !== id));
  renderPeople();
}

// ─── EXPORT ───────────────────────────────────────────────────
window.dash = {
  initHeader, initWeather,
  renderQlinks, deleteQlink, editQlinkIcon, openQlinkModal, closeQlinkModal, submitQlink, toggleMobileLinks,
  openIconPicker, closeIconPicker, pickLinkIcon, uploadLinkIcon,
  pickSideRailBg, clearSideRailBg, applySideRailBg, openLink,
  renderHabits, setHabitColor, toggleHabitEdit, addHabit, deleteHabit, toggleIconPicker, selectIcon, updateHabitLabel, uploadHabitIcon,
  renderDailies, setDailyMin, setDailyMinText, dailyStreak, getDailyHistory, setHabitMin, setHabitMinText, toggleDailyEdit, addDailyItem, deleteDailyItem, updateDailyLabel, selectDailyIcon, setDailyToday, getDailies,
  renderPlanner, renderPlannerTabs, renderTaskClassSelect, setPlannerGroup, addTask, toggleTask, delTask, switchTab,
  startTaskRename, renameTask, startTileRename, toggleTaskDetails,
  openStatusMenu, closeStatusMenu, setTaskStatus,
  openDueMenu, closeDueMenu, saveDueDate, clearDueDate,
  openTypeMenu, closeTypeMenu, saveTaskType,
  openClassesModal, closeClassesModal, addClass, updateClass, deleteClass, removeClassTab, clearAllClasses,
  renderAgenda, switchAgendaView, calNavMonth, quickAddAgendaEvent, delAgendaEvent,
  jumpToWeek,
  renderDates, addDate, delDate, toggleDateTimeRow,
  closeDayQuickAdd, submitDayQuickAdd,
  openCalDay, closeCalDay, calSheetStep, calSheetAdd, calSheetTimeline, calGoToday,
  renderLife, addLife, toggleLife, updateLife, delLife, clearDoneLife,
  setLifeSearch, setLifeTab, toggleLifeStar, addLifePage, renameLifePage, delLifePage, setLifeList, resetLife, addLifeList, renameLifeList, delLifeList,
  renderShopping, addShopping, toggleShopping, updateShopping, delShopping, clearDoneShopping, toggleShopCategoryGroup,
  renderGoals, switchGoalScope, addGoal, delGoal, cycleGoal, editGoal, goalInlineKey, saveGoalInline, setGoalNext, toggleGoalFocus, getFocusGoal, getGoalReview,
  renderCurrently, renderCurrentlyTabs, switchCurKind, curPrev, curNext, curGoTo, curAdd, updateCur, cycleCurProgress, finishCur, pickCurImage,
  curSetPanel, curAddSubmit, curSetProgress, curStep, curResetProgress, curCompleteProgress,
  renderHealth, openHealthModal, closeHealthModal, syncHealth, openManualHealth, closeManualHealth, saveManualHealth, toggleHealth,
  renderPeople, addPerson, checkin, delPerson, editPerson, setPersonField, setPeopleView, getPeopleDue, getPeople,
  currentTabFor,
  pickCardImage, setCardLook, setCardPhotoOn, setCardBgProp, clearCardBg, toggleCardBgPopover, toggleRepositionMode, resetCardBgPosition, applyAllCardBgs, applyCardBg, injectCardBgButtons,
  // streaks / schedule / tomorrow
  renderClassSchedule, addScheduleBlock, delScheduleBlock, updateScheduleBlock,
  renderTomorrow, openTomorrow, addTomorrowTask, addTomorrowEvent, addTomorrowItem, toggleHabitDay,
  habitStreak, setHabitToday, getTaskLog, getHabits,
};

// ─── AUTO-PRUNE OVERDUE DATES/EVENTS ──────────────────────────
// Any Important Date or Agenda event whose date is more than 7 days
// in the past is removed automatically.
function pruneOverdue() {
  const cutoff = new Date(); cutoff.setHours(0,0,0,0);
  cutoff.setDate(cutoff.getDate() - 7); // anything strictly before this is gone
  const cutoffT = cutoff.getTime();
  const keep = e => {
    const t = new Date((e.date || '') + 'T00:00:00').getTime();
    return isNaN(t) || t >= cutoffT;
  };
  let changed = false;
  const dates = load('importantDates', []);
  const datesKept = dates.filter(keep);
  if (datesKept.length !== dates.length) { save('importantDates', datesKept); changed = true; }
  const evs = load('agendaEvents', []);
  const evsKept = evs.filter(keep);
  if (evsKept.length !== evs.length) { save('agendaEvents', evsKept); changed = true; }
  return changed;
}

// ─── BOOT ─────────────────────────────────────────────────────
window.dash.boot = function () {
  pruneOverdue();
  initHeader();
  initWeather();
  ensureClaudeLink();
  renderQlinks();
  applySideRailBg();
  renderHabits();
  renderDailies();
  renderPlannerTabs();
  renderTaskClassSelect();
  renderPlanner();
  updateTaskFormForTab();
  setTaskDueDefault();
  renderLife();
  renderShopCategorySelect();
  renderShopping();
  renderCurrentlyTabs();
  renderAgenda();
  renderDates();
  renderGoals();
  renderCurrently();
  renderHealth();
  applyHealthCollapsed();
  renderPeople();
  injectCardBgButtons();
  applyAllCardBgs();
  initTabCarousel();

  setInterval(() => { if (!document.hidden) renderDailies(); }, 10 * 60 * 1000);
  const msToMidnight = (() => { const n=new Date(), m=new Date(n); m.setHours(24,0,0,0); return m-n; })();
  setTimeout(() => { pruneOverdue(); initHeader(); renderHabits(); renderDailies(); renderAgenda(); renderDates(); renderHealth(); }, msToMidnight + 1000);
};

})();
