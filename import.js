// Turns EPUB / TXT / pasted text into [{ title, html }] chapters.
// Everything that ends up in the page goes through splitClean(), which rebuilds
// the markup from an allow-list instead of trusting what was in the file.
'use strict';

const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const norm = s => s.replace(/\s+/g, ' ').trim();

/* ---------- HTML clean-up ---------- */

const SKIP = new Set(['script', 'style', 'head', 'title', 'template', 'iframe', 'object', 'noscript', 'nav']);
const BLOCK = new Set(['p', 'div', 'section', 'article', 'main', 'header', 'footer', 'aside', 'body', 'center', 'figure', 'figcaption',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'ul', 'ol', 'dl', 'dt', 'dd', 'li', 'table', 'pre', 'hr']);
const KEEP = { em: 'em', i: 'em', cite: 'em', strong: 'strong', b: 'strong', u: 'u', s: 's', del: 's', sub: 'sub', sup: 'sup',
  small: 'small', code: 'code', ruby: 'ruby', rt: 'rt', rp: 'rp' };
const NEST = new Set(['ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'blockquote']);
const LEAFY = new Set(['li', 'td', 'th', 'blockquote']);
const SCENE_BREAK = /^[\s*＊◇◆○●※⁂•·~～—–\-_=#☆★♦]{1,40}$/;

// Returns one entry per section: { mark, blocks }. A section starts at each element in `marks`.
function splitClean(root, { image = () => null, styles = {}, marks = new Map() } = {}) {
  const parts = [{ mark: null, blocks: [] }];
  const name = n => (n.localName || '').toLowerCase();
  const hasBlock = el => [...el.getElementsByTagName('*')].some(c => BLOCK.has(name(c)));

  const styled = (el, html) => {
    if (!html.trim() || /^h\d$/.test(name(el))) return html;
    const css = el.getAttribute('style') || '';
    const cls = (el.getAttribute('class') || '').split(/\s+/);
    if (/font-style:\s*(italic|oblique)/i.test(css) || cls.some(c => styles.italic?.has(c))) html = `<em>${html}</em>`;
    if (/font-weight:\s*(bold|[6-9]00)/i.test(css) || cls.some(c => styles.bold?.has(c))) html = `<strong>${html}</strong>`;
    return html;
  };
  const inline = n => {
    if (n.nodeType === 3 || n.nodeType === 4) return esc(n.data.replace(/[ \t\r\n]+/g, ' '));
    if (n.nodeType !== 1) return '';
    const t = name(n);
    if (SKIP.has(t)) return '';
    if (t === 'br') return '<br>';
    if (t === 'img' || t === 'image') {
      const id = n.getAttribute('data-img') || image(n.getAttribute('src') || n.getAttribute('href') || n.getAttribute('xlink:href') || '');
      return id ? `<img data-img="${esc(id)}" alt="${esc(n.getAttribute('alt') || '')}">` : '';
    }
    const inner = [...n.childNodes].map(inline).join('');
    if (KEEP[t]) return inner && `<${KEEP[t]}>${inner}</${KEEP[t]}>`;
    return styled(n, inner);
  };
  const para = (html, tag, push) => {
    html = html.replace(/^(\s|&nbsp;|\u00a0|<br>)+|(\s|\u00a0|<br>)+$/g, '');
    const text = html.replace(/<[^>]+>/g, '').trim();
    if (!text && !html.includes('<img')) return;
    push(tag === 'p' && text && SCENE_BREAK.test(text) ? `<p class="brk">${esc(text.replace(/&\w+;/g, ''))}</p>` : `<${tag}>${html}</${tag}>`);
  };
  const structure = el => {
    const t = name(el), out = [];
    if (LEAFY.has(t)) {
      if (hasBlock(el)) blocks(el, s => out.push(s));
      else out.push(inline({ nodeType: 1, localName: 'span', childNodes: el.childNodes, getAttribute: () => '' }));
    } else for (const c of el.children) if (NEST.has(name(c))) out.push(structure(c));
    const html = out.join('');
    return html.trim() && `<${t}>${html}</${t}>`;
  };
  const blocks = (el, push) => {
    let run = '';
    const flush = () => { para(run, 'p', push); run = ''; };
    for (const n of el.childNodes) {
      if (marks.has(n)) { flush(); parts.push({ mark: marks.get(n), blocks: [] }); }
      const t = name(n);
      if (n.nodeType !== 1 || (!BLOCK.has(t) && !hasBlock(n) && ![...marks.keys()].some(m => n.contains(m)))) { run += inline(n); continue; }
      flush();
      if (SKIP.has(t)) continue;
      if (t === 'hr') push('<hr>');
      else if (t === 'pre') { if (n.textContent.trim()) push(`<pre>${esc(n.textContent)}</pre>`); }
      else if (/^h[1-6]$/.test(t)) para([...n.childNodes].map(inline).join(''), 'h3', push);
      else if (NEST.has(t)) { const s = structure(n); if (s) push(s); }
      else if (hasBlock(n) || [...marks.keys()].some(m => n !== m && n.contains(m))) blocks(n, push);
      else para(styled(n, [...n.childNodes].map(inline).join('')), 'p', push);
    }
    flush();
  };
  blocks(root, s => parts.at(-1).blocks.push(s));
  return parts;
}

const cleanHtml = html => {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return splitClean(doc.body).flatMap(p => p.blocks).join('');
};

/* ---------- Plain text ---------- */

const NUM = '(?:\\d+(?:\\.\\d+)?|[ivxlc]+|one|two|three|four|five|six|seven|eight|nine|ten)';
const HEADINGS = [
  /^#{1,3}\s+\S.{0,150}$/,
  new RegExp(`^(?:volume|vol\\.?|book|part|arc)\\s*${NUM}(?:\\s*[:,\\-–—].{0,100})?$`, 'i'),
  new RegExp(`^(?:chapter|ch\\.|episode|ep\\.)\\s*${NUM}(?:\\s*[:.\\-–—].{0,100}|\\s+[^a-z].{0,80})?$`, 'i'),
  /^(?:prologue|epilogue|interlude|afterword|side story|extra)(?:\s*\d+)?(?:\s*[:\-–—].{0,100})?$/i,
  /^第\s*[\d０-９一二三四五六七八九十百千零〇两]+\s*[章話话回節节卷巻].{0,60}$/,
];
const isHeading = l => { l = l.trim(); return l.length > 0 && l.length < 160 && HEADINGS.some(r => r.test(l)); };

function textToHtml(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map(l => l.trim());
  // Hard-wrapped files (Project Gutenberg style): join lines until a blank one.
  const wrapped = lines.filter((l, i) => l && lines[i + 1]);
  const longest = lines.reduce((m, l) => Math.max(m, l.length), 0);
  const isWrapped = wrapped.length > 5 && longest <= 90 && wrapped.reduce((s, l) => s + l.length, 0) / wrapped.length > 50;
  const paras = isWrapped ? lines.join('\n').split(/\n{2,}/).map(p => p.replace(/\n/g, ' ')) : lines;
  return paras.filter(Boolean).map(p => {
    if (SCENE_BREAK.test(p)) return `<p class="brk">${esc(p)}</p>`;
    if (/^#{1,6}\s/.test(p)) return `<h3>${esc(p.replace(/^#+\s*/, ''))}</h3>`;
    return `<p>${esc(p).replace(/\*\*([^*\s][^*]*)\*\*/g, '<strong>$1</strong>').replace(/\*([^*\s][^*]*)\*/g, '<em>$1</em>')}</p>`;
  }).join('');
}

function splitText(text) {
  const chapters = [];
  let cur = { title: '', lines: [] };
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (isHeading(line)) { chapters.push(cur); cur = { title: norm(line.replace(/^\s*#+\s*/, '')), lines: [] }; }
    else cur.lines.push(line);
  }
  chapters.push(cur);
  // Headings with nothing under them are a contents list or a bare volume title.
  return chapters.filter(c => c.lines.some(l => l.trim()))
    .map(c => ({ title: c.title, html: textToHtml(c.lines.join('\n')) }));
}

// A paste may hold one chapter or several.
function parsePaste(text) {
  const found = splitText(text);
  if (found.length > 1 || found[0]?.title) return found;
  const lines = text.trim().split(/\r?\n/);
  const first = lines[0].trim();
  if (lines.length > 1 && first.length <= 100 && !/[.!?…"”'’,」』。！？]$/.test(first))
    return [{ title: first, html: textToHtml(lines.slice(1).join('\n')) }];
  return [{ title: '', html: textToHtml(text) }];
}

function decodeText(buf) {
  const b = new Uint8Array(buf);
  const attempt = enc => { try { return new TextDecoder(enc, { fatal: true }).decode(b); } catch { return null; } };
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  const utf8 = attempt('utf-8');
  if (utf8 !== null) return utf8;
  const high = b.reduce((n, x) => n + (x > 127), 0) / b.length;
  return (high > 0.3 && (attempt('shift_jis') ?? attempt('gb18030'))) || new TextDecoder('windows-1252').decode(b);
}

/* ---------- ZIP ---------- */

function openZip(buf) {
  const v = new DataView(buf), files = new Map(), dec = new TextDecoder();
  let e = buf.byteLength - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a valid EPUB file');
  let p = v.getUint32(e + 16, true);
  for (let n = v.getUint16(e + 10, true); n--;) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('the EPUB is damaged');
    const len = v.getUint16(p + 28, true);
    files.set(dec.decode(new Uint8Array(buf, p + 46, len)),
      { method: v.getUint16(p + 10, true), size: v.getUint32(p + 20, true), at: v.getUint32(p + 42, true) });
    p += 46 + len + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  const bytes = async path => {
    const f = files.get(path);
    if (!f) return null;
    const start = f.at + 30 + v.getUint16(f.at + 26, true) + v.getUint16(f.at + 28, true);
    const raw = new Blob([new Uint8Array(buf, start, f.size)]);
    if (f.method === 0) return raw;
    if (f.method !== 8) throw new Error('unsupported compression in the EPUB');
    return new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
  };
  return { bytes, text: async path => { const b = await bytes(path); return b && decodeText(await b.arrayBuffer()); } };
}

/* ---------- EPUB ---------- */

const resolvePath = (base, href) => {
  try {
    const u = new URL(href, 'http://epub/' + base.split('/').map(encodeURIComponent).join('/'));
    if (u.host !== 'epub') return null;
    return { path: decodeURIComponent(u.pathname.slice(1)), frag: decodeURIComponent(u.hash.slice(1)) };
  } catch { return null; }
};
const parseXml = s => new DOMParser().parseFromString(s.replace(/^\s+/, ''), 'application/xml');
const byTag = (n, t) => [...n.getElementsByTagNameNS('*', t)];
function parseXhtml(s) {
  const x = new DOMParser().parseFromString(s, 'application/xhtml+xml');
  if (!byTag(x, 'parsererror').length && byTag(x, 'body')[0]) return x;
  return new DOMParser().parseFromString(s.replace(/<(title|script|style|iframe|textarea)\b([^>]*)\/>/gi, '<$1$2></$1>'), 'text/html');
}

// `addImage(blob)` stores an illustration and returns its id.
async function parseEpub(buf, addImage) {
  const zip = openZip(buf);
  const container = await zip.text('META-INF/container.xml');
  const opfPath = container && byTag(parseXml(container), 'rootfile')[0]?.getAttribute('full-path');
  const opfText = opfPath && await zip.text(opfPath);
  if (!opfText) throw new Error('not a valid EPUB file');
  const opf = parseXml(opfText);

  const items = new Map();
  for (const it of byTag(opf, 'item')) {
    const r = resolvePath(opfPath, it.getAttribute('href') || '');
    if (r) items.set(it.getAttribute('id'), { path: r.path, type: it.getAttribute('media-type') || '', props: it.getAttribute('properties') || '' });
  }
  const types = new Map([...items.values()].map(i => [i.path, i.type]));
  const spine = byTag(opf, 'itemref').filter(r => r.getAttribute('linear') !== 'no')
    .map(r => items.get(r.getAttribute('idref'))).filter(i => i && !/\bnav\b/.test(i.props)).map(i => i.path);

  const enc = await zip.text('META-INF/encryption.xml');
  if (enc && byTag(parseXml(enc), 'CipherReference').some(c => spine.includes(resolvePath('', c.getAttribute('URI') || '')?.path)))
    throw new Error('this EPUB is DRM-protected and can’t be read');

  // Contents: EPUB 3 nav first, then EPUB 2 ncx.
  let toc = [];
  const nav = [...items.values()].find(i => /\bnav\b/.test(i.props));
  if (nav) {
    const doc = parseXhtml(await zip.text(nav.path) || '');
    const navs = byTag(doc, 'nav');
    const el = navs.find(n => /\btoc\b/.test(n.getAttribute('epub:type') || n.getAttributeNS('http://www.idpf.org/2007/ops', 'type') || '')) || navs[0];
    if (el) toc = byTag(el, 'a').map(a => ({ title: norm(a.textContent), ...resolvePath(nav.path, a.getAttribute('href') || '') }));
  }
  const ncx = items.get(byTag(opf, 'spine')[0]?.getAttribute('toc')) || [...items.values()].find(i => i.type === 'application/x-dtbncx+xml');
  if (!toc.length && ncx) {
    const doc = parseXml(await zip.text(ncx.path) || '<x/>');
    toc = byTag(doc, 'navPoint').map(n => ({
      title: norm(byTag(n, 'text')[0]?.textContent || ''),
      ...resolvePath(ncx.path, byTag(n, 'content')[0]?.getAttribute('src') || ''),
    }));
  }
  toc = toc.filter(t => t.title && spine.includes(t.path));
  const useToc = new Set(toc.map(t => t.path + '#' + t.frag)).size > 1;

  // Italic/bold are often only expressed as CSS classes.
  const styles = { italic: new Set(), bold: new Set() };
  for (const i of items.values()) if (i.type === 'text/css') {
    const css = (await zip.text(i.path) || '').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, sel, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const names = sel.split(',').map(s => s.trim().match(/^[\w-]*\.([\w-]+)$/)?.[1]).filter(Boolean);
      if (/font-style:\s*(italic|oblique)/i.test(body)) names.forEach(n => styles.italic.add(n));
      if (/font-weight:\s*(bold|[6-9]00)/i.test(body)) names.forEach(n => styles.bold.add(n));
    }
  }

  const chapters = [];
  const imageIds = new Map();
  for (const path of spine) {
    const src = await zip.text(path);
    if (!src) continue;
    const doc = parseXhtml(src);
    const body = byTag(doc, 'body')[0];
    if (!body) continue;

    for (const im of [...byTag(body, 'img'), ...byTag(body, 'image')]) {
      const r = resolvePath(path, im.getAttribute('src') || im.getAttribute('href') || im.getAttribute('xlink:href') || '');
      if (!r || imageIds.has(r.path)) continue;
      const blob = await zip.bytes(r.path);
      if (blob) imageIds.set(r.path, addImage(new Blob([blob], { type: types.get(r.path) || '' })));
    }

    const marks = new Map();
    let whole = null;
    if (useToc) for (const t of toc.filter(t => t.path === path)) {
      let el = t.frag && doc.getElementById(t.frag);
      if (!el || el === body) { whole = t.title; continue; }
      // Split between blocks, never in the middle of a paragraph or a table.
      for (let a = el; a && a !== body; a = a.parentElement)
        if (/^(p|h[1-6]|blockquote|ul|ol|dl|table|pre)$/i.test(a.localName)) el = a;
      marks.set(el, t.title);
    }
    const parts = splitClean(body, { styles, marks, image: href => { const r = resolvePath(path, href); return r && imageIds.get(r.path); } });
    parts[0].mark = whole;
    for (const { mark, blocks } of parts) {
      if (!blocks.length) continue;
      const heading = blocks.find(b => b.startsWith('<h3>'));
      const headText = heading ? norm(new DOMParser().parseFromString(heading, 'text/html').body.textContent) : '';
      if (useToc && !mark) {
        // Not in the contents: a continuation of the previous chapter, or front matter.
        if (chapters.length) chapters.at(-1).blocks.push(...blocks);
        else chapters.push({ title: 'Front matter', blocks });
      } else chapters.push({ title: mark || headText, blocks });
    }
  }
  // A volume's title page has nothing to read, so it isn't worth a chapter.
  const real = chapters.filter(c => c.blocks.some(b => !b.startsWith('<h3>') || b.includes('<img')));
  const meta = t => norm(byTag(opf, t)[0]?.textContent || '');
  return { title: meta('title'), author: meta('creator'), chapters: real.map(c => ({ title: c.title, html: c.blocks.join('') })) };
}
