import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import {
  GoogleGenAI,
  GenerateContentResponse,
  ThinkingLevel,
} from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

interface IncomingAIMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface IncomingAIAttachment {
  mimeType: string;
  data: string;
  name?: string;
}

interface GeminiAttemptLog {
  model: string;
  thinkingLevel?: string;
  status?: number;
  finishReason?: string;
  error?: string;
  durationMs: number;
}

function createByokGenAIClient(clientApiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: clientApiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractClientByokKey(req: express.Request): string {
  const headerVal = req.headers['x-gemini-api-key'];
  const fromHeader = Array.isArray(headerVal) ? headerVal[0] : headerVal;
  const fromBody = typeof req.body?.apiKey === 'string' ? req.body.apiKey : '';
  return String(fromHeader || fromBody || '').trim();
}

function normalizeGeminiModelName(requestedModel?: string): string {
  const raw = (requestedModel || '').trim();
  if (!raw) return 'gemini-3.5-flash-lite';
  if (raw === 'gemini-4-hydrogen') {
    return 'gemini-4-hydrogen';
  }
  if (raw === 'gemini-3.5-flash-lite' || raw === 'gemini-3.5-flash') {
    return 'gemini-3.5-flash-lite';
  }
  if (raw === 'gemini-3.1-flash-lite' || raw === 'gemini-2.5-flash-lite') {
    return 'gemini-3.1-flash-lite';
  }
  if (raw === 'gemini-3.6-flash') {
    return 'gemini-3.6-flash';
  }
  if (
    raw === 'gemini-3.8-flash' ||
    raw === 'gemini-flash-latest' ||
    raw === 'gemini-2.5-flash' ||
    raw === 'gemini-2.0-flash'
  ) {
    return 'gemini-3.8-flash';
  }
  return raw;
}

const PER_ATTEMPT_SDK_TIMEOUT_MS = 25000;

function resolveThinkingLevelEnum(rawLevel?: string): ThinkingLevel | undefined {
  if (!rawLevel) return undefined;
  const upper = String(rawLevel).trim().toUpperCase();
  if (upper === 'HIGH') return ThinkingLevel.HIGH;
  if (upper === 'MEDIUM') return ThinkingLevel.MEDIUM;
  if (upper === 'LOW') return ThinkingLevel.LOW;
  if (upper === 'MINIMAL') return ThinkingLevel.MINIMAL;
  return undefined;
}

function isModelNotFoundOrUnsupportedError(err: any): boolean {
  const status = err?.status;
  const msg = String(err?.message || '').toLowerCase();
  return (
    status === 404 ||
    msg.includes('404') ||
    msg.includes('not_found') ||
    msg.includes('not found') ||
    msg.includes('is not supported') ||
    msg.includes('does not exist')
  );
}

function isThinkingRejectedError(err: any): boolean {
  const status = err?.status;
  const msg = String(err?.message || '').toLowerCase();
  return (
    status === 400 ||
    msg.includes('thinking') ||
    msg.includes('invalid_argument') ||
    msg.includes('invalid argument') ||
    msg.includes('unknown name')
  );
}

function isAttemptTimeoutError(err: any): boolean {
  return Boolean(err?.isAttemptTimeout) || String(err?.message || '').includes('SDK_ATTEMPT_TIMEOUT');
}

function callWithAttemptTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number = PER_ATTEMPT_SDK_TIMEOUT_MS,
  options?: { signal?: AbortSignal; onTimeout?: () => void }
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const signal = options?.signal;
    if (signal?.aborted) {
      const abortErr: any = new Error('Requisição cancelada pelo cliente.');
      abortErr.name = 'AbortError';
      abortErr.isClientAbort = true;
      reject(abortErr);
      return;
    }

    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      if (signal && onAbort) {
        signal.removeEventListener('abort', onAbort);
      }
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      const abortErr: any = new Error('Requisição cancelada pelo cliente.');
      abortErr.name = 'AbortError';
      abortErr.isClientAbort = true;
      reject(abortErr);
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        options?.onTimeout?.();
      } catch {
        // Ignore abort callback errors
      }
      const timeoutErr: any = new Error(
        `SDK_ATTEMPT_TIMEOUT: Tentativa excedeu ${Math.round(timeoutMs / 1000)}s (${timeoutMs}ms).`
      );
      timeoutErr.status = 504;
      timeoutErr.isAttemptTimeout = true;
      reject(timeoutErr);
    }, timeoutMs);

    promise
      .then((val) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(val);
      })
      .catch((err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      });
  });
}

function buildGeminiContentsAndSystemInstruction(
  messages: IncomingAIMessage[],
  attachments?: IncomingAIAttachment[]
) {
  const safeMessages = Array.isArray(messages) ? messages : [];
  const systemMessages = safeMessages.filter((m) => m && m.role === 'system' && m.content);
  const chatMessages = safeMessages.filter((m) => m && m.role !== 'system' && m.content);

  let baseSystemInstruction =
    systemMessages.length > 0
      ? systemMessages.map((s) => String(s.content || '')).join('\n\n')
      : '';

  const priorMessages = chatMessages.length > 1 ? chatMessages.slice(0, -1) : [];
  if (priorMessages.length > 0) {
    const transcriptLines = priorMessages.map((m) => {
      const speakerLabel = m.role === 'assistant' ? '[STRIVE]' : '[ESTUDANTE]';
      return `${speakerLabel} ${String(m.content || '').trim()}`;
    });
    const transcriptBlock = `\n\nHISTÓRICO CRONOLÓGICO DESTA CONVERSA (USE OS HORÁRIOS ABAIXO SE O ALUNO PERGUNTAR QUANDO ENVIOU A PRIMEIRA MENSAGEM OU MENSAGENS ANTERIORES):\n${transcriptLines.join('\n\n')}`;
    baseSystemInstruction = baseSystemInstruction
      ? `${baseSystemInstruction}${transcriptBlock}`
      : transcriptBlock.trim();
  }

  const lastMessage = chatMessages.length > 0 ? chatMessages[chatMessages.length - 1] : null;
  const rawLastUserText = lastMessage ? String(lastMessage.content || '') : '';
  const cleanLastUserText = rawLastUserText
    .replace(/^\[Horário da mensagem:[^\]]*\]\s*/i, '')
    .trim();

  const parts: Array<Record<string, any>> = [];
  if (Array.isArray(attachments)) {
    for (const att of attachments) {
      if (att && typeof att.mimeType === 'string' && typeof att.data === 'string') {
        const cleanData = att.data.replace(/^data:[^;]+;base64,/i, '').trim();
        if (cleanData) {
          parts.push({
            inlineData: {
              mimeType: att.mimeType.trim(),
              data: cleanData,
            },
          });
        }
      }
    }
  }

  parts.push({
    text: cleanLastUserText || rawLastUserText.trim() || baseSystemInstruction || 'Olá',
  });

  const contents = [
    {
      role: 'user',
      parts,
    },
  ];

  return {
    contents,
    systemInstruction: baseSystemInstruction || undefined,
  };
}

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

function getClientIp(req: express.Request): string {
  return String(req.ip || req.socket?.remoteAddress || 'unknown').trim().slice(0, 128);
}

function createMemoryRateLimiter(options: { windowMs: number; max: number }) {
  const buckets = new Map<string, RateLimitBucket>();
  const cleanupIntervalMs = Math.max(30_000, Math.min(options.windowMs, 5 * 60_000));

  const sweepExpired = (now: number) => {
    for (const [key, entry] of buckets.entries()) {
      if (entry.resetAt <= now) {
        buckets.delete(key);
      }
    }
  };

  const cleanupTimer = setInterval(() => {
    sweepExpired(Date.now());
  }, cleanupIntervalMs);
  if (typeof cleanupTimer.unref === 'function') {
    cleanupTimer.unref();
  }

  return function checkRateLimit(ip: string): { allowed: boolean; retryAfterSec: number } {
    const now = Date.now();
    if (buckets.size > 5000) {
      sweepExpired(now);
    }

    const existing = buckets.get(ip);
    if (!existing || existing.resetAt <= now) {
      buckets.set(ip, { count: 1, resetAt: now + options.windowMs });
      return { allowed: true, retryAfterSec: 0 };
    }

    if (existing.count >= options.max) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      return { allowed: false, retryAfterSec };
    }

    existing.count += 1;
    return { allowed: true, retryAfterSec: 0 };
  };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  const aiJsonParser = express.json({ limit: '16mb' });
  app.use(['/api/gemini', '/api/groq'], aiJsonParser);
  app.use(express.json({ limit: '1mb' }));
  app.use(express.text({ type: 'text/plain', limit: '2mb' }));

  const reportRateLimiter = createMemoryRateLimiter({ windowMs: 10 * 60_000, max: 5 });
  const telemetryRateLimiter = createMemoryRateLimiter({ windowMs: 60_000, max: 40 });

  const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
  const readFirebaseAppletConfig = (): {
    projectId: string;
    firestoreDatabaseId: string;
    apiKey: string;
  } | null => {
    try {
      if (!fs.existsSync(firebaseConfigPath)) return null;
      const raw = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8'));
      const projectId = String(raw?.projectId || '').trim();
      const firestoreDatabaseId = String(raw?.firestoreDatabaseId || '(default)').trim();
      const apiKey = String(raw?.apiKey || '').trim();
      if (!projectId || !apiKey) return null;
      return { projectId, firestoreDatabaseId, apiKey };
    } catch {
      return null;
    }
  };

  const toFirestoreRestFields = (obj: Record<string, any>): Record<string, any> => {
    const fields: Record<string, any> = {};
    for (const [key, val] of Object.entries(obj)) {
      if (val === undefined) continue;
      if (val === null) {
        fields[key] = { nullValue: null };
      } else if (typeof val === 'boolean') {
        fields[key] = { booleanValue: val };
      } else if (typeof val === 'number' && Number.isFinite(val)) {
        fields[key] = Number.isInteger(val)
          ? { integerValue: String(val) }
          : { doubleValue: val };
      } else if (typeof val === 'string') {
        fields[key] = { stringValue: val };
      }
    }
    return fields;
  };

  // First-party telemetry ingestion fallback & sendBeacon receiver (forwards to Firestore REST API)
  app.post('/api/telemetry/ingest', async (req, res) => {
    try {
      const rateLimit = telemetryRateLimiter(getClientIp(req));
      if (!rateLimit.allowed) {
        res.status(200).json({ status: 'rate_limited' });
        return;
      }

      const fbCfg = readFirebaseAppletConfig();
      if (!fbCfg) {
        res.status(200).json({ status: 'skipped' });
        return;
      }

      let payload: any = req.body;
      if (typeof payload === 'string') {
        try {
          payload = JSON.parse(payload);
        } catch {
          payload = {};
        }
      }
      if (!payload || typeof payload !== 'object') {
        res.status(200).json({ status: 'empty' });
        return;
      }

      const baseDocPath = `projects/${fbCfg.projectId}/databases/${fbCfg.firestoreDatabaseId}/documents`;
      const commitUrl = `https://firestore.googleapis.com/v1/${baseDocPath}:commit?key=${encodeURIComponent(
        fbCfg.apiKey
      )}`;

      const writes: any[] = [];

      // 1. Optional session upsert
      const s = payload.session;
      if (s && typeof s === 'object' && typeof s.sessionId === 'string' && s.sessionId.trim()) {
        const cleanSession = {
          sessionId: String(s.sessionId).slice(0, 128),
          visitorId: String(s.visitorId || 'vis_anon').slice(0, 128),
          uid: 'anon',
          email: '',
          displayName: 'Anônimo',
          provider: 'local',
          userHash: String(s.userHash || 'anon').slice(0, 32),
          appVersion: String(s.appVersion || '1.7.8').slice(0, 32),
          deviceType: s.deviceType === 'mobile' ? 'mobile' : 'desktop',
          isPwa: Boolean(s.isPwa),
          online: Boolean(s.online),
          startedAt:
            typeof s.startedAt === 'number' && s.startedAt > 0 ? Math.floor(s.startedAt) : Date.now(),
          lastSeenAt:
            typeof s.lastSeenAt === 'number' && s.lastSeenAt > 0 ? Math.floor(s.lastSeenAt) : Date.now(),
          dateKey:
            typeof s.dateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.dateKey)
              ? s.dateKey
              : new Date().toISOString().slice(0, 10),
          userAgent: String(s.userAgent || req.headers['user-agent'] || '').slice(0, 300),
          path: String(s.path || '/').slice(0, 120),
        };
        writes.push({
          update: {
            name: `${baseDocPath}/telemetry_sessions/${encodeURIComponent(cleanSession.sessionId)}`,
            fields: toFirestoreRestFields(cleanSession),
          },
        });
      }

      // 2. Queued events + daily increments
      const rawEvents = Array.isArray(payload.events)
        ? payload.events.slice(0, 40)
        : payload.event && typeof payload.event === 'object'
        ? [payload.event]
        : [];

      const dailyAggByDate: Record<
        string,
        {
          lastEventAt: number;
          increments: Record<string, number>;
        }
      > = {};

      const allowedTypes = new Set([
        'app_open',
        'google_login',
        'question_answered',
        'simulado_completed',
        'quat_used',
        'strive_used',
        'mode_view',
        'ai_model_error',
        'feature_used',
        'app_crash',
      ]);

      for (const ev of rawEvents) {
        if (!ev || typeof ev !== 'object') continue;
        const eventId = String(ev.eventId || '').trim().slice(0, 128);
        const type = String(ev.type || '').trim();
        if (!eventId || !allowedTypes.has(type)) continue;

        const createdAt =
          typeof ev.createdAt === 'number' && ev.createdAt > 0 ? Math.floor(ev.createdAt) : Date.now();
        const dateKey =
          typeof ev.dateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(ev.dateKey)
            ? ev.dateKey
            : new Date(createdAt).toISOString().slice(0, 10);

        const cleanEvent = {
          eventId,
          type,
          sessionId: String(ev.sessionId || s?.sessionId || 'ses_anon').slice(0, 128),
          visitorId: String(ev.visitorId || s?.visitorId || 'vis_anon').slice(0, 128),
          uid: 'anon',
          email: '',
          provider: 'local',
          userHash: String(ev.userHash || s?.userHash || 'anon').slice(0, 32),
          detail: String(ev.detail || '').slice(0, 240),
          createdAt,
          dateKey,
        };

        writes.push({
          update: {
            name: `${baseDocPath}/telemetry_events/${encodeURIComponent(cleanEvent.eventId)}`,
            fields: toFirestoreRestFields(cleanEvent),
          },
          currentDocument: { exists: false },
        });

        if (!dailyAggByDate[dateKey]) {
          dailyAggByDate[dateKey] = { lastEventAt: createdAt, increments: {} };
        }
        if (createdAt > dailyAggByDate[dateKey].lastEventAt) {
          dailyAggByDate[dateKey].lastEventAt = createdAt;
        }
        const counterField =
          type === 'app_open'
            ? 'appOpens'
            : type === 'google_login'
            ? 'googleLogins'
            : type === 'question_answered'
            ? 'questionsAnswered'
            : type === 'simulado_completed'
            ? 'simuladosCompleted'
            : type === 'quat_used'
            ? 'quatUses'
            : type === 'strive_used'
            ? 'striveUses'
            : '';
        if (counterField) {
          dailyAggByDate[dateKey].increments[counterField] =
            (dailyAggByDate[dateKey].increments[counterField] || 0) + 1;
        }
      }

      for (const [dateKey, agg] of Object.entries(dailyAggByDate)) {
        const docName = `${baseDocPath}/telemetry_daily/${encodeURIComponent(dateKey)}`;
        writes.push({
          update: {
            name: docName,
            fields: toFirestoreRestFields({
              dateKey,
              lastEventAt: agg.lastEventAt,
            }),
          },
          updateMask: { fieldPaths: ['dateKey', 'lastEventAt'] },
        });
        const fieldTransforms = Object.entries(agg.increments).map(([fieldPath, count]) => ({
          fieldPath,
          increment: { integerValue: String(count) },
        }));
        if (fieldTransforms.length > 0) {
          writes.push({
            transform: {
              document: docName,
              fieldTransforms,
            },
          });
        }
      }

      if (writes.length > 0) {
        const commitResp = await fetch(commitUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ writes }),
        });
        if (!commitResp.ok) {
          res.status(502).json({ status: 'upstream_error', upstreamStatus: commitResp.status });
          return;
        }
      }

      res.status(200).json({ status: 'ok', count: writes.length });
    } catch {
      res.status(502).json({ status: 'error' });
    }
  });

  // Diagnostic report endpoint (development only)
  app.post('/api/diagnostic-report', (req, res) => {
    if (process.env.NODE_ENV === 'production') {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    try {
      const targetPath = path.resolve(__dirname, 'carousel-diagnostic.json');
      fs.writeFileSync(targetPath, JSON.stringify(req.body ?? {}, null, 2));
      res.status(200).json({ status: 'ok' });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || 'Failed to write diagnostic report' });
    }
  });

  // Isolated /report portal submission endpoint
  app.post('/api/report', async (req, res) => {
    try {
      const rateLimit = reportRateLimiter(getClientIp(req));
      if (!rateLimit.allowed) {
        res.setHeader('Retry-After', String(rateLimit.retryAfterSec));
        res.status(429).json({
          error: 'Muitos envios em pouco tempo. Tente novamente em alguns minutos.',
        });
        return;
      }

      const body = req.body ?? {};
      const reportEntry = {
        id: `rep_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        receivedAt: new Date().toISOString(),
        category: String(body.category || 'general').trim().slice(0, 40),
        rating: typeof body.rating === 'number' ? body.rating : undefined,
        subject: String(body.subject || '').trim().slice(0, 200),
        message: String(body.message || '').trim().slice(0, 4000),
        contactInfo: String(body.contactInfo || '').trim().slice(0, 200),
        theme: String(body.theme || '').trim().slice(0, 40),
        userAgent: String(body.userAgent || req.headers['user-agent'] || '').slice(0, 600),
      };

      const webhookUrl = (process.env.REPORT_WEBHOOK_URL || '').trim();
      if (webhookUrl) {
        try {
          await fetch(webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(reportEntry),
          });
        } catch {
          // Non-blocking webhook forwarding
        }
      }

      res.status(200).json({ status: 'ok', id: reportEntry.id });
    } catch (e: any) {
      res.status(500).json({ error: e?.message || 'Falha ao registrar envio.' });
    }
  });

  // Server-side Gemini Generate Content endpoint (Strict BYOK)
  app.post('/api/gemini/generate', async (req, res) => {
    const clientApiKey = extractClientByokKey(req);
    if (!clientApiKey) {
      res.status(401).json({
        error: 'Chave Gemini (BYOK) ausente. Configure suas chaves Gemini e Groq no aplicativo.',
      });
      return;
    }

    const { model, messages, attachments, jsonMode, thinkingLevel } = req.body || {};
    const resolvedModel = normalizeGeminiModelName(model);
    const { contents, systemInstruction } = buildGeminiContentsAndSystemInstruction(
      messages,
      attachments
    );
    const thinkingEnum = resolveThinkingLevelEnum(thinkingLevel);
    const attempts: GeminiAttemptLog[] = [];

    try {
      const ai = createByokGenAIClient(clientApiKey);
      const baseConfig: Record<string, any> = {
        ...(systemInstruction ? { systemInstruction } : {}),
        ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
      };
      delete baseConfig.maxOutputTokens;

      const extractFinishReason = (resp: GenerateContentResponse | null): string => {
        if (!resp) return 'NO_RESPONSE';
        const candidateReason = resp.candidates?.[0]?.finishReason;
        const blockReason = (resp as any)?.promptFeedback?.blockReason;
        return String(candidateReason || blockReason || 'UNKNOWN');
      };

      const extractResponseText = (resp: GenerateContentResponse | null): string => {
        if (!resp) return '';
        try {
          const direct = (resp.text || '').trim();
          if (direct) return direct;
        } catch {
          // Ignore getter errors if candidate has no text part
        }
        const parts = resp.candidates?.[0]?.content?.parts || [];
        const nonThoughtText = parts
          .filter((p: any) => typeof p?.text === 'string' && !p?.thought)
          .map((p: any) => p.text)
          .join('')
          .trim();
        if (nonThoughtText) return nonThoughtText;

        const anyPartText = parts
          .filter((p: any) => typeof p?.text === 'string')
          .map((p: any) => p.text)
          .join('')
          .trim();
        return anyPartText;
      };

      let response: GenerateContentResponse | null = null;
      let extractedText = '';
      let actualUpstreamModel = resolvedModel;
      let lastError: any = null;

      const isGemmaModel = resolvedModel.toLowerCase().startsWith('gemma-');
      const thinkingSequence: Array<ThinkingLevel | undefined> =
        isGemmaModel
          ? [undefined]
          : thinkingEnum === ThinkingLevel.HIGH
          ? [ThinkingLevel.HIGH, ThinkingLevel.LOW, undefined]
          : thinkingEnum
          ? [thinkingEnum, undefined]
          : [undefined];

      for (const currentThinking of thinkingSequence) {
        const tAttempt = Date.now();
        const thinkingLabel = currentThinking ? String(currentThinking) : 'NONE';
        try {
          const reqConfig: Record<string, any> = currentThinking
            ? {
                ...baseConfig,
                thinkingConfig: { thinkingLevel: currentThinking },
              }
            : { ...baseConfig };
          delete reqConfig.maxOutputTokens;

          let attemptContents = contents;
          if (isGemmaModel) {
            delete reqConfig.responseMimeType;
            if (reqConfig.systemInstruction) {
              const sysText = String(reqConfig.systemInstruction);
              delete reqConfig.systemInstruction;
              const firstParts = Array.isArray(contents?.[0]?.parts) ? contents[0].parts : [];
              attemptContents = [
                {
                  role: 'user',
                  parts: [{ text: `${sysText}\n\n` }, ...firstParts],
                },
              ];
            }
          }

          const attemptResp = await callWithAttemptTimeout(
            ai.models.generateContent({
              model: resolvedModel,
              contents: attemptContents,
              config: reqConfig,
            }),
            PER_ATTEMPT_SDK_TIMEOUT_MS
          );

          const finishReason = extractFinishReason(attemptResp);
          const attemptText = extractResponseText(attemptResp);

          if (attemptText) {
            response = attemptResp;
            extractedText = attemptText;
            actualUpstreamModel = resolvedModel;
            attempts.push({
              model: resolvedModel,
              thinkingLevel: thinkingLabel,
              status: 200,
              finishReason,
              durationMs: Date.now() - tAttempt,
            });
            break;
          } else {
            attempts.push({
              model: resolvedModel,
              thinkingLevel: thinkingLabel,
              status: 204,
              finishReason,
              error: `HTTP 204 | finishReason=${finishReason} (thinkingLevel=${thinkingLabel})`,
              durationMs: Date.now() - tAttempt,
            });
          }
        } catch (attemptErr: any) {
          lastError = attemptErr;
          const errStatus =
            typeof attemptErr?.status === 'number' ? attemptErr.status : 500;
          const rawErrMessage = attemptErr?.message || String(attemptErr);

          attempts.push({
            model: resolvedModel,
            thinkingLevel: thinkingLabel,
            status: errStatus,
            error: rawErrMessage,
            durationMs: Date.now() - tAttempt,
          });

          // Only abort immediately on invalid/unauthorized API key (401/403)
          if (errStatus === 401 || errStatus === 403) {
            throw attemptErr;
          }

          // If model does not exist or is unsupported on this key, skip remaining thinking levels
          if (isModelNotFoundOrUnsupportedError(attemptErr)) {
            break;
          }

          // Only retry without thinkingConfig on the same model if the error was an invalid thinking argument (400).
          // On timeout, 429, 502, 503, 504, break immediately so the cascade advances to the next model.
          if (currentThinking && isThinkingRejectedError(attemptErr)) {
            continue;
          }
          break;
        }
      }

      if (!response && lastError) {
        throw lastError;
      }

      const text = extractedText || extractResponseText(response);
      if (!text) {
        const lastAttemptStatus =
          attempts.length > 0 && typeof attempts[attempts.length - 1].status === 'number'
            ? attempts[attempts.length - 1].status!
            : 502;
        const rawAttemptErrors = attempts
          .map((a) => `${a.model}[${a.thinkingLevel || 'NONE'}]: HTTP ${a.status ?? 502} ${a.error || a.finishReason || ''}`)
          .join(' ; ');
        res.status(lastAttemptStatus >= 400 ? lastAttemptStatus : 502).json({
          error: rawAttemptErrors || `HTTP 502 | Gemini [${resolvedModel}] sem conteúdo retornado.`,
          rawStatus: lastAttemptStatus >= 400 ? lastAttemptStatus : 502,
          debugMeta: {
            requestedModel: model,
            resolvedModel,
            actualUpstreamModel,
            attempts,
          },
        });
        return;
      }

      res.status(200).json({
        text,
        modelUsed: actualUpstreamModel || resolvedModel,
        upstreamModelUsed: actualUpstreamModel,
        debugMeta: {
          requestedModel: model,
          resolvedModel,
          actualUpstreamModel,
          attempts,
        },
      });
    } catch (err: any) {
      const status = typeof err?.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 500;
      const rawMessage = err?.message || String(err) || 'Erro interno na API Gemini.';
      res.status(status).json({
        error: `HTTP ${status} | ${rawMessage}`,
        rawStatus: status,
        rawError: rawMessage,
        debugMeta: {
          requestedModel: model,
          resolvedModel,
          attempts,
        },
      });
    }
  });

  // Server-side Groq Chat Completions endpoint (Strict BYOK)
  app.post('/api/groq/chat', async (req, res) => {
    const headerGroqKey = req.headers['x-groq-api-key'];
    const authHeader = req.headers['authorization'];
    const fromHeader = Array.isArray(headerGroqKey) ? headerGroqKey[0] : headerGroqKey;
    const fromAuth =
      typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7)
        : '';
    const fromBody = typeof req.body?.apiKey === 'string' ? req.body.apiKey : '';
    const clientGroqKey = String(fromHeader || fromAuth || fromBody || '').trim();

    if (!clientGroqKey) {
      res.status(401).json({
        error: 'Chave Groq (BYOK) ausente.',
      });
      return;
    }

    const { model, messages, jsonMode, temperature } = req.body || {};
    const targetModel =
      typeof model === 'string' && model.trim() ? model.trim() : 'openai/gpt-oss-120b';
    const bodyPayload: Record<string, unknown> = {
      model: targetModel,
      messages: Array.isArray(messages) ? messages : [],
      temperature: typeof temperature === 'number' ? temperature : 0.45,
    };
    if (jsonMode) {
      bodyPayload.response_format = { type: 'json_object' };
    }

    try {
      const upstreamResp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${clientGroqKey}`,
        },
        body: JSON.stringify(bodyPayload),
      });

      if (!upstreamResp.ok) {
        const errText = await upstreamResp.text().catch(() => '');
        res.status(upstreamResp.status).json({
          error: `Groq [${targetModel}] HTTP ${upstreamResp.status}: ${errText}`,
          status: upstreamResp.status,
        });
        return;
      }

      const data: any = await upstreamResp.json();
      const text: string = data?.choices?.[0]?.message?.content || '';
      if (!text) {
        res.status(502).json({
          error: `Groq [${targetModel}] retornou resposta vazia.`,
        });
        return;
      }

      res.status(200).json({
        text,
        modelUsed: data?.model || targetModel,
        status: upstreamResp.status,
      });
    } catch (err: any) {
      const status =
        typeof err?.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 500;
      res.status(status).json({
        error: err?.message || String(err) || 'Erro interno ao chamar Groq.',
      });
    }
  });

  // Ephemeral Auth Token endpoint for Gemini Live API WebSocket sessions (Strict BYOK)
  app.post('/api/gemini/live-token', async (req, res) => {
    const clientApiKey = extractClientByokKey(req);
    if (!clientApiKey) {
      res.status(401).json({
        error: 'Chave Gemini (BYOK) ausente para gerar token efêmero da Live API.',
      });
      return;
    }

    try {
      const ai = new GoogleGenAI({
        apiKey: clientApiKey,
        httpOptions: {
          apiVersion: 'v1beta',
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });
      const authToken = await ai.authTokens.create({
        config: {
          uses: 1,
          httpOptions: { apiVersion: 'v1beta' },
        },
      });
      if (!authToken?.name) {
        res.status(502).json({
          error: 'Gemini AuthTokens retornou token vazio.',
        });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        token: authToken.name,
        hasClientByokKey: Boolean(clientApiKey),
      });
    } catch (err: any) {
      const status = typeof err?.status === 'number' && err.status >= 400 ? err.status : 502;
      res.status(status).json({
        error: err?.message || 'Erro ao gerar token efêmero para Gemini Live API.',
      });
    }
  });

  // Server-side Gemini Streaming endpoint (SSE, Strict BYOK)
  app.post('/api/gemini/stream', async (req, res) => {
    const clientApiKey = extractClientByokKey(req);
    if (!clientApiKey) {
      res.status(401).json({
        error: 'Chave Gemini (BYOK) ausente. Configure suas chaves Gemini e Groq no aplicativo.',
      });
      return;
    }

    const { model, messages, attachments, jsonMode, thinkingLevel } = req.body || {};
    const resolvedModel = normalizeGeminiModelName(model);
    const { contents, systemInstruction } = buildGeminiContentsAndSystemInstruction(
      messages,
      attachments
    );
    const thinkingEnum = resolveThinkingLevelEnum(thinkingLevel);
    const isGemmaModel = resolvedModel.toLowerCase().startsWith('gemma-');
    const thinkingSequence: Array<ThinkingLevel | undefined> =
      isGemmaModel
        ? [undefined]
        : thinkingEnum
        ? [thinkingEnum, undefined]
        : [undefined];

    const attempts: GeminiAttemptLog[] = [];

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof (res as any).flushHeaders === 'function') {
      (res as any).flushHeaders();
    }

    const streamAbortController = new AbortController();
    let clientDisconnected = false;
    const handleClientClose = () => {
      if (!res.writableEnded) {
        clientDisconnected = true;
        streamAbortController.abort();
      }
    };
    req.on('close', handleClientClose);

    const safeWriteSse = (payload: string) => {
      if (clientDisconnected || streamAbortController.signal.aborted || res.writableEnded) {
        return false;
      }
      res.write(payload);
      return true;
    };

    const safeEndSse = () => {
      if (!res.writableEnded) {
        res.end();
      }
    };

    const flushStream = () => {
      if (
        !clientDisconnected &&
        !res.writableEnded &&
        typeof (res as any).flush === 'function'
      ) {
        (res as any).flush();
      }
    };

    try {
      const ai = createByokGenAIClient(clientApiKey);
      const baseConfig: Record<string, any> = {
        ...(systemInstruction ? { systemInstruction } : {}),
        ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
      };
      delete baseConfig.maxOutputTokens;

      let streamResponse: AsyncGenerator<GenerateContentResponse, any, unknown> | null = null;
      let chosenThinkingLabel = 'NONE';
      let tAttemptStart = Date.now();
      let lastOpenError: any = null;

      for (const currentThinking of thinkingSequence) {
        if (clientDisconnected || streamAbortController.signal.aborted) {
          break;
        }
        tAttemptStart = Date.now();
        chosenThinkingLabel = currentThinking ? String(currentThinking) : 'NONE';
        const attemptAbortController = new AbortController();
        const forwardStreamAbort = () => attemptAbortController.abort();
        streamAbortController.signal.addEventListener('abort', forwardStreamAbort, { once: true });

        try {
          const reqConfig: Record<string, any> = currentThinking
            ? {
                ...baseConfig,
                abortSignal: attemptAbortController.signal,
                thinkingConfig: {
                  thinkingLevel: currentThinking,
                  includeThoughts: true,
                },
              }
            : {
                ...baseConfig,
                abortSignal: attemptAbortController.signal,
              };
          delete reqConfig.maxOutputTokens;

          let attemptContents = contents;
          if (isGemmaModel) {
            delete reqConfig.responseMimeType;
            if (reqConfig.systemInstruction) {
              const sysText = String(reqConfig.systemInstruction);
              delete reqConfig.systemInstruction;
              const firstParts = Array.isArray(contents?.[0]?.parts) ? contents[0].parts : [];
              attemptContents = [
                {
                  role: 'user',
                  parts: [{ text: `${sysText}\n\n` }, ...firstParts],
                },
              ];
            }
          }

          streamResponse = await callWithAttemptTimeout(
            ai.models.generateContentStream({
              model: resolvedModel,
              contents: attemptContents,
              config: reqConfig,
            }),
            PER_ATTEMPT_SDK_TIMEOUT_MS,
            {
              signal: streamAbortController.signal,
              onTimeout: () => attemptAbortController.abort(),
            }
          );
          break;
        } catch (openErr: any) {
          streamAbortController.signal.removeEventListener('abort', forwardStreamAbort);
          if (clientDisconnected || streamAbortController.signal.aborted || openErr?.isClientAbort) {
            break;
          }
          lastOpenError = openErr;
          const errStatus = typeof openErr?.status === 'number' ? openErr.status : 500;
          const rawErrMessage = openErr?.message || String(openErr);
          attempts.push({
            model: resolvedModel,
            thinkingLevel: chosenThinkingLabel,
            status: errStatus,
            error: rawErrMessage,
            durationMs: Date.now() - tAttemptStart,
          });

          if (currentThinking && isThinkingRejectedError(openErr)) {
            continue;
          }
          break;
        }
      }

      if (clientDisconnected || streamAbortController.signal.aborted) {
        safeEndSse();
        return;
      }

      if (!streamResponse) {
        const errStatus =
          typeof lastOpenError?.status === 'number' &&
          lastOpenError.status >= 400 &&
          lastOpenError.status < 600
            ? lastOpenError.status
            : 502;
        const rawErrMessage =
          lastOpenError?.message || String(lastOpenError) || 'Erro ao iniciar stream do Gemini.';
        safeWriteSse(
          `data: ${JSON.stringify({
            error: `HTTP ${errStatus} | Gemini [${resolvedModel}]: ${rawErrMessage}`,
            rawError: rawErrMessage,
            status: errStatus,
            attempts,
          })}\n\n`
        );
        safeWriteSse('data: [DONE]\n\n');
        safeEndSse();
        return;
      }

      let totalVisibleText = '';
      let lastFinishReason = 'STOP';

      for await (const chunk of streamResponse) {
        if (clientDisconnected || streamAbortController.signal.aborted || res.writableEnded) {
          break;
        }
        const c = chunk as GenerateContentResponse;
        const candReason = c.candidates?.[0]?.finishReason;
        if (candReason) {
          lastFinishReason = String(candReason);
        }

        const parts = (c.candidates?.[0]?.content?.parts || []) as any[];
        let visibleChunkText = '';
        let hasThoughtWithoutText = false;

        if (parts.length > 0) {
          for (const p of parts) {
            if (p?.thought) {
              if (typeof p?.text === 'string') {
                safeWriteSse(
                  `data: ${JSON.stringify({
                    thought: true,
                    thoughtText: p.text,
                    phase: 'thinking',
                    modelUsed: resolvedModel,
                    upstreamModelUsed: resolvedModel,
                  })}\n\n`
                );
                flushStream();
              } else {
                hasThoughtWithoutText = true;
              }
            } else if (typeof p?.text === 'string' && p.text.length > 0) {
              visibleChunkText += p.text;
            }
          }
        } else {
          try {
            const direct = c.text || '';
            if (direct) {
              visibleChunkText = direct;
            }
          } catch {
            // Ignore getter error when chunk has no text part
          }
        }

        if (hasThoughtWithoutText && !visibleChunkText) {
          safeWriteSse(
            `data: ${JSON.stringify({
              thought: true,
              phase: 'thinking',
              modelUsed: resolvedModel,
              upstreamModelUsed: resolvedModel,
            })}\n\n`
          );
          flushStream();
        }

        if (visibleChunkText) {
          totalVisibleText += visibleChunkText;
          safeWriteSse(
            `data: ${JSON.stringify({
              text: visibleChunkText,
              phase: 'responding',
              modelUsed: resolvedModel,
              upstreamModelUsed: resolvedModel,
            })}\n\n`
          );
          flushStream();
        }
      }

      if (clientDisconnected || streamAbortController.signal.aborted || res.writableEnded) {
        safeEndSse();
        return;
      }

      if (!totalVisibleText.trim()) {
        attempts.push({
          model: resolvedModel,
          thinkingLevel: chosenThinkingLabel,
          status: 204,
          finishReason: lastFinishReason,
          error: `HTTP 204 | finishReason=${lastFinishReason} (thinkingLevel=${chosenThinkingLabel})`,
          durationMs: Date.now() - tAttemptStart,
        });
        safeWriteSse(
          `data: ${JSON.stringify({
            error: `HTTP 204 | Gemini [${resolvedModel}] encerrou stream sem texto visível (finishReason=${lastFinishReason}).`,
            rawError: `HTTP 204 | finishReason=${lastFinishReason}`,
            status: 502,
            attempts,
          })}\n\n`
        );
        safeWriteSse('data: [DONE]\n\n');
        safeEndSse();
        return;
      }

      attempts.push({
        model: resolvedModel,
        thinkingLevel: chosenThinkingLabel,
        status: 200,
        finishReason: lastFinishReason,
        durationMs: Date.now() - tAttemptStart,
      });

      safeWriteSse(
        `data: ${JSON.stringify({
          done: true,
          modelUsed: resolvedModel,
          upstreamModelUsed: resolvedModel,
          attempts,
        })}\n\n`
      );
      safeWriteSse('data: [DONE]\n\n');
      safeEndSse();
    } catch (err: any) {
      if (clientDisconnected || streamAbortController.signal.aborted || err?.isClientAbort) {
        safeEndSse();
        return;
      }
      const errStatus =
        typeof err?.status === 'number' && err.status >= 400 && err.status < 600
          ? err.status
          : 502;
      const rawMessage = err?.message || String(err) || 'Erro no stream do Gemini.';
      if (attempts.length === 0) {
        attempts.push({
          model: resolvedModel,
          thinkingLevel: thinkingEnum ? String(thinkingEnum) : 'NONE',
          status: errStatus,
          error: rawMessage,
          durationMs: 0,
        });
      }
      safeWriteSse(
        `data: ${JSON.stringify({
          error: `HTTP ${errStatus} | Gemini [${resolvedModel}]: ${rawMessage}`,
          rawError: rawMessage,
          status: errStatus,
          attempts,
        })}\n\n`
      );
      safeWriteSse('data: [DONE]\n\n');
      safeEndSse();
    } finally {
      req.off('close', handleClientClose);
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(
      '/assets',
      express.static(path.join(distPath, 'assets'), {
        maxAge: '1y',
        immutable: true,
        setHeaders: (res) => {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        },
      })
    );
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
