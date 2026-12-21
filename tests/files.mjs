// File management in the desktop apps (Mac and Windows), checked against how Microsoft Word and Adobe Acrobat Pro
// behave: Save, Save As, Save a Copy, Rename, Move To, Duplicate, Revert to Saved, Export, Open, Close and the window
// title. The native side (desktop/src-tauri/src/lib.rs) is replaced by an in-memory file system with the same
// commands, so every write, rename and dialog the page asks for can be checked.
// Run: (cd desktop && npm ci) && node tests/files.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
let playwright;
try { playwright = require('playwright'); } catch { playwright = require('/opt/node22/lib/node_modules/playwright'); }
const { chromium } = playwright;
const exe = fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined;
const NM = path.join(root, 'desktop/node_modules');
const DOC = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const TERMS_HASH = /TERMS_BUILT = \{ hash: '([0-9a-f]{8})'/.exec(DOC)[1];
const localFor = (url) => { const m = url.match(/^https:\/\/cdn\.jsdelivr\.net\/npm\/((?:@[^/]+\/)?[^@/]+)@[^/]+\/(.+)$/); return m ? path.join(NM, m[1], m[2]) : null; };

const browser = await chromium.launch({ executablePath: exe });
const results = [];

// The desktop app's native side, in memory. `platform` is 'mac' or 'windows'; `files` are on disk at launch, `open`
// are handed over as if double-clicked in Finder or File Explorer.
function nativeMock({ platform, files, open }) {
  window.__fs = { ...files };
  window.__calls = [];
  window.__dialogs = [];
  window.__saveAnswers = [];
  window.__openAnswer = null;
  window.__readOnly = new Set();
  window.__pending = [...open];
  window.__handlers = {};
  if (platform === 'windows') Object.defineProperty(navigator, 'platform', { get: () => 'Win32' });
  else Object.defineProperty(navigator, 'platform', { get: () => 'MacIntel' });
  localStorage.setItem('cowdrey.md:updateChecked', String(Date.now()));
  const base = (p) => p.split(/[\\/]/).pop();
  const file = (p) => ({ path: p, name: base(p), content: window.__fs[p] });
  window.__TAURI__ = {
    core: { invoke: async (c, a = {}) => {
      window.__calls.push([c, a]);
      switch (c) {
        case 'take_opened_files': { const f = window.__pending.filter((p) => p in window.__fs).map(file); window.__pending = []; return f; }
        case 'read_text_file': if (!(a.path in window.__fs)) throw `Could not read ${a.path}`; return file(a.path);
        case 'write_text_file': if (window.__readOnly.has(a.path)) throw 'Permission denied (os error 13)'; window.__fs[a.path] = a.contents; return null;
        case 'write_binary_file': window.__fs[a.path] = '<binary ' + a.base64.length + '>'; return null;
        case 'rename_file':
          if (!(a.from in window.__fs)) throw `${a.from} is not there any more`;
          if (a.to in window.__fs && a.to.toLowerCase() !== a.from.toLowerCase() && !a.overwrite) throw 'exists';
          window.__fs[a.to] = window.__fs[a.from]; if (a.to !== a.from) delete window.__fs[a.from]; return null;
        case 'file_exists': return a.path in window.__fs;
        case 'save_pdf': window.__fs[a.path] = '%PDF'; return null;
        case 'set_document': window.__doc = a; return null;
        case 'set_menu': window.__menu = a.menus; return null;
        default: return null;
      }
    } },
    app: { getVersion: async () => '2.2.0' },
    dialog: {
      save: async (o) => { window.__dialogs.push(['save', o]); return window.__saveAnswers.length ? window.__saveAnswers.shift() : null; },
      open: async (o) => { window.__dialogs.push(['open', o]); return window.__openAnswer; },
    },
    opener: { openUrl: async () => {}, revealItemInDir: async (p) => { window.__calls.push(['reveal', p]); } },
    event: { listen: async (name, fn) => { window.__handlers[name] = fn; } },
  };
}

async function desktop({ platform = 'mac', files = {}, open = [] } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.addInitScript((h) => { if (!localStorage.getItem('cowdrey.md:terms')) localStorage.setItem('cowdrey.md:terms', JSON.stringify(h)); }, TERMS_HASH);
  await page.addInitScript(nativeMock, { platform, files, open });
  await ctx.route('**/*', async (route) => {
    const u = route.request().url();
    if (u === 'https://app.test/') return route.fulfill({ body: DOC, contentType: 'text/html' });
    const f = localFor(u);
    if (f && fs.existsSync(f)) return route.fulfill({ body: fs.readFileSync(f), contentType: 'application/javascript' });
    return route.abort();
  });
  await page.goto('https://app.test/');
  await page.waitForFunction(() => document.querySelector('.CodeMirror') && document.querySelector('#ribbonBody .r-group'), null, { timeout: 15000 });
  await page.waitForTimeout(500);
  page.ctx = ctx;
  page.mod = platform === 'mac' ? 'Meta' : 'Control'; // Cmd on the Mac, Ctrl on Windows
  return page;
}
const settle = (p, ms = 250) => p.waitForTimeout(ms);
const cmv = (p) => p.evaluate(() => document.querySelector('.CodeMirror').CodeMirror.getValue());
const type = async (p, text) => { await p.evaluate((t) => { const cm = document.querySelector('.CodeMirror').CodeMirror; cm.focus(); cm.setCursor(cm.lineCount(), 0); cm.replaceSelection(t); }, text); await settle(p, 300); };
const setDoc = async (p, text) => { await p.evaluate((t) => { const cm = document.querySelector('.CodeMirror').CodeMirror; cm.setValue(t); cm.focus(); }, text); await settle(p, 300); };
const run = async (p, id) => { await p.evaluate((id) => window.__cowdreyTest.run(id), id); await settle(p, 400); };
const menuItem = (p, id) => p.evaluate((id) => {
  const MENU = window.__menu || [];
  for (const m of MENU) for (const it of m.items) if (it.id === 'cmd:' + id) return { menu: m.title, ...it };
  return null;
}, id);
const disk = (p) => p.evaluate(() => window.__fs);
const tabs = (p) => p.$$eval('.doc-tab', (els) => els.map((e) => e.querySelector('.open span').textContent + (e.classList.contains('unsaved') ? '*' : '')));
const dialogText = (p) => p.evaluate(() => (document.querySelector('#dialog[open]') || {}).textContent || '');
const clickDialog = async (p, label) => { await p.click(`#dialog[open] .btn:text-is("${label}")`); await settle(p, 400); };
const toast = (p) => p.textContent('#toast');
const lastSave = (p) => p.evaluate(() => window.__dialogs.filter((d) => d[0] === 'save').pop()?.[1]);
const calls = (p, name) => p.evaluate((n) => window.__calls.filter((c) => c[0] === n).map((c) => c[1]), name);

async function test(name, fn) {
  const t0 = Date.now();
  try { await fn(); results.push({ name, ok: true, ms: Date.now() - t0 }); }
  catch (e) { results.push({ name, ok: false, err: e.message.split('\n')[0] }); }
}
function eq(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg || 'expected'}: ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); }
function ok(c, msg) { if (!c) throw new Error(msg); }

const MAC_FILES = { '/Users/me/Documents/Report.md': '# Report\n\nQuarterly numbers.', '/Users/me/Documents/Notes.md': '# Notes\n' };

await test('1. Save on a new document opens Save As, named after it, and the document becomes that file (Word: ⌘S on Document1)', async () => {
  const p = await desktop();
  await run(p, 'newDoc'); await setDoc(p, '# Budget 2027\n\nDraft.');
  await p.evaluate(() => window.__saveAnswers.push('/Users/me/Documents/Budget 2027.md'));
  await p.keyboard.press(p.mod + '+s'); await settle(p, 500);
  const o = await lastSave(p);
  ok(o && /Budget 2027\.md$/.test(o.defaultPath), 'Save panel suggests the title: ' + JSON.stringify(o));
  eq((await disk(p))['/Users/me/Documents/Budget 2027.md'], '# Budget 2027\n\nDraft.', 'file written');
  ok((await tabs(p)).includes('Budget 2027'), 'tab is named after the file: ' + (await tabs(p)));
  await type(p, '\nMore.');
  ok((await tabs(p)).includes('Budget 2027*'), 'later edits show as unsaved');
  await p.keyboard.press(p.mod + '+s'); await settle(p, 400);
  eq((await disk(p))['/Users/me/Documents/Budget 2027.md'], '# Budget 2027\n\nDraft.\nMore.', 'second Save writes the same file without asking');
  eq((await p.evaluate(() => window.__dialogs.filter((d) => d[0] === 'save').length)), 1, 'Save panel shown once');
  eq(p.errors, [], 'page errors'); await p.ctx.close();
});

await test('2. Save As writes a new file in the same folder, leaves the old one alone, and later saves go to the new file', async () => {
  const p = await desktop({ files: MAC_FILES, open: ['/Users/me/Documents/Report.md'] });
  await type(p, '\nQ3 added.');
  await p.evaluate(() => window.__saveAnswers.push('/Users/me/Documents/Report v2.md'));
  await p.keyboard.press(p.mod + '+Shift+s'); await settle(p, 500);
  const o = await lastSave(p);
  eq(o.defaultPath, '/Users/me/Documents/Report.md', 'Save As starts in the file’s folder, with its name');
  const fsNow = await disk(p);
  eq(fsNow['/Users/me/Documents/Report.md'], '# Report\n\nQuarterly numbers.', 'original untouched');
  eq(fsNow['/Users/me/Documents/Report v2.md'], '# Report\n\nQuarterly numbers.\nQ3 added.', 'new file written');
  ok((await tabs(p)).includes('Report v2'), 'tab follows the new file');
  await type(p, '\nQ4.'); await p.keyboard.press(p.mod + '+s'); await settle(p, 400);
  ok((await disk(p))['/Users/me/Documents/Report v2.md'].endsWith('Q4.'), 'Save writes the new file');
  eq((await disk(p))['/Users/me/Documents/Report.md'], '# Report\n\nQuarterly numbers.', 'original still untouched');
  eq(p.errors, [], 'page errors'); await p.ctx.close();
});

await test('3. Save a Copy writes a copy and keeps working on the original (Word: Save a Copy; Acrobat: Save As copy)', async () => {
  const p = await desktop({ files: MAC_FILES, open: ['/Users/me/Documents/Report.md'] });
  const item = await menuItem(p, 'saveCopy');
  ok(item && item.menu === 'File', 'File menu has Save a Copy…');
  await type(p, '\nUnsaved line.');
  await p.evaluate(() => window.__saveAnswers.push('/Users/me/Desktop/Report copy.md'));
  await run(p, 'saveCopy'); await settle(p, 300);
  eq((await lastSave(p)).defaultPath, '/Users/me/Documents/Report copy.md', 'suggests “Report copy.md” beside the file');
  eq((await disk(p))['/Users/me/Desktop/Report copy.md'], '# Report\n\nQuarterly numbers.\nUnsaved line.', 'copy has the current text');
  ok((await tabs(p)).includes('Report*'), 'still the original, still unsaved: ' + (await tabs(p)));
  await p.keyboard.press(p.mod + '+s'); await settle(p, 400);
  ok((await disk(p))['/Users/me/Documents/Report.md'].includes('Unsaved line.'), 'Save still goes to the original');
  eq(p.errors, [], 'page errors'); await p.ctx.close();
});

await test('4. Rename… renames the file on disk, keeps it open, and updates Open Recent (Word: File › Rename)', async () => {
  const p = await desktop({ files: MAC_FILES, open: ['/Users/me/Documents/Report.md'] });
  const item = await menuItem(p, 'renameDoc');
  eq(item && item.label, 'Rename…', 'File › Rename…');
  await run(p, 'renameDoc');
  ok((await dialogText(p)).includes('Rename'), 'Rename dialog');
  eq(await p.inputValue('#dialog[open] input'), 'Report', 'field holds the name without .md');
  await p.fill('#dialog[open] input', 'Annual Report'); await p.keyboard.press('Enter'); await settle(p, 500);
  const fsNow = await disk(p);
  ok(!('/Users/me/Documents/Report.md' in fsNow), 'old name gone');
  eq(fsNow['/Users/me/Documents/Annual Report.md'], '# Report\n\nQuarterly numbers.', 'file renamed, text unchanged');
  ok((await tabs(p)).includes('Annual Report'), 'tab renamed');
  const recent = await p.evaluate(() => JSON.parse(localStorage.getItem('cowdrey.md:recent')));
  eq(recent[0], '/Users/me/Documents/Annual Report.md', 'Open Recent has the new name');
  ok(!recent.includes('/Users/me/Documents/Report.md'), 'and not the old one');
  await type(p, '\nAfter rename.'); await p.keyboard.press(p.mod + '+s'); await settle(p, 400);
  ok((await disk(p))['/Users/me/Documents/Annual Report.md'].endsWith('After rename.'), 'Save goes to the renamed file');
  eq(p.errors, [], 'page errors'); await p.ctx.close();
});

await test('5. Renaming to a name already in the folder is refused and nothing changes', async () => {
  const p = await desktop({ files: MAC_FILES, open: ['/Users/me/Documents/Report.md'] });
  await run(p, 'renameDoc');
  await p.fill('#dialog[open] input', 'Notes'); await p.keyboard.press('Enter'); await settle(p, 500);
  ok(/already/i.test(await dialogText(p) + await toast(p)), 'says the name is taken: ' + (await dialogText(p)) + (await toast(p)));
  const fsNow = await disk(p);
  eq(fsNow['/Users/me/Documents/Notes.md'], '# Notes\n', 'other file not overwritten');
  eq(fsNow['/Users/me/Documents/Report.md'], '# Report\n\nQuarterly numbers.', 'file kept its name');
  await p.keyboard.press('Escape'); await settle(p, 200);
  ok((await tabs(p)).includes('Report'), 'tab kept its name');
  eq(p.errors, [], 'page errors'); await p.ctx.close();
});

await test('6. Renaming in the title box: Escape cancels, Enter renames the file once (not on every keystroke)', async () => {
  const p = await desktop({ files: MAC_FILES, open: ['/Users/me/Documents/Report.md'] });
  await p.click('#docTitle'); await p.fill('#docTitle', 'Throwaway'); await p.keyboard.press('Escape'); await settle(p, 300);
  eq(await p.inputValue('#docTitle'), 'Report', 'Escape puts the name back');
  ok('/Users/me/Documents/Report.md' in (await disk(p)), 'file not renamed');
  await p.click('#docTitle'); await p.fill('#docTitle', 'Board Report'); await p.keyboard.press('Enter'); await settle(p, 500);
  eq((await calls(p, 'rename_file')).length, 1, 'one rename');
  ok('/Users/me/Documents/Board Report.md' in (await disk(p)), 'file renamed');
  eq(p.errors, [], 'page errors'); await p.ctx.close();
});

await test('7. Duplicate opens an untitled copy beside the original; Save asks where, starting in the original’s folder (macOS Duplicate)', async () => {
  const p = await desktop({ files: MAC_FILES, open: ['/Users/me/Documents/Report.md'] });
  const item = await menuItem(p, 'duplicateDoc');
  ok(item && item.menu === 'File', 'File menu has Duplicate');
  await type(p, '\nDraft line.');
  await run(p, 'duplicateDoc');
  eq(await cmv(p), '# Report\n\nQuarterly numbers.\nDraft line.', 'copy has the current text');
  const t = await tabs(p);
  ok(t.includes('Report copy') && t.some((x) => x.startsWith('Report') && x !== 'Report copy'), 'new tab beside the original: ' + t);
  ok(!(await disk(p))['/Users/me/Documents/Report copy.md'], 'not written until saved');
  await p.evaluate(() => window.__saveAnswers.push('/Users/me/Documents/Report copy.md'));
  await p.keyboard.press(p.mod + '+s'); await settle(p, 500);
  eq((await lastSave(p)).defaultPath, '/Users/me/Documents/Report copy.md', 'Save panel starts in the original’s folder');
  eq((await disk(p))['/Users/me/Documents/Report.md'], '# Report\n\nQuarterly numbers.', 'original file untouched');
  eq(p.errors, [], 'page errors'); await p.ctx.close();
});

await test('8. Revert to Saved throws away changes after asking, and is greyed out with nothing to revert (Acrobat: File › Revert)', async () => {
  const p = await desktop({ files: MAC_FILES, open: ['/Users/me/Documents/Report.md'] });
  let item = await menuItem(p, 'revertDoc');
  ok(item && item.menu === 'File', 'File menu has Revert');
  eq(item.enabled, false, 'greyed out when there is nothing to revert');
  await type(p, '\nOops.'); await settle(p, 300);
  item = await menuItem(p, 'revertDoc');
  eq(item.enabled, true, 'enabled after an edit');
  await run(p, 'revertDoc');
  ok(/revert/i.test(await dialogText(p)), 'asks first');
  await clickDialog(p, 'Revert');
  eq(await cmv(p), '# Report\n\nQuarterly numbers.', 'back to the saved text');
  ok((await tabs(p)).includes('Report'), 'no unsaved mark');
  eq(p.errors, [], 'page errors'); await p.ctx.close();
});

await test('9. Revert reads the file again, so it picks up a newer copy saved by another app', async () => {
  const p = await desktop({ files: MAC_FILES, open: ['/Users/me/Documents/Report.md'] });
  await type(p, '\nMine.');
  await p.evaluate(() => { window.__fs['/Users/me/Documents/Report.md'] = '# Report\n\nFrom another app.'; });
  await run(p, 'revertDoc'); await clickDialog(p, 'Revert');
  eq(await cmv(p), '# Report\n\nFrom another app.', 'file’s current text');
  eq(p.errors, [], 'page errors'); await p.ctx.close();
});

await test('10. The window title is the file’s name and shows when it has unsaved changes (Mac: the dot in the close button)', async () => {
  const p = await desktop({ files: MAC_FILES, open: ['/Users/me/Documents/Report.md'] });
  let doc = await p.evaluate(() => window.__doc);
  eq(doc && { title: doc.title, path: doc.path, edited: doc.edited }, { title: 'Report.md', path: '/Users/me/Documents/Report.md', edited: false }, 'title on open');
  await type(p, '\nEdit.');
  doc = await p.evaluate(() => window.__doc);
  eq(doc.edited, true, 'edited after a change');
  await p.keyboard.press(p.mod + '+s'); await settle(p, 400);
  doc = await p.evaluate(() => window.__doc);
  eq(doc.edited, false, 'clean after Save');
  await run(p, 'newDoc'); await settle(p, 200);
  doc = await p.evaluate(() => window.__doc);
  eq({ title: doc.title, path: doc.path }, { title: 'Untitled document', path: null }, 'untitled document');
  eq(p.errors, [], 'page errors'); await p.ctx.close();
});

await test('11. Exports start in the document’s folder, are named after it, and do not change which file is open', async () => {
  const p = await desktop({ files: MAC_FILES, open: ['/Users/me/Documents/Report.md'] });
  await type(p, '\nUnsaved.');
  const expect = { saveMd: 'Report.md', exportHtml: 'Report.html', exportDocx: 'Report.docx', exportPdf: 'Report.pdf' };
  for (const [id, name] of Object.entries(expect)) {
    const out = '/Users/me/Exports/' + name;
    await p.evaluate((o) => window.__saveAnswers.push(o), out);
    await run(p, id); await settle(p, 600);
    eq((await lastSave(p)).defaultPath, '/Users/me/Documents/' + name, id + ' starts beside the document');
    ok(out in (await disk(p)), id + ' wrote ' + out);
  }
  ok((await tabs(p)).includes('Report*'), 'still the same file, still unsaved: ' + (await tabs(p)));
  await p.keyboard.press(p.mod + '+s'); await settle(p, 400);
  ok((await disk(p))['/Users/me/Documents/Report.md'].endsWith('Unsaved.'), 'Save still writes Report.md');
  eq(p.errors, [], 'page errors'); await p.ctx.close();
});

await test('12. A Windows file (CRLF line endings, byte-order mark) opens clean and saves back the same way', async () => {
  const p = await desktop({ platform: 'windows', files: { 'C:\\Users\\me\\Documents\\Win.md': '\uFEFF# Win\r\n\r\nLine one.\r\nLine two.\r\n' }, open: ['C:\\Users\\me\\Documents\\Win.md'] });
  eq(await cmv(p), '# Win\n\nLine one.\nLine two.\n', 'text shown without the mark or carriage returns');
  ok((await tabs(p)).includes('Win'), 'not marked unsaved just for opening: ' + (await tabs(p)));
  await type(p, 'Line three.');
  await p.keyboard.press(p.mod + '+s'); await settle(p, 400);
  eq((await disk(p))['C:\\Users\\me\\Documents\\Win.md'], '\uFEFF# Win\r\n\r\nLine one.\r\nLine two.\r\nLine three.', 'saved with CRLF and the mark');
  ok((await tabs(p)).includes('Win'), 'clean after Save');
  eq(p.errors, [], 'page errors'); await p.ctx.close();
});

await test('13. When a file can’t be written (read-only, no permission), Save explains and offers Save As (Word: “This file is read-only”)', async () => {
  const p = await desktop({ files: MAC_FILES, open: ['/Users/me/Documents/Report.md'] });
  await p.evaluate(() => window.__readOnly.add('/Users/me/Documents/Report.md'));
  await type(p, '\nNew.');
  await p.keyboard.press(p.mod + '+s'); await settle(p, 400);
  const t = await dialogText(p);
  ok(/couldn.t save|could not save/i.test(t) && /Save As/i.test(t), 'dialog offers Save As: ' + t);
  await p.evaluate(() => window.__saveAnswers.push('/Users/me/Desktop/Report.md'));
  await clickDialog(p, 'Save As…'); await settle(p, 400);
  ok((await disk(p))['/Users/me/Desktop/Report.md'].endsWith('New.'), 'saved elsewhere');
  eq(p.errors, [], 'page errors'); await p.ctx.close();
});

await test('14. Opening a file that is already open goes to its tab instead of opening it twice', async () => {
  const p = await desktop({ files: MAC_FILES, open: ['/Users/me/Documents/Report.md', '/Users/me/Documents/Notes.md'] });
  eq((await tabs(p)).length, 2, 'two tabs');
  await p.evaluate(() => { window.__openAnswer = ['/Users/me/Documents/Report.md']; });
  await p.keyboard.press(p.mod + '+o'); await settle(p, 500);
  eq((await tabs(p)).length, 2, 'still two tabs');
  ok((await cmv(p)).startsWith('# Report'), 'Report is shown');
  const o = await p.evaluate(() => window.__dialogs.filter((d) => d[0] === 'open').pop()[1]);
  ok(o.multiple && o.filters[0].extensions.includes('md'), 'Open lets you pick several Markdown files');
  eq(p.errors, [], 'page errors'); await p.ctx.close();
});

await test('15. Move To… moves the file to another folder and keeps it open (macOS File › Move To)', async () => {
  const p = await desktop({ files: MAC_FILES, open: ['/Users/me/Documents/Report.md'] });
  const item = await menuItem(p, 'moveDoc');
  ok(item && item.menu === 'File', 'File menu has Move To…');
  await p.evaluate(() => window.__saveAnswers.push('/Users/me/Archive/Report.md'));
  await run(p, 'moveDoc'); await settle(p, 400);
  const fsNow = await disk(p);
  ok(!('/Users/me/Documents/Report.md' in fsNow) && fsNow['/Users/me/Archive/Report.md'] === '# Report\n\nQuarterly numbers.', 'moved: ' + Object.keys(fsNow));
  await type(p, '\nMoved.'); await p.keyboard.press(p.mod + '+s'); await settle(p, 400);
  ok((await disk(p))['/Users/me/Archive/Report.md'].endsWith('Moved.'), 'Save goes to the new place');
  eq(p.errors, [], 'page errors'); await p.ctx.close();
});

await test('16. Windows: paths with backslashes, Show in File Explorer, Ctrl shortcuts and no second menu bar', async () => {
  const p = await desktop({ platform: 'windows', files: { 'C:\\Users\\me\\Documents\\Plan.md': '# Plan\n', 'C:\\Users\\me\\Desktop\\Plan.md': '# Other plan\n' }, open: ['C:\\Users\\me\\Documents\\Plan.md', 'C:\\Users\\me\\Desktop\\Plan.md'] });
  const dirs = await p.$$eval('.doc-tab .tab-dir', (els) => els.map((e) => e.textContent));
  eq(dirs.sort(), ['Desktop', 'Documents'], 'same-name tabs show their folder');
  eq((await calls(p, 'set_menu')).length, 0, 'no native menu bar over the in-app menus');
  ok(/Ctrl\+S/.test(await p.textContent('#saveState')), 'status shows Ctrl+S: ' + (await p.textContent('#saveState')));
  await p.click('[data-menu="0"]'); await settle(p, 150);
  const fileMenu = await p.textContent('#popover');
  await p.keyboard.press('Escape');
  ok(fileMenu.includes('Show in File Explorer') && !fileMenu.includes('Finder'), 'File menu: Show in File Explorer');
  await type(p, '\nx');
  await p.evaluate(() => window.__saveAnswers.push('C:\\Users\\me\\Desktop\\Plan 2.md'));
  await p.keyboard.press(p.mod + '+Shift+s'); await settle(p, 400);
  eq((await lastSave(p)).defaultPath, 'C:\\Users\\me\\Desktop\\Plan.md', 'Save As starts in the file’s folder');
  await run(p, 'renameDoc'); await p.fill('#dialog[open] input', 'Plan B'); await p.keyboard.press('Enter'); await settle(p, 400);
  ok('C:\\Users\\me\\Desktop\\Plan B.md' in (await disk(p)), 'renamed with a Windows path: ' + Object.keys(await disk(p)));
  eq(p.errors, [], 'page errors'); await p.ctx.close();
});

await test('17. Windows: Check for updates offers the Windows installer, not the Mac disk image', async () => {
  const p = await desktop({ platform: 'windows' });
  await p.route('https://api.github.com/**', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ tag_name: 'v9.0.0', assets: [{ name: 'Cowdrey.MD.dmg', browser_download_url: 'https://x/Cowdrey.MD.dmg' }, { name: 'Cowdrey.MD-Setup.exe', browser_download_url: 'https://x/Cowdrey.MD-Setup.exe' }] }) }));
  const opened = [];
  await p.exposeFunction('__opened', (u) => opened.push(u));
  await p.evaluate(() => { window.__TAURI__.opener.openUrl = async (u) => window.__opened(u); });
  await run(p, 'checkUpdates'); await settle(p, 600);
  const t = await dialogText(p);
  ok(t.includes('9.0.0') && !/Applications/.test(t), 'Windows wording: ' + t);
  await clickDialog(p, 'Download'); await settle(p, 200);
  eq(opened, ['https://x/Cowdrey.MD-Setup.exe'], 'downloads the installer');
  eq(p.errors, [], 'page errors'); await p.ctx.close();
});

await test('18. Closing a document with unsaved changes asks Save / Don’t Save / Cancel, and quitting asks for every unsaved file', async () => {
  const p = await desktop({ files: MAC_FILES, open: ['/Users/me/Documents/Report.md', '/Users/me/Documents/Notes.md'] });
  await type(p, '\nNotes edit.');
  await p.click('.doc-tab:has(.open span:text-is("Report"))'); await settle(p, 200);
  await type(p, '\nReport edit.');
  await p.keyboard.press(p.mod + '+w'); await settle(p, 300);
  const t = await dialogText(p);
  ok(t.includes('Save changes to “Report.md”') && t.includes('Don’t save') && t.includes('Cancel'), 'close asks: ' + t);
  await clickDialog(p, 'Cancel');
  eq((await tabs(p)).length, 2, 'Cancel keeps it open');
  await p.evaluate(() => window.__handlers['flush-and-quit']()); await settle(p, 300);
  const q = await dialogText(p);
  ok(q.includes('2 files') && q.includes('Report.md') && q.includes('Notes.md'), 'quit lists both: ' + q);
  await clickDialog(p, 'Save all'); await settle(p, 400);
  const fsNow = await disk(p);
  ok(fsNow['/Users/me/Documents/Report.md'].endsWith('Report edit.') && fsNow['/Users/me/Documents/Notes.md'].endsWith('Notes edit.'), 'both saved');
  ok((await calls(p, 'quit_app')).length === 1, 'then quits');
  eq(p.errors, [], 'page errors'); await p.ctx.close();
});

await test('19. Show in Finder and Copy file path are in the File menu for a saved file and greyed out for an unsaved one', async () => {
  const p = await desktop({ files: MAC_FILES, open: ['/Users/me/Documents/Report.md'] });
  let item = await menuItem(p, 'revealFile');
  ok(item && item.label === 'Show in Finder' && item.enabled !== false, 'Show in Finder for a saved file');
  await run(p, 'revealFile');
  eq((await calls(p, 'reveal')).pop(), '/Users/me/Documents/Report.md', 'reveals the file');
  await run(p, 'newDoc'); await settle(p, 300);
  item = await menuItem(p, 'revealFile');
  eq(item.enabled, false, 'greyed out for a document that is not a file yet');
  item = await menuItem(p, 'moveDoc');
  eq(item.enabled, false, 'Move To greyed out too');
  eq(p.errors, [], 'page errors'); await p.ctx.close();
});

await test('20. Save As to a different name removes nothing and opening the old file again opens it in its own tab', async () => {
  const p = await desktop({ files: MAC_FILES, open: ['/Users/me/Documents/Report.md'] });
  await p.evaluate(() => window.__saveAnswers.push('/Users/me/Documents/Report final.md'));
  await run(p, 'saveAs'); await settle(p, 400);
  await p.evaluate(() => { window.__pending.push('/Users/me/Documents/Report.md'); window.__handlers['open-files'](); }); await settle(p, 500);
  const t = await tabs(p);
  ok(t.includes('Report') && t.includes('Report final'), 'both files open: ' + t);
  eq(p.errors, [], 'page errors'); await p.ctx.close();
});

await test('21. Save As onto a file that is already there asks before replacing it; Cancel leaves both files alone', async () => {
  const p = await desktop({ files: MAC_FILES, open: ['/Users/me/Documents/Report.md'] });
  await type(p, '\nChanged.');
  await p.evaluate(() => window.__saveAnswers.push('/Users/me/Documents/Notes.md'));
  await p.keyboard.press(p.mod + '+Shift+s'); await settle(p, 400);
  const t = await dialogText(p);
  ok(t.includes('Replace “Notes.md”?') && t.includes('already exists in “Documents”') && t.includes('overwrite'), 'warns: ' + t);
  await clickDialog(p, 'Cancel');
  eq((await disk(p))['/Users/me/Documents/Notes.md'], '# Notes\n', 'Notes.md untouched');
  ok((await tabs(p)).includes('Report*'), 'still Report, still unsaved');
  await p.evaluate(() => window.__saveAnswers.push('/Users/me/Documents/Notes.md'));
  await p.keyboard.press(p.mod + '+Shift+s'); await settle(p, 400);
  await p.keyboard.press('Escape'); await settle(p, 300);
  eq((await disk(p))['/Users/me/Documents/Notes.md'], '# Notes\n', 'Escape cancels too');
  eq(p.errors, [], 'page errors'); await p.ctx.close();
});

await test('22. Choosing Replace saves over the existing file', async () => {
  const p = await desktop({ files: MAC_FILES, open: ['/Users/me/Documents/Report.md'] });
  await p.evaluate(() => window.__saveAnswers.push('/Users/me/Documents/Notes.md'));
  await run(p, 'saveAs'); await settle(p, 300);
  await clickDialog(p, 'Replace'); await settle(p, 300);
  eq((await disk(p))['/Users/me/Documents/Notes.md'], '# Report\n\nQuarterly numbers.', 'replaced');
  ok((await tabs(p)).includes('Notes'), 'document is now Notes.md');
  eq(p.errors, [], 'page errors'); await p.ctx.close();
});

await test('23. Save a copy, exports, Save as PDF and Move to all ask before replacing a file', async () => {
  const files = { ...MAC_FILES, '/Users/me/Out/Report copy.md': 'old copy', '/Users/me/Out/Report.html': 'old html', '/Users/me/Out/Report.docx': 'old docx', '/Users/me/Out/Report.pdf': 'old pdf', '/Users/me/Out/Report.md': 'old md' };
  const p = await desktop({ files, open: ['/Users/me/Documents/Report.md'] });
  for (const [id, out] of [['saveCopy', 'Report copy.md'], ['exportHtml', 'Report.html'], ['exportDocx', 'Report.docx'], ['exportPdf', 'Report.pdf'], ['saveMd', 'Report.md']]) {
    await p.evaluate((o) => window.__saveAnswers.push(o), '/Users/me/Out/' + out);
    await run(p, id); await settle(p, 300);
    ok((await dialogText(p)).includes(`Replace “${out}”?`), id + ' asks');
    await clickDialog(p, 'Cancel');
    ok(/^old/.test((await disk(p))['/Users/me/Out/' + out]), id + ' left the file alone');
  }
  await p.evaluate(() => window.__saveAnswers.push('/Users/me/Out/Report.md'));
  await run(p, 'moveDoc'); await settle(p, 300);
  ok((await dialogText(p)).includes('Replace “Report.md”?'), 'Move to asks');
  await clickDialog(p, 'Cancel');
  ok('/Users/me/Documents/Report.md' in (await disk(p)) && (await disk(p))['/Users/me/Out/Report.md'] === 'old md', 'nothing moved');
  await p.evaluate(() => window.__saveAnswers.push('/Users/me/Out/Report.html'));
  await run(p, 'exportHtml'); await settle(p, 300);
  await clickDialog(p, 'Replace'); await settle(p, 300);
  ok((await disk(p))['/Users/me/Out/Report.html'].includes('<!doctype html>'), 'Replace writes the export');
  eq(p.errors, [], 'page errors'); await p.ctx.close();
});

await test('24. A name typed without .md gets it, and is checked for a file already there', async () => {
  const p = await desktop({ files: MAC_FILES, open: ['/Users/me/Documents/Report.md'] });
  await p.evaluate(() => window.__saveAnswers.push('/Users/me/Documents/Notes'));
  await run(p, 'saveAs'); await settle(p, 300);
  ok((await dialogText(p)).includes('Replace “Notes.md”?'), 'asks about Notes.md');
  await clickDialog(p, 'Cancel');
  await p.evaluate(() => window.__saveAnswers.push('/Users/me/Documents/Summary'));
  await run(p, 'saveAs'); await settle(p, 400);
  ok('/Users/me/Documents/Summary.md' in (await disk(p)) && !('/Users/me/Documents/Summary' in (await disk(p))), 'saved as Summary.md');
  eq(p.errors, [], 'page errors'); await p.ctx.close();
});

await browser.close();
const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : '\n      ' + r.err}`);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
