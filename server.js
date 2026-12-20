// server.ts
import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  GoogleGenAI,
  ThinkingLevel
} from "@google/genai";
var __filename = fileURLToPath(import.meta.url);
var __dirname = path.dirname(__filename);
function parseCliFlag(flagName) {
  const args = process.argv.slice(2);
  const prefix = `--${flagName}=`;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === `--${flagName}` && i + 1 < args.length) {
      return args[i + 1];
    }
    if (arg.startsWith(prefix)) {
      return arg.slice(prefix.length);
    }
  }
  return void 0;
}
var parsedCliPort = Number(parseCliFlag("port"));
var PORT = Number.isFinite(parsedCliPort) && parsedCliPort > 0 ? parsedCliPort : Number(process.env.PORT) || 3e3;
var HOST = parseCliFlag("host") || process.env.HOST || "0.0.0.0";
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function getErrorStatus(err) {
  if (!isRecord(err) && !(err instanceof Error)) return void 0;
  const candidate = err.status;
  return typeof candidate === "number" && Number.isFinite(candidate) ? candidate : void 0;
}
function getErrorMessage(err, fallback = "") {
  if (err instanceof Error && err.message) return err.message;
  if (isRecord(err) && typeof err.message === "string" && err.message) return err.message;
  if (typeof err === "string" && err) return err;
  return fallback || (err !== void 0 && err !== null ? String(err) : "");
}
function isClientAbortError(err) {
  if (!err || typeof err !== "object") return false;
  return Boolean(err.isClientAbort);
}
function createServerError(message, extra) {
  const err = new Error(message);
  if (extra?.name) err.name = extra.name;
  if (extra?.status !== void 0) err.status = extra.status;
  if (extra?.isAttemptTimeout !== void 0) err.isAttemptTimeout = extra.isAttemptTimeout;
  if (extra?.isClientAbort !== void 0) err.isClientAbort = extra.isClientAbort;
  return err;
}
function createByokGenAIClient(clientApiKey) {
  return new GoogleGenAI({
    apiKey: clientApiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build"
      }
    }
  });
}
function extractClientByokKey(req) {
  const headerVal = req.headers["x-gemini-api-key"];
  const fromHeader = Array.isArray(headerVal) ? headerVal[0] : headerVal;
  const fromBody = typeof req.body?.apiKey === "string" ? req.body.apiKey : "";
  return String(fromHeader || fromBody || "").trim();
}
function normalizeGeminiModelName(requestedModel) {
  const raw = (requestedModel || "").trim();
  if (!raw) return "gemini-3.5-flash-lite";
  if (raw === "gemini-4-hydrogen") {
    return "gemini-4-hydrogen";
  }
  if (raw === "gemini-3.5-flash-lite" || raw === "gemini-3.5-flash") {
    return "gemini-3.5-flash-lite";
  }
  if (raw === "gemini-3.1-flash-lite" || raw === "gemini-2.5-flash-lite") {
    return "gemini-3.1-flash-lite";
  }
  if (raw === "gemini-3.6-flash") {
    return "gemini-3.6-flash";
  }
  if (raw === "gemini-3.8-flash" || raw === "gemini-flash-latest" || raw === "gemini-2.5-flash" || raw === "gemini-2.0-flash") {
    return "gemini-3.8-flash";
  }
  return raw;
}
var PER_ATTEMPT_SDK_TIMEOUT_MS = 25e3;
function resolveThinkingLevelEnum(rawLevel) {
  if (!rawLevel) return void 0;
  const upper = String(rawLevel).trim().toUpperCase();
  if (upper === "HIGH") return ThinkingLevel.HIGH;
  if (upper === "MEDIUM") return ThinkingLevel.MEDIUM;
  if (upper === "LOW") return ThinkingLevel.LOW;
  if (upper === "MINIMAL") return ThinkingLevel.MINIMAL;
  return void 0;
}
function isModelNotFoundOrUnsupportedError(err) {
  const status = getErrorStatus(err);
  const msg = getErrorMessage(err).toLowerCase();
  return status === 404 || msg.includes("404") || msg.includes("not_found") || msg.includes("not found") || msg.includes("is not supported") || msg.includes("does not exist");
}
function isThinkingRejectedError(err) {
  const status = getErrorStatus(err);
  const msg = getErrorMessage(err).toLowerCase();
  return status === 400 || msg.includes("thinking") || msg.includes("invalid_argument") || msg.includes("invalid argument") || msg.includes("unknown name");
}
function callWithAttemptTimeout(promise, timeoutMs = PER_ATTEMPT_SDK_TIMEOUT_MS, options) {
  return new Promise((resolve, reject) => {
    const signal = options?.signal;
    if (signal?.aborted) {
      reject(
        createServerError("Requisi\xE7\xE3o cancelada pelo cliente.", {
          name: "AbortError",
          isClientAbort: true
        })
      );
      return;
    }
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      if (signal && onAbort) {
        signal.removeEventListener("abort", onAbort);
      }
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(
        createServerError("Requisi\xE7\xE3o cancelada pelo cliente.", {
          name: "AbortError",
          isClientAbort: true
        })
      );
    };
    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        options?.onTimeout?.();
      } catch {
      }
      reject(
        createServerError(
          `SDK_ATTEMPT_TIMEOUT: Tentativa excedeu ${Math.round(timeoutMs / 1e3)}s (${timeoutMs}ms).`,
          {
            status: 504,
            isAttemptTimeout: true
          }
        )
      );
    }, timeoutMs);
    promise.then((val) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(val);
    }).catch((err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    });
  });
}
function buildGeminiContentsAndSystemInstruction(messages, attachments) {
  const safeMessages = Array.isArray(messages) ? messages : [];
  const systemMessages = safeMessages.filter((m) => m && m.role === "system" && m.content);
  const chatMessages = safeMessages.filter((m) => m && m.role !== "system" && m.content);
  let baseSystemInstruction = systemMessages.length > 0 ? systemMessages.map((s) => String(s.content || "")).join("\n\n") : "";
  const priorMessages = chatMessages.length > 1 ? chatMessages.slice(0, -1) : [];
  if (priorMessages.length > 0) {
    const transcriptLines = priorMessages.map((m) => {
      const speakerLabel = m.role === "assistant" ? "[STRIVE]" : "[ESTUDANTE]";
      return `${speakerLabel} ${String(m.content || "").trim()}`;
    });
    const transcriptBlock = `

HIST\xD3RICO CRONOL\xD3GICO DESTA CONVERSA (USE OS HOR\xC1RIOS ABAIXO SE O ALUNO PERGUNTAR QUANDO ENVIOU A PRIMEIRA MENSAGEM OU MENSAGENS ANTERIORES):
${transcriptLines.join("\n\n")}`;
    baseSystemInstruction = baseSystemInstruction ? `${baseSystemInstruction}${transcriptBlock}` : transcriptBlock.trim();
  }
  const lastMessage = chatMessages.length > 0 ? chatMessages[chatMessages.length - 1] : null;
  const rawLastUserText = lastMessage ? String(lastMessage.content || "") : "";
  const cleanLastUserText = rawLastUserText.replace(/^\[Horário da mensagem:[^\]]*\]\s*/i, "").trim();
  const parts = [];
  if (Array.isArray(attachments)) {
    for (const att of attachments) {
      if (att && typeof att.mimeType === "string" && typeof att.data === "string") {
        const cleanData = att.data.replace(/^data:[^;]+;base64,/i, "").trim();
        if (cleanData) {
          parts.push({
            inlineData: {
              mimeType: att.mimeType.trim(),
              data: cleanData
            }
          });
        }
      }
    }
  }
  parts.push({
    text: cleanLastUserText || rawLastUserText.trim() || baseSystemInstruction || "Ol\xE1"
  });
  const contents = [
    {
      role: "user",
      parts
    }
  ];
  return {
    contents,
    systemInstruction: baseSystemInstruction || void 0
  };
}
function getClientIp(req) {
  return String(req.ip || req.socket?.remoteAddress || "unknown").trim().slice(0, 128);
}
function createMemoryRateLimiter(options) {
  const buckets = /* @__PURE__ */ new Map();
  const cleanupIntervalMs = Math.max(3e4, Math.min(options.windowMs, 5 * 6e4));
  const sweepExpired = (now) => {
    for (const [key, entry] of buckets.entries()) {
      if (entry.resetAt <= now) {
        buckets.delete(key);
      }
    }
  };
  const cleanupTimer = setInterval(() => {
    sweepExpired(Date.now());
  }, cleanupIntervalMs);
  if (typeof cleanupTimer.unref === "function") {
    cleanupTimer.unref();
  }
  return function checkRateLimit(ip) {
    const now = Date.now();
    if (buckets.size > 5e3) {
      sweepExpired(now);
    }
    const existing = buckets.get(ip);
    if (!existing || existing.resetAt <= now) {
      buckets.set(ip, { count: 1, resetAt: now + options.windowMs });
      return { allowed: true, retryAfterSec: 0 };
    }
    if (existing.count >= options.max) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1e3));
      return { allowed: false, retryAfterSec };
    }
    existing.count += 1;
    return { allowed: true, retryAfterSec: 0 };
  };
}
async function startServer() {
  const app = express();
  app.set("trust proxy", 1);
  const aiJsonParser = express.json({ limit: "16mb" });
  app.use(["/api/gemini", "/api/groq"], aiJsonParser);
  app.use(express.json({ limit: "1mb" }));
  app.use(express.text({ type: "text/plain", limit: "2mb" }));
  const reportRateLimiter = createMemoryRateLimiter({ windowMs: 10 * 6e4, max: 5 });
  const telemetryRateLimiter = createMemoryRateLimiter({ windowMs: 6e4, max: 40 });
  const aiRateLimiter = createMemoryRateLimiter({ windowMs: 6e4, max: 60 });
  const enforceAiRateLimit = (req, res, next) => {
    const rateLimit = aiRateLimiter(getClientIp(req));
    if (!rateLimit.allowed) {
      res.setHeader("Retry-After", String(rateLimit.retryAfterSec));
      res.status(429).json({
        error: "Muitas requisi\xE7\xF5es de IA em pouco tempo. Aguarde alguns segundos e tente novamente.",
        status: "rate_limited",
        retryAfterSec: rateLimit.retryAfterSec
      });
      return;
    }
    next();
  };
  const firebaseConfigPath = path.resolve(__dirname, "firebase-applet-config.json");
  const readFirebaseAppletConfig = () => {
    try {
      if (!fs.existsSync(firebaseConfigPath)) return null;
      const raw = JSON.parse(fs.readFileSync(firebaseConfigPath, "utf-8"));
      const projectId = String(raw?.projectId || "").trim();
      const firestoreDatabaseId = String(raw?.firestoreDatabaseId || "(default)").trim();
      const apiKey = String(raw?.apiKey || "").trim();
      if (!projectId || !apiKey) return null;
      return { projectId, firestoreDatabaseId, apiKey };
    } catch {
      return null;
    }
  };
  const toFirestoreRestFields = (obj) => {
    const fields = {};
    for (const [key, val] of Object.entries(obj)) {
      if (val === void 0) continue;
      if (val === null) {
        fields[key] = { nullValue: null };
      } else if (typeof val === "boolean") {
        fields[key] = { booleanValue: val };
      } else if (typeof val === "number" && Number.isFinite(val)) {
        fields[key] = Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
      } else if (typeof val === "string") {
        fields[key] = { stringValue: val };
      }
    }
    return fields;
  };
  const formatSaoPauloDateKey = (timestampMs = Date.now()) => {
    const safeTs = Number.isFinite(timestampMs) && timestampMs > 0 ? timestampMs : Date.now();
    try {
      const formatted = new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/Sao_Paulo",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
      }).format(new Date(safeTs));
      if (/^\d{4}-\d{2}-\d{2}$/.test(formatted)) {
        return formatted;
      }
    } catch {
    }
    return new Date(safeTs - 3 * 60 * 60 * 1e3).toISOString().slice(0, 10);
  };
  const resolveTelemetryDateKey = (rawDateKey, fallbackTimestampMs) => {
    if (typeof rawDateKey === "string") {
      const trimmed = rawDateKey.trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
        return trimmed;
      }
    }
    return formatSaoPauloDateKey(fallbackTimestampMs);
  };
  const sanitizeTelemetryUid = (raw) => {
    if (typeof raw === "string") {
      const cleaned = raw.trim().replace(/[\r\n\t\0]/g, "").slice(0, 128);
      if (cleaned.length > 0) return cleaned;
    }
    return "anon";
  };
  const sanitizeTelemetryProvider = (raw) => {
    if (raw === "google" || raw === "anonymous" || raw === "local") {
      return raw;
    }
    return "local";
  };
  const sanitizeTelemetryEmail = (raw) => {
    if (typeof raw !== "string") return "";
    const cleaned = raw.trim().replace(/[\r\n\t\0]/g, "").slice(0, 150);
    if (!cleaned) return "";
    return cleaned.includes("@") ? cleaned : "";
  };
  const sanitizeTelemetryDisplayName = (raw) => {
    if (typeof raw === "string") {
      const cleaned = raw.trim().replace(/[\r\n\t\0]/g, "").slice(0, 100);
      if (cleaned.length > 0) return cleaned;
    }
    return "An\xF4nimo";
  };
  const sanitizeTelemetryUserHash = (raw) => {
    if (typeof raw === "string") {
      const cleaned = raw.trim().slice(0, 32);
      if (cleaned.length > 0 && /^[a-zA-Z0-9_-]+$/.test(cleaned)) {
        return cleaned;
      }
    }
    return "anon";
  };
  app.post("/api/telemetry/ingest", async (req, res) => {
    try {
      const rateLimit = telemetryRateLimiter(getClientIp(req));
      if (!rateLimit.allowed) {
        res.setHeader("Retry-After", String(rateLimit.retryAfterSec));
        res.status(429).json({
          status: "rate_limited",
          retryAfterSec: rateLimit.retryAfterSec
        });
        return;
      }
      const fbCfg = readFirebaseAppletConfig();
      if (!fbCfg) {
        res.status(200).json({ status: "skipped" });
        return;
      }
      let rawPayload = req.body;
      if (typeof rawPayload === "string") {
        try {
          rawPayload = JSON.parse(rawPayload);
        } catch {
          rawPayload = {};
        }
      }
      if (!isRecord(rawPayload)) {
        res.status(200).json({ status: "empty" });
        return;
      }
      const payload = rawPayload;
      const baseDocPath = `projects/${fbCfg.projectId}/databases/${fbCfg.firestoreDatabaseId}/documents`;
      const commitUrl = `https://firestore.googleapis.com/v1/${baseDocPath}:commit?key=${encodeURIComponent(
        fbCfg.apiKey
      )}`;
      const writes = [];
      const s = isRecord(payload.session) ? payload.session : null;
      const sessionUid = s ? sanitizeTelemetryUid(s.uid) : "anon";
      const sessionProvider = s ? sanitizeTelemetryProvider(s.provider) : "local";
      const sessionEmail = s ? sanitizeTelemetryEmail(s.email) : "";
      const sessionDisplayName = s ? sanitizeTelemetryDisplayName(s.displayName) : "An\xF4nimo";
      const sessionUserHash = s ? sanitizeTelemetryUserHash(s.userHash) : "anon";
      if (s && typeof s.sessionId === "string" && s.sessionId.trim()) {
        const startedAt = typeof s.startedAt === "number" && Number.isFinite(s.startedAt) && s.startedAt > 0 ? Math.floor(s.startedAt) : Date.now();
        const lastSeenAt = typeof s.lastSeenAt === "number" && Number.isFinite(s.lastSeenAt) && s.lastSeenAt > 0 ? Math.floor(s.lastSeenAt) : Date.now();
        const cleanSession = {
          sessionId: String(s.sessionId).trim().slice(0, 128),
          visitorId: String(s.visitorId || "vis_anon").trim().slice(0, 128) || "vis_anon",
          uid: sessionUid,
          email: sessionEmail,
          displayName: sessionDisplayName,
          provider: sessionProvider,
          userHash: sessionUserHash,
          appVersion: String(s.appVersion || "1.7.90").slice(0, 32),
          deviceType: s.deviceType === "mobile" ? "mobile" : "desktop",
          isPwa: Boolean(s.isPwa),
          online: Boolean(s.online),
          startedAt,
          lastSeenAt,
          dateKey: resolveTelemetryDateKey(s.dateKey, lastSeenAt),
          userAgent: String(s.userAgent || req.headers["user-agent"] || "").slice(0, 300),
          path: String(s.path || "/").slice(0, 120)
        };
        writes.push({
          update: {
            name: `${baseDocPath}/telemetry_sessions/${encodeURIComponent(cleanSession.sessionId)}`,
            fields: toFirestoreRestFields(cleanSession)
          }
        });
      }
      const linkRaw = isRecord(payload.identityLink) ? payload.identityLink : null;
      if (linkRaw && typeof linkRaw.linkId === "string" && linkRaw.linkId.trim() && typeof linkRaw.visitorId === "string" && linkRaw.visitorId.trim() && typeof linkRaw.googleUid === "string" && linkRaw.googleUid.trim()) {
        const linkedAt = typeof linkRaw.linkedAt === "number" && Number.isFinite(linkRaw.linkedAt) && linkRaw.linkedAt > 0 ? Math.floor(linkRaw.linkedAt) : Date.now();
        const cleanLinkId = linkRaw.linkId.trim().replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 128);
        const cleanGoogleUid = sanitizeTelemetryUid(linkRaw.googleUid);
        const cleanPrevAnon = typeof linkRaw.previousAnonymousUid === "string" && linkRaw.previousAnonymousUid.trim() ? sanitizeTelemetryUid(linkRaw.previousAnonymousUid) : void 0;
        if (cleanLinkId && cleanGoogleUid !== "anon") {
          const cleanLink = {
            linkId: cleanLinkId,
            visitorId: linkRaw.visitorId.trim().slice(0, 128),
            googleUid: cleanGoogleUid,
            uid: sanitizeTelemetryUid(linkRaw.uid ?? cleanGoogleUid),
            userHash: sanitizeTelemetryUserHash(linkRaw.userHash),
            linkedAt,
            dateKey: resolveTelemetryDateKey(linkRaw.dateKey, linkedAt)
          };
          if (cleanPrevAnon && cleanPrevAnon !== "anon") {
            cleanLink.previousAnonymousUid = cleanPrevAnon;
          }
          writes.push({
            update: {
              name: `${baseDocPath}/telemetry_identity_links/${encodeURIComponent(cleanLinkId)}`,
              fields: toFirestoreRestFields(cleanLink)
            }
          });
        }
      }
      const rawEvents = Array.isArray(payload.events) ? payload.events.slice(0, 40) : isRecord(payload.event) ? [payload.event] : [];
      const dailyAggByDate = {};
      const allowedTypes = /* @__PURE__ */ new Set([
        "app_open",
        "google_login",
        "identity_link",
        "question_answered",
        "simulado_completed",
        "quat_used",
        "strive_used",
        "mode_view",
        "ai_model_error",
        "feature_used",
        "app_crash"
      ]);
      for (const rawEv of rawEvents) {
        if (!isRecord(rawEv)) continue;
        const ev = rawEv;
        const eventId = String(ev.eventId || "").trim().slice(0, 128);
        const type = String(ev.type || "").trim();
        if (!eventId || !allowedTypes.has(type)) continue;
        const createdAt = typeof ev.createdAt === "number" && Number.isFinite(ev.createdAt) && ev.createdAt > 0 ? Math.floor(ev.createdAt) : Date.now();
        const dateKey = resolveTelemetryDateKey(ev.dateKey, createdAt);
        const evUid = ev.uid !== void 0 ? sanitizeTelemetryUid(ev.uid) : sessionUid;
        const evProvider = ev.provider !== void 0 ? sanitizeTelemetryProvider(ev.provider) : sessionProvider;
        const evEmail = ev.email !== void 0 ? sanitizeTelemetryEmail(ev.email) : sessionEmail;
        const evUserHash = ev.userHash !== void 0 ? sanitizeTelemetryUserHash(ev.userHash) : sessionUserHash;
        const cleanEvent = {
          eventId,
          type,
          sessionId: String(ev.sessionId || s?.sessionId || "ses_anon").slice(0, 128),
          visitorId: String(ev.visitorId || s?.visitorId || "vis_anon").slice(0, 128),
          uid: evUid,
          email: evEmail,
          provider: evProvider,
          userHash: evUserHash,
          detail: String(ev.detail || "").slice(0, 240),
          createdAt,
          dateKey
        };
        writes.push({
          update: {
            name: `${baseDocPath}/telemetry_events/${encodeURIComponent(cleanEvent.eventId)}`,
            fields: toFirestoreRestFields(cleanEvent)
          },
          currentDocument: { exists: false }
        });
        if (!dailyAggByDate[dateKey]) {
          dailyAggByDate[dateKey] = { lastEventAt: createdAt, increments: {} };
        }
        if (createdAt > dailyAggByDate[dateKey].lastEventAt) {
          dailyAggByDate[dateKey].lastEventAt = createdAt;
        }
        const counterField = type === "app_open" ? "appOpens" : type === "google_login" ? "googleLogins" : type === "question_answered" ? "questionsAnswered" : type === "simulado_completed" ? "simuladosCompleted" : type === "quat_used" ? "quatUses" : type === "strive_used" ? "striveUses" : "";
        if (counterField) {
          dailyAggByDate[dateKey].increments[counterField] = (dailyAggByDate[dateKey].increments[counterField] || 0) + 1;
        }
      }
      for (const [dateKey, agg] of Object.entries(dailyAggByDate)) {
        const docName = `${baseDocPath}/telemetry_daily/${encodeURIComponent(dateKey)}`;
        writes.push({
          update: {
            name: docName,
            fields: toFirestoreRestFields({
              dateKey,
              lastEventAt: agg.lastEventAt
            })
          },
          updateMask: { fieldPaths: ["dateKey", "lastEventAt"] }
        });
        const fieldTransforms = Object.entries(agg.increments).map(([fieldPath, count]) => ({
          fieldPath,
          increment: { integerValue: String(count) }
        }));
        if (fieldTransforms.length > 0) {
          writes.push({
            transform: {
              document: docName,
              fieldTransforms
            }
          });
        }
      }
      if (writes.length > 0) {
        const commitHeaders = { "Content-Type": "application/json" };
        const rawAuthHeader = req.headers["authorization"];
        if (typeof rawAuthHeader === "string" && /^Bearer\s+[A-Za-z0-9\-_.]+$/.test(rawAuthHeader.trim())) {
          commitHeaders["Authorization"] = rawAuthHeader.trim();
        }
        const commitResp = await fetch(commitUrl, {
          method: "POST",
          headers: commitHeaders,
          body: JSON.stringify({ writes })
        });
        if (!commitResp.ok) {
          res.status(502).json({ status: "upstream_error", upstreamStatus: commitResp.status });
          return;
        }
      }
      res.status(200).json({ status: "ok", count: writes.length });
    } catch {
      res.status(502).json({ status: "error" });
    }
  });
  app.post("/api/diagnostic-report", (req, res) => {
    if (process.env.NODE_ENV === "production") {
      res.status(404).json({ error: "Not found" });
      return;
    }
    try {
      const targetPath = path.resolve(__dirname, "carousel-diagnostic.json");
      fs.writeFileSync(targetPath, JSON.stringify(req.body ?? {}, null, 2));
      res.status(200).json({ status: "ok" });
    } catch (e) {
      res.status(500).json({ error: getErrorMessage(e, "Failed to write diagnostic report") });
    }
  });
  app.post("/api/report", async (req, res) => {
    try {
      const rateLimit = reportRateLimiter(getClientIp(req));
      if (!rateLimit.allowed) {
        res.setHeader("Retry-After", String(rateLimit.retryAfterSec));
        res.status(429).json({
          error: "Muitos envios em pouco tempo. Tente novamente em alguns minutos."
        });
        return;
      }
      if (!isRecord(req.body) || Object.keys(req.body).length === 0) {
        res.status(400).json({
          error: "Corpo do relat\xF3rio inv\xE1lido ou vazio."
        });
        return;
      }
      const body = req.body;
      let validatedRating;
      if (body.rating !== void 0 && body.rating !== null) {
        if (typeof body.rating !== "number" || !Number.isFinite(body.rating) || !Number.isInteger(body.rating) || body.rating < 1 || body.rating > 5) {
          res.status(400).json({
            error: "A avalia\xE7\xE3o (rating) deve ser um n\xFAmero inteiro entre 1 e 5."
          });
          return;
        }
        validatedRating = body.rating;
      }
      const category = String(body.category || "general").trim().slice(0, 40) || "general";
      const subject = typeof body.subject === "string" ? body.subject.trim().slice(0, 200) : "";
      const message = typeof body.message === "string" ? body.message.trim().slice(0, 4e3) : "";
      if (!message && validatedRating === void 0) {
        res.status(400).json({
          error: "Mensagem ou avalia\xE7\xE3o obrigat\xF3ria para registrar o relat\xF3rio."
        });
        return;
      }
      const reportEntry = {
        id: `rep_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        receivedAt: (/* @__PURE__ */ new Date()).toISOString(),
        category,
        rating: validatedRating,
        subject,
        message,
        contactInfo: typeof body.contactInfo === "string" ? body.contactInfo.trim().slice(0, 200) : "",
        theme: typeof body.theme === "string" ? body.theme.trim().slice(0, 40) : "",
        userAgent: String(body.userAgent || req.headers["user-agent"] || "").slice(0, 600)
      };
      const webhookUrl = (process.env.REPORT_WEBHOOK_URL || "").trim();
      if (!webhookUrl) {
        res.status(503).json({
          status: "not_configured",
          error: "Endpoint de envio de relat\xF3rios n\xE3o configurado no servidor."
        });
        return;
      }
      let parsedWebhookUrl;
      try {
        parsedWebhookUrl = new URL(webhookUrl);
      } catch {
        res.status(503).json({
          status: "not_configured",
          error: "Endpoint de envio de relat\xF3rios inv\xE1lido no servidor."
        });
        return;
      }
      if (parsedWebhookUrl.protocol !== "https:" && parsedWebhookUrl.protocol !== "http:") {
        res.status(503).json({
          status: "not_configured",
          error: "Protocolo do endpoint de relat\xF3rios n\xE3o suportado."
        });
        return;
      }
      const webhookResponse = await fetch(parsedWebhookUrl.toString(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(reportEntry),
        signal: AbortSignal.timeout(1e4)
      });
      if (!webhookResponse.ok) {
        res.status(502).json({
          status: "upstream_error",
          error: `Falha ao encaminhar relat\xF3rio (HTTP ${webhookResponse.status}).`
        });
        return;
      }
      res.status(200).json({ status: "ok", id: reportEntry.id });
    } catch (e) {
      const errName = e instanceof Error ? e.name : "";
      if (errName === "TimeoutError" || errName === "AbortError") {
        res.status(504).json({
          status: "timeout",
          error: "Tempo limite excedido ao encaminhar relat\xF3rio."
        });
        return;
      }
      res.status(500).json({ error: "Falha ao registrar envio." });
    }
  });
  app.post("/api/gemini/generate", enforceAiRateLimit, async (req, res) => {
    const clientApiKey = extractClientByokKey(req);
    if (!clientApiKey) {
      res.status(401).json({
        error: "Chave Gemini (BYOK) ausente. Configure suas chaves Gemini e Groq no aplicativo."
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
    const attempts = [];
    try {
      const ai = createByokGenAIClient(clientApiKey);
      const baseConfig = {
        ...systemInstruction ? { systemInstruction } : {},
        ...jsonMode ? { responseMimeType: "application/json" } : {}
      };
      delete baseConfig.maxOutputTokens;
      const extractFinishReason = (resp) => {
        if (!resp) return "NO_RESPONSE";
        const candidateReason = resp.candidates?.[0]?.finishReason;
        const blockReason = resp.promptFeedback?.blockReason;
        return String(candidateReason || blockReason || "UNKNOWN");
      };
      const extractResponseText = (resp) => {
        if (!resp) return "";
        try {
          const direct = (resp.text || "").trim();
          if (direct) return direct;
        } catch {
        }
        const parts = resp.candidates?.[0]?.content?.parts || [];
        const nonThoughtText = parts.filter((p) => typeof p?.text === "string" && !p?.thought).map((p) => p.text).join("").trim();
        if (nonThoughtText) return nonThoughtText;
        const anyPartText = parts.filter((p) => typeof p?.text === "string").map((p) => p.text).join("").trim();
        return anyPartText;
      };
      let response = null;
      let extractedText = "";
      let actualUpstreamModel = resolvedModel;
      let lastError = null;
      const isGemmaModel = resolvedModel.toLowerCase().startsWith("gemma-");
      const thinkingSequence = isGemmaModel ? [void 0] : thinkingEnum === ThinkingLevel.HIGH ? [ThinkingLevel.HIGH, ThinkingLevel.LOW, void 0] : thinkingEnum ? [thinkingEnum, void 0] : [void 0];
      for (const currentThinking of thinkingSequence) {
        const tAttempt = Date.now();
        const thinkingLabel = currentThinking ? String(currentThinking) : "NONE";
        try {
          const reqConfig = currentThinking ? {
            ...baseConfig,
            thinkingConfig: { thinkingLevel: currentThinking }
          } : { ...baseConfig };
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
                  role: "user",
                  parts: [{ text: `${sysText}

` }, ...firstParts]
                }
              ];
            }
          }
          const attemptResp = await callWithAttemptTimeout(
            ai.models.generateContent({
              model: resolvedModel,
              contents: attemptContents,
              config: reqConfig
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
              durationMs: Date.now() - tAttempt
            });
            break;
          } else {
            attempts.push({
              model: resolvedModel,
              thinkingLevel: thinkingLabel,
              status: 204,
              finishReason,
              error: `HTTP 204 | finishReason=${finishReason} (thinkingLevel=${thinkingLabel})`,
              durationMs: Date.now() - tAttempt
            });
          }
        } catch (attemptErr) {
          lastError = attemptErr;
          const errStatus = getErrorStatus(attemptErr) ?? 500;
          const rawErrMessage = getErrorMessage(attemptErr);
          attempts.push({
            model: resolvedModel,
            thinkingLevel: thinkingLabel,
            status: errStatus,
            error: rawErrMessage,
            durationMs: Date.now() - tAttempt
          });
          if (errStatus === 401 || errStatus === 403) {
            throw attemptErr;
          }
          if (isModelNotFoundOrUnsupportedError(attemptErr)) {
            break;
          }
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
        const lastAttemptStatus = attempts.length > 0 && typeof attempts[attempts.length - 1].status === "number" ? attempts[attempts.length - 1].status : 502;
        const rawAttemptErrors = attempts.map((a) => `${a.model}[${a.thinkingLevel || "NONE"}]: HTTP ${a.status ?? 502} ${a.error || a.finishReason || ""}`).join(" ; ");
        res.status(lastAttemptStatus >= 400 ? lastAttemptStatus : 502).json({
          error: rawAttemptErrors || `HTTP 502 | Gemini [${resolvedModel}] sem conte\xFAdo retornado.`,
          rawStatus: lastAttemptStatus >= 400 ? lastAttemptStatus : 502,
          debugMeta: {
            requestedModel: model,
            resolvedModel,
            actualUpstreamModel,
            attempts
          }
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
          attempts
        }
      });
    } catch (err) {
      const parsedStatus = getErrorStatus(err);
      const status = parsedStatus !== void 0 && parsedStatus >= 400 && parsedStatus < 600 ? parsedStatus : 500;
      const rawMessage = getErrorMessage(err, "Erro interno na API Gemini.");
      res.status(status).json({
        error: `HTTP ${status} | ${rawMessage}`,
        rawStatus: status,
        rawError: rawMessage,
        debugMeta: {
          requestedModel: model,
          resolvedModel,
          attempts
        }
      });
    }
  });
  app.post("/api/groq/chat", enforceAiRateLimit, async (req, res) => {
    const headerGroqKey = req.headers["x-groq-api-key"];
    const authHeader = req.headers["authorization"];
    const fromHeader = Array.isArray(headerGroqKey) ? headerGroqKey[0] : headerGroqKey;
    const fromAuth = typeof authHeader === "string" && authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7) : "";
    const fromBody = typeof req.body?.apiKey === "string" ? req.body.apiKey : "";
    const clientGroqKey = String(fromHeader || fromAuth || fromBody || "").trim();
    if (!clientGroqKey) {
      res.status(401).json({
        error: "Chave Groq (BYOK) ausente."
      });
      return;
    }
    const { model, messages, jsonMode, temperature } = req.body || {};
    const targetModel = typeof model === "string" && model.trim() ? model.trim() : "openai/gpt-oss-120b";
    const bodyPayload = {
      model: targetModel,
      messages: Array.isArray(messages) ? messages : [],
      temperature: typeof temperature === "number" ? temperature : 0.45
    };
    if (jsonMode) {
      bodyPayload.response_format = { type: "json_object" };
    }
    try {
      const upstreamResp = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${clientGroqKey}`
        },
        body: JSON.stringify(bodyPayload)
      });
      if (!upstreamResp.ok) {
        const errText = await upstreamResp.text().catch(() => "");
        res.status(upstreamResp.status).json({
          error: `Groq [${targetModel}] HTTP ${upstreamResp.status}: ${errText}`,
          status: upstreamResp.status
        });
        return;
      }
      const data = await upstreamResp.json();
      const text = data?.choices?.[0]?.message?.content || "";
      if (!text) {
        res.status(502).json({
          error: `Groq [${targetModel}] retornou resposta vazia.`
        });
        return;
      }
      res.status(200).json({
        text,
        modelUsed: data?.model || targetModel,
        status: upstreamResp.status
      });
    } catch (err) {
      const parsedStatus = getErrorStatus(err);
      const status = parsedStatus !== void 0 && parsedStatus >= 400 && parsedStatus < 600 ? parsedStatus : 500;
      res.status(status).json({
        error: getErrorMessage(err, "Erro interno ao chamar Groq.")
      });
    }
  });
  app.post("/api/gemini/live-token", enforceAiRateLimit, async (req, res) => {
    const clientApiKey = extractClientByokKey(req);
    if (!clientApiKey) {
      res.status(401).json({
        error: "Chave Gemini (BYOK) ausente para gerar token ef\xEAmero da Live API."
      });
      return;
    }
    try {
      const ai = new GoogleGenAI({
        apiKey: clientApiKey,
        httpOptions: {
          apiVersion: "v1beta",
          headers: {
            "User-Agent": "aistudio-build"
          }
        }
      });
      const authToken = await ai.authTokens.create({
        config: {
          uses: 1,
          httpOptions: { apiVersion: "v1beta" }
        }
      });
      if (!authToken?.name) {
        res.status(502).json({
          error: "Gemini AuthTokens retornou token vazio."
        });
        return;
      }
      res.setHeader("Cache-Control", "no-store");
      res.status(200).json({
        token: authToken.name,
        hasClientByokKey: Boolean(clientApiKey)
      });
    } catch (err) {
      const parsedStatus = getErrorStatus(err);
      const status = parsedStatus !== void 0 && parsedStatus >= 400 ? parsedStatus : 502;
      res.status(status).json({
        error: getErrorMessage(err, "Erro ao gerar token ef\xEAmero para Gemini Live API.")
      });
    }
  });
  app.post("/api/gemini/stream", enforceAiRateLimit, async (req, res) => {
    const clientApiKey = extractClientByokKey(req);
    if (!clientApiKey) {
      res.status(401).json({
        error: "Chave Gemini (BYOK) ausente. Configure suas chaves Gemini e Groq no aplicativo."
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
    const isGemmaModel = resolvedModel.toLowerCase().startsWith("gemma-");
    const thinkingSequence = isGemmaModel ? [void 0] : thinkingEnum ? [thinkingEnum, void 0] : [void 0];
    const attempts = [];
    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    const flushableRes = res;
    if (typeof flushableRes.flushHeaders === "function") {
      flushableRes.flushHeaders();
    }
    const streamAbortController = new AbortController();
    let clientDisconnected = false;
    const handleClientClose = () => {
      if (!res.writableEnded) {
        clientDisconnected = true;
        streamAbortController.abort();
      }
    };
    req.on("close", handleClientClose);
    const safeWriteSse = (payload) => {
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
      if (!clientDisconnected && !res.writableEnded && typeof flushableRes.flush === "function") {
        flushableRes.flush();
      }
    };
    try {
      const ai = createByokGenAIClient(clientApiKey);
      const baseConfig = {
        ...systemInstruction ? { systemInstruction } : {},
        ...jsonMode ? { responseMimeType: "application/json" } : {}
      };
      delete baseConfig.maxOutputTokens;
      let streamResponse = null;
      let chosenThinkingLabel = "NONE";
      let tAttemptStart = Date.now();
      let lastOpenError = null;
      for (const currentThinking of thinkingSequence) {
        if (clientDisconnected || streamAbortController.signal.aborted) {
          break;
        }
        tAttemptStart = Date.now();
        chosenThinkingLabel = currentThinking ? String(currentThinking) : "NONE";
        const attemptAbortController = new AbortController();
        const forwardStreamAbort = () => attemptAbortController.abort();
        streamAbortController.signal.addEventListener("abort", forwardStreamAbort, { once: true });
        try {
          const reqConfig = currentThinking ? {
            ...baseConfig,
            abortSignal: attemptAbortController.signal,
            thinkingConfig: {
              thinkingLevel: currentThinking,
              includeThoughts: true
            }
          } : {
            ...baseConfig,
            abortSignal: attemptAbortController.signal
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
                  role: "user",
                  parts: [{ text: `${sysText}

` }, ...firstParts]
                }
              ];
            }
          }
          streamResponse = await callWithAttemptTimeout(
            ai.models.generateContentStream({
              model: resolvedModel,
              contents: attemptContents,
              config: reqConfig
            }),
            PER_ATTEMPT_SDK_TIMEOUT_MS,
            {
              signal: streamAbortController.signal,
              onTimeout: () => attemptAbortController.abort()
            }
          );
          break;
        } catch (openErr) {
          streamAbortController.signal.removeEventListener("abort", forwardStreamAbort);
          if (clientDisconnected || streamAbortController.signal.aborted || isClientAbortError(openErr)) {
            break;
          }
          lastOpenError = openErr;
          const errStatus = getErrorStatus(openErr) ?? 500;
          const rawErrMessage = getErrorMessage(openErr);
          attempts.push({
            model: resolvedModel,
            thinkingLevel: chosenThinkingLabel,
            status: errStatus,
            error: rawErrMessage,
            durationMs: Date.now() - tAttemptStart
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
        const parsedOpenStatus = getErrorStatus(lastOpenError);
        const errStatus = parsedOpenStatus !== void 0 && parsedOpenStatus >= 400 && parsedOpenStatus < 600 ? parsedOpenStatus : 502;
        const rawErrMessage = getErrorMessage(lastOpenError, "Erro ao iniciar stream do Gemini.");
        safeWriteSse(
          `data: ${JSON.stringify({
            error: `HTTP ${errStatus} | Gemini [${resolvedModel}]: ${rawErrMessage}`,
            rawError: rawErrMessage,
            status: errStatus,
            attempts
          })}

`
        );
        safeWriteSse("data: [DONE]\n\n");
        safeEndSse();
        return;
      }
      let totalVisibleText = "";
      let lastFinishReason = "STOP";
      for await (const chunk of streamResponse) {
        if (clientDisconnected || streamAbortController.signal.aborted || res.writableEnded) {
          break;
        }
        const c = chunk;
        const candReason = c.candidates?.[0]?.finishReason;
        if (candReason) {
          lastFinishReason = String(candReason);
        }
        const parts = c.candidates?.[0]?.content?.parts || [];
        let visibleChunkText = "";
        let hasThoughtWithoutText = false;
        if (parts.length > 0) {
          for (const p of parts) {
            if (p?.thought) {
              if (typeof p?.text === "string") {
                safeWriteSse(
                  `data: ${JSON.stringify({
                    thought: true,
                    thoughtText: p.text,
                    phase: "thinking",
                    modelUsed: resolvedModel,
                    upstreamModelUsed: resolvedModel
                  })}

`
                );
                flushStream();
              } else {
                hasThoughtWithoutText = true;
              }
            } else if (typeof p?.text === "string" && p.text.length > 0) {
              visibleChunkText += p.text;
            }
          }
        } else {
          try {
            const direct = c.text || "";
            if (direct) {
              visibleChunkText = direct;
            }
          } catch {
          }
        }
        if (hasThoughtWithoutText && !visibleChunkText) {
          safeWriteSse(
            `data: ${JSON.stringify({
              thought: true,
              phase: "thinking",
              modelUsed: resolvedModel,
              upstreamModelUsed: resolvedModel
            })}

`
          );
          flushStream();
        }
        if (visibleChunkText) {
          totalVisibleText += visibleChunkText;
          safeWriteSse(
            `data: ${JSON.stringify({
              text: visibleChunkText,
              phase: "responding",
              modelUsed: resolvedModel,
              upstreamModelUsed: resolvedModel
            })}

`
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
          durationMs: Date.now() - tAttemptStart
        });
        safeWriteSse(
          `data: ${JSON.stringify({
            error: `HTTP 204 | Gemini [${resolvedModel}] encerrou stream sem texto vis\xEDvel (finishReason=${lastFinishReason}).`,
            rawError: `HTTP 204 | finishReason=${lastFinishReason}`,
            status: 502,
            attempts
          })}

`
        );
        safeWriteSse("data: [DONE]\n\n");
        safeEndSse();
        return;
      }
      attempts.push({
        model: resolvedModel,
        thinkingLevel: chosenThinkingLabel,
        status: 200,
        finishReason: lastFinishReason,
        durationMs: Date.now() - tAttemptStart
      });
      safeWriteSse(
        `data: ${JSON.stringify({
          done: true,
          modelUsed: resolvedModel,
          upstreamModelUsed: resolvedModel,
          attempts
        })}

`
      );
      safeWriteSse("data: [DONE]\n\n");
      safeEndSse();
    } catch (err) {
      if (clientDisconnected || streamAbortController.signal.aborted || isClientAbortError(err)) {
        safeEndSse();
        return;
      }
      const parsedStatus = getErrorStatus(err);
      const errStatus = parsedStatus !== void 0 && parsedStatus >= 400 && parsedStatus < 600 ? parsedStatus : 502;
      const rawMessage = getErrorMessage(err, "Erro no stream do Gemini.");
      if (attempts.length === 0) {
        attempts.push({
          model: resolvedModel,
          thinkingLevel: thinkingEnum ? String(thinkingEnum) : "NONE",
          status: errStatus,
          error: rawMessage,
          durationMs: 0
        });
      }
      safeWriteSse(
        `data: ${JSON.stringify({
          error: `HTTP ${errStatus} | Gemini [${resolvedModel}]: ${rawMessage}`,
          rawError: rawMessage,
          status: errStatus,
          attempts
        })}

`
      );
      safeWriteSse("data: [DONE]\n\n");
      safeEndSse();
    } finally {
      req.off("close", handleClientClose);
    }
  });
  let viteServer = null;
  if (process.env.NODE_ENV !== "production") {
    const disableHmr = process.env.DISABLE_HMR === "true";
    const viteReady = (async () => {
      const { createServer: createViteServer } = await import("vite");
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          allowedHosts: true,
          hmr: false,
          ws: false,
          ...disableHmr ? { watch: null } : {}
        },
        appType: "spa"
      });
      viteServer = vite;
      return vite;
    })();
    viteReady.catch((err) => {
      console.error("Failed to initialize Vite middleware:", err);
      process.exit(1);
    });
    app.use(async (req, res, next) => {
      try {
        const vite = viteServer ?? await viteReady;
        vite.middlewares(req, res, next);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distPath = path.join(__dirname, "dist");
    app.use(
      "/assets",
      express.static(path.join(distPath, "assets"), {
        maxAge: "1y",
        immutable: true,
        setHeaders: (res) => {
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        }
      })
    );
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith("index.html")) {
            res.setHeader("Cache-Control", "no-cache");
          }
        }
      })
    );
    app.get("*", (_req, res) => {
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(path.join(distPath, "index.html"));
    });
  }
  const httpServer = app.listen(PORT, HOST, () => {
    console.log(`Server running on http://${HOST}:${PORT}`);
  });
  const shutdown = () => {
    httpServer.close(() => {
      if (viteServer) {
        void viteServer.close().finally(() => process.exit(0));
      } else {
        process.exit(0);
      }
    });
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}
startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
