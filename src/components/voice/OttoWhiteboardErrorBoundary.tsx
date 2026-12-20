import React from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle } from 'lucide-react';

interface WhiteboardErrorBoundaryProps {
  onClose: () => void;
  children: React.ReactNode;
}

interface WhiteboardErrorBoundaryState {
  hasError: boolean;
}

export class OttoWhiteboardErrorBoundary extends React.Component<
  WhiteboardErrorBoundaryProps,
  WhiteboardErrorBoundaryState
> {
  state: WhiteboardErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): WhiteboardErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: unknown) {
    console.error('[OttoWhiteboardErrorBoundary] Erro capturado na Lousa ao Vivo:', error);
  }

  render() {
    if (this.state.hasError) {
      if (typeof document === 'undefined') return null;
      return createPortal(
        <div className="fixed inset-0 z-[52] flex items-center justify-center theme-backdrop-vignette p-4 select-none">
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="otto-whiteboard-error-title"
            className="max-w-sm w-full theme-modal rounded-modal border border-border bg-surface p-5 shadow-2xl space-y-3 text-center"
          >
            <div className="mx-auto w-10 h-10 rounded-control bg-danger-bg border border-danger-border text-danger flex items-center justify-center">
              <AlertCircle className="w-5 h-5" aria-hidden="true" />
            </div>
            <h3 id="otto-whiteboard-error-title" className="text-sm font-bold text-primary">
              Não foi possível exibir a Lousa ao Vivo
            </h3>
            <p className="text-xs text-secondary leading-relaxed">
              Ocorreu um erro inesperado ao renderizar a lousa desta questão. Seus dados e seu
              progresso estão seguros.
            </p>
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false });
                this.props.onClose();
              }}
              className="w-full min-h-[36px] py-2 px-4 rounded-control theme-btn-accent text-xs font-semibold transition-all cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
            >
              Fechar lousa
            </button>
          </div>
        </div>,
        document.body
      );
    }
    return this.props.children;
  }
}
