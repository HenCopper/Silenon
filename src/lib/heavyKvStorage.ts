import { recordAppHealthIssue } from './debugMonitor';

const DB_NAME = 'silenon_heavy_storage_v1';
const DB_VERSION = 1;
const STORE_NAME = 'kv';

interface HeavyKvRecord<T = unknown> {
  key: string;
  value: T;
  updatedAt: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openHeavyKvDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      dbPromise = null;
      reject(new Error('IndexedDB não suportado neste ambiente.'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'key' });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onclose = () => {
        dbPromise = null;
      };
      db.onversionchange = () => {
        dbPromise = null;
        try {
          db.close();
        } catch {
          // ignore
        }
      };
      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(request.error || new Error('Falha ao abrir IndexedDB de armazenamento principal.'));
    };

    request.onblocked = () => {
      dbPromise = null;
      reject(new Error('Abertura do IndexedDB bloqueada por outra conexão.'));
    };
  });

  return dbPromise;
}

export type HeavyKvReadResult<T> =
  | { ok: true; found: boolean; value: T | null }
  | { ok: false; found: false; value: null; error: string };

const keyLocks = new Map<string, Promise<unknown>>();

function enqueueKeyOp<R>(key: string, op: () => Promise<R>): Promise<R> {
  const previous = keyLocks.get(key) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(op);
  const tracked = next.finally(() => {
    if (keyLocks.get(key) === tracked) {
      keyLocks.delete(key);
    }
  });
  keyLocks.set(key, tracked);
  return next;
}

export async function getHeavyKvResult<T>(key: string): Promise<HeavyKvReadResult<T>> {
  if (!key) return { ok: true, found: false, value: null };
  try {
    const db = await openHeavyKvDB();
    return await new Promise<HeavyKvReadResult<T>>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);

      req.onsuccess = () => {
        const record = req.result as HeavyKvRecord<T> | undefined;
        if (record !== undefined) {
          resolve({ ok: true, found: true, value: record.value });
        } else {
          resolve({ ok: true, found: false, value: null });
        }
      };
      req.onerror = () => reject(req.error);
      tx.onabort = () => reject(tx.error || new Error('Transação de leitura abortada.'));
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[heavyKvStorage] Falha ao ler chave "${key}" do IndexedDB:`, err);
    return { ok: false, found: false, value: null, error: msg };
  }
}

export async function getHeavyKv<T>(key: string): Promise<T | null> {
  const result = await getHeavyKvResult<T>(key);
  return result.ok && result.found ? result.value : null;
}

export function setHeavyKv<T>(key: string, value: T): Promise<boolean> {
  if (!key) return Promise.resolve(false);
  return enqueueKeyOp(key, async () => {
    try {
      const db = await openHeavyKvDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const record: HeavyKvRecord<T> = {
          key,
          value,
          updatedAt: Date.now(),
        };
        store.put(record);

        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error(`Falha ao gravar "${key}" no IndexedDB.`));
        tx.onabort = () => reject(tx.error || new Error(`Gravação de "${key}" abortada no IndexedDB.`));
      });
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[heavyKvStorage] Falha ao gravar chave "${key}" no IndexedDB:`, err);
      recordAppHealthIssue(
        'storage',
        `Falha ao salvar dados em IndexedDB (${key})`,
        msg
      );
      return false;
    }
  });
}

export function deleteHeavyKv(key: string): Promise<boolean> {
  if (!key) return Promise.resolve(false);
  return enqueueKeyOp(key, async () => {
    try {
      const db = await openHeavyKvDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.delete(key);

        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error(`Falha ao remover "${key}" do IndexedDB.`));
        tx.onabort = () => reject(tx.error || new Error(`Remoção de "${key}" abortada no IndexedDB.`));
      });
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[heavyKvStorage] Falha ao remover chave "${key}" do IndexedDB:`, err);
      recordAppHealthIssue(
        'storage',
        `Falha ao remover dados em IndexedDB (${key})`,
        msg
      );
      return false;
    }
  });
}
