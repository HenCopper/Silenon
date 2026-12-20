import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'motion/react';
import { Mic, X, AlertCircle } from 'lucide-react';
import { setVoiceOnboardingDone } from '../lib/aiOrchestrator';

interface VoiceOnboardingModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAuthorized: () => void;
}

export const VoiceOnboardingModal: React.FC<VoiceOnboardingModalProps> = ({
  isOpen,
  onClose,
  onAuthorized,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [isRequesting, setIsRequesting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === 'undefined') return null;

  const handleRequestPermissions = async () => {
    setIsRequesting(true);
    setErrorMessage(null);

    try {
      // Request real microphone permission via getUserMedia
      if (
        typeof navigator !== 'undefined' &&
        navigator.mediaDevices &&
        typeof navigator.mediaDevices.getUserMedia === 'function'
      ) {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        // Release probe tracks so Gemini Live API capture initializes cleanly
        stream.getTracks().forEach(track => track.stop());
      }

      // Mark onboarding as completed and start listening immediately
      setVoiceOnboardingDone(true);
      onAuthorized();
    } catch (err: any) {
      console.warn('[VoiceOnboarding] Microphone permission error:', err);
      setErrorMessage(
        'Não foi possível acessar o microfone. Verifique as permissões do navegador ou continue usando o modo de texto.'
      );
    } finally {
      setIsRequesting(false);
    }
  };

  const handleContinueTextOnly = () => {
    setVoiceOnboardingDone(true);
    onClose();
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[65] flex items-center justify-center p-4 overflow-y-auto theme-backdrop-vignette"
      onClick={onClose}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-labelledby="voice-onboarding-modal-title"
        initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.94, y: 14 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={prefersReducedMotion ? { duration: 0.01 } : { type: 'spring', stiffness: 330, damping: 26 }}
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-lg max-h-[90dvh] overflow-y-auto theme-modal rounded-modal p-6 sm:p-7 shadow-2xl space-y-5 my-auto"
      >
        <button
          type="button"
          onClick={onClose}
          className="absolute top-4 right-4 min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-control text-muted hover:text-primary hover:bg-surface-hover transition-colors cursor-pointer"
          aria-label="Fechar"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>

        {/* Header */}
        <div className="flex items-center gap-3.5 pr-8">
          <div className="w-12 h-12 rounded-card bg-accent-subtle border border-accent-subtle-border text-accent flex items-center justify-center shrink-0">
            <Mic className="w-6 h-6" aria-hidden="true" />
          </div>
          <div className="space-y-0.5 min-w-0">
            <h3
              id="voice-onboarding-modal-title"
              className="text-lg sm:text-xl font-bold text-primary theme-text-primary leading-snug"
            >
              <span className="block">Está com dificuldades?</span>
              <span className="block">Sem pressa! Aqui você tem voz!</span>
            </h3>
          </div>
        </div>

        {/* Explanation Body */}
        <div className="p-4 rounded-card bg-surface-subtle border border-border">
          <p className="text-sm text-primary theme-text-primary leading-relaxed font-medium">
            É simples: você lê e comenta sobre qualquer questão em voz alta, transcrevemos sua fala e analisamos seus principais pontos fracos em evidência para te guiar no caminho certo!
          </p>
        </div>

        {/* Call to Action below the container */}
        <div className="space-y-1">
          <p className="text-xs sm:text-sm font-semibold text-accent leading-snug">
            <span className="block">Use o Otto e permita que analisemos suas dificuldades!</span>
            <span className="block">Como você faria essa questão?</span>
          </p>
        </div>

        {errorMessage && (
          <div role="alert" className="p-3 rounded-card bg-danger-bg border border-danger-border text-danger text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            onClick={errorMessage ? handleContinueTextOnly : onClose}
            className="min-h-[36px] px-4 py-2 rounded-control bg-surface-subtle hover:bg-surface-hover text-secondary border border-border text-xs font-medium transition-colors cursor-pointer"
          >
            {errorMessage ? 'Continuar por texto' : 'Agora não'}
          </button>

          <button
            type="button"
            onClick={handleRequestPermissions}
            disabled={isRequesting}
            className="min-h-[36px] inline-flex items-center justify-center gap-2 px-5 py-2 rounded-control theme-btn-accent font-semibold text-xs sm:text-sm transition-all cursor-pointer shadow-sm disabled:opacity-50"
          >
            <Mic className="w-4 h-4" aria-hidden="true" />
            <span>
              {isRequesting
                ? 'Solicitando acesso...'
                : errorMessage
                ? 'Tentar Microfone Novamente'
                : 'Permitir Microfone e Voz'}
            </span>
          </button>
        </div>
      </motion.div>
    </div>,
    document.body
  );
};
