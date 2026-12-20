import { Dispatch, SetStateAction, useEffect, useRef } from 'react';
import { StudyMode } from '../types/question';

export interface UseGlobalShortcutsOptions {
  currentMode: StudyMode;
  onSelectMode: (mode: StudyMode) => void;
  filteredQuestionsLength: number;
  onNavigatePrevQuestion: () => void;
  onNavigateNextQuestion: () => void;
  onToggleBookmark: () => void;
  onAttemptOpenAdminDebug?: () => void;
  isAdminEligible?: boolean;
  isBYOKModalOpen: boolean;
  isShortcutsOpen: boolean;
  isDatabaseManagerOpen: boolean;
  isUserAccountModalOpen: boolean;
  setIsSidebarOpen: Dispatch<SetStateAction<boolean>>;
  setIsShortcutsOpen: Dispatch<SetStateAction<boolean>>;
  setIsDatabaseManagerOpen: Dispatch<SetStateAction<boolean>>;
  setIsAppInfoOpen: Dispatch<SetStateAction<boolean>>;
  setIsXPPerformanceOpen: Dispatch<SetStateAction<boolean>>;
  setIsUserAccountModalOpen: Dispatch<SetStateAction<boolean>>;
  setIsBYOKModalOpen: Dispatch<SetStateAction<boolean>>;
  setIsGlobalAssistantOpen: Dispatch<SetStateAction<boolean>>;
  setIsAdminDebugOpen: Dispatch<SetStateAction<boolean>>;
  setIsPaused: Dispatch<SetStateAction<boolean>>;
}

export function useGlobalShortcuts({
  currentMode,
  onSelectMode,
  filteredQuestionsLength,
  onNavigatePrevQuestion,
  onNavigateNextQuestion,
  onToggleBookmark,
  onAttemptOpenAdminDebug,
  isAdminEligible = false,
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
}: UseGlobalShortcutsOptions): void {
  const attemptAdminRef = useRef(onAttemptOpenAdminDebug);
  attemptAdminRef.current = onAttemptOpenAdminDebug;

  const filteredQuestionsLengthRef = useRef(filteredQuestionsLength);
  filteredQuestionsLengthRef.current = filteredQuestionsLength;

  // Global Keyboard Shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Secret Developer Debug Suite shortcut: Alt + Shift + D or Alt + Shift + M (gated upstream to authorized email)
      const shortcutKey = e.key.toLowerCase();
      if (
        e.altKey &&
        e.shiftKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        (shortcutKey === 'm' || shortcutKey === 'd')
      ) {
        e.preventDefault();
        attemptAdminRef.current?.();
        return;
      }

      // Don't trigger navigation/general shortcuts if typing in an input, textarea, select or contenteditable element
      const target = e.target as HTMLElement | null;
      const activeElement =
        typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;

      const isEditableElement = (el: HTMLElement | null): boolean =>
        Boolean(
          el &&
            (el.tagName === 'INPUT' ||
              el.tagName === 'TEXTAREA' ||
              el.tagName === 'SELECT' ||
              el.isContentEditable)
        );

      if (isEditableElement(target) || isEditableElement(activeElement)) {
        return;
      }

      // Check for Question Mark '?' shortcut to open/close shortcuts modal:
      // Handles standard '?', Shift + '/', or Brazilian ABNT2 AltGr + W
      const isAltGr = Boolean(e.getModifierState?.('AltGraph') || (e.altKey && e.ctrlKey));
      const isAltGrW = isAltGr && (e.code === 'KeyW' || e.key.toLowerCase() === 'w');
      const isQuestionMark = e.key === '?' || isAltGrW;

      if (isQuestionMark) {
        e.preventDefault();
        setIsShortcutsOpen((open) => !open);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setIsSidebarOpen((open) => !open);
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const INTERACTIVE_CONTROL_SELECTOR =
        'button, a, input, select, textarea, [role="button"], [role="tab"], [role="switch"], [role="menuitem"], summary';

      const isInteractiveControl = Boolean(
        target?.closest?.(INTERACTIVE_CONTROL_SELECTOR) ||
          activeElement?.closest?.(INTERACTIVE_CONTROL_SELECTOR)
      );

      const hasOpenModalDialog =
        typeof document !== 'undefined' &&
        Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'));

      const canPauseMode =
        currentMode === 'practice' ||
        currentMode === 'error_notebook' ||
        currentMode === 'simulado';

      // Spacebar toggles full-screen blur pause (only in timed study modes, never over open modals or interactive controls)
      if (e.code === 'Space' || e.key === ' ') {
        if (hasOpenModalDialog || isInteractiveControl || !canPauseMode) return;
        e.preventDefault();
        setIsPaused((prev) => !prev);
        return;
      }

      if (e.key === 'Enter' && isInteractiveControl) {
        return;
      }

      if (e.key === 'Escape') {
        if (currentMode === 'kitchen_sink') {
          onSelectMode('practice');
          return;
        }
        if (isBYOKModalOpen) {
          setIsBYOKModalOpen(false);
          return;
        }
        if (isShortcutsOpen || isDatabaseManagerOpen || isUserAccountModalOpen) {
          setIsShortcutsOpen(false);
          setIsDatabaseManagerOpen(false);
          setIsUserAccountModalOpen(false);
          return;
        }
        setIsPaused(false);
        setIsSidebarOpen(false);
        setIsXPPerformanceOpen(false);
        setIsAppInfoOpen(false);
        setIsGlobalAssistantOpen(false);
        setIsAdminDebugOpen(false);
        return;
      }

      if (hasOpenModalDialog) return;

      if (e.key === 'ArrowRight') {
        if (isInteractiveControl || filteredQuestionsLengthRef.current <= 0) return;
        e.preventDefault();
        onNavigateNextQuestion();
      } else if (e.key === 'ArrowLeft') {
        if (isInteractiveControl || filteredQuestionsLengthRef.current <= 0) return;
        e.preventDefault();
        onNavigatePrevQuestion();
      } else if (e.key.toLowerCase() === 'm') {
        if (isInteractiveControl) return;
        e.preventDefault();
        onToggleBookmark();
      }
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [
    currentMode,
    onSelectMode,
    onNavigateNextQuestion,
    onNavigatePrevQuestion,
    onToggleBookmark,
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
  ]);

  // Shake-to-open Developer Debug Suite (only registered when user is admin-eligible)
  useEffect(() => {
    if (
      !isAdminEligible ||
      typeof window === 'undefined' ||
      typeof window.DeviceMotionEvent === 'undefined'
    ) {
      return;
    }

    const PEAK_THRESHOLD_MS2 = 22;
    const PEAK_WINDOW_MS = 700;
    const MIN_PEAK_GAP_MS = 120;
    const COOLDOWN_MS = 3000;

    let lastTriggerAt = 0;
    let peakTimestamps: number[] = [];
    let prevGravitySample: { x: number; y: number; z: number } | null = null;

    const handleDeviceMotion = (event: DeviceMotionEvent) => {
      const now = Date.now();
      if (now - lastTriggerAt < COOLDOWN_MS) return;

      const lin = event.acceleration;
      const hasLinear =
        lin !== null &&
        typeof lin?.x === 'number' &&
        typeof lin?.y === 'number' &&
        typeof lin?.z === 'number';

      let variationMag = 0;

      if (hasLinear && lin) {
        variationMag = Math.hypot(lin.x || 0, lin.y || 0, lin.z || 0);
      } else {
        const grav = event.accelerationIncludingGravity;
        if (
          !grav ||
          typeof grav.x !== 'number' ||
          typeof grav.y !== 'number' ||
          typeof grav.z !== 'number'
        ) {
          return;
        }
        const gx = grav.x;
        const gy = grav.y;
        const gz = grav.z;
        const rawMag = Math.hypot(gx, gy, gz);
        const deltaMag = prevGravitySample
          ? Math.hypot(
              gx - prevGravitySample.x,
              gy - prevGravitySample.y,
              gz - prevGravitySample.z
            )
          : Math.abs(rawMag - 9.81);
        prevGravitySample = { x: gx, y: gy, z: gz };
        variationMag = Math.max(deltaMag, Math.abs(rawMag - 9.81));
      }

      if (variationMag > PEAK_THRESHOLD_MS2) {
        peakTimestamps = peakTimestamps.filter((ts) => now - ts <= PEAK_WINDOW_MS);
        const lastPeak = peakTimestamps[peakTimestamps.length - 1] || 0;
        if (now - lastPeak >= MIN_PEAK_GAP_MS) {
          peakTimestamps.push(now);
        }
        if (peakTimestamps.length >= 2) {
          peakTimestamps = [];
          lastTriggerAt = now;
          attemptAdminRef.current?.();
        }
      }
    };

    window.addEventListener('devicemotion', handleDeviceMotion);
    return () => {
      window.removeEventListener('devicemotion', handleDeviceMotion);
    };
  }, [isAdminEligible]);
}
