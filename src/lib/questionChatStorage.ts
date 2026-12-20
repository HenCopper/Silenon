import { SocraticResponseType } from './aiOrchestrator';
import { deleteHeavyKv, getHeavyKv, setHeavyKv } from './heavyKvStorage';

export const QUESTION_CHATS_DB_NAME = 'memoriz_question_chats_db';
export const QUESTION_THREADS_STORE = 'question_threads';

const THREAD_IDS_KV_KEY = 'silenon_question_thread_ids_v1';
const THREAD_MIGRATION_DONE_KV_KEY = 'silenon_question_threads_migrated_v1';
const LEGACY_THREADS_LS_KEY = 'memoriz_question_threads_v1';
const LEGACY_THREAD_LS_PREFIX = 'memoriz_question_chat_';

function getThreadKvKey(questionId: number): string {
  return `silenon_question_thread_v1_${questionId}`;
}

export interface QuestionChatInteraction {
  id: string;
  questionStemAndAnswer: string;
  studentTranscript: string;
  aiInternalReasoning: string;
  aiSpokenResponse: string;
  whiteboardMarkdown?: string;
  strikeOptions?: string[];
  highlightOption?: string;
  glossary?: Record<string, string>;
  hiddenDoubts?: string[];
  responseType: SocraticResponseType;
  tags: string[];
  blockingTags: string[];
  wasInterrupted?: boolean;
  createdAt: number;
  updatedAt: number;
  analyzed: boolean;
}

export interface QuestionChatThreadRecord {
  question_id: number;
  subject: string;
  tags: string[];
  blockingTags: string[];
  interactions: QuestionChatInteraction[];
  createdAt: number;
  updatedAt: number;
  analyzed: boolean;
}

const threadsCache = new Map<number, QuestionChatThreadRecord>();
let isHydrated = false;
let hydrationPromise: Promise<void> | null = null;

function mergeThreadRecords(
  existing: QuestionChatThreadRecord | undefined,
  incoming: QuestionChatThreadRecord
): QuestionChatThreadRecord {
  if (!existing) return incoming;
  const byInteractionId = new Map<string, QuestionChatInteraction>();
  for (const item of [...(existing.interactions || []), ...(incoming.interactions || [])]) {
    if (!item || typeof item !== 'object' || !item.id) continue;
    const prev = byInteractionId.get(item.id);
    if (!prev) {
      byInteractionId.set(item.id, item);
    } else if ((item.updatedAt || 0) >= (prev.updatedAt || 0)) {
      byInteractionId.set(item.id, {
        ...item,
        analyzed: Boolean(prev.analyzed || item.analyzed),
      });
    } else if (item.analyzed && !prev.analyzed) {
      byInteractionId.set(item.id, {
        ...prev,
        analyzed: true,
      });
    }
  }
  const mergedInteractions = Array.from(byInteractionId.values()).sort(
    (a, b) => (a.createdAt || 0) - (b.createdAt || 0)
  );
  return {
    question_id: incoming.question_id,
    subject: incoming.subject || existing.subject,
    tags: Array.from(new Set([...(existing.tags || []), ...(incoming.tags || [])])),
    blockingTags: Array.from(
      new Set([...(existing.blockingTags || []), ...(incoming.blockingTags || [])])
    ),
    interactions: mergedInteractions,
    createdAt: Math.min(existing.createdAt || incoming.createdAt, incoming.createdAt || existing.createdAt),
    updatedAt: Math.max(existing.updatedAt || 0, incoming.updatedAt || 0),
    analyzed: Boolean(existing.analyzed || incoming.analyzed),
  };
}

function readLegacyThreadsFromLocalStorage(): {
  threads: QuestionChatThreadRecord[];
  keysToClean: string[];
} {
  const threads: QuestionChatThreadRecord[] = [];
  const keysToClean: string[] = [];
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
    return { threads, keysToClean };
  }

  try {
    const bulkRaw = localStorage.getItem(LEGACY_THREADS_LS_KEY);
    if (bulkRaw) {
      const parsed = JSON.parse(bulkRaw);
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object'
          ? Object.values(parsed)
          : [];
      for (const item of list) {
        if (item && typeof item === 'object' && typeof (item as QuestionChatThreadRecord).question_id === 'number') {
          threads.push(item as QuestionChatThreadRecord);
        }
      }
      keysToClean.push(LEGACY_THREADS_LS_KEY);
    }

    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(LEGACY_THREAD_LS_PREFIX)) continue;
      try {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw) as Partial<QuestionChatThreadRecord>;
        if (parsed && typeof parsed.question_id === 'number' && Array.isArray(parsed.interactions)) {
          threads.push(parsed as QuestionChatThreadRecord);
          keysToClean.push(key);
        }
      } catch {
        // ignore malformed legacy entry
      }
    }
  } catch {
    // ignore
  }

  return { threads, keysToClean };
}

async function readLegacyThreadsFromOldIndexedDB(): Promise<QuestionChatThreadRecord[]> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return [];
  }

  try {
    // Avoid creating an empty legacy database on fresh browsers whenever databases() is available
    const idbWithList = window.indexedDB as IDBFactory & {
      databases?: () => Promise<Array<{ name?: string; version?: number }>>;
    };
    if (typeof idbWithList.databases === 'function') {
      const existingDbs = await idbWithList.databases().catch(() => null);
      if (Array.isArray(existingDbs) && !existingDbs.some((d) => d.name === QUESTION_CHATS_DB_NAME)) {
        return [];
      }
    }

    const db = await new Promise<IDBDatabase | null>((resolve) => {
      const req = window.indexedDB.open(QUESTION_CHATS_DB_NAME);
      let abortedNewDb = false;
      req.onupgradeneeded = (event) => {
        // If oldVersion === 0, the legacy DB did not exist — abort upgrade so we never create an empty DB
        if (event.oldVersion === 0) {
          abortedNewDb = true;
          try {
            req.transaction?.abort();
          } catch {
            // ignore
          }
        }
      };
      req.onsuccess = () => resolve(abortedNewDb ? null : req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    });

    if (!db) return [];

    try {
      if (!db.objectStoreNames.contains(QUESTION_THREADS_STORE)) {
        return [];
      }
      return await new Promise<QuestionChatThreadRecord[]>((resolve) => {
        const tx = db.transaction(QUESTION_THREADS_STORE, 'readonly');
        const store = tx.objectStore(QUESTION_THREADS_STORE);
        const req = store.getAll();
        req.onsuccess = () => resolve((req.result as QuestionChatThreadRecord[]) || []);
        req.onerror = () => resolve([]);
      });
    } finally {
      try {
        db.close();
      } catch {
        // ignore
      }
    }
  } catch {
    return [];
  }
}

async function mergeAndPersistThreadIds(options?: {
  addIds?: number[];
  removeIds?: number[];
}): Promise<boolean> {
  const storedIds = await getHeavyKv<number[]>(THREAD_IDS_KV_KEY);
  const mergedSet = new Set<number>();

  if (Array.isArray(storedIds)) {
    for (const id of storedIds) {
      if (typeof id === 'number' && Number.isFinite(id)) {
        mergedSet.add(id);
      }
    }
  }
  for (const id of threadsCache.keys()) {
    mergedSet.add(id);
  }
  if (options?.addIds) {
    for (const id of options.addIds) {
      if (typeof id === 'number' && Number.isFinite(id)) {
        mergedSet.add(id);
      }
    }
  }
  if (options?.removeIds) {
    for (const id of options.removeIds) {
      mergedSet.delete(id);
    }
  }

  const allIds = Array.from(mergedSet).sort((a, b) => a - b);
  return setHeavyKv<number[]>(THREAD_IDS_KV_KEY, allIds);
}

async function persistThreadRecord(thread: QuestionChatThreadRecord): Promise<boolean> {
  threadsCache.set(thread.question_id, thread);
  const savedThread = await setHeavyKv<QuestionChatThreadRecord>(
    getThreadKvKey(thread.question_id),
    thread
  );
  if (!savedThread) return false;

  return mergeAndPersistThreadIds({ addIds: [thread.question_id] });
}

/**
 * Hydrates question chat threads from heavyKvStorage (IndexedDB) into the in-memory cache,
 * migrating any legacy localStorage or legacy IndexedDB threads transparently.
 */
export async function hydrateQuestionThreads(forceRefresh = false): Promise<void> {
  if (!forceRefresh && isHydrated) return;
  if (!forceRefresh && hydrationPromise) return hydrationPromise;

  const run = (async () => {
    try {
      const storedIds = await getHeavyKv<number[]>(THREAD_IDS_KV_KEY);
      if (Array.isArray(storedIds) && storedIds.length > 0) {
        const loaded = await Promise.all(
          storedIds.map((id) => getHeavyKv<QuestionChatThreadRecord>(getThreadKvKey(id)))
        );
        for (const rec of loaded) {
          if (rec && typeof rec.question_id === 'number') {
            const merged = mergeThreadRecords(threadsCache.get(rec.question_id), rec);
            threadsCache.set(rec.question_id, merged);
          }
        }
      }

      // Check & migrate any legacy localStorage threads on first read
      const { threads: legacyLsThreads, keysToClean } = readLegacyThreadsFromLocalStorage();
      if (legacyLsThreads.length > 0) {
        let allSaved = true;
        for (const rec of legacyLsThreads) {
          const merged = mergeThreadRecords(threadsCache.get(rec.question_id), rec);
          threadsCache.set(rec.question_id, merged);
          const ok = await setHeavyKv<QuestionChatThreadRecord>(
            getThreadKvKey(merged.question_id),
            merged
          );
          if (!ok) allSaved = false;
        }
        const idsSaved = await mergeAndPersistThreadIds();
        // Clean old localStorage keys ONLY after confirming successful IndexedDB writes
        if (allSaved && idsSaved) {
          for (const key of keysToClean) {
            try {
              localStorage.removeItem(key);
            } catch {
              // ignore
            }
          }
        }
      }

      // One-time migration from legacy separate IndexedDB database (memoriz_question_chats_db)
      const migrationDone = await getHeavyKv<boolean>(THREAD_MIGRATION_DONE_KV_KEY);
      if (!migrationDone) {
        const legacyIdbThreads = await readLegacyThreadsFromOldIndexedDB();
        let allMigrated = true;
        for (const rec of legacyIdbThreads) {
          if (!rec || typeof rec.question_id !== 'number') continue;
          const merged = mergeThreadRecords(threadsCache.get(rec.question_id), rec);
          threadsCache.set(rec.question_id, merged);
          const ok = await setHeavyKv<QuestionChatThreadRecord>(
            getThreadKvKey(merged.question_id),
            merged
          );
          if (!ok) allMigrated = false;
        }
        if (legacyIdbThreads.length > 0) {
          const idsSaved = await mergeAndPersistThreadIds();
          if (!idsSaved) allMigrated = false;
        }
        if (allMigrated) {
          await setHeavyKv<boolean>(THREAD_MIGRATION_DONE_KV_KEY, true);
        }
      }

      isHydrated = true;
    } catch (err) {
      console.warn('[QuestionChatStorage] Failed to hydrate question threads:', err);
      isHydrated = true;
    }
  })();

  if (!forceRefresh) {
    hydrationPromise = run;
  }

  try {
    await run;
  } finally {
    if (hydrationPromise === run) {
      hydrationPromise = null;
    }
  }
}

/**
 * Pure synchronous cache read for a question thread after initial hydration.
 */
export function getQuestionThreadSync(questionId: number): QuestionChatThreadRecord | null {
  return threadsCache.get(questionId) ?? null;
}

export async function getQuestionThread(questionId: number): Promise<QuestionChatThreadRecord | null> {
  await hydrateQuestionThreads();
  const cached = threadsCache.get(questionId);
  if (cached) return cached;

  const direct = await getHeavyKv<QuestionChatThreadRecord>(getThreadKvKey(questionId));
  if (direct && typeof direct.question_id === 'number') {
    threadsCache.set(questionId, direct);
    return direct;
  }
  return null;
}

export async function saveQuestionInteraction(params: {
  questionId: number;
  subject: string;
  questionTags: string[];
  questionStemAndAnswer: string;
  studentTranscript: string;
  aiInternalReasoning: string;
  aiSpokenResponse: string;
  whiteboardMarkdown?: string;
  strikeOptions?: string[];
  highlightOption?: string;
  glossary?: Record<string, string>;
  hiddenDoubts?: string[];
  responseType: SocraticResponseType;
  blockingTags: string[];
  wasInterrupted?: boolean;
}): Promise<{ thread: QuestionChatThreadRecord; interaction: QuestionChatInteraction }> {
  await hydrateQuestionThreads();

  const now = Date.now();
  const interactionId = `int_${params.questionId}_${now}_${Math.random().toString(36).slice(2, 7)}`;

  const newInteraction: QuestionChatInteraction = {
    id: interactionId,
    questionStemAndAnswer: params.questionStemAndAnswer,
    studentTranscript: params.studentTranscript,
    aiInternalReasoning: params.aiInternalReasoning,
    aiSpokenResponse: params.aiSpokenResponse,
    whiteboardMarkdown: params.whiteboardMarkdown || params.aiSpokenResponse,
    strikeOptions: params.strikeOptions,
    highlightOption: params.highlightOption,
    glossary: params.glossary,
    hiddenDoubts: params.hiddenDoubts,
    responseType: params.responseType,
    tags: params.questionTags,
    blockingTags: params.blockingTags,
    wasInterrupted: Boolean(params.wasInterrupted),
    createdAt: now,
    updatedAt: now,
    analyzed: false,
  };

  const existing = threadsCache.get(params.questionId) || null;
  const mergedBlockingTags = Array.from(
    new Set([...(existing?.blockingTags || []), ...params.blockingTags])
  );
  const mergedTags = Array.from(
    new Set([...(existing?.tags || []), ...params.questionTags])
  );

  const updatedThread: QuestionChatThreadRecord = {
    question_id: params.questionId,
    subject: params.subject,
    tags: mergedTags,
    blockingTags: mergedBlockingTags,
    interactions: [...(existing?.interactions || []), newInteraction],
    createdAt: existing?.createdAt || now,
    updatedAt: now,
    analyzed: false,
  };

  try {
    await persistThreadRecord(updatedThread);
  } catch (err) {
    console.warn('[QuestionChatStorage] Failed to save interaction:', err);
  }

  return { thread: updatedThread, interaction: newInteraction };
}

export async function updateQuestionInteractionEnrichment(
  questionId: number,
  interactionId: string,
  patch: {
    glossary?: Record<string, string>;
    hiddenDoubts?: string[];
    whiteboardMarkdown?: string;
  }
): Promise<QuestionChatThreadRecord | null> {
  await hydrateQuestionThreads();
  const existing = threadsCache.get(questionId);
  if (!existing) return null;

  const now = Date.now();
  const updatedInteractions = existing.interactions.map((item) => {
    if (item.id !== interactionId) return item;
    return {
      ...item,
      ...(patch.glossary ? { glossary: patch.glossary } : {}),
      ...(patch.hiddenDoubts ? { hiddenDoubts: patch.hiddenDoubts } : {}),
      ...(patch.whiteboardMarkdown ? { whiteboardMarkdown: patch.whiteboardMarkdown } : {}),
      updatedAt: now,
    };
  });

  const updatedThread: QuestionChatThreadRecord = {
    ...existing,
    interactions: updatedInteractions,
    updatedAt: now,
  };

  try {
    await persistThreadRecord(updatedThread);
    return updatedThread;
  } catch {
    return updatedThread;
  }
}

/**
 * Atualiza cirurgicamente a resposta falada (aiSpokenResponse) quando o aluno interrompe
 * o professor no meio da fala (barge-in), salvando no IndexedDB APENAS o que já foi emitido no alto-falante.
 */
export async function truncateInteractionSpokenResponse(
  questionId: number,
  interactionId: string,
  partialSpokenText: string
): Promise<QuestionChatThreadRecord | null> {
  await hydrateQuestionThreads();
  const existing = threadsCache.get(questionId);
  if (!existing) return null;

  const now = Date.now();
  const updatedInteractions = existing.interactions.map((item) => {
    if (item.id !== interactionId) return item;
    return {
      ...item,
      aiSpokenResponse: partialSpokenText,
      wasInterrupted: true,
      updatedAt: now,
    };
  });

  const updatedThread: QuestionChatThreadRecord = {
    ...existing,
    interactions: updatedInteractions,
    updatedAt: now,
    analyzed: false,
  };

  try {
    await persistThreadRecord(updatedThread);
    return updatedThread;
  } catch (err) {
    console.warn('[QuestionChatStorage] Failed to truncate spoken response:', err);
    return updatedThread;
  }
}

export async function clearQuestionThread(questionId: number): Promise<void> {
  await hydrateQuestionThreads();
  threadsCache.delete(questionId);
  try {
    await deleteHeavyKv(getThreadKvKey(questionId));
    await mergeAndPersistThreadIds({ removeIds: [questionId] });
  } catch (err) {
    console.warn('[QuestionChatStorage] Failed to clear question thread:', err);
  }
}

export async function getAllQuestionThreads(): Promise<QuestionChatThreadRecord[]> {
  await hydrateQuestionThreads();
  return Array.from(threadsCache.values()).sort(
    (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)
  );
}

export async function getUnanalyzedQuestionThreads(): Promise<QuestionChatThreadRecord[]> {
  const all = await getAllQuestionThreads();
  return all.filter(
    (t) =>
      !t.analyzed ||
      (Array.isArray(t.interactions) && t.interactions.some((i) => !i.analyzed))
  );
}

export async function markQuestionThreadsAnalyzed(questionIds: number[]): Promise<void> {
  if (!questionIds || questionIds.length === 0) return;
  await hydrateQuestionThreads();

  try {
    const now = Date.now();
    const pending: Array<{ qid: number; updated: QuestionChatThreadRecord }> = [];
    for (const qid of questionIds) {
      const rec = threadsCache.get(qid);
      if (!rec) continue;
      const updated: QuestionChatThreadRecord = {
        ...rec,
        analyzed: true,
        updatedAt: now,
        interactions: (rec.interactions || []).map((i) => ({
          ...i,
          analyzed: true,
        })),
      };
      pending.push({ qid, updated });
    }

    const results = await Promise.all(
      pending.map(({ qid, updated }) =>
        setHeavyKv<QuestionChatThreadRecord>(getThreadKvKey(qid), updated)
      )
    );

    results.forEach((ok, idx) => {
      if (ok) {
        threadsCache.set(pending[idx].qid, pending[idx].updated);
      }
    });
  } catch (err) {
    console.warn('[QuestionChatStorage] Failed to mark threads as analyzed:', err);
  }
}
