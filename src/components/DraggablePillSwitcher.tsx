import React, { useRef } from 'react';
import { useTrackSnapDrag } from '../hooks/usePointerDrag';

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
  externalProgress?: { activeIndex: number; offsetFraction: number; isDragging: boolean } | null;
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
}

export function DraggablePillSwitcher<T extends string = string>({
  items,
  activeId,
  onSelect,
  externalProgress,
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
}: DraggablePillSwitcherProps<T>) {
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const activeIndex = Math.max(
    0,
    items.findIndex((item) => item.id === activeId)
  );

  const {
    isDragging,
    dragProgress: dragP,
    pillGeometry,
    syncGeometry,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handlePointerCancel,
  } = useTrackSnapDrag({
    itemCount: items.length,
    activeIndex,
    containerRef,
    getItemElement: (idx) => buttonRefs.current[idx],
    dragThreshold,
    externalProgress,
    useContinuousInterpolation: true,
    onDragMove: (info) => {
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
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      className={containerClassName}
      style={containerStyle}
      title={title}
    >
      {/* DOM-Anchored Sliding Pill Indicator */}
      {pillGeometry && (
        <div
          className={indicatorClassName}
          style={{
            transform: `translate3d(${pillGeometry.left}px, ${pillGeometry.top}px, 0)`,
            width: `${pillGeometry.width}px`,
            height: `${pillGeometry.height}px`,
            transition:
              isDragging || externalProgress?.isDragging
                ? 'none'
                : 'transform 0.22s cubic-bezier(0.2, 0.8, 0.2, 1), width 0.22s ease',
            willChange: 'transform',
            left: 0,
            top: 0,
          }}
        />
      )}

      {items.map((item, idx) => {
        const continuousIdx =
          isDragging && dragP !== null
            ? dragP
            : externalProgress && externalProgress.isDragging
            ? externalProgress.activeIndex + externalProgress.offsetFraction
            : activeIndex;
        const dist = Math.abs(continuousIdx - idx);
        const isActive = dist < 0.45;

        return (
          <button
            key={item.id}
            ref={(el) => {
              buttonRefs.current[idx] = el;
            }}
            type="button"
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
