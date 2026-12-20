import { Question, QuestionDatabase, SRSItem, UserAnswerRecord, UserBookmark, SimuladoResult, UserStatistics, ThemeMode, UserAccount } from '../types/question';
import { normalizeQuestionToSchemaV2 } from './schemaV2Migrator';
import { getLegacyQuestionContentHash, getQuestionContentHash } from './duplicateEngine';
import { deleteHeavyKv, getHeavyKv, getHeavyKvResult, setHeavyKv } from './heavyKvStorage';
import { recordAppHealthIssue } from './debugMonitor';
import {
  MergeableStudyProgress,
  mergeAnswersDeterministic,
  mergeSimuladosDeterministic,
  mergeStudyProgressDeterministic,
} from './syncMerge';
import {
  ensureLegacyProgressMigrated as runLegacyProgressMigration,
  getActiveProfileId as resolveActiveProfileId,
  getLegacyOwnerProfileId as resolveLegacyOwnerProfileId,
} from './legacyStorageMigration';
import {
  addProfileXP,
  defaultStatistics,
  readProfileStatistics,
  setProfileDailyGoalXP,
  writeProfileStatistics,
} from './statsStorage';

export { defaultStatistics };

const STORAGE_KEYS = {
  DATABASES: 'memoriz_databases_v2',
  DATABASES_SYNC_SIGNAL: 'silenon_databases_sync_ts_v1',
  ANSWERS_SYNC_SIGNAL: 'silenon_answers_sync_ts_v1',
  SIMULADOS_SYNC_SIGNAL: 'silenon_simulados_sync_ts_v1',
  LEGACY_MIGRATION_DONE: 'silenon_legacy_progress_migrated_v1',
  ACTIVE_DB: 'memoriz_active_db_v2',
  ANSWERS: 'memoriz_answers_v1',
  SRS: 'memoriz_srs_v1',
  BOOKMARKS: 'memoriz_bookmarks_v1',
  SIMULADOS: 'memoriz_simulados_v1',
  STATS: 'memoriz_stats_v1',
  CUSTOM_BANK: 'memoriz_custom_bank_v1',
  PREFS: 'memoriz_prefs_v1',
  STRIKES: 'memoriz_option_strikes_v1',
  USER_ACCOUNT: 'memoriz_user_account_v1',
  USER_PROFILES: 'memoriz_user_profiles_v1',
  LAST_QUESTION: 'memoriz_last_question_index_v1',
  UNANSWERED_TIMES: 'memoriz_unanswered_times_v1',
  DELETED_DATABASES: 'silenon_deleted_databases_v1',
};

function parseStoredJson<T>(raw: string, contextKey: string): T | null {
  try {
    return JSON.parse(raw) as T;
  } catch (err: unknown) {
    const detail = err instanceof Error ? err.message : String(err);
    console.warn(`[Storage] Corrupted JSON for "${contextKey}":`, detail);
    recordAppHealthIssue('storage', `JSON corrompido em "${contextKey}"`, detail);
    return null;
  }
}

export interface UserPreferences {
  theme: ThemeMode;
  readerFontSize: number;
  readerFontFamily: 'sans' | 'serif';
  autoShowReasoning: boolean;
  soundEffects: boolean;
}

export const defaultPreferences: UserPreferences = {
  theme: 'light',
  readerFontSize: 16,
  readerFontFamily: 'serif',
  autoShowReasoning: false,
  soundEffects: true,
};

export const defaultUserAccount: UserAccount = {
  id: 'user_main',
  name: 'Estudante',
  email: '',
  avatar: '🎯',
  targetExam: '',
  targetRole: '',
  dailyGoalQuestions: 30,
  experienceLevel: 'intermediario',
  createdAt: new Date().toISOString(),
  lastLoginAt: new Date().toISOString(),
  isCloudSyncEnabled: false,
  provider: 'local',
};

export class LocalStorageManager {
  private static databasesCache: QuestionDatabase[] | null = null;
  private static databasesHydratedFromIdb = false;
  private static databasesHydrationPromise: Promise<QuestionDatabase[]> | null = null;

  private static answersCacheByKey = new Map<string, Record<number, UserAnswerRecord[]>>();
  private static answersHydratedKeys = new Set<string>();
  private static simuladosCacheByKey = new Map<string, SimuladoResult[]>();
  private static simuladosHydratedKeys = new Set<string>();
  private static historyHydrationPromises = new Map<
    string,
    Promise<{ answers: Record<number, UserAnswerRecord[]>; simulados: SimuladoResult[] }>
  >();

  static isDatabasesSyncKey(key: string | null): boolean {
    return key === STORAGE_KEYS.DATABASES || key === STORAGE_KEYS.DATABASES_SYNC_SIGNAL;
  }

  static isSilenonProgressStorageKey(key: string | null): boolean {
    if (!key) return false;
    return (
      key.startsWith(`${STORAGE_KEYS.ANSWERS}_`) ||
      key.startsWith(`${STORAGE_KEYS.SRS}_`) ||
      key.startsWith(`${STORAGE_KEYS.BOOKMARKS}_`) ||
      key.startsWith(`${STORAGE_KEYS.SIMULADOS}_`) ||
      key.startsWith(`${STORAGE_KEYS.STATS}_`) ||
      key.startsWith(`${STORAGE_KEYS.STRIKES}_`) ||
      key.startsWith(`${STORAGE_KEYS.UNANSWERED_TIMES}_`) ||
      key.startsWith(`${STORAGE_KEYS.LAST_QUESTION}_`) ||
      key === STORAGE_KEYS.ANSWERS_SYNC_SIGNAL ||
      key === STORAGE_KEYS.SIMULADOS_SYNC_SIGNAL ||
      key === STORAGE_KEYS.USER_ACCOUNT ||
      key === STORAGE_KEYS.USER_PROFILES ||
      key === STORAGE_KEYS.ACTIVE_DB
    );
  }

  private static getLegacyOwnerProfileId(): string {
    return resolveLegacyOwnerProfileId(defaultUserAccount.id, STORAGE_KEYS);
  }

  private static getActiveProfileId(): string {
    return resolveActiveProfileId(defaultUserAccount.id, STORAGE_KEYS);
  }

  private static ensureLegacyProgressMigrated(explicitOwnerProfileId?: string): void {
    runLegacyProgressMigration(explicitOwnerProfileId, defaultUserAccount.id, STORAGE_KEYS);
  }

  private static getProfileProgressKey(baseKey: string): string {
    this.ensureLegacyProgressMigrated();
    return `${baseKey}_${this.getActiveProfileId()}`;
  }

  private static getLastQuestionKey(databaseId: string = 'all'): string {
    this.ensureLegacyProgressMigrated();
    return `${STORAGE_KEYS.LAST_QUESTION}_${this.getActiveProfileId()}_${databaseId}`;
  }

  static copyProfileProgressIfEmpty(fromProfileId: string, toProfileId: string): void {
    if (!fromProfileId || !toProfileId || fromProfileId === toProfileId) return;
    try {
      this.ensureLegacyProgressMigrated(fromProfileId);
      const simpleKeys = [
        STORAGE_KEYS.SRS,
        STORAGE_KEYS.BOOKMARKS,
        STORAGE_KEYS.STATS,
        STORAGE_KEYS.STRIKES,
        STORAGE_KEYS.UNANSWERED_TIMES,
      ];
      for (const baseKey of simpleKeys) {
        const sourceKey = `${baseKey}_${fromProfileId}`;
        const destKey = `${baseKey}_${toProfileId}`;
        const sourceVal = localStorage.getItem(sourceKey);
        if (sourceVal !== null && localStorage.getItem(destKey) === null) {
          localStorage.setItem(destKey, sourceVal);
        }
      }

      // Copy heavy IndexedDB-backed ANSWERS if destination is empty
      const sourceAnswersKey = `${STORAGE_KEYS.ANSWERS}_${fromProfileId}`;
      const destAnswersKey = `${STORAGE_KEYS.ANSWERS}_${toProfileId}`;
      const cachedSourceAnswers =
        this.answersCacheByKey.get(sourceAnswersKey) ?? this.readLegacyAnswersSync(sourceAnswersKey);
      const cachedDestAnswers =
        this.answersCacheByKey.get(destAnswersKey) ?? this.readLegacyAnswersSync(destAnswersKey);
      if (
        cachedSourceAnswers &&
        Object.keys(cachedSourceAnswers).length > 0 &&
        (!cachedDestAnswers || Object.keys(cachedDestAnswers).length === 0)
      ) {
        this.persistAnswersForKey(destAnswersKey, { ...cachedSourceAnswers });
      } else {
        void Promise.all([
          getHeavyKv<Record<number, UserAnswerRecord[]>>(sourceAnswersKey),
          getHeavyKv<Record<number, UserAnswerRecord[]>>(destAnswersKey),
        ]).then(([srcIdb, dstIdb]) => {
          const hasSrc = Boolean(srcIdb && Object.keys(srcIdb).length > 0);
          const hasDst = Boolean(dstIdb && Object.keys(dstIdb).length > 0);
          if (hasSrc && !hasDst && srcIdb) {
            this.persistAnswersForKey(destAnswersKey, { ...srcIdb });
          }
        });
      }

      // Copy heavy IndexedDB-backed SIMULADOS if destination is empty
      const sourceSimuladosKey = `${STORAGE_KEYS.SIMULADOS}_${fromProfileId}`;
      const destSimuladosKey = `${STORAGE_KEYS.SIMULADOS}_${toProfileId}`;
      const cachedSourceSimulados =
        this.simuladosCacheByKey.get(sourceSimuladosKey) ?? this.readLegacySimuladosSync(sourceSimuladosKey);
      const cachedDestSimulados =
        this.simuladosCacheByKey.get(destSimuladosKey) ?? this.readLegacySimuladosSync(destSimuladosKey);
      if (
        cachedSourceSimulados &&
        cachedSourceSimulados.length > 0 &&
        (!cachedDestSimulados || cachedDestSimulados.length === 0)
      ) {
        this.persistSimuladosForKey(destSimuladosKey, [...cachedSourceSimulados]);
      } else {
        void Promise.all([
          getHeavyKv<SimuladoResult[]>(sourceSimuladosKey),
          getHeavyKv<SimuladoResult[]>(destSimuladosKey),
        ]).then(([srcIdb, dstIdb]) => {
          if (Array.isArray(srcIdb) && srcIdb.length > 0 && (!Array.isArray(dstIdb) || dstIdb.length === 0)) {
            this.persistSimuladosForKey(destSimuladosKey, [...srcIdb]);
          }
        });
      }

      const sourcePrefix = `${STORAGE_KEYS.LAST_QUESTION}_${fromProfileId}_`;
      const destPrefix = `${STORAGE_KEYS.LAST_QUESTION}_${toProfileId}_`;
      const keysToCopy: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith(sourcePrefix)) {
          keysToCopy.push(key);
        }
      }
      for (const sourceKey of keysToCopy) {
        const dbSuffix = sourceKey.slice(sourcePrefix.length);
        const destKey = `${destPrefix}${dbSuffix}`;
        const val = localStorage.getItem(sourceKey);
        if (val !== null && localStorage.getItem(destKey) === null) {
          localStorage.setItem(destKey, val);
        }
      }
    } catch (e) {
      console.warn('Error copying profile progress', e);
    }
  }

  private static readLegacyAnswersSync(key: string): Record<number, UserAnswerRecord[]> | null {
    let data: string | null = null;
    try {
      data = localStorage.getItem(key);
    } catch {
      return null;
    }
    if (!data) return null;
    const parsed = parseStoredJson<unknown>(data, key);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<number, UserAnswerRecord[]>)
      : null;
  }

  private static readLegacySimuladosSync(key: string): SimuladoResult[] | null {
    let data: string | null = null;
    try {
      data = localStorage.getItem(key);
    } catch {
      return null;
    }
    if (!data) return null;
    const parsed = parseStoredJson<unknown>(data, key);
    return Array.isArray(parsed) ? (parsed as SimuladoResult[]) : null;
  }

  private static persistAnswersForKey(
    key: string,
    answers: Record<number, UserAnswerRecord[]>
  ): void {
    this.answersCacheByKey.set(key, answers);
    this.answersHydratedKeys.add(key);

    void setHeavyKv<Record<number, UserAnswerRecord[]>>(key, answers).then((savedToIdb) => {
      if (savedToIdb) {
        try {
          if (localStorage.getItem(key) !== null) {
            localStorage.removeItem(key);
          }
          localStorage.setItem(STORAGE_KEYS.ANSWERS_SYNC_SIGNAL, String(Date.now()));
        } catch {
          // ignore
        }
        return;
      }

      try {
        localStorage.setItem(key, JSON.stringify(answers));
        localStorage.setItem(STORAGE_KEYS.ANSWERS_SYNC_SIGNAL, String(Date.now()));
      } catch (e) {
        console.warn('LocalStorage fallback save error for answers', e);
        recordAppHealthIssue('storage', 'Falha ao salvar lote de respostas no armazenamento local.');
      }
    });
  }

  private static persistSimuladosForKey(key: string, simulados: SimuladoResult[]): void {
    this.simuladosCacheByKey.set(key, simulados);
    this.simuladosHydratedKeys.add(key);

    void setHeavyKv<SimuladoResult[]>(key, simulados).then((savedToIdb) => {
      if (savedToIdb) {
        try {
          if (localStorage.getItem(key) !== null) {
            localStorage.removeItem(key);
          }
          localStorage.setItem(STORAGE_KEYS.SIMULADOS_SYNC_SIGNAL, String(Date.now()));
        } catch {
          // ignore
        }
        return;
      }

      try {
        localStorage.setItem(key, JSON.stringify(simulados));
        localStorage.setItem(STORAGE_KEYS.SIMULADOS_SYNC_SIGNAL, String(Date.now()));
      } catch (e) {
        console.warn('LocalStorage fallback save error for simulados', e);
        recordAppHealthIssue('storage', 'Falha ao salvar histórico de simulados no armazenamento local.');
      }
    });
  }

  /**
   * Explicitly hydrates growing study history (ANSWERS and SIMULADOS) from IndexedDB,
   * migrating any legacy localStorage payload and removing old localStorage keys only after confirmed IDB writes.
   */
  static async hydrateStudyHistoryFromIndexedDB(
    forceRefresh = false
  ): Promise<{ answers: Record<number, UserAnswerRecord[]>; simulados: SimuladoResult[] }> {
    const answersKey = this.getProfileProgressKey(STORAGE_KEYS.ANSWERS);
    const simuladosKey = this.getProfileProgressKey(STORAGE_KEYS.SIMULADOS);
    const cacheGroupKey = `${answersKey}::${simuladosKey}`;

    if (
      !forceRefresh &&
      this.answersHydratedKeys.has(answersKey) &&
      this.simuladosHydratedKeys.has(simuladosKey)
    ) {
      return {
        answers: this.answersCacheByKey.get(answersKey) ?? {},
        simulados: this.simuladosCacheByKey.get(simuladosKey) ?? [],
      };
    }

    if (!forceRefresh) {
      const inflight = this.historyHydrationPromises.get(cacheGroupKey);
      if (inflight) return inflight;
    }

    const loadPromise = (async () => {
      // 1. Hydrate & migrate ANSWERS
      let resolvedAnswers: Record<number, UserAnswerRecord[]> = {};
      const idbAnswers = await getHeavyKv<Record<number, UserAnswerRecord[]>>(answersKey);
      const legacyAnswers = this.readLegacyAnswersSync(answersKey);
      const inMemoryAnswers = this.answersCacheByKey.get(answersKey);

      if (idbAnswers && typeof idbAnswers === 'object' && !Array.isArray(idbAnswers)) {
        resolvedAnswers = legacyAnswers
          ? mergeAnswersDeterministic(idbAnswers, legacyAnswers)
          : idbAnswers;
        if (!forceRefresh && inMemoryAnswers && Object.keys(inMemoryAnswers).length > 0) {
          resolvedAnswers = mergeAnswersDeterministic(resolvedAnswers, inMemoryAnswers);
        }
        if (legacyAnswers) {
          const saved = await setHeavyKv<Record<number, UserAnswerRecord[]>>(
            answersKey,
            resolvedAnswers
          );
          if (saved) {
            try {
              localStorage.removeItem(answersKey);
            } catch {
              // ignore
            }
          }
        }
      } else if (legacyAnswers) {
        resolvedAnswers =
          !forceRefresh && inMemoryAnswers && Object.keys(inMemoryAnswers).length > 0
            ? mergeAnswersDeterministic(legacyAnswers, inMemoryAnswers)
            : legacyAnswers;
        const saved = await setHeavyKv<Record<number, UserAnswerRecord[]>>(
          answersKey,
          resolvedAnswers
        );
        if (saved) {
          try {
            localStorage.removeItem(answersKey);
          } catch {
            // ignore
          }
        }
      } else if (!forceRefresh && inMemoryAnswers) {
        resolvedAnswers = inMemoryAnswers;
      }

      this.answersCacheByKey.set(answersKey, resolvedAnswers);
      this.answersHydratedKeys.add(answersKey);

      // 2. Hydrate & migrate SIMULADOS
      let resolvedSimulados: SimuladoResult[] = [];
      const idbSimulados = await getHeavyKv<SimuladoResult[]>(simuladosKey);
      const legacySimulados = this.readLegacySimuladosSync(simuladosKey);
      const inMemorySimulados = this.simuladosCacheByKey.get(simuladosKey);

      if (Array.isArray(idbSimulados)) {
        resolvedSimulados = legacySimulados
          ? mergeSimuladosDeterministic(idbSimulados, legacySimulados)
          : idbSimulados;
        if (!forceRefresh && inMemorySimulados && inMemorySimulados.length > 0) {
          resolvedSimulados = mergeSimuladosDeterministic(resolvedSimulados, inMemorySimulados);
        }
        if (legacySimulados) {
          const saved = await setHeavyKv<SimuladoResult[]>(simuladosKey, resolvedSimulados);
          if (saved) {
            try {
              localStorage.removeItem(simuladosKey);
            } catch {
              // ignore
            }
          }
        }
      } else if (legacySimulados) {
        resolvedSimulados =
          !forceRefresh && inMemorySimulados && inMemorySimulados.length > 0
            ? mergeSimuladosDeterministic(legacySimulados, inMemorySimulados)
            : legacySimulados;
        const saved = await setHeavyKv<SimuladoResult[]>(simuladosKey, resolvedSimulados);
        if (saved) {
          try {
            localStorage.removeItem(simuladosKey);
          } catch {
            // ignore
          }
        }
      } else if (!forceRefresh && inMemorySimulados) {
        resolvedSimulados = inMemorySimulados;
      }

      this.simuladosCacheByKey.set(simuladosKey, resolvedSimulados);
      this.simuladosHydratedKeys.add(simuladosKey);

      return {
        answers: resolvedAnswers,
        simulados: resolvedSimulados,
      };
    })();

    if (!forceRefresh) {
      this.historyHydrationPromises.set(cacheGroupKey, loadPromise);
    }

    try {
      return await loadPromise;
    } finally {
      if (this.historyHydrationPromises.get(cacheGroupKey) === loadPromise) {
        this.historyHydrationPromises.delete(cacheGroupKey);
      }
    }
  }

  // Answers History (IndexedDB backed via heavyKvStorage + synchronous memory cache)
  static getAnswers(): Record<number, UserAnswerRecord[]> {
    try {
      const key = this.getProfileProgressKey(STORAGE_KEYS.ANSWERS);
      const cached = this.answersCacheByKey.get(key);
      if (cached !== undefined) {
        return cached;
      }
      const legacy = this.readLegacyAnswersSync(key);
      if (legacy) {
        this.answersCacheByKey.set(key, legacy);
        return legacy;
      }
      return {};
    } catch {
      return {};
    }
  }

  static setAnswers(answers: Record<number, UserAnswerRecord[]>): Record<number, UserAnswerRecord[]> {
    const key = this.getProfileProgressKey(STORAGE_KEYS.ANSWERS);
    const nextAnswers = { ...answers };
    this.persistAnswersForKey(key, nextAnswers);
    return nextAnswers;
  }

  static saveAnswer(record: UserAnswerRecord, twinQuestionIds?: number[]): Record<number, UserAnswerRecord[]> {
    return this.saveAnswersBatch([{ record, twinQuestionIds }]);
  }

  static saveAnswersBatch(
    entries: Array<{ record: UserAnswerRecord; twinQuestionIds?: number[] }>
  ): Record<number, UserAnswerRecord[]> {
    const current = this.getAnswers();
    if (!entries || entries.length === 0) return current;

    const answers: Record<number, UserAnswerRecord[]> = { ...current };
    for (const { record, twinQuestionIds } of entries) {
      const ids = twinQuestionIds && twinQuestionIds.length > 0 ? twinQuestionIds : [record.question_id];
      for (const qid of ids) {
        const existingList = Array.isArray(answers[qid]) ? [...answers[qid]] : [];
        existingList.push({
          ...record,
          question_id: qid,
        });
        answers[qid] = existingList;
      }
    }

    const key = this.getProfileProgressKey(STORAGE_KEYS.ANSWERS);
    this.persistAnswersForKey(key, answers);
    return answers;
  }

  static mergeAnswers(cloudAnswers: Record<number, UserAnswerRecord[]>): Record<number, UserAnswerRecord[]> {
    const localAnswers = this.getAnswers();
    const merged = mergeAnswersDeterministic(localAnswers, cloudAnswers);
    const key = this.getProfileProgressKey(STORAGE_KEYS.ANSWERS);
    this.persistAnswersForKey(key, merged);
    return merged;
  }

  static mergeProgress(remoteData: MergeableStudyProgress): {
    stats?: UserStatistics;
    srsItems: Record<number, SRSItem>;
    answers: Record<number, UserAnswerRecord[]>;
    bookmarks: Record<number, UserBookmark>;
  } {
    const localData: MergeableStudyProgress = {
      stats: this.getStatistics(),
      srsItems: this.getSRSItems(),
      answers: this.getAnswers(),
      bookmarks: this.getBookmarks(),
    };
    const merged = mergeStudyProgressDeterministic(localData, remoteData);

    if (merged.stats) {
      this.saveStatistics(merged.stats);
    }
    this.setAnswers(merged.answers);
    try {
      localStorage.setItem(
        this.getProfileProgressKey(STORAGE_KEYS.SRS),
        JSON.stringify(merged.srsItems)
      );
      localStorage.setItem(
        this.getProfileProgressKey(STORAGE_KEYS.BOOKMARKS),
        JSON.stringify(merged.bookmarks)
      );
    } catch (e) {
      console.warn('LocalStorage mergeProgress save error', e);
    }

    return merged;
  }

  // SRS Items
  static getSRSItems(): Record<number, SRSItem> {
    const key = this.getProfileProgressKey(STORAGE_KEYS.SRS);
    let data: string | null = null;
    try {
      data = localStorage.getItem(key);
    } catch {
      return {};
    }
    if (!data) return {};
    const parsed = parseStoredJson<Record<number, SRSItem>>(data, key);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  }

  static saveSRSItem(item: SRSItem, twinQuestionIds?: number[]): Record<number, SRSItem> {
    return this.saveSRSItemsBatch([{ item, twinQuestionIds }]);
  }

  static saveSRSItemsBatch(
    entries: Array<{ item: SRSItem; twinQuestionIds?: number[] }>
  ): Record<number, SRSItem> {
    const items = this.getSRSItems();
    if (!entries || entries.length === 0) return items;

    for (const { item, twinQuestionIds } of entries) {
      if (!item || typeof item !== 'object') continue;
      const ids = twinQuestionIds && twinQuestionIds.length > 0 ? twinQuestionIds : [item.question_id];
      for (const qid of ids) {
        items[qid] = {
          ...item,
          question_id: qid,
        };
      }
    }

    try {
      localStorage.setItem(this.getProfileProgressKey(STORAGE_KEYS.SRS), JSON.stringify(items));
    } catch (e) {
      console.warn('LocalStorage save error', e);
      recordAppHealthIssue('storage', 'Falha ao salvar lote de itens SRS no armazenamento local.');
    }
    return items;
  }

  // Bookmarks
  static getBookmarks(): Record<number, UserBookmark> {
    const key = this.getProfileProgressKey(STORAGE_KEYS.BOOKMARKS);
    let data: string | null = null;
    try {
      data = localStorage.getItem(key);
    } catch {
      return {};
    }
    if (!data) return {};
    const parsed = parseStoredJson<Record<number, UserBookmark>>(data, key);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  }

  static toggleBookmark(questionId: number, note = '', tags: string[] = [], twinQuestionIds?: number[]): Record<number, UserBookmark> {
    const bookmarks = this.getBookmarks();
    const isCurrentlyBookmarked = !!bookmarks[questionId];
    const ids = twinQuestionIds && twinQuestionIds.length > 0 ? twinQuestionIds : [questionId];

    for (const qid of ids) {
      if (isCurrentlyBookmarked) {
        delete bookmarks[qid];
      } else {
        bookmarks[qid] = {
          question_id: qid,
          note,
          tags,
          created_at: Date.now(),
        };
      }
    }

    try {
      localStorage.setItem(this.getProfileProgressKey(STORAGE_KEYS.BOOKMARKS), JSON.stringify(bookmarks));
    } catch (e) {
      console.warn('LocalStorage save error', e);
    }
    return bookmarks;
  }

  static updateBookmarkNote(questionId: number, note: string, twinQuestionIds?: number[]): Record<number, UserBookmark> {
    const bookmarks = this.getBookmarks();
    const ids = twinQuestionIds && twinQuestionIds.length > 0 ? twinQuestionIds : [questionId];
    const now = Date.now();

    for (const qid of ids) {
      if (!bookmarks[qid]) {
        bookmarks[qid] = {
          question_id: qid,
          note,
          tags: [],
          created_at: now,
          updated_at: now,
        };
      } else {
        bookmarks[qid] = {
          ...bookmarks[qid],
          note,
          updated_at: now,
        };
      }
    }

    try {
      localStorage.setItem(this.getProfileProgressKey(STORAGE_KEYS.BOOKMARKS), JSON.stringify(bookmarks));
    } catch (e) {
      console.warn('LocalStorage save error', e);
    }
    return bookmarks;
  }

  // Option strikethroughs (temporary/persistent)
  static getOptionStrikes(): Record<number, string[]> {
    const key = this.getProfileProgressKey(STORAGE_KEYS.STRIKES);
    let data: string | null = null;
    try {
      data = localStorage.getItem(key);
    } catch {
      return {};
    }
    if (!data) return {};
    const parsed = parseStoredJson<Record<number, string[]>>(data, key);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  }

  static toggleOptionStrike(questionId: number, letter: string, twinQuestionIds?: number[]): Record<number, string[]> {
    const strikes = this.getOptionStrikes();
    const current = strikes[questionId] || [];
    const shouldRemove = current.includes(letter);
    const newLetters = shouldRemove ? current.filter(l => l !== letter) : [...current, letter];

    const ids = twinQuestionIds && twinQuestionIds.length > 0 ? twinQuestionIds : [questionId];
    for (const qid of ids) {
      strikes[qid] = [...newLetters];
    }

    try {
      localStorage.setItem(this.getProfileProgressKey(STORAGE_KEYS.STRIKES), JSON.stringify(strikes));
    } catch (e) {
      console.warn('LocalStorage save error', e);
    }
    return strikes;
  }

  static setOptionStrikes(questionId: number, letters: string[], twinQuestionIds?: number[]): Record<number, string[]> {
    const strikes = this.getOptionStrikes();
    const ids = twinQuestionIds && twinQuestionIds.length > 0 ? twinQuestionIds : [questionId];
    for (const qid of ids) {
      strikes[qid] = [...letters];
    }

    try {
      localStorage.setItem(this.getProfileProgressKey(STORAGE_KEYS.STRIKES), JSON.stringify(strikes));
    } catch (e) {
      console.warn('LocalStorage save error', e);
    }
    return strikes;
  }

  // User Statistics & XP (delegated to statsStorage.ts)
  static getStatistics(profileId?: string): UserStatistics {
    let statsKey: string;
    if (profileId) {
      this.ensureLegacyProgressMigrated();
      statsKey = `${STORAGE_KEYS.STATS}_${profileId}`;
    } else {
      statsKey = this.getProfileProgressKey(STORAGE_KEYS.STATS);
    }
    return readProfileStatistics(statsKey);
  }

  static saveStatistics(stats: UserStatistics): UserStatistics {
    return writeProfileStatistics(this.getProfileProgressKey(STORAGE_KEYS.STATS), stats);
  }

  static setDailyGoalXP(goal: number): UserStatistics {
    return setProfileDailyGoalXP(this.getProfileProgressKey(STORAGE_KEYS.STATS), goal);
  }

  static addXP(points: number, isCorrect: boolean, subject: string): UserStatistics {
    return addProfileXP(
      this.getProfileProgressKey(STORAGE_KEYS.STATS),
      points,
      isCorrect,
      subject
    );
  }

  // Preferences
  static getPreferences(): UserPreferences {
    let data: string | null = null;
    try {
      data = localStorage.getItem(STORAGE_KEYS.PREFS);
    } catch {
      return defaultPreferences;
    }
    if (!data) return defaultPreferences;
    const parsed = parseStoredJson<Omit<Partial<UserPreferences>, 'theme'> & { theme?: string }>(
      data,
      STORAGE_KEYS.PREFS
    );
    if (!parsed || typeof parsed !== 'object') return defaultPreferences;
    const rawTheme = parsed.theme || defaultPreferences.theme;
    let theme: ThemeMode;
    if (rawTheme === 'sepia') {
      theme = 'reading';
    } else if (rawTheme === 'amber') {
      theme = 'night';
    } else if (
      rawTheme === 'light' ||
      rawTheme === 'dark' ||
      rawTheme === 'reading' ||
      rawTheme === 'night'
    ) {
      theme = rawTheme;
    } else {
      theme = defaultPreferences.theme;
    }
    return { ...defaultPreferences, ...parsed, theme };
  }

  static savePreferences(prefs: Partial<UserPreferences>) {
    try {
      const current = this.getPreferences();
      const updated = { ...current, ...prefs };
      localStorage.setItem(STORAGE_KEYS.PREFS, JSON.stringify(updated));
      return updated;
    } catch (e) {
      console.warn('LocalStorage save error', e);
    }
  }

  // Multiple Question Databases Management (IndexedDB backed + pure synchronous memory cache)
  static async hydrateDatabasesFromIndexedDB(
    forceRefresh = false,
    defaultQuestions: Question[] = []
  ): Promise<QuestionDatabase[]> {
    if (!forceRefresh && this.databasesHydratedFromIdb && this.databasesCache !== null) {
      return this.databasesCache;
    }
    if (!forceRefresh && this.databasesHydrationPromise) {
      return this.databasesHydrationPromise;
    }

    const loadPromise = (async (): Promise<QuestionDatabase[]> => {
      let idbReadFailed = false;
      try {
        const idbResult = await getHeavyKvResult<QuestionDatabase[]>(STORAGE_KEYS.DATABASES);
        if (idbResult.ok) {
          if (idbResult.found && Array.isArray(idbResult.value)) {
            this.databasesCache = idbResult.value;
            this.databasesHydratedFromIdb = true;
            try {
              if (localStorage.getItem(STORAGE_KEYS.DATABASES) !== null) {
                localStorage.removeItem(STORAGE_KEYS.DATABASES);
              }
            } catch {
              // ignore
            }
            return idbResult.value;
          }
        } else {
          idbReadFailed = true;
          if (this.databasesCache !== null) {
            return this.databasesCache;
          }
        }
      } catch {
        idbReadFailed = true;
        if (this.databasesCache !== null) {
          return this.databasesCache;
        }
      }

      // Migrate legacy localStorage DATABASES payload explicitly during hydration
      try {
        const legacyRaw = localStorage.getItem(STORAGE_KEYS.DATABASES);
        if (legacyRaw) {
          const parsed = parseStoredJson<unknown>(legacyRaw, STORAGE_KEYS.DATABASES);
          if (Array.isArray(parsed)) {
            const typedDatabases = parsed as QuestionDatabase[];
            this.databasesCache = typedDatabases;
            const saved = await setHeavyKv<QuestionDatabase[]>(
              STORAGE_KEYS.DATABASES,
              typedDatabases
            );
            this.databasesHydratedFromIdb = true;
            if (saved) {
              try {
                localStorage.removeItem(STORAGE_KEYS.DATABASES);
                localStorage.setItem(STORAGE_KEYS.DATABASES_SYNC_SIGNAL, String(Date.now()));
              } catch {
                // ignore storage signal restrictions
              }
            }
            return typedDatabases;
          }
        }
      } catch (err: unknown) {
        console.warn('[Storage] Legacy databases migration error:', err);
      }

      // Migrate legacy CUSTOM_BANK explicitly during hydration
      try {
        const legacyCustom = this.getCustomBank();
        if (legacyCustom && legacyCustom.length > 0) {
          const legacyDb: QuestionDatabase = {
            id: 'custom_legacy',
            name: 'Principal',
            questions: legacyCustom.map((q) => ({
              ...q,
              database_id: 'custom_legacy',
              database_name: 'Principal',
            })),
            created_at: Date.now(),
            is_default: true,
          };
          const initialList = [legacyDb];
          this.databasesCache = initialList;
          const saved = await setHeavyKv<QuestionDatabase[]>(STORAGE_KEYS.DATABASES, initialList);
          this.databasesHydratedFromIdb = true;
          if (saved) {
            try {
              localStorage.removeItem(STORAGE_KEYS.CUSTOM_BANK);
              localStorage.setItem(STORAGE_KEYS.DATABASES_SYNC_SIGNAL, String(Date.now()));
            } catch {
              // ignore
            }
          }
          return initialList;
        }
      } catch {
        // ignore
      }

      // Persist explicit default questions if provided and no databases exist yet
      if (defaultQuestions && defaultQuestions.length > 0) {
        const defaultDb: QuestionDatabase = {
          id: 'default_main',
          name: 'Principal',
          questions: defaultQuestions.map((q) => ({
            ...q,
            database_id: 'default_main',
            database_name: 'Principal',
          })),
          created_at: Date.now(),
          is_default: true,
        };
        const initialList = [defaultDb];
        this.saveDatabases(initialList);
        return initialList;
      }

      if (idbReadFailed) {
        return this.databasesCache ?? [];
      }

      this.databasesHydratedFromIdb = true;
      if (this.databasesCache === null) {
        this.databasesCache = [];
      }
      return this.databasesCache;
    })();

    if (!forceRefresh) {
      this.databasesHydrationPromise = loadPromise;
    }

    try {
      return await loadPromise;
    } finally {
      if (this.databasesHydrationPromise === loadPromise) {
        this.databasesHydrationPromise = null;
      }
    }
  }

  /**
   * Pure synchronous getter for question databases (no write side effects).
   * Migration and normalization persistence happen explicitly in hydrateDatabasesFromIndexedDB().
   */
  static getDatabases(defaultQuestions: Question[] = []): QuestionDatabase[] {
    try {
      if (this.databasesCache !== null && (this.databasesCache.length > 0 || this.databasesHydratedFromIdb)) {
        return this.databasesCache;
      }

      const data = localStorage.getItem(STORAGE_KEYS.DATABASES);
      if (data) {
        const parsed = parseStoredJson<unknown>(data, STORAGE_KEYS.DATABASES);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const typedDatabases = parsed as QuestionDatabase[];
          this.databasesCache = typedDatabases;
          return typedDatabases;
        }
      }

      const legacyCustom = this.getCustomBank();
      if (legacyCustom && legacyCustom.length > 0) {
        const legacyDb: QuestionDatabase = {
          id: 'custom_legacy',
          name: 'Principal',
          questions: legacyCustom.map((q) => ({
            ...q,
            database_id: 'custom_legacy',
            database_name: 'Principal',
          })),
          created_at: Date.now(),
          is_default: true,
        };
        return [legacyDb];
      }

      if (!defaultQuestions || defaultQuestions.length === 0) {
        return this.databasesCache ?? [];
      }

      const defaultDb: QuestionDatabase = {
        id: 'default_main',
        name: 'Principal',
        questions: defaultQuestions.map((q) => ({
          ...q,
          database_id: 'default_main',
          database_name: 'Principal',
        })),
        created_at: Date.now(),
        is_default: true,
      };
      return [defaultDb];
    } catch {
      return this.databasesCache ?? [];
    }
  }

  static saveDatabases(databases: QuestionDatabase[]) {
    this.databasesCache = databases;
    this.databasesHydratedFromIdb = true;

    void setHeavyKv<QuestionDatabase[]>(STORAGE_KEYS.DATABASES, databases).then((savedToIdb) => {
      if (savedToIdb) {
        try {
          if (localStorage.getItem(STORAGE_KEYS.DATABASES) !== null) {
            localStorage.removeItem(STORAGE_KEYS.DATABASES);
          }
          localStorage.setItem(STORAGE_KEYS.DATABASES_SYNC_SIGNAL, String(Date.now()));
        } catch {
          // ignore
        }
        return;
      }

      // Fallback to localStorage only if IndexedDB write failed
      try {
        localStorage.setItem(STORAGE_KEYS.DATABASES, JSON.stringify(databases));
        localStorage.setItem(STORAGE_KEYS.DATABASES_SYNC_SIGNAL, String(Date.now()));
      } catch (e) {
        console.warn('LocalStorage fallback save error for databases', e);
        recordAppHealthIssue(
          'storage',
          'Falha ao persistir bancos de questões no IndexedDB e no fallback localStorage.'
        );
      }
    });
  }

  private static computeMaxQuestionId(databases: QuestionDatabase[]): number {
    let maxId = 0;
    for (const db of databases) {
      for (const q of db.questions) {
        if (q.sequence_id > maxId) maxId = q.sequence_id;
      }
    }

    const keyMaps: Array<Record<string, unknown>> = [
      this.getAnswers(),
      this.getSRSItems(),
      this.getBookmarks(),
      this.getOptionStrikes(),
      this.getUnansweredTimes(),
    ];

    for (const map of keyMaps) {
      for (const qidStr of Object.keys(map)) {
        const qid = Number(qidStr);
        if (Number.isFinite(qid) && qid > maxId) maxId = qid;
      }
    }

    return maxId;
  }

  /**
   * Adds a new database and re-indexes questions with collision-free sequence_ids
   */
  static addDatabase(
    newDb: {
      name: string;
      filename?: string;
      databaseId?: string;
      catalog_version?: string;
      questions: Question[];
      isDefault?: boolean;
    },
    existingDatabases: QuestionDatabase[]
  ): { updatedDatabases: QuestionDatabase[]; newDatabaseId: string } {
    // 1. Calculate max sequence_id across existing questions AND stored answers/SRS/bookmarks/strikes/unanswered_times
    let maxId = this.computeMaxQuestionId(existingDatabases);

    const dbId = newDb.databaseId || `db_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    
    // 2. Normalize to Schema v2 and assign unique sequence_ids and database tags
    const normalizedQuestions: Question[] = newDb.questions.map((q) => {
      maxId++;
      const v2q = normalizeQuestionToSchemaV2(q, maxId);
      return {
        ...v2q,
        sequence_id: maxId,
        database_id: dbId,
        database_name: newDb.name,
      };
    });

    const createdDatabase: QuestionDatabase = {
      id: dbId,
      name: newDb.name,
      filename: newDb.filename,
      ...(newDb.catalog_version ? { catalog_version: newDb.catalog_version } : {}),
      questions: normalizedQuestions,
      created_at: Date.now(),
      is_default: Boolean(newDb.isDefault),
    };

    const updated = [...existingDatabases, createdDatabase];
    this.unmarkDatabaseDeleted(dbId);
    this.saveDatabases(updated);
    return { updatedDatabases: updated, newDatabaseId: dbId };
  }

  /**
   * Updates an existing database in-place from catalog without losing study progress.
   * Reuses existing sequence_ids by reference_code / content_hash so answers, SRS, bookmarks & simulados stay linked.
   */
  static updateDatabaseFromCatalog(
    dbId: string,
    payload: {
      questions: Question[];
      catalog_version?: string;
      name?: string;
      filename?: string;
    },
    existingDatabases?: QuestionDatabase[]
  ): QuestionDatabase[] {
    const currentList = existingDatabases ? [...existingDatabases] : this.getDatabases();
    const targetDb = currentList.find((db) => db.id === dbId);
    if (!targetDb) return currentList;

    let maxId = this.computeMaxQuestionId(currentList);

    const byRefCode = new Map<string, Question>();
    const byContentHash = new Map<string, Question>();
    for (const eq of targetDb.questions) {
      const refKey = String(eq.metadata?.reference_code || '').trim().toUpperCase();
      if (refKey && !byRefCode.has(refKey)) {
        byRefCode.set(refKey, eq);
      }
      const hashKey = eq.content_hash || getQuestionContentHash(eq);
      if (hashKey && !byContentHash.has(hashKey)) {
        byContentHash.set(hashKey, eq);
      }
      const computedHash = getQuestionContentHash(eq);
      if (computedHash && !byContentHash.has(computedHash)) {
        byContentHash.set(computedHash, eq);
      }
      const legacyHash = getLegacyQuestionContentHash(eq);
      if (legacyHash && !byContentHash.has(legacyHash)) {
        byContentHash.set(legacyHash, eq);
      }
    }

    const usedSequenceIds = new Set<number>();
    const nextName =
      typeof payload.name === 'string' && payload.name.trim()
        ? payload.name.trim()
        : targetDb.name;
    const nextFilename =
      typeof payload.filename === 'string' && payload.filename.trim()
        ? payload.filename.trim()
        : targetDb.filename;

    const updatedQuestions: Question[] = payload.questions.map((rawQ, idx) => {
      const refKey = String(rawQ.metadata?.reference_code || '').trim().toUpperCase();
      const hashKey = rawQ.content_hash || getQuestionContentHash(rawQ);
      const legacyHashKey = getLegacyQuestionContentHash(rawQ);
      const matchedExisting =
        (refKey && byRefCode.get(refKey)) ||
        (hashKey && byContentHash.get(hashKey)) ||
        (legacyHashKey && byContentHash.get(legacyHashKey)) ||
        targetDb.questions[idx];

      let assignedSeqId: number;
      if (
        matchedExisting &&
        typeof matchedExisting.sequence_id === 'number' &&
        !usedSequenceIds.has(matchedExisting.sequence_id)
      ) {
        assignedSeqId = matchedExisting.sequence_id;
      } else {
        maxId++;
        assignedSeqId = maxId;
      }
      usedSequenceIds.add(assignedSeqId);

      const v2q = normalizeQuestionToSchemaV2(rawQ, assignedSeqId);
      return {
        ...v2q,
        sequence_id: assignedSeqId,
        database_id: targetDb.id,
        database_name: nextName,
        ...(rawQ.metadata?.language_option
          ? {
              metadata: {
                ...v2q.metadata,
                language_option: rawQ.metadata.language_option,
              },
            }
          : {}),
      };
    });

    const updatedList = currentList.map((db) => {
      if (db.id !== dbId) return db;
      return {
        ...db,
        name: nextName,
        ...(nextFilename !== undefined ? { filename: nextFilename } : {}),
        ...(payload.catalog_version !== undefined
          ? { catalog_version: payload.catalog_version }
          : {}),
        questions: updatedQuestions,
      };
    });

    this.saveDatabases(updatedList);
    return updatedList;
  }

  static getActiveDatabaseId(): string | 'all' {
    try {
      const value = localStorage.getItem(STORAGE_KEYS.ACTIVE_DB);
      return value && value.trim() ? value : 'all';
    } catch {
      return 'all';
    }
  }

  static saveActiveDatabaseId(databaseId: string | 'all'): void {
    try {
      localStorage.setItem(STORAGE_KEYS.ACTIVE_DB, databaseId);
    } catch (e) {
      console.warn('LocalStorage save error', e);
    }
  }

  static renameDatabase(
    id: string,
    newName: string,
    existingDatabases: QuestionDatabase[]
  ): QuestionDatabase[] {
    const updated = existingDatabases.map(db => {
      if (db.id === id) {
        return {
          ...db,
          name: newName,
          questions: db.questions.map(q => ({
            ...q,
            database_name: newName,
          })),
        };
      }
      return db;
    });
    this.saveDatabases(updated);
    return updated;
  }

  static getDeletedDatabaseIds(): string[] {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.DELETED_DATABASES);
      if (!raw) return [];
      const parsed = parseStoredJson<unknown>(raw, STORAGE_KEYS.DELETED_DATABASES);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((id): id is string => typeof id === 'string' && id.trim().length > 0);
    } catch {
      return [];
    }
  }

  static saveDeletedDatabaseIds(ids: Iterable<string>): string[] {
    const normalized = Array.from(
      new Set(
        Array.from(ids)
          .map((id) => String(id || '').trim())
          .filter(Boolean)
      )
    ).slice(-200);
    try {
      localStorage.setItem(STORAGE_KEYS.DELETED_DATABASES, JSON.stringify(normalized));
    } catch {
      // ignore storage quota errors
    }
    return normalized;
  }

  static markDatabaseDeleted(id: string): string[] {
    const cleanId = String(id || '').trim();
    if (!cleanId) return this.getDeletedDatabaseIds();
    const current = this.getDeletedDatabaseIds();
    if (current.includes(cleanId)) return current;
    return this.saveDeletedDatabaseIds([...current, cleanId]);
  }

  static unmarkDatabaseDeleted(id: string): string[] {
    const cleanId = String(id || '').trim();
    if (!cleanId) return this.getDeletedDatabaseIds();
    const current = this.getDeletedDatabaseIds();
    if (!current.includes(cleanId)) return current;
    return this.saveDeletedDatabaseIds(current.filter((item) => item !== cleanId));
  }

  static deleteDatabase(
    id: string,
    existingDatabases: QuestionDatabase[]
  ): QuestionDatabase[] {
    const filtered = existingDatabases.filter(db => db.id !== id);
    this.markDatabaseDeleted(id);
    this.saveDatabases(filtered);
    return filtered;
  }

  static getAllQuestions(databases: QuestionDatabase[]): Question[] {
    return databases.flatMap(db => db.questions);
  }

  static updateQuestionResolution(
    questionId: number,
    contentHash: string | undefined,
    updates: {
      cot_reasoning: string;
      pedagogical_explanation: string;
      optionComments?: Record<string, string>;
    },
    existingDatabases?: QuestionDatabase[]
  ): QuestionDatabase[] {
    const databases = existingDatabases ? [...existingDatabases] : this.getDatabases();
    let changed = false;

    const updatedDatabases = databases.map((db) => {
      let dbChanged = false;
      const nextQuestions = db.questions.map((q) => {
        const matchesId = q.sequence_id === questionId;
        const matchesHash = Boolean(
          contentHash && q.content_hash && q.content_hash === contentHash
        );
        if (!matchesId && !matchesHash) return q;

        dbChanged = true;
        changed = true;
        const nextOptions = Array.isArray(q.options)
          ? q.options.map((opt) => {
              const letterKey = String(opt.letter || '').trim().toUpperCase();
              const newComment = updates.optionComments?.[letterKey]?.trim();
              return newComment ? { ...opt, why_wrong_or_right: newComment } : opt;
            })
          : q.options;

        return {
          ...q,
          options: nextOptions,
          resolution: {
            ...q.resolution,
            cot_reasoning: updates.cot_reasoning || q.resolution.cot_reasoning,
            pedagogical_explanation:
              updates.pedagogical_explanation || q.resolution.pedagogical_explanation,
          },
        };
      });

      return dbChanged ? { ...db, questions: nextQuestions } : db;
    });

    if (changed) {
      this.saveDatabases(updatedDatabases);
    }
    return updatedDatabases;
  }

  // Custom Bank (Legacy compatibility)
  static getCustomBank(): Question[] | null {
    let data: string | null = null;
    try {
      data = localStorage.getItem(STORAGE_KEYS.CUSTOM_BANK);
    } catch {
      return null;
    }
    if (!data) return null;
    const parsed = parseStoredJson<unknown>(data, STORAGE_KEYS.CUSTOM_BANK);
    return Array.isArray(parsed) ? (parsed as Question[]) : null;
  }

  static saveCustomBank(questions: Question[]) {
    try {
      localStorage.setItem(STORAGE_KEYS.CUSTOM_BANK, JSON.stringify(questions));
    } catch (e) {
      console.warn('LocalStorage save error', e);
    }
  }

  // Simulados (IndexedDB backed via heavyKvStorage + synchronous memory cache)
  static getSimulados(): SimuladoResult[] {
    try {
      const key = this.getProfileProgressKey(STORAGE_KEYS.SIMULADOS);
      const cached = this.simuladosCacheByKey.get(key);
      if (cached !== undefined) {
        return cached;
      }
      const legacy = this.readLegacySimuladosSync(key);
      if (legacy) {
        this.simuladosCacheByKey.set(key, legacy);
        return legacy;
      }
      return [];
    } catch {
      return [];
    }
  }

  static setSimulados(list: SimuladoResult[]): SimuladoResult[] {
    const key = this.getProfileProgressKey(STORAGE_KEYS.SIMULADOS);
    const nextList = [...list];
    this.persistSimuladosForKey(key, nextList);
    return nextList;
  }

  static saveSimulado(result: SimuladoResult): SimuladoResult[] {
    const current = this.getSimulados();
    const nextList = [result, ...current];
    const key = this.getProfileProgressKey(STORAGE_KEYS.SIMULADOS);
    this.persistSimuladosForKey(key, nextList);
    return nextList;
  }

  static getFullBackupFilename(date: Date = new Date()): string {
    const isoDate = date.toISOString().split('T')[0];
    return `silenon-biblioteca-completa-${isoDate}.json`;
  }

  // Full System Export & Import (100% Offline Disk Portability)
  static exportFullBackup(databases: QuestionDatabase[], questions: Question[]): string {
    const backup = {
      app: 'Silenon',
      backup_type: 'full_library_backup',
      version: '1.0.3',
      exported_at: new Date().toISOString(),
      databases: databases,
      question_bank: questions,
      answers: this.getAnswers(),
      srs_items: this.getSRSItems(),
      bookmarks: this.getBookmarks(),
      strikes: this.getOptionStrikes(),
      unanswered_times: this.getUnansweredTimes(),
      statistics: this.getStatistics(),
      simulados: this.getSimulados(),
      preferences: this.getPreferences(),
    };
    return JSON.stringify(backup, null, 2);
  }

  static importFullBackup(jsonString: string): { 
    success: boolean; 
    message: string; 
    databases?: QuestionDatabase[];
    questions?: Question[];
  } {
    try {
      const data = JSON.parse(jsonString);
      if (data.databases && Array.isArray(data.databases) && data.databases.length > 0) {
        this.saveDatabases(data.databases);
        if (data.answers && typeof data.answers === 'object') this.setAnswers(data.answers);
        if (data.srs_items) localStorage.setItem(this.getProfileProgressKey(STORAGE_KEYS.SRS), JSON.stringify(data.srs_items));
        if (data.bookmarks) localStorage.setItem(this.getProfileProgressKey(STORAGE_KEYS.BOOKMARKS), JSON.stringify(data.bookmarks));
        if (data.strikes) localStorage.setItem(this.getProfileProgressKey(STORAGE_KEYS.STRIKES), JSON.stringify(data.strikes));
        if (data.unanswered_times) localStorage.setItem(this.getProfileProgressKey(STORAGE_KEYS.UNANSWERED_TIMES), JSON.stringify(data.unanswered_times));
        if (data.statistics) localStorage.setItem(this.getProfileProgressKey(STORAGE_KEYS.STATS), JSON.stringify(data.statistics));
        if (Array.isArray(data.simulados)) this.setSimulados(data.simulados);
        if (data.preferences) localStorage.setItem(STORAGE_KEYS.PREFS, JSON.stringify(data.preferences));

        const allQ = this.getAllQuestions(data.databases);
        return {
          success: true,
          message: `Backup restaurado com sucesso! ${data.databases.length} bancos e ${allQ.length} questões carregadas.`,
          databases: data.databases,
          questions: allQ,
        };
      } else if (data.question_bank && Array.isArray(data.question_bank)) {
        if (data.answers && typeof data.answers === 'object') this.setAnswers(data.answers);
        if (data.srs_items) localStorage.setItem(this.getProfileProgressKey(STORAGE_KEYS.SRS), JSON.stringify(data.srs_items));
        if (data.bookmarks) localStorage.setItem(this.getProfileProgressKey(STORAGE_KEYS.BOOKMARKS), JSON.stringify(data.bookmarks));
        if (data.strikes) localStorage.setItem(this.getProfileProgressKey(STORAGE_KEYS.STRIKES), JSON.stringify(data.strikes));
        if (data.unanswered_times) localStorage.setItem(this.getProfileProgressKey(STORAGE_KEYS.UNANSWERED_TIMES), JSON.stringify(data.unanswered_times));
        if (data.statistics) localStorage.setItem(this.getProfileProgressKey(STORAGE_KEYS.STATS), JSON.stringify(data.statistics));
        if (Array.isArray(data.simulados)) this.setSimulados(data.simulados);
        if (data.preferences) localStorage.setItem(STORAGE_KEYS.PREFS, JSON.stringify(data.preferences));
        
        const singleDb: QuestionDatabase = {
          id: 'imported_backup',
          name: 'Backup Importado',
          questions: (data.question_bank as Question[]).map((q) => ({
            ...q,
            database_id: 'imported_backup',
            database_name: 'Backup Importado',
          })),
          created_at: Date.now(),
        };
        this.saveDatabases([singleDb]);

        return {
          success: true,
          message: `Backup restaurado com sucesso! ${data.question_bank.length} questões carregadas.`,
          databases: [singleDb],
          questions: singleDb.questions,
        };
      } else if (Array.isArray(data)) {
        const dbId = `db_${Date.now()}`;
        const singleDb: QuestionDatabase = {
          id: dbId,
          name: 'Banco Importado',
          questions: (data as Question[]).map((q, i) => ({
            ...q,
            sequence_id: q.sequence_id || i + 1,
            database_id: dbId,
            database_name: 'Banco Importado',
          })),
          created_at: Date.now(),
        };
        this.saveDatabases([singleDb]);
        return {
          success: true,
          message: `Banco com ${data.length} questões importado com sucesso!`,
          databases: [singleDb],
          questions: singleDb.questions,
        };
      }
      return { success: false, message: 'Estrutura JSON inválida. Certifique-se de que contenha o nó question_bank ou databases.' };
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      return { success: false, message: 'Falha ao processar arquivo JSON: ' + errorMsg };
    }
  }

  static resetAllProgress(): void {
    const answersKey = this.getProfileProgressKey(STORAGE_KEYS.ANSWERS);
    const simuladosKey = this.getProfileProgressKey(STORAGE_KEYS.SIMULADOS);
    this.answersCacheByKey.set(answersKey, {});
    this.answersHydratedKeys.add(answersKey);
    this.simuladosCacheByKey.set(simuladosKey, []);
    this.simuladosHydratedKeys.add(simuladosKey);
    void deleteHeavyKv(answersKey);
    void deleteHeavyKv(simuladosKey);

    localStorage.removeItem(answersKey);
    localStorage.removeItem(this.getProfileProgressKey(STORAGE_KEYS.SRS));
    localStorage.removeItem(this.getProfileProgressKey(STORAGE_KEYS.BOOKMARKS));
    localStorage.removeItem(this.getProfileProgressKey(STORAGE_KEYS.STATS));
    localStorage.removeItem(simuladosKey);
    localStorage.removeItem(this.getProfileProgressKey(STORAGE_KEYS.STRIKES));
    localStorage.removeItem(this.getProfileProgressKey(STORAGE_KEYS.UNANSWERED_TIMES));
    try {
      const now = String(Date.now());
      localStorage.setItem(STORAGE_KEYS.ANSWERS_SYNC_SIGNAL, now);
      localStorage.setItem(STORAGE_KEYS.SIMULADOS_SYNC_SIGNAL, now);
    } catch {
      // ignore
    }
  }

  // User Account & Multi-Profile System
  static getUserAccount(): UserAccount {
    try {
      const data = localStorage.getItem(STORAGE_KEYS.USER_ACCOUNT);
      if (data) {
        const parsed = JSON.parse(data);
        const merged: UserAccount = { ...defaultUserAccount, ...parsed };
        if (merged.targetExam === 'Objetivo de Estudo') merged.targetExam = '';
        if (merged.targetRole === 'Domínio Geral') merged.targetRole = '';
        return merged;
      }
    } catch (e) {
      console.warn('Error reading user account', e);
    }
    return { ...defaultUserAccount };
  }

  static saveUserAccount(account: UserAccount): UserAccount {
    try {
      // Migrate any legacy unsuffixed progress to the initial profile BEFORE switching active account
      this.ensureLegacyProgressMigrated();

      // Read existing profiles BEFORE writing USER_ACCOUNT so the previous profile is preserved
      const profiles = this.getUserProfiles();

      const updated = {
        ...account,
        lastLoginAt: new Date().toISOString(),
      };
      localStorage.setItem(STORAGE_KEYS.USER_ACCOUNT, JSON.stringify(updated));

      // Also ensure this account is updated in profiles list
      const existingIdx = profiles.findIndex(p => p.id === updated.id);
      if (existingIdx >= 0) {
        profiles[existingIdx] = updated;
      } else {
        profiles.push(updated);
      }
      localStorage.setItem(STORAGE_KEYS.USER_PROFILES, JSON.stringify(profiles));

      return updated;
    } catch (e) {
      console.warn('Error saving user account', e);
      return account;
    }
  }

  static updateUserProfile(account: UserAccount): {
    savedAccount: UserAccount;
    profiles: UserAccount[];
    isActiveProfile: boolean;
  } {
    try {
      this.ensureLegacyProgressMigrated();
      const profiles = this.getUserProfiles();
      const activeAccount = this.getUserAccount();
      const isActiveProfile = account.id === activeAccount.id;

      const updated: UserAccount = {
        ...account,
        lastLoginAt: isActiveProfile ? new Date().toISOString() : account.lastLoginAt,
      };

      const existingIdx = profiles.findIndex(p => p.id === updated.id);
      if (existingIdx >= 0) {
        profiles[existingIdx] = updated;
      } else {
        profiles.push(updated);
      }
      localStorage.setItem(STORAGE_KEYS.USER_PROFILES, JSON.stringify(profiles));

      if (isActiveProfile) {
        localStorage.setItem(STORAGE_KEYS.USER_ACCOUNT, JSON.stringify(updated));
      }

      return {
        savedAccount: updated,
        profiles,
        isActiveProfile,
      };
    } catch (e) {
      console.warn('Error updating user profile', e);
      return {
        savedAccount: account,
        profiles: this.getUserProfiles(),
        isActiveProfile: false,
      };
    }
  }

  static getUserProfiles(): UserAccount[] {
    let data: string | null = null;
    try {
      data = localStorage.getItem(STORAGE_KEYS.USER_PROFILES);
    } catch {
      const current = this.getUserAccount();
      return [current];
    }
    if (data) {
      const parsed = parseStoredJson<unknown>(data, STORAGE_KEYS.USER_PROFILES);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed as UserAccount[];
      }
    }
    const current = this.getUserAccount();
    return [current];
  }

  static switchUserProfile(profileId: string): UserAccount {
    this.ensureLegacyProgressMigrated();
    const profiles = this.getUserProfiles();
    const target = profiles.find(p => p.id === profileId);
    if (target) {
      localStorage.setItem(STORAGE_KEYS.USER_ACCOUNT, JSON.stringify(target));
      return target;
    }
    return this.getUserAccount();
  }

  static clearProfileProgress(profileId: string): void {
    try {
      const simpleKeys = [
        STORAGE_KEYS.ANSWERS,
        STORAGE_KEYS.SRS,
        STORAGE_KEYS.BOOKMARKS,
        STORAGE_KEYS.SIMULADOS,
        STORAGE_KEYS.STATS,
        STORAGE_KEYS.STRIKES,
        STORAGE_KEYS.UNANSWERED_TIMES,
      ];
      const answersKey = `${STORAGE_KEYS.ANSWERS}_${profileId}`;
      const simuladosKey = `${STORAGE_KEYS.SIMULADOS}_${profileId}`;
      this.answersCacheByKey.delete(answersKey);
      this.answersHydratedKeys.delete(answersKey);
      this.simuladosCacheByKey.delete(simuladosKey);
      this.simuladosHydratedKeys.delete(simuladosKey);
      void deleteHeavyKv(answersKey);
      void deleteHeavyKv(simuladosKey);

      for (const baseKey of simpleKeys) {
        localStorage.removeItem(`${baseKey}_${profileId}`);
      }
      localStorage.removeItem(`silenon_loading_tips_stock_v1_${profileId}`);
      localStorage.removeItem(`silenon_loading_tips_meta_v1_${profileId}`);
      localStorage.removeItem(`silenon_google_nudge_milestone_v1_${profileId}`);
      localStorage.removeItem(`memoriz_strive_suggestions_v1_${profileId}`);
      localStorage.removeItem(`memoriz_ai_last_diagnosis_v1_${profileId}`);
      localStorage.removeItem(`memoriz_global_chat_history_v1_${profileId}`);
      void deleteHeavyKv(`memoriz_global_chat_history_v1_${profileId}`);

      const lastQuestionPrefix = `${STORAGE_KEYS.LAST_QUESTION}_${profileId}_`;
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith(lastQuestionPrefix)) {
          keysToRemove.push(key);
        }
      }
      for (const key of keysToRemove) {
        localStorage.removeItem(key);
      }
    } catch (e) {
      console.warn('Error clearing profile progress', e);
    }
  }

  static deleteUserProfile(profileId: string): UserAccount[] {
    let profiles = this.getUserProfiles();
    if (profiles.length <= 1) return profiles; // cannot delete sole profile

    profiles = profiles.filter(p => p.id !== profileId);
    localStorage.setItem(STORAGE_KEYS.USER_PROFILES, JSON.stringify(profiles));

    // Remove isolated progress keys for the deleted profile
    this.clearProfileProgress(profileId);

    // If active profile was deleted, switch to the first remaining
    const current = this.getUserAccount();
    if (current.id === profileId) {
      this.switchUserProfile(profiles[0].id);
    }
    return profiles;
  }

  static getLastQuestionIndex(databaseId: string = 'all'): number {
    try {
      const raw = localStorage.getItem(this.getLastQuestionKey(databaseId));
      const idx = raw !== null ? Number(raw) : 0;
      return !isNaN(idx) && idx >= 0 ? idx : 0;
    } catch {
      return 0;
    }
  }

  static saveLastQuestionIndex(databaseId: string = 'all', index: number): void {
    try {
      localStorage.setItem(this.getLastQuestionKey(databaseId), String(index));
    } catch (e) {
      console.warn('Erro ao salvar índice da questão', e);
    }
  }

  static getUnansweredTimes(): Record<number, number> {
    const key = this.getProfileProgressKey(STORAGE_KEYS.UNANSWERED_TIMES);
    let data: string | null = null;
    try {
      data = localStorage.getItem(key);
    } catch {
      return {};
    }
    if (!data) return {};
    const parsed = parseStoredJson<Record<number, number>>(data, key);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  }

  static saveUnansweredTime(questionId: number, seconds: number): void {
    try {
      const times = this.getUnansweredTimes();
      times[questionId] = seconds;
      localStorage.setItem(this.getProfileProgressKey(STORAGE_KEYS.UNANSWERED_TIMES), JSON.stringify(times));
    } catch (e) {
      console.warn('Erro ao salvar tempo da questão', e);
    }
  }

  static clearUnansweredTime(questionId: number): void {
    try {
      const times = this.getUnansweredTimes();
      if (times[questionId] !== undefined) {
        delete times[questionId];
        localStorage.setItem(this.getProfileProgressKey(STORAGE_KEYS.UNANSWERED_TIMES), JSON.stringify(times));
      }
    } catch (e) {
      console.warn('Erro ao limpar tempo da questão', e);
    }
  }
}
