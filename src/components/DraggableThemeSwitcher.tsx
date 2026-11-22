import React, { useEffect, useRef } from 'react';
import { Sun, Moon, BookOpen, Eye } from 'lucide-react';
import { ThemeMode } from '../types/question';
import { applyInterpolatedTheme, clearInterpolatedTheme } from '../lib/themeInterpolator';
import { DraggablePillSwitcher, PillSwitcherItem } from './DraggablePillSwitcher';

interface DraggableThemeSwitcherProps {
  theme: ThemeMode;
  onToggleTheme: (newTheme: ThemeMode) => void;
  onTriggerDevMode?: () => void;
}

interface ThemeItem {
  id: ThemeMode;
  label: string;
  icon: React.FC<{ className?: string }>;
}

export const THEMES: ThemeItem[] = [
  { id: 'light', label: 'LightTheme', icon: Sun },
  { id: 'dark', label: 'DarkTheme', icon: Moon },
  { id: 'reading', label: 'ReadingTheme', icon: BookOpen },
  { id: 'night', label: 'NightTheme', icon: Eye },
];

export const DraggableThemeSwitcher: React.FC<DraggableThemeSwitcherProps> = ({
  theme,
  onToggleTheme,
  onTriggerDevMode,
}) => {
  const targetLerpRef = useRef<{ themeA: ThemeMode; themeB: ThemeMode; progress: number } | null>(null);
  const rafIdRef = useRef<number | null>(null);

  // Triple-click detector to activate Developer Theme View if wired
  const clickCountRef = useRef(0);
  const clickTimerRef = useRef<number | null>(null);

  const registerClick = () => {
    clickCountRef.current += 1;
    if (clickTimerRef.current !== null) {
      window.clearTimeout(clickTimerRef.current);
    }

    if (clickCountRef.current >= 3) {
      clickCountRef.current = 0;
      onTriggerDevMode?.();
    } else {
      clickTimerRef.current = window.setTimeout(() => {
        clickCountRef.current = 0;
      }, 650);
    }
  };

  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
      }
      if (clickTimerRef.current !== null) {
        window.clearTimeout(clickTimerRef.current);
      }
      clearInterpolatedTheme();
    };
  }, []);

  const pillItems: PillSwitcherItem<ThemeMode>[] = THEMES.map((item) => {
    const Icon = item.icon;
    const themeIconClass =
      item.id === 'light'
        ? 'theme-btn-icon-light'
        : item.id === 'dark'
        ? 'theme-btn-icon-dark'
        : item.id === 'reading'
        ? 'theme-btn-icon-reading'
        : 'theme-btn-icon-night';

    return {
      id: item.id,
      label: item.label,
      renderContent: () => <Icon className={`w-3.5 h-3.5 shrink-0 ${themeIconClass}`} />,
    };
  });

  return (
    <DraggablePillSwitcher
      items={pillItems}
      activeId={theme}
      dragThreshold={3}
      title="Clique ou arraste para alternar o tema dinamicamente em tempo real"
      containerClassName="relative flex items-center p-1 rounded-lg theme-card-subtle select-none touch-none shrink-0 overflow-hidden"
      indicatorClassName="absolute rounded-lg bg-surface text-accent shadow-xs border border-border/70 pointer-events-none"
      buttonClassName={(isActive) =>
        `relative z-10 flex items-center justify-center p-1.5 rounded-lg text-xs cursor-pointer transition-all ${
          isActive ? 'font-bold scale-105' : 'opacity-70 hover:opacity-100'
        }`
      }
      onDragMove={(info) => {
        const themeA = THEMES[info.fromIndex]?.id || THEMES[0].id;
        const themeB = THEMES[info.toIndex]?.id || THEMES[0].id;
        targetLerpRef.current = { themeA, themeB, progress: info.segmentProgress };

        if (rafIdRef.current === null) {
          rafIdRef.current = requestAnimationFrame(() => {
            if (targetLerpRef.current) {
              applyInterpolatedTheme(
                targetLerpRef.current.themeA,
                targetLerpRef.current.themeB,
                targetLerpRef.current.progress
              );
            }
            rafIdRef.current = null;
          });
        }
      }}
      onSelect={(targetTheme) => {
        registerClick();
        onToggleTheme(targetTheme);
      }}
      onDragEnd={() => {
        if (rafIdRef.current !== null) {
          cancelAnimationFrame(rafIdRef.current);
          rafIdRef.current = null;
        }
        clearInterpolatedTheme();
      }}
    />
  );
};
