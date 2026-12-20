import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface MockRecord {
  key: string;
  value: unknown;
  updatedAt: number;
}

function createMockIndexedDB(options?: {
  putDelaysMs?: number[];
  failOnDelete?: boolean;
}) {
  const storeMap = new Map<string, MockRecord>();
  const events: string[] = [];
  let putIndex = 0;

  const db = {
    objectStoreNames: {
      contains: () => true,
    },
    createObjectStore: vi.fn(),
    close: vi.fn(),
    onclose: null as null | (() => void),
    onversionchange: null as null | (() => void),
    transaction: (_storeName: string, _mode: 'readonly' | 'readwrite') => {
      const tx: {
        objectStore: () => {
          get: (key: string) => Record<string, unknown>;
          put: (record: MockRecord) => void;
          delete: (key: string) => void;
        };
        oncomplete: null | (() => void);
        onerror: null | (() => void);
        onabort: null | (() => void);
        error: Error | null;
      } = {
        oncomplete: null,
        onerror: null,
        onabort: null,
        error: null,
        objectStore: () => ({
          get: (key: string) => {
            const req: {
              result?: MockRecord;
              error?: Error;
              onsuccess: null | (() => void);
              onerror: null | (() => void);
            } = {
              onsuccess: null,
              onerror: null,
            };
            queueMicrotask(() => {
              req.result = storeMap.get(key);
              req.onsuccess?.();
            });
            return req;
          },
          put: (record: MockRecord) => {
            const delay = options?.putDelaysMs?.[putIndex] ?? 0;
            putIndex += 1;
            events.push(`put-start:${String(record.value)}`);
            setTimeout(() => {
              storeMap.set(record.key, record);
              events.push(`put-end:${String(record.value)}`);
              tx.oncomplete?.();
            }, delay);
          },
          delete: (key: string) => {
            queueMicrotask(() => {
              if (options?.failOnDelete) {
                tx.error = new Error('Simulated delete failure');
                tx.onerror?.();
                return;
              }
              storeMap.delete(key);
              tx.oncomplete?.();
            });
          },
        }),
      };
      return tx;
    },
  };

  const mockIdb = {
    open: () => {
      const req: {
        result: typeof db;
        error: Error | null;
        onupgradeneeded: null | (() => void);
        onsuccess: null | (() => void);
        onerror: null | (() => void);
        onblocked: null | (() => void);
      } = {
        result: db,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      queueMicrotask(() => {
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };

  return { mockIdb, storeMap, events };
}

describe('heavyKvStorage', () => {
  const originalIndexedDB = globalThis.indexedDB;

  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      writable: true,
      value: originalIndexedDB,
    });
  });

  it('serializes concurrent setHeavyKv calls for the same key in strict invocation order', async () => {
    // First write takes longer (35ms) than second (5ms) to prove per-key locking prevents out-of-order overwrite
    const { mockIdb, events } = createMockIndexedDB({ putDelaysMs: [35, 5] });
    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      writable: true,
      value: mockIdb,
    });

    const { getHeavyKv, setHeavyKv } = await import('../heavyKvStorage');

    const [ok1, ok2] = await Promise.all([
      setHeavyKv('profile_answers', 'first_snapshot'),
      setHeavyKv('profile_answers', 'second_snapshot'),
    ]);

    expect(ok1).toBe(true);
    expect(ok2).toBe(true);
    expect(events).toEqual([
      'put-start:first_snapshot',
      'put-end:first_snapshot',
      'put-start:second_snapshot',
      'put-end:second_snapshot',
    ]);
    expect(await getHeavyKv<string>('profile_answers')).toBe('second_snapshot');
  });

  it('returns boolean status from deleteHeavyKv on success, empty key, and failure', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { mockIdb } = createMockIndexedDB();
    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      writable: true,
      value: mockIdb,
    });

    let mod = await import('../heavyKvStorage');
    expect(await mod.deleteHeavyKv('')).toBe(false);
    expect(await mod.setHeavyKv('temp_key', { a: 1 })).toBe(true);
    expect(await mod.deleteHeavyKv('temp_key')).toBe(true);
    expect(await mod.getHeavyKv('temp_key')).toBeNull();

    // Failure branch returns false cleanly
    vi.resetModules();
    const failing = createMockIndexedDB({ failOnDelete: true });
    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      writable: true,
      value: failing.mockIdb,
    });

    mod = await import('../heavyKvStorage');
    expect(await mod.deleteHeavyKv('temp_key')).toBe(false);
    expect(warnSpy).toHaveBeenCalled();
  });
});
