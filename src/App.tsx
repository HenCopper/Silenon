/**
 * Memoriz - High Performance Offline Learning & Question Bank Application
 * Minimalist AI Studio Interface with Collapsible Sidebar & Fast Inverted Index
 */

import React from 'react';
import { Loader2, Check, X, AlertCircle, SearchX } from 'lucide-react';
import { LocalStorageManager } from './lib/storage';
import { getQuestionContentHash } from './lib/duplicateEngine';
import { applyThemeToDOM } from './hooks/useTheme';
import {
  Question,
  StudyMode,
  ForeignLanguageOption,
  UserAccount,
  SimuladoResult,
} from './types/question';
import { isWelcomeOnboardingDone } from './components/WelcomeOnboardingModal';

// Custom Dedicated Hooks
import { useTheme } from './hooks/useTheme';
import { useStudyCarousel } from './hooks/useStudyCarousel';
import { useUserAccount } from './hooks/useUserAccount';
import { useStudyData } from './hooks/useStudyData';
import { useModals } from './hooks/useModals';
import { useGlobalShortcuts } from './hooks/useGlobalShortcuts';

// Core Eager UI Components (Practice Mode Shell)
import { Header } from './components/Header';
import { Sidebar } from './components/Sidebar';
import { QuestionCard } from './components/QuestionCard';
import { AssociatedContextPanel } from './components/AssociatedContextPanel';
import { DraggableModeSwitcher } from './components/DraggableModeSwitcher';
import { KeyboardFocusRing } from './components/KeyboardFocusRing';
import { shouldShowInAppBrowserGuard } from './components/InAppBrowserGuard';
import {
  AppModalsLayer,
  loadDatabaseManagerModal,
  loadGlobalAssistantPopover,
} from './components/AppModalsLayer';
import { hasAnyAIKey } from './lib/aiOrchestrator';
import { syncWindow } from './lib/mediaWindowCache';
import {
  syncLoadingTipSession,
  maybeReplenishLoadingTipsInBackground,
} from './lib/loadingTipsManager';
import { auth } from './lib/firebase';
import {
  isTelemetryAdminUser,
  startTelemetryLifecycle,
  trackTelemetryEvent,
} from './lib/telemetry';
import { resolveQuestionLanguageOption } from './lib/questionLanguage';
import { recordAppHealthIssue } from './lib/debugMonitor';

// Lazy-loaded Secondary Views (Code Splitting)
const loadMapPreviewView = () =>
  import('./components/MapPreviewView').then((m) => ({ default: m.MapPreviewView }));
const loadSimuladoView = () =>
  import('./components/SimuladoView').then((m) => ({ default: m.SimuladoView }));
const loadMistakeNotebookView = () =>
  import('./components/MistakeNotebookView').then((m) => ({ default: m.MistakeNotebookView }));
const loadMetricsDashboard = () =>
  import('./components/MetricsDashboard').then((m) => ({ default: m.MetricsDashboard }));
const loadThemeKitchenSink = () =>
  import('./components/ThemeKitchenSink').then((m) => ({ default: m.ThemeKitchenSink }));
const loadSupportPortalPage = () =>
  import('./components/SupportPortalPage').then((m) => ({ default: m.SupportPortalPage }));

const MapPreviewView = React.lazy(loadMapPreviewView);
const SimuladoView = React.lazy(loadSimuladoView);
const MistakeNotebookView = React.lazy(loadMistakeNotebookView);
const MetricsDashboard = React.lazy(loadMetricsDashboard);
const ThemeKitchenSink = React.lazy(loadThemeKitchenSink);
const SupportPortalPage = React.lazy(loadSupportPortalPage);

export default function App() {
  // Verificação de ambiente local de desenvolvimento (sem dados pessoais ou e-mails hardcoded)
  const isDevEnvironment = Boolean(
    import.meta.env.DEV ||
    (typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'))
  );
  const isDevUser = isDevEnvironment;

  // 1. Theme Management Hook
  const { theme, setTheme, handleToggleTheme } = useTheme();
  const [pendingStriveQuote, setPendingStriveQuote] = React.useState<{ text: string; timestamp: number } | null>(null);
  const [isSimuladoActive, setIsSimuladoActive] = React.useState<boolean>(false);
  const [isWelcomeOnboardingOpen, setIsWelcomeOnboardingOpen] = React.useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const p = window.location.pathname || '/';
    if (p === '/report' || p === '/report/') return false;
    const initialProfileId = LocalStorageManager.getUserAccount().id;
    return !isWelcomeOnboardingDone(initialProfileId);
  });
  const [isInAppGuardVisible, setIsInAppGuardVisible] = React.useState<boolean>(() =>
    shouldShowInAppBrowserGuard()
  );
  const [isDebugVoiceOnboardingOpen, setIsDebugVoiceOnboardingOpen] = React.useState<boolean>(false);
  const [forceGoogleNudgePreview, setForceGoogleNudgePreview] = React.useState<boolean>(false);
  interface BlindAnswerEntry {
    question: Question;
    letter: string;
    timeSpentSeconds: number;
    strikes: string[];
    strikeTimestamp: number;
  }

  const [isBlindMode, setIsBlindMode] = React.useState<boolean>(false);
  const [blindAnswers, setBlindAnswers] = React.useState<Record<number, BlindAnswerEntry>>({});
  const [blindSummaryBanner, setBlindSummaryBanner] = React.useState<{
    total: number;
    correct: number;
    earnedXP: number;
  } | null>(null);

  // SPA Route State (/ <-> /report without full page reload)
  const [currentPath, setCurrentPath] = React.useState<string>(() =>
    typeof window !== 'undefined' ? window.location.pathname || '/' : '/'
  );
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePopState = () => {
      setCurrentPath(window.location.pathname || '/');
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);
  const isReportRoute = currentPath === '/report' || currentPath === '/report/';

  // 2. Study Carousel & Modes Navigation Hook
  const {
    currentMode,
    handleSelectMode,
    modeDragChannel,
    handleModeDragProgress,
    isModeTransitioning,
    isDragging,
    carouselContainerRef,
    carouselTrackRef,
    slideRefs,
    isCarouselMode,
    pixelOffset,
    slideWidthStyle,
    trackWidthStyle,
  } = useStudyCarousel({
    isDevEnvironment,
  });

  // Foreign language option ('Inglês' | 'Espanhol') synced with active profile before indexing in useStudyData
  const FOREIGN_LANGUAGE_STORAGE_KEY = 'memoriz_foreign_language_option';
  const [selectedLanguageOption, setSelectedLanguageOption] = React.useState<ForeignLanguageOption>(() => {
    const initialAccount = LocalStorageManager.getUserAccount();
    if (
      initialAccount.foreign_language === 'Espanhol' ||
      initialAccount.foreign_language === 'Inglês'
    ) {
      return initialAccount.foreign_language;
    }
    try {
      const saved = localStorage.getItem(FOREIGN_LANGUAGE_STORAGE_KEY);
      if (saved === 'Espanhol' || saved === 'Inglês') {
        return saved;
      }
      localStorage.setItem(FOREIGN_LANGUAGE_STORAGE_KEY, 'Inglês');
    } catch {
      // ignore storage restrictions
    }
    return 'Inglês';
  });

  // 3. Question Bank, Filters, Search & Progress State Hook (single FastSearchEngine already filtered by language)
  const {
    databases,
    setDatabases,
    isLoadingDefaultBanks,
    defaultBanksError,
    handleRetryDefaultBanks,
    questions: validQuestions,
    answers,
    srsItems,
    bookmarks,
    strikes,
    stats: validStats,
    rawStats,
    unansweredTimes,
    filters,
    setFilters,
    currentIndex,
    setCurrentIndex,
    searchEngine: validSearchEngine,
    lastAnswerMap,
    filteredQuestions: validFilteredQuestions,
    currentQuestion: validCurrentQuestion,
    subjectCounts: validSubjectCounts,
    statusCounts: validStatusCounts,
    errorCount: validErrorCount,
    srsDueCount: validSrsDueCount,
    activePoolQuestions: validActivePoolQuestions,
    totalPoolUniqueQuestions: validTotalPoolUniqueQuestions,
    hasForeignLanguageOption,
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
    handleResetAllProgress,
    reloadStudyProgress,
    handleUpdateElapsedSeconds,
    handleUpdateDailyGoalXP,
  } = useStudyData({ currentMode, selectedLanguageOption });

  const openBYOKModalRef = React.useRef<() => void>(() => {});

  // User Account & Cloud Synchronization Hook (Progress, Databases & Encrypted Keys Vault)
  const { userAccount, setUserAccount, firebaseUserEmail } = useUserAccount({
    stats: rawStats,
    srsItems,
    answers,
    bookmarks,
    databases,
    onDatabasesRestored: (mergedDbs) => {
      setDatabases(mergedDbs);
    },
    onEncryptedVaultDetected: () => {
      openBYOKModalRef.current();
    },
  });

  React.useEffect(() => {
    const accountLang = userAccount?.foreign_language;
    if (accountLang === 'Espanhol' || accountLang === 'Inglês') {
      setSelectedLanguageOption((prev) => (prev === accountLang ? prev : accountLang));
    }
  }, [userAccount?.foreign_language, userAccount?.id]);

  const handleUpdateUserAccount = React.useCallback(
    (updatedAccount: UserAccount) => {
      const nextLang: ForeignLanguageOption =
        updatedAccount.foreign_language === 'Espanhol' ? 'Espanhol' : 'Inglês';
      const normalizedAccount: UserAccount = {
        ...updatedAccount,
        foreign_language: nextLang,
      };
      setUserAccount(normalizedAccount);
      setSelectedLanguageOption(nextLang);
      LocalStorageManager.saveUserAccount(normalizedAccount);
    },
    [setUserAccount]
  );

  React.useEffect(() => {
    try {
      localStorage.setItem(FOREIGN_LANGUAGE_STORAGE_KEY, selectedLanguageOption);
    } catch {
      // ignore storage restrictions
    }
    setFilters((prev) => {
      if (
        (prev.subject === 'Inglês' || prev.subject === 'Espanhol') &&
        prev.subject !== selectedLanguageOption
      ) {
        return { ...prev, subject: 'all' };
      }
      return prev;
    });
  }, [selectedLanguageOption, setFilters]);

  const validCurrentIndex =
    validFilteredQuestions.length > 0
      ? Math.min(currentIndex, validFilteredQuestions.length - 1)
      : 0;

  // Track the previously viewed question ID whenever validCurrentQuestion changes
  const prevViewedQuestionIdRef = React.useRef<number | null>(null);
  const [lastViewedQuestionId, setLastViewedQuestionId] = React.useState<number | null>(null);
  React.useEffect(() => {
    const currentId = validCurrentQuestion?.sequence_id ?? null;
    if (
      currentId !== null &&
      prevViewedQuestionIdRef.current !== null &&
      prevViewedQuestionIdRef.current !== currentId
    ) {
      setLastViewedQuestionId(prevViewedQuestionIdRef.current);
    }
    if (currentId !== null) {
      prevViewedQuestionIdRef.current = currentId;
    }
  }, [validCurrentQuestion?.sequence_id]);

  const prepareQuestionsWithLanguageOption = React.useCallback((incomingQuestions: Question[]) => {
    return incomingQuestions.map((q) => {
      const langOpt = resolveQuestionLanguageOption(
        q,
        q.metadata?.subject,
        q.metadata?.reference_code
      );
      if (!langOpt) return q;
      const rawRef = String(q.metadata?.reference_code || `Q-${q.sequence_id}`).trim();
      const suffix = langOpt === 'Inglês' ? 'ING' : 'ESP';
      const hasLangInRef = /(?:^|[-_])(ING|INGLES|EN|ESP|ESPANHOL|ES)(?:$|[-_])/i.test(rawRef);
      const safeRef = hasLangInRef ? rawRef : `${rawRef}-${suffix}`;
      return {
        ...q,
        metadata: {
          ...q.metadata,
          reference_code: safeRef,
          language_option: langOpt,
        },
      };
    });
  }, []);

  const handleAddDatabaseWithLanguageOption = React.useCallback(
    (
      newDb: {
        name: string;
        filename?: string;
        databaseId?: string;
        catalog_version?: string;
        questions: Question[];
      },
      activateImmediately: boolean
    ) => {
      const preparedQuestions = prepareQuestionsWithLanguageOption(newDb.questions);
      handleAddDatabase({ ...newDb, questions: preparedQuestions }, activateImmediately);
    },
    [handleAddDatabase, prepareQuestionsWithLanguageOption]
  );

  const handleUpdateDatabaseFromCatalogWithLanguageOption = React.useCallback(
    (
      databaseId: string,
      updated: {
        questions: Question[];
        catalog_version?: string;
        filename?: string;
        name?: string;
      }
    ) => {
      const preparedQuestions = prepareQuestionsWithLanguageOption(updated.questions);
      handleUpdateDatabaseFromCatalog(databaseId, {
        ...updated,
        questions: preparedQuestions,
      });
    },
    [handleUpdateDatabaseFromCatalog, prepareQuestionsWithLanguageOption]
  );

  const scrollPracticeSlideToTop = React.useCallback(() => {
    slideRefs.current[0]?.scrollTo({ top: 0, behavior: 'smooth' });
  }, [slideRefs]);

  const handlePrevQuestion = React.useCallback(() => {
    setCurrentIndex(i => Math.max(0, i - 1));
    scrollPracticeSlideToTop();
  }, [setCurrentIndex, scrollPracticeSlideToTop]);

  const handleNextQuestion = React.useCallback(() => {
    setCurrentIndex(i => Math.min(Math.max(0, validFilteredQuestions.length - 1), i + 1));
    scrollPracticeSlideToTop();
  }, [setCurrentIndex, validFilteredQuestions.length, scrollPracticeSlideToTop]);

  const attemptOpenAdminDebugRef = React.useRef<() => void>(() => {});

  const effectiveFirebaseEmail = firebaseUserEmail || auth.currentUser?.email || null;
  const isTelemetryAdmin = isTelemetryAdminUser(effectiveFirebaseEmail);
  const canOpenAdminDebug = isTelemetryAdmin || isDevEnvironment;

  // 4. Modal Windows & Pause State Hook
  const {
    isSidebarOpen,
    setIsSidebarOpen,
    isShortcutsOpen,
    setIsShortcutsOpen,
    isDatabaseManagerOpen,
    setIsDatabaseManagerOpen,
    isAppInfoOpen,
    setIsAppInfoOpen,
    isXPPerformanceOpen,
    setIsXPPerformanceOpen,
    isUserAccountModalOpen,
    setIsUserAccountModalOpen,
    isBYOKModalOpen,
    setIsBYOKModalOpen,
    isGlobalAssistantOpen,
    setIsGlobalAssistantOpen,
    isAdminDebugOpen,
    setIsAdminDebugOpen,
    isPaused,
    setIsPaused,
    isPracticeTimerPaused,
    isErrorTimerPaused,
    isSimuladoTimerPaused,
  } = useModals({
    currentMode,
    externalOverlaysOpen:
      isWelcomeOnboardingOpen || isInAppGuardVisible || isDebugVoiceOnboardingOpen,
  });

  const canPauseMode =
    currentMode === 'practice' ||
    currentMode === 'error_notebook' ||
    currentMode === 'simulado';

  React.useEffect(() => {
    if (!canPauseMode) {
      setIsPaused(false);
    }
  }, [canPauseMode, setIsPaused]);

  useGlobalShortcuts({
    currentMode,
    onSelectMode: handleSelectMode,
    filteredQuestionsLength: validFilteredQuestions.length,
    onNavigatePrevQuestion: handlePrevQuestion,
    onNavigateNextQuestion: handleNextQuestion,
    onToggleBookmark: () => handleToggleBookmark(validCurrentQuestion),
    onAttemptOpenAdminDebug: () => attemptOpenAdminDebugRef.current(),
    isAdminEligible: canOpenAdminDebug,
    isBYOKModalOpen,
    isShortcutsOpen,
    isDatabaseManagerOpen,
    isUserAccountModalOpen,
    setIsSidebarOpen,
    setIsShortcutsOpen,
    setIsDatabaseManagerOpen,
    setIsAppInfoOpen,
    setIsXPPerformanceOpen,
    setIsUserAccountModalOpen,
    setIsBYOKModalOpen,
    setIsGlobalAssistantOpen,
    setIsAdminDebugOpen,
    setIsPaused,
  });

  openBYOKModalRef.current = () => {
    setIsBYOKModalOpen(true);
  };

  const handleAttemptOpenAdminDebug = React.useCallback(() => {
    const emailNow = firebaseUserEmail || auth.currentUser?.email || null;
    if (!isTelemetryAdminUser(emailNow) && !isDevEnvironment) return;
    setIsAppInfoOpen(false);
    setIsAdminDebugOpen((prev) => !prev);
  }, [firebaseUserEmail, isDevEnvironment, setIsAppInfoOpen, setIsAdminDebugOpen]);

  // Automatically open Welcome Onboarding when switching to or creating a profile that has not completed it
  React.useEffect(() => {
    if (isReportRoute) return;
    if (!isWelcomeOnboardingDone(userAccount.id)) {
      setIsUserAccountModalOpen(false);
      setIsAppInfoOpen(false);
      setIsWelcomeOnboardingOpen(true);
    }
  }, [userAccount.id, isReportRoute, setIsUserAccountModalOpen, setIsAppInfoOpen]);

  const handleNavigateToReport = React.useCallback(() => {
    setIsUserAccountModalOpen(false);
    setIsAppInfoOpen(false);
    if (typeof window !== 'undefined') {
      const targetUrl = `/report?mode=${encodeURIComponent(currentMode)}`;
      window.history.pushState({}, '', targetUrl);
      setCurrentPath('/report');
    }
  }, [currentMode, setIsAppInfoOpen, setIsUserAccountModalOpen]);

  const handleReturnFromReport = React.useCallback(
    (returnMode: StudyMode) => {
      if (typeof window !== 'undefined') {
        window.history.pushState({}, '', '/');
        setCurrentPath('/');
      }
      handleSelectMode(returnMode);
    },
    [handleSelectMode]
  );

  attemptOpenAdminDebugRef.current = handleAttemptOpenAdminDebug;

  // Start Firestore telemetry session + heartbeat lifecycle
  React.useEffect(() => {
    return startTelemetryLifecycle();
  }, []);

  // Track mode_view only after staying >= 3s in the same study mode
  React.useEffect(() => {
    if (isReportRoute) return;
    const timerId = window.setTimeout(() => {
      void trackTelemetryEvent('mode_view', currentMode);
    }, 3000);
    return () => window.clearTimeout(timerId);
  }, [currentMode, isReportRoute]);

  // Track theme changes (skipping initial mount)
  const prevThemeRef = React.useRef(theme);
  React.useEffect(() => {
    if (prevThemeRef.current !== theme) {
      prevThemeRef.current = theme;
      void trackTelemetryEvent('feature_used', `theme:${theme}`);
    }
  }, [theme]);

  const blindAnswersRef = React.useRef(blindAnswers);
  blindAnswersRef.current = blindAnswers;

  // Clear blind answers buffer when active user profile changes
  React.useEffect(() => {
    blindAnswersRef.current = {};
    setBlindAnswers({});
    setBlindSummaryBanner(null);
  }, [userAccount.id]);

  // Telemetry-wrapped study action handlers
  const handleAnswerWithTelemetry = React.useCallback(
    (
      letter: string,
      timeSpentSeconds: number,
      answeredStrikes?: string[],
      targetQuestionOverride?: Question,
      eliminatedOptionsTimestamp?: number
    ) => {
      const effectiveTarget = targetQuestionOverride || validCurrentQuestion;
      handleAnswer(
        letter,
        timeSpentSeconds,
        answeredStrikes,
        effectiveTarget,
        eliminatedOptionsTimestamp
      );
      const qid = effectiveTarget?.sequence_id;
      void trackTelemetryEvent('question_answered', `Q#${qid ?? '?'} (${letter})`);
    },
    [handleAnswer, validCurrentQuestion]
  );

  const handleBlindSelect = React.useCallback(
    (
      letter: string,
      timeSpentSeconds: number,
      answeredStrikes: string[],
      strikeTimestamp: number
    ) => {
      if (!validCurrentQuestion) return;
      const nextMap = {
        ...blindAnswersRef.current,
        [validCurrentQuestion.sequence_id]: {
          question: validCurrentQuestion,
          letter,
          timeSpentSeconds,
          strikes: answeredStrikes,
          strikeTimestamp,
        },
      };
      blindAnswersRef.current = nextMap;
      setBlindAnswers(nextMap);
    },
    [validCurrentQuestion]
  );

  const handleFinalizeBlindMode = React.useCallback(() => {
    const entries: BlindAnswerEntry[] = Object.values(blindAnswersRef.current);
    if (entries.length === 0) {
      setIsBlindMode(false);
      return;
    }

    let correctCount = 0;
    let totalXP = 0;
    for (const entry of entries) {
      const isCorrect = entry.letter === entry.question.resolution.deduced_answer;
      if (isCorrect) correctCount += 1;
      totalXP += isCorrect ? 15 : 5;
      handleAnswerWithTelemetry(
        entry.letter,
        entry.timeSpentSeconds,
        entry.strikes,
        entry.question,
        entry.strikeTimestamp
      );
    }

    blindAnswersRef.current = {};
    setBlindAnswers({});
    setIsBlindMode(false);
    setBlindSummaryBanner({
      total: entries.length,
      correct: correctCount,
      earnedXP: totalXP,
    });
  }, [handleAnswerWithTelemetry]);

  const handleToggleBlindMode = React.useCallback(() => {
    if (isBlindMode) {
      if (Object.keys(blindAnswersRef.current).length > 0) {
        handleFinalizeBlindMode();
      } else {
        setIsBlindMode(false);
      }
    } else {
      setBlindSummaryBanner(null);
      setIsBlindMode(true);
      void trackTelemetryEvent('feature_used', 'blind_mode_on');
    }
  }, [isBlindMode, handleFinalizeBlindMode]);

  const handleRecordSimuladoWithTelemetry = React.useCallback(
    (result: SimuladoResult) => {
      handleRecordSimuladoResult(result);
      void trackTelemetryEvent(
        'simulado_completed',
        `Simulado (${result.correct_count}/${result.total_questions})`
      );
    },
    [handleRecordSimuladoResult]
  );

  // Discreet Google Login Nudge (question #5, then every 20 answered: 25, 45, 65...)
  // Never shown while a timed Simulado is actively in progress
  const [showGoogleNudge, setShowGoogleNudge] = React.useState(false);
  React.useEffect(() => {
    if (userAccount.provider === 'google' || isSimuladoActive) {
      setShowGoogleNudge(false);
      return;
    }
    const answered = validStats.total_answered || 0;
    const isMilestone = answered >= 5 && (answered === 5 || (answered - 5) % 20 === 0);
    if (!isMilestone) return;

    try {
      const storageKey = `silenon_google_nudge_milestone_v1_${userAccount.id}`;
      const lastPrompted = Number(localStorage.getItem(storageKey) || '0');
      if (lastPrompted !== answered) {
        localStorage.setItem(storageKey, String(answered));
        setShowGoogleNudge(true);
      }
    } catch {
      setShowGoogleNudge(true);
    }
  }, [userAccount.id, userAccount.provider, validStats.total_answered, isSimuladoActive]);

  // PWA Share Target (/share-zip-target -> Cache -> ?shared_zip=1) & File Handlers (launchQueue)
  const [zipImportBanner, setZipImportBanner] = React.useState<{
    status: 'loading' | 'success' | 'error';
    message: string;
  } | null>(null);

  const [catalogUpdateToast, setCatalogUpdateToast] = React.useState<string | null>(null);
  const catalogAutoSyncAttemptedRef = React.useRef(false);
  const handleUpdateDatabaseFromCatalogRef = React.useRef(handleUpdateDatabaseFromCatalog);
  handleUpdateDatabaseFromCatalogRef.current = handleUpdateDatabaseFromCatalog;
  const prepareQuestionsWithLanguageOptionRef = React.useRef(prepareQuestionsWithLanguageOption);
  prepareQuestionsWithLanguageOptionRef.current = prepareQuestionsWithLanguageOption;

  const handleAddDatabaseRef = React.useRef(handleAddDatabaseWithLanguageOption);
  handleAddDatabaseRef.current = handleAddDatabaseWithLanguageOption;

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    let cancelled = false;
    let bannerTimerId: number | null = null;

    const importSharedZipFile = async (file: File) => {
      if (cancelled) return;
      setZipImportBanner({
        status: 'loading',
        message: `Importando pacote "${file.name}"...`,
      });
      try {
        const { importQuestionBankFromZip } = await import('./lib/zipBankImporter');
        const imported = await importQuestionBankFromZip(file);
        if (cancelled) return;
        handleAddDatabaseRef.current(imported, true);
        setZipImportBanner({
          status: 'success',
          message: `Banco "${imported.name}" (${imported.questions.length} questões) importado!`,
        });
        if (bannerTimerId !== null) window.clearTimeout(bannerTimerId);
        bannerTimerId = window.setTimeout(() => {
          bannerTimerId = null;
          setZipImportBanner((curr) => (curr?.status === 'success' ? null : curr));
        }, 4500);
      } catch (err: unknown) {
        const msg =
          err instanceof Error && err.message
            ? err.message
            : 'Não foi possível importar o pacote .zip.';
        const detail = err instanceof Error && err.stack ? err.stack : msg;
        recordAppHealthIssue('zip', `Falha ao abrir .zip compartilhado (${file.name})`, detail);
        if (!cancelled) {
          setZipImportBanner({ status: 'error', message: msg });
        }
      }
    };

    const params = new URLSearchParams(window.location.search);
    if (params.get('shared_zip') === '1') {
      window.history.replaceState({}, document.title, window.location.pathname || '/');
      if ('caches' in window) {
        caches
          .open('silenon-shared-zip-v1')
          .then(async (cache) => {
            const match = await cache.match('/shared-zip-payload');
            if (!match) return;
            const blob = await match.blob();
            const rawHeaderName = match.headers.get('X-Shared-Filename');
            const filename = rawHeaderName
              ? decodeURIComponent(rawHeaderName)
              : 'banco_compartilhado.zip';
            await cache.delete('/shared-zip-payload');
            const file = new File([blob], filename, { type: 'application/zip' });
            await importSharedZipFile(file);
          })
          .catch((err) => {
            recordAppHealthIssue('storage', 'Erro ao ler .zip do cache do Service Worker', String(err));
          });
      }
    } else if (params.get('shared_zip_error') === '1') {
      window.history.replaceState({}, document.title, window.location.pathname || '/');
      recordAppHealthIssue('sw', 'Service Worker não encontrou arquivo .zip no compartilhamento.');
      setZipImportBanner({
        status: 'error',
        message: 'Nenhum arquivo .zip válido foi recebido pelo compartilhamento.',
      });
    }

    const winWithLaunchQueue = window as Window & {
      launchQueue?: {
        setConsumer: (cb: (launchParams: { files?: Array<{ getFile: () => Promise<File> }> }) => void) => void;
      };
    };

    if (winWithLaunchQueue.launchQueue?.setConsumer) {
      winWithLaunchQueue.launchQueue.setConsumer((launchParams) => {
        const fileHandles = launchParams?.files;
        if (!Array.isArray(fileHandles) || fileHandles.length === 0) return;
        void (async () => {
          for (const handle of fileHandles) {
            try {
              const file = await handle.getFile();
              if (file && (file.name.toLowerCase().endsWith('.zip') || file.type.includes('zip'))) {
                await importSharedZipFile(file);
              }
            } catch (err: unknown) {
              const detail = err instanceof Error ? err.message : String(err);
              recordAppHealthIssue('zip', 'Erro ao ler arquivo aberto via File Handler', detail);
            }
          }
        })();
      });
    }

    return () => {
      cancelled = true;
      if (bannerTimerId !== null) {
        window.clearTimeout(bannerTimerId);
      }
    };
  }, []);

  // Synchronize sliding window media cache in Practice Mode
  React.useEffect(() => {
    if (currentMode === 'practice' && validFilteredQuestions.length > 0) {
      syncWindow(validFilteredQuestions, validCurrentIndex);
    }
  }, [currentMode, validFilteredQuestions, validCurrentIndex]);

  // Pending target question selected from Error Notebook (resolved after filters update validFilteredQuestions)
  const pendingPracticeQuestionTargetRef = React.useRef<{
    sequenceId: number;
    contentHash: string;
  } | null>(null);

  React.useEffect(() => {
    const target = pendingPracticeQuestionTargetRef.current;
    if (!target) return;
    if (currentMode !== 'practice' || filters.status !== 'wrong') return;

    const idx = validFilteredQuestions.findIndex(
      (item) =>
        item.sequence_id === target.sequenceId ||
        getQuestionContentHash(item) === target.contentHash
    );
    pendingPracticeQuestionTargetRef.current = null;
    setCurrentIndex(idx >= 0 ? idx : 0);
    scrollPracticeSlideToTop();
  }, [currentMode, filters.status, validFilteredQuestions, setCurrentIndex, scrollPracticeSlideToTop]);

  // Pre-mount loading tips stock sync, next-tip staging & silent AI replenishment
  const prevTipStateRef = React.useRef<{ profileId: string; errorSignature: string } | null>(null);
  React.useEffect(() => {
    if (isLoadingDefaultBanks) return;

    const profileId = userAccount.id || 'user_main';
    const isInitialRun = prevTipStateRef.current === null;
    const profileChanged = !isInitialRun && prevTipStateRef.current?.profileId !== profileId;

    const { errorSignature } = syncLoadingTipSession({
      profileId,
      questions: validQuestions,
      answers,
      activeDatabaseId: filters.database_id,
      consumeDisplayedTip: isInitialRun,
    });

    const hasNewError =
      !isInitialRun &&
      !profileChanged &&
      Boolean(errorSignature) &&
      errorSignature !== prevTipStateRef.current?.errorSignature;

    prevTipStateRef.current = { profileId, errorSignature };

    const triggerReason = profileChanged
      ? 'profile-switch'
      : hasNewError
      ? 'new-error'
      : 'startup';

    const timerId = window.setTimeout(() => {
      void maybeReplenishLoadingTipsInBackground({
        profileId,
        questions: validQuestions,
        answers,
        activeDatabaseId: filters.database_id,
        triggerReason,
      });
    }, isInitialRun ? 1400 : 300);

    return () => window.clearTimeout(timerId);
  }, [isLoadingDefaultBanks, userAccount.id, validQuestions, answers, filters.database_id]);

  // Idle Prefetching of primary secondary chunks after Practice Mode mounts
  const [shouldMountSecondarySlides, setShouldMountSecondarySlides] = React.useState(false);

  React.useEffect(() => {
    if (currentMode !== 'practice' || isDragging || isModeTransitioning) {
      setShouldMountSecondarySlides(true);
    }
  }, [currentMode, isDragging, isModeTransitioning]);

  React.useEffect(() => {
    let cancelled = false;
    let activeTimerId: number | null = null;
    let activeIdleId: number | null = null;

    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    const waitIdle = (timeoutMs: number) =>
      new Promise<void>((resolve) => {
        if (cancelled) {
          resolve();
          return;
        }
        if (typeof win.requestIdleCallback === 'function') {
          activeIdleId = win.requestIdleCallback(
            () => {
              activeIdleId = null;
              resolve();
            },
            { timeout: timeoutMs }
          );
        } else {
          resolve();
        }
      });

    const waitDelay = (delayMs: number) =>
      new Promise<void>((resolve) => {
        if (cancelled) {
          resolve();
          return;
        }
        activeTimerId = window.setTimeout(() => {
          activeTimerId = null;
          resolve();
        }, delayMs);
      });

    const chunkQueue: Array<() => Promise<unknown>> = [
      loadGlobalAssistantPopover,
      loadSimuladoView,
      loadMistakeNotebookView,
      loadMapPreviewView,
      loadMetricsDashboard,
      loadDatabaseManagerModal,
    ];

    const runPrefetchQueue = async () => {
      if (typeof win.requestIdleCallback === 'function') {
        await waitIdle(2000);
      } else {
        await waitDelay(800);
      }
      if (cancelled) return;

      for (let i = 0; i < chunkQueue.length; i++) {
        if (cancelled) return;
        await waitIdle(1500);
        if (cancelled) return;

        try {
          await chunkQueue[i]();
        } catch {
          // Falha silenciosa no prefetch; React.lazy recarrega sob demanda se necessário
        }

        if (cancelled) return;
        if (i < chunkQueue.length - 1) {
          await waitDelay(450);
        }
      }

      if (!cancelled) {
        await waitIdle(1000);
        if (!cancelled) {
          setShouldMountSecondarySlides(true);
        }
      }
    };

    void runPrefetchQueue();

    return () => {
      cancelled = true;
      if (activeTimerId !== null) {
        window.clearTimeout(activeTimerId);
        activeTimerId = null;
      }
      if (activeIdleId !== null && typeof win.cancelIdleCallback === 'function') {
        win.cancelIdleCallback(activeIdleId);
        activeIdleId = null;
      }
    };
  }, []);

  // Silent background catalog version sync (at most 1x/session & 1x/day, idle & online only)
  const hasInstalledDatabases = databases.length > 0;
  React.useEffect(() => {
    if (typeof window === 'undefined' || isLoadingDefaultBanks || !hasInstalledDatabases) return;
    if (catalogAutoSyncAttemptedRef.current) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

    const CATALOG_SYNC_DATE_KEY = 'silenon_catalog_auto_sync_date_v1';
    const localNow = new Date();
    const todayKey = `${localNow.getFullYear()}-${String(localNow.getMonth() + 1).padStart(2, '0')}-${String(localNow.getDate()).padStart(2, '0')}`;

    try {
      if (localStorage.getItem(CATALOG_SYNC_DATE_KEY) === todayKey) {
        catalogAutoSyncAttemptedRef.current = true;
        return;
      }
    } catch {
      // Ignore storage read restrictions
    }

    catalogAutoSyncAttemptedRef.current = true;

    let cancelled = false;
    const abortController = new AbortController();
    let startTimerId: number | null = null;
    let idleId: number | null = null;
    let toastTimerId: number | null = null;

    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    const runSilentCatalogSync = async () => {
      if (cancelled || abortController.signal.aborted) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

      try {
        const { fetchHubCatalog, extractFilenameFromUrl } = await import('./lib/hubCatalog');
        const catalogItems = await fetchHubCatalog(abortController.signal);
        if (cancelled || abortController.signal.aborted) return;

        const installedDatabases = LocalStorageManager.getDatabases();
        if (installedDatabases.length === 0 || catalogItems.length === 0) {
          try {
            localStorage.setItem(CATALOG_SYNC_DATE_KEY, todayKey);
          } catch {
            // Ignore storage write restrictions
          }
          return;
        }

        const updatedNames: string[] = [];
        let hadNetworkFailure = false;

        for (const db of installedDatabases) {
          if (cancelled || abortController.signal.aborted) return;
          if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            hadNetworkFailure = true;
            break;
          }

          const dbIdLower = String(db.id || '').trim().toLowerCase();
          const dbFilenameLower =
            typeof db.filename === 'string' ? db.filename.trim().toLowerCase() : '';

          const matchedItem = catalogItems.find((item) => {
            const itemIdLower = String(item.id || '').trim().toLowerCase();
            const itemFilenameLower = extractFilenameFromUrl(item.zipUrl).trim().toLowerCase();
            return (
              (dbIdLower && dbIdLower === itemIdLower) ||
              (dbFilenameLower && dbFilenameLower === itemFilenameLower)
            );
          });

          if (!matchedItem || !matchedItem.version || matchedItem.version === db.catalog_version) {
            continue;
          }

          try {
            const response = await fetch(matchedItem.zipUrl, {
              cache: 'no-cache',
              signal: abortController.signal,
            });
            if (!response.ok) {
              hadNetworkFailure = true;
              continue;
            }

            const contentType = response.headers.get('content-type') || '';
            if (contentType.toLowerCase().includes('text/html')) {
              hadNetworkFailure = true;
              continue;
            }

            const blob = await response.blob();
            if (cancelled || abortController.signal.aborted) return;

            const filename = extractFilenameFromUrl(matchedItem.zipUrl);
            const file = new File([blob], filename, {
              type: blob.type || 'application/zip',
            });

            const { importQuestionBankFromZip } = await import('./lib/zipBankImporter');
            const imported = await importQuestionBankFromZip(file);
            if (cancelled || abortController.signal.aborted) {
              const { deleteDatabaseMedia } = await import('./lib/mediaBlobStorage');
              void deleteDatabaseMedia(imported.databaseId).catch(() => {});
              return;
            }

            const preparedQuestions = prepareQuestionsWithLanguageOptionRef.current(imported.questions);
            handleUpdateDatabaseFromCatalogRef.current(db.id, {
              questions: preparedQuestions,
              catalog_version: matchedItem.version,
              filename,
              name: db.name || matchedItem.title || imported.name,
            });
            updatedNames.push(db.name || matchedItem.title || imported.name);
          } catch {
            if (cancelled || abortController.signal.aborted) return;
            hadNetworkFailure = true;
          }
        }

        if (!cancelled && !abortController.signal.aborted && !hadNetworkFailure) {
          try {
            localStorage.setItem(CATALOG_SYNC_DATE_KEY, todayKey);
          } catch {
            // Ignore storage write restrictions
          }
        }

        if (updatedNames.length > 0 && !cancelled && !abortController.signal.aborted) {
          void trackTelemetryEvent(
            'feature_used',
            `catalog_auto_update:${updatedNames.length}`
          );
          const msg =
            updatedNames.length === 1
              ? `Caderno "${updatedNames[0]}" atualizado automaticamente.`
              : `${updatedNames.length} cadernos atualizados automaticamente.`;
          setCatalogUpdateToast(msg);
          toastTimerId = window.setTimeout(() => {
            setCatalogUpdateToast((curr) => (curr === msg ? null : curr));
          }, 4500);
        }
      } catch {
        // Ignora falha de rede silenciosamente (offline / conexão instável)
      }
    };

    const scheduleSync = () => {
      if (cancelled || abortController.signal.aborted) return;
      if (typeof win.requestIdleCallback === 'function') {
        idleId = win.requestIdleCallback(
          () => {
            idleId = null;
            void runSilentCatalogSync();
          },
          { timeout: 2500 }
        );
      } else {
        void runSilentCatalogSync();
      }
    };

    startTimerId = window.setTimeout(scheduleSync, 3500);

    return () => {
      cancelled = true;
      abortController.abort();
      if (startTimerId !== null) {
        window.clearTimeout(startTimerId);
      }
      if (idleId !== null && typeof win.cancelIdleCallback === 'function') {
        win.cancelIdleCallback(idleId);
      }
      if (toastTimerId !== null) {
        window.clearTimeout(toastTimerId);
      }
    };
  }, [isLoadingDefaultBanks, hasInstalledDatabases]);

  if (isReportRoute) {
    return (
      <>
        <KeyboardFocusRing />
        <React.Suspense fallback={null}>
          <SupportPortalPage
            onBack={handleReturnFromReport}
            theme={theme}
            onThemeChange={(nextTheme) => {
              setTheme(nextTheme);
              applyThemeToDOM(nextTheme);
              LocalStorageManager.savePreferences({ theme: nextTheme });
            }}
          />
        </React.Suspense>
      </>
    );
  }

  return (
    <div className="fixed inset-0 h-[100dvh] w-full overflow-hidden flex flex-col">
      <KeyboardFocusRing />
      {/* Top Minimalist Header */}
      <Header
        currentMode={currentMode}
        onSelectMode={handleSelectMode}
        stats={validStats}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        onOpenShortcuts={() => setIsShortcutsOpen(true)}
        onOpenDatabaseManager={() => setIsDatabaseManagerOpen(true)}
        onOpenAppInfo={() => setIsAppInfoOpen(true)}
        onOpenXPPerformance={() => setIsXPPerformanceOpen(true)}
        errorCount={validErrorCount}
        isSidebarOpen={isSidebarOpen}
        onToggleSidebar={() => setIsSidebarOpen(open => !open)}
        filters={filters}
        currentQuestionIndex={validCurrentIndex}
        totalQuestions={validFilteredQuestions.length}
        isPaused={isPaused && canPauseMode}
        onTogglePause={canPauseMode ? () => setIsPaused((p) => !p) : undefined}
        userAccount={userAccount}
        onOpenAccountModal={() => setIsUserAccountModalOpen(true)}
        isDevUser={isDevUser}
        modeDragChannel={modeDragChannel}
        onModeDragProgress={handleModeDragProgress}
        isAIAssistantOpen={isGlobalAssistantOpen}
        isAnyModalOpen={
          isWelcomeOnboardingOpen ||
          isInAppGuardVisible ||
          isShortcutsOpen ||
          isDatabaseManagerOpen ||
          isAppInfoOpen ||
          isXPPerformanceOpen ||
          isUserAccountModalOpen ||
          isBYOKModalOpen ||
          isGlobalAssistantOpen ||
          isAdminDebugOpen ||
          isDebugVoiceOnboardingOpen ||
          (isPaused && canPauseMode)
        }
        onOpenAIAssistant={() => {
          if (!hasAnyAIKey()) {
            setIsBYOKModalOpen(true);
          } else {
            setIsGlobalAssistantOpen(prev => !prev);
          }
        }}
      />

      {/* Collapsible Sidebar Drawer with Filters & Nav */}
      <Sidebar
        isOpen={isSidebarOpen}
        onClose={() => setIsSidebarOpen(false)}
        onToggle={() => setIsSidebarOpen(prev => !prev)}
        currentMode={currentMode}
        onSelectMode={handleSelectMode}
        databases={databases}
        activeDatabaseId={filters.database_id}
        onChangeDatabase={handleSelectDatabase}
        stats={validStats}
        errorCount={validErrorCount}
        srsDueCount={validSrsDueCount}
        onOpenShortcuts={() => setIsShortcutsOpen(true)}
        onOpenDatabaseManager={() => setIsDatabaseManagerOpen(true)}
        onOpenAppInfo={() => setIsAppInfoOpen(true)}
        onOpenXPPerformance={() => setIsXPPerformanceOpen(true)}
        userAccount={userAccount}
        onOpenAccountModal={() => setIsUserAccountModalOpen(true)}
        isDevUser={isDevUser}
        filters={filters}
        onChangeFilters={setFilters}
        subjects={validSearchEngine.subjects}
        examBoards={validSearchEngine.examBoards}
        years={validSearchEngine.years}
        topics={validSearchEngine.topics}
        subjectCounts={validSubjectCounts}
        statusCounts={validStatusCounts}
        totalFiltered={validFilteredQuestions.length}
        totalAll={validTotalPoolUniqueQuestions}
      />

      {/* Main Content Area with Independent Scrollable Mode Slides */}
      <main className="flex-1 min-h-0 w-full flex flex-col overflow-y-auto overflow-x-hidden">
        {(() => {
          if (isCarouselMode) {
            return (
              <div
                ref={carouselContainerRef}
                onScroll={(e) => {
                  e.currentTarget.scrollLeft = 0;
                }}
                className="relative flex-1 min-h-0 w-full h-full overflow-hidden bg-canvas theme-bg-canvas"
              >
                <div
                  ref={carouselTrackRef}
                  className="flex items-stretch flex-nowrap h-full"
                  style={{
                    width: trackWidthStyle,
                    transform: `translate3d(${pixelOffset}px, 0, 0)`,
                    willChange: isDragging || isModeTransitioning ? 'transform' : 'auto',
                    transition: isDragging
                      ? 'none'
                      : 'transform 0.3s cubic-bezier(0.2, 0.8, 0.2, 1)',
                  }}
                >
                  {/* SLIDE 0: PRÁTICA DE QUESTÕES COM SPLIT-SCREEN INTELIGENTE */}
                  <div
                    ref={(el) => {
                      slideRefs.current[0] = el;
                    }}
                    aria-hidden={currentMode !== 'practice'}
                    inert={currentMode !== 'practice'}
                    className="shrink-0 h-full overflow-y-auto overflow-x-hidden overscroll-y-contain pb-24 lg:pb-8 bg-canvas theme-bg-canvas px-4 sm:px-6 lg:px-8 pt-3 sm:pt-4"
                    style={{
                      width: slideWidthStyle,
                      minWidth: slideWidthStyle,
                      maxWidth: slideWidthStyle,
                      flexShrink: 0,
                      boxSizing: 'border-box',
                      contentVisibility:
                        currentMode === 'practice' || isDragging || isModeTransitioning
                          ? 'visible'
                          : 'auto',
                    }}
                  >
                    <div
                      className={
                        validCurrentQuestion?.associated_context?.has_associated_context
                          ? 'max-w-7xl mx-auto w-full space-y-4'
                          : 'max-w-4xl mx-auto w-full space-y-4'
                      }
                    >
                      {/* Questions View */}
                      {isLoadingDefaultBanks ? (
                        <div className="theme-card border border-border rounded-card p-10 text-center space-y-3 shadow-xs">
                          <div className="w-12 h-12 bg-surface-subtle text-accent border border-border rounded-control flex items-center justify-center mx-auto">
                            <Loader2 aria-hidden="true" className="w-6 h-6 animate-spin motion-reduce:animate-none" />
                          </div>
                          <h3 className="font-semibold text-base text-primary theme-text-primary">
                            Carregando bancos iniciais...
                          </h3>
                          <p className="text-xs text-muted theme-text-muted max-w-sm mx-auto">
                            Importando as provas do ENEM 2023, ENEM 2024 e ENEM 2025 para seu dispositivo.
                          </p>
                        </div>
                      ) : defaultBanksError && databases.length === 0 ? (
                        <div className="theme-card border border-border rounded-card p-10 text-center space-y-3 shadow-xs">
                          <div className="w-12 h-12 bg-danger-bg text-danger border border-danger-border rounded-control flex items-center justify-center mx-auto">
                            <AlertCircle aria-hidden="true" className="w-6 h-6" />
                          </div>
                          <h3 className="font-semibold text-base text-primary theme-text-primary">
                            Erro ao carregar bancos padrão
                          </h3>
                          <p className="text-xs text-muted theme-text-muted max-w-sm mx-auto">
                            {defaultBanksError}
                          </p>
                          <button
                            type="button"
                            onClick={() => void handleRetryDefaultBanks()}
                            className="min-h-[36px] px-4 py-2 theme-btn-accent font-medium rounded-control text-xs transition-colors cursor-pointer"
                          >
                            Tentar Novamente
                          </button>
                        </div>
                      ) : validFilteredQuestions.length === 0 ? (
                        <div className="theme-card border border-border rounded-card p-10 text-center space-y-3 shadow-xs">
                          <div className="w-12 h-12 bg-surface-subtle text-muted border border-border rounded-control flex items-center justify-center mx-auto">
                            <SearchX aria-hidden="true" className="w-6 h-6" />
                          </div>
                          <h3 className="font-semibold text-base text-primary theme-text-primary">
                            Nenhuma questão encontrada
                          </h3>
                          <p className="text-xs text-muted theme-text-muted max-w-sm mx-auto">
                            Nenhum registro corresponde aos filtros selecionados.
                          </p>
                          <button
                            type="button"
                            onClick={() =>
                              setFilters({
                                database_id: 'all',
                                subject: 'all',
                                exam_board: 'all',
                                year: 'all',
                                topic: 'all',
                                status: 'all',
                                searchQuery: '',
                              })
                            }
                            className="min-h-[36px] px-4 py-2 theme-btn-accent font-medium rounded-control text-xs transition-colors cursor-pointer"
                          >
                            Restaurar Todos os Filtros
                          </button>
                        </div>
                      ) : validCurrentQuestion ? (
                        <div className="space-y-3 w-full">
                          {/* Compact Blind Mode Finalize / Result Bar (never shown redundantly at 0 marked) */}
                          {((isBlindMode && Object.keys(blindAnswers).length > 0) || blindSummaryBanner) && (
                            <div
                              className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-card border text-xs ${
                                !isBlindMode && blindSummaryBanner
                                  ? 'bg-success-bg border-success-border'
                                  : 'bg-surface border-border'
                              }`}
                            >
                              {isBlindMode && Object.keys(blindAnswers).length > 0 ? (
                                <div className="flex flex-wrap items-center justify-between gap-2 w-full">
                                  <span className="text-[11px] text-secondary font-medium tabular-nums">
                                    {Object.keys(blindAnswers).length}{' '}
                                    {Object.keys(blindAnswers).length === 1
                                      ? 'questão marcada'
                                      : 'questões marcadas'}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={handleFinalizeBlindMode}
                                    className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1 rounded-control theme-btn-accent text-xs font-semibold cursor-pointer shadow-xs transition-opacity hover:opacity-95"
                                  >
                                    <Check aria-hidden="true" className="w-3.5 h-3.5" />
                                    <span>Finalizar e revelar gabarito</span>
                                  </button>
                                </div>
                              ) : blindSummaryBanner ? (
                                <div className="flex items-center justify-between gap-2 w-full text-xs text-success font-semibold">
                                  <span>
                                    Gabarito revelado: {blindSummaryBanner.correct}/
                                    {blindSummaryBanner.total} acertos (+{blindSummaryBanner.earnedXP} XP)
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => setBlindSummaryBanner(null)}
                                    className="min-w-[36px] min-h-[36px] rounded-control inline-flex items-center justify-center text-success hover:bg-surface-hover/50 transition-colors cursor-pointer shrink-0"
                                    aria-label="Fechar resumo"
                                  >
                                    <X aria-hidden="true" className="w-4 h-4" />
                                  </button>
                                </div>
                              ) : null}
                            </div>
                          )}

                          <div
                            className={
                              validCurrentQuestion.associated_context?.has_associated_context
                                ? 'grid grid-cols-1 lg:grid-cols-12 gap-5 w-full items-start'
                                : 'w-full'
                            }
                          >
                            {/* Left Split: Texto de Apoio com altura livre e rolagem natural junto com o slide */}
                            {validCurrentQuestion.associated_context?.has_associated_context && (
                              <div className="lg:col-span-5 w-full">
                                <AssociatedContextPanel
                                  context={validCurrentQuestion.associated_context}
                                />
                              </div>
                            )}

                            {/* Right Split: Question Card & Resolutions */}
                            <div
                              className={
                                validCurrentQuestion.associated_context?.has_associated_context
                                  ? 'lg:col-span-7 w-full'
                                  : 'w-full'
                              }
                            >
                              <QuestionCard
                                key={userAccount.id}
                                question={validCurrentQuestion}
                                currentIndex={validCurrentIndex}
                                totalFiltered={validFilteredQuestions.length}
                                onPrev={handlePrevQuestion}
                                onNext={handleNextQuestion}
                                onAnswer={handleAnswerWithTelemetry}
                                lastAnswer={lastAnswerMap[validCurrentQuestion.sequence_id]}
                                srsItem={srsItems[validCurrentQuestion.sequence_id]}
                                onRateSRS={(rating) => handleRateSRS(rating, validCurrentQuestion)}
                                isBookmarked={!!bookmarks[validCurrentQuestion.sequence_id]}
                                bookmarkData={bookmarks[validCurrentQuestion.sequence_id]}
                                onToggleBookmark={() => handleToggleBookmark(validCurrentQuestion)}
                                onSaveNote={(note) => handleSaveNote(note, validCurrentQuestion.sequence_id)}
                                strikes={strikes[validCurrentQuestion.sequence_id] || []}
                                onToggleStrike={(letter) =>
                                  handleToggleStrike(letter, validCurrentQuestion.sequence_id)
                                }
                                onSetStrikes={handleSetStrikes}
                                isPaused={isPracticeTimerPaused}
                                initialElapsedSeconds={
                                  unansweredTimes[validCurrentQuestion.sequence_id] || 0
                                }
                                onUpdateElapsedSeconds={(secs) => {
                                  handleUpdateElapsedSeconds(validCurrentQuestion.sequence_id, secs);
                                }}
                                onOpenAIAssistant={() => setIsBYOKModalOpen(true)}
                                blindMode={isBlindMode}
                                onToggleBlindMode={handleToggleBlindMode}
                                blindSelectedLetter={
                                  blindAnswers[validCurrentQuestion.sequence_id]?.letter
                                }
                                onBlindSelect={handleBlindSelect}
                                onFinishBlindList={handleFinalizeBlindMode}
                                blindAnsweredCount={Object.keys(blindAnswers).length}
                              />
                            </div>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  </div>

                  {/* SLIDE 1: CADERNO DE ERROS AUTOMÁTICO */}
                  <div
                    ref={(el) => {
                      slideRefs.current[1] = el;
                    }}
                    aria-hidden={currentMode !== 'error_notebook'}
                    inert={currentMode !== 'error_notebook'}
                    className="shrink-0 h-full overflow-y-auto overflow-x-hidden overscroll-y-contain pb-24 lg:pb-8 bg-canvas theme-bg-canvas px-0 pt-0"
                    style={{
                      width: slideWidthStyle,
                      minWidth: slideWidthStyle,
                      maxWidth: slideWidthStyle,
                      flexShrink: 0,
                      boxSizing: 'border-box',
                      contentVisibility:
                        currentMode === 'error_notebook' || isDragging || isModeTransitioning
                          ? 'visible'
                          : 'auto',
                    }}
                  >
                    <div className="max-w-7xl mx-auto w-full">
                      {(shouldMountSecondarySlides || currentMode === 'error_notebook') && (
                        <React.Suspense fallback={null}>
                          <MistakeNotebookView
                            questions={validQuestions}
                            lastAnswers={lastAnswerMap}
                            onStartPracticeQuestion={(q) => {
                              pendingPracticeQuestionTargetRef.current = {
                                sequenceId: q.sequence_id,
                                contentHash: getQuestionContentHash(q),
                              };
                              setFilters({
                                database_id: 'all',
                                subject: 'all',
                                exam_board: 'all',
                                year: 'all',
                                topic: 'all',
                                status: 'wrong',
                                searchQuery: '',
                              });
                              handleSelectMode('practice');
                              scrollPracticeSlideToTop();
                            }}
                            onExit={() => handleSelectMode('practice')}
                            onAnswerQuestion={handleAnswerWithTelemetry}
                            srsItems={srsItems}
                            onRateSRS={handleRateSRS}
                            bookmarks={bookmarks}
                            onToggleBookmark={handleToggleBookmark}
                            onSaveNote={handleSaveNote}
                            strikes={strikes}
                            onToggleStrike={handleToggleStrike}
                            onSetStrikes={handleSetStrikes}
                            isPaused={isErrorTimerPaused}
                            isPageSettled={
                              currentMode === 'error_notebook' &&
                              !isDragging &&
                              !isModeTransitioning
                            }
                          />
                        </React.Suspense>
                      )}
                    </div>
                  </div>

                  {/* SLIDE 2: MAPA DE ESTUDOS (PRÉVIA EM CONSTRUÇÃO) */}
                  <div
                    ref={(el) => {
                      slideRefs.current[2] = el;
                    }}
                    aria-hidden={currentMode !== 'map'}
                    inert={currentMode !== 'map'}
                    className="shrink-0 h-full overflow-y-auto overflow-x-hidden overscroll-y-contain pb-24 lg:pb-8 bg-canvas theme-bg-canvas px-4 sm:px-6 lg:px-8 pt-3 sm:pt-4"
                    style={{
                      width: slideWidthStyle,
                      minWidth: slideWidthStyle,
                      maxWidth: slideWidthStyle,
                      flexShrink: 0,
                      boxSizing: 'border-box',
                      contentVisibility:
                        currentMode === 'map' || isDragging || isModeTransitioning
                          ? 'visible'
                          : 'auto',
                    }}
                  >
                    <div className="max-w-7xl mx-auto w-full">
                      {(shouldMountSecondarySlides || currentMode === 'map') && (
                        <React.Suspense fallback={null}>
                          <MapPreviewView
                            isActive={currentMode === 'map'}
                            onBackToPractice={() => handleSelectMode('practice')}
                          />
                        </React.Suspense>
                      )}
                    </div>
                  </div>

                  {/* SLIDE 3: MODO SIMULADO COM CRONÔMETRO */}
                  <div
                    ref={(el) => {
                      slideRefs.current[3] = el;
                    }}
                    aria-hidden={currentMode !== 'simulado'}
                    inert={currentMode !== 'simulado'}
                    className="shrink-0 h-full overflow-y-auto overflow-x-hidden overscroll-y-contain pb-24 lg:pb-8 bg-canvas theme-bg-canvas px-4 sm:px-6 lg:px-8 pt-3 sm:pt-4"
                    style={{
                      width: slideWidthStyle,
                      minWidth: slideWidthStyle,
                      maxWidth: slideWidthStyle,
                      flexShrink: 0,
                      boxSizing: 'border-box',
                      contentVisibility:
                        currentMode === 'simulado' || isDragging || isModeTransitioning
                          ? 'visible'
                          : 'auto',
                    }}
                  >
                    <div className="max-w-7xl mx-auto w-full">
                      {(shouldMountSecondarySlides || currentMode === 'simulado') && (
                        <React.Suspense fallback={null}>
                          <SimuladoView
                            questions={validActivePoolQuestions}
                            lastAnswers={lastAnswerMap}
                            isPaused={isSimuladoTimerPaused}
                            onRecordSimuladoResult={handleRecordSimuladoWithTelemetry}
                            onExit={() => handleSelectMode('practice')}
                            onActiveChange={setIsSimuladoActive}
                          />
                        </React.Suspense>
                      )}
                    </div>
                  </div>

                  {/* SLIDE 4: DASHBOARD DE MÉTRICAS & RETENÇÃO */}
                  <div
                    ref={(el) => {
                      slideRefs.current[4] = el;
                    }}
                    aria-hidden={currentMode !== 'metrics'}
                    inert={currentMode !== 'metrics'}
                    className="shrink-0 h-full overflow-y-auto overflow-x-hidden overscroll-y-contain pb-24 lg:pb-8 bg-canvas theme-bg-canvas px-4 sm:px-6 lg:px-8 pt-3 sm:pt-4"
                    style={{
                      width: slideWidthStyle,
                      minWidth: slideWidthStyle,
                      maxWidth: slideWidthStyle,
                      flexShrink: 0,
                      boxSizing: 'border-box',
                      contentVisibility:
                        currentMode === 'metrics' || isDragging || isModeTransitioning
                          ? 'visible'
                          : 'auto',
                    }}
                  >
                    <div className="max-w-7xl mx-auto w-full">
                      {(shouldMountSecondarySlides || currentMode === 'metrics') && (
                        <React.Suspense fallback={null}>
                          <MetricsDashboard
                            stats={validStats}
                            questions={validQuestions}
                            srsItems={srsItems}
                            answers={answers}
                          />
                        </React.Suspense>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          }

          if (currentMode === 'kitchen_sink' && isDevEnvironment) {
            return (
              <div className="flex-1 min-h-0 h-full overflow-y-auto overflow-x-hidden overscroll-y-contain pb-24 lg:pb-8 px-4 sm:px-6 lg:px-8 pt-3 sm:pt-4">
                <div className="max-w-7xl mx-auto w-full">
                  <React.Suspense fallback={null}>
                    <ThemeKitchenSink
                      onExit={() => handleSelectMode('practice')}
                      currentActiveTheme={theme}
                      onSelectActiveTheme={(newTheme) => {
                        setTheme(newTheme);
                        applyThemeToDOM(newTheme);
                        LocalStorageManager.savePreferences({ theme: newTheme });
                      }}
                    />
                  </React.Suspense>
                </div>
              </div>
            );
          }

          return null;
        })()}
      </main>

      <AppModalsLayer
        userAccount={userAccount}
        theme={theme}
        onSelectTheme={handleToggleTheme}
        stats={validStats}
        onUpdateDailyGoalXP={handleUpdateDailyGoalXP}
        selectedLanguageOption={selectedLanguageOption}
        onUpdateUserAccount={handleUpdateUserAccount}
        databases={databases}
        activeDatabaseId={filters.database_id}
        questions={validQuestions}
        answers={answers}
        currentQuestion={validCurrentQuestion}
        unansweredTimes={unansweredTimes}
        lastViewedQuestionId={lastViewedQuestionId}
        currentMode={currentMode}
        isDevUser={isDevUser}
        isDevEnvironment={isDevEnvironment}
        effectiveFirebaseEmail={effectiveFirebaseEmail}
        canOpenAdminDebug={canOpenAdminDebug}
        shouldMountSecondarySlides={shouldMountSecondarySlides}
        isSimuladoActive={isSimuladoActive}
        isWelcomeOnboardingOpen={isWelcomeOnboardingOpen}
        onCloseWelcomeOnboarding={() => setIsWelcomeOnboardingOpen(false)}
        onOpenWelcomeOnboarding={() => setIsWelcomeOnboardingOpen(true)}
        isInAppGuardVisible={isInAppGuardVisible}
        onInAppGuardVisibilityChange={setIsInAppGuardVisible}
        isGlobalAssistantOpen={isGlobalAssistantOpen}
        onCloseGlobalAssistant={() => setIsGlobalAssistantOpen(false)}
        pendingStriveQuote={pendingStriveQuote}
        onConsumePendingStriveQuote={() => setPendingStriveQuote(null)}
        onAskStriveFromSelection={(selectedText) => {
          setPendingStriveQuote({ text: selectedText, timestamp: Date.now() });
          setIsGlobalAssistantOpen(true);
        }}
        isDatabaseManagerOpen={isDatabaseManagerOpen}
        onOpenDatabaseManager={() => setIsDatabaseManagerOpen(true)}
        onCloseDatabaseManager={() => setIsDatabaseManagerOpen(false)}
        isShortcutsOpen={isShortcutsOpen}
        onOpenShortcuts={() => setIsShortcutsOpen(true)}
        onCloseShortcuts={() => setIsShortcutsOpen(false)}
        isAppInfoOpen={isAppInfoOpen}
        onCloseAppInfo={() => setIsAppInfoOpen(false)}
        isDebugVoiceOnboardingOpen={isDebugVoiceOnboardingOpen}
        onOpenDebugVoiceOnboarding={() => setIsDebugVoiceOnboardingOpen(true)}
        onCloseDebugVoiceOnboarding={() => setIsDebugVoiceOnboardingOpen(false)}
        isUserAccountModalOpen={isUserAccountModalOpen}
        onOpenUserAccountModal={() => setIsUserAccountModalOpen(true)}
        onCloseUserAccountModal={() => setIsUserAccountModalOpen(false)}
        isXPPerformanceOpen={isXPPerformanceOpen}
        onCloseXPPerformance={() => setIsXPPerformanceOpen(false)}
        isBYOKModalOpen={isBYOKModalOpen}
        onOpenBYOKModal={() => setIsBYOKModalOpen(true)}
        onCloseBYOKModal={() => setIsBYOKModalOpen(false)}
        isAdminDebugOpen={isAdminDebugOpen}
        onCloseAdminDebug={() => setIsAdminDebugOpen(false)}
        isPaused={isPaused && canPauseMode}
        onResumePause={() => setIsPaused(false)}
        showGoogleNudge={showGoogleNudge}
        forceGoogleNudgePreview={forceGoogleNudgePreview}
        onDismissGoogleNudge={() => {
          setShowGoogleNudge(false);
          setForceGoogleNudgePreview(false);
        }}
        onInvokeGoogleNudge={() => {
          setShowGoogleNudge(true);
          setForceGoogleNudgePreview(true);
        }}
        zipImportBanner={zipImportBanner}
        onDismissZipImportBanner={() => setZipImportBanner(null)}
        catalogUpdateToast={catalogUpdateToast}
        onDismissCatalogUpdateToast={() => setCatalogUpdateToast(null)}
        onSelectDatabase={handleSelectDatabase}
        onAddDatabase={handleAddDatabaseWithLanguageOption}
        onUpdateDatabaseFromCatalog={handleUpdateDatabaseFromCatalogWithLanguageOption}
        onRenameDatabase={handleRenameDatabase}
        onDeleteDatabase={handleDeleteDatabase}
        onRestoreDefaultDatabases={handleRestoreDefaultDatabases}
        onDatabasesUpdated={(mergedDbs) => setDatabases(mergedDbs)}
        onResetCurrentIndex={() => setCurrentIndex(0)}
        onReloadStudyProgress={reloadStudyProgress}
        onResetProgress={handleResetAllProgress}
        onSelectMode={handleSelectMode}
        onAttemptOpenAdminDebug={handleAttemptOpenAdminDebug}
        onNavigateToReport={handleNavigateToReport}
      />

      {/* Mobile Floating Bottom Mode Switcher Bar (< lg / compact style, landscape-safe) */}
      <nav 
        aria-label="Navegação de modos de estudo"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-transparent pointer-events-none pb-[max(0.75rem,env(safe-area-inset-bottom))] [@media(max-height:500px)]:pb-1.5 px-3 select-none flex justify-center"
      >
        <div
          aria-hidden="true"
          className="absolute bottom-0 inset-x-0 h-28 pointer-events-none"
          style={{
            background:
              'linear-gradient(to top, var(--theme-canvas) 0%, var(--theme-canvas) 62%, transparent 100%)',
          }}
        />
        <div
          onPointerDown={() => setShouldMountSecondarySlides(true)}
          className="relative z-10 w-full max-w-md pointer-events-auto rounded-2xl shadow-xl bg-surface/95 border border-border [@media(max-height:500px)]:scale-[0.94] [@media(max-height:500px)]:origin-bottom"
        >
          <DraggableModeSwitcher
            variant="bottom-bar"
            currentMode={currentMode}
            onSelectMode={handleSelectMode}
            errorCount={validErrorCount}
            dragChannel={modeDragChannel}
            onDragProgress={handleModeDragProgress}
          />
        </div>
      </nav>
    </div>
  );
}
