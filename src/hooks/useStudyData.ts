import { useState, useMemo, useCallback, useEffect } from 'react';
import { 
  Question, 
  QuestionDatabase,
  StudyMode,
  FilterState, 
  ForeignLanguageOption,
  SRSItem, 
  SRSRating, 
  UserAnswerRecord, 
  UserBookmark, 
  SimuladoResult, 
  UserStatistics 
} from '../types/question';
import {
  initialQuestionBank,
  findMatchingDefaultDatabase,
  getMissingDefaultZipBanks,
  getOutdatedDefaultZipBanks,
  isDefaultBankPresent,
  loadDefaultZipQuestionBanks,
} from '../data/question_bank';
import { LocalStorageManager, defaultStatistics } from '../lib/storage';
import { FastSearchEngine } from '../lib/searchEngine';
import { calculateNextSRS, isItemDueForReview } from '../lib/srsEngine';
import {
  buildTwinMap,
  getQuestionContentHash,
  getLegacyQuestionContentHash,
  countUniqueQuestions,
} from '../lib/duplicateEngine';
import { resolveQuestionLanguageOption } from '../lib/questionLanguage';
import { deleteDatabaseMedia } from '../lib/mediaBlobStorage';
import { hydrateQuestionThreads } from '../lib/questionChatStorage';
import { acquireMediaUrl, clearDatabaseWindowCache, getCachedMediaUrlSync } from '../lib/mediaWindowCache';
import { preloadAndAnalyzeImage } from '../components/SmartQuestionImage';
import { detectMediaRenderKind, preloadSvgMarkup } from '../components/QuestionMediaRenderer';

interface UseStudyDataOptions {
  currentMode: StudyMode;
  selectedLanguageOption?: ForeignLanguageOption;
}

export function useStudyData({
  currentMode,
  selectedLanguageOption = 'Inglês',
}: UseStudyDataOptions) {
  // 1. Core Data State
  const [databases, setDatabases] = useState<QuestionDatabase[]>(() => {
    return LocalStorageManager.getDatabases(initialQuestionBank.question_bank);
  });
  const [isLoadingDefaultBanks, setIsLoadingDefaultBanks] = useState<boolean>(
    () => databases.length === 0
  );
  const [defaultBanksError, setDefaultBanksError] = useState<string | null>(null);

  const allRawQuestions = useMemo(() => {
    return LocalStorageManager.getAllQuestions(databases);
  }, [databases]);

  const [answers, setAnswers] = useState<Record<number, UserAnswerRecord[]>>(() => LocalStorageManager.getAnswers());
  const [srsItems, setSRSItems] = useState<Record<number, SRSItem>>(() => LocalStorageManager.getSRSItems());
  const [bookmarks, setBookmarks] = useState<Record<number, UserBookmark>>(() => LocalStorageManager.getBookmarks());
  const [strikes, setStrikes] = useState<Record<number, string[]>>(() => LocalStorageManager.getOptionStrikes());
  const [rawStats, setRawStats] = useState<UserStatistics>(() => LocalStorageManager.getStatistics());
  const [unansweredTimes, setUnansweredTimes] = useState<Record<number, number>>(() => {
    return LocalStorageManager.getUnansweredTimes();
  });

  // 2. Filters State
  const [filters, setFilters] = useState<FilterState>(() => {
    const savedDbId = LocalStorageManager.getActiveDatabaseId();
    const isValidSaved =
      savedDbId === 'all' || databases.some((db) => db.id === savedDbId);
    const initialDbId = isValidSaved ? savedDbId : 'all';
    return {
      database_id: initialDbId,
      subject: 'all',
      exam_board: 'all',
      year: 'all',
      topic: 'all',
      status: 'all',
      searchQuery: '',
    };
  });

  const [currentIndex, setCurrentIndex] = useState<number>(() => {
    return LocalStorageManager.getLastQuestionIndex(filters.database_id);
  });

  useEffect(() => {
    if (databases.length > 0) {
      LocalStorageManager.saveActiveDatabaseId(filters.database_id);
    }
  }, [filters.database_id, databases.length]);

  const bootstrapDefaultBanks = useCallback(async () => {
    const [hydratedDatabases, hydratedHistory] = await Promise.all([
      LocalStorageManager.hydrateDatabasesFromIndexedDB(false, initialQuestionBank.question_bank),
      LocalStorageManager.hydrateStudyHistoryFromIndexedDB(),
    ]);
    void hydrateQuestionThreads();
    setAnswers(hydratedHistory.answers);

    const existing = hydratedDatabases.length > 0
      ? hydratedDatabases
      : LocalStorageManager.getDatabases(initialQuestionBank.question_bank);
    const missingSpecs = getMissingDefaultZipBanks(existing);
    const outdatedSpecs = getOutdatedDefaultZipBanks(existing);

    if (existing.length > 0 && missingSpecs.length === 0 && outdatedSpecs.length === 0) {
      setDatabases(existing);
      const savedDbId = LocalStorageManager.getActiveDatabaseId();
      if (savedDbId !== 'all' && existing.some((db) => db.id === savedDbId)) {
        setFilters((prev) =>
          prev.database_id === savedDbId ? prev : { ...prev, database_id: savedDbId }
        );
        setCurrentIndex(LocalStorageManager.getLastQuestionIndex(savedDbId));
      }
      setIsLoadingDefaultBanks(false);
      setDefaultBanksError(null);
      return;
    }

    const isFreshInstall = existing.length === 0;
    if (isFreshInstall) {
      setIsLoadingDefaultBanks(true);
    }
    setDefaultBanksError(null);

    try {
      const specsToLoad = isFreshInstall ? undefined : [...missingSpecs, ...outdatedSpecs];
      const importedBanks = await loadDefaultZipQuestionBanks(specsToLoad);

      // Re-read current databases after async work to stay idempotent and preserve user data
      const currentSaved = LocalStorageManager.getDatabases(initialQuestionBank.question_bank);
      let nextDatabases: QuestionDatabase[] = [...currentSaved];
      let initialActiveDatabaseId: string | 'all' = 'all';
      let didMutateExisting = false;

      for (const bank of importedBanks) {
        const specStub = {
          url: '',
          filename: bank.filename,
          isInitialActive: bank.isInitialActive,
        };
        const existingMatchedDb = findMatchingDefaultDatabase(nextDatabases, specStub);

        if (existingMatchedDb) {
          const importedByRef = new Map<string, Question>();
          for (const iq of bank.questions) {
            const refKey = String(iq.metadata?.reference_code || iq.sequence_id || '').trim();
            if (refKey) importedByRef.set(refKey, iq);
          }

          nextDatabases = nextDatabases.map((db) => {
            if (db.id !== existingMatchedDb.id) return db;
            didMutateExisting = true;
            return {
              ...db,
              questions: db.questions.map((eq, idx) => {
                const refKey = String(eq.metadata?.reference_code || '').trim();
                const freshQ = (refKey && importedByRef.get(refKey)) || bank.questions[idx];
                if (!freshQ) return eq;
                return {
                  ...eq,
                  resolution: {
                    ...eq.resolution,
                    cot_reasoning: freshQ.resolution?.cot_reasoning || eq.resolution.cot_reasoning,
                    pedagogical_explanation:
                      freshQ.resolution?.pedagogical_explanation || eq.resolution.pedagogical_explanation,
                  },
                  options: (eq.options || []).map((opt) => {
                    const freshOpt = (freshQ.options || []).find(
                      (fo) => String(fo.letter || '').toUpperCase() === String(opt.letter || '').toUpperCase()
                    );
                    return freshOpt?.why_wrong_or_right
                      ? { ...opt, why_wrong_or_right: freshOpt.why_wrong_or_right }
                      : opt;
                  }),
                };
              }),
            };
          });
          continue;
        }

        if (isDefaultBankPresent(nextDatabases, specStub)) continue;

        const { updatedDatabases, newDatabaseId } = LocalStorageManager.addDatabase(
          {
            name: bank.name,
            filename: bank.filename,
            databaseId: bank.databaseId,
            questions: bank.questions,
            isDefault: true,
          },
          nextDatabases
        );
        nextDatabases = updatedDatabases;
        if (isFreshInstall && bank.isInitialActive) {
          initialActiveDatabaseId = newDatabaseId;
        }
      }

      if (didMutateExisting) {
        LocalStorageManager.saveDatabases(nextDatabases);
      }

      if (isFreshInstall) {
        if (initialActiveDatabaseId === 'all' && nextDatabases.length > 0) {
          initialActiveDatabaseId = nextDatabases[nextDatabases.length - 1].id;
        }
        LocalStorageManager.saveActiveDatabaseId(initialActiveDatabaseId);
        setFilters((prev) => ({ ...prev, database_id: initialActiveDatabaseId }));
        setCurrentIndex(LocalStorageManager.getLastQuestionIndex(initialActiveDatabaseId));
      }

      setDatabases(nextDatabases);
    } catch (err) {
      if (isFreshInstall) {
        const message =
          err instanceof Error
            ? err.message
            : 'Não foi possível carregar os bancos de questões iniciais.';
        setDefaultBanksError(message);
      } else {
        console.warn('[useStudyData] Falha silenciosa ao sincronizar bancos padrão ausentes:', err);
      }
    } finally {
      setIsLoadingDefaultBanks(false);
    }
  }, []);

  useEffect(() => {
    void bootstrapDefaultBanks();
  }, [bootstrapDefaultBanks]);

  // Atualiza automaticamente o estado em memória quando uma resolução/Destrinchando for gerada e salva em segundo plano
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleResolutionUpdated = () => {
      setDatabases(LocalStorageManager.getDatabases(initialQuestionBank.question_bank));
    };
    window.addEventListener('silenon:question-resolution-updated', handleResolutionUpdated);
    return () => {
      window.removeEventListener('silenon:question-resolution-updated', handleResolutionUpdated);
    };
  }, []);

  // Foreign language detection & filtering (single source of truth before building FastSearchEngine)
  const bilingualDatabaseIds = useMemo(() => {
    const ids = new Set<string>();
    for (const db of databases) {
      let hasIngles = false;
      let hasEspanhol = false;
      for (const q of db.questions) {
        const lang = resolveQuestionLanguageOption(
          q,
          q.metadata?.subject,
          q.metadata?.reference_code
        );
        if (lang === 'Inglês') hasIngles = true;
        else if (lang === 'Espanhol') hasEspanhol = true;
        if (hasIngles && hasEspanhol) {
          ids.add(db.id);
          break;
        }
      }
    }
    return ids;
  }, [databases]);

  const rawActivePoolQuestions = useMemo(() => {
    if (filters.database_id === 'all') return allRawQuestions;
    return allRawQuestions.filter(
      (q) => (q.database_id || 'default_main') === filters.database_id
    );
  }, [allRawQuestions, filters.database_id]);

  const hasForeignLanguageOption = useMemo(() => {
    let hasIngles = false;
    let hasEspanhol = false;
    for (const q of rawActivePoolQuestions) {
      const lang = resolveQuestionLanguageOption(
        q,
        q.metadata?.subject,
        q.metadata?.reference_code
      );
      if (lang === 'Inglês') hasIngles = true;
      else if (lang === 'Espanhol') hasEspanhol = true;
      if (hasIngles && hasEspanhol) return true;
    }
    return false;
  }, [rawActivePoolQuestions]);

  const hasAnyBilingualBank = hasForeignLanguageOption || bilingualDatabaseIds.size > 0;

  const isQuestionAllowedByLanguageOption = useCallback(
    (q: Question): boolean => {
      const dbId = q.database_id || 'default_main';
      if (!hasForeignLanguageOption && !bilingualDatabaseIds.has(dbId)) {
        return true;
      }
      const qLang = resolveQuestionLanguageOption(
        q,
        q.metadata?.subject,
        q.metadata?.reference_code
      );
      if (!qLang) return true; // Common questions (06 to 90)
      return qLang === selectedLanguageOption;
    },
    [hasForeignLanguageOption, bilingualDatabaseIds, selectedLanguageOption]
  );

  const questions = useMemo(
    () =>
      hasAnyBilingualBank
        ? allRawQuestions.filter(isQuestionAllowedByLanguageOption)
        : allRawQuestions,
    [hasAnyBilingualBank, allRawQuestions, isQuestionAllowedByLanguageOption]
  );

  const stats = useMemo<UserStatistics>(() => {
    if (!hasAnyBilingualBank) return rawStats;
    const excludedLang: ForeignLanguageOption =
      selectedLanguageOption === 'Inglês' ? 'Espanhol' : 'Inglês';
    let excludedAnswered = 0;
    let excludedCorrect = 0;
    let excludedWrong = 0;

    for (const q of allRawQuestions) {
      if (isQuestionAllowedByLanguageOption(q)) continue;
      const hist = answers[q.sequence_id];
      if (hist && hist.length > 0) {
        for (const rec of hist) {
          excludedAnswered++;
          if (rec.is_correct) excludedCorrect++;
          else excludedWrong++;
        }
      }
    }

    const nextSubjectStats = { ...(rawStats.subject_stats || {}) };
    delete nextSubjectStats[excludedLang];

    return {
      ...rawStats,
      total_answered: Math.max(0, (rawStats.total_answered || 0) - excludedAnswered),
      total_correct: Math.max(0, (rawStats.total_correct || 0) - excludedCorrect),
      total_wrong: Math.max(0, (rawStats.total_wrong || 0) - excludedWrong),
      subject_stats: nextSubjectStats,
    };
  }, [
    hasAnyBilingualBank,
    rawStats,
    selectedLanguageOption,
    allRawQuestions,
    isQuestionAllowedByLanguageOption,
    answers,
  ]);

  // 3. Single High-performance Search Engine Instance (already language-filtered)
  const searchEngine = useMemo(() => {
    return new FastSearchEngine(questions);
  }, [questions]);

  // 4. Derived Twin Map for duplicate questions
  const twinMap = useMemo(() => {
    return buildTwinMap(questions);
  }, [questions]);

  // 5. Derived Map of latest answers per question
  const lastAnswerMap = useMemo(() => {
    const rawMap: Record<number, UserAnswerRecord> = {};
    const hashToAnswerMap = new Map<string, UserAnswerRecord>();

    for (const [qidStr, recordList] of Object.entries(answers) as [string, UserAnswerRecord[]][]) {
      const qid = Number(qidStr);
      if (recordList && recordList.length > 0) {
        const latest = recordList[recordList.length - 1];
        if (latest.content_hash) {
          hashToAnswerMap.set(latest.content_hash, latest);
        }
        rawMap[qid] = latest;
      }
    }

    const verifiedMap: Record<number, UserAnswerRecord> = {};
    for (const q of questions) {
      const qHash = getQuestionContentHash(q);
      const legacyHash = getLegacyQuestionContentHash(q);
      const answerByHash = hashToAnswerMap.get(qHash) || hashToAnswerMap.get(legacyHash);
      if (answerByHash) {
        verifiedMap[q.sequence_id] = { ...answerByHash, question_id: q.sequence_id };
      } else if (rawMap[q.sequence_id]) {
        const directAns = rawMap[q.sequence_id];
        if (directAns.content_hash) {
          if (directAns.content_hash === qHash || directAns.content_hash === legacyHash) {
            verifiedMap[q.sequence_id] = directAns;
          }
        } else {
          const qDb = q.database_id || 'default_main';
          const ansDb = directAns.database_id || 'default_main';
          if (qDb === ansDb) {
            verifiedMap[q.sequence_id] = directAns;
          }
        }
      }
    }

    return verifiedMap;
  }, [answers, questions]);

  // 6. Compute Filtered Question Indices via Inverted Index
  const matchedIndices = useMemo(() => {
    return searchEngine.filter(filters, srsItems, bookmarks, lastAnswerMap);
  }, [searchEngine, filters, srsItems, bookmarks, lastAnswerMap]);

  // 7. Filtered Questions Array
  const filteredQuestions = useMemo(() => {
    return matchedIndices
      .map(idx => questions[idx])
      .filter((q): q is Question => Boolean(q));
  }, [matchedIndices, questions]);

  // 8. Compute Facet Counts for Filter Sidebar
  const { subjectCounts, statusCounts } = useMemo(() => {
    return searchEngine.getFacetCounts(filters, srsItems, bookmarks, lastAnswerMap);
  }, [searchEngine, filters, lastAnswerMap, bookmarks, srsItems]);

  // 9. Clamp Current Index safely
  useEffect(() => {
    if (currentIndex >= filteredQuestions.length && filteredQuestions.length > 0) {
      setCurrentIndex(filteredQuestions.length - 1);
    }
  }, [filteredQuestions.length, currentIndex]);

  // Gravação automática da última questão acessada por banco
  useEffect(() => {
    if (filteredQuestions.length > 0 && currentIndex >= 0) {
      LocalStorageManager.saveLastQuestionIndex(filters.database_id, currentIndex);
    }
  }, [currentIndex, filters.database_id, filteredQuestions.length]);

  const currentQuestion: Question | undefined = filteredQuestions[currentIndex];

  // Silent RAM preload (Image decode + monochrome canvas inspection + SVG cache) for adjacent questions
  useEffect(() => {
    if (currentMode !== 'practice' || filteredQuestions.length === 0) return;

    const adjacentQuestions: Question[] = [];
    const nextQ =
      currentIndex + 1 >= 0 && currentIndex + 1 < filteredQuestions.length
        ? filteredQuestions[currentIndex + 1]
        : undefined;
    const prevQ =
      currentIndex - 1 >= 0 && currentIndex - 1 < filteredQuestions.length
        ? filteredQuestions[currentIndex - 1]
        : undefined;
    if (nextQ) adjacentQuestions.push(nextQ);
    if (prevQ) adjacentQuestions.push(prevQ);
    if (adjacentQuestions.length === 0) return;

    let cancelled = false;
    const mediaItems: Array<{ url: string; type?: string }> = [];
    const seenUrls = new Set<string>();

    const pushMedia = (url?: string | null, type?: string) => {
      const trimmed = url?.trim();
      if (!trimmed || seenUrls.has(trimmed)) return;
      seenUrls.add(trimmed);
      mediaItems.push({ url: trimmed, type });
    };

    for (const q of adjacentQuestions) {
      if (!q) continue;
      if (Array.isArray(q?.media)) {
        for (const m of q.media) pushMedia(m?.url, m?.type);
      }
      if (Array.isArray(q?.options)) {
        for (const opt of q.options) {
          pushMedia(opt?.media_url);
          if (Array.isArray(opt?.media)) {
            for (const m of opt.media) pushMedia(m?.url, m?.type);
          }
        }
      }
      if (Array.isArray(q?.resolution?.media)) {
        for (const m of q.resolution.media) pushMedia(m?.url, m?.type);
      }
    }

    if (mediaItems.length === 0) return;

    const runPreload = () => {
      if (cancelled) return;
      for (const item of mediaItems) {
        const kind = detectMediaRenderKind(item.url, item.type);
        if (kind === 'audio' || kind === 'video') continue;

        const syncResolved = getCachedMediaUrlSync(item.url);
        const resolvePromise = syncResolved
          ? Promise.resolve(syncResolved)
          : acquireMediaUrl(item.url);

        void resolvePromise.then((resolved) => {
          if (cancelled || !resolved) return;
          if (kind === 'svg') {
            void preloadSvgMarkup(resolved, item.url);
          } else {
            void preloadAndAnalyzeImage(resolved);
          }
        });
      }
    };

    const timerId = window.setTimeout(runPreload, 60);
    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
    };
  }, [currentMode, filteredQuestions, currentIndex]);

  // 10. Handler: Answer Submission
  const handleAnswer = useCallback((
    letter: string, 
    timeSpentSeconds: number, 
    answeredStrikes?: string[], 
    targetQuestionOverride?: Question,
    eliminatedOptionsTimestamp?: number
  ) => {
    const q = targetQuestionOverride || currentQuestion;
    if (!q) return;

    const isCorrect = letter === q.resolution.deduced_answer;
    const earnedXP = isCorrect ? 15 : 5;
    const twinIds = twinMap.get(q.sequence_id) || [q.sequence_id];
    const strikesToSave = answeredStrikes !== undefined ? answeredStrikes : (strikes[q.sequence_id] || []);
    const now = Date.now();
    const strikeMoment = eliminatedOptionsTimestamp ?? now;

    const record: UserAnswerRecord = {
      question_id: q.sequence_id,
      content_hash: getQuestionContentHash(q),
      database_id: q.database_id || 'default_main',
      selected_letter: letter,
      is_correct: isCorrect,
      timestamp: now,
      time_spent_seconds: timeSpentSeconds,
      mode: currentMode === 'practice' ? 'practice' : 'error_notebook',
      eliminated_options: strikesToSave,
      eliminated_options_timestamp: strikeMoment,
    };

    const updatedAnswers = LocalStorageManager.saveAnswer(record, twinIds);
    setAnswers(updatedAnswers);

    const updatedStats = LocalStorageManager.addXP(earnedXP, isCorrect, q.metadata.subject);
    setRawStats(updatedStats);

    const existingSRS = srsItems[q.sequence_id];
    const defaultRating: SRSRating = isCorrect ? 2 : 1;
    const updatedSRS = calculateNextSRS(existingSRS, defaultRating, q.sequence_id);
    const newSRSItems = LocalStorageManager.saveSRSItem(updatedSRS, twinIds);
    setSRSItems(newSRSItems);

    LocalStorageManager.clearUnansweredTime(q.sequence_id);
    setUnansweredTimes(prev => {
      const next = { ...prev };
      delete next[q.sequence_id];
      return next;
    });
  }, [currentQuestion, currentMode, srsItems, twinMap, strikes]);

  // 11. Handler: Rate SRS manually
  const handleRateSRS = useCallback((rating: SRSRating, targetQuestionOverride?: Question) => {
    const q = targetQuestionOverride || currentQuestion;
    if (!q) return;
    const twinIds = twinMap.get(q.sequence_id) || [q.sequence_id];
    const existingSRS = srsItems[q.sequence_id];
    const updated = calculateNextSRS(existingSRS, rating, q.sequence_id);
    const newSRSItems = LocalStorageManager.saveSRSItem(updated, twinIds);
    setSRSItems(newSRSItems);
  }, [currentQuestion, srsItems, twinMap]);

  // 12. Handler: Toggle Bookmark
  const handleToggleBookmark = useCallback((targetQuestionOverride?: Question) => {
    const isValidQuestion = Boolean(
      targetQuestionOverride && 
      typeof (targetQuestionOverride as any).sequence_id === 'number'
    );
    const q = isValidQuestion ? targetQuestionOverride : currentQuestion;
    if (!q || typeof q.sequence_id !== 'number') return;

    const twinIds = twinMap.get(q.sequence_id) || [q.sequence_id];
    const newBookmarks = LocalStorageManager.toggleBookmark(q.sequence_id, '', [], twinIds);
    setBookmarks(newBookmarks);
  }, [currentQuestion, twinMap]);

  // 13. Handler: Save Personal Note
  const handleSaveNote = useCallback((note: string, targetQuestionId?: number) => {
    const qid = targetQuestionId ?? currentQuestion?.sequence_id;
    if (!qid) return;
    const twinIds = twinMap.get(qid) || [qid];
    const newBookmarks = LocalStorageManager.updateBookmarkNote(qid, note, twinIds);
    setBookmarks(newBookmarks);
  }, [currentQuestion, twinMap]);

  // 14. Handler: Option Strike
  const handleToggleStrike = useCallback((letter: string, targetQuestionId?: number) => {
    const qid = targetQuestionId ?? currentQuestion?.sequence_id;
    if (!qid) return;
    const twinIds = twinMap.get(qid) || [qid];
    const newStrikes = LocalStorageManager.toggleOptionStrike(qid, letter, twinIds);
    setStrikes(newStrikes);
  }, [currentQuestion, twinMap]);

  // 15. Handler: Set All Strikes for question
  const handleSetStrikes = useCallback((letters: string[]) => {
    if (!currentQuestion) return;
    const twinIds = twinMap.get(currentQuestion.sequence_id) || [currentQuestion.sequence_id];
    const newStrikes = LocalStorageManager.setOptionStrikes(currentQuestion.sequence_id, letters, twinIds);
    setStrikes(newStrikes);
  }, [currentQuestion, twinMap]);

  // 16. Error count & SRS due count for badges
  const errorCount = useMemo(() => {
    const wrongHashes = new Set<string>();
    for (const q of questions) {
      const last = lastAnswerMap[q.sequence_id];
      if (last && !last.is_correct) {
        wrongHashes.add(getQuestionContentHash(q));
      }
    }
    return wrongHashes.size;
  }, [questions, lastAnswerMap]);

  const srsDueCount = useMemo(() => {
    const dueHashes = new Set<string>();
    for (const q of questions) {
      if (isItemDueForReview(srsItems[q.sequence_id])) {
        dueHashes.add(getQuestionContentHash(q));
      }
    }
    return dueHashes.size;
  }, [questions, srsItems]);

  const activePoolQuestions = useMemo(() => {
    if (filters.database_id === 'all') return questions;
    return questions.filter(q => (q.database_id || 'default_main') === filters.database_id);
  }, [questions, filters.database_id]);

  const totalPoolUniqueQuestions = useMemo(() => {
    return countUniqueQuestions(activePoolQuestions);
  }, [activePoolQuestions]);

  const hasActiveFilters = 
    filters.database_id !== 'all' ||
    filters.subject !== 'all' || 
    filters.exam_board !== 'all' || 
    filters.year !== 'all' || 
    filters.topic !== 'all' || 
    filters.status !== 'all' || 
    filters.searchQuery.trim() !== '';

  // 17. Database actions
  const handleSelectDatabase = useCallback((dbId: string | 'all') => {
    LocalStorageManager.saveActiveDatabaseId(dbId);
    setFilters(prev => ({ ...prev, database_id: dbId }));
    const savedIndex = LocalStorageManager.getLastQuestionIndex(dbId);
    setCurrentIndex(savedIndex);
  }, []);

  const handleAddDatabase = useCallback((
    newDb: {
      name: string;
      filename?: string;
      databaseId?: string;
      catalog_version?: string;
      questions: Question[];
    }, 
    activateImmediately: boolean
  ) => {
    const resolvedDatabaseId =
      newDb.databaseId || `db_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setDatabases((prevDatabases) => {
      const { updatedDatabases } = LocalStorageManager.addDatabase(
        { ...newDb, databaseId: resolvedDatabaseId },
        prevDatabases
      );
      return updatedDatabases;
    });
    if (activateImmediately) {
      LocalStorageManager.saveActiveDatabaseId(resolvedDatabaseId);
      setFilters(prev => ({ ...prev, database_id: resolvedDatabaseId }));
    }
    setCurrentIndex(0);
  }, []);

  const handleUpdateDatabaseFromCatalog = useCallback((
    dbId: string,
    payload: {
      questions: Question[];
      catalog_version?: string;
      name?: string;
      filename?: string;
    }
  ) => {
    setDatabases((prevDatabases) =>
      LocalStorageManager.updateDatabaseFromCatalog(dbId, payload, prevDatabases)
    );
  }, []);

  const handleRenameDatabase = useCallback((id: string, newName: string) => {
    setDatabases((prevDatabases) =>
      LocalStorageManager.renameDatabase(id, newName, prevDatabases)
    );
  }, []);

  const handleDeleteDatabase = useCallback((id: string) => {
    clearDatabaseWindowCache(id);
    deleteDatabaseMedia(id).catch(() => {});
    setDatabases((prevDatabases) =>
      LocalStorageManager.deleteDatabase(id, prevDatabases)
    );
    if (filters.database_id === id) {
      LocalStorageManager.saveActiveDatabaseId('all');
      setFilters(prev => ({ ...prev, database_id: 'all' }));
    }
    setCurrentIndex(0);
  }, [filters.database_id]);

  const handleRestoreDefaultDatabases = useCallback(async () => {
    setIsLoadingDefaultBanks(true);
    setDefaultBanksError(null);
    try {
      const importedBanks = await loadDefaultZipQuestionBanks();

      await Promise.all(
        databases.map((db) => {
          clearDatabaseWindowCache(db.id);
          return deleteDatabaseMedia(db.id).catch(() => {});
        })
      );

      let nextDatabases: QuestionDatabase[] = [];
      let initialActiveDatabaseId: string | 'all' = 'all';

      for (const bank of importedBanks) {
        const { updatedDatabases, newDatabaseId } = LocalStorageManager.addDatabase(
          {
            name: bank.name,
            filename: bank.filename,
            databaseId: bank.databaseId,
            questions: bank.questions,
            isDefault: true,
          },
          nextDatabases
        );
        nextDatabases = updatedDatabases;
        if (bank.isInitialActive) {
          initialActiveDatabaseId = newDatabaseId;
        }
      }

      if (initialActiveDatabaseId === 'all' && nextDatabases.length > 0) {
        initialActiveDatabaseId = nextDatabases[nextDatabases.length - 1].id;
      }

      LocalStorageManager.saveActiveDatabaseId(initialActiveDatabaseId);
      setDatabases(nextDatabases);
      setFilters(prev => ({ ...prev, database_id: initialActiveDatabaseId }));
      setCurrentIndex(0);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Não foi possível restaurar os bancos padrão.';
      setDefaultBanksError(message);
      throw err;
    } finally {
      setIsLoadingDefaultBanks(false);
    }
  }, [databases]);

  // 18. Simulado and SRS view helpers
  const handleRecordSimuladoResult = useCallback((result: SimuladoResult) => {
    LocalStorageManager.saveSimulado(result);
    const now = Date.now();
    const avgTimeSpent = Math.round(result.time_spent_seconds / Math.max(1, result.total_questions));
    const answerEntries: Array<{ record: UserAnswerRecord; twinQuestionIds?: number[] }> = [];

    for (const [qidStr, ans] of Object.entries(result.answers) as [string, { selected: string; correct: string; is_correct: boolean }][]) {
      if (!ans.selected) continue;
      const qid = Number(qidStr);
      const twinIds = twinMap.get(qid) || [qid];
      const record: UserAnswerRecord = {
        question_id: qid,
        selected_letter: ans.selected,
        is_correct: ans.is_correct,
        timestamp: now,
        time_spent_seconds: avgTimeSpent,
        mode: 'simulado',
      };
      answerEntries.push({ record, twinQuestionIds: twinIds });
    }

    if (answerEntries.length > 0) {
      const updatedAnswers = LocalStorageManager.saveAnswersBatch(answerEntries);
      setAnswers(updatedAnswers);
    } else {
      setAnswers(LocalStorageManager.getAnswers());
    }

    const updatedStats = LocalStorageManager.addXP(
      result.correct_count * 20, 
      result.score_percentage >= 70, 
      'Simulados'
    );
    setRawStats(updatedStats);
  }, [twinMap]);

  const handleSaveSRSFromView = useCallback((item: SRSItem) => {
    const twinIds = twinMap.get(item.question_id) || [item.question_id];
    const updated = LocalStorageManager.saveSRSItem(item, twinIds);
    setSRSItems(updated);
  }, [twinMap]);

  const handleRecordSRSAnswer = useCallback((record: UserAnswerRecord) => {
    const twinIds = twinMap.get(record.question_id) || [record.question_id];
    const updated = LocalStorageManager.saveAnswer(record, twinIds);
    setAnswers(updated);
    const isCorrect = record.is_correct;
    const q = questions.find(item => item.sequence_id === record.question_id);
    if (q) {
      const updatedStats = LocalStorageManager.addXP(isCorrect ? 20 : 5, isCorrect, q.metadata.subject);
      setRawStats(updatedStats);
    }
  }, [twinMap, questions]);

  const reloadStudyProgress = useCallback(() => {
    setAnswers(LocalStorageManager.getAnswers());
    setSRSItems(LocalStorageManager.getSRSItems());
    setBookmarks(LocalStorageManager.getBookmarks());
    setStrikes(LocalStorageManager.getOptionStrikes());
    setRawStats(LocalStorageManager.getStatistics());
    setUnansweredTimes(LocalStorageManager.getUnansweredTimes());
    setCurrentIndex(LocalStorageManager.getLastQuestionIndex(filters.database_id));

    void LocalStorageManager.hydrateStudyHistoryFromIndexedDB(true).then((hydrated) => {
      setAnswers(hydrated.answers);
    });
  }, [filters.database_id]);

  // Multi-tab synchronization: react to external changes on Silenon keys in other open tabs
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleStorageSync = (event: StorageEvent) => {
      if (event.storageArea && event.storageArea !== window.localStorage) return;

      if (event.key === null || LocalStorageManager.isDatabasesSyncKey(event.key)) {
        void LocalStorageManager.hydrateDatabasesFromIndexedDB(true).then((freshDbs) => {
          setDatabases(freshDbs);
        });
      }

      if (event.key === null || LocalStorageManager.isSilenonProgressStorageKey(event.key)) {
        reloadStudyProgress();
      }
    };

    window.addEventListener('storage', handleStorageSync);
    return () => {
      window.removeEventListener('storage', handleStorageSync);
    };
  }, [reloadStudyProgress]);

  const handleResetAllProgress = useCallback(() => {
    LocalStorageManager.resetAllProgress();
    setAnswers({});
    setSRSItems({});
    setBookmarks({});
    setStrikes({});
    setRawStats({ ...defaultStatistics, subject_stats: {} });
    setUnansweredTimes({});
  }, []);

  const handleUpdateElapsedSeconds = useCallback((sequenceId: number, secs: number) => {
    setUnansweredTimes(prev => {
      if (prev[sequenceId] === secs) return prev;
      LocalStorageManager.saveUnansweredTime(sequenceId, secs);
      return { ...prev, [sequenceId]: secs };
    });
  }, []);

  const handleUpdateDailyGoalXP = useCallback((newGoal: number) => {
    const updated = LocalStorageManager.setDailyGoalXP(newGoal);
    setRawStats(updated);
  }, []);

  return {
    databases,
    setDatabases,
    isLoadingDefaultBanks,
    defaultBanksError,
    handleRetryDefaultBanks: bootstrapDefaultBanks,
    questions,
    answers,
    srsItems,
    bookmarks,
    strikes,
    stats,
    rawStats,
    unansweredTimes,
    filters,
    setFilters,
    currentIndex,
    setCurrentIndex,
    searchEngine,
    twinMap,
    lastAnswerMap,
    matchedIndices,
    filteredQuestions,
    currentQuestion,
    subjectCounts,
    statusCounts,
    errorCount,
    srsDueCount,
    activePoolQuestions,
    totalPoolUniqueQuestions,
    hasActiveFilters,
    hasForeignLanguageOption,
    hasAnyBilingualBank,
    handleAnswer,
    handleRateSRS,
    handleToggleBookmark,
    handleSaveNote,
    handleToggleStrike,
    handleSetStrikes,
    handleSelectDatabase,
    handleAddDatabase,
    handleUpdateDatabaseFromCatalog,
    handleRenameDatabase,
    handleDeleteDatabase,
    handleRestoreDefaultDatabases,
    handleRecordSimuladoResult,
    handleSaveSRSFromView,
    handleRecordSRSAnswer,
    handleResetAllProgress,
    reloadStudyProgress,
    handleUpdateElapsedSeconds,
    handleUpdateDailyGoalXP,
  };
}
