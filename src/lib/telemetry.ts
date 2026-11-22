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
  | 'strive_used';

export interface TelemetrySessionDoc {
  sessionId: string;
  visitorId: string;
  uid: string;
  email: string;
  displayName: string;
  provider: 'google' | 'local';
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
  detail: string;
  createdAt: number;
  dateKey: string;
}

const VISITOR_STORAGE_KEY = 'silenon_telemetry_visitor_id_v1';
const SESSION_STORAGE_KEY = 'silenon_telemetry_session_id_v1';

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

const sessionStartedAt = Date.now();
let heartbeatIntervalId: number | null = null;
let appOpenRecordedInSession = false;

function getCurrentIdentity(overrides?: {
  uid?: string;
  email?: string;
  displayName?: string;
  provider?: 'google' | 'local';
}) {
  const fbUser = auth.currentUser;
  const uid = String(overrides?.uid || fbUser?.uid || 'anon').slice(0, 128);
  const email = String(overrides?.email || fbUser?.email || '').slice(0, 150);
  const displayName = String(
    overrides?.displayName || fbUser?.displayName || (email ? email.split('@')[0] : 'Visitante Local')
  ).slice(0, 100);
  const provider: 'google' | 'local' =
    overrides?.provider === 'google' || Boolean(fbUser?.email) ? 'google' : 'local';
  return { uid, email, displayName, provider };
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
  const { uid, email, displayName, provider } = getCurrentIdentity(overrides);
  const now = Date.now();
  const payload: TelemetrySessionDoc = {
    sessionId,
    visitorId,
    uid,
    email,
    displayName,
    provider,
    online: overrides?.online !== false,
    startedAt: sessionStartedAt,
    lastSeenAt: now,
    dateKey: getTodayDateKey(),
    userAgent: String(navigator.userAgent || '').slice(0, 300),
    path: String(window.location.pathname || '/').slice(0, 120),
  };

  try {
    await setDoc(doc(db, 'telemetry_sessions', sessionId), payload, { merge: true });
  } catch {
    // Non-blocking telemetry failure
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
  const { uid, email, displayName, provider } = getCurrentIdentity(identityOverrides);
  const eventId = `evt_${now}_${Math.random().toString(36).slice(2, 8)}`;

  const eventPayload: TelemetryEventDoc = {
    eventId,
    type,
    sessionId,
    visitorId,
    uid,
    email,
    provider,
    detail: String(detail || '').slice(0, 240),
    createdAt: now,
    dateKey,
  };

  const dailyIncrement: Record<string, any> = {
    dateKey,
    lastEventAt: now,
  };
  if (type === 'app_open') dailyIncrement.appOpens = increment(1);
  if (type === 'google_login') dailyIncrement.googleLogins = increment(1);
  if (type === 'question_answered') dailyIncrement.questionsAnswered = increment(1);
  if (type === 'simulado_completed') dailyIncrement.simuladosCompleted = increment(1);
  if (type === 'quat_used') dailyIncrement.quatUses = increment(1);
  if (type === 'strive_used') dailyIncrement.striveUses = increment(1);

  try {
    await Promise.all([
      setDoc(doc(db, 'telemetry_events', eventId), eventPayload),
      setDoc(doc(db, 'telemetry_daily', dateKey), dailyIncrement, { merge: true }),
      setDoc(
        doc(db, 'telemetry_sessions', sessionId),
        {
          sessionId,
          visitorId,
          uid,
          email,
          displayName,
          provider,
          online: true,
          startedAt: sessionStartedAt,
          lastSeenAt: now,
          dateKey,
          userAgent: String(navigator.userAgent || '').slice(0, 300),
          path: String(window.location.pathname || '/').slice(0, 120),
        },
        { merge: true }
      ),
    ]);
  } catch {
    // Telemetry must never crash study flows
  }
}

export function startTelemetryLifecycle(): () => void {
  if (typeof window === 'undefined') return () => {};

  if (!appOpenRecordedInSession) {
    appOpenRecordedInSession = true;
    void trackTelemetryEvent('app_open', 'Abertura do aplicativo');
  } else {
    void upsertTelemetrySession({ online: true });
  }

  if (heartbeatIntervalId !== null) {
    window.clearInterval(heartbeatIntervalId);
  }
  heartbeatIntervalId = window.setInterval(() => {
    if (document.visibilityState === 'visible') {
      void upsertTelemetrySession({ online: true });
    }
  }, 45000);

  const handleVisibility = () => {
    if (document.visibilityState === 'visible') {
      void upsertTelemetrySession({ online: true });
    }
  };
  const handleBeforeUnload = () => {
    void upsertTelemetrySession({ online: false });
  };

  document.addEventListener('visibilitychange', handleVisibility);
  window.addEventListener('beforeunload', handleBeforeUnload);

  return () => {
    if (heartbeatIntervalId !== null) {
      window.clearInterval(heartbeatIntervalId);
      heartbeatIntervalId = null;
    }
    document.removeEventListener('visibilitychange', handleVisibility);
    window.removeEventListener('beforeunload', handleBeforeUnload);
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
    limit(60)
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
