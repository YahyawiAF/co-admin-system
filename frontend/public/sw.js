/* Collabora Hub visitor SW — push + light offline shell cache */
const SHELL_CACHE = "collabora-shell-v4";
/** Weak / captive Wi-Fi: stop waiting on the network and serve the cached shell. */
const NAV_TIMEOUT_MS = 8000;
/** Hashed Next.js files never change: kept on the phone so the 2nd opening needs no download. */
const STATIC_CACHE = "collabora-static-v1";
const STATIC_MAX = 300;
const HASHED_STATIC = /^\/_next\/static\/.+[-./][0-9a-f]{8,}\.(js|css|woff2)$/;
const SHELL_URLS = ["/", "/m", "/collabora-icon.svg", "/manifest.webmanifest"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_URLS).catch(() => undefined))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith("collabora-shell-") && k !== SHELL_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === "/sw.js") return;
  if (HASHED_STATIC.test(url.pathname)) {
    event.respondWith(
      caches.open(STATIC_CACHE).then((cache) =>
        cache.match(req).then(
          (cached) =>
            cached ||
            fetch(req).then((res) => {
              if (res.ok) {
                cache.put(req, res.clone()).then(() => trimStatic(cache));
              }
              return res;
            })
        )
      )
    );
    return;
  }
  // Admin: pages stored ahead by the app (lib/admin-offline.ts savePages)
  if (req.headers.get("X-Save-Page")) {
    event.respondWith(
      fetch(req).then(async (res) => {
        if (res.ok && !res.redirected) {
          const copy = res.clone();
          await caches.open(SHELL_CACHE).then((c) => c.put(url.pathname, copy));
        }
        return res;
      })
    );
    return;
  }
  // Never cache API
  if (url.pathname.startsWith("/api") || url.pathname.includes("/mobile/")) {
    return;
  }
  // Network-first for navigations / HTML; cache fallback when offline
  if (req.mode === "navigate" || req.destination === "document") {
    const isVisitor = /^\/m(\/|$)/.test(url.pathname);
    // Admin: one copy per page whatever its ?tab= / ?date=
    const key = isVisitor ? req : url.pathname;
    const network = fetch(req).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(SHELL_CACHE).then((c) => c.put(key, copy));
      }
      return res;
    });
    // Offline on a page never opened: the space's home (/m/<org>) is the next best page
    const orgHome = url.pathname.match(/^\/m\/[^/]+/)?.[0];
    const savedPage = () => caches.match(key, { ignoreVary: !isVisitor });
    const fallback = () =>
      savedPage()
        .then((cached) => cached || (orgHome && caches.match(orgHome)))
        .then(async (cached) => {
          if (cached || isVisitor) return cached;
          // Admin page not stored: the Journal if this device has it
          const journal = url.pathname !== "/journal" && (await caches.match("/journal", { ignoreVary: true }));
          return journal ? Response.redirect("/journal") : undefined;
        })
        .then((cached) => cached || caches.match("/m"));
    const timeout = new Promise((resolve) => {
      setTimeout(() => {
        // Only bail out to the cache when we actually have something cached
        savedPage().then((cached) => {
          if (cached) resolve(cached);
        });
      }, NAV_TIMEOUT_MS);
    });
    event.respondWith(
      Promise.race([network, timeout]).catch(() =>
        fallback().then((cached) => cached || Response.error())
      )
    );
    return;
  }
  // Cache-first for static icons/manifest
  if (
    url.pathname.endsWith(".svg") ||
    url.pathname.endsWith(".webmanifest") ||
    url.pathname.endsWith(".png") ||
    url.pathname.endsWith(".ico")
  ) {
    event.respondWith(
      caches.match(req).then(
        (cached) =>
          cached ||
          fetch(req).then((res) => {
            const copy = res.clone();
            caches.open(SHELL_CACHE).then((c) => c.put(req, copy));
            return res;
          })
      )
    );
  }
});

/** Old deploys leave old files behind: keep only the newest STATIC_MAX. */
function trimStatic(cache) {
  return cache.keys().then((keys) =>
    Promise.all(keys.slice(0, Math.max(0, keys.length - STATIC_MAX)).map((k) => cache.delete(k)))
  );
}

self.addEventListener("push", (event) => {
  let data = {
    title: "Collabora Hub",
    body: "Nouvelle notification",
    tag: "collabora",
    url: "/m",
  };
  try {
    if (event.data) {
      data = { ...data, ...event.data.json() };
    }
  } catch {
    try {
      data.body = event.data ? event.data.text() : data.body;
    } catch {
      /* ignore */
    }
  }

  event.waitUntil(
    self.registration.showNotification(data.title || "Collabora Hub", {
      body: data.body || "",
      tag: data.tag || "collabora",
      data: { url: data.url || "/m" },
      icon: "/collabora-icon.svg",
      badge: "/collabora-icon.svg",
      vibrate: data.vibrate ||
        (String(data.tag || "").startsWith("session-end")
          ? [200, 80, 200, 80, 400]
          : [120, 60, 120]),
      requireInteraction:
        data.requireInteraction ||
        String(data.tag || "").startsWith("session-end"),
      silent: false,
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/m";
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clients) => {
        // Admin alerts: bring back an open admin tab as it is (its pop-up is already showing).
        const isVisitorUrl = url === "/m" || url.startsWith("/m/");
        if (!isVisitorUrl) {
          const admin = clients.find((c) => {
            const path = new URL(c.url).pathname;
            return path !== "/m" && !path.startsWith("/m/") && "focus" in c;
          });
          if (admin) return admin.focus();
          if (self.clients.openWindow) return self.clients.openWindow(url);
          return;
        }
        for (const client of clients) {
          if ("focus" in client) {
            client.navigate?.(url);
            return client.focus();
          }
        }
        if (self.clients.openWindow) return self.clients.openWindow(url);
      })
  );
});
