// Service worker : l'appli s'ouvre même hors ligne (dernières news gardées en cache).
const CACHE = "veille-ia-v47";
const SHELL = ["./", "index.html", "style.css?v=28", "app.js?v=39", "v2.css?v=6", "settings.js?v=14", "schedule-core.js?v=8", "manifest.webmanifest", "icons/logo3-64.png", "icons/logo3-192.png"];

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

// Notifications envoyées par la mise à jour automatique (scripts/notify.mjs).
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data?.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || "Veille IA", {
    body: d.body || "", tag: d.tag, icon: "icons/logo3-192.png", badge: "icons/logo3-192.png", data: { url: d.url || "./" },
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || "./", self.registration.scope);
  e.waitUntil((async () => {
    const wins = await clients.matchAll({ type: "window", includeUncontrolled: true });
    const win = wins.find((c) => c.url.startsWith(self.registration.scope));
    if (win) { await win.focus(); win.postMessage({ type: "open", hash: url.hash }); return; }
    await clients.openWindow(url.href);
  })());
});
