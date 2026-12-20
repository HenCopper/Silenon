import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  ExternalLink,
  Eye,
  EyeOff,
  X,
  Check,
  KeyRound,
  Lock,
  Unlock,
  ShieldCheck,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import { GeminiIcon, GroqIcon } from './icons/BrandIcons';
import { getAIKeys, saveAIKeys, getAccumulatedTokens } from '../lib/aiOrchestrator';
import {
  auth,
  FirebaseUser,
  saveEncryptedKeysToFirestore,
  loadEncryptedKeysFromFirestore,
  EncryptedKeysCloudPayload,
} from '../lib/firebase';
import {
  encryptKeysWithPin,
  decryptKeysWithPin,
  isValidVaultPassphrase,
  isValidVaultUnlockSecret,
} from '../lib/cryptoVault';

export const GEMINI_TUTORIAL_URL = 'https://youtu.be/7bgWVbZUxfI?si=gel7UMme_8bElyV8';
export const GROQ_TUTORIAL_URL = 'https://youtu.be/LTIpLOe57iU?si=0cGMLfFZK_oGfFuu';

interface BYOKModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaved?: () => void;
  tutorialUrl?: string;
}

export const BYOKModal: React.FC<BYOKModalProps> = ({
  isOpen,
  onClose,
  onSaved,
  tutorialUrl = GEMINI_TUTORIAL_URL,
}) => {
  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [groqApiKey, setGroqApiKey] = useState('');
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [showGroqKey, setShowGroqKey] = useState(false);
  const [accumulatedTokens, setAccumulatedTokens] = useState(0);
  const [savedFeedback, setSavedFeedback] = useState(false);

  // Cloud Encrypted Vault State (alphanumeric passphrase 8+ chars; legacy 4-digit PIN unlock supported)
  const [googleUser, setGoogleUser] = useState<FirebaseUser | null>(null);
  const [cloudVault, setCloudVault] = useState<EncryptedKeysCloudPayload | null>(null);
  const [isCheckingVault, setIsCheckingVault] = useState(false);
  const [isUnlockPanelOpen, setIsUnlockPanelOpen] = useState(false);
  const [unlockPin, setUnlockPin] = useState('');
  const [savePin, setSavePin] = useState('');
  const [isVaultBusy, setIsVaultBusy] = useState(false);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [vaultSuccess, setVaultSuccess] = useState<string | null>(null);

  const prefersReducedMotion = useReducedMotion();
  const closeTimerRef = useRef<number | null>(null);

  const clearCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      clearCloseTimer();
    };
  }, []);

  useEffect(() => {
    if (!isOpen) {
      clearCloseTimer();
      return;
    }

    const current = getAIKeys();
    setGeminiApiKey(current.geminiApiKey);
    setGroqApiKey(current.groqApiKey);
    setAccumulatedTokens(getAccumulatedTokens());
    setSavedFeedback(false);
    setUnlockPin('');
    setSavePin('');
    setVaultError(null);
    setVaultSuccess(null);

    let mounted = true;
    let loadSeq = 0;

    const handleAuthUser = (fbUser: FirebaseUser | null) => {
      if (!mounted) return;
      const activeUser = fbUser && !fbUser.isAnonymous ? fbUser : null;
      setGoogleUser(activeUser);
      loadSeq += 1;
      const currentSeq = loadSeq;

      if (activeUser) {
        setIsCheckingVault(true);
        loadEncryptedKeysFromFirestore(activeUser.uid)
          .then((vault) => {
            if (!mounted || loadSeq !== currentSeq) return;
            setCloudVault(vault);
            const latestLocal = getAIKeys();
            const hasBothLocal =
              latestLocal.geminiApiKey.trim().length > 0 && latestLocal.groqApiKey.trim().length > 0;
            setIsUnlockPanelOpen(Boolean(vault && !hasBothLocal));
          })
          .catch(() => {
            if (mounted && loadSeq === currentSeq) setCloudVault(null);
          })
          .finally(() => {
            if (mounted && loadSeq === currentSeq) setIsCheckingVault(false);
          });
      } else {
        setCloudVault(null);
        setIsUnlockPanelOpen(false);
        setIsCheckingVault(false);
      }
    };

    const unsubscribe = onAuthStateChanged(auth, handleAuthUser);

    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isVaultBusy) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isVaultBusy, onClose]);

  if (!isOpen || typeof document === 'undefined') return null;

  const hasGemini = geminiApiKey.trim().length > 0;
  const hasGroq = groqApiKey.trim().length > 0;
  const canSaveBothKeys = hasGemini && hasGroq;

  const handleUnlockVault = async () => {
    if (!cloudVault || isVaultBusy) return;
    if (!isValidVaultUnlockSecret(unlockPin)) {
      setVaultError('Digite sua senha do cofre (8+ caracteres) ou PIN antigo de 4 dígitos.');
      return;
    }

    setIsVaultBusy(true);
    setVaultError(null);
    setVaultSuccess(null);

    try {
      const decrypted = await decryptKeysWithPin(cloudVault, unlockPin);
      setGeminiApiKey(decrypted.geminiApiKey);
      setGroqApiKey(decrypted.groqApiKey);
      saveAIKeys(decrypted);
      setVaultSuccess('Chaves restauradas com sucesso do cofre da sua Conta Google!');
      setIsUnlockPanelOpen(false);
      setUnlockPin('');
      if (onSaved) onSaved();
      clearCloseTimer();
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null;
        onClose();
      }, 650);
    } catch (err: unknown) {
      setVaultError(
        err instanceof Error ? err.message : 'Senha incorreta ou falha ao descriptografar o cofre.'
      );
    } finally {
      setIsVaultBusy(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSaveBothKeys || isVaultBusy) return;

    const cleanPin = savePin.trim();
    if (cleanPin.length > 0 && !isValidVaultPassphrase(cleanPin)) {
      setVaultError(
        'A senha do cofre precisa ter ao menos 8 caracteres com letras e números (ou deixe em branco para salvar apenas neste navegador).'
      );
      return;
    }

    setVaultError(null);
    setVaultSuccess(null);

    const cleanKeys = {
      geminiApiKey: geminiApiKey.trim(),
      groqApiKey: groqApiKey.trim(),
    };

    saveAIKeys(cleanKeys);

    if (googleUser && isValidVaultPassphrase(cleanPin)) {
      setIsVaultBusy(true);
      try {
        const encryptedBlob = await encryptKeysWithPin(cleanKeys, cleanPin);
        await saveEncryptedKeysToFirestore(googleUser.uid, encryptedBlob);
        setVaultSuccess('Chaves salvas localmente e protegidas com senha no cofre da sua Conta Google!');
      } catch (err: unknown) {
        setVaultError(
          err instanceof Error
            ? err.message
            : 'Chaves salvas localmente, mas falhou ao sincronizar o cofre na nuvem.'
        );
        setIsVaultBusy(false);
        return;
      }
      setIsVaultBusy(false);
    }

    setSavedFeedback(true);
    if (onSaved) onSaved();
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      onClose();
    }, 220);
  };

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 overflow-y-auto theme-backdrop-vignette"
          onClick={onClose}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="byok-modal-title"
            initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.94, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: 16 }}
            transition={prefersReducedMotion ? { duration: 0.01 } : { type: 'spring', stiffness: 340, damping: 28 }}
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-2xl max-h-[90dvh] overflow-y-auto theme-modal rounded-modal p-5 sm:p-8 shadow-2xl space-y-5 my-auto"
          >
            {/* Close button */}
            <button
              type="button"
              onClick={onClose}
              className="absolute top-4 right-4 min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-control text-muted hover:text-primary hover:bg-surface-hover transition-colors cursor-pointer"
              aria-label="Fechar"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>

            {/* Header section */}
            <div className="text-center space-y-2 max-w-xl mx-auto pt-1">
              <h2
                id="byok-modal-title"
                className="text-2xl sm:text-3xl font-extrabold tracking-tight text-primary theme-text-primary"
              >
                Traga a sua chave!
              </h2>

              <p className="text-sm sm:text-base font-medium text-secondary theme-text-secondary leading-relaxed">
                Use a Inteligência Artificial para acelerar seus estudos, tirar dúvidas e revisar questões com profundidade.
              </p>

              <p className="text-xs text-muted theme-text-muted leading-relaxed">
                É rápido, fácil e vantajoso, você precisa apenas ter mais de 18 anos e assistir aos tutoriais no fim desta tela
              </p>
            </div>

            {/* Cloud Vault Feedback Alerts */}
            {vaultError && (
              <div className="p-3 rounded-card bg-danger-bg border border-danger-border text-danger text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{vaultError}</span>
              </div>
            )}

            {vaultSuccess && (
              <div className="p-3 rounded-card bg-success-bg border border-success-border text-success text-xs flex items-center gap-2">
                <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{vaultSuccess}</span>
              </div>
            )}

            {/* Cloud Encrypted Vault Restore Banner (when user has encrypted_keys in Google Account) */}
            {googleUser && cloudVault && (
              <div className="rounded-card border border-accent/40 bg-accent-subtle p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <div className="p-2 rounded-control bg-accent text-accent-contrast shrink-0">
                      <Lock className="w-4 h-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-xs sm:text-sm font-bold text-primary">
                        Cofre Protegido na sua Conta Google
                      </h3>
                      <p className="text-[11px] text-secondary leading-snug">
                        {isUnlockPanelOpen
                          ? 'Digite a senha do cofre (ou PIN antigo de 4 dígitos) para restaurar suas chaves neste aparelho.'
                          : 'Suas chaves de acesso gratuitas (Google e Groq) estão protegidas no cofre na nuvem.'}
                      </p>
                    </div>
                  </div>

                  {!isUnlockPanelOpen && (
                    <button
                      type="button"
                      onClick={() => {
                        setVaultError(null);
                        setIsUnlockPanelOpen(true);
                      }}
                      className="min-h-[36px] px-3 py-1.5 rounded-control bg-surface hover:bg-surface-hover border border-border text-xs font-semibold text-primary transition-colors cursor-pointer shrink-0 flex items-center gap-1.5"
                    >
                      <Unlock className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
                      <span>Restaurar do Cofre</span>
                    </button>
                  )}
                </div>

                {isUnlockPanelOpen && (
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
                    <input
                      id="unlock-vault-pin-input"
                      type="password"
                      maxLength={64}
                      autoComplete="current-password"
                      value={unlockPin}
                      onChange={(e) => {
                        setVaultError(null);
                        setUnlockPin(e.target.value.slice(0, 64));
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleUnlockVault();
                        }
                      }}
                      placeholder="Senha do cofre (ou PIN antigo)"
                      autoFocus={!canSaveBothKeys}
                      className="flex-1 px-3 py-2 rounded-control theme-input bg-surface border border-border text-xs font-mono text-primary placeholder:text-muted focus:outline-none focus:border-accent"
                    />
                    <button
                      type="button"
                      disabled={!isValidVaultUnlockSecret(unlockPin) || isVaultBusy}
                      onClick={() => void handleUnlockVault()}
                      className="min-h-[36px] px-4 py-2 rounded-control theme-btn-accent text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                    >
                      {isVaultBusy ? (
                        <Loader2 className="w-3.5 h-3.5 motion-safe:animate-spin" aria-hidden="true" />
                      ) : (
                        <Unlock className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>Restaurar Chaves</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Interactive Side-by-Side Cards for Gemini & Groq */}
            <form onSubmit={handleSave} className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Google Gemini Card */}
                <motion.div
                  initial={prefersReducedMotion ? false : { opacity: 0, x: -28, scale: 0.95 }}
                  animate={{ opacity: 1, x: 0, scale: 1 }}
                  transition={prefersReducedMotion ? { duration: 0.01 } : { type: 'spring', stiffness: 260, damping: 22, delay: 0.06 }}
                  className="relative rounded-card border border-border bg-surface-subtle p-4 flex flex-col justify-between gap-4 hover:border-border-hover transition-colors"
                >
                  {/* Top Row: Floating Icon + Brand Name + ExternalLink to API Key Console */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-3 min-w-0">
                      <motion.div
                        animate={prefersReducedMotion ? undefined : { y: [0, -4, 0] }}
                        transition={prefersReducedMotion ? undefined : { duration: 3.4, repeat: Infinity, ease: 'easeInOut' }}
                        className="w-11 h-11 rounded-control bg-surface border border-border flex items-center justify-center shrink-0 shadow-xs"
                        aria-hidden="true"
                      >
                        <GeminiIcon className="w-6 h-6" />
                      </motion.div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <h3 className="text-sm font-bold text-primary theme-text-primary">
                            Google Gemini
                          </h3>
                          {geminiApiKey.trim().length > 10 && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded-pill bg-success-bg text-success font-semibold">
                              Ativa
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-muted">
                          Chat Global &amp; Triagem
                        </p>
                      </div>
                    </div>

                    <a
                      href="https://aistudio.google.com/apikey"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-control bg-surface hover:bg-surface-hover text-secondary hover:text-accent border border-border transition-colors shrink-0 cursor-pointer"
                      title="Gerar chave gratuita no Google AI Studio"
                      aria-label="Gerar chave gratuita no Google AI Studio"
                    >
                      <ExternalLink className="w-4 h-4" aria-hidden="true" />
                    </a>
                  </div>

                  {/* Key Input */}
                  <div className="space-y-1.5">
                    <label htmlFor="gemini-api-key-input" className="block text-[11px] font-medium text-secondary">
                      Chave de acesso gratuita (Google)
                    </label>
                    <div className="relative">
                      <input
                        id="gemini-api-key-input"
                        type={showGeminiKey ? 'text' : 'password'}
                        value={geminiApiKey}
                        onChange={(e) => setGeminiApiKey(e.target.value)}
                        placeholder="Cole sua chave AIzaSy..."
                        autoComplete="off"
                        className="w-full pr-11 pl-3 py-2 text-xs font-mono rounded-control theme-input bg-surface border border-border text-primary placeholder:text-muted focus:outline-none focus:border-accent"
                      />
                      <button
                        type="button"
                        aria-pressed={showGeminiKey}
                        onClick={() => setShowGeminiKey(prev => !prev)}
                        className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-control text-muted hover:text-primary transition-colors cursor-pointer"
                        title={showGeminiKey ? 'Ocultar chave' : 'Mostrar chave'}
                        aria-label={showGeminiKey ? 'Ocultar chave Gemini' : 'Mostrar chave Gemini'}
                      >
                        {showGeminiKey ? (
                          <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>
                </motion.div>

                {/* Groq Card */}
                <motion.div
                  initial={prefersReducedMotion ? false : { opacity: 0, x: 28, scale: 0.95 }}
                  animate={{ opacity: 1, x: 0, scale: 1 }}
                  transition={prefersReducedMotion ? { duration: 0.01 } : { type: 'spring', stiffness: 260, damping: 22, delay: 0.12 }}
                  className="relative rounded-card border border-border bg-surface-subtle p-4 flex flex-col justify-between gap-4 hover:border-border-hover transition-colors"
                >
                  {/* Top Row: Floating Icon + Brand Name + ExternalLink to Groq Console */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-3 min-w-0">
                      <motion.div
                        animate={prefersReducedMotion ? undefined : { y: [0, -4, 0] }}
                        transition={prefersReducedMotion ? undefined : { duration: 3.4, repeat: Infinity, ease: 'easeInOut', delay: 0.45 }}
                        className="w-11 h-11 rounded-control bg-surface border border-border flex items-center justify-center shrink-0 text-primary shadow-xs"
                        aria-hidden="true"
                      >
                        <GroqIcon className="w-6 h-6" />
                      </motion.div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <h3 className="text-sm font-bold text-primary theme-text-primary">
                            Groq Cloud
                          </h3>
                          {groqApiKey.trim().length > 10 && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded-pill bg-success-bg text-success font-semibold">
                              Ativa
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-muted">
                          Raciocínio Socrático Ultra-Rápido
                        </p>
                      </div>
                    </div>

                    <a
                      href="https://console.groq.com/keys"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-control bg-surface hover:bg-surface-hover text-secondary hover:text-accent border border-border transition-colors shrink-0 cursor-pointer"
                      title="Gerar chave gratuita no Groq Console"
                      aria-label="Gerar chave gratuita no Groq Console"
                    >
                      <ExternalLink className="w-4 h-4" aria-hidden="true" />
                    </a>
                  </div>

                  {/* Key Input */}
                  <div className="space-y-1.5">
                    <label htmlFor="groq-api-key-input" className="block text-[11px] font-medium text-secondary">
                      Chave de acesso gratuita (Groq)
                    </label>
                    <div className="relative">
                      <input
                        id="groq-api-key-input"
                        type={showGroqKey ? 'text' : 'password'}
                        value={groqApiKey}
                        onChange={(e) => setGroqApiKey(e.target.value)}
                        placeholder="Cole sua chave gsk_..."
                        autoComplete="off"
                        className="w-full pr-11 pl-3 py-2 text-xs font-mono rounded-control theme-input bg-surface border border-border text-primary placeholder:text-muted focus:outline-none focus:border-accent"
                      />
                      <button
                        type="button"
                        aria-pressed={showGroqKey}
                        onClick={() => setShowGroqKey(prev => !prev)}
                        className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-control text-muted hover:text-primary transition-colors cursor-pointer"
                        title={showGroqKey ? 'Ocultar chave' : 'Mostrar chave'}
                        aria-label={showGroqKey ? 'Ocultar chave Groq' : 'Mostrar chave Groq'}
                      >
                        {showGroqKey ? (
                          <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>
                </motion.div>
              </div>

              {/* Cloud Vault Passphrase Save Section (when logged in with Google) */}
              {googleUser && canSaveBothKeys && (
                <div className="rounded-card border border-border bg-surface-subtle p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <ShieldCheck className="w-4 h-4 text-accent shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-semibold text-primary">
                          Salvar no Cofre da Conta Google
                        </span>
                        <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-pill bg-surface border border-border text-muted">
                          8+ letras e números
                        </span>
                      </div>
                      <p className="text-[11px] text-muted mt-0.5 leading-snug">
                        {cloudVault
                          ? 'Digite uma senha (8+ caracteres com letras e números) para atualizar seu cofre na nuvem, ou deixe vazio para salvar apenas neste aparelho.'
                          : 'Defina uma senha forte (mín. 8 caracteres com letras e números) para recuperar suas chaves em qualquer outro aparelho.'}
                      </p>
                    </div>
                  </div>

                  <div className="w-full sm:w-52 shrink-0">
                    <input
                      id="save-vault-pin-input"
                      type="password"
                      maxLength={64}
                      autoComplete="new-password"
                      value={savePin}
                      onChange={(e) => {
                        setVaultError(null);
                        setSavePin(e.target.value.slice(0, 64));
                      }}
                      placeholder="Senha (8+ letras e números)"
                      aria-label="Senha do cofre com 8 ou mais caracteres alfanuméricos para criptografar chaves na nuvem"
                      className="w-full px-3 py-2 text-xs font-mono rounded-control theme-input bg-surface border border-border text-primary placeholder:text-muted focus:outline-none focus:border-accent"
                    />
                  </div>
                </div>
              )}

              {/* Token usage info bar & Dual-Key Requirement Notice */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-card bg-surface-subtle border border-border text-xs text-muted">
                <div className="flex items-center gap-2">
                  <KeyRound className="w-3.5 h-3.5 text-accent shrink-0" aria-hidden="true" />
                  <span>
                    {isCheckingVault
                      ? 'Verificando cofre criptografado na Conta Google...'
                      : !canSaveBothKeys
                        ? !hasGemini && !hasGroq
                          ? 'Preencha as duas chaves (Gemini e Groq) para habilitar o salvamento.'
                          : !hasGemini
                            ? 'Falta preencher a chave do Google Gemini para trabalhar junto com a Groq.'
                            : 'Falta preencher a chave da Groq para trabalhar junto com o Google Gemini.'
                        : isValidVaultPassphrase(savePin) && googleUser
                          ? 'As duas chaves serão salvas no navegador e criptografadas com sua senha na nuvem.'
                          : 'As duas chaves estão prontas e ficam salvas no seu navegador.'}
                  </span>
                </div>
                {accumulatedTokens > 0 && (
                  <span className="text-[11px] text-secondary font-semibold">
                    Chaves de acesso gratuitas (Google e Groq) • Progresso salvo no aparelho
                  </span>
                )}
              </div>

              {/* Bottom Actions: Tutorial Buttons + Save */}
              <div className="flex flex-col gap-3 pt-2 border-t border-border">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
                  <a
                    href={tutorialUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full min-h-[36px] flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-control bg-surface-subtle hover:bg-surface-hover text-secondary hover:text-primary border border-border text-xs font-medium text-center transition-colors cursor-pointer"
                    title="Assistir tutorial da chave Gemini no YouTube"
                  >
                    <GeminiIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Tutorial Gemini</span>
                    <ExternalLink className="w-3.5 h-3.5 text-muted shrink-0" aria-hidden="true" />
                  </a>
                  <a
                    href={GROQ_TUTORIAL_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full min-h-[36px] flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-control bg-surface-subtle hover:bg-surface-hover text-secondary hover:text-primary border border-border text-xs font-medium text-center transition-colors cursor-pointer"
                    title="Assistir tutorial da chave Groq no YouTube"
                  >
                    <GroqIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Tutorial Groq</span>
                    <ExternalLink className="w-3.5 h-3.5 text-muted shrink-0" aria-hidden="true" />
                  </a>
                </div>

                <button
                  type="submit"
                  disabled={!canSaveBothKeys || isVaultBusy}
                  className="w-full min-h-[36px] flex items-center justify-center gap-2 px-6 py-2.5 rounded-control theme-btn-accent font-semibold text-xs sm:text-sm transition-all cursor-pointer shadow-sm disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {isVaultBusy ? (
                    <Loader2 className="w-4 h-4 motion-safe:animate-spin" aria-hidden="true" />
                  ) : (
                    <Check className="w-4 h-4" aria-hidden="true" />
                  )}
                  <span>
                    {savedFeedback
                      ? 'Salvo!'
                      : isValidVaultPassphrase(savePin) && googleUser
                        ? 'Salvar + Cofre'
                        : 'Salvar'}
                  </span>
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
};
