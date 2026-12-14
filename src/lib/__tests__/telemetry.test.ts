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

vi.mock('../firebase', () => ({
  db: {},
  auth: { currentUser: null },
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
