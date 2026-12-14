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
  onDatabasesUpdated,
  onResetCurrentIndex,
  onReloadStudyProgress,
  onResetProgress,
  onSelectMode,
  onAttemptOpenAdminDebug,
  onNavigateToReport,
}) => {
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

      {/* Isolated Suspense boundary for GlobalAssistantPopover so its delayed mount never suspends modals */}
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

      {/* Lazy Modals wrapped in Suspense */}
      <React.Suspense fallback={null}>
        {isDatabaseManagerOpen && (
          <DatabaseManagerModal
            isOpen={isDatabaseManagerOpen}
            onClose={onCloseDatabaseManager}
            databases={databases}
            activeDatabaseId={activeDatabaseId}
            onSelectDatabase={onSelectDatabase}
            onAddDatabase={onAddDatabase}
            onRenameDatabase={onRenameDatabase}
            onDeleteDatabase={onDeleteDatabase}
            onRestoreDefault={onRestoreDefaultDatabases}
            onRestoreBackupSuccess={() => {
              onDatabasesUpdated(LocalStorageManager.getDatabases());
              onResetCurrentIndex();
            }}
          />
        )}

        {isShortcutsOpen && (
          <KeyboardShortcutsModal
            isOpen={isShortcutsOpen}
            onClose={onCloseShortcuts}
          />
        )}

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
            onNavigateToReport={onNavigateToReport}
            onOpenWelcomeOnboarding={onOpenWelcomeOnboarding}
            onOpenKitchenSink={() => {
              onCloseAppInfo();
              onSelectMode('kitchen_sink');
            }}
          />
        )}

        {isDebugVoiceOnboardingOpen && (
          <VoiceOnboardingModal
            isOpen={isDebugVoiceOnboardingOpen}
            onClose={onCloseDebugVoiceOnboarding}
            onAuthorized={onCloseDebugVoiceOnboarding}
          />
        )}

        {isUserAccountModalOpen && (
          <UserAccountModal
            isOpen={isUserAccountModalOpen}
            onClose={onCloseUserAccountModal}
            account={userAccount}
            onUpdateAccount={onUpdateUserAccount}
            stats={stats}
            onNavigateToMetrics={() => onSelectMode('metrics')}
            onDatabasesUpdated={onDatabasesUpdated}
            onOpenBYOKModal={onOpenBYOKModal}
            onProfileChanged={onReloadStudyProgress}
            onResetProgress={onResetProgress}
          />
        )}

        {isXPPerformanceOpen && (
          <XPPerformanceModal
            isOpen={isXPPerformanceOpen}
            onClose={onCloseXPPerformance}
            stats={stats}
            onUpdateGoal={onUpdateDailyGoalXP}
          />
        )}

        {isBYOKModalOpen && (
          <BYOKModal
            isOpen={isBYOKModalOpen}
            onClose={onCloseBYOKModal}
          />
        )}

        {isAdminDebugOpen && canOpenAdminDebug && (
          <AdminDebugModal
            isOpen={isAdminDebugOpen}
            onClose={onCloseAdminDebug}
            userEmail={effectiveFirebaseEmail}
            isDevEnvironment={isDevEnvironment}
            activeProfileId={userAccount.id}
            activeProfileName={userAccount.name}
            onInvokeWelcomeOnboarding={onOpenWelcomeOnboarding}
            onInvokeVoiceOnboarding={onOpenDebugVoiceOnboarding}
            onInvokeKitchenSink={() => onSelectMode('kitchen_sink')}
            onInvokeGoogleNudge={onInvokeGoogleNudge}
            onInvokeReportPortal={onNavigateToReport}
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
              onClick={onDismissGoogleNudge}
              className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-muted hover:text-primary hover:bg-surface-hover transition-colors cursor-pointer"
            >
              Agora não
            </button>
            <button
              type="button"
              onClick={() => {
                onDismissGoogleNudge();
                onOpenUserAccountModal();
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
              onClick={onDismissZipImportBanner}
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
            onClick={onDismissCatalogUpdateToast}
            className="p-0.5 text-muted hover:text-primary cursor-pointer shrink-0"
            aria-label="Fechar aviso"
          >
            <X className="w-3.5 h-3.5" />
          </button>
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
