/**
 * Camada pura de telemetria, cotas dos modelos High, storage local de chaves/tokens/onboarding
 * e tradução amigável de erros do orquestrador de IA.
 * Módulo 100% independente (sem importar aiOrchestrator.ts).
 */

export const AI_KEYS_STORAGE_KEY = 'memoriz_ai_keys_v1';
export const AI_ACCUMULATED_TOKENS_KEY = 'memoriz_ai_accumulated_tokens_v1';
export const VOICE_ONBOARDING_DONE_KEY = 'memoriz_voice_onboarding_done_v1';

export const HIGH_MODELS_DAILY_QUOTA_PER_MODEL = 20;
export const HIGH_MODELS_DAILY_TOTAL_QUOTA = 40;
export const HIGH_MODELS_QUOTA_STORAGE_KEY = 'memoriz_high_models_quota_v1';

export interface AIKeysConfig {
  geminiApiKey: string;
  groqApiKey: string;
}

export interface HighModelsQuotaState {
  dateKey: string;
  used38: number;
  used36: number;
  remaining38: number;
  remaining36: number;
  remainingTotal: number;
  maxPerModel: number;
  maxTotal: number;
  enabled: boolean;
  isExhausted: boolean;
}

export interface ServerAttemptTelemetry {
  model: string;
  thinkingLevel?: string;
  status?: number;
  finishReason?: string;
  error?: string;
  durationMs: number;
}

export type DiagnosticRootCauseTag =
  | 'TIMEOUT'
  | 'REDE'
  | 'COTA'
  | 'SINTAXE'
  | 'INTERPRETACAO'
  | 'OUTRO';

export const DIAGNOSTIC_RAW_TEXT_MAX_CHARS = 4000;

export function truncateDiagnosticRawText(rawText?: string): string | undefined {
  if (typeof rawText !== 'string') return undefined;
  const trimmed = rawText.trim();
  if (!trimmed) return undefined;
  return trimmed.length > DIAGNOSTIC_RAW_TEXT_MAX_CHARS
    ? trimmed.slice(0, DIAGNOSTIC_RAW_TEXT_MAX_CHARS)
    : trimmed;
}

export function classifyDiagnosticRootCause(params: {
  errorMessage?: string;
  httpStatus?: number;
  responsePreview?: string;
  rawText?: string;
  isJsonMode?: boolean;
}): DiagnosticRootCauseTag {
  const status = typeof params.httpStatus === 'number' ? params.httpStatus : 0;
  const errorMsg = String(params.errorMessage || '').toLowerCase();
  const previewMsg = String(params.responsePreview || '').toLowerCase();
  const rawCandidate = String(params.rawText || '').trim();
  const combined = `${errorMsg} ${previewMsg}`.trim();

  if (
    status === 504 ||
    status === 408 ||
    combined.includes('timeout') ||
    combined.includes('tempo limite') ||
    combined.includes('timed out') ||
    combined.includes('abort') ||
    combined.includes('504') ||
    combined.includes('408') ||
    combined.includes('deadline_exceeded') ||
    combined.includes('deadline exceeded')
  ) {
    return 'TIMEOUT';
  }

  if (
    status === 429 ||
    status === 402 ||
    combined.includes('429') ||
    combined.includes('402') ||
    combined.includes('resource_exhausted') ||
    combined.includes('quota') ||
    combined.includes('cota') ||
    combined.includes('rate limit') ||
    combined.includes('rate_limit') ||
    combined.includes('too many requests') ||
    combined.includes('insufficient_quota') ||
    combined.includes('rpd') ||
    combined.includes('rpm') ||
    combined.includes('tpm')
  ) {
    return 'COTA';
  }

  if (
    combined.includes('failed to fetch') ||
    combined.includes('networkerror') ||
    combined.includes('network error') ||
    combined.includes('falha de rede') ||
    combined.includes('offline') ||
    combined.includes('sem conexão') ||
    combined.includes('queda de conexão') ||
    combined.includes('conexão encerrada') ||
    combined.includes('connection closed') ||
    combined.includes('connection lost') ||
    combined.includes('websocket') ||
    combined.includes('ws_error') ||
    combined.includes('econnrefused') ||
    combined.includes('econnreset') ||
    combined.includes('enotfound') ||
    combined.includes('err_network') ||
    combined.includes('err_internet_disconnected') ||
    combined.includes('fetch failed') ||
    combined.includes('load failed')
  ) {
    return 'REDE';
  }

  if (
    combined.includes('json.parse') ||
    combined.includes('unexpected token') ||
    combined.includes('unexpected end of json') ||
    combined.includes('unterminated string') ||
    combined.includes('expected property name') ||
    combined.includes('expected double-quoted property name') ||
    combined.includes('json inválido') ||
    combined.includes('invalid json') ||
    combined.includes('json truncado') ||
    combined.includes('truncated json') ||
    combined.includes('malformed') ||
    combined.includes('malformad') ||
    combined.includes('syntaxerror') ||
    combined.includes('falha de sintaxe') ||
    combined.includes('erro de sintaxe')
  ) {
    return 'SINTAXE';
  }

  if (params.isJsonMode) {
    if (
      combined.includes('json') ||
      combined.includes('parse') ||
      combined.includes('truncad')
    ) {
      return 'SINTAXE';
    }
    if (rawCandidate.length > 0) {
      try {
        JSON.parse(rawCandidate);
      } catch {
        return 'SINTAXE';
      }
    }
  }

  if (
    combined.includes('conteúdo vazio') ||
    combined.includes('resposta vazia') ||
    combined.includes('empty response') ||
    combined.includes('audio=empty') ||
    combined.includes('nenhum áudio') ||
    combined.includes('sem áudio') ||
    combined.includes('sem conteúdo') ||
    combined.includes('sem stream') ||
    combined.includes('vazia') ||
    combined.includes('vazio') ||
    combined.includes('recusa') ||
    combined.includes('refusal') ||
    combined.includes('safety') ||
    combined.includes('blocked') ||
    combined.includes('recitation') ||
    combined.includes('formato inesperado') ||
    combined.includes('unexpected format') ||
    combined.includes('esquema inválido') ||
    combined.includes('invalid schema') ||
    combined.includes('schema') ||
    combined.includes('semântic') ||
    combined.includes('semantic') ||
    combined.includes('interpretação') ||
    combined.includes('interpretacao') ||
    combined.includes('missing required') ||
    combined.includes('campo obrigatório')
  ) {
    return 'INTERPRETACAO';
  }

  return 'OUTRO';
}

export interface AIDiagnosticRequestLog {
  id: string;
  timestamp: number;
  isoTime: string;
  flow:
    | 'strive-chat'
    | 'quat-socratic'
    | 'learning-diagnosis'
    | 'quat-audio-dialog'
    | 'svg-graph'
    | 'strive-suggestions'
    | string;
  requestedModel: string;
  resolvedModel: string;
  upstreamModelUsed?: string;
  thinkingLevel?: string;
  durationMs: number;
  httpStatus?: number;
  outcome: 'success' | 'error' | 'fallback';
  statusTransitions: string[];
  serverAttempts?: ServerAttemptTelemetry[];
  errorMessage?: string;
  rootCauseTag?: DiagnosticRootCauseTag;
  rawText?: string;
  requestSummary: {
    messageCount: number;
    systemPromptLength: number;
    userPreview: string;
    jsonMode: boolean;
  };
  responsePreview?: string;
}

export interface AIRuntimeErrorLog {
  timestamp: number;
  isoTime: string;
  type: 'window.onerror' | 'unhandledrejection' | 'console.error' | 'orchestrator';
  message: string;
  stack?: string;
}

export interface UniversalSessionLogEntry {
  id: string;
  timestamp: number;
  isoTime: string;
  category:
    | 'network'
    | 'ai-flow'
    | 'console.error'
    | 'window.onerror'
    | 'unhandledrejection'
    | 'runtime-error';
  level: 'info' | 'warn' | 'error';
  source: string;
  url?: string;
  method?: string;
  status?: number;
  model?: string;
  durationMs?: number;
  message: string;
  error?: string;
  attempts?: ServerAttemptTelemetry[];
  rootCauseTag?: DiagnosticRootCauseTag;
  rawText?: string;
}

export interface StudentFriendlyError {
  code: string;
  title: string;
  message: string;
  displayText: string;
  rawDetail: string;
}

export interface OrchestratorTelemetryStore {
  sessionStartedAt: number;
  currentLiveStatus: string | null;
  activeModelInFlight: string | null;
  lastError: {
    timestamp: number;
    isoTime: string;
    flow: string;
    model: string;
    message: string;
    serverAttempts?: ServerAttemptTelemetry[];
  } | null;
  requestLogs: AIDiagnosticRequestLog[];
  runtimeErrors: AIRuntimeErrorLog[];
  sessionUniversalLogs: UniversalSessionLogEntry[];
}

export interface OrchestratorDebugMetadata {
  tokenGoal: number;
  architectureRoles: {
    strivePrimaryBoost: string;
    striveStandardFallback: string;
    striveLiveVoiceTTS: string;
    quatVoiceCaptureAndTTS: string;
    quatSocraticBrain: string;
  };
}

const DEFAULT_DEBUG_METADATA: OrchestratorDebugMetadata = {
  tokenGoal: 2000,
  architectureRoles: {
    strivePrimaryBoost:
      'gemini-4-hydrogen -> gemini-3.8-flash (20 RPD) -> gemini-3.6-flash (20 RPD) [thinkingLevel: HIGH]',
    striveStandardFallback: 'gemini-3.5-flash-lite -> gemini-3.1-flash-lite',
    striveLiveVoiceTTS: 'models/gemini-3.8-live',
    quatVoiceCaptureAndTTS: 'models/gemini-3.8-live',
    quatSocraticBrain:
      'openai/gpt-oss-120b -> openai/gpt-oss-20b -> qwen/qwen3.8-27b -> llama-3.3-70b-versatile',
  },
};

let debugMetadataProvider: (() => OrchestratorDebugMetadata) | null = null;

export function registerOrchestratorDebugMetadataProvider(
  provider: () => OrchestratorDebugMetadata
): void {
  debugMetadataProvider = provider;
}

export const telemetryStore: OrchestratorTelemetryStore = {
  sessionStartedAt: Date.now(),
  currentLiveStatus: null,
  activeModelInFlight: null,
  lastError: null,
  requestLogs: [],
  runtimeErrors: [],
  sessionUniversalLogs: [],
};

export function recordUniversalLog(
  entry: Omit<UniversalSessionLogEntry, 'id' | 'timestamp' | 'isoTime'>
): void {
  const now = Date.now();
  const isFailureOrFallback =
    entry.level === 'error' ||
    entry.level === 'warn' ||
    Boolean(entry.error) ||
    (typeof entry.status === 'number' && entry.status >= 400);

  const attemptErrors = Array.isArray(entry.attempts)
    ? entry.attempts
        .map((a) => a.error || a.finishReason || '')
        .filter(Boolean)
        .join(' | ')
    : '';
  const attemptFailureStatus = Array.isArray(entry.attempts)
    ? entry.attempts.find((a) => typeof a.status === 'number' && a.status >= 400)?.status
    : undefined;

  const computedTag: DiagnosticRootCauseTag | undefined =
    entry.rootCauseTag ??
    (isFailureOrFallback
      ? classifyDiagnosticRootCause({
          errorMessage: [entry.error, attemptErrors, entry.message].filter(Boolean).join(' | '),
          httpStatus:
            typeof entry.status === 'number' && entry.status >= 400
              ? entry.status
              : attemptFailureStatus ?? entry.status,
          rawText: entry.rawText,
        })
      : undefined);

  const safeRawText = truncateDiagnosticRawText(
    entry.rawText ?? (computedTag === 'SINTAXE' ? entry.error : undefined)
  );

  const fullEntry: UniversalSessionLogEntry = {
    id: `ulog_${now}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: now,
    isoTime: new Date(now).toISOString(),
    ...entry,
    ...(computedTag ? { rootCauseTag: computedTag } : {}),
    ...(safeRawText ? { rawText: safeRawText } : {}),
  };
  telemetryStore.sessionUniversalLogs.unshift(fullEntry);
  if (telemetryStore.sessionUniversalLogs.length > 250) {
    telemetryStore.sessionUniversalLogs.pop();
  }
}

export function getSessionUniversalLogs(): UniversalSessionLogEntry[] {
  return telemetryStore.sessionUniversalLogs;
}

export function recordOrchestratorRuntimeError(message: string, stack?: string): void {
  const now = Date.now();
  const isoTime = new Date(now).toISOString();
  telemetryStore.runtimeErrors.unshift({
    timestamp: now,
    isoTime,
    type: 'orchestrator',
    message,
    stack,
  });
  if (telemetryStore.runtimeErrors.length > 60) {
    telemetryStore.runtimeErrors.pop();
  }
  recordUniversalLog({
    category: 'runtime-error',
    level: 'error',
    source: 'orchestrator',
    message,
    error: stack ? `${message}\n${stack}` : message,
  });
}

// Install global runtime error & console interceptors once in browser for universal automatic session debugging
if (typeof window !== 'undefined') {
  try {
    const winAny = window as any;

    if (!winAny.__silenonUniversalErrorListenersPatched) {
      winAny.__silenonUniversalErrorListenersPatched = true;

      try {
        window.addEventListener('error', (event) => {
          try {
            const msg = event.message || String(event.error || 'Unknown window error');
            const stack = event.error?.stack;
            telemetryStore.runtimeErrors.unshift({
              timestamp: Date.now(),
              isoTime: new Date().toISOString(),
              type: 'window.onerror',
              message: msg,
              stack,
            });
            if (telemetryStore.runtimeErrors.length > 60) {
              telemetryStore.runtimeErrors.pop();
            }
            recordUniversalLog({
              category: 'window.onerror',
              level: 'error',
              source: 'window.onerror',
              message: msg,
              error: stack ? `${msg}\n${stack}` : msg,
            });
          } catch {
            // Ignore listener errors
          }
        });
      } catch {
        // Ignore non-configurable window error listener environments
      }

      try {
        window.addEventListener('unhandledrejection', (event) => {
          try {
            const reason = event.reason;
            const msg = reason?.message || String(reason || 'Unhandled promise rejection');
            const stack = reason?.stack;
            telemetryStore.runtimeErrors.unshift({
              timestamp: Date.now(),
              isoTime: new Date().toISOString(),
              type: 'unhandledrejection',
              message: msg,
              stack,
            });
            if (telemetryStore.runtimeErrors.length > 60) {
              telemetryStore.runtimeErrors.pop();
            }
            recordUniversalLog({
              category: 'unhandledrejection',
              level: 'error',
              source: 'unhandledrejection',
              message: msg,
              error: stack ? `${msg}\n${stack}` : msg,
            });
          } catch {
            // Ignore listener errors
          }
        });
      } catch {
        // Ignore non-configurable rejection listener environments
      }

      try {
        if (!winAny.__silenonConsoleErrorSubscribers) {
          winAny.__silenonConsoleErrorSubscribers = new Map<string, (args: unknown[]) => void>();
        }
        winAny.__silenonConsoleErrorSubscribers.set('aiTelemetry', (args: unknown[]) => {
          try {
            const formatted = args
              .map((arg) => {
                if (arg instanceof Error) {
                  return arg.stack ? `${arg.message}\n${arg.stack}` : arg.message;
                }
                if (typeof arg === 'object' && arg !== null) {
                  try {
                    return JSON.stringify(arg);
                  } catch {
                    return String(arg);
                  }
                }
                return String(arg);
              })
              .join(' ');

            // Ignore noisy Vite HMR websocket warnings in preview iframe
            if (formatted.includes('[vite] failed to connect to websocket')) {
              return;
            }

            telemetryStore.runtimeErrors.unshift({
              timestamp: Date.now(),
              isoTime: new Date().toISOString(),
              type: 'console.error',
              message: formatted.slice(0, 1000),
            });
            if (telemetryStore.runtimeErrors.length > 60) {
              telemetryStore.runtimeErrors.pop();
            }
            recordUniversalLog({
              category: 'console.error',
              level: 'error',
              source: 'console.error',
              message: formatted.slice(0, 300),
              error: formatted,
            });
          } catch {
            // Ignore logging recursion errors
          }
        });

        if (!winAny.__silenonConsoleErrorWrapped) {
          winAny.__silenonConsoleErrorWrapped = true;
          const origConsoleError = console.error.bind(console);
          console.error = (...args: unknown[]) => {
            origConsoleError(...args);
            winAny.__silenonConsoleErrorSubscribers?.forEach((cb: (a: unknown[]) => void) => {
              try {
                cb(args);
              } catch {
                // Ignore subscriber errors
              }
            });
          };
        }
      } catch {
        // Ignore read-only console environments
      }
    }
  } catch {
    // Never let global debug instrumentation block app initialization
  }
}

export function recordRequestLog(entry: AIDiagnosticRequestLog): void {
  const isFailureOrFallback =
    entry.outcome === 'error' ||
    entry.outcome === 'fallback' ||
    Boolean(entry.errorMessage) ||
    (typeof entry.httpStatus === 'number' && entry.httpStatus >= 400);

  const attemptErrors = Array.isArray(entry.serverAttempts)
    ? entry.serverAttempts
        .map((a) => a.error || a.finishReason || '')
        .filter(Boolean)
        .join(' | ')
    : '';
  const attemptFailureStatus = Array.isArray(entry.serverAttempts)
    ? entry.serverAttempts.find((a) => typeof a.status === 'number' && a.status >= 400)?.status
    : undefined;
  const recentLastErrorMsg =
    entry.outcome === 'fallback' &&
    !entry.errorMessage &&
    telemetryStore.lastError &&
    Date.now() - telemetryStore.lastError.timestamp < 60000
      ? telemetryStore.lastError.message
      : '';
  const transitionsSummary = Array.isArray(entry.statusTransitions)
    ? entry.statusTransitions.join(' | ')
    : '';

  const computedTag: DiagnosticRootCauseTag | undefined =
    entry.rootCauseTag ??
    (isFailureOrFallback
      ? classifyDiagnosticRootCause({
          errorMessage: [
            entry.errorMessage,
            attemptErrors,
            recentLastErrorMsg,
            transitionsSummary,
          ]
            .filter(Boolean)
            .join(' | '),
          httpStatus:
            typeof entry.httpStatus === 'number' && entry.httpStatus >= 400
              ? entry.httpStatus
              : attemptFailureStatus ?? entry.httpStatus,
          responsePreview: entry.responsePreview,
          rawText: entry.rawText,
          isJsonMode: entry.requestSummary?.jsonMode,
        })
      : undefined);

  const safeRawText = truncateDiagnosticRawText(
    entry.rawText ??
      (computedTag === 'SINTAXE'
        ? entry.responsePreview || entry.errorMessage
        : undefined)
  );

  const normalizedEntry: AIDiagnosticRequestLog = {
    ...entry,
    ...(computedTag ? { rootCauseTag: computedTag } : {}),
    ...(safeRawText ? { rawText: safeRawText } : {}),
  };

  telemetryStore.requestLogs.unshift(normalizedEntry);
  if (telemetryStore.requestLogs.length > 50) {
    telemetryStore.requestLogs.pop();
  }
  if (normalizedEntry.outcome === 'error' && normalizedEntry.errorMessage) {
    telemetryStore.lastError = {
      timestamp: normalizedEntry.timestamp,
      isoTime: normalizedEntry.isoTime,
      flow: normalizedEntry.flow,
      model: normalizedEntry.resolvedModel || normalizedEntry.requestedModel,
      message: normalizedEntry.errorMessage,
      serverAttempts: normalizedEntry.serverAttempts,
    };
  }
  recordUniversalLog({
    category: 'ai-flow',
    level:
      normalizedEntry.outcome === 'error'
        ? 'error'
        : normalizedEntry.outcome === 'fallback'
        ? 'warn'
        : 'info',
    source: normalizedEntry.flow,
    status: normalizedEntry.httpStatus,
    model:
      normalizedEntry.upstreamModelUsed ||
      normalizedEntry.resolvedModel ||
      normalizedEntry.requestedModel,
    durationMs: normalizedEntry.durationMs,
    message: `[${normalizedEntry.flow}] ${normalizedEntry.requestedModel} -> ${
      normalizedEntry.upstreamModelUsed || normalizedEntry.resolvedModel
    } (${normalizedEntry.outcome.toUpperCase()}, ${normalizedEntry.durationMs}ms)`,
    error: normalizedEntry.errorMessage,
    attempts: normalizedEntry.serverAttempts,
    rootCauseTag: normalizedEntry.rootCauseTag,
    rawText: normalizedEntry.rawText,
  });
}

export function clearOrchestratorDebugLogs(): void {
  telemetryStore.requestLogs = [];
  telemetryStore.runtimeErrors = [];
  telemetryStore.sessionUniversalLogs = [];
  telemetryStore.lastError = null;
}

export function getOrchestratorDebugSnapshot() {
  const keys = getAIKeys();
  const maskKey = (k: string) =>
    k && k.length > 8 ? `${k.slice(0, 6)}...${k.slice(-4)} (len=${k.length})` : k ? 'curta/inválida' : 'AUSENTE';
  const metadata = debugMetadataProvider ? debugMetadataProvider() : DEFAULT_DEBUG_METADATA;

  return {
    sessionStartedAt: telemetryStore.sessionStartedAt,
    sessionUptimeSec: Math.round((Date.now() - telemetryStore.sessionStartedAt) / 1000),
    currentLiveStatus: telemetryStore.currentLiveStatus,
    activeModelInFlight: telemetryStore.activeModelInFlight,
    quotaState: getHighModelsQuotaState(),
    accumulatedQuatTokens: getAccumulatedTokens(),
    tokenGoal: metadata.tokenGoal,
    keysStatus: {
      hasBothKeys: hasAnyAIKey(),
      geminiKey: maskKey(keys.geminiApiKey),
      groqKey: maskKey(keys.groqApiKey),
    },
    architectureRoles: metadata.architectureRoles,
    lastError: telemetryStore.lastError,
    sessionUniversalLogs: telemetryStore.sessionUniversalLogs,
    requestLogs: telemetryStore.requestLogs,
    runtimeErrors: telemetryStore.runtimeErrors,
  };
}

function getTodayLocalKey(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getHighModelsQuotaState(): HighModelsQuotaState {
  const today = getTodayLocalKey();
  const maxPerModel = HIGH_MODELS_DAILY_QUOTA_PER_MODEL;
  const maxTotal = HIGH_MODELS_DAILY_TOTAL_QUOTA;

  if (typeof window === 'undefined') {
    return {
      dateKey: today,
      used38: 0,
      used36: 0,
      remaining38: maxPerModel,
      remaining36: maxPerModel,
      remainingTotal: maxTotal,
      maxPerModel,
      maxTotal,
      enabled: true,
      isExhausted: false,
    };
  }

  try {
    const raw = localStorage.getItem(HIGH_MODELS_QUOTA_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const isSameDay = parsed?.dateKey === today;
      const used38 = isSameDay
        ? Math.min(maxPerModel, Math.max(0, Number(parsed?.used38) || 0))
        : 0;
      const used36 = isSameDay
        ? Math.min(maxPerModel, Math.max(0, Number(parsed?.used36) || 0))
        : 0;

      const remaining38 = Math.max(0, maxPerModel - used38);
      const remaining36 = Math.max(0, maxPerModel - used36);
      const remainingTotal = remaining38 + remaining36;
      const isExhausted = remainingTotal <= 0;

      // Auto-lockout when 0/40 is reached
      const rawEnabled = typeof parsed?.enabled === 'boolean' ? parsed.enabled : true;
      const enabled = isExhausted ? false : isSameDay ? rawEnabled : true;

      if (!isSameDay || (isExhausted && rawEnabled)) {
        localStorage.setItem(
          HIGH_MODELS_QUOTA_STORAGE_KEY,
          JSON.stringify({ dateKey: today, used38, used36, enabled })
        );
      }

      return {
        dateKey: today,
        used38,
        used36,
        remaining38,
        remaining36,
        remainingTotal,
        maxPerModel,
        maxTotal,
        enabled,
        isExhausted,
      };
    }
  } catch {
    // Ignore storage read errors
  }

  return {
    dateKey: today,
    used38: 0,
    used36: 0,
    remaining38: maxPerModel,
    remaining36: maxPerModel,
    remainingTotal: maxTotal,
    maxPerModel,
    maxTotal,
    enabled: true,
    isExhausted: false,
  };
}

export function setHighModelsEnabled(enabled: boolean): HighModelsQuotaState {
  const current = getHighModelsQuotaState();
  // Lockout enforcement: cannot enable if daily 40/40 quota is exhausted
  const nextEnabled = current.remainingTotal <= 0 ? false : Boolean(enabled);

  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(
        HIGH_MODELS_QUOTA_STORAGE_KEY,
        JSON.stringify({
          dateKey: current.dateKey,
          used38: current.used38,
          used36: current.used36,
          enabled: nextEnabled,
        })
      );
    } catch {
      // Ignore storage write errors
    }
  }
  return getHighModelsQuotaState();
}

export function consumeHighModelQuota(
  model: 'gemini-3.8-flash' | 'gemini-3.6-flash',
  markExhausted: boolean = false
): HighModelsQuotaState {
  const current = getHighModelsQuotaState();
  let used38 = current.used38;
  let used36 = current.used36;

  if (model === 'gemini-3.8-flash') {
    used38 = markExhausted
      ? HIGH_MODELS_DAILY_QUOTA_PER_MODEL
      : Math.min(HIGH_MODELS_DAILY_QUOTA_PER_MODEL, used38 + 1);
  } else {
    used36 = markExhausted
      ? HIGH_MODELS_DAILY_QUOTA_PER_MODEL
      : Math.min(HIGH_MODELS_DAILY_QUOTA_PER_MODEL, used36 + 1);
  }

  const remainingTotal =
    Math.max(0, HIGH_MODELS_DAILY_QUOTA_PER_MODEL - used38) +
    Math.max(0, HIGH_MODELS_DAILY_QUOTA_PER_MODEL - used36);
  const nextEnabled = remainingTotal <= 0 ? false : current.enabled;

  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(
        HIGH_MODELS_QUOTA_STORAGE_KEY,
        JSON.stringify({
          dateKey: current.dateKey,
          used38,
          used36,
          enabled: nextEnabled,
        })
      );
    } catch {
      // Ignore storage write errors
    }
  }

  return getHighModelsQuotaState();
}

export function isRpdExhausted(errorMsg: string): boolean {
  const lower = (errorMsg || '').toLowerCase();
  return (
    lower.includes('perday') ||
    lower.includes('per_day') ||
    lower.includes('daily') ||
    lower.includes('rpd') ||
    lower.includes('quota exceeded per day') ||
    lower.includes('insufficient_quota') ||
    lower.includes('billing')
  );
}

export function isRpmRateLimit(errorMsg: string): boolean {
  if (isRpdExhausted(errorMsg)) return false;
  const lower = (errorMsg || '').toLowerCase();
  return (
    lower.includes('429') ||
    lower.includes('rate_limit') ||
    lower.includes('rate limit') ||
    lower.includes('tpm') ||
    lower.includes('rpm') ||
    lower.includes('requests per minute') ||
    lower.includes('resource_exhausted') ||
    lower.includes('too many requests')
  );
}

/**
 * Traduz erros técnicos brutos em mensagens temáticas amigáveis do universo Silenon
 * para a interface do estudante, enquanto registra o erro técnico completo no Debug Panel (F9).
 */
export function mapToStudentFriendlyError(rawError: unknown): StudentFriendlyError {
  const rawDetail =
    rawError instanceof Error
      ? rawError.message
      : typeof rawError === 'string'
      ? rawError
      : (() => {
          try {
            return JSON.stringify(rawError ?? 'Erro desconhecido');
          } catch {
            return String(rawError ?? 'Erro desconhecido');
          }
        })();

  const rawStack = rawError instanceof Error ? rawError.stack : undefined;
  recordOrchestratorRuntimeError(`[StudentFriendlyError] ${rawDetail}`, rawStack);

  const lower = rawDetail.toLowerCase();

  let code = 'SLN-05';
  let title = 'Circuito Instável';
  let message =
    'Tivemos uma instabilidade temporária por aqui. Tente novamente em alguns segundos.';

  if (lower.includes('imagem da lousa')) {
    code = 'SLN-15';
    title = 'Leitura da Lousa';
    message = rawDetail;
  } else if (
    lower.includes('starting server') ||
    lower.includes('<!doctype html') ||
    lower.includes('<html') ||
    lower.includes('text/html')
  ) {
    code = 'SLN-14';
    title = 'Silício Adormecido';
    message = 'Nossa central ainda está despertando. Tente novamente em alguns segundos.';
  } else if (
    lower.includes('401') ||
    lower.includes('403') ||
    lower.includes('byok') ||
    lower.includes('api key') ||
    lower.includes('apikey') ||
    lower.includes('chave') ||
    lower.includes('unauthorized') ||
    lower.includes('forbidden') ||
    lower.includes('unauthenticated') ||
    lower.includes('invalid_api_key')
  ) {
    code = 'SLN-04';
    title = 'Chave Desencaixada';
    message = 'Sua chave de acesso precisa ser conferida nas configurações.';
  } else if (
    lower.includes('429') ||
    lower.includes('rate limit') ||
    lower.includes('rate_limit') ||
    lower.includes('quota') ||
    lower.includes('resource_exhausted') ||
    lower.includes('too many requests') ||
    lower.includes('rpm') ||
    lower.includes('tpm') ||
    lower.includes('rpd')
  ) {
    code = 'SLN-03';
    title = 'Carga Esgotada';
    message = 'Muitos pedidos seguidos por agora. Aguarde um instante e tente novamente.';
  } else if (
    lower.includes('timeout') ||
    lower.includes('tempo limite') ||
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('falha de rede') ||
    lower.includes('sem conexão') ||
    lower.includes('offline') ||
    lower.includes('internet') ||
    lower.includes('econnrefused')
  ) {
    code = 'SLN-02';
    title = 'Sinal Perdido';
    message = 'A conexão demorou para responder. Verifique sua internet e tente de novo.';
  } else if (
    lower.includes('dados suficientes') ||
    lower.includes('histórico suficiente') ||
    lower.includes('poucos dados') ||
    lower.includes('insuficiente') ||
    lower.includes('insufficient data')
  ) {
    code = 'SLN-07';
    title = 'Dados Insuficientes';
    message = 'Resolva mais algumas questões ou interações antes de gerar esta análise.';
  } else if (
    lower.includes('json') ||
    lower.includes('parse') ||
    lower.includes('sintaxe') ||
    lower.includes('malformad') ||
    lower.includes('truncad') ||
    lower.includes('unexpected token') ||
    lower.includes('incomplet') ||
    lower.includes('resposta vazia')
  ) {
    code = 'SLN-06';
    title = 'Resposta Incompleta';
    message = 'A resposta voltou incompleta desta vez. Tente enviar novamente.';
  } else if (
    lower.includes('live api') ||
    lower.includes('audiobase64') ||
    lower.includes('síntese de voz') ||
    lower.includes('sintetizar a voz') ||
    lower.includes('nenhum áudio') ||
    lower.includes('fechou sem áudio') ||
    lower.includes('áudio wav vazio') ||
    lower.includes('reproduzir o fluxo de áudio') ||
    lower.includes('reproduzir o áudio') ||
    lower.includes('strive tts')
  ) {
    code = 'SLN-01';
    title = 'Cristal Sem Voz';
    message = 'Não consegui gerar a voz desta vez. Tente novamente em instantes.';
  }

  return {
    code,
    title,
    message,
    displayText: `${title} (${code}): ${message}`,
    rawDetail,
  };
}

export function getAIKeys(): AIKeysConfig {
  if (typeof window === 'undefined') {
    return { geminiApiKey: '', groqApiKey: '' };
  }
  try {
    const raw = localStorage.getItem(AI_KEYS_STORAGE_KEY);
    if (!raw) return { geminiApiKey: '', groqApiKey: '' };
    const parsed = JSON.parse(raw);
    return {
      geminiApiKey: typeof parsed?.geminiApiKey === 'string' ? parsed.geminiApiKey.trim() : '',
      groqApiKey: typeof parsed?.groqApiKey === 'string' ? parsed.groqApiKey.trim() : '',
    };
  } catch {
    return { geminiApiKey: '', groqApiKey: '' };
  }
}

export function saveAIKeys(keys: AIKeysConfig): void {
  if (typeof window === 'undefined') return;
  try {
    const sanitized: AIKeysConfig = {
      geminiApiKey: (keys.geminiApiKey || '').trim(),
      groqApiKey: (keys.groqApiKey || '').trim(),
    };
    localStorage.setItem(AI_KEYS_STORAGE_KEY, JSON.stringify(sanitized));
  } catch (err) {
    console.warn('[AIOrchestrator] Failed to save keys:', err);
  }
}

export function hasAnyAIKey(): boolean {
  const { geminiApiKey, groqApiKey } = getAIKeys();
  return Boolean(geminiApiKey.trim().length > 0 && groqApiKey.trim().length > 0);
}

export function getAccumulatedTokens(): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = localStorage.getItem(AI_ACCUMULATED_TOKENS_KEY);
    const val = raw ? parseInt(raw, 10) : 0;
    return Number.isFinite(val) && val >= 0 ? val : 0;
  } catch {
    return 0;
  }
}

export function addAccumulatedTokens(text: string): number {
  if (typeof window === 'undefined' || !text) return getAccumulatedTokens();
  try {
    const estimated = Math.ceil(text.length / 4);
    const current = getAccumulatedTokens();
    const updated = current + estimated;
    localStorage.setItem(AI_ACCUMULATED_TOKENS_KEY, String(updated));
    return updated;
  } catch {
    return getAccumulatedTokens();
  }
}

export function syncQuatTokensFromThreads(
  unanalyzedThreads: Array<{ interactions?: Array<{ studentTranscript?: string }> }>
): number {
  if (typeof window === 'undefined') return 0;
  try {
    if (!Array.isArray(unanalyzedThreads) || unanalyzedThreads.length === 0) {
      localStorage.setItem(AI_ACCUMULATED_TOKENS_KEY, '0');
      return 0;
    }

    let totalTokens = 0;
    for (const thread of unanalyzedThreads) {
      const list = Array.isArray(thread?.interactions) ? thread.interactions : [];
      for (const item of list) {
        const studentMsg =
          typeof item?.studentTranscript === 'string' ? item.studentTranscript.trim() : '';
        if (studentMsg.length > 0) {
          totalTokens += Math.ceil(studentMsg.length / 4);
        }
      }
    }

    localStorage.setItem(AI_ACCUMULATED_TOKENS_KEY, String(totalTokens));
    return totalTokens;
  } catch {
    return getAccumulatedTokens();
  }
}

export function isVoiceOnboardingDone(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(VOICE_ONBOARDING_DONE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setVoiceOnboardingDone(done: boolean = true): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(VOICE_ONBOARDING_DONE_KEY, done ? 'true' : 'false');
  } catch (err) {
    console.warn('[AIOrchestrator] Failed to persist voice onboarding state:', err);
  }
}
