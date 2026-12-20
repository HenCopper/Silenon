// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModalsLayer, AppModalsLayerProps } from '../../components/AppModalsLayer';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let suspendUserAccount = false;
let resolveUserAccountSuspension: (() => void) | null = null;
let pendingUserAccountPromise: Promise<void> | null = null;

vi.mock('../../components/WelcomeOnboardingModal', () => ({
  WelcomeOnboardingModal: () => null,
  resetWelcomeOnboardingDone: vi.fn(),
}));

vi.mock('../../components/SelectionAskPopover', () => ({
  SelectionAskPopover: () => null,
}));

vi.mock('../../components/InAppBrowserGuard', () => ({
  InAppBrowserGuard: () => null,
}));

vi.mock('../../components/PauseOverlay', () => ({
  PauseOverlay: () => null,
}));

vi.mock('../../components/AppInfoModal', () => ({
  AppInfoModal: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? React.createElement('div', { 'data-testid': 'app-info-modal' }, 'Configurações') : null,
}));

vi.mock('../../components/UserAccountModal', () => ({
  UserAccountModal: ({
    isOpen,
    onNavigateToMetrics,
  }: {
    isOpen: boolean;
    onNavigateToMetrics?: () => void;
  }) => {
    if (!isOpen) return null;
    if (suspendUserAccount) {
      if (!pendingUserAccountPromise) {
        pendingUserAccountPromise = new Promise<void>((resolve) => {
          resolveUserAccountSuspension = () => {
            suspendUserAccount = false;
            pendingUserAccountPromise = null;
            resolve();
          };
        });
      }
      throw pendingUserAccountPromise;
    }
    return React.createElement(
      'div',
      { 'data-testid': 'user-account-modal' },
      React.createElement(
        'button',
        {
          type: 'button',
          'data-testid': 'go-metrics-btn',
          onClick: onNavigateToMetrics,
        },
        'Ir para Evolução'
      )
    );
  },
}));

function createBaseProps(overrides: Partial<AppModalsLayerProps> = {}): AppModalsLayerProps {
  return {
    userAccount: {
      id: 'user_main',
      name: 'Estudante',
      email: '',
      avatar: '🎓',
      targetExam: 'ENEM',
      dailyGoalQuestions: 10,
      experienceLevel: 'intermediario',
      provider: 'local',
      createdAt: '2026-05-10T12:00:00.000Z',
      lastLoginAt: '2026-05-10T12:00:00.000Z',
      isCloudSyncEnabled: false,
    },
    theme: 'light',
    onSelectTheme: vi.fn(),
    stats: {
      total_answered: 10,
      total_correct: 7,
      total_wrong: 3,
      xp_points: 100,
      today_xp: 20,
      daily_goal_xp: 100,
      streak_days: 3,
      last_study_date: '2026-05-10',
      subject_stats: {},
    },
    onUpdateDailyGoalXP: vi.fn(),
    selectedLanguageOption: 'Inglês',
    onUpdateUserAccount: vi.fn(),
    databases: [],
    activeDatabaseId: 'all',
    questions: [],
    answers: {},
    currentQuestion: null,
    unansweredTimes: {},
    lastViewedQuestionId: null,
    currentMode: 'practice',
    isDevUser: false,
    isDevEnvironment: false,
    effectiveFirebaseEmail: null,
    canOpenAdminDebug: false,
    shouldMountSecondarySlides: false,
    isSimuladoActive: false,
    isWelcomeOnboardingOpen: false,
    onCloseWelcomeOnboarding: vi.fn(),
    onOpenWelcomeOnboarding: vi.fn(),
    isInAppGuardVisible: false,
    onInAppGuardVisibilityChange: vi.fn(),
    isGlobalAssistantOpen: false,
    onCloseGlobalAssistant: vi.fn(),
    pendingStriveQuote: null,
    onConsumePendingStriveQuote: vi.fn(),
    onAskStriveFromSelection: vi.fn(),
    isDatabaseManagerOpen: false,
    onOpenDatabaseManager: vi.fn(),
    onCloseDatabaseManager: vi.fn(),
    isShortcutsOpen: false,
    onOpenShortcuts: vi.fn(),
    onCloseShortcuts: vi.fn(),
    isAppInfoOpen: false,
    onCloseAppInfo: vi.fn(),
    isDebugVoiceOnboardingOpen: false,
    onOpenDebugVoiceOnboarding: vi.fn(),
    onCloseDebugVoiceOnboarding: vi.fn(),
    isUserAccountModalOpen: false,
    onOpenUserAccountModal: vi.fn(),
    onCloseUserAccountModal: vi.fn(),
    isXPPerformanceOpen: false,
    onCloseXPPerformance: vi.fn(),
    isBYOKModalOpen: false,
    onOpenBYOKModal: vi.fn(),
    onCloseBYOKModal: vi.fn(),
    isAdminDebugOpen: false,
    onCloseAdminDebug: vi.fn(),
    isPaused: false,
    onResumePause: vi.fn(),
    showGoogleNudge: false,
    forceGoogleNudgePreview: false,
    onDismissGoogleNudge: vi.fn(),
    onInvokeGoogleNudge: vi.fn(),
    zipImportBanner: null,
    onDismissZipImportBanner: vi.fn(),
    catalogUpdateToast: null,
    onDismissCatalogUpdateToast: vi.fn(),
    onSelectDatabase: vi.fn(),
    onAddDatabase: vi.fn(),
    onRenameDatabase: vi.fn(),
    onDeleteDatabase: vi.fn(),
    onRestoreDefaultDatabases: vi.fn(),
    onDatabasesUpdated: vi.fn(),
    onResetCurrentIndex: vi.fn(),
    onReloadStudyProgress: vi.fn(),
    onResetProgress: vi.fn(),
    onSelectMode: vi.fn(),
    onAttemptOpenAdminDebug: vi.fn(),
    onNavigateToReport: vi.fn(),
    ...overrides,
  };
}

describe('AppModalsLayer isolated Suspense and clean navigation', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    suspendUserAccount = false;
    resolveUserAccountSuspension = null;
    pendingUserAccountPromise = null;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it('keeps AppInfoModal mounted when UserAccountModal suspends (separate Suspense boundaries) and closes both on navigate to metrics', async () => {
    const onCloseUserAccountModal = vi.fn();
    const onCloseAppInfo = vi.fn();
    const onSelectMode = vi.fn();

    const baseProps = createBaseProps({
      isAppInfoOpen: true,
      isUserAccountModalOpen: false,
      onCloseUserAccountModal,
      onCloseAppInfo,
      onSelectMode,
    });

    await act(async () => {
      root.render(React.createElement(AppModalsLayer, baseProps));
    });

    expect(container.querySelector('[data-testid="app-info-modal"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="user-account-modal"]')).toBeNull();

    // Open UserAccountModal while it is suspended: AppInfoModal MUST stay mounted (proving isolated Suspense)
    suspendUserAccount = true;
    await act(async () => {
      root.render(
        React.createElement(AppModalsLayer, {
          ...baseProps,
          isUserAccountModalOpen: true,
        })
      );
    });

    expect(container.querySelector('[data-testid="app-info-modal"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="user-account-modal"]')).toBeNull();

    // Resolve UserAccountModal suspension
    await act(async () => {
      resolveUserAccountSuspension?.();
      await Promise.resolve();
    });

    expect(container.querySelector('[data-testid="app-info-modal"]')).not.toBeNull();
    const metricsBtn = container.querySelector(
      '[data-testid="go-metrics-btn"]'
    ) as HTMLButtonElement | null;
    expect(metricsBtn).not.toBeNull();

    await act(async () => {
      metricsBtn!.click();
    });

    expect(onCloseUserAccountModal).toHaveBeenCalledTimes(1);
    expect(onCloseAppInfo).toHaveBeenCalledTimes(1);
    expect(onSelectMode).toHaveBeenCalledWith('metrics');
  });
});
