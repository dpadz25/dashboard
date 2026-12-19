/* ═══════════════════════════════════════════════════════════════
   COLOR THEMES (palettes) + CUSTOM COLOR PICKER
   A palette sits on top of the Sky layout and swaps its colors. Each one is a
   handful of seed colors (page gradient, header, widgets, accent, highlight);
   every other shade (borders, muted text, dark mode) is derived from them, so
   a custom pick always stays readable.
   State lives in tweaksState (synced): palette = '' | id | 'custom', and
   customPal = {top, bottom, hero, card, accent, pop}.
   The built CSS is cached in localStorage 'paletteCache' (device-local) so the
   inline script in index.html can paint it before anything else loads.
   ═══════════════════════════════════════════════════════════════ */
(function () {
'use strict';

/* ── color helpers ───────────────────────────────────────────── */
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
function hexToRgb(h) {
  h = String(h || '').replace('#', '').trim();
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  if (!/^[0-9a-f]{6}$/i.test(h)) return null;
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const toHex = (r, g, b) => '#' + [r, g, b].map(v => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
const rgbHex = (c) => toHex(c[0], c[1], c[2]);
function normHex(h) { const c = hexToRgb(h); return c ? rgbHex(c) : null; }
function mix(a, b, t) { const x = hexToRgb(a), y = hexToRgb(b); return toHex(x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t); }
function rgba(h, a) { const c = hexToRgb(h); return `rgba(${c[0]},${c[1]},${c[2]},${a})`; }
function lum(h) {
  const c = hexToRgb(h).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contrast(a, b) { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
function toHsl(h) {
  let [r, g, b] = hexToRgb(h).map(v => v / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  let hh = 0, s = 0;
  if (mx !== mn) {
    const d = mx - mn;
    s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    hh = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    hh *= 60;
  }
  return [hh, s, l];
}
function fromHsl(h, s, l) {
  h = ((h % 360) + 360) % 360; s = clamp(s, 0, 1); l = clamp(l, 0, 1);
  const k = n => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return toHex(f(0) * 255, f(8) * 255, f(4) * 255);
}
function hsvToHex(h, s, v) {
  const f = n => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return toHex(f(5) * 255, f(3) * 255, f(1) * 255);
}
function hexToHsv(hex) {
  const [r, g, b] = hexToRgb(hex).map(v => v / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  return [h, mx ? d / mx : 0, mx];
}

/* ── palettes ────────────────────────────────────────────────────
   page: 4 gradient stops top to bottom. hero: header gradient (3 stops).
   pop: highlight used in the header (greeting dot, glow). Each one follows a
   color theory scheme, noted in `scheme`. */
const PALETTES = [
  { id: 'dusk', name: 'Lavender Dusk', scheme: 'Analogous violets with a gold complement',
    page: ['#24203f', '#4b3f72', '#8f73b3', '#d7b9d9'], hero: ['#2e2650', '#6a4f93', '#c690b8'], pop: '#f6c76e', card: '#fbf8fc', accent: '#6e45a8' },
  { id: 'tide', name: 'Tide', scheme: 'Analogous teals with a coral complement',
    page: ['#0d2536', '#17506a', '#3d8d98', '#a9d6cf'], hero: ['#102f45', '#1f6a7f', '#4fa3a2'], pop: '#ff9f80', card: '#f6fbfa', accent: '#bf4e2c' },
  { id: 'rose', name: 'Rosewater', scheme: 'Dusty rose with a sage complement',
    page: ['#4a2236', '#94506d', '#d38d9f', '#f3cfc8'], hero: ['#5a2a42', '#a85f78', '#e0a39f'], pop: '#cfe3b5', card: '#fdf8f6', accent: '#a83f63' },
  { id: 'sage', name: 'Sage & Clay', scheme: 'Split complementary earth tones',
    page: ['#2f3a2e', '#5f7257', '#a3ad86', '#e0cfa8'], hero: ['#344232', '#6f8063', '#c9a77c'], pop: '#f0b48a', card: '#fbf8f0', accent: '#a4532f' },
  { id: 'midnight', name: 'Midnight', scheme: 'Monochrome navy with a gold complement',
    page: ['#0b1027', '#1b2550', '#33427e', '#6a74aa'], hero: ['#0f1838', '#2b3a78', '#5b5f9e'], pop: '#f2c86b', card: '#f7f6f1', accent: '#2f4b9a' },
  { id: 'sunrise', name: 'Sunrise', scheme: 'Warm analogous coral, orange and gold',
    page: ['#e3684a', '#ef915c', '#f7bd77', '#fde3a7'], hero: ['#a83c2b', '#d9663a', '#f0a457'], pop: '#fff1b8', card: '#fffaf0', accent: '#bf431b' },
  { id: 'matcha', name: 'Matcha', scheme: 'Monochrome greens with a butter yellow pop',
    page: ['#20321f', '#3e5d38', '#7f9f6a', '#cfdcb0'], hero: ['#243a22', '#4b6e42', '#9bb77a'], pop: '#f3e7a1', card: '#f9faf3', accent: '#477532' },
  { id: 'arctic', name: 'Arctic', scheme: 'Cool, light blue greys with a deep blue accent',
    page: ['#9fb4c8', '#bccbd9', '#d9e3ec', '#eef3f7'], hero: ['#2f4a66', '#4e6f8f', '#86a7c2'], pop: '#cfe8ff', card: '#ffffff', accent: '#2f5d93' },
  { id: 'graphite', name: 'Graphite', scheme: 'Neutral greys with one electric blue accent',
    page: ['#17181b', '#2a2c31', '#45484f', '#6e727a'], hero: ['#1d1f23', '#3a3d44', '#5f636b'], pop: '#7fb2ff', card: '#f8f8f7', accent: '#2c62d6' },
];
// The two built-in themes, as seeds, so "Customize" can start from them.
const BASE_SEEDS = {
  sky: { page: ['#2f3d56', '#68506f', '#c0766a', '#df9f7b'], hero: ['#47384f', '#9d5f4e', '#d29866'], pop: '#ff9a6b', card: '#fbf7ef', accent: '#b8501e' },
  forest: { page: ['#1d3b2a', '#4f7a5c', '#a9c79a', '#e6eee3'], hero: ['#14301f', '#1d3b2a', '#2f6b45'], pop: '#d6ec8a', card: '#f7faf4', accent: '#2f6b45' },
};
const byId = id => PALETTES.find(p => p.id === id);

const SLOTS = [
  { k: 'top', label: 'Background top' },
  { k: 'bottom', label: 'Background bottom' },
  { k: 'hero', label: 'Header' },
  { k: 'card', label: 'Widgets' },
  { k: 'accent', label: 'Accent (buttons, today)' },
  { k: 'pop', label: 'Highlight' },
];

function seedToCustom(s) {
  return { top: s.page[0], bottom: s.page[3], hero: s.hero[1], card: s.card, accent: s.accent, pop: s.pop };
}
function customToSeed(c) {
  const d = seedToCustom(BASE_SEEDS.sky);
  c = Object.assign({}, d, c || {});
  Object.keys(c).forEach(k => { c[k] = normHex(c[k]) || d[k]; });
  return {
    page: [c.top, mix(c.top, c.bottom, 0.36), mix(c.top, c.bottom, 0.74), c.bottom],
    hero: [mix(c.hero, '#000', 0.38), c.hero, mix(c.hero, c.pop, 0.42)],
    pop: c.pop, card: c.card, accent: c.accent, custom: true,
  };
}

/* ── token builder ───────────────────────────────────────────── */
// Hue for the tinted greys. Near-white cards have almost no real color (HSL
// saturation lies for them), so fall back to the page's hue.
const chroma = h => { const c = hexToRgb(h); return (Math.max(...c) - Math.min(...c)) / 255; };
function neutralHue(seed, preferPage) {
  if (!preferPage && chroma(seed.card) > 0.035) return toHsl(seed.card)[0];
  return toHsl(seed.page[1])[0];
}
function lightTokens(seed) {
  const hn = neutralHue(seed), card = seed.card;
  const ink = fromHsl(hn, 0.28, 0.13);
  let accent = seed.accent;
  // presets: keep white text readable on buttons. Custom picks stay exactly as chosen.
  if (!seed.custom) { let i = 0; while (contrast('#ffffff', accent) < 4 && i++ < 12) accent = mix(accent, '#000', 0.08); }
  const onAccent = contrast('#ffffff', accent) >= 3 ? '#ffffff' : ink;
  const shade = mix(seed.page[0], '#000', 0.4);
  return {
    '--card': card, '--card-elev': mix(card, '#ffffff', 0.5),
    '--surface2': mix(card, ink, 0.055), '--surface3': mix(card, ink, 0.09),
    '--border': mix(card, ink, 0.12), '--border2': mix(card, ink, 0.22),
    '--text': ink, '--text-s': mix(ink, card, 0.16), '--muted': mix(ink, card, 0.4), '--muted2': mix(ink, card, 0.52),
    '--accent': accent, '--accent-s': mix(accent, '#000', 0.25), '--accent-dim': rgba(accent, 0.12), '--on-accent': onAccent,
    '--shadow': `0 10px 30px ${rgba(shade, 0.2)}`,
    '--bg': seed.page[1], '--bg-rgb': hexToRgb(seed.page[1]).join(','),
    '--pal-rail': mix(card, ink, 0.03), '--pal-rail-ink': ink,
  };
}
function darkTokens(seed, base) {
  const hn = neutralHue(seed, !base);
  base = base || fromHsl(hn, Math.min(Math.max(toHsl(seed.page[1])[1] * 0.4, 0.08), 0.2), 0.115);
  const ink = fromHsl(hn, 0.3, 0.93);
  let accent = seed.accent, i = 0;
  const need = seed.custom ? 3 : 4.5; // custom picks are changed as little as possible
  while (contrast(accent, base) < need && i++ < 20) accent = mix(accent, '#ffffff', 0.08);
  const onAccent = contrast(base, accent) >= 4 ? base : (contrast('#000', accent) > contrast('#fff', accent) ? '#111111' : '#ffffff');
  return {
    '--card': base, '--card-elev': mix(base, '#ffffff', 0.05),
    '--surface2': mix(base, '#ffffff', 0.075), '--surface3': mix(base, '#ffffff', 0.11),
    '--border': mix(base, '#ffffff', 0.12), '--border2': mix(base, '#ffffff', 0.2),
    '--text': ink, '--text-s': mix(ink, base, 0.12), '--muted': mix(ink, base, 0.3), '--muted2': mix(ink, base, 0.42),
    '--accent': accent, '--accent-s': mix(accent, '#ffffff', 0.2), '--accent-dim': rgba(accent, 0.2), '--on-accent': onAccent,
    '--shadow': '0 12px 32px rgba(0,0,0,.45)',
    '--pal-rail': mix(base, '#000000', 0.18), '--pal-rail-ink': ink,
  };
}
function darkScene(seed) {
  const page = seed.page.map((c, i) => { const [h, s] = toHsl(c); return fromHsl(h, Math.min(s, 0.5) * 0.7, 0.07 + 0.045 * i); });
  const hero = seed.hero.map(c => mix(c, '#000', 0.5));
  return { page, hero, pop: mix(seed.pop, '#000', 0.12) };
}
function sceneVars(scene) {
  const p = scene.page, h = scene.hero;
  return {
    '--pal-page': `linear-gradient(180deg, ${p[0]} 0%, ${p[1]} 36%, ${p[2]} 76%, ${p[3]} 100%)`,
    '--pal-top': p[0], '--pal-end': p[3],
    '--pal-hero': `radial-gradient(ellipse at 80% 25%, ${rgba(scene.pop, 0.45)}, transparent 55%), radial-gradient(ellipse at 10% 90%, ${rgba(mix(h[0], '#000', 0.3), 0.6)}, transparent 60%), repeating-linear-gradient(100deg, rgba(255,255,255,.05) 0 2px, transparent 2px 22px), linear-gradient(120deg, ${h[0]}, ${h[1]} 55%, ${h[2]})`,
    '--pal-pop': scene.pop,
  };
}
const block = (sel, vars) => sel + '{' + Object.entries(vars).map(([k, v]) => k + ':' + v).join(';') + '}';

// darkCard: a custom widget color dark enough that the dashboard must run in dark mode.
const isDarkCard = seed => lum(seed.card) < 0.2;

function buildCss(seed) {
  const light = Object.assign(lightTokens(seed), sceneVars(seed));
  const ds = darkScene(seed);
  const dark = Object.assign(darkTokens(seed), sceneVars(ds));
  if (isDarkCard(seed)) {
    // The picked color stays the widget color in both modes.
    const own = Object.assign(darkTokens(seed, seed.card), sceneVars(seed));
    return { css: block('html[data-palette][data-theme]', own) + block('html.x-dark[data-palette][data-theme]', own), dark: true, bar: seed.page[0], barDark: seed.page[0] };
  }
  return {
    css: block('html[data-palette][data-theme]', light) + block('html.x-dark[data-palette][data-theme]', dark),
    dark: false, bar: seed.page[0], barDark: ds.page[0],
  };
}

/* ── apply ───────────────────────────────────────────────────── */
let current = null; // { id, seed, built }
function seedFor(state) {
  const id = state && state.palette;
  if (!id) return null;
  if (id === 'custom') return customToSeed(state.customPal);
  const p = byId(id);
  return p || null;
}
function styleEl() {
  let el = document.getElementById('palStyle');
  if (!el) { el = document.createElement('style'); el.id = 'palStyle'; }
  // keep it last in <head> so it wins over the theme files
  if (el.parentNode !== document.head || el !== document.head.lastElementChild) document.head.appendChild(el);
  return el;
}
function apply(state) {
  const root = document.documentElement;
  const seed = seedFor(state);
  if (!seed) {
    current = null;
    root.removeAttribute('data-palette');
    const el = document.getElementById('palStyle');
    if (el) el.textContent = '';
    try { localStorage.removeItem('paletteCache'); } catch (_) {}
    syncMode();
    return;
  }
  const built = buildCss(seed);
  current = { id: state.palette, seed, built };
  root.setAttribute('data-theme', 'sky'); // palettes use the Sky layout
  root.setAttribute('data-palette', state.palette);
  styleEl().textContent = built.css;
  try { localStorage.setItem('paletteCache', JSON.stringify({ id: state.palette, css: built.css, dark: built.dark, bar: built.bar, barDark: built.barDark })); } catch (_) {}
  syncMode();
}
// Light/Dark is owned by polish.js; a dark custom widget color forces dark.
function syncMode() {
  if (window.polish && window.polish.applyMode) window.polish.applyMode();
  else if (current && current.built.dark) document.documentElement.classList.add('x-dark');
}
const forcesDark = () => !!(current && current.built.dark);
const barColor = dark => current ? (dark ? current.built.barDark : current.built.bar) : null;

/* ── Tweaks panel UI ─────────────────────────────────────────── */
let openSlot = null;      // which custom color row has its picker open
let pickHsv = null;       // [h, s, v] of the open picker
let saveTimer = null;
let justOpened = false;   // scroll a freshly opened picker into view (phone panel is short)

function swatchColors(seed) { return [seed.page[0], seed.page[2], seed.card, seed.accent]; }
function harmonies(hex) {
  const [h, s, l] = toHsl(hex);
  return [
    ['Complement', fromHsl(h + 180, s, l)],
    ['Analogous', fromHsl(h - 30, s, l)],
    ['Analogous', fromHsl(h + 30, s, l)],
    ['Triad', fromHsl(h + 120, s, l)],
    ['Triad', fromHsl(h + 240, s, l)],
    ['Lighter', fromHsl(h, s, Math.min(0.95, l + 0.15))],
    ['Darker', fromHsl(h, s, Math.max(0.05, l - 0.15))],
  ];
}

function themeTiles(state) {
  const active = state.palette || state.theme;
  const tiles = [
    { id: 'sky', name: 'Sky', colors: ['#2f3d56', '#c0766a', '#fbf7ef', '#b8501e'], act: "window.tweaks.set('theme','sky')" },
    { id: 'forest', name: 'Forest', colors: ['#1d3b2a', '#a9c79a', '#f7faf4', '#2f6b45'], act: "window.tweaks.set('theme','forest')" },
  ].concat(PALETTES.map(p => ({ id: p.id, name: p.name, colors: swatchColors(p), act: `window.dashPalette.pick('${p.id}')`, title: p.scheme })));
  const cs = state.customPal ? customToSeed(state.customPal) : null;
  tiles.push({ id: 'custom', name: 'Custom', colors: cs ? swatchColors(cs) : null, act: "window.dashPalette.pick('custom')" });
  return tiles.map(t => `
    <button class="theme-swatch ${active === t.id ? 'active' : ''}" onclick="${t.act}" ${t.title ? `title="${t.title}"` : ''}>
      <div class="theme-swatch-preview ${t.colors ? '' : 'pal-rainbow'}">${t.colors ? t.colors.map(c => `<span style="background:${c}"></span>`).join('') : ''}</div>
      <div class="theme-swatch-name">${t.name}</div>
    </button>`).join('');
}

function panelHtml(state) {
  const isCustom = state.palette === 'custom';
  const p = byId(state.palette);
  let html = `<div class="theme-grid pal-grid">${themeTiles(state)}</div>`;
  if (p) html += `<div class="tweak-note pal-scheme">${p.scheme}</div>`;
  if (!isCustom) {
    html += `<button class="tweak-upload-btn pal-customize" onclick="window.dashPalette.customizeCurrent()">Customize these colors</button>`;
    return html;
  }
  const c = Object.assign(seedToCustom(BASE_SEEDS.sky), state.customPal || {});
  html += `<div class="pal-custom">`;
  SLOTS.forEach(s => {
    const v = normHex(c[s.k]);
    html += `
      <button class="pal-slot ${openSlot === s.k ? 'open' : ''}" data-slot="${s.k}" onclick="window.dashPalette.toggleSlot('${s.k}')">
        <span class="pal-dot" style="background:${v}"></span>
        <span class="pal-slot-label">${s.label}</span>
        <span class="pal-slot-hex">${v.toUpperCase()}</span>
      </button>`;
    if (openSlot === s.k) html += pickerHtml(v);
  });
  html += `<div class="pal-actions">
      <button class="tweak-upload-btn" onclick="window.dashPalette.startFrom()">Start from a theme…</button>
    </div>
    <div class="pal-from" id="palFrom" hidden>
      ${[['sky', 'Sky'], ['forest', 'Forest']].concat(PALETTES.map(x => [x.id, x.name])).map(([id, n]) => `<button onclick="window.dashPalette.customizeFrom('${id}')">${n}</button>`).join('')}
    </div>
    <div class="tweak-note">Text colors adjust on their own so everything stays readable. A dark widget color turns on dark mode.</div>
  </div>`;
  return html;
}

function pickerHtml(hex) {
  pickHsv = hexToHsv(hex);
  return `
    <div class="pal-picker" id="palPicker">
      <div class="pal-sv" id="palSv"><div class="pal-sv-knob" id="palSvKnob"></div></div>
      <div class="pal-hue" id="palHue"><div class="pal-hue-knob" id="palHueKnob"></div></div>
      <div class="pal-hexrow">
        <span class="pal-dot big" id="palNow" style="background:${hex}"></span>
        <input class="t-input pal-hex" id="palHex" value="${hex.toUpperCase()}" maxlength="7" spellcheck="false" autocomplete="off" inputmode="text">
      </div>
      <div class="pal-harm-label">Color theory matches</div>
      <div class="pal-harm" id="palHarm"></div>
    </div>`;
}

function setSlotColor(hex, opts) {
  opts = opts || {};
  const st = window.tweaks && window.tweaks.getState ? window.tweaks.getState() : null;
  if (!st || !openSlot) return;
  const cp = Object.assign(seedToCustom(BASE_SEEDS.sky), st.customPal || {});
  cp[openSlot] = hex;
  st.customPal = cp;
  apply(st);
  // live: update this row's dot + hex without re-rendering the panel
  const row = document.querySelector(`.pal-slot[data-slot="${openSlot}"]`);
  if (row) { row.querySelector('.pal-dot').style.background = hex; row.querySelector('.pal-slot-hex').textContent = hex.toUpperCase(); }
  const now = document.getElementById('palNow'); if (now) now.style.background = hex;
  const hx = document.getElementById('palHex'); if (hx && !opts.fromHex) hx.value = hex.toUpperCase();
  const tile = document.querySelector('.pal-grid .theme-swatch.active .theme-swatch-preview');
  if (tile) tile.innerHTML = swatchColors(customToSeed(cp)).map(c => `<span style="background:${c}"></span>`).join('');
  if (!opts.drag) renderHarm(hex);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => window.tweaks.setQuiet('customPal', cp), opts.drag ? 400 : 0);
}

function paintPicker() {
  const [h, s, v] = pickHsv;
  const sv = document.getElementById('palSv'); if (!sv) return;
  sv.style.background = `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, ${hsvToHex(h, 1, 1)})`;
  const k = document.getElementById('palSvKnob');
  k.style.left = (s * 100) + '%'; k.style.top = ((1 - v) * 100) + '%';
  k.style.background = hsvToHex(h, s, v);
  const hk = document.getElementById('palHueKnob');
  hk.style.left = (h / 360 * 100) + '%'; hk.style.background = hsvToHex(h, 1, 1);
}
function renderHarm(hex) {
  const el = document.getElementById('palHarm'); if (!el) return;
  el.innerHTML = harmonies(hex).map(([n, c]) => `<button title="${n} ${c.toUpperCase()}" style="background:${c}" data-c="${c}"></button>`).join('');
}

function drag(el, onMove, onEnd) {
  el.addEventListener('pointerdown', e => {
    e.preventDefault();
    try { el.setPointerCapture(e.pointerId); } catch (_) {}
    const r = () => el.getBoundingClientRect();
    const go = ev => { const b = r(); onMove(clamp((ev.clientX - b.left) / b.width, 0, 1), clamp((ev.clientY - b.top) / b.height, 0, 1)); };
    go(e);
    const mv = ev => go(ev);
    const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); onEnd(); };
    el.addEventListener('pointermove', mv);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  });
}

function bindPanel() {
  const picker = document.getElementById('palPicker');
  if (!picker || !pickHsv) return;
  paintPicker();
  renderHarm(hsvToHex(...pickHsv));
  if (justOpened) { justOpened = false; try { picker.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (_) {} }
  const commit = () => setSlotColor(hsvToHex(...pickHsv));
  drag(document.getElementById('palSv'), (x, y) => { pickHsv[1] = x; pickHsv[2] = 1 - y; paintPicker(); setSlotColor(hsvToHex(...pickHsv), { drag: true }); }, commit);
  drag(document.getElementById('palHue'), (x) => { pickHsv[0] = x * 359.9; paintPicker(); setSlotColor(hsvToHex(...pickHsv), { drag: true }); }, commit);
  const hx = document.getElementById('palHex');
  hx.addEventListener('input', () => {
    let v = hx.value.trim(); if (v && v[0] !== '#') v = '#' + v;
    if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v)) { const n = normHex(v); pickHsv = hexToHsv(n); paintPicker(); setSlotColor(n, { fromHex: true }); }
  });
  hx.addEventListener('blur', () => { hx.value = hsvToHex(...pickHsv).toUpperCase(); });
  document.getElementById('palHarm').addEventListener('click', e => {
    const c = e.target && e.target.getAttribute('data-c'); if (!c) return;
    pickHsv = hexToHsv(c); paintPicker(); setSlotColor(c);
  });
}

function currentSeed(st) {
  if (st.palette === 'custom') return customToSeed(st.customPal);
  return byId(st.palette) || BASE_SEEDS[st.theme] || BASE_SEEDS.sky;
}
function pick(id) {
  const st = window.tweaks.getState();
  if (id === 'custom' && !st.customPal) st.customPal = seedToCustom(currentSeed(st));
  openSlot = null;
  window.tweaks.setMany({ theme: 'sky', palette: id, customPal: st.customPal, fontPreset: 'theme', fontPinned: false });
}
function customizeFrom(id) {
  const seed = byId(id) || BASE_SEEDS[id] || BASE_SEEDS.sky;
  openSlot = 'card'; justOpened = true;
  window.tweaks.setMany({ theme: 'sky', palette: 'custom', customPal: seedToCustom(seed) });
}
function customizeCurrent() {
  const st = window.tweaks.getState();
  openSlot = 'card'; justOpened = true;
  window.tweaks.setMany({ theme: 'sky', palette: 'custom', customPal: seedToCustom(currentSeed(st)) });
}
function toggleSlot(k) { openSlot = openSlot === k ? null : k; justOpened = !!openSlot; window.tweaks.refresh(); }
function startFrom() { const el = document.getElementById('palFrom'); if (el) el.hidden = !el.hidden; }

window.dashPalette = { PALETTES, apply, forcesDark, barColor, panelHtml, bindPanel, pick, customizeFrom, customizeCurrent, toggleSlot, startFrom,
  _test: { buildCss, customToSeed, contrast, lightTokens, darkTokens } };

// Apply right away (before tweaks.js) so the colors are in place on first paint.
try { apply(JSON.parse(localStorage.getItem('tweaksState') || '{}') || {}); } catch (_) {}
})();
