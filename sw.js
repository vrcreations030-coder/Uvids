const CACHE = "uvids-shell-v3";
const SHELL = ["/", "/index.html", "/manifest.webmanifest", "/favicon.svg", "/site.css", "/assets/uvids-mark.svg", "/about.html", "/platforms.html", "/help.html", "/contact.html", "/privacy.html", "/terms.html", "/acceptable-use.html", "/status.html"];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key))))
  );
  self.clients.claim();
});

self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin || url.pathname === "/admin.html" || url.pathname === "/admin") return;
  if (url.pathname.startsWith("/api/")) return;

  event.respondWith(
    fetch(event.request).then(response => {
      if (response.ok && (url.pathname === "/" || url.pathname.endsWith(".html") || SHELL.includes(url.pathname))) {
        const copy = response.clone();
        caches.open(CACHE).then(cache => cache.put(event.request, copy));
      }
      return response;
    }).catch(async () => {
      const cached = await caches.match(event.request);
      return cached || (event.request.mode === "navigate" ? caches.match("/index.html") : Response.error());
    })
  );
});
