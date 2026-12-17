// Service worker : l'appli s'ouvre même hors ligne (dernières news gardées en cache).
const CACHE = "veille-ia-v13";
const SHELL = ["./", "index.html", "style.css?v=13", "app.js?v=13", "settings.js?v=12", "schedule-core.js?v=8", "manifest.webmanifest", "icons/icon.svg", "icons/icon-192.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});
// Réseau d'abord (pour avoir les dernières news), cache si hors ligne.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  e.respondWith(
    // « no-cache » : on redemande toujours au serveur s'il y a une nouvelle version (sinon le navigateur peut garder l'ancienne 10 min).
    fetch(e.request, { cache: "no-cache" })
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          const key = url.pathname.endsWith("news.json") ? new Request(url.pathname) : e.request;
          caches.open(CACHE).then((c) => c.put(key, copy));
        }
        return res;
      })
      .catch(() => caches.match(url.pathname.endsWith("news.json") ? new Request(url.pathname) : e.request))
  );
});
