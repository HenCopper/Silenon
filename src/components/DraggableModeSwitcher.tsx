import React from 'react';
import { BrainCircuit, AlertTriangle, Timer, BarChart3 } from 'lucide-react';
import { StudyMode } from '../types/question';
import { DraggablePillSwitcher, PillSwitcherItem } from './DraggablePillSwitcher';
import { SilenonOutlineIcon } from './SilenonLogo';
import type { DragProgressChannel } from '../hooks/usePointerDrag';

export interface SwitcherTabItem {
  id: string;
  label: string;
  icon?: React.FC<{ className?: string }>;
  badgeDot?: boolean;
}

interface DraggableModeSwitcherProps {
  currentMode: StudyMode | string;
  onSelectMode: (mode: any) => void;
  errorCount?: number;
  dragProgress?: { activeIndex: number; offsetFraction: number; isDragging: boolean } | null;
  dragChannel?: DragProgressChannel | null;
  onDragProgress?: (dragProgress: { activeIndex: number; offsetFraction: number; isDragging: boolean }) => void;
  variant?: 'header' | 'bottom-bar';
  tabs?: SwitcherTabItem[];
  title?: string;
}

interface ModeItem extends SwitcherTabItem {
  id: StudyMode;
  icon: React.FC<{ className?: string }>;
}

export const MODES: ModeItem[] = [
  { id: 'practice', label: 'Prática', icon: BrainCircuit },
  { id: 'error_notebook', label: 'Erros', icon: AlertTriangle },
  { id: 'map', label: 'Mapa', icon: SilenonOutlineIcon },
  { id: 'simulado', label: 'Simulado', icon: Timer },
  { id: 'metrics', label: 'Evolução', icon: BarChart3 },
];

export const DraggableModeSwitcher: React.FC<DraggableModeSwitcherProps> = ({
  currentMode,
  onSelectMode,
  errorCount = 0,
  dragProgress,
  dragChannel,
  onDragProgress,
  variant = 'header',
  tabs,
  title = 'Clique diretamente ou arraste para alternar abas',
}) => {
  const rawItems: SwitcherTabItem[] = tabs && tabs.length > 0 ? tabs : MODES;
  const isBottomBar = variant === 'bottom-bar';

  const pillItems: PillSwitcherItem<string>[] = rawItems.map((mode) => {
    const Icon = mode.icon;
    return {
      id: mode.id,
      label: mode.label,
      renderContent: () =>
        isBottomBar ? (
          <>
            {Icon && <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />}
            <span className="text-[10px] sm:text-[11px] font-medium leading-tight mt-0.5 tracking-tight truncate max-w-full">
              {mode.label}
            </span>

            {mode.badgeDot && (
              <span className="absolute top-1.5 right-2 w-1.5 h-1.5 rounded-pill bg-accent pointer-events-none z-20" />
            )}

            {mode.id === 'error_notebook' && errorCount > 0 && (
              <span
                className="absolute top-[0.125rem] right-[0.25rem] sm:right-[0.375rem] px-[0.3rem] py-[0.1rem] text-[0.625rem] sm:text-[0.6875rem] font-bold rounded-pill bg-danger-bg text-danger border border-danger-border shadow-2xs leading-none pointer-events-none z-20 min-w-[1.125rem] h-[1.125rem] flex items-center justify-center tabular-nums"
                title={`${errorCount} questões no caderno de erros`}
              >
                {errorCount > 99 ? '99+' : errorCount}
              </span>
            )}
          </>
        ) : (
          <>
            {Icon && <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
            <span className="truncate">{mode.label}</span>

            {mode.badgeDot && (
              <span className="w-1.5 h-1.5 rounded-pill bg-accent shrink-0 pointer-events-none" />
            )}

            {mode.id === 'error_notebook' && errorCount > 0 && (
              <span
                className="absolute -top-[0.35rem] right-[0.125rem] sm:right-[0.25rem] px-[0.3rem] py-[0.1rem] text-[0.625rem] sm:text-[0.6875rem] font-bold rounded-pill bg-danger-bg text-danger border border-danger-border shadow-2xs leading-none pointer-events-none z-20 min-w-[1.125rem] h-[1.125rem] flex items-center justify-center tabular-nums"
                title={`${errorCount} questões no caderno de erros`}
              >
                {errorCount > 99 ? '99+' : errorCount}
              </span>
            )}
          </>
        ),
    };
  });

  return (
    <DraggablePillSwitcher
      items={pillItems}
      activeId={String(currentMode)}
      externalProgress={dragProgress}
      externalProgressChannel={dragChannel}
      dragThreshold={5}
      stopPointerDownPropagation={true}
      useFadeOpacity={true}
      title={title}
      containerClassName={`relative flex items-center w-full select-none touch-none ${
        isBottomBar ? 'p-0.5 rounded-card theme-card-subtle' : 'p-1 rounded-card theme-card-subtle'
      }`}
      containerStyle={{ boxShadow: 'inset 0 1px 2px rgba(0, 0, 0, 0.05)' }}
      indicatorClassName="absolute bg-surface text-primary theme-text-primary shadow-xs border border-border/70 pointer-events-none rounded-control"
      buttonClassName={(isActive) =>
        isBottomBar
          ? `relative z-10 flex-1 w-0 basis-0 min-w-0 flex flex-col items-center justify-center py-1.5 px-0.5 rounded-control transition-colors whitespace-nowrap cursor-pointer select-none ${
              isActive
                ? 'text-primary theme-text-primary font-bold'
                : 'text-secondary theme-text-secondary hover:text-primary'
            }`
          : `relative z-10 flex-1 w-0 basis-0 min-w-0 flex items-center justify-center gap-1 sm:gap-1.5 py-1.5 px-1 sm:px-1.5 text-[11px] sm:text-xs font-semibold rounded-control transition-colors whitespace-nowrap cursor-pointer select-none ${
              isActive
                ? 'text-primary theme-text-primary font-bold'
                : 'text-secondary theme-text-secondary hover:text-primary'
            }`
      }
      onDragMove={(info) => {
        onDragProgress?.({
          activeIndex: info.activeIndex,
          offsetFraction: info.progress - info.activeIndex,
          isDragging: true,
        });
      }}
      onSelect={(modeId, idx) => {
        onSelectMode(modeId);
        onDragProgress?.({
          activeIndex: idx,
          offsetFraction: 0,
          isDragging: false,
        });
      }}
      onDragEnd={(_hadDragged, finalIdx) => {
        onDragProgress?.({
          activeIndex: finalIdx,
          offsetFraction: 0,
          isDragging: false,
        });
      }}
    />
  );
};
