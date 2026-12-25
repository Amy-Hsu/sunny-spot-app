// Keeps a copy of this page on the device, so it opens fast and also opens with no internet.
// publish.sh stamps a new version below on every publish, so devices pick up the new files after an update.
const CACHE = 'ss-page-20261225112242';
// Fonts come from another site; they are saved the first time they are used.
const EXTRA = 'ss-extra-v1';
const SHEETS = 'fonts.googleapis.com', FILES = 'fonts.gstatic.com';
const HOME = new URL('./', self.location).href;       // the page is kept under this one address, however it was opened
const ASSETS = ['manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];
const host = (u) => { try { return new URL(u).hostname; } catch (e) { return ''; } };
const outside = { mode: 'cors', credentials: 'omit' };

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll([HOME].concat(ASSETS.map((a) => HOME + a)).map((u) => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

// Only this page's own old copies are removed: other pages on the same site keep theirs.
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('ss-page-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// One job per address at a time: when the page and this helper want the same file at the same moment, it is fetched
// and saved once. (Side by side they would fetch it twice, and some browsers would then keep both copies.)
const busy = new Map();
function once(key, job) {
  let p = busy.get(key);
  if (!p) {
    p = job().finally(() => { busy.delete(key); });
    busy.set(key, p);
  }
  return p;
}

// A font file: fetched and saved, unless it is here already.
const keepFile = (c, u) => once(u, async () => {
  if (await c.match(u, { ignoreVary: true })) return;
  const f = await fetch(u, outside);
  if (!f.ok) throw new Error('missing');
  await c.put(u, f);
});

// Saves a style sheet from the font site together with every font file it lists.
// The sheet goes in last, so a saved sheet means its files are saved too.
const keepSheet = (c, href, res) => once(href, async () => {
  const css = await res.clone().text();
  const files = (css.match(/url\((https:[^)]+)\)/g) || []).map((s) => s.slice(4, -1)).filter((u) => host(u) === FILES);
  await Promise.all([...new Set(files)].map((u) => keepFile(c, u)));
  await c.put(href, res);
});

// The page may name its style sheet from the font site, to have it saved before the first time with no internet.
self.addEventListener('message', (e) => {
  const href = e.data && e.data.warm;
  if (typeof href !== 'string' || host(href) !== SHEETS) return;
  e.waitUntil(caches.open(EXTRA).then(async (c) => {
    try {
      if (busy.has(href)) { await busy.get(href); return; }       // it is being saved right now
      const had = await c.match(href, { ignoreVary: true });
      if (had && had.type !== 'opaque') return;
      const res = await fetch(href, outside);
      if (res.ok) await keepSheet(c, href, res);
    } catch (err) { /* no internet just now: next time */ }
  }));
});

// The page itself: the newest one when the internet answers within a few seconds, otherwise the saved copy.
async function page(e) {
  const c = await caches.open(CACHE);
  const saved = await c.match(HOME);
  let answer = null;
  const fresh = fetch(HOME, { cache: 'no-cache' })
    .then((res) => { answer = res; return res.ok ? c.put(HOME, res.clone()).then(() => res, () => res) : null; })
    .catch(() => null);
  if (!saved) return (await fresh) || answer || Response.error();
  const quick = await Promise.race([fresh, new Promise((r) => setTimeout(() => r(null), 4000))]);
  if (quick) return quick;
  e.waitUntil(fresh);
  return saved;
}

// Icons and the home-screen file: the saved copy straight away, refreshed in the background.
async function asset(e, req) {
  const c = await caches.open(CACHE);
  const saved = await c.match(req.url, { ignoreSearch: true });
  const fresh = fetch(req)
    .then((res) => (res.ok ? c.put(req.url, res.clone()).then(() => res, () => res) : res))
    .catch(() => null);
  if (saved) { e.waitUntil(fresh); return saved; }
  return (await fresh) || Response.error();
}

// Fonts: the saved copy first; otherwise fetch it and keep it for next time.
async function font(e, req, sheet) {
  const c = await caches.open(EXTRA);
  const saved = await c.match(req.url, { ignoreVary: true });
  if (saved) return saved;
  if (sheet) {
    const res = await fetch(req.url, outside);        // asked for in a way that lets its list of font files be read
    if (res.ok) e.waitUntil(keepSheet(c, req.url, res.clone()).catch(() => {}));
    return res;
  }
  // A font file: saved first, then handed out from the saved copy, so it is never fetched twice.
  await keepFile(c, req.url).catch(() => {});
  return (await c.match(req.url, { ignoreVary: true })) || fetch(req);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname === SHEETS || url.hostname === FILES) { e.respondWith(font(e, req, url.hostname === SHEETS)); return; }
  if (url.origin !== self.location.origin || !url.href.startsWith(HOME)) return;     // another page on the same site
  const path = url.href.slice(HOME.length).split(/[?#]/)[0];
  if (req.mode === 'navigate') { if (path === '' || path === 'index.html') e.respondWith(page(e)); return; }
  if (ASSETS.includes(path)) e.respondWith(asset(e, req));
});
