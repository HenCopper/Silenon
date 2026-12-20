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
import { auth, db, ensureTelemetryAnonymousAuth, isGoogleFirebaseUser } from './firebase';
import { APP_VERSION } from './versionManager';

export const ADMIN_DEBUG_EMAIL = 'paulohenrique.manager@gmail.com';

export function isTelemetryAdminUser(email?: string | null): boolean {
  return String(email || '').trim().toLowerCase() === ADMIN_DEBUG_EMAIL;
}

export type TelemetryProvider = 'google' | 'anonymous' | 'local';

export type TelemetryEventType =
  | 'app_open'
  | 'google_login'
  | 'identity_link'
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
  provider: TelemetryProvider;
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
  provider: TelemetryProvider;
  userHash?: string;
  detail: string;
  createdAt: number;
  dateKey: string;
}

export interface TelemetryIdentityLinkDoc {
  linkId: string;
  visitorId: string;
  googleUid: string;
  uid: string;
  previousAnonymousUid?: string;
  userHash?: string;
  linkedAt: number;
  dateKey: string;
}

export interface UnifiedTelemetryUser {
  canonicalUserId: string;
  isGoogleUser: boolean;
  googleUid?: string;
  displayLabel: string;
  email: string;
  visitorIds: string[];
  deviceCount: number;
  onlineDeviceCount: number;
  isOnline: boolean;
  anonymousSessionsCount: number;
  googleSessionsCount: number;
  totalSessionsCount: number;
  eventsCount: number;
  anonymousEventsCount: number;
  googleEventsCount: number;
  lastSeenAt: number;
  latestAppVersion?: string;
  deviceTypes: Array<'mobile' | 'desktop'>;
}

export interface UnifiedTelemetrySummary {
  onlineDevicesCount: number;
  estimatedUniquePeopleCount: number;
  totalUniqueUsersCount: number;
  googleUsersCount: number;
  anonymousOnlyUsersCount: number;
  googleLoginConversionRate: number;
  multiDeviceUsersCount: number;
  totalAnonymousSessionsCount: number;
  totalGoogleSessionsCount: number;
  unifiedUsers: UnifiedTelemetryUser[];
  multiDeviceHashes: Map<string, number>;
  hashToOnlineDevices: Map<string, Set<string>>;
  canonicalDeviceCounts: Map<string, number>;
  sessionCanonicalMap: Map<string, string>;
  modeCounts: Record<string, number>;
  totalModeViews: number;
  aiErrorEntries: Array<[string, number]>;
  totalAiErrors: number;
  crashEvents: TelemetryEventDoc[];
}

const VISITOR_STORAGE_KEY = 'silenon_telemetry_visitor_id_v1';
const SESSION_STORAGE_KEY = 'silenon_telemetry_session_id_v1';
const SESSION_OWNER_UID_KEY = 'silenon_telemetry_session_uid_v1';
const ANON_HISTORY_STORAGE_KEY = 'silenon_telemetry_anon_history_v1';
const LINKED_IDENTITIES_STORAGE_KEY = 'silenon_telemetry_linked_identities_v1';
const TELEMETRY_QUEUE_KEY = 'memoriz_telemetry_queue_v1';
const MAX_QUEUE_ITEMS = 150;
const QUEUE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

interface LocalAnonymousHistory {
  hadAnonymousSessions: boolean;
  lastAnonymousUid?: string;
}

export function getTodayDateKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getOrCreateVisitorId(): string {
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

let sessionStartedAt = Date.now();

function generateFreshSessionId(): string {
  return `ses_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Returns the current tab sessionId. If the authenticated Firebase Auth UID changed
 * (e.g. Anonymous -> Google login, or Google sign-out -> new Anonymous UID), rotates
 * to a fresh sessionId so we never overwrite another UID's session document in Firestore
 * and preserve anonymous vs. Google sessions separately.
 */
function getOrCreateSessionId(activeUid?: string): string {
  if (typeof window === 'undefined') return 'srv_session';
  const normalizedUid = String(activeUid || '').trim();
  try {
    let existing = sessionStorage.getItem(SESSION_STORAGE_KEY);
    const storedOwnerUid = sessionStorage.getItem(SESSION_OWNER_UID_KEY) || '';

    if (existing && normalizedUid && storedOwnerUid && storedOwnerUid !== normalizedUid) {
      existing = generateFreshSessionId();
      sessionStartedAt = Date.now();
      sessionStorage.setItem(SESSION_STORAGE_KEY, existing);
      sessionStorage.setItem(SESSION_OWNER_UID_KEY, normalizedUid);
      return existing;
    }

    if (!existing) {
      existing = generateFreshSessionId();
      sessionStartedAt = Date.now();
      sessionStorage.setItem(SESSION_STORAGE_KEY, existing);
    }

    if (normalizedUid && !storedOwnerUid) {
      sessionStorage.setItem(SESSION_OWNER_UID_KEY, normalizedUid);
    }

    return existing;
  } catch {
    return generateFreshSessionId();
  }
}

function readLocalAnonymousHistory(): LocalAnonymousHistory {
  if (typeof window === 'undefined') return { hadAnonymousSessions: false };
  try {
    const raw = localStorage.getItem(ANON_HISTORY_STORAGE_KEY);
    if (!raw) return { hadAnonymousSessions: false };
    const parsed = JSON.parse(raw) as Partial<LocalAnonymousHistory>;
    return {
      hadAnonymousSessions: Boolean(parsed?.hadAnonymousSessions),
      lastAnonymousUid:
        typeof parsed?.lastAnonymousUid === 'string' && parsed.lastAnonymousUid.trim()
          ? parsed.lastAnonymousUid.trim()
          : undefined,
    };
  } catch {
    return { hadAnonymousSessions: false };
  }
}

function recordLocalAnonymousActivity(anonymousUid?: string): void {
  if (typeof window === 'undefined') return;
  try {
    const prev = readLocalAnonymousHistory();
    const cleanUid =
      typeof anonymousUid === 'string' &&
      anonymousUid.trim() &&
      anonymousUid.trim() !== 'anon' &&
      !anonymousUid.trim().startsWith('local_')
        ? anonymousUid.trim().slice(0, 128)
        : prev.lastAnonymousUid;
    const next: LocalAnonymousHistory = {
      hadAnonymousSessions: true,
      ...(cleanUid ? { lastAnonymousUid: cleanUid } : {}),
    };
    localStorage.setItem(ANON_HISTORY_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
}

function readRecordedIdentityLinks(): Record<string, number> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(LINKED_IDENTITIES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return {};
    const result: Record<string, number> = {};
    for (const [key, val] of Object.entries(parsed)) {
      if (typeof val === 'number' && Number.isFinite(val)) {
        result[key] = val;
      }
    }
    return result;
  } catch {
    return {};
  }
}

function markIdentityLinkRecorded(pairKey: string, linkedAt: number): void {
  if (typeof window === 'undefined') return;
  try {
    const existing = readRecordedIdentityLinks();
    existing[pairKey] = linkedAt;
    localStorage.setItem(LINKED_IDENTITIES_STORAGE_KEY, JSON.stringify(existing));
  } catch {
    // Ignore storage errors
  }
}

export function buildIdentityLinkId(visitorId: string, googleUid: string): string {
  const safeVis = String(visitorId || 'vis')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 48);
  const safeUid = String(googleUid || 'uid')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 64);
  return `lnk_${safeVis}__${safeUid}`.slice(0, 128);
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
    // Fall back to deterministic hash below
  }

  const fallback = deterministicFallbackHash(`silenon_v1:${clean}`);
  userHashCache.set(clean, fallback);
  return fallback;
}

function isValidRealUid(uid: string): boolean {
  return Boolean(uid && uid !== 'anon' && !uid.startsWith('local_'));
}

async function ensureTelemetryAuthReady(): Promise<void> {
  if (auth.currentUser) return;
  if (typeof ensureTelemetryAnonymousAuth !== 'function') return;
  try {
    await ensureTelemetryAnonymousAuth();
  } catch {
    // Silent fallback to local queue
  }
}

function resolveBaseIdentity(overrides?: {
  uid?: string;
  email?: string;
  displayName?: string;
  provider?: TelemetryProvider;
}): {
  uid: string;
  email: string;
  displayName: string;
  provider: TelemetryProvider;
  seed: string;
} {
  const fbUser = auth.currentUser;
  const fbIsGoogle =
    typeof isGoogleFirebaseUser === 'function'
      ? isGoogleFirebaseUser(fbUser)
      : Boolean(fbUser && !fbUser.isAnonymous);
  const fbIsAnonymous = Boolean(fbUser && fbUser.isAnonymous);

  const overrideEmail = String(overrides?.email || '').trim().slice(0, 150);
  const fbEmail = fbIsGoogle ? String(fbUser?.email || '').trim().slice(0, 150) : '';
  const rawEmail = overrideEmail || fbEmail;

  const isGoogle =
    overrides?.provider === 'google' ||
    (fbIsGoogle && overrides?.provider !== 'anonymous' && overrides?.provider !== 'local') ||
    Boolean(rawEmail);

  if (isGoogle) {
    const rawUid = String((fbIsGoogle ? fbUser?.uid : '') || overrides?.uid || '').trim().slice(0, 128);
    const hasValidUid = isValidRealUid(rawUid);
    return {
      uid: hasValidUid ? rawUid : 'anon',
      email: '',
      displayName: 'Anônimo',
      provider: hasValidUid ? 'google' : 'local',
      seed: rawEmail.toLowerCase() || (hasValidUid ? rawUid : 'anon'),
    };
  }

  const anonUid = String(
    (fbIsAnonymous ? fbUser?.uid : '') ||
      (overrides?.provider === 'anonymous' ? overrides?.uid || '' : '')
  )
    .trim()
    .slice(0, 128);

  if (isValidRealUid(anonUid)) {
    recordLocalAnonymousActivity(anonUid);
    return {
      uid: anonUid,
      email: '',
      displayName: 'Anônimo',
      provider: 'anonymous',
      seed: 'anon',
    };
  }

  recordLocalAnonymousActivity();
  return {
    uid: 'anon',
    email: '',
    displayName: 'Anônimo',
    provider: 'local',
    seed: 'anon',
  };
}

async function resolveAnonymousIdentity(overrides?: {
  uid?: string;
  email?: string;
  displayName?: string;
  provider?: TelemetryProvider;
}) {
  const base = resolveBaseIdentity(overrides);
  const userHash = base.provider === 'google' ? await computeUserHash(base.seed) : 'anon';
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
  provider?: TelemetryProvider;
}) {
  const base = resolveBaseIdentity(overrides);
  let userHash = 'anon';
  if (base.provider === 'google' && base.seed && base.seed !== 'anon' && !base.seed.startsWith('local_')) {
    const cached = userHashCache.get(base.seed);
    if (cached) {
      userHash = cached;
    } else {
      userHash = deterministicFallbackHash(`silenon_v1:${base.seed}`);
      if (typeof window !== 'undefined' && window.crypto?.subtle) {
        // Warm SHA-256 asynchronously without poisoning the cache with fallback hash
        void computeUserHash(base.seed);
      } else {
        userHashCache.set(base.seed, userHash);
      }
    }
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

function persistQueueNow(): void {
  if (typeof window === 'undefined') return;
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
}

function persistQueueSoon(): void {
  if (pendingIdlePersist || typeof window === 'undefined') return;
  pendingIdlePersist = true;
  scheduleIdleTask(() => {
    pendingIdlePersist = false;
    persistQueueNow();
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

function removeEventsFromQueue(eventIds: string[], immediate = false): void {
  if (eventIds.length === 0) return;
  const idSet = new Set(eventIds);
  inMemoryQueue = inMemoryQueue.filter((item) => !idSet.has(item.eventId));
  if (immediate) {
    persistQueueNow();
  } else {
    persistQueueSoon();
  }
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

async function getOptionalAuthHeader(): Promise<Record<string, string>> {
  const currentUser = auth.currentUser;
  if (!currentUser || typeof currentUser.getIdToken !== 'function') {
    return {};
  }
  try {
    const token = await currentUser.getIdToken();
    if (token) {
      return { Authorization: `Bearer ${token}` };
    }
  } catch {
    // Proceed without auth header
  }
  return {};
}

async function sendViaIngestEndpoint(payload: {
  session?: TelemetrySessionDoc;
  events?: TelemetryEventDoc[];
  identityLink?: TelemetryIdentityLinkDoc;
}): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  try {
    const authHeader = await getOptionalAuthHeader();
    const res = await fetch('/api/telemetry/ingest', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeader,
      },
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
    await ensureTelemetryAuthReady();
    const activeAuthUid = auth.currentUser?.uid || '';
    const activeIsAnonymous = Boolean(auth.currentUser?.isAnonymous);

    const maxBatches = 10;
    let batchesSent = 0;
    while (inMemoryQueue.length > 0 && batchesSent < maxBatches) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        break;
      }
      const rawBatch = inMemoryQueue.slice(0, 25);
      // Enrich queued offline events that lacked an auth UID once Firebase Auth is available,
      // while preserving original 'local'/'anonymous' provider classification.
      const batch = activeAuthUid
        ? rawBatch.map((ev) =>
            !isValidRealUid(ev.uid)
              ? {
                  ...ev,
                  uid: activeAuthUid,
                  provider: ev.provider === 'local' && activeIsAnonymous ? ('anonymous' as const) : ev.provider,
                }
              : ev
          )
        : rawBatch;
      const ok = await sendViaIngestEndpoint({ events: batch });
      if (!ok) {
        break;
      }
      removeEventsFromQueue(rawBatch.map((e) => e.eventId));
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
    provider?: TelemetryProvider;
  }
): TelemetrySessionDoc {
  const visitorId = getOrCreateVisitorId();
  const { uid, email, displayName, provider, userHash } = resolveAnonymousIdentitySync(overrides);
  const sessionId = getOrCreateSessionId(uid);
  const now = Date.now();
  return {
    sessionId,
    visitorId,
    uid,
    email,
    displayName,
    provider,
    userHash,
    appVersion: String(APP_VERSION || '1.7.92').slice(0, 32),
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

export async function registerTelemetryIdentityLink(params: {
  googleUid: string;
  email?: string;
  previousAnonymousUid?: string;
}): Promise<void> {
  if (typeof window === 'undefined') return;
  const googleUid = String(params.googleUid || '').trim().slice(0, 128);
  if (!isValidRealUid(googleUid)) return;

  const visitorId = getOrCreateVisitorId();
  const pairKey = `${visitorId}::${googleUid}`;
  const recordedLinks = readRecordedIdentityLinks();
  if (recordedLinks[pairKey]) {
    return;
  }

  const localAnonHistory = readLocalAnonymousHistory();
  const previousAnonymousUid =
    (params.previousAnonymousUid && isValidRealUid(params.previousAnonymousUid)
      ? params.previousAnonymousUid.trim().slice(0, 128)
      : localAnonHistory.lastAnonymousUid) || '';

  const now = Date.now();
  const dateKey = getTodayDateKey();
  const linkId = buildIdentityLinkId(visitorId, googleUid);
  const userHash = await computeUserHash(
    String(params.email || '').trim().toLowerCase() || googleUid
  );

  const linkDoc: TelemetryIdentityLinkDoc = {
    linkId,
    visitorId,
    googleUid,
    uid: googleUid,
    ...(previousAnonymousUid ? { previousAnonymousUid } : {}),
    userHash,
    linkedAt: now,
    dateKey,
  };

  markIdentityLinkRecorded(pairKey, now);

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return;
  }

  try {
    await setDoc(doc(db, 'telemetry_identity_links', linkId), linkDoc, { merge: true });
  } catch {
    await sendViaIngestEndpoint({ identityLink: linkDoc });
  }

  if (localAnonHistory.hadAnonymousSessions || previousAnonymousUid) {
    const detail = previousAnonymousUid
      ? `visitor_link:${visitorId}->${googleUid} (anon:${previousAnonymousUid})`
      : `visitor_link:${visitorId}->${googleUid}`;
    void trackTelemetryEvent('identity_link', detail, {
      uid: googleUid,
      email: params.email || '',
      provider: 'google',
    });
  }
}

export async function upsertTelemetrySession(overrides?: {
  uid?: string;
  email?: string;
  displayName?: string;
  provider?: TelemetryProvider;
  online?: boolean;
}): Promise<void> {
  if (typeof window === 'undefined') return;
  if (overrides?.provider !== 'google') {
    await ensureTelemetryAuthReady();
  }
  const visitorId = getOrCreateVisitorId();
  const { uid, email, displayName, provider, userHash } = await resolveAnonymousIdentity(overrides);
  const sessionId = getOrCreateSessionId(uid);
  const now = Date.now();
  const payload: TelemetrySessionDoc = {
    sessionId,
    visitorId,
    uid,
    email,
    displayName,
    provider,
    userHash,
    appVersion: String(APP_VERSION || '1.7.92').slice(0, 32),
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
    provider?: TelemetryProvider;
  }
): Promise<void> {
  if (typeof window === 'undefined') return;
  if (identityOverrides?.provider !== 'google') {
    await ensureTelemetryAuthReady();
  }
  const now = Date.now();
  const dateKey = getTodayDateKey();
  const visitorId = getOrCreateVisitorId();
  const { uid, email, provider, userHash } = await resolveAnonymousIdentity(identityOverrides);
  const sessionId = getOrCreateSessionId(uid);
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

let lastHideFlushAt = 0;
const HIDE_FLUSH_DEDUP_WINDOW_MS = 2000;

function flushOnHideOrPageHide(): void {
  if (typeof window === 'undefined') return;
  ensureQueueLoaded();
  // Always flush local queue synchronously before unload even if offline
  persistQueueNow();

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return;
  }

  const now = Date.now();
  if (now - lastHideFlushAt < HIDE_FLUSH_DEDUP_WINDOW_MS) {
    return;
  }
  lastHideFlushAt = now;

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
      removeEventsFromQueue(
        pendingBatch.map((e) => e.eventId),
        true
      );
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
          removeEventsFromQueue(
            pendingBatch.map((e) => e.eventId),
            true
          );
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

  const bootstrapTelemetry = async () => {
    await ensureTelemetryAuthReady();
    if (!appOpenRecordedInSession) {
      appOpenRecordedInSession = true;
      await upsertTelemetrySession({ online: true });
      await trackTelemetryEvent('app_open', 'Abertura do aplicativo');
    } else {
      await upsertTelemetrySession({ online: true });
      await flushTelemetryQueue();
    }
  };
  void bootstrapTelemetry();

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

/**
 * Unifies sessions, events, and explicit visitorId -> googleUid links into canonical people.
 * Rules:
 * - Sessions/events that already carry a Google uid ALWAYS remain under that googleUid (never stolen by another Google login on the same browser).
 * - Anonymous/local sessions/events on a visitorId are linked to the matching googleUid via explicit identity links or observed Google login on that visitorId.
 * - Multi-device logins (e.g. Phone A pre+post login + Phone B) collapse into a single canonicalUserId = googleUid.
 * - Pure anonymous visitors remain grouped by canonicalUserId = visitorId.
 */
export function buildUnifiedTelemetrySummary(params: {
  sessions: TelemetrySessionDoc[];
  events: TelemetryEventDoc[];
  identityLinks?: TelemetryIdentityLinkDoc[];
  nowTick: number;
  onlineThresholdMs: number;
}): UnifiedTelemetrySummary {
  const { sessions, events, identityLinks = [], nowTick, onlineThresholdMs } = params;

  const isDirectGoogleRecord = (rec: {
    provider?: TelemetryProvider;
    uid?: string;
    email?: string;
  }): boolean => {
    return Boolean(
      (rec.provider === 'google' || Boolean(rec.email && rec.email.trim())) &&
        rec.uid &&
        isValidRealUid(rec.uid)
    );
  };

  interface VisitorLinkRecord {
    googleUid: string;
    linkedAt: number;
    previousAnonymousUid?: string;
  }

  // Build visitorId -> chronological Google identity links AND anonUid -> googleUid map
  const visitorLinksMap = new Map<string, VisitorLinkRecord[]>();
  const anonUidToGoogleUid = new Map<string, string>();
  const googleUidDisplayMeta = new Map<string, { displayName: string; email: string }>();

  const registerLinkCandidate = (
    visitorId: string,
    googleUid: string,
    linkedAt: number,
    previousAnonymousUid?: string
  ) => {
    if (!visitorId || !isValidRealUid(googleUid)) return;
    if (previousAnonymousUid && isValidRealUid(previousAnonymousUid) && previousAnonymousUid !== googleUid) {
      if (!anonUidToGoogleUid.has(previousAnonymousUid)) {
        anonUidToGoogleUid.set(previousAnonymousUid, googleUid);
      }
    }
    let list = visitorLinksMap.get(visitorId);
    if (!list) {
      list = [];
      visitorLinksMap.set(visitorId, list);
    }
    const existing = list.find((item) => item.googleUid === googleUid);
    if (existing) {
      if (linkedAt > 0 && linkedAt < existing.linkedAt) {
        existing.linkedAt = linkedAt;
      }
      if (!existing.previousAnonymousUid && previousAnonymousUid) {
        existing.previousAnonymousUid = previousAnonymousUid;
      }
    } else {
      list.push({
        googleUid,
        linkedAt: linkedAt > 0 ? linkedAt : Number.MAX_SAFE_INTEGER,
        ...(previousAnonymousUid ? { previousAnonymousUid } : {}),
      });
    }
  };

  // 1. Explicit identity links from telemetry_identity_links
  for (const link of identityLinks) {
    if (!link?.visitorId || !link?.googleUid) continue;
    registerLinkCandidate(link.visitorId, link.googleUid, link.linkedAt, link.previousAnonymousUid);
  }

  // 2. Explicit identity_link events & google_login / google events
  for (const ev of events) {
    if (ev.type === 'identity_link' && ev.detail) {
      const m = ev.detail.match(/visitor_link:([^\s->]+)->([^\s(]+)(?:\s*\(anon:([^)]+)\))?/);
      if (m) {
        registerLinkCandidate(m[1], m[2], ev.createdAt, m[3]);
      }
    }
    if (isDirectGoogleRecord(ev)) {
      registerLinkCandidate(ev.visitorId, ev.uid, ev.createdAt);
      if (ev.email?.trim()) {
        const prev = googleUidDisplayMeta.get(ev.uid) || { displayName: '', email: '' };
        if (!prev.email) prev.email = ev.email.trim();
        googleUidDisplayMeta.set(ev.uid, prev);
      }
    }
  }

  // 3. Google sessions
  for (const s of sessions) {
    if (isDirectGoogleRecord(s)) {
      registerLinkCandidate(s.visitorId, s.uid, s.startedAt || s.lastSeenAt);
      const prev = googleUidDisplayMeta.get(s.uid) || { displayName: '', email: '' };
      if (s.displayName && s.displayName.trim() && s.displayName !== 'Anônimo' && !prev.displayName) {
        prev.displayName = s.displayName.trim();
      }
      if (s.email && s.email.trim() && !prev.email) {
        prev.email = s.email.trim();
      }
      googleUidDisplayMeta.set(s.uid, prev);
    }
  }

  // Sort links chronologically per visitorId
  visitorLinksMap.forEach((list) => {
    list.sort((a, b) => a.linkedAt - b.linkedAt);
  });

  const resolveCanonicalForAnonymous = (
    visitorId: string,
    anonUid: string | undefined,
    timestampMs: number
  ): { canonicalUserId: string; isGoogleUser: boolean; googleUid?: string } => {
    if (anonUid && anonUidToGoogleUid.has(anonUid)) {
      const gUid = anonUidToGoogleUid.get(anonUid)!;
      return { canonicalUserId: gUid, isGoogleUser: true, googleUid: gUid };
    }
    const links = visitorLinksMap.get(visitorId);
    if (!links || links.length === 0) {
      return { canonicalUserId: visitorId, isGoogleUser: false };
    }
    // Single Google user ever linked to this device -> unify all anonymous sessions on this device
    if (links.length === 1) {
      const gUid = links[0].googleUid;
      return { canonicalUserId: gUid, isGoogleUser: true, googleUid: gUid };
    }
    // Shared browser with multiple Google accounts: attach pre-login anonymous activity
    // to the first Google login that followed it, without stealing sessions across accounts
    const nextLogin = links.find((l) => l.linkedAt >= timestampMs);
    if (nextLogin) {
      return { canonicalUserId: nextLogin.googleUid, isGoogleUser: true, googleUid: nextLogin.googleUid };
    }
    return { canonicalUserId: visitorId, isGoogleUser: false };
  };

  interface UserAccumulator {
    canonicalUserId: string;
    isGoogleUser: boolean;
    googleUid?: string;
    displayName: string;
    email: string;
    visitorIds: Set<string>;
    onlineVisitorIds: Set<string>;
    anonymousSessionsCount: number;
    googleSessionsCount: number;
    eventsCount: number;
    anonymousEventsCount: number;
    googleEventsCount: number;
    lastSeenAt: number;
    latestAppVersion?: string;
    deviceTypes: Set<'mobile' | 'desktop'>;
  }

  const usersMap = new Map<string, UserAccumulator>();
  const ensureUser = (canonicalUserId: string, isGoogleUser: boolean, googleUid?: string): UserAccumulator => {
    let acc = usersMap.get(canonicalUserId);
    if (!acc) {
      const meta = googleUid ? googleUidDisplayMeta.get(googleUid) : undefined;
      acc = {
        canonicalUserId,
        isGoogleUser,
        googleUid,
        displayName: meta?.displayName || '',
        email: meta?.email || '',
        visitorIds: new Set<string>(),
        onlineVisitorIds: new Set<string>(),
        anonymousSessionsCount: 0,
        googleSessionsCount: 0,
        eventsCount: 0,
        anonymousEventsCount: 0,
        googleEventsCount: 0,
        lastSeenAt: 0,
        deviceTypes: new Set<'mobile' | 'desktop'>(),
      };
      usersMap.set(canonicalUserId, acc);
    } else if (isGoogleUser && !acc.isGoogleUser) {
      acc.isGoogleUser = true;
      acc.googleUid = googleUid || acc.googleUid;
    }
    return acc;
  };

  const onlineDeviceIds = new Set<string>();
  const onlinePersonKeys = new Set<string>();
  const hashToOnlineDevices = new Map<string, Set<string>>();
  const hashToAllDevices = new Map<string, Set<string>>();
  const sessionCanonicalMap = new Map<string, string>();
  let totalAnonymousSessionsCount = 0;
  let totalGoogleSessionsCount = 0;

  for (const s of sessions) {
    const devId = s.visitorId || s.sessionId;
    const isGoogleSess = isDirectGoogleRecord(s);
    const resolved = isGoogleSess
      ? { canonicalUserId: s.uid, isGoogleUser: true, googleUid: s.uid }
      : resolveCanonicalForAnonymous(devId, s.uid, s.startedAt || s.lastSeenAt || 0);

    sessionCanonicalMap.set(s.sessionId, resolved.canonicalUserId);

    const acc = ensureUser(resolved.canonicalUserId, resolved.isGoogleUser, resolved.googleUid);
    acc.visitorIds.add(devId);
    if (s.deviceType === 'mobile' || s.deviceType === 'desktop') {
      acc.deviceTypes.add(s.deviceType);
    }
    if (isGoogleSess) {
      acc.googleSessionsCount += 1;
      totalGoogleSessionsCount += 1;
      if (s.displayName && s.displayName.trim() && s.displayName !== 'Anônimo' && !acc.displayName) {
        acc.displayName = s.displayName.trim();
      }
      if (s.email && s.email.trim() && !acc.email) {
        acc.email = s.email.trim();
      }
    } else {
      acc.anonymousSessionsCount += 1;
      totalAnonymousSessionsCount += 1;
    }

    const seenTs = s.lastSeenAt || s.startedAt || 0;
    if (seenTs >= acc.lastSeenAt) {
      acc.lastSeenAt = seenTs;
      if (s.appVersion) {
        acc.latestAppVersion = s.appVersion;
      }
    }

    const uHash = s.userHash && s.userHash !== 'anon' ? s.userHash : null;
    if (uHash) {
      if (!hashToAllDevices.has(uHash)) {
        hashToAllDevices.set(uHash, new Set());
      }
      hashToAllDevices.get(uHash)!.add(devId);
    }

    const isLiveOnline = Boolean(s.online && nowTick - (s.lastSeenAt || 0) <= onlineThresholdMs);
    if (isLiveOnline) {
      onlineDeviceIds.add(devId);
      onlinePersonKeys.add(resolved.canonicalUserId);
      acc.onlineVisitorIds.add(devId);
      if (uHash) {
        if (!hashToOnlineDevices.has(uHash)) {
          hashToOnlineDevices.set(uHash, new Set());
        }
        hashToOnlineDevices.get(uHash)!.add(devId);
      }
    }
  }

  // Ensure explicit identity links with no recent session still preserve visitorId linkage
  for (const link of identityLinks) {
    if (!link?.googleUid || !link?.visitorId) continue;
    const acc = usersMap.get(link.googleUid);
    if (acc) {
      acc.visitorIds.add(link.visitorId);
    }
  }

  const modeCounts: Record<string, number> = {
    practice: 0,
    srs: 0,
    error_notebook: 0,
    map: 0,
    simulado: 0,
    metrics: 0,
  };
  let totalModeViews = 0;
  const aiErrorCounts = new Map<string, number>();
  let totalAiErrors = 0;
  const crashEvents: TelemetryEventDoc[] = [];

  for (const ev of events) {
    const devId = ev.visitorId || ev.sessionId || 'unknown';
    const isGoogleEv = isDirectGoogleRecord(ev);
    const resolved = isGoogleEv
      ? { canonicalUserId: ev.uid, isGoogleUser: true, googleUid: ev.uid }
      : sessionCanonicalMap.has(ev.sessionId)
        ? (() => {
            const cid = sessionCanonicalMap.get(ev.sessionId)!;
            const existingUser = usersMap.get(cid);
            return {
              canonicalUserId: cid,
              isGoogleUser: Boolean(existingUser?.isGoogleUser),
              googleUid: existingUser?.googleUid,
            };
          })()
        : resolveCanonicalForAnonymous(devId, ev.uid, ev.createdAt || 0);

    const acc = ensureUser(resolved.canonicalUserId, resolved.isGoogleUser, resolved.googleUid);
    acc.visitorIds.add(devId);
    acc.eventsCount += 1;
    if (isGoogleEv) {
      acc.googleEventsCount += 1;
    } else {
      acc.anonymousEventsCount += 1;
    }
    if ((ev.createdAt || 0) > acc.lastSeenAt) {
      acc.lastSeenAt = ev.createdAt || 0;
    }

    if (ev.type === 'mode_view') {
      const key = String(ev.detail || '').trim();
      if (key) {
        modeCounts[key] = (modeCounts[key] || 0) + 1;
        totalModeViews += 1;
      }
    } else if (ev.type === 'ai_model_error') {
      const key = String(ev.detail || 'unknown:error').trim();
      aiErrorCounts.set(key, (aiErrorCounts.get(key) || 0) + 1);
      totalAiErrors += 1;
    } else if (ev.type === 'app_crash') {
      crashEvents.push(ev);
    }
  }

  const unifiedUsers: UnifiedTelemetryUser[] = Array.from(usersMap.values())
    .map((acc): UnifiedTelemetryUser => {
      const shortId = acc.canonicalUserId.length > 14
        ? `${acc.canonicalUserId.slice(0, 8)}…${acc.canonicalUserId.slice(-4)}`
        : acc.canonicalUserId;
      const displayLabel = acc.isGoogleUser
        ? acc.displayName || acc.email || `Google (${shortId})`
        : `Visitante (${shortId})`;

      return {
        canonicalUserId: acc.canonicalUserId,
        isGoogleUser: acc.isGoogleUser,
        googleUid: acc.googleUid,
        displayLabel,
        email: acc.email,
        visitorIds: Array.from(acc.visitorIds),
        deviceCount: acc.visitorIds.size,
        onlineDeviceCount: acc.onlineVisitorIds.size,
        isOnline: acc.onlineVisitorIds.size > 0,
        anonymousSessionsCount: acc.anonymousSessionsCount,
        googleSessionsCount: acc.googleSessionsCount,
        totalSessionsCount: acc.anonymousSessionsCount + acc.googleSessionsCount,
        eventsCount: acc.eventsCount,
        anonymousEventsCount: acc.anonymousEventsCount,
        googleEventsCount: acc.googleEventsCount,
        lastSeenAt: acc.lastSeenAt,
        latestAppVersion: acc.latestAppVersion,
        deviceTypes: Array.from(acc.deviceTypes),
      };
    })
    .sort((a, b) => {
      if (a.isOnline !== b.isOnline) return a.isOnline ? -1 : 1;
      return b.lastSeenAt - a.lastSeenAt;
    });

  const canonicalDeviceCounts = new Map<string, number>();
  let googleUsersCount = 0;
  let anonymousOnlyUsersCount = 0;
  let multiDeviceUsersCount = 0;

  for (const user of unifiedUsers) {
    canonicalDeviceCounts.set(user.canonicalUserId, user.deviceCount);
    if (user.isGoogleUser) {
      googleUsersCount += 1;
    } else {
      anonymousOnlyUsersCount += 1;
    }
    if (user.deviceCount >= 2) {
      multiDeviceUsersCount += 1;
    }
  }

  const totalUniqueUsersCount = unifiedUsers.length;
  const googleLoginConversionRate =
    totalUniqueUsersCount > 0 ? (googleUsersCount / totalUniqueUsersCount) * 100 : 0;

  const multiDeviceHashes = new Map<string, number>();
  hashToAllDevices.forEach((devSet, hash) => {
    if (devSet.size >= 2) {
      multiDeviceHashes.set(hash, devSet.size);
    }
  });

  const aiErrorEntries = Array.from(aiErrorCounts.entries()).sort((a, b) => b[1] - a[1]);

  return {
    onlineDevicesCount: onlineDeviceIds.size,
    estimatedUniquePeopleCount: onlinePersonKeys.size,
    totalUniqueUsersCount,
    googleUsersCount,
    anonymousOnlyUsersCount,
    googleLoginConversionRate,
    multiDeviceUsersCount,
    totalAnonymousSessionsCount,
    totalGoogleSessionsCount,
    unifiedUsers,
    multiDeviceHashes,
    hashToOnlineDevices,
    canonicalDeviceCounts,
    sessionCanonicalMap,
    modeCounts,
    totalModeViews,
    aiErrorEntries,
    totalAiErrors,
    crashEvents,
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
    limit(120)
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

export function subscribeTelemetryIdentityLinks(
  onUpdate: (links: TelemetryIdentityLinkDoc[]) => void,
  onError?: (err: Error) => void
): () => void {
  if (!isTelemetryAdminUser(auth.currentUser?.email)) {
    return () => {};
  }
  const q = query(
    collection(db, 'telemetry_identity_links'),
    orderBy('linkedAt', 'desc'),
    limit(200)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs.map((d) => d.data() as TelemetryIdentityLinkDoc);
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
    limit(200)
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
