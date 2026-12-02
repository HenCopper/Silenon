import { useState, useEffect, useRef } from 'react';
import { StudyMode } from '../types/question';

interface UseModalsOptions {
  currentMode: StudyMode;
  onSelectMode: (mode: StudyMode) => void;
  filteredQuestionsLength: number;
  onNavigatePrevQuestion: () => void;
  onNavigateNextQuestion: () => void;
  onToggleBookmark: () => void;
  onAttemptOpenAdminDebug?: () => void;
}

export function useModals({
  currentMode,
  onSelectMode,
  filteredQuestionsLength,
  onNavigatePrevQuestion,
  onNavigateNextQuestion,
  onToggleBookmark,
  onAttemptOpenAdminDebug,
}: UseModalsOptions) {
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(false);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState<boolean>(false);
  const [isDatabaseManagerOpen, setIsDatabaseManagerOpen] = useState<boolean>(false);
  const [isAppInfoOpen, setIsAppInfoOpen] = useState<boolean>(false);
  const [isXPPerformanceOpen, setIsXPPerformanceOpen] = useState<boolean>(false);
  const [isUserAccountModalOpen, setIsUserAccountModalOpen] = useState<boolean>(false);
  const [isBYOKModalOpen, setIsBYOKModalOpen] = useState<boolean>(false);
  const [isGlobalAssistantOpen, setIsGlobalAssistantOpen] = useState<boolean>(false);
  const [isAdminDebugOpen, setIsAdminDebugOpen] = useState<boolean>(false);
  const [isPaused, setIsPaused] = useState<boolean>(false);

  const attemptAdminRef = useRef(onAttemptOpenAdminDebug);
  attemptAdminRef.current = onAttemptOpenAdminDebug;

  // Trava de Scroll Centralizada para qualquer modal, menu ou pausa
  const isAnyModalOrOverlayOpen = Boolean(
    isSidebarOpen ||
    isShortcutsOpen ||
    isDatabaseManagerOpen ||
    isAppInfoOpen ||
    isXPPerformanceOpen ||
    isUserAccountModalOpen ||
    isBYOKModalOpen ||
    isGlobalAssistantOpen ||
    isAdminDebugOpen ||
    isPaused
  );

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (isAnyModalOrOverlayOpen) {
      const originalHtmlOverflow = document.documentElement.style.overflow;
      const originalBodyOverflow = document.body.style.overflow;

      document.documentElement.style.overflow = 'hidden';
      document.body.style.overflow = 'hidden';

      return () => {
        document.documentElement.style.overflow = originalHtmlOverflow;
        document.body.style.overflow = originalBodyOverflow;
      };
    }
  }, [isAnyModalOrOverlayOpen]);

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
      const target = e.target as HTMLElement;
      if (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable
      ) {
        return;
      }

      // Check for Question Mark '?' shortcut to open/close shortcuts modal:
      // Handles standard '?', Shift + '/', or Brazilian ABNT2 AltGr + W
      const isAltGr = Boolean(e.getModifierState?.('AltGraph') || (e.altKey && e.ctrlKey));
      const isAltGrW = isAltGr && (e.code === 'KeyW' || e.key.toLowerCase() === 'w');
      const isQuestionMark = e.key === '?' || isAltGrW;

      if (isQuestionMark) {
        e.preventDefault();
        setIsShortcutsOpen(open => !open);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setIsSidebarOpen(open => !open);
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      // Spacebar toggles full-screen blur pause
      if (e.code === 'Space' || e.key === ' ') {
        e.preventDefault();
        setIsPaused(prev => !prev);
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

      if (e.key === 'ArrowRight') {
        e.preventDefault();
        onNavigateNextQuestion();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        onNavigatePrevQuestion();
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        onToggleBookmark();
      }
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [
    currentMode, 
    filteredQuestionsLength, 
    onSelectMode, 
    onNavigateNextQuestion, 
    onNavigatePrevQuestion, 
    onToggleBookmark,
    isBYOKModalOpen,
    isShortcutsOpen,
    isDatabaseManagerOpen,
    isUserAccountModalOpen,
  ]);

  // Shake-to-open Developer Debug Suite (gated upstream to authorized Admin account)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.DeviceMotionEvent === 'undefined') {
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
  }, []);

  // Base pause state whenever screen is paused or any modal is open
  const isBasePaused = 
    isPaused || 
    isSidebarOpen || 
    isShortcutsOpen || 
    isDatabaseManagerOpen || 
    isXPPerformanceOpen || 
    isUserAccountModalOpen ||
    isBYOKModalOpen ||
    isGlobalAssistantOpen ||
    isAdminDebugOpen ||
    currentMode === 'kitchen_sink';

  // Mode-specific pause states
  const isPracticeTimerPaused = isBasePaused || currentMode !== 'practice';
  const isSRSTimerPaused = isBasePaused || currentMode !== 'srs';
  const isErrorTimerPaused = isBasePaused || currentMode !== 'error_notebook';
  const isSimuladoTimerPaused = isBasePaused || currentMode !== 'simulado';

  return {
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
    isBasePaused,
    isPracticeTimerPaused,
    isSRSTimerPaused,
    isErrorTimerPaused,
    isSimuladoTimerPaused,
  };
}
