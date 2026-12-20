import React, { useEffect, useState } from 'react';
import { Play } from 'lucide-react';
import { DisableTipsModal, useTipsPreference } from './DisableTipsModal';

interface PauseOverlayProps {
  isOpen: boolean;
  onResume: () => void;
}

export const PauseOverlay: React.FC<PauseOverlayProps> = ({
  isOpen,
  onResume,
}) => {
  const { showTips } = useTipsPreference();
  const [isDisableTipsOpen, setIsDisableTipsOpen] = useState(false);

  // Reset tips modal when pause closes and allow Escape to resume
  useEffect(() => {
    if (!isOpen) {
      setIsDisableTipsOpen(false);
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isDisableTipsOpen) {
        e.preventDefault();
        onResume();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isDisableTipsOpen, onResume]);

  if (!isOpen) return null;

  return (
    <div
      id="pause-screen-overlay"
      onClick={onResume}
      className="fixed inset-0 z-50 flex items-center justify-center p-6 theme-backdrop-vignette cursor-pointer select-none"
    >
      <div 
        role="dialog"
        aria-modal="true"
        aria-labelledby="pause-overlay-title"
        className="flex flex-col items-center text-center space-y-4 max-w-xs w-full theme-modal theme-modal-enter motion-reduce:animate-none p-6 rounded-modal shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2
          id="pause-overlay-title"
          className="text-xl font-medium tracking-tight text-primary theme-text-primary"
        >
          Pausado
        </h2>

        <button
          type="button"
          onClick={onResume}
          className="min-h-[36px] flex items-center justify-center gap-2 px-6 py-2.5 rounded-control theme-btn-accent font-medium text-sm transition-colors cursor-pointer"
        >
          <Play className="w-4 h-4 fill-current" aria-hidden="true" />
          <span>Continuar</span>
        </button>

        {showTips && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setIsDisableTipsOpen(true);
            }}
            className="min-h-[36px] text-xs text-secondary hover:text-primary theme-text-secondary transition-colors cursor-pointer"
            title="Clique para configurar a exibição de dicas"
          >
            Pressione <kbd className="font-mono text-primary bg-surface-subtle px-1.5 py-0.5 rounded-control text-[11px]">Espaço</kbd> ou clique para retomar
          </button>
        )}
      </div>

      <DisableTipsModal
        isOpen={isDisableTipsOpen}
        onClose={() => setIsDisableTipsOpen(false)}
      />
    </div>
  );
};

