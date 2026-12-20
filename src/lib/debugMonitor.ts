export interface DebugLastInteraction {
  action: 'click' | 'keydown';
  targetSummary: string;
  timestamp: number;
  isoTime: string;
}

export interface DebugActiveOperation {
  id: string;
  label: string;
  startedAt: number;
}

export interface AppHealthIssue {
  id: string;
  timestamp: number;
  isoTime: string;
  category: 'error' | 'rejection' | 'freeze' | 'storage' | 'zip' | 'sw';
  message: string;
  detail?: string;
  activeOperations?: string[];
  lastInteraction?: string;
  viewContext?: string;
  attribution?: string;
}

export interface NetworkInspectionEntry {
  id: string;
  kind: 'fetch' | 'websocket';
  timestamp: number;
  isoTime: string;
  url: string;
  method: string;
  status?: number | string;
  latencyMs?: number;
  requestHeaders?: Record<string, string>;
  requestPayload?: string;
  responsePayload?: string;
  error?: string;
  wsFrames?: Array<{
    direction: 'out' | 'in' | 'event';
    isoTime: string;
    preview: string;
  }>;
}

export interface DebugMonitorSnapshot {
  fps: number;
  avgFrameMs: number;
  droppedFrames: number;
  longTaskCount: number;
  totalFreezeMs: number;
  currentViewContext: string;
  lastInteraction: DebugLastInteraction | null;
  activeOperations: DebugActiveOperation[];
  healthIssues: AppHealthIssue[];
  networkEntries: NetworkInspectionEntry[];
}

const MAX_HEALTH_ISSUES = 120;
const MAX_NETWORK_ENTRIES = 120;
const MAX_WS_FRAMES_PER_SOCKET = 40;

const monitorState: {
  initialized: boolean;
  fps: number;
  avgFrameMs: number;
  droppedFrames: number;
  longTaskCount: number;
  totalFreezeMs: number;
  currentViewContext: string;
  lastInteraction: DebugLastInteraction | null;
  activeOperations: Map<string, { label: string; startedAt: number }>;
  healthIssues: AppHealthIssue[];
  networkEntries: NetworkInspectionEntry[];
  listeners: Set<() => void>;
} = {
  initialized: false,
  fps: 60,
  avgFrameMs: 16.6,
  droppedFrames: 0,
  longTaskCount: 0,
  totalFreezeMs: 0,
  currentViewContext: '',
  lastInteraction: null,
  activeOperations: new Map(),
  healthIssues: [],
  networkEntries: [],
  listeners: new Set(),
};

let notifyListenersRafId: number | null = null;

function flushListeners() {
  notifyListenersRafId = null;
  for (const listener of monitorState.listeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors
    }
  }
}

function notifyListeners() {
  if (monitorState.listeners.size === 0) return;
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    if (notifyListenersRafId !== null) return;
    notifyListenersRafId = window.requestAnimationFrame(flushListeners);
    return;
  }
  flushListeners();
}

export function beginDebugOperation(id: string, label: string): void {
  const cleanId = String(id || '').trim();
  if (!cleanId) return;
  monitorState.activeOperations.set(cleanId, {
    label: String(label || cleanId).trim().slice(0, 120),
    startedAt: Date.now(),
  });
}

export function endDebugOperation(id: string): void {
  const cleanId = String(id || '').trim();
  if (!cleanId) return;
  monitorState.activeOperations.delete(cleanId);
}

export function setDebugViewContext(context: string): void {
  monitorState.currentViewContext = String(context || '').trim().slice(0, 120);
}

function summarizeDomElementTarget(target: EventTarget | null): string {
  if (!target || typeof (target as Element).tagName !== 'string') {
    return 'window';
  }
  const el = target as HTMLElement;
  const interactiveEl =
    (typeof el.closest === 'function'
      ? (el.closest('button, a, input, select, textarea, [role="button"], [role="tab"], [id]') as HTMLElement | null)
      : null) || el;
  const tag = (interactiveEl.tagName || el.tagName || 'element').toLowerCase();
  const idAttr = interactiveEl.id ? `#${interactiveEl.id}` : el.id ? `#${el.id}` : '';
  const aria =
    interactiveEl.getAttribute?.('aria-label') ||
    interactiveEl.getAttribute?.('title') ||
    interactiveEl.getAttribute?.('placeholder') ||
    '';
  const rawText = (aria || interactiveEl.textContent || '')
    .replace(/\s+/g, ' ')
    .trim();
  const shortLabel = rawText ? ` "${rawText.slice(0, 60)}"` : '';
  return `<${tag}${idAttr}>${shortLabel}`.slice(0, 90);
}

function inferViewContextFromDom(): string {
  if (monitorState.currentViewContext) {
    return monitorState.currentViewContext;
  }
  if (typeof document === 'undefined') return '';
  try {
    const activeDialog = document.querySelector('[role="dialog"][aria-label]');
    const dialogLabel = activeDialog?.getAttribute('aria-label') || '';
    const activeTab = document.querySelector('[role="tab"][aria-selected="true"]');
    const tabText = (activeTab?.textContent || '').replace(/\s+/g, ' ').trim();
    const parts = [
      typeof window !== 'undefined' ? window.location.pathname : '',
      dialogLabel ? `Modal: ${dialogLabel}` : '',
      tabText ? `Aba: ${tabText}` : '',
    ].filter(Boolean);
    return parts.join(' · ').slice(0, 120);
  } catch {
    return '';
  }
}

function collectCurrentActiveOperationLabels(now: number = Date.now()): string[] {
  const labels: string[] = [];
  monitorState.activeOperations.forEach((op) => {
    const elapsed = Math.max(0, now - op.startedAt);
    labels.push(`${op.label} (${elapsed}ms)`);
  });

  for (const net of monitorState.networkEntries) {
    if (net.status === 'PENDING' || net.status === 'CONNECTING') {
      const elapsed = Math.max(0, now - net.timestamp);
      const shortUrl = net.url.replace(/^https?:\/\/[^/]+/i, '').slice(0, 65) || net.url.slice(0, 65);
      const netLabel = `${net.method} ${shortUrl} (${elapsed}ms)`;
      if (!labels.some((l) => l.includes(shortUrl))) {
        labels.push(netLabel);
      }
    }
  }
  return labels;
}

function formatLastInteractionSummary(now: number = Date.now()): string {
  const last = monitorState.lastInteraction;
  if (!last) return 'Nenhuma interação registrada';
  const deltaMs = Math.max(0, now - last.timestamp);
  return `${last.action} em ${last.targetSummary} (há ${deltaMs}ms)`;
}

function buildExecutionContextSnapshot(
  now: number = Date.now(),
  extraAttribution?: string
): {
  activeOperations: string[];
  lastInteraction: string;
  viewContext?: string;
  attribution?: string;
  formattedHeader: string;
} {
  const activeOps = collectCurrentActiveOperationLabels(now);
  const lastInteraction = formatLastInteractionSummary(now);
  const viewContext = inferViewContextFromDom() || undefined;
  const opsLine =
    activeOps.length > 0 ? activeOps.join(' | ') : 'Nenhuma assíncrona ativa';

  const headerLines = [
    `Operações ativas: ${opsLine}`,
    `Última ação: ${lastInteraction}`,
  ];
  if (viewContext) {
    headerLines.push(`Contexto: ${viewContext}`);
  }
  if (extraAttribution) {
    headerLines.push(`Atribuição: ${extraAttribution}`);
  }

  return {
    activeOperations: activeOps,
    lastInteraction,
    viewContext,
    attribution: extraAttribution,
    formattedHeader: headerLines.join('\n'),
  };
}

export function maskSecretValue(val: string): string {
  const clean = String(val || '').trim();
  if (!clean) return '';
  if (clean.length <= 10) return '****';
  return `${clean.slice(0, 6)}...${clean.slice(-4)}`;
}

export function sanitizeUrlSecrets(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl, typeof window !== 'undefined' ? window.location.origin : 'http://localhost');
    const sensitiveParams = ['key', 'access_token', 'token', 'apiKey', 'authorization'];
    for (const param of sensitiveParams) {
      if (parsed.searchParams.has(param)) {
        const val = parsed.searchParams.get(param) || '';
        parsed.searchParams.set(param, maskSecretValue(val));
      }
    }
    return parsed.toString();
  } catch {
    return rawUrl.replace(/(key|access_token|token)=([^&]+)/gi, (_m, k, v) => `${k}=${maskSecretValue(v)}`);
  }
}

export function sanitizeHeaders(headersInit?: HeadersInit): Record<string, string> {
  const result: Record<string, string> = {};
  if (!headersInit) return result;
  try {
    const headers = new Headers(headersInit);
    headers.forEach((value, key) => {
      const lower = key.toLowerCase();
      if (
        lower.includes('key') ||
        lower.includes('authorization') ||
        lower.includes('token') ||
        lower.includes('secret')
      ) {
        if (lower === 'authorization' && value.toLowerCase().startsWith('bearer ')) {
          result[key] = `Bearer ${maskSecretValue(value.slice(7))}`;
        } else {
          result[key] = maskSecretValue(value);
        }
      } else {
        result[key] = value;
      }
    });
  } catch {
    // Ignore header parse errors
  }
  return result;
}

function sanitizeJsonTextPayload(raw: string, maxChars: number = 12000): string {
  if (!raw) return '';
  const maxJsonParseChars = Math.max(maxChars * 4, 65536);
  if (raw.length > maxJsonParseChars) {
    const truncatedPrefix = raw
      .slice(0, maxChars)
      .replace(
        /("(?:apiKey|api_key|token|geminiApiKey|groqApiKey|saltB64|cipherB64|ivB64|email)"\s*:\s*")([^"]*)(")/gi,
        '$1[REDACTED]$3'
      );
    return `${truncatedPrefix}\n... [truncado antes de parsear JSON: total ${raw.length} chars]`;
  }

  let formatted = raw;
  try {
    const trimmed = formatted.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      const parsed = JSON.parse(trimmed);
      const redactDeep = (obj: any): any => {
        if (!obj || typeof obj !== 'object') return obj;
        if (Array.isArray(obj)) return obj.map(redactDeep);
        const clone: Record<string, any> = {};
        for (const [k, v] of Object.entries(obj)) {
          const lk = k.toLowerCase();
          if (
            (lk === 'apikey' ||
              lk === 'api_key' ||
              lk === 'token' ||
              lk === 'geminiapikey' ||
              lk === 'groqapikey') &&
            typeof v === 'string'
          ) {
            clone[k] = maskSecretValue(v);
          } else if (
            (lk === 'saltb64' || lk === 'cipherb64' || lk === 'ivb64' || lk === 'email') &&
            typeof v === 'string'
          ) {
            clone[k] = '[REDACTED]';
          } else if (
            (lk === 'data' || lk === 'audiobase64') &&
            typeof v === 'string' &&
            v.length > 400
          ) {
            clone[k] = `[Base64 payload: ${v.length} chars]`;
          } else {
            clone[k] = redactDeep(v);
          }
        }
        return clone;
      };
      formatted = JSON.stringify(redactDeep(parsed), null, 2);
    }
  } catch {
    // Keep plain text
  }
  if (formatted.length > maxChars) {
    return `${formatted.slice(0, maxChars)}\n... [truncado: total ${formatted.length} chars]`;
  }
  return formatted;
}

export function recordAppHealthIssue(
  category: AppHealthIssue['category'],
  message: string,
  detail?: string,
  extraMeta?: { attribution?: string }
): void {
  const now = Date.now();
  const ctx = buildExecutionContextSnapshot(now, extraMeta?.attribution);
  const rawDetail = detail ? String(detail).trim() : '';
  const alreadyHasHeader = rawDetail.startsWith('Operações ativas:');
  const combinedDetail = alreadyHasHeader
    ? rawDetail
    : rawDetail
    ? `${ctx.formattedHeader}\n${rawDetail}`
    : ctx.formattedHeader;

  const entry: AppHealthIssue = {
    id: `health_${now}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: now,
    isoTime: new Date(now).toISOString(),
    category,
    message: String(message || 'Falha desconhecida'),
    detail: combinedDetail.slice(0, 2400),
    activeOperations: ctx.activeOperations,
    lastInteraction: ctx.lastInteraction,
    viewContext: ctx.viewContext,
    attribution: ctx.attribution,
  };
  monitorState.healthIssues = [entry, ...monitorState.healthIssues].slice(0, MAX_HEALTH_ISSUES);
  notifyListeners();
}

function pushNetworkEntry(entry: NetworkInspectionEntry) {
  monitorState.networkEntries = [entry, ...monitorState.networkEntries].slice(
    0,
    MAX_NETWORK_ENTRIES
  );
  notifyListeners();
}

function updateNetworkEntry(id: string, updater: (prev: NetworkInspectionEntry) => NetworkInspectionEntry) {
  let changed = false;
  monitorState.networkEntries = monitorState.networkEntries.map((item) => {
    if (item.id !== id) return item;
    changed = true;
    return updater(item);
  });
  if (changed) notifyListeners();
}

function safeOverrideWindowProperty<K extends keyof (Window & typeof globalThis)>(
  prop: K,
  value: (Window & typeof globalThis)[K]
): void {
  try {
    Object.defineProperty(window, prop, {
      value,
      configurable: true,
      writable: true,
    });
  } catch (err) {
    console.warn(`[DebugMonitor] Could not override window.${String(prop)}:`, err);
  }
}

let fpsRafId: number | null = null;
let fpsRunning = false;

export function startFpsMonitor(): void {
  if (typeof window === 'undefined' || fpsRunning) return;
  fpsRunning = true;

  let frameCount = 0;
  let windowStart = performance.now();
  let lastFrameTime = windowStart;
  let frameDeltasSum = 0;

  const tickFps = (now: number) => {
    if (!fpsRunning) {
      fpsRafId = null;
      return;
    }
    const delta = now - lastFrameTime;
    lastFrameTime = now;
    frameCount++;
    frameDeltasSum += delta;

    if (delta > 50 && frameCount > 2) {
      monitorState.droppedFrames += Math.max(1, Math.floor(delta / 16.67) - 1);
    }

    const elapsed = now - windowStart;
    if (elapsed >= 1000) {
      monitorState.fps = Math.round((frameCount * 1000) / elapsed);
      monitorState.avgFrameMs = Number((frameDeltasSum / Math.max(1, frameCount)).toFixed(1));
      frameCount = 0;
      frameDeltasSum = 0;
      windowStart = now;
      notifyListeners();
    }
    fpsRafId = window.requestAnimationFrame(tickFps);
  };

  fpsRafId = window.requestAnimationFrame(tickFps);
}

export function stopFpsMonitor(): void {
  fpsRunning = false;
  if (typeof window !== 'undefined' && fpsRafId !== null) {
    window.cancelAnimationFrame(fpsRafId);
    fpsRafId = null;
  }
}

function extractLongTaskAttribution(entry: any): string {
  const baseInfo = `entry=${entry?.name || 'self'} startTime=${Math.round(entry?.startTime || 0)}ms`;
  const attrList = Array.isArray(entry?.attribution) ? entry.attribution : [];
  if (attrList.length === 0) return baseInfo;
  const attrParts = attrList
    .map((a: any) => {
      const cType = a?.containerType || '';
      const cName = a?.containerName || '';
      const cId = a?.containerId ? `#${a.containerId}` : '';
      const cSrc = a?.containerSrc ? ` src=${a.containerSrc}` : '';
      const raw = `${cType}${cName ? `:${cName}` : ''}${cId}${cSrc}`.trim();
      return raw || a?.name || '';
    })
    .filter(Boolean);
  return attrParts.length > 0 ? `${baseInfo} (${attrParts.join(', ')})` : baseInfo;
}

export function initDebugMonitor(): void {
  if (typeof window === 'undefined' || monitorState.initialized) return;
  monitorState.initialized = true;

  // 0. Passive Global Interaction Tracker (capture phase)
  try {
    window.addEventListener(
      'pointerdown',
      (ev) => {
        const now = Date.now();
        monitorState.lastInteraction = {
          action: 'click',
          targetSummary: summarizeDomElementTarget(ev.target),
          timestamp: now,
          isoTime: new Date(now).toISOString(),
        };
      },
      { capture: true, passive: true }
    );

    window.addEventListener(
      'keydown',
      (ev) => {
        const now = Date.now();
        const keyLabel = ev.key ? `[${ev.key}] ` : '';
        monitorState.lastInteraction = {
          action: 'keydown',
          targetSummary: `${keyLabel}${summarizeDomElementTarget(ev.target)}`.slice(0, 90),
          timestamp: now,
          isoTime: new Date(now).toISOString(),
        };
      },
      { capture: true, passive: true }
    );
  } catch {
    // Ignore interaction listener errors
  }

  // 1. UI Freezes via PerformanceObserver ('longtask')
  if (typeof PerformanceObserver !== 'undefined') {
    try {
      const supported = (PerformanceObserver as any).supportedEntryTypes || [];
      if (Array.isArray(supported) && supported.includes('longtask')) {
        const observer = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            const dur = Math.round(entry.duration);
            if (dur >= 50) {
              monitorState.longTaskCount += 1;
              monitorState.totalFreezeMs += dur;
              if (dur >= 120) {
                const attribution = extractLongTaskAttribution(entry);
                recordAppHealthIssue(
                  'freeze',
                  `Travamento de UI (LongTask ${dur}ms)`,
                  undefined,
                  { attribution }
                );
              } else {
                notifyListeners();
              }
            }
          }
        });
        observer.observe({ entryTypes: ['longtask'] });
      }
    } catch {
      // Ignore unsupported longtask observer
    }
  }

  // 3. Global Unhandled Errors & Rejections
  window.addEventListener('error', (event) => {
    recordAppHealthIssue(
      'error',
      event.message || 'Erro de execução JS não tratado',
      event.error?.stack || `${event.filename || ''}:${event.lineno || 0}:${event.colno || 0}`
    );
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const msg = reason instanceof Error ? reason.message : String(reason || 'Promise rejeitada');
    const lower = msg.toLowerCase();
    const category: AppHealthIssue['category'] = lower.includes('.zip') || lower.includes('jszip')
      ? 'zip'
      : lower.includes('indexeddb') || lower.includes('quotaexceeded') || lower.includes('cache')
      ? 'storage'
      : lower.includes('serviceworker') || lower.includes('sw.js')
      ? 'sw'
      : 'rejection';
    recordAppHealthIssue(category, msg, reason instanceof Error ? reason.stack : undefined);
  });

  // 4. Intercept console.error for Storage / Cache / IndexedDB / SW / ZIP failures via shared single wrapper
  try {
    const winAny = window as unknown as {
      __silenonConsoleErrorSubscribers?: Map<string, (args: unknown[]) => void>;
      __silenonConsoleErrorWrapped?: boolean;
    };
    if (!winAny.__silenonConsoleErrorSubscribers) {
      winAny.__silenonConsoleErrorSubscribers = new Map();
    }
    winAny.__silenonConsoleErrorSubscribers.set('debugMonitor', (args: unknown[]) => {
      try {
        const text = args
          .map((a) => (a instanceof Error ? `${a.message} ${a.stack || ''}` : String(a ?? '')))
          .join(' ');
        const lower = text.toLowerCase();
        if (
          lower.includes('indexeddb') ||
          lower.includes('cache') ||
          lower.includes('quotaexceeded') ||
          lower.includes('localstorage')
        ) {
          recordAppHealthIssue('storage', text.slice(0, 220), text);
        } else if (lower.includes('serviceworker') || lower.includes('sw.js')) {
          recordAppHealthIssue('sw', text.slice(0, 220), text);
        } else if (lower.includes('.zip') || lower.includes('jszip') || lower.includes('zipbank')) {
          recordAppHealthIssue('zip', text.slice(0, 220), text);
        }
      } catch {
        // Ignore
      }
    });

    if (!winAny.__silenonConsoleErrorWrapped) {
      winAny.__silenonConsoleErrorWrapped = true;
      const originalConsoleError = console.error.bind(console);
      console.error = (...args: unknown[]) => {
        originalConsoleError(...args);
        winAny.__silenonConsoleErrorSubscribers?.forEach((cb) => {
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

  if (import.meta.env.DEV) {
    enableNetworkDebugInterception();
  }
}

let networkInterceptionEnabled = false;

function enableNetworkDebugInterception(): void {
  if (typeof window === 'undefined' || networkInterceptionEnabled) return;
  networkInterceptionEnabled = true;

  // 5. Full Fetch Interceptor (All URLs, Masked Headers, Payload & Raw Response)
  if (typeof window.fetch === 'function') {
    const originalFetch = window.fetch.bind(window);
    const wrappedFetch: typeof window.fetch = async (
      input: RequestInfo | URL,
      init?: RequestInit
    ): Promise<Response> => {
    const urlStr =
      typeof input === 'string'
        ? input
        : input instanceof URL
        ? input.toString()
        : input instanceof Request
        ? input.url
        : String(input);

    const method = (
      init?.method ||
      (input instanceof Request ? input.method : 'GET')
    ).toUpperCase();

    const headerSource = init?.headers || (input instanceof Request ? input.headers : undefined);
    const reqHeaders = sanitizeHeaders(headerSource);

    let reqBodyPreview = '';
    if (typeof init?.body === 'string') {
      reqBodyPreview = sanitizeJsonTextPayload(init.body);
    } else if (init?.body instanceof FormData) {
      reqBodyPreview = '[FormData]';
    } else if (init?.body) {
      reqBodyPreview = `[Body ${Object.prototype.toString.call(init.body)}]`;
    }

    const entryId = `net_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const t0 = performance.now();
    const cleanShortUrl = sanitizeUrlSecrets(urlStr).replace(/^https?:\/\/[^/]+/i, '').slice(0, 60) || sanitizeUrlSecrets(urlStr).slice(0, 60);
    beginDebugOperation(entryId, `fetch ${method} ${cleanShortUrl}`);

    pushNetworkEntry({
      id: entryId,
      kind: 'fetch',
      timestamp: Date.now(),
      isoTime: new Date().toISOString(),
      url: sanitizeUrlSecrets(urlStr),
      method,
      status: 'PENDING',
      requestHeaders: reqHeaders,
      requestPayload: reqBodyPreview || undefined,
    });

    try {
      const response = await originalFetch(input, init);
      const latencyMs = Math.round(performance.now() - t0);
      endDebugOperation(entryId);

      updateNetworkEntry(entryId, (prev) => ({
        ...prev,
        status: response.status,
        latencyMs,
      }));

      // Read cloned text asynchronously without blocking caller
      const ctype = (response.headers.get('content-type') || '').toLowerCase();
      if (!ctype.includes('text/event-stream')) {
        response
          .clone()
          .text()
          .then((rawResp) => {
            updateNetworkEntry(entryId, (prev) => ({
              ...prev,
              responsePayload: sanitizeJsonTextPayload(rawResp),
            }));
          })
          .catch(() => {});
      } else {
        updateNetworkEntry(entryId, (prev) => ({
          ...prev,
          responsePayload: '[SSE Stream active]',
        }));
      }

      return response;
    } catch (err: any) {
      const latencyMs = Math.round(performance.now() - t0);
      endDebugOperation(entryId);
      updateNetworkEntry(entryId, (prev) => ({
        ...prev,
        status: 'ERR',
        latencyMs,
        error: err?.message || String(err),
      }));
      throw err;
    }
    };
    safeOverrideWindowProperty('fetch', wrappedFetch);
  }

  // 6. WebSocket Interceptor (Captures Gemini Live WS sessions + frames with secret masking)
  const NativeWebSocket = window.WebSocket;
  if (typeof NativeWebSocket === 'function') {
    const WrappedWebSocket = function (
      this: any,
      url: string | URL,
      protocols?: string | string[]
    ) {
      const rawUrl = String(url);
      const ws =
        protocols !== undefined
          ? new NativeWebSocket(rawUrl, protocols)
          : new NativeWebSocket(rawUrl);

      const entryId = `ws_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const t0 = performance.now();

      pushNetworkEntry({
        id: entryId,
        kind: 'websocket',
        timestamp: Date.now(),
        isoTime: new Date().toISOString(),
        url: sanitizeUrlSecrets(rawUrl),
        method: 'WS',
        status: 'CONNECTING',
        wsFrames: [],
      });

      const appendFrame = (direction: 'out' | 'in' | 'event', preview: string) => {
        updateNetworkEntry(entryId, (prev) => {
          const nextFrames = [
            ...(prev.wsFrames || []),
            { direction, isoTime: new Date().toISOString().slice(11, 23), preview },
          ].slice(-MAX_WS_FRAMES_PER_SOCKET);
          return {
            ...prev,
            latencyMs: Math.round(performance.now() - t0),
            wsFrames: nextFrames,
          };
        });
      };

      const originalSend = ws.send.bind(ws);
      ws.send = (data: string | ArrayBufferLike | Blob | ArrayBufferView) => {
        if (typeof data === 'string') {
          appendFrame('out', sanitizeJsonTextPayload(data, 2000));
        } else {
          appendFrame('out', `[Binary frame]`);
        }
        return originalSend(data);
      };

      ws.addEventListener('open', () => {
        updateNetworkEntry(entryId, (prev) => ({
          ...prev,
          status: 'OPEN',
          latencyMs: Math.round(performance.now() - t0),
        }));
        appendFrame('event', 'WebSocket OPEN');
      });

      ws.addEventListener('message', (event) => {
        if (typeof event.data === 'string') {
          appendFrame('in', sanitizeJsonTextPayload(event.data, 2000));
        } else if (event.data instanceof Blob) {
          event.data
            .text()
            .then((txt) => appendFrame('in', sanitizeJsonTextPayload(txt, 2000)))
            .catch(() => appendFrame('in', `[Blob ${event.data.size}B]`));
        } else {
          appendFrame('in', `[Binary message]`);
        }
      });

      ws.addEventListener('error', () => {
        updateNetworkEntry(entryId, (prev) => ({
          ...prev,
          status: 'WS_ERROR',
          error: 'WebSocket connection error',
        }));
        appendFrame('event', 'WebSocket ERROR');
      });

      ws.addEventListener('close', (ev) => {
        updateNetworkEntry(entryId, (prev) => ({
          ...prev,
          status: `CLOSED (${ev.code})`,
          latencyMs: Math.round(performance.now() - t0),
        }));
        appendFrame('event', `WebSocket CLOSED code=${ev.code} reason=${ev.reason || 'none'}`);
      });

      return ws;
    } as unknown as typeof WebSocket;

    WrappedWebSocket.prototype = NativeWebSocket.prototype;
    (WrappedWebSocket as any).CONNECTING = NativeWebSocket.CONNECTING;
    (WrappedWebSocket as any).OPEN = NativeWebSocket.OPEN;
    (WrappedWebSocket as any).CLOSING = NativeWebSocket.CLOSING;
    (WrappedWebSocket as any).CLOSED = NativeWebSocket.CLOSED;
    safeOverrideWindowProperty('WebSocket', WrappedWebSocket);
  }
}

export function enableAdminDebugCapture(): void {
  initDebugMonitor();
  enableNetworkDebugInterception();
}

export function getDebugMonitorSnapshot(): DebugMonitorSnapshot {
  const activeOperations: DebugActiveOperation[] = [];
  monitorState.activeOperations.forEach((val, id) => {
    activeOperations.push({ id, label: val.label, startedAt: val.startedAt });
  });
  return {
    fps: monitorState.fps,
    avgFrameMs: monitorState.avgFrameMs,
    droppedFrames: monitorState.droppedFrames,
    longTaskCount: monitorState.longTaskCount,
    totalFreezeMs: monitorState.totalFreezeMs,
    currentViewContext: inferViewContextFromDom(),
    lastInteraction: monitorState.lastInteraction ? { ...monitorState.lastInteraction } : null,
    activeOperations,
    healthIssues: [...monitorState.healthIssues],
    networkEntries: [...monitorState.networkEntries],
  };
}

export function subscribeDebugMonitor(listener: () => void): () => void {
  monitorState.listeners.add(listener);
  return () => {
    monitorState.listeners.delete(listener);
  };
}

export function clearDebugMonitorLogs(): void {
  monitorState.droppedFrames = 0;
  monitorState.longTaskCount = 0;
  monitorState.totalFreezeMs = 0;
  monitorState.healthIssues = [];
  monitorState.networkEntries = [];
  notifyListeners();
}
