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

const SHARED_ZIP_TTL_MS = 15 * 60 * 1000;

function isExcludedPath(pathname) {
  return (
    pathname.startsWith('/api/') ||
    pathname === '/api' ||
    pathname.startsWith('/banks/') ||
    pathname === '/banks' ||
    pathname === '/share-zip-target'
  );
}

function isHashedViteAsset(pathname) {
  return pathname.startsWith('/assets/');
}

function isStaleWhileRevalidateAsset(pathname) {
  return pathname.startsWith('/icon-') || STATIC_ASSET_PATHS.has(pathname);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const assetsToCache = Array.isArray(PRECACHE_ASSETS)
        ? PRECACHE_ASSETS.filter(
            (assetPath) => typeof assetPath === 'string' && assetPath.startsWith('/') && !isExcludedPath(assetPath)
          )
        : [];

      let criticalShellOk = true;

      if (assetsToCache.length > 0) {
        const cache = await caches.open(STATIC_CACHE);
        await Promise.all(
          assetsToCache.map(async (assetPath) => {
            const isCritical =
              assetPath === '/index.html' ||
              assetPath === '/manifest.json' ||
              assetPath.startsWith('/assets/');
            try {
              const req = new Request(assetPath, { cache: 'reload' });
              const res = await fetch(req);
              if (res && res.ok) {
                await cache.put(assetPath, res);
              } else if (isCritical) {
                criticalShellOk = false;
              }
            } catch {
              if (isCritical) {
                criticalShellOk = false;
              }
            }
          })
        );
      }

      if (criticalShellOk) {
        await self.skipWaiting();
      }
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

      // Expire stale shared ZIP payloads (> 15 min) left over from abandoned share intents
      try {
        const sharedCache = await caches.open(SHARED_ZIP_CACHE);
        const sharedRequests = await sharedCache.keys();
        const now = Date.now();
        await Promise.all(
          sharedRequests.map(async (req) => {
            const res = await sharedCache.match(req);
            if (!res) return;
            const tsHeader = res.headers.get('X-Shared-Timestamp');
            const parsedTs = tsHeader ? Number(tsHeader) : NaN;
            if (!Number.isFinite(parsedTs) || now - parsedTs > SHARED_ZIP_TTL_MS) {
              await sharedCache.delete(req);
            }
          })
        );
      } catch {
        // Ignore shared cache cleanup failure
      }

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
                'X-Shared-Timestamp': String(Date.now()),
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

    // 3a. Cache-First for immutable content-hashed Vite assets (/assets/*)
    if (isHashedViteAsset(pathname)) {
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

    // 3b. Stale-While-Revalidate for unversioned shell assets (/manifest.json, /icon-*, /silenon-logo.svg, etc.)
    if (isStaleWhileRevalidateAsset(pathname)) {
      event.respondWith(
        (async () => {
          const cache = await caches.open(STATIC_CACHE);
          const cached = await cache.match(req);
          const networkPromise = fetch(req)
            .then(async (networkResponse) => {
              if (networkResponse && networkResponse.ok) {
                await cache.put(req, networkResponse.clone());
              }
              return networkResponse;
            })
            .catch(() => null);

          if (cached) {
            event.waitUntil(networkPromise);
            return cached;
          }

          const fresh = await networkPromise;
          if (fresh) {
            return fresh;
          }
          return fetch(req);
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
