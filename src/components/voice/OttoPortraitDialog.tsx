import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { motion, DragControls, useReducedMotion } from 'motion/react';
import {
  Mic,
  Pause,
  Play,
  Square,
  Send,
  Brain,
  Volume2,
  VolumeX,
  RotateCcw,
  X,
  Loader2,
  AlertCircle,
  FileText,
  GripHorizontal,
  HelpCircle,
  PenTool,
} from 'lucide-react';
import { formatRelativeTime } from '../../lib/aiOrchestrator';
import { QuestionChatInteraction } from '../../lib/questionChatStorage';
import { ProtagonistAvatar } from '../characters/ProtagonistAvatar';

export interface OttoPortraitDialogProps {
  popupOrientationKey: string;
  dragControls: DragControls;
  viewportSize: { w: number; h: number };
  popupWidthPx: number;
  popupHeightPx: number;
  questionSequenceId: number;
  isSpeaking: boolean;
  isSpeechPaused: boolean;
  isRecording: boolean;
  isLoadingAI: boolean;
  isMuted: boolean;
  errorBanner: string | null;
  interactions: QuestionChatInteraction[];
  pendingStudentText: string | null;
  expandedReasoningIds: Record<string, boolean>;
  expandedContextIds: Record<string, boolean>;
  activeSpeakingInteractionId: string | null;
  synthesizingInteractionId: string | null;
  unavailableAudioIds: Record<string, boolean>;
  activePortraitGlossary: { term: string; definition: string } | null;
  combinedLiveTranscript: string;
  historyEndRef: React.RefObject<HTMLDivElement | null>;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  onToggleMute: () => void;
  onOpenWhiteboard: () => void;
  onTogglePauseSpeech: () => void;
  onStopSpeech: () => void;
  onClose: () => void;
  onSelectGlossary: (entry: { term: string; definition: string } | null) => void;
  onSubmitReasoning: (customText?: string) => void;
  onSpeakResponse: (text: string, interactionId: string, forceRefresh: boolean) => void;
  onToggleReasoningExpanded: (interactionId: string) => void;
  onToggleContextExpanded: (interactionId: string) => void;
  onCancelRecording: () => void;
  onDraftInputChange: (val: string) => void;
  onMicButtonClick: () => void;
}

export const OttoPortraitDialog: React.FC<OttoPortraitDialogProps> = ({
  popupOrientationKey,
  dragControls,
  viewportSize,
  popupWidthPx,
  popupHeightPx,
  questionSequenceId,
  isSpeaking,
  isSpeechPaused,
  isRecording,
  isLoadingAI,
  isMuted,
  errorBanner,
  interactions,
  pendingStudentText,
  expandedReasoningIds,
  expandedContextIds,
  activeSpeakingInteractionId,
  synthesizingInteractionId,
  unavailableAudioIds,
  activePortraitGlossary,
  combinedLiveTranscript,
  historyEndRef,
  textareaRef,
  onToggleMute,
  onOpenWhiteboard,
  onTogglePauseSpeech,
  onStopSpeech,
  onClose,
  onSelectGlossary,
  onSubmitReasoning,
  onSpeakResponse,
  onToggleReasoningExpanded,
  onToggleContextExpanded,
  onCancelRecording,
  onDraftInputChange,
  onMicButtonClick,
}) => {
  const prefersReducedMotion = Boolean(useReducedMotion());

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (activePortraitGlossary) {
          onSelectGlossary(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [activePortraitGlossary, onSelectGlossary, onClose]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <motion.div
      key={popupOrientationKey}
      role="dialog"
      aria-label={`Otto, Questão ${questionSequenceId}`}
      drag={!prefersReducedMotion}
      dragControls={dragControls}
      dragListener={false}
      dragMomentum={false}
      dragElastic={0.08}
      dragConstraints={{
        left: -Math.max(0, viewportSize.w - popupWidthPx - 20),
        right: 0,
        top: -Math.max(0, viewportSize.h - popupHeightPx - 24),
        bottom: 0,
      }}
      initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 12 }}
      animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
      transition={
        prefersReducedMotion
          ? { duration: 0.1 }
          : { type: 'spring', stiffness: 360, damping: 28 }
      }
      style={{
        width: `${popupWidthPx}px`,
        height: `${popupHeightPx}px`,
      }}
      className="fixed z-40 flex flex-col theme-modal rounded-modal border border-border bg-surface shadow-2xl overflow-hidden select-none bottom-20 lg:bottom-5 right-3 sm:right-5 max-w-[calc(100vw-24px)] max-h-[calc(100dvh-32px)]"
    >
      {/* Header Bar */}
      <div
        onPointerDown={(e) => {
          if (!(e.target as HTMLElement).closest('button')) {
            dragControls.start(e);
          }
        }}
        className="flex items-center justify-between gap-2 bg-surface-subtle border-b border-border select-none touch-none shrink-0 px-3.5 py-2.5 cursor-grab active:cursor-grabbing"
      >
        <div className="flex items-center gap-2 min-w-0">
          <ProtagonistAvatar
            size={28}
            variant="head"
            isSpeaking={isSpeaking && !isSpeechPaused}
            isListening={isRecording}
            isLoading={isLoadingAI}
            isMuted={isMuted}
            onClick={onToggleMute}
          />
          <span className="text-xs font-bold text-primary theme-text-primary truncate">Otto</span>
          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-pill bg-surface border border-border text-secondary font-semibold shrink-0">
            #{questionSequenceId}
          </span>
          {isMuted && (
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-pill bg-surface border border-border text-muted">
              Mudo
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onOpenWhiteboard}
            className="min-h-[36px] inline-flex items-center gap-1 px-2.5 rounded-control bg-surface hover:bg-surface-hover text-secondary hover:text-primary border border-border text-[11px] font-medium transition-colors cursor-pointer"
            title="Abrir Lousa ao Vivo"
            aria-label="Abrir Lousa ao Vivo"
          >
            <PenTool className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
            <span>Lousa</span>
          </button>

          {isSpeaking && (
            <>
              <button
                type="button"
                onClick={onTogglePauseSpeech}
                className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-control bg-surface hover:bg-surface-hover text-primary border border-border transition-colors cursor-pointer"
                title={isSpeechPaused ? 'Retomar fala do Otto' : 'Pausar fala do Otto'}
                aria-label={isSpeechPaused ? 'Retomar fala' : 'Pausar fala'}
              >
                {isSpeechPaused ? (
                  <Play className="w-3.5 h-3.5 fill-current text-accent" aria-hidden="true" />
                ) : (
                  <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                onClick={onStopSpeech}
                className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-control bg-danger-bg hover:opacity-90 text-danger border border-danger-border transition-colors cursor-pointer"
                title="Parar fala do Otto"
                aria-label="Parar fala"
              >
                <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
              </button>
            </>
          )}

          <GripHorizontal
            className="w-3.5 h-3.5 text-muted pointer-events-none mx-0.5"
            aria-hidden="true"
          />
          <button
            type="button"
            onClick={onClose}
            className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-control text-muted hover:text-primary hover:bg-surface-hover transition-colors cursor-pointer"
            title="Minimizar janela do Otto"
            aria-label="Fechar janela do Otto"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Single Scrollable Conversation History Area */}
      <div className="flex-1 min-h-0 overflow-y-auto px-3.5 py-3 space-y-4">
        {errorBanner && (
          <div className="px-2.5 py-2 rounded-card bg-danger-bg border border-danger-border text-danger text-xs flex items-start gap-2">
            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
            <span className="break-words leading-snug">{errorBanner}</span>
          </div>
        )}

        {interactions.length === 0 && !pendingStudentText && !isLoadingAI && (
          <p className="text-xs text-muted text-center py-6 px-2 leading-relaxed">
            Explique como você pensou nesta questão falando no microfone, digitando abaixo ou
            tocando em Lousa para abrir a Lousa ao Vivo.
          </p>
        )}

        {interactions.map((item) => {
          const isReasoningOpen = Boolean(expandedReasoningIds[item.id]);
          const isContextOpen = Boolean(expandedContextIds[item.id]);
          const isThisItemSpeaking = isSpeaking && activeSpeakingInteractionId === item.id;
          const isThisItemSynthesizing = synthesizingInteractionId === item.id;
          const isAudioUnavailable = Boolean(unavailableAudioIds[item.id]);
          const glossaryEntries = Object.entries(item.glossary || {});
          const hiddenDoubts = item.hiddenDoubts || [];

          return (
            <div key={item.id} className="space-y-2 text-xs">
              {/* Student message aligned right */}
              <div className="flex justify-end">
                <div className="max-w-[85%] rounded-card bg-surface-subtle px-3 py-2 text-primary theme-text-primary leading-relaxed select-text">
                  {item.studentTranscript}
                </div>
              </div>

              {/* Otto response directly below */}
              <div className="space-y-1.5">
                <p className="text-primary theme-text-primary leading-relaxed select-text">
                  {item.aiSpokenResponse}
                </p>

                {/* Dotted glossary terms in portrait mode */}
                {glossaryEntries.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    {glossaryEntries.map(([term, definition]) => (
                      <button
                        key={term}
                        type="button"
                        onClick={() =>
                          onSelectGlossary(
                            activePortraitGlossary?.term === term ? null : { term, definition }
                          )
                        }
                        className="text-[11px] text-secondary hover:text-primary border-b border-dotted border-accent cursor-pointer transition-colors"
                        title={definition}
                      >
                        {term}
                      </button>
                    ))}
                  </div>
                )}

                {/* Hidden doubts subtle chips */}
                {hiddenDoubts.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {hiddenDoubts.map((doubt, dIdx) => (
                      <button
                        key={`${item.id}-doubt-${dIdx}`}
                        type="button"
                        disabled={isLoadingAI}
                        onClick={() => onSubmitReasoning(doubt)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-pill bg-surface-subtle hover:bg-surface-hover border border-border text-[11px] text-secondary hover:text-primary transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <HelpCircle className="w-3 h-3 text-accent shrink-0" />
                        <span>{doubt}</span>
                      </button>
                    ))}
                  </div>
                )}

                {isAudioUnavailable && !isThisItemSynthesizing && !isThisItemSpeaking && (
                  <p className="inline-flex items-center gap-1.5 text-[11px] text-muted">
                    <VolumeX className="w-3 h-3 shrink-0" />
                    <span>Áudio neural indisponível no momento</span>
                  </p>
                )}

                {/* Single subtle action line */}
                <div className="flex flex-wrap items-center gap-3 pt-0.5 text-[11px]">
                  <button
                    type="button"
                    disabled={isThisItemSynthesizing}
                    onClick={() =>
                      onSpeakResponse(item.aiSpokenResponse, item.id, isAudioUnavailable)
                    }
                    className="inline-flex items-center gap-1 text-secondary hover:text-primary font-medium transition-colors cursor-pointer disabled:opacity-60"
                    title={
                      isAudioUnavailable
                        ? 'Tentar ouvir novamente'
                        : 'Ouvir esta resposta com voz neural'
                    }
                  >
                    {isThisItemSynthesizing ? (
                      <Loader2 className="w-3 h-3 text-accent animate-spin" />
                    ) : isAudioUnavailable ? (
                      <RotateCcw className="w-3 h-3 text-accent" />
                    ) : (
                      <Volume2
                        className={`w-3 h-3 ${isThisItemSpeaking ? 'text-accent animate-pulse' : ''}`}
                      />
                    )}
                    <span>
                      {isThisItemSynthesizing
                        ? 'Gerando voz...'
                        : isThisItemSpeaking
                        ? 'Falando...'
                        : isAudioUnavailable
                        ? 'Tentar ouvir'
                        : 'Ouvir'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleReasoningExpanded(item.id)}
                    className="inline-flex items-center gap-1 font-medium text-accent hover:underline cursor-pointer"
                  >
                    <Brain className="w-3 h-3" />
                    <span>{isReasoningOpen ? 'Ocultar Análise' : 'Ver Análise'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleContextExpanded(item.id)}
                    className="inline-flex items-center gap-1 font-medium text-muted hover:text-primary transition-colors cursor-pointer"
                  >
                    <FileText className="w-3 h-3" />
                    <span>{isContextOpen ? 'Ocultar Questão' : 'Referência'}</span>
                  </button>

                  <span className="ml-auto text-[10px] text-muted">
                    {item.wasInterrupted ? 'Interrompido · ' : ''}
                    {formatRelativeTime(item.updatedAt || item.createdAt)}
                  </span>
                </div>

                {isReasoningOpen && (
                  <div className="pl-2.5 border-l-2 border-accent/40 text-secondary text-[11px] leading-relaxed select-text">
                    {item.aiInternalReasoning}
                  </div>
                )}

                {isContextOpen && (
                  <div className="pl-2.5 border-l-2 border-border text-[10px] text-secondary font-mono leading-relaxed select-text">
                    {item.questionStemAndAnswer}
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {activePortraitGlossary && (
          <div className="p-2.5 rounded-card bg-surface-subtle border border-accent-subtle-border text-xs space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-accent">{activePortraitGlossary.term}</span>
              <button
                type="button"
                onClick={() => onSelectGlossary(null)}
                aria-label="Fechar definição"
                className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-control text-muted hover:text-primary hover:bg-surface-hover cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
            <p className="text-secondary leading-relaxed">{activePortraitGlossary.definition}</p>
          </div>
        )}

        {pendingStudentText && (
          <div className="space-y-2 text-xs">
            <div className="flex justify-end">
              <div className="max-w-[85%] rounded-card bg-surface-subtle px-3 py-2 text-primary theme-text-primary leading-relaxed select-text">
                {pendingStudentText}
              </div>
            </div>
            {isLoadingAI && (
              <div className="flex items-center gap-2 text-xs text-muted">
                <Loader2 className="w-3.5 h-3.5 motion-safe:animate-spin text-accent" aria-hidden="true" />
                <span>Otto analisando...</span>
              </div>
            )}
          </div>
        )}

        <div ref={historyEndRef} />
      </div>

      {/* Always-Visible Fixed Footer Input Bar */}
      <div className="shrink-0 border-t border-border bg-surface-subtle space-y-1.5 px-3 py-2.5">
        {isRecording && (
          <div className="flex items-center justify-between gap-2 text-[11px] text-secondary px-0.5">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <span className="relative flex h-2 w-2 items-center justify-center shrink-0" aria-hidden="true">
                <span className="absolute inline-flex h-full w-full rounded-pill bg-danger opacity-75 motion-safe:animate-ping" />
                <span className="relative inline-flex rounded-pill h-1.5 w-1.5 bg-danger" />
              </span>
              <span>Ouvindo...</span>
            </span>
            <button
              type="button"
              onClick={onCancelRecording}
              className="min-h-[36px] px-2 inline-flex items-center gap-1 rounded-control text-muted hover:text-danger transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Cancelar</span>
            </button>
          </div>
        )}

        <div className="flex items-end gap-1.5">
          <textarea
            ref={textareaRef}
            rows={2}
            value={combinedLiveTranscript}
            onChange={(e) => {
              onDraftInputChange(e.target.value);
              const el = e.currentTarget;
              el.style.height = 'auto';
              el.style.height = `${Math.min(112, Math.max(52, el.scrollHeight))}px`;
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                if (!isLoadingAI && combinedLiveTranscript.trim()) {
                  onSubmitReasoning();
                }
              }
            }}
            placeholder="Digite ou fale seu raciocínio... (Enter para enviar)"
            className="flex-1 min-w-0 rounded-control px-2.5 text-xs bg-surface border border-border text-primary placeholder:text-muted focus:outline-none focus:border-accent resize-none leading-relaxed overflow-y-auto min-h-[52px] max-h-[112px] py-2"
          />

          <button
            type="button"
            onClick={onMicButtonClick}
            disabled={isLoadingAI}
            className={`w-[52px] h-[52px] flex items-center justify-center rounded-control border transition-colors cursor-pointer shrink-0 disabled:opacity-50 ${
              isRecording
                ? 'bg-danger text-danger-contrast border-danger-border'
                : isSpeaking
                ? 'bg-accent text-accent-contrast border-accent-subtle-border'
                : 'bg-surface hover:bg-surface-hover text-secondary hover:text-primary border-border'
            }`}
            title={
              isSpeaking
                ? 'Interromper fala do Otto e iniciar gravação'
                : isRecording
                ? 'Parar gravação de voz'
                : 'Falar raciocínio no microfone'
            }
            aria-label={
              isSpeaking
                ? 'Interromper e falar'
                : isRecording
                ? 'Parar gravação'
                : 'Falar no microfone'
            }
          >
            <Mic className={`w-4 h-4 ${isRecording ? 'motion-safe:animate-pulse' : ''}`} aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => onSubmitReasoning()}
            disabled={isLoadingAI || !combinedLiveTranscript.trim()}
            className="w-[52px] h-[52px] flex items-center justify-center rounded-control theme-btn-accent transition-all cursor-pointer shrink-0 shadow-xs disabled:opacity-40 disabled:cursor-not-allowed"
            title="Enviar raciocínio (Enter)"
            aria-label="Enviar mensagem para o Otto"
          >
            {isLoadingAI ? (
              <Loader2 className="w-4 h-4 motion-safe:animate-spin" aria-hidden="true" />
            ) : (
              <Send className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
    </motion.div>,
    document.body
  );
};
