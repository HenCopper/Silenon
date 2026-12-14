import React, { useState } from 'react';
import { Code } from 'lucide-react';
import { DebugMonitorSnapshot } from '../../lib/debugMonitor';
import {
  AIDiagnosticRequestLog,
  classifyDiagnosticRootCause,
  DiagnosticRootCauseTag,
  getOrchestratorDebugSnapshot,
  ServerAttemptTelemetry,
  UniversalSessionLogEntry,
} from '../../lib/aiOrchestrator';

export type NetworkQuickFilter = 'all' | 'ai' | 'errors';

export type OrchestratorDebugSnapshot = ReturnType<typeof getOrchestratorDebugSnapshot>;

export interface DebugNetworkTabProps {
  monitorSnap: DebugMonitorSnapshot;
  orchestratorSnap: OrchestratorDebugSnapshot;
}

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

export const DebugNetworkTab: React.FC<DebugNetworkTabProps> = ({
  monitorSnap,
  orchestratorSnap,
}) => {
  const [networkFilter, setNetworkFilter] = useState<NetworkQuickFilter>('all');
  const [expandedNetIds, setExpandedNetIds] = useState<Record<string, boolean>>({});
  const [expandedRawTextIds, setExpandedRawTextIds] = useState<Record<string, boolean>>({});

  const allAiRequestLogs: AIDiagnosticRequestLog[] = orchestratorSnap.requestLogs || [];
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

      {/* Quick Filter Selector: Todos | Apenas IA | Apenas Erros */}
      <div className="p-3 rounded-xl bg-surface border border-border flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-secondary">
          Filtro rápido de Rede &amp; Logs:
        </span>
        <div className="inline-flex items-center gap-1.5">
          {(
            [
              { id: 'all', label: 'Todos' },
              { id: 'ai', label: 'Apenas IA' },
              { id: 'errors', label: 'Apenas Erros' },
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
};
