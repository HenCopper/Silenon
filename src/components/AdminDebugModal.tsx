import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  Copy,
  Globe,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  clearDebugMonitorLogs,
  DebugMonitorSnapshot,
  getDebugMonitorSnapshot,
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

interface AdminDebugModalProps {
  isOpen: boolean;
  onClose: () => void;
  userEmail?: string | null;
}

type AdminTab = 'health' | 'network' | 'live';

const ONLINE_THRESHOLD_MS = 120000;

export const AdminDebugModal: React.FC<AdminDebugModalProps> = ({
  isOpen,
  onClose,
  userEmail,
}) => {
  const isAuthorizedAdmin = isTelemetryAdminUser(userEmail);

  const [activeTab, setActiveTab] = useState<AdminTab>('health');
  const [monitorSnap, setMonitorSnap] = useState<DebugMonitorSnapshot>(() =>
    getDebugMonitorSnapshot()
  );
  const [orchestratorSnap, setOrchestratorSnap] = useState(() =>
    getOrchestratorDebugSnapshot()
  );
  const [expandedNetIds, setExpandedNetIds] = useState<Record<string, boolean>>({});
  const [copiedDump, setCopiedDump] = useState(false);

  const [sessions, setSessions] = useState<TelemetrySessionDoc[]>([]);
  const [dailyStats, setDailyStats] = useState<TelemetryDailyDoc | null>(null);
  const [events, setEvents] = useState<TelemetryEventDoc[]>([]);
  const [telemetryError, setTelemetryError] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!isOpen || !isAuthorizedAdmin) return;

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
      unsubscribeMonitor();
      window.clearInterval(intervalId);
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
    };
  }, [isOpen, isAuthorizedAdmin, onClose]);

  useEffect(() => {
    if (!isOpen || !isAuthorizedAdmin) return;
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
  }, [isOpen, isAuthorizedAdmin]);

  const activeOnlineSessions = useMemo(
    () =>
      sessions.filter(
        (s) => s.online && nowTick - (s.lastSeenAt || 0) <= ONLINE_THRESHOLD_MS
      ),
    [sessions, nowTick]
  );

  if (!isOpen || !isAuthorizedAdmin) {
    return null;
  }

  const handleCopyAllJson = () => {
    const fullDump = {
      capturedAtIso: new Date().toISOString(),
      health: monitorSnap,
      orchestrator: orchestratorSnap,
      telemetry: {
        onlineCount: activeOnlineSessions.length,
        dailyStats,
        recentSessions: sessions.slice(0, 20),
        recentEvents: events.slice(0, 30),
      },
    };
    navigator.clipboard?.writeText(JSON.stringify(fullDump, null, 2)).then(() => {
      setCopiedDump(true);
      window.setTimeout(() => setCopiedDump(false), 1800);
    });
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
      className="fixed inset-0 z-[9999] w-screen h-[100dvh] bg-canvas/95 backdrop-blur-xs flex flex-col overflow-hidden select-text"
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
                Autenticado: {userEmail} · Alt+Shift+M ou 3x versão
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
                    {monitorSnap.healthIssues.map((issue) => (
                      <div
                        key={issue.id}
                        className="p-3 rounded-xl bg-surface-subtle border border-border space-y-1 font-mono text-xs"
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
                        {issue.detail && (
                          <pre className="text-[10px] text-secondary whitespace-pre-wrap break-words bg-surface p-2 rounded-lg border border-border max-h-40 overflow-y-auto">
                            {issue.detail}
                          </pre>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}

          {activeTab === 'network' && (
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
                    Cérebro Quat: {orchestratorSnap.architectureRoles.quatSocraticBrain}
                  </div>
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-surface border border-border space-y-2.5">
                <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
                  <span className="text-xs font-bold text-primary">
                    Requisições Fetch &amp; Sessões WebSocket (Tokens Mascarados)
                  </span>
                  <span className="text-[11px] font-mono text-muted">
                    {monitorSnap.networkEntries.length} capturas
                  </span>
                </div>

                {monitorSnap.networkEntries.length === 0 ? (
                  <p className="text-xs text-muted py-4 text-center">
                    Nenhuma chamada de rede ou WebSocket registrada ainda.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {monitorSnap.networkEntries.map((entry) => {
                      const isExpanded = Boolean(expandedNetIds[entry.id]);
                      const statusStr = String(entry.status ?? 'PENDING');
                      const isErrorStatus =
                        statusStr === 'ERR' ||
                        statusStr === 'WS_ERROR' ||
                        (typeof entry.status === 'number' && entry.status >= 400);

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

                            <div className="flex items-center gap-2 shrink-0 text-[11px]">
                              <span
                                className={
                                  isErrorStatus ? 'text-danger font-bold' : 'text-success font-bold'
                                }
                              >
                                {statusStr}
                              </span>
                              {typeof entry.latencyMs === 'number' && (
                                <span className="text-muted">{entry.latencyMs}ms</span>
                              )}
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
                                  <div className="text-muted font-bold mb-1">Request Payload:</div>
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
          )}

          {activeTab === 'live' && (
            <>
              {telemetryError && (
                <div className="p-3 rounded-xl bg-danger-bg border border-danger-border text-danger text-xs font-mono">
                  Erro ao assinar telemetria no Firestore: {telemetryError}
                </div>
              )}

              {/* Daily Counters */}
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
                <div className="p-3 rounded-xl bg-surface border border-border">
                  <div className="text-[11px] text-muted">Online Agora</div>
                  <div className="text-lg font-mono font-bold text-success mt-0.5">
                    {activeOnlineSessions.length}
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
                  <div className="text-[11px] text-muted">Usos Quat</div>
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
                        return (
                          <div
                            key={s.sessionId}
                            className="p-2.5 rounded-xl bg-surface-subtle border border-border text-xs space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-primary truncate">
                                {s.displayName || 'Visitante'} ({s.provider})
                              </span>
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
                              {s.email || s.visitorId} · {s.path}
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
                      {events.map((ev) => (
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
                            {ev.email || ev.visitorId} · {ev.provider}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  );
};
