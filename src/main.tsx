import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import {enforceLatestVersion} from './lib/versionManager';
import {initDebugMonitor, recordAppHealthIssue} from './lib/debugMonitor';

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

let hasBooted = false;

const bootApplication = () => {
  if (hasBooted) return;
  hasBooted = true;

  initDebugMonitor();

  // Run version enforcement to wipe stale cache if a new deployment is detected
  const versionCheckPromise = enforceLatestVersion().catch((err) => {
    console.warn('[PWA] Version check caught error:', err);
  });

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
};

const scheduleBootAfterPreloader = () => {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    bootApplication();
    return;
  }

  let prefersReducedMotion = false;
  try {
    prefersReducedMotion = Boolean(
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    );
  } catch {
    prefersReducedMotion = false;
  }

  const win = window as Window & { __logoDrawFinished?: boolean };
  const dotSwellEl = document.querySelector('#app-preloader .si-swell-i-dot');

  if (prefersReducedMotion || win.__logoDrawFinished || !dotSwellEl) {
    bootApplication();
    return;
  }

  let fallbackTimerId: number | null = null;
  const triggerBoot = () => {
    if (fallbackTimerId !== null) {
      window.clearTimeout(fallbackTimerId);
      fallbackTimerId = null;
    }
    bootApplication();
  };

  dotSwellEl.addEventListener('animationend', triggerBoot, {once: true});
  fallbackTimerId = window.setTimeout(triggerBoot, 650);
};

scheduleBootAfterPreloader();
