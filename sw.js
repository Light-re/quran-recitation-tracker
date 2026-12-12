/* Offline support: the app shell and Quran text are cached; quran.com data
 * (timings, word meanings) is cached after first use. Audio and the speech
 * model are not touched here (the model has its own cache). */
const V = 'hifdh-v1';
const SHELL = ['./', 'index.html', 'js/main.js', 'js/core.js', 'js/ui.js', 'js/audio.js', 'js/recite.js', 'js/tracker.js', 'js/engines.js', 'js/asr-worker.js',
  'data/meta.json', 'data/similar.json', 'manifest.webmanifest', 'icons/icon-192.png', 'tajweed.html'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
const cacheFirst = async req => { const c = await caches.open(V), hit = await c.match(req); if (hit) return hit; const res = await fetch(req); if (res.ok) c.put(req, res.clone()); return res; };
const networkFirst = async req => { const c = await caches.open(V); try { const res = await fetch(req); if (res.ok) c.put(req, res.clone()); return res; } catch (e) { const hit = await c.match(req); if (hit) return hit; throw e; } };
self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET' || req.headers.get('range')) return;
  const u = new URL(req.url);
  if (u.origin === location.origin) { e.respondWith(u.pathname.includes('/data/q/') ? cacheFirst(req) : networkFirst(req)); return; }
  if (u.hostname === 'api.qurancdn.com') { e.respondWith(networkFirst(req)); return; }
  if (u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com') { e.respondWith(cacheFirst(req)); return; }
});
