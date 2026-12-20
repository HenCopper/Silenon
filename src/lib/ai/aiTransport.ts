import { synthesizeSpeechViaGeminiLive } from '../geminiLiveAudio';
import {
  ServerAttemptTelemetry,
  telemetryStore,
  recordUniversalLog,
  recordOrchestratorRuntimeError,
  recordRequestLog,
  getHighModelsQuotaState,
  consumeHighModelQuota,
  isRpdExhausted,
  isRpmRateLimit,
  getAIKeys,
} from '../aiTelemetry';
import { trackTelemetryEvent } from '../telemetry';
import { beginDebugOperation, endDebugOperation } from '../debugMonitor';
import {
  AIErrorWithMeta,
  AIMessage,
  AIAttachmentPayload,
  AI_HIGH_THINKING_TIMEOUT_MS,
  AI_REQUEST_TIMEOUT_MS,
  DEFAULT_GEMINI_MODEL,
  EXTREME_FALLBACK_GEMINI_MODEL,
  GROQ_FALLBACK_MODELS,
  GROQ_PRIMARY_MODEL,
  GeminiCallResponse,
  HIGH_GEMINI_MODEL_36,
  HIGH_GEMINI_MODEL_38,
  HIGH_GEMINI_MODEL_4_HYDROGEN,
  QUAT_LIVE_AUDIO_MODEL,
  QUAT_LIVE_TRANSCRIBE_MODEL,
} from './aiTypesAndModels';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function toAIErrorMeta(err: unknown): {
  message: string;
  name?: string;
  status?: number;
  rawError?: string;
  serverAttempts?: ServerAttemptTelemetry[];
  isExternalAbort?: boolean;
} {
  if (err && typeof err === 'object') {
    const rec = err as Partial<AIErrorWithMeta>;
    return {
      message: typeof rec.message === 'string' && rec.message ? rec.message : String(err),
      name: typeof rec.name === 'string' ? rec.name : undefined,
      status: typeof rec.status === 'number' ? rec.status : undefined,
      rawError: typeof rec.rawError === 'string' ? rec.rawError : undefined,
      serverAttempts: Array.isArray(rec.serverAttempts) ? rec.serverAttempts : undefined,
      isExternalAbort: Boolean(rec.isExternalAbort),
    };
  }
  return { message: String(err) };
}

function createAIError(
  message: string,
  meta: Partial<Pick<AIErrorWithMeta, 'name' | 'status' | 'rawError' | 'serverAttempts' | 'isExternalAbort'>> = {}
): AIErrorWithMeta {
  const err = new Error(message) as AIErrorWithMeta;
  if (meta.name) err.name = meta.name;
  if (meta.status !== undefined) err.status = meta.status;
  if (meta.rawError !== undefined) err.rawError = meta.rawError;
  if (meta.serverAttempts !== undefined) err.serverAttempts = meta.serverAttempts;
  if (meta.isExternalAbort !== undefined) err.isExternalAbort = meta.isExternalAbort;
  return err;
}

function categorizeAiModelError(err: unknown): string {
  const meta = toAIErrorMeta(err);
  const status = typeof meta.status === 'number' ? meta.status : 0;
  const msg = String(meta.message || meta.rawError || err || '').toLowerCase();
  if (status === 429 || msg.includes('429') || msg.includes('rate limit') || msg.includes('quota')) {
    return 'rate_limit_429';
  }
  if (
    status === 401 ||
    status === 403 ||
    msg.includes('401') ||
    msg.includes('403') ||
    msg.includes('api key') ||
    msg.includes('chave')
  ) {
    return 'auth_401_403';
  }
  if (status === 504 || msg.includes('tempo limite') || msg.includes('timeout') || msg.includes('abort')) {
    return 'timeout';
  }
  if (status >= 500 && status <= 599) {
    return `http_${status}`;
  }
  if (status >= 400 && status <= 499) {
    return `http_${status}`;
  }
  if (msg.includes('vazia') || msg.includes('sem conteúdo') || msg.includes('sem stream')) {
    return 'empty_response';
  }
  return 'network_error';
}

function reportAiModelErrorTelemetry(model: string, err: unknown): void {
  const cleanModel = String(model || 'unknown').trim().slice(0, 80);
  const category = categorizeAiModelError(err);
  void trackTelemetryEvent('ai_model_error', `${cleanModel}:${category}`);
}

interface ParsedNetworkPayload {
  upstreamModelUsed?: string;
  modelUsed?: string;
  model?: string;
  attempts?: ServerAttemptTelemetry[];
  debugMeta?: { attempts?: ServerAttemptTelemetry[] };
  rawError?: string;
  error?: string | { message?: string };
}

async function performSingleFetchWithTimeout(
  url: string,
  options: RequestInit,
  timeoutMs: number = AI_REQUEST_TIMEOUT_MS
): Promise<Response> {
  const externalSignal = options?.signal;
  let timedOut = false;
  const controller = new AbortController();
  const handleExternalAbort = () => {
    controller.abort();
  };
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', handleExternalAbort, { once: true });
    }
  }
  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const t0 = Date.now();
  const method = (options?.method || 'GET').toUpperCase();
  let reqModel: string | undefined;
  let reqAction: string | undefined;

  if (typeof options?.body === 'string' && options.body.trim().startsWith('{')) {
    try {
      const parsedReq = JSON.parse(options.body) as { model?: unknown; action?: unknown } | null;
      if (typeof parsedReq?.model === 'string') reqModel = parsedReq.model;
      if (typeof parsedReq?.action === 'string') reqAction = parsedReq.action;
      if (!reqModel && reqAction === 'speak') reqModel = QUAT_LIVE_AUDIO_MODEL;
      if (!reqModel && reqAction === 'transcribe') reqModel = QUAT_LIVE_TRANSCRIBE_MODEL;
    } catch {
      // Ignore body parse errors
    }
  }

  const inferSource = () => {
    if (url.includes('/api/gemini/live-token')) return 'gemini-live-token';
    if (url.includes('/api/gemini/generate')) return 'gemini-generate';
    if (url.includes('/api/gemini/stream')) return 'gemini-stream';
    if (url.includes('/api/groq/chat') || url.includes('api.groq.com')) return 'groq-api';
    if (url.includes('/api/report')) return '/api/report';
    if (url.includes('/api/diagnostic-report')) return '/api/diagnostic-report';
    return `fetch:${method}`;
  };

  const opId = `ai_op_${t0}_${Math.random().toString(36).slice(2, 6)}`;
  beginDebugOperation(opId, `aiOrchestrator: ${inferSource()}${reqModel ? ` [${reqModel}]` : ''}`);

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
    });
    endDebugOperation(opId);

    const durationMs = Date.now() - t0;
    const contentTypeHeader = response.headers.get('content-type') || '';
    const isSseStream = contentTypeHeader.toLowerCase().includes('text/event-stream');

    const rawContentLength = response.headers.get('content-length');
    const contentLengthBytes = rawContentLength !== null ? Number(rawContentLength) : NaN;
    const isSmallPayload =
      Number.isFinite(contentLengthBytes) && contentLengthBytes >= 0 && contentLengthBytes <= 16384;
    const isUnexpectedApiHtml =
      url.startsWith('/api/') && contentTypeHeader.toLowerCase().includes('text/html');
    const shouldInspectBody = !isSseStream && (!response.ok || isSmallPayload || isUnexpectedApiHtml);

    if (!shouldInspectBody) {
      recordUniversalLog({
        category: 'network',
        level: response.ok ? 'info' : 'error',
        source: inferSource(),
        url,
        method,
        status: response.status,
        model: reqModel,
        durationMs,
        message: `${method} ${url} -> HTTP ${response.status}${
          reqModel ? ` [${reqModel}]` : ''
        }${isSseStream ? ' [SSE]' : ''} (${durationMs}ms)`,
      });
    } else {
      try {
        const cloned = response.clone();
        cloned
          .text()
          .then((rawText) => {
            let parsedRes: ParsedNetworkPayload | null = null;
            if (rawText && rawText.trim().startsWith('{')) {
              try {
                parsedRes = JSON.parse(rawText) as ParsedNetworkPayload;
              } catch {
                parsedRes = null;
              }
            }
            const resolvedModel =
              parsedRes?.upstreamModelUsed || parsedRes?.modelUsed || parsedRes?.model || reqModel;
            const attempts: ServerAttemptTelemetry[] | undefined = Array.isArray(parsedRes?.attempts)
              ? parsedRes.attempts
              : Array.isArray(parsedRes?.debugMeta?.attempts)
              ? parsedRes.debugMeta.attempts
              : undefined;
            const isUnexpectedHtml =
              url.startsWith('/api/') &&
              (contentTypeHeader.toLowerCase().includes('text/html') ||
                /starting server\.\.\.|<!doctype html>/i.test(rawText));
            const parsedErrField = parsedRes?.error;
            const errDetail =
              parsedRes?.rawError ||
              (typeof parsedErrField === 'object' && parsedErrField !== null
                ? parsedErrField.message
                : typeof parsedErrField === 'string'
                ? parsedErrField
                : undefined) ||
              (!response.ok || isUnexpectedHtml ? rawText.slice(0, 600) : undefined);

            recordUniversalLog({
              category: 'network',
              level: response.ok && !isUnexpectedHtml ? 'info' : 'error',
              source: inferSource(),
              url,
              method,
              status: response.status,
              model: resolvedModel,
              durationMs,
              message: `${method} ${url} -> HTTP ${response.status}${
                resolvedModel ? ` [${resolvedModel}]` : ''
              }${isUnexpectedHtml ? ' [WARMUP/HTML]' : ''} (${durationMs}ms)`,
              error: errDetail,
              attempts,
            });
          })
          .catch(() => {
            recordUniversalLog({
              category: 'network',
              level: response.ok ? 'info' : 'error',
              source: inferSource(),
              url,
              method,
              status: response.status,
              model: reqModel,
              durationMs,
              message: `${method} ${url} -> HTTP ${response.status} (${durationMs}ms)`,
            });
          });
      } catch {
        // Ignore response clone failures
      }
    }

    return response;
  } catch (err: unknown) {
    endDebugOperation(opId);
    const durationMs = Date.now() - t0;
    const isExternalAbort = Boolean(externalSignal?.aborted) && !timedOut;
    if (isExternalAbort) {
      throw createAIError('Requisição cancelada.', { name: 'AbortError', isExternalAbort: true });
    }

    const errMeta = toAIErrorMeta(err);
    const isAbort = timedOut || errMeta.name === 'AbortError' || controller.signal.aborted;
    const timeoutSeconds = Math.round(timeoutMs / 1000);
    const finalErr = isAbort
      ? new Error(`Tempo limite de ${timeoutSeconds}s (${timeoutMs}ms) excedido na comunicação com a IA.`)
      : err instanceof Error
      ? err
      : new Error(errMeta.message);

    recordUniversalLog({
      category: 'network',
      level: 'error',
      source: inferSource(),
      url,
      method,
      status: 0,
      model: reqModel,
      durationMs,
      message: `${method} ${url} -> ${isAbort ? 'TIMEOUT' : 'FALHA DE REDE'} (${durationMs}ms)`,
      error: finalErr.message || String(finalErr),
    });

    if (reqModel) {
      reportAiModelErrorTelemetry(reqModel, finalErr);
    }

    throw finalErr;
  } finally {
    clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', handleExternalAbort);
  }
}

export async function fetchApiWithWarmupRetry(
  url: string,
  options: RequestInit,
  timeoutMs: number = AI_REQUEST_TIMEOUT_MS,
  maxExtraRetries: number = 0
): Promise<Response> {
  const isApiRoute = url.startsWith('/api/');
  const totalRetries = isApiRoute ? Math.max(0, maxExtraRetries) : 0;

  for (let attempt = 0; attempt <= totalRetries; attempt++) {
    const response = await performSingleFetchWithTimeout(url, options, timeoutMs);
    if (!isApiRoute || attempt === totalRetries) {
      return response;
    }

    if (response.status === 502 || response.status === 503 || response.status === 504) {
      return response;
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('application/json') || contentType.includes('text/event-stream')) {
      return response;
    }

    let isWarmupHtml = false;
    if (contentType.includes('text/html')) {
      try {
        const previewText = await response.clone().text();
        if (/starting server\.\.\./i.test(previewText)) {
          isWarmupHtml = true;
        }
      } catch {
        // Ignore clone read error
      }
    }

    if (!isWarmupHtml) {
      return response;
    }

    recordUniversalLog({
      category: 'network',
      level: 'warn',
      source: 'server-warmup-retry',
      url,
      method: (options?.method || 'GET').toUpperCase(),
      status: response.status,
      message: `Servidor iniciando em ${url} (Content-Type=${contentType || 'html'}) — tentativa extra ${
        attempt + 1
      }/${totalRetries} após 1500ms...`,
    });

    await sleep(1500);
  }

  return performSingleFetchWithTimeout(url, options, timeoutMs);
}

export async function fetchWithTimeout(
  url: string,
  options: RequestInit,
  timeoutMs: number = AI_REQUEST_TIMEOUT_MS
): Promise<Response> {
  if (url.startsWith('/api/')) {
    return fetchApiWithWarmupRetry(url, options, timeoutMs, 0);
  }
  return performSingleFetchWithTimeout(url, options, timeoutMs);
}

async function callWithPhasedModelStatusAndRpmBackoff<T>(
  action: (emitPhaseStatus: (statusText: string) => void) => Promise<T>,
  modelName: string,
  onStatusChange?: (msg: string) => void,
  statusTransitionsLog?: string[],
  maxRetries: number = 2
): Promise<T> {
  const emitStatus = (rawText: string) => {
    const finalStatus = rawText.includes(modelName) ? rawText : `${rawText} (${modelName})`;
    if (telemetryStore.currentLiveStatus === finalStatus) {
      return;
    }
    telemetryStore.currentLiveStatus = finalStatus;
    telemetryStore.activeModelInFlight = modelName;
    statusTransitionsLog?.push(`${new Date().toISOString().slice(11, 23)} — ${finalStatus}`);
    onStatusChange?.(finalStatus);
  };

  let attempt = 0;
  while (true) {
    emitStatus(`Conectando ao ${modelName}...`);

    try {
      const result = await action(emitStatus);
      return result;
    } catch (err: unknown) {
      const msg = toAIErrorMeta(err).message;
      const isBoostModel =
        modelName === HIGH_GEMINI_MODEL_4_HYDROGEN ||
        modelName === HIGH_GEMINI_MODEL_38 ||
        modelName === HIGH_GEMINI_MODEL_36;
      if (isBoostModel) {
        throw err;
      }
      if (isRpmRateLimit(msg) && !isRpdExhausted(msg) && attempt < maxRetries) {
        attempt++;
        const waitMs = attempt * 2000;
        emitStatus(`Aguardando janela de RPM (${modelName})... (${attempt}/${maxRetries})`);
        await sleep(waitMs);
        continue;
      }
      throw err;
    }
  }
}

export async function callGroqModel(
  model: string,
  messages: AIMessage[],
  apiKey: string,
  jsonMode: boolean = false,
  temperature: number = 0.4,
  onPhaseStatus?: (status: string) => void,
  signal?: AbortSignal
): Promise<{ text: string; status: number; modelUsed?: string }> {
  const cleanKey = (apiKey || '').trim();
  if (!cleanKey) {
    throw new Error('Chave da Groq (BYOK) não configurada.');
  }

  const response = await fetchWithTimeout(
    '/api/groq/chat',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-groq-api-key': cleanKey,
      },
      body: JSON.stringify({
        model,
        messages,
        jsonMode,
        temperature,
      }),
      signal,
    },
    AI_REQUEST_TIMEOUT_MS
  );

  const data = (await response.json().catch(() => null)) as {
    error?: unknown;
    text?: unknown;
    modelUsed?: unknown;
  } | null;

  if (!response.ok) {
    const errText =
      typeof data?.error === 'string' && data.error.trim()
        ? data.error.trim()
        : `HTTP ${response.status} em /api/groq/chat`;
    const error = createAIError(`Groq [${model}] HTTP ${response.status}: ${errText}`, {
      status: response.status,
    });
    reportAiModelErrorTelemetry(model, error);
    throw error;
  }

  onPhaseStatus?.(`Pensando (${model})...`);
  const text: string = typeof data?.text === 'string' ? data.text : '';
  if (!text) {
    const emptyErr = new Error(`Groq [${model}] retornou resposta vazia.`);
    reportAiModelErrorTelemetry(model, emptyErr);
    throw emptyErr;
  }

  onPhaseStatus?.(`Respondendo (${model})...`);
  return {
    text,
    status: response.status,
    modelUsed: typeof data?.modelUsed === 'string' ? data.modelUsed : model,
  };
}

interface GeminiStreamChunkPayload {
  modelUsed?: string;
  upstreamModelUsed?: string;
  attempts?: ServerAttemptTelemetry[];
  error?: string;
  rawError?: string;
  status?: number;
  thought?: boolean;
  phase?: string;
  text?: string;
  done?: boolean;
}

export async function callGeminiModel(
  model: string,
  messages: AIMessage[],
  apiKey: string,
  jsonMode: boolean = false,
  thinkingLevel?: 'HIGH' | 'MEDIUM' | 'LOW' | 'high' | 'medium' | 'low',
  customTimeoutMs?: number,
  attachments?: AIAttachmentPayload[],
  onPhaseStatus?: (status: string) => void,
  onStreamChunk?: (accumulatedText: string, chunkDelta: string, activeModel: string) => void,
  signal?: AbortSignal
): Promise<GeminiCallResponse> {
  const cleanKey = (apiKey || '').trim();
  if (!cleanKey) {
    throw new Error('Chave Gemini (BYOK) não configurada.');
  }

  const STREAM_INACTIVITY_TIMEOUT_MS = 20000;
  const effectiveTimeoutMs = customTimeoutMs || STREAM_INACTIVITY_TIMEOUT_MS;
  const normalizedThinking = thinkingLevel ? String(thinkingLevel).toUpperCase() : undefined;
  const inactivitySeconds = Math.round(effectiveTimeoutMs / 1000);

  // Single AbortController covering BOTH handshake and SSE stream reading
  const requestController = new AbortController();
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let streamTimedOut = false;
  let streamExternallyAborted = false;
  let streamWatchdogId: ReturnType<typeof setTimeout> | null = null;

  const clearWatchdog = () => {
    if (streamWatchdogId) {
      clearTimeout(streamWatchdogId);
      streamWatchdogId = null;
    }
  };

  const handleExternalAbort = () => {
    streamExternallyAborted = true;
    clearWatchdog();
    requestController.abort();
    if (reader) {
      try {
        void reader.cancel();
      } catch {
        // Ignore cancel errors
      }
    }
  };

  if (signal) {
    if (signal.aborted) {
      handleExternalAbort();
      throw createAIError('Requisição cancelada.', { name: 'AbortError', isExternalAbort: true });
    }
    signal.addEventListener('abort', handleExternalAbort, { once: true });
  }

  const armInactivityWatchdog = () => {
    clearWatchdog();
    streamWatchdogId = setTimeout(() => {
      streamTimedOut = true;
      requestController.abort();
      if (reader) {
        try {
          void reader.cancel();
        } catch {
          // Ignore cancel errors
        }
      }
    }, effectiveTimeoutMs);
  };

  const createInactivityTimeoutError = () =>
    createAIError(
      `Inatividade de ${inactivitySeconds}s (${effectiveTimeoutMs}ms) sem receber chunks da IA.`,
      { status: 504 }
    );

  const t0 = Date.now();
  const opId = `ai_op_${t0}_${Math.random().toString(36).slice(2, 6)}`;
  beginDebugOperation(opId, `aiOrchestrator: gemini-stream [${model}]`);
  let debugOpEnded = false;
  const finishDebugOp = () => {
    if (!debugOpEnded) {
      debugOpEnded = true;
      endDebugOperation(opId);
    }
  };

  armInactivityWatchdog();

  let response: Response;
  try {
    response = await fetch('/api/gemini/stream', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-gemini-api-key': cleanKey,
      },
      body: JSON.stringify({
        model,
        messages,
        jsonMode,
        ...(normalizedThinking ? { thinkingLevel: normalizedThinking } : {}),
        ...(Array.isArray(attachments) && attachments.length > 0 ? { attachments } : {}),
      }),
      signal: requestController.signal,
    });
    finishDebugOp();

    const durationMs = Date.now() - t0;
    const contentTypeHeader = response.headers.get('content-type') || '';
    const isSseStream = contentTypeHeader.toLowerCase().includes('text/event-stream');
    recordUniversalLog({
      category: 'network',
      level: response.ok ? 'info' : 'error',
      source: 'gemini-stream',
      url: '/api/gemini/stream',
      method: 'POST',
      status: response.status,
      model,
      durationMs,
      message: `POST /api/gemini/stream -> HTTP ${response.status} [${model}]${isSseStream ? ' [SSE]' : ''} (${durationMs}ms)`,
    });
  } catch (err: unknown) {
    finishDebugOp();
    clearWatchdog();
    signal?.removeEventListener('abort', handleExternalAbort);

    if (streamExternallyAborted || (signal?.aborted && !streamTimedOut)) {
      throw createAIError('Requisição cancelada.', { name: 'AbortError', isExternalAbort: true });
    }

    const durationMs = Date.now() - t0;
    const errMeta = toAIErrorMeta(err);
    const isAbort = streamTimedOut || errMeta.name === 'AbortError' || requestController.signal.aborted;
    const finalErr = isAbort
      ? createAIError(
          `Tempo limite de ${inactivitySeconds}s (${effectiveTimeoutMs}ms) excedido na comunicação com a IA.`,
          { status: 504 }
        )
      : err instanceof Error
      ? err
      : new Error(errMeta.message);

    recordUniversalLog({
      category: 'network',
      level: 'error',
      source: 'gemini-stream',
      url: '/api/gemini/stream',
      method: 'POST',
      status: 0,
      model,
      durationMs,
      message: `POST /api/gemini/stream -> ${isAbort ? 'TIMEOUT' : 'FALHA DE REDE'} (${durationMs}ms)`,
      error: finalErr.message || String(finalErr),
    });
    reportAiModelErrorTelemetry(model, finalErr);
    throw finalErr;
  }

  if (!response.ok) {
    clearWatchdog();
    signal?.removeEventListener('abort', handleExternalAbort);
    const data = (await response.json().catch(() => null)) as {
      rawError?: string;
      error?: string;
      debugMeta?: { attempts?: ServerAttemptTelemetry[] };
    } | null;
    const attemptsDebugStr = JSON.stringify(data?.debugMeta?.attempts || []);
    const rawErrMsg = data?.rawError || data?.error || `HTTP ${response.status}`;
    const formattedErr = rawErrMsg.startsWith('HTTP ')
      ? `${rawErrMsg} | model=${model} | attempts=${attemptsDebugStr}`
      : `HTTP ${response.status} | Gemini [${model}]: ${rawErrMsg} | attempts=${attemptsDebugStr}`;
    const err = createAIError(formattedErr, {
      status: response.status,
      rawError: rawErrMsg,
      serverAttempts: data?.debugMeta?.attempts,
    });
    reportAiModelErrorTelemetry(model, err);
    throw err;
  }

  if (!response.body) {
    clearWatchdog();
    signal?.removeEventListener('abort', handleExternalAbort);
    const data = (await response.json().catch(() => null)) as {
      text?: string;
      modelUsed?: string;
      upstreamModelUsed?: string;
      debugMeta?: { attempts?: ServerAttemptTelemetry[] };
    } | null;
    const text: string = data?.text || '';
    if (!text) {
      throw new Error(`HTTP 502 | Gemini [${model}]: Resposta sem stream disponível.`);
    }
    onPhaseStatus?.(`Respondendo (${model})...`);
    onStreamChunk?.(text, text, data?.upstreamModelUsed || data?.modelUsed || model);
    return {
      text,
      modelUsed: data?.modelUsed || model,
      upstreamModelUsed: data?.upstreamModelUsed || model,
      status: response.status,
      serverAttempts: data?.debugMeta?.attempts,
    };
  }

  reader = response.body.getReader();
  const decoder = new TextDecoder();
  let fullText = '';
  let buffer = '';
  let hasReceivedVisibleText = false;
  let resolvedModelUsed = model;
  let resolvedUpstreamModel = model;
  let serverAttempts: ServerAttemptTelemetry[] | undefined;

  // Reset watchdog for stream reading phase
  armInactivityWatchdog();

  const processSseLine = (rawLine: string): boolean => {
    const trimmed = rawLine.trim();
    if (!trimmed.startsWith('data:')) return false;
    const payload = trimmed.slice(5).trim();
    if (payload === '[DONE]') return true;

    let parsed: GeminiStreamChunkPayload | null = null;
    try {
      parsed = JSON.parse(payload) as GeminiStreamChunkPayload;
    } catch {
      return false;
    }

    if (parsed?.modelUsed && typeof parsed.modelUsed === 'string') {
      resolvedModelUsed = parsed.modelUsed;
    }
    if (parsed?.upstreamModelUsed && typeof parsed.upstreamModelUsed === 'string') {
      resolvedUpstreamModel = parsed.upstreamModelUsed;
    }
    if (Array.isArray(parsed?.attempts)) {
      serverAttempts = parsed.attempts;
    }

    if (parsed?.error) {
      const errStatus = typeof parsed.status === 'number' ? parsed.status : 502;
      const rawErrMsg = String(parsed.rawError || parsed.error);
      const attemptsDebugStr = JSON.stringify(serverAttempts || []);
      const formattedErr = rawErrMsg.startsWith('HTTP ')
        ? `${rawErrMsg} | model=${model} | attempts=${attemptsDebugStr}`
        : `HTTP ${errStatus} | Gemini [${model}]: ${rawErrMsg} | attempts=${attemptsDebugStr}`;
      const err = createAIError(formattedErr, {
        status: errStatus,
        rawError: rawErrMsg,
        serverAttempts,
      });
      reportAiModelErrorTelemetry(model, err);
      throw err;
    }

    if (parsed?.thought || parsed?.phase === 'thinking') {
      armInactivityWatchdog();
      if (!hasReceivedVisibleText) {
        onPhaseStatus?.(`Pensando (${model})...`);
      }
    }

    if (typeof parsed?.text === 'string' && parsed.text.length > 0) {
      armInactivityWatchdog();
      if (!hasReceivedVisibleText) {
        hasReceivedVisibleText = true;
        onPhaseStatus?.(`Respondendo (${model})...`);
      }
      fullText += parsed.text;
      onStreamChunk?.(fullText, parsed.text, resolvedUpstreamModel || resolvedModelUsed || model);
    }

    return Boolean(parsed?.done);
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (streamExternallyAborted) {
        throw createAIError('Requisição cancelada.', { name: 'AbortError', isExternalAbort: true });
      }
      if (streamTimedOut) {
        const timeoutErr = createInactivityTimeoutError();
        reportAiModelErrorTelemetry(model, timeoutErr);
        throw timeoutErr;
      }
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      let shouldStop = false;
      for (const line of lines) {
        if (processSseLine(line)) {
          shouldStop = true;
          break;
        }
      }
      if (shouldStop) break;
    }

    if (buffer.trim().startsWith('data:')) {
      processSseLine(buffer);
    }
  } catch (readErr: unknown) {
    if (streamExternallyAborted) {
      throw createAIError('Requisição cancelada.', { name: 'AbortError', isExternalAbort: true });
    }
    if (streamTimedOut) {
      const timeoutErr = createInactivityTimeoutError();
      reportAiModelErrorTelemetry(model, timeoutErr);
      throw timeoutErr;
    }
    throw readErr;
  } finally {
    clearWatchdog();
    signal?.removeEventListener('abort', handleExternalAbort);
  }

  if (streamExternallyAborted) {
    throw createAIError('Requisição cancelada.', { name: 'AbortError', isExternalAbort: true });
  }

  if (streamTimedOut) {
    const timeoutErr = createInactivityTimeoutError();
    reportAiModelErrorTelemetry(model, timeoutErr);
    throw timeoutErr;
  }

  if (!fullText.trim()) {
    const attemptsDebugStr = JSON.stringify(serverAttempts || []);
    const err = createAIError(
      `HTTP 502 | Gemini [${model}]: Stream encerrou sem conteúdo retornado | attempts=${attemptsDebugStr}`,
      {
        status: 502,
        rawError: 'Stream encerrou sem conteúdo retornado',
        serverAttempts,
      }
    );
    reportAiModelErrorTelemetry(model, err);
    throw err;
  }

  return {
    text: fullText,
    modelUsed: resolvedModelUsed || model,
    upstreamModelUsed: resolvedUpstreamModel || resolvedModelUsed || model,
    status: response.status,
    serverAttempts,
  };
}

/**
 * Integração 100% Gemini Live API (`models/gemini-3.8-live`) para o Quat:
 * Sintetiza a resposta falada em PCM 24kHz via WebSocket em tempo real e empacota em WAV.
 */
export async function notifyQuatNativeAudioDialog(params: {
  action: 'speak';
  textToSpeak?: string;
}): Promise<{
  spokenText?: string;
  audioBase64?: string;
  mimeType?: string;
  modelUsed: string;
  upstreamModelUsed?: string;
  error?: string;
  attempts?: ServerAttemptTelemetry[];
}> {
  const { geminiApiKey } = getAIKeys();
  const cleanKey = (geminiApiKey || '').trim();
  const targetModel = QUAT_LIVE_AUDIO_MODEL;
  const cleanTextToSpeak = String(params.textToSpeak || '').trim();

  if (!cleanKey) {
    const missingKeyMsg = `Áudio Live indisponível: chave Gemini (BYOK) ausente para conectar ao WebSocket ${targetModel}.`;
    recordOrchestratorRuntimeError(`[quat-live-audio] ${missingKeyMsg}`);
    return {
      spokenText: cleanTextToSpeak,
      modelUsed: targetModel,
      error: missingKeyMsg,
    };
  }

  const t0 = Date.now();
  const statusTransitions: string[] = [
    `${new Date().toISOString().slice(11, 23)} — Conectando ao ${targetModel} (Gemini Live WebSocket)...`,
  ];

  try {
    const liveResult = await synthesizeSpeechViaGeminiLive(cleanTextToSpeak);
    const audioSizeKb = liveResult.audioBase64
      ? Math.max(1, Math.round((liveResult.audioBase64.length * 3) / 4 / 1024))
      : 0;

    recordRequestLog({
      id: `req_${Date.now()}_audio`,
      timestamp: Date.now(),
      isoTime: new Date().toISOString(),
      flow: 'quat-live-audio:speak',
      requestedModel: targetModel,
      resolvedModel: liveResult.modelUsed || targetModel,
      upstreamModelUsed: liveResult.upstreamModelUsed || targetModel,
      durationMs: Date.now() - t0,
      httpStatus: 200,
      outcome: 'success',
      statusTransitions,
      requestSummary: {
        messageCount: 1,
        systemPromptLength: 0,
        userPreview: cleanTextToSpeak.slice(0, 80),
        jsonMode: false,
      },
      responsePreview: `audio=OK (${audioSizeKb}KB | Gemini Live WAV)`,
    });

    return {
      spokenText: cleanTextToSpeak,
      audioBase64: liveResult.audioBase64,
      mimeType: liveResult.mimeType,
      modelUsed: liveResult.modelUsed || targetModel,
      upstreamModelUsed: liveResult.upstreamModelUsed || targetModel,
    };
  } catch (err: unknown) {
    const errMeta = toAIErrorMeta(err);
    const rawErrMsg = String(errMeta.message || 'Conexão encerrada sem áudio')
      .replace(/\s+/g, ' ')
      .trim();
    const shortReason = rawErrMsg.length > 140 ? `${rawErrMsg.slice(0, 140)}...` : rawErrMsg;
    const summaryError = shortReason.toLowerCase().includes(targetModel.toLowerCase())
      ? `Áudio Live: ${shortReason}`
      : `Falha no WebSocket ${targetModel}: ${shortReason}`;

    recordRequestLog({
      id: `req_${Date.now()}_audio_err`,
      timestamp: Date.now(),
      isoTime: new Date().toISOString(),
      flow: 'quat-live-audio:speak',
      requestedModel: targetModel,
      resolvedModel: targetModel,
      durationMs: Date.now() - t0,
      httpStatus: typeof errMeta.status === 'number' ? errMeta.status : 502,
      outcome: 'error',
      statusTransitions,
      errorMessage: rawErrMsg,
      requestSummary: {
        messageCount: 1,
        systemPromptLength: 0,
        userPreview: cleanTextToSpeak.slice(0, 80),
        jsonMode: false,
      },
      responsePreview: 'audio=EMPTY (Gemini Live API)',
    });

    return {
      spokenText: cleanTextToSpeak,
      modelUsed: targetModel,
      error: summaryError,
    };
  }
}

export async function streamGeminiModel(
  model: string,
  messages: AIMessage[],
  onChunk: (chunkText: string) => void,
  jsonMode: boolean = false,
  options?: {
    thinkingLevel?: 'HIGH' | 'MEDIUM' | 'LOW';
    onStatusChange?: (status: string) => void;
    attachments?: AIAttachmentPayload[];
  }
): Promise<string> {
  const { geminiApiKey } = getAIKeys();
  const cleanKey = (geminiApiKey || '').trim();
  if (!cleanKey) {
    throw new Error('Chave Gemini (BYOK) não configurada.');
  }

  options?.onStatusChange?.(`Conectando ao ${model}...`);
  const res = await callGeminiModel(
    model,
    messages,
    cleanKey,
    jsonMode,
    options?.thinkingLevel,
    AI_HIGH_THINKING_TIMEOUT_MS,
    options?.attachments,
    options?.onStatusChange,
    (_fullText, chunkDelta) => {
      onChunk(chunkDelta);
    }
  );
  return res.text;
}

export async function executeSocraticCompletion(
  messages: AIMessage[],
  options: {
    jsonMode?: boolean;
    temperature?: number;
    onStatusChange?: (status: string) => void;
  } = {}
): Promise<{ text: string; modelUsed: string }> {
  const { groqApiKey } = getAIKeys();
  const { jsonMode = false, temperature = 0.35, onStatusChange } = options;

  if (!groqApiKey) {
    throw new Error('Configure a chave da Groq para utilizar o cérebro socrático.');
  }

  const errors: string[] = [];
  const groqChain = [GROQ_PRIMARY_MODEL, ...GROQ_FALLBACK_MODELS];
  const systemMsg = messages.find((m) => m.role === 'system')?.content || '';
  const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user')?.content || '';

  for (let i = 0; i < groqChain.length; i++) {
    const model = groqChain[i];
    const t0 = Date.now();
    const statusTransitions: string[] = [];

    if (i > 0) {
      const transitionMsg = `Alternando para ${model}...`;
      statusTransitions.push(transitionMsg);
      onStatusChange?.(transitionMsg);
    }

    try {
      const res = await callWithPhasedModelStatusAndRpmBackoff(
        (emitPhaseStatus) =>
          callGroqModel(model, messages, groqApiKey, jsonMode, temperature, emitPhaseStatus),
        model,
        onStatusChange,
        statusTransitions
      );

      recordRequestLog({
        id: `req_${Date.now()}_quat`,
        timestamp: Date.now(),
        isoTime: new Date().toISOString(),
        flow: 'quat-socratic',
        requestedModel: GROQ_PRIMARY_MODEL,
        resolvedModel: model,
        durationMs: Date.now() - t0,
        httpStatus: res.status,
        outcome: i === 0 ? 'success' : 'fallback',
        statusTransitions,
        requestSummary: {
          messageCount: messages.length,
          systemPromptLength: systemMsg.length,
          userPreview: lastUserMsg.slice(0, 120),
          jsonMode,
        },
        responsePreview: res.text.slice(0, 160),
      });

      telemetryStore.currentLiveStatus = null;
      telemetryStore.activeModelInFlight = null;
      return { text: res.text, modelUsed: model };
    } catch (err: unknown) {
      const errMeta = toAIErrorMeta(err);
      const errMsg = errMeta.message;
      errors.push(errMsg);

      if (jsonMode && i === 0) {
        try {
          const retryRes = await callWithPhasedModelStatusAndRpmBackoff(
            (emitPhaseStatus) =>
              callGroqModel(model, messages, groqApiKey, false, temperature, emitPhaseStatus),
            model,
            onStatusChange,
            statusTransitions
          );
          recordRequestLog({
            id: `req_${Date.now()}_quat_retry`,
            timestamp: Date.now(),
            isoTime: new Date().toISOString(),
            flow: 'quat-socratic',
            requestedModel: GROQ_PRIMARY_MODEL,
            resolvedModel: model,
            durationMs: Date.now() - t0,
            httpStatus: retryRes.status,
            outcome: 'success',
            statusTransitions,
            requestSummary: {
              messageCount: messages.length,
              systemPromptLength: systemMsg.length,
              userPreview: lastUserMsg.slice(0, 120),
              jsonMode: false,
            },
            responsePreview: retryRes.text.slice(0, 160),
          });
          telemetryStore.currentLiveStatus = null;
          telemetryStore.activeModelInFlight = null;
          return { text: retryRes.text, modelUsed: model };
        } catch (retryErr: unknown) {
          errors.push(toAIErrorMeta(retryErr).message);
        }
      }

      telemetryStore.lastError = {
        timestamp: Date.now(),
        isoTime: new Date().toISOString(),
        flow: 'quat-socratic',
        model,
        message: errMsg,
      };

      recordRequestLog({
        id: `req_${Date.now()}_quat_err`,
        timestamp: Date.now(),
        isoTime: new Date().toISOString(),
        flow: 'quat-socratic',
        requestedModel: model,
        resolvedModel: model,
        durationMs: Date.now() - t0,
        httpStatus: errMeta.status,
        outcome: 'error',
        statusTransitions,
        errorMessage: errMsg,
        requestSummary: {
          messageCount: messages.length,
          systemPromptLength: systemMsg.length,
          userPreview: lastUserMsg.slice(0, 120),
          jsonMode,
        },
      });
    }
  }

  telemetryStore.currentLiveStatus = null;
  telemetryStore.activeModelInFlight = null;
  throw new Error(
    `Falha ao comunicar com o cérebro socrático (Groq): ${errors[0] || 'Erro desconhecido'}`
  );
}

export async function executeGlobalChatCompletion(
  messages: AIMessage[],
  options: {
    jsonMode?: boolean;
    temperature?: number;
    isBoostActive?: boolean;
    flowName?: 'strive-chat' | 'learning-diagnosis';
    attachments?: AIAttachmentPayload[];
    onStatusChange?: (status: string) => void;
    onStreamChunk?: (accumulatedText: string, chunkDelta: string, activeModel: string) => void;
  } = {}
): Promise<{ text: string; modelUsed: string }> {
  const { geminiApiKey } = getAIKeys();
  const {
    jsonMode = false,
    flowName = 'strive-chat',
    attachments,
    onStatusChange,
    onStreamChunk,
  } = options;

  if (!geminiApiKey) {
    throw new Error('Configure a chave do Google Gemini para utilizar o chat.');
  }

  const errors: string[] = [];
  const systemMsg = messages.find((m) => m.role === 'system')?.content || '';
  const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user')?.content || '';

  const quotaState = getHighModelsQuotaState();
  const useHighModels =
    (options.isBoostActive !== undefined ? options.isBoostActive : quotaState.enabled) &&
    quotaState.remainingTotal > 0;
  const isDiagnosisFlow = flowName === 'learning-diagnosis';
  const standardFlowTimeoutMs = isDiagnosisFlow
    ? AI_HIGH_THINKING_TIMEOUT_MS
    : AI_REQUEST_TIMEOUT_MS;

  if (useHighModels) {
    // Etapa 0 da Cascata Boost (Primário): gemini-4-hydrogen
    const tHydro = Date.now();
    const hydroTransitions: string[] = [];
    try {
      const res = await callWithPhasedModelStatusAndRpmBackoff(
        (emitPhaseStatus) =>
          callGeminiModel(
            HIGH_GEMINI_MODEL_4_HYDROGEN,
            messages,
            geminiApiKey,
            jsonMode,
            'HIGH',
            AI_HIGH_THINKING_TIMEOUT_MS,
            attachments,
            emitPhaseStatus,
            onStreamChunk
          ),
        HIGH_GEMINI_MODEL_4_HYDROGEN,
        onStatusChange,
        hydroTransitions
      );
      const bucketToConsume =
        res.upstreamModelUsed === HIGH_GEMINI_MODEL_36 || quotaState.remaining38 <= 0
          ? HIGH_GEMINI_MODEL_36
          : HIGH_GEMINI_MODEL_38;
      consumeHighModelQuota(bucketToConsume, false);
      const effectiveModelUsed =
        res.upstreamModelUsed || res.modelUsed || HIGH_GEMINI_MODEL_4_HYDROGEN;
      recordRequestLog({
        id: `req_${Date.now()}_4h`,
        timestamp: Date.now(),
        isoTime: new Date().toISOString(),
        flow: flowName,
        requestedModel: HIGH_GEMINI_MODEL_4_HYDROGEN,
        resolvedModel: effectiveModelUsed,
        upstreamModelUsed: res.upstreamModelUsed,
        thinkingLevel: 'HIGH',
        durationMs: Date.now() - tHydro,
        httpStatus: res.status,
        outcome: effectiveModelUsed === HIGH_GEMINI_MODEL_4_HYDROGEN ? 'success' : 'fallback',
        statusTransitions: hydroTransitions,
        serverAttempts: res.serverAttempts,
        requestSummary: {
          messageCount: messages.length,
          systemPromptLength: systemMsg.length,
          userPreview: lastUserMsg.slice(0, 120),
          jsonMode,
        },
        responsePreview: res.text.slice(0, 160),
      });
      telemetryStore.currentLiveStatus = null;
      telemetryStore.activeModelInFlight = null;
      return { text: res.text, modelUsed: effectiveModelUsed };
    } catch (err: unknown) {
      const errMeta = toAIErrorMeta(err);
      const errMsg = errMeta.message;
      errors.push(errMsg);
      telemetryStore.lastError = {
        timestamp: Date.now(),
        isoTime: new Date().toISOString(),
        flow: flowName,
        model: HIGH_GEMINI_MODEL_4_HYDROGEN,
        message: errMsg,
        serverAttempts: errMeta.serverAttempts,
      };
      recordRequestLog({
        id: `req_${Date.now()}_4h_err`,
        timestamp: Date.now(),
        isoTime: new Date().toISOString(),
        flow: flowName,
        requestedModel: HIGH_GEMINI_MODEL_4_HYDROGEN,
        resolvedModel: HIGH_GEMINI_MODEL_4_HYDROGEN,
        thinkingLevel: 'HIGH',
        durationMs: Date.now() - tHydro,
        httpStatus: errMeta.status,
        outcome: 'error',
        statusTransitions: hydroTransitions,
        serverAttempts: errMeta.serverAttempts,
        errorMessage: errMsg,
        requestSummary: {
          messageCount: messages.length,
          systemPromptLength: systemMsg.length,
          userPreview: lastUserMsg.slice(0, 120),
          jsonMode,
        },
      });
      const isQuota429ForHydro =
        errMeta.status === 429 ||
        /\b429\b/i.test(errMsg) ||
        /resource_exhausted/i.test(errMsg) ||
        isRpdExhausted(errMsg);
      if (isQuota429ForHydro) {
        const attemptsArr: ServerAttemptTelemetry[] = Array.isArray(errMeta.serverAttempts)
          ? errMeta.serverAttempts
          : [];
        const has38Hit = attemptsArr.some(
          (a) =>
            a.model === HIGH_GEMINI_MODEL_38 &&
            (a.status === 429 || /429|resource_exhausted/i.test(String(a.error || '')))
        );
        const has36Hit = attemptsArr.some(
          (a) =>
            a.model === HIGH_GEMINI_MODEL_36 &&
            (a.status === 429 || /429|resource_exhausted/i.test(String(a.error || '')))
        );
        if (has38Hit) consumeHighModelQuota(HIGH_GEMINI_MODEL_38, true);
        if (has36Hit) consumeHighModelQuota(HIGH_GEMINI_MODEL_36, true);
        if (!has38Hit && !has36Hit) {
          if (quotaState.remaining38 > 0) {
            consumeHighModelQuota(HIGH_GEMINI_MODEL_38, true);
          } else {
            consumeHighModelQuota(HIGH_GEMINI_MODEL_36, true);
          }
        }
      }
    }

    // Etapa 1 da Cascata: gemini-3.8-flash
    const afterHydroQuota = getHighModelsQuotaState();
    if (afterHydroQuota.remaining38 > 0) {
      const t0 = Date.now();
      const statusTransitions: string[] = [];
      try {
        const res = await callWithPhasedModelStatusAndRpmBackoff(
          (emitPhaseStatus) =>
            callGeminiModel(
              HIGH_GEMINI_MODEL_38,
              messages,
              geminiApiKey,
              jsonMode,
              'MEDIUM',
              AI_HIGH_THINKING_TIMEOUT_MS,
              attachments,
              emitPhaseStatus,
              onStreamChunk
            ),
          HIGH_GEMINI_MODEL_38,
          onStatusChange,
          statusTransitions
        );
        consumeHighModelQuota(HIGH_GEMINI_MODEL_38, false);
        recordRequestLog({
          id: `req_${Date.now()}_38`,
          timestamp: Date.now(),
          isoTime: new Date().toISOString(),
          flow: flowName,
          requestedModel: HIGH_GEMINI_MODEL_38,
          resolvedModel: res.modelUsed,
          upstreamModelUsed: res.upstreamModelUsed,
          thinkingLevel: 'MEDIUM',
          durationMs: Date.now() - t0,
          httpStatus: res.status,
          outcome: 'success',
          statusTransitions,
          serverAttempts: res.serverAttempts,
          requestSummary: {
            messageCount: messages.length,
            systemPromptLength: systemMsg.length,
            userPreview: lastUserMsg.slice(0, 120),
            jsonMode,
          },
          responsePreview: res.text.slice(0, 160),
        });
        telemetryStore.currentLiveStatus = null;
        telemetryStore.activeModelInFlight = null;
        return { text: res.text, modelUsed: HIGH_GEMINI_MODEL_38 };
      } catch (err: unknown) {
        const errMeta = toAIErrorMeta(err);
        const errMsg = errMeta.message;
        errors.push(errMsg);
        telemetryStore.lastError = {
          timestamp: Date.now(),
          isoTime: new Date().toISOString(),
          flow: flowName,
          model: HIGH_GEMINI_MODEL_38,
          message: errMsg,
          serverAttempts: errMeta.serverAttempts,
        };
        recordRequestLog({
          id: `req_${Date.now()}_38_err`,
          timestamp: Date.now(),
          isoTime: new Date().toISOString(),
          flow: flowName,
          requestedModel: HIGH_GEMINI_MODEL_38,
          resolvedModel: HIGH_GEMINI_MODEL_38,
          thinkingLevel: 'MEDIUM',
          durationMs: Date.now() - t0,
          httpStatus: errMeta.status,
          outcome: 'error',
          statusTransitions,
          serverAttempts: errMeta.serverAttempts,
          errorMessage: errMsg,
          requestSummary: {
            messageCount: messages.length,
            systemPromptLength: systemMsg.length,
            userPreview: lastUserMsg.slice(0, 120),
            jsonMode,
          },
        });
        if (
          errMeta.status === 429 ||
          /\b429\b/i.test(errMsg) ||
          /resource_exhausted/i.test(errMsg) ||
          isRpdExhausted(errMsg)
        ) {
          consumeHighModelQuota(HIGH_GEMINI_MODEL_38, true);
        }
      }
    }

    // Etapa 2 da Cascata: gemini-3.6-flash
    const updatedQuota = getHighModelsQuotaState();
    if (updatedQuota.remaining36 > 0) {
      const t0 = Date.now();
      const statusTransitions: string[] = [];
      onStatusChange?.(`Alternando para ${HIGH_GEMINI_MODEL_36}...`);
      try {
        const res = await callWithPhasedModelStatusAndRpmBackoff(
          (emitPhaseStatus) =>
            callGeminiModel(
              HIGH_GEMINI_MODEL_36,
              messages,
              geminiApiKey,
              jsonMode,
              'MEDIUM',
              AI_HIGH_THINKING_TIMEOUT_MS,
              attachments,
              emitPhaseStatus,
              onStreamChunk
            ),
          HIGH_GEMINI_MODEL_36,
          onStatusChange,
          statusTransitions
        );
        consumeHighModelQuota(HIGH_GEMINI_MODEL_36, false);
        recordRequestLog({
          id: `req_${Date.now()}_36`,
          timestamp: Date.now(),
          isoTime: new Date().toISOString(),
          flow: flowName,
          requestedModel: HIGH_GEMINI_MODEL_36,
          resolvedModel: res.modelUsed,
          upstreamModelUsed: res.upstreamModelUsed,
          thinkingLevel: 'MEDIUM',
          durationMs: Date.now() - t0,
          httpStatus: res.status,
          outcome: 'success',
          statusTransitions,
          serverAttempts: res.serverAttempts,
          requestSummary: {
            messageCount: messages.length,
            systemPromptLength: systemMsg.length,
            userPreview: lastUserMsg.slice(0, 120),
            jsonMode,
          },
          responsePreview: res.text.slice(0, 160),
        });
        telemetryStore.currentLiveStatus = null;
        telemetryStore.activeModelInFlight = null;
        return { text: res.text, modelUsed: HIGH_GEMINI_MODEL_36 };
      } catch (err: unknown) {
        const errMeta = toAIErrorMeta(err);
        const errMsg = errMeta.message;
        errors.push(errMsg);
        telemetryStore.lastError = {
          timestamp: Date.now(),
          isoTime: new Date().toISOString(),
          flow: flowName,
          model: HIGH_GEMINI_MODEL_36,
          message: errMsg,
          serverAttempts: errMeta.serverAttempts,
        };
        recordRequestLog({
          id: `req_${Date.now()}_36_err`,
          timestamp: Date.now(),
          isoTime: new Date().toISOString(),
          flow: flowName,
          requestedModel: HIGH_GEMINI_MODEL_36,
          resolvedModel: HIGH_GEMINI_MODEL_36,
          thinkingLevel: 'MEDIUM',
          durationMs: Date.now() - t0,
          httpStatus: errMeta.status,
          outcome: 'error',
          statusTransitions,
          serverAttempts: errMeta.serverAttempts,
          errorMessage: errMsg,
          requestSummary: {
            messageCount: messages.length,
            systemPromptLength: systemMsg.length,
            userPreview: lastUserMsg.slice(0, 120),
            jsonMode,
          },
        });
        if (
          errMeta.status === 429 ||
          /\b429\b/i.test(errMsg) ||
          /resource_exhausted/i.test(errMsg) ||
          isRpdExhausted(errMsg)
        ) {
          consumeHighModelQuota(HIGH_GEMINI_MODEL_36, true);
        }
      }
    }
  }

  // Padrão / Fallback: gemini-3.5-flash-lite
  const tLite = Date.now();
  const liteStatusTransitions: string[] = [];
  if (errors.length > 0) {
    onStatusChange?.(`Alternando para ${DEFAULT_GEMINI_MODEL}...`);
  }
  try {
    const res = await callWithPhasedModelStatusAndRpmBackoff(
      (emitPhaseStatus) =>
        callGeminiModel(
          DEFAULT_GEMINI_MODEL,
          messages,
          geminiApiKey,
          jsonMode,
          undefined,
          standardFlowTimeoutMs,
          attachments,
          emitPhaseStatus,
          onStreamChunk
        ),
      DEFAULT_GEMINI_MODEL,
      onStatusChange,
      liteStatusTransitions
    );
    recordRequestLog({
      id: `req_${Date.now()}_35lite`,
      timestamp: Date.now(),
      isoTime: new Date().toISOString(),
      flow: flowName,
      requestedModel: DEFAULT_GEMINI_MODEL,
      resolvedModel: res.modelUsed,
      upstreamModelUsed: res.upstreamModelUsed,
      durationMs: Date.now() - tLite,
      httpStatus: res.status,
      outcome: errors.length > 0 ? 'fallback' : 'success',
      statusTransitions: liteStatusTransitions,
      serverAttempts: res.serverAttempts,
      requestSummary: {
        messageCount: messages.length,
        systemPromptLength: systemMsg.length,
        userPreview: lastUserMsg.slice(0, 120),
        jsonMode,
      },
      responsePreview: res.text.slice(0, 160),
    });
    telemetryStore.currentLiveStatus = null;
    telemetryStore.activeModelInFlight = null;
    return { text: res.text, modelUsed: DEFAULT_GEMINI_MODEL };
  } catch (err: unknown) {
    const errMeta = toAIErrorMeta(err);
    const errMsg = errMeta.message;
    errors.push(errMsg);
    telemetryStore.lastError = {
      timestamp: Date.now(),
      isoTime: new Date().toISOString(),
      flow: flowName,
      model: DEFAULT_GEMINI_MODEL,
      message: errMsg,
      serverAttempts: errMeta.serverAttempts,
    };
    recordRequestLog({
      id: `req_${Date.now()}_35lite_err`,
      timestamp: Date.now(),
      isoTime: new Date().toISOString(),
      flow: flowName,
      requestedModel: DEFAULT_GEMINI_MODEL,
      resolvedModel: DEFAULT_GEMINI_MODEL,
      durationMs: Date.now() - tLite,
      httpStatus: errMeta.status,
      outcome: 'error',
      statusTransitions: liteStatusTransitions,
      serverAttempts: errMeta.serverAttempts,
      errorMessage: errMsg,
      requestSummary: {
        messageCount: messages.length,
        systemPromptLength: systemMsg.length,
        userPreview: lastUserMsg.slice(0, 120),
        jsonMode,
      },
    });

    if (isRpdExhausted(errMsg)) {
      const tExt = Date.now();
      const extTransitions: string[] = [];
      onStatusChange?.(`Alternando para ${EXTREME_FALLBACK_GEMINI_MODEL}...`);
      try {
        const res = await callWithPhasedModelStatusAndRpmBackoff(
          (emitPhaseStatus) =>
            callGeminiModel(
              EXTREME_FALLBACK_GEMINI_MODEL,
              messages,
              geminiApiKey,
              jsonMode,
              undefined,
              standardFlowTimeoutMs,
              attachments,
              emitPhaseStatus,
              onStreamChunk
            ),
          EXTREME_FALLBACK_GEMINI_MODEL,
          onStatusChange,
          extTransitions
        );
        recordRequestLog({
          id: `req_${Date.now()}_31lite`,
          timestamp: Date.now(),
          isoTime: new Date().toISOString(),
          flow: flowName,
          requestedModel: EXTREME_FALLBACK_GEMINI_MODEL,
          resolvedModel: res.modelUsed,
          upstreamModelUsed: res.upstreamModelUsed,
          durationMs: Date.now() - tExt,
          httpStatus: res.status,
          outcome: 'fallback',
          statusTransitions: extTransitions,
          serverAttempts: res.serverAttempts,
          requestSummary: {
            messageCount: messages.length,
            systemPromptLength: systemMsg.length,
            userPreview: lastUserMsg.slice(0, 120),
            jsonMode,
          },
          responsePreview: res.text.slice(0, 160),
        });
        telemetryStore.currentLiveStatus = null;
        telemetryStore.activeModelInFlight = null;
        return { text: res.text, modelUsed: EXTREME_FALLBACK_GEMINI_MODEL };
      } catch (fbErr: unknown) {
        errors.push(toAIErrorMeta(fbErr).message);
      }
    }
  }

  telemetryStore.currentLiveStatus = null;
  telemetryStore.activeModelInFlight = null;
  throw new Error(
    `Falha ao comunicar com os modelos Google Gemini: ${errors[0] || 'Erro desconhecido'}`
  );
}
