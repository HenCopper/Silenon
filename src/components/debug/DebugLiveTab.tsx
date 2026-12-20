import React from 'react';
import {
  TelemetryDailyDoc,
  TelemetryEventDoc,
  TelemetrySessionDoc,
  UnifiedTelemetrySummary,
} from '../../lib/telemetry';

export const ONLINE_THRESHOLD_MS = 210000;

export type LiveTelemetrySummary = UnifiedTelemetrySummary;

export interface DebugLiveTabProps {
  isTelemetryAdmin: boolean;
  telemetryError: string | null;
  liveTelemetrySummary: LiveTelemetrySummary;
  dailyStats: TelemetryDailyDoc | null;
  sessions: TelemetrySessionDoc[];
  events: TelemetryEventDoc[];
  nowTick: number;
}

export const DebugLiveTab: React.FC<DebugLiveTabProps> = ({
  isTelemetryAdmin,
  telemetryError,
  liveTelemetrySummary,
  dailyStats,
  sessions,
  events,
  nowTick,
}) => {
  const conversionPct = liveTelemetrySummary.googleLoginConversionRate.toFixed(1);

  return (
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

      {/* Unified Identity & Login Conversion KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="p-3 rounded-xl bg-surface border border-border min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-1 min-w-0">
            <span className="text-[11px] text-muted min-w-0 break-words">Visitantes Únicos</span>
            {liveTelemetrySummary.multiDeviceUsersCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-md bg-accent-subtle text-accent text-[9px] font-bold shrink-0">
                {liveTelemetrySummary.multiDeviceUsersCount} com 2+ aparelhos
              </span>
            )}
          </div>
          <div className="text-lg font-mono font-bold text-primary mt-0.5">
            {liveTelemetrySummary.totalUniqueUsersCount}
          </div>
          <div className="text-[10px] font-mono text-muted mt-0.5">
            {liveTelemetrySummary.estimatedUniquePeopleCount} online · {liveTelemetrySummary.onlineDevicesCount} aparelho(s)
          </div>
        </div>

        <div className="p-3 rounded-xl bg-surface border border-border min-w-0">
          <div className="text-[11px] text-muted">Logados Google</div>
          <div className="text-lg font-mono font-bold text-accent mt-0.5">
            {liveTelemetrySummary.googleUsersCount}
          </div>
          <div className="text-[10px] font-mono text-muted mt-0.5">
            {liveTelemetrySummary.totalGoogleSessionsCount} sessão(ões) Google
          </div>
        </div>

        <div className="p-3 rounded-xl bg-surface border border-border min-w-0">
          <div className="text-[11px] text-muted">Somente Anônimos</div>
          <div className="text-lg font-mono font-bold text-primary mt-0.5">
            {liveTelemetrySummary.anonymousOnlyUsersCount}
          </div>
          <div className="text-[10px] font-mono text-muted mt-0.5">
            {liveTelemetrySummary.totalAnonymousSessionsCount} sessão(ões) anônimas
          </div>
        </div>

        <div className="p-3 rounded-xl bg-surface border border-border min-w-0">
          <div className="text-[11px] text-muted">Taxa de Login Google</div>
          <div className="text-lg font-mono font-bold text-success mt-0.5">
            {conversionPct}%
          </div>
          <div className="text-[10px] font-mono text-muted mt-0.5">
            {liveTelemetrySummary.googleUsersCount}/{liveTelemetrySummary.totalUniqueUsersCount} usuários
          </div>
        </div>
      </div>

      {/* Daily Counters + Live Presence */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
        <div className="p-3 rounded-xl bg-surface border border-border">
          <div className="text-[11px] text-muted">Aparelhos Online</div>
          <div className="text-lg font-mono font-bold text-success mt-0.5">
            {liveTelemetrySummary.onlineDevicesCount}
          </div>
        </div>
        <div className="p-3 rounded-xl bg-surface border border-border min-w-0">
          <div className="text-[11px] text-muted">Pessoas Online</div>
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

      {/* Unified Users Breakdown (canonicalUserId) */}
      <div className="p-4 rounded-2xl bg-surface border border-border space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
          <span className="text-xs font-bold text-primary">
            Usuários Unificados por Identidade Canônica ({liveTelemetrySummary.unifiedUsers.length})
          </span>
          <span className="text-[11px] font-mono text-secondary">
            Google: {liveTelemetrySummary.googleUsersCount} · Anônimos: {liveTelemetrySummary.anonymousOnlyUsersCount} · Conversão: {conversionPct}%
          </span>
        </div>
        {liveTelemetrySummary.unifiedUsers.length === 0 ? (
          <p className="text-xs text-muted py-4 text-center">
            Nenhum usuário unificado registrado ainda.
          </p>
        ) : (
          <div className="space-y-2 max-h-80 overflow-y-auto">
            {liveTelemetrySummary.unifiedUsers.map((user) => (
              <div
                key={user.canonicalUserId}
                className="p-2.5 rounded-xl bg-surface-subtle border border-border text-xs space-y-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
                    <span className="font-semibold text-primary truncate">
                      {user.displayLabel}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold shrink-0 border ${
                        user.isGoogleUser
                          ? 'bg-accent-subtle text-accent border-accent-subtle-border'
                          : 'bg-surface text-secondary border-border'
                      }`}
                    >
                      {user.isGoogleUser ? 'Google' : 'Anônimo'}
                    </span>
                    {user.deviceCount >= 2 && (
                      <span className="px-1.5 py-0.5 rounded-md bg-accent-subtle text-accent border border-accent-subtle-border text-[10px] font-bold shrink-0">
                        {user.deviceCount} aparelhos
                      </span>
                    )}
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                      user.isOnline
                        ? 'bg-success-bg text-success border border-success-border'
                        : 'bg-surface text-muted border border-border'
                    }`}
                  >
                    {user.isOnline
                      ? user.onlineDeviceCount > 1
                        ? `ONLINE (${user.onlineDeviceCount})`
                        : 'ONLINE'
                      : 'OFFLINE'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono text-secondary">
                  <span>Sessões Google: <strong className="text-primary">{user.googleSessionsCount}</strong></span>
                  <span>Sessões Anônimas: <strong className="text-primary">{user.anonymousSessionsCount}</strong></span>
                  <span>Eventos: <strong className="text-primary">{user.eventsCount}</strong></span>
                  {user.latestAppVersion && <span>v{user.latestAppVersion}</span>}
                </div>

                <div className="text-[10px] font-mono text-muted truncate">
                  ID: {user.canonicalUserId} · Dispositivos ({user.deviceCount}): {user.visitorIds.join(', ')}
                  {user.deviceTypes.length > 0 ? ` · ${user.deviceTypes.join('/')}` : ''}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Product Usage, AI Model Health & Crash Summaries */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Uso por Modo */}
        <div className="p-4 rounded-2xl bg-surface border border-border space-y-2.5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 min-w-0 border-b border-border pb-2">
            <span className="text-xs font-bold text-primary min-w-0 break-words">
              Uso por Modo (&gt;=3s)
            </span>
            <span className="text-[11px] font-mono text-secondary shrink-0">
              {liveTelemetrySummary.totalModeViews} views
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs">
            {[
              { id: 'practice', label: 'Prática' },
              { id: 'error_notebook', label: 'Caderno de Erros' },
              { id: 'map', label: 'Mapa' },
              { id: 'simulado', label: 'Simulado' },
              { id: 'metrics', label: 'Evolução' },
            ].map((m) => (
              <div
                key={m.id}
                className="p-2 rounded-xl bg-surface-subtle border border-border flex flex-wrap items-center justify-between gap-1.5 min-w-0"
              >
                <span className="text-[11px] text-secondary truncate min-w-0">{m.label}</span>
                <span className="font-mono font-bold text-primary shrink-0">
                  {liveTelemetrySummary.modeCounts[m.id] || 0}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Saúde dos Modelos de IA */}
        <div className="p-4 rounded-2xl bg-surface border border-border space-y-2.5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 min-w-0 border-b border-border pb-2">
            <span className="text-xs font-bold text-primary min-w-0 break-words">
              Saúde dos Modelos de IA (ai_model_error)
            </span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold shrink-0 ${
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
                  className="p-2 rounded-xl bg-surface-subtle border border-border flex items-center justify-between gap-2 text-[11px] font-mono min-w-0"
                >
                  <span className="text-primary truncate min-w-0">{modelErr}</span>
                  <span className="px-1.5 py-0.5 rounded-md bg-warning-bg text-warning border border-warning-border font-bold shrink-0">
                    {count}x
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Erros Críticos (app_crash) */}
        <div className="p-4 rounded-2xl bg-surface border border-border space-y-2.5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 min-w-0 border-b border-border pb-2">
            <span className="text-xs font-bold text-primary min-w-0 break-words">
              Erros Críticos (app_crash)
            </span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold shrink-0 ${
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
                    {ev.email || (ev.provider === 'anonymous' ? 'Anônimo (Auth)' : 'Anônimo Local')} · {ev.visitorId}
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
                const canonicalId = liveTelemetrySummary.sessionCanonicalMap.get(s.sessionId);
                const uHash = s.userHash && s.userHash !== 'anon' ? s.userHash : null;
                const deviceCountForUser =
                  (canonicalId ? liveTelemetrySummary.canonicalDeviceCounts.get(canonicalId) : undefined) ||
                  (uHash ? liveTelemetrySummary.multiDeviceHashes.get(uHash) : undefined) ||
                  1;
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
                  : s.provider === 'anonymous'
                  ? 'Anônimo (Auth)'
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
                    <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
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
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                          isLiveOnline
                            ? 'bg-success-bg text-success border border-success-border'
                            : 'bg-surface text-muted border border-border'
                        }`}
                      >
                        {isLiveOnline ? 'ONLINE' : 'OFFLINE'}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-secondary truncate">
                      {s.visitorId} · {s.provider} · {s.deviceType || 'desktop'} ·{' '}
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
                const fallbackProviderLabel =
                  ev.provider === 'google'
                    ? 'Usuário Google'
                    : ev.provider === 'anonymous'
                    ? 'Anônimo (Auth)'
                    : 'Anônimo Local';
                const eventUserLabel =
                  evName && evEmail && evName !== evEmail
                    ? `${evName} (${evEmail})`
                    : evName || evEmail || fallbackProviderLabel;

                return (
                  <div
                    key={ev.eventId}
                    className="p-2.5 rounded-xl bg-surface-subtle border border-border text-xs space-y-0.5 font-mono"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                      <span className="px-2 py-0.5 rounded-lg bg-accent-subtle text-accent text-[10px] font-bold max-w-full truncate">
                        {ev.type}
                      </span>
                      <span className="text-[10px] text-muted shrink-0">
                        {new Date(ev.createdAt).toLocaleTimeString('pt-BR')}
                      </span>
                    </div>
                    <div className="text-[11px] text-primary break-words">
                      {ev.detail || '(sem detalhe)'}
                    </div>
                    <div className="text-[10px] text-secondary truncate">
                      {eventUserLabel} · {ev.provider} · {ev.visitorId}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </>
  );
};
