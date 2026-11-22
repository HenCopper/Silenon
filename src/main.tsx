import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import {enforceLatestVersion} from './lib/versionManager';
import {initDebugMonitor, recordAppHealthIssue} from './lib/debugMonitor';

initDebugMonitor();

// Run version enforcement to wipe stale cache if a new deployment is detected
const versionCheckPromise = enforceLatestVersion().catch((err) => {
  console.warn('[PWA] Version check caught error:', err);
});

const signalPreloaderReady = () => {
  if (typeof window === 'undefined') return;
  const win = window as Window & { __signalReady?: (cb?: () => void) => void };
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      win.__signalReady?.();
    });
  });
};

const mountApp = () => {
  const rootEl = document.getElementById('root');
  if (!rootEl) return;

  // Garante que o #app-preloader nunca seja destruído bruscamente pelo createRoot caso esteja dentro de #root
  const preloaderEl = document.getElementById('app-preloader');
  if (preloaderEl && rootEl.contains(preloaderEl) && document.body) {
    document.body.appendChild(preloaderEl);
  }

  createRoot(rootEl).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
  signalPreloaderReady();
};

mountApp();

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  versionCheckPromise.finally(() => {
    navigator.serviceWorker
      .register('/sw.js', {scope: '/'})
      .then((reg) => {
        reg.update().catch(() => {});
      })
      .catch((err) => {
        recordAppHealthIssue(
          'sw',
          'Falha ao registrar Service Worker (/sw.js)',
          err instanceof Error ? err.stack || err.message : String(err),
        );
      });
  });
}
