import React, { useState, useEffect, useRef } from 'react';
import {
  Settings,
  Star,
  Bug,
  MessageSquare,
  Send,
  CheckCircle2,
  ArrowLeft,
  ExternalLink,
  Sun,
  Moon,
  BookOpenText,
  Flame,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import { collection, addDoc } from 'firebase/firestore';
import { ThemeMode, StudyMode } from '../types/question';
import { SilenonLogo } from './SilenonLogo';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { fetchWithTimeout } from '../lib/aiOrchestrator';
import { applyThemeToDOM } from '../hooks/useTheme';
import { APP_BUILD_ID, APP_VERSION } from '../lib/versionManager';
import {
  LAST_ACTIVE_MODE_STORAGE_KEY,
  parseSavedStudyMode,
  saveLastActiveStudyMode,
} from '../hooks/useStudyCarousel';

interface SupportPortalPageProps {
  onBack?: (returnMode: StudyMode) => void;
  theme?: ThemeMode;
  onThemeChange?: (nextTheme: ThemeMode) => void;
}

export const OFFICIAL_INSTAGRAM_URL =
  (import.meta as any).env?.VITE_OFFICIAL_INSTAGRAM_URL || 'https://www.instagram.com/silenon.app/';

type ReportActionType = 'rating' | 'bug' | 'contact' | null;

const WATERMARK_WRAPPER =
  'absolute right-0 bottom-0 w-1/2 h-1/2 flex items-center justify-center pointer-events-none select-none z-0 text-accent opacity-[0.09]';
const WATERMARK_ICON = 'w-[90%] h-[90%] stroke-[1.5]';

const THEME_OPTIONS: Array<{ id: ThemeMode; label: string; icon: React.ReactNode }> = [
  { id: 'light', label: 'Claro', icon: <Sun className="w-3.5 h-3.5" aria-hidden="true" /> },
  { id: 'dark', label: 'Escuro', icon: <Moon className="w-3.5 h-3.5" aria-hidden="true" /> },
  { id: 'reading', label: 'Leitura', icon: <BookOpenText className="w-3.5 h-3.5" aria-hidden="true" /> },
  { id: 'night', label: 'Noturno', icon: <Flame className="w-3.5 h-3.5" aria-hidden="true" /> },
];

function readSavedTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'night';
  try {
    const raw =
      localStorage.getItem('memoriz_prefs_v1') ||
      localStorage.getItem('memoriz_prefs') ||
      localStorage.getItem('memoriz_theme');
    if (raw) {
      if (raw.startsWith('{')) {
        const parsed = JSON.parse(raw);
        if (parsed?.theme) {
          const t = parsed.theme;
          if (t === 'amber') return 'night';
          if (t === 'sepia') return 'reading';
          if (t === 'light' || t === 'dark' || t === 'reading' || t === 'night') return t;
        }
      } else {
        if (raw === 'amber') return 'night';
        if (raw === 'sepia') return 'reading';
        if (raw === 'light' || raw === 'dark' || raw === 'reading' || raw === 'night') return raw;
      }
    }
  } catch {
    // Ignore storage read errors
  }
  return 'night';
}

function applyAndSaveTheme(nextTheme: ThemeMode) {
  applyThemeToDOM(nextTheme);
  try {
    const raw = localStorage.getItem('memoriz_prefs_v1');
    let prefsObj: Record<string, any> = {};
    if (raw && raw.startsWith('{')) {
      prefsObj = JSON.parse(raw) || {};
    }
    prefsObj.theme = nextTheme;
    localStorage.setItem('memoriz_prefs_v1', JSON.stringify(prefsObj));
  } catch {
    // Ignore storage write errors
  }
}

export const SupportPortalPage: React.FC<SupportPortalPageProps> = ({
  onBack,
  theme: controlledTheme,
  onThemeChange,
}) => {
  const [internalTheme, setInternalTheme] = useState<ThemeMode>(() => controlledTheme ?? readSavedTheme());
  const theme = controlledTheme ?? internalTheme;
  const [isThemeMenuOpen, setIsThemeMenuOpen] = useState<boolean>(false);
  const [activeAction, setActiveAction] = useState<ReportActionType>(null);
  const [returnMode] = useState<StudyMode>(() => {
    if (typeof window === 'undefined') return 'practice';
    const params = new URLSearchParams(window.location.search);
    const fromQuery = parseSavedStudyMode(params.get('mode'));
    if (fromQuery) {
      saveLastActiveStudyMode(fromQuery);
      return fromQuery;
    }
    try {
      const fromSession = parseSavedStudyMode(sessionStorage.getItem(LAST_ACTIVE_MODE_STORAGE_KEY));
      if (fromSession) return fromSession;
    } catch {
      // Ignore storage error
    }
    try {
      const fromLocal = parseSavedStudyMode(localStorage.getItem(LAST_ACTIVE_MODE_STORAGE_KEY));
      if (fromLocal) return fromLocal;
    } catch {
      // Ignore storage error
    }
    return 'practice';
  });

  const returnHref = `/?mode=${encodeURIComponent(returnMode)}`;

  const handleSelectTheme = (nextTheme: ThemeMode) => {
    setInternalTheme(nextTheme);
    applyAndSaveTheme(nextTheme);
    onThemeChange?.(nextTheme);
    setIsThemeMenuOpen(false);
  };

  const handleBackToApp = (e?: React.MouseEvent) => {
    if (e) e.preventDefault();
    saveLastActiveStudyMode(returnMode);
    if (onBack) {
      onBack(returnMode);
      return;
    }
    window.history.pushState({}, '', returnHref);
    window.dispatchEvent(new PopStateEvent('popstate'));
  };

  // Form states
  const [rating, setRating] = useState<number>(5);
  const [subject, setSubject] = useState<string>('');
  const [message, setMessage] = useState<string>('');
  const [contactInfo, setContactInfo] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [submitSuccess, setSubmitSuccess] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const themeMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    applyAndSaveTheme(theme);
  }, [theme]);

  useEffect(() => {
    if (!isThemeMenuOpen) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (themeMenuRef.current && !themeMenuRef.current.contains(e.target as Node)) {
        setIsThemeMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setIsThemeMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isThemeMenuOpen]);

  const handleSelectAction = (action: ReportActionType) => {
    setActiveAction(action);
    setSubmitSuccess(false);
    setSubmitError(null);
    setSubject('');
    setMessage('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeAction || isSubmitting) return;

    if (activeAction !== 'rating' && !message.trim()) {
      setSubmitError('Por favor, descreva sua mensagem antes de enviar.');
      return;
    }

    setIsSubmitting(true);
    setSubmitError(null);

    const nowIso = new Date().toISOString();
    const userAgentStr = (typeof navigator !== 'undefined' ? navigator.userAgent : '').slice(0, 600);
    const cleanSubject = subject.trim().slice(0, 300);
    const cleanMessage = (
      message.trim() || (activeAction === 'rating' ? `Avaliação: ${rating}/5 estrelas` : '')
    ).slice(0, 4000);
    const cleanContact = contactInfo.trim().slice(0, 300);

    const debugDumpStr = JSON.stringify({
      rating: activeAction === 'rating' ? rating : null,
      subject: cleanSubject,
      contactInfo: cleanContact,
      theme,
      pathname: typeof window !== 'undefined' ? window.location.pathname : '',
    }).slice(0, 10000);

    const reportFirestoreDoc = {
      kind: activeAction,
      category: activeAction,
      questionCode: cleanSubject,
      message: cleanMessage,
      debugDump: debugDumpStr,
      createdAt: nowIso,
      userAgent: userAgentStr,
    };

    try {
      let savedToFirestore = false;
      let firestoreErr: unknown = null;
      try {
        await addDoc(collection(db, 'reports'), reportFirestoreDoc);
        savedToFirestore = true;
      } catch (fsErr: unknown) {
        firestoreErr = fsErr;
        console.warn('Firestore report write warning (falling back to /api/report):', fsErr);
      }

      if (!savedToFirestore) {
        const response = await fetchWithTimeout('/api/report', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...reportFirestoreDoc,
            rating: activeAction === 'rating' ? rating : undefined,
            subject: cleanSubject,
            contactInfo: cleanContact,
            theme,
            timestamp: nowIso,
          }),
        }).catch(() => null);

        if (!response || !response.ok) {
          if (firestoreErr) {
            const fsMsg = firestoreErr instanceof Error ? firestoreErr.message : String(firestoreErr);
            if (fsMsg.toLowerCase().includes('missing or insufficient permissions')) {
              handleFirestoreError(firestoreErr, OperationType.CREATE, 'reports');
            }
          }
          const errData = response ? await response.json().catch(() => null) : null;
          throw new Error(
            errData?.error || `Falha no envio${response ? ` (HTTP ${response.status})` : ''}.`
          );
        }
      }

      setSubmitSuccess(true);
      setSubject('');
      setMessage('');
    } catch (err: any) {
      setSubmitError(err?.message || 'Não foi possível enviar no momento. Tente novamente.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 h-[100dvh] w-full overflow-y-auto overflow-x-hidden bg-canvas theme-bg-canvas text-primary theme-text-primary flex flex-col p-4 sm:p-6">
      {/* Top Bar with Brand, Voltar ao Silenon & Top-Right Gear Theme Switcher */}
      <header className="w-full max-w-lg md:max-w-3xl lg:max-w-4xl mx-auto flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5">
          <SilenonLogo size={32} />
          <div>
            <h1 className="text-base sm:text-lg font-bold leading-none text-primary">
              Silenon
            </h1>
            <p className="text-[11px] text-muted mt-0.5">Simples no silício</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <a
            href={returnHref}
            onClick={handleBackToApp}
            className="min-h-[36px] px-3 py-2 rounded-control bg-surface hover:bg-surface-hover border border-border text-secondary hover:text-primary transition-colors cursor-pointer shadow-2xs flex items-center gap-1.5 text-xs font-semibold"
            title="Retornar exatamente para onde você estava no Silenon"
          >
            <ArrowLeft className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
            <span>Voltar ao Silenon</span>
          </a>

          {/* Gear Theme Switcher in Top-Right Corner */}
          <div className="relative" ref={themeMenuRef}>
            <button
              type="button"
              onClick={() => setIsThemeMenuOpen((prev) => !prev)}
              aria-haspopup="menu"
              aria-expanded={isThemeMenuOpen}
              aria-controls="support-theme-menu"
              className="min-w-[36px] min-h-[36px] px-2.5 py-2 rounded-control bg-surface hover:bg-surface-hover border border-border text-secondary hover:text-primary transition-colors cursor-pointer shadow-2xs flex items-center justify-center gap-1.5 text-xs font-medium"
              title="Alternar tema visual"
              aria-label="Configurações de tema"
            >
              <Settings className="w-4 h-4 text-accent" aria-hidden="true" />
              <span className="hidden sm:inline">Tema</span>
            </button>

            {isThemeMenuOpen && (
              <div
                id="support-theme-menu"
                role="menu"
                aria-label="Selecionar tema visual"
                className="absolute right-0 mt-2 w-44 rounded-card bg-surface border border-border shadow-xl p-1.5 z-50 space-y-1"
              >
                {THEME_OPTIONS.map((opt) => {
                  const isActive = theme === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={isActive}
                      onClick={() => handleSelectTheme(opt.id)}
                      className={`w-full min-h-[36px] px-3 py-2 rounded-control text-xs font-medium flex items-center justify-between transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-accent text-accent-contrast font-semibold'
                          : 'text-secondary hover:text-primary hover:bg-surface-hover'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        {opt.icon}
                        <span>{opt.label}</span>
                      </span>
                      {isActive && <span className="text-[10px]" aria-hidden="true">●</span>}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Central Content Area */}
      <div className="flex-1 flex items-center justify-center py-6 px-4">
        <main className="w-full max-w-lg md:max-w-3xl lg:max-w-4xl mx-auto">
          <div className="theme-card rounded-card border border-border bg-surface p-6 sm:p-8 shadow-lg space-y-6">
          {!activeAction ? (
            <>
              <div className="text-center space-y-1.5 max-w-xl mx-auto">
                <h2 className="text-lg sm:text-xl font-bold text-primary">
                  Central de Feedback &amp; Contato
                </h2>
                <p className="text-xs sm:text-sm text-secondary">
                  Escolha uma opção abaixo para enviar sua avaliação, relatar um problema técnico ou falar diretamente com o desenvolvedor.
                </p>
              </div>

              {/* 3 Main Action Buttons (1 column on mobile, 3 balanced cards side-by-side on desktop with watermark icons) */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                <button
                  type="button"
                  onClick={() => handleSelectAction('rating')}
                  className="relative overflow-hidden w-full p-4 md:p-5 rounded-card border border-border bg-surface-subtle hover:bg-surface-hover hover:border-accent transition-all flex flex-col items-start justify-between gap-3.5 min-h-[120px] md:min-h-[172px] text-left cursor-pointer group"
                >
                  <div className={WATERMARK_WRAPPER} aria-hidden="true">
                    <Star className={WATERMARK_ICON} />
                  </div>
                  <div className="relative z-10 min-w-0 space-y-1.5">
                    <div className="text-sm font-bold text-primary group-hover:text-accent transition-colors">
                      Avaliar
                    </div>
                    <div className="text-xs text-muted leading-relaxed">
                      Deixe sua nota e conte como o Silenon está ajudando nos estudos
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => handleSelectAction('bug')}
                  className="relative overflow-hidden w-full p-4 md:p-5 rounded-card border border-border bg-surface-subtle hover:bg-surface-hover hover:border-accent transition-all flex flex-col items-start justify-between gap-3.5 min-h-[120px] md:min-h-[172px] text-left cursor-pointer group"
                >
                  <div className={WATERMARK_WRAPPER} aria-hidden="true">
                    <Bug className={WATERMARK_ICON} />
                  </div>
                  <div className="relative z-10 min-w-0 space-y-1.5">
                    <div className="text-sm font-bold text-primary group-hover:text-accent transition-colors">
                      Reportar erro
                    </div>
                    <div className="text-xs text-muted leading-relaxed">
                      Relate falhas visuais, questões com problema ou comportamento inesperado
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => handleSelectAction('contact')}
                  className="relative overflow-hidden w-full p-4 md:p-5 rounded-card border border-border bg-surface-subtle hover:bg-surface-hover hover:border-accent transition-all flex flex-col items-start justify-between gap-3.5 min-h-[120px] md:min-h-[172px] text-left cursor-pointer group"
                >
                  <div className={WATERMARK_WRAPPER} aria-hidden="true">
                    <MessageSquare className={WATERMARK_ICON} />
                  </div>
                  <div className="relative z-10 min-w-0 space-y-1.5">
                    <div className="text-sm font-bold text-primary group-hover:text-accent transition-colors">
                      Contatar o desenvolvedor
                    </div>
                    <div className="text-xs text-muted leading-relaxed">
                      Envie sugestões, parcerias ou dúvidas diretamente ao criador
                    </div>
                  </div>
                </button>
              </div>

              {/* Official Social Network Centered in Card Footer */}
              <div className="flex justify-center pt-4 border-t border-border">
                <a
                  href={OFFICIAL_INSTAGRAM_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[36px] py-2.5 px-5 rounded-control border border-border bg-surface hover:bg-surface-hover text-secondary hover:text-primary text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <span>Rede Social Oficial (@silenon.app)</span>
                  <ExternalLink className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
                </a>
              </div>
            </>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                <button
                  type="button"
                  onClick={() => handleSelectAction(null)}
                  className="min-h-[36px] px-2.5 -ml-2.5 rounded-control inline-flex items-center gap-1.5 text-xs font-semibold text-secondary hover:text-primary hover:bg-surface-hover transition-colors cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                  <span>Voltar</span>
                </button>
                <span className="text-xs font-bold text-accent uppercase tracking-wider">
                  {activeAction === 'rating'
                    ? 'Avaliar o Silenon'
                    : activeAction === 'bug'
                    ? 'Reportar Erro'
                    : 'Contatar o Desenvolvedor'}
                </span>
              </div>

              {submitSuccess ? (
                <div className="py-6 text-center space-y-3">
                  <CheckCircle2 className="w-10 h-10 text-success mx-auto" aria-hidden="true" />
                  <h3 className="text-base font-bold text-primary">
                    Mensagem enviada com sucesso!
                  </h3>
                  <p className="text-xs text-secondary max-w-xs mx-auto leading-relaxed">
                    Obrigado por contribuir com o Silenon. Seu registro foi recebido.
                  </p>
                  <button
                    type="button"
                    onClick={() => handleSelectAction(null)}
                    className="mt-2 min-h-[36px] px-4 py-2 rounded-control theme-btn-accent text-xs font-semibold cursor-pointer"
                  >
                    Voltar ao início
                  </button>
                </div>
              ) : (
                <>
                  {activeAction === 'rating' && (
                    <div className="space-y-2 text-center">
                      <span className="block text-xs font-semibold text-secondary">
                        Qual a sua nota para o Silenon?
                      </span>
                      <div className="flex items-center justify-center gap-2">
                        {[1, 2, 3, 4, 5].map((star) => (
                          <button
                            key={star}
                            type="button"
                            aria-pressed={star <= rating}
                            onClick={() => setRating(star)}
                            className={`min-w-[36px] min-h-[36px] p-2 inline-flex items-center justify-center rounded-control border transition-all cursor-pointer ${
                              star <= rating
                                ? 'bg-accent-subtle border-accent text-accent scale-105'
                                : 'bg-surface-subtle border-border text-muted hover:text-secondary'
                            }`}
                            aria-label={star === 1 ? '1 estrela' : `${star} estrelas`}
                          >
                            <Star
                              className={`w-5 h-5 ${star <= rating ? 'fill-current' : ''}`}
                              aria-hidden="true"
                            />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {activeAction !== 'rating' && (
                    <div>
                      <label htmlFor="support-subject-input" className="block text-xs font-semibold text-secondary mb-1">
                        {activeAction === 'bug' ? 'Onde ocorreu o erro?' : 'Assunto'}
                      </label>
                      <input
                        id="support-subject-input"
                        type="text"
                        value={subject}
                        onChange={(e) => setSubject(e.target.value)}
                        placeholder={
                          activeAction === 'bug'
                            ? 'Ex: Questão 42, imagem ou ZIP'
                            : 'Ex: Sugestão, dúvida ou parceria'
                        }
                        className="w-full px-3 py-2 text-xs sm:text-sm rounded-control theme-input bg-surface-subtle border border-border text-primary focus:outline-hidden focus:border-accent"
                      />
                    </div>
                  )}

                  <div>
                    <label htmlFor="support-message-input" className="block text-xs font-semibold text-secondary mb-1">
                      {activeAction === 'rating'
                        ? 'Comentário (opcional)'
                        : activeAction === 'bug'
                        ? 'Descrição detalhada do erro *'
                        : 'Sua mensagem *'}
                    </label>
                    <textarea
                      id="support-message-input"
                      rows={4}
                      value={message}
                      onChange={(e) => setMessage(e.target.value)}
                      placeholder={
                        activeAction === 'rating'
                          ? 'Conte o que você mais gosta ou o que podemos melhorar...'
                          : activeAction === 'bug'
                          ? 'Descreva o que aconteceu e como reproduzir o problema...'
                          : 'Escreva sua mensagem para o desenvolvedor...'
                      }
                      className="w-full px-3 py-2 text-xs sm:text-sm rounded-control theme-input bg-surface-subtle border border-border text-primary focus:outline-hidden focus:border-accent resize-y"
                    />
                  </div>

                  <div>
                    <label htmlFor="support-contact-input" className="block text-xs font-semibold text-secondary mb-1">
                      E-mail ou WhatsApp (com DDD — opcional)
                    </label>
                    <input
                      id="support-contact-input"
                      type="text"
                      value={contactInfo}
                      onChange={(e) => setContactInfo(e.target.value)}
                      placeholder="Ex: seu@email.com ou (11) 99999-9999"
                      className="w-full px-3 py-2 text-xs sm:text-sm rounded-control theme-input bg-surface-subtle border border-border text-primary focus:outline-hidden focus:border-accent"
                    />
                  </div>

                  {submitError && (
                    <div role="alert" className="p-3 rounded-card bg-danger-bg border border-danger-border text-danger text-xs flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>{submitError}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="w-full min-h-[36px] py-2.5 px-4 rounded-control theme-btn-accent text-xs sm:text-sm font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 className="w-4 h-4 motion-safe:animate-spin" aria-hidden="true" />
                        <span>Enviando...</span>
                      </>
                    ) : (
                      <>
                        <Send className="w-4 h-4" aria-hidden="true" />
                        <span>Enviar</span>
                      </>
                    )}
                  </button>
                </>
              )}
            </form>
          )}
          </div>
          {/* Technical Build Info */}
          <div className="mt-4 p-3.5 rounded-card border border-border bg-surface flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-[11px] font-medium text-muted theme-text-muted">
                Assinatura de Build:
              </span>
              <span
                className="font-mono font-semibold text-primary theme-text-primary truncate"
                title={APP_BUILD_ID}
              >
                {APP_BUILD_ID}
              </span>
            </div>
            <span className="text-[11px] font-mono px-2 py-0.5 rounded-pill bg-accent-subtle text-accent-subtle-text border border-accent-subtle-border shrink-0">
              v{APP_VERSION}
            </span>
          </div>
        </main>
      </div>

      {/* Footer */}
      <footer className="w-full max-w-lg md:max-w-3xl lg:max-w-4xl mx-auto text-center text-[11px] text-muted py-2 shrink-0">
        Silenon — Simples no silício
      </footer>
    </div>
  );
};
