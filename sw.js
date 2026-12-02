/* Lets the app open and talk without internet once it has been opened online.
   - app files (html, clips.js, manifest, icons): network first, cached copy when offline
   - recorded clips (audio/clips/*.mp3, names never change): cache first
   - Google Fonts: cache first
   The page sends {type:'cache-all', files:[...]} after loading; every clip not yet cached is fetched
   in the background and progress is posted back. tools/build_site.py stamps VERSION for each upload. */
const VERSION = '9e5287d136';
const SHELL_CACHE = 'shell-' + VERSION, CLIP_CACHE = 'clips', FONT_CACHE = 'fonts';
const SHELL = ['./', './index.html', './jamo-mission.html', './manifest.webmanifest', './audio/clips.js',
  './apple-touch-icon.png', './icon-192.png', './icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL_CACHE).then(c => Promise.all(SHELL.map(u => c.add(u).catch(() => null)))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('shell-') && k !== SHELL_CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

function cacheFirst(req, name) {
  return caches.open(name).then(c => c.match(req).then(hit => hit || fetch(req).then(res => {
    if (res && (res.ok || res.type === 'opaque')) c.put(req, res.clone());
    return res;
  })));
}

function networkFirst(req) {
  return caches.open(SHELL_CACHE).then(c => {
    const net = fetch(req).then(res => { if (res && res.ok) c.put(req, res.clone()); return res; });
    const slow = new Promise(r => setTimeout(r, 4000)).then(() => c.match(req, { ignoreSearch: true }));
    return Promise.race([net.catch(() => c.match(req, { ignoreSearch: true })), slow.then(hit => hit || net)])
      .then(res => res || c.match('./jamo-mission.html'));
  });
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') return e.respondWith(cacheFirst(req, FONT_CACHE));
  if (url.origin !== location.origin) return;
  if (url.pathname.includes('/audio/clips/')) return e.respondWith(cacheFirst(req, CLIP_CACHE));
  e.respondWith(networkFirst(req));
});

let running = null;
self.addEventListener('message', e => {
  const d = e.data || {};
  if (d.type !== 'cache-all' || !Array.isArray(d.files)) return;
  const tell = msg => self.clients.matchAll().then(cs => cs.forEach(c => c.postMessage(msg)));
  const job = (running || Promise.resolve()).then(async () => {
    const c = await caches.open(CLIP_CACHE);
    const want = new Set(d.files.map(f => new URL(f, self.registration.scope).href));
    for (const req of await c.keys()) if (!want.has(req.url)) await c.delete(req);  // clips no sentence uses any more
    const list = [...want];
    let done = 0;
    for (let i = 0; i < list.length; i += 8) {
      await Promise.all(list.slice(i, i + 8).map(async u => {
        if (!(await c.match(u))) { try { const r = await fetch(u); if (r.ok) await c.put(u, r); } catch (x) { return; } }
        done++;
      }));
      tell({ type: 'progress', done, total: list.length });
    }
    tell({ type: 'progress', done, total: list.length, finished: true });
  });
  running = job.catch(() => null);
  e.waitUntil(running);
});
