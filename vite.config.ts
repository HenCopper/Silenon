import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { defineConfig, Plugin } from 'vite';

const packageJson = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf-8')
);

function collectAssetFiles(dirPath: string, baseUrlPrefix: string): string[] {
  if (!fs.existsSync(dirPath)) return [];
  const collected: string[] = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = path.join(dirPath, entry.name);
    const urlPath = `${baseUrlPrefix}/${entry.name}`;
    if (entry.isDirectory()) {
      collected.push(...collectAssetFiles(fullPath, urlPath));
    } else if (entry.isFile() && /\.(js|css)$/i.test(entry.name)) {
      collected.push(urlPath);
    }
  }
  return collected;
}

function silenonSwPrecachePlugin(appVersion: string): Plugin {
  let outDir = path.resolve(__dirname, 'dist');

  return {
    name: 'silenon-sw-precache',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const swPath = path.join(outDir, 'sw.js');
      if (!fs.existsSync(swPath)) return;

      const assetsDir = path.join(outDir, 'assets');
      const chunkUrls = collectAssetFiles(assetsDir, '/assets').sort();

      const shellCandidates = [
        '/index.html',
        '/manifest.json',
        '/silenon-logo.svg',
        '/apple-touch-icon.png',
        '/app-favicon.ico',
      ];
      const shellUrls = shellCandidates.filter((relUrl) =>
        fs.existsSync(path.join(outDir, relUrl.slice(1)))
      );

      const precacheManifest = Array.from(new Set([...shellUrls, ...chunkUrls])).filter(
        (url) =>
          !url.startsWith('/api/') &&
          url !== '/api' &&
          !url.startsWith('/banks/') &&
          url !== '/banks'
      );

      const manifestHash = crypto
        .createHash('sha256')
        .update(JSON.stringify(precacheManifest))
        .digest('hex')
        .slice(0, 8);
      const cacheVersion = `${appVersion}-${manifestHash}`;

      const swContent = fs.readFileSync(swPath, 'utf-8');
      const updatedSw = swContent
        .replace('/*__PRECACHE_MANIFEST__*/[]', JSON.stringify(precacheManifest, null, 2))
        .replace('/*__SW_CACHE_VERSION__*/v1', cacheVersion);

      fs.writeFileSync(swPath, updatedSw, 'utf-8');
    },
  };
}

export default defineConfig(() => {
  const buildTimestamp = new Date().toISOString();
  const appVersion = packageJson.version || '1.0.0';

  return {
    define: {
      __APP_VERSION__: JSON.stringify(appVersion),
      __APP_BUILD_ID__: JSON.stringify(buildTimestamp),
    },
    plugins: [
      react(),
      tailwindcss(),
      silenonSwPrecachePlugin(appVersion),
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      allowedHosts: true as const,
      hmr: process.env.DISABLE_HMR !== 'true',
      ...(process.env.DISABLE_HMR === 'true' ? { ws: false as const } : {}),
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
