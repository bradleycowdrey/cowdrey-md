(() => {
'use strict';

/* ================================================================
   Cowdrey.MD — Markdown editor by bradcowdrey.com
   ================================================================ */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const isMac = /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);
const isWindows = /^Win/.test(navigator.platform || '') || (!navigator.platform && /Windows/.test(navigator.userAgent)); // the Windows desktop app
// The iPhone, iPad and Android apps run the page as it runs on the web: no file paths, menu bar or
// self-updates. Only the Mac app gets TAURI; MOBILE_APP keeps the native bridge for links, files and sharing.
const NATIVE = window.__TAURI__ || null;
const MOBILE_APP = !!NATIVE && (/iPhone|iPad|iPod|Android/.test(navigator.userAgent) || navigator.maxTouchPoints > 1);
const ANDROID_APP = MOBILE_APP && /Android/.test(navigator.userAgent); // no downloads in its web view: files go through the share sheet or the system picker
const TAURI = MOBILE_APP ? null : NATIVE; // set when running as the installed Mac app
// The Mac App Store build (Rust feature app-store) sets this before the page runs: the App Store updates it,
// so it has no Check for updates and never offers a download.
const APP_STORE = !!TAURI && window.__COWDREY_APP_STORE__ === true;
// Set at launch when Google Play installed the Android app: Play updates that copy, and the APK on GitHub can't
// install over it (Play signs it with its own key), so it has no Check for updates and never offers the APK.
let FROM_PLAY = false;
if (MOBILE_APP) {
  document.documentElement.classList.add('mobile-app');
  // An app's interface doesn't pinch-zoom like a web page; the page has its own zoom and Dynamic Type sizes the text.
  document.querySelector('meta[name="viewport"]')?.setAttribute('content', 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover');
}
// Dynamic Type: the toolbars, panels and lists follow the text size chosen in iOS Settings (17 pt is the default).
function applyDynamicType() {
  const probe = document.createElement('span');
  probe.style.cssText = 'font: -apple-system-body; position: absolute; visibility: hidden';
  document.body.appendChild(probe);
  const px = parseFloat(getComputedStyle(probe).fontSize) || 17; probe.remove();
  document.documentElement.style.setProperty('--dt', String(Math.min(1.5, Math.max(0.85, px / 17))));
}
if (MOBILE_APP) { applyDynamicType(); document.addEventListener('visibilitychange', () => { if (!document.hidden) applyDynamicType(); }); }
const ON_DEVICE = NATIVE ? 'on this device' : 'in this browser'; // where autosaved documents live
// Web links leave the app: in the iPhone app they open in Safari instead of replacing the editor.
const openExternal = (url) => { if (NATIVE) NATIVE.opener.openUrl(url).catch(() => {}); else window.open(url, '_blank', 'noopener'); };
const baseName = (p) => String(p).split(/[\\/]/).pop();
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const nf = new Intl.NumberFormat();

const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
};
const KEY = 'cowdrey.md';

const DEFAULTS = {
  view: 'split', outline: true, sideTab: 'outline', sync: true, focus: false, typewriter: false,
  lineNumbers: false, codeLines: false, wrap: true, ruler: true, guides: true, edTheme: 'auto', edSize: 14,
  pageStyle: 'cowdrey', pageSize: 'letter', margins: 'normal', zoom: 'fit',
  typographer: true, breaks: false, math: true, diagrams: true,
  ribbonTab: 'home', ribbonCollapsed: false, sideRail: false, sideWidth: 248, split: 0.45, appTheme: 'system', openTabs: [],
};
const S = Object.assign({}, DEFAULTS, store.get(KEY + ':settings', {}));
const saveSettings = debounce(() => store.set(KEY + ':settings', S), 200);

/* ---------------- documents ---------------- */
const uid = () => 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const makeDoc = (content = '', title = 'Untitled document', autoTitle = true) => ({ id: uid(), title, autoTitle, content, updated: Date.now() });
// The welcome document describes the layout you're looking at: the iPhone layout, or on any phone or app, where files are kept.
const WELCOME = ((md) => {
  const phone = matchMedia('(max-width: 600px), (max-height: 500px) and (pointer: coarse)').matches;
  const swap = (a, b) => { md = md.replace(a, b); };
  if (NATIVE) { swap('it saves to this browser automatically', 'it saves on this device automatically'); swap('Documents live in this browser only.', 'Documents live on this device.'); }
  if (phone) {
    swap('You write plain text on the left, and I render a clean, printable page on the right as you type.', 'Tap **Edit** to write in plain text, then **Done** to see it as a clean, printable page.');
    swap('Start fresh with **New document** in the sidebar.', 'Start fresh with **New document** in the ⋯ menu.');
    swap('The ribbon above does the typing for you, but every format has a shortcut:', 'The formatting bar above the keyboard does the typing for you, and every format has a keyboard shortcut too:');
    swap('| Home ribbon |', '| Formatting bar |');
  }
  if (!isMac) md = md.replace(/<kbd>⌘⇧(\w)<\/kbd>/g, '<kbd>Ctrl+Shift+$1</kbd>').replace(/<kbd>⌘(.)<\/kbd>/g, '<kbd>Ctrl+$1</kbd>');
  return md;
})($('#welcome-md').textContent.replace(/^\n/, ''));

const DOC_KEY = (id) => KEY + ':doc:' + id;
const meta = ({ content, diskContent, ...m }) => m;
const DISK_KEY = (id) => KEY + ':disk:' + id;
function loadDocs() {
  const index = store.get(KEY + ':index', null);
  if (Array.isArray(index)) return index.map((m) => { const d = { ...m, content: store.get(DOC_KEY(m.id), '') }; if (m.path) { const dc = store.get(DISK_KEY(m.id), null); if (dc != null) d.diskContent = dc; } return d; });
  const legacy = store.get(KEY + ':docs', null); // format used before per-document keys
  if (!Array.isArray(legacy)) return null;
  let ok = true;
  for (const d of legacy) ok = store.set(DOC_KEY(d.id), d.content || '') && ok;
  if (ok && store.set(KEY + ':index', legacy.map(meta))) { try { localStorage.removeItem(KEY + ':docs'); } catch {} }
  return legacy;
}
let docs = loadDocs();
const firstRun = !Array.isArray(docs) || !docs.length;
if (firstRun) docs = [makeDoc(WELCOME, 'Welcome to Cowdrey.MD', false)];
// the app is now written Cowdrey.MD; update the stored welcome document to match
for (const d of docs) if (d.title === 'Welcome to Cowdrey' + '.md') { d.title = 'Welcome to Cowdrey.MD'; d.content = d.content.split('Cowdrey' + '.md').join('Cowdrey.MD'); }
let currentId = store.get(KEY + ':current', null);
if (!docs.some((d) => d.id === currentId)) currentId = docs[0].id;
S.openTabs = (S.openTabs || []).filter((id) => docs.some((d) => d.id === id));
// After closing every tab, the app opens with no documents, as most apps do.
if (!S.allClosed && !S.openTabs.includes(currentId)) S.openTabs.push(currentId);
const cur = () => docs.find((d) => d.id === currentId);
const cmDocs = new Map();

/* ---------------- elements ---------------- */
const app = $('#app'), titleInput = $('#docTitle'), saveStateEl = $('#saveState');
const preview = $('#preview'), page = $('#page'), pageWrap = $('#pageWrap'), canvas = $('#canvas');
const editorPane = $('#editorPane'), popover = $('#popover'), dialog = $('#dialog');

/* ---------------- icons ---------------- */
const ic = (name) => `<i data-lucide="${name}"></i>`;
const refreshIcons = () => { try { window.lucide && lucide.createIcons({ icons: lucide.icons }); } catch {} };

/* ---------------- toast ---------------- */
let toastT;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600);
}

/* ================================================================
   Markdown renderer
   ================================================================ */
const slugify = (s) => s.toLowerCase().trim().replace(/<[^>]+>/g, '').replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s+/g, '-');

function mathPlugin(md) {
  md.inline.ruler.after('escape', 'math_inline', (state, silent) => {
    if (!S.math) return false;
    const s = state.src, p = state.pos;
    if (s[p] !== '$') return false;
    if (s[p + 1] === '$') {
      const end = s.indexOf('$$', p + 2);
      if (end < 0) return false;
      if (!silent) { const t = state.push('math_display_inline', '', 0); t.content = s.slice(p + 2, end); }
      state.pos = end + 2; return true;
    }
    const next = s[p + 1];
    if (!next || /\s/.test(next)) return false;
    let end = p + 1;
    while ((end = s.indexOf('$', end)) !== -1) {
      if (s[end - 1] !== '\\' && !/\s/.test(s[end - 1])) break;
      end++;
    }
    if (end === -1 || /\d/.test(s[end + 1] || '')) return false;
    if (!silent) { const t = state.push('math_inline', '', 0); t.content = s.slice(p + 1, end); }
    state.pos = end + 1; return true;
  });
  md.block.ruler.before('fence', 'math_block', (state, start, end, silent) => {
    if (!S.math) return false;
    let pos = state.bMarks[start] + state.tShift[start], max = state.eMarks[start];
    if (state.sCount[start] - state.blkIndent >= 4) return false;
    if (state.src.slice(pos, pos + 2) !== '$$') return false;
    const first = state.src.slice(pos + 2, max);
    let line = start, content = '', found = false;
    if (first.trim().endsWith('$$')) { content = first.trim().slice(0, -2); found = true; }
    else {
      content = first.trim() ? first + '\n' : '';
      while (++line < end) {
        const l = state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line]);
        if (l.trim().endsWith('$$')) { content += l.trim().slice(0, -2); found = true; break; }
        content += l + '\n';
      }
    }
    if (!found) return false;
    if (silent) return true;
    state.line = line + 1;
    const t = state.push('math_block', 'div', 0);
    t.block = true; t.content = content; t.map = [start, state.line];
    return true;
  }, { alt: ['paragraph', 'reference', 'blockquote', 'list'] });
  md.renderer.rules.math_inline = (ts, i) => `<span class="math-inline" data-tex="${esc(ts[i].content)}">\\(${esc(ts[i].content)}\\)</span>`;
  md.renderer.rules.math_display_inline = (ts, i) => `<span class="math-display" data-tex="${esc(ts[i].content)}">\\[${esc(ts[i].content)}\\]</span>`;
  md.renderer.rules.math_block = (ts, i) => `<div class="math-block" data-line="${ts[i].map[0]}" data-tex="${esc(ts[i].content)}">\\[${esc(ts[i].content)}\\]</div>\n`;
}

const CALLOUTS = { note: 'Note', tip: 'Tip', important: 'Important', warning: 'Warning', caution: 'Caution' };

function structurePlugin(md) {
  // source line numbers for sync scroll, heading ids, task lists, callouts
  md.core.ruler.push('cowdrey_structure', (state) => {
    const ts = state.tokens, env = state.env, used = {};
    env.headings = [];
    for (let i = 0; i < ts.length; i++) {
      const t = ts[i];
      if (t.map && t.block && t.nesting !== -1 && t.type !== 'inline') t.attrSet('data-line', String(t.map[0]));
      if (t.type === 'heading_open') {
        const inl = ts[i + 1];
        const text = inl.children.filter((c) => c.type === 'text' || c.type === 'code_inline' || c.type === 'emoji').map((c) => c.type === 'emoji' ? '' : c.content).join('').trim() || inl.content;
        let id = 'h-' + (slugify(text) || 'section'); const base = id; let n = 1;
        while (used[id]) id = base + '-' + n++;
        used[id] = 1; t.attrSet('id', id);
        env.headings.push({ level: +t.tag.slice(1), text, id, line: t.map[0] });
      }
      if (t.type === 'inline' && i >= 2 && ts[i - 1].type === 'paragraph_open' && ts[i - 2].type === 'list_item_open') {
        const m = /^\[([ xX])\]\s/.exec(t.content);
        const f = t.children[0];
        if (m && f && f.type === 'text' && /^\[[ xX]\]\s/.test(f.content)) {
          f.content = f.content.replace(/^\[[ xX]\]\s/, '');
          const cb = new state.Token('html_inline', '', 0);
          cb.content = `<input type="checkbox" class="task-check" data-task-line="${ts[i - 1].map ? ts[i - 1].map[0] : ''}"${m[1] !== ' ' ? ' checked' : ''}>`;
          t.children.unshift(cb);
          ts[i - 2].attrJoin('class', 'task-item');
          for (let j = i - 3; j >= 0; j--) {
            if ((ts[j].type === 'bullet_list_open' || ts[j].type === 'ordered_list_open') && ts[j].level === ts[i - 2].level - 1) { ts[j].attrJoin('class', 'task-list'); break; }
          }
        }
      }
      if (t.type === 'blockquote_open' && ts[i + 1] && ts[i + 1].type === 'paragraph_open' && ts[i + 2] && ts[i + 2].type === 'inline') {
        const inl = ts[i + 2];
        const m = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/i.exec(inl.content);
        if (m) {
          const type = m[1].toLowerCase();
          t.attrJoin('class', 'callout callout-' + type);
          const f = inl.children[0];
          if (f && f.type === 'text') f.content = f.content.replace(/^\[!\w+\]\s*/, '');
          if (f && f.content === '' && inl.children[1] && inl.children[1].type === 'softbreak') inl.children.splice(1, 1);
          const title = new state.Token('html_inline', '', 0);
          title.content = `<span class="callout-title">${CALLOUTS[type]}</span>`;
          inl.children.unshift(title);
        }
      }
    }
  });
  const fence = (tokens, idx) => {
    const t = tokens[idx], lang = (t.info || '').trim().split(/\s+/)[0].toLowerCase();
    const line = t.map ? ` data-line="${t.map[0]}"` : '';
    if (lang === 'mermaid' && S.diagrams) return `<div class="mermaid-block"${line} data-src="${encodeURIComponent(t.content)}"></div>\n`;
    if ((lang === 'math' || lang === 'latex' || lang === 'tex') && S.math) return `<div class="math-block"${line}>\\[${esc(t.content)}\\]</div>\n`;
    let code = esc(t.content);
    if (window.hljs) {
      try {
        if (lang && hljs.getLanguage(lang)) code = hljs.highlight(t.content, { language: lang, ignoreIllegals: true }).value;
      } catch {}
    }
    const pre = `<pre><code class="hljs${lang ? ' language-' + esc(lang) : ''}">${code}</code></pre>`;
    // Line numbers in code blocks (an option): a column beside the code, left out when copying or selecting.
    const n = S.codeLines ? t.content.replace(/\n$/, '').split('\n').length : 0;
    const body = n ? `<div class="code-body"><div class="code-lines" aria-hidden="true">${Array.from({ length: n }, (_, i) => i + 1).join('\n')}</div>${pre}</div>` : pre;
    return `<div class="code-block"${line}><div class="code-head"><span>${esc(lang || 'text')}</span><button class="copy-code" type="button">Copy</button></div>${body}</div>\n`;
  };
  md.renderer.rules.fence = fence;
}

let md = null;
function buildMd() {
  if (typeof window.markdownit !== 'function') { md = null; return; }
  md = window.markdownit({ html: true, linkify: true, typographer: S.typographer, breaks: S.breaks });
  md.linkify.set({ fuzzyLink: false });
  const use = (p) => { if (typeof p === 'function') md.use(p); };
  use(window.markdownitFootnote); use(window.markdownitMark); use(window.markdownitSub);
  use(window.markdownitSup); use(window.markdownitEmoji); use(window.markdownitDeflist);
  md.use(mathPlugin); md.use(structurePlugin);
}

function extractFrontMatter(src) {
  const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(src);
  if (!m) return { body: src, html: '', data: null };
  const lines = m[0].split('\n').length - (m[0].endsWith('\n') ? 1 : 0);
  const body = '\n'.repeat(lines) + src.slice(m[0].length);
  const rows = [], data = {};
  for (const l of m[1].split(/\r?\n/)) {
    const kv = /^([\w.-]+)\s*:\s*(.*)$/.exec(l);
    if (kv) { rows.push(`<b>${esc(kv[1])}</b><span>${esc(kv[2].replace(/^["']|["']$/g, ''))}</span>`); data[kv[1]] = kv[2]; }
  }
  return { body, data, html: rows.length ? `<div class="front-matter" data-line="0">${rows.join('')}</div>` : '' };
}

function tocHtml(hs) {
  if (!hs.length) return '<nav class="toc"><div class="toc-title">Contents</div><p>Add headings to build a table of contents.</p></nav>';
  const min = Math.min(...hs.map((h) => h.level));
  let html = '<nav class="toc"><div class="toc-title">Contents</div>', depth = 0;
  for (const h of hs) {
    const lvl = h.level - min + 1;
    while (depth < lvl) { html += '<ul>'; depth++; }
    while (depth > lvl) { html += '</ul>'; depth--; }
    html += `<li><a href="#${esc(h.id)}">${esc(h.text)}</a></li>`;
  }
  while (depth-- > 0) html += '</ul>';
  return html + '</nav>';
}

/* ================================================================
   Editor (CodeMirror 5)
   ================================================================ */
const MODE = { name: 'yaml-frontmatter', base: { name: 'gfm', highlightFormatting: true, fencedCodeBlockHighlighting: true, xml: true, tokenTypeOverrides: { emoji: 'builtin' } } };
let tabEscape = false; // Esc, then Tab or Shift+Tab, moves focus out of the editor
const cm = CodeMirror($('#editorHost'), {
  value: '', mode: MODE, theme: 'cowdrey', lineWrapping: S.wrap, lineNumbers: S.lineNumbers,
  indentUnit: 4, tabSize: 4, indentWithTabs: false, styleActiveLine: { nonEmpty: false }, autoCloseBrackets: '()[]{}""``',
  scrollPastEnd: true, placeholder: 'Start writing in Markdown…', spellcheck: true, inputStyle: 'contenteditable',
  viewportMargin: 30, cursorScrollMargin: 40,
  extraKeys: {
    Enter: 'newlineAndIndentContinueMarkdownList',
    Tab: (c) => tabEscape ? (tabEscape = false, CodeMirror.Pass) : (c.somethingSelected() || /^\s*([-*+]|\d+[.)])\s/.test(c.getLine(c.getCursor().line))) ? c.execCommand('indentMore') : c.execCommand('insertSoftTab'),
    'Shift-Tab': (c) => tabEscape ? (tabEscape = false, CodeMirror.Pass) : c.execCommand('indentLess'),
    Esc: () => { if (!$('#findbar').hidden) closeFind(); else { tabEscape = true; toast('Press Tab to move focus out of the editor'); } },
  },
});

/* ---------------- render pipeline ---------------- */
let headings = [], lineMap = [], fm = null;
const mermaidCache = new Map();
let mermaidSeq = 0, mathReady = !!(window.MathJax && MathJax.typesetPromise);

const PURIFY = { ADD_ATTR: ['target', 'data-line', 'data-src', 'data-tex', 'data-task-line', 'checked'], FORBID_TAGS: ['style', 'form', 'base'] };

function render() {
  const src = cm.getValue();
  const env = {};
  const f = extractFrontMatter(src);
  fm = f.data;
  let html = '';
  if (!md) buildMd();
  if (!md) {
    preview.innerHTML = '<div class="render-error">The preview engine did not load, so the page cannot be shown yet. Check your internet connection and reload. Your writing is still being saved.</div>';
    headings = []; updateOutline(); return;
  }
  try { html = f.html + md.render(f.body, env); }
  catch (e) { html = `<div class="render-error">${esc(e.message)}</div>`; }
  headings = env.headings || [];
  html = html.replace(/<p data-line="\d+">\[(?:TOC|toc|\[toc\])\]\]?<\/p>/g, () => tocHtml(headings));
  preview.innerHTML = window.DOMPurify ? DOMPurify.sanitize(html, PURIFY) : html;
  // Ids from the document live in their own namespace so they can never collide with the app's own elements.
  for (const el of preview.querySelectorAll('[id]')) if (!el.id.startsWith('h-')) el.id = 'u-' + el.id;
  for (const el of preview.querySelectorAll('[name]')) el.removeAttribute('name');
  for (const a of preview.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href');
    if (/^(https?:)?\/\//i.test(href)) { a.target = '_blank'; a.rel = 'noopener'; }
    else if (href.length > 1 && href.startsWith('#')) {
      let t = href.slice(1); try { t = decodeURIComponent(t); } catch {}
      const hit = ['h-' + slugify(t), 'h-' + t, 'u-' + t].find((x) => preview.querySelector('#' + CSS.escape(x)));
      if (hit) a.setAttribute('href', '#' + hit);
    }
  }
  for (const step of [renderMermaid, typesetMath, updateOutline, updateStats, autoTitle, updateStyleGallery]) {
    try { step(); } catch (e) { console.error(e); }
  }
  requestAnimationFrame(() => { sizePage(); buildLineMap(); if (S.sync && S.view === 'split') syncFromEditor(); });
}
const scheduleRender = (() => {
  let t; return () => { clearTimeout(t); t = setTimeout(render, cm.getValue().length > 40000 ? 260 : 70); };
})();

function isDark() {
  const a = document.documentElement.getAttribute('data-theme');
  if (a === 'dark') return true;
  if (a === 'light') return false;
  return matchMedia('(prefers-color-scheme: dark)').matches;
}
let mermaidTheme = null;
const MERMAID_FONT = 'Instrument Sans, system-ui, sans-serif';
// Mermaid sizes each label by measuring it, so wait until the label font is ready before the first diagram.
let mermaidFontsReady = null;
const mermaidFonts = () => mermaidFontsReady || (mermaidFontsReady = (async () => {
  try { if (document.fonts) { await document.fonts.load('16px "Instrument Sans"'); await document.fonts.ready; } } catch {}
})());
function renderMermaid() {
  const blocks = $$('.mermaid-block', preview);
  if (!blocks.length) return;
  if (!window.mermaid || typeof window.mermaid.render !== 'function') { blocks.forEach((b) => { b.innerHTML = '<div class="render-error">Loading diagram renderer…</div>'; }); return; }
  const theme = isDark() ? 'dark' : 'default';
  if (mermaidTheme !== theme) {
    // Labels are measured and drawn in the same font, so the boxes fit their text (descenders included).
    mermaid.initialize({ startOnLoad: false, theme, securityLevel: 'strict', fontFamily: MERMAID_FONT, themeVariables: { fontFamily: MERMAID_FONT }, flowchart: { htmlLabels: true, padding: 12 } });
    mermaidTheme = theme;
  }
  const badge = $('#renderBadge');
  let pending = 0;
  for (const b of blocks) {
    let src = ''; try { src = decodeURIComponent(b.getAttribute('data-src') || ''); } catch {}
    const key = theme + '\u0000' + src;
    if (mermaidCache.has(key)) { b.innerHTML = mermaidCache.get(key); continue; }
    pending++; badge.style.opacity = 1;
    const id = 'cowdrey-mmd-' + (++mermaidSeq);
    mermaidFonts().then(() => mermaid.render(id, src)).then(({ svg }) => {
      mermaidCache.set(key, svg);
      if (mermaidCache.size > 60) mermaidCache.delete(mermaidCache.keys().next().value);
      b.innerHTML = svg;
    }).catch((e) => {
      b.innerHTML = `<div class="render-error">Diagram error: ${esc((e && (e.message || e.str)) || e)}</div>`;
      document.getElementById('d' + id)?.remove(); document.getElementById(id)?.remove();
    }).finally(() => { if (--pending <= 0) { badge.style.opacity = 0; buildLineMap(); } });
  }
}
function typesetMath() {
  if (!S.math || !mathReady) return;
  const els = $$('.math-inline, .math-display, .math-block', preview);
  if (!els.length) return;
  try {
    MathJax.typesetClear && MathJax.typesetClear();
    MathJax.typesetPromise(els).then(() => { buildLineMap(); }).catch(() => {});
  } catch {}
}
window.__cowdreyMathReady = () => { mathReady = true; typesetMath(); };
window.addEventListener('load', () => { if (window.mermaid && $('.mermaid-block', preview)) renderMermaid(); if (window.MathJax && MathJax.typesetPromise) { mathReady = true; typesetMath(); } });

/* ================================================================
   Page layout: size, zoom, ruler
   ================================================================ */
const PAGES = { letter: { w: 816, h: 1056, unit: 'in', label: 'Letter' }, a4: { w: 794, h: 1123, unit: 'cm', label: 'A4' }, wide: { w: 1040, h: 0, unit: 'in', label: 'Wide' }, fluid: { w: 0, h: 0, unit: 'in', label: 'Fluid' } };
const MARGINS = { narrow: 48, normal: 96, wide: 144 };
let scale = 1, pageW = 816, pad = 96, compact = false;

function sizePage() {
  compact = canvas.clientWidth < 560;
  const cs = getComputedStyle(canvas);
  const avail = Math.max(240, canvas.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 2);
  let size = PAGES[S.pageSize];
  pad = MARGINS[S.margins];
  if (compact && S.zoom === 'fit') {
    size = PAGES.fluid; pad = 22;
  }
  if (size.w) {
    pageW = size.w;
    scale = S.zoom === 'fit' ? Math.min(1, avail / pageW) : S.zoom / 100;
  } else {
    scale = S.zoom === 'fit' ? 1 : S.zoom / 100;
    pageW = Math.max(300, avail / scale);
    if (!compact) pad = Math.min(pad, Math.round(pageW * 0.08));
  }
  scale = clamp(scale, 0.25, 3);
  page.style.width = pageW + 'px';
  page.style.setProperty('--pad', pad + 'px');
  page.style.setProperty('--page-h', (size.h || 0) + 'px');
  page.style.minHeight = size.h ? size.h + 'px' : '';
  page.classList.toggle('guides', !!(S.guides && size.h));
  page.style.transform = `scale(${scale})`;
  pageWrap.style.width = pageW * scale + 'px';
  pageWrap.style.height = page.offsetHeight * scale + 'px';
  updatePageCount(); drawRuler(); updateZoomUI();
}
function updatePageCount() {
  const size = compact && S.zoom === 'fit' ? PAGES.fluid : PAGES[S.pageSize];
  const el = $('#sbPage');
  if (!size.h) { el.textContent = compact || S.pageSize === 'fluid' ? 'Pageless' : 'Wide page'; return; }
  const total = Math.max(1, Math.ceil((page.offsetHeight - 2) / size.h));
  const y = canvas.scrollTop - pageWrap.offsetTop + canvas.clientHeight * 0.35;
  const curPage = clamp(Math.floor(y / (size.h * scale)) + 1, 1, total);
  el.textContent = `Page ${curPage} of ${total}`;
}

function drawRuler() {
  if (!S.ruler || app.dataset.view === 'editor') return;
  const c = $('#rulerCanvas'), ruler = $('#ruler');
  const dpr = window.devicePixelRatio || 1;
  const w = pageW * scale, h = 24;
  c.width = Math.round(w * dpr); c.height = h * dpr; c.style.width = w + 'px';
  c.style.left = (pageWrap.offsetLeft - canvas.scrollLeft) + 'px';
  const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const cs = getComputedStyle(document.documentElement);
  const col = (n) => cs.getPropertyValue(n).trim();
  g.fillStyle = col('--surface'); g.fillRect(0, 3, w, h - 6);
  g.fillStyle = col('--hover'); const pm = pad * scale;
  g.fillRect(0, 3, pm, h - 6); g.fillRect(w - pm, 3, pm, h - 6);
  const unit = (compact && S.zoom === 'fit') ? 'in' : PAGES[S.pageSize].unit;
  const major = unit === 'in' ? 96 : 96 / 2.54, steps = unit === 'in' ? 8 : 2;
  g.strokeStyle = col('--ink-3'); g.fillStyle = col('--ink-2'); g.lineWidth = 1;
  g.font = `10px ${col('--font-ui') || 'sans-serif'}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  const x0 = pm;
  for (let dir of [1, -1]) {
    for (let i = dir === 1 ? 0 : 1; ; i++) {
      const x = x0 + dir * i * (major / steps) * scale;
      if (x < 0 || x > w) break;
      const k = i % steps;
      const n = i / steps;
      g.beginPath();
      if (k === 0) { if (n && x > 5 && x < w - 5) g.fillText(String(n), Math.round(x) + .5, h / 2); }
      else {
        const len = (steps === 8 && k === 4) || steps === 2 ? 6 : (k % 2 === 0 ? 4 : 2.5);
        g.moveTo(Math.round(x) + .5, h / 2 - len / 2); g.lineTo(Math.round(x) + .5, h / 2 + len / 2); g.stroke();
      }
    }
  }
  g.fillStyle = col('--accent');
  for (const x of [pm, w - pm]) { g.beginPath(); g.moveTo(x - 4, 3); g.lineTo(x + 4, 3); g.lineTo(x, 8); g.closePath(); g.fill(); }
  ruler.title = unit === 'in' ? 'Ruler in inches' : 'Ruler in centimetres';
}
new ResizeObserver(() => { pageWrap.style.height = page.offsetHeight * scale + 'px'; updatePageCount(); }).observe(page);
new ResizeObserver(() => { sizePage(); buildLineMap(); }).observe(canvas);

function setZoom(z) {
  S.zoom = z === 'fit' ? 'fit' : clamp(Math.round(z / 10) * 10, 50, 200); saveSettings();
  sizePage(); buildLineMap();
}
function updateZoomUI() {
  const pct = Math.round(scale * 100);
  $('#zoomRange').value = clamp(pct, 50, 200);
  $('#zoomPct').textContent = S.zoom === 'fit' ? (window.innerWidth <= 760 ? 'Fit' : `Fit · ${pct}%`) : pct + '%';
}

/* ================================================================
   Scroll sync (editor ↔ preview) via source-line anchors
   ================================================================ */
function buildLineMap() {
  const base = canvas.getBoundingClientRect().top - canvas.scrollTop;
  const pts = [[0, 0]];
  let lastL = 0, lastY = 0;
  for (const el of preview.querySelectorAll('[data-line]')) {
    const l = +el.getAttribute('data-line');
    const y = el.getBoundingClientRect().top - base - 16;
    if (!(l > lastL) || y < lastY) continue;
    pts.push([l, y]); lastL = l; lastY = y;
  }
  lineMap = pts;
}
let syncLock = { src: null, until: 0 };
const lockSync = (src) => { syncLock = { src, until: performance.now() + 140 }; };
function interp(x, xs, ys) {
  if (xs.length < 2) return ys[0] || 0;
  let i = 1; while (i < xs.length - 1 && xs[i] < x) i++;
  const x0 = xs[i - 1], x1 = xs[i], y0 = ys[i - 1], y1 = ys[i];
  if (x1 === x0) return y0;
  return y0 + (y1 - y0) * clamp((x - x0) / (x1 - x0), 0, x >= x1 && i === xs.length - 1 ? 50 : 1);
}
function syncFromEditor() {
  if (!lineMap.length) return;
  const info = cm.getScrollInfo();
  const maxP = canvas.scrollHeight - canvas.clientHeight;
  let target;
  if (info.top <= 2) target = 0;
  else if (info.top >= info.height - info.clientHeight - 2) target = maxP;
  else {
    const ex = lineMap.map(([l]) => cm.heightAtLine(l, 'local') - 22);
    const py = lineMap.map(([, y]) => y);
    target = interp(info.top, ex, py);
  }
  lockSync('editor'); canvas.scrollTop = clamp(target, 0, maxP);
}
function syncFromPreview() {
  if (!lineMap.length) return;
  const info = cm.getScrollInfo();
  const maxE = info.height - info.clientHeight;
  const maxP = canvas.scrollHeight - canvas.clientHeight;
  let target;
  if (canvas.scrollTop <= 2) target = 0;
  else if (canvas.scrollTop >= maxP - 2) target = maxE;
  else {
    const ex = lineMap.map(([l]) => cm.heightAtLine(l, 'local') - 22);
    const py = lineMap.map(([, y]) => y);
    target = interp(canvas.scrollTop, py, ex);
  }
  lockSync('preview'); cm.scrollTo(null, clamp(target, 0, maxE));
}
cm.on('scroll', () => {
  if (syncLock.src === 'preview' && performance.now() < syncLock.until) return;
  if (S.sync && S.view === 'split') syncFromEditor();
});
canvas.addEventListener('scroll', () => {
  $('#rulerCanvas').style.left = (pageWrap.offsetLeft - canvas.scrollLeft) + 'px';
  updatePageCount();
  if (syncLock.src === 'editor' && performance.now() < syncLock.until) return;
  if (S.sync && S.view === 'split') syncFromPreview();
}, { passive: true });
preview.addEventListener('load', debounce(buildLineMap, 100), true);

/* ================================================================
   Editing commands
   ================================================================ */
const cmpPos = CodeMirror.cmpPos;
function wrapInline(b, a = b, ph = 'text') {
  cm.focus();
  cm.operation(() => {
    if (cm.listSelections().length === 1 && !cm.somethingSelected()) {
      const c = cm.getCursor(), line = cm.getLine(c.line);
      if (line.slice(c.ch - b.length, c.ch) === b && line.slice(c.ch, c.ch + a.length) === a) {
        cm.replaceRange('', { line: c.line, ch: c.ch - b.length }, { line: c.line, ch: c.ch + a.length }); return;
      }
      const w = cm.findWordAt(c), word = cm.getRange(w.anchor, w.head);
      if (/[\p{L}\p{N}]/u.test(word)) cm.setSelection(w.anchor, w.head);
      else {
        cm.replaceSelection(b + ph + a);
        const e = cm.getCursor();
        cm.setSelection({ line: e.line, ch: e.ch - a.length - ph.length }, { line: e.line, ch: e.ch - a.length });
        return;
      }
    }
    const ranges = cm.listSelections();
    // unwrap if the selection is surrounded by the markers
    if (ranges.length === 1) {
      const r = ranges[0];
      const from = cmpPos(r.anchor, r.head) < 0 ? r.anchor : r.head, to = from === r.anchor ? r.head : r.anchor;
      const before = cm.getRange({ line: from.line, ch: Math.max(0, from.ch - b.length - 2) }, from);
      const after = cm.getRange(to, { line: to.line, ch: to.ch + a.length + 1 });
      const single = b === '*' || b === '~';
      const ok = before.endsWith(b) && after.startsWith(a) &&
        !(single && before.endsWith(b + b) && !before.endsWith(b + b + b));
      if (ok) {
        cm.replaceRange('', to, { line: to.line, ch: to.ch + a.length });
        cm.replaceRange('', { line: from.line, ch: from.ch - b.length }, from);
        const nf = { line: from.line, ch: from.ch - b.length };
        const nt = to.line === from.line ? { line: to.line, ch: to.ch - b.length } : to;
        cm.setSelection(nf, nt); return;
      }
    }
    const texts = cm.getSelections();
    const isWrapped = (t) => {
      if (!(t.startsWith(b) && t.endsWith(a) && t.length >= b.length + a.length)) return false;
      const inner = t.slice(b.length, t.length - a.length);
      if (inner.includes(b) || inner.includes(a)) return false; // "*one* and *two*" is two spans, not one
      if ((b === '*' || b === '~') && t.startsWith(b + b) && !t.startsWith(b + b + b)) return false; // **bold** is not *italic*
      return true;
    };
    cm.replaceSelections(texts.map((t) => isWrapped(t) ? t.slice(b.length, t.length - a.length) : b + t + a), 'around');
    // shrink selection to inner text
    cm.setSelections(cm.listSelections().map((r) => {
      const from = cmpPos(r.anchor, r.head) < 0 ? r.anchor : r.head, to = from === r.anchor ? r.head : r.anchor;
      const t = cm.getRange(from, to);
      if (t.startsWith(b) && t.endsWith(a)) return { anchor: { line: from.line, ch: from.ch + b.length }, head: { line: to.line, ch: to.ch - a.length } };
      return r;
    }));
  });
}
function selLineRange() {
  const r = cm.listSelections()[0];
  let a = Math.min(r.anchor.line, r.head.line), b = Math.max(r.anchor.line, r.head.line);
  const end = cmpPos(r.anchor, r.head) < 0 ? r.head : r.anchor;
  if (b > a && end.ch === 0) b--;
  return [a, b];
}
function replaceLines(a, b, lines) {
  const hadSel = cm.somethingSelected();
  const c = cm.getCursor(), fromEnd = cm.getLine(c.line).length - c.ch;
  // A selection inside one line keeps covering the same words, as in Word; across lines, the lines stay selected.
  const an = cm.getCursor('anchor'), hd = cm.getCursor('head'), len0 = cm.getLine(a).length;
  const oneLine = hadSel && a === b && an.line === a && hd.line === a;
  cm.replaceRange(lines.join('\n'), { line: a, ch: 0 }, { line: b, ch: cm.getLine(b).length });
  if (oneLine) { const d = cm.getLine(a).length - len0, at = (ch) => ({ line: a, ch: clamp(ch + d, 0, cm.getLine(a).length) }); cm.setSelection(at(an.ch), at(hd.ch)); }
  else if (hadSel) cm.setSelection({ line: a, ch: 0 }, { line: b, ch: cm.getLine(b).length });
  else cm.setCursor({ line: c.line, ch: Math.max(0, cm.getLine(c.line).length - fromEnd) });
}
function setHeading(n) {
  cm.focus();
  const [a, b] = selLineRange();
  const firstLevel = (/^(#{1,6})\s/.exec(cm.getLine(a)) || [, ''])[1].length;
  const target = firstLevel === n ? 0 : n;
  if (a === b && !cm.getLine(a).trim() && n) {
    cm.replaceRange('#'.repeat(n) + ' ', { line: a, ch: 0 }, { line: a, ch: cm.getLine(a).length });
    return;
  }
  const out = [];
  for (let l = a; l <= b; l++) {
    const t = cm.getLine(l).replace(/^#{1,6}\s+/, '');
    out.push(target && t.trim() ? '#'.repeat(target) + ' ' + t : t);
  }
  cm.operation(() => replaceLines(a, b, out));
}
const LIST_PREFIX = /^(?:[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)/;
function toggleBlock(kind) {
  cm.focus();
  const [a, b] = selLineRange();
  const lines = []; for (let l = a; l <= b; l++) lines.push(cm.getLine(l));
  const test = {
    ul: (t) => /^\s*[-*+]\s+(?!\[[ xX]\]\s)/.test(t), ol: (t) => /^\s*\d+[.)]\s+/.test(t),
    task: (t) => /^\s*[-*+]\s+\[[ xX]\]\s/.test(t), quote: (t) => /^\s*>/.test(t),
  }[kind];
  const filled = lines.filter((t) => t.trim());
  const all = filled.length > 0 && filled.every(test);
  let n = 1;
  const out = lines.map((t) => {
    if (!t.trim()) return t;
    if (kind === 'quote') return all ? t.replace(/^(\s*)>\s?/, '$1') : (test(t) ? t : '> ' + t);
    const ind = /^\s*/.exec(t)[0];
    const rest = t.slice(ind.length).replace(LIST_PREFIX, '');
    if (all) return ind + rest;
    const pre = kind === 'ul' ? '- ' : kind === 'task' ? '- [ ] ' : (n++) + '. ';
    return ind + pre + rest;
  });
  if (!filled.length) out[0] = kind === 'quote' ? '> ' : kind === 'ul' ? '- ' : kind === 'task' ? '- [ ] ' : '1. ';
  cm.operation(() => {
    replaceLines(a, b, out);
    if (!cm.somethingSelected() && a === b) cm.setCursor({ line: a, ch: cm.getLine(a).length });
  });
}
function clearFormatting() {
  cm.focus();
  if (!cm.somethingSelected()) {
    const [a, b] = selLineRange();
    const out = []; for (let l = a; l <= b; l++) out.push(cm.getLine(l).replace(/^\s*(#{1,6}\s+|>\s?|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)/, ''));
    cm.operation(() => replaceLines(a, b, out)); return;
  }
  cm.replaceSelections(cm.getSelections().map((t) => t
    .replace(/<\/?(u|mark|sup|sub|b|i|em|strong)>/gi, '')
    .replace(/\*\*\*(.+?)\*\*\*/g, '$1')
    .replace(/(\*\*|~~|==)(.+?)\1/g, '$2').replace(/(\*|~|\^)(\S(?:.*?\S)?)\1/g, '$2')
    .replace(/(^|[^\p{L}\p{N}_])(__?)(\S(?:.*?\S)?)\2(?![\p{L}\p{N}_])/gu, '$1$3')
    .replace(/`([^`]+)`/g, '$1')), 'around');
}
function frontMatterEnd() {
  if (!/^---\s*$/.test(cm.getLine(0) || '')) return -1;
  for (let l = 1; l <= Math.min(cm.lastLine(), 200); l++) if (/^---\s*$/.test(cm.getLine(l))) return l;
  return -1;
}
function insertBlock(text, selStart, selEnd) {
  cm.focus();
  const fmEnd = frontMatterEnd();
  if (fmEnd >= 0 && cm.getCursor('to').line <= fmEnd) cm.setCursor({ line: fmEnd, ch: cm.getLine(fmEnd).length });
  const c = cm.getCursor('to'), line = cm.getLine(c.line);
  let at, pre = '';
  if (!line.trim()) { at = { line: c.line, ch: 0 }; cm.replaceRange('', at, { line: c.line, ch: line.length }); if (c.line > 0 && cm.getLine(c.line - 1).trim()) pre = '\n'; }
  else { at = { line: c.line, ch: line.length }; pre = '\n\n'; }
  const next = cm.getLine(at.line + 1);
  const post = next === undefined ? '\n' : (next.trim() ? '\n\n' : '');
  cm.replaceRange(pre + text + post, at);
  const base = cm.indexFromPos(at) + pre.length;
  if (selStart != null) cm.setSelection(cm.posFromIndex(base + selStart), cm.posFromIndex(base + (selEnd ?? selStart)));
  else cm.setCursor(cm.posFromIndex(base + text.length));
}
function insertInline(text, selStart, selEnd) {
  cm.focus();
  const from = cm.getCursor('from');
  cm.replaceSelection(text);
  if (selStart != null) {
    const base = cm.indexFromPos(from);
    cm.setSelection(cm.posFromIndex(base + selStart), cm.posFromIndex(base + (selEnd ?? selStart)));
  }
}
function insertLink() {
  const t = cm.getSelection();
  if (/^https?:\/\/\S+$/.test(t)) return insertInline(`[](${t})`, 1);
  if (t) return insertInline(`[${t}](https://)`, t.length + 3, t.length + 11);
  insertInline('[link text](https://)', 1, 10);
}
function insertFootnote() {
  const used = new Set([...cm.getValue().matchAll(/\[\^(\d+)\]/g)].map((m) => +m[1]));
  let n = 1; while (used.has(n)) n++;
  const end = cm.getCursor('to');
  cm.replaceRange(`[^${n}]`, end);
  const last = cm.lastLine();
  const lastText = cm.getLine(last);
  const isNote = (l) => /^\[\^[^\]]+\]:/.test(l);
  const block = (lastText.trim() ? (isNote(lastText) ? '\n' : '\n\n') : (last > 0 && cm.getLine(last - 1).trim() && !isNote(cm.getLine(last - 1)) ? '\n' : '')) + `[^${n}]: `;
  cm.replaceRange(block, { line: last, ch: lastText.length });
  cm.setCursor({ line: cm.lastLine(), ch: cm.getLine(cm.lastLine()).length });
  cm.focus();
}
function makeTable(rows, cols) {
  const head = Array.from({ length: cols }, (_, i) => `Column ${i + 1}`);
  const lines = ['| ' + head.join(' | ') + ' |', '| ' + head.map((h) => '-'.repeat(h.length)).join(' | ') + ' |'];
  for (let r = 0; r < rows - 1; r++) lines.push('| ' + head.map((h) => ' '.repeat(h.length)).join(' | ') + ' |');
  insertBlock(lines.join('\n'), 2, 10);
}
const cellWidth = (s) => { let w = 0; for (const ch of s) w += /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/.test(ch) ? 2 : 1; return w; };
function splitRow(line) {
  let s = line.trim(); if (s.startsWith('|')) s = s.slice(1); if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells = []; let curCell = '', inCode = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\' && s[i + 1] === '|') { curCell += '\\|'; i++; continue; }
    if (ch === '`' && (inCode || s.indexOf('`', i + 1) !== -1)) inCode = !inCode;
    if (ch === '|' && !inCode) { cells.push(curCell.trim()); curCell = ''; continue; }
    curCell += ch;
  }
  cells.push(curCell.trim()); return cells;
}
function formatTable() {
  const c = cm.getCursor().line;
  const isRow = (l) => l != null && l.includes('|') && l.trim() !== '';
  if (!isRow(cm.getLine(c))) { toast('Put the cursor inside a table to tidy it.'); return; }
  let a = c, b = c;
  while (a > 0 && isRow(cm.getLine(a - 1))) a--;
  while (b < cm.lastLine() && isRow(cm.getLine(b + 1))) b++;
  const rows = []; for (let l = a; l <= b; l++) rows.push(splitRow(cm.getLine(l)));
  const sepIdx = rows.findIndex((r) => r.every((x) => /^:?-+:?$/.test(x)));
  if (sepIdx !== 1) { toast('That does not look like a Markdown table.'); return; }
  const n = Math.max(...rows.map((r) => r.length));
  rows.forEach((r) => { while (r.length < n) r.push(''); });
  const align = rows[1].map((x) => x.startsWith(':') && x.endsWith(':') ? 'c' : x.endsWith(':') ? 'r' : x.startsWith(':') ? 'l' : '');
  const w = Array.from({ length: n }, (_, i) => Math.max(3, ...rows.filter((_, j) => j !== 1).map((r) => cellWidth(r[i]))));
  const padCell = (s, i) => {
    const d = w[i] - cellWidth(s);
    if (align[i] === 'r') return ' '.repeat(d) + s;
    if (align[i] === 'c') return ' '.repeat(Math.floor(d / 2)) + s + ' '.repeat(Math.ceil(d / 2));
    return s + ' '.repeat(d);
  };
  const out = rows.map((r, j) => j === 1
    ? '| ' + r.map((_, i) => { const al = align[i]; const dash = '-'.repeat(w[i] - (al === 'c' ? 2 : al ? 1 : 0)); return al === 'c' ? ':' + dash + ':' : al === 'r' ? dash + ':' : al === 'l' ? ':' + dash : dash; }).join(' | ') + ' |'
    : '| ' + r.map(padCell).join(' | ') + ' |');
  cm.operation(() => { const ch = cm.getCursor().ch; cm.replaceRange(out.join('\n'), { line: a, ch: 0 }, { line: b, ch: cm.getLine(b).length }); cm.setCursor({ line: c, ch: Math.min(ch, cm.getLine(c).length) }); });
  toast('Table tidied');
}
function insertFrontMatter() {
  if (/^---\s*\n/.test(cm.getValue())) { cm.setCursor({ line: 1, ch: 0 }); cm.focus(); toast('This document already has front matter.'); return; }
  const d = new Date().toISOString().slice(0, 10);
  const text = `---\ntitle: ${cur().title}\nauthor: \ndate: ${d}\ntags: []\n---\n\n`;
  cm.replaceRange(text, { line: 0, ch: 0 });
  cm.setCursor({ line: 2, ch: 8 }); cm.focus();
}

/* images: stored as reference-style data URIs at the end of the doc */
async function fileToDataUrl(file) {
  const read = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
  if (file.size > 450 * 1024 && !/gif|svg/.test(file.type) && window.createImageBitmap) {
    try {
      const bmp = await createImageBitmap(file);
      const k = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
      const cv = document.createElement('canvas'); cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
      cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
      const out = cv.toDataURL('image/webp', 0.86);
      if (out.length < file.size * 1.37) return out;
    } catch {}
  }
  return read(file);
}
async function insertImages(files, at) {
  files = [...files].filter((f) => /^image\//.test(f.type));
  if (!files.length) return;
  const doc = cm.getDoc();
  if (at) doc.setCursor(at);
  const isRef = (l) => /^\[image-\d+\]:/.test(doc.getLine(l) || '');
  let cl = doc.getCursor().line;
  if (isRef(cl)) {
    while (cl > 0 && isRef(cl - 1)) cl--;
    doc.setCursor({ line: cl, ch: 0 }); doc.replaceSelection('\n\n'); doc.setCursor({ line: cl, ch: 0 });
  }
  let n = Math.max(0, ...[...doc.getValue().matchAll(/^\[image-(\d+)\]:/gm)].map((m) => +m[1]));
  const refs = [], inline = [];
  for (const f of files) {
    const url = await fileToDataUrl(f);
    n++;
    const alt = (f.name || 'image').replace(/\.[^.]+$/, '').replace(/[[\]]/g, '');
    inline.push(`![${alt}][image-${n}]`); refs.push(`[image-${n}]: ${url}`);
  }
  const apply = () => {
    doc.replaceSelection(inline.join('\n'));
    const keep = doc.getCursor();
    const last = doc.lastLine(), lt = doc.getLine(last);
    const sep = /^\[image-\d+\]:/.test(lt) ? '\n' : (lt.trim() ? '\n\n' : '\n');
    doc.replaceRange(sep + refs.join('\n'), { line: last, ch: lt.length });
    doc.setCursor(keep);
  };
  if (doc === cm.getDoc()) { cm.operation(apply); cm.focus(); } else apply();
  if (refs.join('').length > 2_500_000) toast('Large pictures may not fit in browser storage. Export the document to keep it safe.');
  toast(files.length > 1 ? `${files.length} pictures added` : 'Picture added');
}

/* ================================================================
   Find & replace
   ================================================================ */
const F = { marks: [], matches: [], idx: -1, cs: false, re: false, curMark: null };
function openFind(withReplace) {
  if (S.view === 'preview') setView('split');
  $('#findbar').hidden = false; $('#replaceRow').hidden = !withReplace;
  placeFindbar();
  const sel = cm.getSelection();
  const fi = $('#findInput');
  if (sel && !sel.includes('\n')) fi.value = sel;
  fi.focus(); fi.select(); runFind(true);
}
// The find bar opens to the right of the ribbon's Find and Replace buttons, as in Word.
// When those buttons aren't on screen (collapsed ribbon, another ribbon tab, phones) it sits at the top right of the editor.
let findPos = store.get(KEY + ':findPos', null); // where the person dragged it, if they did
function placeFindbar() {
  const bar = $('#findbar'); if (bar.hidden) return;
  if (findPos && window.innerWidth > 760) {
    bar.classList.add('moved'); bar.classList.remove('anchored'); bar.style.width = '';
    const w = bar.offsetWidth, h = bar.offsetHeight; // keep it fully on screen if the window shrank
    bar.style.left = clamp(findPos.x, 8, window.innerWidth - w - 8) + 'px';
    bar.style.top = clamp(findPos.y, 8, window.innerHeight - h - 8) + 'px';
    return;
  }
  bar.classList.remove('moved');
  const btn = $$('#ribbonBody [data-cmd="find"]').find((b) => b.offsetParent);
  if (!btn || window.innerWidth <= 760) { bar.classList.remove('anchored'); bar.style.left = bar.style.top = bar.style.width = ''; return; }
  bar.classList.add('anchored');
  const group = btn.closest('.r-group') || btn;
  const g = group.getBoundingClientRect(), b = btn.getBoundingClientRect();
  const room = window.innerWidth - 8 - (g.right + 8);
  let left = g.right + 8, top = b.top - 4;
  if (room >= 300) bar.style.width = Math.min(380, room) + 'px'; // beside Find, narrowing a little if needed
  else { bar.style.width = ''; left = Math.max(8, window.innerWidth - 8 - bar.offsetWidth); top = g.bottom + 6; } // no room beside it: just below
  bar.style.left = left + 'px'; bar.style.top = Math.max(8, top) + 'px';
}
window.addEventListener('resize', debounce(placeFindbar, 60));
// Drag the grip to move the bar anywhere; double-click it to put it back beside Find.
(() => {
  const grip = $('#findGrip'), bar = $('#findbar');
  let start = null;
  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || window.innerWidth <= 760) return;
    const r = bar.getBoundingClientRect();
    start = { x: e.clientX - r.left, y: e.clientY - r.top };
    grip.setPointerCapture(e.pointerId); bar.classList.add('dragging'); e.preventDefault();
  });
  grip.addEventListener('pointermove', (e) => {
    if (!start) return;
    findPos = { x: e.clientX - start.x, y: e.clientY - start.y };
    placeFindbar();
  });
  const end = () => { if (!start) return; start = null; bar.classList.remove('dragging'); store.set(KEY + ':findPos', findPos); $('#findInput').focus(); };
  grip.addEventListener('pointerup', end); grip.addEventListener('pointercancel', end);
  grip.addEventListener('dblclick', () => { findPos = null; store.set(KEY + ':findPos', null); placeFindbar(); $('#findInput').focus(); });
})();
function closeFind() { $('#findbar').hidden = true; clearFindMarks(); F.matches = []; cm.focus(); }
function clearFindMarks() { F.marks.forEach((m) => m.clear()); F.marks = []; F.curMark && F.curMark.clear(); F.curMark = null; }
function findQuery() {
  const q = $('#findInput').value;
  if (!q) return null;
  if (F.re) { try { return new RegExp(q, F.cs ? 'g' : 'gi'); } catch { return undefined; } }
  return q;
}
function runFind(keepNearest, noScroll) {
  clearFindMarks(); F.matches = [];
  const q = findQuery(), count = $('#findCount');
  if (q === undefined) { count.textContent = 'Bad pattern'; return; }
  if (!q) { count.textContent = '0 of 0'; return; }
  const sc = cm.getSearchCursor(q, { line: 0, ch: 0 }, { caseFold: !F.cs });
  let last = null;
  let found;
  while ((found = sc.findNext())) {
    const from = sc.from(), to = sc.to();
    if (last && cmpPos(from, last) === 0 && cmpPos(from, to) === 0) break;
    if (cmpPos(from, to) === 0) { last = from; continue; }
    F.matches.push({ from, to, groups: Array.isArray(found) ? [...found] : null }); last = from;
    if (F.matches.length >= 5000) break;
  }
  cm.operation(() => { for (const m of F.matches) F.marks.push(cm.markText(m.from, m.to, { className: 'cm-match' })); });
  if (keepNearest) {
    const c = cm.getCursor('from');
    F.idx = F.matches.findIndex((m) => cmpPos(m.from, c) >= 0);
    if (F.idx < 0) F.idx = 0;
  } else F.idx = clamp(F.idx, 0, F.matches.length - 1);
  showMatch(false, noScroll);
}
function showMatch(select = true, noScroll = false) {
  const count = $('#findCount');
  F.curMark && F.curMark.clear(); F.curMark = null;
  if (!F.matches.length) { count.textContent = '0 of 0'; return; }
  const m = F.matches[F.idx];
  count.textContent = `${nf.format(F.idx + 1)} of ${nf.format(F.matches.length)}`;
  F.curMark = cm.markText(m.from, m.to, { className: 'cm-match-current' });
  if (!noScroll) cm.scrollIntoView({ from: m.from, to: m.to }, 80);
  if (select) cm.setSelection(m.from, m.to);
}
function stepFind(d) { if (!F.matches.length) return; F.idx = (F.idx + d + F.matches.length) % F.matches.length; showMatch(true); }
// $1…$99, $& and $$ expand from the groups captured when the match was found, so lookarounds and \b keep working
function replaceText(m) {
  const r = $('#replaceInput').value;
  if (!F.re || !m.groups) return r;
  return r.replace(/\$(\$|&|\d{1,2})/g, (_, g) => g === '$' ? '$' : g === '&' ? m.groups[0] : (m.groups[+g] ?? ''));
}
function replaceOne() {
  if (!F.matches.length) return;
  const m = F.matches[F.idx];
  const text = replaceText(m);
  cm.replaceRange(text, m.from, m.to);
  const end = cm.posFromIndex(cm.indexFromPos(m.from) + text.length);
  runFind(false, true);
  if (F.matches.length) { const i = F.matches.findIndex((x) => cmpPos(x.from, end) >= 0); F.idx = i < 0 ? 0 : i; showMatch(true); }
}
function replaceAll() {
  if (!F.matches.length) return;
  const n = F.matches.length;
  cm.operation(() => { for (const m of [...F.matches].reverse()) cm.replaceRange(replaceText(m), m.from, m.to); });
  runFind(false); toast(`Replaced ${nf.format(n)} ${n === 1 ? 'match' : 'matches'}`);
}
$('#findInput').addEventListener('input', () => runFind(true));
$('#findInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); stepFind(e.shiftKey ? -1 : 1); }
  if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
});
$('#replaceInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); replaceOne(); }
  if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
});
$('#findNext').onclick = () => stepFind(1);
$('#findPrev').onclick = () => stepFind(-1);
$('#findClose').onclick = closeFind;
$('#replaceOne').onclick = replaceOne;
$('#replaceAll').onclick = replaceAll;
$('#findCase').onclick = (e) => { F.cs = !F.cs; e.currentTarget.setAttribute('aria-pressed', F.cs); runFind(true); };
$('#findRegex').onclick = (e) => { F.re = !F.re; e.currentTarget.setAttribute('aria-pressed', F.re); runFind(true); };
cm.on('changes', debounce(() => { if (!$('#findbar').hidden) runFind(false, true); }, 150));

/* ================================================================
   Focus & typewriter modes
   ================================================================ */
let focusHandles = [];
function updateFocus() {
  cm.operation(() => {
    for (const h of focusHandles) cm.removeLineClass(h, 'wrap', 'cm-focus-line');
    focusHandles = [];
    if (!S.focus) return;
    const l = cm.getCursor().line;
    let a = l, b = l;
    while (a > 0 && l - a < 200 && cm.getLine(a - 1).trim() !== '') a--;
    while (b < cm.lastLine() && b - l < 200 && cm.getLine(b + 1).trim() !== '') b++;
    for (let i = a; i <= b; i++) focusHandles.push(cm.addLineClass(i, 'wrap', 'cm-focus-line'));
  });
}
function typewriterScroll() {
  if (!S.typewriter) return;
  const c = cm.cursorCoords(null, 'local');
  cm.scrollTo(null, c.top - cm.getScrollInfo().clientHeight / 2 + 12);
}

/* ================================================================
   Outline, stats, status bar
   ================================================================ */
function updateOutline() {
  const el = $('#outlinePanel');
  if (isEmpty()) { el.innerHTML = '<p class="empty-note">No document is open. Open one to see its outline here.</p>'; return; }
  if (!headings.length) { el.innerHTML = '<p class="empty-note">Headings you add to the document appear here. Start a line with <b>#</b> to make one.</p>'; return; }
  el.innerHTML = headings.map((h, i) =>
    `<button type="button" class="ol-item l${h.level}" data-i="${i}" style="padding-left:${8 + (h.level - 1) * 12}px" title="${esc(h.text)}">${esc(h.text || 'Untitled heading')}</button>`).join('');
  highlightOutline();
}
function highlightOutline() {
  const line = cm.getCursor().line;
  let idx = -1; headings.forEach((h, i) => { if (h.line <= line) idx = i; });
  $$('.ol-item', $('#outlinePanel')).forEach((b) => b.classList.toggle('current', +b.dataset.i === idx));
}
$('#outlinePanel').addEventListener('click', (e) => {
  const b = e.target.closest('.ol-item'); if (!b) return;
  const h = headings[+b.dataset.i]; if (!h) return;
  goToLine(h.line);
  if (window.innerWidth <= 1180) toggleOutline(false);
});
function goToLine(line) {
  cm.setCursor({ line, ch: 0 });
  lockSync('editor');
  cm.scrollTo(null, Math.max(0, cm.heightAtLine(line, 'local') - 30));
  const el = preview.querySelector(`[data-line="${line}"]`);
  if (el && S.view !== 'editor') {
    lockSync('editor');
    canvas.scrollTop += el.getBoundingClientRect().top - canvas.getBoundingClientRect().top - 24;
  }
  if (S.view !== 'preview') cm.focus();
}

let stats = {};
function countWords(text) {
  const cjk = (text.match(/[぀-ヿ㐀-䶿一-鿿가-힯]/g) || []).length;
  const words = (text.replace(/[぀-ヿ㐀-䶿一-鿿가-힯]/g, ' ').match(/[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu) || []);
  return { count: words.length + cjk, words };
}
function syllables(w) {
  w = w.toLowerCase().replace(/[^a-z]/g, '');
  if (w.length <= 3) return 1;
  w = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  const m = w.match(/[aeiouy]{1,2}/g); return m ? m.length : 1;
}
// The words of a rendered page, as the status bar and Word count show them: without code labels, front matter,
// footnotes, diagrams or equations (typeset or not yet typeset).
const UNCOUNTED = '.code-head, .code-lines, .front-matter, .footnotes, mjx-container, .math-inline, .math-display, .math-block, .mermaid-block, .toc, style, script';
function countedText(root) {
  const clone = root.cloneNode(true);
  clone.querySelectorAll(UNCOUNTED).forEach((n) => n.remove());
  return clone.textContent;
}
// A document's word count without opening it (the Documents list, version history): its Markdown rendered the way
// the page renders it, into an inert template, and counted like the status bar, so both show the same number.
const docWordCache = new Map();
function docWords(content) {
  content = String(content || '');
  if (docWordCache.has(content)) return docWordCache.get(content);
  if (!md) buildMd();
  let n;
  try {
    if (!md) throw new Error('no renderer');
    const f = extractFrontMatter(content);
    const t = document.createElement('template');
    t.innerHTML = md.render(f.body, {});
    n = countWords(countedText(t.content)).count;
  } catch { n = countWords(content).count; }
  docWordCache.set(content, n);
  if (docWordCache.size > 300) docWordCache.delete(docWordCache.keys().next().value);
  return n;
}
function updateStats() {
  const text = countedText(preview);
  const { count, words } = countWords(text);
  const sentences = Math.max(1, (text.match(/[^.!?\n]+[.!?]+(\s|$)/g) || []).length);
  const syl = words.reduce((s, w) => s + syllables(w), 0);
  const flesch = count ? 206.835 - 1.015 * (count / sentences) - 84.6 * (syl / count) : 0;
  const src = cm.getValue();
  stats = {
    words: count, chars: text.length, charsNoSpace: text.replace(/\s/g, '').length, sentences: count ? sentences : 0,
    paragraphs: preview.querySelectorAll('p').length, headings: headings.length,
    links: preview.querySelectorAll('a[href]:not(.footnote-backref):not(.footnote-ref a)').length,
    images: preview.querySelectorAll('img').length, lines: cm.lineCount(), bytes: new Blob([src]).size,
    read: count / 238, speak: count / 140, flesch: clamp(flesch, 0, 100),
  };
  $('#sbWords').textContent = `${nf.format(count)} ${count === 1 ? 'word' : 'words'}`;
  $('#sbRead').textContent = count < 238 ? 'Under 1 min read' : `${Math.round(stats.read)} min read`;
}
const fmtMin = (m) => m < 1 ? 'Under 1 min' : m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)} h ${Math.round(m % 60)} min`;
function fleschLabel(f) {
  return f >= 90 ? 'Very easy' : f >= 70 ? 'Easy' : f >= 60 ? 'Plain English' : f >= 50 ? 'Fairly difficult' : f >= 30 ? 'Difficult' : 'Very difficult';
}
function showStats() {
  const s = stats;
  openDialog({
    title: 'Word count',
    body: `<table class="kv"><tbody>
      <tr><td>Words</td><td>${nf.format(s.words)}</td></tr>
      <tr><td>Characters (with spaces)</td><td>${nf.format(s.chars)}</td></tr>
      <tr><td>Characters (no spaces)</td><td>${nf.format(s.charsNoSpace)}</td></tr>
      <tr><td>Sentences</td><td>${nf.format(s.sentences)}</td></tr>
      <tr><td>Paragraphs</td><td>${nf.format(s.paragraphs)}</td></tr>
      <tr><td>Headings</td><td>${nf.format(s.headings)}</td></tr>
      <tr><td>Links</td><td>${nf.format(s.links)}</td></tr>
      <tr><td>Pictures</td><td>${nf.format(s.images)}</td></tr>
      <tr><td>Source lines</td><td>${nf.format(s.lines)}</td></tr>
      <tr><td>Reading time</td><td>${fmtMin(s.read)}</td></tr>
      <tr><td>Speaking time</td><td>${fmtMin(s.speak)}</td></tr>
      <tr><td>Flesch reading ease</td><td>${s.words ? `${Math.round(s.flesch)} · ${fleschLabel(s.flesch)}` : '—'}</td></tr>
    </tbody></table>
    <p style="margin-top:12px;font-size:12px">Counts skip code labels, front matter, footnotes, diagrams, and equations. Reading time assumes 238 words a minute.</p>`,
    actions: [{ label: 'Done', primary: true }],
  });
}
function updateCursorStatus() {
  const c = cm.getCursor();
  const sel = cm.getSelection();
  $('#sbPos').textContent = sel ? `${nf.format(countWords(sel).count)} of ${nf.format(stats.words || 0)} words selected` : `Ln ${c.line + 1}, Col ${c.ch + 1}`;
}

/* ================================================================
   Documents: save, switch, tabs, list
   ================================================================ */
const dirtyIds = new Set(firstRun ? docs.map((d) => d.id) : []);
const deletedIds = new Set();
let seenInStore = new Set((store.get(KEY + ':index', []) || []).map((m) => m.id));
let applyingRemote = false;
const markDirty = (id = currentId) => { dirtyIds.add(id); };
// A document linked to a file says where it's saved.
function linkedState() {
  const d = cur(); if (!isLinked(d)) return '';
  if (d.linkError) return `${ic('triangle-alert')}<span>Saved on this device, not yet to “${esc(d.linkName)}”</span>`;
  if (d.readOnly) return `${ic('check')}<span>Saved on this device (“${esc(d.linkName)}” is read-only)</span>`;
  return `${ic('check')}<span>Saved to “${esc(d.linkName)}”</span>`;
}
let setSaveState = function (kind) {
  const el = saveStateEl;
  el.classList.toggle('error', kind === 'error');
  el.innerHTML = kind === 'saving' ? `${ic('loader')}<span>Saving…</span>`
    : kind === 'error' ? `${ic('triangle-alert')}<span>Not saved. Browser storage is full or blocked, so export to keep your work.</span>`
    : linkedState() || `${ic('check')}<span>Saved ${MOBILE_APP ? 'on this device' : 'to this browser'}</span>`;
  refreshIcons();
};
// Pull in documents created, edited or deleted in other browser tabs. Returns true when anything changed.
function syncFromStorage() {
  const stored = store.get(KEY + ':index', null);
  if (!Array.isArray(stored)) return false;
  let changed = false;
  const ids = new Set(stored.map((m) => m.id));
  for (const m of stored) {
    if (deletedIds.has(m.id)) continue;
    const d = docs.find((x) => x.id === m.id);
    if (!d) { docs.push({ ...m, content: store.get(DOC_KEY(m.id), '') }); changed = true; continue; }
    if (m.updated > d.updated && !dirtyIds.has(d.id)) {
      Object.assign(d, m, { content: store.get(DOC_KEY(m.id), d.content) });
      const cd = cmDocs.get(d.id);
      if (cd && cd.getValue() !== d.content) {
        applyingRemote = true;
        const c = cd.getCursor(); cd.setValue(d.content); cd.setCursor(c);
        applyingRemote = false;
      }
      changed = true;
    }
  }
  for (const d of [...docs]) {
    if (seenInStore.has(d.id) && !ids.has(d.id) && !dirtyIds.has(d.id)) {
      docs.splice(docs.indexOf(d), 1); cmDocs.delete(d.id);
      S.openTabs = S.openTabs.filter((x) => x !== d.id); changed = true;
    }
  }
  seenInStore = ids;
  return changed;
}
function persist() {
  syncFromStorage();
  let ok = true;
  for (const id of [...dirtyIds]) {
    const d = docs.find((x) => x.id === id);
    if (!d) { dirtyIds.delete(id); continue; }
    if (store.set(DOC_KEY(id), d.content) && (d.diskContent == null || store.set(DISK_KEY(id), d.diskContent))) dirtyIds.delete(id); else ok = false;
    versions.save(d, 'auto');
  }
  for (const id of deletedIds) { try { localStorage.removeItem(DOC_KEY(id)); localStorage.removeItem(DISK_KEY(id)); } catch {} }
  deletedIds.clear();
  const index = docs.map(meta);
  if (store.set(KEY + ':index', index)) seenInStore = new Set(index.map((m) => m.id)); else ok = false;
  store.set(KEY + ':current', currentId);
  setSaveState(ok ? 'saved' : 'error');
  if (!ok && !persist.warned) { persist.warned = true; toast('Not saved: browser storage is full or blocked. Export to keep your work.'); }
  if (ok) persist.warned = false;
  return ok;
}
window.addEventListener('storage', (e) => {
  if (e.key !== KEY + ':index') return;
  if (!syncFromStorage()) return;
  if (!cur()) { currentId = (docs[0] || newDocSilently()).id; openDoc(currentId); return; }
  titleInput.value = cur().title; renderTabs(); renderDocsList();
  if (!dirtyIds.has(currentId)) render();
});
/* ---------------- version history ---------------- */
// Earlier versions of each document, kept in IndexedDB on this device: when a document is opened, every 10 minutes
// while it changes, and before anything replaces its text (restoring, reverting, or a newer copy from a file or sync folder).
const HISTORY_GAP = 10 * 60e3, HISTORY_KEEP = 100, HISTORY_DAYS = 90;
const versions = {
  db: null, last: new Map(), // per document: { at, content } of the newest saved version
  open() {
    if (this.db) return this.db;
    this.db = new Promise((res, rej) => {
      let r; try { r = indexedDB.open(KEY + ':history', 1); } catch (e) { rej(e); return; }
      r.onupgradeneeded = () => { const os = r.result.createObjectStore('versions', { keyPath: 'key', autoIncrement: true }); os.createIndex('doc', 'doc'); };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
    this.db.catch(() => {});
    return this.db;
  },
  async tx(mode, fn) {
    const db = await this.open();
    return new Promise((res, rej) => { const t = db.transaction('versions', mode); const out = fn(t.objectStore('versions')); t.oncomplete = () => res(out && 'result' in out ? out.result : out); t.onerror = () => rej(t.error); });
  },
  async list(doc) {
    const rows = await this.tx('readonly', (os) => os.index('doc').getAll(doc));
    return (rows || []).sort((a, b) => b.at - a.at);
  },
  async latest(doc) {
    if (this.last.has(doc)) return this.last.get(doc);
    const rows = await this.list(doc).catch(() => []);
    const v = rows[0] ? { at: rows[0].at, content: rows[0].content } : null;
    this.last.set(doc, v); return v;
  },
  // Save a version unless it matches the newest one. force skips the 10-minute spacing.
  async save(d, reason = 'auto', force = false, content = d.content) {
    if (!d || !content.trim()) return;
    try {
      const prev = await this.latest(d.id);
      if (prev && prev.content === content) return;
      if (!force && prev && Date.now() - prev.at < HISTORY_GAP) return;
      const v = { doc: d.id, at: Date.now(), content, title: d.title, reason };
      await this.tx('readwrite', (os) => os.add(v));
      this.last.set(d.id, { at: v.at, content });
      this.prune(d.id);
    } catch {}
  },
  async prune(doc) {
    const rows = await this.list(doc).catch(() => []);
    const old = Date.now() - HISTORY_DAYS * 864e5;
    const drop = rows.filter((r, i) => i >= HISTORY_KEEP || (i >= 10 && r.at < old));
    if (drop.length) await this.tx('readwrite', (os) => drop.forEach((r) => os.delete(r.key))).catch(() => {});
  },
  async forget(doc) {
    this.last.delete(doc);
    const rows = await this.list(doc).catch(() => []);
    if (rows.length) await this.tx('readwrite', (os) => rows.forEach((r) => os.delete(r.key))).catch(() => {});
  },
};
const REASONS = { open: 'Opened', auto: 'While editing', restore: 'Before restoring', revert: 'Before reverting', remote: 'Before a newer copy replaced it', closed: 'Before closing' };
async function showHistory() {
  const d = cur(); if (!d) return;
  await versions.save(d, 'auto', true);
  let rows = [];
  try { rows = await versions.list(d.id); } catch { toast('Version history is not available here.'); return; }
  const words = (t) => nf.format(docWords(t));
  const when = (t) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  let sel = rows.findIndex((r) => r.content !== d.content); if (sel < 0) sel = 0;
  openDialog({
    title: `Version history: ${d.title}`,
    body: rows.length ? `<div class="history"><div class="history-list" role="listbox" aria-label="Versions">${rows.map((r, i) => `<button type="button" class="hv" role="option" data-v="${i}" aria-selected="${i === sel}"><b>${esc(when(r.at))}</b><small>${esc(REASONS[r.reason] || '')} · ${words(r.content)} words${r.content === d.content ? ' · Same as now' : ''}</small></button>`).join('')}</div><pre class="history-text" id="historyText" tabindex="0" aria-label="Text of the selected version"></pre></div>`
      : `<p>No earlier versions yet. Cowdrey.MD keeps a version when you open a document and every 10 minutes while you edit it, on this device, for ${HISTORY_DAYS} days.</p>`,
    actions: rows.length ? [{ label: 'Copy text', run: () => { copyText(rows[sel].content, 'Version copied'); return false; } }, { label: 'Close' }, { label: 'Restore this version', primary: true, run: () => { restoreVersion(d, rows[sel]); } }] : [{ label: 'Close', primary: true }],
    onOpen: (dlg) => {
      if (!rows.length) return;
      dlg.classList.add('wide');
      const show = (i) => { sel = i; $$('.hv', dlg).forEach((b) => b.setAttribute('aria-selected', String(+b.dataset.v === i))); $('#historyText', dlg).textContent = rows[i].content; const r = dlg.querySelector('[data-a="2"]'); if (r) r.disabled = rows[i].content === d.content; };
      $('.history-list', dlg).addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (b) show(+b.dataset.v); });
      $('.history-list', dlg).addEventListener('keydown', (e) => { if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return; e.preventDefault(); const i = clamp(sel + (e.key === 'ArrowDown' ? 1 : -1), 0, rows.length - 1); show(i); $(`[data-v="${i}"]`, dlg).focus(); });
      show(sel); $(`[data-v="${sel}"]`, dlg).focus();
    },
  });
}
async function restoreVersion(d, v) {
  await versions.save(d, 'restore', true);
  if (d.id !== currentId) openDoc(d.id);
  cm.replaceRange(v.content, { line: 0, ch: 0 }, { line: cm.lastLine(), ch: cm.getLine(cm.lastLine()).length }); // undoable
  toast(`Restored the version from ${new Date(v.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`);
}
const scheduleSave = debounce(persist, 600);
function flushSave() { if (dirtyIds.size) persist(); store.set(KEY + ':settings', S); }
window.addEventListener('pagehide', flushSave);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { flushSave(); return; }
  if (isLinked(cur())) refreshLinked(cur());
  refreshPath(cur());
  if (S.lib) syncLibrary();
});
if (TAURI) window.addEventListener('focus', () => refreshPath(cur()));

function autoTitle() {
  const d = cur(); if (!d || !d.autoTitle) return;
  let t = (fm && fm.title && fm.title.replace(/^["']|["']$/g, '')) || (headings[0] && headings[0].text) || '';
  if (!t) { const line = cm.getValue().split('\n').find((l) => l.trim()); t = line ? line.replace(/^[#>*\-+\s\d.[\]]+/, '').trim() : ''; }
  t = (t || 'Untitled document').slice(0, 80);
  if (t !== d.title) { d.title = t; markDirty(d.id); scheduleSave(); if (document.activeElement !== titleInput) titleInput.value = t; renderTabs(); renderDocsList(); }
}
// The title box renames the document. A document saved as a file is renamed on disk once the name is entered
// (Enter or leaving the box), not on every keystroke; Escape puts the old name back, as in Finder and Word.
let titleBefore = null;
const fileTitled = (d) => !!(TAURI && d && d.path);
titleInput.addEventListener('focus', () => { const d = cur(); titleBefore = d ? { title: d.title, autoTitle: d.autoTitle } : null; });
titleInput.addEventListener('input', () => {
  const d = cur(); if (fileTitled(d)) return;
  d.title = titleInput.value.trim() || 'Untitled document'; d.autoTitle = false; d.updated = Date.now();
  markDirty(d.id); scheduleSave(); renderTabs(); renderDocsList();
  if (S.lib && d.lib) scheduleRenameMove();
});
titleInput.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && titleBefore) {
    const d = cur();
    if (d && !fileTitled(d) && d.title !== titleBefore.title) { d.title = titleBefore.title; d.autoTitle = titleBefore.autoTitle; markDirty(d.id); scheduleSave(); renderTabs(); renderDocsList(); }
    titleInput.value = d ? d.title : '';
  }
  if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); cm.focus(); }
});
titleInput.addEventListener('blur', () => {
  const d = cur(); titleBefore = null;
  if (!fileTitled(d)) return;
  const v = titleInput.value.trim();
  if (v && v !== d.title) renameTo(d, v); else titleInput.value = d.title;
});

function openDoc(id) {
  const d = docs.find((x) => x.id === id); if (!d) return;
  if (isEmpty()) setEmpty(false);
  flushSave();
  currentId = id;
  if (!S.openTabs.includes(id)) S.openTabs.push(id);
  saveSettings(); store.set(KEY + ':current', id);
  let cd = cmDocs.get(id);
  if (!cd) { cd = CodeMirror.Doc(d.content, MODE); cmDocs.set(id, cd); }
  cm.swapDoc(cd);
  titleInput.value = d.title;
  versions.save(d, 'open');
  if (isLinked(d)) refreshLinked(d);
  refreshPath(d);
  closeFind();
  render(); renderTabs(); renderDocsList();
  canvas.scrollTop = 0;
  if (!dirtyIds.size) setSaveState('saved');
}
function newDoc(content = '', title) {
  const d = makeDoc(content, title || 'Untitled document', !title);
  docs.unshift(d); markDirty(d.id); persist(); openDoc(d.id); cm.focus();
  return d;
}
// A file opened from disk whose edits haven't been saved back to it (the Mac app only; the web saves to the browser).
const isUnsaved = (d) => !!(TAURI && d && d.path && d.diskContent != null && d.content !== d.diskContent);
// In the Mac app, a document that was never saved to a file is offered a Save when its tab closes.
const neverSaved = (d) => !!(TAURI && d && !d.path && d.content.trim() && d.content !== WELCOME);
const closedTabs = []; // most recent last, for Reopen closed tab
// Ask before closing a file with unsaved changes. Resolves true when it's fine to close.
function confirmClose(id) {
  const d = docs.find((x) => x.id === id);
  if (!isUnsaved(d) && !neverSaved(d)) return Promise.resolve(true);
  const file = isUnsaved(d);
  return new Promise((resolve) => {
    let answered = false, saving = false;
    const done = (v) => { if (!answered) { answered = true; resolve(v); } };
    openDialog({
      title: file ? `Save changes to “${baseName(d.path)}”?` : `Save “${d.title}” as a file?`,
      body: file ? '<p>Your changes will be lost if you don’t save them.</p>'
        : '<p>It stays in the Documents list in the sidebar either way, so you can reopen it later.</p>',
      actions: [
        { label: 'Cancel', run: () => done(false) },
        { label: 'Don’t save', run: () => { if (file) revertToDisk(d); done(true); } },
        { label: file ? 'Save' : 'Save…', primary: true, run: () => { saving = true; saveDoc(d).then((ok) => done(ok), () => done(false)); } },
      ],
    });
    // The close event of an earlier dialog can arrive after this one opened (Close all); only react once this one closes.
    const onClose = () => { if (dialog.open) return; dialog.removeEventListener('close', onClose); setTimeout(() => { if (!saving) done(false); }, 0); };
    dialog.addEventListener('close', onClose);
  });
}
function revertToDisk(d) {
  versions.save(d, 'revert', true);
  d.content = d.diskContent; d.updated = Date.now();
  cmDocs.get(d.id)?.setValue(d.diskContent);
  markDirty(d.id); scheduleSave();
}
async function closeTab(id, { force = false } = {}) {
  if (!force && !(await confirmClose(id))) return false;
  const i = S.openTabs.indexOf(id); if (i < 0) return true;
  closedTabs.push(id); if (closedTabs.length > 20) closedTabs.shift();
  S.openTabs.splice(i, 1);
  if (!S.openTabs.length) { flushSave(); setEmpty(true); return true; }
  if (id === currentId) openDoc(S.openTabs[Math.min(i, S.openTabs.length - 1)]);
  saveSettings(); renderTabs();
  return true;
}
async function closeTabs(ids) {
  for (const id of ids) if (!(await closeTab(id))) return false;
  return true;
}
// No open documents: hide the editor and preview and offer New, Open and recent documents.
const isEmpty = () => app.dataset.empty === 'on';
function setEmpty(on) {
  app.dataset.empty = on ? 'on' : 'off';
  $('#noDocs').hidden = !on;
  S.allClosed = on; saveSettings();
  if (on) {
    closeFind();
    cm.swapDoc(CodeMirror.Doc('', MODE)); // keeps anything typed by accident away from real documents
    cm.setOption('readOnly', 'nocursor');
    titleInput.value = ''; titleInput.disabled = true;
    renderTabs(); renderDocsList(); renderNoDocs(); updateOutline();
    document.title = 'Cowdrey.MD';
    updateWindowDoc();
    setTimeout(() => $('#noDocs .btn.primary')?.focus(), 0);
  } else {
    cm.setOption('readOnly', false); titleInput.disabled = false;
  }
}
function renderNoDocs() {
  const recent = [...docs].sort((a, b) => b.updated - a.updated).slice(0, 6);
  $('#noDocsRecent').innerHTML = recent.length ? `<div class="side-heading">Recent documents</div>` + recent.map((d) =>
    `<button type="button" class="doc-open" data-open="${d.id}">${ic('file-text')}<span><span class="t">${esc(d.title)}</span><span class="m">${rel(d.updated)}${d.path ? ' · ' + esc(baseName(d.path)) : ''}</span></span></button>`).join('') : '';
  refreshIcons();
}
$('#noDocs').addEventListener('click', (e) => {
  const o = e.target.closest('[data-open]'); if (o) { openDoc(o.dataset.open); return; }
  const c = e.target.closest('[data-cmd]'); if (c) runCmd(c.dataset.cmd, c);
});
function reopenClosedTab() {
  while (closedTabs.length) {
    const id = closedTabs.pop();
    if (docs.some((d) => d.id === id)) { openDoc(id); return; }
  }
  toast('No recently closed tabs');
}
function cycleTab(step) {
  const n = S.openTabs.length; if (n < 2) return;
  const i = S.openTabs.indexOf(currentId);
  openDoc(S.openTabs[(i + step + n) % n]);
}
function selectTab(n) { // 1-based; 9 means the last tab, as in most apps
  const id = n === 9 ? S.openTabs[S.openTabs.length - 1] : S.openTabs[n - 1];
  if (id && id !== currentId) openDoc(id);
}
// Duplicate: an untitled copy, in a new tab beside the original, that is saved only when you choose where
// (macOS File › Duplicate). Save starts in the original's folder.
function duplicateDoc(id) {
  const d = docs.find((x) => x.id === id); if (!d) return;
  const content = id === currentId && !isEmpty() ? cm.getValue() : d.content;
  const n = makeDoc(content, (d.path ? stripExt(baseName(d.path)) : d.title) + ' copy', false);
  if (d.path) n.saveDir = dirName(d.path); else if (d.saveDir) n.saveDir = d.saveDir;
  if (d.folder) n.folder = d.folder;
  n.eol = d.eol; n.bom = d.bom;
  docs.unshift(n); markDirty(n.id);
  const i = S.openTabs.indexOf(id);
  S.openTabs.splice(i < 0 ? S.openTabs.length : i + 1, 0, n.id);
  persist(); openDoc(n.id); cm.focus();
  return n;
}
function newDocSilently() { const d = makeDoc(); docs.unshift(d); markDirty(d.id); persist(); return d; }
function deleteDoc(id) {
  const d = docs.find((x) => x.id === id);
  if (d && S.lib && d.lib) libApi.remove(d.lib).catch((e) => toast(`Could not delete the file in ${S.lib.name}: ${e}`));
  removeDoc(id);
}
// Takes a document out of the app (quiet: it was deleted on another device).
function removeDoc(id, { quiet = false } = {}) {
  const i = docs.findIndex((d) => d.id === id); if (i < 0) return;
  const [d] = docs.splice(i, 1);
  cmDocs.delete(id); dirtyIds.delete(id); deletedIds.add(id);
  versions.forget(id);
  S.openTabs = S.openTabs.filter((x) => x !== id);
  if (!docs.length) { const n = makeDoc(); docs.push(n); markDirty(n.id); }
  if (id === currentId) { currentId = (S.openTabs[0] && docs.find((x) => x.id === S.openTabs[0])) ? S.openTabs[0] : docs[0].id; persist(); openDoc(currentId); }
  else { persist(); renderTabs(); renderDocsList(); }
  if (!quiet) toast(`Deleted “${d.title}”`);
}
// Desktop apps: the window is titled with the file's name and marked when it has unsaved changes (the dot in the
// Mac close button, with the file's icon in the title bar), as in Word and Acrobat.
let lastWinDoc = '';
function updateWindowDoc() {
  if (!TAURI) return;
  const d = isEmpty() ? null : cur();
  const a = { title: d ? (d.path ? baseName(d.path) : d.title) : 'Cowdrey.MD', path: (d && d.path) || null, edited: !!(d && isUnsaved(d)) };
  const j = JSON.stringify(a); if (j === lastWinDoc) return;
  lastWinDoc = j;
  TAURI.core.invoke('set_document', a).catch(() => {});
  if (typeof updateNativeMenu === 'function') updateNativeMenu(); // Revert to saved, Move to… and Show in Finder follow the document
}
function renderTabs() {
  if (typeof syncDisabled === 'function' && C.undo) syncDisabled(); // a different document has its own undo history
  updateWindowDoc();
  if (mobileReady) mobileTitle();
  const el = $('#docTabs');
  el.setAttribute('role', 'tablist'); el.setAttribute('aria-label', 'Open documents');
  const open = S.openTabs.map((id) => docs.find((x) => x.id === id)).filter(Boolean);
  const titleCount = {};
  for (const d of open) titleCount[d.title] = (titleCount[d.title] || 0) + 1;
  el.innerHTML = open.map((d) => {
    const id = d.id, curTab = id === currentId, unsaved = isUnsaved(d);
    // Two tabs with the same name show their folder, as most editors do.
    const folder = d.path && titleCount[d.title] > 1 ? baseName(dirName(d.path)) : '';
    const tip = (d.path || d.title) + (unsaved ? ' (unsaved changes)' : '');
    return `<div class="doc-tab${curTab ? ' current' : ''}${unsaved ? ' unsaved' : ''}" data-id="${id}" role="tab" aria-selected="${curTab}" draggable="true"><button type="button" class="open" title="${esc(tip)}"${curTab ? ' aria-current="page"' : ''}>${ic('file-text')}<span>${esc(d.title)}</span>${folder ? `<span class="tab-dir">${esc(folder)}</span>` : ''}</button><button type="button" class="x" data-close="${id}" aria-label="Close ${esc(d.title)}${unsaved ? ', unsaved changes' : ''}">${unsaved ? '<i class="dot" aria-hidden="true"></i>' : ''}${ic('x')}</button></div>`;
  }).join('') + `<button type="button" class="new-tab" data-cmd="newDoc" title="New document" aria-label="New document">${ic('plus')}</button>`;
  refreshIcons();
  const curEl = el.querySelector('.doc-tab.current');
  if (curEl) { const l = curEl.offsetLeft, r = l + curEl.offsetWidth; if (l < el.scrollLeft) el.scrollLeft = l - 8; else if (r > el.scrollLeft + el.clientWidth) el.scrollLeft = r - el.clientWidth + 8; }
}
$('#docTabs').addEventListener('click', (e) => {
  const x = e.target.closest('[data-close]'); if (x) { e.stopPropagation(); closeTab(x.dataset.close); return; }
  const t = e.target.closest('.doc-tab'); if (t && t.dataset.id !== currentId) openDoc(t.dataset.id);
});
$('#docTabs').addEventListener('auxclick', (e) => { const t = e.target.closest('.doc-tab'); if (t && e.button === 1) closeTab(t.dataset.id); });
// Right-click (or Shift+F10 / the context-menu key) on a tab: the usual tab actions.
function tabMenu(tab) {
  const id = tab.dataset.id, d = docs.find((x) => x.id === id); if (!d) return;
  const i = S.openTabs.indexOf(id);
  const item = (a, icon, label, off) => `<button type="button" class="mi" data-ta="${a}"${off ? ' disabled' : ''}>${ic(icon)}<span>${label}</span><span class="k"></span></button>`;
  const html = item('close', 'x', 'Close tab') + item('others', 'copy-x', 'Close other tabs', S.openTabs.length < 2)
    + item('right', 'arrow-right-to-line', 'Close tabs to the right', i === S.openTabs.length - 1) + item('all', 'circle-x', 'Close all tabs')
    + '<div class="msep"></div>' + item('rename', 'pencil-line', 'Rename') + item('dup', 'files', 'Duplicate')
    + (TAURI && d.path ? '<div class="msep"></div>' + item('reveal', 'folder-search', C.revealFile.label) + item('path', 'clipboard-copy', 'Copy file path') : '');
  openPopover(tab.querySelector('.open'), html, (e) => {
    const b = e.target.closest('[data-ta]'); if (!b || b.disabled) return;
    closePopover();
    const a = b.dataset.ta;
    if (a === 'close') closeTab(id);
    if (a === 'others') closeTabs(S.openTabs.filter((x) => x !== id));
    if (a === 'right') closeTabs(S.openTabs.slice(i + 1));
    if (a === 'all') closeTabs([...S.openTabs]);
    if (a === 'rename') { openDoc(id); runCmd('renameDoc'); }
    if (a === 'dup') duplicateDoc(id);
    if (a === 'reveal') TAURI.opener.revealItemInDir(d.path).catch((err) => toast(`Could not show the file: ${err}`));
    if (a === 'path') navigator.clipboard.writeText(d.path).then(() => toast('File path copied'), () => toast(d.path));
  }, { label: `${d.title} tab` });
}
$('#docTabs').addEventListener('contextmenu', (e) => { const t = e.target.closest('.doc-tab'); if (!t) return; e.preventDefault(); tabMenu(t); });
$('#docTabs').addEventListener('keydown', (e) => {
  const t = e.target.closest('.doc-tab'); if (!t) return;
  if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); tabMenu(t); return; }
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    const tabs = $$('.doc-tab .open', $('#docTabs')); const k = tabs.indexOf(t.querySelector('.open'));
    const next = tabs[clamp(k + (e.key === 'ArrowRight' ? 1 : -1), 0, tabs.length - 1)];
    if (next) { e.preventDefault(); next.focus(); }
  }
});
// A vertical mouse wheel scrolls a crowded tab bar sideways.
$('#docTabs').addEventListener('wheel', (e) => {
  const el = $('#docTabs');
  if (el.scrollWidth <= el.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
  el.scrollLeft += e.deltaY; e.preventDefault();
}, { passive: false });
// Drag a tab to reorder.
let dragTab = null;
$('#docTabs').addEventListener('dragstart', (e) => {
  const t = e.target.closest && e.target.closest('.doc-tab'); if (!t) return;
  dragTab = t; t.classList.add('dragging');
  e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('application/x-cowdrey-tab', t.dataset.id);
});
$('#docTabs').addEventListener('dragover', (e) => {
  if (!dragTab) return;
  e.preventDefault(); e.dataTransfer.dropEffect = 'move';
  const t = e.target.closest('.doc-tab'); if (!t || t === dragTab) return;
  const r = t.getBoundingClientRect();
  t.parentNode.insertBefore(dragTab, e.clientX > r.left + r.width / 2 ? t.nextSibling : t); // move the tab itself while dragging
});
$('#docTabs').addEventListener('drop', (e) => { if (dragTab) { e.preventDefault(); e.stopPropagation(); } });
// The drag ends here whether it was dropped on the bar, elsewhere, or cancelled with Esc.
document.addEventListener('dragend', () => {
  if (!dragTab) return;
  dragTab = null;
  S.openTabs = $$('.doc-tab', $('#docTabs')).map((x) => x.dataset.id);
  saveSettings(); renderTabs();
});

const rel = (t) => {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'Just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};
let confirmDelete = null;
/* ---------------- library: search every document, folders, pins and sorting ---------------- */
const createdAt = (d) => d.created || parseInt(d.id.slice(1, -4), 36) || d.updated;
const folderOf = (d) => d.folder || '';
let docQuery = '';
function allFolders() {
  return [...new Set([...(S.folders || []), ...docs.map(folderOf).filter(Boolean)])].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}
// Every document whose title or text contains the words, best matches first, with a snippet around the first hit.
function searchDocs(q) {
  const ql = q.toLowerCase(), out = [];
  for (const d of docs) {
    const inTitle = d.title.toLowerCase().includes(ql);
    const lc = d.content.toLowerCase();
    let first = lc.indexOf(ql), n = 0;
    for (let i = first; i >= 0 && n < 999; i = lc.indexOf(ql, i + ql.length)) n++;
    if (!inTitle && !n) continue;
    let snip = '';
    if (first >= 0) {
      const a = Math.max(0, first - 48), b = Math.min(d.content.length, first + q.length + 72);
      const flat = (t) => esc(t.replace(/\s+/g, ' '));
      snip = (a ? '…' : '') + flat(d.content.slice(a, first)) + '<mark>' + flat(d.content.slice(first, first + q.length)) + '</mark>' + flat(d.content.slice(first + q.length, b)) + (b < d.content.length ? '…' : '');
    }
    out.push({ d, n, inTitle, snip });
  }
  return out.sort((x, y) => (y.inTitle - x.inTitle) || (y.n - x.n) || (y.d.updated - x.d.updated));
}
const SORTS = { updated: ['Last edited', (a, b) => b.updated - a.updated], title: ['Title', (a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' })], created: ['Date created', (a, b) => createdAt(b) - createdAt(a)] };
function docRow(d, extra = '') {
  const where = [d.folder && !S.docFolder ? d.folder : '', d.path ? baseName(d.path) : d.linkName || ''].filter(Boolean).map(esc).join(' · ');
  return `<div class="doc-item${d.id === currentId ? ' current' : ''}" data-id="${d.id}" role="listitem">
      <button type="button" class="doc-open"${d.id === currentId ? ' aria-current="page"' : ''}>${ic(d.pinned ? 'pin' : 'file-text')}<span style="min-width:0"><span class="t">${esc(d.title)}</span>${extra || `<span class="m">${rel(d.updated)} · ${nf.format(docWords(d.content))} words${where ? ' · ' + where : ''}</span>`}</span></button>
      <button class="more" type="button" data-more="${d.id}" title="More" aria-label="More for ${esc(d.title)}" aria-haspopup="menu">${ic('ellipsis')}</button>
      <button class="del" type="button" data-del="${d.id}" title="Delete document" aria-label="Delete ${esc(d.title)}">${ic('trash-2')}</button>
    </div>${confirmDelete === d.id ? `<div class="confirm-row">Delete for good?<button class="mini-btn danger" type="button" data-yes="${d.id}">Delete</button><button class="mini-btn" type="button" data-no>Keep</button></div>` : ''}`;
}
function renderDocsList() {
  const el = $('#docsPanel');
  if (!$('#docsList', el)) {
    el.innerHTML = `<div class="lib-tools">
      <label class="lib-search">${ic('search')}<input id="docSearch" type="search" placeholder="Search all documents" aria-label="Search all documents" autocomplete="off" spellcheck="false"></label>
      <div class="lib-row"><label class="sr-only" for="docSort">Sort documents by</label><select id="docSort" class="sel"></select><button type="button" class="mini-btn" id="newFolderBtn">${ic('folder-plus')}<span>New folder</span></button></div>
      <div class="lib-folders" id="docFolders" role="group" aria-label="Folders"></div>
    </div><div id="docsList"></div>`;
    $('#docSort', el).innerHTML = Object.entries(SORTS).map(([k, [l]]) => `<option value="${k}">${l}</option>`).join('');
    $('#docSearch', el).addEventListener('input', (e) => { docQuery = e.target.value; renderDocsList(); });
    $('#docSearch', el).addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && docQuery) { e.preventDefault(); e.stopPropagation(); e.target.value = docQuery = ''; renderDocsList(); }
      if (e.key === 'Enter') { const first = $('#docsList [data-hit]'); if (first) { e.preventDefault(); first.click(); } }
    });
    $('#docSort', el).addEventListener('change', (e) => { S.docSort = e.target.value; saveSettings(); renderDocsList(); });
    $('#newFolderBtn', el).addEventListener('click', () => askFolderName('New folder', '', (name) => { S.folders = [...new Set([...(S.folders || []), name])]; S.docFolder = name; saveSettings(); renderDocsList(); }));
    $('#docFolders', el).addEventListener('click', (e) => {
      const f = e.target.closest('[data-folder]'); if (!f) return;
      if (f.dataset.folder === S.docFolder && f.dataset.folder) { folderMenu(f, f.dataset.folder); return; }
      S.docFolder = f.dataset.folder; saveSettings(); renderDocsList();
    });
  }
  if (S.docFolder && !allFolders().includes(S.docFolder)) S.docFolder = '';
  const sort = SORTS[S.docSort] ? S.docSort : 'updated';
  $('#docSort', el).value = sort;
  if ($('#docSearch', el).value !== docQuery) $('#docSearch', el).value = docQuery;
  const folders = allFolders();
  $('#docFolders', el).hidden = !folders.length || !!docQuery.trim();
  $('#docFolders', el).innerHTML = [['', 'All'], ...folders.map((f) => [f, f])].map(([k, l]) => {
    const on = (S.docFolder || '') === k;
    return `<button type="button" class="chip${on ? ' on' : ''}" data-folder="${esc(k)}" aria-pressed="${on}"${on && k ? ` title="Folder options" aria-haspopup="menu"` : ''}>${ic(k ? 'folder' : 'files')}<span>${esc(l)}</span>${on && k ? ic('chevron-down') : ''}</button>`;
  }).join('');
  const list = $('#docsList', el);
  const q = docQuery.trim();
  if (q) {
    const hits = searchDocs(q);
    list.innerHTML = `<div class="side-heading" id="docsHeading">${hits.length ? `${hits.length} ${hits.length === 1 ? 'document' : 'documents'}` : 'No matches'}</div><div role="list" aria-labelledby="docsHeading">`
      + hits.map((h) => docRow(h.d, `<span class="m">${h.n ? `${h.n} ${h.n === 1 ? 'match' : 'matches'}` : 'Title matches'}${h.d.folder ? ' · ' + esc(h.d.folder) : ''}</span>${h.snip ? `<span class="snip">${h.snip}</span>` : ''}`).replace('class="doc-open"', `class="doc-open" data-hit="${h.d.id}"`)).join('')
      + `</div>${hits.length ? '' : `<p class="empty-note">Nothing in your documents matches “${esc(q)}”.</p>`}`;
  } else {
    const shown = docs.filter((d) => !S.docFolder || folderOf(d) === S.docFolder).sort(SORTS[sort][1]);
    const pinned = shown.filter((d) => d.pinned), rest = shown.filter((d) => !d.pinned);
    const group = (title, id, arr) => arr.length ? `<div class="side-heading" id="${id}">${esc(title)}</div><div role="list" aria-labelledby="${id}">${arr.map((d) => docRow(d)).join('')}</div>` : '';
    list.innerHTML = group('Pinned', 'docsPinned', pinned) + group(S.docFolder || (pinned.length ? 'Documents' : 'Recent documents'), 'docsHeading', rest)
      + (shown.length ? '' : `<p class="empty-note">This folder is empty. Use ⋯ next to a document to move it here.</p>`)
      + `<p class="empty-note">${docsWhereNote()}</p>`;
  }
  refreshIcons();
}
const docsWhereNote = () => S.lib
  ? `Documents are saved ${ON_DEVICE} and synced with the folder “${esc(S.lib.name)}”.${S.lib.error ? ` Not synced: ${esc(S.lib.error)}.` : ''} <button type="button" class="link-btn" data-cmd="syncFolder">Sync folder…</button>`
  : `Documents are saved ${ON_DEVICE}.${LIB_KIND ? ' <button type="button" class="link-btn" data-cmd="syncFolder">Sync with a folder…</button>' : ' Export anything you want to keep elsewhere.'}`;
function askFolderName(title, value, done) {
  openDialog({
    title,
    body: `<div class="field"><label for="folderName">Folder name</label><input id="folderName" type="text" maxlength="60" value="${esc(value)}" autocomplete="off"></div>`,
    actions: [{ label: 'Cancel' }, { label: value ? 'Rename' : 'Create', primary: true, run: (dlg) => {
      const v = $('#folderName', dlg).value.trim().replace(/[\\/:*?"<>|]+/g, '-');
      if (!v) { $('#folderName', dlg).focus(); return false; }
      setTimeout(() => done(v), 0);
    } }],
    onOpen: (dlg) => { const i = $('#folderName', dlg); i.focus(); i.select(); i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); dlg.querySelector('[data-a="1"]').click(); } }); },
  });
}
function moveToFolder(id, folder) {
  const d = docs.find((x) => x.id === id); if (!d || folderOf(d) === folder) return;
  d.folder = folder || undefined; markDirty(d.id); persist(); renderDocsList();
  if (typeof libraryMoved === 'function') libraryMoved(d);
  toast(folder ? `Moved “${d.title}” to ${folder}` : `Moved “${d.title}” out of its folder`);
}
function folderMenu(anchor, name) {
  const item = (a, icon, label) => `<button type="button" class="mi" data-fa="${a}">${ic(icon)}<span>${label}</span><span class="k"></span></button>`;
  openPopover(anchor, item('rename', 'pencil-line', 'Rename folder…') + item('remove', 'folder-x', 'Remove folder (keeps its documents)'), (e) => {
    const b = e.target.closest('[data-fa]'); if (!b) return; closePopover();
    if (b.dataset.fa === 'rename') askFolderName('Rename folder', name, (v) => {
      S.folders = (S.folders || []).map((f) => f === name ? v : f);
      for (const d of docs) if (d.folder === name) { d.folder = v; markDirty(d.id); if (typeof libraryMoved === 'function') libraryMoved(d); }
      S.docFolder = v; saveSettings(); persist(); renderDocsList();
    });
    if (b.dataset.fa === 'remove') {
      S.folders = (S.folders || []).filter((f) => f !== name);
      for (const d of docs) if (d.folder === name) { d.folder = undefined; markDirty(d.id); if (typeof libraryMoved === 'function') libraryMoved(d); }
      S.docFolder = ''; saveSettings(); persist(); renderDocsList(); toast(`Removed the folder ${name}; its documents are under All`);
    }
  }, { label: `${name} folder` });
}
function docMenu(anchor, id) {
  const d = docs.find((x) => x.id === id); if (!d) return;
  const item = (a, icon, label) => `<button type="button" class="mi" data-da="${a}">${ic(icon)}<span>${label}</span><span class="k"></span></button>`;
  const html = item('pin', d.pinned ? 'pin-off' : 'pin', d.pinned ? 'Unpin' : 'Pin to the top') + item('move', 'folder-input', 'Move to folder…')
    + item('history', 'history', 'Version history…') + item('dup', 'files', 'Duplicate') + '<div class="msep"></div>' + item('delete', 'trash-2', 'Delete…');
  openPopover(anchor, html, (e) => {
    const b = e.target.closest('[data-da]'); if (!b) return; closePopover();
    const a = b.dataset.da;
    if (a === 'pin') { d.pinned = !d.pinned || undefined; markDirty(d.id); persist(); renderDocsList(); }
    if (a === 'move') chooseFolder(d);
    if (a === 'history') { openDoc(d.id); runCmd('history'); }
    if (a === 'dup') duplicateDoc(d.id);
    if (a === 'delete') { confirmDelete = d.id; renderDocsList(); $(`[data-yes="${d.id}"]`)?.focus(); }
  }, { label: `${d.title} options` });
}
function chooseFolder(d) {
  const folders = allFolders();
  openDialog({
    title: `Move “${d.title}”`,
    body: `<div class="recent-list">${[['', 'No folder', 'files'], ...folders.map((f) => [f, f, 'folder'])].map(([k, l, icon]) => `<button type="button" class="recent${folderOf(d) === k ? ' on' : ''}" data-mv="${esc(k)}"${folderOf(d) === k ? ' aria-current="true"' : ''}>${ic(icon)}<span><b>${esc(l)}</b></span></button>`).join('')}</div>`,
    actions: [{ label: 'New folder…', run: () => { setTimeout(() => askFolderName('New folder', '', (name) => { S.folders = [...new Set([...(S.folders || []), name])]; saveSettings(); moveToFolder(d.id, name); }), 0); } }, { label: 'Cancel', primary: true }],
    onOpen: (dlg) => {
      $('.recent-list', dlg).addEventListener('click', (e) => { const b = e.target.closest('[data-mv]'); if (!b) return; closeDialog(); moveToFolder(d.id, b.dataset.mv); });
      ($('.recent.on', dlg) || $('.recent', dlg))?.focus();
    },
  });
}
$('#docsPanel').addEventListener('click', (e) => {
  const c = e.target.closest('[data-cmd]'); if (c) { runCmd(c.dataset.cmd, c); return; }
  const more = e.target.closest('[data-more]'); if (more) { e.stopPropagation(); docMenu(more, more.dataset.more); return; }
  const del = e.target.closest('[data-del]'); if (del) { e.stopPropagation(); confirmDelete = del.dataset.del; renderDocsList(); return; }
  const yes = e.target.closest('[data-yes]'); if (yes) { confirmDelete = null; deleteDoc(yes.dataset.yes); return; }
  if (e.target.closest('[data-no]')) { confirmDelete = null; renderDocsList(); return; }
  const it = e.target.closest('.doc-item'); if (!it) return;
  const q = docQuery.trim(), hit = !!e.target.closest('[data-hit]') || (q && it.querySelector('[data-hit]'));
  openDoc(it.dataset.id);
  if (window.innerWidth <= 1180) toggleOutline(false);
  // From search results, show the matches in the document.
  if (hit && q && cur().content.toLowerCase().includes(q.toLowerCase())) { if (mobile && mmode !== 'edit') setMobileMode('edit', { focus: false }); $('#findInput').value = q; cm.setSelection(cm.getCursor()); openFind(false); }
});

function setSideTab(t) {
  S.sideTab = t; saveSettings();
  $$('.side-tabs button').forEach((b) => { const on = b.dataset.side === t; b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1; b.setAttribute('aria-controls', b.dataset.side === 'outline' ? 'outlinePanel' : 'docsPanel'); });
  $('#outlinePanel').hidden = t !== 'outline'; $('#docsPanel').hidden = t !== 'docs';
  if (t === 'docs') renderDocsList();
}
$$('.side-tabs button').forEach((b) => b.onclick = () => setSideTab(b.dataset.side));
$('.side-tabs').addEventListener('keydown', (e) => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
  e.preventDefault();
  const t = e.key === 'Home' ? 'outline' : e.key === 'End' ? 'docs' : (S.sideTab === 'outline' ? 'docs' : 'outline');
  setSideTab(t); $(`.side-tabs [data-side="${t}"]`).focus();
});

/* files */
function readTextFile(file) { return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsText(file); }); }
async function openFiles(files) {
  let last, opened = 0;
  for (const f of files) {
    if (!/\.(md|markdown|mdown|mkdn?|txt)$/i.test(f.name) && !/^text\//.test(f.type)) { toast(`${f.name} is not a Markdown or text file`); continue; }
    const text = await readTextFile(f);
    last = makeDoc(text, f.name.replace(/\.(md|markdown|mdown|mkdn?|txt)$/i, ''), false);
    docs.unshift(last); markDirty(last.id); opened++;
    if (!S.openTabs.includes(last.id)) S.openTabs.push(last.id); // each file gets its own tab
  }
  if (last) { persist(); openDoc(last.id); toast(opened > 1 ? `Opened ${opened} files` : `Opened ${last.title}`); }
}
// Android: the system file picker hands back content:// addresses, read through the file system plugin.
async function openAndroid() {
  let picked;
  try { picked = await NATIVE.dialog.open({ multiple: true, filters: [{ name: 'Markdown', extensions: ['md', 'markdown', 'mdown', 'mkd', 'mkdn', 'txt'] }] }); }
  catch (e) { toast(`Could not open: ${e}`); return; }
  if (!picked) return;
  const files = [];
  for (const uri of [].concat(picked)) { const f = await readContentUri(typeof uri === 'string' ? uri : uri.path); if (f) files.push(f); }
  if (files.length) openFiles(files);
}
// A content:// address (Android's picker, or "Open with" from another app), read as a Markdown file.
async function readContentUri(u) {
  // The address usually ends in the file name (…/document/primary:Notes/Trip.md, Drive's …;doc=Trip.md);
  // when it is only an id (Downloads: …/msf:1234), the first heading names the document instead.
  let name = decodeURIComponent(u).split(/[\/:;=]/).pop() || '';
  let text;
  try { text = await NATIVE.fs.readTextFile(u); }
  catch (e) { toast(`Could not read ${name || 'that file'}: ${e}`); return null; }
  if (!/[a-z]/i.test(name.replace(/\.(md|markdown|mdown|mkdn?|txt)$/i, ''))) name = ((/^#{1,6}\s+(.+)$/m.exec(text) || [, 'Document'])[1].trim().slice(0, 80)) + '.md';
  if (!/\.(md|markdown|mdown|mkdn?|txt)$/i.test(name)) name += '.md';
  return new File([text], name, { type: 'text/markdown' });
}
/* ================================================================
   Files kept where they are (iPhone, iPad, Android)
   A file opened with Open… stays where it is (iCloud Drive, On My iPhone, Google Drive…). The document keeps a
   link to it (d.link, from the system), and edits are saved back to the file automatically, as in other phone
   and tablet editors. d.diskContent is the file's text as last read or written.
   ================================================================ */
function isLinked(d) { return !!(d && d.link); }
function applyText(d, text, reason) {
  if (d.content === text) return;
  versions.save(d, reason, true);
  d.content = text; d.updated = Date.now(); markDirty(d.id);
  const cd = cmDocs.get(d.id);
  if (cd && cd.getValue() !== text) { applyingRemote = true; const c = cd.getCursor(); cd.setValue(text); cd.setCursor(c); applyingRemote = false; }
  if (d.id === currentId) render();
}
async function openLinked() {
  let res;
  try { res = await nativeCall('pickFiles', { multiple: true }); }
  catch (e) { if (!/cancel/i.test(String(e))) toast(`Could not open: ${e}`); return; }
  if (!res || !Array.isArray(res.files)) { if (ANDROID_APP) openAndroid(); else $('#fileInput').click(); return; } // older app without the picker
  let last;
  for (const f of res.files) {
    // The same file opened again (unchanged since) goes back to its document.
    let d = docs.find((x) => x.link && x.linkName === f.name && x.diskContent === f.content);
    if (!d) { d = makeDoc(f.content, stripExt(f.name), false); docs.unshift(d); }
    d.link = f.bookmark; d.linkName = f.name; d.diskContent = f.content; d.linkMod = f.modified;
    d.readOnly = f.writable === false || undefined; d.linkError = undefined;
    markDirty(d.id); last = d;
    if (!S.openTabs.includes(d.id)) S.openTabs.push(d.id);
  }
  if (last) { persist(); openDoc(last.id); toast(res.files.length > 1 ? `Opened ${res.files.length} files` : `Opened ${last.linkName}`); }
}
// Save to Files…: the document becomes a file there, and its edits are saved to it from then on.
async function saveLinkedAs() {
  const d = cur(); if (!d) return;
  persist();
  try {
    const r = await nativeCall('saveAsFile', { name: slugFile(d.title) + '.md', content: d.content });
    if (!r || !r.bookmark) return;
    d.link = r.bookmark; d.linkName = r.name; d.diskContent = d.content; d.linkMod = r.modified; d.readOnly = undefined; d.linkError = undefined;
    if (S.lib && d.lib) { const old = d.lib; d.lib = undefined; libApi.remove(old).catch(() => {}); } // it lives in its own file now
    markDirty(d.id); persist(); renderDocsList(); setSaveState('saved');
    toast(`Saved to ${r.name}. Changes are saved there from now on.`);
  } catch (e) { if (!/cancel/i.test(String(e))) toast(`Could not save: ${e}`); }
}
const linkBusy = new Set(), linkAgain = new Set();
async function writeLinked(d) {
  if (!isLinked(d) || d.readOnly || d.content === d.diskContent) return;
  if (linkBusy.has(d.id)) { linkAgain.add(d.id); return; }
  linkBusy.add(d.id);
  try {
    const now = await nativeCall('readFile', { bookmark: d.link });
    if (now && now.bookmark) d.link = now.bookmark;
    if (now && now.content !== d.diskContent && now.content !== d.content) {
      // Changed in another app too: keep that version in Version history, then save this one.
      await versions.save(d, 'remote', true, now.content);
      toast(`“${d.linkName}” was also changed in another app. That version is in Version history.`);
    }
    const text = d.content;
    const w = await nativeCall('writeFile', { bookmark: d.link, content: text });
    if (w && w.bookmark) d.link = w.bookmark;
    d.diskContent = text; d.linkMod = w && w.modified; d.linkError = undefined;
    markDirty(d.id); scheduleSave();
  } catch (e) {
    if (!d.linkError) toast(`Couldn’t save to “${d.linkName}”. Your changes are kept on this device. (${e})`);
    d.linkError = String(e); markDirty(d.id); scheduleSave();
  } finally {
    linkBusy.delete(d.id);
    if (linkAgain.delete(d.id)) writeLinked(d);
    if (d.id === currentId) setSaveState('saved');
  }
}
const scheduleLinkSave = debounce(() => { for (const d of docs) if (isLinked(d) && d.content !== d.diskContent) writeLinked(d); }, 1200);
// When a linked document is shown again, take the file's newer text if this copy has no unsaved edits.
// Mac: a file changed in another app (or synced by iCloud Drive or Dropbox) is shown fresh when you come back to it,
// unless this copy has unsaved edits (then Save still asks before overwriting).
async function refreshPath(d) {
  if (!TAURI || !d || !d.path || d.diskContent == null || d.content !== d.diskContent) return;
  let f; try { f = await TAURI.core.invoke('read_text_file', { path: d.path }); } catch { return; }
  if (!f || typeof f.content !== 'string') return;
  const t = fromDisk(f.content);
  if (t.text === d.diskContent || d.content !== d.diskContent) return;
  applyText(d, t.text, 'remote'); d.diskContent = t.text; takeDiskFormat(d, t); markDirty(d.id); scheduleSave();
}
async function refreshLinked(d) {
  if (!isLinked(d) || linkBusy.has(d.id)) return;
  try {
    const r = await nativeCall('readFile', { bookmark: d.link });
    if (!r || typeof r.content !== 'string') return;
    if (r.bookmark) d.link = r.bookmark;
    if (r.content !== d.diskContent) {
      if (d.content === d.diskContent) applyText(d, r.content, 'remote');
      d.diskContent = r.content; d.linkMod = r.modified; markDirty(d.id); scheduleSave();
      if (d.content !== d.diskContent) scheduleLinkSave();
    }
    if (d.linkError) { d.linkError = undefined; if (d.id === currentId) setSaveState('saved'); }
  } catch (e) { d.linkError = String(e); if (d.id === currentId) setSaveState('saved'); }
}

/* ================================================================
   Sync folder (Mac, iPhone, iPad, Android)
   Every document is also a Markdown file in a folder the person chooses, for example in iCloud Drive. Each device
   that uses the same folder sees the same documents; the cloud service moves the files between them.
   For each document: d.lib is its path in the folder, d.libBase its text when last synced, d.libMod the file's
   modification time then. Subfolders are the Documents list's folders.
   ================================================================ */
const LIB_KIND = TAURI ? 'mac' : MOBILE_APP ? 'mobile' : null;
const libJoin = (p) => S.lib.ref.replace(/\/+$/, '') + '/' + p;
const libDir = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const libApi = {
  async list() { const r = LIB_KIND === 'mac' ? await TAURI.core.invoke('list_folder', { dir: S.lib.ref }) : await nativeCall('listFolder', { bookmark: S.lib.ref }); if (r && r.bookmark) S.lib.ref = r.bookmark; return r; },
  async read(p) { return LIB_KIND === 'mac' ? (await TAURI.core.invoke('read_text_file', { path: libJoin(p) })).content : (await nativeCall('readInFolder', { bookmark: S.lib.ref, path: p })).content; },
  async write(p, c) { return LIB_KIND === 'mac' ? TAURI.core.invoke('write_in_folder', { path: libJoin(p), contents: c }) : (await nativeCall('writeInFolder', { bookmark: S.lib.ref, path: p, content: c })).modified; },
  async remove(p) { return LIB_KIND === 'mac' ? TAURI.core.invoke('remove_file', { path: libJoin(p) }) : nativeCall('deleteInFolder', { bookmark: S.lib.ref, path: p }); },
};
const syncable = (d) => !d.path && !d.link && d.content.trim() && d.content !== WELCOME;
function uniqueLibPath(d, taken) {
  const dir = d.folder ? d.folder.replace(/[\\:*?"<>|]+/g, '-') + '/' : '';
  const base = slugFile(d.title).replace(/^\.+/, '') || 'Untitled';
  let p = `${dir}${base}.md`, n = 2;
  while (taken.has(p.toLowerCase())) p = `${dir}${base} ${n++}.md`;
  taken.add(p.toLowerCase());
  return p;
}
let libSyncing = false, libAgain = false;
async function syncLibrary({ first = false } = {}) {
  if (!S.lib || !LIB_KIND) return;
  if (libSyncing) { libAgain = true; return; }
  libSyncing = true;
  const counts = { added: 0, updated: 0, sent: 0, removed: 0, conflicts: 0 };
  try {
    const listing = await libApi.list();
    const files = (listing && listing.files) || [];
    const byPath = new Map(files.map((f) => [f.path.toLowerCase(), f]));
    const taken = new Set([...byPath.keys(), ...docs.filter((d) => d.lib).map((d) => d.lib.toLowerCase())]);
    for (const f of (listing && listing.folders) || []) if (!f.includes('/')) S.folders = [...new Set([...(S.folders || []), f])];
    const write = async (d) => { const text = d.content; d.libMod = await libApi.write(d.lib, text); d.libBase = text; markDirty(d.id); counts.sent++; };
    // 1. documents already in the folder
    for (const d of [...docs]) {
      if (!d.lib) continue;
      const f = byPath.get(d.lib.toLowerCase());
      const localChanged = d.content !== d.libBase;
      if (!f) {
        if (!localChanged) { removeDoc(d.id, { quiet: true }); counts.removed++; } // deleted on another device
        else await write(d); // deleted elsewhere but edited here: keep it
        continue;
      }
      byPath.delete(d.lib.toLowerCase());
      if (f.pending) continue; // still downloading from iCloud
      if (f.modified !== d.libMod) {
        const text = await libApi.read(d.lib);
        if (text === d.content) { d.libBase = text; d.libMod = f.modified; markDirty(d.id); continue; }
        if (text === d.libBase) { d.libMod = f.modified; markDirty(d.id); if (localChanged) await write(d); continue; }
        if (!localChanged) { applyText(d, text, 'remote'); d.libBase = text; d.libMod = f.modified; counts.updated++; continue; }
        // Changed here and on another device: keep both. This document takes the folder's version; a copy keeps this one.
        const copy = makeDoc(d.content, `${d.title} (conflict)`, false); copy.folder = d.folder;
        docs.unshift(copy); markDirty(copy.id);
        applyText(d, text, 'remote'); d.libBase = text; d.libMod = f.modified; counts.conflicts++;
      } else if (localChanged) await write(d);
    }
    // 2. files new to this device
    for (const f of byPath.values()) {
      if (f.pending) continue;
      const text = await libApi.read(f.path);
      const name = f.path.split('/').pop();
      const d = makeDoc(text, stripExt(name), false);
      d.lib = f.path; d.libBase = text; d.libMod = f.modified; d.folder = libDir(f.path) || undefined; d.updated = f.modified || Date.now();
      docs.push(d); markDirty(d.id); counts.added++;
    }
    // 3. documents new to the folder
    for (const d of docs) if (!d.lib && syncable(d)) { d.lib = uniqueLibPath(d, taken); await write(d); }
    S.lib.last = Date.now(); S.lib.error = undefined;
  } catch (e) {
    S.lib.error = String(e && e.message || e);
    if (first) toast(`Could not sync with ${S.lib.name}: ${S.lib.error}`);
  } finally {
    saveSettings(); persist(); renderDocsList(); renderTabs();
    libSyncing = false;
    if (first && !S.lib.error) toast(`Syncing with ${S.lib.name}: ${docs.filter((d) => d.lib).length} documents`);
    else if (counts.conflicts) toast(`${counts.conflicts === 1 ? 'A document was' : `${counts.conflicts} documents were`} changed here and on another device. Both versions are kept (look for “conflict”).`);
    if (libAgain) { libAgain = false; syncLibrary(); }
  }
}
const scheduleLibSync = debounce(() => syncLibrary(), 2500);
// A document renamed or moved to another folder: its file moves too.
async function libraryMoved(d) {
  if (!S.lib || !d.lib) return;
  const taken = new Set(docs.filter((x) => x.lib && x !== d).map((x) => x.lib.toLowerCase()));
  const old = d.lib, next = uniqueLibPath(d, taken);
  if (next.toLowerCase() === old.toLowerCase()) return;
  try {
    const text = d.content;
    d.libMod = await libApi.write(next, text); d.lib = next; d.libBase = text;
    await libApi.remove(old);
    markDirty(d.id); persist();
  } catch (e) { toast(`Could not move the file in ${S.lib.name}: ${e}`); }
}
const scheduleRenameMove = debounce(() => { const d = cur(); if (d && !d.autoTitle) libraryMoved(d); }, 1500);
async function chooseSyncFolder() {
  try {
    let ref, name;
    if (LIB_KIND === 'mac') {
      const p = await TAURI.dialog.open({ directory: true, title: 'Choose a folder to sync with' });
      if (!p) return;
      ref = typeof p === 'string' ? p : p.path; name = baseName(ref);
    } else {
      const r = await nativeCall('pickFolder');
      if (!r || !r.bookmark) return;
      ref = r.bookmark; name = r.name;
    }
    if (S.lib) for (const d of docs) { d.lib = d.libBase = d.libMod = undefined; markDirty(d.id); }
    S.lib = { ref, name }; saveSettings();
    await syncLibrary({ first: true });
  } catch (e) { if (!/cancel/i.test(String(e))) toast(`Could not use that folder: ${e}`); }
}
function stopSync() {
  const name = S.lib && S.lib.name;
  S.lib = null; saveSettings();
  for (const d of docs) if (d.lib) { d.lib = d.libBase = d.libMod = undefined; markDirty(d.id); }
  persist(); renderDocsList();
  toast(`Stopped syncing with ${name}. Your documents stay on this device, and the files stay in the folder.`);
}
function showSyncFolder() {
  const where = ANDROID_APP ? 'a folder on your phone, or one that a sync app keeps up to date'
    : MOBILE_APP ? 'a folder in iCloud Drive (or another place in Files)' : 'a folder in iCloud Drive, Dropbox, Google Drive or OneDrive';
  if (!S.lib) {
    openDialog({
      title: 'Sync with a folder',
      body: `<p>Keep every document as a Markdown file in a folder you choose, such as ${where}.</p><p>Use the same folder on your other devices and they all show the same documents. You can also open the files in any other app.</p><p class="hint">Your documents stay on this device too. The cloud service you choose moves the files between devices, under its own terms.</p>`,
      actions: [{ label: 'Cancel' }, { label: 'Choose folder…', primary: true, run: () => { setTimeout(chooseSyncFolder, 0); } }],
    });
    return;
  }
  const n = docs.filter((d) => d.lib).length;
  openDialog({
    title: 'Sync folder',
    body: `<p>Syncing with <b>${esc(S.lib.name)}</b>: ${n} ${n === 1 ? 'document' : 'documents'}.</p><p class="hint">${S.lib.error ? `Not synced: ${esc(S.lib.error)}` : S.lib.last ? `Last synced ${esc(rel(S.lib.last).toLowerCase())}.` : 'Not synced yet.'} Changes sync a few seconds after you stop typing, and whenever you come back to the app.</p>`,
    actions: [{ label: 'Stop syncing', run: stopSync }, { label: 'Choose another folder…', run: () => { setTimeout(chooseSyncFolder, 0); } }, { label: 'Sync now', primary: true, run: () => { syncLibrary().then(() => toast(S.lib && S.lib.error ? `Not synced: ${S.lib.error}` : 'Synced')); } }],
  });
}
$('#fileInput').addEventListener('change', (e) => { openFiles([...e.target.files]); e.target.value = ''; });
$('#imageInput').addEventListener('change', (e) => { insertImages(e.target.files); e.target.value = ''; });

/* paste & drop */
cm.on('paste', (_, e) => {
  const files = [...(e.clipboardData?.files || [])].filter((f) => /^image\//.test(f.type));
  if (files.length) { e.preventDefault(); insertImages(files); return; }
  const text = e.clipboardData?.getData('text/plain') || '';
  const sel = cm.getSelection();
  if (sel && !sel.includes('\n') && /^https?:\/\/\S+$/.test(text.trim()) && !/^https?:\/\//.test(sel)) {
    e.preventDefault(); cm.replaceSelection(`[${sel}](${text.trim()})`);
  }
});
cm.on('drop', (_, e) => {
  const files = [...(e.dataTransfer?.files || [])];
  if (!files.length) return;
  e.preventDefault();
  const imgs = files.filter((f) => /^image\//.test(f.type));
  const texts = files.filter((f) => !/^image\//.test(f.type));
  if (imgs.length) insertImages(imgs, cm.coordsChar({ left: e.clientX, top: e.clientY }));
  if (texts.length) openFiles(texts);
  hideDrop();
});
let dropEl = null;
const hideDrop = () => { dropEl && dropEl.remove(); dropEl = null; };
document.addEventListener('dragover', (e) => {
  if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
  e.preventDefault();
  if (!dropEl) { dropEl = document.createElement('div'); dropEl.className = 'drop-hint'; dropEl.textContent = 'Drop Markdown files to open them, or pictures to add them'; $('#workspace').appendChild(dropEl); }
});
document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) hideDrop(); });
document.addEventListener('drop', (e) => {
  hideDrop();
  if (e.defaultPrevented) return;
  const files = [...(e.dataTransfer?.files || [])]; if (!files.length) return;
  e.preventDefault();
  const imgs = files.filter((f) => /^image\//.test(f.type));
  const texts = files.filter((f) => !/^image\//.test(f.type));
  if (texts.length) openFiles(texts); else if (imgs.length) insertImages(imgs);
});

/* ================================================================
   Export
   ================================================================ */
const slugFile = (t) => (t || 'document').replace(/[\\/:*?"<>|]+/g, '').trim().slice(0, 80) || 'document';
const toBase64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); };
const FILTER_NAMES = { md: 'Markdown', docx: 'Word document', html: 'Web page', pdf: 'PDF' };
// A dialog that resolves with the label of the button chosen, or null when it is closed another way (Esc, ×).
function askDialog({ title, body, actions }) {
  return new Promise((resolve) => {
    let answered = false;
    const done = (v) => { if (!answered) { answered = true; resolve(v); } };
    openDialog({ title, body, actions: actions.map((a) => ({ ...a, run: () => done(a.label) })) });
    const onClose = () => { if (dialog.open) return; dialog.removeEventListener('close', onClose); setTimeout(() => done(null), 0); };
    dialog.addEventListener('close', onClose);
  });
}
// Saving over a file that is already there asks first, whichever command writes it (Save As, Save a copy, an
// export, Save as PDF, Move to). Resolves true when it's fine to write `path`.
async function confirmReplace(path) {
  let exists = false;
  try { exists = !!(await TAURI.core.invoke('file_exists', { path })); } catch {}
  if (!exists) return true;
  const folder = baseName(dirName(path)) || dirName(path);
  const answer = await askDialog({
    title: `Replace “${baseName(path)}”?`,
    body: `<p>A file named “${esc(baseName(path))}” already exists in “${esc(folder)}”. Replacing it will overwrite its contents, and this can’t be undone.</p>`,
    actions: [{ label: 'Cancel' }, { label: 'Replace', danger: true }],
  });
  return answer === 'Replace';
}
// The desktop Save panel: where to write a file, with its extension added if it was left off, and a warning
// before it replaces a file that is already there. Resolves the path, or null if cancelled.
async function pickSavePath(options, ext) {
  let path = await TAURI.dialog.save(options);
  if (!path) return null;
  if (typeof path !== 'string') path = path.path || String(path);
  if (ext && !/\.[^.\\/]+$/.test(baseName(path))) path += '.' + ext;
  return (await confirmReplace(path)) ? path : null;
}
async function saveFile(name, data, mime) {
  const binary = data instanceof Uint8Array;
  if (TAURI) {
    const ext = name.split('.').pop();
    try {
      const path = await pickSavePath({ defaultPath: besideDoc(cur(), name), filters: [{ name: FILTER_NAMES[ext] || ext.toUpperCase(), extensions: [ext] }] }, ext);
      if (!path) return null;
      if (binary) await TAURI.core.invoke('write_binary_file', { path, base64: toBase64(data) });
      // An export is not a document the app reopens, so it keeps no bookmark (Mac App Store build).
      else await TAURI.core.invoke('write_text_file', { path, contents: data, remember: false });
      toast(`Saved ${baseName(path)}`);
      return path;
    } catch (e) { toast(`Could not save: ${e}`); return null; }
  }
  if (ANDROID_APP) {
    // Like the iPhone: the share sheet sends a copy to Gmail, Drive, Messages, Nearby Share and the rest.
    try {
      const path = await NATIVE.core.invoke('write_share_file', binary ? { name, contents: '', base64: toBase64(data) } : { name, contents: data });
      await NATIVE.core.invoke('plugin:sharekit|share_file', { url: 'file://' + path, mimeType: mime, title: name });
      return;
    } catch {}
    // Without the share sheet, save through the system's "Save to" picker.
    try {
      const ext = name.split('.').pop();
      const path = await NATIVE.dialog.save({ defaultPath: name, filters: [{ name: FILTER_NAMES[ext] || ext.toUpperCase(), extensions: [ext] }] });
      if (!path) return null;
      if (binary) await NATIVE.fs.writeFile(path, data); else await NATIVE.fs.writeTextFile(path, data);
      toast(`Saved ${name}`);
      return path;
    } catch (e) { toast(`Could not save: ${e}`); return null; }
  }
  if (MOBILE_APP) {
    // iOS has no downloads folder: the share sheet offers Save to Files, AirDrop, Mail and the rest.
    // Presented natively, from the Share button, so it opens full size (the web view's own sheet came up clipped).
    try {
      const path = await NATIVE.core.invoke('write_share_file', binary ? { name, contents: '', base64: toBase64(data) } : { name, contents: data });
      await NATIVE.core.invoke('plugin:sharekit|share_file', { url: 'file://' + encodeURI(path), mimeType: mime, title: name, position: shareAnchor() });
      toast(`Shared ${name}`);
      return;
    } catch (e) { if (/cancel/i.test(String(e))) return; }
    const file = new File([data], name, { type: mime });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: name }); toast(`Shared ${name}`); }
      catch (e) { if (!e || e.name !== 'AbortError') toast('That file could not be shared. Use Copy Markdown instead.'); }
      return;
    }
  }
  if (window.claude && typeof window.claude.use === 'function') {
    let dl = null;
    try { dl = await window.claude.use('downloads'); } catch {}
    if (dl) {
      try { await dl.save({ filename: name, data: binary ? new Blob([data], { type: mime }) : data }); toast(`Saved ${name}`); }
      catch (e) { if (!e || e.code !== 'declined') toast('That file could not be saved here. Use Copy Markdown instead.'); }
      return;
    }
    toast('Downloads are not available in this view. Use Copy Markdown instead.');
    return;
  }
  const url = URL.createObjectURL(new Blob([data], { type: mime }));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  toast(`Saved ${name}`);
}
/* ---------------- printing and PDF ---------------- */
// The page prints on its own, at the chosen paper size with the chosen margins; the app's controls don't print.
const PAPER_PT = { letter: [612, 792], a4: [595.28, 841.89] };
function printPageCss() {
  const size = S.pageSize === 'a4' ? 'A4' : 'letter';
  const m = (MARGINS[S.margins] || 96) / 96;
  let el = $('#printPageCss');
  if (!el) { el = document.createElement('style'); el.id = 'printPageCss'; document.head.appendChild(el); }
  // iPhone and iPad: the print formatter takes the side margins from @page and the top and bottom ones from the
  // native insets (SharePlugin.swift); given both, it combined them into wider side margins than chosen.
  const margin = MOBILE_APP && !ANDROID_APP ? `0 ${m}in` : `${m}in`;
  el.textContent = `@page { size: ${size}; margin: ${margin}; } @media print { .page { padding: 0 !important; } }`;
}
// While a page prints, the window's title is the document's: browsers name the PDF after it, and Android's PDF
// carries it as its title. Returns a function that puts the app's title back.
let appTitle = null;
function printTitle(d) {
  if (appTitle === null) appTitle = document.title;
  document.title = (d && d.title) || appTitle;
  return () => { if (appTitle !== null) { document.title = appTitle; appTitle = null; } };
}
// Paper size and margins for the native PDF and print code, in points.
function pageArgs(d) {
  const [w, h] = PAPER_PT[S.pageSize === 'a4' ? 'a4' : 'letter'];
  return { title: d.title, width: w, height: h, margin: (MARGINS[S.margins] || 96) * 0.75, a4: S.pageSize === 'a4', position: shareAnchor() };
}
// Shows the page as it prints, with pictures, equations and diagrams settled.
async function preparePrint() {
  printPageCss();
  if (S.view === 'editor' && !mobile) setView('split');
  render();
  await new Promise((r) => setTimeout(r, 60));
}
// Print… opens the print dialog. Share PDF… (iPhone, iPad and Android) makes a PDF for the share sheet.
async function printDoc(pdf) {
  const d = cur(); if (!d || inArtifact()) return;
  await preparePrint();
  const restore = printTitle(d);
  if (TAURI) {
    try { await TAURI.core.invoke('print_page'); } catch (e) { toast(`Could not print: ${e}`); }
    finally { restore(); }
    return;
  }
  if (MOBILE_APP) {
    try { await nativeCall(pdf ? 'exportPdf' : 'printPage', pageArgs(d)); }
    catch (e) { if (!/cancel/i.test(String(e))) toast(`Could not ${pdf ? 'make the PDF' : 'print'}: ${e}`); }
    finally { restore(); }
    return;
  }
  browserPrint(restore);
}
// The browser's print dialog; the title goes back once it closes.
function browserPrint(restore) {
  let done = false;
  const back = () => { if (!done) { done = true; restore(); } };
  addEventListener('afterprint', back, { once: true });
  window.print();
  setTimeout(back, 1000);
}
// Save as PDF…: a PDF of the page, at the chosen paper size and margins, saved where you choose.
// The Mac app writes it straight to the file picked in its Save panel; iPhone and iPad save to Files; Android
// saves through the system's "Save to" picker. A browser can't write a PDF itself, so the web app opens the
// print dialog, whose Save as PDF destination makes the file.
async function savePdf(path) {
  const d = cur(); if (!d || inArtifact()) return;
  const name = slugFile(d.title) + '.pdf';
  if (TAURI) {
    if (!path) {
      try { path = await pickSavePath({ defaultPath: besideDoc(d, name), filters: [{ name: 'PDF', extensions: ['pdf'] }] }, 'pdf'); }
      catch (e) { toast(`Could not save: ${e}`); return null; }
      if (!path) return null;
    }
    await preparePrint();
    const { width, height } = pageArgs(d);
    try {
      await TAURI.core.invoke('save_pdf', { path, title: d.title, width, height });
      toast(`Saved ${baseName(path)}`);
      return path;
    } catch (e) { toast(`Could not save the PDF: ${e}`); return null; }
  }
  if (MOBILE_APP) {
    await preparePrint();
    const restore = printTitle(d);
    try {
      const r = await nativeCall('savePdf', { ...pageArgs(d), name });
      toast(`Saved ${(r && r.name) || name}`);
      return (r && r.name) || name;
    } catch (e) { if (!/cancel/i.test(String(e))) toast(`Could not save the PDF: ${e}`); return null; }
    finally { restore(); }
  }
  await preparePrint();
  toast('Choose Save as PDF in the print dialog');
  browserPrint(printTitle(d));
  return null;
}
// Native features of the iPhone, iPad and Android apps (see plugins/sharekit).
const nativeCall = (method, args = {}) => NATIVE.core.invoke('plugin:sharekit|native', { method, args });
function cleanPreview() {
  const c = preview.cloneNode(true);
  c.querySelectorAll('.copy-code').forEach((n) => n.remove());
  c.querySelectorAll('[data-line]').forEach((n) => n.removeAttribute('data-line'));
  c.querySelectorAll('.task-check').forEach((n) => { n.setAttribute('disabled', ''); n.removeAttribute('data-task-line'); });
  return c;
}
function exportHtml() {
  const cs = getComputedStyle(document.documentElement);
  const names = ['--paper', '--paper-ink', '--paper-muted', '--paper-line', '--paper-code', '--paper-accent', '--paper-mark', '--page-shadow', '--hl-kw', '--hl-str', '--hl-num', '--hl-com', '--hl-fn', '--hl-type', '--ink', '--sol-bg', '--sol-ink', '--sol-head', '--sol-link', '--sol-code', '--sol-line', '--c-note', '--c-tip', '--c-important', '--c-warning', '--c-caution', '--font-ui', '--font-mono', '--font-serif', '--font-times', '--canvas'];
  const tokens = names.map((n) => `${n}: ${cs.getPropertyValue(n).trim()};`).join(' ');
  const title = cur().title;
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Cowdrey.MD by Bradley Cowdrey · bradcowdrey.com">
<title>${esc(title)}</title>
<style>${$('#font-css').textContent}</style>
<style>
:root { ${tokens} }
body { margin: 0; background: var(--canvas); padding: 40px 16px; }
.page { max-width: ${pageW}px; margin: 0 auto; box-sizing: border-box; }
@media (max-width: 700px) { body { padding: 0; } .page { --pad: 22px !important; box-shadow: none !important; } }
@media print { body { background: #fff; padding: 0; } .page { box-shadow: none !important; max-width: none; } }
${$('#page-css').textContent}
</style>
</head>
<body>
<article class="page style-${S.pageStyle}" style="--pad: ${pad}px">
<div class="preview">
${cleanPreview().innerHTML}
</div>
</article>
</body>
</html>
`;
  saveFile(slugFile(title) + '.html', html, 'text/html');
}
/* ---------------- Word document (.docx) ---------------- */
// Built here from the rendered page: headings, paragraphs, lists, checklists, quotes and callouts, tables, code,
// links, pictures, equations and diagrams (as pictures), in a zip written without compression.
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function zipStored(files) {
  const enc = new TextEncoder(), parts = [], central = [];
  const now = new Date(), time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1), date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  let off = 0;
  for (const f of files) {
    const name = enc.encode(f.name), data = typeof f.data === 'string' ? enc.encode(f.data) : f.data, crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    [[0, 0x04034b50, 4], [4, 20], [6, 0x0800], [8, 0], [10, time], [12, date], [14, crc, 4], [18, data.length, 4], [22, data.length, 4], [26, name.length], [28, 0]].forEach(([o, v, n]) => n === 4 ? h.setUint32(o, v, true) : h.setUint16(o, v, true));
    parts.push(new Uint8Array(h.buffer), name, data);
    const c = new DataView(new ArrayBuffer(46));
    [[0, 0x02014b50, 4], [4, 20], [6, 20], [8, 0x0800], [10, 0], [12, time], [14, date], [16, crc, 4], [20, data.length, 4], [24, data.length, 4], [28, name.length], [30, 0], [32, 0], [34, 0], [36, 0], [38, 0, 4], [42, off, 4]].forEach(([o, v, n]) => n === 4 ? c.setUint32(o, v, true) : c.setUint16(o, v, true));
    central.push(new Uint8Array(c.buffer), name);
    off += 30 + name.length + data.length;
  }
  const cdSize = central.reduce((n, a) => n + a.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  [[0, 0x06054b50, 4], [4, 0], [6, 0], [8, files.length], [10, files.length], [12, cdSize, 4], [16, off, 4], [20, 0]].forEach(([o, v, n]) => n === 4 ? e.setUint32(o, v, true) : e.setUint16(o, v, true));
  const all = [...parts, ...central, new Uint8Array(e.buffer)];
  const out = new Uint8Array(all.reduce((n, a) => n + a.length, 0));
  let p = 0; for (const a of all) { out.set(a, p); p += a.length; }
  return out;
}
const xe = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '');
// A picture of an SVG (diagram or equation) as PNG bytes, or null when the browser won't allow it.
async function svgToPng(svg, w, h) {
  try {
    const c = svg.cloneNode(true);
    c.setAttribute('width', w); c.setAttribute('height', h);
    if (!c.getAttribute('xmlns')) c.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    const color = getComputedStyle(svg).color;
    c.style.color = color;
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(c)], { type: 'image/svg+xml;charset=utf-8' }));
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
    const k = 2, cv = document.createElement('canvas'); cv.width = Math.ceil(w * k); cv.height = Math.ceil(h * k);
    const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(img, 0, 0, cv.width, cv.height);
    URL.revokeObjectURL(url);
    const blob = await new Promise((res) => cv.toBlob(res, 'image/png'));
    return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
  } catch { return null; }
}
async function imageBytes(src) {
  try {
    if (src.startsWith('data:')) {
      const m = /^data:(image\/(png|jpe?g|gif));base64,(.*)$/i.exec(src); if (!m) return null;
      const bin = atob(m[3]); const b = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
      return { bytes: b, ext: m[2].toLowerCase().replace('jpg', 'jpeg') };
    }
    const r = await fetch(src); if (!r.ok) return null;
    const type = (r.headers.get('content-type') || '').toLowerCase();
    const ext = /png/.test(type) ? 'png' : /jpe?g/.test(type) ? 'jpeg' : /gif/.test(type) ? 'gif' : null;
    return ext ? { bytes: new Uint8Array(await r.arrayBuffer()), ext } : null;
  } catch { return null; }
}
async function buildDocx(title) {
  const root = cleanPreview();
  const media = [], rels = [], nums = [];
  let docPr = 0;
  const contentW = Math.max(200, (PAGES[S.pageSize] || PAGES.letter).w - 2 * (MARGINS[S.margins] || 96));
  const pic = (bytes, ext, wPx, hPx, alt) => {
    const k = Math.min(1, contentW / wPx), cx = Math.round(wPx * k * 9525), cy = Math.round(hPx * k * 9525);
    media.push({ name: `word/media/image${media.length + 1}.${ext}`, data: bytes });
    const rid = 'rIdImg' + media.length; rels.push(`<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image${media.length}.${ext}"/>`);
    const id = ++docPr;
    return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Picture ${id}" descr="${xe(alt || '')}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${id}" name="image${id}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  };
  // Pictures, equations and diagrams are prepared first (they load asynchronously), matched to the live page by position.
  const ready = new Map();
  const live = (sel) => $$(sel, preview), copies = (sel) => $$(sel, root);
  const liveImgs = live('img'), imgs = copies('img');
  for (let i = 0; i < imgs.length; i++) {
    const L = liveImgs[i], got = await imageBytes(imgs[i].getAttribute('src') || '');
    if (got) ready.set(imgs[i], pic(got.bytes, got.ext, (L && L.naturalWidth) || 480, (L && L.naturalHeight) || 320, imgs[i].getAttribute('alt')));
  }
  for (const sel of ['.mermaid-block', '.math-block', '.math-display', '.math-inline']) {
    const ls = live(sel), cs = copies(sel);
    for (let i = 0; i < cs.length; i++) {
      const svg = ls[i] && ls[i].querySelector('svg'); if (!svg) continue;
      const r = svg.getBoundingClientRect(); if (!r.width || !r.height) continue;
      const png = await svgToPng(svg, r.width / scale, r.height / scale);
      if (png) ready.set(cs[i], pic(png, 'png', r.width / scale, r.height / scale, sel === '.mermaid-block' ? 'Diagram' : (cs[i].dataset.tex || 'Equation')));
    }
  }
  const rPr = (f) => {
    const p = [f.style ? `<w:rStyle w:val="${f.style}"/>` : '', f.mono ? '<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/>' : '', f.b ? '<w:b/>' : '', f.i ? '<w:i/>' : '', f.s ? '<w:strike/>' : '', f.u ? '<w:u w:val="single"/>' : '', f.hl ? '<w:highlight w:val="yellow"/>' : '', f.mono ? '<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>' : '', f.va ? `<w:vertAlign w:val="${f.va}"/>` : ''].join('');
    return p ? `<w:rPr>${p}</w:rPr>` : '';
  };
  const run = (text, f) => text ? `<w:r>${rPr(f)}<w:t xml:space="preserve">${xe(text)}</w:t></w:r>` : '';
  const runs = (n, f) => {
    if (n.nodeType === 3) return run(n.textContent.replace(/\s+/g, ' '), f);
    if (n.nodeType !== 1) return '';
    if (ready.has(n)) return ready.get(n);
    const t = n.tagName, k = n.classList;
    if (k.contains('math-inline') || k.contains('math-display')) return run(n.dataset.tex || n.textContent, { ...f, i: true });
    if (t === 'BR') return '<w:r><w:br/></w:r>';
    if (t === 'IMG') return run(`[${n.getAttribute('alt') || 'Picture'}]`, f);
    if (t === 'INPUT' && n.type === 'checkbox') return run((n.checked || n.hasAttribute('checked') ? '☒' : '☐') + (/^\s/.test((n.nextSibling && n.nextSibling.textContent) || '') ? '' : ' '), f);
    if (t === 'SVG' || t === 'svg' || t === 'MJX-CONTAINER' || t === 'BUTTON' || t === 'STYLE' || t === 'SCRIPT') return '';
    const g = { ...f };
    if (t === 'STRONG' || t === 'B') g.b = true;
    if (t === 'EM' || t === 'I' || t === 'CITE') g.i = true;
    if (t === 'U' || t === 'INS') g.u = true;
    if (t === 'S' || t === 'DEL' || t === 'STRIKE') g.s = true;
    if (t === 'CODE' || t === 'KBD' || t === 'SAMP') g.mono = true;
    if (t === 'MARK') g.hl = true;
    if (t === 'SUP') g.va = 'superscript';
    if (t === 'SUB') g.va = 'subscript';
    const inner = [...n.childNodes].map((c) => runs(c, g)).join('');
    if (t === 'A') {
      const href = n.getAttribute('href') || '';
      if (/^(https?:|mailto:)/i.test(href)) {
        const rid = 'rIdLink' + (rels.length + 1);
        rels.push(`<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xe(href)}" TargetMode="External"/>`);
        return `<w:hyperlink r:id="${rid}">${[...n.childNodes].map((c) => runs(c, { ...g, style: 'Hyperlink' })).join('')}</w:hyperlink>`;
      }
    }
    return inner;
  };
  const para = (inner, st) => {
    const it = st.item, numbered = it && !it.used && it.num;
    if (it) it.used = true;
    const pPr = [st.style ? `<w:pStyle w:val="${st.style}"/>` : '', st.keep ? '<w:keepNext/>' : '',
      numbered ? `<w:numPr><w:ilvl w:val="${st.ilvl}"/><w:numId w:val="${it.num}"/></w:numPr>` : '',
      st.border ? '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="BFBFBF"/></w:pBdr>' : '',
      !numbered && st.ind ? `<w:ind w:left="${st.ind}"/>` : '', st.jc ? `<w:jc w:val="${st.jc}"/>` : ''].join('');
    return `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${inner}</w:p>`;
  };
  const BLOCKS = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'PRE', 'BLOCKQUOTE', 'TABLE', 'HR', 'DIV', 'SECTION', 'DETAILS', 'SUMMARY', 'DL', 'DT', 'DD', 'FIGURE', 'FIGCAPTION', 'NAV', 'HEADER', 'FOOTER', 'ASIDE', 'ARTICLE']);
  const isBlock = (n) => n.nodeType === 1 && (BLOCKS.has(n.tagName) || n.classList.contains('math-display'));
  const blocksOf = (parent, st) => {
    const out = []; let inl = [];
    const flush = () => { const r = inl.map((n) => runs(n, st.f || {})).join(''); if (r.replace(/<[^>]+>/g, '').trim() || /<w:drawing>|<w:br\/>/.test(r)) out.push(para(r, st)); inl = []; };
    for (const n of parent.childNodes) {
      if (isBlock(n)) { flush(); out.push(...blockOf(n, st)); } else if (n.nodeType === 1 || n.nodeType === 3) inl.push(n);
    }
    flush();
    return out;
  };
  const blockOf = (n, st) => {
    const t = n.tagName, k = n.classList, base = { ...st };
    if (ready.has(n)) return [para(ready.get(n), { ...base, jc: 'center' })];
    if (/^H[1-6]$/.test(t)) return [para([...n.childNodes].map((c) => runs(c, {})).join(''), { ...base, style: 'Heading' + t[1], keep: true, item: null })];
    if (t === 'P' || t === 'FIGCAPTION' || t === 'SUMMARY' || t === 'DT') return blocksOf(n, { ...base, f: { ...(st.f || {}), b: t === 'SUMMARY' || t === 'DT' || (st.f && st.f.b) } });
    if (t === 'DD') return blocksOf(n, { ...base, ind: (st.ind || 0) + 720, item: null });
    if (t === 'HR') return [para('', { ...base, border: true, item: null })];
    if (k.contains('math-block') || k.contains('math-display')) return [para(run(n.dataset.tex || n.textContent, { i: true }), { ...base, jc: 'center', item: null })];
    if (k.contains('mermaid-block')) return [para(run('[Diagram]', { i: true }), { ...base, jc: 'center', item: null })];
    if (k.contains('code-lines')) return [];
    if (t === 'PRE') {
      const lines = n.textContent.replace(/\n$/, '').split('\n');
      const numbered = !!(n.parentElement && n.parentElement.querySelector('.code-lines')), w = String(lines.length).length;
      return lines.map((line, i) => para(run((numbered ? String(i + 1).padStart(w) + '  ' : '') + line, {}), { ...base, style: 'Code', item: null }));
    }
    if (t === 'BLOCKQUOTE' || k.contains('callout')) return blocksOf(n, { ...base, style: 'Quote', item: null });
    if (k.contains('callout-title')) return [para([...n.childNodes].map((c) => runs(c, { b: true })).join(''), { ...base, style: 'Quote' })];
    if (t === 'UL' || t === 'OL') {
      const depth = (st.depth == null ? -1 : st.depth) + 1, task = k.contains('task-list') || k.contains('contains-task-list');
      let num = null;
      if (!task) {
        if (t === 'OL') { num = 2 + nums.length; nums.push({ num, ilvl: Math.min(depth, 8), start: +n.getAttribute('start') || 1 }); } else num = 1;
      }
      const out = [];
      for (const li of n.children) {
        if (li.tagName !== 'LI') continue;
        out.push(...blocksOf(li, { ...base, depth, ilvl: Math.min(depth, 8), item: { num, used: false }, ind: 720 * (depth + 1), style: st.style === 'Quote' ? 'Quote' : undefined }));
      }
      return out;
    }
    if (t === 'TABLE') {
      const rows = [...n.querySelectorAll('tr')]; if (!rows.length) return [];
      const cols = Math.max(...rows.map((r) => r.children.length));
      const tw = Math.round(contentW * 15), cw = Math.floor(tw / cols);
      const body = rows.map((r) => {
        const head = !!r.closest('thead') || [...r.children].every((c) => c.tagName === 'TH');
        return `<w:tr>${head ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${[...r.children].map((c) => {
          const al = (c.getAttribute('style') || '').match(/text-align:\s*(center|right)/) || [];
          const ps = blocksOf(c, { f: { b: c.tagName === 'TH' }, jc: al[1] === 'right' ? 'right' : al[1] });
          return `<w:tc><w:tcPr><w:tcW w:w="${cw}" w:type="dxa"/>${c.tagName === 'TH' ? '<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>' : ''}</w:tcPr>${ps.join('') || '<w:p/>'}</w:tc>`;
        }).join('')}</w:tr>`;
      }).join('');
      const b = (x) => `<w:${x} w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>`;
      return [`<w:tbl><w:tblPr><w:tblW w:w="${tw}" w:type="dxa"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(b).join('')}</w:tblBorders><w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${`<w:gridCol w:w="${cw}"/>`.repeat(cols)}</w:tblGrid>${body}</w:tbl>`, '<w:p/>'];
    }
    return blocksOf(n, base); // div, section, details, nav, figure and others: their contents
  };
  const bodyXml = blocksOf(root, {}).join('');
  const pg = PAGES[S.pageSize] && PAGES[S.pageSize].unit ? PAGES[S.pageSize] : PAGES.letter;
  const m = Math.round((MARGINS[S.margins] || 96) * 15);
  const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"';
  const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document ${NS}><w:body>${bodyXml}<w:p/><w:sectPr><w:pgSz w:w="${pg.w * 15}" w:h="${pg.h * 15}"/><w:pgMar w:top="${m}" w:right="${m}" w:bottom="${m}" w:left="${m}" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const H = [[40, 32], [32, 26], [28, 24], [24, 22], [22, 20], [22, 20]];
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia" w:eastAsia="Georgia" w:cs="Times New Roman"/><w:sz w:val="23"/><w:szCs w:val="23"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="300" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>`
    + `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>`
    + H.map(([sz, before], i) => `<w:style w:type="paragraph" w:styleId="Heading${i + 1}"><w:name w:val="heading ${i + 1}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="${before * 12}" w:after="${i < 2 ? 120 : 80}"/><w:outlineLvl w:val="${i}"/></w:pPr><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:b/><w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/>${i >= 4 ? '<w:color w:val="595959"/>' : ''}</w:rPr></w:style>`).join('')
    + `<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:pBdr><w:left w:val="single" w:sz="18" w:space="10" w:color="C9CED6"/></w:pBdr><w:ind w:left="360"/></w:pPr><w:rPr><w:color w:val="4A4F57"/></w:rPr></w:style>`
    + `<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F4F5F7"/><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/><w:sz w:val="19"/><w:szCs w:val="19"/></w:rPr></w:style>`
    + `<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="1F5FBF"/><w:u w:val="single"/></w:rPr></w:style></w:styles>`;
  const lvl = (i, fmt, text, font) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 * (i + 1)}" w:hanging="360"/></w:pPr>${font ? `<w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:hint="default"/></w:rPr>` : ''}</w:lvl>`;
  const numbering = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">`
    + `<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${[...Array(9)].map((_, i) => lvl(i, 'bullet', ['•', '◦', '▪'][i % 3], 'Arial')).join('')}</w:abstractNum>`
    + `<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${[...Array(9)].map((_, i) => lvl(i, ['decimal', 'lowerLetter', 'lowerRoman'][i % 3], `%${i + 1}.`)).join('')}</w:abstractNum>`
    + `<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>`
    + nums.map((n) => `<w:num w:numId="${n.num}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="${n.ilvl}"><w:startOverride w:val="${n.start}"/></w:lvlOverride></w:num>`).join('')
    + `</w:numbering>`;
  const iso = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  return zipStored([
    { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>` },
    { name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>` },
    { name: 'docProps/core.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xe(title)}</dc:title><dc:creator>Cowdrey.MD</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${iso}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${iso}</dcterms:modified></cp:coreProperties>` },
    { name: 'word/document.xml', data: docXml },
    { name: 'word/styles.xml', data: styles },
    { name: 'word/numbering.xml', data: numbering },
    { name: 'word/_rels/document.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdNumbering" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>${rels.join('')}</Relationships>` },
    ...media,
  ]);
}
async function exportDocx() {
  const title = cur().title;
  toast('Making the Word document…');
  let bytes;
  try { bytes = await buildDocx(title); } catch (e) { toast(`Could not make the Word document: ${e && e.message || e}`); return; }
  saveFile(slugFile(title) + '.docx', bytes, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
}
async function copyText(text, okMsg) {
  try { await navigator.clipboard.writeText(text); toast(okMsg); }
  catch {
    const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch {}
    ta.remove(); toast(ok ? okMsg : 'Copy was blocked here. Select the text and copy it yourself.');
  }
}
async function copyRich() {
  const c = cleanPreview();
  const html = c.innerHTML, text = c.innerText || c.textContent;
  try {
    if (!window.ClipboardItem) throw 0;
    await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
    toast('Copied with formatting. Paste into Docs or Word.');
  } catch {
    const r = document.createRange(); r.selectNodeContents(preview);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    let ok = false; try { ok = document.execCommand('copy'); } catch {}
    s.removeAllRanges();
    toast(ok ? 'Copied with formatting. Paste into Docs or Word.' : `Copy was blocked here. Select the page and press ${isMac ? '⌘C' : 'Ctrl+C'}.`);
  }
}

/* ================================================================
   Dialogs, popovers
   ================================================================ */
let dialogOpener = null;
function openDialog({ title, body, actions = [{ label: 'Close', primary: true }], onOpen }) {
  if (!dialog.open) dialogOpener = popAnchor || document.activeElement;
  dialog.setAttribute('aria-labelledby', 'dlgTitle');
  dialog.classList.remove('wide');
  dialog.innerHTML = `<div class="dlg-head"><h2 id="dlgTitle">${esc(title)}</h2><button class="icon-btn" type="button" data-close aria-label="Close">${ic('x')}</button></div>
    <div class="dlg-body">${body}</div>
    <div class="dlg-actions">${actions.map((a, i) => `<button type="button" class="btn${a.primary ? ' primary' : ''}${a.danger ? ' danger' : ''}" data-a="${i}">${esc(a.label)}</button>`).join('')}</div>`;
  refreshIcons();
  dialog.onclick = (e) => {
    if (e.target === dialog || e.target.closest('[data-close]')) return closeDialog();
    const b = e.target.closest('[data-a]'); if (!b) return;
    const a = actions[+b.dataset.a];
    if (a.run && a.run(dialog) === false) return;
    closeDialog();
  };
  try { dialog.showModal(); } catch { dialog.setAttribute('open', ''); }
  onOpen && onOpen(dialog);
}
function closeDialog() { try { dialog.close(); } catch { dialog.removeAttribute('open'); } }
dialog.addEventListener('close', () => {
  const o = dialogOpener; dialogOpener = null;
  setTimeout(() => {
    if (dialog.open) return;
    const active = document.activeElement;
    if (active && active !== document.body && active.offsetParent) return; // something else already took focus
    if (o && o.isConnected && o.offsetParent && !o.closest('#popover')) o.focus({ preventScroll: true }); else cm.focus();
  }, 0);
});

let popAnchor = null;
function openPopover(anchor, html, onClick, opts = {}) {
  if (popAnchor === anchor && !popover.hidden) { closePopover(); return; }
  closePopover();
  popover.innerHTML = html; popover.hidden = false; refreshIcons();
  popAnchor = anchor; anchor.setAttribute('aria-expanded', 'true');
  const r = anchor.getBoundingClientRect();
  const pw = popover.offsetWidth, ph = popover.offsetHeight;
  let left = opts.alignRight ? r.right - pw : r.left;
  left = clamp(left, 8, window.innerWidth - pw - 8);
  let top = r.bottom + 4; if (top + ph > window.innerHeight - 8) top = Math.max(8, r.top - ph - 4);
  popover.style.left = left + 'px'; popover.style.top = top + 'px';
  popover.onclick = (e) => { const a = popAnchor; onClick(e); setTimeout(() => { const f = document.activeElement; if (popover.hidden && (!f || f === document.body || !f.offsetParent)) (a && a.offsetParent ? a : cm).focus({ preventScroll: true }); }, 0); };
  $$('button', popover).forEach((b) => { b.tabIndex = -1; if (b.classList.contains('mi') && !b.getAttribute('role')) b.setAttribute('role', 'menuitem'); });
  popover.setAttribute('aria-label', opts.label || anchor.getAttribute('aria-label') || anchor.textContent.trim());
  if (opts.describedBy) popover.setAttribute('aria-describedby', opts.describedBy); else popover.removeAttribute('aria-describedby');
  opts.onOpen && opts.onOpen(popover);
  const first = popover.querySelector('button'); first && !opts.noFocus && first.focus({ preventScroll: true });
}
function closePopover() {
  if (popover.hidden) return;
  if (popAnchor && popAnchor.closest('#menubar')) $('#menubar').scrollLeft = 0;
  popover.hidden = true; popover.onclick = null; popover.onmouseover = null;
  popAnchor && popAnchor.setAttribute('aria-expanded', 'false'); popAnchor = null;
}
document.addEventListener('pointerdown', (e) => { if (!popover.hidden && !popover.contains(e.target) && !(popAnchor && popAnchor.contains(e.target))) closePopover(); }, true);
popover.addEventListener('keydown', (e) => {
  const items = $$('button', popover); const i = items.indexOf(document.activeElement);
  if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
  if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
  if (e.key === 'Home') { e.preventDefault(); items[0]?.focus(); }
  if (e.key === 'End') { e.preventDefault(); items[items.length - 1]?.focus(); }
  if (e.key === 'Tab') { e.preventDefault(); const a = popAnchor; closePopover(); a && a.focus(); }
  if (e.key === 'Escape') { e.preventDefault(); const a = popAnchor; closePopover(); a && a.focus(); }
  if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && popAnchor && popAnchor.dataset.menu != null) {
    e.preventDefault(); const btns = $$('#menubar > button'); const j = btns.indexOf(popAnchor);
    const nb = btns[(j + (e.key === 'ArrowRight' ? 1 : -1) + btns.length) % btns.length]; closePopover(); openMenu(nb);
  }
});

/* ================================================================
   Commands
   ================================================================ */
const C = {};
const cmd = (id, o) => { C[id] = Object.assign({ id }, o); };
const fmtKey = (k) => !k ? '' : k.split(/-(?=.)/).map((p) => isMac
  ? ({ Mod: '⌘', Alt: '⌥', Shift: '⇧', Ctrl: '⌃' }[p] || p.toUpperCase())
  : ({ Mod: 'Ctrl+', Alt: 'Alt+', Shift: 'Shift+' }[p] || p.toUpperCase())).join('');
const inArtifact = () => !!(window.claude && typeof window.claude.use === 'function');

cmd('newDoc', { label: 'New document', icon: 'file-plus', key: TAURI ? 'Mod-n' : 'Mod-Alt-n', global: true, run: () => newDoc() });
cmd('openFile', { label: 'Open…', icon: 'folder-open', key: 'Mod-o', global: true, run: () => TAURI ? openNative() : MOBILE_APP ? openLinked() : $('#fileInput').click() });
cmd('pasteDoc', { label: 'Paste as new document', icon: 'clipboard-paste', run: pasteAsNew });
cmd('openRecent', { label: 'Open recent…', icon: 'history', hidden: () => !TAURI, run: showRecent });
cmd('closeTab', { label: 'Close tab', icon: 'x', key: TAURI ? 'Mod-w' : undefined, global: true, run: () => closeTab(currentId) });
cmd('closeOtherTabs', { label: 'Close other tabs', icon: 'copy-x', run: () => closeTabs(S.openTabs.filter((x) => x !== currentId)) });
cmd('closeAllTabs', { label: 'Close all tabs', icon: 'circle-x', run: () => closeTabs([...S.openTabs]) });
cmd('reopenTab', { label: 'Reopen closed tab', icon: 'rotate-ccw', key: TAURI ? 'Mod-Shift-t' : 'Mod-Alt-Shift-t', global: true, run: reopenClosedTab });
cmd('nextTab', { label: 'Next tab', icon: 'chevron-right', key: TAURI ? 'Mod-Shift-]' : 'Mod-Alt-]', global: true, run: () => cycleTab(1) });
cmd('prevTab', { label: 'Previous tab', icon: 'chevron-left', key: TAURI ? 'Mod-Shift-[' : 'Mod-Alt-[', global: true, run: () => cycleTab(-1) });
cmd('saveAll', { label: 'Save all', icon: 'save-all', key: 'Mod-Alt-Shift-s', global: true, hidden: () => !TAURI, run: saveAll });
cmd('saveNow', { label: 'Save', icon: 'save', key: 'Mod-s', global: true, run: () => { markDirty(); if (TAURI) return saveToDisk(false); if (persist()) toast(MOBILE_APP ? 'Saved on this device' : 'Saved to this browser'); } });
cmd('saveAs', { label: TAURI ? 'Save as…' : ANDROID_APP ? 'Save as a file…' : 'Save to Files…', icon: 'save', key: 'Mod-Shift-s', global: true, hidden: () => !TAURI && !MOBILE_APP, run: () => TAURI ? saveToDisk(true) : saveLinkedAs() });
cmd('syncFolder', { label: 'Sync folder…', icon: 'folder-sync', hidden: () => !LIB_KIND, run: showSyncFolder });
cmd('saveMd', { label: MOBILE_APP ? 'Share Markdown (.md)…' : 'Download Markdown (.md)', icon: 'file-down', run: () => saveFile(slugFile(cur().title) + '.md', TAURI ? toDisk(cur(), cm.getValue()) : cm.getValue(), 'text/markdown') });
cmd('exportDocx', { label: MOBILE_APP ? 'Share Word document (.docx)…' : 'Download Word document (.docx)', icon: 'file-type-2', run: exportDocx });
cmd('exportHtml', { label: MOBILE_APP ? 'Share web page (.html)…' : 'Download web page (.html)', icon: 'file-code-2', run: exportHtml });
cmd('copyRich', { label: 'Copy for Docs or Word', icon: 'clipboard-copy', key: 'Mod-Alt-Shift-c', global: true, run: copyRich });
cmd('copyHtml', { label: 'Copy HTML source', icon: 'code', run: () => copyText(cleanPreview().innerHTML, 'HTML copied') });
cmd('copyMd', { label: 'Copy Markdown', icon: 'copy', run: () => copyText(cm.getValue(), 'Markdown copied') });
cmd('print', { label: 'Print…', icon: 'printer', key: 'Mod-p', global: true, hidden: () => inArtifact(), run: () => printDoc(false) });
cmd('exportPdf', { label: MOBILE_APP ? 'Save PDF…' : 'Save as PDF…', icon: 'file-text', key: 'Mod-Alt-p', global: true, hidden: () => inArtifact(), run: () => savePdf() });
cmd('sharePdf', { label: 'Share PDF…', icon: 'share', global: true, hidden: () => !MOBILE_APP || inArtifact(), run: () => printDoc(true) });
cmd('shareDoc', { label: 'Share…', icon: 'share', hidden: () => !TAURI, run: () => macShare(slugFile(cur().title) + '.md', cm.getValue()) });
cmd('renameDoc', { label: TAURI ? 'Rename…' : 'Rename', icon: 'pencil-line', run: () => { if (TAURI) return renameDialog(); titleInput.focus(); titleInput.select(); } });
cmd('duplicateDoc', { label: 'Duplicate', icon: 'files', run: () => duplicateDoc(currentId) });
cmd('saveCopy', { label: 'Save a copy…', icon: 'copy-plus', hidden: () => !TAURI, run: saveCopy });
cmd('moveDoc', { label: 'Move to…', icon: 'folder-input', hidden: () => !TAURI, disabled: () => !(cur() && cur().path), run: moveDoc });
cmd('revertDoc', { label: 'Revert to saved…', icon: 'rotate-ccw', hidden: () => !TAURI, disabled: () => !isUnsaved(cur()), run: revertDialog });
cmd('revealFile', { label: isWindows ? 'Show in File Explorer' : 'Show in Finder', icon: 'folder-search', hidden: () => !TAURI, disabled: () => !(cur() && cur().path), run: () => TAURI.opener.revealItemInDir(cur().path).catch((err) => toast(`Could not show the file: ${err}`)) });
cmd('deleteDoc', { label: 'Delete document…', icon: 'trash-2', run: () => openDialog({ title: `Delete “${cur().title}”?`, body: `<p>This removes the document from ${NATIVE ? 'this device' : 'this browser'}. It cannot be undone.</p>`, actions: [{ label: 'Keep it' }, { label: 'Delete', danger: true, run: () => deleteDoc(currentId) }] }) });

cmd('undo', { label: 'Undo', icon: 'undo-2', hint: 'Mod-z', disabled: () => !cm.historySize().undo, run: () => { cm.undo(); cm.focus(); } });
cmd('redo', { label: 'Redo', icon: 'redo-2', hint: 'Mod-Shift-z', disabled: () => !cm.historySize().redo, run: () => { cm.redo(); cm.focus(); } });
cmd('find', { label: 'Find', icon: 'search', key: 'Mod-f', global: true, run: () => openFind(false) });
cmd('replace', { label: 'Replace', icon: 'replace', key: isMac ? 'Mod-Alt-f' : 'Mod-h', global: true, run: () => openFind(true) });
cmd('selectAll', { label: 'Select all', icon: 'text-select', hint: 'Mod-a', run: () => { cm.execCommand('selectAll'); cm.focus(); } });
cmd('formatTable', { label: 'Tidy table', icon: 'table-properties', key: 'Mod-Alt-t', run: formatTable });

cmd('bold', { label: 'Bold', icon: 'bold', key: 'Mod-b', run: () => wrapInline('**') });
cmd('italic', { label: 'Italic', icon: 'italic', key: 'Mod-i', run: () => wrapInline('*') });
cmd('underline', { label: 'Underline', icon: 'underline', key: 'Mod-u', run: () => wrapInline('<u>', '</u>') });
cmd('strike', { label: 'Strikethrough', icon: 'strikethrough', key: 'Mod-Shift-x', run: () => wrapInline('~~') });
cmd('highlight', { label: 'Highlight', icon: 'highlighter', run: () => wrapInline('==') });
cmd('code', { label: 'Inline code', icon: 'code', key: 'Mod-e', run: () => wrapInline('`', '`', 'code') });
cmd('sup', { label: 'Superscript', icon: 'superscript', key: 'Mod-.', run: () => wrapInline('^') });
cmd('sub', { label: 'Subscript', icon: 'subscript', key: 'Mod-,', run: () => wrapInline('~') });
cmd('clearFormat', { label: 'Clear formatting', icon: 'remove-formatting', key: 'Mod-\\', run: clearFormatting });
for (let n = 1; n <= 6; n++) cmd('h' + n, { label: 'Heading ' + n, icon: 'heading-' + n, key: 'Mod-Alt-' + n, run: () => setHeading(n) });
cmd('normal', { label: 'Normal text', icon: 'pilcrow', key: 'Mod-Alt-0', run: () => setHeading(0) });
cmd('ul', { label: 'Bulleted list', icon: 'list', key: 'Mod-Shift-8', run: () => toggleBlock('ul') });
cmd('ol', { label: 'Numbered list', icon: 'list-ordered', key: 'Mod-Shift-7', run: () => toggleBlock('ol') });
cmd('task', { label: 'Checklist', icon: 'list-checks', key: 'Mod-Shift-9', run: () => toggleBlock('task') });
cmd('quote', { label: 'Quote', icon: 'quote', key: "Mod-'", run: () => toggleBlock('quote') });
cmd('indent', { label: 'Increase indent', icon: 'indent-increase', key: 'Mod-]', run: () => { cm.execCommand('indentMore'); cm.focus(); } });
cmd('outdent', { label: 'Decrease indent', icon: 'indent-decrease', key: 'Mod-[', run: () => { cm.execCommand('indentLess'); cm.focus(); } });

cmd('link', { label: 'Link', icon: 'link', key: 'Mod-k', run: insertLink });
cmd('image', { label: 'Picture…', icon: 'image', run: () => $('#imageInput').click() });
cmd('imageUrl', { label: 'Picture from web address', icon: 'image-plus', run: () => openDialog({
  title: 'Insert picture from the web',
  body: '<div class="field"><label for="imgUrl">Picture address</label><input id="imgUrl" type="url" placeholder="https://example.com/photo.jpg"></div><div class="field"><label for="imgAlt">Description (for screen readers)</label><input id="imgAlt" type="text" placeholder="A short description"></div>',
  actions: [{ label: 'Cancel' }, { label: 'Insert', primary: true, run: (d) => { const u = $('#imgUrl', d).value.trim(); if (!u) { $('#imgUrl', d).focus(); return false; } setTimeout(() => insertInline(`![${$('#imgAlt', d).value.trim()}](${u})`), 0); } }],
  onOpen: (d) => setTimeout(() => $('#imgUrl', d).focus(), 30),
}) });
cmd('footnote', { label: 'Footnote', icon: 'footprints', key: isMac ? 'Mod-Alt-g' : 'Mod-Alt-f', run: insertFootnote });
cmd('table', { label: 'Table', icon: 'table', run: (anchor) => openTablePicker(anchor) });
cmd('codeBlock', { label: 'Code block', icon: 'square-code', key: 'Mod-Alt-c', run: () => {
  const s = cm.getSelection();
  if (!s) return insertBlock('```\n\n```', 3);
  const from = cm.getCursor('from'), to = cm.getCursor('to');
  const pre = from.ch > 0 ? '\n' : '', post = to.ch < cm.getLine(to.line).length ? '\n' : '';
  cm.replaceSelection(pre + '```\n' + s + '\n```' + post);
  cm.setCursor({ line: from.line + (pre ? 1 : 0), ch: 3 }); cm.focus();
} });
cmd('math', { label: 'Equation', icon: 'sigma', run: () => insertBlock('$$\nE = mc^2\n$$', 3, 11) });
cmd('diagram', { label: 'Diagram', icon: 'workflow', run: () => insertBlock('```mermaid\nflowchart LR\n  A[Draft] --> B{Review}\n  B -- Approved --> C[Publish]\n  B -- Changes --> A\n```', 11) });
cmd('callout', { label: 'Callout', icon: 'message-square-warning', run: (anchor) => openCalloutPicker(anchor) });
cmd('details', { label: 'Collapsible section', icon: 'chevrons-up-down', run: () => insertBlock('<details>\n<summary>Summary</summary>\n\nHidden content goes here.\n\n</details>', 19, 26) });
cmd('deflist', { label: 'Definition', icon: 'book-open-text', run: () => insertBlock('Term\n: Definition of the term.', 0, 4) });
cmd('hr', { label: 'Divider', icon: 'minus', run: () => insertBlock('---') });
cmd('toc', { label: 'Table of contents', icon: 'list-tree', run: () => insertBlock('[TOC]') });
cmd('date', { label: 'Today’s date', icon: 'calendar', run: () => insertInline(new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })) });
cmd('frontMatter', { label: 'Front matter', icon: 'file-text', run: insertFrontMatter });

const viewCmd = (v, label, icon) => cmd('view_' + v, { label, icon, checked: () => S.view === v, run: () => setView(v) });
viewCmd('editor', 'Editor only', 'pencil-line'); viewCmd('split', 'Editor and preview', 'columns-2'); viewCmd('preview', 'Preview only', 'eye');
cmd('cycleView', { label: 'Switch view', icon: 'columns-2', key: 'Mod-Shift-\\', global: true, run: () => setView({ split: 'preview', preview: 'editor', editor: 'split' }[S.view]) });
cmd('toggleRail', { label: 'Compact sidebar', icon: 'panel-left-close', key: 'Mod-Alt-s', global: true, checked: () => app.dataset.rail === 'on', run: () => { if (isNarrow()) return toggleOutline(); if (!S.outline) toggleOutline(true); setSideRail(!S.sideRail); } });
cmd('toggleOutline', { label: 'Sidebar', icon: 'panel-left', key: 'Mod-Alt-o', global: true, checked: () => app.dataset.outline === 'on' && app.dataset.rail !== 'on', run: () => toggleOutline() });
cmd('toggleSync', { label: 'Sync scrolling', icon: 'arrow-down-up', checked: () => S.sync, run: () => { S.sync = !S.sync; saveSettings(); refreshState(); if (S.sync) syncFromEditor(); } });
cmd('toggleFocus', { label: 'Focus mode', icon: 'focus', key: 'Mod-Shift-f', global: true, checked: () => S.focus, run: () => { S.focus = !S.focus; applyEditorPrefs(); toast(S.focus ? 'Focus mode on: other paragraphs are dimmed' : 'Focus mode off'); } });
cmd('toggleTypewriter', { label: 'Typewriter mode', icon: 'keyboard', checked: () => S.typewriter, run: () => { S.typewriter = !S.typewriter; applyEditorPrefs(); toast(S.typewriter ? 'Typewriter mode on: your line stays centered' : 'Typewriter mode off'); } });
cmd('toggleLineNumbers', { label: 'Editor line numbers', icon: 'list-ordered', checked: () => S.lineNumbers, run: () => { S.lineNumbers = !S.lineNumbers; applyEditorPrefs(); } });
cmd('toggleCodeLines', { label: 'Code line numbers', icon: 'list-ordered', checked: () => S.codeLines, run: () => { S.codeLines = !S.codeLines; rebuild(); } });
cmd('toggleWrap', { label: 'Word wrap', icon: 'wrap-text', checked: () => S.wrap, run: () => { S.wrap = !S.wrap; applyEditorPrefs(); } });
cmd('toggleRuler', { label: 'Ruler', icon: 'ruler', checked: () => S.ruler, run: () => { S.ruler = !S.ruler; applyPagePrefs(); } });
cmd('toggleGuides', { label: 'Page breaks', icon: 'scissors-line-dashed', checked: () => S.guides, run: () => { S.guides = !S.guides; applyPagePrefs(); } });
[['system', 'Match system', 'sun-moon'], ['light', 'Light', 'sun'], ['dark', 'Dark', 'moon']].forEach(([v, l, i]) => cmd('theme_' + v, { label: 'Appearance: ' + l, icon: i, checked: () => S.appTheme === v, run: () => { S.appTheme = v; saveSettings(); applyTheme(); } }));
cmd('zoomIn', { label: 'Zoom in', icon: 'zoom-in', key: 'Mod-Alt-=', global: true, run: () => setZoom(Math.round(scale * 100) + 10) });
cmd('zoomOut', { label: 'Zoom out', icon: 'zoom-out', key: 'Mod-Alt--', global: true, run: () => setZoom(Math.round(scale * 100) - 10) });
cmd('zoomFit', { label: 'Fit page width', icon: 'move-horizontal', checked: () => S.zoom === 'fit', run: () => setZoom('fit') });
cmd('zoom100', { label: 'Actual size (100%)', icon: 'scan', run: () => setZoom(100) });
cmd('fullscreen', { label: 'Full screen', icon: 'maximize-2', run: () => {
  const el = document.documentElement;
  if (document.fullscreenElement) document.exitFullscreen?.();
  else (el.requestFullscreen ? el.requestFullscreen() : Promise.reject()).catch(() => toast('Full screen is not available here.'));
} });
cmd('typographer', { label: 'Smart quotes & dashes', icon: 'quote', checked: () => S.typographer, run: () => { S.typographer = !S.typographer; rebuild(); } });
cmd('breaks', { label: 'Keep line breaks', icon: 'corner-down-left', checked: () => S.breaks, run: () => { S.breaks = !S.breaks; rebuild(); } });
cmd('toggleMath', { label: 'Math (LaTeX)', icon: 'sigma', checked: () => S.math, run: () => { S.math = !S.math; rebuild(); } });
cmd('toggleDiagrams', { label: 'Diagrams (Mermaid)', icon: 'workflow', checked: () => S.diagrams, run: () => { S.diagrams = !S.diagrams; rebuild(); } });

cmd('shortcuts', { label: 'Keyboard shortcuts', icon: 'keyboard', key: 'Mod-/', global: true, run: showShortcuts });
cmd('guide', { label: 'Markdown guide', icon: 'book-open-text', run: () => newDoc(WELCOME, 'Markdown guide') });
cmd('legal', { label: 'Terms & Privacy', icon: 'scale', run: openLegal });
cmd('about', { label: 'About Cowdrey.MD', icon: 'info', run: showAbout });
cmd('checkUpdates', { label: 'Check for updates…', icon: 'refresh-cw', hidden: () => APP_STORE || FROM_PLAY || (!TAURI && !ANDROID_APP), run: () => checkForUpdates(true) });
cmd('history', { label: 'Version history…', icon: 'history', key: 'Mod-Alt-y', global: true, run: showHistory });
cmd('wordCount', { label: 'Word count', icon: 'file-digit', key: 'Mod-Alt-w', global: true, run: showStats });

function rebuild() { saveSettings(); buildMd(); render(); refreshState(); }
// read-only hook for the automated tests: list and run commands like a menu click would
window.__cowdreyTest = Object.freeze({ commands: () => Object.keys(C), label: (id) => C[id] && C[id].label, hidden: (id) => !!(C[id] && C[id].hidden && C[id].hidden()), run: (id) => runCmd(id), settings: () => JSON.parse(JSON.stringify(S)) });
// With no document open, only commands that don't act on a document run.
const WORKS_WITHOUT_DOC = new Set(['newDoc', 'openFile', 'openRecent', 'pasteDoc', 'reopenTab', 'saveAll', 'guide', 'shortcuts', 'legal', 'about', 'checkUpdates', 'toggleOutline', 'toggleRail', 'fullscreen']);
function runCmd(id, anchor) { const c = C[id]; if (!c) return; closePopover(); if (isEmpty() && !WORKS_WITHOUT_DOC.has(id)) return; if (c.disabled && c.disabled() && !['undo', 'redo'].includes(id)) return; c.run(anchor); refreshState(); }

/* key handling */
const KEYMAP = {};
for (const c of Object.values(C)) if (c.key) KEYMAP[c.key.toLowerCase()] = c.id;
const codeKey = (e) => {
  // Use the character the layout produces (Dvorak, AZERTY…); fall back to the physical key when Option/Alt changed it.
  if (!e.altKey && /^[a-z0-9]$/i.test(e.key || '')) return e.key.toLowerCase();
  const c = e.code || '';
  if (c.startsWith('Key')) return c.slice(3).toLowerCase();
  if (c.startsWith('Digit')) return c.slice(5);
  return ({ Backslash: '\\', BracketLeft: '[', BracketRight: ']', Quote: "'", Period: '.', Comma: ',', Slash: '/', Equal: '=', Minus: '-', Semicolon: ';' })[c] || (e.key || '').toLowerCase();
};
document.addEventListener('keydown', (e) => {
  const mod = isMac ? e.metaKey : e.ctrlKey;
  if (!isMac && e.getModifierState && e.getModifierState('AltGraph')) return; // AltGr types characters, it is not a shortcut
  // Ctrl+Tab / Ctrl+Shift+Tab cycle tabs, and in the Mac app Cmd+1…9 pick one (browsers keep these for their own tabs).
  if (e.ctrlKey && !e.metaKey && !e.altKey && e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); cycleTab(e.shiftKey ? -1 : 1); return; }
  if (TAURI && mod && !e.altKey && !e.shiftKey && /^Digit[1-9]$/.test(e.code || '')) { e.preventDefault(); e.stopPropagation(); selectTab(+e.code.slice(5)); return; }
  if (!mod) { if (e.key === 'Escape' && !popover.hidden) { const a = popAnchor; closePopover(); a && a.focus(); } return; }
  const combo = ['mod', e.altKey && 'alt', e.shiftKey && 'shift', codeKey(e)].filter(Boolean).join('-');
  const id = KEYMAP[combo]; if (!id) return;
  const c = C[id];
  const t = e.target;
  const inEditor = !!(t.closest && t.closest('.CodeMirror'));
  const inField = !inEditor && t.matches && t.matches('input, textarea, select');
  if (!c.global && !inEditor) { if (inField) return; if (!document.activeElement || document.activeElement === document.body) { /* allow from body */ } else if (!t.closest('.ribbon, .app')) return; }
  if (c.hidden && c.hidden()) return;
  e.preventDefault(); e.stopPropagation();
  runCmd(id);
}, true);

/* ================================================================
   Menubar (Docs)
   ================================================================ */
const MENUS = [
  ['File', ['newDoc', 'openFile', 'openRecent', 'pasteDoc', '-', 'closeTab', 'closeOtherTabs', 'closeAllTabs', 'reopenTab', '-', 'saveNow', 'saveAs', 'saveCopy', 'saveAll', '-', 'duplicateDoc', 'renameDoc', 'moveDoc', 'revertDoc', 'revealFile', 'history', 'syncFolder', '-', 'saveMd', 'exportDocx', 'exportHtml', 'exportPdf', 'sharePdf', 'print', 'shareDoc', '-', 'copyRich', 'copyMd', 'copyHtml', '-', 'deleteDoc']],
  ['Edit', ['undo', 'redo', '-', 'selectAll', 'find', 'replace', '-', 'formatTable', 'clearFormat']],
  ['View', ['view_editor', 'view_split', 'view_preview', '-', 'toggleOutline', 'toggleRail', 'toggleRuler', 'toggleGuides', 'toggleLineNumbers', 'toggleCodeLines', 'toggleWrap', '-', 'toggleFocus', 'toggleTypewriter', 'toggleSync', '-', 'theme_system', 'theme_light', 'theme_dark', '-', 'zoomIn', 'zoomOut', 'zoomFit', 'zoom100', 'fullscreen', '-', 'nextTab', 'prevTab']],
  ['Insert', ['image', 'imageUrl', 'table', 'link', '-', 'codeBlock', 'math', 'diagram', 'callout', 'details', '-', 'footnote', 'deflist', 'hr', 'toc', 'date', 'frontMatter']],
  ['Format', ['bold', 'italic', 'underline', 'strike', 'highlight', 'code', 'sup', 'sub', '-', 'normal', 'h1', 'h2', 'h3', 'h4', '-', 'ul', 'ol', 'task', 'quote', 'indent', 'outdent', '-', 'clearFormat']],
  ['Tools', ['wordCount', 'formatTable', '-', 'typographer', 'breaks', 'toggleMath', 'toggleDiagrams']],
  ['Help', ['shortcuts', 'guide', 'legal', '-', 'checkUpdates', 'about']],
];
function menuHtml(ids) {
  return ids.filter((id) => id === '-' || !(C[id].hidden && C[id].hidden())).map((id) => {
    if (id === '-') return '<div class="msep"></div>';
    const c = C[id];
    const checked = c.checked ? c.checked() : null;
    const off = c.disabled && c.disabled();
    return `<button type="button" class="mi" role="${checked === null ? 'menuitem' : 'menuitemcheckbox'}"${checked === null ? '' : ` aria-checked="${checked}"`}${off ? ' disabled' : ''} data-cmd="${id}">${checked === null ? ic(c.icon) : checked ? `<span class="chk">${ic('check')}</span>` : '<span></span>'}<span>${esc(c.label)}</span><span class="k">${fmtKey(c.key || c.hint)}</span></button>`;
  }).join('').replace(/^(<div class="msep"><\/div>)+|(<div class="msep"><\/div>)+$/g, '').replace(/(<div class="msep"><\/div>){2,}/g, '<div class="msep"></div>');
}
function openMenu(btn) {
  const ids = MENUS[+btn.dataset.menu][1];
  openPopover(btn, menuHtml(ids), (e) => { const b = e.target.closest('[data-cmd]'); if (b) runCmd(b.dataset.cmd, btn); });
  popover.onmouseover = null;
}
$('#menubar').innerHTML = MENUS.map(([name], i) => `<button type="button" data-menu="${i}" aria-haspopup="menu" aria-expanded="false">${name}</button>`).join('');
$('#menubar').addEventListener('click', (e) => { const b = e.target.closest('[data-menu]'); if (b) openMenu(b); });
$('#menubar').addEventListener('mouseover', (e) => {
  const b = e.target.closest('[data-menu]');
  if (b && !popover.hidden && popAnchor && popAnchor.dataset.menu != null && popAnchor !== b) { closePopover(); openMenu(b); }
});
/* Share the app itself */
const APP_URL = 'https://bradcowdrey.com/cowdrey-md';
const MAC_URL = 'https://github.com/bradleycowdrey/cowdrey-md/releases/latest';
const SHARE_TEXT = 'Cowdrey.MD is a free Markdown editor by Bradley Cowdrey. Free. Forever.';
$('#shareAppBtn').addEventListener('click', (e) => {
  const canShare = NATIVE || (typeof navigator.share === 'function' && !inArtifact());
  openPopover(e.currentTarget, `<div class="mhead">Share Cowdrey.MD</div><p class="share-blurb" id="shareBlurb">${esc(SHARE_TEXT)} Pass it on to anyone who writes in Markdown.</p>
    ${canShare ? `<button type="button" class="mi" data-share="native">${ic('share')}<span>Share…</span><span></span></button>` : ''}
    <button type="button" class="mi" data-share="web">${ic('link')}<span>Copy link to the web app</span><span></span></button>
    ${APP_STORE ? '' : `<button type="button" class="mi" data-share="mac">${ic('laptop')}<span>Copy Mac download link</span><span></span></button>`}
    <button type="button" class="mi" data-share="message">${ic('message-square-text')}<span>Copy a message to send</span><span></span></button>`, (ev) => {
    const b = ev.target.closest('[data-share]'); if (!b) return;
    closePopover();
    const kind = b.dataset.share;
    if (kind === 'native') shareApp();
    if (kind === 'web') copyText(APP_URL, 'Link to Cowdrey.MD copied');
    // The Mac App Store build never points to a download from outside the App Store (Guideline 2.4.5).
    if (kind === 'mac' && !APP_STORE) copyText(MAC_URL, 'Mac download link copied');
    if (kind === 'message') copyText(`${SHARE_TEXT}\n\nUse it in your browser: ${APP_URL}` + (APP_STORE ? '' : `\nGet it for Mac: ${MAC_URL}`), 'Message copied, ready to paste');
  }, { alignRight: true, label: 'Share Cowdrey.MD', describedBy: 'shareBlurb' });
});
$('#exportBtn').addEventListener('click', (e) => {
  const ids = ['copyRich', 'copyMd', 'copyHtml', '-', 'saveMd', 'exportDocx', 'exportHtml', 'exportPdf', 'sharePdf', 'print', ...(TAURI ? ['-', 'shareDoc'] : [])];
  openPopover(e.currentTarget, '<div class="mhead">' + (TAURI ? 'Copy or export' : MOBILE_APP ? 'Copy or share' : 'Copy or download') + '</div>' + menuHtml(ids), (ev) => { const b = ev.target.closest('[data-cmd]'); if (b) runCmd(b.dataset.cmd); }, { alignRight: true });
});

/* table & callout pickers */
function openTablePicker(anchor) {
  anchor = anchor || $('[data-cmd="table"]') || $('#menubar');
  const cells = []; for (let r = 1; r <= 8; r++) for (let c = 1; c <= 10; c++) cells.push(`<button type="button" class="tp-cell" data-r="${r}" data-c="${c}" aria-label="${r} by ${c} table"></button>`);
  openPopover(anchor, `<div class="table-picker"><div class="mhead" style="padding-left:0">Insert table</div><div class="tp-grid">${cells.join('')}</div><div class="tp-label" id="tpLabel">Choose a size</div></div>`, (e) => {
    const b = e.target.closest('.tp-cell'); if (!b) return; closePopover(); makeTable(+b.dataset.r, +b.dataset.c);
  }, { noFocus: true });
  const hl = (b) => { if (!b) return; const r = +b.dataset.r, c = +b.dataset.c; $$('.tp-cell', popover).forEach((x) => x.classList.toggle('on', +x.dataset.r <= r && +x.dataset.c <= c)); $('#tpLabel').textContent = `${r} × ${c} table`; };
  popover.onmouseover = (e) => hl(e.target.closest('.tp-cell'));
  popover.addEventListener('focusin', (e) => hl(e.target.closest('.tp-cell')));
}
function openCalloutPicker(anchor) {
  anchor = anchor || $('#menubar');
  const icons = { note: 'info', tip: 'lightbulb', important: 'message-square-warning', warning: 'triangle-alert', caution: 'octagon-alert' };
  openPopover(anchor, '<div class="mhead">Callout type</div>' + Object.entries(CALLOUTS).map(([k, v]) => `<button type="button" class="mi" data-k="${k}">${ic(icons[k])}<span>${v}</span><span></span></button>`).join(''), (e) => {
    const b = e.target.closest('[data-k]'); if (!b) return; closePopover();
    const sel = cm.getSelection();
    const body = sel ? sel.split('\n').map((l) => '> ' + l).join('\n') : '> ';
    insertBlock(`> [!${b.dataset.k.toUpperCase()}]\n${body}`, sel ? undefined : 9 + b.dataset.k.length + 3);
  });
}

/* ================================================================
   Ribbon (Word)
   ================================================================ */
const rb = (id, kind = 'icon') => {
  const c = C[id];
  const tip = `${c.label}${c.key ? ` (${fmtKey(c.key)})` : ''}`;
  const pressed = c.checked ? ` aria-pressed="${!!c.checked()}"` : '';
  if (kind === 'big') return `<button type="button" class="rb big" data-cmd="${id}" title="${esc(tip)}"${pressed}>${ic(c.icon)}<span>${esc(c.short || c.label)}</span></button>`;
  if (kind === 'lbl') return `<button type="button" class="rb lbl" data-cmd="${id}" title="${esc(tip)}"${pressed}>${ic(c.icon)}<span>${esc(c.short || c.label)}</span></button>`;
  return `<button type="button" class="rb" data-cmd="${id}" title="${esc(tip)}" aria-label="${esc(c.label)}"${pressed}>${ic(c.icon)}</button>`;
};
const group = (label, inner) => `<div class="r-group"><div class="r-content">${inner}</div><div class="r-label">${label}</div></div>`;
const rows = (...rs) => `<div class="r-rows">${rs.map((r) => `<div class="r-row">${r}</div>`).join('')}</div>`;
const stack = (...xs) => `<div class="r-stack">${xs.join('')}</div>`;
C.image.short = 'Picture'; C.imageUrl.short = 'From web'; C.diagram.short = 'Diagram'; C.codeBlock.short = 'Code block';
C.math.short = 'Equation'; C.details.short = 'Collapsible'; C.toc.short = 'Contents'; C.date.short = 'Date';
C.frontMatter.short = 'Front matter'; C.view_editor.short = 'Editor'; C.view_split.short = 'Split'; C.view_preview.short = 'Preview';
C.toggleOutline.short = 'Sidebar'; C.toggleGuides.short = 'Page breaks'; C.toggleSync.short = 'Sync scroll';
C.typographer.short = 'Smart quotes'; C.breaks.short = 'Line breaks'; C.toggleMath.short = 'Math'; C.toggleDiagrams.short = 'Diagrams';
C.find.short = 'Find'; C.replace.short = 'Replace'; C.footnote.short = 'Footnote'; C.link.short = 'Link'; C.callout.short = 'Callout';
C.toggleFocus.short = 'Focus'; C.toggleTypewriter.short = 'Typewriter'; C.zoomFit.short = 'Page width'; C.zoom100.short = 'Actual size';
C.undo.short = 'Undo'; C.redo.short = 'Redo'; C.formatTable.short = 'Tidy table'; C.deflist.short = 'Definition'; C.wordCount.short = 'Word count';

const STYLE_CARDS = [
  ['normal', 'Normal', 'font-family:var(--font-serif);font-size:13px'],
  ['h1', 'Heading 1', 'font-weight:700;font-size:15.5px;letter-spacing:-.03em'],
  ['h2', 'Heading 2', 'font-weight:650;font-size:15px'],
  ['h3', 'Heading 3', 'font-weight:650;font-size:13.5px'],
  ['h4', 'Heading 4', 'font-weight:600;font-size:12.5px'],
  ['quote', 'Quote', 'font-family:var(--font-serif);font-style:italic;font-size:13px;color:var(--ink-2)'],
  ['codeBlock', 'Code', 'font-family:var(--font-mono);font-size:11.5px'],
];
const PAGE_STYLES = [
  ['cowdrey', 'Cowdrey', 'font-family:var(--font-serif)'],
  ['github', 'GitHub', 'font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;font-weight:600'],
  ['clearness', 'Clearness', 'font-family:Helvetica Neue,Helvetica,Arial,sans-serif;font-weight:300'],
  ['solarized', 'Solarized', 'font-family:var(--font-ui);color:var(--sol-head)'],
  ['manuscript', 'Manuscript', 'font-family:var(--font-times)'],
];
const RIBBON = {
  home: () =>
    group('Undo', stack(rb('undo', 'lbl'), rb('redo', 'lbl'))) +
    group('Font', rows(rb('bold') + rb('italic') + rb('underline') + rb('strike') + rb('highlight'), rb('code') + rb('sup') + rb('sub') + rb('clearFormat'))) +
    group('Paragraph', rows(rb('ul') + rb('ol') + rb('task') + rb('outdent') + rb('indent'), rb('quote') + rb('hr') + rb('link') + rb('formatTable'))) +
    group('Styles', `<div class="gallery" id="styleGallery">${STYLE_CARDS.map(([id, n, st]) => `<button type="button" class="g-card" data-style="${id}" title="${esc(C[id].label)}${C[id].key ? ' (' + fmtKey(C[id].key) + ')' : ''}"><span class="s" style="${st}">AaBbCc</span><span class="n">${n}</span></button>`).join('')}</div>`) +
    group('Editing', stack(rb('find', 'lbl'), rb('replace', 'lbl'))),
  insert: () =>
    group('Tables', `<button type="button" class="rb big" data-cmd="table" title="Insert a table">${ic('table')}<span>Table ▾</span></button>`) +
    group('Pictures', rb('image', 'big') + stack(rb('imageUrl', 'lbl'), rb('diagram', 'lbl'))) +
    group('Links', stack(rb('link', 'lbl'), rb('footnote', 'lbl'))) +
    group('Blocks', rows(rb('codeBlock', 'lbl') + rb('math', 'lbl'), rb('callout', 'lbl') + rb('details', 'lbl'))) +
    group('Text', rows(rb('toc', 'lbl') + rb('date', 'lbl'), rb('deflist', 'lbl') + rb('hr', 'lbl'))) +
    group('Document', stack(rb('frontMatter', 'lbl'), rb('wordCount', 'lbl'))),
  layout: () =>
    group('Page style', `<div class="gallery">${PAGE_STYLES.map(([id, n, st]) => `<button type="button" class="g-card page-style" data-pagestyle="${id}" aria-pressed="${S.pageStyle === id}"><span class="s" style="${st}">Aa</span><span class="n">${n}</span></button>`).join('')}</div>`) +
    group('Page setup', rows(
      `<span class="seg-label">Size</span><div class="seg" data-seg="pageSize">${Object.entries(PAGES).map(([k, v]) => `<button type="button" data-v="${k}" aria-pressed="${S.pageSize === k}">${v.label}</button>`).join('')}</div>`,
      `<span class="seg-label">Margins</span><div class="seg" data-seg="margins">${['narrow', 'normal', 'wide'].map((k) => `<button type="button" data-v="${k}" aria-pressed="${S.margins === k}">${k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</div>`)) +
    group('Markdown', rows(rb('typographer', 'lbl') + rb('breaks', 'lbl'), rb('toggleMath', 'lbl') + rb('toggleDiagrams', 'lbl'))),
  view: () =>
    group('Views', rb('view_editor', 'big') + rb('view_split', 'big') + rb('view_preview', 'big')) +
    group('Show', rows(rb('toggleOutline', 'lbl') + rb('toggleRuler', 'lbl') + rb('toggleGuides', 'lbl'), rb('toggleLineNumbers', 'lbl') + rb('toggleCodeLines', 'lbl') + rb('toggleWrap', 'lbl'))) +
    group('Writing', rows(rb('toggleFocus', 'lbl') + rb('toggleTypewriter', 'lbl'), rb('toggleSync', 'lbl') + rb('fullscreen', 'lbl'))) +
    group('Editor', rows(
      `<label class="seg-label" for="edTheme">Theme</label><select class="sel" id="edTheme">${[['auto', 'Match app'], ['night', 'MacDown Night'], ['day', 'Day'], ['sol-dark', 'Solarized Dark'], ['sol-light', 'Solarized Light']].map(([v, l]) => `<option value="${v}"${S.edTheme === v ? ' selected' : ''}>${l}</option>`).join('')}</select>`,
      `<span class="seg-label">Text size</span><button type="button" class="rb" data-edsize="-1" title="Smaller editor text" aria-label="Smaller editor text">${ic('a-arrow-down')}</button><span class="sb-item" id="edSizeLbl" style="min-width:34px;text-align:center">${S.edSize}px</span><button type="button" class="rb" data-edsize="1" title="Larger editor text" aria-label="Larger editor text">${ic('a-arrow-up')}</button>`)) +
    group('Zoom', stack(rb('zoomFit', 'lbl'), rb('zoom100', 'lbl')) + stack(rb('zoomIn'), rb('zoomOut'))),
};
const TABS = [['home', 'Home'], ['insert', 'Insert'], ['layout', 'Layout'], ['view', 'View']];
function renderRibbonTabs() {
  $('#ribbonTabs').innerHTML = TABS.map(([k, l]) => { const on = S.ribbonTab === k; return `<button type="button" role="tab" id="rtab-${k}" data-tab="${k}" aria-controls="ribbonBody" aria-selected="${on && !S.ribbonCollapsed}" tabindex="${on ? 0 : -1}">${l}</button>`; }).join('') +
    `<span class="spacer"></span><button type="button" class="collapse" id="ribbonToggle" title="${S.ribbonCollapsed ? 'Show the ribbon' : 'Collapse the ribbon'}" aria-label="${S.ribbonCollapsed ? 'Show the ribbon' : 'Collapse the ribbon'}">${ic(S.ribbonCollapsed ? 'chevron-down' : 'chevron-up')}</button>`;
}
function focusKey(el) {
  if (!el || !el.closest || !el.closest('#ribbon')) return null;
  for (const a of ['data-tab', 'data-pagestyle', 'data-style', 'data-cmd', 'data-edsize']) if (el.hasAttribute(a)) return `[${a}="${el.getAttribute(a)}"]`;
  if (el.closest('.seg')) return `.seg[data-seg="${el.parentElement.dataset.seg}"] [data-v="${el.dataset.v}"]`;
  if (el.id) return '#' + el.id;
  return null;
}
function renderRibbon() {
  const keep = focusKey(document.activeElement);
  renderRibbonTabs();
  $('#ribbon').classList.toggle('collapsed', S.ribbonCollapsed);
  $('#ribbonBody').innerHTML = `<div class="ribbon-panel" role="tabpanel" aria-labelledby="rtab-${S.ribbonTab}">${RIBBON[S.ribbonTab]()}</div>`;
  refreshIcons(); updateStyleGallery(); updateRibbonOverflow(); placeFindbar(); syncDisabled();
  if (keep) { const el = $('#ribbon').querySelector(keep); el && el.focus({ preventScroll: true }); }
}
function updateRibbonOverflow() {
  const b = $('#ribbonBody'); b.classList.toggle('overflow', b.scrollWidth > b.clientWidth + 2 && b.scrollLeft + b.clientWidth < b.scrollWidth - 2);
}
$('#ribbonBody').addEventListener('scroll', updateRibbonOverflow, { passive: true });
window.addEventListener('resize', debounce(updateRibbonOverflow, 100));
$('#ribbonTabs').addEventListener('keydown', (e) => {
  const t = e.target.closest('[data-tab]'); if (!t) return;
  const keys = TABS.map(([k]) => k), i = keys.indexOf(t.dataset.tab);
  const j = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: keys.length - 1 }[e.key];
  if (j === undefined) return;
  e.preventDefault();
  S.ribbonTab = keys[(j + keys.length) % keys.length]; S.ribbonCollapsed = false; saveSettings(); renderRibbon();
  $(`[data-tab="${S.ribbonTab}"]`).focus();
});
$('#ribbonTabs').addEventListener('click', (e) => {
  if (e.target.closest('#ribbonToggle')) { S.ribbonCollapsed = !S.ribbonCollapsed; saveSettings(); renderRibbon(); return; }
  const t = e.target.closest('[data-tab]'); if (!t) return;
  if (S.ribbonTab === t.dataset.tab && !S.ribbonCollapsed) return;
  S.ribbonTab = t.dataset.tab; S.ribbonCollapsed = false; saveSettings(); renderRibbon();
});
$('#ribbonTabs').addEventListener('dblclick', (e) => { if (e.target.closest('[data-tab]')) { S.ribbonCollapsed = !S.ribbonCollapsed; saveSettings(); renderRibbon(); } });
$('#ribbonBody').addEventListener('click', (e) => {
  const c = e.target.closest('[data-cmd]'); if (c) { runCmd(c.dataset.cmd, c); return; }
  const s = e.target.closest('[data-style]'); if (s) { runCmd(s.dataset.style); return; }
  const p = e.target.closest('[data-pagestyle]'); if (p) { S.pageStyle = p.dataset.pagestyle; applyPagePrefs(); renderRibbon(); return; }
  const sg = e.target.closest('.seg button'); if (sg) { S[sg.parentElement.dataset.seg] = sg.dataset.v; applyPagePrefs(); renderRibbon(); return; }
  const es = e.target.closest('[data-edsize]'); if (es) { S.edSize = clamp(S.edSize + +es.dataset.edsize, 11, 24); applyEditorPrefs(); $('#edSizeLbl').textContent = S.edSize + 'px'; }
});
$('#ribbonBody').addEventListener('change', (e) => { if (e.target.id === 'edTheme') { S.edTheme = e.target.value; applyEditorPrefs(); } });
$('#ribbonBody').addEventListener('mousedown', (e) => { if (e.target.closest('.rb, .g-card') && !e.target.closest('select')) e.preventDefault(); });

function currentStyle() {
  const l = cm.getLine(cm.getCursor().line) || '';
  const h = /^(#{1,6})\s/.exec(l); if (h) return 'h' + h[1].length;
  if (/^\s*>/.test(l)) return 'quote';
  const tok = cm.getTokenAt(cm.getCursor(), true);
  if (tok && tok.state && (tok.state.base?.fencedEndRE || tok.state.base?.localMode || tok.state.fencedEndRE)) return 'codeBlock';
  return 'normal';
}
function updateStyleGallery() {
  const g = $('#styleGallery'); if (!g) return;
  const s = currentStyle();
  $$('.g-card', g).forEach((b) => b.setAttribute('aria-pressed', b.dataset.style === s));
}
// Buttons for commands that can't run right now (Undo with nothing to undo…) are greyed out instead of ignoring a press.
function syncDisabled() {
  $$('#ribbonBody [data-cmd], #mBar [data-cmd]').forEach((b) => { const c = C[b.dataset.cmd]; if (c && c.disabled) b.disabled = !!c.disabled(); });
}
cm.on('changes', debounce(syncDisabled, 60));
function refreshState() {
  syncDisabled();
  $$('[data-cmd]').forEach((b) => { const c = C[b.dataset.cmd]; if (c && c.checked && b.classList.contains('rb')) b.setAttribute('aria-pressed', !!c.checked()); });
  $$('#sbViews button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.view === S.view));
  updateNativeMenu();
}

/* Mac menu bar: built from the same MENUS and commands as the in-app menus, so the two always match. */
const ACCEL_KEYS = { '\\': 'Backslash', "'": 'Quote', '.': 'Period', ',': 'Comma', '/': 'Slash', '[': 'BracketLeft', ']': 'BracketRight', '=': 'Equal', '-': 'Minus' };
function toAccelerator(k) {
  const m = k && /^(Mod-)?(Alt-)?(Shift-)?(.+)$/.exec(k);
  if (!m) return null;
  return [m[1] && 'CmdOrCtrl', m[2] && 'Alt', m[3] && 'Shift', ACCEL_KEYS[m[4]] || m[4].toUpperCase()].filter(Boolean).join('+');
}
function nativeMenuSpec() {
  const usedAccels = new Set();
  return MENUS.map(([title, ids]) => {
    const items = [];
    for (const id of ids) {
      if (id === '-') { if (items.length && items[items.length - 1].kind !== 'sep') items.push({ kind: 'sep' }); continue; }
      if (title === 'Help' && (id === 'about' || id === 'checkUpdates')) continue; // these live in the Cowdrey.MD app menu
      const c = C[id];
      if (!c || (c.hidden && c.hidden())) continue;
      if (id === 'undo' || id === 'redo' || id === 'selectAll') { items.push({ kind: 'native', role: id === 'selectAll' ? 'select_all' : id }); if (id === 'redo') items.push({ kind: 'sep' }, { kind: 'native', role: 'cut' }, { kind: 'native', role: 'copy' }, { kind: 'native', role: 'paste' }); continue; }
      let accel = toAccelerator(c.key || c.hint);
      if (accel && usedAccels.has(accel)) accel = null; // a shortcut belongs to one menu item
      if (accel) usedAccels.add(accel);
      items.push({ kind: 'item', id: 'cmd:' + id, label: c.label, accel, checked: c.checked ? !!c.checked() : null, enabled: !(c.disabled && c.disabled()) });
    }
    while (items.length && items[items.length - 1].kind === 'sep') items.pop();
    return { title, items };
  });
}
let lastMenuJson = '';
const updateNativeMenu = debounce(() => {
  if (!TAURI || isWindows) return; // Windows: the in-app menus are the menu bar, so there is no second one above them
  const spec = nativeMenuSpec(), json = JSON.stringify(spec);
  if (json === lastMenuJson) return;
  lastMenuJson = json;
  TAURI.core.invoke('set_menu', { menus: spec }).catch(() => { lastMenuJson = ''; });
}, 80);

/* ================================================================
   Preferences → UI
   ================================================================ */
// Switching between writing and reading keeps your place: the page opens at the paragraph you were editing,
// and the editor at the paragraph you were reading, each at the same height on the screen.
function editorPlace() {
  const info = cm.getScrollInfo(), cur = cm.getCursor();
  const cy = cm.heightAtLine(cur.line, 'local');
  if (cy >= info.top - 2 && cy <= info.top + info.clientHeight - 24) return { line: cur.line, frac: (cy - info.top) / info.clientHeight, cursor: true };
  const line = cm.lineAtHeight(info.top + 4, 'local');
  return { line, frac: Math.max(0, (cm.heightAtLine(line, 'local') - info.top) / info.clientHeight) };
}
function previewPlace() {
  buildLineMap();
  if (lineMap.length < 2) return null;
  const ls = lineMap.map(([l]) => l), ys = lineMap.map(([, y]) => y);
  // the first block whose top is on screen, or the block the top of the screen is in
  let i = ys.findIndex((y) => y >= canvas.scrollTop - 2);
  if (i < 0) i = ys.length - 1;
  if (i > 0 && ys[i] > canvas.scrollTop + canvas.clientHeight * 0.5) i--;
  return { line: ls[i], frac: Math.max(0, (ys[i] - canvas.scrollTop) / canvas.clientHeight) };
}
function showPreviewAt(place) {
  buildLineMap();
  if (lineMap.length < 2) return;
  const ls = lineMap.map(([l]) => l), ys = lineMap.map(([, y]) => y);
  let i = 0; while (i < ls.length - 1 && ls[i + 1] <= place.line) i++; // the block that holds the line
  const maxP = canvas.scrollHeight - canvas.clientHeight;
  canvas.scrollTop = clamp(ys[i] - place.frac * canvas.clientHeight, 0, maxP);
}
function showEditorAt(place) {
  const info = cm.getScrollInfo();
  if (!place.cursor) cm.setCursor({ line: place.line, ch: 0 }, null, { scroll: false });
  cm.scrollTo(null, Math.max(0, cm.heightAtLine(place.line, 'local') - place.frac * info.clientHeight));
}
function setView(v) {
  const from = app.dataset.view;
  let place = null;
  if (cur() && !isEmpty() && from !== v) {
    if (v === 'preview' && from === 'editor') { place = editorPlace(); render(); }
    else if (v === 'editor' && from === 'preview') place = previewPlace();
  }
  S.view = v; app.dataset.view = v; saveSettings(); refreshState();
  let placedAt = null;
  if (place && v === 'editor') { cm.refresh(); showEditorAt(place); placedAt = cm.getCursor(); }
  requestAnimationFrame(() => {
    cm.refresh(); sizePage(); buildLineMap();
    if (v === 'split' && S.sync) syncFromEditor();
    if (place && v === 'preview') {
      showPreviewAt(place);
      // Pictures, equations and diagrams can change the page's height as they finish; follow them unless you've scrolled.
      let set = canvas.scrollTop;
      for (const ms of [250, 800]) setTimeout(() => { if (Math.abs(canvas.scrollTop - set) < 2 && app.dataset.view === 'preview') { showPreviewAt(place); set = canvas.scrollTop; } }, ms);
    }
    // again once laid out, unless something has moved the cursor since (double-tapping a paragraph to edit it)
    if (place && v === 'editor' && placedAt && cm.getCursor().line === placedAt.line && cm.getCursor().ch === placedAt.ch) showEditorAt(place);
  });
  if (v !== 'preview') cm.focus();
}
/* Sidebar layout by window size:
   wide (over 1180px): docked, full or compact strip, as the user set it
   tablet (761-1180px): compact strip; expanding opens it over the page
   phone (760px and under): hidden; the title-bar button opens it over the page */
let overlayOpen = false;
const isNarrow = () => window.innerWidth <= 1180, isPhone = () => window.innerWidth <= 760;
function applySidebarMode() {
  let outline, rail, overlay = false;
  if (!isNarrow()) { outline = S.outline; rail = S.sideRail; overlayOpen = false; }
  else if (overlayOpen) { outline = true; rail = false; overlay = true; }
  else { outline = !isPhone(); rail = true; }
  app.dataset.outline = outline ? 'on' : 'off';
  app.dataset.rail = rail ? 'on' : 'off';
  app.dataset.overlay = overlay ? 'on' : 'off';
  $('#sideToggle')?.setAttribute('aria-expanded', overlay);
}
function toggleOutline(force) {
  if (isNarrow()) overlayOpen = force === undefined ? !overlayOpen : force;
  else { S.outline = force === undefined ? !S.outline : force; saveSettings(); }
  applySidebarMode(); refreshState();
  requestAnimationFrame(() => { cm.refresh(); sizePage(); });
}
document.addEventListener('pointerdown', (e) => {
  if (app.dataset.overlay === 'on' && !e.target.closest('#sidebar, #sideToggle, #popover, #dialog, [data-m="docs"], [data-m="outline"], #mSheet')) toggleOutline(false);
}, true);
for (const q of ['(max-width: 1180px)', '(max-width: 760px)']) {
  matchMedia(q).addEventListener?.('change', () => { overlayOpen = false; applySidebarMode(); requestAnimationFrame(() => { cm.refresh(); sizePage(); buildLineMap(); updateRibbonOverflow(); }); });
}
// The centred editor column must start after the line-number gutter, whose width grows with the line count.
function syncGutterWidth() { editorPane.style.setProperty('--cm-gutter', (S.lineNumbers ? cm.getGutterElement().offsetWidth : 0) + 'px'); }
cm.on('update', () => { if (S.lineNumbers) syncGutterWidth(); });
function applyEditorPrefs() {
  cm.setOption('lineNumbers', S.lineNumbers);
  syncGutterWidth();
  cm.setOption('lineWrapping', S.wrap);
  editorPane.dataset.ed = S.edTheme;
  editorPane.style.setProperty('--ed-size', S.edSize + 'px');
  editorPane.classList.toggle('focus-mode', S.focus);
  editorPane.classList.toggle('typewriter', S.typewriter);
  updateFocus(); saveSettings(); refreshState();
  requestAnimationFrame(() => { cm.refresh(); typewriterScroll(); buildLineMap(); });
}
function applyPagePrefs() {
  page.className = 'page style-' + S.pageStyle;
  app.dataset.ruler = S.ruler ? 'on' : 'off';
  saveSettings(); refreshState();
  requestAnimationFrame(() => { sizePage(); buildLineMap(); });
}

/* app theme */
const initialTheme = document.documentElement.getAttribute('data-theme');
function applyTheme() {
  const root = document.documentElement;
  if (S.appTheme === 'system') { if (initialTheme) root.setAttribute('data-theme', initialTheme); else root.removeAttribute('data-theme'); }
  else root.setAttribute('data-theme', S.appTheme);
  const meta = { system: ['sun-moon', 'Theme: match system'], light: ['sun', 'Theme: light'], dark: ['moon', 'Theme: dark'] }[S.appTheme];
  $('#themeBtn').innerHTML = ic(meta[0]); $('#themeBtn').title = meta[1]; $('#themeBtn').setAttribute('aria-label', meta[1] + '. Change theme'); refreshIcons();
  mermaidTheme = null; requestAnimationFrame(() => { renderMermaid(); drawRuler(); });
}
$('#themeBtn').onclick = () => { S.appTheme = { system: 'light', light: 'dark', dark: 'system' }[S.appTheme]; saveSettings(); applyTheme(); toast($('#themeBtn').title); };
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { mermaidTheme = null; renderMermaid(); drawRuler(); });

/* divider */
(() => {
  const d = $('#divider'), panes = $('#panes');
  const apply = () => {
    editorPane.style.flexBasis = (S.split * 100).toFixed(2) + '%';
    d.setAttribute('aria-valuemin', '20'); d.setAttribute('aria-valuemax', '80'); d.setAttribute('aria-valuenow', Math.round(S.split * 100)); d.setAttribute('aria-controls', 'editorPane');
  };
  apply();
  d.addEventListener('pointerdown', (e) => {
    d.setPointerCapture(e.pointerId); d.classList.add('drag');
    const r = panes.getBoundingClientRect();
    const move = (ev) => { S.split = clamp((ev.clientX - r.left) / r.width, 0.2, 0.8); apply(); };
    const up = () => { d.classList.remove('drag'); d.removeEventListener('pointermove', move); saveSettings(); cm.refresh(); buildLineMap(); };
    d.addEventListener('pointermove', move); d.addEventListener('pointerup', up, { once: true });
  });
  d.addEventListener('dblclick', () => { S.split = 0.5; apply(); saveSettings(); cm.refresh(); });
  d.addEventListener('keydown', (e) => {
    const v = { ArrowLeft: S.split - 0.03, ArrowRight: S.split + 0.03, Home: 0.2, End: 0.8, Enter: 0.5 }[e.key];
    if (v === undefined) return;
    e.preventDefault(); S.split = clamp(v, 0.2, 0.8); apply(); saveSettings(); cm.refresh();
  });
})();

/* status bar */
$('#sbViews').addEventListener('click', (e) => { const b = e.target.closest('[data-view]'); if (b) setView(b.dataset.view); });
$('#sbWords').onclick = showStats;
$('#zoomRange').addEventListener('input', (e) => setZoom(+e.target.value));
$('#zoomInBtn').onclick = () => setZoom(Math.round(scale * 100) + 10);
$('#zoomOutBtn').onclick = () => setZoom(Math.round(scale * 100) - 10);
$('#zoomPct').onclick = () => setZoom('fit');
canvas.addEventListener('wheel', (e) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); setZoom(Math.round(scale * 100) + (e.deltaY < 0 ? 10 : -10)); } }, { passive: false });

/* sidebar & generic data-cmd buttons */
$('#sidebar').addEventListener('click', (e) => {
  const r = e.target.closest('.rail-btn[data-rail]');
  if (r) { setSideRail(false); if (r.dataset.rail !== 'expand') setSideTab(r.dataset.rail); return; }
  const b = e.target.closest('[data-cmd]'); if (b) runCmd(b.dataset.cmd, b);
});
$('#sideCollapse').addEventListener('click', () => setSideRail(true));
$('#sideToggle').addEventListener('click', () => toggleOutline());
function applySidebar() {
  applySidebarMode();
  $('#sidebar').style.setProperty('--side-w', clamp(S.sideWidth, 180, 440) + 'px');
  $('#sideResize').setAttribute('aria-valuenow', clamp(S.sideWidth, 180, 440));
  $('#sideCollapse').setAttribute('aria-expanded', 'true'); $('[data-rail="expand"]').setAttribute('aria-expanded', 'false');
}
function setSideRail(on) {
  if (isNarrow()) overlayOpen = !on; else { S.sideRail = on; saveSettings(); }
  applySidebar(); refreshState();
  requestAnimationFrame(() => { cm.refresh(); sizePage(); buildLineMap(); });
  (on ? $('[data-rail="expand"]') : $('#sideCollapse'))?.focus({ preventScroll: true });
}
(() => {
  const h = $('#sideResize');
  const set = (w) => { S.sideWidth = clamp(Math.round(w), 180, 440); applySidebar(); };
  h.setAttribute('aria-valuemin', '180'); h.setAttribute('aria-valuemax', '440'); h.setAttribute('aria-controls', 'sidebar');
  const done = () => { saveSettings(); cm.refresh(); sizePage(); buildLineMap(); };
  h.addEventListener('pointerdown', (e) => {
    e.preventDefault(); h.setPointerCapture(e.pointerId); h.classList.add('drag');
    const left = $('#sidebar').getBoundingClientRect().left;
    const move = (ev) => set(ev.clientX - left);
    h.addEventListener('pointermove', move);
    h.addEventListener('pointerup', () => { h.classList.remove('drag'); h.removeEventListener('pointermove', move); done(); }, { once: true });
  });
  h.addEventListener('dblclick', () => { set(248); done(); });
  h.addEventListener('keydown', (e) => {
    const v = { ArrowLeft: S.sideWidth - 16, ArrowRight: S.sideWidth + 16, Home: 180, End: 440, Enter: 248 }[e.key];
    if (v === undefined) return;
    e.preventDefault(); set(v); done();
  });
})();
$('#docTabs').addEventListener('click', (e) => { const b = e.target.closest('.new-tab'); if (b) runCmd('newDoc'); });

/* preview interactions */
preview.addEventListener('click', (e) => {
  const cb = e.target.closest('.task-check');
  if (cb) {
    const line = +cb.getAttribute('data-task-line');
    const text = cm.getLine(line);
    if (text != null) {
      const m = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/.exec(text);
      if (m) cm.replaceRange(m[2] === ' ' ? 'x' : ' ', { line, ch: m[1].length }, { line, ch: m[1].length + 1 });
    }
    return;
  }
  const copy = e.target.closest('.copy-code');
  if (copy) { const code = copy.closest('.code-block').querySelector('code').textContent; copyText(code, 'Code copied'); return; }
  const link = e.target.closest('a[href]');
  if (link && !TAURI) {
    const href = link.getAttribute('href');
    if (!href.startsWith('#') && !/^(https?:|mailto:|tel:)/i.test(href)) { e.preventDefault(); toast('Links to other files open in the Mac app. Here, only web links and links within this page work.'); return; }
  }
  const a = e.target.closest('a[href^="#"]');
  if (a) {
    e.preventDefault();
    const id = decodeURIComponent(a.getAttribute('href').slice(1));
    const t = id && (preview.querySelector('#' + CSS.escape(id)) || preview.querySelector('#u-' + CSS.escape(id)) || preview.querySelector('#h-' + CSS.escape(id)));
    if (t) { canvas.scrollTop += t.getBoundingClientRect().top - canvas.getBoundingClientRect().top - 20; }
  }
});
preview.addEventListener('dblclick', (e) => {
  if (S.view === 'preview') return;
  const el = e.target.closest('[data-line]'); if (!el) return;
  const line = +el.getAttribute('data-line');
  cm.focus(); cm.setCursor({ line, ch: 0 }); lockSync('preview');
  cm.scrollIntoView({ line, ch: 0 }, cm.getScrollInfo().clientHeight / 3);
});

/* ================================================================
   Dialog content
   ================================================================ */
function showShortcuts() {
  const groups = [
    ['Text', ['bold', 'italic', 'underline', 'strike', 'highlight', 'code', 'sup', 'sub', 'clearFormat', 'link']],
    ['Paragraph', ['normal', 'h1', 'h2', 'h3', 'ul', 'ol', 'task', 'quote', 'indent', 'outdent', 'codeBlock', 'footnote', 'formatTable']],
    ['Document', ['newDoc', 'openFile', 'saveNow', 'copyRich', 'find', 'replace', 'wordCount', 'print']],
    ['View', ['cycleView', 'toggleOutline', 'toggleFocus', 'zoomIn', 'zoomOut', 'shortcuts']],
  ];
  openDialog({
    title: 'Keyboard shortcuts',
    body: `<div class="keys">${groups.map(([g, ids]) => `<h3>${g}</h3>` + ids.filter((id) => C[id].key && !(C[id].hidden && C[id].hidden())).map((id) => `<div>${esc(C[id].label)}</div><div><kbd class="k">${fmtKey(C[id].key)}</kbd></div>`).join('')).join('')}
      <h3>Editor</h3><div>Continue a list</div><div><kbd class="k">Enter</kbd></div><div>Indent a list item</div><div><kbd class="k">Tab</kbd></div>
      <div>Jump from preview to source</div><div><kbd class="k">Double-click</kbd></div></div>`,
    actions: [{ label: 'Done', primary: true }],
  });
}
const LEGAL_URL = 'https://bradcowdrey.com/legal';
function openLegal() { openExternal(LEGAL_URL); }
// Terms: asked on first launch, and again whenever TERMS.md changes, but at most once every 30 days.
// The newest known version is either the one built into the app (build.py) or the one on GitHub,
// which bradcowdrey.com/legal also shows, fetched at most once a day. Agreeing stores its fingerprint.
const TERMS_BUILT = { hash: '__TERMS_HASH__', date: '__TERMS_DATE__' };
const TERMS_SOURCE = 'https://raw.githubusercontent.com/bradleycowdrey/cowdrey-md/main/TERMS.md';
const TERMS_GAP = 30 * 864e5; // at most one request to agree a month
function termsHash(text) {
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(text.replace(/\r\n/g, '\n').trim())) h = Math.imul(h ^ b, 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}
const termsDate = (t) => (/Last updated:\s*([^·\n]+?)\s*(?:·|$)/m.exec(t) || [, ''])[1];
async function latestTerms() {
  let net = store.get(KEY + ':termsLatest', null);
  if (!net || Date.now() - (net.at || 0) > 864e5) {
    try {
      const r = await fetch(TERMS_SOURCE, { cache: 'no-store', signal: AbortSignal.timeout ? AbortSignal.timeout(5000) : undefined });
      if (r.ok) { const t = await r.text(); if (/^# Terms of Use/.test(t)) { net = { hash: termsHash(t), date: termsDate(t), at: Date.now() }; store.set(KEY + ':termsLatest', net); } }
    } catch {} // offline: use what we know
  }
  // The newer of the two; on the same date, GitHub's copy (it may have been corrected that day).
  if (!net || !net.hash) return TERMS_BUILT;
  const t = (d) => Date.parse(d) || 0;
  return t(TERMS_BUILT.date) > t(net.date) ? TERMS_BUILT : net;
}
let termsAsking = false;
async function askTerms() {
  if (termsAsking) return;
  const agreed = store.get(KEY + ':terms', null);
  if (!agreed) { termsAsking = true; return termsDialog(false); } // first launch: always, and right away
  const latest = await latestTerms();
  if (agreed === latest.hash) return;
  if (Date.now() - (store.get(KEY + ':termsAskedAt', 0) || 0) < TERMS_GAP) return; // asked within the last month
  termsAsking = true; termsDialog(true, latest);
}
function termsDialog(updated, latest) {
  store.set(KEY + ':termsAskedAt', Date.now());
  const link = `<a href="${LEGAL_URL}" target="_blank" rel="noopener">Terms of Use and Privacy</a>`;
  openDialog({
    title: updated ? 'Updated Terms of Use and Privacy' : 'Terms of Use and Privacy',
    body: updated
      ? `<p>The ${link} changed${latest && latest.date ? ` on ${esc(latest.date)}` : ''}. Please read them and choose <b>I agree</b> to keep using Cowdrey.MD.</p>
        <p>Cowdrey.MD is still free and provided as is, and your documents still stay on your device. Continuing to use Cowdrey.MD means you accept the updated terms.</p>`
      : `<p>Cowdrey.MD is free and provided as is, without warranty. You use it at your own risk, and you are responsible for keeping copies of your work.</p>
        <p>Your documents stay on your device. By choosing <b>I agree</b> and using Cowdrey.MD, you agree to the ${link}.</p>`,
    actions: [{ label: 'Read the terms', run: () => { openLegal(); return false; } },
      { label: 'I agree', primary: true, run: async () => { store.set(KEY + ':terms', (latest || await latestTerms()).hash); termsAsking = false; } }],
  });
  dialog.addEventListener('close', () => { termsAsking = false; }, { once: true });
}
async function showAbout() {
  let version = '';
  if (NATIVE) { try { version = ' ' + await NATIVE.app.getVersion(); } catch {} }
  openDialog({
    title: 'About Cowdrey.MD',
    body: `<div class="about-mark"><span class="logo-mark"><img class="app-icon" src="__APP_ICON__" width="64" height="64" alt="Cowdrey.MD icon"><span class="tm" aria-hidden="true">™</span></span><div><b>Cowdrey.MD${esc(version)}</b>by Bradley Cowdrey · <a href="https://bradcowdrey.com" target="_blank" rel="noopener">bradcowdrey.com</a></div></div>
      <p>A Markdown editor with MacDown’s side-by-side writing, a Docs-style page and menus, and a Word-style ribbon, ruler and status bar.</p>
      <p>Supports GitHub Flavored Markdown, tables, task lists, footnotes, callouts, LaTeX math, Mermaid diagrams, emoji, front matter and highlighted code.</p>
      <p>Free and provided as is. <a href="${LEGAL_URL}" target="_blank" rel="noopener">Terms of Use and Privacy</a></p>
      <p style="font-size:12px">Built with CodeMirror, markdown-it, highlight.js, MathJax, Mermaid, DOMPurify and Lucide. Feature ideas drawn from MacDown, MarkText, Zettlr, StackEdit, Dillinger and ghostwriter.</p>`,
    actions: [{ label: 'Close', primary: true }],
  });
}
function pasteAsNew() {
  openDialog({
    title: 'Paste as a new document',
    body: `<p>Paste Markdown below with ${isMac ? '⌘V' : 'Ctrl+V'}. It opens as a new document.</p><textarea class="paste-area" id="pasteArea" spellcheck="false" placeholder="# Paste Markdown here"></textarea>`,
    actions: [{ label: 'Cancel' }, { label: 'Create document', primary: true, run: (d) => { const v = $('#pasteArea', d).value; if (!v.trim()) { $('#pasteArea', d).focus(); return false; } setTimeout(() => newDoc(v), 0); } }],
    onOpen: (d) => setTimeout(() => $('#pasteArea', d).focus(), 30),
  });
}

/* ================================================================
   Editor events
   ================================================================ */
cm.on('change', () => {
  const d = cur(); if (!d) return;
  if (applyingRemote) { d.content = cm.getValue(); scheduleRender(); return; }
  d.content = cm.getValue(); d.updated = Date.now();
  markDirty(d.id); setSaveState('saving'); scheduleSave(); scheduleRender();
  if (isLinked(d)) scheduleLinkSave();
  if (S.lib) scheduleLibSync();
  // show or clear the tab's unsaved-changes dot as soon as it changes
  const tab = document.querySelector(`.doc-tab[data-id="${d.id}"]`);
  if (tab && tab.classList.contains('unsaved') !== isUnsaved(d)) renderTabs();
  updateWindowDoc();
});
cm.on('blur', () => { tabEscape = false; });
cm.on('cursorActivity', () => {
  updateCursorStatus(); highlightOutline(); updateStyleGallery();
  if (S.focus) updateFocus();
  if (S.typewriter && cm.hasFocus()) typewriterScroll();
});

/* ================================================================
   Mac app (Tauri): files on disk, Finder "Open With", external links
   ================================================================ */
/* ---- updates: compare with the latest GitHub release and offer the new DMG ---- */
const RELEASES_API = 'https://api.github.com/repos/bradleycowdrey/cowdrey-md/releases/latest';
const RELEASES_PAGE = 'https://github.com/bradleycowdrey/cowdrey-md/releases/latest';
function isNewer(a, b) {
  const pa = String(a).split('.').map((x) => parseInt(x, 10) || 0), pb = String(b).split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
}
const updateNotes = (text) => (text && md ? DOMPurify.sanitize(md.render(String(text).slice(0, 4000)), PURIFY) : '');
const notesBlock = (html) => (html ? `<div class="preview" style="font-size:13.5px;max-height:220px;overflow:auto;border-top:1px solid var(--line);padding-top:8px">${html}</div>` : '');
// In-place update: download, verify the signature, replace the app, save, and reopen on the new version.
async function installUpdate(update) {
  openDialog({
    title: `Updating to Cowdrey.MD ${update.version}`,
    body: `<p id="updStatus">Downloading…</p><progress id="updBar" max="1" value="0" style="width:100%;accent-color:var(--accent)"></progress>`,
    actions: [],
  });
  let total = 0, got = 0;
  try {
    flushSave();
    await update.downloadAndInstall((ev) => {
      if (ev.event === 'Started') total = ev.data?.contentLength || 0;
      if (ev.event === 'Progress') {
        got += ev.data?.chunkLength || 0;
        const bar = $('#updBar'); if (bar && total) bar.value = got / total;
        const st = $('#updStatus'); if (st && total) st.textContent = `Downloading… ${Math.round((got / total) * 100)}%`;
      }
      if (ev.event === 'Finished') { const st = $('#updStatus'); if (st) st.textContent = 'Installing…'; const bar = $('#updBar'); if (bar) bar.removeAttribute('value'); }
    });
    const st = $('#updStatus'); if (st) st.textContent = 'Restarting…';
    flushSave();
    await TAURI.core.invoke('allow_exit').catch(() => {});
    await TAURI.process.relaunch();
  } catch (e) {
    openDialog({
      title: 'The update could not be installed',
      body: `<p>${esc(e?.message || String(e))}</p><p>Your work is saved. You can download the new version and install it by hand.</p>`,
      actions: [{ label: 'Close' }, { label: 'Open downloads page', primary: true, run: () => { TAURI.opener.openUrl(RELEASES_PAGE).catch(() => {}); } }],
    });
  }
}
// Android: ask which store installed the app ('com.android.vending' is Google Play). An older app without the
// question, or an APK installed by hand, answers nothing.
async function checkInstaller() {
  try { FROM_PLAY = (await nativeCall('installSource'))?.installer === 'com.android.vending'; } catch {}
  return FROM_PLAY;
}
// Mac: signed in-place updates. Android (APK from bradcowdrey.com): offer the new APK, which installs over this one.
async function checkForUpdates(manual) {
  if (APP_STORE || (!TAURI && !ANDROID_APP)) return;
  if (ANDROID_APP && (FROM_PLAY || await checkInstaller())) { if (manual) toast('Google Play keeps Cowdrey.MD up to date.'); return; }
  const native = TAURI || NATIVE;
  let current = '0';
  try { current = await native.app.getVersion(); } catch {}
  if (manual) toast('Checking for updates…');
  // Signed in-place updates, when the release has them
  if (TAURI && TAURI.updater && typeof TAURI.updater.check === 'function') {
    let update = null, ok = false;
    try { update = await TAURI.updater.check(); ok = true; } catch {}
    if (ok) {
      store.set(KEY + ':updateChecked', Date.now());
      if (!update) { if (manual) toast(`You have the latest version (${current}).`); return; }
      if (!manual && store.get(KEY + ':skipVersion', '') === update.version) return;
      openDialog({
        title: `Cowdrey.MD ${update.version} is available`,
        body: `<p>You have version ${esc(current)}. Cowdrey.MD will save your work, install the update and reopen.</p>${notesBlock(updateNotes(update.body))}`,
        actions: [
          { label: 'Skip this version', run: () => { store.set(KEY + ':skipVersion', update.version); } },
          { label: 'Later' },
          { label: 'Install and restart', primary: true, run: () => { setTimeout(() => installUpdate(update), 0); } },
        ],
      });
      return;
    }
  }
  let rel;
  try {
    const r = await fetch(RELEASES_API, { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' });
    if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
    rel = await r.json();
  } catch (e) {
    if (manual) openDialog({ title: 'Could not check for updates', body: `<p>${esc(e.message || String(e))}. Check your internet connection, or see the downloads page.</p>`, actions: [{ label: 'Close' }, { label: 'Open downloads page', primary: true, run: () => { native.opener.openUrl(RELEASES_PAGE).catch(() => {}); } }] });
    return;
  }
  store.set(KEY + ':updateChecked', Date.now());
  const latest = String(rel.tag_name || '').replace(/^v/i, '');
  if (!latest || !isNewer(latest, current)) { if (manual) toast(`You have the latest version (${current}).`); return; }
  if (!manual && store.get(KEY + ':skipVersion', '') === latest) return;
  const file = (rel.assets || []).find((a) => (ANDROID_APP ? /\.apk$/i : isWindows ? /setup\.exe$|\.msi$/i : /\.dmg$/i).test(a.name));
  const notes = updateNotes(rel.body);
  openDialog({
    title: `Cowdrey.MD ${latest} is available`,
    body: `<p>You have version ${esc(current)}. ${ANDROID_APP
      ? 'Download the new version, then open it and tap <b>Update</b>. It installs over this one, and your documents are kept.'
      : isWindows ? 'Download the new installer and run it. It installs over this version, and your documents are kept.'
      : 'Download the new version, open it, and drag Cowdrey.MD into Applications to replace this one. Your documents are kept.'}</p>${notesBlock(notes)}`,
    actions: [
      { label: 'Skip this version', run: () => { store.set(KEY + ':skipVersion', latest); } },
      { label: 'Later' },
      { label: 'Download', primary: true, run: () => { native.opener.openUrl(file ? file.browser_download_url : (rel.html_url || RELEASES_PAGE)).catch(() => {}); toast('Downloading in your browser'); } },
    ],
  });
}
const stripExt = (n) => n.replace(/\.(md|markdown|mdown|mkdn?|txt)$/i, '');
// Recently opened or saved files (Mac app), newest first. `replaces`: the file's old path, after Rename or Move To.
function rememberRecent(path, replaces) {
  const list = (store.get(KEY + ':recent', []) || []).filter((p) => p !== path && p !== replaces);
  list.unshift(path); store.set(KEY + ':recent', list.slice(0, 12));
}
// A file's text as it is on disk: line endings are shown as \n and a byte-order mark is left out, and both are put
// back when the file is saved (a file from Windows keeps its CRLF line endings), as Word and other editors do.
function fromDisk(raw) {
  let text = String(raw == null ? '' : raw);
  const bom = text.charCodeAt(0) === 0xFEFF; if (bom) text = text.slice(1);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  return { text: text.replace(/\r\n?/g, '\n'), eol, bom };
}
const toDisk = (d, text) => (d && d.bom ? '\uFEFF' : '') + (d && d.eol === '\r\n' ? text.replace(/\n/g, '\r\n') : text);
function takeDiskFormat(d, f) { d.eol = f.eol === '\r\n' ? f.eol : undefined; d.bom = f.bom || undefined; }
// Where Save As, Save a copy and the exports start: beside the document's file (or, for a duplicate, the original's).
const besideDoc = (d, name) => (d && d.path ? joinPath(dirName(d.path), name) : d && d.saveDir ? joinPath(d.saveDir, name) : name);
const MD_FILTER = [{ name: 'Markdown', extensions: ['md'] }];
function showRecent(anchor) {
  const list = store.get(KEY + ':recent', []) || [];
  if (!list.length) { toast('No recent files yet'); return; }
  openDialog({
    title: 'Open recent',
    body: `<div class="recent-list">${list.map((p, i) => `<button type="button" class="recent" data-r="${i}">${ic('file-text')}<span><b>${esc(stripExt(baseName(p)))}</b><small>${esc(dirName(p))}</small></span></button>`).join('')}</div>`,
    actions: [{ label: 'Clear list', run: () => { store.set(KEY + ':recent', []); } }, { label: 'Close', primary: true }],
    onOpen: (dlg) => {
      $('.recent-list', dlg).addEventListener('click', (e) => {
        const b = e.target.closest('[data-r]'); if (!b) return;
        closeDialog();
        const path = list[+b.dataset.r];
        TAURI.core.invoke('read_text_file', { path }).then((f) => openPathsAsDocs([f])).catch(() => {
          store.set(KEY + ':recent', list.filter((p) => p !== path));
          toast(`${baseName(path)} isn't there any more`);
        });
      });
      $('.recent', dlg)?.focus();
    },
  });
}
// Save one document back to its file, or ask where to save it. Resolves true when saved.
async function saveDoc(d) {
  if (d.id !== currentId) openDoc(d.id);
  await saveToDisk(false);
  return !isUnsaved(d) && !!d.path;
}
async function saveAll() {
  const unsaved = docs.filter(isUnsaved);
  if (!unsaved.length) { toast('All files are saved'); return true; }
  let ok = true;
  for (const d of unsaved) {
    try { await writeToPath(d, d.path, d.content); } catch (e) { ok = false; toast(`Could not save ${baseName(d.path)}: ${e}`); }
  }
  renderTabs();
  if (ok) toast(unsaved.length === 1 ? `Saved ${baseName(unsaved[0].path)}` : `Saved ${unsaved.length} files`);
  return ok;
}
// The only tab shows a document nobody has worked on (the welcome page, or a new empty one): a file opened now takes
// its place, as a file opened in Word replaces the blank document it starts with.
function pristineTab() {
  if (S.openTabs.length !== 1) return null;
  const d = docs.find((x) => x.id === S.openTabs[0]);
  return d && !d.path && !d.link && !d.lib && (d.content === WELCOME || (!d.content.trim() && d.autoTitle)) ? d : null;
}
function openPathsAsDocs(files) {
  let last;
  const blank = files.length ? pristineTab() : null;
  for (const raw of files) {
    const f = { ...raw, ...fromDisk(raw.content) };
    const existing = docs.find((d) => d.path === f.path);
    if (existing) {
      last = existing; rememberRecent(f.path);
      if (f.text !== existing.diskContent) {
        if (existing.content === existing.diskContent) {
          // no unsaved edits here, so take the newer copy from disk
          existing.content = existing.diskContent = f.text; existing.updated = Date.now(); takeDiskFormat(existing, f);
          cmDocs.get(existing.id)?.setValue(f.text);
          markDirty(existing.id);
        } else {
          toast(`${f.name} changed on disk. Your unsaved version is kept; use Save as to keep both.`);
        }
      }
      continue;
    }
    last = makeDoc(f.text, stripExt(f.name), false);
    last.path = f.path; last.diskContent = f.text; takeDiskFormat(last, f);
    rememberRecent(f.path);
    docs.unshift(last); markDirty(last.id);
  }
  if (last) {
    // Every file opened gets a tab, not just the last one; the last is shown.
    for (const f of files) { const d = docs.find((x) => x.path === f.path); if (d && !S.openTabs.includes(d.id)) S.openTabs.push(d.id); }
    if (blank && blank.id !== last.id && S.openTabs.includes(last.id)) {
      S.openTabs = S.openTabs.filter((x) => x !== blank.id);
      if (!blank.content.trim()) { const i = docs.indexOf(blank); if (i >= 0) { docs.splice(i, 1); cmDocs.delete(blank.id); dirtyIds.delete(blank.id); deletedIds.add(blank.id); } }
    }
    persist(); openDoc(last.id);
  }
}
async function openNative() {
  try {
    let paths = await TAURI.dialog.open({ multiple: true, filters: [{ name: 'Markdown', extensions: ['md', 'markdown', 'mdown', 'mkd', 'mkdn', 'txt'] }] });
    if (!paths) return;
    if (!Array.isArray(paths)) paths = [paths];
    const files = [];
    for (const p of paths) files.push(await TAURI.core.invoke('read_text_file', { path: typeof p === 'string' ? p : p.path }));
    openPathsAsDocs(files);
  } catch (e) { toast(`Could not open: ${e}`); }
}
async function writeToPath(d, path, contents) {
  await TAURI.core.invoke('write_text_file', { path, contents: toDisk(d, contents) });
  d.path = path; d.diskContent = contents; d.saveDir = undefined; markDirty(d.id); persist();
  rememberRecent(path); renderTabs();
  toast(`Saved ${baseName(path)}`);
}
// A save that failed: say why, and offer Save As, as Word does for a read-only file.
function saveFailed(path, e) {
  const why = String(e && e.message || e);
  const denied = /denied|permission|read-only|not permitted|os error (1|5|13|30)\b/i.test(why);
  openDialog({
    title: `Couldn’t save “${baseName(path)}”`,
    body: `<p>${denied ? 'The file is read-only, or Cowdrey.MD isn’t allowed to change it.' : esc(why)}</p><p>Your changes are kept. To keep them in a file, use Save As… and choose another name or folder.</p>`,
    actions: [{ label: 'Cancel' }, { label: 'Save As…', primary: true, run: () => { setTimeout(() => saveToDisk(true), 0); } }],
  });
}
// Save (Cmd/Ctrl+S) and Save As (Shift+Cmd/Ctrl+S). Resolves true when the document was written to a file.
async function saveToDisk(saveAs) {
  const d = cur(); if (!d) return false;
  if (d.autoTitle) render();
  persist();
  const contents = cm.getValue();
  if (d.path && !saveAs) {
    let onDisk = null;
    try { onDisk = fromDisk((await TAURI.core.invoke('read_text_file', { path: d.path })).content).text; } catch {}
    if (onDisk !== null && d.diskContent !== undefined && onDisk !== d.diskContent && onDisk !== contents) {
      return new Promise((resolve) => openDialog({
        title: `${baseName(d.path)} changed on disk`,
        body: '<p>Another app changed this file after you opened it. Saving now replaces those changes with your version.</p>',
        actions: [{ label: 'Cancel', run: () => resolve(false) }, { label: 'Save As…', run: () => { setTimeout(() => saveToDisk(true).then(resolve), 0); } },
          { label: 'Replace', danger: true, run: () => { writeToPath(d, d.path, contents).then(() => resolve(true), (e) => { saveFailed(d.path, e); resolve(false); }); } }],
      }));
    }
    try { await writeToPath(d, d.path, contents); return true; } catch (e) { saveFailed(d.path, e); return false; }
  }
  let path;
  try { path = await pickSavePath({ defaultPath: d.path || besideDoc(d, slugFile(d.title) + '.md'), filters: MD_FILTER }, 'md'); }
  catch (e) { toast(`Could not save: ${e}`); return false; }
  if (!path) return false;
  try { await writeToPath(d, path, contents); } catch (e) { saveFailed(path, e); return false; }
  d.title = stripExt(baseName(path)); d.autoTitle = false; titleInput.value = d.title;
  if (S.lib && d.lib) { const old = d.lib; d.lib = undefined; libApi.remove(old).catch(() => {}); } // it lives in its own file now
  markDirty(d.id); persist(); renderTabs(); renderDocsList();
  return true;
}
// Save a copy…: the text goes to another file, and you keep working on this one (Word's Save a Copy).
async function saveCopy() {
  const d = cur(); if (!d) return;
  const name = slugFile(d.path ? stripExt(baseName(d.path)) : d.title) + ' copy.md';
  let path;
  try { path = await pickSavePath({ defaultPath: besideDoc(d, name), filters: MD_FILTER }, 'md'); }
  catch (e) { toast(`Could not save: ${e}`); return; }
  if (!path) return;
  try { await TAURI.core.invoke('write_text_file', { path, contents: toDisk(d, cm.getValue()) }); rememberRecent(path); toast(`Saved a copy as ${baseName(path)}`); }
  catch (e) { toast(`Could not save the copy: ${e}`); }
}
// The document's file has a new name or place (Rename, Move To).
function pathMoved(d, to) {
  const from = d.path;
  d.path = to; d.title = stripExt(baseName(to)); d.autoTitle = false; d.updated = Date.now();
  rememberRecent(to, from);
  if (d.id === currentId) titleInput.value = d.title;
  markDirty(d.id); persist(); renderTabs(); renderDocsList();
}
const BAD_NAME = /[\\/:*?"<>|\u0000-\u001f]+/g;
// Rename: a document saved as a file has its file renamed in its folder; any other document just gets the new title.
async function renameTo(d, name) {
  name = String(name || '').trim();
  if (!name) { if (d.id === currentId) titleInput.value = d.title; return false; }
  if (!TAURI || !d.path) {
    d.title = name.slice(0, 200); d.autoTitle = false; d.updated = Date.now();
    if (d.id === currentId) titleInput.value = d.title;
    markDirty(d.id); scheduleSave(); renderTabs(); renderDocsList();
    if (S.lib && d.lib) scheduleRenameMove();
    return true;
  }
  name = name.replace(BAD_NAME, '-').replace(/^\.+/, '').trim();
  const ext = /\.(md|markdown|mdown|mkdn?|txt)$/i.test(name) ? '' : ((/\.[^.\\/]+$/.exec(baseName(d.path)) || ['.md'])[0]);
  const to = joinPath(dirName(d.path), name + ext);
  if (to === d.path) { if (d.id === currentId) titleInput.value = d.title; return true; }
  try { await TAURI.core.invoke('rename_file', { from: d.path, to, overwrite: false }); }
  catch (e) {
    const exists = /exists/i.test(String(e));
    if (d.id === currentId) titleInput.value = d.title;
    openDialog({
      title: exists ? `“${baseName(to)}” already exists` : `Couldn’t rename “${baseName(d.path)}”`,
      body: exists ? '<p>There’s already a file with that name in this folder. Choose a different name.</p>'
        : /denied|not permitted|os error (1|5|13)\b/i.test(String(e)) ? `<p>${APP_STORE ? 'macOS only lets Cowdrey.MD rename files in folders you’ve given it, such as your sync folder.' : 'Cowdrey.MD isn’t allowed to rename files in this folder.'} To keep it under a new name, use File › Save As….</p>`
        : `<p>${esc(String(e && e.message || e))}</p>`,
      actions: [{ label: 'OK', primary: true }],
    });
    return false;
  }
  pathMoved(d, to);
  toast(`Renamed to ${baseName(to)}`);
  return true;
}
// File › Rename… in the desktop apps: a small dialog with the name, like Word's.
function renameDialog() {
  const d = cur(); if (!d) return;
  const was = d.path ? stripExt(baseName(d.path)) : d.title;
  const go = (dlg) => { const v = $('#renameName', dlg).value.trim(); if (!v) { $('#renameName', dlg).focus(); return false; } setTimeout(() => renameTo(d, v), 0); };
  openDialog({
    title: d.path ? `Rename “${baseName(d.path)}”` : 'Rename document',
    body: `<div class="field"><label for="renameName">${d.path ? 'File name' : 'Name'}</label><input id="renameName" type="text" spellcheck="false" autocomplete="off"></div>`,
    actions: [{ label: 'Cancel' }, { label: 'Rename', primary: true, run: go }],
    onOpen: (dlg) => {
      const i = $('#renameName', dlg); i.value = was;
      i.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); if (go(dlg) !== false) closeDialog(); } });
      setTimeout(() => { i.focus(); i.select(); }, 30);
    },
  });
}
// Move to…: the file goes to another folder (or name) and stays open, as with File › Move To on the Mac.
async function moveDoc() {
  const d = cur(); if (!d || !d.path) return;
  let to;
  try {
    to = await TAURI.dialog.save({ title: `Move “${baseName(d.path)}” to`, defaultPath: d.path, filters: MD_FILTER });
    if (to && typeof to !== 'string') to = to.path || String(to);
    if (to && !/\.[^.\\/]+$/.test(baseName(to))) to += (/\.[^.\\/]+$/.exec(baseName(d.path)) || ['.md'])[0];
    if (!to || to === d.path) return;
    if (!(await confirmReplace(to))) return;
  } catch (e) { toast(`Could not move: ${e}`); return; }
  try { await TAURI.core.invoke('rename_file', { from: d.path, to, overwrite: true }); } // replacing was confirmed above
  catch (e) { toast(/denied|not permitted|os error (1|5|13)\b/i.test(String(e)) ? `Cowdrey.MD isn’t allowed to move “${baseName(d.path)}” from its folder. Use Save As… to save it somewhere else.` : `Couldn’t move “${baseName(d.path)}”: ${e}`); return; }
  pathMoved(d, to);
  toast(`Moved to ${baseName(dirName(to)) || dirName(to)}`);
}
// Revert to saved…: back to the file as it is on disk now, after asking (Acrobat's File › Revert, macOS Revert To).
function revertDialog() {
  const d = cur(); if (!isUnsaved(d)) return;
  openDialog({
    title: `Revert to the saved “${baseName(d.path)}”?`,
    body: '<p>Your changes since the last save will be lost. The current text is kept in Version history.</p>',
    actions: [{ label: 'Cancel' }, { label: 'Revert', danger: true, run: () => { revertFromDisk(d); } }],
  });
}
async function revertFromDisk(d) {
  try { const f = fromDisk((await TAURI.core.invoke('read_text_file', { path: d.path })).content); d.diskContent = f.text; takeDiskFormat(d, f); } catch {}
  revertToDisk(d);
  if (d.id === currentId) render();
  renderTabs(); setSaveState('saved');
  toast(`Reverted to the saved ${baseName(d.path)}`);
}
// Paths on the Mac (/Users/me/Notes.md) and on Windows (C:\\Users\\me\\Notes.md).
function dirName(p) { const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')); return i > 0 ? p.slice(0, i) : p[0] === '/' ? '/' : p.slice(0, i + 1); }
const pathSep = (p) => (/\\/.test(p) && !/\//.test(p) ? '\\' : '/');
const joinPath = (dir, name) => (/[\\/]$/.test(dir) ? dir + name : dir + pathSep(dir) + name);
const isAbsPath = (p) => /^([a-zA-Z]:)?[\\/]/.test(p);
function resolvePath(base, rel) {
  const sep = pathSep(base || '/');
  const full = isAbsPath(rel) ? rel : dirName(base) + sep + rel;
  const drive = (/^[a-zA-Z]:/.exec(full) || [''])[0];
  const out = [];
  for (const x of full.slice(drive.length).split(/[\\/]/)) { if (x === '..') out.pop(); else if (x && x !== '.') out.push(x); }
  return drive + sep + out.join(sep);
}
/* ================================================================
   Phone layout, in the style of Pages and Word for iPhone
   Reading view: the page, fitted to the screen, with an Edit button.
   Editing view: Done, Undo and Redo, a formatting bar above the keyboard, and
   Format, Insert, Share and More as bottom sheets.
   ================================================================ */
var mobileReady = false; // renderTabs runs before this block on startup
const phoneMQ = matchMedia('(max-width: 600px), (max-height: 500px) and (pointer: coarse)');
let mobile = false, mmode = 'read', sheetKind = null, sheetTab = null, deskView = null, sheetOpener = null;
const setSheetPanel = () => { const b = $('#mSheetBody'); if (sheetTab) { b.setAttribute('role', 'tabpanel'); b.setAttribute('aria-labelledby', 'mtab-' + sheetTab); } else { b.removeAttribute('role'); b.removeAttribute('aria-labelledby'); } };
const STYLE_NAMES = { normal: 'Body', h1: 'Heading 1', h2: 'Heading 2', h3: 'Heading 3', h4: 'Heading 4', quote: 'Quote', codeBlock: 'Code' };
const STYLE_LOOK = {
  normal: 'font-family:var(--font-serif);font-size:17px', h1: 'font-weight:700;font-size:25px;letter-spacing:-.01em',
  h2: 'font-weight:650;font-size:21px', h3: 'font-weight:650;font-size:18px', h4: 'font-weight:600;font-size:16px',
  quote: 'font-family:var(--font-serif);font-style:italic;font-size:17px;color:var(--ink-2)', codeBlock: 'font-family:var(--font-mono);font-size:15px',
};
const blurEditor = () => { if (cm.hasFocus()) cm.getInputField().blur(); };
// Formatting from a sheet changes the text without bringing the keyboard back over the sheet.
function runQuiet(id, anchor) { const f = cm.focus; cm.focus = () => {}; try { runCmd(id, anchor); } finally { cm.focus = f; } }

function mobileTitle() {
  const t = $('#mTitle'); if (!t) return;
  t.textContent = isEmpty() ? 'Cowdrey.MD' : (cur() ? cur().title : '');
  t.setAttribute('aria-label', isEmpty() ? 'Cowdrey.MD' : `${t.textContent}, rename`); t.disabled = isEmpty();
  if (mobile && isEmpty() && mmode === 'edit') setMobileMode('read');
}
function setMobileMode(m, { focus = true } = {}) {
  mmode = m; app.dataset.mmode = m;
  if (m === 'edit') { setView('editor'); if (!focus) blurEditor(); }
  else { blurEditor(); setView('preview'); }
  updateMobileKeys();
}
function applyMobile() {
  const on = phoneMQ.matches;
  if (on === mobile) return;
  mobile = on; app.dataset.mobile = on ? 'on' : 'off';
  closeSheet();
  if (on) { deskView = S.view; setMobileMode('read'); }
  else { delete app.dataset.mmode; setView(deskView && deskView !== 'preview' ? deskView : 'split'); }
  mobileTitle(); fitViewport();
  requestAnimationFrame(() => { cm.refresh(); sizePage(); buildLineMap(); });
}
// Keep the editor and formatting bar above the keyboard: size the app to the visible part of the screen.
function fitViewport() {
  const vv = window.visualViewport;
  if (!mobile || !vv) { app.style.removeProperty('--vvh'); app.style.removeProperty('--kb-safe'); return; }
  app.style.setProperty('--vvh', Math.round(vv.height) + 'px');
  app.style.setProperty('--kb-safe', window.innerHeight - vv.height > 120 ? '0px' : 'env(safe-area-inset-bottom, 0px)');
  if (window.scrollY) window.scrollTo(0, 0);
  if (mmode === 'edit' && cm.hasFocus()) requestAnimationFrame(() => { cm.refresh(); cm.scrollIntoView(null, 48); });
}
if (window.visualViewport) { visualViewport.addEventListener('resize', fitViewport); visualViewport.addEventListener('scroll', () => { if (mobile && window.scrollY) window.scrollTo(0, 0); }); }
function updateMobileKeys() {
  if (!mobile || isEmpty()) return;
  const name = STYLE_NAMES[currentStyle()] || 'Body';
  $('#mStyle').textContent = name; $('#mStyle').setAttribute('aria-label', `Paragraph style, ${name}`);
  const on = activeFormats();
  $$('#mKeys [data-cmd], #mSheet .m-seg [data-cmd]').forEach((b) => { if (b.dataset.cmd in on) b.setAttribute('aria-pressed', on[b.dataset.cmd]); });
  const h = cm.historySize();
  $$('#mBar [data-cmd="undo"]').forEach((b) => { b.disabled = !h.undo; });
  $$('#mBar [data-cmd="redo"]').forEach((b) => { b.disabled = !h.redo; });
}
cm.on('cursorActivity', debounce(updateMobileKeys, 60));
cm.on('changes', debounce(updateMobileKeys, 60));
// What's applied where the cursor is, so the formatting bar shows it the way Word and Pages do.
function activeFormats() {
  const pos = cm.getCursor(), line = cm.getLine(pos.line) || '';
  const types = (cm.getTokenTypeAt(pos) || '') + ' ' + (pos.ch < line.length ? cm.getTokenTypeAt({ line: pos.line, ch: pos.ch + 1 }) || '' : '');
  const inside = (open, close = open) => { const a = line.lastIndexOf(open, pos.ch - 1); if (a < 0) return false; const b = line.indexOf(close, Math.max(pos.ch, a + open.length)); return b >= 0; };
  return {
    bold: /\bstrong\b/.test(types), italic: /\bem\b/.test(types), strike: /\bstrikethrough\b/.test(types),
    code: /\bcomment\b/.test(types) && !/^\s*(```|~~~)/.test(line), underline: inside('<u>', '</u>'), highlight: inside('=='),
    ul: /^\s*[-*+]\s+(?!\[[ xX]\])/.test(line), ol: /^\s*\d+[.)]\s/.test(line), task: /^\s*[-*+]\s+\[[ xX]\]/.test(line), quote: /^\s*>/.test(line),
  };
}

function mobileRename() {
  if (isEmpty()) return;
  openDialog({
    title: 'Rename document',
    body: `<input class="m-input" id="mRenameInput" type="text" value="${esc(cur().title)}" aria-label="Document name" spellcheck="false" autocomplete="off">`,
    actions: [{ label: 'Cancel' }, { label: 'Rename', primary: true, run: () => { const v = $('#mRenameInput').value.trim(); if (v) { titleInput.value = v; titleInput.dispatchEvent(new Event('input')); } } }],
    onOpen: (d) => {
      const i = d.querySelector('#mRenameInput'); i.focus(); i.select();
      i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); d.querySelector('[data-a="1"]').click(); } });
    },
  });
}
// Automated checks in the iPhone Simulator open one panel (see .github/workflows/ios-qa.yml).
window.__cowdreyQA = (kind, arg) => {
  try { if (!store.get(KEY + ':terms', null)) { store.set(KEY + ':terms', TERMS_BUILT.hash); termsAsking = false; closeDialog(); } } catch {}
  const run = { shareApp, shareMd: () => runCmd('saveMd'), shareDocx: () => runCmd('exportDocx'), pdf: () => runCmd('sharePdf'), savePdf: () => runCmd('exportPdf'), savePdfTo: () => qaSavePdf(arg), print: () => runCmd('print'), open: () => runCmd('openFile'), saveAs: () => runCmd('saveAs'), folder: chooseSyncFolder, sheet: () => mobileAction('share'), about: () => runCmd('about') }[kind];
  if (run) setTimeout(run, 300);
};
// Automated check of Save as PDF in the Mac app (.github/workflows/pdf-check.yml, a build with the qa feature): a
// several-page business document, saved straight to the given path, then a note beside it saying how it went.
async function qaSavePdf(path) {
  if (!TAURI || !path) return;
  const cv = document.createElement('canvas'); cv.width = 480; cv.height = 200;
  const g = cv.getContext('2d'); g.fillStyle = '#f4f6fa'; g.fillRect(0, 0, 480, 200); g.fillStyle = '#2f6fde';
  [[40, 110], [150, 80], [260, 50], [370, 30]].forEach(([x, y]) => g.fillRect(x, y, 70, 180 - y));
  const chart = cv.toDataURL('image/png');
  const topics = ['Revenue', 'Gross margin', 'Customers', 'Operations', 'Hiring', 'Cash and runway', 'Risks', 'Next quarter'];
  const para = (t) => `${t} moved in line with the plan agreed in July. The team reviewed each account, compared it with the forecast and recorded the reasons for every difference larger than five percent, so the board can see what changed and why. Actions are owned by a named person and due before the next review.`;
  const md = `# Quarterly operating review\n\nNorthwind Supply, third quarter. Prepared for the board.\n\n![Revenue by month](${chart})\n\n| Measure | Q2 | Q3 | Change |\n| --- | ---: | ---: | ---: |\n| Revenue | $1.82M | $2.07M | +13.7% |\n| Gross margin | 41.2% | 43.5% | +2.3 pts |\n| Active customers | 312 | 341 | +29 |\n| Payback (months) | 14 | 12 | -2 |\n\nContribution margin is $m = \\frac{R - V}{R}$ for revenue $R$ and variable cost $V$.\n\n`
    + topics.map((t) => `## ${t}\n\n${para(t)}\n\n${para(t)}\n\n- Owner: operations lead\n- Due: before the next review\n`).join('\n');
  newDoc(md, 'Quarterly operating review');
  await new Promise((r) => setTimeout(r, 1500));
  let note;
  try { const saved = await savePdf(path); note = saved ? 'saved ' + saved : 'not saved: ' + $('#toast').textContent; } catch (e) { note = 'error ' + e; }
  try { await TAURI.core.invoke('write_text_file', { path: path + '.done', contents: note, remember: false }); } catch {}
}
// Where the share sheet points from on iPad (the Share button, or the top-right corner).
function shareAnchor() {
  const b = document.querySelector('[data-m="share"]');
  const r = b && b.getBoundingClientRect();
  return r && r.width ? { x: r.left + r.width / 2, y: r.bottom } : { x: innerWidth - 40, y: 60 };
}
// The Mac share menu (Mail, Messages, AirDrop, Notes) for a copy of the document, or for the app's link.
function macAnchor() {
  const b = document.querySelector('#exportBtn') || document.querySelector('#shareAppBtn');
  const r = b ? b.getBoundingClientRect() : { left: innerWidth / 2, bottom: 0, width: 0 };
  return { x: r.left + r.width / 2, y: r.bottom, preferredEdge: 'bottom' };
}
async function macShare(name, text) {
  try {
    const path = await TAURI.core.invoke('write_share_file', { name, contents: text });
    await TAURI.core.invoke('plugin:sharekit|share_file', { url: path, mimeType: 'text/markdown', title: name, position: macAnchor() });
  } catch (e) { toast(`Could not share: ${e}`); }
}
function shareApp() {
  if (TAURI) {
    TAURI.core.invoke('plugin:sharekit|share_text', { text: `${SHARE_TEXT} ${APP_URL}`, position: macAnchor() })
      .catch(() => copyText(APP_URL, 'Link to Cowdrey.MD copied'));
    return;
  }
  if (ANDROID_APP) {
    NATIVE.core.invoke('plugin:sharekit|share_text', { text: `${SHARE_TEXT} ${APP_URL}`, title: 'Cowdrey.MD' })
      .catch(() => copyText(APP_URL, 'Link to Cowdrey.MD copied'));
    return;
  }
  if (MOBILE_APP) {
    // A link with the app's name and icon at the top of the share sheet, and the message for apps that take text.
    nativeCall('shareLink', { url: APP_URL, title: 'Cowdrey.MD™', text: SHARE_TEXT, icon: '__APP_ICON__', position: shareAnchor() })
      .catch((e) => { if (!/cancel/i.test(String(e))) copyText(APP_URL, 'Link to Cowdrey.MD copied'); });
    return;
  }
  if (typeof navigator.share === 'function' && !inArtifact()) navigator.share({ title: 'Cowdrey.MD', text: SHARE_TEXT, url: APP_URL }).catch(() => {});
  else copyText(APP_URL, 'Link to Cowdrey.MD copied');
}

/* sheet content */
const mRow = (id, o = {}) => {
  const c = C[id]; if (!c || (c.hidden && c.hidden())) return '';
  const on = c.checked ? !!c.checked() : null;
  return `<button type="button" class="m-row${o.danger ? ' danger' : ''}" data-cmd="${id}"${on === null ? '' : ` role="switch" aria-checked="${on}"`}>${ic(o.icon || c.icon)}<span class="m-row-l">${esc(o.label || c.label)}</span>${on === null ? '' : `<span class="m-switch" data-on="${on}"></span>`}</button>`;
};
const mAct = (m, icon, label, o = {}) => `<button type="button" class="m-row${o.danger ? ' danger' : ''}" data-m="${m}">${ic(icon)}<span class="m-row-l">${esc(label)}</span></button>`;
const mGroup = (title, rows) => { const r = rows.filter(Boolean).join(''); return r ? (title ? `<div class="m-sec">${esc(title)}</div>` : '<div style="height:12px"></div>') + `<div class="m-group">${r}</div>` : ''; };
const mSegCmds = (ids) => `<div class="m-seg">${ids.map((id) => `<button type="button" data-cmd="${id}" aria-label="${esc(C[id].label)}" title="${esc(C[id].label)}">${ic(C[id].icon)}</button>`).join('')}</div>`;
const mSegPick = (key, pairs, now) => `<div class="m-seg">${pairs.map(([v, l]) => `<button type="button" data-set="${key}" data-v="${v}" aria-pressed="${now === v}">${l}</button>`).join('')}</div>`;
const mSec = (t) => `<div class="m-sec">${esc(t)}</div>`;
const INSERT_TILES = ['table', 'image', 'imageUrl', 'link', 'footnote', 'codeBlock', 'math', 'diagram', 'callout', 'details', 'hr', 'toc', 'date', 'deflist', 'frontMatter'];
const SHEETS = {
  format: {
    title: 'Format', tabs: [['style', 'Style'], ['text', 'Text'], ['page', 'Page']],
    body: (tab) => {
      if (tab === 'style') {
        const now = currentStyle();
        return mSec('Paragraph style') + `<div class="m-group">${Object.keys(STYLE_NAMES).map((id) => `<button type="button" class="m-row m-style${id === now ? ' on' : ''}" data-cmd="${id}" aria-pressed="${id === now}"><span class="m-row-l" style="${STYLE_LOOK[id]}">${STYLE_NAMES[id]}</span>${id === now ? `<span class="m-check">${ic('check')}</span>` : ''}</button>`).join('')}</div>`;
      }
      if (tab === 'text') {
        return mSec('Font') + mSegCmds(['bold', 'italic', 'underline', 'strike']) + '<div style="height:8px"></div>' + mSegCmds(['highlight', 'code', 'sup', 'sub'])
          + mSec('Lists and indents') + mSegCmds(['ul', 'ol', 'task']) + '<div style="height:8px"></div>' + mSegCmds(['outdent', 'indent', 'quote'])
          + mGroup('', [mRow('link'), mRow('clearFormat')]);
      }
      return mSec('Page style') + `<div class="m-cards">${PAGE_STYLES.map(([id, n, st]) => `<button type="button" class="m-card" data-set="pageStyle" data-v="${id}" aria-pressed="${S.pageStyle === id}"><span class="s" style="${st}">Aa</span>${n}</button>`).join('')}</div>`
        + mSec('Paper') + mSegPick('pageSize', Object.entries(PAGES).map(([k, v]) => [k, v.label]), S.pageSize)
        + mSec('Margins') + mSegPick('margins', [['narrow', 'Narrow'], ['normal', 'Normal'], ['wide', 'Wide']], S.margins)
        + mSec('Appearance') + mSegPick('appTheme', [['system', 'Automatic'], ['light', 'Light'], ['dark', 'Dark']], S.appTheme)
        + mSec('Editing text size') + `<div class="m-seg"><button type="button" data-edsize="-1" aria-label="Smaller">${ic('a-arrow-down')}</button><button type="button" disabled style="opacity:1">${S.edSize + 3} pt</button><button type="button" data-edsize="1" aria-label="Larger">${ic('a-arrow-up')}</button></div>`
        + mGroup('Markdown', [mRow('typographer'), mRow('breaks'), mRow('toggleMath'), mRow('toggleDiagrams')]);
    },
  },
  insert: {
    title: 'Insert',
    body: () => `<div class="m-tiles">${INSERT_TILES.filter((id) => C[id]).map((id) => `<button type="button" class="m-tile" data-cmd="${id}">${ic(C[id].icon)}<span>${esc(C[id].label.replace(/…$/, ''))}</span></button>`).join('')}</div>`,
  },
  share: {
    title: 'Share and export',
    body: () => mGroup('Send a copy', [mRow('saveMd'), mRow('exportDocx'), mRow('exportHtml'), mRow('exportPdf'), mRow('sharePdf'), mRow('print')])
      + mGroup('Copy', [mRow('copyRich'), mRow('copyMd'), mRow('copyHtml')])
      + mGroup('', [mAct('shareApp', 'heart', 'Share Cowdrey.MD with a friend')]),
  },
  more: {
    title: 'More',
    body: () => mSec('Appearance') + mSegPick('appTheme', [['system', 'Automatic'], ['light', 'Light'], ['dark', 'Dark']], S.appTheme)
      + mGroup('Document', [mRow('newDoc'), mRow('openFile'), mRow('pasteDoc'), mRow('saveAs'), mRow('renameDoc'), mRow('history'), mRow('syncFolder'), mAct('duplicate', 'copy-plus', 'Duplicate'), mAct('share', 'share', 'Share and export…'), mRow('deleteDoc', { danger: true })])
      + mGroup('Tools', [mRow('find', { label: 'Find' }), mRow('replace', { label: 'Find and replace' }), mRow('wordCount'), mAct('outline', 'list-tree', 'Outline'), mAct('docs', 'files', 'All documents')])
      + mGroup('Writing', [mRow('toggleFocus'), mRow('toggleTypewriter'), mRow('toggleLineNumbers'), mRow('toggleCodeLines')])
      + mGroup('Help', [mRow('guide'), mRow('checkUpdates'), mRow('legal'), mRow('about'), mAct('shareApp', 'heart', 'Share Cowdrey.MD')]),
  },
};
const KEEP_OPEN = new Set(['format']); // like Pages, the Format sheet stays up while you try styles
function openSheet(kind, tab) {
  const def = SHEETS[kind];
  sheetKind = kind;
  sheetTab = def.tabs ? (tab || (def.tabs.some(([k]) => k === sheetTab) ? sheetTab : def.tabs[0][0])) : null;
  $('#mSheetTitle').textContent = def.title;
  $('#mSheetTabs').innerHTML = def.tabs ? def.tabs.map(([k, l]) => `<button type="button" role="tab" id="mtab-${k}" data-mtab="${k}" aria-controls="mSheetBody" aria-selected="${k === sheetTab}" tabindex="${k === sheetTab ? 0 : -1}">${l}</button>`).join('') : '';
  setSheetPanel();
  if ($('#mSheet').hidden) sheetOpener = document.activeElement;
  blurEditor(); closePopover();
  app.inert = true; // VoiceOver and taps stay in the sheet, like a native modal sheet
  $('#mSheetBody').scrollTop = 0; renderSheet();
  $('#mSheet').hidden = false; $('#mScrim').hidden = false; $('#mSheet').style.transform = '';
  $('#mSheet').querySelector('[data-m="close"]').focus({ preventScroll: true });
}
function renderSheet() {
  if (!sheetKind) return;
  const body = $('#mSheetBody'), top = body.scrollTop;
  body.innerHTML = SHEETS[sheetKind].body(sheetTab);
  refreshIcons(); body.scrollTop = top; updateMobileKeys();
}
function closeSheet({ refocus = false } = {}) {
  if ($('#mSheet').hidden) return;
  const was = sheetKind;
  $('#mSheet').hidden = true; $('#mScrim').hidden = true; sheetKind = null; app.inert = false;
  if (refocus && was === 'format' && mmode === 'edit') cm.focus();
  else if (sheetOpener && sheetOpener.isConnected && sheetOpener.offsetParent && sheetOpener !== document.body) sheetOpener.focus({ preventScroll: true });
  sheetOpener = null;
}
function mobileAction(m, el) {
  switch (m) {
    case 'docs': closeSheet(); if (app.dataset.overlay === 'on') { toggleOutline(false); break; } setSideTab('docs'); toggleOutline(true); break; // second press goes back to the document
    case 'outline': closeSheet(); setSideTab('outline'); toggleOutline(true); break;
    case 'done': setMobileMode('read'); break;
    case 'edit': setMobileMode('edit'); cm.focus(); break;
    case 'rename': mobileRename(); break;
    case 'format': case 'insert': case 'share': case 'more': openSheet(m); break;
    case 'style': openSheet('format', 'style'); break;
    case 'hidekb': blurEditor(); break;
    case 'close': closeSheet({ refocus: true }); break;
    case 'shareApp': closeSheet(); shareApp(); break;
    case 'duplicate': closeSheet(); if (!isEmpty()) duplicateDoc(currentId); break;
  }
}
// Buttons in the bars keep the keyboard up (no focus change) and act on tap.
for (const el of [$('#mBar'), $('#mKeys')]) {
  el.addEventListener('pointerdown', (e) => { if (e.target.closest('button') && el.id === 'mKeys') e.preventDefault(); });
  el.addEventListener('mousedown', (e) => { if (e.target.closest('button') && el.id === 'mKeys') e.preventDefault(); });
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.cmd) { runCmd(b.dataset.cmd, b); updateMobileKeys(); return; }
    if (b.dataset.m) mobileAction(b.dataset.m, b);
  });
}
$('#mEdit').addEventListener('click', () => mobileAction('edit'));
$('#mScrim').addEventListener('click', () => closeSheet({ refocus: true }));
const pickSheetTab = (t) => { sheetTab = t.dataset.mtab; $$('#mSheetTabs [data-mtab]').forEach((b) => { b.setAttribute('aria-selected', b === t); b.tabIndex = b === t ? 0 : -1; }); setSheetPanel(); $('#mSheetBody').scrollTop = 0; renderSheet(); };
$('#mSheetTabs').addEventListener('click', (e) => { const t = e.target.closest('[data-mtab]'); if (t) pickSheetTab(t); });
$('#mSheetTabs').addEventListener('keydown', (e) => {
  const tabs = $$('#mSheetTabs [data-mtab]'), i = tabs.indexOf(document.activeElement);
  const j = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
  if (i < 0 || j === undefined) return;
  e.preventDefault(); const t = tabs[(j + tabs.length) % tabs.length]; pickSheetTab(t); t.focus();
});
// Keep keyboard focus inside the open sheet.
$('#mSheet').addEventListener('keydown', (e) => {
  if (e.key !== 'Tab') return;
  const f = $$('#mSheet button:not([disabled]), #mSheet [tabindex="0"]').filter((x) => x.offsetParent);
  if (!f.length) return;
  const first = f[0], last = f[f.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});
$('#mSheet').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b || b.closest('#mSheetTabs')) return;
  if (b.dataset.m) { mobileAction(b.dataset.m, b); return; }
  const kind = sheetKind;
  if (b.dataset.cmd) {
    const id = b.dataset.cmd, c = C[id];
    if (KEEP_OPEN.has(kind) || (c && c.checked)) { runQuiet(id, b); renderSheet(); updateMobileKeys(); return; }
    closeSheet();
    if (id === 'table') { openTablePicker($(mmode === 'edit' ? '#mBar [data-m="insert"]' : '#mBar [data-m="more"]')); return; }
    runCmd(id, b); updateMobileKeys(); return;
  }
  if (b.dataset.set) {
    const k = b.dataset.set, v = b.dataset.v;
    S[k] = v;
    if (k === 'appTheme') { saveSettings(); applyTheme(); } else applyPagePrefs();
    renderSheet(); return;
  }
  if (b.dataset.edsize) { S.edSize = clamp(S.edSize + +b.dataset.edsize, 11, 24); applyEditorPrefs(); renderSheet(); }
});
// Drag the sheet down by its top to dismiss it.
(() => {
  const sheet = $('#mSheet'); let y0 = null, dy = 0;
  sheet.addEventListener('touchstart', (e) => { if (!e.target.closest('.m-grab, .m-sheet-head')) return; y0 = e.touches[0].clientY; dy = 0; sheet.style.transition = 'none'; }, { passive: true });
  sheet.addEventListener('touchmove', (e) => { if (y0 == null) return; dy = Math.max(0, e.touches[0].clientY - y0); sheet.style.transform = `translateY(${dy}px)`; }, { passive: true });
  sheet.addEventListener('touchend', () => { if (y0 == null) return; y0 = null; sheet.style.transition = ''; sheet.style.transform = ''; if (dy > 80) closeSheet({ refocus: true }); });
})();
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sheetKind) { e.preventDefault(); closeSheet({ refocus: true }); } });
// Double-tap the page to edit that spot, as in Pages.
preview.addEventListener('dblclick', (e) => {
  if (!mobile || mmode !== 'read' || e.target.closest('a, input, .copy-code')) return;
  const el = e.target.closest('[data-line]');
  setMobileMode('edit'); cm.focus();
  if (el) { const line = +el.getAttribute('data-line'); cm.setCursor({ line, ch: 0 }); cm.scrollIntoView({ line, ch: 0 }, 80); }
});
// On a phone these commands open the editing view (Find needs the text; a new document is for writing).
for (const id of ['newDoc', 'pasteDoc', 'find', 'replace']) {
  const run = C[id].run;
  C[id].run = (...a) => { if (mobile && mmode !== 'edit' && id !== 'pasteDoc') setMobileMode('edit', { focus: false }); const r = run(...a); if (mobile && id === 'newDoc') { setMobileMode('edit'); cm.focus(); } return r; };
}
{ const run = C.renameDoc.run; C.renameDoc.run = (...a) => mobile ? mobileRename() : run(...a); }
// Pinch the page to make its text larger or smaller (it reflows to the screen, like Word's mobile view).
(() => {
  let d0 = 0, z0 = 100, raf = 0;
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  canvas.addEventListener('touchstart', (e) => { if (mobile && e.touches.length === 2) { d0 = dist(e.touches); z0 = Math.round(scale * 100); } }, { passive: true });
  canvas.addEventListener('touchmove', (e) => {
    if (!d0 || e.touches.length !== 2) return;
    e.preventDefault();
    const z = z0 * dist(e.touches) / d0;
    cancelAnimationFrame(raf); raf = requestAnimationFrame(() => setZoom(z <= 105 ? 'fit' : Math.min(200, z)));
  }, { passive: false });
  canvas.addEventListener('touchend', (e) => { if (e.touches.length < 2) d0 = 0; }, { passive: true });
})();
// Swipe in from the left edge of the page for your documents, like going back in Pages.
(() => {
  let x0 = null, y0 = 0;
  const previewPane = $('#previewPane');
  previewPane.addEventListener('touchstart', (e) => { const t = e.touches[0]; x0 = mobile && mmode === 'read' && e.touches.length === 1 && t.clientX < 24 ? t.clientX : null; y0 = t.clientY; }, { passive: true });
  previewPane.addEventListener('touchmove', (e) => {
    if (x0 == null) return;
    const t = e.touches[0];
    if (Math.abs(t.clientY - y0) > 40) { x0 = null; return; }
    if (t.clientX - x0 > 70) { x0 = null; mobileAction('docs'); }
  }, { passive: true });
})();
// Android Back button: closes an open dialog or panel, then the document list, then leaves editing, like a native app.
// Each layer adds a history entry, so Back pops it here instead of closing the app.
if (ANDROID_APP) {
  checkInstaller(); // a copy from Google Play hides Check for updates
  // quiet daily check for a newer APK at launch (not for a copy from Google Play)
  if (Date.now() - (store.get(KEY + ':updateChecked', 0) || 0) > 864e5) setTimeout(() => checkForUpdates(false), 8000);
  const layer = () => dialog.open || !!sheetKind || app.dataset.overlay === 'on' || (mobile && mmode === 'edit');
  const mark = () => { if (layer() && !(history.state && history.state.cmLayer)) history.pushState({ cmLayer: true }, ''); };
  new MutationObserver(mark).observe(app, { attributes: true, attributeFilter: ['data-mmode', 'data-overlay', 'inert'] });
  new MutationObserver(mark).observe(dialog, { attributes: true, attributeFilter: ['open'] });
  window.addEventListener('popstate', () => {
    if (dialog.open) closeDialog();
    else if (sheetKind) closeSheet({ refocus: false });
    else if (app.dataset.overlay === 'on') toggleOutline(false);
    else if (mobile && mmode === 'edit') setMobileMode('read');
    if (layer()) history.pushState({ cmLayer: true }, ''); // more to close: keep catching Back
  });
}
phoneMQ.addEventListener?.('change', applyMobile);
mobileReady = true;

if (MOBILE_APP) {
  // "Open in Cowdrey.MD" from Files, Mail or another app: the file arrives through the native side.
  const takeOpened = () => NATIVE.core.invoke('take_opened_files').then(async (files) => {
    if (!files || !files.length) return;
    const list = [];
    for (const f of files) {
      if (f.path && f.path.includes('://')) { const file = await readContentUri(f.path); if (file) list.push(file); } // Android
      else list.push(new File([f.content], f.name, { type: 'text/markdown' }));
    }
    if (!list.length) return;
    openFiles(list);
    if (mobile) setMobileMode('read');
  }).catch(() => {});
  NATIVE.event.listen('open-files', takeOpened);
  takeOpened(); // a file that launched the app
  document.addEventListener('visibilitychange', () => { if (!document.hidden) takeOpened(); }); // handed over while in the background
}
if (MOBILE_APP) {
  // A web view has no new tabs, so links that would open one (or leave the page) open in Safari instead.
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || !/^(https?:|mailto:|tel:)/i.test(a.getAttribute('href'))) return;
    e.preventDefault();
    openExternal(a.href);
  }, true);
}
if (TAURI) {
  const takeOpened = () => TAURI.core.invoke('take_opened_files').then((files) => { if (files && files.length) openPathsAsDocs(files); }).catch(() => {});
  TAURI.event.listen('open-files', takeOpened);
  setTimeout(takeOpened, 0);
  // quiet daily check at launch
  if (Date.now() - (store.get(KEY + ':updateChecked', 0) || 0) > 864e5) setTimeout(() => checkForUpdates(false), 5000);
  TAURI.event.listen('menu-command', (e) => {
    const c = C[e.payload]; if (!c) return;
    lastMenuJson = ''; // macOS flips check marks itself; always resend the true state
    const f = document.activeElement;
    const inField = f && f.matches && f.matches('input, textarea, select') && !f.closest('.CodeMirror');
    if (inField && !c.global) { updateNativeMenu(); return; } // a shortcut typed in a text field must not edit the document
    runCmd(e.payload); updateNativeMenu();
  });
  let quitAsked = false;
  TAURI.event.listen('flush-and-quit', () => {
    const quit = () => { try { flushSave(); } finally { TAURI.core.invoke('quit_app').catch(() => {}); } };
    const unsaved = docs.filter(isUnsaved);
    if (!unsaved.length) return quit();
    TAURI.core.invoke('hold_quit', { hold: true }).catch(() => {}); // keep the app open while we ask
    flushSave();
    if (quitAsked) return; quitAsked = true;
    const one = unsaved.length === 1;
    openDialog({
      title: one ? `Save changes to “${baseName(unsaved[0].path)}” before quitting?` : `You have unsaved changes in ${unsaved.length} files`,
      body: (one ? '' : `<ul class="unsaved-list">${unsaved.map((d) => `<li>${esc(baseName(d.path))}</li>`).join('')}</ul>`) + '<p>Your changes will be lost if you don’t save them.</p>',
      actions: [
        { label: 'Cancel' },
        { label: 'Don’t save', run: () => { unsaved.forEach(revertToDisk); quit(); } },
        { label: one ? 'Save' : 'Save all', primary: true, run: () => { saveAll().then((ok) => { if (ok) quit(); }); } },
      ],
    });
    // However the prompt closes, quitting is allowed again; a choice above that quits does so itself.
    const onClose = () => { if (dialog.open) return; dialog.removeEventListener('close', onClose); quitAsked = false; TAURI.core.invoke('hold_quit', { hold: false }).catch(() => {}); };
    dialog.addEventListener('close', onClose);
  });
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a) return;
    const href = a.getAttribute('href');
    if (/^(https?:|mailto:)/i.test(href)) { e.preventDefault(); TAURI.opener.openUrl(a.href).catch(() => {}); return; }
    if (href.startsWith('#') || !preview.contains(a)) return;
    e.preventDefault();
    let target;
    try { target = href.startsWith('file:') ? decodeURIComponent(new URL(href).pathname) : decodeURI(href.split('#')[0]); }
    catch { toast('That link could not be read.'); return; }
    const d = cur();
    if (!/\.(md|markdown|mdown|mkdn?|txt)$/i.test(target)) { toast('Only links to Markdown files and web pages open from here.'); return; }
    if (!d.path && !target.startsWith('/')) { toast('Save this document first so links to nearby files can be found.'); return; }
    TAURI.core.invoke('read_text_file', { path: resolvePath(d.path || '/', target) }).then((f) => openPathsAsDocs([f])).catch((err) => toast(String(err)));
  }, true);
  C.saveMd.label = 'Export Markdown (.md)…';
  C.exportHtml.label = 'Export web page (.html)…';
  C.exportDocx.label = 'Export Word document (.docx)…';
  setSaveState = ((orig) => (kind) => { orig(kind); if (kind === 'saved') saveStateEl.querySelector('span').textContent = cur() && cur().path ? `Autosaved · ${fmtKey('Mod-s')} saves ${baseName(cur().path)}` : `Autosaved · ${fmtKey('Mod-s')} saves to a file`; })(setSaveState);
}

/* ================================================================
   Boot
   ================================================================ */
buildMd();
app.dataset.outline = S.outline ? 'on' : 'off';
applySidebar();
applySidebarMode();
if (window.innerWidth <= 760 && !store.get(KEY + ':settings', null)) { S.view = 'editor'; S.ribbonCollapsed = true; }
app.dataset.view = S.view;
renderRibbon();
applyTheme(); applyEditorPrefs(); applyPagePrefs();
setSideTab(S.sideTab);
if (S.allClosed && !S.openTabs.length) setEmpty(true); else openDoc(currentId);
refreshState(); refreshIcons();
if (window.innerWidth > 760 && !phoneMQ.matches) cm.focus();
if (firstRun) persist(); else setSaveState('saved');
applyMobile(); mobileTitle();
askTerms();
document.addEventListener('visibilitychange', () => { if (!document.hidden) askTerms(); }); // apps stay open for days
window.addEventListener('resize', debounce(() => { cm.refresh(); sizePage(); buildLineMap(); }, 120));
document.fonts && document.fonts.ready.then(() => { cm.refresh(); sizePage(); buildLineMap(); });
})();
