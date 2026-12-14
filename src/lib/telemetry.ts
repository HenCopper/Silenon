import {
  collection,
  doc,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import { APP_VERSION } from './versionManager';

export const ADMIN_DEBUG_EMAIL = 'paulohenrique.manager@gmail.com';

export function isTelemetryAdminUser(email?: string | null): boolean {
  return String(email || '').trim().toLowerCase() === ADMIN_DEBUG_EMAIL;
}

export type TelemetryEventType =
  | 'app_open'
  | 'google_login'
  | 'question_answered'
  | 'simulado_completed'
  | 'quat_used'
  | 'strive_used'
  | 'mode_view'
  | 'ai_model_error'
  | 'feature_used'
  | 'app_crash';

export interface TelemetrySessionDoc {
  sessionId: string;
  visitorId: string;
  uid: string;
  email: string;
  displayName: string;
  provider: 'google' | 'local';
  userHash?: string;
  appVersion?: string;
  deviceType?: 'mobile' | 'desktop';
  isPwa?: boolean;
  online: boolean;
  startedAt: number;
  lastSeenAt: number;
  dateKey: string;
  userAgent: string;
  path: string;
}

export interface TelemetryDailyDoc {
  dateKey: string;
  appOpens: number;
  googleLogins: number;
  questionsAnswered: number;
  simuladosCompleted: number;
  quatUses: number;
  striveUses: number;
  lastEventAt: number;
}

export interface TelemetryEventDoc {
  eventId: string;
  type: TelemetryEventType;
  sessionId: string;
  visitorId: string;
  uid: string;
  email: string;
  provider: 'google' | 'local';
  userHash?: string;
  detail: string;
  createdAt: number;
  dateKey: string;
}

const VISITOR_STORAGE_KEY = 'silenon_telemetry_visitor_id_v1';
const SESSION_STORAGE_KEY = 'silenon_telemetry_session_id_v1';
const TELEMETRY_QUEUE_KEY = 'memoriz_telemetry_queue_v1';
const MAX_QUEUE_ITEMS = 150;
const QUEUE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function getTodayDateKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getOrCreateVisitorId(): string {
  if (typeof window === 'undefined') return 'srv_visitor';
  try {
    const existing = localStorage.getItem(VISITOR_STORAGE_KEY);
    if (existing) return existing;
    const generated = `vis_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    localStorage.setItem(VISITOR_STORAGE_KEY, generated);
    return generated;
  } catch {
    return `vis_${Math.random().toString(36).slice(2, 10)}`;
  }
}

function getOrCreateSessionId(): string {
  if (typeof window === 'undefined') return 'srv_session';
  try {
    const existing = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (existing) return existing;
    const generated = `ses_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    sessionStorage.setItem(SESSION_STORAGE_KEY, generated);
    return generated;
  } catch {
    return `ses_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }
}

function deterministicFallbackHash(seed: string): string {
  let h1 = 0xdeadbeef ^ seed.length;
  let h2 = 0x41c6ce57 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    const ch = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  const part3 = ((h1 ^ h2) >>> 0).toString(16).padStart(8, '0');
  return `u_${part1}${part2}${part3}`.slice(0, 32);
}

const userHashCache = new Map<string, string>();

async function computeUserHash(rawSeed: string): Promise<string> {
  const clean = rawSeed.trim().toLowerCase();
  if (!clean || clean === 'anon' || clean.startsWith('local_')) return 'anon';
  const cached = userHashCache.get(clean);
  if (cached) return cached;

  const fallback = deterministicFallbackHash(`silenon_v1:${clean}`);
  userHashCache.set(clean, fallback);

  try {
    if (typeof window !== 'undefined' && window.crypto?.subtle) {
      const data = new TextEncoder().encode(`silenon_v1:${clean}`);
      const digest = await window.crypto.subtle.digest('SHA-256', data);
      const hex = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
        .slice(0, 24);
      const shaHash = `u_${hex}`.slice(0, 32);
      userHashCache.set(clean, shaHash);
      return shaHash;
    }
  } catch {
    // Use deterministic fallback hash
  }
  return fallback;
}

function resolveBaseIdentity(overrides?: {
  uid?: string;
  email?: string;
  displayName?: string;
  provider?: 'google' | 'local';
}): {
  uid: string;
  email: string;
  displayName: string;
  provider: 'google' | 'local';
  seed: string;
} {
  const fbUser = auth.currentUser;
  const rawEmail = String(overrides?.email || fbUser?.email || '').trim().slice(0, 150);
  const rawUid = String(fbUser?.uid || overrides?.uid || '').trim().slice(0, 128);
  const isGoogle =
    overrides?.provider === 'google' ||
    Boolean(rawEmail) ||
    Boolean(rawUid && rawUid !== 'anon' && !rawUid.startsWith('local_'));

  if (!isGoogle) {
    return {
      uid: 'anon',
      email: '',
      displayName: 'Anônimo',
      provider: 'local',
      seed: 'anon',
    };
  }

  const hasValidUid = Boolean(rawUid && rawUid !== 'anon' && !rawUid.startsWith('local_'));
  return {
    uid: hasValidUid ? rawUid : 'anon',
    email: '',
    displayName: 'Anônimo',
    provider: hasValidUid ? 'google' : 'local',
    seed: rawEmail.toLowerCase() || rawUid || 'anon',
  };
}

async function resolveAnonymousIdentity(overrides?: {
  uid?: string;
  email?: string;
  displayName?: string;
  provider?: 'google' | 'local';
}) {
  const base = resolveBaseIdentity(overrides);
  const userHash = await computeUserHash(base.seed);
  return {
    uid: base.uid,
    email: base.email,
    displayName: base.displayName,
    provider: base.provider,
    userHash,
  };
}

function resolveAnonymousIdentitySync(overrides?: {
  uid?: string;
  email?: string;
  displayName?: string;
  provider?: 'google' | 'local';
}) {
  const base = resolveBaseIdentity(overrides);
  let userHash = 'anon';
  if (base.seed && base.seed !== 'anon' && !base.seed.startsWith('local_')) {
    userHash = userHashCache.get(base.seed) || deterministicFallbackHash(`silenon_v1:${base.seed}`);
    userHashCache.set(base.seed, userHash);
  }
  return {
    uid: base.uid,
    email: base.email,
    displayName: base.displayName,
    provider: base.provider,
    userHash,
  };
}

function detectDeviceType(): 'mobile' | 'desktop' {
  if (typeof window === 'undefined') return 'desktop';
  const ua = String(navigator.userAgent || '');
  if (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(ua)) {
    return 'mobile';
  }
  if (typeof window.innerWidth === 'number' && window.innerWidth > 0 && window.innerWidth <= 768) {
    return 'mobile';
  }
  return 'desktop';
}

function detectIsPwa(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if ((window as unknown as { __pwaAppInstalled?: boolean }).__pwaAppInstalled === true) {
      return true;
    }
    if (window.matchMedia?.('(display-mode: standalone)').matches) {
      return true;
    }
    if ((navigator as unknown as { standalone?: boolean }).standalone === true) {
      return true;
    }
  } catch {
    // Ignore media query errors
  }
  return false;
}

const sessionStartedAt = Date.now();
let heartbeatIntervalId: number | null = null;
let appOpenRecordedInSession = false;
const reportedCrashFingerprints = new Set<string>();

let inMemoryQueue: TelemetryEventDoc[] = [];
let queueLoadedFromStorage = false;
let pendingIdlePersist = false;
let isFlushingQueue = false;

function scheduleIdleTask(fn: () => void): void {
  if (typeof window === 'undefined') {
    fn();
    return;
  }
  const win = window as unknown as {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  };
  if (typeof win.requestIdleCallback === 'function') {
    win.requestIdleCallback(() => fn(), { timeout: 1000 });
  } else {
    window.setTimeout(fn, 50);
  }
}

function encodeQueuePayload(items: TelemetryEventDoc[]): string {
  const json = JSON.stringify(items);
  try {
    return btoa(encodeURIComponent(json));
  } catch {
    return json;
  }
}

function decodeQueuePayload(raw: string): TelemetryEventDoc[] {
  if (!raw) return [];
  try {
    const json = raw.trim().startsWith('[') ? raw : decodeURIComponent(atob(raw));
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function ensureQueueLoaded(): void {
  if (queueLoadedFromStorage || typeof window === 'undefined') return;
  queueLoadedFromStorage = true;
  try {
    const raw = localStorage.getItem(TELEMETRY_QUEUE_KEY);
    if (!raw) return;
    const decoded = decodeQueuePayload(raw);
    const cutoff = Date.now() - QUEUE_TTL_MS;
    const valid = decoded.filter(
      (item) =>
        item &&
        typeof item.eventId === 'string' &&
        typeof item.type === 'string' &&
        typeof item.createdAt === 'number' &&
        item.createdAt >= cutoff
    );
    const mergedMap = new Map<string, TelemetryEventDoc>();
    for (const item of [...valid, ...inMemoryQueue]) {
      mergedMap.set(item.eventId, item);
    }
    inMemoryQueue = Array.from(mergedMap.values()).slice(-MAX_QUEUE_ITEMS);
  } catch {
    // Storage blocked (Private/WebView) — fallback to inMemoryQueue
  }
}

function persistQueueSoon(): void {
  if (pendingIdlePersist || typeof window === 'undefined') return;
  pendingIdlePersist = true;
  scheduleIdleTask(() => {
    pendingIdlePersist = false;
    try {
      const cutoff = Date.now() - QUEUE_TTL_MS;
      inMemoryQueue = inMemoryQueue
        .filter((item) => item && typeof item.createdAt === 'number' && item.createdAt >= cutoff)
        .slice(-MAX_QUEUE_ITEMS);
      if (inMemoryQueue.length === 0) {
        localStorage.removeItem(TELEMETRY_QUEUE_KEY);
      } else {
        localStorage.setItem(TELEMETRY_QUEUE_KEY, encodeQueuePayload(inMemoryQueue));
      }
    } catch {
      // In-memory queue remains active
    }
  });
}

function enqueueTelemetryEvent(event: TelemetryEventDoc): void {
  ensureQueueLoaded();
  const cutoff = Date.now() - QUEUE_TTL_MS;
  inMemoryQueue = inMemoryQueue.filter((item) => item.createdAt >= cutoff && item.eventId !== event.eventId);
  inMemoryQueue.push(event);
  if (inMemoryQueue.length > MAX_QUEUE_ITEMS) {
    inMemoryQueue = inMemoryQueue.slice(-MAX_QUEUE_ITEMS);
  }
  persistQueueSoon();
}

function removeEventsFromQueue(eventIds: string[]): void {
  if (eventIds.length === 0) return;
  const idSet = new Set(eventIds);
  inMemoryQueue = inMemoryQueue.filter((item) => !idSet.has(item.eventId));
  persistQueueSoon();
}

function buildDailyIncrementForEvent(type: TelemetryEventType, dateKey: string, now: number): Record<string, unknown> {
  const dailyIncrement: Record<string, unknown> = {
    dateKey,
    lastEventAt: now,
  };
  if (type === 'app_open') dailyIncrement.appOpens = increment(1);
  if (type === 'google_login') dailyIncrement.googleLogins = increment(1);
  if (type === 'question_answered') dailyIncrement.questionsAnswered = increment(1);
  if (type === 'simulado_completed') dailyIncrement.simuladosCompleted = increment(1);
  if (type === 'quat_used') dailyIncrement.quatUses = increment(1);
  if (type === 'strive_used') dailyIncrement.striveUses = increment(1);
  return dailyIncrement;
}

async function sendViaIngestEndpoint(payload: {
  session?: TelemetrySessionDoc;
  events?: TelemetryEventDoc[];
}): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  try {
    const res = await fetch('/api/telemetry/ingest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true,
    });
    if (!res.ok || res.status === 429) {
      return false;
    }
    const data = (await res.json().catch(() => null)) as { status?: string } | null;
    return data?.status === 'ok';
  } catch {
    return false;
  }
}

async function deliverSingleEvent(eventPayload: TelemetryEventDoc): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  try {
    const dailyInc = buildDailyIncrementForEvent(
      eventPayload.type,
      eventPayload.dateKey,
      eventPayload.createdAt
    );
    await Promise.all([
      setDoc(doc(db, 'telemetry_events', eventPayload.eventId), eventPayload),
      setDoc(doc(db, 'telemetry_daily', eventPayload.dateKey), dailyInc, { merge: true }),
    ]);
    return true;
  } catch {
    return await sendViaIngestEndpoint({ events: [eventPayload] });
  }
}

export async function flushTelemetryQueue(): Promise<void> {
  if (typeof window === 'undefined' || isFlushingQueue) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  ensureQueueLoaded();
  if (inMemoryQueue.length === 0) return;

  isFlushingQueue = true;
  try {
    const maxBatches = 10;
    let batchesSent = 0;
    while (inMemoryQueue.length > 0 && batchesSent < maxBatches) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        break;
      }
      const batch = inMemoryQueue.slice(0, 25);
      const ok = await sendViaIngestEndpoint({ events: batch });
      if (!ok) {
        break;
      }
      removeEventsFromQueue(batch.map((e) => e.eventId));
      batchesSent += 1;
    }
  } finally {
    isFlushingQueue = false;
  }
}

function buildSessionPayloadSync(
  online: boolean,
  overrides?: {
    uid?: string;
    email?: string;
    displayName?: string;
    provider?: 'google' | 'local';
  }
): TelemetrySessionDoc {
  const sessionId = getOrCreateSessionId();
  const visitorId = getOrCreateVisitorId();
  const { uid, email, displayName, provider, userHash } = resolveAnonymousIdentitySync(overrides);
  const now = Date.now();
  return {
    sessionId,
    visitorId,
    uid,
    email,
    displayName,
    provider,
    userHash,
    appVersion: String(APP_VERSION || '1.7.8').slice(0, 32),
    deviceType: detectDeviceType(),
    isPwa: detectIsPwa(),
    online,
    startedAt: sessionStartedAt,
    lastSeenAt: now,
    dateKey: getTodayDateKey(),
    userAgent: String(navigator.userAgent || '').slice(0, 300),
    path: String(window.location.pathname || '/').slice(0, 120),
  };
}

export async function upsertTelemetrySession(overrides?: {
  uid?: string;
  email?: string;
  displayName?: string;
  provider?: 'google' | 'local';
  online?: boolean;
}): Promise<void> {
  if (typeof window === 'undefined') return;
  const sessionId = getOrCreateSessionId();
  const visitorId = getOrCreateVisitorId();
  const { uid, email, displayName, provider, userHash } = await resolveAnonymousIdentity(overrides);
  const now = Date.now();
  const payload: TelemetrySessionDoc = {
    sessionId,
    visitorId,
    uid,
    email,
    displayName,
    provider,
    userHash,
    appVersion: String(APP_VERSION || '1.7.8').slice(0, 32),
    deviceType: detectDeviceType(),
    isPwa: detectIsPwa(),
    online: overrides?.online !== false,
    startedAt: sessionStartedAt,
    lastSeenAt: now,
    dateKey: getTodayDateKey(),
    userAgent: String(navigator.userAgent || '').slice(0, 300),
    path: String(window.location.pathname || '/').slice(0, 120),
  };

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return;
  }

  try {
    await setDoc(doc(db, 'telemetry_sessions', sessionId), payload, { merge: true });
  } catch {
    await sendViaIngestEndpoint({ session: payload });
  }
}

export async function trackTelemetryEvent(
  type: TelemetryEventType,
  detail: string = '',
  identityOverrides?: {
    uid?: string;
    email?: string;
    displayName?: string;
    provider?: 'google' | 'local';
  }
): Promise<void> {
  if (typeof window === 'undefined') return;
  const now = Date.now();
  const dateKey = getTodayDateKey();
  const sessionId = getOrCreateSessionId();
  const visitorId = getOrCreateVisitorId();
  const { uid, email, provider, userHash } = await resolveAnonymousIdentity(identityOverrides);
  const eventId = `evt_${now}_${Math.random().toString(36).slice(2, 8)}`;

  const eventPayload: TelemetryEventDoc = {
    eventId,
    type,
    sessionId,
    visitorId,
    uid,
    email,
    provider,
    userHash,
    detail: String(detail || '').slice(0, 240),
    createdAt: now,
    dateKey,
  };

  enqueueTelemetryEvent(eventPayload);

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return;
  }

  const delivered = await deliverSingleEvent(eventPayload);
  if (delivered) {
    removeEventsFromQueue([eventId]);
    if (inMemoryQueue.length > 0) {
      scheduleIdleTask(() => {
        void flushTelemetryQueue();
      });
    }
  }
}

function flushOnHideOrPageHide(): void {
  if (typeof window === 'undefined') return;
  ensureQueueLoaded();
  const session = buildSessionPayloadSync(false);
  const pendingBatch = inMemoryQueue.slice(0, 35);
  const body = JSON.stringify({
    session,
    events: pendingBatch,
  });

  let sentViaBeacon = false;
  try {
    if (typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([body], { type: 'application/json' });
      sentViaBeacon = navigator.sendBeacon('/api/telemetry/ingest', blob);
    }
  } catch {
    sentViaBeacon = false;
  }

  if (sentViaBeacon) {
    if (pendingBatch.length > 0) {
      removeEventsFromQueue(pendingBatch.map((e) => e.eventId));
    }
    return;
  }

  try {
    void fetch('/api/telemetry/ingest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    })
      .then(async (res) => {
        if (!res.ok || res.status === 429 || pendingBatch.length === 0) return;
        const data = (await res.json().catch(() => null)) as { status?: string } | null;
        if (data?.status === 'ok') {
          removeEventsFromQueue(pendingBatch.map((e) => e.eventId));
        }
      })
      .catch(() => {});
  } catch {
    // Non-blocking fallback
  }
}

export function startTelemetryLifecycle(): () => void {
  if (typeof window === 'undefined') return () => {};

  ensureQueueLoaded();

  if (!appOpenRecordedInSession) {
    appOpenRecordedInSession = true;
    void upsertTelemetrySession({ online: true });
    void trackTelemetryEvent('app_open', 'Abertura do aplicativo');
  } else {
    void upsertTelemetrySession({ online: true });
    void flushTelemetryQueue();
  }

  if (heartbeatIntervalId !== null) {
    window.clearInterval(heartbeatIntervalId);
  }
  heartbeatIntervalId = window.setInterval(() => {
    if (document.visibilityState === 'visible') {
      void upsertTelemetrySession({ online: true });
      if (inMemoryQueue.length > 0) {
        void flushTelemetryQueue();
      }
    }
  }, 90000);

  const handleVisibility = () => {
    if (document.visibilityState === 'visible') {
      void upsertTelemetrySession({ online: true });
      void flushTelemetryQueue();
    } else if (document.visibilityState === 'hidden') {
      flushOnHideOrPageHide();
    }
  };

  const handlePageHide = () => {
    flushOnHideOrPageHide();
  };

  const handleOnline = () => {
    void upsertTelemetrySession({ online: true });
    void flushTelemetryQueue();
  };

  const handleGlobalError = (event: ErrorEvent) => {
    const rawMsg = String(event?.message || event?.error?.message || 'Erro desconhecido')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 180);
    if (!rawMsg) return;
    const detail = `${APP_VERSION}:${rawMsg}`.slice(0, 240);
    if (reportedCrashFingerprints.has(detail)) return;
    reportedCrashFingerprints.add(detail);
    void trackTelemetryEvent('app_crash', detail);
  };

  const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
    const reason = event?.reason;
    const rawMsg = String(
      reason instanceof Error ? reason.message : typeof reason === 'string' ? reason : 'Promise rejeitada'
    )
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 180);
    if (!rawMsg) return;
    const detail = `${APP_VERSION}:${rawMsg}`.slice(0, 240);
    if (reportedCrashFingerprints.has(detail)) return;
    reportedCrashFingerprints.add(detail);
    void trackTelemetryEvent('app_crash', detail);
  };

  const handleAppInstalled = () => {
    void trackTelemetryEvent('feature_used', 'pwa_installed');
  };

  document.addEventListener('visibilitychange', handleVisibility);
  window.addEventListener('pagehide', handlePageHide);
  window.addEventListener('online', handleOnline);
  window.addEventListener('error', handleGlobalError);
  window.addEventListener('unhandledrejection', handleUnhandledRejection);
  window.addEventListener('appinstalled', handleAppInstalled);

  return () => {
    if (heartbeatIntervalId !== null) {
      window.clearInterval(heartbeatIntervalId);
      heartbeatIntervalId = null;
    }
    document.removeEventListener('visibilitychange', handleVisibility);
    window.removeEventListener('pagehide', handlePageHide);
    window.removeEventListener('online', handleOnline);
    window.removeEventListener('error', handleGlobalError);
    window.removeEventListener('unhandledrejection', handleUnhandledRejection);
    window.removeEventListener('appinstalled', handleAppInstalled);
  };
}

export function subscribeTelemetrySessions(
  onUpdate: (sessions: TelemetrySessionDoc[]) => void,
  onError?: (err: Error) => void
): () => void {
  if (!isTelemetryAdminUser(auth.currentUser?.email)) {
    return () => {};
  }
  const q = query(
    collection(db, 'telemetry_sessions'),
    orderBy('lastSeenAt', 'desc'),
    limit(60)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs.map((d) => d.data() as TelemetrySessionDoc);
      onUpdate(list);
    },
    (err) => {
      onError?.(err);
    }
  );
}

export function subscribeTelemetryDaily(
  dateKey: string,
  onUpdate: (daily: TelemetryDailyDoc | null) => void,
  onError?: (err: Error) => void
): () => void {
  if (!isTelemetryAdminUser(auth.currentUser?.email)) {
    return () => {};
  }
  return onSnapshot(
    doc(db, 'telemetry_daily', dateKey),
    (snap) => {
      onUpdate(snap.exists() ? (snap.data() as TelemetryDailyDoc) : null);
    },
    (err) => {
      onError?.(err);
    }
  );
}

export function subscribeTelemetryEvents(
  onUpdate: (events: TelemetryEventDoc[]) => void,
  onError?: (err: Error) => void
): () => void {
  if (!isTelemetryAdminUser(auth.currentUser?.email)) {
    return () => {};
  }
  const q = query(
    collection(db, 'telemetry_events'),
    orderBy('createdAt', 'desc'),
    limit(120)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs.map((d) => d.data() as TelemetryEventDoc);
      onUpdate(list);
    },
    (err) => {
      onError?.(err);
    }
  );
}
