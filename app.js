'use strict';

/* ---------- Small helpers ---------- */

const $ = s => document.querySelector(s);
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'html') el.innerHTML = v;
    else if (k in el) el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.filter(k => k != null));
  return el;
}
const svg = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const I = {
  side: svg('<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  search: svg('<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>'),
  gear: svg('<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>'),
  dots: svg('<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="2.6"/>'),
  down: svg('<path d="m6 9 6 6 6-6"/>'),
  up: svg('<path d="M12 19V5M6 11l6-6 6 6"/>'),
  star: svg('<path d="m12 4 2.4 5 5.6.8-4 3.9.9 5.5-4.9-2.6-4.9 2.6.9-5.5-4-3.9 5.6-.8z"/>'),
  edit: svg('<path d="M4 20h4L19 9l-4-4L4 16z"/>'),
  trash: svg('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>'),
  copy: svg('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>'),
  check: svg('<path d="m5 13 4 4L19 7"/>'),
  file: svg('<path d="M6 3h8l4 4v14H6zM14 3v4h4"/>'),
  spark: '<svg class="spark" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 2v20M2 12h20M4.9 4.9l14.2 14.2M19.1 4.9 4.9 19.1M8.2 2.8l7.6 18.4M21.2 8.2 2.8 15.8"/></svg>',
};
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
const say = s => s.length > 60 ? s.slice(0, 57) + '…' : s;

let toastTimer;
function toast(msg, label, fn) {
  const t = $('#toast');
  t.replaceChildren(msg, ...(label ? [h('button', { textContent: label, onclick: () => { t.classList.remove('show'); fn(); } })] : []));
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), label ? 7000 : 3500);
}

/* ---------- Storage (IndexedDB) ---------- */
// novels:   { id, title, author, starred, opened, pos: { i, f }, chapters: [{ id, title }] }
//           downloaded ones also have source (the link) and got (every chapter title received from it)
// chapters: { id, novel, html }      images: { id, novel, blob }

const dbReady = new Promise((ok, fail) => {
  const r = indexedDB.open('reader', 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore('novels', { keyPath: 'id' });
    for (const s of ['chapters', 'images']) r.result.createObjectStore(s, { keyPath: 'id' }).createIndex('novel', 'novel');
  };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => fail(r.error);
});
const ask = r => new Promise((ok, fail) => { r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });
const dbGet = async (s, id) => ask((await dbReady).transaction(s).objectStore(s).get(id));
const dbAll = async (s, novel) => {
  const st = (await dbReady).transaction(s).objectStore(s);
  return ask(novel ? st.index('novel').getAll(novel) : st.getAll());
};
// Runs `fn(store)` in one all-or-nothing transaction.
async function dbWrite(fn) {
  const tx = (await dbReady).transaction(['novels', 'chapters', 'images'], 'readwrite');
  const done = new Promise((ok, fail) => { tx.oncomplete = ok; tx.onerror = tx.onabort = () => fail(tx.error || new Error('could not save')); });
  fn(s => tx.objectStore(s));
  return done;
}
const saveNovel = n => dbWrite(s => s('novels').put(n));
function dropNovelData(s, id) {
  s('novels').delete(id);
  for (const name of ['chapters', 'images'])
    s(name).index('novel').openCursor(id).onsuccess = e => { const c = e.target.result; if (c) { c.delete(); c.continue(); } };
}

/* ---------- State ---------- */

let novels = [];
let cur = null;             // the open novel, or null on the home screen
let shown = { from: 0, to: -1 };  // range of chapters in the thread
let token = 0;              // bumps on navigation, so slow loads can't land in the wrong novel
let imgUrls = new Map();

const scroller = $('#scroll'), thread = $('#thread'), input = $('#input');
const label = (n, i) => n.chapters[i]?.title || `Chapter ${i + 1}`;
const small = () => matchMedia('(max-width: 760px)').matches;

/* ---------- Settings ---------- */

const FONTS = { Serif: 'var(--serif)', Sans: 'var(--sans)', Mono: 'ui-monospace, Menlo, Consolas, monospace' };
const prefs = { theme: 'System', font: 'Serif', size: 18, lead: 1.7, width: 44 };
try { Object.assign(prefs, JSON.parse(localStorage.prefs || '{}')); } catch { /* keep defaults */ }
const darkMq = matchMedia('(prefers-color-scheme: dark)');
function applyPrefs() {
  const r = document.documentElement;
  r.dataset.theme = prefs.theme === 'Dark' || (prefs.theme === 'System' && darkMq.matches) ? 'dark' : 'light';
  r.style.setProperty('--reading', FONTS[prefs.font] || FONTS.Serif);
  r.style.setProperty('--size', prefs.size + 'px');
  r.style.setProperty('--lead', prefs.lead);
  r.style.setProperty('--measure', prefs.width + 'rem');
  localStorage.prefs = JSON.stringify(prefs);
  if (cur) goTo(cur.pos);
}
darkMq.onchange = applyPrefs;

function openSettings() {
  const seg = (name, key, opts) => h('div', { className: 'set' }, name, h('div', { className: 'seg', role: 'group', ariaLabel: name },
    ...opts.map(([text, val]) => h('button', {
      type: 'button', textContent: text, ariaPressed: String(prefs[key] === val),
      onclick: e => {
        prefs[key] = val; applyPrefs();
        for (const b of e.target.parentNode.children) b.ariaPressed = String(b === e.target);
      },
    }))));
  const step = (name, key, by, min, max) => {
    const out = h('span', { textContent: prefs[key], style: 'min-width:3em;text-align:center;align-self:center' });
    const go = d => { prefs[key] = Math.min(max, Math.max(min, +(prefs[key] + d).toFixed(1))); out.textContent = prefs[key]; applyPrefs(); };
    return h('div', { className: 'set' }, name, h('div', { className: 'seg' },
      h('button', { type: 'button', textContent: '−', ariaLabel: `Decrease ${name}`, onclick: () => go(-by) }), out,
      h('button', { type: 'button', textContent: '+', ariaLabel: `Increase ${name}`, onclick: () => go(by) })));
  };
  dialog('Settings', d => [
    seg('Appearance', 'theme', ['System', 'Light', 'Dark'].map(x => [x, x])),
    seg('Font', 'font', Object.keys(FONTS).map(x => [x, x])),
    step('Text size', 'size', 1, 12, 32),
    step('Line height', 'lead', 0.1, 1.2, 2.4),
    seg('Width', 'width', [['Narrow', 36], ['Normal', 44], ['Wide', 60]]),
    h('div', { className: 'set' }, 'Library backup', h('div', { style: 'display:flex;gap:8px' },
      h('button', { className: 'btn', type: 'button', textContent: 'Save backup', onclick: () => saveBackup().catch(oops) }),
      h('button', { className: 'btn', type: 'button', textContent: 'Restore', onclick: () => { d.close(); pickFiles('.json', null); } }))),
    h('div', { className: 'row' }, h('button', { className: 'btn go', type: 'button', textContent: 'Done', onclick: () => d.close() })),
  ]);
}

/* ---------- Dialogs and menus ---------- */

function dialog(title, build, wide) {
  const d = h('dialog', { className: wide ? 'wide' : '', ariaLabel: title });
  d.append(h('h2', { textContent: title }), ...build(d));
  d.onclose = () => d.remove();
  let downOutside = false;
  d.onpointerdown = e => { downOutside = e.target === d; };
  d.onclick = e => {
    const r = d.getBoundingClientRect();
    if (!wide && downOutside && e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) d.close();
  };
  document.body.append(d);
  d.showModal();
  return d;
}
const buttons = (d, text, fn, danger) => h('div', { className: 'row' },
  h('button', { className: 'btn', type: 'button', textContent: 'Cancel', onclick: () => d.close() }),
  h('button', { className: 'btn go' + (danger ? ' danger' : ''), type: 'button', textContent: text, onclick: () => { d.close(); Promise.resolve(fn()).catch(oops); } }));

const confirmBox = (title, text, action, fn) => dialog(title, d => [h('p', { textContent: text }), buttons(d, action, fn, true)]);
function promptBox(title, value, fn) {
  const f = h('input', { className: 'field', value, ariaLabel: title });
  dialog(title, d => {
    const row = buttons(d, 'Save', () => f.value.trim() && fn(f.value.trim()));
    f.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); row.lastChild.click(); } };
    return [f, row];
  });
  f.select();
}

let closeMenu = () => {};
function menu(anchor, items) {
  closeMenu();
  const m = h('div', { className: 'menu' }, ...items.map(([icon, text, fn, danger]) =>
    h('button', { className: danger ? 'danger' : '', html: icon, onclick: () => { closeMenu(); fn(); } }, text)));
  document.body.append(m);
  const a = anchor.getBoundingClientRect();
  m.style.left = Math.max(8, Math.min(a.left, innerWidth - m.offsetWidth - 8)) + 'px';
  m.style.top = (a.bottom + m.offsetHeight + 8 > innerHeight ? Math.max(8, a.top - m.offsetHeight - 4) : a.bottom + 4) + 'px';
  const away = e => { if (!m.contains(e.target)) closeMenu(); };
  const key = e => { if (e.key === 'Escape') { closeMenu(); anchor.focus(); } };
  setTimeout(() => document.addEventListener('pointerdown', away));
  document.addEventListener('keydown', key);
  closeMenu = () => { m.remove(); document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', key); closeMenu = () => {}; };
  m.firstChild.focus({ focusVisible: false });
}
const novelMenu = (anchor, n) => menu(anchor, [
  [I.star, n.starred ? 'Unstar' : 'Star', async () => { n.starred = !n.starred; await saveNovel(n); drawSidebar(); }],
  [I.edit, 'Rename', () => rename(n)],
  [I.file, 'Add chapters from file', () => pickFiles('.epub,.txt,.md', n)],
  ...(n.source && online ? [[I.up, 'Check for new chapters', () => download(n.source).catch(oops)]] : []),
  [I.trash, 'Delete', () => confirmBox('Delete novel?', `“${n.title}” and its ${n.chapters.length} chapters will be removed from this browser.`, 'Delete', async () => {
    await dbWrite(s => dropNovelData(s, n.id));
    novels = novels.filter(x => x !== n);
    if (cur === n) goHome(); else drawSidebar();
  }), true],
]);
const rename = n => promptBox('Rename novel', n.title, async t => { n.title = t; await saveNovel(n); drawSidebar(); drawHeader(); });

/* A filterable list in a dialog: used for finding novels and picking chapters. */
function listBox(title, placeholder, count, row, open, start = 0) {
  const f = h('input', { className: 'field', placeholder, ariaLabel: placeholder });
  const list = h('div', { className: 'list' });
  const d = dialog(title, () => [f, list]);
  const draw = () => {
    const q = f.value.trim().toLowerCase();
    const rows = [];
    for (let i = 0; i < count; i++) {
      const r = row(i);
      if (!q || r.text.toLowerCase().includes(q) || r.n === q)
        rows.push(h('button', { type: 'button', className: r.on ? 'on' : '', onclick: () => { d.close(); open(i); } },
          r.n && h('span', { className: 'n', textContent: r.n }), h('span', { textContent: r.text }), h('small', { textContent: r.side || '' })));
    }
    list.replaceChildren(...(rows.length ? rows : [h('p', { textContent: 'Nothing found.' })]));
  };
  f.oninput = draw;
  f.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) list.querySelector('button')?.click(); };
  draw();
  if (start) list.children[start]?.scrollIntoView({ block: 'center' });
}
const openSearch = () => {
  const all = sorted();
  listBox('Search novels', 'Title or author', all.length, i => ({ text: all[i].title + (all[i].author ? ` · ${all[i].author}` : ''), side: progress(all[i]) }), i => openNovel(all[i]));
};
const openPicker = () => listBox('Chapters', 'Chapter name or number', cur.chapters.length,
  i => ({ n: String(i + 1), text: label(cur, i), on: i === cur.pos.i }), i => jump(i), cur.pos.i);

/* ---------- Sidebar, header, home ---------- */

const sorted = () => [...novels].sort((a, b) => b.opened - a.opened);
const progress = n => n.chapters.length ? `${n.pos.i + 1} / ${n.chapters.length}` : 'Empty';

function drawSidebar() {
  const item = n => h('div', { className: 'novel' + (n === cur ? ' on' : '') },
    h('button', { className: 'open', textContent: n.title, title: n.title, onclick: () => openNovel(n) }),
    h('button', { className: 'icon', html: I.dots, ariaLabel: `Options for ${n.title}`, onclick: e => novelMenu(e.currentTarget, n) }));
  const all = sorted(), star = all.filter(n => n.starred), rest = all.filter(n => !n.starred);
  $('#novels').replaceChildren(
    ...(star.length ? [h('h2', { textContent: 'Starred' }), ...star.map(item)] : []),
    ...(rest.length ? [h('h2', { textContent: 'Recents' }), ...rest.map(item)] : []),
    ...(all.length ? [] : [h('p', { textContent: 'Your novels will show up here.' })]));
}

function drawHeader() {
  $('#title').hidden = !cur;
  $('#picker').hidden = !cur?.chapters.length;
  document.title = cur ? cur.title : 'Reader';
  $('#progress').textContent = cur?.chapters.length ? progress(cur) : '';
  if (cur) {
    $('#title').replaceChildren(h('span', { textContent: cur.title }), h('span', { html: I.down }));
    if (cur.chapters.length) $('#picker').replaceChildren(h('span', { textContent: label(cur, cur.pos.i) }), h('span', { html: I.down }));
  }
  drawComposer();
}

function goHome() {
  flush();
  token++;
  cur = null;
  thread.replaceChildren();
  history.replaceState(null, '', location.pathname + location.search);
  document.body.classList.add('home');
  const hr = new Date().getHours();
  $('#greeting').innerHTML = I.spark + `<span>${hr < 5 ? 'Up late reading?' : hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening'}</span>`;
  $('#chips').replaceChildren(
    ...sorted().filter(n => n.chapters.length).slice(0, 3).map(n => h('button', { className: 'pill', textContent: `${say(n.title)} · ${progress(n)}`, onclick: () => openNovel(n) })),
    ...(novels.length ? [] : [h('button', { className: 'pill', textContent: 'Import an EPUB or TXT', onclick: () => pickFiles('.epub,.txt,.md', null) })]));
  if (small()) document.body.classList.add('closed');
  drawSidebar();
  drawHeader();
  if (!small()) input.focus();
}

/* ---------- Reading ---------- */

async function imageUrl(id) {
  if (!imgUrls.has(id)) {
    const rec = await dbGet('images', id);
    if (!rec) return '';
    if (!imgUrls.has(id)) imgUrls.set(id, URL.createObjectURL(rec.blob));
  }
  return imgUrls.get(id);
}

async function buildTurn(n, i) {
  const rec = await dbGet('chapters', n.chapters[i].id);
  const prose = h('div', { className: 'prose', html: rec?.html || '<p><em>This chapter is empty.</em></p>' });
  // The bubble already shows the title; lightnovel-crawler also adds a "#12" heading.
  for (let e; (e = prose.firstElementChild)?.tagName === 'H3' && prose.children.length > 1;) {
    const text = norm(e.textContent);
    if (!/^#\d+$/.test(text) && text.toLowerCase() !== label(n, i).toLowerCase()) break;
    e.remove();
  }
  // Images are sized before they are shown, so the scroll position stays put.
  await Promise.all([...prose.querySelectorAll('img')].map(async im => {
    im.src = await imageUrl(im.dataset.img);
    await im.decode().catch(() => {});
  }));
  const turn = h('section', { className: 'turn' },
    h('div', { className: 'bubble', textContent: label(n, i) }), prose,
    h('div', { className: 'actions' },
      h('button', { className: 'icon', html: I.copy, title: 'Copy chapter', ariaLabel: 'Copy chapter', onclick: async e => {
        const b = e.currentTarget;
        try { await navigator.clipboard.writeText(prose.innerText); } catch { return toast('The browser blocked copying.'); }
        b.innerHTML = I.check; setTimeout(() => { b.innerHTML = I.copy; }, 1500);
      } }),
      h('button', { className: 'icon', html: I.edit, title: 'Edit chapter', ariaLabel: 'Edit chapter', onclick: () => editChapter(n, i, rec) }),
      h('button', { className: 'icon', html: I.trash, title: 'Delete chapter', ariaLabel: 'Delete chapter', onclick: () => deleteChapter(n, i) })));
  turn.i = i;
  return turn;
}

const turns = () => [...thread.querySelectorAll('.turn')];
function goTo({ i, f }) {
  const t = turns().find(t => t.i === i);
  if (t) scroller.scrollTop = t.offsetTop + f * t.offsetHeight;
}

// Buttons around the chapters, and enough room below that the last one can start at the top.
function frame() {
  thread.querySelectorAll('.earlier, .tail').forEach(e => e.remove());
  if (shown.from > 0) thread.prepend(h('button', { className: 'pill earlier', textContent: `↑ ${label(cur, shown.from - 1)}`, onclick: () => earlier().catch(oops) }));
  const more = shown.to + 1 < cur.chapters.length;
  const ts = turns();
  ts.forEach(t => { t.style.minHeight = ''; });
  ts.at(-1).append(h('div', { className: 'tail', html: I.spark },
    h('button', { className: 'pill', textContent: more ? label(cur, shown.to + 1) : 'You’re all caught up', disabled: !more, onclick: () => next().catch(oops) })));
  ts.at(-1).style.minHeight = scroller.clientHeight + 'px';
}

async function openNovel(n, pos = n.pos) {
  flush();
  const mine = ++token;
  if (cur !== n) { for (const u of imgUrls.values()) URL.revokeObjectURL(u); imgUrls = new Map(); input.value = ''; }
  cur = n;
  history.replaceState(null, '', '#' + n.id);
  document.body.classList.remove('home');
  if (small()) document.body.classList.add('closed');
  const i = Math.max(0, Math.min(pos.i, n.chapters.length - 1));
  n.pos = { i, f: pos.f || 0 };
  n.opened = Date.now();
  drawSidebar();
  drawHeader();
  await saveNovel(n);
  const turn = n.chapters.length ? await buildTurn(n, i) : null;
  await document.fonts.ready;
  if (mine !== token) return;
  shown = { from: i, to: i };
  thread.replaceChildren(turn || h('p', { className: 'empty', textContent: 'No chapters yet. Paste one below, or use + to add a file.' }));
  if (turn) { frame(); goTo(n.pos); }
}
const jump = i => openNovel(cur, { i, f: 0 }).catch(oops);

let loading = false;
async function next() {
  const n = cur, i = n.pos.i + 1, mine = token;
  if (loading) return;
  if (i >= n.chapters.length) return toast('You’re all caught up. Paste the next chapter to keep going.');
  if (i <= shown.to) return void turns().find(t => t.i === i).scrollIntoView({ behavior: 'smooth' });
  loading = true;
  try {
    const turn = await buildTurn(n, i);
    if (mine !== token) return;
    turn.classList.add('fresh');
    thread.append(turn);
    shown.to = i;
    frame();
    setPos({ i, f: 0 });
    turn.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  } finally { loading = false; }
}
async function earlier() {
  if (loading) return;
  loading = true;
  const mine = token;
  try {
    const turn = await buildTurn(cur, shown.from - 1);
    if (mine !== token) return;
    const before = scroller.scrollHeight - scroller.scrollTop;
    thread.prepend(turn);
    shown.from--;
    frame();
    scroller.scrollTop = scroller.scrollHeight - before;
  } finally { loading = false; }
}

let saveTimer = 0;
function setPos(pos) {
  const moved = cur.pos.i !== pos.i;
  cur.pos = pos;
  if (moved) drawHeader();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 400);
}
function flush() {
  if (!saveTimer) return;
  clearTimeout(saveTimer);
  saveTimer = 0;
  if (cur) saveNovel(cur).catch(oops);
}
let ticking = false;
scroller.onscroll = () => {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(() => {
    ticking = false;
    const at = cur && turns().findLast((t, k) => k === 0 || t.offsetTop <= scroller.scrollTop + 60);
    if (at) setPos({ i: at.i, f: Math.max(0, (scroller.scrollTop - at.offsetTop) / at.offsetHeight) });
  });
};
addEventListener('pagehide', flush);
document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
let lastWidth = innerWidth;
addEventListener('resize', () => {
  if (!cur || !cur.chapters.length || !turns().length) return;
  const pos = cur.pos;
  turns().at(-1).style.minHeight = scroller.clientHeight + 'px';
  if (innerWidth !== lastWidth) goTo(pos);  // height-only changes are the phone keyboard
  lastWidth = innerWidth;
});

function editChapter(n, i, rec) {
  const title = h('input', { className: 'field', value: label(n, i), ariaLabel: 'Chapter title' });
  const body = h('div', { className: 'edit prose', contentEditable: 'true', html: rec?.html || '', role: 'textbox', ariaLabel: 'Chapter text' });
  body.querySelectorAll('img').forEach(async im => { im.src = await imageUrl(im.dataset.img); });
  body.onpaste = e => {  // pasted markup is cleaned before it enters the page
    e.preventDefault();
    const html = e.clipboardData.getData('text/html');
    document.execCommand('insertHTML', false, html ? cleanHtml(html) : textToHtml(e.clipboardData.getData('text/plain')));
  };
  dialog('Edit chapter', d => [title, body, buttons(d, 'Save', async () => {
    n.chapters[i].title = title.value.trim();
    await dbWrite(s => { s('chapters').put({ id: n.chapters[i].id, novel: n.id, html: cleanHtml(body.innerHTML) }); s('novels').put(n); });
    if (cur === n) await openNovel(n);
  })], true);
}
const deleteChapter = (n, i) => confirmBox('Delete chapter?', `“${label(n, i)}” will be removed.`, 'Delete', async () => {
  const [gone] = n.chapters.splice(i, 1);
  await dbWrite(s => { s('chapters').delete(gone.id); s('novels').put(n); });
  if (cur === n) await openNovel(n, { i: Math.min(i, n.chapters.length - 1), f: 0 });
});

/* ---------- Adding novels and chapters ---------- */

// Adds to `n`, or creates a novel when `n` is null.
async function store(n, meta, chapters, images = [], extra = {}) {
  const target = n || { id: uid(), title: meta.title || 'Untitled novel', author: meta.author || '', starred: false, opened: Date.now(), pos: { i: 0, f: 0 }, chapters: [] };
  const added = chapters.map(c => ({ id: uid(), title: c.title, html: c.html }));
  const list = [...target.chapters];
  let i = target.pos.i;
  added.forEach(({ id, title }, k) => {
    // `after` puts a chapter that failed to download last time back where it belongs.
    const at = chapters[k].after === undefined ? -1 : list.findLastIndex(c => c.title === chapters[k].after);
    if (at < 0) return void list.push({ id, title });
    list.splice(at + 1, 0, { id, title });
    if (at < i) i++;
  });
  const updated = { ...target, ...extra, pos: { ...target.pos, i }, chapters: list };
  await dbWrite(s => {
    for (const c of added) s('chapters').put({ id: c.id, novel: target.id, html: c.html });
    for (const m of images) s('images').put({ ...m, novel: target.id });
    s('novels').put(updated);
  });
  Object.assign(target, updated);
  if (!n) novels.push(target);
  navigator.storage?.persist?.();
  return target;
}

// Lets a newer copy of a novel be added on top of the old one. Image ids differ on every import.
async function onlyNew(n, chapters) {
  const key = (title, html) => title + '\n' + html.replace(/data-img="[^"]*"/g, '');
  const titles = new Map(n.chapters.map(c => [c.id, c.title]));
  const have = new Set((await dbAll('chapters', n.id)).map(c => key(titles.get(c.id) || '', c.html)));
  return chapters.filter(c => !have.has(key(c.title, c.html)));
}

async function importFiles(files, into) {
  let last = null, failed = 0;
  const home = token;
  for (const file of files) {
    toast(`Importing ${say(file.name)}…`);
    try {
      const buf = await file.arrayBuffer();
      const base = file.name.replace(/\.[^.]+$/, '');
      if (/\.json$/i.test(file.name)) { await restoreBackup(new TextDecoder().decode(buf)); continue; }
      const images = [];
      let book;
      if (/\.epub$/i.test(file.name)) book = await parseEpub(buf, blob => { const id = uid(); images.push({ id, blob }); return id; });
      else if (/\.(txt|md|text)$/i.test(file.name)) book = { title: base, chapters: splitText(decodeText(buf)) };
      else throw new Error('only EPUB and TXT files can be read');
      if (!book.chapters.length) throw new Error('no text found inside');
      if (!/\.epub$/i.test(file.name) && !book.chapters[0].title) book.chapters[0].title = book.chapters.length > 1 ? 'Front matter' : base;
      const fresh = into ? await onlyNew(into, book.chapters) : book.chapters;
      if (!fresh.length) { toast(`${say(into.title)} already has everything in this file`); continue; }
      const used = images.filter(m => fresh.some(c => c.html.includes(m.id)));
      last = await store(into, { ...book, title: book.title || base }, fresh, used);
      toast(`Added ${fresh.length} chapter${fresh.length > 1 ? 's' : ''} to ${say(last.title)}`);
    } catch (e) { failed++; console.error(e); toast(`${say(file.name)}: ${e.message}`); }
  }
  drawSidebar();
  if (home !== token) return;               // moved elsewhere while importing
  if (into) { if (cur === into) await openNovel(into); }
  else if (last && files.length === 1) await openNovel(last);
  else if (!cur) goHome();
}
/* Downloading from a link needs start.py, which runs lightnovel-crawler. */

let online = false, working = false;
const isLink = t => /^https?:\/\/\S+$/i.test(t);
async function api(method, body) {
  const r = await fetch('/api/job', { method, ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error);
  return data;
}

async function download(url) {
  if (working) return toast('Another download is still running.');
  await api('POST', { url });
  await follow();
}

// Waits for the running download and adds it to the library. Also picks it up again after a reload.
const follow = () => navigator.locks.request('download', { ifAvailable: true }, async lock => {
  if (!lock) return;
  working = true;
  const bar = $('#job'), text = h('span', { textContent: 'Starting…' });
  bar.replaceChildren(h('i', { html: I.spark }), text, h('button', { className: 'btn', type: 'button', textContent: 'Cancel', onclick: () => api('DELETE').catch(oops) }));
  bar.hidden = false;
  try {
    for (;;) {
      const { job } = await api('GET');
      if (!job || job.state === 'cancelled') return toast('Download cancelled');
      text.textContent = job.message + (job.total ? ` · ${job.done} of ${job.total}` : '');
      if (job.state === 'failed') { await api('DELETE'); return dialog('Download failed', d => [h('p', { textContent: job.message }),
        h('div', { className: 'row' }, h('button', { className: 'btn go', type: 'button', textContent: 'OK', onclick: () => d.close() }))]); }
      if (job.state === 'done') { text.textContent = 'Adding to your library…'; await receive(job); return await api('DELETE'); }
      await new Promise(ok => setTimeout(ok, 700));
    }
  } finally { working = false; bar.hidden = true; }
});

async function receive(job) {
  const images = [];
  const buf = await (await fetch('/api/file')).arrayBuffer();
  const book = await parseEpub(buf, blob => { const id = uid(); images.push({ id, blob }); return id; });
  const old = novels.find(n => n.source === job.url);
  // Compare titles with what the link gave before, so chapters you renamed, edited or deleted don't come back.
  const left = [...(old?.got || [])];
  const fresh = book.chapters.map((c, k) => ({ ...c, after: book.chapters[k - 1]?.title }))
    .filter(c => { const k = left.indexOf(c.title); if (k >= 0) left.splice(k, 1); return k < 0; });
  const count = fresh.length === 1 ? '1 chapter' : `${fresh.length} chapters`;
  if (fresh.length || !old) {
    const extra = { source: job.url, got: [...(old?.got || []), ...fresh.map(c => c.title)] };
    const n = await store(old || null, book, fresh, images.filter(m => fresh.some(c => c.html.includes(m.id))), extra);
    if (n === cur || (!cur && !input.value.trim())) await openNovel(n);
    else { drawSidebar(); toast(`Added ${count} to ${say(n.title)}`, 'Open', () => openNovel(n)); }
    if (n === cur) toast(`Added ${count}`);
  } else toast(`No new chapters for ${say(old.title)}`);
  if (job.notes.length) dialog('Check this download', d => [...job.notes.map(t => h('p', { textContent: t })),
    h('div', { className: 'row' }, h('button', { className: 'btn go', type: 'button', textContent: 'OK', onclick: () => d.close() }))]);
}

function pickFiles(accept, into) {
  const f = $('#file');
  f.accept = accept;
  f.value = '';
  f.onchange = () => importFiles([...f.files], into).catch(oops);
  f.click();
}

async function saveBackup() {
  flush();
  const parts = ['{"reader":1,"novels":['];
  for (const [k, n] of novels.entries()) {
    const images = await Promise.all((await dbAll('images', n.id)).map(async m => ({
      id: m.id, data: await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(m.blob); }) })));
    const chapters = (await dbAll('chapters', n.id)).map(({ id, html }) => ({ id, html }));
    parts.push(new Blob([(k ? ',' : '') + JSON.stringify({ novel: n, chapters, images })]));
  }
  parts.push(']}');
  const a = h('a', { href: URL.createObjectURL(new Blob(parts, { type: 'application/json' })), download: `reader-backup-${new Date().toISOString().slice(0, 10)}.json` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
async function restoreBackup(text) {
  let data;
  try { data = JSON.parse(text); } catch { /* reported below */ }
  if (data?.reader !== 1) throw new Error('not a Reader backup');
  for (const b of data.novels) {
    const images = b.images.map(m => {
      const [head, body] = m.data.split(',');
      return { id: m.id, novel: b.novel.id, blob: new Blob([Uint8Array.from(atob(body || ''), c => c.charCodeAt(0))], { type: head.slice(5).split(';')[0] }) };
    });
    const chapters = b.chapters.map(c => ({ id: c.id, novel: b.novel.id, html: cleanHtml(c.html) }));
    await dbWrite(s => {
      dropNovelData(s, b.novel.id);   // same novel: the backup wins
      s('novels').put(b.novel);
      chapters.forEach(c => s('chapters').put(c));
      images.forEach(m => s('images').put(m));
    });
  }
  novels = await dbAll('novels');
  goHome();
  toast(`Restored ${data.novels.length} novel${data.novels.length === 1 ? '' : 's'}`);
}

/* ---------- Composer ---------- */

const isChapter = t => t.includes('\n') || t.length > 300;
function findChapters(q) {
  const num = q.match(/^(?:go to\s+)?(?:chapter|ch\.?|episode|ep\.?|#)?\s*(\d+)$/i)?.[1];
  const hits = [];
  if (num) {
    const re = new RegExp(`(?:^|\\b(?:chapter|ch\\.?|episode|ep\\.?)\\s*|第\\s*)0*${num}(?![\\d.]*\\d)`, 'i');
    cur.chapters.forEach((c, i) => { if (re.test(c.title)) hits.push(i); });
    if (!hits.length && cur.chapters[num - 1]) hits.push(num - 1);
  } else cur.chapters.forEach((c, i) => { if (label(cur, i).toLowerCase().includes(q.toLowerCase())) hits.push(i); });
  return hits;
}

function drawComposer() {
  input.style.height = 'auto';
  input.style.height = Math.min(input.scrollHeight, innerHeight * 0.4) + 'px';
  const text = input.value.trim(), box = $('#matches'), count = cur?.chapters.length || 0;
  input.placeholder = !cur ? (online ? 'Paste a link to a novel, or type a name' : 'Name a novel, or paste its first chapter') : count ? 'Next chapter' : 'Paste the first chapter';
  input.ariaLabel = input.placeholder;
  let hint = '', ready = true, hits = [];
  if (isLink(text)) {
    ready = online && !working;
    hint = ready ? 'Enter to download this novel' : online ? 'Another download is still running' : 'To download from a link, open the reader with start.py';
  } else if (!cur) { hint = !text ? '' : isChapter(text) ? 'Starts a new novel with this chapter' : `Starts a novel called “${say(text)}”`; ready = !!text; }
  else if (!text) { ready = cur.pos.i + 1 < count; hint = ready ? `Enter for ${label(cur, cur.pos.i + 1)}` : count ? 'Last chapter so far. Paste the next one here.' : ''; }
  else if (isChapter(text)) hint = 'Enter to add this as a new chapter';
  else { hits = findChapters(text); ready = !!hits.length; hint = ready ? `Enter to go to ${label(cur, hits[0])}` : 'No chapter matches'; }
  $('#hint').textContent = hint;
  $('#send').disabled = !ready;
  box.hidden = hits.length < 2;
  box.replaceChildren(...hits.slice(0, 6).map(i => h('button', { type: 'button', textContent: label(cur, i), onclick: () => { input.value = ''; jump(i); } })));
}

async function submit() {
  const text = input.value.trim();
  if (isLink(text)) {
    input.value = '';
    drawComposer();
    download(text).catch(oops);
  } else if (!cur) {
    if (!text) return;
    const paste = isChapter(text);
    const n = await store(null, { title: paste ? 'Untitled novel' : text }, paste ? parsePaste(text) : []);
    input.value = '';
    await openNovel(n);
    if (paste) rename(n);
  } else if (!text) await next();
  else if (isChapter(text)) {
    const n = cur, at = n.chapters.length, wasLast = n.pos.i >= at - 1;
    const chapters = parsePaste(text);
    await store(n, {}, chapters);
    input.value = '';
    if (wasLast && at) { frame(); await next(); }
    else if (!at) await openNovel(n);
    else { frame(); toast(`Added ${say(label(n, at))}`, 'Open', () => openNovel(n, { i: at, f: 0 })); }
    drawHeader();
  } else {
    const [i] = findChapters(text);
    if (i === undefined) return;
    input.value = '';
    await openNovel(cur, { i, f: 0 });
  }
}
let submitting = false;
$('#composer').onsubmit = async e => {
  e.preventDefault();
  if (submitting) return;
  submitting = true;
  try { await submit(); } catch (err) { oops(err); } finally { submitting = false; }
};
input.oninput = drawComposer;
input.onkeydown = e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!e.repeat && !$('#send').disabled) $('#composer').requestSubmit(); }
};

/* ---------- Wiring ---------- */

function oops(e) {
  console.error(e);
  toast(e?.name === 'QuotaExceededError' ? 'The browser is out of storage space.' : `Something went wrong: ${e?.message || e}`);
}
const toggleSide = () => document.body.classList.toggle('closed');
$('#collapse').innerHTML = $('#expand').innerHTML = I.side;
$('#new').innerHTML = I.plus + 'New novel';
$('#search').innerHTML = I.search + 'Search';
$('#settings').innerHTML = I.gear + 'Settings';
$('#add').innerHTML = I.plus;
$('#add').title = $('#add').ariaLabel = 'Import EPUB or TXT';
$('#send').innerHTML = I.up;
$('#send').ariaLabel = 'Send';
$('#collapse').onclick = $('#expand').onclick = $('#scrim').onclick = toggleSide;
$('#new').onclick = () => { input.value = ''; goHome(); };
$('#search').onclick = openSearch;
$('#settings').onclick = openSettings;
$('#title').onclick = e => novelMenu(e.currentTarget, cur);
$('#picker').onclick = openPicker;
$('#add').onclick = () => pickFiles('.epub,.txt,.md', cur);

document.addEventListener('keydown', e => {
  if (!(e.ctrlKey || e.metaKey) || document.querySelector('dialog')) return;
  if (e.key === 'k') { e.preventDefault(); openSearch(); }
  if (e.key === 'b') { e.preventDefault(); toggleSide(); }
});
let dragDepth = 0;
const hasFiles = e => e.dataTransfer?.types.includes('Files');
addEventListener('dragenter', e => { if (hasFiles(e)) { dragDepth++; $('#drop').hidden = false; } });
addEventListener('dragleave', e => { if (hasFiles(e) && --dragDepth <= 0) { dragDepth = 0; $('#drop').hidden = true; } });
addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
addEventListener('drop', e => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  $('#drop').hidden = true;
  importFiles([...e.dataTransfer.files], cur).catch(oops);
});

(async () => {
  document.body.classList.add('home');
  if (small()) document.body.classList.add('closed');
  applyPrefs();
  novels = await dbAll('novels');
  const job = location.protocol === 'file:' ? null : await api('GET').catch(() => null);
  online = job?.reader === 1;
  const n = novels.find(n => n.id === location.hash.slice(1));
  if (n) await openNovel(n); else goHome();
  if (job?.job) follow().catch(oops);
})().catch(oops);
