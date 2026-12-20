import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  ArrowLeft,
  ArrowRight,
  Check,
  Target,
  Database,
  Layers,
  HardDrive,
  AudioLines,
  Palette,
  Cloud,
  CheckCircle2,
} from 'lucide-react';
import { ForeignLanguageOption, ThemeMode, UserAccount } from '../types/question';
import { THEME_DESIGN_TOKENS } from '../lib/themeTokens';
import { trackTelemetryEvent } from '../lib/telemetry';
import { SilenonLogo } from './SilenonLogo';

export const WELCOME_ONBOARDING_DONE_KEY = 'memoriz_welcome_onboarding_done_v1';
const DEFAULT_PROFILE_ID = 'user_main';

function getWelcomeOnboardingStorageKey(profileId?: string): string {
  const normalizedId = profileId && profileId.trim() ? profileId.trim() : DEFAULT_PROFILE_ID;
  return `${WELCOME_ONBOARDING_DONE_KEY}:${normalizedId}`;
}

function isDefaultProfile(profileId?: string): boolean {
  return !profileId || !profileId.trim() || profileId.trim() === DEFAULT_PROFILE_ID;
}

export function isWelcomeOnboardingDone(profileId?: string): boolean {
  if (typeof window === 'undefined') return true;
  try {
    if (localStorage.getItem(getWelcomeOnboardingStorageKey(profileId)) === '1') {
      return true;
    }
    if (isDefaultProfile(profileId)) {
      return localStorage.getItem(WELCOME_ONBOARDING_DONE_KEY) === '1';
    }
    return false;
  } catch {
    return true;
  }
}

export function markWelcomeOnboardingDone(profileId?: string): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(getWelcomeOnboardingStorageKey(profileId), '1');
    if (isDefaultProfile(profileId)) {
      localStorage.setItem(WELCOME_ONBOARDING_DONE_KEY, '1');
    }
  } catch {
    // Ignore storage errors
  }
}

export function resetWelcomeOnboardingDone(profileId?: string): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(getWelcomeOnboardingStorageKey(profileId));
    if (isDefaultProfile(profileId)) {
      localStorage.removeItem(WELCOME_ONBOARDING_DONE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

interface WelcomeOnboardingModalProps {
  isOpen: boolean;
  onClose: () => void;
  profileId?: string;
  theme: ThemeMode;
  onSelectTheme: (theme: ThemeMode) => void;
  dailyGoalXP: number;
  onUpdateDailyGoalXP: (xp: number) => void;
  foreignLanguage: ForeignLanguageOption;
  onSelectForeignLanguage: (lang: ForeignLanguageOption) => void;
  databasesCount: number;
  totalQuestions: number;
  onOpenDatabaseManager: () => void;
  userAccount: UserAccount;
  onOpenAccountModal: () => void;
}

const THEME_OPTIONS: Array<{
  id: ThemeMode;
  label: string;
  subtitle: string;
}> = [
  { id: 'light', label: 'Claro', subtitle: 'Contraste limpo para o dia' },
  { id: 'dark', label: 'Escuro', subtitle: 'Fundo escuro para pouca luz' },
  { id: 'reading', label: 'Leitura', subtitle: 'Papel suave para longas sessões' },
  { id: 'night', label: 'Noturno', subtitle: 'Tons quentes e baixo brilho para a noite' },
];

const DAILY_XP_PRESETS = [
  { xp: 50, questionsApprox: '~3 questões' },
  { xp: 100, questionsApprox: '~7 questões' },
  { xp: 150, questionsApprox: '~10 questões' },
  { xp: 250, questionsApprox: '~17 questões' },
  { xp: 400, questionsApprox: '~27 questões' },
];

const TOTAL_STEPS = 4;

export const WelcomeOnboardingModal: React.FC<WelcomeOnboardingModalProps> = ({
  isOpen,
  onClose,
  profileId,
  theme,
  onSelectTheme,
  dailyGoalXP,
  onUpdateDailyGoalXP,
  foreignLanguage,
  onSelectForeignLanguage,
  databasesCount,
  totalQuestions,
  onOpenDatabaseManager,
  userAccount,
  onOpenAccountModal,
}) => {
  const [step, setStep] = useState<number>(0);
  const effectiveProfileId = profileId || userAccount.id;

  useEffect(() => {
    if (isOpen) {
      setStep(0);
    }
  }, [isOpen]);

  const handleComplete = () => {
    markWelcomeOnboardingDone(effectiveProfileId);
    void trackTelemetryEvent('feature_used', 'onboarding_done');
    onClose();
  };

  const handleSkipOrDismiss = () => {
    markWelcomeOnboardingDone(effectiveProfileId);
    void trackTelemetryEvent(
      'feature_used',
      step >= TOTAL_STEPS - 1 ? 'onboarding_done' : 'onboarding_skipped'
    );
    onClose();
  };

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (
          document.getElementById('database-manager-card') ||
          document.getElementById('user-account-modal-title')
        ) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        markWelcomeOnboardingDone(effectiveProfileId);
        void trackTelemetryEvent(
          'feature_used',
          step >= TOTAL_STEPS - 1 ? 'onboarding_done' : 'onboarding_skipped'
        );
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose, effectiveProfileId, step]);

  if (!isOpen || typeof document === 'undefined') return null;

  const isGoogleConnected = userAccount.provider === 'google';

  return createPortal(
    <div
      className="fixed inset-0 z-[55] flex items-center justify-center p-3 sm:p-4 theme-backdrop-vignette"
      onClick={handleSkipOrDismiss}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="welcome-onboarding-title"
        onClick={(e) => e.stopPropagation()}
        className="theme-modal theme-modal-enter w-full max-w-lg max-h-[90dvh] rounded-modal shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-border bg-surface-subtle flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <SilenonLogo size={28} />
            <span className="text-xs font-semibold text-secondary truncate">
              Passo {step + 1} de {TOTAL_STEPS}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleSkipOrDismiss}
              className="min-h-[36px] px-2.5 py-1 rounded-control text-xs font-medium text-muted hover:text-primary hover:bg-surface-hover transition-colors cursor-pointer"
            >
              Pular
            </button>
            <button
              type="button"
              onClick={handleSkipOrDismiss}
              className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-control text-muted hover:text-primary hover:bg-surface-hover transition-colors cursor-pointer"
              aria-label="Fechar guia de boas-vindas"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Step Body */}
        <div
          className={`${
            step === 0 ? 'p-4 sm:p-5 space-y-3' : 'p-5 sm:p-6 space-y-5'
          } overflow-y-auto flex-1 min-h-0`}
        >
          {step === 0 && (
            <div className="space-y-3">
              <div className="space-y-1">
                <h2
                  id="welcome-onboarding-title"
                  className="text-lg sm:text-xl font-bold text-primary theme-text-primary leading-tight"
                >
                  Tudo pronto para seus estudos!
                </h2>
                <p className="text-xs sm:text-sm text-secondary theme-text-secondary leading-relaxed">
                  Aproveite o Silenon para resolver questões, entender seus erros e manter sua evolução em dia.
                </p>
              </div>

              <div className="space-y-2">
                <div className="flex items-start gap-3 p-3 rounded-card bg-surface-subtle border border-border">
                  <div className="w-9 h-9 rounded-control bg-accent-subtle border border-accent-subtle-border text-accent flex items-center justify-center shrink-0">
                    <Layers className="w-[18px] h-[18px]" strokeWidth={1.9} aria-hidden="true" />
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-xs font-semibold text-primary">
                      Estudo ativo completo
                    </div>
                    <p className="text-[11px] text-secondary leading-relaxed">
                      Prática com risca de alternativas, Caderno de Erros automático e Simulados cronometrados.
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3 p-3 rounded-card bg-surface-subtle border border-border">
                  <div className="w-9 h-9 rounded-control bg-accent-subtle border border-accent-subtle-border text-accent flex items-center justify-center shrink-0">
                    <HardDrive className="w-[18px] h-[18px]" strokeWidth={1.9} aria-hidden="true" />
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-xs font-semibold text-primary">
                      Funciona mesmo sem internet
                    </div>
                    <p className="text-[11px] text-secondary leading-relaxed">
                      Seus bancos de provas, anotações e histórico ficam salvos no aparelho para estudar a qualquer hora.
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3 p-3 rounded-card bg-surface-subtle border border-border">
                  <div className="w-9 h-9 rounded-control bg-accent-subtle border border-accent-subtle-border text-accent flex items-center justify-center shrink-0">
                    <AudioLines className="w-[18px] h-[18px]" strokeWidth={1.9} aria-hidden="true" />
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-xs font-semibold text-primary">
                      IA integrada quando precisar
                    </div>
                    <p className="text-[11px] text-secondary leading-relaxed">
                      Converse por voz ou texto com o Otto na questão atual ou tire dúvidas e gere diagnósticos no Strive.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent">
                  <Palette className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Aparência</span>
                </div>
                <h2
                  id="welcome-onboarding-title"
                  className="text-lg sm:text-xl font-bold text-primary theme-text-primary leading-tight"
                >
                  Escolha o tema mais confortável
                </h2>
                <p className="text-xs text-secondary theme-text-secondary leading-relaxed">
                  Toque em qualquer opção para aplicar ao vivo agora. Você pode trocar quando quiser no topo da tela.
                </p>
              </div>

              <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-3">
                {THEME_OPTIONS.map((opt) => {
                  const tokens = THEME_DESIGN_TOKENS[opt.id];
                  const isActive = theme === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => onSelectTheme(opt.id)}
                      className={`text-left p-3 rounded-card border transition-all cursor-pointer flex flex-col gap-2.5 ${
                        isActive
                          ? 'border-accent bg-accent-subtle/40 ring-1 ring-accent'
                          : 'border-border bg-surface-subtle hover:border-[var(--theme-border-hover)]'
                      }`}
                    >
                      {/* Miniature live theme preview consuming exact THEME_DESIGN_TOKENS */}
                      <div
                        className="w-full h-16 rounded-control p-2 flex flex-col justify-between overflow-hidden"
                        style={{
                          backgroundColor: tokens.appBg,
                          border: `1px solid ${tokens.border}`,
                        }}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <div
                            className="h-2 w-12 rounded-pill"
                            style={{ backgroundColor: tokens.textPrimary, opacity: 0.85 }}
                          />
                          <div
                            className="h-2.5 w-6 rounded-pill"
                            style={{ backgroundColor: tokens.accent }}
                          />
                        </div>
                        <div
                          className="rounded-control p-1.5 flex items-center justify-between gap-1.5"
                          style={{
                            backgroundColor: tokens.surface,
                            border: `1px solid ${tokens.border}`,
                          }}
                        >
                          <div
                            className="h-1.5 w-16 rounded-pill"
                            style={{ backgroundColor: tokens.textSecondary, opacity: 0.7 }}
                          />
                          <div
                            className="w-2.5 h-2.5 rounded-pill shrink-0"
                            style={{ backgroundColor: tokens.successText }}
                          />
                        </div>
                      </div>

                      <div className="min-w-0">
                        <div className="text-xs font-bold text-primary leading-snug">
                          {opt.label}
                        </div>
                        <div className="text-[11px] text-muted leading-snug mt-0.5">
                          {opt.subtitle}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent">
                  <Target className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Ritmo e banco inicial</span>
                </div>
                <h2
                  id="welcome-onboarding-title"
                  className="text-lg sm:text-xl font-bold text-primary theme-text-primary leading-tight"
                >
                  Meta diária e biblioteca
                </h2>
                <p className="text-xs text-secondary theme-text-secondary leading-relaxed">
                  Defina sua meta de XP por dia e, se quiser, já escolha ou baixe provas na Biblioteca.
                </p>
              </div>

              {/* Daily XP Goal Picker */}
              <div className="p-3.5 rounded-card bg-surface-subtle border border-border space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-primary">Meta diária de XP</span>
                  <span className="text-xs font-mono font-bold text-accent px-2 py-0.5 rounded-pill bg-accent-subtle border border-accent-subtle-border">
                    {dailyGoalXP} XP/dia
                  </span>
                </div>

                <div className="grid grid-cols-2 min-[380px]:grid-cols-3 sm:grid-cols-5 gap-2">
                  {DAILY_XP_PRESETS.map((preset) => {
                    const selected = dailyGoalXP === preset.xp;
                    return (
                      <button
                        key={preset.xp}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => onUpdateDailyGoalXP(preset.xp)}
                        className={`min-h-[44px] px-2 py-2 rounded-control border text-center transition-colors cursor-pointer ${
                          selected
                            ? 'bg-accent text-accent-contrast border-transparent font-bold shadow-xs'
                            : 'bg-surface hover:bg-surface-hover text-primary border-border font-medium'
                        }`}
                      >
                        <div className="text-xs leading-none">{preset.xp} XP</div>
                        <div
                          className={`text-[10px] mt-1 leading-none ${
                            selected ? 'opacity-85' : 'text-muted'
                          }`}
                        >
                          {preset.questionsApprox}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Foreign Language Picker */}
              <div className="p-3.5 rounded-card bg-surface-subtle border border-border flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <span className="text-xs font-semibold text-primary shrink-0">
                  Língua Estrangeira
                </span>
                <div className="grid grid-cols-2 gap-1.5 w-full sm:w-48 shrink-0">
                  {(['Inglês', 'Espanhol'] as ForeignLanguageOption[]).map((lang) => {
                    const selected = foreignLanguage === lang;
                    return (
                      <button
                        key={lang}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => onSelectForeignLanguage(lang)}
                        className={`min-h-[36px] px-2.5 py-1.5 rounded-control border text-xs text-center transition-colors cursor-pointer ${
                          selected
                            ? 'bg-accent text-accent-contrast border-transparent font-bold shadow-xs'
                            : 'bg-surface hover:bg-surface-hover text-primary border-border font-medium'
                        }`}
                      >
                        {lang}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Library Shortcut */}
              <div className="p-3.5 rounded-card bg-surface-subtle border border-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-control bg-surface border border-border text-accent flex items-center justify-center shrink-0">
                    <Database className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-primary">
                      Biblioteca de bancos
                    </div>
                    <p className="text-[11px] text-secondary mt-0.5 leading-snug">
                      {databasesCount > 0
                        ? `${databasesCount} ${databasesCount === 1 ? 'banco ativo' : 'bancos ativos'} (${totalQuestions} questões prontas).`
                        : 'Baixe ou importe um banco de provas para começar.'}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={onOpenDatabaseManager}
                  className="min-h-[36px] px-3.5 py-2 rounded-control theme-btn-secondary text-xs font-semibold whitespace-nowrap cursor-pointer shrink-0"
                >
                  Abrir Biblioteca
                </button>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <h2
                  id="welcome-onboarding-title"
                  className="text-lg sm:text-xl font-bold text-primary theme-text-primary leading-tight"
                >
                  Tudo pronto para começar
                </h2>
                <p className="text-xs sm:text-sm text-secondary theme-text-secondary leading-relaxed">
                  Você já pode estudar normalmente no modo local sem criar conta. Se quiser sincronizar entre aparelhos, conecte sua conta Google.
                </p>
              </div>

              {/* Optional Google Sync Card */}
              <div className="p-4 rounded-card bg-surface-subtle border border-border space-y-3">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-control bg-surface border border-border text-accent flex items-center justify-center shrink-0">
                    {isGoogleConnected ? (
                      <CheckCircle2 className="w-4 h-4 text-success" aria-hidden="true" />
                    ) : (
                      <Cloud className="w-4 h-4" aria-hidden="true" />
                    )}
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-xs font-semibold text-primary">
                      {isGoogleConnected
                        ? 'Sincronização Google ativa'
                        : 'Sincronização na nuvem (opcional)'}
                    </div>
                    <p className="text-[11px] text-secondary leading-relaxed">
                      {isGoogleConnected
                        ? `Conectado como ${userAccount.email || userAccount.name}. Seu progresso fica sincronizado automaticamente.`
                        : 'Salve histórico, bancos e ofensiva na sua conta Google para continuar em outro dispositivo.'}
                    </p>
                  </div>
                </div>

                {!isGoogleConnected && (
                  <button
                    type="button"
                    onClick={() => {
                      markWelcomeOnboardingDone(effectiveProfileId);
                      void trackTelemetryEvent('feature_used', 'onboarding_done');
                      onClose();
                      onOpenAccountModal();
                    }}
                    className="w-full min-h-[36px] py-2 px-3.5 rounded-control theme-btn-secondary text-xs font-semibold cursor-pointer transition-colors"
                  >
                    Conectar conta Google
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer Controls */}
        <div className="px-5 py-3.5 border-t border-border bg-surface-subtle flex items-center justify-between gap-3 shrink-0">
          {/* Progress Dots */}
          <div className="flex items-center gap-1.5" aria-hidden="true">
            {Array.from({ length: TOTAL_STEPS }).map((_, idx) => (
              <span
                key={idx}
                className={`h-1.5 rounded-pill transition-all ${
                  idx === step
                    ? 'w-5 bg-accent'
                    : idx < step
                    ? 'w-1.5 bg-accent/50'
                    : 'w-1.5 bg-border'
                }`}
              />
            ))}
          </div>

          <div className="flex items-center gap-2">
            {step > 0 && (
              <button
                type="button"
                onClick={() => setStep((s) => Math.max(0, s - 1))}
                className="min-h-[36px] inline-flex items-center gap-1 px-3 py-2 rounded-control bg-surface hover:bg-surface-hover text-secondary border border-border text-xs font-medium transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Voltar</span>
              </button>
            )}

            {step < TOTAL_STEPS - 1 ? (
              <button
                type="button"
                onClick={() => setStep((s) => Math.min(TOTAL_STEPS - 1, s + 1))}
                className="min-h-[36px] inline-flex items-center gap-1.5 px-4 py-2 rounded-control theme-btn-accent text-xs font-semibold transition-opacity hover:opacity-95 cursor-pointer shadow-xs"
              >
                <span>Avançar</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleComplete}
                className="min-h-[36px] inline-flex items-center gap-1.5 px-4 py-2 rounded-control theme-btn-accent text-xs font-semibold transition-opacity hover:opacity-95 cursor-pointer shadow-xs"
              >
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Começar a estudar</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
