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

export async function getHeavyKv<T>(key: string): Promise<T | null> {
  if (!key) return null;
  try {
    const db = await openHeavyKvDB();
    return await new Promise<T | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);

      req.onsuccess = () => {
        const record = req.result as HeavyKvRecord<T> | undefined;
        resolve(record !== undefined ? record.value : null);
      };
      req.onerror = () => reject(req.error);
      tx.onabort = () => reject(tx.error || new Error('Transação de leitura abortada.'));
    });
  } catch (err) {
    console.warn(`[heavyKvStorage] Falha ao ler chave "${key}" do IndexedDB:`, err);
    return null;
  }
}

export async function setHeavyKv<T>(key: string, value: T): Promise<boolean> {
  if (!key) return false;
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
}

export async function deleteHeavyKv(key: string): Promise<void> {
  if (!key) return;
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
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[heavyKvStorage] Falha ao remover chave "${key}" do IndexedDB:`, err);
    recordAppHealthIssue(
      'storage',
      `Falha ao remover dados em IndexedDB (${key})`,
      msg
    );
  }
}
