import { useState, useEffect } from 'react';
import { StudyMode } from '../types/question';

interface UseModalsOptions {
  currentMode: StudyMode;
  externalOverlaysOpen?: boolean;
}

export function useModals({ currentMode, externalOverlaysOpen = false }: UseModalsOptions) {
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

  // Trava de Scroll Centralizada para qualquer modal, menu, overlay externo ou pausa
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
    isPaused ||
    externalOverlaysOpen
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

  // Base pause state whenever screen is paused or any modal/overlay is open
  const isBasePaused =
    isPaused ||
    isSidebarOpen ||
    isShortcutsOpen ||
    isDatabaseManagerOpen ||
    isAppInfoOpen ||
    isXPPerformanceOpen ||
    isUserAccountModalOpen ||
    isBYOKModalOpen ||
    isGlobalAssistantOpen ||
    isAdminDebugOpen ||
    Boolean(externalOverlaysOpen) ||
    currentMode === 'kitchen_sink';

  // Mode-specific pause states
  const isPracticeTimerPaused = isBasePaused || currentMode !== 'practice';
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
    isAnyModalOrOverlayOpen,
    isBasePaused,
    isPracticeTimerPaused,
    isErrorTimerPaused,
    isSimuladoTimerPaused,
  };
}
