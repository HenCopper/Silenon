import React, { useState } from 'react';
import {
  Bell,
  Check,
  MessageSquareWarning,
  Mic,
  Palette,
  RotateCcw,
  Wrench,
  Zap,
} from 'lucide-react';

export interface DebugInvokersTabProps {
  activeProfileId?: string;
  activeProfileName?: string;
  onCloseModal: () => void;
  onInvokeWelcomeOnboarding?: () => void;
  onInvokeVoiceOnboarding?: () => void;
  onInvokeKitchenSink?: () => void;
  onInvokeGoogleNudge?: () => void;
  onInvokeReportPortal?: () => void;
  onResetCurrentProfileOnboardingFlags?: () => void;
}

export const DebugInvokersTab: React.FC<DebugInvokersTabProps> = ({
  activeProfileId,
  activeProfileName,
  onCloseModal,
  onInvokeWelcomeOnboarding,
  onInvokeVoiceOnboarding,
  onInvokeKitchenSink,
  onInvokeGoogleNudge,
  onInvokeReportPortal,
  onResetCurrentProfileOnboardingFlags,
}) => {
  const [resetFlagsFeedback, setResetFlagsFeedback] = useState<string | null>(null);

  return (
    <div className="space-y-4">
      <div className="p-4 rounded-2xl bg-surface border border-border space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
          <div>
            <h3 className="text-xs font-bold text-primary flex items-center gap-1.5">
              <Zap className="w-4 h-4 text-accent" />
              Invocadores de Telas &amp; Fluxos
            </h3>
            <p className="text-[11px] text-secondary mt-0.5">
              Abra qualquer tela especial com 1 clique sem precisar limpar os dados do navegador.
            </p>
          </div>
          {activeProfileId && (
            <span className="px-2.5 py-1 rounded-lg bg-surface-subtle border border-border text-[11px] font-mono text-secondary">
              Perfil: {activeProfileName || activeProfileId} ({activeProfileId})
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => {
              onCloseModal();
              onInvokeWelcomeOnboarding?.();
            }}
            className="flex items-center gap-3 p-3.5 rounded-xl border border-border bg-surface-subtle hover:bg-surface-hover transition-colors text-left cursor-pointer group"
          >
            <div className="w-9 h-9 rounded-lg bg-surface border border-border flex items-center justify-center shrink-0 text-accent group-hover:border-accent/40 transition-colors">
              <Wrench className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-primary truncate">
                Guia de Boas-vindas (4 passos)
              </div>
              <div className="text-[11px] text-muted truncate">
                Abre o fluxo inicial de boas-vindas, temas, meta e nuvem.
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              onCloseModal();
              onInvokeVoiceOnboarding?.();
            }}
            className="flex items-center gap-3 p-3.5 rounded-xl border border-border bg-surface-subtle hover:bg-surface-hover transition-colors text-left cursor-pointer group"
          >
            <div className="w-9 h-9 rounded-lg bg-surface border border-border flex items-center justify-center shrink-0 text-accent group-hover:border-accent/40 transition-colors">
              <Mic className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-primary truncate">
                Onboarding de Voz (Otto)
              </div>
              <div className="text-[11px] text-muted truncate">
                Abre o modal de introdução e permissão de microfone do Otto.
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              onCloseModal();
              onInvokeKitchenSink?.();
            }}
            className="flex items-center gap-3 p-3.5 rounded-xl border border-border bg-surface-subtle hover:bg-surface-hover transition-colors text-left cursor-pointer group"
          >
            <div className="w-9 h-9 rounded-lg bg-surface border border-border flex items-center justify-center shrink-0 text-accent group-hover:border-accent/40 transition-colors">
              <Palette className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-primary truncate">
                Theme Kitchen Sink
              </div>
              <div className="text-[11px] text-muted truncate">
                Abre o painel de inspeção visual de componentes e temas.
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              onCloseModal();
              onInvokeGoogleNudge?.();
            }}
            className="flex items-center gap-3 p-3.5 rounded-xl border border-border bg-surface-subtle hover:bg-surface-hover transition-colors text-left cursor-pointer group"
          >
            <div className="w-9 h-9 rounded-lg bg-surface border border-border flex items-center justify-center shrink-0 text-accent group-hover:border-accent/40 transition-colors">
              <Bell className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-primary truncate">
                Nudge de Login Google
              </div>
              <div className="text-[11px] text-muted truncate">
                Exibe o cartão flutuante discreto de sincronização Google.
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              onCloseModal();
              onInvokeReportPortal?.();
            }}
            className="flex items-center gap-3 p-3.5 rounded-xl border border-border bg-surface-subtle hover:bg-surface-hover transition-colors text-left cursor-pointer group"
          >
            <div className="w-9 h-9 rounded-lg bg-surface border border-border flex items-center justify-center shrink-0 text-accent group-hover:border-accent/40 transition-colors">
              <MessageSquareWarning className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-primary truncate">
                Portal /report
              </div>
              <div className="text-[11px] text-muted truncate">
                Navega imediatamente para o portal de suporte e reportes.
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              onResetCurrentProfileOnboardingFlags?.();
              setResetFlagsFeedback(
                `Flags de boas-vindas e voz resetadas para "${activeProfileName || activeProfileId || 'perfil atual'}". Nenhum banco ou progresso foi apagado.`
              );
            }}
            className="flex items-center gap-3 p-3.5 rounded-xl border border-border bg-surface-subtle hover:bg-surface-hover hover:border-warning-border transition-colors text-left cursor-pointer group"
          >
            <div className="w-9 h-9 rounded-lg bg-surface border border-border flex items-center justify-center shrink-0 text-warning">
              <RotateCcw className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-primary truncate">
                Resetar flags de primeira vez do perfil atual
              </div>
              <div className="text-[11px] text-muted truncate">
                Limpa apenas boas-vindas e voz sem apagar bancos nem histórico.
              </div>
            </div>
          </button>
        </div>

        {resetFlagsFeedback && (
          <div className="p-3 rounded-xl bg-success-bg border border-success-border text-success text-xs flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" />
            <span>{resetFlagsFeedback}</span>
          </div>
        )}
      </div>
    </div>
  );
};
