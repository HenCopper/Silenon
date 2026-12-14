import React, { useEffect, useRef } from 'react';
import { useReducedMotion } from 'motion/react';
import {
  DragProgressChannel,
  ExternalDragProgress,
  useTrackSnapDrag,
} from '../hooks/usePointerDrag';

export interface PillSwitcherItem<T extends string = string> {
  id: T;
  label: string;
  title?: string;
  ariaLabel?: string;
  renderContent: (ctx: { isActive: boolean; dist: number; index: number }) => React.ReactNode;
}

interface DraggablePillSwitcherProps<T extends string = string> {
  items: PillSwitcherItem<T>[];
  activeId: T;
  onSelect: (id: T, index: number) => void;
  externalProgress?: ExternalDragProgress | null;
  externalProgressChannel?: DragProgressChannel | null;
  dragThreshold?: number;
  onDragMove?: (info: {
    progress: number;
    fromIndex: number;
    toIndex: number;
    segmentProgress: number;
    activeIndex: number;
  }) => void;
  onDragEnd?: (hadDragged: boolean, finalIndex: number) => void;
  containerClassName?: string;
  containerStyle?: React.CSSProperties;
  indicatorClassName?: string;
  buttonClassName?: (isActive: boolean, item: PillSwitcherItem<T>) => string;
  useFadeOpacity?: boolean;
  stopPointerDownPropagation?: boolean;
  title?: string;
  role?: React.AriaRole;
  ariaLabel?: string;
}

export function DraggablePillSwitcher<T extends string = string>({
  items,
  activeId,
  onSelect,
  externalProgress,
  externalProgressChannel,
  dragThreshold = 5,
  onDragMove,
  onDragEnd,
  containerClassName = 'relative flex items-center p-1 rounded-xl theme-card-subtle select-none touch-none',
  containerStyle,
  indicatorClassName = 'absolute rounded-lg bg-surface text-primary shadow-xs border border-border/70 pointer-events-none',
  buttonClassName,
  useFadeOpacity = false,
  stopPointerDownPropagation = false,
  title,
  role,
  ariaLabel,
}: DraggablePillSwitcherProps<T>) {
  const containerRef = useRef<HTMLDivElement>(null);
  const indicatorRef = useRef<HTMLDivElement>(null);
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const opacityRafRef = useRef<number | null>(null);
  const pendingProgressRef = useRef<number | null>(null);
  const prefersReducedMotion = Boolean(useReducedMotion());

  const activeIndex = Math.max(
    0,
    items.findIndex((item) => item.id === activeId)
  );

  const applyButtonOpacityDOM = (continuousIdx: number) => {
    if (!useFadeOpacity) return;
    for (let idx = 0; idx < items.length; idx++) {
      const btn = buttonRefs.current[idx];
      if (!btn) continue;
      const dist = Math.abs(continuousIdx - idx);
      btn.style.opacity = String(dist < 0.45 ? 1 : Math.max(0.65, 1 - dist * 0.35));
    }
  };

  const resetButtonOpacityDOM = () => {
    if (!useFadeOpacity) return;
    if (opacityRafRef.current !== null) {
      cancelAnimationFrame(opacityRafRef.current);
      opacityRafRef.current = null;
    }
    pendingProgressRef.current = null;
    for (let idx = 0; idx < items.length; idx++) {
      const btn = buttonRefs.current[idx];
      if (!btn) continue;
      btn.style.opacity = '';
    }
  };

  useEffect(() => {
    return () => {
      if (opacityRafRef.current !== null) {
        cancelAnimationFrame(opacityRafRef.current);
      }
    };
  }, []);

  const {
    isDragging,
    pillGeometry,
    syncGeometry,
    handlePointerDown,
    handlePointerUp,
    handlePointerCancel,
  } = useTrackSnapDrag({
    itemCount: items.length,
    activeIndex,
    containerRef,
    indicatorRef,
    getItemElement: (idx) => buttonRefs.current[idx],
    dragThreshold,
    externalProgress,
    externalProgressChannel,
    useContinuousInterpolation: true,
    onDragMove: (info) => {
      if (useFadeOpacity) {
        pendingProgressRef.current = info.progress;
        if (opacityRafRef.current === null) {
          opacityRafRef.current = requestAnimationFrame(() => {
            opacityRafRef.current = null;
            if (pendingProgressRef.current !== null) {
              applyButtonOpacityDOM(pendingProgressRef.current);
            }
          });
        }
      }
      onDragMove?.({
        progress: info.progress,
        fromIndex: info.fromIndex,
        toIndex: info.toIndex,
        segmentProgress: info.segmentProgress,
        activeIndex,
      });
    },
    onSnap: (finalIdx) => {
      const targetId = items[finalIdx]?.id ?? activeId;
      if (targetId !== activeId) {
        onSelect(targetId, finalIdx);
      } else {
        syncGeometry(finalIdx);
      }
    },
    onDragEnd: (hadDragged, finalIdx) => {
      resetButtonOpacityDOM();
      onDragEnd?.(hadDragged, finalIdx);
    },
  });

  const handleButtonClick = (id: T, index: number) => {
    if (isDragging) return;
    onSelect(id, index);
    syncGeometry(index);
  };

  return (
    <div
      ref={containerRef}
      onPointerDown={(e) => {
        if (stopPointerDownPropagation) {
          e.stopPropagation();
        }
        handlePointerDown(e);
      }}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      className={containerClassName}
      style={containerStyle}
      title={title}
      role={role}
      aria-label={ariaLabel}
    >
      {/* DOM-Anchored Sliding Pill Indicator */}
      {pillGeometry && (
        <div
          ref={indicatorRef}
          aria-hidden="true"
          className={indicatorClassName}
          style={{
            transform: `translate3d(${pillGeometry.left}px, ${pillGeometry.top}px, 0)`,
            width: `${pillGeometry.width}px`,
            height: `${pillGeometry.height}px`,
            transition:
              isDragging || externalProgress?.isDragging || prefersReducedMotion
                ? 'none'
                : 'transform 0.22s cubic-bezier(0.2, 0.8, 0.2, 1), width 0.22s ease',
            willChange: prefersReducedMotion ? 'auto' : 'transform',
            left: 0,
            top: 0,
          }}
        />
      )}

      {items.map((item, idx) => {
        const dist = Math.abs(activeIndex - idx);
        const isActive = dist < 0.45;
        const isSelected = item.id === activeId;

        return (
          <button
            key={item.id}
            ref={(el) => {
              buttonRefs.current[idx] = el;
            }}
            type="button"
            aria-pressed={isSelected}
            aria-label={item.ariaLabel || item.label}
            title={item.title || item.label}
            onClick={(e) => {
              e.stopPropagation();
              handleButtonClick(item.id, idx);
            }}
            style={
              useFadeOpacity
                ? { opacity: isActive ? 1 : Math.max(0.65, 1 - dist * 0.35) }
                : undefined
            }
            className={buttonClassName?.(isActive, item) || ''}
          >
            {item.renderContent({ isActive, dist, index: idx })}
          </button>
        );
      })}
    </div>
  );
}
