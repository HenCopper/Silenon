// Service Worker for PWA Share Target (.zip import), permanent Google Fonts cache & offline precaching of built JS/CSS chunks
const SHARED_ZIP_CACHE = 'silenon-shared-zip-v1';
const FONTS_CACHE = 'silenon-fonts-v1';
const STATIC_CACHE = 'silenon-static-/*__SW_CACHE_VERSION__*/v1';
const PRESERVED_CACHES = new Set([SHARED_ZIP_CACHE, FONTS_CACHE, STATIC_CACHE]);
const SHARED_ZIP_KEY = '/shared-zip-payload';
const PRECACHE_ASSETS = /*__PRECACHE_MANIFEST__*/[];

const STATIC_ASSET_PATHS = new Set([
  '/apple-touch-icon.png',
  '/app-favicon.ico',
  '/silenon-logo.svg',
  '/manifest.json',
]);

function isExcludedPath(pathname) {
  return (
    pathname.startsWith('/api/') ||
    pathname === '/api' ||
    pathname.startsWith('/banks/') ||
    pathname === '/banks' ||
    pathname === '/share-zip-target'
  );
}

function isCacheFirstSameOriginAsset(pathname) {
  if (pathname.startsWith('/assets/') || pathname.startsWith('/icon-')) {
    return true;
  }
  return STATIC_ASSET_PATHS.has(pathname);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const assetsToCache = Array.isArray(PRECACHE_ASSETS)
        ? PRECACHE_ASSETS.filter(
            (assetPath) => typeof assetPath === 'string' && assetPath.startsWith('/') && !isExcludedPath(assetPath)
          )
        : [];

      if (assetsToCache.length > 0) {
        const cache = await caches.open(STATIC_CACHE);
        await Promise.all(
          assetsToCache.map(async (assetPath) => {
            try {
              const req = new Request(assetPath, { cache: 'reload' });
              const res = await fetch(req);
              if (res && res.ok) {
                await cache.put(assetPath, res);
              }
            } catch {
              // Ignore individual fetch failure so SW install remains resilient
            }
          })
        );
      }

      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => !PRESERVED_CACHES.has(key))
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  // 1. Permanent Cache-First strategy for Google Fonts stylesheets & font binaries
  if (
    req.method === 'GET' &&
    (url.origin === 'https://fonts.googleapis.com' ||
      url.origin === 'https://fonts.gstatic.com')
  ) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(FONTS_CACHE);
        const cached = await cache.match(req);
        if (cached) {
          return cached;
        }
        try {
          const networkResponse = await fetch(req);
          if (
            networkResponse &&
            (networkResponse.ok || networkResponse.type === 'opaque')
          ) {
            await cache.put(req, networkResponse.clone());
          }
          return networkResponse;
        } catch (err) {
          if (cached) return cached;
          throw err;
        }
      })()
    );
    return;
  }

  // 2. PWA Share Target (.zip import)
  if (req.method === 'POST' && url.pathname === '/share-zip-target') {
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
    return;
  }

  // 3. Same-origin GET requests (app shell & static assets)
  if (req.method === 'GET' && url.origin === self.location.origin) {
    const pathname = url.pathname;

    // Never intercept or cache API routes, question banks, or share target
    if (
      pathname.startsWith('/api/') ||
      pathname === '/api' ||
      pathname.startsWith('/banks/') ||
      pathname === '/banks' ||
      pathname === '/share-zip-target'
    ) {
      return;
    }

    // 3a. Cache-First for hashed Vite assets (/assets/*) and local icons/manifest
    if (isCacheFirstSameOriginAsset(pathname)) {
      event.respondWith(
        (async () => {
          const cache = await caches.open(STATIC_CACHE);
          const cached = await cache.match(req);
          if (cached) {
            return cached;
          }
          try {
            const networkResponse = await fetch(req);
            if (networkResponse && networkResponse.ok) {
              await cache.put(req, networkResponse.clone());
            }
            return networkResponse;
          } catch (err) {
            if (cached) return cached;
            throw err;
          }
        })()
      );
      return;
    }

    // 3b. Network-First for HTML navigation (saving index.html as offline fallback)
    if (req.mode === 'navigate') {
      event.respondWith(
        (async () => {
          const cache = await caches.open(STATIC_CACHE);
          try {
            const networkResponse = await fetch(req);
            if (networkResponse && networkResponse.ok) {
              await cache.put('/index.html', networkResponse.clone());
            }
            return networkResponse;
          } catch (err) {
            const cachedShell =
              (await cache.match('/index.html')) || (await cache.match(req));
            if (cachedShell) {
              return cachedShell;
            }
            throw err;
          }
        })()
      );
      return;
    }
  }
});
