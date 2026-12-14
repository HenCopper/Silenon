import React, { useState, useRef, useEffect, useLayoutEffect, useCallback } from 'react';

export interface PillGeometry {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ExternalDragProgress {
  activeIndex: number;
  offsetFraction: number;
  isDragging: boolean;
}

export type DragProgressListener = (progress: ExternalDragProgress | null) => void;

export interface DragProgressChannel {
  getCurrent: () => ExternalDragProgress | null;
  publish: (progress: ExternalDragProgress | null) => void;
  subscribe: (listener: DragProgressListener) => () => void;
}

export function createDragProgressChannel(): DragProgressChannel {
  let current: ExternalDragProgress | null = null;
  const listeners = new Set<DragProgressListener>();
  return {
    getCurrent: () => current,
    publish: (next) => {
      current = next;
      listeners.forEach((listener) => listener(next));
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

interface CachedItemRect {
  left: number;
  top: number;
  width: number;
  height: number;
  center: number;
}

export interface TrackSnapDragProgressInfo {
  progress: number;
  closestIndex: number;
  fromIndex: number;
  toIndex: number;
  segmentProgress: number;
  clampedLeft: number;
  clampedCenter: number;
  itemWidth: number;
}

export interface UseTrackSnapDragOptions {
  itemCount: number;
  activeIndex: number;
  containerRef?: React.RefObject<HTMLElement | null>;
  indicatorRef?: React.RefObject<HTMLElement | null>;
  indicatorAxis?: 'both' | 'x';
  getItemElement: (index: number) => HTMLElement | null;
  dragThreshold?: number;
  externalProgress?: ExternalDragProgress | null;
  externalProgressChannel?: DragProgressChannel | null;
  onDragMove?: (info: TrackSnapDragProgressInfo) => void;
  onSnap?: (finalIndex: number) => void;
  onDragEnd?: (hasDragged: boolean, closestIndex: number) => void;
  useContinuousInterpolation?: boolean;
}

export interface UseTrackSnapDragReturn {
  isDragging: boolean;
  dragProgress: number | null;
  closestIndex: number;
  pillGeometry: PillGeometry | null;
  syncGeometry: (index?: number) => void;
  handlePointerDown: (e: React.PointerEvent) => void;
  handlePointerMove: (e: React.PointerEvent) => void;
  handlePointerUp: (e: React.PointerEvent) => void;
  handlePointerCancel: (e: React.PointerEvent) => void;
}

function interpolateRects(
  items: CachedItemRect[],
  progress: number
): PillGeometry | null {
  if (items.length === 0) return null;
  const maxIdx = items.length - 1;
  const p = Math.max(0, Math.min(maxIdx, progress));
  const fromIdx = Math.floor(p);
  const toIdx = Math.min(maxIdx, fromIdx + 1);
  const t = p - fromIdx;

  const from = items[fromIdx];
  const to = items[toIdx];
  if (!from || !to) return null;

  const fromRight = from.left + from.width;
  const toRight = to.left + to.width;
  const interpLeft = from.left * (1 - t) + to.left * t;
  const interpRight = fromRight * (1 - t) + toRight * t;
  const interpTop = from.top * (1 - t) + to.top * t;
  const interpHeight = from.height * (1 - t) + to.height * t;

  return {
    left: Math.round(interpLeft),
    top: Math.round(interpTop),
    width: Math.round(interpRight - interpLeft),
    height: Math.round(interpHeight),
  };
}

/**
 * Hook para trilhos com elementos segmentados e indicador deslizante com snap (snapping pointer drag).
 * Atualiza o indicador diretamente no DOM via requestAnimationFrame durante o arraste (60 FPS, zero setState por pixel).
 */
export function useTrackSnapDrag({
  itemCount,
  activeIndex,
  containerRef,
  indicatorRef,
  indicatorAxis = 'both',
  getItemElement,
  dragThreshold = 4,
  externalProgress,
  externalProgressChannel,
  onDragMove,
  onSnap,
  onDragEnd,
  useContinuousInterpolation = true,
}: UseTrackSnapDragOptions): UseTrackSnapDragReturn {
  const [pillGeometry, setPillGeometry] = useState<PillGeometry | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [closestIndex, setClosestIndex] = useState<number>(activeIndex);

  const isDraggingRef = useRef(false);
  const isPointerDownRef = useRef(false);
  const hasDraggedRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const startXRef = useRef(0);
  const startLeftRef = useRef(0);
  const startIndexRef = useRef(activeIndex);
  const startCenterRef = useRef(0);
  const closestIndexRef = useRef(activeIndex);
  const activeIndexRef = useRef(activeIndex);
  activeIndexRef.current = activeIndex;

  const cachedItemsRef = useRef<CachedItemRect[]>([]);
  const pendingGeomRef = useRef<PillGeometry | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const externalDraggingRef = useRef(false);
  const windowListenersCleanupRef = useRef<(() => void) | null>(null);

  const externalProgressRef = useRef(externalProgress);
  externalProgressRef.current = externalProgress;

  const getItemElementRef = useRef(getItemElement);
  getItemElementRef.current = getItemElement;
  const onDragMoveRef = useRef(onDragMove);
  onDragMoveRef.current = onDragMove;
  const onSnapRef = useRef(onSnap);
  onSnapRef.current = onSnap;
  const onDragEndRef = useRef(onDragEnd);
  onDragEndRef.current = onDragEnd;

  const isExternalDragActive = useCallback(() => {
    if (externalDraggingRef.current) return true;
    if (externalProgressRef.current?.isDragging) return true;
    if (externalProgressChannel?.getCurrent()?.isDragging) return true;
    return false;
  }, [externalProgressChannel]);

  const measureAllItems = useCallback((): CachedItemRect[] => {
    const rects: CachedItemRect[] = [];
    for (let i = 0; i < itemCount; i++) {
      const el = getItemElementRef.current(i);
      if (el) {
        const left = el.offsetLeft;
        const top = el.offsetTop;
        const width = el.offsetWidth;
        const height = el.offsetHeight;
        rects.push({
          left,
          top,
          width,
          height,
          center: left + width / 2,
        });
      } else {
        rects.push({ left: 0, top: 0, width: 0, height: 0, center: 0 });
      }
    }
    cachedItemsRef.current = rects;
    return rects;
  }, [itemCount]);

  const applyIndicatorToDOM = useCallback(
    (geom: PillGeometry, disableTransition: boolean) => {
      const el = indicatorRef?.current;
      if (!el) return;
      if (disableTransition) {
        el.style.transition = 'none';
      }
      if (indicatorAxis === 'x') {
        el.style.transform = `translate3d(${geom.left}px, 0, 0)`;
        el.style.width = `${geom.width}px`;
      } else {
        el.style.transform = `translate3d(${geom.left}px, ${geom.top}px, 0)`;
        el.style.width = `${geom.width}px`;
        el.style.height = `${geom.height}px`;
      }
    },
    [indicatorRef, indicatorAxis]
  );

  const cancelPendingRaf = useCallback(() => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    pendingGeomRef.current = null;
  }, []);

  const scheduleIndicatorUpdate = useCallback(
    (geom: PillGeometry) => {
      pendingGeomRef.current = geom;
      if (indicatorRef?.current) {
        if (rafIdRef.current === null) {
          rafIdRef.current = requestAnimationFrame(() => {
            rafIdRef.current = null;
            const next = pendingGeomRef.current;
            if (next) {
              applyIndicatorToDOM(next, true);
            }
          });
        }
      } else if (rafIdRef.current === null) {
        rafIdRef.current = requestAnimationFrame(() => {
          rafIdRef.current = null;
          const next = pendingGeomRef.current;
          if (next) {
            setPillGeometry(next);
          }
        });
      }
    },
    [indicatorRef, applyIndicatorToDOM]
  );

  // Sincroniza a geometria física do pill com base no elemento DOM do botão ativo
  const syncGeometry = useCallback(
    (idx: number = activeIndexRef.current) => {
      const el = getItemElementRef.current(idx);
      if (!el) return;
      const next: PillGeometry = {
        left: Math.round(el.offsetLeft),
        top: Math.round(el.offsetTop),
        width: Math.round(el.offsetWidth),
        height: Math.round(el.offsetHeight),
      };
      if (indicatorRef?.current) {
        indicatorRef.current.style.transition = '';
        applyIndicatorToDOM(next, false);
      }
      setPillGeometry((prev) =>
        prev &&
        prev.left === next.left &&
        prev.top === next.top &&
        prev.width === next.width &&
        prev.height === next.height
          ? prev
          : next
      );
    },
    [indicatorRef, applyIndicatorToDOM]
  );

  // Sincroniza quando activeIndex ou itemCount mudam (fora de arraste)
  useLayoutEffect(() => {
    if (isDraggingRef.current || isExternalDragActive()) return;
    setClosestIndex(activeIndex);
    closestIndexRef.current = activeIndex;
    syncGeometry(activeIndex);
  }, [activeIndex, itemCount, syncGeometry, isExternalDragActive]);

  // Suporte legado a externalProgress por prop (sem recriar ResizeObserver)
  useLayoutEffect(() => {
    if (isDraggingRef.current) return;
    if (externalProgress && externalProgress.isDragging && itemCount > 0) {
      if (!externalDraggingRef.current) {
        externalDraggingRef.current = true;
        measureAllItems();
      }
      const p = externalProgress.activeIndex + externalProgress.offsetFraction;
      const geom = interpolateRects(cachedItemsRef.current, p);
      if (geom) {
        scheduleIndicatorUpdate(geom);
      }
    } else if (externalDraggingRef.current && !externalProgressChannel?.getCurrent()?.isDragging) {
      externalDraggingRef.current = false;
      cancelPendingRaf();
      syncGeometry(activeIndexRef.current);
    }
  }, [
    externalProgress,
    externalProgressChannel,
    itemCount,
    measureAllItems,
    scheduleIndicatorUpdate,
    cancelPendingRaf,
    syncGeometry,
  ]);

  // Canal de sincronizacao externa 60 FPS (zero setState por pixel)
  useEffect(() => {
    if (!externalProgressChannel) return;
    return externalProgressChannel.subscribe((progress) => {
      if (isDraggingRef.current) return;
      if (progress && progress.isDragging && itemCount > 0) {
        if (!externalDraggingRef.current) {
          externalDraggingRef.current = true;
          measureAllItems();
        }
        const p = progress.activeIndex + progress.offsetFraction;
        const geom = interpolateRects(cachedItemsRef.current, p);
        if (geom) {
          scheduleIndicatorUpdate(geom);
        }
      } else if (externalDraggingRef.current) {
        externalDraggingRef.current = false;
        cancelPendingRaf();
        syncGeometry(activeIndexRef.current);
      }
    });
  }, [
    externalProgressChannel,
    itemCount,
    measureAllItems,
    scheduleIndicatorUpdate,
    cancelPendingRaf,
    syncGeometry,
  ]);

  // ResizeObserver estável (sem externalProgress nas dependências)
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const container = containerRef?.current;

    const observer = new ResizeObserver(() => {
      if (!isDraggingRef.current && !isExternalDragActive()) {
        syncGeometry(activeIndexRef.current);
      }
    });

    if (container) {
      observer.observe(container);
    }
    for (let i = 0; i < itemCount; i++) {
      const btn = getItemElementRef.current(i);
      if (btn) {
        observer.observe(btn);
      }
    }

    let cancelled = false;
    if (typeof document !== 'undefined' && 'fonts' in document && document.fonts) {
      void document.fonts.ready
        .then(() => {
          if (!cancelled && !isDraggingRef.current && !isExternalDragActive()) {
            syncGeometry(activeIndexRef.current);
          }
        })
        .catch(() => {});
    }

    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [containerRef, itemCount, syncGeometry, isExternalDragActive]);

  // Window resize fallback estável (sem externalProgress nas dependências)
  useEffect(() => {
    const handleResize = () => {
      if (!isDraggingRef.current && !isExternalDragActive()) {
        syncGeometry(activeIndexRef.current);
      }
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [syncGeometry, isExternalDragActive]);

  const detachWindowListeners = useCallback(() => {
    if (windowListenersCleanupRef.current) {
      windowListenersCleanupRef.current();
      windowListenersCleanupRef.current = null;
    }
  }, []);

  const processDragMove = useCallback(
    (clientX: number) => {
      if (!isPointerDownRef.current) return;
      const items = cachedItemsRef.current;
      if (items.length === 0) return;

      const delta = clientX - startXRef.current;

      if (!hasDraggedRef.current && Math.abs(delta) > dragThreshold) {
        hasDraggedRef.current = true;
        isDraggingRef.current = true;
        if (indicatorRef?.current) {
          indicatorRef.current.style.transition = 'none';
        }
        setIsDragging(true);
      }

      if (!hasDraggedRef.current) return;

      const firstItem = items[0];
      const lastItem = items[items.length - 1];
      const startItem = items[startIndexRef.current] ?? firstItem;
      const count = items.length;

      const targetCenter = startCenterRef.current + delta;
      const minCenter = firstItem.center;
      const maxCenter = lastItem.center;
      const clampedCenter = Math.max(minCenter, Math.min(maxCenter, targetCenter));

      let p = 0;
      if (clampedCenter <= minCenter) {
        p = 0;
      } else if (clampedCenter >= maxCenter) {
        p = count - 1;
      } else {
        for (let i = 0; i < count - 1; i++) {
          const c0 = items[i].center;
          const c1 = items[i + 1].center;
          if (clampedCenter >= c0 && clampedCenter <= c1) {
            const segDist = c1 - c0;
            const t = segDist > 0 ? (clampedCenter - c0) / segDist : 0;
            p = i + t;
            break;
          }
        }
      }

      const fromIdx = Math.floor(p);
      const toIdx = Math.min(count - 1, fromIdx + 1);
      const segmentProgress = p - fromIdx;

      const minLeft = firstItem.left;
      const maxLeft = lastItem.left;
      const clampedLeft = Math.max(minLeft, Math.min(maxLeft, startLeftRef.current + delta));

      let calculatedClosest = 0;
      if (useContinuousInterpolation) {
        calculatedClosest = Math.max(0, Math.min(count - 1, Math.round(p)));
      } else {
        let minDistance = Infinity;
        const currentPillCenter = clampedLeft + startItem.width / 2;
        for (let i = 0; i < count; i++) {
          const dist = Math.abs(currentPillCenter - items[i].center);
          if (dist < minDistance) {
            minDistance = dist;
            calculatedClosest = i;
          }
        }
      }

      closestIndexRef.current = calculatedClosest;

      let nextGeom: PillGeometry;
      if (useContinuousInterpolation) {
        nextGeom = interpolateRects(items, p) ?? {
          left: Math.round(startItem.left),
          top: Math.round(startItem.top),
          width: Math.round(startItem.width),
          height: Math.round(startItem.height),
        };
      } else {
        const target = items[calculatedClosest] ?? firstItem;
        nextGeom = {
          left: Math.round(clampedLeft),
          top: Math.round(target.top),
          width: Math.round(target.width),
          height: Math.round(target.height),
        };
      }

      scheduleIndicatorUpdate(nextGeom);

      if (onDragMoveRef.current) {
        onDragMoveRef.current({
          progress: p,
          closestIndex: calculatedClosest,
          fromIndex: fromIdx,
          toIndex: toIdx,
          segmentProgress,
          clampedLeft,
          clampedCenter,
          itemWidth: items[calculatedClosest]?.width ?? startItem.width,
        });
      }
    },
    [dragThreshold, indicatorRef, scheduleIndicatorUpdate, useContinuousInterpolation]
  );

  const endDragGesture = useCallback(() => {
    if (!isPointerDownRef.current && !isDraggingRef.current) return;
    detachWindowListeners();
    cancelPendingRaf();

    isPointerDownRef.current = false;
    activePointerIdRef.current = null;

    const hadDragged = hasDraggedRef.current;
    const finalClosest = closestIndexRef.current;

    hasDraggedRef.current = false;
    const wasDragging = isDraggingRef.current;
    isDraggingRef.current = false;

    if (indicatorRef?.current) {
      indicatorRef.current.style.transition = '';
    }

    if (wasDragging) {
      setIsDragging(false);
    }
    setClosestIndex(finalClosest);

    if (onDragEndRef.current) {
      onDragEndRef.current(hadDragged, finalClosest);
    }

    if (hadDragged) {
      syncGeometry(finalClosest);
      if (onSnapRef.current) {
        onSnapRef.current(finalClosest);
      }
    } else {
      syncGeometry(activeIndexRef.current);
    }
  }, [detachWindowListeners, cancelPendingRaf, indicatorRef, syncGeometry]);

  // Limpeza ao desmontar
  useEffect(() => {
    return () => {
      detachWindowListeners();
      cancelPendingRaf();
    };
  }, [detachWindowListeners, cancelPendingRaf]);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (e.button !== 0 || itemCount === 0) return;

      // Medir e cachear geometria de todos os itens uma única vez no pointerdown
      const rects = measureAllItems();
      const currentRect = rects[activeIndexRef.current];
      if (!currentRect) return;

      detachWindowListeners();

      isPointerDownRef.current = true;
      hasDraggedRef.current = false;
      activePointerIdRef.current = e.pointerId;
      startXRef.current = e.clientX;
      startLeftRef.current = currentRect.left;
      startIndexRef.current = activeIndexRef.current;
      startCenterRef.current = currentRect.center;
      closestIndexRef.current = activeIndexRef.current;

      const handleWindowMove = (ev: PointerEvent) => {
        if (activePointerIdRef.current !== null && ev.pointerId !== activePointerIdRef.current) {
          return;
        }
        processDragMove(ev.clientX);
      };

      const handleWindowUp = (ev: PointerEvent) => {
        if (activePointerIdRef.current !== null && ev.pointerId !== activePointerIdRef.current) {
          return;
        }
        endDragGesture();
      };

      window.addEventListener('pointermove', handleWindowMove, { passive: true });
      window.addEventListener('pointerup', handleWindowUp);
      window.addEventListener('pointercancel', handleWindowUp);

      windowListenersCleanupRef.current = () => {
        window.removeEventListener('pointermove', handleWindowMove);
        window.removeEventListener('pointerup', handleWindowUp);
        window.removeEventListener('pointercancel', handleWindowUp);
      };
    },
    [itemCount, measureAllItems, detachWindowListeners, processDragMove, endDragGesture]
  );

  // Fonte única de pointermove: listener global anexado no pointerdown (evita disparo duplicado)
  const handlePointerMove = useCallback((_e: React.PointerEvent) => {
    // Intencionalmente vazio para evitar duplicidade com o listener único de window anexado no pointerdown
  }, []);

  const handlePointerUp = useCallback(
    (e: React.PointerEvent) => {
      try {
        const target = e.currentTarget as HTMLElement;
        if (target.hasPointerCapture(e.pointerId)) {
          target.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
      endDragGesture();
    },
    [endDragGesture]
  );

  const handlePointerCancel = useCallback(
    (e: React.PointerEvent) => {
      try {
        const target = e.currentTarget as HTMLElement;
        if (target.hasPointerCapture(e.pointerId)) {
          target.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
      endDragGesture();
    },
    [endDragGesture]
  );

  return {
    isDragging,
    dragProgress: null,
    closestIndex,
    pillGeometry,
    syncGeometry,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handlePointerCancel,
  };
}

export interface UseSwipeActionOptions {
  threshold?: number;
  minOffset?: number;
  maxOffset?: number;
  disabled?: boolean;
  onSwipeTrigger?: () => void;
  onFilterPointerDown?: (e: React.PointerEvent) => boolean;
}

export interface UseSwipeActionReturn {
  isDragging: boolean;
  dragOffset: number;
  isThresholdReached: boolean;
  handlePointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  handlePointerMove: (e: React.PointerEvent<HTMLDivElement>) => void;
  handlePointerUp: (e: React.PointerEvent<HTMLDivElement>) => void;
  handlePointerCancel: () => void;
  reset: () => void;
}

/**
 * Hook para gesto de arrasto linear com limiar de ação horizontal (swipe-to-action).
 * Usado pelo gesto de arrastar para excluir em DatabaseRow.
 */
export function useSwipeAction({
  threshold = 50,
  minOffset = -110,
  maxOffset = 110,
  disabled = false,
  onSwipeTrigger,
  onFilterPointerDown,
}: UseSwipeActionOptions = {}): UseSwipeActionReturn {
  const [dragOffset, setDragOffset] = useState<number>(0);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [isThresholdReached, setIsThresholdReached] = useState<boolean>(false);

  const touchStateRef = useRef<{
    startX: number;
    startY: number;
    hasMovedHorizontal: boolean;
    hasSwiped: boolean;
  } | null>(null);

  const onSwipeTriggerRef = useRef(onSwipeTrigger);
  onSwipeTriggerRef.current = onSwipeTrigger;
  const onFilterPointerDownRef = useRef(onFilterPointerDown);
  onFilterPointerDownRef.current = onFilterPointerDown;

  const reset = useCallback(() => {
    touchStateRef.current = null;
    setIsDragging(false);
    setIsThresholdReached(false);
    setDragOffset(0);
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0) return;

    if (onFilterPointerDownRef.current && !onFilterPointerDownRef.current(e)) {
      return;
    }

    touchStateRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      hasMovedHorizontal: false,
      hasSwiped: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!touchStateRef.current) return;
    const diffX = e.clientX - touchStateRef.current.startX;
    const diffY = e.clientY - touchStateRef.current.startY;

    if (!touchStateRef.current.hasMovedHorizontal) {
      if (Math.abs(diffX) > 6 && Math.abs(diffX) > Math.abs(diffY)) {
        touchStateRef.current.hasMovedHorizontal = true;
        setIsDragging(true);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // pointer capture opcional
        }
      } else if (Math.abs(diffY) > 8) {
        touchStateRef.current = null;
        return;
      }
    }

    if (touchStateRef.current?.hasMovedHorizontal) {
      const clampedX = Math.max(minOffset, Math.min(maxOffset, diffX));
      setDragOffset(clampedX);
      const reached = Math.abs(clampedX) >= threshold;
      touchStateRef.current.hasSwiped = reached;
      setIsThresholdReached(reached);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = touchStateRef.current;
    touchStateRef.current = null;
    setIsDragging(false);
    setIsThresholdReached(false);

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignora
    }

    if (state?.hasSwiped && onSwipeTriggerRef.current) {
      onSwipeTriggerRef.current();
    }
    setDragOffset(0);
  };

  const handlePointerCancel = () => {
    reset();
  };

  return {
    isDragging,
    dragOffset,
    isThresholdReached,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handlePointerCancel,
    reset,
  };
}
