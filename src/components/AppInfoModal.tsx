import React, { useEffect, useRef, useState } from 'react';
import { 
  X, 
  Download, 
  Smartphone, 
  WifiOff, 
  CheckCircle2, 
  RefreshCw, 
  RotateCcw,
  Database, 
  HardDrive, 
  KeyRound,
  Keyboard,
  UserCheck,
  MessageSquareWarning,
  ExternalLink,
  Presentation
} from 'lucide-react';
import { StudyMode } from '../types/question';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { saveLastActiveStudyMode, LAST_ACTIVE_MODE_STORAGE_KEY } from '../hooks/useStudyCarousel';
import { APP_VERSION, checkAppUpdate, forcePurgeAndReload } from '../lib/versionManager';
import { SilenonLogo } from './SilenonLogo';
import { ConfirmModal } from './ConfirmModal';
import { DisableTipsModal, useTipsPreference } from './DisableTipsModal';
import { LiveSwitch } from './ui/LiveSwitch';

interface AppInfoModalProps {
  isOpen: boolean;
  onClose: () => void;
  totalQuestions?: number;
  currentMode?: StudyMode;
  isDevUser?: boolean;
  onOpenKitchenSink?: () => void;
  onOpenDatabaseManager?: () => void;
  onOpenShortcuts?: () => void;
  onOpenBYOKModal?: () => void;
  onOpenAccountModal?: () => void;
  onAttemptOpenAdminDebug?: () => void;
  onNavigateToReport?: () => void;
  onOpenWelcomeOnboarding?: () => void;
}

export const AppInfoModal: React.FC<AppInfoModalProps> = ({
  isOpen,
  onClose,
  currentMode = 'practice',
  onOpenDatabaseManager,
  onOpenShortcuts,
  onOpenBYOKModal,
  onOpenAccountModal,
  onAttemptOpenAdminDebug,
  onNavigateToReport,
  onOpenWelcomeOnboarding,
}) => {
  const { isInstallable, isInstalled, isIOS, isOnline, install } = usePWAInstall();
  const { showTips, setShowTips } = useTipsPreference();
  const [activeTab, setActiveTab] = useState<'general' | 'advanced'>('general');
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateFeedback, setUpdateFeedback] = useState<string | null>(null);
  const [installFeedback, setInstallFeedback] = useState<string | null>(null);
  const [showManualInstallGuide, setShowManualInstallGuide] = useState(false);
  const [showPurgeConfirm, setShowPurgeConfirm] = useState(false);
  const [isDisableTipsModalOpen, setIsDisableTipsModalOpen] = useState(false);

  const versionClickCountRef = useRef(0);
  const versionClickTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (isOpen) {
      setActiveTab('general');
    }
  }, [isOpen]);

  useEffect(() => {
    return () => {
      if (versionClickTimerRef.current !== null) {
        window.clearTimeout(versionClickTimerRef.current);
        versionClickTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !showPurgeConfirm && !isDisableTipsModalOpen) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, showPurgeConfirm, isDisableTipsModalOpen, onClose]);

  const handleVersionTap = () => {
    versionClickCountRef.current += 1;
    if (versionClickTimerRef.current !== null) {
      window.clearTimeout(versionClickTimerRef.current);
    }
    if (versionClickCountRef.current >= 3) {
      versionClickCountRef.current = 0;
      versionClickTimerRef.current = null;
      onAttemptOpenAdminDebug?.();
      return;
    }
    versionClickTimerRef.current = window.setTimeout(() => {
      versionClickCountRef.current = 0;
      versionClickTimerRef.current = null;
    }, 1000);
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      setActiveTab((prev) => (prev === 'general' ? 'advanced' : 'general'));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActiveTab('general');
    } else if (e.key === 'End') {
      e.preventDefault();
      setActiveTab('advanced');
    }
  };

  if (!isOpen) return null;

  const canInstallPWA = !isInstalled && isInstallable;

  const handleInstallClick = async () => {
    if (!canInstallPWA) return;
    const installed = await install();
    if (installed) {
      setInstallFeedback('Aplicativo instalado com sucesso!');
      setShowManualInstallGuide(false);
    }
  };

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    setUpdateFeedback(null);
    try {
      const result = await checkAppUpdate();
      setUpdateFeedback(result.message);
    } catch (err) {
      setUpdateFeedback('Não foi possível verificar no momento.');
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleManualPurge = () => {
    setShowPurgeConfirm(true);
  };

  return (
    <div 
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 theme-backdrop-vignette"
      onClick={onClose}
    >
      <div 
        role="dialog"
        aria-modal="true"
        aria-labelledby="app-info-modal-title"
        className="theme-modal theme-modal-enter w-full max-w-lg max-h-[90dvh] rounded-modal shadow-2xl flex flex-col overflow-hidden relative"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Unified Header & Underline Tabs */}
        <div className="relative z-10 bg-surface shrink-0">
          <div className="px-5 pt-4 pb-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-3 min-w-0">
              <SilenonLogo size={36} />
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 id="app-info-modal-title" className="text-base font-bold text-primary theme-text-primary leading-none">
                    Configurações do Silenon
                  </h3>
                  <button
                    type="button"
                    onClick={handleVersionTap}
                    aria-label={`Versão ${APP_VERSION}`}
                    className="text-[10px] font-semibold px-2 py-0.5 rounded-pill bg-accent-subtle text-accent-subtle-text border border-accent-subtle-border select-none cursor-pointer"
                  >
                    v{APP_VERSION}
                  </button>
                </div>
                <p className="text-xs text-secondary theme-text-secondary mt-1">
                  Simples no silício
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-control text-muted hover:text-primary hover:bg-surface-hover transition-colors cursor-pointer shrink-0"
              aria-label="Fechar janela"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>

          <div
            role="tablist"
            aria-label="Seções de configurações"
            onKeyDown={handleTabKeyDown}
            className="px-5 flex items-center gap-5"
          >
            <button
              type="button"
              role="tab"
              id="app-info-tab-general"
              aria-controls="app-info-panel-general"
              aria-selected={activeTab === 'general'}
              tabIndex={activeTab === 'general' ? 0 : -1}
              onClick={() => setActiveTab('general')}
              className={`min-h-[36px] pb-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                activeTab === 'general'
                  ? 'border-b-2 border-accent text-primary'
                  : 'border-b-2 border-transparent text-muted hover:text-primary'
              }`}
            >
              Geral
            </button>
            <button
              type="button"
              role="tab"
              id="app-info-tab-advanced"
              aria-controls="app-info-panel-advanced"
              aria-selected={activeTab === 'advanced'}
              tabIndex={activeTab === 'advanced' ? 0 : -1}
              onClick={() => setActiveTab('advanced')}
              className={`min-h-[36px] pb-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                activeTab === 'advanced'
                  ? 'border-b-2 border-accent text-primary'
                  : 'border-b-2 border-transparent text-muted hover:text-primary'
              }`}
            >
              Avançado
            </button>
          </div>

          <div
            aria-hidden="true"
            className="absolute top-full inset-x-0 h-6 pointer-events-none"
            style={{
              background:
                'linear-gradient(to bottom, var(--theme-surface) 0%, transparent 100%)',
            }}
          />
        </div>

        {/* Scrollable Content */}
        <div
          role="tabpanel"
          id={activeTab === 'general' ? 'app-info-panel-general' : 'app-info-panel-advanced'}
          aria-labelledby={activeTab === 'general' ? 'app-info-tab-general' : 'app-info-tab-advanced'}
          className="px-5 pt-5 pb-5 overflow-y-auto space-y-4 text-xs"
        >
          {activeTab === 'general' ? (
            <>
          {/* PAINEL DE CONTROLE (GRADE 2 COLUNAS) */}
          <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => {
                onOpenDatabaseManager?.();
              }}
              className="flex items-center gap-3 p-3 rounded-card border border-border bg-surface-subtle hover:bg-surface-hover transition-colors text-left cursor-pointer group"
            >
              <div className="w-9 h-9 rounded-control bg-surface border border-border flex items-center justify-center shrink-0 text-accent group-hover:border-accent/40 transition-colors">
                <Database className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="font-semibold text-primary text-xs truncate">
                  Biblioteca
                </div>
                {showTips && (
                  <div className="text-[11px] text-muted truncate">
                    Cadernos e Provas
                  </div>
                )}
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                onOpenBYOKModal?.();
              }}
              className="flex items-center gap-3 p-3 rounded-card border border-border bg-surface-subtle hover:bg-surface-hover transition-colors text-left cursor-pointer group"
            >
              <div className="w-9 h-9 rounded-control bg-surface border border-border flex items-center justify-center shrink-0 text-accent group-hover:border-accent/40 transition-colors">
                <KeyRound className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="font-semibold text-primary text-xs truncate">
                  Chaves de Acesso
                </div>
                {showTips && (
                  <div className="text-[11px] text-muted truncate">
                    Google e Groq
                  </div>
                )}
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                onOpenShortcuts?.();
              }}
              className="flex items-center gap-3 p-3 rounded-card border border-border bg-surface-subtle hover:bg-surface-hover transition-colors text-left cursor-pointer group"
            >
              <div className="w-9 h-9 rounded-control bg-surface border border-border flex items-center justify-center shrink-0 text-accent group-hover:border-accent/40 transition-colors">
                <Keyboard className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="font-semibold text-primary text-xs truncate">
                  Atalhos de Teclado
                </div>
                {showTips && (
                  <div className="text-[11px] text-muted truncate font-mono">
                    Tecla ?
                  </div>
                )}
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                onOpenAccountModal?.();
              }}
              className="flex items-center gap-3 p-3 rounded-card border border-border bg-surface-subtle hover:bg-surface-hover transition-colors text-left cursor-pointer group"
            >
              <div className="w-9 h-9 rounded-control bg-surface border border-border flex items-center justify-center shrink-0 text-accent group-hover:border-accent/40 transition-colors">
                <UserCheck className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="font-semibold text-primary text-xs truncate">
                  Perfil e Metas
                </div>
                {showTips && (
                  <div className="text-[11px] text-muted truncate">
                    Conta e XP
                  </div>
                )}
              </div>
            </button>
          </div>

          {/* CARD DISCRETO: FEEDBACK & REPORTAR ERRO (/report) */}
          <a
            href={`/report?mode=${encodeURIComponent(currentMode)}`}
            onClick={(e) => {
              e.preventDefault();
              saveLastActiveStudyMode(currentMode);
              try {
                sessionStorage.setItem(LAST_ACTIVE_MODE_STORAGE_KEY, currentMode);
                localStorage.setItem(LAST_ACTIVE_MODE_STORAGE_KEY, currentMode);
              } catch {
                // Ignore storage errors
              }
              if (onNavigateToReport) {
                onNavigateToReport();
              } else {
                window.history.pushState({}, '', `/report?mode=${encodeURIComponent(currentMode)}`);
                window.dispatchEvent(new PopStateEvent('popstate'));
              }
            }}
            className="flex items-center justify-between gap-3 p-3 rounded-card border border-border bg-surface-subtle hover:bg-surface-hover transition-colors cursor-pointer group"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-control bg-surface border border-border flex items-center justify-center shrink-0 text-accent group-hover:border-accent/40 transition-colors">
                <MessageSquareWarning className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="font-semibold text-primary text-xs truncate">
                  Feedback e Reportar Erro
                </div>
                {showTips && (
                  <div className="text-[11px] text-muted truncate">
                    Avaliar o app, relatar problema ou falar com o criador
                  </div>
                )}
              </div>
            </div>
            <ExternalLink className="w-3.5 h-3.5 text-muted group-hover:text-accent transition-colors shrink-0" aria-hidden="true" />
          </a>

          {/* SECTION 1: INSTALAR APLICATIVO */}
          <div className="p-4 rounded-card border border-accent-subtle-border bg-accent-subtle/30 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="font-semibold text-primary theme-text-primary flex items-center gap-1.5 text-[13px]">
                <Smartphone className="w-4 h-4 text-accent" aria-hidden="true" />
                Instalar Aplicativo
              </span>

              {isInstalled ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-pill text-[11px] font-semibold bg-success-bg text-success border border-success-border">
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" /> Instalado
                </span>
              ) : showTips ? (
                <button
                  type="button"
                  onClick={() => setIsDisableTipsModalOpen(true)}
                  className="text-[11px] text-muted theme-text-muted hover:text-secondary transition-colors cursor-pointer select-none"
                  title="Clique para configurar a exibição de dicas"
                >
                  Tela Cheia no Aparelho
                </button>
              ) : null}
            </div>

            {isInstalled ? (
              <p className="text-secondary theme-text-secondary leading-relaxed text-xs">
                Você já está usando o Silenon como aplicativo instalado.
              </p>
            ) : canInstallPWA ? (
              <>
                {showTips && (
                  <p className="text-secondary theme-text-secondary leading-relaxed text-xs">
                    Instale o Silenon na sua tela inicial para utilizá-lo como um aplicativo no celular, tablet ou computador. Abre sem a barra de endereço do navegador e funciona 100% offline.
                  </p>
                )}

                <button
                  id="modal-pwa-install-action-btn"
                  type="button"
                  onClick={handleInstallClick}
                  className="w-full min-h-[36px] py-2.5 px-4 rounded-control font-semibold theme-btn-accent text-xs flex items-center justify-center gap-2 cursor-pointer shadow-sm hover:opacity-95 transition-all"
                >
                  <Download className="w-4 h-4" aria-hidden="true" />
                  <span>Instalar Silenon no Aparelho</span>
                </button>
              </>
            ) : (
              <>
                {showTips && (
                  <p className="text-secondary theme-text-secondary leading-relaxed text-xs">
                    Instale o Silenon na sua tela inicial para abrir em tela cheia e estudar offline direto do aparelho.
                  </p>
                )}

                <button
                  id="modal-pwa-how-to-install-btn"
                  type="button"
                  onClick={() => setShowManualInstallGuide((prev) => !prev)}
                  className="w-full min-h-[36px] py-2.5 px-4 rounded-control font-semibold theme-btn-secondary text-xs flex items-center justify-center gap-2 cursor-pointer transition-all"
                >
                  <Download className="w-4 h-4 text-accent" aria-hidden="true" />
                  <span>{showManualInstallGuide ? 'Ocultar instruções' : 'Como instalar'}</span>
                </button>

                {showManualInstallGuide && (
                  <div className="p-3 rounded-control bg-surface border border-border space-y-2 text-xs text-secondary leading-relaxed animate-in fade-in">
                    <p className="font-semibold text-primary">
                      Instalação manual pelo navegador:
                    </p>
                    {isIOS ? (
                      <ol className="list-decimal pl-4 space-y-1">
                        <li>
                          No Safari, toque no botão <strong>Compartilhar</strong> na barra do navegador.
                        </li>
                        <li>
                          Role as opções e toque em <strong>Adicionar à Tela de Início</strong>.
                        </li>
                      </ol>
                    ) : (
                      <ol className="list-decimal pl-4 space-y-1">
                        <li>
                          Abra o <strong>menu do navegador</strong> (ícone de três pontinhos ou botão na barra de endereço).
                        </li>
                        <li>
                          Selecione <strong>Instalar aplicativo</strong> ou <strong>Adicionar à Tela de Início</strong>.
                        </li>
                      </ol>
                    )}
                  </div>
                )}
              </>
            )}

            {installFeedback && (
              <div className="p-2.5 rounded-control bg-surface-subtle border border-border text-primary text-xs flex items-center gap-2 animate-in fade-in">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-success" aria-hidden="true" />
                <span>{installFeedback}</span>
              </div>
            )}
          </div>
            </>
          ) : (
            <div className="space-y-2.5">
              {/* LINHA LIMPA: EXIBIR DICAS DE USO */}
              <div
                onClick={(e) => {
                  if ((e.target as HTMLElement)?.closest('[role="switch"]')) return;
                  setShowTips(!showTips);
                }}
                className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-card border border-border bg-surface-subtle hover:bg-surface-hover transition-colors cursor-pointer select-none"
              >
                <span className="font-medium text-primary text-xs truncate">
                  Exibir dicas de uso na interface
                </span>
                <LiveSwitch
                  id="app-info-toggle-tips"
                  checked={showTips}
                  onChange={(nextVal) => setShowTips(nextVal)}
                />
              </div>

              {/* 1. Verificar atualização */}
              <button
                id="check-pwa-update-btn"
                type="button"
                onClick={handleCheckUpdate}
                disabled={checkingUpdate}
                className="w-full flex items-center gap-3 p-3 rounded-card border border-border bg-surface-subtle hover:bg-surface-hover transition-colors text-left cursor-pointer disabled:opacity-60 group"
              >
                <div className="w-9 h-9 rounded-control bg-surface border border-border flex items-center justify-center shrink-0 text-accent group-hover:border-accent/40 transition-colors">
                  <RefreshCw className={`w-4 h-4 ${checkingUpdate ? 'motion-safe:animate-spin' : ''}`} aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-primary text-xs truncate">
                    {checkingUpdate ? 'Verificando atualização...' : 'Verificar atualização'}
                  </div>
                  <div className={updateFeedback ? 'text-[11px] text-primary leading-snug' : 'text-[11px] text-muted truncate'}>
                    {updateFeedback || 'Confere se há uma versão mais nova disponível para o app.'}
                  </div>
                </div>
              </button>

              {/* 2. Limpar cache temporário */}
              <button
                type="button"
                onClick={handleManualPurge}
                className="w-full flex items-center gap-3 p-3 rounded-card border border-border bg-surface-subtle hover:bg-surface-hover hover:border-danger-border transition-colors text-left cursor-pointer group"
              >
                <div className="w-9 h-9 rounded-control bg-surface border border-border flex items-center justify-center shrink-0 text-accent group-hover:text-danger group-hover:border-danger-border transition-colors">
                  <RotateCcw className="w-4 h-4" aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-primary text-xs truncate">
                    Limpar cache temporário
                  </div>
                  <div className="text-[11px] text-muted truncate">
                    Recarrega os arquivos do sistema mantendo questões e progresso.
                  </div>
                </div>
              </button>

              {/* 3. Rever apresentação inicial */}
              {onOpenWelcomeOnboarding && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenWelcomeOnboarding();
                  }}
                  className="w-full flex items-center gap-3 p-3 rounded-card border border-border bg-surface-subtle hover:bg-surface-hover transition-colors text-left cursor-pointer group"
                >
                  <div className="w-9 h-9 rounded-control bg-surface border border-border flex items-center justify-center shrink-0 text-accent group-hover:border-accent/40 transition-colors">
                    <Presentation className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-primary text-xs truncate">
                      Rever apresentação inicial
                    </div>
                    <div className="text-[11px] text-muted truncate">
                      Reabre o guia de boas-vindas, escolha de tema e meta diária.
                    </div>
                  </div>
                </button>
              )}

              {/* 4. Armazenamento e rede */}
              <div className="flex items-center justify-between gap-3 p-3 rounded-card border border-border bg-surface-subtle">
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <div className="w-9 h-9 rounded-control bg-surface border border-border flex items-center justify-center shrink-0 text-success">
                    <HardDrive className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-primary text-xs truncate">
                      Armazenamento e rede
                    </div>
                    <div className="text-[11px] text-muted truncate">
                      Indica o estado da conexão e o funcionamento local no aparelho.
                    </div>
                  </div>
                </div>

                {isOnline ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-pill text-[11px] font-semibold bg-success-bg text-success border border-success-border shrink-0">
                    <span className="w-2 h-2 rounded-pill bg-success motion-safe:animate-pulse" aria-hidden="true"></span>
                    Conectado
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-pill text-[11px] font-semibold bg-warning-bg text-warning border border-warning-border shrink-0">
                    <WifiOff className="w-3.5 h-3.5" aria-hidden="true" />
                    Offline
                  </span>
                )}
              </div>
            </div>
          )}

        </div>
      </div>

      <ConfirmModal
        isOpen={showPurgeConfirm}
        title="Limpar Dados Temporários e Recarregar"
        message="Deseja limpar os dados temporários e recarregar o aplicativo? Suas questões e progresso salvo no aparelho serão preservados. (Requer internet)"
        confirmLabel="Limpar e Recarregar"
        cancelLabel="Cancelar"
        variant="warning"
        onConfirm={() => {
          setShowPurgeConfirm(false);
          forcePurgeAndReload();
        }}
        onCancel={() => setShowPurgeConfirm(false)}
      />

      <DisableTipsModal
        isOpen={isDisableTipsModalOpen}
        onClose={() => setIsDisableTipsModalOpen(false)}
      />
    </div>
  );
};
