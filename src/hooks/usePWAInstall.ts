import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

interface WindowWithPWAPrompt extends Window {
  __deferredPWAInstallPrompt?: BeforeInstallPromptEvent | null;
  __pwaAppInstalled?: boolean;
}

interface RelatedApplication {
  platform?: string;
  url?: string;
  id?: string;
  version?: string;
}

interface NavigatorWithRelatedApps extends Navigator {
  getInstalledRelatedApps?: () => Promise<RelatedApplication[]>;
}

function getEarlyDeferredPrompt(): BeforeInstallPromptEvent | null {
  if (typeof window === 'undefined') return null;
  return (window as WindowWithPWAPrompt).__deferredPWAInstallPrompt || null;
}

function getInitialInstalledState(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as WindowWithPWAPrompt;
  return Boolean(
    win.__pwaAppInstalled === true ||
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

interface NetworkInformationLike {
  effectiveType?: string;
  addEventListener?: (type: 'change', listener: () => void) => void;
  removeEventListener?: (type: 'change', listener: () => void) => void;
}

function getInitialIsIOS(): boolean {
  if (typeof window === 'undefined') return false;
  const userAgent = window.navigator.userAgent.toLowerCase();
  return /iphone|ipad|ipod/.test(userAgent);
}

function readNetworkEffectiveType(): string {
  if (typeof navigator === 'undefined') return '';
  const navAny = navigator as unknown as { connection?: NetworkInformationLike };
  return navAny?.connection?.effectiveType ? navAny.connection.effectiveType.toUpperCase() : '';
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(() =>
    getEarlyDeferredPrompt()
  );
  const [isInstalled, setIsInstalled] = useState<boolean>(() => getInitialInstalledState());
  const [isIOS] = useState<boolean>(() => getInitialIsIOS());
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [effectiveType, setEffectiveType] = useState<string>(() => readNetworkEffectiveType());

  useEffect(() => {
    let cancelled = false;
    setIsInstalled(getInitialInstalledState());
    const currentEarlyPrompt = getEarlyDeferredPrompt();
    if (currentEarlyPrompt) {
      setDeferredPrompt(currentEarlyPrompt);
    }

    const navWithRelatedApps =
      typeof navigator !== 'undefined' ? (navigator as NavigatorWithRelatedApps) : null;
    if (navWithRelatedApps && typeof navWithRelatedApps.getInstalledRelatedApps === 'function') {
      void (async () => {
        try {
          const relatedApps = await navWithRelatedApps.getInstalledRelatedApps?.();
          if (!cancelled && Array.isArray(relatedApps) && relatedApps.length > 0) {
            (window as WindowWithPWAPrompt).__pwaAppInstalled = true;
            setIsInstalled(true);
          }
        } catch {
          // Silently ignore restricted or unsupported contexts
        }
      })();
    }

    // Online / Offline state tracking
    const updateOnline = () => {
      setIsOnline(navigator.onLine);
    };

    window.addEventListener('online', updateOnline);
    window.addEventListener('offline', updateOnline);

    // Network connection type inspection & live change subscription
    const navAny =
      typeof navigator !== 'undefined'
        ? (navigator as unknown as { connection?: NetworkInformationLike })
        : null;
    const connection = navAny?.connection;
    const updateConnection = () => {
      setEffectiveType(readNetworkEffectiveType());
    };
    updateConnection();
    connection?.addEventListener?.('change', updateConnection);

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      const promptEvent = e as BeforeInstallPromptEvent;
      (window as WindowWithPWAPrompt).__deferredPWAInstallPrompt = promptEvent;
      setDeferredPrompt(promptEvent);
    };

    const handleAppInstalled = () => {
      (window as WindowWithPWAPrompt).__deferredPWAInstallPrompt = null;
      (window as WindowWithPWAPrompt).__pwaAppInstalled = true;
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      cancelled = true;
      window.removeEventListener('online', updateOnline);
      window.removeEventListener('offline', updateOnline);
      connection?.removeEventListener?.('change', updateConnection);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const install = async () => {
    const promptToUse = deferredPrompt || getEarlyDeferredPrompt();
    if (!promptToUse) return false;
    try {
      await promptToUse.prompt();
      const { outcome } = await promptToUse.userChoice;
      (window as WindowWithPWAPrompt).__deferredPWAInstallPrompt = null;
      setDeferredPrompt(null);
      if (outcome === 'accepted') {
        (window as WindowWithPWAPrompt).__pwaAppInstalled = true;
        setIsInstalled(true);
        return true;
      }
    } catch (err) {
      console.warn('[PWA] Erro ao invocar prompt de instalação:', err);
    }
    return false;
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isStandalone: isInstalled,
    isIOS,
    isOnline,
    effectiveType,
    install,
  };
}
