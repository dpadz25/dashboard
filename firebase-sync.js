/* ═══════════════════════════════════════════════════════════════
   FIREBASE SYNC — cross-device storage for Delan's Dashboard

   How it works:
   - Signs you in with Google
   - Saves your dashboard data to Firestore (Google's cloud database)
   - Any device signed into the same Google account shares the same data
   - Falls back to local-only mode if Firebase isn't configured yet
   ═══════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  /* ── Firebase Config ─────────────────────────────────────────
     Replace these placeholder values with your own Firebase project config.
     See the README for setup instructions.
     ─────────────────────────────────────────────────────────── */
  const FIREBASE_CONFIG = {
    apiKey:            'AIzaSyBxjP3IEqGSBu6xWQ7QPhKOEUCiurqsa2s',
    authDomain:        'delan-dashboard.firebaseapp.com',
    projectId:         'delan-dashboard',
    storageBucket:     'delan-dashboard.firebasestorage.app',
    messagingSenderId: '516820390811',
    appId:             '1:516820390811:web:90b58f1fee4088c991473e'
  };

  /* ── Which localStorage keys get synced ──────────────────────
     These are your actual data (tasks, habits, etc.).
     Things like background images stay device-local because
     they're too large for Firestore's 1MB document limit.
     ─────────────────────────────────────────────────────────── */
  const SYNCED_KEYS = new Set([
    'plannerTasks', 'schoolClasses', 'importantDates', 'agendaEvents',
    'habitsConfig', 'habitHistory', 'dailiesConfig', 'dailiesHistory',
    'goals', 'currently', 'currentlyArchive',
    'lifeItems', 'lifeLists', 'lifeSeeded', 'lifePages', 'lifePagesSeeded', 'shoppingItems', 'people', 'health', 'healthHistory', 'healthLastSync',
    'qlinks', 'tweaksState', 'clockFormat24', 'pomoState', 'notifySettings',
    'dashboard.blocks.layout.v4', 'dashboard.blocks.layout.v3', 'dashboard.blocks.notes.v1',
    'dashboard.blocks.mheights.v1', 'dashboard.blocks.tabheights.v1',
    'healthCollapsed', 'taskCompletionLog',
    'extrasPrefs', 'photoWidgets', 'hoursConfig', 'todayLayout'
  ]);

  // Keys that contain embedded images (data URLs) which need to be
  // stripped before uploading to Firestore to stay under size limits.
  // Cover art in "Currently Reading/Watching/Playing" stays on-device only.
  const IMAGE_KEYS = new Set(['currently', 'currentlyArchive']);

  /* ── Per-item merge ──────────────────────────────────────────
     List-type keys used to be overwritten whole ("last device
     wins"), which silently lost the other device's edits — the
     reason phone edits kept disappearing. They are now merged
     item by item:
     - every item edit gets a modified timestamp (m), stamped
       automatically in the setItem interceptor below
     - deletions are remembered as tombstones (ids are never
       reused, so a tombstoned id can safely never come back)
     - on conflict, the newer edit wins; items only one side
       has are kept
     ─────────────────────────────────────────────────────────── */
  const ID_ARRAY_KEYS = new Set([
    'plannerTasks', 'schoolClasses', 'importantDates', 'agendaEvents',
    'habitsConfig', 'dailiesConfig', 'currentlyArchive', 'lifeItems', 'lifeLists', 'lifePages', 'shoppingItems', 'people',
    'taskCompletionLog', 'photoWidgets', 'dashboard.blocks.notes.v1'
  ]);
  const BUCKET_KEYS = { goals: ['year','quarter','week'], currently: ['reading','watching','playing'] };
  const TOMB_PREFIX  = '__syncTombs::';
  const TOMB_MAX_AGE = 60 * 24 * 60 * 60 * 1000; // keep deletion records 60 days

  // dailiesHistory shares habitHistory's shape (date-keyed {itemId:bool}), so
  // it rides the same merge path everywhere habitHistory is special-cased.
  function isDayHistoryKey(k) { return k === 'habitHistory' || k === 'dailiesHistory'; }
  function isMergeKey(k) { return ID_ARRAY_KEYS.has(k) || !!BUCKET_KEYS[k] || isDayHistoryKey(k); }
  function parseJSON(raw) { try { return raw == null ? null : JSON.parse(raw); } catch (_) { return null; } }

  // Order-independent stringify so two devices agree on "same content"
  // even if their JSON property order differs.
  function stableStr(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) { var a = '['; for (var i = 0; i < v.length; i++) { if (i) a += ','; a += stableStr(v[i]); } return a + ']'; }
    var keys = Object.keys(v).sort();
    var s = '{'; for (var j = 0; j < keys.length; j++) { if (j) s += ','; s += JSON.stringify(keys[j]) + ':' + stableStr(v[keys[j]]); }
    return s + '}';
  }
  // Item fingerprint for change detection: ignore the m stamp itself and
  // device-local cover images.
  function itemSig(i) {
    if (!i || typeof i !== 'object') return stableStr(i);
    var c = Object.assign({}, i); delete c.m; delete c.img;
    return stableStr(c);
  }
  function daySig(dayObj) { var c = Object.assign({}, dayObj); delete c._m; return stableStr(c); }

  function getTombs(key) { return parseJSON(_getItem(TOMB_PREFIX + key)) || []; }
  function setTombs(key, tombs) {
    var cut = Date.now() - TOMB_MAX_AGE;
    tombs = tombs.filter(function (t) { return t && t.id && t.t > cut; }).slice(-500);
    if (tombs.length) { try { _setItem(TOMB_PREFIX + key, JSON.stringify(tombs)); } catch (_) {} }
    else _removeItem(TOMB_PREFIX + key);
    return tombs;
  }
  function mergeTombs(a, b) {
    var seen = {}, out = [];
    (a || []).concat(b || []).forEach(function (t) {
      if (t && t.id && !seen[t.id]) { seen[t.id] = 1; out.push(t); }
    });
    return out;
  }

  // The arrays of items inside a key's value (goals/currently keep
  // several; habitHistory is handled separately).
  function listArrays(key, parsed) {
    if (isDayHistoryKey(key)) return null;
    if (BUCKET_KEYS[key]) return BUCKET_KEYS[key].map(function (b) { return (parsed && Array.isArray(parsed[b])) ? parsed[b] : []; });
    return [Array.isArray(parsed) ? parsed : []];
  }

  // Called from the setItem interceptor before storing: carry forward the
  // m stamp of unchanged items, stamp changed/new ones, and tombstone ids
  // that just disappeared (that's a local deletion).
  function stampAndTrack(key, prevRaw, nextRaw) {
    try {
      var prev = parseJSON(prevRaw), next = parseJSON(nextRaw);
      if (isDayHistoryKey(key)) {
        if (!next || typeof next !== 'object') return nextRaw;
        var p = (prev && typeof prev === 'object') ? prev : {};
        Object.keys(next).forEach(function (d) {
          var pb = p[d], nb = next[d];
          if (!nb || typeof nb !== 'object') return;
          if (pb && daySig(pb) === daySig(nb)) { if (pb._m) nb._m = pb._m; }
          else nb._m = Date.now();
        });
        return JSON.stringify(next);
      }
      var nextLists = listArrays(key, next);
      if (!nextLists) return nextRaw;
      var prevById = {};
      listArrays(key, prev).forEach(function (arr) { arr.forEach(function (i) { if (i && i.id) prevById[i.id] = i; }); });
      var nextIds = {};
      nextLists.forEach(function (arr) { arr.forEach(function (i) {
        if (!i || !i.id) return;
        nextIds[i.id] = 1;
        var pi = prevById[i.id];
        if (pi && itemSig(pi) === itemSig(i)) { if (pi.m) i.m = pi.m; }
        else i.m = Date.now();
      }); });
      var tombs = getTombs(key), changed = false, now = Date.now();
      Object.keys(prevById).forEach(function (id) {
        if (!nextIds[id]) { tombs.push({ id: id, t: now }); changed = true; }
      });
      if (changed) setTombs(key, tombs);
      return JSON.stringify(next);
    } catch (e) { console.warn('[sync] stamp failed', key, e); return nextRaw; }
  }

  function mergeIdArrays(localArr, remoteArr, dead) {
    localArr  = Array.isArray(localArr)  ? localArr  : [];
    remoteArr = Array.isArray(remoteArr) ? remoteArr : [];
    var remoteById = {}, out = [], seen = {};
    remoteArr.forEach(function (i) { if (i && i.id) remoteById[i.id] = i; });
    localArr.forEach(function (li) {
      if (!li || !li.id) { out.push(li); return; }
      if (dead[li.id]) return;
      seen[li.id] = 1;
      var ri = remoteById[li.id];
      if (!ri) { out.push(li); return; }                       // only local has it → keep
      if (itemSig(li) === itemSig(ri)) { out.push(li); return; } // same content → keep local (may carry img)
      var lm = li.m || 0, rm = ri.m || 0;
      // Newer edit wins; exact-timestamp ties break on content so both
      // devices deterministically pick the same one.
      if (rm > lm || (rm === lm && itemSig(ri) > itemSig(li))) {
        if (li.img && !ri.img) { ri = Object.assign({}, ri); ri.img = li.img; }
        out.push(ri);
      } else out.push(li);
    });
    remoteArr.forEach(function (ri) {
      if (!ri || !ri.id || seen[ri.id] || dead[ri.id]) return;  // remote-only addition
      out.push(ri);
    });
    return out;
  }

  function mergeHabitHistory(local, remote) {
    local  = (local  && typeof local  === 'object') ? local  : {};
    remote = (remote && typeof remote === 'object') ? remote : {};
    var out = {}, dates = {};
    Object.keys(local).forEach(function (d) { dates[d] = 1; });
    Object.keys(remote).forEach(function (d) { dates[d] = 1; });
    Object.keys(dates).forEach(function (d) {
      var l = local[d], r = remote[d];
      if (!l) { out[d] = r; return; }
      if (!r) { out[d] = l; return; }
      if (daySig(l) === daySig(r)) { out[d] = l; return; }
      var lm = l._m || 0, rm = r._m || 0;
      out[d] = (rm > lm || (rm === lm && daySig(r) > daySig(l))) ? r : l;
    });
    return out;
  }

  function mergeKey(key, localRaw, remoteRaw, remoteTombs) {
    var tombs = setTombs(key, mergeTombs(getTombs(key), remoteTombs));
    var dead = {}; tombs.forEach(function (t) { dead[t.id] = 1; });
    var local = parseJSON(localRaw), remote = parseJSON(remoteRaw), merged;
    if (isDayHistoryKey(key)) merged = mergeHabitHistory(local, remote);
    else if (BUCKET_KEYS[key]) {
      merged = {};
      BUCKET_KEYS[key].forEach(function (b) {
        merged[b] = mergeIdArrays(local && local[b], remote && remote[b], dead);
      });
    } else merged = mergeIdArrays(local, remote, dead);
    return JSON.stringify(merged);
  }

  /* ── Unsent local edits (non-merged keys) ────────────────────
     Settings-style keys (tweaksState, extrasPrefs, ...) are taken whole
     from the cloud. If this device changed one and the app was closed
     before the cloud write landed (common on iPhone: swipe the app away
     right after changing a setting), the next open pulled the OLD cloud
     copy over the new local one, so the setting "didn't stay". Now every
     local change is stamped here (device-local) until the cloud confirms
     it. A cloud copy older than an unsent local change is ignored and the
     local value is sent again; a cloud copy saved after it still wins.
     ─────────────────────────────────────────────────────────── */
  const EDITS_KEY = '__syncLocalEdits';
  function getEdits() { return parseJSON(_getItem(EDITS_KEY)) || {}; }
  function setEdit(key, t) {
    var e = getEdits();
    if (t) e[key] = t; else delete e[key];
    try { if (Object.keys(e).length) _setItem(EDITS_KEY, JSON.stringify(e)); else _removeItem(EDITS_KEY); } catch (_) {}
  }
  function tsMillis(t) {
    if (!t) return 0;
    if (typeof t === 'number') return t;
    if (typeof t.toMillis === 'function') return t.toMillis();
    if (typeof t.seconds === 'number') return t.seconds * 1000;
    return 0;
  }

  /* ── Internal state ──────────────────────────────────────────*/
  let db        = null;   // Firestore instance
  let user      = null;   // currently signed-in user (or null)
  let unsub     = null;   // real-time listener unsubscribe function
  let ready     = false;  // true after initial pull is done
  let lastError = null;   // last sync failure (shown on the pill so it isn't silent)
  let bannerTimer = null; // fires the persistent-failure banner after a grace period

  // Record a sync failure and show it on the header pill. Firestore
  // permission errors ("Missing or insufficient permissions") mean the
  // security rules are blocking this account — the data never leaves the
  // device even though sign-in succeeded.
  function syncError(where, e) {
    lastError = { where: where, code: (e && e.code) || '', msg: (e && e.message) || String(e) };
    console.error('[sync] ' + where + ' failed', e);
    renderSyncUI();
    // A one-off blip (flaky wifi) shouldn't nag. Only show the banner if
    // sync is still broken 60s later.
    if (!bannerTimer) bannerTimer = setTimeout(showSyncBanner, 60000);
  }
  function clearSyncError() {
    if (bannerTimer) { clearTimeout(bannerTimer); bannerTimer = null; }
    hideSyncBanner();
    if (!lastError) return;
    lastError = null;
    renderSyncUI();
  }

  // Small fixed strip along the bottom edge — easy to miss the header
  // pill, harder to miss this. Clears itself when sync recovers.
  function showSyncBanner() {
    bannerTimer = null;
    if (!lastError) return;
    var b = document.getElementById('syncBanner');
    if (!b) {
      b = document.createElement('div');
      b.id = 'syncBanner';
      b.style.cssText =
        'position:fixed;left:50%;bottom:10px;transform:translateX(-50%);z-index:9999;' +
        'display:flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;' +
        'font:500 11px/1.3 var(--font-b,sans-serif);color:#fff;background:rgba(220,38,38,0.92);' +
        'box-shadow:0 2px 10px rgba(0,0,0,0.25);cursor:pointer;max-width:90vw;';
      b.title = 'Click to dismiss';
      b.onclick = function () { b.remove(); };
      document.body.appendChild(b);
    }
    var perm = /permission/i.test(lastError.msg);
    b.textContent = perm
      ? 'Sync is down — changes are saving on this device only (Firestore rules)'
      : 'Sync is down — changes are saving on this device only';
  }
  function hideSyncBanner() {
    var b = document.getElementById('syncBanner');
    if (b) b.remove();
  }

  // Track keys we just wrote so we can ignore our own echoes
  // coming back from the real-time listener.
  const recentWrites = new Set();

  // Writes that happened before the initial cloud pull finished.
  // Previously these were silently dropped (and then overwritten by the
  // pull) — e.g. adding a task on the phone right after opening the page.
  // Now we queue them and push once the pull completes.
  const pendingWrites = new Map();

  // Keep references to the original localStorage methods
  // before we wrap them with sync behavior.
  const _setItem    = localStorage.setItem.bind(localStorage);
  const _removeItem = localStorage.removeItem.bind(localStorage);
  const _rawGetItem = localStorage.getItem.bind(localStorage);
  // Values that didn't fit in a full localStorage are kept in memory (see
  // safeSet), and every read, ours and the dashboard's, sees them first.
  const memOnly     = new Map();
  const _getItem    = function (k) { return memOnly.has(k) ? memOnly.get(k) : _rawGetItem(k); };

  /* ══════════════════════════════════════════════════════════════
     INIT
     ══════════════════════════════════════════════════════════════ */
  // Tell the loading screen (index.html) that the first sync is done, or
  // that there's nothing to wait for. Only fires once per page load.
  function settled() {
    if (window.__dashSyncSettled) return;
    window.__dashSyncSettled = true;
    try { window.dispatchEvent(new Event('dash:sync-settled')); } catch (e) {}
  }

  function init() {
    if (typeof firebase === 'undefined') {
      // SDK didn't load (offline / blocked): run local-only, don't hold the loader.
      console.warn('[sync] Firebase SDK not loaded. Running local-only for now.');
      settled();
      return;
    }
    if (FIREBASE_CONFIG.apiKey === 'PASTE_YOUR_API_KEY') {
      console.log('[sync] Firebase not configured. Dashboard runs in local-only mode.');
      renderSyncUI();
      settled();
      return;
    }
    firebase.initializeApp(FIREBASE_CONFIG);
    db = firebase.firestore();

    // Offline persistence: writes made while the connection is flaky (or
    // while iOS Safari suspends the tab) are stored on-device and sent
    // automatically next time the page is online — instead of being lost.
    // This is the main fix for phone edits never reaching other devices.
    // On iPhone, WebKit can wedge the IndexedDB that this cache runs on, and
    // then Firestore only ever serves the old cached copy (the phone stuck on
    // yesterday's calendar, settings snapping back to old values). After a
    // device fails to reach the server (see stuckReload), it runs without the
    // cache for a few days; localStorage already keeps all the data.
    var noPersist = +(_rawGetItem(NO_PERSIST_KEY) || 0);
    if (noPersist && Date.now() - noPersist < NO_PERSIST_FOR) {
      persistenceOn = false;
      console.warn('[sync] running without the Firestore offline cache on this device');
    } else {
      try {
        db.enablePersistence({ synchronizeTabs: true }).catch(function (e) {
          persistenceOn = false;
          console.warn('[sync] persistence unavailable (still works online):', e && e.code);
        });
      } catch (e) { persistenceOn = false; /* very old browser — sync still works online */ }
    }

    // Watch for sign-in / sign-out
    firebase.auth().onAuthStateChanged(onAuth);
  }

  var signedOut = false;
  function onAuth(u) {
    user = u;
    signedOut = !u;
    renderSyncUI();
    if (u) {
      try { _setItem('__syncEverSignedIn', '1'); } catch (_) {}
      hideSignedOutBanner();
      pull();       // signed in: download cloud data
    } else {
      if (unsub) { unsub(); unsub = null; }
      ready = false;
      settled();
      showSignedOutBanner();
    }
  }

  // Signed out = this device doesn't sync at all (no calendar updates,
  // settings never reach other devices). The small header pill was easy to
  // miss, so a signed-out device with data on it gets a clear banner.
  function showSignedOutBanner() {
    if (!document.body) { document.addEventListener('DOMContentLoaded', showSignedOutBanner); return; }
    if (user || document.getElementById('signedOutBanner')) return;
    var hasData = _rawGetItem('__syncEverSignedIn') || _rawGetItem('plannerTasks') || _rawGetItem('tweaksState');
    if (!hasData) return;
    var b = document.createElement('div');
    b.id = 'signedOutBanner';
    b.style.cssText =
      'position:fixed;left:50%;top:calc(10px + env(safe-area-inset-top,0px));transform:translateX(-50%);z-index:9999;' +
      'display:flex;align-items:center;gap:10px;padding:6px 6px 6px 14px;border-radius:999px;max-width:94vw;white-space:nowrap;' +
      'font:500 13px/1.3 var(--font-b,sans-serif);color:#fff;background:rgba(180,83,9,0.95);box-shadow:0 4px 16px rgba(0,0,0,0.3);';
    var t = document.createElement('span');
    t.textContent = 'Not signed in, not syncing';
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Sign in';
    btn.style.cssText = 'border:0;border-radius:999px;padding:6px 12px;font:600 13px/1 var(--font-b,sans-serif);background:#fff;color:#7c2d12;cursor:pointer;';
    btn.onclick = signIn;
    var x = document.createElement('button');
    x.type = 'button'; x.textContent = '\u00d7'; x.setAttribute('aria-label', 'Dismiss');
    x.style.cssText = 'border:0;background:none;color:#fff;font-size:18px;line-height:1;padding:0 6px;cursor:pointer;';
    x.onclick = function () { b.remove(); };
    b.appendChild(t); b.appendChild(btn); b.appendChild(x);
    document.body.appendChild(b);
  }
  function hideSignedOutBanner() { var b = document.getElementById('signedOutBanner'); if (b) b.remove(); }

  /* ══════════════════════════════════════════════════════════════
     AUTH (Google sign-in)
     ══════════════════════════════════════════════════════════════ */
  function signIn() {
    if (!db) { alert('Firebase is not configured yet. See the setup instructions.'); return; }
    var provider = new firebase.auth.GoogleAuthProvider();
    firebase.auth().signInWithPopup(provider).catch(function (err) {
      // If popup was blocked (common on mobile), fall back to redirect
      if (err.code === 'auth/popup-blocked' || err.code === 'auth/popup-closed-by-user') {
        firebase.auth().signInWithRedirect(provider);
      }
    });
  }

  function signOut() {
    if (confirm('Sign out? Your data stays on this device but stops syncing.')) {
      firebase.auth().signOut();
    }
  }

  /* ══════════════════════════════════════════════════════════════
     PULL  (Firestore → localStorage)
     Download all cloud data when you sign in.
     ══════════════════════════════════════════════════════════════ */
  // Apply a whole-collection snapshot. Each doc is applied on its own, so
  // one bad doc can't stop the rest. A snapshot from the on-device cache
  // (not the server) may be days old: it can still add to list keys
  // (merged item by item), but never replaces a whole-value key such as
  // tweaksState that this device already has.
  function applySnap(snap, fromServer) {
    var changed = false;
    snap.forEach(function (doc) {
      try {
        var key = doc.id, data = doc.data();
        if (!data || data.d === undefined) return;
        if (!fromServer && !isMergeKey(key) && _getItem(key) !== null) return;
        if (ready && !isMergeKey(key) && (recentWrites.has(key) || queuedPush.has(key))) return;
        if (applyRemote(key, data.d, parseJSON(data.x), data.t)) changed = true;
      } catch (e) { console.warn('[sync] could not apply', doc.id, e); }
    });
    return changed;
  }

  function finishFirstPull() {
    if (ready) return;
    ready = true;
    flushPending(); // send any edits made while the pull was in flight
    listen();       // start real-time listener
    settled();
  }

  // Ask the SERVER (not the cache) with a time limit. The old plain get()
  // could hang forever, or quietly answer from a stale cache, on a phone
  // whose Firestore connection was stuck: sync then never started, and the
  // stale cloud copy overwrote newer settings on every open.
  var PULL_TIMEOUT = 12000;
  function pull() {
    var req;
    try { req = userCol().get({ source: 'server' }); } catch (e) { req = Promise.reject(e); }
    withTimeout(req, PULL_TIMEOUT).then(function (snap) {
      if (snap.empty) pushAll();          // first sign-in: upload this device's data
      else if (applySnap(snap, true)) rerender();
      lastServerAt = Date.now();
      clearSyncError();
      finishFirstPull();
    }).catch(function (e) {
      syncError('pull', e);
      if (navigator.onLine !== false) markStuck();
      // Carry on from the cache so the device still works (and later
      // edits still queue up); resync keeps trying the server.
      var c;
      try { c = userCol().get({ source: 'cache' }); } catch (x) { c = Promise.reject(x); }
      withTimeout(c, 3000).then(function (snap) { if (applySnap(snap, false)) rerender(); }, function () {})
        .then(finishFirstPull);
    });
  }

  // Push queued early writes now that sync is ready. Push the CURRENT
  // local value, not the queued raw — the pull may have merged cloud
  // items into it since, and pushing the stale copy would drop them.
  function flushPending() {
    pendingWrites.forEach(function (raw, key) {
      var cur = _getItem(key);
      if (cur !== null) pushOne(key, cur);
    });
    pendingWrites.clear();
  }

  // Write a remote value into localStorage. List-type keys are merged
  // item by item; other keys are taken as-is (with local cover images
  // preserved for the stripped-image keys). Returns true if the local
  // value changed (so the caller knows whether to re-render).
  function applyRemote(key, val, remoteTombs, remoteT) {
    if (val === undefined || val === null) return false;
    if (!isMergeKey(key)) {
      var cur = _getItem(key);
      if (cur === val) return false;                 // already the same: nothing to do
      var edit = getEdits()[key];
      if (edit && cur !== null) {
        // This device changed the key and the cloud hasn't confirmed it.
        // Keep the local value unless the cloud copy was saved later
        // (a newer change from another device).
        if (tsMillis(remoteT) < edit) { pushOne(key, cur); return false; }
        setEdit(key, 0);
      }
    }
    if (isMergeKey(key)) {
      var localRaw = _getItem(key);
      if (localRaw === null) {
        // Nothing on this device yet: take the cloud copy as-is (but
        // still record its tombstones for future merges).
        setTombs(key, mergeTombs(getTombs(key), remoteTombs));
        safeSet(key, val);
        return true;
      }
      var merged = mergeKey(key, localRaw, val, remoteTombs);
      var changedLocal = stableStr(parseJSON(merged)) !== stableStr(parseJSON(localRaw));
      if (changedLocal) safeSet(key, merged);
      // If the merge kept anything the cloud copy doesn't have, send the
      // merged version back up so all devices converge.
      if (stableStr(parseJSON(stripImages(key, merged))) !== stableStr(parseJSON(val))) {
        pushOne(key, merged);
      }
      return changedLocal;
    }
    if (IMAGE_KEYS.has(key)) {
      val = mergeImages(key, _getItem(key), val);
    }
    safeSet(key, val);
    return true;
  }

  // For "currently" and "currentlyArchive", the cloud version has no
  // cover images (we strip them to save space). This function copies
  // any locally-stored images back into the remote data so you don't
  // lose cover art you already uploaded on this device.
  function mergeImages(key, localRaw, remoteRaw) {
    if (!localRaw) return remoteRaw;
    try {
      var local  = JSON.parse(localRaw);
      var remote = JSON.parse(remoteRaw);

      if (key === 'currently' && remote && typeof remote === 'object') {
        ['reading', 'watching', 'playing'].forEach(function (k) {
          if (!Array.isArray(remote[k])) return;
          var li = Array.isArray(local[k]) ? local[k] : [];
          remote[k] = remote[k].map(function (ri) {
            if (ri.img) return ri;                       // remote already has an image
            var match = li.find(function (l) { return l.id === ri.id; });
            if (match && match.img) ri.img = match.img;  // restore local image
            return ri;
          });
        });
        return JSON.stringify(remote);
      }

      if (key === 'currentlyArchive' && Array.isArray(remote)) {
        var localArr = Array.isArray(local) ? local : [];
        return JSON.stringify(remote.map(function (ri) {
          if (ri.img) return ri;
          var match = localArr.find(function (l) { return l.id === ri.id; });
          if (match && match.img) ri.img = match.img;
          return ri;
        }));
      }
    } catch (_) {}
    return remoteRaw;
  }

  /* ══════════════════════════════════════════════════════════════
     PUSH  (localStorage → Firestore)
     ══════════════════════════════════════════════════════════════ */

  // Push ALL synced keys (used on first sign-in when cloud is empty)
  function pushAll() {
    if (!db || !user) return;
    var batch = db.batch();
    var c = userCol();
    SYNCED_KEYS.forEach(function (key) {
      var raw = _getItem(key);
      if (raw !== null) {
        batch.set(c.doc(key), docPayload(key, raw));
      }
    });
    batch.commit().then(clearSyncError).catch(function (e) { syncError('pushAll', e); });
  }

  // Queue a key for upload (called every time localStorage.setItem is used).
  // Saves are batched: typing in a note or dragging a slider used to send a
  // Firestore write per keystroke / per slider step. Now a key goes up once
  // things go quiet for PUSH_DELAY ms (at most PUSH_MAX_WAIT ms after the
  // first change), and anything queued is sent right away when the app goes
  // to the background. The CURRENT local value is sent, so nothing typed in
  // between is lost.
  var PUSH_DELAY = 1000, PUSH_MAX_WAIT = 4000, PUSH_DELAY_SETTINGS = 250;
  var queuedPush = new Set(), pushTimer = null, pushFirstAt = 0;
  function pushOne(key, raw) {
    if (!SYNCED_KEYS.has(key)) return;
    // Not ready yet (page still loading / pull in flight): remember the
    // write so it gets pushed as soon as sync is ready.
    if (!ready) { pendingWrites.set(key, raw); return; }
    if (!db || !user) return;
    if (!queuedPush.size) pushFirstAt = Date.now();
    queuedPush.add(key);
    clearTimeout(pushTimer);
    // Settings (non-merged keys) go up almost right away: people often
    // close the iPhone app a moment after flipping a setting, and a write
    // still waiting in the queue then never reaches the cloud.
    var delay = PUSH_DELAY;
    queuedPush.forEach(function (k) { if (!isMergeKey(k)) delay = Math.min(delay, PUSH_DELAY_SETTINGS); });
    var wait = Math.max(0, Math.min(delay, pushFirstAt + PUSH_MAX_WAIT - Date.now()));
    pushTimer = setTimeout(flushQueuedPushes, wait);
  }
  function flushQueuedPushes() {
    clearTimeout(pushTimer); pushTimer = null;
    var keys = Array.from(queuedPush); queuedPush.clear();
    return Promise.all(keys.map(function (key) {
      var cur = _getItem(key);
      return cur !== null ? sendOne(key, cur) : null;
    }));
  }
  // Send now when the page is hidden or closing (iPhone suspends it soon
  // after). Firestore persistence keeps the write and retries it if the
  // network call doesn't finish before the page is frozen.
  document.addEventListener('visibilitychange', function () { if (document.hidden && queuedPush.size) flushQueuedPushes(); });
  window.addEventListener('pagehide', function () { if (queuedPush.size) flushQueuedPushes(); });

  function sendOne(key, raw) {
    if (!db || !user) return;
    // Mark this key so we skip our own echo from the real-time listener
    recentWrites.add(key);
    setTimeout(function () { recentWrites.delete(key); }, 3000);

    var edit = getEdits()[key];
    return userCol().doc(key).set(docPayload(key, raw))
      .then(function () {
        // Cloud has it now; forget the stamp unless the key changed again meanwhile.
        if (edit && getEdits()[key] === edit) setEdit(key, 0);
        clearSyncError();
      })
      .catch(function (e) { syncError('push (' + key + ')', e); });
  }

  // The Firestore doc for a key: data + timestamp, plus deletion
  // tombstones (x) for merged keys so deletes propagate across devices.
  function docPayload(key, raw) {
    var payload = {
      d: stripImages(key, raw),
      t: firebase.firestore.FieldValue.serverTimestamp()
    };
    if (isMergeKey(key)) {
      var tombs = getTombs(key);
      if (tombs.length) payload.x = JSON.stringify(tombs);
    }
    return payload;
  }

  // Remove embedded image data URLs before uploading to Firestore.
  // This keeps documents well under the 1MB Firestore limit.
  // Cover images stay in localStorage on each device.
  function stripImages(key, raw) {
    if (!IMAGE_KEYS.has(key)) return raw;
    try {
      var parsed = JSON.parse(raw);
      if (key === 'currently' && parsed && typeof parsed === 'object') {
        var out = {};
        Object.keys(parsed).forEach(function (k) {
          var items = parsed[k];
          out[k] = Array.isArray(items)
            ? items.map(function (i) { var c = Object.assign({}, i); delete c.img; return c; })
            : items;
        });
        return JSON.stringify(out);
      }
      if (key === 'currentlyArchive' && Array.isArray(parsed)) {
        return JSON.stringify(parsed.map(function (i) {
          var c = Object.assign({}, i); delete c.img; return c;
        }));
      }
    } catch (_) {}
    return raw;
  }

  /* ══════════════════════════════════════════════════════════════
     REAL-TIME LISTENER
     Watches Firestore for changes from other devices and updates
     localStorage + re-renders the dashboard automatically.
     ══════════════════════════════════════════════════════════════ */
  function listen() {
    if (unsub) { try { unsub(); } catch (e) {} }
    unsub = userCol().onSnapshot(function (snap) {
      if (!ready) return;
      if (snap.metadata && !snap.metadata.fromCache) lastServerAt = Date.now();
      var changed = false, fromCache = !!(snap.metadata && snap.metadata.fromCache);
      snap.docChanges().forEach(function (ch) {
        if (ch.type === 'removed') return;
        var key = ch.doc.id;
        // Cached (possibly days old) copies never replace a whole-value key.
        if (fromCache && !isMergeKey(key) && _getItem(key) !== null) return;
        // Skip echoes of our own writes (within 3 seconds). Merged keys
        // don't need this guard — re-merging identical data is a no-op —
        // and skipping them could swallow a genuine edit from another
        // device that lands inside the window.
        // A non-merged key with a local change still waiting to upload keeps
        // the local value; it goes up when the queue flushes.
        if (!isMergeKey(key) && (recentWrites.has(key) || queuedPush.has(key))) return;
        try {
          var data = ch.doc.data();
          if (data.d === undefined) return;
          if (applyRemote(key, data.d, parseJSON(data.x), data.t)) changed = true;
        } catch (e) { console.warn('[sync] could not apply', key, e); }
      });
      if (changed) rerender();
      clearSyncError();
    }, function (err) { syncError('listen', err); });
  }

  /* ══════════════════════════════════════════════════════════════
     CATCH UP ON RESUME
     The iPhone home-screen app is usually resumed from the background,
     not reloaded. While it sleeps, iOS drops the live Firestore
     connection, and WebKit often breaks the IndexedDB connection that
     Firestore's offline cache runs on. The listener then never fires
     again and the app keeps showing old data while the pill still says
     "Synced" (the "8 tasks overdue on the phone" bug). So whenever the
     app comes back to the front, and every few minutes while it is
     open, ask the SERVER for the current data, merge it in, and restart
     the listener. If Firestore can't answer at all while the device is
     online, the SDK is stuck, and only a page reload fixes that.
     ══════════════════════════════════════════════════════════════ */
  var lastServerAt = 0;          // last time we know we had fresh server data
  var persistenceOn = true;
  var NO_PERSIST_KEY = '__syncNoCache', NO_PERSIST_FOR = 3 * 24 * 60 * 60 * 1000;
  var resyncing = false, lastResyncAt = 0;
  var RESYNC_MIN_GAP = 4000;     // don't stack catch-ups on rapid focus events
  var RESYNC_TIMEOUT = 10000;    // a healthy server read takes well under this
  var RESYNC_EVERY   = 5 * 60 * 1000;

  function withTimeout(promise, ms) {
    return new Promise(function (resolve, reject) {
      var t = setTimeout(function () { reject(new Error('timeout')); }, ms);
      promise.then(function (v) { clearTimeout(t); resolve(v); }, function (e) { clearTimeout(t); reject(e); });
    });
  }

  function resync(reason) {
    if (!db || !user || resyncing || document.hidden) return;
    if (Date.now() - lastResyncAt < RESYNC_MIN_GAP) return;
    resyncing = true; lastResyncAt = Date.now();
    // Send anything this device still has queued first, so the server
    // copy we read back already includes it.
    if (queuedPush.size) flushQueuedPushes();
    var req;
    try { req = userCol().get({ source: 'server' }); }
    catch (e) { req = Promise.reject(e); }   // SDK in a failed state throws right away
    withTimeout(req, RESYNC_TIMEOUT).then(function (snap) {
      resyncing = false;
      lastServerAt = Date.now();
      if (applySnap(snap, true)) rerender();
      clearSyncError();
      if (!ready) { finishFirstPull(); return; }   // first pull never finished: this one counts
      listen();   // revive the live listener in case it died in the background
    }).catch(function (e) {
      resyncing = false;
      console.warn('[sync] catch-up (' + reason + ') failed', e);
      if (navigator.onLine === false) return;   // really offline: wait for 'online'
      stuckReload(e);
    });
  }

  // Firestore answered nothing while the device is online. Reload once
  // (not more than every 2 minutes, so a real outage can't loop), after
  // the queued writes were handed to Firestore above.
  // Remember that this device couldn't reach the server, so the next load
  // runs without the (possibly wedged) Firestore offline cache.
  function markStuck() {
    if (!persistenceOn) return;
    try { _setItem(NO_PERSIST_KEY, String(Date.now())); } catch (_) {}
  }
  function stuckReload(e) {
    markStuck();
    var last = +(sessionStorage.getItem('syncStuckReloadAt') || 0);
    if (Date.now() - last < 2 * 60 * 1000) { syncError('catch-up', e); return; }
    var a = document.activeElement;
    if (a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) { syncError('catch-up', e); return; }
    try { sessionStorage.setItem('syncStuckReloadAt', String(Date.now())); } catch (_) {}
    setTimeout(function () { location.reload(); }, 300);
  }

  document.addEventListener('visibilitychange', function () { if (!document.hidden) resync('visible'); });
  window.addEventListener('pageshow', function (ev) { if (ev.persisted) resync('pageshow'); });
  window.addEventListener('focus', function () { resync('focus'); });
  window.addEventListener('online', function () { resync('online'); });
  setInterval(function () {
    if (Date.now() - lastServerAt > RESYNC_EVERY) resync('interval');
  }, 60 * 1000);

  /* ══════════════════════════════════════════════════════════════
     INTERCEPT localStorage
     Wraps setItem and removeItem so every save automatically
     syncs to Firestore. The rest of the dashboard code doesn't
     need to know about Firebase at all.
     ══════════════════════════════════════════════════════════════ */
  // Installed on Storage.prototype, not on the localStorage object itself.
  // Safari (the iPhone app) treats `localStorage.setItem = fn` as saving an
  // item NAMED "setItem" instead of replacing the method, so on the phone
  // the hook never ran: changes there were saved locally but never sent to
  // the cloud, and the next pull put the old cloud copy back ("Tweaks
  // settings don't stay"). Chrome allowed the old way, so the laptop worked.
  function syncedSetItem(key, value) {
    key = String(key); value = String(value);
    // For merged keys: stamp modified times on changed items and record
    // tombstones for items that just got deleted, before storing.
    if (isMergeKey(key)) value = stampAndTrack(key, _getItem(key), value);
    // Only after the first cloud pull: startup code writes defaults while the
    // page loads, and those must not beat the real cloud copy.
    // While signed out (auth answered: no user) edits count too, so they go up
    // instead of being replaced by the older cloud copy once the device signs in.
    else if ((ready || signedOut) && SYNCED_KEYS.has(key) && _getItem(key) !== value) setEdit(key, Date.now());
    safeSet(key, value);
    pushOne(key, value);       // also push to cloud
  }

  /* ── Full storage ────────────────────────────────────────────
     Safari gives a site about 5 MB of localStorage. Once it is full,
     every save throws, and before this the error went nowhere: a setting
     looked changed, then reverted on the next open. Now we clear out
     caches that rebuild themselves and try again; if it still won't fit,
     a banner says so, and synced keys still go to the cloud from memory
     (`memOnly`, which reads see first) so nothing is lost this session.
     ─────────────────────────────────────────────────────────── */
  var storageIsFull = false;
  function isQuota(e) {
    return e && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22 || e.code === 1014);
  }
  function freeSpace() {
    ['weatherCache', 'paletteCache'].forEach(function (k) { try { _removeItem(k); } catch (_) {} });
    if (_getItem('dashboard.blocks.layout.v4')) {
      ['dashboard.blocks.layout.v1', 'dashboard.blocks.layout.v2'].forEach(function (k) { try { _removeItem(k); } catch (_) {} });
    }
  }
  function safeSet(key, value) {
    try { _setItem(key, value); memOnly.delete(key); return true; }
    catch (e) {
      if (!isQuota(e)) throw e;
      freeSpace();
      try { _setItem(key, value); memOnly.delete(key); return true; }
      catch (e2) {
        if (!isQuota(e2)) throw e2;
        memOnly.set(key, value);
        console.error('[sync] storage full, could not save', key);
        storageIsFull = true;
        showFullBanner();
        return false;
      }
    }
  }
  function showFullBanner() {
    if (document.getElementById('storageFullBanner') || !document.body) return;
    var b = document.createElement('div');
    b.id = 'storageFullBanner';
    b.style.cssText =
      'position:fixed;left:50%;bottom:10px;transform:translateX(-50%);z-index:9999;' +
      'padding:6px 12px;border-radius:999px;font:500 11px/1.3 var(--font-b,sans-serif);color:#fff;' +
      'background:rgba(220,38,38,0.92);box-shadow:0 2px 10px rgba(0,0,0,0.25);cursor:pointer;max-width:90vw;text-align:center;';
    b.textContent = 'This device\'s storage for the dashboard is full, so changes may not save here. Tap to dismiss.';
    b.onclick = function () { b.remove(); };
    document.body.appendChild(b);
  }

  function syncedRemoveItem(key) {
    key = String(key);
    _removeItem(key);          // remove locally as normal
    memOnly.delete(key);
    queuedPush.delete(key);
    setEdit(key, 0);
    if (isMergeKey(key)) _removeItem(TOMB_PREFIX + key);
    // Also remove from cloud
    if (db && user && SYNCED_KEYS.has(key)) {
      userCol().doc(key).delete().catch(function () {});
    }
  }

  var hookOk = false;
  (function installHooks() {
    var proto = window.Storage && Storage.prototype;
    if (!proto) return;
    var origSet = proto.setItem, origGet = proto.getItem, origRemove = proto.removeItem;
    proto.setItem = function (k, v) { return this === localStorage ? syncedSetItem(k, v) : origSet.call(this, k, v); };
    proto.getItem = function (k) { return this === localStorage ? _getItem(String(k)) : origGet.call(this, k); };
    proto.removeItem = function (k) { return this === localStorage ? syncedRemoveItem(k) : origRemove.call(this, k); };
    hookOk = localStorage.setItem === proto.setItem;
    // Clean up the junk items the old instance-assignment created on Safari.
    ['setItem', 'getItem', 'removeItem'].forEach(function (k) {
      try { if (_rawGetItem(k) !== null) _removeItem(k); } catch (_) {}
    });
  })();

  /* ══════════════════════════════════════════════════════════════
     HELPERS
     ══════════════════════════════════════════════════════════════ */
  function userCol() {
    return db.collection('users').doc(user.uid).collection('dashboard');
  }

  // Re-render every section of the dashboard after receiving
  // new data from the cloud.
  function rerender() {
    // Notes cards are built by blocks.js, not window.dash, so refresh them (and the full Notes page) too.
    try { if (window.blocks && window.blocks.notes) window.blocks.notes.refresh(); } catch (e) { console.warn('[sync] notes refresh', e); }
    try { if (window.notes && window.notes.refresh) window.notes.refresh(); } catch (e) { console.warn('[sync] notes page refresh', e); }
    // Tweaks keeps its settings in memory; re-read them so the screen matches
    // and a later tweak on this device can't send an old copy back up.
    try { if (window.tweaks && window.tweaks.reload) window.tweaks.reload(); } catch (e) { console.warn('[sync] tweaks reload', e); }
    var d = window.dash;
    if (!d) return;
    // Each section re-renders independently so one hiccup can't stop the rest.
    [
      'initHeader', 'renderQlinks', 'applySideRailBg', 'renderHabits',
      'renderPlannerTabs', 'renderTaskClassSelect', 'renderPlanner',
      'renderLife', 'renderShopping', 'renderCurrentlyTabs', 'renderAgenda',
      'renderDates', 'renderGoals', 'renderCurrently', 'renderHealth',
      'renderPeople', 'applyAllCardBgs'
    ].forEach(function (fn) {
      try { if (typeof d[fn] === 'function') d[fn](); }
      catch (e) { console.warn('[sync] rerender error in ' + fn, e); }
    });
  }

  // Update the sync button in the header
  function renderSyncUI() {
    var btn = document.getElementById('syncBtn');
    if (!btn) return;

    if (!db) {
      // Firebase not configured
      btn.innerHTML = '<span class="sync-dot offline"></span> Local only';
      btn.title = 'Firebase not configured yet';
      btn.onclick = function () { alert('Firebase is not configured. See the setup instructions in firebase-sync.js.'); };
      return;
    }

    if (user && lastError) {
      var hint = /permission/i.test(lastError.msg)
        ? 'Firestore security rules are blocking this account — data stays on this device. Fix the rules in the Firebase console.'
        : lastError.msg;
      btn.innerHTML = '<span class="sync-dot error"></span> Sync error';
      btn.title = 'Sync failing at: ' + lastError.where + '\n' + hint + '\n\nClick to sign out.';
      btn.onclick = signOut;
    } else if (user) {
      btn.innerHTML = '<span class="sync-dot"></span> Synced';
      btn.title = 'Signed in as ' + (user.email || 'Google user') + ' — click to sign out';
      btn.onclick = signOut;
    } else {
      btn.innerHTML = 'Sign in to sync';
      btn.title = 'Sign in with Google to sync across all your devices';
      btn.onclick = signIn;
    }
  }

  /* ── Boot ──────────────────────────────────────────────────── */
  // Sync check (Tweaks > "Run sync check"): a plain-text report of what this
  // device's sync is doing, for debugging on a phone without dev tools.
  function fmtT(ms) { if (!ms) return 'never'; var d = new Date(ms); return d.toLocaleString(); }
  function check() {
    var out = [], local = parseJSON(_getItem('tweaksState')) || {};
    var prevProbe = _rawGetItem('__syncProbe');
    try { _setItem('__syncProbe', String(Date.now())); } catch (e) { out.push('probe write FAILED: ' + (e && e.name)); }
    var probeBack = _rawGetItem('__syncProbe');
    out.push('page: ' + ((document.querySelector('script[src*="firebase-sync.js"]') || {}).src || '').split('?')[1]);
    out.push('standalone app: ' + (!!(navigator.standalone || (window.matchMedia && matchMedia('(display-mode: standalone)').matches))));
    out.push('save hook: ' + (hookOk && localStorage.setItem === Storage.prototype.setItem ? 'ok' : 'NOT INSTALLED'));
    out.push('ever signed in here: ' + !!_rawGetItem('__syncEverSignedIn'));
    out.push('signed in: ' + !!user + ', first pull done: ' + ready + ', online: ' + navigator.onLine);
    if (user) out.push('account: ' + String(user.email || '?').replace(/^(.{3}).*@/, '$1…@') + ' (id ' + String(user.uid).slice(0, 6) + ')');
    out.push('offline cache: ' + (persistenceOn ? 'on' : 'off (server was unreachable)'));
    out.push('last error: ' + (lastError ? lastError.where + ' ' + lastError.code + ' ' + lastError.msg : 'none'));
    out.push('last fresh server data: ' + fmtT(lastServerAt));
    out.push('queued: ' + queuedPush.size + ', waiting for first pull: ' + pendingWrites.size + ', unsent edits: ' + Object.keys(getEdits()).join(',') );
    out.push('previous check on this device: ' + (prevProbe ? fmtT(+prevProbe) : 'none') + ', save test: ' + (probeBack ? 'ok' : 'FAILED'));
    out.push('dark mode setting: ' + _rawGetItem('polishMode'));
    out.push('local tweaks: theme=' + local.theme + ' palette=' + (local.palette || '-') + ' density=' + local.density + ' font=' + local.fontPreset);
    var feed = parseJSON(_getItem('calendarFeed'));
    out.push('calendar feed here: ' + (feed ? fmtT(feed.updated) + ' (' + ((feed.events || []).length) + ' events)' : 'none'));
    if (!db || !user) return Promise.resolve(out.join('\n'));
    var ref = userCol().doc('tweaksState');
    function describe(label, snap) {
      if (!snap || !snap.exists) { out.push(label + ': no doc'); return; }
      var d = snap.data(), v = parseJSON(d.d) || {};
      out.push(label + ': saved ' + fmtT(tsMillis(d.t)) + ' palette=' + (v.palette || '-') + ' density=' + v.density + (d.d === _getItem('tweaksState') ? ' (same as local)' : ' (DIFFERENT)'));
    }
    return Promise.resolve().then(function () { return ref.get({ source: 'cache' }); }).then(function (s) { describe('cached cloud tweaks', s); }, function (e) { out.push('cached cloud tweaks: ' + (e && e.code)); })
      .then(function () { return withTimeout(Promise.resolve().then(function () { return ref.get({ source: 'server' }); }), 8000); })
      .then(function (s) { describe('server tweaks', s); }, function (e) { out.push('server tweaks: FAILED ' + ((e && (e.code || e.message)) || e)); })
      .then(function () { return withTimeout(Promise.resolve().then(function () { return userCol().doc('calendarFeed').get({ source: 'server' }); }), 8000); })
      .then(function (s) { var v = s && s.exists && parseJSON(s.data().d); out.push('server calendar feed: ' + (v ? fmtT(v.updated) : 'none')); }, function (e) { out.push('server calendar feed: FAILED ' + ((e && (e.code || e.message)) || e)); })
      .then(function () { return out.join('\n'); });
  }

  window.firebaseSync = { init: init, signIn: signIn, signOut: signOut, resync: resync, check: check, storageFull: function () { return storageIsFull; },
    // What backup.js needs to know about the synced data.
    backup: {
      keys: function () { return Array.from(SYNCED_KEYS); },
      shape: function (key) {
        if (isDayHistoryKey(key)) return { kind: 'days' };
        if (BUCKET_KEYS[key]) return { kind: 'buckets', buckets: BUCKET_KEYS[key] };
        return { kind: ID_ARRAY_KEYS.has(key) ? 'list' : 'value' };
      },
      deletedIds: function (key) { return getTombs(key).map(function (t) { return t.id; }); },
      // Show the restored values, then send them. Resolves once the cloud has them (or after 10s).
      send: function () { rerender(); return withTimeout(flushQueuedPushes(), 10000).catch(function () {}); },
      ready: function () { return !!user && ready && lastServerAt > 0 && !lastError; }
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
