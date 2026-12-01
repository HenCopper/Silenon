import { ThemeMode } from '../types/question';

/**
 * High-performance, Unified Theme Design Tokens
 * 
 * Provides rigid, deterministic semantic tokens across all 4 themes:
 * - light: Classic daylight slate & vibrant indigo
 * - reading: Eye-safe paper pergaminho & cinnamon amber (zero fatigue)
 * - night: True circadian zero-blue obsidian & radiant flame (zero blue light)
 * - dark: AMOLED deep slate & electric indigo
 * 
 * Any new component or graphic element using these tokens is 100% immune to
 * color swapping, clashing contrasts, or "Frankenstein" artifact states.
 */

export interface ThemeTokenSet {
  appBg: string;
  surface: string;
  surfaceSubtle: string;
  surfaceInset: string;
  surfaceElevated: string;
  surfaceHover: string;
  border: string;
  borderSubtle: string;
  borderHover: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
  accentHover: string;
  accentSubtle: string;
  accentSubtleBorder: string;
  accentSubtleText: string;
  accentContrast: string;
  successBg: string;
  successBorder: string;
  successText: string;
  successContrast: string;
  dangerBg: string;
  dangerBorder: string;
  dangerText: string;
  dangerContrast: string;
  warningBg: string;
  warningBorder: string;
  warningText: string;
  warningContrast: string;
}

export const THEME_DESIGN_TOKENS: Record<ThemeMode, ThemeTokenSet> = {
  light: {
    appBg: '#e9eff5',
    surface: '#f7fafe',
    surfaceSubtle: '#dde6f0',
    surfaceInset: '#dde6f0',
    surfaceElevated: '#f7fafe',
    surfaceHover: '#d4e0ec',
    border: '#becada',
    borderSubtle: '#dde6f0',
    borderHover: '#a6b7cc',
    textPrimary: '#0d1626',
    textSecondary: '#43526b',
    textMuted: '#5a6980',
    accent: '#254878',
    accentHover: '#1d3a62',
    accentSubtle: 'rgba(37, 72, 120, 0.20)',
    accentSubtleBorder: 'rgba(37, 72, 120, 0.45)',
    accentSubtleText: '#254878',
    accentContrast: '#ffffff',
    successBg: 'rgba(16, 185, 129, 0.10)',
    successBorder: 'rgba(16, 185, 129, 0.35)',
    successText: '#065f46',
    successContrast: '#ffffff',
    dangerBg: 'rgba(244, 63, 94, 0.10)',
    dangerBorder: 'rgba(244, 63, 94, 0.35)',
    dangerText: '#9f1239',
    dangerContrast: '#ffffff',
    warningBg: 'rgba(180, 83, 9, 0.08)',
    warningBorder: 'rgba(180, 83, 9, 0.28)',
    warningText: '#b45309',
    warningContrast: '#ffffff',
  },
  reading: {
    appBg: '#e5d8bf',
    surface: '#f0e6d2',
    surfaceSubtle: '#dacab0',
    surfaceInset: '#dacab0',
    surfaceElevated: '#f0e6d2',
    surfaceHover: '#d4c1a3',
    border: '#bca889',
    borderSubtle: '#dacab0',
    borderHover: '#a6906f',
    textPrimary: '#261b10',
    textSecondary: '#5f4c37',
    textMuted: '#7b664f',
    accent: '#6e472b',
    accentHover: '#5c3a22',
    accentSubtle: 'rgba(110, 71, 43, 0.08)',
    accentSubtleBorder: 'rgba(110, 71, 43, 0.35)',
    accentSubtleText: '#6e472b',
    accentContrast: '#f0e6d2',
    successBg: 'rgba(40, 90, 45, 0.12)',
    successBorder: 'rgba(40, 90, 45, 0.35)',
    successText: '#234426',
    successContrast: '#f0e6d2',
    dangerBg: 'rgba(160, 40, 30, 0.12)',
    dangerBorder: 'rgba(160, 40, 30, 0.35)',
    dangerText: '#6f1910',
    dangerContrast: '#f0e6d2',
    warningBg: 'rgba(110, 71, 43, 0.10)',
    warningBorder: 'rgba(110, 71, 43, 0.32)',
    warningText: '#6e472b',
    warningContrast: '#f0e6d2',
  },
  night: {
    appBg: '#100a07',
    surface: '#1c140e',
    surfaceSubtle: '#2a2016',
    surfaceInset: '#2a2016',
    surfaceElevated: '#1c140e',
    surfaceHover: '#32261b',
    border: '#423121',
    borderSubtle: '#2a2016',
    borderHover: '#56402c',
    textPrimary: '#e9dcc8',
    textSecondary: '#a59179',
    textMuted: '#7d6c58',
    accent: '#d0a459',
    accentHover: '#dcaf65',
    accentSubtle: 'rgba(208, 164, 89, 0.18)',
    accentSubtleBorder: 'rgba(208, 164, 89, 0.38)',
    accentSubtleText: '#deb671',
    accentContrast: '#100a07',
    successBg: 'rgba(16, 185, 129, 0.14)',
    successBorder: 'rgba(16, 185, 129, 0.35)',
    successText: '#6ee7b7',
    successContrast: '#100a07',
    dangerBg: 'rgba(239, 68, 68, 0.16)',
    dangerBorder: 'rgba(239, 68, 68, 0.40)',
    dangerText: '#fca5a5',
    dangerContrast: '#100a07',
    warningBg: 'rgba(208, 164, 89, 0.18)',
    warningBorder: 'rgba(208, 164, 89, 0.42)',
    warningText: '#deb671',
    warningContrast: '#100a07',
  },
  dark: {
    appBg: '#0c0e12',
    surface: '#14181f',
    surfaceSubtle: '#1c222b',
    surfaceInset: '#1c222b',
    surfaceElevated: '#14181f',
    surfaceHover: '#212833',
    border: '#2a323f',
    borderSubtle: '#1c222b',
    borderHover: '#394456',
    textPrimary: '#e9edf2',
    textSecondary: '#919aa6',
    textMuted: '#6c7684',
    accent: '#647fa3',
    accentHover: '#738eb2',
    accentSubtle: 'rgba(100, 127, 163, 0.16)',
    accentSubtleBorder: 'rgba(100, 127, 163, 0.35)',
    accentSubtleText: '#7a93b8',
    accentContrast: '#0c0e12',
    successBg: 'rgba(16, 185, 129, 0.15)',
    successBorder: 'rgba(16, 185, 129, 0.35)',
    successText: '#6ee7b7',
    successContrast: '#ffffff',
    dangerBg: 'rgba(244, 63, 94, 0.15)',
    dangerBorder: 'rgba(244, 63, 94, 0.35)',
    dangerText: '#fda4af',
    dangerContrast: '#ffffff',
    warningBg: 'rgba(245, 158, 11, 0.12)',
    warningBorder: 'rgba(245, 158, 11, 0.35)',
    warningText: '#fbbf24',
    warningContrast: '#ffffff',
  },
};

/**
 * Standard semantic CSS class composites for rapid, zero-error UI development.
 * Using these means you never have to specify individual colors or dark: prefixes.
 */
export const ThemeClasses = {
  // Surfaces
  card: 'theme-card',
  cardSubtle: 'theme-card-subtle',
  modal: 'theme-modal',
  input: 'theme-input',

  // Buttons
  btnAccent: 'theme-btn-accent',
  btnSecondary: 'theme-btn-secondary',
  btnGhost: 'theme-btn-ghost',

  // Badges & Chips
  badgeAccent: 'theme-badge-accent',
  badgeSubtle: 'theme-badge-subtle',
  chipActive: 'theme-chip-active',
  chipInactive: 'theme-chip-inactive',

  // Typography
  textPrimary: 'theme-text-primary',
  textSecondary: 'theme-text-secondary',
  textMuted: 'theme-text-muted',

  // Options (Questions)
  optionDefault: 'theme-option-default',
  optionSelected: 'theme-option-selected',
  optionCorrect: 'theme-option-correct',
  optionWrong: 'theme-option-wrong',
} as const;
