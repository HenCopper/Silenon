import React from 'react';
import { Check, Loader2, X } from 'lucide-react';
import {
  ForeignLanguageOption,
  Question,
  QuestionDatabase,
  StudyMode,
  ThemeMode,
  UserAccount,
  UserAnswerRecord,
  UserStatistics,
} from '../types/question';
import { LocalStorageManager } from '../lib/storage';
import { setVoiceOnboardingDone } from '../lib/aiOrchestrator';
import {
  WelcomeOnboardingModal,
  resetWelcomeOnboardingDone,
} from './WelcomeOnboardingModal';
import { SelectionAskPopover } from './SelectionAskPopover';
import { InAppBrowserGuard } from './InAppBrowserGuard';
import { PauseOverlay } from './PauseOverlay';

// Lazy-loaded Modals (Code Splitting)
export const loadDatabaseManagerModal = () =>
  import('./DatabaseManagerModal').then((m) => ({ default: m.DatabaseManagerModal }));
export const loadGlobalAssistantPopover = () =>
  import('./GlobalAssistantPopover').then((m) => ({ default: m.GlobalAssistantPopover }));

const loadKeyboardShortcutsModal = () =>
  import('./KeyboardShortcutsModal').then((m) => ({ default: m.KeyboardShortcutsModal }));
const loadAppInfoModal = () =>
  import('./AppInfoModal').then((m) => ({ default: m.AppInfoModal }));
const loadUserAccountModal = () =>
  import('./UserAccountModal').then((m) => ({ default: m.UserAccountModal }));
const loadXPPerformanceModal = () =>
  import('./XPPerformanceModal').then((m) => ({ default: m.XPPerformanceModal }));
const loadBYOKModal = () =>
  import('./BYOKModal').then((m) => ({ default: m.BYOKModal }));
const loadAdminDebugModal = () =>
  import('./AdminDebugModal').then((m) => ({ default: m.AdminDebugModal }));
const loadVoiceOnboardingModal = () =>
  import('./VoiceOnboardingModal').then((m) => ({ default: m.VoiceOnboardingModal }));

const DatabaseManagerModal = React.lazy(loadDatabaseManagerModal);
const KeyboardShortcutsModal = React.lazy(loadKeyboardShortcutsModal);
const AppInfoModal = React.lazy(loadAppInfoModal);
const UserAccountModal = React.lazy(loadUserAccountModal);
const XPPerformanceModal = React.lazy(loadXPPerformanceModal);
const BYOKModal = React.lazy(loadBYOKModal);
const GlobalAssistantPopover = React.lazy(loadGlobalAssistantPopover);
const AdminDebugModal = React.lazy(loadAdminDebugModal);
const VoiceOnboardingModal = React.lazy(loadVoiceOnboardingModal);

export interface AppModalsLayerProps {
  // User, Theme & Study Context
  userAccount: UserAccount;
  theme: ThemeMode;
  onSelectTheme: (theme: ThemeMode) => void;
  stats: UserStatistics;
  onUpdateDailyGoalXP: (goal: number) => void;
  selectedLanguageOption: ForeignLanguageOption;
  onUpdateUserAccount: (account: UserAccount) => void;
  databases: QuestionDatabase[];
  activeDatabaseId: string;
  questions: Question[];
  answers: Record<number, UserAnswerRecord[]>;
  currentQuestion: Question | null;
  unansweredTimes: Record<number, number>;
  lastViewedQuestionId: number | null;
  currentMode: StudyMode;
  isDevUser: boolean;
  isDevEnvironment: boolean;
  effectiveFirebaseEmail: string | null;
  canOpenAdminDebug: boolean;
  shouldMountSecondarySlides: boolean;
  isSimuladoActive: boolean;

  // Modal Open States & Setters
  isWelcomeOnboardingOpen: boolean;
  onCloseWelcomeOnboarding: () => void;
  onOpenWelcomeOnboarding: () => void;
  isInAppGuardVisible: boolean;
  onInAppGuardVisibilityChange: (visible: boolean) => void;
  isGlobalAssistantOpen: boolean;
  onCloseGlobalAssistant: () => void;
  pendingStriveQuote: { text: string; timestamp: number } | null;
  onConsumePendingStriveQuote: () => void;
  onAskStriveFromSelection: (selectedText: string) => void;
  isDatabaseManagerOpen: boolean;
  onOpenDatabaseManager: () => void;
  onCloseDatabaseManager: () => void;
  isShortcutsOpen: boolean;
  onOpenShortcuts: () => void;
  onCloseShortcuts: () => void;
  isAppInfoOpen: boolean;
  onCloseAppInfo: () => void;
  isDebugVoiceOnboardingOpen: boolean;
  onOpenDebugVoiceOnboarding: () => void;
  onCloseDebugVoiceOnboarding: () => void;
  isUserAccountModalOpen: boolean;
  onOpenUserAccountModal: () => void;
  onCloseUserAccountModal: () => void;
  isXPPerformanceOpen: boolean;
  onCloseXPPerformance: () => void;
  isBYOKModalOpen: boolean;
  onOpenBYOKModal: () => void;
  onCloseBYOKModal: () => void;
  isAdminDebugOpen: boolean;
  onCloseAdminDebug: () => void;
  isPaused: boolean;
  onResumePause: () => void;

  // Banners & Nudges
  showGoogleNudge: boolean;
  forceGoogleNudgePreview: boolean;
  onDismissGoogleNudge: () => void;
  onInvokeGoogleNudge: () => void;
  zipImportBanner: { status: 'loading' | 'success' | 'error'; message: string } | null;
  onDismissZipImportBanner: () => void;
  catalogUpdateToast: string | null;
  onDismissCatalogUpdateToast: () => void;

  // Domain Action Handlers
  onSelectDatabase: (databaseId: string | 'all') => void;
  onAddDatabase: (
    newDb: {
      name: string;
      filename?: string;
      databaseId?: string;
      catalog_version?: string;
      questions: Question[];
    },
    activateImmediately: boolean
  ) => void;
  onRenameDatabase: (id: string, newName: string) => void;
  onDeleteDatabase: (id: string) => void;
  onRestoreDefaultDatabases: () => void;
  onUpdateDatabaseFromCatalog?: (
    databaseId: string,
    updated: {
      questions: Question[];
      catalog_version?: string;
      filename?: string;
      name?: string;
    }
  ) => void;
  onDatabasesUpdated: (databases: QuestionDatabase[]) => void;
  onResetCurrentIndex: () => void;
  onReloadStudyProgress: () => void;
  onResetProgress: () => void;
  onSelectMode: (mode: StudyMode) => void;
  onAttemptOpenAdminDebug: () => void;
  onNavigateToReport: () => void;
}

export const AppModalsLayer: React.FC<AppModalsLayerProps> = ({
  userAccount,
  theme,
  onSelectTheme,
  stats,
  onUpdateDailyGoalXP,
  selectedLanguageOption,
  onUpdateUserAccount,
  databases,
  activeDatabaseId,
  questions,
  answers,
  currentQuestion,
  unansweredTimes,
  lastViewedQuestionId,
  currentMode,
  isDevUser,
  isDevEnvironment,
  effectiveFirebaseEmail,
  canOpenAdminDebug,
  shouldMountSecondarySlides,
  isSimuladoActive,
  isWelcomeOnboardingOpen,
  onCloseWelcomeOnboarding,
  onOpenWelcomeOnboarding,
  isInAppGuardVisible,
  onInAppGuardVisibilityChange,
  isGlobalAssistantOpen,
  onCloseGlobalAssistant,
  pendingStriveQuote,
  onConsumePendingStriveQuote,
  onAskStriveFromSelection,
  isDatabaseManagerOpen,
  onOpenDatabaseManager,
  onCloseDatabaseManager,
  isShortcutsOpen,
  onOpenShortcuts,
  onCloseShortcuts,
  isAppInfoOpen,
  onCloseAppInfo,
  isDebugVoiceOnboardingOpen,
  onOpenDebugVoiceOnboarding,
  onCloseDebugVoiceOnboarding,
  isUserAccountModalOpen,
  onOpenUserAccountModal,
  onCloseUserAccountModal,
  isXPPerformanceOpen,
  onCloseXPPerformance,
  isBYOKModalOpen,
  onOpenBYOKModal,
  onCloseBYOKModal,
  isAdminDebugOpen,
  onCloseAdminDebug,
  isPaused,
  onResumePause,
  showGoogleNudge,
  forceGoogleNudgePreview,
  onDismissGoogleNudge,
  onInvokeGoogleNudge,
  zipImportBanner,
  onDismissZipImportBanner,
  catalogUpdateToast,
  onDismissCatalogUpdateToast,
  onSelectDatabase,
  onAddDatabase,
  onRenameDatabase,
  onDeleteDatabase,
  onRestoreDefaultDatabases,
  onUpdateDatabaseFromCatalog,
  onDatabasesUpdated,
  onResetCurrentIndex,
  onReloadStudyProgress,
  onResetProgress,
  onSelectMode,
  onAttemptOpenAdminDebug,
  onNavigateToReport,
}) => {
  const showGoogleNudgeBanner =
    forceGoogleNudgePreview ||
    (showGoogleNudge && !isSimuladoActive && userAccount.provider !== 'google');
  const hasAnyToast = Boolean(showGoogleNudgeBanner || zipImportBanner || catalogUpdateToast);

  const handleNavigateToMetrics = () => {
    onCloseUserAccountModal();
    onCloseAppInfo();
    onSelectMode('metrics');
  };

  const handleNavigateToReportClean = () => {
    onCloseUserAccountModal();
    onCloseAppInfo();
    onNavigateToReport();
  };

  const handleOpenWelcomeClean = () => {
    onCloseUserAccountModal();
    onCloseAppInfo();
    onOpenWelcomeOnboarding();
  };

  return (
    <>
      {/* Eager WelcomeOnboardingModal outside Suspense so lazy mounts never blink or remount it */}
      <WelcomeOnboardingModal
        isOpen={isWelcomeOnboardingOpen && !isInAppGuardVisible}
        onClose={onCloseWelcomeOnboarding}
        profileId={userAccount.id}
        theme={theme}
        onSelectTheme={onSelectTheme}
        dailyGoalXP={stats.daily_goal_xp}
        onUpdateDailyGoalXP={onUpdateDailyGoalXP}
        foreignLanguage={selectedLanguageOption}
        onSelectForeignLanguage={(lang) =>
          onUpdateUserAccount({ ...userAccount, foreign_language: lang })
        }
        databasesCount={databases.length}
        totalQuestions={questions.length}
        onOpenDatabaseManager={onOpenDatabaseManager}
        userAccount={userAccount}
        onOpenAccountModal={onOpenUserAccountModal}
      />

      {/* Isolated Suspense boundary for GlobalAssistantPopover */}
      <React.Suspense fallback={null}>
        {(shouldMountSecondarySlides || isGlobalAssistantOpen) && (
          <GlobalAssistantPopover
            isOpen={isGlobalAssistantOpen}
            onClose={onCloseGlobalAssistant}
            onOpenBYOKModal={onOpenBYOKModal}
            profileId={userAccount.id}
            stats={stats}
            answers={answers}
            questions={questions}
            currentQuestion={currentQuestion}
            unansweredTimes={unansweredTimes}
            lastViewedQuestionId={lastViewedQuestionId}
            pendingQuote={pendingStriveQuote}
            onConsumePendingQuote={onConsumePendingStriveQuote}
          />
        )}
      </React.Suspense>

      {/* Isolated Suspense boundary per lazy modal (prevents parent flicker/remount) */}
      <React.Suspense fallback={null}>
        {isDatabaseManagerOpen && (
          <DatabaseManagerModal
            isOpen={isDatabaseManagerOpen}
            onClose={onCloseDatabaseManager}
            databases={databases}
            activeDatabaseId={activeDatabaseId}
            onSelectDatabase={onSelectDatabase}
            onAddDatabase={onAddDatabase}
            onUpdateDatabaseFromCatalog={onUpdateDatabaseFromCatalog}
            onRenameDatabase={onRenameDatabase}
            onDeleteDatabase={onDeleteDatabase}
            onRestoreDefault={onRestoreDefaultDatabases}
            onRestoreBackupSuccess={() => {
              onDatabasesUpdated(LocalStorageManager.getDatabases());
              onResetCurrentIndex();
            }}
          />
        )}
      </React.Suspense>

      <React.Suspense fallback={null}>
        {isShortcutsOpen && (
          <KeyboardShortcutsModal
            isOpen={isShortcutsOpen}
            onClose={onCloseShortcuts}
          />
        )}
      </React.Suspense>

      <React.Suspense fallback={null}>
        {isAppInfoOpen && (
          <AppInfoModal
            isOpen={isAppInfoOpen}
            onClose={onCloseAppInfo}
            totalQuestions={questions.length}
            currentMode={currentMode}
            isDevUser={isDevUser}
            onOpenDatabaseManager={onOpenDatabaseManager}
            onOpenShortcuts={onOpenShortcuts}
            onOpenBYOKModal={onOpenBYOKModal}
            onOpenAccountModal={onOpenUserAccountModal}
            onAttemptOpenAdminDebug={onAttemptOpenAdminDebug}
            onNavigateToReport={handleNavigateToReportClean}
            onOpenWelcomeOnboarding={handleOpenWelcomeClean}
            onOpenKitchenSink={() => {
              onCloseAppInfo();
              onSelectMode('kitchen_sink');
            }}
          />
        )}
      </React.Suspense>

      <React.Suspense fallback={null}>
        {isDebugVoiceOnboardingOpen && (
          <VoiceOnboardingModal
            isOpen={isDebugVoiceOnboardingOpen}
            onClose={onCloseDebugVoiceOnboarding}
            onAuthorized={onCloseDebugVoiceOnboarding}
          />
        )}
      </React.Suspense>

      <React.Suspense fallback={null}>
        {isUserAccountModalOpen && (
          <UserAccountModal
            isOpen={isUserAccountModalOpen}
            onClose={onCloseUserAccountModal}
            account={userAccount}
            onUpdateAccount={onUpdateUserAccount}
            stats={stats}
            onNavigateToMetrics={handleNavigateToMetrics}
            onDatabasesUpdated={onDatabasesUpdated}
            onOpenBYOKModal={onOpenBYOKModal}
            onProfileChanged={onReloadStudyProgress}
            onResetProgress={onResetProgress}
          />
        )}
      </React.Suspense>

      <React.Suspense fallback={null}>
        {isXPPerformanceOpen && (
          <XPPerformanceModal
            isOpen={isXPPerformanceOpen}
            onClose={onCloseXPPerformance}
            stats={stats}
            onUpdateGoal={onUpdateDailyGoalXP}
          />
        )}
      </React.Suspense>

      <React.Suspense fallback={null}>
        {isBYOKModalOpen && (
          <BYOKModal
            isOpen={isBYOKModalOpen}
            onClose={onCloseBYOKModal}
          />
        )}
      </React.Suspense>

      <React.Suspense fallback={null}>
        {isAdminDebugOpen && canOpenAdminDebug && (
          <AdminDebugModal
            isOpen={isAdminDebugOpen}
            onClose={onCloseAdminDebug}
            userEmail={effectiveFirebaseEmail}
            isDevEnvironment={isDevEnvironment}
            activeProfileId={userAccount.id}
            activeProfileName={userAccount.name}
            onInvokeWelcomeOnboarding={() => {
              onCloseAdminDebug();
              handleOpenWelcomeClean();
            }}
            onInvokeVoiceOnboarding={onOpenDebugVoiceOnboarding}
            onInvokeKitchenSink={() => onSelectMode('kitchen_sink')}
            onInvokeGoogleNudge={onInvokeGoogleNudge}
            onInvokeReportPortal={() => {
              onCloseAdminDebug();
              handleNavigateToReportClean();
            }}
            onResetCurrentProfileOnboardingFlags={() => {
              resetWelcomeOnboardingDone(userAccount.id);
              setVoiceOnboardingDone(false);
            }}
          />
        )}
      </React.Suspense>

      {/* Single stacked toast/banner container (zero collision at 320px/mobile) */}
      {hasAnyToast && (
        <div
          className="fixed bottom-24 lg:bottom-5 inset-x-3 sm:inset-x-auto sm:right-5 z-30 flex flex-col gap-2.5 items-stretch sm:items-end pointer-events-none"
          aria-live="polite"
        >
          {showGoogleNudgeBanner && (
            <div
              role="status"
              className="pointer-events-auto w-full sm:max-w-sm p-3.5 rounded-card bg-surface border border-border shadow-xl flex flex-col gap-2.5 animate-in fade-in duration-200 motion-reduce:animate-none"
            >
              <div className="space-y-1">
                <div className="text-xs font-bold text-primary">
                  Salve seu progresso na nuvem
                </div>
                <p className="text-[11px] text-secondary leading-relaxed line-clamp-2">
                  Conecte sua conta Google para sincronizar seus bancos, erros e ofensiva entre aparelhos.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onDismissGoogleNudge}
                  className="min-h-[36px] px-3 py-1.5 rounded-control text-xs font-medium text-muted hover:text-primary hover:bg-surface-hover transition-colors cursor-pointer"
                >
                  Agora não
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onDismissGoogleNudge();
                    onOpenUserAccountModal();
                  }}
                  className="min-h-[36px] px-3.5 py-1.5 rounded-control text-xs font-semibold theme-btn-accent cursor-pointer transition-opacity hover:opacity-90"
                >
                  Conectar Google
                </button>
              </div>
            </div>
          )}

          {zipImportBanner && (
            <div
              role="status"
              className={`pointer-events-auto w-full sm:max-w-sm px-3.5 py-2.5 rounded-card border shadow-xl flex items-center justify-between gap-2.5 text-xs ${
                zipImportBanner.status === 'error'
                  ? 'bg-danger-bg text-danger border-danger-border'
                  : zipImportBanner.status === 'success'
                  ? 'bg-success-bg text-success border-success-border'
                  : 'bg-surface text-primary border-border'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                {zipImportBanner.status === 'loading' && (
                  <Loader2
                    aria-hidden="true"
                    className="w-4 h-4 shrink-0 animate-spin motion-reduce:animate-none text-accent"
                  />
                )}
                <span className="font-medium line-clamp-2 leading-snug">
                  {zipImportBanner.message}
                </span>
              </div>
              {zipImportBanner.status !== 'loading' && (
                <button
                  type="button"
                  onClick={onDismissZipImportBanner}
                  className="min-h-[36px] min-w-[36px] px-2.5 rounded-control text-[11px] font-bold opacity-85 hover:opacity-100 hover:bg-surface-hover/50 cursor-pointer shrink-0 inline-flex items-center justify-center transition-colors"
                >
                  Fechar
                </button>
              )}
            </div>
          )}

          {catalogUpdateToast && (
            <div
              role="status"
              className="pointer-events-auto w-full sm:max-w-sm pl-3.5 pr-1.5 py-1.5 rounded-card border shadow-xl flex items-center justify-between gap-2 text-xs bg-surface/95 text-primary border-border animate-in fade-in slide-in-from-bottom-2 duration-150 motion-reduce:animate-none"
            >
              <div className="flex items-center gap-2 min-w-0 py-1">
                <Check aria-hidden="true" className="w-3.5 h-3.5 shrink-0 text-success" />
                <span className="font-medium line-clamp-2 leading-snug">{catalogUpdateToast}</span>
              </div>
              <button
                type="button"
                onClick={onDismissCatalogUpdateToast}
                className="min-w-[36px] min-h-[36px] rounded-control inline-flex items-center justify-center text-muted hover:text-primary hover:bg-surface-hover cursor-pointer shrink-0 transition-colors"
                aria-label="Fechar aviso"
              >
                <X aria-hidden="true" className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Floating Selection Ask Strive Popover */}
      <SelectionAskPopover onAskStrive={onAskStriveFromSelection} />

      {/* In-App Browser (WebView) Guard */}
      <InAppBrowserGuard onVisibilityChange={onInAppGuardVisibilityChange} />

      {/* Full-Screen Blur Pause Overlay */}
      <PauseOverlay isOpen={isPaused} onResume={onResumePause} />
    </>
  );
};
