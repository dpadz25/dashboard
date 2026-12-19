/* ═══════════════════════════════════════════════════════════════
   CALENDAR SYNC BUTTON: small refresh icon on the Agenda card header.

   Starts the "Sync calendar" GitHub Action right away (workflow_dispatch)
   instead of waiting for GitHub's schedule, which runs late on this repo.
   It then follows the run, and when it finishes it asks firebase-sync to
   re-read the cloud so the new calendarFeed lands without a reload.

   Permission: a fine-grained GitHub token limited to this one repo with
   only "Actions: Read and write". It can start and watch jobs, nothing
   else (no access to code or files). Asked for on first tap and kept in
   localStorage 'calSyncToken'. Deliberately NOT in SYNCED_KEYS, so it
   stays on the device where it was typed.
   ═══════════════════════════════════════════════════════════════ */
(function () {
  var REPO = 'dpadz25/dashboard';
  var WORKFLOW = 'sync-calendar.yml';
  var TOKEN_KEY = 'calSyncToken';
  var API = 'https://api.github.com/repos/' + REPO + '/actions';
  var POLL_MS = 6000, GIVE_UP_MS = 5 * 60 * 1000;
  var busy = false, btn = null;

  var ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 1-15.5 6.2L3 16"/><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5"/><path d="M3 21v-5h5"/></svg>';
  var CHECK = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  var WARN = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M12 7v6"/><path d="M12 17h.01"/></svg>';

  function getToken() {
    var t = localStorage.getItem(TOKEN_KEY);
    if (t) return t;
    var entered = window.prompt(
      'Calendar sync needs a GitHub token (one time on this device).\n\n' +
      'github.com > Settings > Developer settings > Fine-grained tokens > Generate new token.\n' +
      'Repository access: only ' + REPO + '\n' +
      'Permissions: Actions > Read and write (nothing else).\n\n' +
      'Paste the token here:');
    entered = (entered || '').trim();
    if (!entered) return null;
    localStorage.setItem(TOKEN_KEY, entered);
    return entered;
  }

  function gh(path, token, opts) {
    opts = opts || {};
    return fetch(API + path, {
      method: opts.method || 'GET',
      cache: 'no-store',
      headers: {
        'Accept': 'application/vnd.github+json',
        'Authorization': 'Bearer ' + token,
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
  }

  function setState(state, title) {
    if (!btn) return;
    btn.classList.remove('is-busy', 'is-done', 'is-fail');
    if (state) btn.classList.add('is-' + state);
    btn.innerHTML = state === 'done' ? CHECK : state === 'fail' ? WARN : ICON;
    btn.title = title;
    btn.setAttribute('aria-label', title);
  }
  function settle(state, title) {
    busy = false;
    setState(state, title);
    setTimeout(function () { if (!busy) setState('', 'Sync calendars now'); }, 6000);
  }

  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  async function run() {
    if (busy) return;
    var token = getToken();
    if (!token) return;
    busy = true;
    setState('busy', 'Syncing calendars…');
    var started = Date.now();
    try {
      var res = await gh('/workflows/' + WORKFLOW + '/dispatches', token, { method: 'POST', body: { ref: 'main' } });
      if (res.status === 401 || res.status === 403 || res.status === 404) {
        localStorage.removeItem(TOKEN_KEY);
        return settle('fail', 'GitHub token was rejected. Tap to enter a new one.');
      }
      if (!res.ok) return settle('fail', 'Could not start the sync (GitHub ' + res.status + ').');

      // Find the run this tap started, then wait for it to finish.
      var runId = null;
      while (Date.now() - started < GIVE_UP_MS) {
        await wait(POLL_MS);
        var r = await gh('/workflows/' + WORKFLOW + '/runs?event=workflow_dispatch&per_page=5', token);
        if (!r.ok) continue;
        var runs = ((await r.json()).workflow_runs || []);
        var mine = runs.filter(function (x) {
          return runId ? x.id === runId : Date.parse(x.created_at) >= started - 30000;
        })[0];
        if (!mine) continue;
        runId = mine.id;
        if (mine.status !== 'completed') continue;
        if (mine.conclusion !== 'success') return settle('fail', 'Calendar sync failed on GitHub. Try again later.');
        if (window.firebaseSync && window.firebaseSync.resync) window.firebaseSync.resync('calendar');
        return settle('done', 'Calendars synced');
      }
      settle('fail', 'Sync is taking long. It will still land when GitHub finishes.');
    } catch (e) {
      settle('fail', 'Could not reach GitHub. Check your connection.');
    }
  }

  function addStyle() {
    if (document.getElementById('calSyncCss')) return;
    var st = document.createElement('style');
    st.id = 'calSyncCss';
    st.textContent =
      '.cal-sync-btn.icon-btn{width:26px;height:26px;margin-left:6px;border-color:transparent;background:transparent;display:inline-flex;vertical-align:middle}' +
      '.cal-sync-btn.icon-btn:hover{background:var(--surface3)}' +
      '.cal-sync-btn svg{width:14px;height:14px}' +
      '.cal-sync-btn.is-busy svg{animation:calSyncSpin 1s linear infinite}' +
      '.cal-sync-btn.is-done{color:#2e9e6a}' +
      '.cal-sync-btn.is-fail{color:#d4553f}' +
      '@keyframes calSyncSpin{to{transform:rotate(360deg)}}' +
      '@media (hover:none){.cal-sync-btn.icon-btn{width:34px;height:34px;margin:-4px 0 -4px 2px}}';
    document.head.appendChild(st);
  }

  function mount() {
    addStyle();
    var card = document.querySelector('[data-card-id="agenda"]');
    // Next to the "Agenda" title, not in the tab strip: the strip scrolls
    // sideways on the phone and would hide the button off the end.
    var label = card && card.querySelector('.sec-label');
    if (!label || card.querySelector('.cal-sync-btn')) return;
    btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'icon-btn cal-sync-btn';
    setState('', 'Sync calendars now');
    btn.addEventListener('click', function (e) { e.stopPropagation(); run(); });
    label.appendChild(btn);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
  window.calSync = { run: run };
})();
