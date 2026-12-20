import { useState, useEffect, useCallback, useRef } from 'react';
import { StudyMode } from '../types/question';
import { useHorizontalCarousel } from './useHorizontalCarousel';

export const MODE_KEYS: StudyMode[] = ['practice', 'error_notebook', 'map', 'simulado', 'metrics'];
export const LAST_ACTIVE_MODE_STORAGE_KEY = 'silenon_last_active_mode_v1';

export function parseSavedStudyMode(raw: string | null | undefined): StudyMode | null {
  if (!raw) return null;
  const normalized = raw.trim().toLowerCase();
  switch (normalized) {
    case 'practice':
    case 'pratica':
    case 'prática':
    case 'srs':
    case 'fixacao':
    case 'fixação':
      return 'practice';
    case 'error_notebook':
    case 'erros':
      return 'error_notebook';
    case 'map':
    case 'mapa':
      return 'map';
    case 'simulado':
      return 'simulado';
    case 'metrics':
    case 'metricas':
    case 'métricas':
      return 'metrics';
    default:
      return null;
  }
}

export function saveLastActiveStudyMode(mode: StudyMode | string): void {
  const parsed = parseSavedStudyMode(mode);
  if (typeof window === 'undefined' || !parsed) return;
  try {
    sessionStorage.setItem(LAST_ACTIVE_MODE_STORAGE_KEY, parsed);
  } catch {
    // Ignore sessionStorage errors
  }
  try {
    localStorage.setItem(LAST_ACTIVE_MODE_STORAGE_KEY, parsed);
  } catch {
    // Ignore localStorage errors
  }
}

interface UseStudyCarouselOptions {
  isDevEnvironment: boolean;
  onBeforeModeChange?: (currentMode: StudyMode) => void;
}

export function useStudyCarousel({
  isDevEnvironment,
  onBeforeModeChange,
}: UseStudyCarouselOptions) {
  const [currentMode, setCurrentMode] = useState<StudyMode>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const modeParam = params.get('mode');
      if (
        isDevEnvironment &&
        (modeParam === 'dev' ||
          params.get('dev') === '1' ||
          modeParam === 'kitchen_sink')
      ) {
        return 'kitchen_sink';
      }
      const fromQuery = parseSavedStudyMode(modeParam);
      if (fromQuery) {
        return fromQuery;
      }
      try {
        const fromSession = parseSavedStudyMode(
          sessionStorage.getItem(LAST_ACTIVE_MODE_STORAGE_KEY)
        );
        if (fromSession) return fromSession;
      } catch {
        // Ignore sessionStorage read error
      }
      try {
        const fromLocal = parseSavedStudyMode(
          localStorage.getItem(LAST_ACTIVE_MODE_STORAGE_KEY)
        );
        if (fromLocal) return fromLocal;
      } catch {
        // Ignore localStorage read error
      }
    }
    return 'practice';
  });

  const rightVeilRef = useRef<HTMLDivElement>(null);
  const slideRefs = useRef<(HTMLDivElement | null)[]>([]);
  const currentModeRef = useRef<StudyMode>(currentMode);
  currentModeRef.current = currentMode;

  const onBeforeModeChangeRef = useRef(onBeforeModeChange);
  onBeforeModeChangeRef.current = onBeforeModeChange;

  const isCarouselMode = MODE_KEYS.includes(currentMode);
  const activeModeIndex = Math.max(0, MODE_KEYS.indexOf(currentMode));

  const {
    dragChannel: modeDragChannel,
    handleDragProgress: handleModeDragProgress,
    resetDragProgress: resetModeDragProgress,
    isTransitioning: isModeTransitioning,
    setIsTransitioning: setIsModeTransitioning,
    isDragging,
    carouselContainerRef,
    carouselTrackRef,
    containerWidth,
    continuousPos,
    pixelOffset,
    slideWidthStyle,
    trackWidthStyle,
  } = useHorizontalCarousel({
    itemCount: MODE_KEYS.length,
    activeIndex: activeModeIndex,
    enableContentSwipe: false,
    transitionDurationMs: 320,
    measureDeps: [currentMode],
    onTrackDragUpdate: (pos, dragging) => {
      const slides = slideRefs.current;
      const maxIndex = Math.max(0, MODE_KEYS.length - 1);
      const clampedPos = Math.max(0, Math.min(maxIndex, pos));
      const leftIndex = Math.floor(clampedPos);
      const rightIndex = Math.ceil(clampedPos);
      const settledIndex = Math.round(clampedPos);

      for (let i = 0; i < slides.length; i++) {
        const slide = slides[i];
        if (!slide) continue;
        const nextVisibility = dragging
          ? i === leftIndex || i === rightIndex
            ? 'visible'
            : 'auto'
          : i === settledIndex
            ? 'visible'
            : 'auto';
        if (slide.style.contentVisibility !== nextVisibility) {
          slide.style.contentVisibility = nextVisibility;
        }
      }
    },
    onBeforeIndexChange: () => {
      if (onBeforeModeChangeRef.current) {
        onBeforeModeChangeRef.current(currentModeRef.current);
      }
    },
    onIndexChange: (newIndex) => {
      const targetMode = MODE_KEYS[newIndex];
      if (targetMode) {
        setCurrentMode(targetMode);
      }
    },
  });

  const handleSelectMode = useCallback(
    (newMode: StudyMode) => {
      resetModeDragProgress();
      if (newMode === currentModeRef.current) return;
      if (onBeforeModeChangeRef.current) {
        onBeforeModeChangeRef.current(currentModeRef.current);
      }
      setIsModeTransitioning(true);
      setCurrentMode(newMode);
    },
    [setIsModeTransitioning, resetModeDragProgress]
  );

  // Sync mode with URL query parameter and persist active study mode
  useEffect(() => {
    if (typeof window !== 'undefined') {
      if (MODE_KEYS.includes(currentMode)) {
        saveLastActiveStudyMode(currentMode);
      }
      const url = new URL(window.location.href);
      if (currentMode === 'kitchen_sink') {
        url.searchParams.set('mode', 'kitchen_sink');
        window.history.replaceState(null, '', url.toString());
      } else if (url.searchParams.has('mode')) {
        url.searchParams.delete('mode');
        window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
      }
    }
  }, [currentMode]);

  return {
    currentMode,
    setCurrentMode,
    handleSelectMode,
    modeDragChannel,
    handleModeDragProgress,
    isModeTransitioning,
    setIsModeTransitioning,
    isDragging,
    carouselContainerRef,
    carouselTrackRef,
    rightVeilRef,
    slideRefs,
    containerWidth,
    isCarouselMode,
    activeModeIndex,
    continuousPos,
    pixelOffset,
    slideWidthStyle,
    trackWidthStyle,
  };
}
