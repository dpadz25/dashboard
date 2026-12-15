/* ═══════════════════════════════════════════════════════════════
   NOTE EDITOR — Apple Notes style smart lists for a contenteditable

   noteEditor.attach(el) makes `el` behave like a quick-notes doc:
   - "- " or "* " at the start of a line becomes a bullet "• "
   - "[] " becomes a checkbox "☐ " (click it to tick it: "☑ ")
   - "1. " starts a numbered list
   - Enter continues the list, Enter on an empty item leaves the list
     (or outdents when the item is indented)
   - Backspace right after a marker removes the marker
   - Tab / Shift+Tab indent and outdent a list line (two spaces)
   - "/" at the start of a line opens a command menu (checkbox, bullet,
     numbered list, headings, divider); type to filter, arrows + Enter pick
   - noteEditor.toggleCheckbox(el) powers the checkbox toolbar buttons

   Content stays PLAIN TEXT (markers are just characters), so storage,
   search and Firestore sync of notes are unchanged. Edits go through
   document.execCommand('insertText') so undo/redo keeps working and the
   normal `input` event still fires for the host's autosave.
   ═══════════════════════════════════════════════════════════════ */
(function () {
'use strict';

const MARK = /^(\s*)(• |☐ |☑ |(\d+)\. )/;      // list prefix at line start
const BARE = /^(\s*)(• |☐ |☑ |\d+\. )$/;        // a line that is ONLY a prefix
const INDENT = '  ';

function supportsPlain(el) {
  try {
    const prev = el.getAttribute('contenteditable');
    el.contentEditable = 'plaintext-only';
    const ok = el.contentEditable === 'plaintext-only';
    if (prev !== null) el.setAttribute('contenteditable', prev);
    return ok;
  } catch (_) { return false; }
}

function text(el) { return el.textContent || ''; }

// Plain-text value of an editor (what gets saved).
function getText(el) {
  return (el.textContent || '').replace(/ /g, ' ').replace(/\n$/, '');
}
function setText(el, value) { el.textContent = value || ''; }

function caretOffset(el) {
  const sel = window.getSelection();
  if (!sel.rangeCount || !el.contains(sel.anchorNode)) return null;
  const r = sel.getRangeAt(0);
  const pre = document.createRange();
  pre.selectNodeContents(el);
  pre.setEnd(r.startContainer, r.startOffset);
  return pre.toString().length;
}
function selectionCollapsed() {
  const sel = window.getSelection();
  return sel.rangeCount && sel.getRangeAt(0).collapsed;
}

// Select the character range [start, end) of el's text.
function setRange(el, start, end) {
  const range = document.createRange();
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let pos = 0, node, s = null, e = null;
  while ((node = walker.nextNode())) {
    const len = node.nodeValue.length;
    if (s === null && start <= pos + len) s = [node, start - pos];
    if (e === null && end <= pos + len) { e = [node, end - pos]; break; }
    pos += len;
  }
  if (!s || !e) {   // empty editor or offset past the end: park at the end
    range.selectNodeContents(el); range.collapse(false);
  } else {
    range.setStart(s[0], s[1]); range.setEnd(e[0], e[1]);
  }
  const sel = window.getSelection();
  sel.removeAllRanges(); sel.addRange(range);
}

function replace(el, start, end, str) {
  if (start === end && str === '') return;
  setRange(el, start, end);
  const ok = str === ''
    ? document.execCommand('delete')
    : insertPlain(str);
  if (!ok) {
    // execCommand refused (rare): fall back to a direct edit.
    const t = text(el);
    setText(el, t.slice(0, start) + str + t.slice(end));
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
  const caret = start + str.length;     // execCommand can leave the caret at 0 after a deletion
  setRange(el, caret, caret);
}

// insertText with a "\n" at the very end of the editor makes Chrome wrap the
// new line in a <div>, which textContent glues onto the line above. Insert
// newlines as real line breaks instead.
function insertPlain(str) {
  const parts = str.split('\n');
  let ok = true;
  parts.forEach((part, i) => {
    if (i && ok) ok = document.execCommand('insertLineBreak');
    if (part && ok) ok = document.execCommand('insertText', false, part);
  });
  return ok;
}

function lineBounds(t, off) {
  const start = t.lastIndexOf('\n', off - 1) + 1;
  let end = t.indexOf('\n', off);
  if (end === -1) end = t.length;
  return { start, end };
}

// ── Slash command menu ──────────────────────────────────────────
const COMMANDS = [
  { id: 'checkbox', label: 'Checkbox',      hint: '☐',   words: 'todo task check box',   prefix: '☐ ' },
  { id: 'bullet',   label: 'Bullet list',   hint: '•',   words: 'bullets dot list',      prefix: '• ' },
  { id: 'number',   label: 'Numbered list', hint: '1.',  words: 'numbers ordered list',  prefix: '1. ' },
  { id: 'h1',       label: 'Heading 1',     hint: 'H1',  words: 'header title big',      prefix: '# ' },
  { id: 'h2',       label: 'Heading 2',     hint: 'H2',  words: 'header subtitle',       prefix: '## ' },
  { id: 'h3',       label: 'Heading 3',     hint: 'H3',  words: 'header small',          prefix: '### ' },
  { id: 'divider',  label: 'Divider',       hint: '—',   words: 'line rule separator',   prefix: '----------------\n' },
];
let menuEl = null, menuState = null;   // menuState: {el, start, off, items, sel}

function closeMenu() {
  if (menuEl) menuEl.hidden = true;
  menuState = null;
}

function renderMenu() {
  if (!menuState) return;
  menuEl.innerHTML = menuState.items.map((c, i) =>
    `<button type="button" class="note-slash-item${i === menuState.sel ? ' active' : ''}" data-i="${i}">` +
    `<span class="note-slash-hint">${c.hint}</span><span>${c.label}</span></button>`).join('');
}

function openMenu(el, start, off, query) {
  const q = query.trim().toLowerCase();
  const items = COMMANDS.filter(c => !q || (c.label + ' ' + c.words + ' ' + c.id).toLowerCase().includes(q));
  if (!items.length) { closeMenu(); return; }
  if (!menuEl) {
    menuEl = document.createElement('div');
    menuEl.className = 'note-slash-menu';
    menuEl.addEventListener('mousedown', (e) => e.preventDefault());   // keep editor focus
    menuEl.addEventListener('click', (e) => {
      const b = e.target.closest('.note-slash-item');
      if (b && menuState) runCommand(menuState.el, menuState.items[+b.dataset.i]);
    });
    document.body.appendChild(menuEl);
  }
  const keepSel = menuState && menuState.el === el ? Math.min(menuState.sel, items.length - 1) : 0;
  menuState = { el, start, off, items, sel: keepSel };
  renderMenu();
  menuEl.hidden = false;
  // Position under the caret (fall back to the editor box on empty lines).
  let r = null;
  const sel = window.getSelection();
  if (sel.rangeCount) {
    const rects = sel.getRangeAt(0).getClientRects();
    if (rects.length) r = rects[0];
  }
  if (!r || (!r.top && !r.bottom)) r = el.getBoundingClientRect();
  // Work in on-screen pixels, then convert. The desktop layout scales the page
  // with CSS zoom (80%), so a "left: 100px" lands at 80px on screen; k is that
  // scale, measured from the menu itself so it is right in every browser.
  menuEl.style.left = '0px'; menuEl.style.top = '0px';
  const box = menuEl.getBoundingClientRect();
  const k = (menuEl.offsetWidth && box.width) ? box.width / menuEl.offsetWidth : 1;
  const mw = box.width || 200, mh = box.height || 220;
  // On iPhone the keyboard covers the bottom of the window; the visual
  // viewport is the part you can still see.
  const vv = window.visualViewport;
  const viewTop = vv ? vv.offsetTop : 0;
  const viewBottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
  const viewRight = vv ? vv.offsetLeft + vv.width : window.innerWidth;
  let left = Math.min(Math.max(8, r.left), viewRight - mw - 8);
  let top = r.bottom + 6;
  if (top + mh > viewBottom - 8) top = Math.max(viewTop + 8, r.top - mh - 6);
  menuEl.style.left = (left - box.left) / k + 'px';
  menuEl.style.top = (top - box.top) / k + 'px';
}

// Replace the typed "/query" with the command's prefix.
function runCommand(el, cmd) {
  if (!menuState || !cmd) return;
  const { start, off } = menuState;
  closeMenu();
  el.focus();
  const lead = /^\s*/.exec(text(el).slice(start, off))[0];   // keep indent, drop any empty marker
  replace(el, start, off, lead + cmd.prefix);
}

// Checkbox toolbar button: tick-box this line, or remove it if it already has one.
function toggleCheckbox(el) {
  if (!el) return;
  const off = caretOffset(el);   // read before focus(): focusing parks the caret at the start
  el.focus();
  if (off === null) {
    // Nothing selected in this note: start a new checkbox line at the end
    // instead of changing whatever the last line happens to be.
    const all = text(el).replace(/\n$/, '');
    const lastStart = all.lastIndexOf('\n') + 1, last = all.slice(lastStart);
    if (last === '') replace(el, lastStart, text(el).length, '☐ ');                       // empty note / empty last line
    else if (BARE.test(last)) replace(el, lastStart, text(el).length, last.replace(MARK, '$1') + '☐ ');   // lone marker: swap it
    else replace(el, all.length, text(el).length, '\n☐ ');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return;
  }
  const t = text(el);
  const { start, end } = lineBounds(t, off);
  const line = t.slice(start, end);
  const m = MARK.exec(line);
  const lead = m ? m[1].length : /^\s*/.exec(line)[0].length;
  const cut = m ? m[0].length - lead : 0;
  const isBox = m && (m[2] === '☐ ' || m[2] === '☑ ');
  const add = isBox ? '' : '☐ ';
  replace(el, start + lead, start + lead + cut, add);
  const delta = add.length - cut;
  const caret = Math.max(start + lead, off + delta);   // keep the cursor where it was
  setRange(el, caret, caret);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function updateMenu(el) {
  const off = caretOffset(el);
  if (off === null || !selectionCollapsed()) { closeMenu(); return; }
  const t = text(el);
  const { start } = lineBounds(t, off);
  const m = /^(\s*(?:(?:• |☐ |☑ |\d+\. ))?)\/([A-Za-z0-9 ]{0,16})$/.exec(t.slice(start, off));
  if (!m || (m[2].startsWith(' '))) { closeMenu(); return; }
  openMenu(el, start, off, m[2]);
}

function menuKeydown(e) {
  if (!menuState || e.isComposing) return false;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const n = menuState.items.length;
    menuState.sel = (menuState.sel + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
    renderMenu();
  } else if (e.key === 'Enter' || e.key === 'Tab') {
    runCommand(menuState.el, menuState.items[menuState.sel]);
  } else if (e.key === 'Escape') {
    closeMenu();
  } else return false;
  e.preventDefault();
  return true;
}

function onKeydown(el, e) {
  if (menuKeydown(e)) return;
  if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
  const off = caretOffset(el);
  if (off === null || !selectionCollapsed()) return;
  const t = text(el);
  const { start, end } = lineBounds(t, off);
  const line = t.slice(start, end);
  const m = MARK.exec(line);

  if (e.key === 'Enter' && !e.shiftKey) {
    if (!m) return;                               // plain line: normal Enter
    const prefixLen = m[0].length;
    if (off < start + prefixLen) return;          // caret inside the marker
    e.preventDefault();
    if (line.length === prefixLen) {              // empty item
      if (m[1].length >= INDENT.length) {         // indented: step out one level
        replace(el, start, end, m[1].slice(INDENT.length) + m[2]);
      } else {
        replace(el, start, end, '');              // top level: leave the list
      }
      return;
    }
    let next = m[2];
    if (m[3]) next = (parseInt(m[3], 10) + 1) + '. ';
    else if (next === '☑ ') next = '☐ ';
    setRange(el, off, off);
    if (document.execCommand('insertLineBreak')) document.execCommand('insertText', false, m[1] + next);
    else replace(el, off, off, '\n' + m[1] + next);
    return;
  }

  if (e.key === 'Backspace' && !e.shiftKey) {
    const before = t.slice(start, off);
    if (BARE.test(before) && before.length === line.length) {
      e.preventDefault();
      replace(el, start, off, '');
    }
    return;
  }

  if (e.key === 'Tab' && m) {
    e.preventDefault();
    if (e.shiftKey) {
      const lead = m[1].length >= INDENT.length ? INDENT.length : m[1].length;
      if (!lead) return;
      replace(el, start, start + lead, '');
      setRange(el, off - lead, off - lead);
    } else {
      replace(el, start, start, INDENT);
      setRange(el, off + INDENT.length, off + INDENT.length);
    }
  }
}

// "- " / "* " / "[] " typed at the start of a line becomes a real marker.
function onInput(el, e) {
  updateMenu(el);
  if (e.inputType !== 'insertText' || e.data !== ' ') return;
  const off = caretOffset(el);
  if (off === null) return;
  const t = text(el);
  const { start } = lineBounds(t, off);
  const before = t.slice(start, off);
  const m = /^(\s*)(-|\*|\[\]|\[ \]) $/.exec(before);
  if (!m) return;
  const marker = (m[2] === '-' || m[2] === '*') ? '• ' : '☐ ';
  replace(el, start, off, m[1] + marker);
}

// Click a checkbox glyph to tick / untick it.
function onClick(el) {
  if (!selectionCollapsed()) return;
  const off = caretOffset(el);
  if (off === null) return;
  const t = text(el);
  const { start, end } = lineBounds(t, off);
  const m = /^(\s*)(☐|☑) /.exec(t.slice(start, end));
  if (!m) return;
  const g = start + m[1].length;
  if (off < g || off > g + 1) return;
  replace(el, g, g + 1, m[2] === '☐' ? '☑' : '☐');
  setRange(el, g + 2, g + 2);
}

function attach(el) {
  if (!el || el._noteEditor) return el;
  el._noteEditor = true;
  if (supportsPlain(el)) el.setAttribute('contenteditable', 'plaintext-only');
  el.style.whiteSpace = 'pre-wrap';
  el.addEventListener('keydown', (e) => onKeydown(el, e));
  el.addEventListener('input', (e) => onInput(el, e));
  el.addEventListener('click', () => { closeMenu(); onClick(el); });
  el.addEventListener('blur', () => setTimeout(closeMenu, 120));
  return el;
}

// Caret helpers so a remote update can replace the text without the cursor jumping.
function getCaret(el) { return caretOffset(el); }
function setCaret(el, n) { setRange(el, n, n); }

window.noteEditor = { attach, getText, setText, getCaret, setCaret, toggleCheckbox };
})();
