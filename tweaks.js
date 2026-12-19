/* ═══════════════════════════════════════════════════════════════
   TWEAKS PANEL — theme + fonts + modules + backgrounds (v3)
   ═══════════════════════════════════════════════════════════════ */
(function () {
'use strict';
const $ = window.dashUtil.$;
const compressImage = window.dashImg ? window.dashImg.compressImage : null;

const DEFAULTS = /*EDITMODE-BEGIN*/{
  "theme": "sky",
  "fontPreset": "theme",
  "showQuicklinks": true,
  "showDaystrip": true,
  "showLife": true,
  "showCurrently": true,
  "showGoals": true,
  "showHealth": true,
  "showPeople": true,
  "density": "comfy",
  "name": "Delan",
  "pageBgOverlay": 55,
  "pageBgZoom": 100,
  "pageBgPosX": 50,
  "pageBgPosY": 50,
  "headerBgIntensity": 70,
  "railBgIntensity": 55,
  "railBgOverlay": 35,
  "railBgZoom": 100,
  "railBgPosX": 50,
  "railBgPosY": 50,
  "panelOpacity": 86
}/*EDITMODE-END*/;

let state, stateRaw;
function readState() {
  stateRaw = localStorage.getItem('tweaksState');
  state = { ...DEFAULTS, ...(window.dashUtil.load('tweaksState', {})) };
  // The redesign only exists in Sky and Forest. A saved older theme (paper, amber, dusk) would show half-styled.
  if (state.theme !== 'sky' && state.theme !== 'forest') { state.theme = 'sky'; state.fontPinned = false; }
  // First time on a new theme: use its fonts unless a font was picked on purpose after this.
  if ((state.theme === 'sky' || state.theme === 'forest') && !state.fontPinned) state.fontPreset = 'theme';
}
readState();
// Settings changed on another device (cloud sync wrote tweaksState): pick them up so the
// screen matches what's saved, and so the next tweak here doesn't push an old copy back.
function reload() {
  if (localStorage.getItem('tweaksState') === stateRaw) return;
  readState();
  applyState();
  if (panelOpen) renderPanel();
}
function saveState() {
  window.dashUtil.save('tweaksState', state);
  stateRaw = localStorage.getItem('tweaksState');
}
let pageBg = null; // loaded from the image store once it's ready (see window load handler)

let panelOpen = false;

// ─── FONT PRESETS ────────────────────────────────────────────
// Each preset overrides --font-d (display), --font-b (body), --font-s (serif accents)
const FONT_PRESETS = {
  modern: {
    name: 'Modern',
    note: 'Bricolage + Inter (default)',
    d: `'Bricolage Grotesque', -apple-system, sans-serif`,
    b: `'Inter', -apple-system, sans-serif`,
    s: `'Instrument Serif', Georgia, serif`,
    google: 'Bricolage+Grotesque:opsz,wght@12..96,300;12..96,400;12..96,700;12..96,800&family=Inter:wght@300;400;500;600;700&family=Instrument+Serif:ital@0;1',
  },
  editorial: {
    name: 'Editorial',
    note: 'Playfair + Source Serif',
    d: `'Playfair Display', Georgia, serif`,
    b: `'Source Serif Pro', 'Source Serif 4', Georgia, serif`,
    s: `'Playfair Display', Georgia, serif`,
    google: 'Playfair+Display:ital,wght@0,500;0,700;0,800;1,500&family=Source+Serif+Pro:ital,wght@0,300;0,400;0,600;1,400',
  },
  georgia: {
    name: 'Georgia',
    note: 'Classic on-device serif',
    d: `Georgia, 'Times New Roman', serif`,
    b: `Georgia, 'Times New Roman', serif`,
    s: `Georgia, 'Times New Roman', serif`,
    google: '',
  },
  times: {
    name: 'Times',
    note: 'Times New Roman everywhere',
    d: `'Times New Roman', Times, serif`,
    b: `'Times New Roman', Times, serif`,
    s: `'Times New Roman', Times, serif`,
    google: '',
  },
  garamond: {
    name: 'Garamond',
    note: 'EB Garamond — bookish & warm',
    d: `'EB Garamond', Garamond, Georgia, serif`,
    b: `'EB Garamond', Garamond, Georgia, serif`,
    s: `'EB Garamond', Garamond, Georgia, serif`,
    google: 'EB+Garamond:ital,wght@0,400;0,500;0,700;1,400',
  },
  mono: {
    name: 'Mono',
    note: 'IBM Plex Mono — terminal vibes',
    d: `'IBM Plex Mono', ui-monospace, monospace`,
    b: `'IBM Plex Mono', ui-monospace, monospace`,
    s: `'IBM Plex Mono', ui-monospace, monospace`,
    google: 'IBM+Plex+Mono:ital,wght@0,300;0,400;0,500;0,600;1,400',
  },
  sans: {
    name: 'Clean Sans',
    note: 'System sans only — fast & crisp',
    d: `-apple-system, 'Helvetica Neue', Helvetica, Arial, sans-serif`,
    b: `-apple-system, 'Helvetica Neue', Helvetica, Arial, sans-serif`,
    s: `Georgia, 'Times New Roman', serif`,
    google: '',
  },
};

// "Match theme" leaves the fonts to the theme itself (Sky and Forest each bring their own).
FONT_PRESETS.theme = { name: 'Match theme', note: 'Fonts come from the theme', d: '', b: '', s: '', google: '' };

const loadedFontKeys = new Set(['modern']);
function ensureFontLoaded(presetKey) {
  if (loadedFontKeys.has(presetKey)) return;
  const preset = FONT_PRESETS[presetKey];
  if (!preset || !preset.google) { loadedFontKeys.add(presetKey); return; }
  const linkId = 'tweak-font-' + presetKey;
  if (document.getElementById(linkId)) { loadedFontKeys.add(presetKey); return; }
  const link = document.createElement('link');
  link.id = linkId;
  link.rel = 'stylesheet';
  link.href = `https://fonts.googleapis.com/css2?family=${preset.google}&display=swap`;
  document.head.appendChild(link);
  loadedFontKeys.add(presetKey);
}

function applyFontPreset() {
  const key = FONT_PRESETS[state.fontPreset] ? state.fontPreset : 'modern';
  ensureFontLoaded(key);
  const p = FONT_PRESETS[key];
  if (key === 'theme') {
    ['--font-d', '--font-b', '--font-s'].forEach((v) => document.documentElement.style.removeProperty(v));
    document.documentElement.setAttribute('data-font', key);
    return;
  }
  document.documentElement.style.setProperty('--font-d', p.d);
  document.documentElement.style.setProperty('--font-b', p.b);
  document.documentElement.style.setProperty('--font-s', p.s);
  document.documentElement.setAttribute('data-font', key);
}

function applyState() {
  document.documentElement.setAttribute('data-theme', state.theme);
  // Color themes (palette.js) sit on top of the Sky layout.
  if (window.dashPalette) window.dashPalette.apply(state);
  applyFontPreset();
  toggleSection('quicklinks', state.showQuicklinks);
  document.body.classList.toggle('no-rail', !state.showQuicklinks);
  const fab = $('qlinksFab');
  if (fab) fab.style.display = state.showQuicklinks ? '' : 'none';
  toggleSection('daystrip', state.showDaystrip);
  toggleSection('life', state.showLife);
  toggleSection('currently', state.showCurrently);
  toggleSection('goals', state.showGoals);
  toggleSection('health', state.showHealth);
  toggleSection('people', state.showPeople);

  if (state.density === 'compact') {
    document.documentElement.style.setProperty('--r', '10px');
    document.body.style.fontSize = '13px';
  } else {
    document.documentElement.style.removeProperty('--r');
    document.body.style.fontSize = '14px';
  }

  if (window.dash && window.dash.initHeader) window.dash.initHeader();
  if (window.dash && window.dash.renderQlinks) window.dash.renderQlinks();

  applyBackgrounds();
}

function applyBackgrounds() {
  const body = document.body;
  // Frosted widget-panel opacity (used by tiles & the Tomorrow tee-up over a
  // card photo). Lower = more of the photo shows through the panels.
  document.documentElement.style.setProperty('--panel-opacity', (state.panelOpacity ?? 86) + '%');
  if (pageBg) {
    // Use a blob: object URL — a multi-MB data URL in a CSS var is silently
    // dropped by the browser (the bug big photos hit). See dashImg.cssUrl.
    const bgUrl = (window.dashImg && window.dashImg.cssUrl) ? window.dashImg.cssUrl('pageBg', pageBg) : pageBg;
    body.style.setProperty('--user-bg', `url("${bgUrl}")`);
    body.style.setProperty('--bg-overlay', (1 - (state.pageBgOverlay / 100)).toFixed(2));
    body.style.setProperty('--bg-zoom', ((state.pageBgZoom ?? 100) / 100).toFixed(3));
    body.style.setProperty('--bg-pos-x', (state.pageBgPosX ?? 50) + '%');
    body.style.setProperty('--bg-pos-y', (state.pageBgPosY ?? 50) + '%');
    body.setAttribute('data-has-bg', '1');
  } else {
    if (window.dashImg && window.dashImg.cssUrl) window.dashImg.cssUrl('pageBg', null);
    body.style.removeProperty('--user-bg');
    body.style.removeProperty('--bg-overlay');
    body.style.removeProperty('--bg-zoom');
    body.style.removeProperty('--bg-pos-x');
    body.style.removeProperty('--bg-pos-y');
    body.removeAttribute('data-has-bg');
  }

  // Side rail background image — mirror the page-bg controls (overlay, zoom, position)
  const rail = $('sideRail');
  if (rail) {
    rail.style.setProperty('--rail-bg-overlay', (1 - ((state.railBgOverlay ?? 35) / 100)).toFixed(2));
    rail.style.setProperty('--rail-bg-zoom', ((state.railBgZoom ?? 100) / 100).toFixed(3));
    rail.style.setProperty('--rail-bg-pos-x', (state.railBgPosX ?? 50) + '%');
    rail.style.setProperty('--rail-bg-pos-y', (state.railBgPosY ?? 50) + '%');
  }
}

function toggleSection(id, show) {
  document.querySelectorAll(`[data-section="${id}"]`).forEach(el => {
    el.style.display = show ? '' : 'none';
  });
}

function persist() {
  saveState();
  applyState();
  renderPanel();
}

function setKey(key, value) {
  state[key] = value;
  // Picking the new themes also hands the fonts back to the theme.
  if (key === 'theme' && (value === 'sky' || value === 'forest')) { state.fontPreset = 'theme'; state.fontPinned = false; state.palette = ''; }
  if (key === 'fontPreset') state.fontPinned = true;
  persist();
  try {
    window.parent.postMessage({ type: '__edit_mode_set_keys', edits: { [key]: value } }, '*');
  } catch (e) {}
}

// Several keys at once (palette picks), one save + re-render.
function setMany(obj) {
  Object.assign(state, obj);
  persist();
}
// Save without applying or re-rendering (the color picker already applied it live).
function setQuiet(key, value) {
  state[key] = value;
  saveState();
}

// Lightweight live update for sliders — applies visual change & persists,
// but skips the full panel re-render so the slider thumb keeps tracking.
// Also updates the value label next to the slider.
function setLive(key, value) {
  state[key] = value;
  saveState();
  applyBackgrounds();
  // Update the inline value label, if present.
  const panel = $('tweaksPanel');
  if (!panel) return;
  const labels = panel.querySelectorAll('.tweak-row');
  labels.forEach(row => {
    const next = row.nextElementSibling;
    if (next && next.tagName === 'INPUT' && next.getAttribute('oninput')?.includes(`'${key}'`)) {
      const valEl = row.querySelector('.tweak-slider-value');
      if (valEl) valEl.textContent = value + '%';
    }
  });
}

function uploadPageBg() {
  if (!compressImage) return;
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*,.heic,.heif,.avif';
  input.onchange = e => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    // 3200px is sharper than any screen shows it; bigger photos made iPhone
    // run out of memory and flash cards blank while scrolling.
    compressImage(file, 3200, dataUrl => {
      pageBg = dataUrl;
      window.dashStore.set('pageBg', dataUrl);
      applyBackgrounds();
      renderPanel();
    });
  };
  input.click();
}

function uploadHeaderBg() { /* deprecated — use per-card system */ }
function clearHeaderBg()  { /* deprecated — use per-card system */ }

function clearPageBg() {
  pageBg = null;
  window.dashStore.del('pageBg');
  applyBackgrounds();
  renderPanel();
}

function resetPageBgPosition() {
  state.pageBgZoom = 100;
  state.pageBgPosX = 50;
  state.pageBgPosY = 50;
  persist();
}

function clearHeaderBg2() { /* removed */ }

function uploadRailBg() {
  // Re-render the panel once the new image is saved so the preview updates.
  if (window.dash && window.dash.pickSideRailBg) window.dash.pickSideRailBg(() => { applyBackgrounds(); renderPanel(); });
}
function clearRailBg() {
  if (window.dash && window.dash.clearSideRailBg) window.dash.clearSideRailBg();
  renderPanel();
}
function resetRailBgPosition() {
  state.railBgZoom = 100;
  state.railBgPosX = 50;
  state.railBgPosY = 50;
  persist();
}

function renderPanel() {
  const panel = $('tweaksPanel');
  if (!panel) return;
  const _oldBody = panel.querySelector('.tweaks-body');
  const _keepScroll = _oldBody ? _oldBody.scrollTop : 0;



  const railBg = window.dashStore.getCached('sideRailBg');
  // Blob URLs for the preview thumbnails — a 9 MB data URL inlined into
  // background-image fails the same way the live background did.
  const _cu = (window.dashImg && window.dashImg.cssUrl) ? window.dashImg.cssUrl : (k, v) => v;
  const pageBgUrl = pageBg ? _cu('pageBg', pageBg) : '';
  const railBgUrl = railBg ? _cu('sideRailBg', railBg) : '';

  panel.innerHTML = `
    <div class="tweaks-head" id="tweaksHead">
      <div class="tweaks-title">Tweaks</div>
      <button class="modal-close" onclick="window.tweaks.close()">${window.ICONS.x}</button>
    </div>
    <div class="tweaks-body">

      <div class="tweak-section">
        <div class="tweak-section-title">Theme</div>
        ${window.dashPalette ? window.dashPalette.panelHtml(state) : ''}
      </div>

      <div class="tweak-section">
        <div class="tweak-section-title">Appearance</div>
        <div class="theme-grid">
          ${['light','dark','auto'].map(m => `
            <button class="theme-swatch ${(window.polish && window.polish.getMode() === m) ? 'active' : ''}" onclick="window.polish && window.polish.setMode('${m}')">
              <div class="theme-swatch-name">${m === 'light' ? 'Light' : m === 'dark' ? 'Dark' : 'Match device'}</div>
            </button>`).join('')}
        </div>
      </div>

      <div class="tweak-section">
        <div class="tweak-section-title">Loading screen</div>
        <div class="theme-grid">
          ${[['theme','Match theme'],['sky','Sky'],['forest','Forest'],['off','Off']].map(([v, label]) => `
            <button class="theme-swatch ${(state.loaderStyle || 'theme') === v ? 'active' : ''}" onclick="window.tweaks.set('loaderStyle','${v}')">
              <div class="theme-swatch-name">${label}</div>
            </button>`).join('')}
        </div>
        <button class="btn-ghost" style="margin-top:0.6rem;font-size:0.75rem;padding:0.35rem 0.8rem" onclick="window.bootLoader && window.bootLoader.preview()">Preview</button>
      </div>

      <div class="tweak-section">
        <div class="tweak-section-title">Page width</div>
        <div class="theme-grid">
          <button class="theme-swatch ${(window.polish && window.polish.isWide()) ? '' : 'active'}" onclick="window.polish && window.polish.setWide(false)">
            <div class="theme-swatch-name">Centered</div>
          </button>
          <button class="theme-swatch ${(window.polish && window.polish.isWide()) ? 'active' : ''}" onclick="window.polish && window.polish.setWide(true)">
            <div class="theme-swatch-name">Wide</div>
          </button>
        </div>
      </div>

      <div class="tweak-section">
        <div class="tweak-section-title">Typeface</div>
        <div class="font-grid">
          ${Object.entries(FONT_PRESETS).map(([key, p]) => `
            <button class="font-swatch ${state.fontPreset === key ? 'active' : ''}" onclick="window.tweaks.set('fontPreset','${key}')" style="font-family:${p.b}">
              <div class="font-swatch-sample">Aa</div>
              <div class="font-swatch-info">
                <div class="font-swatch-name">${p.name}</div>
                <div class="font-swatch-note">${p.note}</div>
              </div>
            </button>
          `).join('')}
        </div>
      </div>

      <div class="tweak-section">
        <div class="tweak-section-title">Page Background</div>
        <div class="tweak-bg-preview ${pageBg?'has-image':''}" style="${pageBg?`background-image:url('${pageBgUrl}')`:''}">
          ${!pageBg ? 'No image' : ''}
          <button class="clear" onclick="window.tweaks.clearPageBg()" title="Remove">×</button>
        </div>
        <div class="tweak-bg-row">
          <button class="tweak-upload-btn" onclick="window.tweaks.uploadPageBg()">${pageBg?'Replace':'Upload'} image</button>
        </div>
        ${pageBg ? `
          <div style="margin-top:0.5rem">
            <div class="tweak-row"><span class="tweak-label">Overlay opacity</span><span class="tweak-slider-value">${state.pageBgOverlay}%</span></div>
            <input class="tweak-slider" type="range" min="0" max="95" value="${state.pageBgOverlay}"
                   oninput="window.tweaks.setLive('pageBgOverlay',+this.value)"
                   onchange="window.tweaks.set('pageBgOverlay',+this.value)"/>
            <div class="tweak-row" style="margin-top:0.55rem"><span class="tweak-label">Zoom</span><span class="tweak-slider-value">${state.pageBgZoom ?? 100}%</span></div>
            <input class="tweak-slider" type="range" min="100" max="400" step="5" value="${state.pageBgZoom ?? 100}"
                   oninput="window.tweaks.setLive('pageBgZoom',+this.value)"
                   onchange="window.tweaks.set('pageBgZoom',+this.value)"/>
            <div class="tweak-row" style="margin-top:0.55rem"><span class="tweak-label">Position X</span><span class="tweak-slider-value">${state.pageBgPosX ?? 50}%</span></div>
            <input class="tweak-slider" type="range" min="0" max="100" value="${state.pageBgPosX ?? 50}"
                   oninput="window.tweaks.setLive('pageBgPosX',+this.value)"
                   onchange="window.tweaks.set('pageBgPosX',+this.value)"/>
            <div class="tweak-row" style="margin-top:0.55rem"><span class="tweak-label">Position Y</span><span class="tweak-slider-value">${state.pageBgPosY ?? 50}%</span></div>
            <input class="tweak-slider" type="range" min="0" max="100" value="${state.pageBgPosY ?? 50}"
                   oninput="window.tweaks.setLive('pageBgPosY',+this.value)"
                   onchange="window.tweaks.set('pageBgPosY',+this.value)"/>
            <button class="tweak-upload-btn" style="margin-top:0.55rem" onclick="window.tweaks.resetPageBgPosition()">Reset zoom & position</button>
          </div>
        ` : ''}
        <div class="tweak-note">Tip: every card has its own image button (top-right) so you can customize backgrounds per module.</div>
        <div class="tweak-row" style="margin-top:0.6rem"><span class="tweak-label">Panel opacity</span><span class="tweak-slider-value">${state.panelOpacity ?? 86}%</span></div>
        <input class="tweak-slider" type="range" min="40" max="100" value="${state.panelOpacity ?? 86}"
               oninput="window.tweaks.setLive('panelOpacity',+this.value)"
               onchange="window.tweaks.set('panelOpacity',+this.value)"/>
        <div class="tweak-note">How see-through the widget panels are when a card has a background photo (e.g. the Tomorrow tee-up).</div>
      </div>

      <div class="tweak-section">
        <div class="tweak-section-title">Side Rail Background</div>
        <div class="tweak-bg-preview ${railBg?'has-image':''}" style="${railBg?`background-image:url('${railBgUrl}')`:''}">
          ${!railBg ? 'No image' : ''}
          <button class="clear" onclick="window.tweaks.clearRailBg()" title="Remove">×</button>
        </div>
        <div class="tweak-bg-row">
          <button class="tweak-upload-btn" onclick="window.tweaks.uploadRailBg()">${railBg?'Replace':'Upload'} image</button>
        </div>
        ${railBg ? `
          <div style="margin-top:0.5rem">
            <div class="tweak-row"><span class="tweak-label">Overlay opacity</span><span class="tweak-slider-value">${state.railBgOverlay ?? 35}%</span></div>
            <input class="tweak-slider" type="range" min="0" max="95" value="${state.railBgOverlay ?? 35}"
                   oninput="window.tweaks.setLive('railBgOverlay',+this.value)"
                   onchange="window.tweaks.set('railBgOverlay',+this.value)"/>
            <div class="tweak-row" style="margin-top:0.55rem"><span class="tweak-label">Zoom</span><span class="tweak-slider-value">${state.railBgZoom ?? 100}%</span></div>
            <input class="tweak-slider" type="range" min="100" max="400" step="5" value="${state.railBgZoom ?? 100}"
                   oninput="window.tweaks.setLive('railBgZoom',+this.value)"
                   onchange="window.tweaks.set('railBgZoom',+this.value)"/>
            <div class="tweak-row" style="margin-top:0.55rem"><span class="tweak-label">Position X</span><span class="tweak-slider-value">${state.railBgPosX ?? 50}%</span></div>
            <input class="tweak-slider" type="range" min="0" max="100" value="${state.railBgPosX ?? 50}"
                   oninput="window.tweaks.setLive('railBgPosX',+this.value)"
                   onchange="window.tweaks.set('railBgPosX',+this.value)"/>
            <div class="tweak-row" style="margin-top:0.55rem"><span class="tweak-label">Position Y</span><span class="tweak-slider-value">${state.railBgPosY ?? 50}%</span></div>
            <input class="tweak-slider" type="range" min="0" max="100" value="${state.railBgPosY ?? 50}"
                   oninput="window.tweaks.setLive('railBgPosY',+this.value)"
                   onchange="window.tweaks.set('railBgPosY',+this.value)"/>
            <button class="tweak-upload-btn" style="margin-top:0.55rem" onclick="window.tweaks.resetRailBgPosition()">Reset zoom &amp; position</button>
          </div>
        ` : ''}
      </div>

      <div class="tweak-section">
        <div class="tweak-section-title">Stickers</div>
        <div class="tweak-note" style="margin-top:0">PNG cutouts you can pin to widget corners or float over the background. Drag them into place in arrange mode. Stored on this device only.</div>
        <div class="tweak-bg-row" style="display:flex;gap:0.4rem;margin-top:0.5rem">
          <button class="tweak-upload-btn" onclick="window.stickers.add()">+ Add sticker</button>
          ${(window.stickers && window.stickers.list().length) ? `
            <button class="tweak-upload-btn ${window.stickers.isArranging() ? 'active' : ''}" onclick="window.stickers.toggleArrange()">
              ${window.stickers.isArranging() ? '✓ Done arranging' : 'Arrange stickers'}
            </button>` : ''}
        </div>
        ${window.stickers ? window.stickers.list().map(st => {
          const img = window.stickers.imgFor(st.id);
          return `
          <div class="sticker-row">
            <div class="sticker-thumb" style="${img ? `background-image:url('${img}')` : ''}"></div>
            <div class="sticker-controls">
              <div class="sticker-ctl"><label>Size</label>
                <input type="range" min="40" max="420" step="5" value="${st.size ?? 140}" class="tweak-slider"
                       oninput="window.stickers.set('${st.id}','size',this.value)"/></div>
              <div class="sticker-ctl"><label>Opacity</label>
                <input type="range" min="10" max="100" value="${st.opacity ?? 100}" class="tweak-slider"
                       oninput="window.stickers.set('${st.id}','opacity',this.value)"/></div>
              <div class="sticker-ctl"><label>Tilt</label>
                <input type="range" min="-180" max="180" value="${st.rot ?? 0}" class="tweak-slider"
                       oninput="window.stickers.set('${st.id}','rot',this.value)"/></div>
              <div class="sticker-layer-toggle">
                <button class="${st.flip?'active':''}" onclick="window.stickers.set('${st.id}','flip',${st.flip?0:1});window.tweaks.refresh()">Flip</button>
                <button class="${st.outline?'active':''}" onclick="window.stickers.set('${st.id}','outline',${st.outline?0:1});window.tweaks.refresh()">White edge</button>
                <button onclick="window.stickers.clearBg('${st.id}')">${window.dashStore.getCached('sticker:'+st.id+':orig')?'Restore background':'Clear background'}</button>
              </div>
              <div class="sticker-layer-toggle">
                <button class="${(st.layer||'above')==='above'?'active':''}" onclick="window.stickers.set('${st.id}','layer','above')">Over widgets</button>
                <button class="${st.layer==='behind'?'active':''}" onclick="window.stickers.set('${st.id}','layer','behind')">Behind widgets</button>
              </div>
            </div>
            <button class="sticker-del" title="Delete sticker" onclick="window.stickers.del('${st.id}')">×</button>
          </div>`;
        }).join('') : ''}
      </div>

      <div class="tweak-section">
        <div class="tweak-section-title">Density</div>
        <div class="tweak-row">
          <span class="tweak-label">Spacing</span>
          <div class="tweak-radio-row">
            <button class="tweak-radio ${state.density==='comfy'?'active':''}" onclick="window.tweaks.set('density','comfy')">Comfy</button>
            <button class="tweak-radio ${state.density==='compact'?'active':''}" onclick="window.tweaks.set('density','compact')">Compact</button>
          </div>
        </div>
      </div>

      <div class="tweak-section">
        <div class="tweak-section-title">Modules</div>
        ${[
          ['showQuicklinks','Side rail (Quick Links)'],
          ['showDaystrip','7-day strip (Week Ahead)'],
          ['showLife','Life Checklist'],
          ['showCurrently','Currently Reading/Watching/Playing'],
          ['showGoals','Goals'],
          ['showHealth','Apple Health'],
          ['showPeople','People I love'],
        ].map(([key,label]) => `
          <div class="tweak-row">
            <span class="tweak-label">${label}</span>
            <button class="tweak-toggle ${state[key]?'on':''}" onclick="window.tweaks.set('${key}',${!state[key]})"></button>
          </div>
        `).join('')}
      </div>

      ${window.notify ? window.notify.sectionHTML() : ''}

      <div class="tweak-section">
        <div class="tweak-section-title">Personal</div>
        <div class="tweak-row">
          <span class="tweak-label">Name</span>
          <input class="t-input" style="max-width:140px;font-size:0.75rem;padding:0.3rem 0.5rem" value="${state.name||''}"
                 onchange="window.tweaks.set('name',this.value)"/>
        </div>
      </div>

      <div class="tweak-section">
        <div class="tweak-section-title">This device's photos &amp; looks</div>
        <div class="tweak-label" id="tweakPersistStatus" style="font-size:0.72rem;margin-bottom:0.45rem">Checking storage…</div>
        <button class="tweak-upload-btn" onclick="window.tweaks.exportLooks()">Save backup file</button>
        <button class="tweak-upload-btn" style="margin-top:0.4rem" onclick="document.getElementById('tweakImportLooks').click()">Restore from backup file</button>
        <input type="file" id="tweakImportLooks" accept=".json,application/json" style="display:none" onchange="window.tweaks.importLooks(this.files[0]);this.value=''"/>
        <button class="tweak-upload-btn" style="margin-top:0.4rem" onclick="window.tweaks.syncCheck()">Run sync check</button>
        <pre id="tweakSyncCheck" style="display:none;white-space:pre-wrap;font-size:0.68rem;line-height:1.35;margin:0.45rem 0 0;user-select:text;-webkit-user-select:text"></pre>
      </div>

      <div class="tweak-section">
        <button class="btn-ghost" style="width:100%" onclick="window.tweaks.resetData()">Reset all data…</button>
      </div>
    </div>
  `;
  makeDraggable($('tweaksHead'), panel);
  if (window.dashPalette) window.dashPalette.bindPanel();
  showPersistStatus();
  // Rebuilding the panel resets its scroll; put it back where the user was.
  const _newBody = panel.querySelector('.tweaks-body');
  if (_newBody && _keepScroll) _newBody.scrollTop = _keepScroll;
}

/* ─── Device-local looks backup ──────────────────────────────
   Photos (IndexedDB) and a few look settings are device-local on
   purpose, so each device keeps its own customization. They are not
   in Firebase, so this file is the safety net if the browser ever
   clears site storage. Synced keys are never touched here. */
const LOCAL_LOOK_KEYS = ['stickers', 'customIcons'];
function isLocalLookKey(k) { return LOCAL_LOOK_KEYS.includes(k) || k.startsWith('cardBg::'); }

async function showPersistStatus() {
  const el = $('tweakPersistStatus');
  if (!el) return;
  let ok = false;
  try { ok = await window.dashStore.persisted; } catch (e) {}
  el.textContent = ok
    ? 'Protected: the browser will not auto-delete photos on this device.'
    : 'Not protected yet. Bookmark or install the dashboard, and keep a backup file.';
  // Quick saved-data size check (Safari stops saving anything past ~5 MB).
  let total = 0, top = '', topSize = 0;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i), n = k.length + (localStorage.getItem(k) || '').length;
      total += n; if (n > topSize) { topSize = n; top = k; }
    }
  } catch (e) {}
  const mb = (n) => (n * 2 / 1048576).toFixed(1);
  const full = window.firebaseSync && window.firebaseSync.storageFull && window.firebaseSync.storageFull();
  el.textContent += ` Saved data: ${mb(total)} MB of about 5 MB` + (top ? ` (largest: ${top}, ${mb(topSize)} MB).` : '.') +
    (full ? ' Storage is full: changes are not being saved on this device.' : '');
}

async function syncCheck() {
  const el = $('tweakSyncCheck');
  if (!el) return;
  el.style.display = '';
  el.textContent = 'Checking…';
  try { el.textContent = window.firebaseSync && window.firebaseSync.check ? await window.firebaseSync.check() : 'sync not loaded'; }
  catch (e) { el.textContent = 'check failed: ' + (e && e.message); }
}

async function exportLooks() {
  try { await window.dashStore.ready; } catch (e) {}
  const images = {};
  window.dashStore.entries().forEach(([k, v]) => { images[k] = v; });
  const local = {};
  Object.keys(localStorage).filter(isLocalLookKey).forEach(k => { local[k] = localStorage.getItem(k); });
  const data = { type: 'dashboard-looks', version: 1, exportedAt: new Date().toISOString(), images, local };
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'dashboard-looks-' + new Date().toISOString().slice(0, 10) + '.json';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

async function importLooks(file) {
  if (!file) return;
  let data;
  try { data = JSON.parse(await file.text()); } catch (e) { alert('That file could not be read.'); return; }
  if (!data || data.type !== 'dashboard-looks') { alert('That is not a dashboard looks backup.'); return; }
  const n = Object.keys(data.images || {}).length;
  if (!confirm('Restore ' + n + ' photo(s) and look settings on this device? Your tasks and synced data are not affected.')) return;
  for (const [k, v] of Object.entries(data.images || {})) await window.dashStore.set(k, v);
  Object.entries(data.local || {}).forEach(([k, v]) => { if (isLocalLookKey(k)) localStorage.setItem(k, v); });
  location.reload();
}

function makeDraggable(handle, target) {
  if (!handle) return;
  let startX=0, startY=0, origLeft=0, origTop=0, dragging=false;
  handle.addEventListener('mousedown', e => {
    if (e.target.closest('button')) return;
    dragging = true;
    const r = target.getBoundingClientRect();
    startX = e.clientX; startY = e.clientY;
    origLeft = r.left; origTop = r.top;
    target.style.right = 'auto'; target.style.bottom = 'auto';
    target.style.left = origLeft + 'px'; target.style.top = origTop + 'px';
    document.body.style.userSelect = 'none';
  });
  document.addEventListener('mousemove', e => {
    if (!dragging) return;
    target.style.left = Math.max(0, origLeft + e.clientX - startX) + 'px';
    target.style.top = Math.max(0, origTop + e.clientY - startY) + 'px';
  });
  document.addEventListener('mouseup', () => {
    dragging = false;
    document.body.style.userSelect = '';
  });
}

function open() {
  panelOpen = true;
  $('tweaksPanel').classList.add('open');
  $('tweakFab').classList.add('hidden');
  renderPanel();
}

function close() {
  panelOpen = false;
  $('tweaksPanel').classList.remove('open');
  $('tweakFab').classList.remove('hidden');
  try { window.parent.postMessage({ type: '__edit_mode_dismissed' }, '*'); } catch(e){}
}

function resetData() {
  if (!confirm('This will erase ALL dashboard data (habits, tasks, classes, dates, currently, health, people, backgrounds, etc.). Continue?')) return;
  const keys = ['habitsConfig','habitHistory','plannerTasks','schoolClasses','importantDates','agendaEvents','health','healthHistory','healthLastSync','healthCollapsed','goals','currently','currentlyArchive','lifeItems','lifeLists','lifeSeeded','lifePages','lifePagesSeeded','shoppingItems','people','qlinks','tweaksState','weatherCache','pageBg','headerBg','sideRailBg','customIcons','pomoState','clockFormat24','stickers','notifySettings','notifyDeviceId','dashboard.blocks.layout.v3','dashboard.blocks.layout.v2','dashboard.blocks.layout.v1','dashboard.blocks.notes.v1','dashboard.blocks.mheights.v1','dashboard.blocks.tabheights.v1'];
  keys.forEach(k => localStorage.removeItem(k));
  // also remove all card backgrounds
  Object.keys(localStorage).filter(k => k.startsWith('cardBg::')).forEach(k => localStorage.removeItem(k));
  localStorage.removeItem('imgMigrated_v2');
  // and every stored image (page / rail / per-card) in IndexedDB
  if (window.dashStore && window.dashStore.clearAll) {
    window.dashStore.clearAll().then(() => location.reload());
    return;
  }
  location.reload();
}

window.addEventListener('message', e => {
  const d = e.data || {};
  if (d.type === '__activate_edit_mode') open();
  if (d.type === '__deactivate_edit_mode') close();
});

window.tweaks = { open, close, set: setKey, setLive, setMany, setQuiet, getState: () => state, reload, syncCheck, resetData, uploadPageBg, uploadHeaderBg, clearPageBg, clearHeaderBg, uploadRailBg, clearRailBg, resetPageBgPosition, resetRailBgPosition, exportLooks, importLooks, refresh: renderPanel };

// dashboard.js shrank oversized saved photos: pick up the smaller page photo.
window.addEventListener('dash:images-shrunk', () => {
  pageBg = window.dashStore.getCached('pageBg');
  applyBackgrounds();
});

window.addEventListener('load', async () => {
  try { await window.dashStore.ready; } catch (e) {}
  pageBg = window.dashStore.getCached('pageBg');
  applyState();
  renderPanel();
  try { window.parent.postMessage({ type: '__edit_mode_available' }, '*'); } catch(e){}
});
})();
