/**
 * Memoriz - High Performance Offline Learning & Question Bank Application
 * Minimalist AI Studio Interface with Collapsible Sidebar & Fast Inverted Index
 */

import React from 'react';
import { Loader2, EyeOff, Check, X } from 'lucide-react';
import { LocalStorageManager } from './lib/storage';
import { getQuestionContentHash, countUniqueQuestions } from './lib/duplicateEngine';
import { FastSearchEngine } from './lib/searchEngine';
import { isItemDueForReview } from './lib/srsEngine';
import { applyThemeToDOM } from './hooks/useTheme';
import { Question, StudyMode, ForeignLanguageOption, UserAccount } from './types/question';
import {
  isWelcomeOnboardingDone,
  resetWelcomeOnboardingDone,
} from './components/WelcomeOnboardingModal';

// Custom Dedicated Hooks
import { useTheme } from './hooks/useTheme';
import { useStudyCarousel } from './hooks/useStudyCarousel';
import { useUserAccount } from './hooks/useUserAccount';
import { useStudyData } from './hooks/useStudyData';
import { useModals } from './hooks/useModals';

// Core Eager UI Components (Practice Mode Shell)
import { Header } from './components/Header';
import { Sidebar } from './components/Sidebar';
import { QuestionCard } from './components/QuestionCard';
import { AssociatedContextPanel } from './components/AssociatedContextPanel';
import { PauseOverlay } from './components/PauseOverlay';
import { DraggableModeSwitcher } from './components/DraggableModeSwitcher';
import { InAppBrowserGuard, shouldShowInAppBrowserGuard } from './components/InAppBrowserGuard';
import { SelectionAskPopover } from './components/SelectionAskPopover';
import { hasAnyAIKey, setVoiceOnboardingDone } from './lib/aiOrchestrator';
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

// Lazy-loaded Secondary Views & Modals (Code Splitting)
const loadSRSModeView = () =>
  import('./components/SRSModeView').then((m) => ({ default: m.SRSModeView }));
const loadSimuladoView = () =>
  import('./components/SimuladoView').then((m) => ({ default: m.SimuladoView }));
const loadErrorNotebookView = () =>
  import('./components/ErrorNotebookView').then((m) => ({ default: m.ErrorNotebookView }));
const loadMetricsDashboard = () =>
  import('./components/MetricsDashboard').then((m) => ({ default: m.MetricsDashboard }));
const loadDatabaseManagerModal = () =>
  import('./components/DatabaseManagerModal').then((m) => ({ default: m.DatabaseManagerModal }));
const loadKeyboardShortcutsModal = () =>
  import('./components/KeyboardShortcutsModal').then((m) => ({ default: m.KeyboardShortcutsModal }));
const loadAppInfoModal = () =>
  import('./components/AppInfoModal').then((m) => ({ default: m.AppInfoModal }));
const loadUserAccountModal = () =>
  import('./components/UserAccountModal').then((m) => ({ default: m.UserAccountModal }));
const loadThemeKitchenSink = () =>
  import('./components/ThemeKitchenSink').then((m) => ({ default: m.ThemeKitchenSink }));
const loadXPPerformanceModal = () =>
  import('./components/XPPerformanceModal').then((m) => ({ default: m.XPPerformanceModal }));
const loadBYOKModal = () =>
  import('./components/BYOKModal').then((m) => ({ default: m.BYOKModal }));
const loadGlobalAssistantPopover = () =>
  import('./components/GlobalAssistantPopover').then((m) => ({ default: m.GlobalAssistantPopover }));
const loadAdminDebugModal = () =>
  import('./components/AdminDebugModal').then((m) => ({ default: m.AdminDebugModal }));
const loadSupportPortalPage = () =>
  import('./components/SupportPortalPage').then((m) => ({ default: m.SupportPortalPage }));
const loadWelcomeOnboardingModal = () =>
  import('./components/WelcomeOnboardingModal').then((m) => ({ default: m.WelcomeOnboardingModal }));
const loadVoiceOnboardingModal = () =>
  import('./components/VoiceOnboardingModal').then((m) => ({ default: m.VoiceOnboardingModal }));

const SRSModeView = React.lazy(loadSRSModeView);
const SimuladoView = React.lazy(loadSimuladoView);
const ErrorNotebookView = React.lazy(loadErrorNotebookView);
const MetricsDashboard = React.lazy(loadMetricsDashboard);
const DatabaseManagerModal = React.lazy(loadDatabaseManagerModal);
const KeyboardShortcutsModal = React.lazy(loadKeyboardShortcutsModal);
const AppInfoModal = React.lazy(loadAppInfoModal);
const UserAccountModal = React.lazy(loadUserAccountModal);
const ThemeKitchenSink = React.lazy(loadThemeKitchenSink);
const XPPerformanceModal = React.lazy(loadXPPerformanceModal);
const BYOKModal = React.lazy(loadBYOKModal);
const GlobalAssistantPopover = React.lazy(loadGlobalAssistantPopover);
const AdminDebugModal = React.lazy(loadAdminDebugModal);
const SupportPortalPage = React.lazy(loadSupportPortalPage);
const WelcomeOnboardingModal = React.lazy(loadWelcomeOnboardingModal);
const VoiceOnboardingModal = React.lazy(loadVoiceOnboardingModal);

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
    modeDragProgress,
    handleModeDragProgress,
    isModeTransitioning,
    isDragging,
    carouselContainerRef,
    slideRefs,
    isCarouselMode,
    pixelOffset,
    slideWidthStyle,
    trackWidthStyle,
  } = useStudyCarousel({
    isDevEnvironment,
  });

  // 3. Question Bank, Filters, Search & Progress State Hook
  const {
    databases,
    setDatabases,
    isLoadingDefaultBanks,
    defaultBanksError,
    handleRetryDefaultBanks,
    questions,
    answers,
    srsItems,
    bookmarks,
    strikes,
    stats,
    unansweredTimes,
    filters,
    setFilters,
    currentIndex,
    setCurrentIndex,
    searchEngine,
    twinMap,
    lastAnswerMap,
    filteredQuestions,
    currentQuestion,
    subjectCounts,
    statusCounts,
    errorCount,
    srsDueCount,
    activePoolQuestions,
    totalPoolUniqueQuestions,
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
  } = useStudyData({ currentMode });

  const openBYOKModalRef = React.useRef<() => void>(() => {});

  // User Account & Cloud Synchronization Hook (Progress, Databases & Encrypted Keys Vault)
  const { userAccount, setUserAccount, firebaseUserEmail } = useUserAccount({
    stats,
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

  // Foreign language option ('Inglês' | 'Espanhol') derived from active profile with migration fallback from memoriz_foreign_language_option
  const FOREIGN_LANGUAGE_STORAGE_KEY = 'memoriz_foreign_language_option';
  const legacySavedLanguageOption = React.useMemo<ForeignLanguageOption>(() => {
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
  }, []);

  const selectedLanguageOption: ForeignLanguageOption =
    userAccount?.foreign_language === 'Espanhol' || userAccount?.foreign_language === 'Inglês'
      ? userAccount.foreign_language
      : legacySavedLanguageOption || 'Inglês';

  const handleUpdateUserAccount = React.useCallback(
    (updatedAccount: UserAccount) => {
      const nextLang: ForeignLanguageOption =
        updatedAccount.foreign_language === 'Espanhol' ? 'Espanhol' : 'Inglês';
      const normalizedAccount: UserAccount = {
        ...updatedAccount,
        foreign_language: nextLang,
      };
      setUserAccount(normalizedAccount);
      LocalStorageManager.saveUserAccount(normalizedAccount);
      try {
        localStorage.setItem(FOREIGN_LANGUAGE_STORAGE_KEY, nextLang);
      } catch {
        // ignore storage restrictions
      }
      setFilters((prev) => {
        if (
          (prev.subject === 'Inglês' || prev.subject === 'Espanhol') &&
          prev.subject !== nextLang
        ) {
          return { ...prev, subject: 'all' };
        }
        return prev;
      });
    },
    [setUserAccount, setFilters]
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

  // Detect which databases contain both 'Inglês' and 'Espanhol' (via language_option or subject)
  const bilingualDatabaseIds = React.useMemo(() => {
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

  // Detect automatically if the active bank has both 'Inglês' and 'Espanhol'
  const hasForeignLanguageOption = React.useMemo(() => {
    let hasIngles = false;
    let hasEspanhol = false;
    for (const q of activePoolQuestions) {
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
  }, [activePoolQuestions]);

  const hasAnyBilingualBank = hasForeignLanguageOption || bilingualDatabaseIds.size > 0;

  const isQuestionAllowedByLanguageOption = React.useCallback(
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

  const validQuestions = React.useMemo(
    () => (hasAnyBilingualBank ? questions.filter(isQuestionAllowedByLanguageOption) : questions),
    [hasAnyBilingualBank, questions, isQuestionAllowedByLanguageOption]
  );

  const validActivePoolQuestions = React.useMemo(
    () =>
      hasAnyBilingualBank
        ? activePoolQuestions.filter(isQuestionAllowedByLanguageOption)
        : activePoolQuestions,
    [hasAnyBilingualBank, activePoolQuestions, isQuestionAllowedByLanguageOption]
  );

  const validTotalPoolUniqueQuestions = React.useMemo(
    () =>
      hasAnyBilingualBank
        ? countUniqueQuestions(validActivePoolQuestions)
        : totalPoolUniqueQuestions,
    [hasAnyBilingualBank, validActivePoolQuestions, totalPoolUniqueQuestions]
  );

  const validSearchEngine = React.useMemo(
    () => (hasAnyBilingualBank ? new FastSearchEngine(validQuestions) : searchEngine),
    [hasAnyBilingualBank, validQuestions, searchEngine]
  );

  const validFilteredQuestions = React.useMemo(() => {
    if (!hasAnyBilingualBank) return filteredQuestions;
    const indices = validSearchEngine.filter(filters, srsItems, bookmarks, lastAnswerMap);
    return indices
      .map((idx) => validQuestions[idx])
      .filter((q): q is Question => Boolean(q));
  }, [hasAnyBilingualBank, filteredQuestions, validSearchEngine, filters, srsItems, bookmarks, lastAnswerMap, validQuestions]);

  const { subjectCounts: validSubjectCounts, statusCounts: validStatusCounts } = React.useMemo(() => {
    if (!hasAnyBilingualBank) {
      return { subjectCounts, statusCounts };
    }
    return validSearchEngine.getFacetCounts(filters, srsItems, bookmarks, lastAnswerMap);
  }, [hasAnyBilingualBank, subjectCounts, statusCounts, validSearchEngine, filters, srsItems, bookmarks, lastAnswerMap]);

  const validErrorCount = React.useMemo(() => {
    if (!hasAnyBilingualBank) return errorCount;
    const wrongHashes = new Set<string>();
    for (const q of validQuestions) {
      const last = lastAnswerMap[q.sequence_id];
      if (last && !last.is_correct) {
        wrongHashes.add(getQuestionContentHash(q));
      }
    }
    return wrongHashes.size;
  }, [hasAnyBilingualBank, errorCount, validQuestions, lastAnswerMap]);

  const validSrsDueCount = React.useMemo(() => {
    if (!hasAnyBilingualBank) return srsDueCount;
    const dueHashes = new Set<string>();
    for (const q of validQuestions) {
      if (isItemDueForReview(srsItems[q.sequence_id])) {
        dueHashes.add(getQuestionContentHash(q));
      }
    }
    return dueHashes.size;
  }, [hasAnyBilingualBank, srsDueCount, validQuestions, srsItems]);

  const validStats = React.useMemo(() => {
    if (!hasAnyBilingualBank) return stats;
    const excludedLang: ForeignLanguageOption =
      selectedLanguageOption === 'Inglês' ? 'Espanhol' : 'Inglês';
    let excludedAnswered = 0;
    let excludedCorrect = 0;
    let excludedWrong = 0;

    for (const q of questions) {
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

    const nextSubjectStats = { ...(stats.subject_stats || {}) };
    delete nextSubjectStats[excludedLang];

    return {
      ...stats,
      total_answered: Math.max(0, (stats.total_answered || 0) - excludedAnswered),
      total_correct: Math.max(0, (stats.total_correct || 0) - excludedCorrect),
      total_wrong: Math.max(0, (stats.total_wrong || 0) - excludedWrong),
      subject_stats: nextSubjectStats,
    };
  }, [hasAnyBilingualBank, stats, selectedLanguageOption, questions, isQuestionAllowedByLanguageOption, answers]);

  React.useEffect(() => {
    if (currentIndex >= validFilteredQuestions.length && validFilteredQuestions.length > 0) {
      setCurrentIndex(validFilteredQuestions.length - 1);
    }
  }, [validFilteredQuestions.length, currentIndex, setCurrentIndex]);

  const validCurrentIndex =
    validFilteredQuestions.length > 0
      ? Math.min(currentIndex, validFilteredQuestions.length - 1)
      : 0;
  const validCurrentQuestion: Question | undefined = validFilteredQuestions[validCurrentIndex] ?? currentQuestion;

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

      setDatabases((prevDbs) => {
        if (prevDbs.length === 0) return prevDbs;
        const lastDb = prevDbs[prevDbs.length - 1];
        if (!lastDb || lastDb.questions.length !== preparedQuestions.length) return prevDbs;
        let didPatch = false;
        const patchedQuestions = lastDb.questions.map((q, idx) => {
          const langOpt = preparedQuestions[idx]?.metadata?.language_option;
          if (langOpt && q.metadata?.language_option !== langOpt) {
            didPatch = true;
            return {
              ...q,
              metadata: {
                ...q.metadata,
                language_option: langOpt,
              },
            };
          }
          return q;
        });
        if (!didPatch) return prevDbs;
        const updatedDbs = [
          ...prevDbs.slice(0, -1),
          { ...lastDb, questions: patchedQuestions },
        ];
        LocalStorageManager.saveDatabases(updatedDbs);
        return updatedDbs;
      });
    },
    [handleAddDatabase, prepareQuestionsWithLanguageOption, setDatabases]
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

  // 4. Modal Windows & Keyboard Shortcuts Hook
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
    isSRSTimerPaused,
    isErrorTimerPaused,
    isSimuladoTimerPaused,
  } = useModals({
    currentMode,
    onSelectMode: handleSelectMode,
    filteredQuestionsLength: validFilteredQuestions.length,
    onNavigatePrevQuestion: handlePrevQuestion,
    onNavigateNextQuestion: handleNextQuestion,
    onToggleBookmark: () => handleToggleBookmark(validCurrentQuestion),
    onAttemptOpenAdminDebug: () => attemptOpenAdminDebugRef.current(),
  });

  openBYOKModalRef.current = () => {
    setIsBYOKModalOpen(true);
  };

  const effectiveFirebaseEmail = firebaseUserEmail || auth.currentUser?.email || null;
  const isTelemetryAdmin = isTelemetryAdminUser(effectiveFirebaseEmail);
  const canOpenAdminDebug = isTelemetryAdmin || isDevEnvironment;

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
    setIsAppInfoOpen(false);
    if (typeof window !== 'undefined') {
      const targetUrl = `/report?mode=${encodeURIComponent(currentMode)}`;
      window.history.pushState({}, '', targetUrl);
      setCurrentPath('/report');
    }
  }, [currentMode, setIsAppInfoOpen]);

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

  const handleRecordSRSAnswerWithTelemetry = React.useCallback(
    (questionId: number, isCorrect: boolean, timeSpentSeconds: number) => {
      handleRecordSRSAnswer(questionId, isCorrect, timeSpentSeconds);
      void trackTelemetryEvent(
        'question_answered',
        `Fixação Q#${questionId} (${isCorrect ? 'acerto' : 'erro'})`
      );
    },
    [handleRecordSRSAnswer]
  );

  const handleRecordSimuladoWithTelemetry = React.useCallback(
    (
      result: { questionId: number; selectedLetter: string; isCorrect: boolean; timeSpentSeconds: number }[],
      totalDurationSeconds: number
    ) => {
      handleRecordSimuladoResult(result, totalDurationSeconds);
      const correctCount = result.filter((r) => r.isCorrect).length;
      void trackTelemetryEvent('simulado_completed', `Simulado (${correctCount}/${result.length})`);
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
      const storageKey = 'silenon_google_nudge_milestone_v1';
      const lastPrompted = Number(localStorage.getItem(storageKey) || '0');
      if (lastPrompted !== answered) {
        localStorage.setItem(storageKey, String(answered));
        setShowGoogleNudge(true);
      }
    } catch {
      setShowGoogleNudge(true);
    }
  }, [userAccount.provider, validStats.total_answered, isSimuladoActive]);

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
        window.setTimeout(() => {
          setZipImportBanner((curr) => (curr?.status === 'success' ? null : curr));
        }, 4500);
      } catch (err: any) {
        const msg = err?.message || 'Não foi possível importar o pacote .zip.';
        recordAppHealthIssue('zip', `Falha ao abrir .zip compartilhado (${file.name})`, err?.stack || msg);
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
            } catch (err: any) {
              recordAppHealthIssue('zip', 'Erro ao ler arquivo aberto via File Handler', err?.message || String(err));
            }
          }
        })();
      });
    }

    return () => {
      cancelled = true;
    };
  }, []);

  // Synchronize sliding window media cache in Practice Mode
  React.useEffect(() => {
    if (currentMode === 'practice' && validFilteredQuestions.length > 0) {
      syncWindow(validFilteredQuestions, validCurrentIndex);
    }
  }, [currentMode, validFilteredQuestions, validCurrentIndex]);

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
      loadErrorNotebookView,
      loadMetricsDashboard,
      loadSRSModeView,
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
    const todayKey = new Date().toISOString().slice(0, 10);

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
    let startTimerId: number | null = null;
    let idleId: number | null = null;
    let toastTimerId: number | null = null;

    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    const runSilentCatalogSync = async () => {
      if (cancelled) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

      try {
        const { fetchHubCatalog, extractFilenameFromUrl } = await import('./lib/hubCatalog');
        const catalogItems = await fetchHubCatalog();
        if (cancelled) return;

        try {
          localStorage.setItem(CATALOG_SYNC_DATE_KEY, todayKey);
        } catch {
          // Ignore storage write restrictions
        }

        const installedDatabases = LocalStorageManager.getDatabases();
        if (installedDatabases.length === 0 || catalogItems.length === 0) return;

        const updatedNames: string[] = [];

        for (const db of installedDatabases) {
          if (cancelled) return;
          if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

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
            const response = await fetch(matchedItem.zipUrl, { cache: 'no-cache' });
            if (!response.ok) continue;

            const contentType = response.headers.get('content-type') || '';
            if (contentType.toLowerCase().includes('text/html')) continue;

            const blob = await response.blob();
            if (cancelled) return;

            const filename = extractFilenameFromUrl(matchedItem.zipUrl);
            const file = new File([blob], filename, {
              type: blob.type || 'application/zip',
            });

            const { importQuestionBankFromZip } = await import('./lib/zipBankImporter');
            const imported = await importQuestionBankFromZip(file);
            if (cancelled) return;

            const preparedQuestions = prepareQuestionsWithLanguageOptionRef.current(imported.questions);
            handleUpdateDatabaseFromCatalogRef.current(db.id, {
              questions: preparedQuestions,
              catalog_version: matchedItem.version,
              filename,
              name: db.name || matchedItem.title || imported.name,
            });
            updatedNames.push(db.name || matchedItem.title || imported.name);
          } catch {
            // Ignora falha individual de rede ou leitura silenciosamente
          }
        }

        if (updatedNames.length > 0 && !cancelled) {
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
      if (cancelled) return;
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
    );
  }

  return (
    <div className="fixed inset-0 h-[100dvh] w-full overflow-hidden flex flex-col">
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
        srsDueCount={validSrsDueCount}
        isSidebarOpen={isSidebarOpen}
        onToggleSidebar={() => setIsSidebarOpen(open => !open)}
        filters={filters}
        currentQuestionIndex={validCurrentIndex}
        totalQuestions={validFilteredQuestions.length}
        isPaused={isPaused}
        onTogglePause={() => setIsPaused(p => !p)}
        userAccount={userAccount}
        onOpenAccountModal={() => setIsUserAccountModalOpen(true)}
        isDevUser={isDevUser}
        modeDragProgress={modeDragProgress}
        onModeDragProgress={handleModeDragProgress}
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
                        <div className="theme-card border border-border rounded-xl p-10 text-center space-y-3 shadow-xs">
                          <div className="w-12 h-12 bg-surface-subtle text-accent border border-border rounded-lg flex items-center justify-center mx-auto">
                            <Loader2 className="w-6 h-6 animate-spin" />
                          </div>
                          <h3 className="font-semibold text-base text-primary theme-text-primary">
                            Carregando bancos iniciais...
                          </h3>
                          <p className="text-xs text-muted theme-text-muted max-w-sm mx-auto">
                            Importando as provas do ENEM 2023, ENEM 2024 e ENEM 2025 para seu dispositivo.
                          </p>
                        </div>
                      ) : defaultBanksError && databases.length === 0 ? (
                        <div className="theme-card border border-border rounded-xl p-10 text-center space-y-3 shadow-xs">
                          <div className="w-12 h-12 bg-danger-bg text-danger border border-danger-border rounded-lg flex items-center justify-center mx-auto text-xl font-bold">
                            !
                          </div>
                          <h3 className="font-semibold text-base text-primary theme-text-primary">
                            Erro ao carregar bancos padrão
                          </h3>
                          <p className="text-xs text-muted theme-text-muted max-w-sm mx-auto">
                            {defaultBanksError}
                          </p>
                          <button
                            onClick={() => void handleRetryDefaultBanks()}
                            className="px-4 py-2 theme-btn-accent font-medium rounded-lg text-xs transition-colors cursor-pointer"
                          >
                            Tentar Novamente
                          </button>
                        </div>
                      ) : validFilteredQuestions.length === 0 ? (
                        <div className="theme-card border border-border rounded-xl p-10 text-center space-y-3 shadow-xs">
                          <div className="w-12 h-12 bg-surface-subtle text-muted border border-border rounded-lg flex items-center justify-center mx-auto text-xl font-bold">
                            ∅
                          </div>
                          <h3 className="font-semibold text-base text-primary theme-text-primary">
                            Nenhuma questão encontrada
                          </h3>
                          <p className="text-xs text-muted theme-text-muted max-w-sm mx-auto">
                            Nenhum registro corresponde aos filtros selecionados.
                          </p>
                          <button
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
                            className="px-4 py-2 theme-btn-accent font-medium rounded-lg text-xs transition-colors cursor-pointer"
                          >
                            Restaurar Todos os Filtros
                          </button>
                        </div>
                      ) : validCurrentQuestion ? (
                        <div className="space-y-3 w-full">
                          {/* Compact Practice Blind Mode Status Banner (only shown when active or summary is visible) */}
                          {(isBlindMode || blindSummaryBanner) && (
                            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-surface border border-border text-xs">
                              {isBlindMode ? (
                                <>
                                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-accent">
                                    <EyeOff className="w-3.5 h-3.5 shrink-0" />
                                    <span>Modo Ocultar gabarito ativo</span>
                                  </span>
                                  <div className="flex items-center gap-2 ml-auto">
                                    <span className="text-[11px] text-secondary font-medium tabular-nums">
                                      {Object.keys(blindAnswers).length === 0
                                        ? 'Marque suas escolhas para revelar ao final'
                                        : `${Object.keys(blindAnswers).length} ${
                                            Object.keys(blindAnswers).length === 1
                                              ? 'questão marcada'
                                              : 'questões marcadas'
                                          }`}
                                    </span>
                                    {Object.keys(blindAnswers).length > 0 && (
                                      <button
                                        type="button"
                                        onClick={handleFinalizeBlindMode}
                                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg theme-btn-accent text-[11px] font-semibold cursor-pointer shadow-xs transition-opacity hover:opacity-95"
                                      >
                                        <Check className="w-3.5 h-3.5" />
                                        <span>Finalizar e revelar gabarito</span>
                                      </button>
                                    )}
                                  </div>
                                </>
                              ) : blindSummaryBanner ? (
                                <div className="flex items-center justify-between gap-2 w-full text-[11px] text-success font-semibold">
                                  <span>
                                    Gabarito revelado: {blindSummaryBanner.correct}/
                                    {blindSummaryBanner.total} acertos (+{blindSummaryBanner.earnedXP} XP)
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => setBlindSummaryBanner(null)}
                                    className="p-0.5 rounded-md text-muted hover:text-primary hover:bg-surface-hover transition-colors cursor-pointer"
                                    aria-label="Fechar resumo"
                                  >
                                    <X className="w-3.5 h-3.5" />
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

                  {/* SLIDE 1: MODO SRS REPETIÇÃO ESPAÇADA */}
                  <div
                    ref={(el) => {
                      slideRefs.current[1] = el;
                    }}
                    className="shrink-0 h-full overflow-y-auto overflow-x-hidden overscroll-y-contain pb-24 lg:pb-8 bg-canvas theme-bg-canvas px-4 sm:px-6 lg:px-8 pt-3 sm:pt-4"
                    style={{
                      width: slideWidthStyle,
                      minWidth: slideWidthStyle,
                      maxWidth: slideWidthStyle,
                      flexShrink: 0,
                      boxSizing: 'border-box',
                      contentVisibility:
                        currentMode === 'srs' || isDragging || isModeTransitioning
                          ? 'visible'
                          : 'auto',
                    }}
                  >
                    <div className="max-w-7xl mx-auto w-full">
                      {(shouldMountSecondarySlides || currentMode === 'srs') && (
                        <React.Suspense fallback={null}>
                          <SRSModeView
                            questions={validQuestions}
                            srsItems={srsItems}
                            isPaused={isSRSTimerPaused}
                            onSaveSRS={handleSaveSRSFromView}
                            onRecordAnswer={handleRecordSRSAnswerWithTelemetry}
                            streakDays={validStats.streak_days}
                            onExit={() => handleSelectMode('practice')}
                          />
                        </React.Suspense>
                      )}
                    </div>
                  </div>

                  {/* SLIDE 2: CADERNO DE ERROS AUTOMÁTICO */}
                  <div
                    ref={(el) => {
                      slideRefs.current[2] = el;
                    }}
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
                          <ErrorNotebookView
                            questions={validQuestions}
                            lastAnswers={lastAnswerMap}
                            onStartPracticeQuestion={(q) => {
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
                              const targetHash = getQuestionContentHash(q);
                              const idx = validFilteredQuestions.findIndex(
                                (item) =>
                                  item.sequence_id === q.sequence_id ||
                                  getQuestionContentHash(item) === targetHash
                              );
                              setCurrentIndex(idx >= 0 ? idx : 0);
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
                              !modeDragProgress?.isDragging &&
                              !isModeTransitioning
                            }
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
                            lastAnswers={answers}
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
                            onResetProgress={handleResetAllProgress}
                          />
                        </React.Suspense>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          }

          if (currentMode === 'kitchen_sink') {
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

      {/* Lazy Modals & Popovers wrapped in Suspense */}
      <React.Suspense fallback={null}>
        {isDatabaseManagerOpen && (
          <DatabaseManagerModal
            isOpen={isDatabaseManagerOpen}
            onClose={() => setIsDatabaseManagerOpen(false)}
            databases={databases}
            activeDatabaseId={filters.database_id}
            onSelectDatabase={handleSelectDatabase}
            onAddDatabase={handleAddDatabaseWithLanguageOption}
            onRenameDatabase={handleRenameDatabase}
            onDeleteDatabase={handleDeleteDatabase}
            onRestoreDefault={handleRestoreDefaultDatabases}
            onRestoreBackupSuccess={() => {
              setDatabases(LocalStorageManager.getDatabases());
              setCurrentIndex(0);
            }}
          />
        )}

        {isShortcutsOpen && (
          <KeyboardShortcutsModal
            isOpen={isShortcutsOpen}
            onClose={() => setIsShortcutsOpen(false)}
          />
        )}

        {isAppInfoOpen && (
          <AppInfoModal
            isOpen={isAppInfoOpen}
            onClose={() => setIsAppInfoOpen(false)}
            totalQuestions={validQuestions.length}
            currentMode={currentMode}
            isDevUser={isDevUser}
            onOpenDatabaseManager={() => setIsDatabaseManagerOpen(true)}
            onOpenShortcuts={() => setIsShortcutsOpen(true)}
            onOpenBYOKModal={() => setIsBYOKModalOpen(true)}
            onOpenAccountModal={() => setIsUserAccountModalOpen(true)}
            onAttemptOpenAdminDebug={handleAttemptOpenAdminDebug}
            onNavigateToReport={handleNavigateToReport}
            onOpenWelcomeOnboarding={() => setIsWelcomeOnboardingOpen(true)}
            onOpenKitchenSink={() => {
              setIsAppInfoOpen(false);
              handleSelectMode('kitchen_sink');
            }}
          />
        )}

        {isWelcomeOnboardingOpen && !isInAppGuardVisible && (
          <WelcomeOnboardingModal
            isOpen={isWelcomeOnboardingOpen && !isInAppGuardVisible}
            onClose={() => setIsWelcomeOnboardingOpen(false)}
            profileId={userAccount.id}
            theme={theme}
            onSelectTheme={handleToggleTheme}
            dailyGoalXP={validStats.daily_goal_xp}
            onUpdateDailyGoalXP={handleUpdateDailyGoalXP}
            foreignLanguage={selectedLanguageOption}
            onSelectForeignLanguage={(lang) =>
              handleUpdateUserAccount({ ...userAccount, foreign_language: lang })
            }
            databasesCount={databases.length}
            totalQuestions={validQuestions.length}
            onOpenDatabaseManager={() => setIsDatabaseManagerOpen(true)}
            userAccount={userAccount}
            onOpenAccountModal={() => setIsUserAccountModalOpen(true)}
          />
        )}

        {isDebugVoiceOnboardingOpen && (
          <VoiceOnboardingModal
            isOpen={isDebugVoiceOnboardingOpen}
            onClose={() => setIsDebugVoiceOnboardingOpen(false)}
            onAuthorized={() => setIsDebugVoiceOnboardingOpen(false)}
          />
        )}

        {isUserAccountModalOpen && (
          <UserAccountModal
            isOpen={isUserAccountModalOpen}
            onClose={() => setIsUserAccountModalOpen(false)}
            account={userAccount}
            onUpdateAccount={handleUpdateUserAccount}
            stats={validStats}
            onNavigateToMetrics={() => handleSelectMode('metrics')}
            onDatabasesUpdated={(mergedDbs) => setDatabases(mergedDbs)}
            onOpenBYOKModal={() => setIsBYOKModalOpen(true)}
            onProfileChanged={reloadStudyProgress}
          />
        )}

        {isXPPerformanceOpen && (
          <XPPerformanceModal
            isOpen={isXPPerformanceOpen}
            onClose={() => setIsXPPerformanceOpen(false)}
            stats={validStats}
            onUpdateGoal={handleUpdateDailyGoalXP}
          />
        )}

        {isBYOKModalOpen && (
          <BYOKModal
            isOpen={isBYOKModalOpen}
            onClose={() => setIsBYOKModalOpen(false)}
          />
        )}

        {(shouldMountSecondarySlides || isGlobalAssistantOpen) && (
          <GlobalAssistantPopover
            isOpen={isGlobalAssistantOpen}
            onClose={() => setIsGlobalAssistantOpen(false)}
            onOpenBYOKModal={() => setIsBYOKModalOpen(true)}
            stats={validStats}
            answers={answers}
            questions={validQuestions}
            currentQuestion={validCurrentQuestion}
            unansweredTimes={unansweredTimes}
            lastViewedQuestionId={lastViewedQuestionId}
            pendingQuote={pendingStriveQuote}
            onConsumePendingQuote={() => setPendingStriveQuote(null)}
          />
        )}

        {isAdminDebugOpen && canOpenAdminDebug && (
          <AdminDebugModal
            isOpen={isAdminDebugOpen}
            onClose={() => setIsAdminDebugOpen(false)}
            userEmail={effectiveFirebaseEmail}
            isDevEnvironment={isDevEnvironment}
            activeProfileId={userAccount.id}
            activeProfileName={userAccount.name}
            onInvokeWelcomeOnboarding={() => setIsWelcomeOnboardingOpen(true)}
            onInvokeVoiceOnboarding={() => setIsDebugVoiceOnboardingOpen(true)}
            onInvokeKitchenSink={() => handleSelectMode('kitchen_sink')}
            onInvokeGoogleNudge={() => {
              setShowGoogleNudge(true);
              setForceGoogleNudgePreview(true);
            }}
            onInvokeReportPortal={handleNavigateToReport}
            onResetCurrentProfileOnboardingFlags={() => {
              resetWelcomeOnboardingDone(userAccount.id);
              setVoiceOnboardingDone(false);
            }}
          />
        )}
      </React.Suspense>

      {/* Discreet Non-Blocking Google Login Nudge (never shown during active Simulado, clear of voice mic button) */}
      {(forceGoogleNudgePreview || (showGoogleNudge && !isSimuladoActive && userAccount.provider !== 'google')) && (
        <div
          role="status"
          className="fixed bottom-24 lg:bottom-24 right-3 sm:right-5 z-30 max-w-xs sm:max-w-sm p-3.5 rounded-2xl bg-surface border border-border shadow-xl flex flex-col gap-2.5 animate-in fade-in duration-200"
        >
          <div className="space-y-1">
            <div className="text-xs font-bold text-primary">
              Salve seu progresso na nuvem
            </div>
            <p className="text-[11px] text-secondary leading-relaxed">
              Conecte sua conta Google para sincronizar seus bancos, erros e ofensiva entre aparelhos.
            </p>
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setShowGoogleNudge(false);
                setForceGoogleNudgePreview(false);
              }}
              className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-muted hover:text-primary hover:bg-surface-hover transition-colors cursor-pointer"
            >
              Agora não
            </button>
            <button
              type="button"
              onClick={() => {
                setShowGoogleNudge(false);
                setForceGoogleNudgePreview(false);
                setIsUserAccountModalOpen(true);
              }}
              className="px-3 py-1.5 rounded-lg text-[11px] font-semibold theme-btn-accent cursor-pointer transition-opacity hover:opacity-90"
            >
              Conectar Google
            </button>
          </div>
        </div>
      )}

      {/* PWA Shared / Opened .zip Status Toast */}
      {zipImportBanner && (
        <div
          role="status"
          className={`fixed bottom-20 lg:bottom-5 left-3 sm:left-5 z-30 max-w-xs sm:max-w-sm px-3.5 py-2.5 rounded-2xl border shadow-xl flex items-center justify-between gap-3 text-xs ${
            zipImportBanner.status === 'error'
              ? 'bg-danger-bg text-danger border-danger-border'
              : zipImportBanner.status === 'success'
              ? 'bg-success-bg text-success border-success-border'
              : 'bg-surface text-primary border-border'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {zipImportBanner.status === 'loading' && (
              <Loader2 className="w-4 h-4 shrink-0 animate-spin text-accent" />
            )}
            <span className="font-medium truncate">{zipImportBanner.message}</span>
          </div>
          {zipImportBanner.status !== 'loading' && (
            <button
              type="button"
              onClick={() => setZipImportBanner(null)}
              className="text-[11px] font-bold opacity-80 hover:opacity-100 cursor-pointer shrink-0"
            >
              Fechar
            </button>
          )}
        </div>
      )}

      {/* Silent Catalog Auto-Update Toast */}
      {catalogUpdateToast && !zipImportBanner && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 lg:bottom-5 left-3 sm:left-5 z-30 max-w-xs sm:max-w-sm px-3.5 py-2.5 rounded-2xl border shadow-xl flex items-center justify-between gap-3 text-xs bg-surface/95 text-primary border-border animate-in fade-in slide-in-from-bottom-2 duration-150"
        >
          <div className="flex items-center gap-2 min-w-0">
            <Check className="w-3.5 h-3.5 shrink-0 text-success" />
            <span className="font-medium truncate">{catalogUpdateToast}</span>
          </div>
          <button
            type="button"
            onClick={() => setCatalogUpdateToast(null)}
            className="p-0.5 text-muted hover:text-primary cursor-pointer shrink-0"
            aria-label="Fechar aviso"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Floating Selection Ask Strive Popover */}
      <SelectionAskPopover
        onAskStrive={(selectedText) => {
          setPendingStriveQuote({ text: selectedText, timestamp: Date.now() });
          setIsGlobalAssistantOpen(true);
        }}
      />

      {/* In-App Browser (WebView) Guard */}
      <InAppBrowserGuard onVisibilityChange={setIsInAppGuardVisible} />

      {/* Full-Screen Blur Pause Overlay */}
      <PauseOverlay
        isOpen={isPaused}
        onResume={() => setIsPaused(false)}
      />

      {/* Mobile Floating Bottom Mode Switcher Bar (< lg / compact style, landscape-safe) */}
      <nav 
        aria-label="Navegação de modos de estudo"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-transparent pointer-events-none pb-[max(0.75rem,env(safe-area-inset-bottom))] [@media(max-height:500px)]:pb-1.5 px-3 select-none flex justify-center"
      >
        <div
          onPointerDown={() => setShouldMountSecondarySlides(true)}
          className="w-full max-w-md pointer-events-auto rounded-2xl shadow-xl bg-surface/95 border border-border [@media(max-height:500px)]:scale-[0.94] [@media(max-height:500px)]:origin-bottom"
        >
          <DraggableModeSwitcher
            variant="bottom-bar"
            currentMode={currentMode}
            onSelectMode={handleSelectMode}
            srsDueCount={validSrsDueCount}
            errorCount={validErrorCount}
            dragProgress={modeDragProgress}
            onDragProgress={handleModeDragProgress}
          />
        </div>
      </nav>
    </div>
  );
}
