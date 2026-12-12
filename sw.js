/* Offline support: the app shell and Quran text are cached; quran.com data
 * (timings, word meanings) is cached after first use. Audio and the speech
 * model are not touched here (the model has its own cache). */
const V = 'hifdh-v3';
const SHELL = ['./', 'index.html', 'js/main.js', 'js/picker.js', 'js/core.js', 'js/ui.js', 'js/audio.js', 'js/recite.js', 'js/tracker.js', 'js/engines.js', 'js/asr-worker.js',
  'data/meta.json', 'data/similar.json', 'manifest.webmanifest', 'icons/icon-192.png', 'tajweed.html'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
const cacheFirst = async req => { const c = await caches.open(V), hit = await c.match(req); if (hit) return hit; const res = await fetch(req); if (res.ok) c.put(req, res.clone()); return res; };
const networkFirst = async req => { const c = await caches.open(V); try { const res = await fetch(req); if (res.ok) c.put(req, res.clone()); return res; } catch (e) { const hit = await c.match(req); if (hit) return hit; throw e; } };
/* GitHub Pages cannot send headers, so the worker adds the two that make the
 * page cross-origin isolated (multi-threaded speech model). credentialless
 * keeps cross-origin audio and fonts working. */
const iso = res => {
  if (!res || res.status === 0 || res.type === 'opaque' || res.type === 'opaqueredirect') return res;
  const h = new Headers(res.headers);
  h.set('Cross-Origin-Opener-Policy', 'same-origin'); h.set('Cross-Origin-Embedder-Policy', 'credentialless');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
};
self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET' || req.headers.get('range')) return;
  const u = new URL(req.url);
  if (u.origin === location.origin) { e.respondWith((u.pathname.includes('/data/q/') ? cacheFirst(req) : networkFirst(req)).then(iso)); return; }
  if (u.hostname === 'api.qurancdn.com') { e.respondWith(networkFirst(req)); return; }
  if (u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com') { e.respondWith(cacheFirst(req)); return; }
});
