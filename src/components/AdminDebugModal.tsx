import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Check,
  Code,
  Copy,
  Download,
  Globe,
  MessageSquareWarning,
  Mic,
  Palette,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Trash2,
  Users,
  Wrench,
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
  AIDiagnosticRequestLog,
  classifyDiagnosticRootCause,
  clearOrchestratorDebugLogs,
  DiagnosticRootCauseTag,
  getOrchestratorDebugSnapshot,
  ServerAttemptTelemetry,
  UniversalSessionLogEntry,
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
import { LiveSwitch } from './ui/LiveSwitch';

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

type AdminTab = 'health' | 'network' | 'live' | 'invokers';
type NetworkQuickFilter = 'all' | 'ai' | 'errors';

const ONLINE_THRESHOLD_MS = 210000;

function formatDurationBadge(durationMs?: number): string | null {
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs < 0) {
    return null;
  }
  if (durationMs >= 1000) {
    return `${(durationMs / 1000).toFixed(durationMs >= 10000 ? 1 : 2)}s`;
  }
  return `${Math.round(durationMs)}ms`;
}

function getRootCauseBadgeMeta(tag?: DiagnosticRootCauseTag): {
  label: string;
  className: string;
} | null {
  if (!tag) return null;
  switch (tag) {
    case 'TIMEOUT':
      return {
        label: 'TIMEOUT',
        className: 'bg-warning-bg text-warning border-warning-border',
      };
    case 'REDE':
      return {
        label: 'REDE',
        className: 'bg-danger-bg text-danger border-danger-border',
      };
    case 'COTA':
      return {
        label: 'COTA',
        className: 'bg-warning-bg text-warning border-warning-border',
      };
    case 'SINTAXE':
      return {
        label: 'SINTAXE',
        className: 'bg-danger-bg text-danger border-danger-border',
      };
    case 'INTERPRETACAO':
      return {
        label: 'INTERPRETAÇÃO',
        className: 'bg-accent-subtle text-accent border-accent-subtle-border',
      };
    case 'OUTRO':
    default:
      return {
        label: 'OUTRO',
        className: 'bg-surface text-secondary border-border',
      };
  }
}

function buildFallbackChainSteps(params: {
  requestedModel?: string;
  resolvedModel?: string;
  upstreamModelUsed?: string;
  serverAttempts?: ServerAttemptTelemetry[];
  statusTransitions?: string[];
}): string[] {
  const steps: string[] = [];
  const pushUniqueAdjacent = (step?: string) => {
    const clean = String(step || '').trim();
    if (!clean) return;
    if (steps[steps.length - 1] !== clean) {
      steps.push(clean);
    }
  };

  if (params.requestedModel) {
    pushUniqueAdjacent(params.requestedModel);
  }

  if (Array.isArray(params.serverAttempts) && params.serverAttempts.length > 0) {
    for (const attempt of params.serverAttempts) {
      const statusSuffix =
        typeof attempt.status === 'number' && attempt.status >= 400
          ? ` (${attempt.status})`
          : attempt.error
          ? ' (ERR)'
          : '';
      pushUniqueAdjacent(`${attempt.model}${statusSuffix}`);
    }
  } else if (Array.isArray(params.statusTransitions) && params.statusTransitions.length > 0) {
    for (const tr of params.statusTransitions) {
      const modelMatch = tr.match(
        /(?:models\/)?(?:gemini-[a-z0-9.-]+|gemma-[a-z0-9.-]+|openai\/[a-z0-9.-]+|qwen\/[a-z0-9.-]+|llama-[a-z0-9.-]+)/i
      );
      if (modelMatch?.[0]) {
        pushUniqueAdjacent(modelMatch[0]);
      }
    }
  }

  const finalModel = params.upstreamModelUsed || params.resolvedModel;
  if (finalModel) {
    pushUniqueAdjacent(finalModel);
  }

  return steps;
}

function isAiRelatedNetworkUrl(url: string, requestPayload?: string): boolean {
  const target = `${url || ''} ${requestPayload || ''}`.toLowerCase();
  return (
    target.includes('/api/ai') ||
    target.includes('/api/gemini') ||
    target.includes('generativelanguage.googleapis.com') ||
    target.includes('api.groq.com') ||
    target.includes('bidigeneratecontent') ||
    target.includes('live-token') ||
    target.includes('gemini-') ||
    target.includes('gemma-') ||
    target.includes('gpt-oss') ||
    target.includes('qwen') ||
    target.includes('llama-')
  );
}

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
  const [networkFilter, setNetworkFilter] = useState<NetworkQuickFilter>('all');
  const [monitorSnap, setMonitorSnap] = useState<DebugMonitorSnapshot>(() =>
    getDebugMonitorSnapshot()
  );
  const [orchestratorSnap, setOrchestratorSnap] = useState(() =>
    getOrchestratorDebugSnapshot()
  );
  const [expandedNetIds, setExpandedNetIds] = useState<Record<string, boolean>>({});
  const [expandedRawTextIds, setExpandedRawTextIds] = useState<Record<string, boolean>>({});
  const [copiedDump, setCopiedDump] = useState(false);
  const [downloadDumpStatus, setDownloadDumpStatus] = useState<string | null>(null);
  const [resetFlagsFeedback, setResetFlagsFeedback] = useState<string | null>(null);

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

  const liveTelemetrySummary = useMemo(() => {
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

        {/* 3 Navigation Tabs */}
        <div className="max-w-6xl mx-auto mt-3 flex items-center gap-2 overflow-x-auto">
          <button
            type="button"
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
        </div>
      </header>

      {/* Scrollable Body */}
      <main className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6">
        <div className="max-w-6xl mx-auto space-y-4">
          {activeTab === 'health' && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3.5 rounded-xl bg-surface border border-border">
                  <div className="text-[11px] text-muted">FPS em Tempo Real</div>
                  <div className="text-lg font-mono font-bold text-primary mt-0.5">
                    {monitorSnap.fps} fps
                  </div>
                  <div className="text-[10px] font-mono text-secondary">
                    frame médio {monitorSnap.avgFrameMs} ms
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-surface border border-border">
                  <div className="text-[11px] text-muted">Quadros Perdidos</div>
                  <div className="text-lg font-mono font-bold text-primary mt-0.5">
                    {monitorSnap.droppedFrames}
                  </div>
                  <div className="text-[10px] font-mono text-secondary">
                    frames &gt; 50ms
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-surface border border-border">
                  <div className="text-[11px] text-muted">Travamentos (LongTasks)</div>
                  <div className="text-lg font-mono font-bold text-primary mt-0.5">
                    {monitorSnap.longTaskCount}
                  </div>
                  <div className="text-[10px] font-mono text-secondary">
                    total {monitorSnap.totalFreezeMs} ms
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-surface border border-border">
                  <div className="text-[11px] text-muted">Ocorrências Capturadas</div>
                  <div className="text-lg font-mono font-bold text-accent mt-0.5">
                    {monitorSnap.healthIssues.length}
                  </div>
                  <div className="text-[10px] font-mono text-secondary">
                    JS · Storage · IDB · SW · ZIP
                  </div>
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-surface border border-border flex items-center justify-between gap-3">
                <span className="text-xs font-medium text-primary">
                  Monitorar FPS em segundo plano (sessão atual)
                </span>
                <LiveSwitch
                  id="toggle-background-fps-monitor"
                  checked={monitorFpsInBackground}
                  onChange={handleToggleBackgroundFps}
                  title="Manter monitoramento de FPS ativo após fechar o Modo Desenvolvedor nesta sessão"
                />
              </div>

              <div className="p-4 rounded-2xl bg-surface border border-border space-y-2.5">
                <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
                  <span className="text-xs font-bold text-primary flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-accent" />
                    Erros de Execução, Congelamentos, Cache/IDB/ZIP e Service Worker
                  </span>
                  <span className="text-[11px] font-mono text-muted">
                    {monitorSnap.healthIssues.length} registros
                  </span>
                </div>

                {monitorSnap.healthIssues.length === 0 ? (
                  <p className="text-xs text-muted py-4 text-center">
                    Nenhuma falha de execução, armazenamento ou travamento severo detectado nesta sessão.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {monitorSnap.healthIssues.map((issue) => {
                      const activeOpsLabel =
                        Array.isArray(issue.activeOperations) && issue.activeOperations.length > 0
                          ? issue.activeOperations.join(' | ')
                          : 'Nenhuma assíncrona ativa';
                      const lastInteractionLabel =
                        issue.lastInteraction || 'Nenhuma interação registrada';

                      return (
                        <div
                          key={issue.id}
                          className="p-3 rounded-xl bg-surface-subtle border border-border space-y-2 font-mono text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="px-2 py-0.5 rounded-lg bg-danger-bg text-danger border border-danger-border text-[10px] font-bold uppercase">
                              {issue.category}
                            </span>
                            <span className="text-[10px] text-muted">{issue.isoTime}</span>
                          </div>
                          <div className="text-primary font-semibold break-words">
                            {issue.message}
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
                            <div className="p-2 rounded-lg bg-surface border border-border">
                              <span className="text-[10px] font-bold text-accent uppercase block">
                                Operações ativas
                              </span>
                              <span className="text-primary break-words">{activeOpsLabel}</span>
                            </div>
                            <div className="p-2 rounded-lg bg-surface border border-border">
                              <span className="text-[10px] font-bold text-accent uppercase block">
                                Última ação / clique
                              </span>
                              <span className="text-primary break-words">
                                {lastInteractionLabel}
                              </span>
                            </div>
                          </div>

                          {(issue.viewContext || issue.attribution) && (
                            <div className="flex flex-wrap items-center gap-2 text-[10px] text-secondary">
                              {issue.viewContext && (
                                <span className="px-2 py-0.5 rounded-md bg-surface border border-border">
                                  Contexto: {issue.viewContext}
                                </span>
                              )}
                              {issue.attribution && (
                                <span className="px-2 py-0.5 rounded-md bg-surface border border-border">
                                  Atribuição: {issue.attribution}
                                </span>
                              )}
                            </div>
                          )}

                          {issue.detail && (
                            <pre className="text-[10px] text-secondary whitespace-pre-wrap break-words bg-surface p-2 rounded-lg border border-border max-h-40 overflow-y-auto">
                              {issue.detail}
                            </pre>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}

          {activeTab === 'network' &&
            (() => {
              const allAiRequestLogs: AIDiagnosticRequestLog[] =
                orchestratorSnap.requestLogs || [];
              const filteredAiRequestLogs = allAiRequestLogs.filter((req) => {
                if (networkFilter === 'errors') {
                  return (
                    req.outcome === 'error' ||
                    req.outcome === 'fallback' ||
                    Boolean(req.errorMessage) ||
                    (typeof req.httpStatus === 'number' && req.httpStatus >= 400)
                  );
                }
                return true;
              });

              const allSessionLogs: UniversalSessionLogEntry[] =
                orchestratorSnap.sessionUniversalLogs || [];
              const filteredSessionLogs = allSessionLogs.filter((ulog) => {
                if (networkFilter === 'ai') {
                  return ulog.category === 'ai-flow' || Boolean(ulog.model);
                }
                if (networkFilter === 'errors') {
                  return (
                    ulog.level === 'error' ||
                    ulog.level === 'warn' ||
                    Boolean(ulog.error) ||
                    (typeof ulog.status === 'number' && ulog.status >= 400)
                  );
                }
                return true;
              });

              const allNetEntries = monitorSnap.networkEntries || [];
              const filteredNetEntries = allNetEntries.filter((entry) => {
                const statusStr = String(entry.status ?? 'PENDING');
                const isErrorStatus =
                  statusStr === 'ERR' ||
                  statusStr === 'WS_ERROR' ||
                  Boolean(entry.error) ||
                  (typeof entry.status === 'number' && entry.status >= 400);
                if (networkFilter === 'ai') {
                  return isAiRelatedNetworkUrl(entry.url, entry.requestPayload);
                }
                if (networkFilter === 'errors') {
                  return isErrorStatus;
                }
                return true;
              });

              return (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="p-3.5 rounded-xl bg-surface border border-border space-y-1 font-mono text-xs">
                      <div className="font-bold text-accent">Orquestrador &amp; Cota Boost</div>
                      <div>Status ativo: {orchestratorSnap.currentLiveStatus || 'IDLE'}</div>
                      <div>
                        Modelo em voo: {orchestratorSnap.activeModelInFlight || 'NENHUM'}
                      </div>
                      <div>
                        Saldo Boost: {orchestratorSnap.quotaState.remainingTotal}/
                        {orchestratorSnap.quotaState.maxTotal} (3.8:{' '}
                        {orchestratorSnap.quotaState.remaining38}, 3.6:{' '}
                        {orchestratorSnap.quotaState.remaining36})
                      </div>
                      <div>
                        Chaves: Gemini={orchestratorSnap.keysStatus.geminiKey} | Groq=
                        {orchestratorSnap.keysStatus.groqKey}
                      </div>
                    </div>

                    <div className="p-3.5 rounded-xl bg-surface border border-border space-y-1 font-mono text-xs">
                      <div className="font-bold text-accent">Modelos Configurados</div>
                      <div className="truncate">
                        Strive Boost: {orchestratorSnap.architectureRoles.strivePrimaryBoost}
                      </div>
                      <div className="truncate">
                        Strive Padrão: {orchestratorSnap.architectureRoles.striveStandardFallback}
                      </div>
                      <div className="truncate">
                        Voz / Áudio: {orchestratorSnap.architectureRoles.quatVoiceCaptureAndTTS}
                      </div>
                      <div className="truncate">
                        Cérebro Otto: {orchestratorSnap.architectureRoles.quatSocraticBrain}
                      </div>
                    </div>
                  </div>

                  {/* Quick Filter Selector: Todos | Só IA | Só Erros */}
                  <div className="p-3 rounded-xl bg-surface border border-border flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-secondary">
                      Filtro rápido de Rede &amp; Logs:
                    </span>
                    <div className="inline-flex items-center gap-1.5">
                      {(
                        [
                          { id: 'all', label: 'Todos' },
                          { id: 'ai', label: 'Só IA' },
                          { id: 'errors', label: 'Só Erros' },
                        ] as const
                      ).map((opt) => {
                        const isActive = networkFilter === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setNetworkFilter(opt.id)}
                            className={`px-3 py-1 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                              isActive
                                ? 'bg-accent text-accent-contrast border-transparent'
                                : 'bg-surface-subtle text-secondary hover:text-primary border-border'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Section 1: AI Orchestrator Request Logs & Fallback Chains */}
                  <div className="p-4 rounded-2xl bg-surface border border-border space-y-2.5">
                    <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
                      <span className="text-xs font-bold text-primary">
                        Diagnóstico de Requisições de IA &amp; Cadeia de Fallback
                      </span>
                      <span className="text-[11px] font-mono text-muted">
                        {filteredAiRequestLogs.length}/{allAiRequestLogs.length} registros
                      </span>
                    </div>

                    {filteredAiRequestLogs.length === 0 ? (
                      <p className="text-xs text-muted py-3 text-center">
                        Nenhuma requisição de IA para o filtro selecionado.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {filteredAiRequestLogs.map((req) => {
                          const expandKey = `ai_req_${req.id}`;
                          const isExpanded = Boolean(expandedNetIds[expandKey]);
                          const rawExpandKey = `raw_req_${req.id}`;
                          const isRawExpanded = Boolean(expandedRawTextIds[rawExpandKey]);

                          const isFailureOrFallback =
                            req.outcome === 'error' ||
                            req.outcome === 'fallback' ||
                            Boolean(req.errorMessage) ||
                            (typeof req.httpStatus === 'number' && req.httpStatus >= 400);

                          const effectiveTag: DiagnosticRootCauseTag | undefined =
                            req.rootCauseTag ??
                            (isFailureOrFallback
                              ? classifyDiagnosticRootCause({
                                  errorMessage: req.errorMessage,
                                  httpStatus: req.httpStatus,
                                  responsePreview: req.responsePreview,
                                  rawText: req.rawText,
                                  isJsonMode: req.requestSummary?.jsonMode,
                                })
                              : undefined);

                          const rootCauseBadge = getRootCauseBadgeMeta(effectiveTag);
                          const durationBadge = formatDurationBadge(req.durationMs);
                          const chainSteps = buildFallbackChainSteps({
                            requestedModel: req.requestedModel,
                            resolvedModel: req.resolvedModel,
                            upstreamModelUsed: req.upstreamModelUsed,
                            serverAttempts: req.serverAttempts,
                            statusTransitions: req.statusTransitions,
                          });
                          const effectiveRawText =
                            req.rawText ||
                            (effectiveTag === 'SINTAXE' ? req.responsePreview : undefined);

                          return (
                            <div
                              key={req.id}
                              className="rounded-xl bg-surface-subtle border border-border overflow-hidden font-mono text-xs"
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedNetIds((prev) => ({
                                    ...prev,
                                    [expandKey]: !prev[expandKey],
                                  }))
                                }
                                className="w-full p-3 text-left flex flex-wrap items-center justify-between gap-2 hover:bg-surface-hover transition-colors cursor-pointer"
                              >
                                <div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
                                  <span
                                    className={`px-1.5 py-0.5 rounded-lg border text-[10px] font-bold uppercase shrink-0 ${
                                      req.outcome === 'error'
                                        ? 'bg-danger-bg text-danger border-danger-border'
                                        : req.outcome === 'fallback'
                                        ? 'bg-warning-bg text-warning border-warning-border'
                                        : 'bg-success-bg text-success border-success-border'
                                    }`}
                                  >
                                    {req.outcome}
                                  </span>
                                  <span className="px-1.5 py-0.5 rounded-lg bg-surface border border-border text-[10px] font-bold text-accent shrink-0">
                                    {req.flow}
                                  </span>
                                  <span className="text-primary font-medium break-all">
                                    {chainSteps.join(' -> ')}
                                  </span>
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5 shrink-0 text-[11px]">
                                  {rootCauseBadge && (
                                    <span
                                      className={`px-2 py-0.5 rounded-lg border text-[10px] font-bold ${rootCauseBadge.className}`}
                                    >
                                      {rootCauseBadge.label}
                                    </span>
                                  )}
                                  {durationBadge && (
                                    <span className="px-2 py-0.5 rounded-lg bg-surface border border-border text-[10px] font-semibold text-secondary">
                                      {durationBadge}
                                    </span>
                                  )}
                                  {typeof req.httpStatus === 'number' && (
                                    <span
                                      className={
                                        req.httpStatus >= 400
                                          ? 'text-danger font-bold'
                                          : 'text-success font-bold'
                                      }
                                    >
                                      HTTP {req.httpStatus}
                                    </span>
                                  )}
                                  <span className="text-[10px] text-muted">
                                    {req.isoTime.slice(11, 23)}
                                  </span>
                                </div>
                              </button>

                              {isExpanded && (
                                <div className="p-3 border-t border-border bg-surface space-y-2.5 text-[11px]">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-muted font-bold">
                                      Cadeia de Fallback:
                                    </span>
                                    {chainSteps.map((step, idx) => (
                                      <React.Fragment key={`${step}_${idx}`}>
                                        <span className="px-2 py-0.5 rounded-md bg-surface-subtle border border-border text-primary font-semibold">
                                          {step}
                                        </span>
                                        {idx < chainSteps.length - 1 && (
                                          <span className="text-muted">-&gt;</span>
                                        )}
                                      </React.Fragment>
                                    ))}
                                    {durationBadge && (
                                      <span className="ml-auto px-2 py-0.5 rounded-md bg-surface-subtle border border-border text-secondary">
                                        Latência total: {durationBadge}
                                      </span>
                                    )}
                                  </div>

                                  {req.errorMessage && (
                                    <div className="p-2 rounded-lg bg-danger-bg border border-danger-border text-danger break-words">
                                      Erro: {req.errorMessage}
                                    </div>
                                  )}

                                  {req.serverAttempts && req.serverAttempts.length > 0 && (
                                    <div>
                                      <div className="text-muted font-bold mb-1">
                                        Tentativas no Servidor ({req.serverAttempts.length}):
                                      </div>
                                      <div className="space-y-1">
                                        {req.serverAttempts.map((att, idx) => (
                                          <div
                                            key={idx}
                                            className="p-2 rounded-lg bg-surface-subtle border border-border flex flex-wrap items-center justify-between gap-2"
                                          >
                                            <span className="text-primary font-semibold">
                                              #{idx + 1} {att.model}
                                              {att.thinkingLevel ? ` [${att.thinkingLevel}]` : ''}
                                            </span>
                                            <div className="flex items-center gap-2">
                                              {typeof att.status === 'number' && (
                                                <span
                                                  className={
                                                    att.status >= 400
                                                      ? 'text-danger font-bold'
                                                      : 'text-success font-bold'
                                                  }
                                                >
                                                  HTTP {att.status}
                                                </span>
                                              )}
                                              {formatDurationBadge(att.durationMs) && (
                                                <span className="px-1.5 py-0.5 rounded bg-surface border border-border text-[10px] text-secondary">
                                                  {formatDurationBadge(att.durationMs)}
                                                </span>
                                              )}
                                            </div>
                                            {att.error && (
                                              <div className="w-full text-danger text-[10px] break-words">
                                                {att.error}
                                              </div>
                                            )}
                                          </div>
                                        ))}
                                      </div>
                                    </div>
                                  )}

                                  {req.statusTransitions && req.statusTransitions.length > 0 && (
                                    <div>
                                      <div className="text-muted font-bold mb-1">
                                        Transições de Status ({req.statusTransitions.length}):
                                      </div>
                                      <pre className="p-2 rounded-lg bg-surface-subtle border border-border max-h-40 overflow-y-auto whitespace-pre-wrap break-words">
                                        {req.statusTransitions.join('\n')}
                                      </pre>
                                    </div>
                                  )}

                                  {req.responsePreview && (
                                    <div>
                                      <div className="text-muted font-bold mb-1">
                                        Preview da Resposta:
                                      </div>
                                      <pre className="p-2 rounded-lg bg-surface-subtle border border-border max-h-44 overflow-y-auto whitespace-pre-wrap break-words">
                                        {req.responsePreview}
                                      </pre>
                                    </div>
                                  )}

                                  {effectiveTag === 'SINTAXE' && effectiveRawText && (
                                    <div className="pt-1">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setExpandedRawTextIds((prev) => ({
                                            ...prev,
                                            [rawExpandKey]: !prev[rawExpandKey],
                                          }))
                                        }
                                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-danger-bg border border-danger-border text-danger text-[11px] font-bold hover:opacity-90 transition-opacity cursor-pointer"
                                      >
                                        <Code className="w-3.5 h-3.5" />
                                        <span>
                                          {isRawExpanded ? 'Ocultar rawText' : 'Ver rawText'}
                                        </span>
                                      </button>
                                      {isRawExpanded && (
                                        <pre className="mt-2 p-2.5 rounded-lg bg-surface-subtle border border-danger-border text-primary max-h-64 overflow-y-auto whitespace-pre-wrap break-words">
                                          {effectiveRawText}
                                        </pre>
                                      )}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Section 2: Session Universal Logs */}
                  <div className="p-4 rounded-2xl bg-surface border border-border space-y-2.5">
                    <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
                      <span className="text-xs font-bold text-primary">
                        Logs da Sessão (Fluxos de IA &amp; Eventos de Runtime)
                      </span>
                      <span className="text-[11px] font-mono text-muted">
                        {filteredSessionLogs.length}/{allSessionLogs.length} registros
                      </span>
                    </div>

                    {filteredSessionLogs.length === 0 ? (
                      <p className="text-xs text-muted py-3 text-center">
                        Nenhum log da sessão para o filtro selecionado.
                      </p>
                    ) : (
                      <div className="space-y-2 max-h-96 overflow-y-auto">
                        {filteredSessionLogs.map((ulog) => {
                          const expandKey = `ulog_${ulog.id}`;
                          const isExpanded = Boolean(expandedNetIds[expandKey]);
                          const rawExpandKey = `raw_ulog_${ulog.id}`;
                          const isRawExpanded = Boolean(expandedRawTextIds[rawExpandKey]);

                          const isFailureOrWarn =
                            ulog.level === 'error' ||
                            ulog.level === 'warn' ||
                            Boolean(ulog.error) ||
                            (typeof ulog.status === 'number' && ulog.status >= 400);

                          const effectiveTag: DiagnosticRootCauseTag | undefined =
                            ulog.rootCauseTag ??
                            (isFailureOrWarn
                              ? classifyDiagnosticRootCause({
                                  errorMessage: ulog.error || ulog.message,
                                  httpStatus: ulog.status,
                                  rawText: ulog.rawText,
                                })
                              : undefined);

                          const rootCauseBadge = getRootCauseBadgeMeta(effectiveTag);
                          const durationBadge = formatDurationBadge(ulog.durationMs);
                          const chainSteps = buildFallbackChainSteps({
                            resolvedModel: ulog.model,
                            serverAttempts: ulog.attempts,
                          });
                          const effectiveRawText =
                            ulog.rawText ||
                            (effectiveTag === 'SINTAXE' ? ulog.error : undefined);

                          return (
                            <div
                              key={ulog.id}
                              className="rounded-xl bg-surface-subtle border border-border overflow-hidden font-mono text-xs"
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedNetIds((prev) => ({
                                    ...prev,
                                    [expandKey]: !prev[expandKey],
                                  }))
                                }
                                className="w-full p-2.5 text-left flex flex-wrap items-center justify-between gap-2 hover:bg-surface-hover transition-colors cursor-pointer"
                              >
                                <div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
                                  <span
                                    className={`px-1.5 py-0.5 rounded-lg border text-[10px] font-bold uppercase shrink-0 ${
                                      ulog.level === 'error'
                                        ? 'bg-danger-bg text-danger border-danger-border'
                                        : ulog.level === 'warn'
                                        ? 'bg-warning-bg text-warning border-warning-border'
                                        : 'bg-surface text-accent border-border'
                                    }`}
                                  >
                                    {ulog.category}
                                  </span>
                                  <span className="text-primary truncate">{ulog.message}</span>
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5 shrink-0 text-[11px]">
                                  {rootCauseBadge && (
                                    <span
                                      className={`px-2 py-0.5 rounded-lg border text-[10px] font-bold ${rootCauseBadge.className}`}
                                    >
                                      {rootCauseBadge.label}
                                    </span>
                                  )}
                                  {durationBadge && (
                                    <span className="px-2 py-0.5 rounded-lg bg-surface border border-border text-[10px] font-semibold text-secondary">
                                      {durationBadge}
                                    </span>
                                  )}
                                  <span className="text-[10px] text-muted">
                                    {ulog.isoTime.slice(11, 23)}
                                  </span>
                                </div>
                              </button>

                              {isExpanded && (
                                <div className="p-3 border-t border-border bg-surface space-y-2 text-[11px]">
                                  {chainSteps.length > 0 && (
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="text-muted font-bold">
                                        Cadeia de Modelos:
                                      </span>
                                      {chainSteps.map((step, idx) => (
                                        <React.Fragment key={`${step}_${idx}`}>
                                          <span className="px-2 py-0.5 rounded-md bg-surface-subtle border border-border text-primary font-semibold">
                                            {step}
                                          </span>
                                          {idx < chainSteps.length - 1 && (
                                            <span className="text-muted">-&gt;</span>
                                          )}
                                        </React.Fragment>
                                      ))}
                                    </div>
                                  )}

                                  {ulog.error && (
                                    <pre className="p-2 rounded-lg bg-danger-bg border border-danger-border text-danger max-h-48 overflow-y-auto whitespace-pre-wrap break-words">
                                      {ulog.error}
                                    </pre>
                                  )}

                                  {effectiveTag === 'SINTAXE' && effectiveRawText && (
                                    <div className="pt-1">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setExpandedRawTextIds((prev) => ({
                                            ...prev,
                                            [rawExpandKey]: !prev[rawExpandKey],
                                          }))
                                        }
                                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-danger-bg border border-danger-border text-danger text-[11px] font-bold hover:opacity-90 transition-opacity cursor-pointer"
                                      >
                                        <Code className="w-3.5 h-3.5" />
                                        <span>
                                          {isRawExpanded ? 'Ocultar rawText' : 'Ver rawText'}
                                        </span>
                                      </button>
                                      {isRawExpanded && (
                                        <pre className="mt-2 p-2.5 rounded-lg bg-surface-subtle border border-danger-border text-primary max-h-64 overflow-y-auto whitespace-pre-wrap break-words">
                                          {effectiveRawText}
                                        </pre>
                                      )}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Section 3: Fetch & WebSocket Network Captures */}
                  <div className="p-4 rounded-2xl bg-surface border border-border space-y-2.5">
                    <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
                      <span className="text-xs font-bold text-primary">
                        Requisições Fetch &amp; Sessões WebSocket (Tokens Mascarados)
                      </span>
                      <span className="text-[11px] font-mono text-muted">
                        {filteredNetEntries.length}/{allNetEntries.length} capturas
                      </span>
                    </div>

                    {filteredNetEntries.length === 0 ? (
                      <p className="text-xs text-muted py-4 text-center">
                        Nenhuma chamada de rede ou WebSocket registrada para o filtro selecionado.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {filteredNetEntries.map((entry) => {
                          const isExpanded = Boolean(expandedNetIds[entry.id]);
                          const rawExpandKey = `raw_net_${entry.id}`;
                          const isRawExpanded = Boolean(expandedRawTextIds[rawExpandKey]);
                          const statusStr = String(entry.status ?? 'PENDING');
                          const isErrorStatus =
                            statusStr === 'ERR' ||
                            statusStr === 'WS_ERROR' ||
                            Boolean(entry.error) ||
                            (typeof entry.status === 'number' && entry.status >= 400);

                          const effectiveTag: DiagnosticRootCauseTag | undefined = isErrorStatus
                            ? classifyDiagnosticRootCause({
                                errorMessage: entry.error || statusStr,
                                httpStatus:
                                  typeof entry.status === 'number' ? entry.status : undefined,
                                responsePreview: entry.responsePayload,
                                rawText: entry.responsePayload,
                              })
                            : undefined;

                          const rootCauseBadge = getRootCauseBadgeMeta(effectiveTag);
                          const durationBadge = formatDurationBadge(entry.latencyMs);

                          return (
                            <div
                              key={entry.id}
                              className="rounded-xl bg-surface-subtle border border-border overflow-hidden font-mono text-xs"
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedNetIds((prev) => ({
                                    ...prev,
                                    [entry.id]: !prev[entry.id],
                                  }))
                                }
                                className="w-full p-3 text-left flex flex-wrap items-center justify-between gap-2 hover:bg-surface-hover transition-colors cursor-pointer"
                              >
                                <div className="flex items-center gap-2 min-w-0 flex-1">
                                  <span className="px-1.5 py-0.5 rounded-lg bg-surface border border-border text-[10px] font-bold text-accent shrink-0">
                                    {entry.method}
                                  </span>
                                  <span className="truncate text-primary font-medium">
                                    {entry.url}
                                  </span>
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5 shrink-0 text-[11px]">
                                  {rootCauseBadge && (
                                    <span
                                      className={`px-2 py-0.5 rounded-lg border text-[10px] font-bold ${rootCauseBadge.className}`}
                                    >
                                      {rootCauseBadge.label}
                                    </span>
                                  )}
                                  {durationBadge && (
                                    <span className="px-2 py-0.5 rounded-lg bg-surface border border-border text-[10px] font-semibold text-secondary">
                                      {durationBadge}
                                    </span>
                                  )}
                                  <span
                                    className={
                                      isErrorStatus
                                        ? 'text-danger font-bold'
                                        : 'text-success font-bold'
                                    }
                                  >
                                    {statusStr}
                                  </span>
                                  <span className="text-[10px] text-muted">
                                    {entry.isoTime.slice(11, 23)}
                                  </span>
                                </div>
                              </button>

                              {isExpanded && (
                                <div className="p-3 border-t border-border bg-surface space-y-2 text-[11px]">
                                  {entry.error && (
                                    <div className="p-2 rounded-lg bg-danger-bg border border-danger-border text-danger">
                                      Erro: {entry.error}
                                    </div>
                                  )}
                                  {entry.requestHeaders &&
                                    Object.keys(entry.requestHeaders).length > 0 && (
                                      <div>
                                        <div className="text-muted font-bold mb-1">
                                          Request Headers (Mascarados):
                                        </div>
                                        <pre className="p-2 rounded-lg bg-surface-subtle border border-border overflow-x-auto whitespace-pre-wrap break-words">
                                          {JSON.stringify(entry.requestHeaders, null, 2)}
                                        </pre>
                                      </div>
                                    )}
                                  {entry.requestPayload && (
                                    <div>
                                      <div className="text-muted font-bold mb-1">
                                        Request Payload:
                                      </div>
                                      <pre className="p-2 rounded-lg bg-surface-subtle border border-border max-h-56 overflow-y-auto whitespace-pre-wrap break-words">
                                        {entry.requestPayload}
                                      </pre>
                                    </div>
                                  )}
                                  {entry.responsePayload && (
                                    <div>
                                      <div className="text-muted font-bold mb-1">Raw Response:</div>
                                      <pre className="p-2 rounded-lg bg-surface-subtle border border-border max-h-64 overflow-y-auto whitespace-pre-wrap break-words">
                                        {entry.responsePayload}
                                      </pre>
                                    </div>
                                  )}
                                  {effectiveTag === 'SINTAXE' && entry.responsePayload && (
                                    <div className="pt-1">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setExpandedRawTextIds((prev) => ({
                                            ...prev,
                                            [rawExpandKey]: !prev[rawExpandKey],
                                          }))
                                        }
                                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-danger-bg border border-danger-border text-danger text-[11px] font-bold hover:opacity-90 transition-opacity cursor-pointer"
                                      >
                                        <Code className="w-3.5 h-3.5" />
                                        <span>
                                          {isRawExpanded ? 'Ocultar rawText' : 'Ver rawText'}
                                        </span>
                                      </button>
                                      {isRawExpanded && (
                                        <pre className="mt-2 p-2.5 rounded-lg bg-surface-subtle border border-danger-border text-primary max-h-64 overflow-y-auto whitespace-pre-wrap break-words">
                                          {entry.responsePayload.slice(0, 4000)}
                                        </pre>
                                      )}
                                    </div>
                                  )}
                                  {entry.wsFrames && entry.wsFrames.length > 0 && (
                                    <div>
                                      <div className="text-muted font-bold mb-1">
                                        WebSocket Frames ({entry.wsFrames.length}):
                                      </div>
                                      <div className="space-y-1 max-h-64 overflow-y-auto">
                                        {entry.wsFrames.map((fr, idx) => (
                                          <div
                                            key={idx}
                                            className="p-1.5 rounded-lg bg-surface-subtle border border-border"
                                          >
                                            <span className="text-accent font-bold">
                                              [{fr.isoTime}] {fr.direction.toUpperCase()}:
                                            </span>{' '}
                                            <span className="break-words">{fr.preview}</span>
                                          </div>
                                        ))}
                                      </div>
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </>
              );
            })()}

          {activeTab === 'live' && (
            <>
              {!isTelemetryAdmin && (
                <div className="p-3 rounded-xl bg-surface-subtle border border-border text-secondary text-xs">
                  Telemetria ao vivo do Firestore requer autenticação com a conta administradora. No modo Dev/Preview local, use as abas de Saúde, Rede e Invocadores normalmente.
                </div>
              )}

              {telemetryError && (
                <div className="p-3 rounded-xl bg-danger-bg border border-danger-border text-danger text-xs font-mono">
                  Erro ao assinar telemetria no Firestore: {telemetryError}
                </div>
              )}

              {/* Daily Counters + Multi-Device / Unique People */}
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
                <div className="p-3 rounded-xl bg-surface border border-border">
                  <div className="text-[11px] text-muted">Aparelhos Online</div>
                  <div className="text-lg font-mono font-bold text-success mt-0.5">
                    {liveTelemetrySummary.onlineDevicesCount}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-surface border border-border">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] text-muted">Pessoas Únicas Est.</span>
                    {liveTelemetrySummary.multiDeviceHashes.size > 0 && (
                      <span className="px-1.5 py-0.5 rounded-md bg-accent-subtle text-accent text-[9px] font-bold">
                        {liveTelemetrySummary.multiDeviceHashes.size} com 2+ aparelhos
                      </span>
                    )}
                  </div>
                  <div className="text-lg font-mono font-bold text-accent mt-0.5">
                    {liveTelemetrySummary.estimatedUniquePeopleCount}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-surface border border-border">
                  <div className="text-[11px] text-muted">Aberturas Hoje</div>
                  <div className="text-lg font-mono font-bold text-primary mt-0.5">
                    {dailyStats?.appOpens || 0}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-surface border border-border">
                  <div className="text-[11px] text-muted">Logins Google</div>
                  <div className="text-lg font-mono font-bold text-primary mt-0.5">
                    {dailyStats?.googleLogins || 0}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-surface border border-border">
                  <div className="text-[11px] text-muted">Questões Resp.</div>
                  <div className="text-lg font-mono font-bold text-accent mt-0.5">
                    {dailyStats?.questionsAnswered || 0}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-surface border border-border">
                  <div className="text-[11px] text-muted">Simulados</div>
                  <div className="text-lg font-mono font-bold text-primary mt-0.5">
                    {dailyStats?.simuladosCompleted || 0}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-surface border border-border">
                  <div className="text-[11px] text-muted">Usos Otto</div>
                  <div className="text-lg font-mono font-bold text-primary mt-0.5">
                    {dailyStats?.quatUses || 0}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-surface border border-border">
                  <div className="text-[11px] text-muted">Usos Strive</div>
                  <div className="text-lg font-mono font-bold text-primary mt-0.5">
                    {dailyStats?.striveUses || 0}
                  </div>
                </div>
              </div>

              {/* Product Usage, AI Model Health & Crash Summaries */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                {/* Uso por Modo */}
                <div className="p-4 rounded-2xl bg-surface border border-border space-y-2.5">
                  <div className="flex items-center justify-between border-b border-border pb-2">
                    <span className="text-xs font-bold text-primary">
                      Uso por Modo (&gt;=3s)
                    </span>
                    <span className="text-[11px] font-mono text-secondary">
                      {liveTelemetrySummary.totalModeViews} views
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    {[
                      { id: 'practice', label: 'Prática' },
                      { id: 'srs', label: 'Revisão (SRS)' },
                      { id: 'error_notebook', label: 'Caderno de Erros' },
                      { id: 'simulado', label: 'Simulado' },
                      { id: 'metrics', label: 'Evolução' },
                    ].map((m) => (
                      <div
                        key={m.id}
                        className="p-2 rounded-xl bg-surface-subtle border border-border flex items-center justify-between gap-2"
                      >
                        <span className="text-[11px] text-secondary truncate">{m.label}</span>
                        <span className="font-mono font-bold text-primary">
                          {liveTelemetrySummary.modeCounts[m.id] || 0}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Saúde dos Modelos de IA */}
                <div className="p-4 rounded-2xl bg-surface border border-border space-y-2.5">
                  <div className="flex items-center justify-between border-b border-border pb-2">
                    <span className="text-xs font-bold text-primary">
                      Saúde dos Modelos de IA (ai_model_error)
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                        liveTelemetrySummary.totalAiErrors === 0
                          ? 'bg-success-bg text-success border border-success-border'
                          : 'bg-warning-bg text-warning border border-warning-border'
                      }`}
                    >
                      {liveTelemetrySummary.totalAiErrors} falhas
                    </span>
                  </div>
                  {liveTelemetrySummary.aiErrorEntries.length === 0 ? (
                    <p className="text-xs text-muted py-3 text-center">
                      Nenhuma falha de modelo registrada nos eventos recentes.
                    </p>
                  ) : (
                    <div className="space-y-1.5 max-h-36 overflow-y-auto">
                      {liveTelemetrySummary.aiErrorEntries.map(([modelErr, count]) => (
                        <div
                          key={modelErr}
                          className="p-2 rounded-xl bg-surface-subtle border border-border flex items-center justify-between gap-2 text-[11px] font-mono"
                        >
                          <span className="text-primary truncate">{modelErr}</span>
                          <span className="px-1.5 py-0.5 rounded-md bg-warning-bg text-warning border border-warning-border font-bold shrink-0">
                            {count}x
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Erros Críticos (app_crash) */}
                <div className="p-4 rounded-2xl bg-surface border border-border space-y-2.5">
                  <div className="flex items-center justify-between border-b border-border pb-2">
                    <span className="text-xs font-bold text-primary">
                      Erros Críticos (app_crash)
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                        liveTelemetrySummary.crashEvents.length === 0
                          ? 'bg-success-bg text-success border border-success-border'
                          : 'bg-danger-bg text-danger border border-danger-border'
                      }`}
                    >
                      {liveTelemetrySummary.crashEvents.length}
                    </span>
                  </div>
                  {liveTelemetrySummary.crashEvents.length === 0 ? (
                    <p className="text-xs text-muted py-3 text-center">
                      Zero erros críticos de runtime registrados.
                    </p>
                  ) : (
                    <div className="space-y-1.5 max-h-36 overflow-y-auto">
                      {liveTelemetrySummary.crashEvents.slice(0, 12).map((ev) => (
                        <div
                          key={ev.eventId}
                          className="p-2 rounded-xl bg-danger-bg/40 border border-danger-border text-[11px] font-mono space-y-0.5"
                        >
                          <div className="text-danger break-words">{ev.detail}</div>
                          <div className="text-[10px] text-muted">
                            {new Date(ev.createdAt).toLocaleTimeString('pt-BR')} ·{' '}
                            {ev.email || 'Anônimo Local'} · {ev.visitorId}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Active & Recent Sessions */}
                <div className="p-4 rounded-2xl bg-surface border border-border space-y-2.5">
                  <div className="text-xs font-bold text-primary border-b border-border pb-2">
                    Sessões Recentes ({sessions.length})
                  </div>
                  {sessions.length === 0 ? (
                    <p className="text-xs text-muted py-4 text-center">
                      Nenhuma sessão registrada ainda.
                    </p>
                  ) : (
                    <div className="space-y-2 max-h-96 overflow-y-auto">
                      {sessions.map((s) => {
                        const isLiveOnline =
                          s.online && nowTick - (s.lastSeenAt || 0) <= ONLINE_THRESHOLD_MS;
                        const uHash = s.userHash && s.userHash !== 'anon' ? s.userHash : null;
                        const deviceCountForUser = uHash
                          ? liveTelemetrySummary.multiDeviceHashes.get(uHash) || 1
                          : 1;
                        const hasRealName = Boolean(
                          s.displayName && s.displayName.trim() && s.displayName !== 'Anônimo'
                        );
                        const hasRealEmail = Boolean(s.email && s.email.trim());
                        const isGoogleSession =
                          s.provider === 'google' || hasRealEmail || hasRealName;
                        const primaryUserLabel = isGoogleSession
                          ? hasRealName
                            ? s.displayName.trim()
                            : hasRealEmail
                            ? s.email.trim()
                            : 'Usuário Google'
                          : 'Anônimo Local';
                        const secondaryEmailLabel =
                          isGoogleSession && hasRealEmail && s.email.trim() !== primaryUserLabel
                            ? s.email.trim()
                            : '';

                        return (
                          <div
                            key={s.sessionId}
                            className="p-2.5 rounded-xl bg-surface-subtle border border-border text-xs space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="font-semibold text-primary truncate">
                                  {primaryUserLabel}
                                </span>
                                {secondaryEmailLabel && (
                                  <span className="text-[11px] text-secondary truncate">
                                    ({secondaryEmailLabel})
                                  </span>
                                )}
                                {deviceCountForUser >= 2 && (
                                  <span className="px-1.5 py-0.5 rounded-md bg-accent-subtle text-accent border border-accent-subtle-border text-[10px] font-bold shrink-0">
                                    2+ aparelhos ({deviceCountForUser})
                                  </span>
                                )}
                              </div>
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                  isLiveOnline
                                    ? 'bg-success-bg text-success border border-success-border'
                                    : 'bg-surface text-muted border border-border'
                                }`}
                              >
                                {isLiveOnline ? 'ONLINE' : 'OFFLINE'}
                              </span>
                            </div>
                            <div className="text-[11px] font-mono text-secondary truncate">
                              {s.visitorId} · {s.deviceType || 'desktop'} ·{' '}
                              {s.isPwa ? 'PWA' : 'Web'} · v{s.appVersion || '—'} · {s.path}
                            </div>
                            <div className="text-[10px] font-mono text-muted">
                              Visto em {new Date(s.lastSeenAt).toLocaleTimeString('pt-BR')}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Live Chronological Events */}
                <div className="p-4 rounded-2xl bg-surface border border-border space-y-2.5">
                  <div className="text-xs font-bold text-primary border-b border-border pb-2">
                    Stream Cronológico de Eventos ({events.length})
                  </div>
                  {events.length === 0 ? (
                    <p className="text-xs text-muted py-4 text-center">
                      Nenhum evento recebido ainda.
                    </p>
                  ) : (
                    <div className="space-y-2 max-h-96 overflow-y-auto">
                      {events.map((ev) => {
                        const matchedSession = sessions.find(
                          (s) =>
                            s.sessionId === ev.sessionId ||
                            (ev.uid && ev.uid !== 'anon' && s.uid === ev.uid)
                        );
                        const evName =
                          matchedSession?.displayName &&
                          matchedSession.displayName.trim() &&
                          matchedSession.displayName !== 'Anônimo'
                            ? matchedSession.displayName.trim()
                            : '';
                        const evEmail = (ev.email || matchedSession?.email || '').trim();
                        const eventUserLabel =
                          evName && evEmail && evName !== evEmail
                            ? `${evName} (${evEmail})`
                            : evName || evEmail || 'Anônimo Local';

                        return (
                          <div
                            key={ev.eventId}
                            className="p-2.5 rounded-xl bg-surface-subtle border border-border text-xs space-y-0.5 font-mono"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="px-2 py-0.5 rounded-lg bg-accent-subtle text-accent text-[10px] font-bold">
                                {ev.type}
                              </span>
                              <span className="text-[10px] text-muted">
                                {new Date(ev.createdAt).toLocaleTimeString('pt-BR')}
                              </span>
                            </div>
                            <div className="text-[11px] text-primary break-words">
                              {ev.detail || '(sem detalhe)'}
                            </div>
                            <div className="text-[10px] text-secondary truncate">
                              {eventUserLabel} · {ev.visitorId}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}

          {activeTab === 'invokers' && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-surface border border-border space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
                  <div>
                    <h3 className="text-xs font-bold text-primary flex items-center gap-1.5">
                      <Zap className="w-4 h-4 text-accent" />
                      Invocadores de Telas &amp; Fluxos
                    </h3>
                    <p className="text-[11px] text-secondary mt-0.5">
                      Abra qualquer tela especial com 1 clique sem precisar limpar os dados do navegador.
                    </p>
                  </div>
                  {activeProfileId && (
                    <span className="px-2.5 py-1 rounded-lg bg-surface-subtle border border-border text-[11px] font-mono text-secondary">
                      Perfil: {activeProfileName || activeProfileId} ({activeProfileId})
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onInvokeWelcomeOnboarding?.();
                    }}
                    className="flex items-center gap-3 p-3.5 rounded-xl border border-border bg-surface-subtle hover:bg-surface-hover transition-colors text-left cursor-pointer group"
                  >
                    <div className="w-9 h-9 rounded-lg bg-surface border border-border flex items-center justify-center shrink-0 text-accent group-hover:border-accent/40 transition-colors">
                      <Wrench className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-primary truncate">
                        Guia de Boas-vindas (4 passos)
                      </div>
                      <div className="text-[11px] text-muted truncate">
                        Abre o fluxo inicial de boas-vindas, temas, meta e nuvem.
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onInvokeVoiceOnboarding?.();
                    }}
                    className="flex items-center gap-3 p-3.5 rounded-xl border border-border bg-surface-subtle hover:bg-surface-hover transition-colors text-left cursor-pointer group"
                  >
                    <div className="w-9 h-9 rounded-lg bg-surface border border-border flex items-center justify-center shrink-0 text-accent group-hover:border-accent/40 transition-colors">
                      <Mic className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-primary truncate">
                        Onboarding de Voz (Otto)
                      </div>
                      <div className="text-[11px] text-muted truncate">
                        Abre o modal de introdução e permissão de microfone do Otto.
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onInvokeKitchenSink?.();
                    }}
                    className="flex items-center gap-3 p-3.5 rounded-xl border border-border bg-surface-subtle hover:bg-surface-hover transition-colors text-left cursor-pointer group"
                  >
                    <div className="w-9 h-9 rounded-lg bg-surface border border-border flex items-center justify-center shrink-0 text-accent group-hover:border-accent/40 transition-colors">
                      <Palette className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-primary truncate">
                        Theme Kitchen Sink
                      </div>
                      <div className="text-[11px] text-muted truncate">
                        Abre o painel de inspeção visual de componentes e temas.
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onInvokeGoogleNudge?.();
                    }}
                    className="flex items-center gap-3 p-3.5 rounded-xl border border-border bg-surface-subtle hover:bg-surface-hover transition-colors text-left cursor-pointer group"
                  >
                    <div className="w-9 h-9 rounded-lg bg-surface border border-border flex items-center justify-center shrink-0 text-accent group-hover:border-accent/40 transition-colors">
                      <Bell className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-primary truncate">
                        Nudge de Login Google
                      </div>
                      <div className="text-[11px] text-muted truncate">
                        Exibe o cartão flutuante discreto de sincronização Google.
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onInvokeReportPortal?.();
                    }}
                    className="flex items-center gap-3 p-3.5 rounded-xl border border-border bg-surface-subtle hover:bg-surface-hover transition-colors text-left cursor-pointer group"
                  >
                    <div className="w-9 h-9 rounded-lg bg-surface border border-border flex items-center justify-center shrink-0 text-accent group-hover:border-accent/40 transition-colors">
                      <MessageSquareWarning className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-primary truncate">
                        Portal /report
                      </div>
                      <div className="text-[11px] text-muted truncate">
                        Navega imediatamente para o portal de suporte e reportes.
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onResetCurrentProfileOnboardingFlags?.();
                      setResetFlagsFeedback(
                        `Flags de boas-vindas e voz resetadas para "${activeProfileName || activeProfileId || 'perfil atual'}". Nenhum banco ou progresso foi apagado.`
                      );
                    }}
                    className="flex items-center gap-3 p-3.5 rounded-xl border border-border bg-surface-subtle hover:bg-surface-hover hover:border-warning-border transition-colors text-left cursor-pointer group"
                  >
                    <div className="w-9 h-9 rounded-lg bg-surface border border-border flex items-center justify-center shrink-0 text-warning">
                      <RotateCcw className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-primary truncate">
                        Resetar flags de primeira vez do perfil atual
                      </div>
                      <div className="text-[11px] text-muted truncate">
                        Limpa apenas boas-vindas e voz sem apagar bancos nem histórico.
                      </div>
                    </div>
                  </button>
                </div>

                {resetFlagsFeedback && (
                  <div className="p-3 rounded-xl bg-success-bg border border-success-border text-success text-xs flex items-center gap-2">
                    <Check className="w-4 h-4 shrink-0" />
                    <span>{resetFlagsFeedback}</span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
