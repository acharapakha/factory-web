// PROGRAM and BUILD are supplied by the page build. Only public, release-owned files enter this cache.
const cacheName = `board-program-${BUILD}`;

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(cacheName);
      try {
        const signal = AbortSignal.timeout(15_000);
        await cache.addAll(PROGRAM.map((path) => new Request(path, { cache: "reload", credentials: "omit", signal })));
        const html = await cache.match("/");
        if (!(await html?.text())?.includes(`data-build="${BUILD}"`))
          throw new Error("The board changed during installation. Reload to try again.");
      } catch (error) {
        await caches.delete(cacheName);
        throw error;
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const previous = (await caches.keys()).filter((name) => name.startsWith("board-program-") && name !== cacheName);
      // An open page may still need a lazy chunk while it finishes an edit.
      for (const name of previous.slice(0, -1)) await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "board-build") event.ports[0]?.postMessage(BUILD);
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  const kept = (path) => caches.match(path, { cacheName });
  if (request.mode === "navigate" && url.pathname === "/") {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request);
          if (response.status < 500) return response;
          return (await kept("/")) ?? response;
        } catch {
          return (await kept("/")) ?? Response.error();
        }
      })(),
    );
  } else if (!url.search && url.pathname.startsWith("/next/")) {
    // These filenames include a content hash. An old document can ask for its own chunks.
    event.respondWith((async () => (await caches.match(url.pathname)) ?? fetch(request))());
  } else if (!url.search && url.pathname !== "/" && PROGRAM.includes(url.pathname)) {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request);
          if (response.ok) return response;
          return (await kept(url.pathname)) ?? response;
        } catch {
          return (await kept(url.pathname)) ?? Response.error();
        }
      })(),
    );
  }
});
