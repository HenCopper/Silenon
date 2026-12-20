// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TelemetryEventDoc } from '../telemetry';

const TELEMETRY_QUEUE_KEY = 'memoriz_telemetry_queue_v1';

const mockSetDoc = vi.fn();
const mockDoc = vi.fn((_db: unknown, col: string, id: string) => ({ col, id }));
const mockIncrement = vi.fn((n: number) => ({ __increment: n }));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(),
  doc: (...args: unknown[]) => mockDoc(args[0], String(args[1]), String(args[2])),
  increment: (n: number) => mockIncrement(n),
  limit: vi.fn(),
  onSnapshot: vi.fn(() => () => {}),
  orderBy: vi.fn(),
  query: vi.fn(),
  setDoc: (...args: unknown[]) => mockSetDoc(...args),
}));

const mockAuthState: {
  currentUser: {
    uid: string;
    email?: string | null;
    displayName?: string | null;
    isAnonymous?: boolean;
    getIdToken?: () => Promise<string>;
  } | null;
} = {
  currentUser: null,
};
const mockEnsureAnonymousAuth = vi.fn(async () => mockAuthState.currentUser);

vi.mock('../firebase', () => ({
  db: {},
  auth: mockAuthState,
  ensureTelemetryAnonymousAuth: () => mockEnsureAnonymousAuth(),
  isGoogleFirebaseUser: (u: { isAnonymous?: boolean } | null | undefined) => Boolean(u && !u.isAnonymous),
}));

function makeEvent(idx: number, createdAt: number = Date.now()): TelemetryEventDoc {
  return {
    eventId: `evt_test_${idx}`,
    type: 'question_answered',
    sessionId: 'ses_test',
    visitorId: 'vis_test',
    uid: 'anon',
    email: '',
    provider: 'local',
    userHash: 'anon',
    detail: `question_${idx}`,
    createdAt,
    dateKey: '2026-12-04',
  };
}

function readStoredQueue(): TelemetryEventDoc[] {
  const raw = localStorage.getItem(TELEMETRY_QUEUE_KEY);
  if (!raw) return [];
  const json = raw.trim().startsWith('[') ? raw : decodeURIComponent(atob(raw));
  return JSON.parse(json) as TelemetryEventDoc[];
}

describe('telemetry queue reliability', () => {
  const originalRequestIdleCallback = (window as unknown as { requestIdleCallback?: unknown }).requestIdleCallback;

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    mockAuthState.currentUser = null;
    mockEnsureAnonymousAuth.mockImplementation(async () => mockAuthState.currentUser);

    // Force Firestore direct write to fail so events fall back to /api/telemetry/ingest
    mockSetDoc.mockRejectedValue(new Error('offline_firestore'));

    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: true,
    });

    // Run idle persistence synchronously for deterministic localStorage assertions
    Object.defineProperty(window, 'requestIdleCallback', {
      configurable: true,
      value: (cb: () => void) => {
        cb();
        return 1;
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    Object.defineProperty(window, 'requestIdleCallback', {
      configurable: true,
      value: originalRequestIdleCallback,
    });
  });

  it('preserves queued events when ingest responds with HTTP 429 rate_limited and delivers on retry', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: 'rate_limited', retryAfterSec: 30 }), {
          status: 429,
          headers: { 'Content-Type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: 'ok', count: 1 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
    vi.stubGlobal('fetch', fetchMock);

    const telemetry = await import('../telemetry');

    await telemetry.trackTelemetryEvent('question_answered', 'q_101');

    // Event must remain in queue after 429 rate_limited
    const queuedAfter429 = readStoredQueue();
    expect(queuedAfter429).toHaveLength(1);
    expect(queuedAfter429[0]?.detail).toBe('q_101');

    // Retry flush when server accepts with status: 'ok'
    await telemetry.flushTelemetryQueue();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(readStoredQueue()).toHaveLength(0);
    expect(localStorage.getItem(TELEMETRY_QUEUE_KEY)).toBeNull();
  });

  it('does not remove queued events when HTTP 200 payload has status !== "ok"', async () => {
    const seeded = [makeEvent(1), makeEvent(2), makeEvent(3)];
    localStorage.setItem(TELEMETRY_QUEUE_KEY, JSON.stringify(seeded));

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: 'rate_limited' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: 'skipped' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
    vi.stubGlobal('fetch', fetchMock);

    const telemetry = await import('../telemetry');

    await telemetry.flushTelemetryQueue();
    expect(readStoredQueue().map((e) => e.eventId)).toEqual(['evt_test_1', 'evt_test_2', 'evt_test_3']);

    await telemetry.flushTelemetryQueue();
    expect(readStoredQueue().map((e) => e.eventId)).toEqual(['evt_test_1', 'evt_test_2', 'evt_test_3']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('drains queues larger than 25 items in sequential batches of 25 until empty', async () => {
    const now = Date.now();
    const totalEvents = 60;
    const seeded = Array.from({ length: totalEvents }, (_, idx) => makeEvent(idx + 1, now + idx));
    localStorage.setItem(TELEMETRY_QUEUE_KEY, JSON.stringify(seeded));

    const batchSizes: number[] = [];
    const receivedIds: string[] = [];

    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body || '{}')) as { events?: TelemetryEventDoc[] };
      const batch = Array.isArray(parsed.events) ? parsed.events : [];
      batchSizes.push(batch.length);
      for (const item of batch) {
        receivedIds.push(item.eventId);
      }
      return new Response(JSON.stringify({ status: 'ok', count: batch.length }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const telemetry = await import('../telemetry');
    await telemetry.flushTelemetryQueue();

    expect(batchSizes).toEqual([25, 25, 10]);
    expect(receivedIds).toHaveLength(totalEvents);
    expect(new Set(receivedIds).size).toBe(totalEvents);
    expect(readStoredQueue()).toHaveLength(0);
    expect(localStorage.getItem(TELEMETRY_QUEUE_KEY)).toBeNull();
  });

  it('stops draining remaining batches if a subsequent batch hits 429 rate_limited', async () => {
    const now = Date.now();
    const seeded = Array.from({ length: 40 }, (_, idx) => makeEvent(idx + 1, now + idx));
    localStorage.setItem(TELEMETRY_QUEUE_KEY, JSON.stringify(seeded));

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: 'ok', count: 25 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: 'rate_limited' }), {
          status: 429,
          headers: { 'Content-Type': 'application/json' },
        })
      );
    vi.stubGlobal('fetch', fetchMock);

    const telemetry = await import('../telemetry');
    await telemetry.flushTelemetryQueue();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const remaining = readStoredQueue();
    expect(remaining).toHaveLength(15);
    expect(remaining[0]?.eventId).toBe('evt_test_26');
    expect(remaining[14]?.eventId).toBe('evt_test_40');
  });
});

describe('unified telemetry identity and Anonymous Auth', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    mockAuthState.currentUser = null;
    mockEnsureAnonymousAuth.mockImplementation(async () => mockAuthState.currentUser);
    mockSetDoc.mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: true,
    });
  });

  it('uses Firebase Anonymous Auth uid and rotates sessionId upon Google login without overwriting anonymous session', async () => {
    mockAuthState.currentUser = {
      uid: 'anon_uid_1',
      isAnonymous: true,
      email: null,
    };

    const telemetry = await import('../telemetry');
    await telemetry.upsertTelemetrySession({ online: true });

    expect(mockSetDoc).toHaveBeenCalledTimes(1);
    const anonPayload = mockSetDoc.mock.calls[0]?.[1] as {
      sessionId: string;
      visitorId: string;
      uid: string;
      provider: string;
    };
    expect(anonPayload.uid).toBe('anon_uid_1');
    expect(anonPayload.provider).toBe('anonymous');

    // User signs in with Google on the same browser tab
    mockAuthState.currentUser = {
      uid: 'google_uid_A',
      isAnonymous: false,
      email: 'alice@example.com',
      displayName: 'Alice',
    };

    await telemetry.upsertTelemetrySession({
      uid: 'google_uid_A',
      email: 'alice@example.com',
      provider: 'google',
      online: true,
    });

    expect(mockSetDoc).toHaveBeenCalledTimes(2);
    const googlePayload = mockSetDoc.mock.calls[1]?.[1] as {
      sessionId: string;
      visitorId: string;
      uid: string;
      provider: string;
    };
    expect(googlePayload.uid).toBe('google_uid_A');
    expect(googlePayload.provider).toBe('google');
    expect(googlePayload.visitorId).toBe(anonPayload.visitorId);
    expect(googlePayload.sessionId).not.toBe(anonPayload.sessionId);
  });

  it('unifies multi-device and pre-login sessions under canonicalUserId without stealing another Google user sessions', async () => {
    const telemetry = await import('../telemetry');
    const now = Date.now();

    const summary = telemetry.buildUnifiedTelemetrySummary({
      nowTick: now,
      onlineThresholdMs: 210_000,
      identityLinks: [
        {
          linkId: 'lnk_vis_phoneA__google_A',
          visitorId: 'vis_phoneA',
          googleUid: 'google_A',
          uid: 'google_A',
          previousAnonymousUid: 'anon_phoneA',
          linkedAt: now - 30_000,
          dateKey: '2026-12-15',
        },
        {
          linkId: 'lnk_vis_shared__google_A',
          visitorId: 'vis_shared',
          googleUid: 'google_A',
          uid: 'google_A',
          linkedAt: now - 20_000,
          dateKey: '2026-12-15',
        },
        {
          linkId: 'lnk_vis_shared__google_B',
          visitorId: 'vis_shared',
          googleUid: 'google_B',
          uid: 'google_B',
          linkedAt: now - 5_000,
          dateKey: '2026-12-15',
        },
      ],
      sessions: [
        // Phone A pre-login anonymous session -> belongs to google_A
        {
          sessionId: 'ses_phoneA_anon',
          visitorId: 'vis_phoneA',
          uid: 'anon_phoneA',
          email: '',
          displayName: 'Anônimo',
          provider: 'anonymous',
          online: false,
          startedAt: now - 60_000,
          lastSeenAt: now - 40_000,
          dateKey: '2026-12-15',
          userAgent: 'mobile',
          deviceType: 'mobile',
          path: '/',
        },
        // Phone A post-login Google session -> google_A
        {
          sessionId: 'ses_phoneA_google',
          visitorId: 'vis_phoneA',
          uid: 'google_A',
          email: '',
          displayName: 'Anônimo',
          provider: 'google',
          online: true,
          startedAt: now - 30_000,
          lastSeenAt: now - 5_000,
          dateKey: '2026-12-15',
          userAgent: 'mobile',
          deviceType: 'mobile',
          path: '/',
        },
        // Phone B Google session for same person google_A
        {
          sessionId: 'ses_phoneB_google',
          visitorId: 'vis_phoneB',
          uid: 'google_A',
          email: '',
          displayName: 'Anônimo',
          provider: 'google',
          online: true,
          startedAt: now - 15_000,
          lastSeenAt: now - 2_000,
          dateKey: '2026-12-15',
          userAgent: 'desktop',
          deviceType: 'desktop',
          path: '/',
        },
        // Shared browser: google_A's earlier session must stay with google_A even after google_B logs in
        {
          sessionId: 'ses_shared_googleA',
          visitorId: 'vis_shared',
          uid: 'google_A',
          email: '',
          displayName: 'Anônimo',
          provider: 'google',
          online: false,
          startedAt: now - 20_000,
          lastSeenAt: now - 18_000,
          dateKey: '2026-12-15',
          userAgent: 'desktop',
          deviceType: 'desktop',
          path: '/',
        },
        // Shared browser: google_B's session stays with google_B
        {
          sessionId: 'ses_shared_googleB',
          visitorId: 'vis_shared',
          uid: 'google_B',
          email: '',
          displayName: 'Anônimo',
          provider: 'google',
          online: true,
          startedAt: now - 5_000,
          lastSeenAt: now - 1_000,
          dateKey: '2026-12-15',
          userAgent: 'desktop',
          deviceType: 'desktop',
          path: '/',
        },
        // Pure anonymous visitor (never logged in)
        {
          sessionId: 'ses_pure_anon',
          visitorId: 'vis_only_anon',
          uid: 'anon_only_uid',
          email: '',
          displayName: 'Anônimo',
          provider: 'anonymous',
          online: true,
          startedAt: now - 10_000,
          lastSeenAt: now - 3_000,
          dateKey: '2026-12-15',
          userAgent: 'mobile',
          deviceType: 'mobile',
          path: '/',
        },
      ],
      events: [
        {
          eventId: 'evt_1',
          type: 'app_open',
          sessionId: 'ses_phoneA_anon',
          visitorId: 'vis_phoneA',
          uid: 'anon_phoneA',
          email: '',
          provider: 'anonymous',
          detail: 'open',
          createdAt: now - 55_000,
          dateKey: '2026-12-15',
        },
        {
          eventId: 'evt_2',
          type: 'question_answered',
          sessionId: 'ses_phoneB_google',
          visitorId: 'vis_phoneB',
          uid: 'google_A',
          email: '',
          provider: 'google',
          detail: 'Q#1',
          createdAt: now - 10_000,
          dateKey: '2026-12-15',
        },
        {
          eventId: 'evt_3',
          type: 'app_open',
          sessionId: 'ses_pure_anon',
          visitorId: 'vis_only_anon',
          uid: 'anon_only_uid',
          email: '',
          provider: 'anonymous',
          detail: 'open',
          createdAt: now - 8_000,
          dateKey: '2026-12-15',
        },
      ],
    });

    // 3 unique people total: google_A, google_B, vis_only_anon
    expect(summary.totalUniqueUsersCount).toBe(3);
    expect(summary.googleUsersCount).toBe(2);
    expect(summary.anonymousOnlyUsersCount).toBe(1);
    expect(summary.googleLoginConversionRate).toBeCloseTo((2 / 3) * 100, 2);

    const userA = summary.unifiedUsers.find((u) => u.canonicalUserId === 'google_A');
    const userB = summary.unifiedUsers.find((u) => u.canonicalUserId === 'google_B');
    const pureAnon = summary.unifiedUsers.find((u) => u.canonicalUserId === 'vis_only_anon');

    expect(userA).toBeDefined();
    expect(userA?.deviceCount).toBe(3); // vis_phoneA + vis_phoneB + vis_shared
    expect(userA?.anonymousSessionsCount).toBe(1);
    expect(userA?.googleSessionsCount).toBe(3);
    expect(userA?.eventsCount).toBe(2);

    // google_B did NOT steal google_A's session on vis_shared
    expect(userB).toBeDefined();
    expect(userB?.googleSessionsCount).toBe(1);
    expect(userB?.anonymousSessionsCount).toBe(0);

    expect(pureAnon).toBeDefined();
    expect(pureAnon?.isGoogleUser).toBe(false);
    expect(pureAnon?.anonymousSessionsCount).toBe(1);
    expect(pureAnon?.googleSessionsCount).toBe(0);
    expect(pureAnon?.eventsCount).toBe(1);
  });
});
