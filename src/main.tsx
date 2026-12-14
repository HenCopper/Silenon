import React, {StrictMode} from 'react';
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

const scheduleIdleTask = (task: () => void, fallbackDelayMs: number) => {
  if (typeof window === 'undefined') {
    task();
    return;
  }
  const win = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  };
  if (typeof win.requestIdleCallback === 'function') {
    win.requestIdleCallback(task, { timeout: fallbackDelayMs });
  } else {
    window.setTimeout(task, fallbackDelayMs);
  }
};

const registerServiceWorkerOnIdle = (versionCheckPromise: Promise<unknown>) => {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

  versionCheckPromise.finally(() => {
    scheduleIdleTask(() => {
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
    }, 1500);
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

  const root = createRoot(rootEl);
  React.startTransition(() => {
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  });
  signalPreloaderReady();
};

const prefersReducedMotion = (): boolean => {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
};

let hasBooted = false;

const bootApplication = () => {
  if (hasBooted) return;
  hasBooted = true;

  if (prefersReducedMotion()) {
    initDebugMonitor();
    const versionCheckPromise = enforceLatestVersion().catch((err) => {
      console.warn('[PWA] Version check caught error:', err);
    });
    registerServiceWorkerOnIdle(versionCheckPromise);
    mountApp();
    return;
  }

  const scheduleFrame =
    typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
      ? window.requestAnimationFrame.bind(window)
      : (cb: FrameRequestCallback) => window.setTimeout(() => cb(0), 0);

  // Etapa 1 (1º frame): inicia monitoramento e verificação de versão em paralelo à animação
  scheduleFrame(() => {
    initDebugMonitor();

    const versionCheckPromise = enforceLatestVersion().catch((err) => {
      console.warn('[PWA] Version check caught error:', err);
    });

    registerServiceWorkerOnIdle(versionCheckPromise);

    // Etapa 2: reserva os primeiros frames da animação de desenho do logo sem disputa na main thread
    const win = window as Window & {
      __preloaderStart?: number;
      __logoDrawFinished?: boolean;
    };
    const now = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    const elapsed = Math.max(0, now - (win.__preloaderStart || 0));
    const drawHeadroomMs = win.__logoDrawFinished ? 0 : Math.max(0, 240 - elapsed);

    const scheduleMount = () => {
      scheduleFrame(() => {
        mountApp();
      });
    };

    if (drawHeadroomMs > 0) {
      window.setTimeout(scheduleMount, drawHeadroomMs);
    } else {
      scheduleMount();
    }
  });
};

bootApplication();
