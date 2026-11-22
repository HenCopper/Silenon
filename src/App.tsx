/**
 * Memoriz - High Performance Offline Learning & Question Bank Application
 * Minimalist AI Studio Interface with Collapsible Sidebar & Fast Inverted Index
 */

import React from 'react';
import { Loader2 } from 'lucide-react';
import { LocalStorageManager } from './lib/storage';
import { getQuestionContentHash } from './lib/duplicateEngine';
import { applyThemeToDOM } from './hooks/useTheme';
import { StudyMode } from './types/question';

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
import { CarouselDiagnosticOverlay } from './components/CarouselDiagnosticOverlay';
import { DraggableModeSwitcher } from './components/DraggableModeSwitcher';
import { InAppBrowserGuard } from './components/InAppBrowserGuard';
import { SelectionAskPopover } from './components/SelectionAskPopover';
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
import { importQuestionBankFromZip } from './lib/zipBankImporter';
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
    rightVeilRef,
    slideRefs,
    containerWidth,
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

  const scrollPracticeSlideToTop = React.useCallback(() => {
    slideRefs.current[0]?.scrollTo({ top: 0, behavior: 'smooth' });
  }, [slideRefs]);

  const handlePrevQuestion = React.useCallback(() => {
    setCurrentIndex(i => Math.max(0, i - 1));
    scrollPracticeSlideToTop();
  }, [setCurrentIndex, scrollPracticeSlideToTop]);

  const handleNextQuestion = React.useCallback(() => {
    setCurrentIndex(i => Math.min(filteredQuestions.length - 1, i + 1));
    scrollPracticeSlideToTop();
  }, [setCurrentIndex, filteredQuestions.length, scrollPracticeSlideToTop]);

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
    filteredQuestionsLength: filteredQuestions.length,
    onNavigatePrevQuestion: handlePrevQuestion,
    onNavigateNextQuestion: handleNextQuestion,
    onToggleBookmark: () => handleToggleBookmark(),
    onAttemptOpenAdminDebug: () => attemptOpenAdminDebugRef.current(),
  });

  // 5. User Account & Cloud Synchronization Hook (Progress, Databases & Encrypted Keys Vault)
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
      setIsBYOKModalOpen(true);
    },
  });

  const effectiveFirebaseEmail = firebaseUserEmail || auth.currentUser?.email || null;
  const isTelemetryAdmin = isTelemetryAdminUser(effectiveFirebaseEmail);

  const handleAttemptOpenAdminDebug = React.useCallback(() => {
    const emailNow = firebaseUserEmail || auth.currentUser?.email || null;
    if (!isTelemetryAdminUser(emailNow)) return;
    setIsAppInfoOpen(false);
    setIsAdminDebugOpen((prev) => !prev);
  }, [firebaseUserEmail, setIsAppInfoOpen, setIsAdminDebugOpen]);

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

  // Telemetry-wrapped study action handlers
  const handleAnswerWithTelemetry = React.useCallback(
    (questionId: number, selectedLetter: string, timeSpentSeconds: number) => {
      handleAnswer(questionId, selectedLetter, timeSpentSeconds);
      void trackTelemetryEvent('question_answered', `Q#${questionId} (${selectedLetter})`);
    },
    [handleAnswer]
  );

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
    const answered = stats.total_answered || 0;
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
  }, [userAccount.provider, stats.total_answered, isSimuladoActive]);

  // PWA Share Target (/share-zip-target -> Cache -> ?shared_zip=1) & File Handlers (launchQueue)
  const [zipImportBanner, setZipImportBanner] = React.useState<{
    status: 'loading' | 'success' | 'error';
    message: string;
  } | null>(null);

  const handleAddDatabaseRef = React.useRef(handleAddDatabase);
  handleAddDatabaseRef.current = handleAddDatabase;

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
    if (currentMode === 'practice' && filteredQuestions.length > 0) {
      syncWindow(filteredQuestions, currentIndex);
    }
  }, [currentMode, filteredQuestions, currentIndex]);

  // Pre-mount loading tips stock sync, next-tip staging & silent AI replenishment
  const prevTipStateRef = React.useRef<{ profileId: string; errorSignature: string } | null>(null);
  React.useEffect(() => {
    if (isLoadingDefaultBanks) return;

    const profileId = userAccount.id || 'user_main';
    const isInitialRun = prevTipStateRef.current === null;
    const profileChanged = !isInitialRun && prevTipStateRef.current?.profileId !== profileId;

    const { errorSignature } = syncLoadingTipSession({
      profileId,
      questions,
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
        questions,
        answers,
        activeDatabaseId: filters.database_id,
        triggerReason,
      });
    }, isInitialRun ? 1400 : 300);

    return () => window.clearTimeout(timerId);
  }, [isLoadingDefaultBanks, userAccount.id, questions, answers, filters.database_id]);

  // Idle Prefetching of primary secondary chunks after Practice Mode mounts
  const [shouldMountSecondarySlides, setShouldMountSecondarySlides] = React.useState(false);

  React.useEffect(() => {
    if (currentMode !== 'practice' || isDragging || isModeTransitioning) {
      setShouldMountSecondarySlides(true);
    }
  }, [currentMode, isDragging, isModeTransitioning]);

  React.useEffect(() => {
    const prefetchChunks = () => {
      void loadGlobalAssistantPopover();
      void loadDatabaseManagerModal();
      void loadSimuladoView();
      void loadMetricsDashboard();
      void loadSRSModeView();
      void loadErrorNotebookView();
      setShouldMountSecondarySlides(true);
    };

    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    if (typeof win.requestIdleCallback === 'function') {
      const idleId = win.requestIdleCallback(prefetchChunks, { timeout: 1500 });
      return () => {
        if (typeof win.cancelIdleCallback === 'function') {
          win.cancelIdleCallback(idleId);
        }
      };
    }

    const timerId = window.setTimeout(prefetchChunks, 1200);
    return () => window.clearTimeout(timerId);
  }, []);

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
        stats={stats}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        onOpenShortcuts={() => setIsShortcutsOpen(true)}
        onOpenDatabaseManager={() => setIsDatabaseManagerOpen(true)}
        onOpenAppInfo={() => setIsAppInfoOpen(true)}
        onOpenXPPerformance={() => setIsXPPerformanceOpen(true)}
        errorCount={errorCount}
        srsDueCount={srsDueCount}
        isSidebarOpen={isSidebarOpen}
        onToggleSidebar={() => setIsSidebarOpen(open => !open)}
        filters={filters}
        currentQuestionIndex={currentIndex}
        totalQuestions={filteredQuestions.length}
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
        stats={stats}
        errorCount={errorCount}
        srsDueCount={srsDueCount}
        onOpenShortcuts={() => setIsShortcutsOpen(true)}
        onOpenDatabaseManager={() => setIsDatabaseManagerOpen(true)}
        onOpenAppInfo={() => setIsAppInfoOpen(true)}
        onOpenXPPerformance={() => setIsXPPerformanceOpen(true)}
        userAccount={userAccount}
        onOpenAccountModal={() => setIsUserAccountModalOpen(true)}
        isDevUser={isDevUser}
        filters={filters}
        onChangeFilters={setFilters}
        subjects={searchEngine.subjects}
        examBoards={searchEngine.examBoards}
        years={searchEngine.years}
        topics={searchEngine.topics}
        subjectCounts={subjectCounts}
        statusCounts={statusCounts}
        totalFiltered={filteredQuestions.length}
        totalAll={totalPoolUniqueQuestions}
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
                    }}
                  >
                    <div
                      className={
                        currentQuestion?.associated_context?.has_associated_context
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
                      ) : filteredQuestions.length === 0 ? (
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
                      ) : currentQuestion ? (
                        <div
                          className={
                            currentQuestion.associated_context?.has_associated_context
                              ? 'grid grid-cols-1 lg:grid-cols-12 gap-5 w-full items-start'
                              : 'w-full'
                          }
                        >
                          {/* Left Split: Texto de Apoio com altura livre e rolagem natural junto com o slide */}
                          {currentQuestion.associated_context?.has_associated_context && (
                            <div className="lg:col-span-5 w-full">
                              <AssociatedContextPanel
                                context={currentQuestion.associated_context}
                              />
                            </div>
                          )}

                          {/* Right Split: Question Card & Resolutions */}
                          <div
                            className={
                              currentQuestion.associated_context?.has_associated_context
                                ? 'lg:col-span-7 w-full'
                                : 'w-full'
                            }
                          >
                            <QuestionCard
                              key={userAccount.id}
                              question={currentQuestion}
                              currentIndex={currentIndex}
                              totalFiltered={filteredQuestions.length}
                              onPrev={handlePrevQuestion}
                              onNext={handleNextQuestion}
                              onAnswer={handleAnswerWithTelemetry}
                              lastAnswer={lastAnswerMap[currentQuestion.sequence_id]}
                              srsItem={srsItems[currentQuestion.sequence_id]}
                              onRateSRS={handleRateSRS}
                              isBookmarked={!!bookmarks[currentQuestion.sequence_id]}
                              bookmarkData={bookmarks[currentQuestion.sequence_id]}
                              onToggleBookmark={handleToggleBookmark}
                              onSaveNote={handleSaveNote}
                              strikes={strikes[currentQuestion.sequence_id] || []}
                              onToggleStrike={handleToggleStrike}
                              onSetStrikes={handleSetStrikes}
                              isPaused={isPracticeTimerPaused}
                              initialElapsedSeconds={
                                unansweredTimes[currentQuestion.sequence_id] || 0
                              }
                              onUpdateElapsedSeconds={(secs) => {
                                handleUpdateElapsedSeconds(currentQuestion.sequence_id, secs);
                              }}
                              onOpenAIAssistant={() => setIsBYOKModalOpen(true)}
                            />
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
                    }}
                  >
                    <div className="max-w-7xl mx-auto w-full">
                      {(shouldMountSecondarySlides || currentMode === 'srs') && (
                        <React.Suspense fallback={null}>
                          <SRSModeView
                            questions={questions}
                            srsItems={srsItems}
                            isPaused={isSRSTimerPaused}
                            onSaveSRS={handleSaveSRSFromView}
                            onRecordAnswer={handleRecordSRSAnswerWithTelemetry}
                            streakDays={stats.streak_days}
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
                    }}
                  >
                    <div className="max-w-7xl mx-auto w-full">
                      {(shouldMountSecondarySlides || currentMode === 'error_notebook') && (
                        <React.Suspense fallback={null}>
                          <ErrorNotebookView
                            questions={questions}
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
                              const idx = filteredQuestions.findIndex(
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
                    }}
                  >
                    <div className="max-w-7xl mx-auto w-full">
                      {(shouldMountSecondarySlides || currentMode === 'simulado') && (
                        <React.Suspense fallback={null}>
                          <SimuladoView
                            questions={activePoolQuestions}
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
                    }}
                  >
                    <div className="max-w-7xl mx-auto w-full">
                      {(shouldMountSecondarySlides || currentMode === 'metrics') && (
                        <React.Suspense fallback={null}>
                          <MetricsDashboard
                            stats={stats}
                            questions={questions}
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
            onAddDatabase={handleAddDatabase}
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
            totalQuestions={questions.length}
            currentMode={currentMode}
            isDevUser={isDevUser}
            onOpenDatabaseManager={() => setIsDatabaseManagerOpen(true)}
            onOpenShortcuts={() => setIsShortcutsOpen(true)}
            onOpenBYOKModal={() => setIsBYOKModalOpen(true)}
            onOpenAccountModal={() => setIsUserAccountModalOpen(true)}
            onAttemptOpenAdminDebug={handleAttemptOpenAdminDebug}
            onNavigateToReport={handleNavigateToReport}
            onOpenKitchenSink={() => {
              setIsAppInfoOpen(false);
              handleSelectMode('kitchen_sink');
            }}
          />
        )}

        {isUserAccountModalOpen && (
          <UserAccountModal
            isOpen={isUserAccountModalOpen}
            onClose={() => setIsUserAccountModalOpen(false)}
            account={userAccount}
            onUpdateAccount={setUserAccount}
            stats={stats}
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
            stats={stats}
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
            stats={stats}
            answers={answers}
            questions={questions}
            currentQuestion={currentQuestion}
            pendingQuote={pendingStriveQuote}
            onConsumePendingQuote={() => setPendingStriveQuote(null)}
          />
        )}

        {isAdminDebugOpen && isTelemetryAdmin && (
          <AdminDebugModal
            isOpen={isAdminDebugOpen}
            onClose={() => setIsAdminDebugOpen(false)}
            userEmail={effectiveFirebaseEmail}
          />
        )}
      </React.Suspense>

      {/* Discreet Non-Blocking Google Login Nudge (never shown during active Simulado, clear of voice mic button) */}
      {showGoogleNudge && !isSimuladoActive && userAccount.provider !== 'google' && (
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
              onClick={() => setShowGoogleNudge(false)}
              className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-muted hover:text-primary hover:bg-surface-hover transition-colors cursor-pointer"
            >
              Agora não
            </button>
            <button
              type="button"
              onClick={() => {
                setShowGoogleNudge(false);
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

      {/* Floating Selection Ask Strive Popover */}
      <SelectionAskPopover
        onAskStrive={(selectedText) => {
          setPendingStriveQuote({ text: selectedText, timestamp: Date.now() });
          setIsGlobalAssistantOpen(true);
        }}
      />

      {/* In-App Browser (WebView) Guard */}
      <InAppBrowserGuard />

      {/* Full-Screen Blur Pause Overlay */}
      <PauseOverlay
        isOpen={isPaused}
        onResume={() => setIsPaused(false)}
      />

      {/* Mobile Floating Bottom Mode Switcher Bar (< lg / compact style) */}
      <nav 
        aria-label="Navegação de modos de estudo"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-transparent pointer-events-none pb-[max(0.75rem,env(safe-area-inset-bottom))] px-3 select-none flex justify-center"
      >
        <div className="w-full max-w-md pointer-events-auto rounded-2xl shadow-xl bg-surface/90 backdrop-blur-xl border border-border">
          <DraggableModeSwitcher
            variant="bottom-bar"
            currentMode={currentMode}
            onSelectMode={handleSelectMode}
            srsDueCount={srsDueCount}
            errorCount={errorCount}
            dragProgress={modeDragProgress}
            onDragProgress={handleModeDragProgress}
          />
        </div>
      </nav>

      {/* Real-time Carousel Diagnostic Tooling & Overlay (Oculto por padrão; ativado apenas com parâmetro explícito ?diag=1) */}
      {isDevEnvironment && typeof window !== 'undefined' && window.location.search.includes('diag=1') && (
        <CarouselDiagnosticOverlay
          containerWidth={containerWidth}
          carouselContainerRef={carouselContainerRef}
          slideRefs={slideRefs}
          rightVeilRef={rightVeilRef}
          currentMode={currentMode}
        />
      )}
    </div>
  );
}
