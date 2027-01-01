// Hält die App vollständig offline verfügbar. Bei Änderungen die Versionsnummer erhöhen.
const C = 'drei-uebungen-14';
// Stimmen liegen getrennt, damit sie nicht bei jeder neuen Version erneut geladen werden. Bei neuen Aufnahmen die Nummer erhöhen.
const CS = 'drei-uebungen-stimmen-2';
const STIMMEN = ['lena', 'clara', 'marie', 'jonas', 'viktor', 'felix'].map(v => `stimmen/${v}.bin`);
const V = ['pu60', 'pukn', 'pu30', 'pu', 'pf30', 'pf60', 'chair', 'sq', 'spl', 'plkn', 'pl', 'kz'];
// Bei Bändern unterscheiden sich nur kleine Bilder, die Bewegung ist dieselbe
const B = ['kz50', 'kz40', 'kz30', 'kz20', 'kz10', 'kz5'];
const FILES = ['./', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'zaehler.js', 'opus.js', 'img/kamera.webp', 'img/band.avif',
  ...V.map(v => `img/${v}.avif`), ...[...V, ...B].flatMap(v => [`img/t-${v}.avif`, `img/p-${v}.webp`])];

self.addEventListener('install', e => {
  // reload: am Browser-Zwischenspeicher vorbei, damit nie alte und neue Dateien gemischt werden
  e.waitUntil(Promise.all([
    caches.open(C).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))),
    caches.open(CS).then(c => Promise.all(STIMMEN.map(async f => await c.match(f) || c.add(f))))
  ]).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(k => Promise.all(k.filter(x => x.startsWith('drei-uebungen-') && x !== C && x !== CS).map(x => caches.delete(x))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const key = e.request.mode === 'navigate' ? './' : e.request;
  e.respondWith(caches.match(key, { ignoreSearch: true }).then(r => r || fetch(e.request)));
});

// Mitteilung vom Versanddienst (Ordner „mitteilungen“). Neuere iPhones zeigen sie auch ohne diesen Code an.
self.addEventListener('push', e => {
  let n = {};
  try { n = e.data.json().notification || {} } catch (x) { }
  e.waitUntil(Promise.all([
    self.registration.showNotification(n.title || 'Heute ist Training', { body: n.body || '', lang: 'de', tag: 'training', icon: 'icon-192.png', badge: 'icon-192.png' }),
    self.navigator.setAppBadge?.(1).catch(() => { })
  ]));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    .then(c => c.length ? c[0].focus() : self.clients.openWindow('./')));
});
