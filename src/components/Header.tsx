import React, { useState, useEffect, useRef } from 'react';
import { motion } from 'motion/react';
import {
  Flame,
  Award,
  Pause,
  Play,
} from 'lucide-react';
import { StudyMode, UserStatistics, FilterState, ThemeMode, UserAccount } from '../types/question';
import { SilenonLogo } from './SilenonLogo';
import { DraggableModeSwitcher } from './DraggableModeSwitcher';
import { DraggableThemeSwitcher } from './DraggableThemeSwitcher';
import { StriveIcon } from './icons/BrandIcons';
import type { DragProgressChannel } from '../hooks/usePointerDrag';

const MENU_DISCOVERY_STORAGE_KEY = 'silenon_menu_discovery_opens_v1';
const MENU_DISCOVERY_TARGET_OPENS = 2;
const RECENT_ACTIVITY_WINDOW_MS = 8000;
const BAR_PATH = 'M 4 3 L 4 10 L 4 17';
const CHEVRON_PATH = 'M 3 3 L 8 10 L 3 17';

type MenuHintPhase = 'hidden' | 'bar' | 'chevron';

function readMenuDiscoveryOpens(): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = Number(localStorage.getItem(MENU_DISCOVERY_STORAGE_KEY) || '0');
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
  } catch {
    return 0;
  }
}

function writeMenuDiscoveryOpens(count: number): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(MENU_DISCOVERY_STORAGE_KEY, String(count));
  } catch {
    // Ignore storage restrictions
  }
}

interface HeaderProps {
  onToggleSidebar: () => void;
  isSidebarOpen: boolean;
  currentMode: StudyMode;
  onSelectMode: (mode: StudyMode) => void;
  stats: UserStatistics;
  theme: ThemeMode;
  onToggleTheme: (newTheme: ThemeMode) => void;
  onOpenShortcuts: () => void;
  onOpenDatabaseManager: () => void;
  onOpenAppInfo?: () => void;
  onOpenXPPerformance?: () => void;
  errorCount: number;
  filters?: FilterState;
  currentQuestionIndex?: number;
  totalQuestions?: number;
  isPaused?: boolean;
  onTogglePause?: () => void;
  userAccount?: UserAccount;
  onOpenAccountModal?: () => void;
  isDevUser?: boolean;
  onOpenKitchenSink?: () => void;
  modeDragProgress?: { activeIndex: number; offsetFraction: number; isDragging: boolean } | null;
  modeDragChannel?: DragProgressChannel | null;
  onModeDragProgress?: (dragProgress: { activeIndex: number; offsetFraction: number; isDragging: boolean }) => void;
  onOpenAIAssistant?: () => void;
  isAIAssistantOpen?: boolean;
  isAnyModalOpen?: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  onToggleSidebar,
  isSidebarOpen,
  currentMode,
  onSelectMode,
  stats,
  theme,
  onToggleTheme,
  onOpenXPPerformance,
  errorCount = 0,
  filters,
  isPaused = false,
  onTogglePause,
  onOpenKitchenSink,
  modeDragProgress,
  modeDragChannel,
  onModeDragProgress,
  onOpenAIAssistant,
  isAIAssistantOpen = false,
  isAnyModalOpen = false,
}) => {
  const [hintPhase, setHintPhase] = useState<MenuHintPhase>('hidden');
  const [isDiscoveryLearned, setIsDiscoveryLearned] = useState<boolean>(
    () => readMenuDiscoveryOpens() >= MENU_DISCOVERY_TARGET_OPENS
  );

  const prevSidebarOpenRef = useRef<boolean>(isSidebarOpen);
  const isSidebarOpenRef = useRef<boolean>(isSidebarOpen);
  isSidebarOpenRef.current = isSidebarOpen;
  const isAnyModalOpenRef = useRef<boolean>(isAnyModalOpen);
  isAnyModalOpenRef.current = isAnyModalOpen;

  const isAnimatingRef = useRef<boolean>(false);
  const hintTimersRef = useRef<number[]>([]);
  const lastValidActivityAtRef = useRef<number>(0);
  const lastOptionsInteractionAtRef = useRef<number>(0);
  const nextAllowedAtRef = useRef<number>(Date.now() + 4500);

  const clearHintTimers = () => {
    for (const id of hintTimersRef.current) {
      window.clearTimeout(id);
    }
    hintTimersRef.current = [];
    isAnimatingRef.current = false;
  };

  // Track menu opens (false -> true) and permanently disable hint after 2 opens
  useEffect(() => {
    const wasOpen = prevSidebarOpenRef.current;
    prevSidebarOpenRef.current = isSidebarOpen;

    if (isSidebarOpen) {
      clearHintTimers();
      setHintPhase('hidden');
    }

    if (!wasOpen && isSidebarOpen && !isDiscoveryLearned) {
      const nextCount = readMenuDiscoveryOpens() + 1;
      writeMenuDiscoveryOpens(nextCount);
      if (nextCount >= MENU_DISCOVERY_TARGET_OPENS) {
        setIsDiscoveryLearned(true);
      }
    }
  }, [isSidebarOpen, isDiscoveryLearned]);

  // Activity-gated spring hint scheduler (3 reps, 30s-50s cooldown, suppressed on options / reduced-motion / open menu or modal)
  useEffect(() => {
    if (typeof window === 'undefined' || isDiscoveryLearned || isAnyModalOpen) {
      clearHintTimers();
      setHintPhase('hidden');
      return;
    }

    const motionQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    let isReducedMotion = Boolean(motionQuery?.matches);

    const hasOpenModalDialog = () => isAnyModalOpenRef.current;

    if (isReducedMotion || hasOpenModalDialog()) {
      clearHintTimers();
      setHintPhase('hidden');
      return;
    }

    const stopActiveCycle = (deferMs?: number) => {
      if (isAnimatingRef.current) {
        clearHintTimers();
        setHintPhase('hidden');
      }
      if (typeof deferMs === 'number') {
        nextAllowedAtRef.current = Math.max(nextAllowedAtRef.current, Date.now() + deferMs);
      }
    };

    const handleMotionPreferenceChange = (event: MediaQueryListEvent) => {
      isReducedMotion = event.matches;
      if (isReducedMotion) {
        stopActiveCycle();
      }
    };
    motionQuery?.addEventListener?.('change', handleMotionPreferenceChange);

    const runThreeRepCycle = () => {
      if (
        isAnimatingRef.current ||
        isSidebarOpenRef.current ||
        hasOpenModalDialog() ||
        isReducedMotion
      ) {
        return;
      }
      isAnimatingRef.current = true;

      const schedule = (delayMs: number, fn: () => void) => {
        const id = window.setTimeout(() => {
          if (isSidebarOpenRef.current || hasOpenModalDialog() || isReducedMotion) {
            clearHintTimers();
            setHintPhase('hidden');
            return;
          }
          fn();
        }, delayMs);
        hintTimersRef.current.push(id);
      };

      // Emerge as vertical bar -> 3 spring bends into '>' and back -> retract
      setHintPhase('bar');
      let t = 180;
      for (let rep = 0; rep < 3; rep++) {
        schedule(t, () => setHintPhase('chevron'));
        t += 340;
        schedule(t, () => setHintPhase('bar'));
        t += 260;
      }
      schedule(t, () => {
        setHintPhase('hidden');
        clearHintTimers();
        nextAllowedAtRef.current = Date.now() + 30000 + Math.random() * 20000;
      });
    };

    const handleScrollActivity = () => {
      if (hasOpenModalDialog()) return;
      lastValidActivityAtRef.current = Date.now();
    };

    const handlePointerOrContextActivity = (e: Event) => {
      if (hasOpenModalDialog()) {
        stopActiveCycle();
        return;
      }
      const target = e.target as HTMLElement | null;
      if (!target) return;

      if (target.closest('[data-question-options="true"]')) {
        lastOptionsInteractionAtRef.current = Date.now();
        stopActiveCycle(RECENT_ACTIVITY_WINDOW_MS);
        return;
      }

      if (target.closest('#header-menu-logo-btn')) {
        return;
      }

      lastValidActivityAtRef.current = Date.now();
    };

    window.addEventListener('scroll', handleScrollActivity, { capture: true, passive: true });
    window.addEventListener('pointerdown', handlePointerOrContextActivity, {
      capture: true,
      passive: true,
    });
    window.addEventListener('contextmenu', handlePointerOrContextActivity, {
      capture: true,
      passive: true,
    });

    const intervalId = window.setInterval(() => {
      if (hasOpenModalDialog()) {
        stopActiveCycle();
        return;
      }
      if (isAnimatingRef.current || isSidebarOpenRef.current || isReducedMotion) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

      const now = Date.now();
      if (now < nextAllowedAtRef.current) return;

      const lastValid = lastValidActivityAtRef.current;
      const lastOptions = lastOptionsInteractionAtRef.current;

      const hasRecentValidActivity = lastValid > 0 && now - lastValid <= RECENT_ACTIVITY_WINDOW_MS;
      const isInteractingWithOptions =
        lastOptions > 0 &&
        (now - lastOptions <= RECENT_ACTIVITY_WINDOW_MS || lastOptions >= lastValid);

      if (hasRecentValidActivity && !isInteractingWithOptions) {
        runThreeRepCycle();
      }
    }, 1000);

    return () => {
      window.clearInterval(intervalId);
      motionQuery?.removeEventListener?.('change', handleMotionPreferenceChange);
      window.removeEventListener('scroll', handleScrollActivity, { capture: true });
      window.removeEventListener('pointerdown', handlePointerOrContextActivity, { capture: true });
      window.removeEventListener('contextmenu', handlePointerOrContextActivity, { capture: true });
      clearHintTimers();
    };
  }, [isDiscoveryLearned, isAnyModalOpen]);

  const handleToggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Fullscreen not supported or blocked in iframe
    }
  };

  const getModeTitle = () => {
    switch (currentMode) {
      case 'practice':
        return 'Prática de Questões';
      case 'error_notebook':
        return 'Caderno de Erros';
      case 'map':
        return 'Mapa de Estudos';
      case 'simulado':
        return 'Modo Simulado';
      case 'metrics':
        return 'Evolução';
      default:
        return 'Silenon';
    }
  };

  const isHintVisible = hintPhase !== 'hidden';

  return (
    <header 
      onDoubleClick={(e) => {
        // Double-click on any non-clickable part toggles fullscreen
        if ((e.target as HTMLElement).closest('button, a, input, select, [role="button"]')) {
          return;
        }
        handleToggleFullscreen();
      }}
      className="sticky top-0 z-40 shrink-0 w-full min-w-full pt-[env(safe-area-inset-top)] bg-transparent select-none"
      style={{ boxSizing: 'border-box' }}
    >
      <div
        aria-hidden="true"
        className="absolute inset-x-0 top-0 -bottom-10 pointer-events-none z-0"
        style={{
          background:
            'linear-gradient(to bottom, color-mix(in srgb, var(--theme-canvas) 100%, transparent) 0%, color-mix(in srgb, var(--theme-canvas) 92%, transparent) 35%, color-mix(in srgb, var(--theme-canvas) 72%, transparent) 58%, color-mix(in srgb, var(--theme-canvas) 40%, transparent) 78%, color-mix(in srgb, var(--theme-canvas) 12%, transparent) 92%, transparent 100%)',
        }}
      />
      <div className="relative z-10 w-full px-2.5 sm:px-4">
        <div className="flex items-center justify-between gap-1.5 sm:gap-2 h-14">
          
          {/* Left: Unified Logo Menu Trigger with Subtle Spring Hint (| -> >) */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 z-10">
            <button
              id="header-menu-logo-btn"
              type="button"
              onClick={onToggleSidebar}
              aria-expanded={isSidebarOpen}
              className="flex items-center px-1.5 py-1 -ml-1 -my-1 rounded-control hover:bg-surface-hover transition-colors cursor-pointer group text-left min-w-0"
              title="Menu Lateral (Ctrl+B)"
              aria-label="Menu Lateral"
            >
              <motion.span
                aria-hidden="true"
                initial={false}
                animate={{
                  width: isHintVisible ? 10 : 0,
                  opacity: hintPhase === 'chevron' ? 1 : hintPhase === 'bar' ? 0.72 : 0,
                  marginRight: isHintVisible ? 6 : 0,
                }}
                transition={{
                  type: 'spring',
                  stiffness: 420,
                  damping: 26,
                  mass: 0.65,
                }}
                className="inline-flex items-center justify-center overflow-visible shrink-0 text-accent pointer-events-none"
              >
                <svg
                  width="10"
                  height="20"
                  viewBox="0 0 10 20"
                  fill="none"
                  className="overflow-visible shrink-0"
                >
                  <motion.path
                    initial={false}
                    animate={{
                      d: hintPhase === 'chevron' ? CHEVRON_PATH : BAR_PATH,
                    }}
                    transition={{
                      type: 'spring',
                      stiffness: 460,
                      damping: 18,
                      mass: 0.65,
                    }}
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </motion.span>

              <SilenonLogo size={28} />
              <span className="hidden min-[380px]:inline ml-1.5 sm:ml-2 text-base sm:text-lg font-bold tracking-tight text-primary theme-text-primary group-hover:text-accent transition-colors truncate">
                Silenon
              </span>
            </button>

            {/* Current app mode indicator: only on extra large displays (>1600px) */}
            <div className="hidden min-[1600px]:flex items-center gap-2 text-xs text-muted pl-2 border-l border-border shrink-0">
              <span className="font-medium text-secondary theme-text-secondary">
                {getModeTitle()}
              </span>
              {filters && filters.subject !== 'all' && (
                <span className="px-2.5 py-0.5 rounded-pill bg-accent-subtle text-accent-subtle-text border border-accent-subtle-border text-[11px] font-medium">
                  {filters.subject}
                </span>
              )}
            </div>
          </div>

          {/* Centralized Draggable Mode Switcher: In top header for desktop (>= lg / 1024px) */}
          <div className="hidden lg:flex absolute left-1/2 -translate-x-1/2 top-1/2 -translate-y-1/2 w-full max-w-lg xl:max-w-xl px-2 pointer-events-none z-20 justify-center">
            <div className="w-full pointer-events-auto">
              <DraggableModeSwitcher
                variant="header"
                currentMode={currentMode}
                onSelectMode={onSelectMode}
                errorCount={errorCount}
                dragProgress={modeDragProgress}
                dragChannel={modeDragChannel}
                onDragProgress={onModeDragProgress}
              />
            </div>
          </div>

          {/* Right Controls: Streak & XP Badge, AI Assistant, Draggable Theme, Pause */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 z-10 ml-auto">
            {/* Streak & XP Indicator (aligned to h-9 starting at xl / 1280px) */}
            <button
              id="header-xp-panel-btn"
              type="button"
              onClick={onOpenXPPerformance}
              className="hidden xl:flex items-center gap-1.5 h-9 px-3 text-xs rounded-pill font-medium shrink-0 xp-header-pill border hover:opacity-90 active:scale-98 transition-all cursor-pointer shadow-2xs"
              title="Painel de Desempenho e Metas"
            >
              <div className="flex items-center gap-1 font-semibold">
                <Flame aria-hidden="true" className="w-3.5 h-3.5 xp-flame-icon shrink-0" />
                <span className="xp-streak-text">{stats.streak_days}d</span>
              </div>
              <span aria-hidden="true" className="opacity-25 xp-streak-text">|</span>
              <div className="flex items-center gap-1 font-semibold">
                <Award aria-hidden="true" className="w-3.5 h-3.5 xp-badge-icon shrink-0" />
                <span className="xp-badge-text">{stats.xp_points} XP</span>
              </div>
            </button>

            {/* 1. Discrete AI Assistant / BYOK Configuration Button */}
            {onOpenAIAssistant && (
              <button
                id="header-ai-assistant-btn"
                type="button"
                onClick={onOpenAIAssistant}
                aria-pressed={isAIAssistantOpen}
                className={`inline-flex items-center justify-center h-9 px-2.5 rounded-control transition-colors border cursor-pointer shrink-0 ${
                  isAIAssistantOpen
                    ? 'bg-accent-subtle text-accent border-accent-subtle-border shadow-2xs'
                    : 'bg-surface-subtle hover:bg-surface-hover text-secondary hover:text-primary border-transparent'
                }`}
                title="Abrir Assistente de Estudos"
                aria-label="Abrir Assistente de Estudos"
              >
                <StriveIcon className="w-4 h-4" />
              </button>
            )}

            {/* 2. Draggable Theme Toggle */}
            <DraggableThemeSwitcher
              theme={theme}
              onToggleTheme={onToggleTheme}
              onTriggerDevMode={onOpenKitchenSink}
            />

            {/* Pause / Resume Button */}
            {onTogglePause && (
              <button
                id="header-toggle-pause-btn"
                type="button"
                onClick={onTogglePause}
                aria-pressed={isPaused}
                className={`inline-flex items-center justify-center h-9 w-9 rounded-control transition-colors border shrink-0 cursor-pointer ${
                  isPaused
                    ? 'bg-accent-subtle text-accent border-accent-subtle-border font-semibold shadow-2xs'
                    : 'bg-surface-subtle hover:bg-surface-hover text-secondary hover:text-primary border-transparent'
                }`}
                title={isPaused ? "Retomar estudo (Espaço)" : "Pausar estudo (Espaço)"}
                aria-label={isPaused ? "Retomar estudo" : "Pausar estudo"}
              >
                {isPaused ? (
                  <Play aria-hidden="true" className="w-4 h-4 fill-current" />
                ) : (
                  <Pause aria-hidden="true" className="w-4 h-4" />
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </header>
  );
};
