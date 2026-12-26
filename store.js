// Where the library lives. Opened from this computer it uses the browser's own storage;
// opened from a website it uses Supabase. Both offer the same functions as `lib`.
'use strict';

const CLOUD = { url: 'https://sngrvzsjkvleeuoerwkc.supabase.co', key: 'sb_publishable_PBjYjlndgTPfM_96BEJXRg_dJdBnKHU' };  // public by design
const onCloud = location.protocol !== 'file:' && !['localhost', '127.0.0.1'].includes(location.hostname);

/* ---------- This browser (IndexedDB) ---------- */

function localStore() {
  const ready = new Promise((ok, fail) => {
    const r = indexedDB.open('reader', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('novels', { keyPath: 'id' });
      for (const s of ['chapters', 'images']) r.result.createObjectStore(s, { keyPath: 'id' }).createIndex('novel', 'novel');
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
  const ask = r => new Promise((ok, fail) => { r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });
  const table = async name => (await ready).transaction(name).objectStore(name);
  // Everything in `fn` is saved, or nothing is.
  const write = async fn => {
    const tx = (await ready).transaction(['novels', 'chapters', 'images'], 'readwrite');
    const done = new Promise((ok, fail) => { tx.oncomplete = () => ok(); tx.onerror = tx.onabort = () => fail(tx.error || new Error('could not save')); });
    fn(name => tx.objectStore(name));
    return done;
  };
  const erase = (s, id) => {
    s('novels').delete(id);
    for (const name of ['chapters', 'images'])
      s(name).index('novel').openCursor(id).onsuccess = e => { const c = e.target.result; if (c) { c.delete(); c.continue(); } };
  };
  const fill = (s, n, chapters, images) => {
    for (const c of chapters) s('chapters').put({ id: c.id, novel: n.id, html: c.html });
    for (const m of images) s('images').put({ id: m.id, novel: n.id, blob: m.blob });
    s('novels').put(n);
  };
  const save = n => write(s => s('novels').put(n));
  const api = async (method, body) => {
    const r = await fetch('/api/job', { method, ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error);
    return data;
  };
  return {
    saveDelay: 400,
    canDownload: () => location.protocol === 'file:' ? false : api('GET').then(d => d.reader === 1, () => false),
    novels: async () => ask((await table('novels')).getAll()),
    chapter: async id => ask((await table('chapters')).get(id)),
    chapters: async n => ask((await table('chapters')).index('novel').getAll(n.id)),
    image: async (n, id) => (await ask((await table('images')).get(id)))?.blob,
    images: async n => ask((await table('images')).index('novel').getAll(n.id)),
    save, savePos: save,
    add: async (n, chapters, images) => { await write(s => fill(s, n, chapters, images)); navigator.storage?.persist?.(); },
    replace: (n, chapters, images) => write(s => { erase(s, n.id); fill(s, n, chapters, images); }),
    dropChapter: (n, id) => write(s => { s('chapters').delete(id); s('novels').put(n); }),
    drop: n => write(s => erase(s, n.id)),
    jobs: {
      wait: 700,
      start: url => api('POST', { url }),
      get: async () => (await api('GET')).job,
      clear: () => api('DELETE'),
      file: async () => (await fetch('/api/file')).arrayBuffer(),
    },
  };
}

/* ---------- Supabase ---------- */

function cloudStore() {
  const sb = supabase.createClient(CLOUD.url, CLOUD.key, {
    // `keepalive` lets the last reading position finish saving while the page is closing.
    global: { fetch: (u, o = {}) => fetch(u, document.hidden && typeof o.body === 'string' && o.body.length < 50000 ? { ...o, keepalive: true } : o) },
  });
  const files = sb.storage.from('library');
  let uid = '';
  const check = async q => { const { data, error } = await q; if (error) throw new Error(error.message); return data; };
  const row = n => ({ id: n.id, title: n.title, author: n.author || '', starred: !!n.starred, opened: n.opened || 0, pos: n.pos, chapters: n.chapters, source: n.source ?? null, got: n.got ?? null });
  const folder = n => `${uid}/images/${n.id}`;
  const each = async (list, size, fn) => { for (let i = 0; i < list.length; i += size) await Promise.all(list.slice(i, i + size).map(fn)); };
  const listed = async n => {
    const all = [];
    for (;;) {
      const page = await check(files.list(folder(n), { limit: 1000, offset: all.length }));
      all.push(...page.map(f => f.name));
      if (page.length < 1000) return all;
    }
  };
  const dropImages = async n => {
    const names = (await listed(n)).map(f => `${folder(n)}/${f}`);
    if (names.length) await check(files.remove(names));
  };
  const save = n => check(sb.from('novels').upsert(row(n)));
  const add = async (n, chapters, images, progress) => {
    await each(images, 4, m => check(files.upload(`${folder(n)}/${m.id}`, m.blob, { contentType: m.blob.type || 'application/octet-stream', upsert: true })));
    let batch = [], size = 0, sent = 0;
    const send = async () => {
      if (batch.length) await check(sb.from('chapters').upsert(batch));
      sent += batch.length;
      batch = []; size = 0;
      progress?.(sent, chapters.length);
    };
    for (const c of chapters) {
      batch.push({ id: c.id, novel: n.id, html: c.html });
      size += c.html.length;
      if (batch.length >= 50 || size > 500000) await send();
    }
    await send();
    await save(n);   // last, so an interrupted upload never leaves a novel with holes
  };
  const drop = async n => { await dropImages(n); await check(sb.from('novels').delete().eq('id', n.id)); };
  return {
    saveDelay: 2000,
    canDownload: () => true,
    user: async () => { const { data } = await sb.auth.getSession(); uid = data.session?.user.id || ''; return uid; },
    signIn: async key => {
      const { data, error } = await sb.auth.signInWithPassword({ email: 'owner@reader.invalid', password: key });
      if (error) throw new Error(error.code === 'invalid_credentials' ? 'That link doesn’t work any more, or part of it is missing.' : error.message);
      uid = data.user.id;
    },
    signOut: () => sb.auth.signOut({ scope: 'local' }),
    novels: () => check(sb.from('novels').select('id,title,author,starred,opened,pos,chapters,source,got')),
    chapter: async id => check(sb.from('chapters').select('id,html').eq('id', id).maybeSingle()),
    chapters: async n => {
      const all = [];
      for (;;) {
        const page = await check(sb.from('chapters').select('id,html').eq('novel', n.id).order('id').range(all.length, all.length + 99));
        all.push(...page);
        if (page.length < 100) return all;
      }
    },
    image: (n, id) => check(files.download(`${folder(n)}/${id}`)).catch(() => null),
    images: async n => {
      const all = [];
      await each(await listed(n), 4, async id => all.push({ id, blob: await check(files.download(`${folder(n)}/${id}`)) }));
      return all;
    },
    save,
    savePos: n => check(sb.from('novels').update({ pos: n.pos, opened: n.opened }).eq('id', n.id)),
    add, drop,
    replace: async (n, chapters, images) => { await drop(n); await add(n, chapters, images); },
    dropChapter: async (n, id) => { await save(n); await check(sb.from('chapters').delete().eq('id', id)); },
    jobs: {
      wait: 3000,
      start: async url => {
        const { error } = await sb.functions.invoke('start-download', { body: { url } });
        if (error) throw new Error((await error.context?.json?.().catch(() => null))?.error || error.message);
      },
      get: async () => {
        const [job] = await check(sb.from('jobs').select('id,url,state,message,done,total,notes,titles,updated_at').order('updated_at', { ascending: false }).limit(1));
        if (job && ['queued', 'running'].includes(job.state) && Date.now() - new Date(job.updated_at) > 15 * 60000)
          return { ...job, state: 'failed', message: 'The downloader stopped responding. Try again; if it keeps happening, look at the Actions tab on GitHub.' };
        return job || null;
      },
      clear: async () => {
        const jobs = await check(sb.from('jobs').delete().not('id', 'is', null).select('id'));
        if (jobs.length) await files.remove(jobs.map(j => `${uid}/downloads/${j.id}.epub`));
      },
      file: async job => (await check(files.download(`${uid}/downloads/${job.id}.epub`))).arrayBuffer(),
    },
  };
}
