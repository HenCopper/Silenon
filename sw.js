// Minimal Service Worker dedicated strictly to PWA Share Target (.zip import)
const SHARED_ZIP_CACHE = 'silenon-shared-zip-v1';
const SHARED_ZIP_KEY = '/shared-zip-payload';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key !== SHARED_ZIP_CACHE)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'POST') return;

  const url = new URL(req.url);
  if (url.pathname !== '/share-zip-target') return;

  event.respondWith(
    (async () => {
      try {
        const formData = await req.formData();
        const sharedFile = formData.get('file');
        if (!sharedFile || typeof sharedFile.arrayBuffer !== 'function') {
          return Response.redirect('/?shared_zip_error=1', 303);
        }

        const cache = await caches.open(SHARED_ZIP_CACHE);
        const rawFilename = sharedFile.name || 'banco_compartilhado.zip';
        await cache.put(
          SHARED_ZIP_KEY,
          new Response(sharedFile, {
            headers: {
              'Content-Type': sharedFile.type || 'application/zip',
              'X-Shared-Filename': encodeURIComponent(rawFilename),
            },
          })
        );

        return Response.redirect('/?shared_zip=1', 303);
      } catch {
        return Response.redirect('/?shared_zip_error=1', 303);
      }
    })()
  );
});
