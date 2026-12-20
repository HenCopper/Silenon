import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, Keyboard } from 'lucide-react';

interface KeyboardShortcutsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const KeyboardShortcutsModal: React.FC<KeyboardShortcutsModalProps> = ({
  isOpen,
  onClose,
}) => {
  // Allow Escape close when modal is open
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === 'undefined') return null;

  const shortcuts = [
    { key: '? ou AltGr + W', desc: 'Abrir / Fechar esta janela de atalhos' },
    { key: 'Espaço', desc: 'Pausar / Retomar cronômetro e tela com blur' },
    { key: 'A, B, C, D, E', desc: 'Selecionar alternativa da questão' },
    { key: 'Enter', desc: 'Confirmar resposta selecionada' },
    { key: '→ (Seta Direita)', desc: 'Avançar para a próxima questão' },
    { key: '← (Seta Esquerda)', desc: 'Voltar para a questão anterior' },
    { key: 'M', desc: 'Favoritar / Marcar questão para revisão' },
    { key: 'G', desc: 'Exibir ou ocultar gabarito e resolução comentada' },
    { key: 'Ctrl + B', desc: 'Abrir / Fechar menu principal e filtros' },
    { key: 'Botão Direito', desc: 'Riscar / Eliminar alternativa (ou deslize / toque na tesoura no celular)' },
    { key: 'Esc', desc: 'Fechar modais, pausa e painéis flutuantes' },
  ];

  return createPortal(
    <div 
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[60] flex items-center justify-center theme-backdrop-vignette p-4 overflow-y-auto"
    >
      <div 
        id="shortcuts-modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="keyboard-shortcuts-modal-title"
        className="theme-modal theme-modal-enter rounded-modal max-w-lg w-full shadow-2xl relative my-auto max-h-[90dvh] overflow-hidden flex flex-col"
      >
        <div className="relative z-10 p-4 sm:p-5 bg-surface shrink-0 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 bg-accent-subtle text-accent-subtle-text border border-accent-subtle-border rounded-control shrink-0">
              <Keyboard className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h3
                id="keyboard-shortcuts-modal-title"
                className="font-semibold text-base sm:text-lg text-primary theme-text-primary"
              >
                Atalhos de Teclado
              </h3>
              <p className="text-xs text-muted theme-text-muted">Navegação rápida sem usar o mouse</p>
            </div>
          </div>
          <button 
            type="button"
            onClick={onClose}
            aria-label="Fechar atalhos de teclado"
            className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center text-muted hover:text-primary rounded-control hover:bg-surface-hover transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
          <div
            aria-hidden="true"
            className="absolute top-full inset-x-0 h-6 pointer-events-none"
            style={{
              background:
                'linear-gradient(to bottom, var(--theme-surface) 0%, transparent 100%)',
            }}
          />
        </div>

        <div className="px-4 sm:px-5 py-5 overflow-y-auto overflow-x-hidden space-y-1 divide-y divide-border-subtle flex-1">
          {shortcuts.map((sc, idx) => (
            <div key={idx} className="py-2.5 flex items-center justify-between text-xs gap-3">
              <span className="text-secondary theme-text-secondary font-medium leading-relaxed">{sc.desc}</span>
              <kbd className="px-2 py-0.5 bg-surface-subtle text-primary font-mono text-[11px] rounded-control border border-border shrink-0 shadow-2xs">
                {sc.key}
              </kbd>
            </div>
          ))}
        </div>

        <div className="relative z-10 p-3.5 sm:p-4 bg-surface flex justify-end shrink-0">
          <div
            aria-hidden="true"
            className="absolute bottom-full inset-x-0 h-6 pointer-events-none"
            style={{
              background:
                'linear-gradient(to top, var(--theme-surface) 0%, transparent 100%)',
            }}
          />
          <button
            id="dismiss-shortcuts-modal-btn"
            type="button"
            onClick={onClose}
            className="min-h-[36px] px-4 py-2 theme-btn-secondary text-xs font-medium rounded-control transition-colors cursor-pointer"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
