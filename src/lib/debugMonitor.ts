export interface AppHealthIssue {
  id: string;
  timestamp: number;
  isoTime: string;
  category: 'error' | 'rejection' | 'freeze' | 'storage' | 'zip' | 'sw';
  message: string;
  detail?: string;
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
  healthIssues: [],
  networkEntries: [],
  listeners: new Set(),
};

function notifyListeners() {
  for (const listener of monitorState.listeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors
    }
  }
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
  let formatted = raw;
  try {
    if (formatted.trim().startsWith('{') || formatted.trim().startsWith('[')) {
      const parsed = JSON.parse(formatted);
      const redactDeep = (obj: any): any => {
        if (!obj || typeof obj !== 'object') return obj;
        if (Array.isArray(obj)) return obj.map(redactDeep);
        const clone: Record<string, any> = {};
        for (const [k, v] of Object.entries(obj)) {
          const lk = k.toLowerCase();
          if ((lk === 'apikey' || lk === 'api_key' || lk === 'token') && typeof v === 'string') {
            clone[k] = maskSecretValue(v);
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
  detail?: string
): void {
  const entry: AppHealthIssue = {
    id: `health_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: Date.now(),
    isoTime: new Date().toISOString(),
    category,
    message: String(message || 'Falha desconhecida'),
    detail: detail ? String(detail).slice(0, 2000) : undefined,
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

export function initDebugMonitor(): void {
  if (typeof window === 'undefined' || monitorState.initialized) return;
  monitorState.initialized = true;

  // 1. Live FPS & Dropped Frames via rAF
  let frameCount = 0;
  let windowStart = performance.now();
  let lastFrameTime = windowStart;
  let frameDeltasSum = 0;

  const tickFps = (now: number) => {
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
    window.requestAnimationFrame(tickFps);
  };
  window.requestAnimationFrame(tickFps);

  // 2. UI Freezes via PerformanceObserver ('longtask')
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
                recordAppHealthIssue(
                  'freeze',
                  `Travamento de UI (LongTask ${dur}ms)`,
                  `entry=${entry.name || 'self'} startTime=${Math.round(entry.startTime)}ms`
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

  // 4. Intercept console.error for Storage / Cache / IndexedDB / SW / ZIP failures
  const originalConsoleError = console.error.bind(console);
  console.error = (...args: any[]) => {
    originalConsoleError(...args);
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
  };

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

export function getDebugMonitorSnapshot(): DebugMonitorSnapshot {
  return {
    fps: monitorState.fps,
    avgFrameMs: monitorState.avgFrameMs,
    droppedFrames: monitorState.droppedFrames,
    longTaskCount: monitorState.longTaskCount,
    totalFreezeMs: monitorState.totalFreezeMs,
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
