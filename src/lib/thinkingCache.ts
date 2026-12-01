export const THINKING_CACHE_DB_NAME = 'silenon_thinking_cache_v1';
export const THINKING_ENTRIES_STORE = 'thinking_entries';
const DB_VERSION = 1;

export interface ThinkingCacheEntry {
  cacheKey?: string;
  profileId: string;
  questionId: number;
  subject: string;
  tags: string[];
  coreConcept: string;
  stepHints: string[];
  commonTraps: string[];
  sourceModel: string;
  updatedAt: number;
}

const memoryFallbackStore = new Map<string, ThinkingCacheEntry>();

function normalizeProfileId(profileId?: string): string {
  const clean = typeof profileId === 'string' ? profileId.trim() : '';
  return clean || 'user_main';
}

export function buildThinkingCacheKey(profileId: string, questionId: number): string {
  return `${normalizeProfileId(profileId)}::${Number(questionId)}`;
}

function normalizeTagKey(tag: string): string {
  return tag
    .trim()
    .replace(/^#+/, '')
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export function consolidateThinkingTags(
  existingTags: string[] = [],
  incomingTags: string[] = []
): string[] {
  const seen = new Map<string, string>();
  const combined = [
    ...(Array.isArray(existingTags) ? existingTags : []),
    ...(Array.isArray(incomingTags) ? incomingTags : []),
  ];

  for (const raw of combined) {
    if (typeof raw !== 'string') continue;
    const cleaned = raw.trim().replace(/^#+/, '').replace(/\s+/g, ' ');
    if (!cleaned || cleaned.length < 2) continue;
    const key = normalizeTagKey(cleaned);
    if (!key) continue;

    const current = seen.get(key);
    if (!current) {
      seen.set(key, cleaned);
    } else {
      // Prefer version with diacritics / proper capitalization over plain lowercase ASCII
      const currentHasAccents = /[^\u0000-\u007f]/.test(current);
      const nextHasAccents = /[^\u0000-\u007f]/.test(cleaned);
      if (!currentHasAccents && nextHasAccents) {
        seen.set(key, cleaned);
      }
    }
  }

  return Array.from(seen.values());
}

function sanitizeStringList(items: unknown, maxItems = 8): string[] {
  if (!Array.isArray(items)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (typeof item !== 'string') continue;
    const clean = item.replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    const lower = clean.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

function openThinkingCacheDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      reject(new Error('IndexedDB não suportado neste ambiente.'));
      return;
    }

    const request = window.indexedDB.open(THINKING_CACHE_DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains(THINKING_ENTRIES_STORE)) {
        const store = db.createObjectStore(THINKING_ENTRIES_STORE, {
          keyPath: 'cacheKey',
        });
        store.createIndex('profileId', 'profileId', { unique: false });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
    };

    request.onsuccess = () => {
      resolve(request.result);
    };

    request.onerror = () => {
      reject(request.error || new Error('Falha ao abrir IndexedDB do cache de raciocínio.'));
    };
  });
}

export async function getThinkingCacheEntry(
  profileId: string,
  questionId: number
): Promise<ThinkingCacheEntry | null> {
  const cleanProfileId = normalizeProfileId(profileId);
  const cleanQuestionId = Number(questionId);
  if (!Number.isFinite(cleanQuestionId)) return null;

  const cacheKey = buildThinkingCacheKey(cleanProfileId, cleanQuestionId);

  try {
    const db = await openThinkingCacheDB();
    return await new Promise<ThinkingCacheEntry | null>((resolve, reject) => {
      const tx = db.transaction(THINKING_ENTRIES_STORE, 'readonly');
      const store = tx.objectStore(THINKING_ENTRIES_STORE);
      const req = store.get(cacheKey);

      req.onsuccess = () => {
        const res = (req.result as ThinkingCacheEntry | undefined) || null;
        if (res) {
          memoryFallbackStore.set(cacheKey, res);
        }
        resolve(res);
      };
      req.onerror = () => {
        reject(req.error);
      };
    });
  } catch {
    return memoryFallbackStore.get(cacheKey) || null;
  }
}

export async function saveThinkingCacheEntry(
  entry: Omit<ThinkingCacheEntry, 'cacheKey' | 'updatedAt'> & {
    cacheKey?: string;
    updatedAt?: number;
  }
): Promise<ThinkingCacheEntry> {
  const cleanProfileId = normalizeProfileId(entry.profileId);
  const cleanQuestionId = Number(entry.questionId);
  const cacheKey = buildThinkingCacheKey(cleanProfileId, cleanQuestionId);

  const existing = await getThinkingCacheEntry(cleanProfileId, cleanQuestionId);
  const consolidatedTags = consolidateThinkingTags(existing?.tags || [], entry.tags || []);

  const normalized: ThinkingCacheEntry = {
    cacheKey,
    profileId: cleanProfileId,
    questionId: cleanQuestionId,
    subject: String(entry.subject || existing?.subject || 'Geral').trim() || 'Geral',
    tags: consolidatedTags,
    coreConcept:
      String(entry.coreConcept || existing?.coreConcept || '')
        .replace(/\s+/g, ' ')
        .trim(),
    stepHints: sanitizeStringList(
      Array.isArray(entry.stepHints) && entry.stepHints.length > 0
        ? entry.stepHints
        : existing?.stepHints || []
    ),
    commonTraps: sanitizeStringList(
      Array.isArray(entry.commonTraps) && entry.commonTraps.length > 0
        ? entry.commonTraps
        : existing?.commonTraps || []
    ),
    sourceModel: String(entry.sourceModel || existing?.sourceModel || 'openai/gpt-oss-120b').trim(),
    updatedAt:
      typeof entry.updatedAt === 'number' && Number.isFinite(entry.updatedAt)
        ? entry.updatedAt
        : Date.now(),
  };

  memoryFallbackStore.set(cacheKey, normalized);

  try {
    const db = await openThinkingCacheDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(THINKING_ENTRIES_STORE, 'readwrite');
      const store = tx.objectStore(THINKING_ENTRIES_STORE);
      const req = store.put(normalized);

      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // Fallback in memory already stored
  }

  return normalized;
}

export async function exportProfileThinkingCache(
  profileId: string
): Promise<ThinkingCacheEntry[]> {
  const cleanProfileId = normalizeProfileId(profileId);

  try {
    const db = await openThinkingCacheDB();
    return await new Promise<ThinkingCacheEntry[]>((resolve, reject) => {
      const tx = db.transaction(THINKING_ENTRIES_STORE, 'readonly');
      const store = tx.objectStore(THINKING_ENTRIES_STORE);
      const index = store.index('profileId');
      const req = index.getAll(IDBKeyRange.only(cleanProfileId));

      req.onsuccess = () => {
        const list = Array.isArray(req.result) ? (req.result as ThinkingCacheEntry[]) : [];
        list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        resolve(list);
      };
      req.onerror = () => {
        reject(req.error);
      };
    });
  } catch {
    const fallbackList: ThinkingCacheEntry[] = [];
    memoryFallbackStore.forEach((val) => {
      if (val.profileId === cleanProfileId) {
        fallbackList.push(val);
      }
    });
    fallbackList.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    return fallbackList;
  }
}

export async function mergeProfileThinkingCache(
  profileId: string,
  remoteEntries: ThinkingCacheEntry[]
): Promise<number> {
  const cleanProfileId = normalizeProfileId(profileId);
  if (!Array.isArray(remoteEntries) || remoteEntries.length === 0) {
    return 0;
  }

  let mergedCount = 0;

  for (const remote of remoteEntries) {
    if (!remote || !Number.isFinite(Number(remote.questionId))) continue;
    const qId = Number(remote.questionId);
    const local = await getThinkingCacheEntry(cleanProfileId, qId);

    if (!local) {
      await saveThinkingCacheEntry({
        ...remote,
        profileId: cleanProfileId,
        questionId: qId,
      });
      mergedCount += 1;
      continue;
    }

    const remoteNewer = (remote.updatedAt || 0) >= (local.updatedAt || 0);
    const base = remoteNewer ? remote : local;
    const mergedTags = consolidateThinkingTags(local.tags, remote.tags);

    await saveThinkingCacheEntry({
      profileId: cleanProfileId,
      questionId: qId,
      subject: base.subject || local.subject,
      tags: mergedTags,
      coreConcept: base.coreConcept || local.coreConcept,
      stepHints:
        Array.isArray(base.stepHints) && base.stepHints.length > 0
          ? base.stepHints
          : local.stepHints,
      commonTraps:
        Array.isArray(base.commonTraps) && base.commonTraps.length > 0
          ? base.commonTraps
          : local.commonTraps,
      sourceModel: base.sourceModel || local.sourceModel,
      updatedAt: Math.max(local.updatedAt || 0, remote.updatedAt || 0, Date.now()),
    });
    mergedCount += 1;
  }

  return mergedCount;
}
