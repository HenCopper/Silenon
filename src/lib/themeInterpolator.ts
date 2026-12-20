import { ThemeMode } from '../types/question';

export type RGBA = [number, number, number, number];

/**
 * Numeric RGBA definitions for all theme semantic variables.
 * Allows smooth, high-performance mathematical linear interpolation (lerp) during drag.
 */
export const THEME_COLOR_VARS: Record<string, Record<ThemeMode, RGBA>> = {
  '--theme-app-bg': {
    light: [233, 239, 245, 1],
    dark: [12, 14, 18, 1],
    reading: [229, 216, 191, 1],
    night: [16, 10, 7, 1],
  },
  '--theme-surface': {
    light: [247, 250, 254, 1],
    dark: [20, 24, 31, 1],
    reading: [240, 230, 210, 1],
    night: [28, 20, 14, 1],
  },
  '--theme-surface-subtle': {
    light: [221, 230, 240, 1],
    dark: [28, 34, 43, 1],
    reading: [218, 202, 176, 1],
    night: [42, 32, 22, 1],
  },
  '--theme-surface-inset': {
    light: [221, 230, 240, 1],
    dark: [28, 34, 43, 1],
    reading: [218, 202, 176, 1],
    night: [42, 32, 22, 1],
  },
  '--theme-surface-elevated': {
    light: [247, 250, 254, 1],
    dark: [20, 24, 31, 1],
    reading: [240, 230, 210, 1],
    night: [28, 20, 14, 1],
  },
  '--theme-surface-hover': {
    light: [212, 224, 236, 1],
    dark: [33, 40, 51, 1],
    reading: [212, 193, 163, 1],
    night: [50, 38, 27, 1],
  },
  '--theme-border': {
    light: [190, 202, 218, 1],
    dark: [42, 50, 63, 1],
    reading: [188, 168, 137, 1],
    night: [66, 49, 33, 1],
  },
  '--theme-border-subtle': {
    light: [221, 230, 240, 1],
    dark: [28, 34, 43, 1],
    reading: [218, 202, 176, 1],
    night: [42, 32, 22, 1],
  },
  '--theme-border-hover': {
    light: [166, 183, 204, 1],
    dark: [57, 68, 86, 1],
    reading: [166, 144, 111, 1],
    night: [86, 64, 44, 1],
  },
  '--theme-text-primary': {
    light: [13, 22, 38, 1],
    dark: [233, 237, 242, 1],
    reading: [38, 27, 16, 1],
    night: [233, 220, 200, 1],
  },
  '--theme-text-secondary': {
    light: [67, 82, 107, 1],
    dark: [145, 154, 166, 1],
    reading: [95, 76, 55, 1],
    night: [165, 145, 121, 1],
  },
  '--theme-text-muted': {
    light: [90, 105, 128, 1],
    dark: [108, 118, 132, 1],
    reading: [123, 102, 79, 1],
    night: [125, 108, 88, 1],
  },
  '--theme-accent': {
    light: [37, 72, 120, 1],
    dark: [100, 127, 163, 1],
    reading: [110, 71, 43, 1],
    night: [208, 164, 89, 1],
  },
  '--theme-accent-hover': {
    light: [29, 58, 98, 1],
    dark: [115, 142, 178, 1],
    reading: [92, 58, 34, 1],
    night: [220, 175, 101, 1],
  },
  '--theme-accent-subtle': {
    light: [37, 72, 120, 0.2],
    dark: [100, 127, 163, 0.16],
    reading: [110, 71, 43, 0.08],
    night: [208, 164, 89, 0.18],
  },
  '--theme-accent-subtle-border': {
    light: [37, 72, 120, 0.45],
    dark: [100, 127, 163, 0.35],
    reading: [110, 71, 43, 0.35],
    night: [208, 164, 89, 0.38],
  },
  '--theme-accent-subtle-text': {
    light: [37, 72, 120, 1],
    dark: [122, 147, 184, 1],
    reading: [110, 71, 43, 1],
    night: [222, 182, 113, 1],
  },
  '--theme-accent-contrast': {
    light: [255, 255, 255, 1],
    dark: [12, 14, 18, 1],
    reading: [240, 230, 210, 1],
    night: [16, 10, 7, 1],
  },
  '--theme-success-contrast': {
    light: [255, 255, 255, 1],
    dark: [255, 255, 255, 1],
    reading: [240, 230, 210, 1],
    night: [16, 10, 7, 1],
  },
  '--theme-danger-contrast': {
    light: [255, 255, 255, 1],
    dark: [255, 255, 255, 1],
    reading: [240, 230, 210, 1],
    night: [16, 10, 7, 1],
  },
  '--theme-warning-contrast': {
    light: [255, 255, 255, 1],
    dark: [255, 255, 255, 1],
    reading: [240, 230, 210, 1],
    night: [16, 10, 7, 1],
  },
  '--theme-success-bg': {
    light: [16, 185, 129, 0.1],
    dark: [16, 185, 129, 0.15],
    reading: [40, 90, 45, 0.12],
    night: [16, 185, 129, 0.14],
  },
  '--theme-success-border': {
    light: [16, 185, 129, 0.35],
    dark: [16, 185, 129, 0.35],
    reading: [40, 90, 45, 0.35],
    night: [16, 185, 129, 0.35],
  },
  '--theme-success-text': {
    light: [6, 95, 70, 1],
    dark: [110, 231, 183, 1],
    reading: [35, 68, 38, 1],
    night: [110, 231, 183, 1],
  },
  '--theme-danger': {
    light: [225, 29, 72, 1],
    dark: [239, 68, 68, 1],
    reading: [185, 28, 28, 1],
    night: [239, 68, 68, 1],
  },
  '--theme-danger-bg': {
    light: [225, 29, 72, 0.1],
    dark: [239, 68, 68, 0.18],
    reading: [160, 40, 30, 0.12],
    night: [239, 68, 68, 0.16],
  },
  '--theme-danger-border': {
    light: [225, 29, 72, 0.35],
    dark: [239, 68, 68, 0.45],
    reading: [160, 40, 30, 0.35],
    night: [239, 68, 68, 0.4],
  },
  '--theme-danger-text': {
    light: [159, 18, 57, 1],
    dark: [248, 113, 113, 1],
    reading: [111, 25, 16, 1],
    night: [252, 165, 165, 1],
  },
  '--theme-warning-bg': {
    light: [180, 83, 9, 0.08],
    dark: [245, 158, 11, 0.12],
    reading: [110, 71, 43, 0.1],
    night: [208, 164, 89, 0.18],
  },
  '--theme-warning-border': {
    light: [180, 83, 9, 0.28],
    dark: [245, 158, 11, 0.35],
    reading: [110, 71, 43, 0.32],
    night: [208, 164, 89, 0.42],
  },
  '--theme-warning-text': {
    light: [180, 83, 9, 1],
    dark: [251, 191, 36, 1],
    reading: [110, 71, 43, 1],
    night: [222, 182, 113, 1],
  },
  '--xp-track-bg': {
    light: [221, 230, 240, 1],
    dark: [28, 34, 43, 1],
    reading: [218, 202, 176, 1],
    night: [42, 32, 22, 1],
  },
  '--xp-track-border': {
    light: [190, 202, 218, 1],
    dark: [42, 50, 63, 1],
    reading: [188, 168, 137, 1],
    night: [66, 49, 33, 1],
  },
  '--xp-fill-bg': {
    light: [37, 72, 120, 0.2],
    dark: [100, 127, 163, 0.35],
    reading: [110, 71, 43, 0.22],
    night: [208, 164, 89, 0.3],
  },
  '--xp-fill-border': {
    light: [37, 72, 120, 1],
    dark: [100, 127, 163, 1],
    reading: [110, 71, 43, 1],
    night: [208, 164, 89, 1],
  },
  '--xp-header-pill-bg': {
    light: [221, 230, 240, 1],
    dark: [28, 34, 43, 1],
    reading: [218, 202, 176, 1],
    night: [28, 20, 14, 1],
  },
  '--xp-header-pill-border': {
    light: [190, 202, 218, 1],
    dark: [42, 50, 63, 1],
    reading: [188, 168, 137, 1],
    night: [66, 49, 33, 1],
  },
  '--xp-streak-text': {
    light: [13, 22, 38, 1],
    dark: [233, 237, 242, 1],
    reading: [38, 27, 16, 1],
    night: [233, 220, 200, 1],
  },
  '--xp-flame-color': {
    light: [245, 158, 11, 1],
    dark: [251, 191, 36, 1],
    reading: [110, 71, 43, 1],
    night: [208, 164, 89, 1],
  },
  '--xp-badge-text': {
    light: [37, 72, 120, 1],
    dark: [122, 147, 184, 1],
    reading: [110, 71, 43, 1],
    night: [222, 182, 113, 1],
  },
  '--xp-badge-icon': {
    light: [37, 72, 120, 1],
    dark: [100, 127, 163, 1],
    reading: [110, 71, 43, 1],
    night: [208, 164, 89, 1],
  },
};

/**
 * Linearly interpolates two RGBA color tuples with parameter t in [0, 1].
 */
export function lerpRGBA(c1: RGBA, c2: RGBA, t: number): string {
  const safeT = Number.isFinite(t) ? t : 0;
  const clampedT = Math.max(0, Math.min(1, safeT));
  const r = Math.round(c1[0] * (1 - clampedT) + c2[0] * clampedT);
  const g = Math.round(c1[1] * (1 - clampedT) + c2[1] * clampedT);
  const b = Math.round(c1[2] * (1 - clampedT) + c2[2] * clampedT);
  const a = c1[3] * (1 - clampedT) + c2[3] * clampedT;

  if (a >= 0.999) {
    return `rgb(${r}, ${g}, ${b})`;
  }
  return `rgba(${r}, ${g}, ${b}, ${Number(a.toFixed(3))})`;
}

/**
 * Applies interpolated theme CSS variables directly to document.documentElement.style.
 */
export function applyInterpolatedTheme(themeA: ThemeMode, themeB: ThemeMode, progress: number): void {
  if (typeof document === 'undefined' || !document.documentElement) return;
  const root = document.documentElement;
  const safeProgress = Number.isFinite(progress) ? progress : 0;
  const clamped = Math.max(0, Math.min(1, safeProgress));

  for (const [varName, values] of Object.entries(THEME_COLOR_VARS)) {
    const colA = values[themeA] || values.light;
    const colB = values[themeB] || values.dark;
    const interpolated = lerpRGBA(colA, colB, clamped);
    root.style.setProperty(varName, interpolated);
  }
}

/**
 * Removes all temporary inline CSS variable overrides from document.documentElement.style.
 */
export function clearInterpolatedTheme(): void {
  if (typeof document === 'undefined' || !document.documentElement) return;
  const root = document.documentElement;
  for (const varName of Object.keys(THEME_COLOR_VARS)) {
    root.style.removeProperty(varName);
  }
}
