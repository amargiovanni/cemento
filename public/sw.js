// Tiene in cache solo i file del gioco. Mappe e immagini satellitari restano sempre in rete.
const CACHE = 'cemento-v1';
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.add('/')).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n !== CACHE).map((n) => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const save = (key, r) => { if (r.ok) { const c = r.clone(); e.waitUntil(caches.open(CACHE).then((k) => k.put(key, c))); } return r; };
  // la pagina: prima la rete, così gli aggiornamenti arrivano subito
  if (e.request.mode === 'navigate') e.respondWith(fetch(e.request).then((r) => save('/', r)).catch(() => caches.match('/')));
  else if (/^\/(assets|textures|icons)\//.test(u.pathname)) e.respondWith(caches.match(e.request).then((r) => r || fetch(e.request).then((n) => save(e.request, n))));
});
