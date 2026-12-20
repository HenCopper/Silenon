import React, { useEffect, useId } from 'react';
import { createPortal } from 'react-dom';
import { Trash2, RefreshCw, AlertTriangle, X } from 'lucide-react';

interface ConfirmModalProps {
  isOpen: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'danger' | 'warning' | 'primary';
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  isOpen,
  title,
  message,
  confirmLabel = 'Confirmar',
  cancelLabel = 'Cancelar',
  variant = 'danger',
  onConfirm,
  onCancel,
}) => {
  const titleId = useId();

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onCancel]);

  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4 theme-backdrop-vignette"
      onClick={onCancel}
    >
      <div
        className="theme-modal theme-modal-enter w-full max-w-md rounded-modal p-5 sm:p-6 shadow-2xl space-y-4 relative"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <button
          type="button"
          onClick={onCancel}
          className="absolute right-3.5 top-3.5 min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-control text-muted hover:text-primary hover:bg-surface-hover transition-colors cursor-pointer"
          aria-label="Fechar"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>

        <div className="flex items-start gap-3.5">
          <div className={`p-2.5 rounded-control shrink-0 ${
            variant === 'danger'
              ? 'bg-danger-bg text-danger border border-danger-border'
              : variant === 'warning'
              ? 'bg-warning-bg text-warning border border-warning-border'
              : 'bg-accent-subtle text-accent border border-accent/40'
          }`}>
            {variant === 'danger' ? (
              <Trash2 className="w-5 h-5" aria-hidden="true" />
            ) : variant === 'warning' ? (
              <AlertTriangle className="w-5 h-5" aria-hidden="true" />
            ) : (
              <RefreshCw className="w-5 h-5" aria-hidden="true" />
            )}
          </div>
          <div className="space-y-1 pr-6">
            <h3 id={titleId} className="text-base font-bold text-primary theme-text-primary">
              {title}
            </h3>
            <p className="text-xs text-secondary theme-text-secondary leading-relaxed">
              {message}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-border">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[36px] px-4 py-2 rounded-control text-xs font-medium text-secondary hover:bg-surface-subtle transition-colors cursor-pointer"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={() => {
              onConfirm();
            }}
            className={`min-h-[36px] px-4 py-2 rounded-control text-xs font-semibold shadow-xs transition-colors cursor-pointer ${
              variant === 'danger'
                ? 'bg-danger hover:opacity-90 text-danger-contrast'
                : variant === 'warning'
                ? 'bg-warning hover:opacity-90 text-warning-contrast'
                : 'bg-accent hover:opacity-90 text-accent-contrast'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
