// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { ThemeMode } from '../../types/question';
import {
  applyInterpolatedTheme,
  clearInterpolatedTheme,
  lerpRGBA,
} from '../themeInterpolator';
import { THEME_DESIGN_TOKENS, ThemeTokenSet } from '../themeTokens';

function normalizeTokenColorToRgb(color: string): string {
  const trimmed = color.trim().toLowerCase();
  if (trimmed.startsWith('#')) {
    const hex = trimmed.slice(1);
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    return `rgb(${r}, ${g}, ${b})`;
  }
  const rgbaMatch = trimmed.match(
    /^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([0-9.]+)\s*\)$/
  );
  if (rgbaMatch) {
    const r = Number(rgbaMatch[1]);
    const g = Number(rgbaMatch[2]);
    const b = Number(rgbaMatch[3]);
    const a = Number(Number(rgbaMatch[4]).toFixed(3));
    return a >= 0.999 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${a})`;
  }
  return trimmed;
}

const CSS_VAR_TO_TOKEN_KEY: Array<[string, keyof ThemeTokenSet]> = [
  ['--theme-app-bg', 'appBg'],
  ['--theme-surface', 'surface'],
  ['--theme-surface-subtle', 'surfaceSubtle'],
  ['--theme-surface-inset', 'surfaceInset'],
  ['--theme-surface-elevated', 'surfaceElevated'],
  ['--theme-surface-hover', 'surfaceHover'],
  ['--theme-border', 'border'],
  ['--theme-border-subtle', 'borderSubtle'],
  ['--theme-border-hover', 'borderHover'],
  ['--theme-text-primary', 'textPrimary'],
  ['--theme-text-secondary', 'textSecondary'],
  ['--theme-text-muted', 'textMuted'],
  ['--theme-accent', 'accent'],
  ['--theme-accent-hover', 'accentHover'],
  ['--theme-accent-subtle', 'accentSubtle'],
  ['--theme-accent-subtle-border', 'accentSubtleBorder'],
  ['--theme-accent-subtle-text', 'accentSubtleText'],
  ['--theme-accent-contrast', 'accentContrast'],
  ['--theme-success-bg', 'successBg'],
  ['--theme-success-border', 'successBorder'],
  ['--theme-success-text', 'successText'],
  ['--theme-success-contrast', 'successContrast'],
  ['--theme-danger-bg', 'dangerBg'],
  ['--theme-danger-border', 'dangerBorder'],
  ['--theme-danger-text', 'dangerText'],
  ['--theme-danger-contrast', 'dangerContrast'],
  ['--theme-warning-bg', 'warningBg'],
  ['--theme-warning-border', 'warningBorder'],
  ['--theme-warning-text', 'warningText'],
  ['--theme-warning-contrast', 'warningContrast'],
];

describe('themeInterpolator', () => {
  afterEach(() => {
    clearInterpolatedTheme();
  });

  it('matches THEME_DESIGN_TOKENS exactly at t = 0 and t = 1 for every theme pair', () => {
    const pairs: Array<[ThemeMode, ThemeMode]> = [
      ['light', 'dark'],
      ['dark', 'reading'],
      ['reading', 'night'],
      ['night', 'light'],
    ];

    for (const [themeA, themeB] of pairs) {
      applyInterpolatedTheme(themeA, themeB, 0);
      for (const [cssVar, tokenKey] of CSS_VAR_TO_TOKEN_KEY) {
        const applied = document.documentElement.style.getPropertyValue(cssVar).trim();
        expect(applied).toBe(normalizeTokenColorToRgb(THEME_DESIGN_TOKENS[themeA][tokenKey]));
      }

      applyInterpolatedTheme(themeA, themeB, 1);
      for (const [cssVar, tokenKey] of CSS_VAR_TO_TOKEN_KEY) {
        const applied = document.documentElement.style.getPropertyValue(cssVar).trim();
        expect(applied).toBe(normalizeTokenColorToRgb(THEME_DESIGN_TOKENS[themeB][tokenKey]));
      }
    }
  });

  it('handles NaN and non-finite progress safely without emitting NaN in CSS variables', () => {
    expect(lerpRGBA([10, 20, 30, 1], [100, 150, 200, 1], Number.NaN)).toBe('rgb(10, 20, 30)');
    expect(lerpRGBA([10, 20, 30, 1], [100, 150, 200, 1], Number.POSITIVE_INFINITY)).toBe('rgb(10, 20, 30)');

    applyInterpolatedTheme('light', 'night', Number.NaN);
    const bgVal = document.documentElement.style.getPropertyValue('--theme-app-bg');
    expect(bgVal).not.toContain('NaN');
    expect(bgVal).toBe(normalizeTokenColorToRgb(THEME_DESIGN_TOKENS.light.appBg));
  });
});
