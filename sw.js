const CACHE = "uvids-shell-v4";
const SHELL = [
  "/",
  "/manifest.webmanifest",
  "/favicon.svg",
  "/site.css",
  "/assets/uvids-mark.svg",
  "/about",
  "/platforms",
  "/help",
  "/contact",
  "/privacy",
  "/terms",
  "/acceptable-use",
  "/dmca",
  "/cookies",
  "/disclaimer",
  "/status"
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE).then(cache =>
      Promise.allSettled(SHELL.map(url => cache.add(url)))
    )
  );
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  if (
    event.request.method !== "GET" ||
    url.origin !== self.location.origin ||
    url.pathname === "/admin.html" ||
    url.pathname === "/admin" ||
    url.pathname.startsWith("/admin/")
  ) return;
  if (url.pathname.startsWith("/api/")) return;

  event.respondWith(
    fetch(event.request).then(response => {
      if (
        response.ok &&
        response.type === "basic" &&
        !response.redirected &&
        (url.pathname === "/" || url.pathname.endsWith(".html") || SHELL.includes(url.pathname))
      ) {
        const copy = response.clone();
        caches.open(CACHE).then(cache => cache.put(event.request, copy));
      }
      return response;
    }).catch(async () => {
      const cached = await caches.match(event.request);
      return cached || (event.request.mode === "navigate" ? caches.match("/") : Response.error());
    })
  );
});
