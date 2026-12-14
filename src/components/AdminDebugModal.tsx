import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  Download,
  Globe,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Users,
  X,
  Zap,
} from 'lucide-react';
import {
  clearDebugMonitorLogs,
  DebugMonitorSnapshot,
  enableAdminDebugCapture,
  getDebugMonitorSnapshot,
  startFpsMonitor,
  stopFpsMonitor,
  subscribeDebugMonitor,
} from '../lib/debugMonitor';
import {
  clearOrchestratorDebugLogs,
  getOrchestratorDebugSnapshot,
} from '../lib/aiOrchestrator';
import {
  getTodayDateKey,
  isTelemetryAdminUser,
  subscribeTelemetryDaily,
  subscribeTelemetryEvents,
  subscribeTelemetrySessions,
  TelemetryDailyDoc,
  TelemetryEventDoc,
  TelemetrySessionDoc,
} from '../lib/telemetry';
import { AvatarDebugLab } from './debug/AvatarDebugLab';
import { DebugHealthTab } from './debug/DebugHealthTab';
import { DebugNetworkTab } from './debug/DebugNetworkTab';
import {
  DebugLiveTab,
  LiveTelemetrySummary,
  ONLINE_THRESHOLD_MS,
} from './debug/DebugLiveTab';
import { DebugInvokersTab } from './debug/DebugInvokersTab';

let keepFpsMonitorInBackgroundSession = false;

interface AdminDebugModalProps {
  isOpen: boolean;
  onClose: () => void;
  userEmail?: string | null;
  isDevEnvironment?: boolean;
  activeProfileId?: string;
  activeProfileName?: string;
  onInvokeWelcomeOnboarding?: () => void;
  onInvokeVoiceOnboarding?: () => void;
  onInvokeKitchenSink?: () => void;
  onInvokeGoogleNudge?: () => void;
  onInvokeReportPortal?: () => void;
  onResetCurrentProfileOnboardingFlags?: () => void;
}

type AdminTab = 'health' | 'network' | 'live' | 'invokers' | 'avatar';

export const AdminDebugModal: React.FC<AdminDebugModalProps> = ({
  isOpen,
  onClose,
  userEmail,
  isDevEnvironment = false,
  activeProfileId,
  activeProfileName,
  onInvokeWelcomeOnboarding,
  onInvokeVoiceOnboarding,
  onInvokeKitchenSink,
  onInvokeGoogleNudge,
  onInvokeReportPortal,
  onResetCurrentProfileOnboardingFlags,
}) => {
  const isTelemetryAdmin = isTelemetryAdminUser(userEmail);
  const isAuthorizedAdmin = isTelemetryAdmin || Boolean(isDevEnvironment);

  const [activeTab, setActiveTab] = useState<AdminTab>('health');
  const [monitorSnap, setMonitorSnap] = useState<DebugMonitorSnapshot>(() =>
    getDebugMonitorSnapshot()
  );
  const [orchestratorSnap, setOrchestratorSnap] = useState(() =>
    getOrchestratorDebugSnapshot()
  );
  const [copiedDump, setCopiedDump] = useState(false);
  const [downloadDumpStatus, setDownloadDumpStatus] = useState<string | null>(null);

  const [sessions, setSessions] = useState<TelemetrySessionDoc[]>([]);
  const [dailyStats, setDailyStats] = useState<TelemetryDailyDoc | null>(null);
  const [events, setEvents] = useState<TelemetryEventDoc[]>([]);
  const [telemetryError, setTelemetryError] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());
  const [monitorFpsInBackground, setMonitorFpsInBackground] = useState<boolean>(
    () => keepFpsMonitorInBackgroundSession
  );

  const handleToggleBackgroundFps = (nextValue: boolean) => {
    keepFpsMonitorInBackgroundSession = nextValue;
    setMonitorFpsInBackground(nextValue);
    if (nextValue) {
      startFpsMonitor();
    }
  };

  useEffect(() => {
    if (!isOpen || !isAuthorizedAdmin) return;

    enableAdminDebugCapture();
    startFpsMonitor();
    setMonitorSnap(getDebugMonitorSnapshot());
    setOrchestratorSnap(getOrchestratorDebugSnapshot());

    const unsubscribeMonitor = subscribeDebugMonitor(() => {
      setMonitorSnap(getDebugMonitorSnapshot());
      setOrchestratorSnap(getOrchestratorDebugSnapshot());
    });

    const intervalId = window.setInterval(() => {
      setMonitorSnap(getDebugMonitorSnapshot());
      setOrchestratorSnap(getOrchestratorDebugSnapshot());
      setNowTick(Date.now());
    }, 1500);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, { capture: true });

    return () => {
      if (!keepFpsMonitorInBackgroundSession) {
        stopFpsMonitor();
      }
      unsubscribeMonitor();
      window.clearInterval(intervalId);
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
    };
  }, [isOpen, isAuthorizedAdmin, onClose]);

  useEffect(() => {
    if (!isOpen || !isTelemetryAdmin) {
      setTelemetryError(null);
      return;
    }
    setTelemetryError(null);
    const todayKey = getTodayDateKey();

    const unsubSessions = subscribeTelemetrySessions(
      (list) => setSessions(list),
      (err) => setTelemetryError(err.message)
    );
    const unsubDaily = subscribeTelemetryDaily(
      todayKey,
      (docData) => setDailyStats(docData),
      (err) => setTelemetryError(err.message)
    );
    const unsubEvents = subscribeTelemetryEvents(
      (list) => setEvents(list),
      (err) => setTelemetryError(err.message)
    );

    return () => {
      unsubSessions();
      unsubDaily();
      unsubEvents();
    };
  }, [isOpen, isTelemetryAdmin]);

  const activeOnlineSessions = useMemo(
    () =>
      sessions.filter(
        (s) => s.online && nowTick - (s.lastSeenAt || 0) <= ONLINE_THRESHOLD_MS
      ),
    [sessions, nowTick]
  );

  const liveTelemetrySummary = useMemo<LiveTelemetrySummary>(() => {
    const onlineDeviceIds = new Set<string>();
    const onlinePersonKeys = new Set<string>();
    const hashToOnlineDevices = new Map<string, Set<string>>();
    const hashToAllDevices = new Map<string, Set<string>>();

    for (const s of sessions) {
      const devId = s.visitorId || s.sessionId;
      const uHash = s.userHash && s.userHash !== 'anon' ? s.userHash : null;
      if (uHash) {
        if (!hashToAllDevices.has(uHash)) {
          hashToAllDevices.set(uHash, new Set());
        }
        hashToAllDevices.get(uHash)!.add(devId);
      }
    }

    for (const s of activeOnlineSessions) {
      const devId = s.visitorId || s.sessionId;
      onlineDeviceIds.add(devId);
      const uHash = s.userHash && s.userHash !== 'anon' ? s.userHash : null;
      if (uHash) {
        onlinePersonKeys.add(`hash:${uHash}`);
        if (!hashToOnlineDevices.has(uHash)) {
          hashToOnlineDevices.set(uHash, new Set());
        }
        hashToOnlineDevices.get(uHash)!.add(devId);
      } else {
        onlinePersonKeys.add(`vis:${devId}`);
      }
    }

    const multiDeviceHashes = new Map<string, number>();
    hashToAllDevices.forEach((devSet, hash) => {
      if (devSet.size >= 2) {
        multiDeviceHashes.set(hash, devSet.size);
      }
    });

    const modeCounts: Record<string, number> = {
      practice: 0,
      srs: 0,
      error_notebook: 0,
      simulado: 0,
      metrics: 0,
    };
    let totalModeViews = 0;

    const aiErrorCounts = new Map<string, number>();
    let totalAiErrors = 0;

    const crashEvents: TelemetryEventDoc[] = [];

    for (const ev of events) {
      if (ev.type === 'mode_view') {
        const key = String(ev.detail || '').trim();
        if (key) {
          modeCounts[key] = (modeCounts[key] || 0) + 1;
          totalModeViews += 1;
        }
      } else if (ev.type === 'ai_model_error') {
        const key = String(ev.detail || 'unknown:error').trim();
        aiErrorCounts.set(key, (aiErrorCounts.get(key) || 0) + 1);
        totalAiErrors += 1;
      } else if (ev.type === 'app_crash') {
        crashEvents.push(ev);
      }
    }

    const aiErrorEntries = Array.from(aiErrorCounts.entries()).sort((a, b) => b[1] - a[1]);

    return {
      onlineDevicesCount: onlineDeviceIds.size,
      estimatedUniquePeopleCount: onlinePersonKeys.size,
      multiDeviceHashes,
      hashToOnlineDevices,
      modeCounts,
      totalModeViews,
      aiErrorEntries,
      totalAiErrors,
      crashEvents,
    };
  }, [sessions, activeOnlineSessions, events]);

  if (!isOpen || !isAuthorizedAdmin) {
    return null;
  }

  const buildFullDebugSnapshot = () => {
    const inIframe =
      typeof window !== 'undefined'
        ? (() => {
            try {
              return window.self !== window.top;
            } catch {
              return true;
            }
          })()
        : false;

    return {
      capturedAtIso: new Date().toISOString(),
      timestamp: Date.now(),
      environment: {
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
        language: typeof navigator !== 'undefined' ? navigator.language : 'pt-BR',
        onLine: typeof navigator !== 'undefined' ? navigator.onLine : true,
        viewport:
          typeof window !== 'undefined'
            ? `${window.innerWidth}x${window.innerHeight} (dpr=${window.devicePixelRatio || 1})`
            : 'unknown',
        inIframe,
        locationHref: typeof window !== 'undefined' ? window.location.href : '',
        theme:
          typeof document !== 'undefined'
            ? document.documentElement.getAttribute('data-theme') || 'default'
            : 'default',
        userEmail: userEmail || null,
        isDevEnvironment: Boolean(isDevEnvironment),
        activeProfileId: activeProfileId || null,
        activeProfileName: activeProfileName || null,
      },
      monitorSnap,
      orchestratorSnap,
      health: monitorSnap,
      orchestrator: orchestratorSnap,
      telemetry: {
        onlineCount: activeOnlineSessions.length,
        dailyStats,
        recentSessions: sessions.slice(0, 20),
        recentEvents: events.slice(0, 30),
      },
    };
  };

  const handleCopyAllJson = () => {
    const fullDump = buildFullDebugSnapshot();
    navigator.clipboard?.writeText(JSON.stringify(fullDump, null, 2)).then(() => {
      setCopiedDump(true);
      window.setTimeout(() => setCopiedDump(false), 1800);
    });
  };

  const handleDownloadAllJson = async () => {
    const ts = Date.now();
    const filename = `silenon-debug-${ts}.json`;
    const fullDump = buildFullDebugSnapshot();
    const jsonString = JSON.stringify(fullDump, null, 2);

    let downloadTriggered = false;
    try {
      if (typeof window !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
        const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8' });
        const blobUrl = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = blobUrl;
        anchor.download = filename;
        anchor.rel = 'noopener';
        anchor.style.display = 'none';
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
        downloadTriggered = true;
        window.setTimeout(() => {
          try {
            URL.revokeObjectURL(blobUrl);
          } catch {
            // Ignore revoke error
          }
        }, 6000);
      }
    } catch {
      downloadTriggered = false;
    }

    if (downloadTriggered && !fullDump.environment.inIframe) {
      setDownloadDumpStatus('JSON Baixado!');
      window.setTimeout(() => setDownloadDumpStatus(null), 2400);
      return;
    }

    // In restricted iframes (or if Blob download threw), also copy to clipboard as a guaranteed fallback
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(jsonString);
        setDownloadDumpStatus(
          downloadTriggered ? 'Baixado (+ Copiado)' : 'Copiado (fallback iframe)!'
        );
      } else {
        setDownloadDumpStatus(downloadTriggered ? 'JSON Baixado!' : 'Falha ao exportar');
      }
    } catch {
      setDownloadDumpStatus(downloadTriggered ? 'JSON Baixado!' : 'Use Copiar JSON');
    }
    window.setTimeout(() => setDownloadDumpStatus(null), 2600);
  };

  const handleClearLogs = () => {
    clearDebugMonitorLogs();
    clearOrchestratorDebugLogs();
    setMonitorSnap(getDebugMonitorSnapshot());
    setOrchestratorSnap(getOrchestratorDebugSnapshot());
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Console Privado de Engenharia e Telemetria"
      className="fixed inset-0 z-[9999] w-screen h-[100dvh] bg-canvas flex flex-col overflow-hidden select-text theme-modal-enter"
    >
      {/* Top Bar */}
      <header className="shrink-0 bg-surface border-b border-border px-4 py-3">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-accent-subtle border border-accent-subtle-border text-accent flex items-center justify-center shrink-0">
              <ShieldAlert className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-primary truncate">
                Silenon Admin Debug Suite
              </h2>
              <p className="text-[11px] font-mono text-muted truncate">
                {userEmail
                  ? `Autenticado: ${userEmail}`
                  : 'Modo Dev/Preview (perfil local)'}{' '}
                · Alt+Shift+D/M ou 3x versão
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => {
                setMonitorSnap(getDebugMonitorSnapshot());
                setOrchestratorSnap(getOrchestratorDebugSnapshot());
                setNowTick(Date.now());
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-surface-subtle hover:bg-surface-hover border border-border text-xs font-medium text-secondary hover:text-primary transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Atualizar</span>
            </button>

            <button
              type="button"
              onClick={handleCopyAllJson}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-accent-subtle border border-accent-subtle-border text-xs font-semibold text-accent hover:opacity-90 transition-opacity cursor-pointer"
            >
              {copiedDump ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedDump ? 'Copiado!' : 'Copiar JSON'}</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadAllJson}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-surface-subtle hover:bg-surface-hover border border-border text-xs font-semibold text-primary transition-colors cursor-pointer"
            >
              {downloadDumpStatus ? (
                <Check className="w-3.5 h-3.5 text-success" />
              ) : (
                <Download className="w-3.5 h-3.5 text-accent" />
              )}
              <span>{downloadDumpStatus || 'Baixar JSON'}</span>
            </button>

            <button
              type="button"
              onClick={handleClearLogs}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-danger-bg border border-danger-border text-xs font-semibold text-danger hover:opacity-90 transition-opacity cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Limpar</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-surface-subtle hover:bg-surface-hover border border-border text-xs font-semibold text-primary cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>Fechar</span>
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div
          role="tablist"
          aria-label="Abas do console de depuração"
          className="max-w-6xl mx-auto mt-3 flex items-center gap-2 overflow-x-auto"
        >
          <button
            type="button"
            role="tab"
            id="admin-debug-tab-health"
            aria-selected={activeTab === 'health'}
            aria-controls="admin-debug-panel-health"
            onClick={() => setActiveTab('health')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer shrink-0 ${
              activeTab === 'health'
                ? 'bg-accent text-accent-contrast border-transparent'
                : 'bg-surface-subtle text-secondary hover:text-primary border-border'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            <span>Saúde do App ({monitorSnap.healthIssues.length})</span>
          </button>

          <button
            type="button"
            role="tab"
            id="admin-debug-tab-network"
            aria-selected={activeTab === 'network'}
            aria-controls="admin-debug-panel-network"
            onClick={() => setActiveTab('network')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer shrink-0 ${
              activeTab === 'network'
                ? 'bg-accent text-accent-contrast border-transparent'
                : 'bg-surface-subtle text-secondary hover:text-primary border-border'
            }`}
          >
            <Globe className="w-3.5 h-3.5" />
            <span>Inspeção de IA &amp; Rede ({monitorSnap.networkEntries.length})</span>
          </button>

          <button
            type="button"
            role="tab"
            id="admin-debug-tab-live"
            aria-selected={activeTab === 'live'}
            aria-controls="admin-debug-panel-live"
            onClick={() => setActiveTab('live')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer shrink-0 ${
              activeTab === 'live'
                ? 'bg-accent text-accent-contrast border-transparent'
                : 'bg-surface-subtle text-secondary hover:text-primary border-border'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Acessos ao Vivo ({activeOnlineSessions.length} online)</span>
          </button>

          <button
            type="button"
            role="tab"
            id="admin-debug-tab-invokers"
            aria-selected={activeTab === 'invokers'}
            aria-controls="admin-debug-panel-invokers"
            onClick={() => setActiveTab('invokers')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer shrink-0 ${
              activeTab === 'invokers'
                ? 'bg-accent text-accent-contrast border-transparent'
                : 'bg-surface-subtle text-secondary hover:text-primary border-border'
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            <span>Invocadores</span>
          </button>

          <button
            type="button"
            role="tab"
            id="admin-debug-tab-avatar"
            aria-selected={activeTab === 'avatar'}
            aria-controls="admin-debug-panel-avatar"
            onClick={() => setActiveTab('avatar')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer shrink-0 ${
              activeTab === 'avatar'
                ? 'bg-accent text-accent-contrast border-transparent'
                : 'bg-surface-subtle text-secondary hover:text-primary border-border'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Avatar 2.5D</span>
          </button>
        </div>
      </header>

      {/* Scrollable Body */}
      <main className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6">
        <div
          role="tabpanel"
          id={`admin-debug-panel-${activeTab}`}
          aria-labelledby={`admin-debug-tab-${activeTab}`}
          className="max-w-6xl mx-auto space-y-4"
        >
          {activeTab === 'health' && (
            <DebugHealthTab
              monitorSnap={monitorSnap}
              monitorFpsInBackground={monitorFpsInBackground}
              onToggleBackgroundFps={handleToggleBackgroundFps}
            />
          )}

          {activeTab === 'network' && (
            <DebugNetworkTab
              monitorSnap={monitorSnap}
              orchestratorSnap={orchestratorSnap}
            />
          )}

          {activeTab === 'live' && (
            <DebugLiveTab
              isTelemetryAdmin={isTelemetryAdmin}
              telemetryError={telemetryError}
              liveTelemetrySummary={liveTelemetrySummary}
              dailyStats={dailyStats}
              sessions={sessions}
              events={events}
              nowTick={nowTick}
            />
          )}

          {activeTab === 'invokers' && (
            <DebugInvokersTab
              activeProfileId={activeProfileId}
              activeProfileName={activeProfileName}
              onCloseModal={onClose}
              onInvokeWelcomeOnboarding={onInvokeWelcomeOnboarding}
              onInvokeVoiceOnboarding={onInvokeVoiceOnboarding}
              onInvokeKitchenSink={onInvokeKitchenSink}
              onInvokeGoogleNudge={onInvokeGoogleNudge}
              onInvokeReportPortal={onInvokeReportPortal}
              onResetCurrentProfileOnboardingFlags={onResetCurrentProfileOnboardingFlags}
            />
          )}

          {activeTab === 'avatar' && <AvatarDebugLab />}
        </div>
      </main>
    </div>
  );
};
