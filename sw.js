const SCOPE = new URL(self.registration.scope);
const PREFIX = 'homeworker-shell:' + SCOPE.pathname + ':';
const CACHE = PREFIX + '2';
const FILES = [
  'index.html', 'styles.css', 'config.js', 'model.js', 'data.js', 'views.js', 'app.js', 'editor.js', 'panels.js',
  'manifest.webmanifest', 'favicon.svg', 'icon-192.png', 'icon-512.png',
].map((path) => new URL(path, self.registration.scope).href);
const INDEX = FILES[0];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) =>
    cache.addAll(FILES.map((url) => new Request(url, {cache: 'reload'})))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const {request} = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== SCOPE.origin) return;
  if (request.mode === 'navigate' && (url.pathname === SCOPE.pathname || url.pathname === new URL(INDEX).pathname)) {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok) return response;
      } catch {
        // The class snapshot itself lives in IndexedDB and remains separate from the shell.
      }
      return (await caches.match(INDEX)) || Response.error();
    })());
  } else if (FILES.includes(url.href)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const response = await fetch(request);
        if (response.ok) {
          await cache.put(url.href, response.clone()).catch(() => {});
          return response;
        }
      } catch {
        // Fall through to the previously installed shell.
      }
      return (await cache.match(url.href)) || Response.error();
    })());
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const url = new URL(event.notification.data?.url || SCOPE.href, SCOPE.href);
    if (url.origin !== SCOPE.origin || !url.pathname.startsWith(SCOPE.pathname)) return;
    for (const tab of await self.clients.matchAll({type: 'window', includeUncontrolled: true})) {
      if (tab.url === url.href) return tab.focus();
    }
    return self.clients.openWindow(url.href);
  })());
});
