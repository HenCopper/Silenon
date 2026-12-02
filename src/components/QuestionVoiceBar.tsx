import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence, useDragControls } from 'motion/react';
import {
  Mic,
  Pause,
  Play,
  Square,
  Send,
  ChevronDown,
  ChevronUp,
  Brain,
  MessageSquare,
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
import { Question } from '../types/question';
import { LocalStorageManager } from '../lib/storage';
import {
  getAIKeys,
  hasAnyAIKey,
  isVoiceOnboardingDone,
  runSocraticQuestionAnalysis,
  runSilentOttoStepEnrichment,
  runOttoBackgroundThinking,
  ThinkingCacheEntry,
  notifyQuatNativeAudioDialog,
  sanitizeTextForSpeech,
  mapToStudentFriendlyError,
  formatRelativeTime,
} from '../lib/aiOrchestrator';
import {
  getQuestionThread,
  saveQuestionInteraction,
  truncateInteractionSpokenResponse,
  updateQuestionInteractionEnrichment,
  clearQuestionThread,
  QuestionChatInteraction,
} from '../lib/questionChatStorage';
import { VoiceOnboardingModal } from './VoiceOnboardingModal';
import {
  OttoGeminiLiveSession,
  OttoLiveConnectionStatus,
  OttoLiveTurnRecord,
} from '../lib/geminiLiveSession';
import { trackTelemetryEvent } from '../lib/telemetry';
import { beginDebugOperation, endDebugOperation } from '../lib/debugMonitor';
import { OttoAvatar } from './OttoAvatar';
import { OttoWhiteboard, OttoWhiteboardHandle, OttoWhiteboardProps } from './OttoWhiteboard';

function base64AudioToBlobUrl(base64: string, mimeType: string): string {
  const clean = base64.replace(/^data:[^;]+;base64,/i, '').trim();
  const binaryStr = window.atob(clean);
  const len = binaryStr.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryStr.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType || 'audio/wav' });
  return URL.createObjectURL(blob);
}

function joinCleanSpeech(baseText: string, newSegment: string): string {
  const cleanBase = baseText.replace(/\s+/g, ' ').trim();
  const cleanNew = newSegment.replace(/\s+/g, ' ').trim();

  if (!cleanNew) return cleanBase;
  if (!cleanBase) return cleanNew;

  const normBase = cleanBase.toLowerCase();
  const normNew = cleanNew.toLowerCase();

  if (normBase === normNew) return cleanBase;
  if (normNew.startsWith(normBase)) return cleanNew;
  if (normBase.endsWith(normNew)) return cleanBase;

  const baseWords = cleanBase.split(' ');
  const newWords = cleanNew.split(' ');
  const maxOverlap = Math.min(baseWords.length, newWords.length);
  for (let k = maxOverlap; k >= 1; k--) {
    const baseSuffix = baseWords.slice(baseWords.length - k).join(' ').toLowerCase();
    const newPrefix = newWords.slice(0, k).join(' ').toLowerCase();
    if (baseSuffix === newPrefix && (k > 1 || baseSuffix.length >= 4)) {
      const remainingNew = newWords.slice(k).join(' ');
      return remainingNew ? `${cleanBase} ${remainingNew}` : cleanBase;
    }
  }

  return `${cleanBase} ${cleanNew}`;
}

function formatThinkingEntryForLiveContext(entry: ThinkingCacheEntry): string {
  const lines: string[] = [];
  if (entry.tags && entry.tags.length > 0) {
    lines.push(`Tags conceituais: ${entry.tags.join(', ')}`);
  }
  if (entry.coreConcept) {
    lines.push(`Conceito central: ${entry.coreConcept}`);
  }
  if (entry.stepHints && entry.stepHints.length > 0) {
    lines.push(
      `Passos lógicos socráticos:\n${entry.stepHints.map((s, idx) => `${idx + 1}) ${s}`).join('\n')}`
    );
  }
  if (entry.commonTraps && entry.commonTraps.length > 0) {
    lines.push(
      `Armadilhas comuns nos distratores:\n${entry.commonTraps.map((t) => `- ${t}`).join('\n')}`
    );
  }
  return lines.join('\n');
}

interface WhiteboardErrorBoundaryProps {
  onClose: () => void;
  children: React.ReactNode;
}

interface WhiteboardErrorBoundaryState {
  hasError: boolean;
}

class OttoWhiteboardErrorBoundary extends React.Component<
  WhiteboardErrorBoundaryProps,
  WhiteboardErrorBoundaryState
> {
  declare props: WhiteboardErrorBoundaryProps;
  declare setState: (state: Partial<WhiteboardErrorBoundaryState>) => void;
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
        <div className="fixed inset-0 z-[52] flex items-center justify-center bg-bg/90 p-4 select-none">
          <div className="max-w-sm w-full rounded-2xl border border-border bg-surface p-5 shadow-2xl space-y-3 text-center">
            <div className="mx-auto w-10 h-10 rounded-xl bg-danger-bg border border-danger-border text-danger flex items-center justify-center">
              <AlertCircle className="w-5 h-5" />
            </div>
            <h3 className="text-sm font-bold text-primary">
              Não foi possível exibir a Lousa ao Vivo
            </h3>
            <p className="text-xs text-secondary leading-relaxed">
              Ocorreu um erro inesperado ao renderizar a lousa desta questão. Seus dados e seu progresso estão seguros.
            </p>
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false });
                this.props.onClose();
              }}
              className="w-full py-2 px-4 rounded-xl theme-btn-accent text-xs font-semibold transition-all cursor-pointer"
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

interface QuestionVoiceBarProps {
  question: Question;
  onRequireAPIKey: () => void;
  selectedLetter?: string;
  eliminatedOptions?: string[];
  onSelectOption?: (letter: string) => void;
  onStrikeOption?: (letter: string) => void;
  onToggleStrikeOption?: (letter: string) => void;
}

export const QuestionVoiceBar: React.FC<QuestionVoiceBarProps> = ({
  question,
  onRequireAPIKey,
  selectedLetter,
  eliminatedOptions = [],
  onSelectOption,
  onStrikeOption,
  onToggleStrikeOption,
}) => {
  const [interactions, setInteractions] = useState<QuestionChatInteraction[]>([]);
  const [isHistoryExpanded, setIsHistoryExpanded] = useState<boolean>(false);
  const [expandedReasoningIds, setExpandedReasoningIds] = useState<Record<string, boolean>>({});
  const [expandedContextIds, setExpandedContextIds] = useState<Record<string, boolean>>({});

  // Recording & input states
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [draftTranscript, setDraftTranscript] = useState<string>('');
  const [interimTranscript, setInterimTranscript] = useState<string>('');
  const [pendingStudentText, setPendingStudentText] = useState<string | null>(null);
  const [isLoadingAI, setIsLoadingAI] = useState<boolean>(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Otto Mute/Unmute & Whiteboard states
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [hasDrawnWhileMuted, setHasDrawnWhileMuted] = useState<boolean>(false);
  const [isManualWhiteboardOpen, setIsManualWhiteboardOpen] = useState<boolean>(false);
  const [ottoHighlightedLetter, setOttoHighlightedLetter] = useState<string | undefined>(undefined);
  const [activePortraitGlossary, setActivePortraitGlossary] = useState<{
    term: string;
    definition: string;
  } | null>(null);

  // Gemini Neural Audio playback states (strictly no window.speechSynthesis fallback)
  const [isSpeaking, setIsSpeaking] = useState<boolean>(false);
  const [isSpeechPaused, setIsSpeechPaused] = useState<boolean>(false);
  const [activeSpeakingInteractionId, setActiveSpeakingInteractionId] = useState<string | null>(null);
  const [synthesizingInteractionId, setSynthesizingInteractionId] = useState<string | null>(null);
  const [unavailableAudioIds, setUnavailableAudioIds] = useState<Record<string, boolean>>({});

  // Onboarding modal state
  const [isOnboardingOpen, setIsOnboardingOpen] = useState<boolean>(false);

  // Drag controls & viewport bounds for floating popup (responsive to resize, orientationchange & visualViewport)
  const dragControls = useDragControls();
  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>(() => {
    if (typeof window === 'undefined') return { w: 1024, h: 768 };
    const vv = window.visualViewport;
    return {
      w: Math.round(vv?.width || window.innerWidth),
      h: Math.round(vv?.height || window.innerHeight),
    };
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleViewportChange = () => {
      const vv = window.visualViewport;
      setViewportSize({
        w: Math.round(vv?.width || window.innerWidth),
        h: Math.round(vv?.height || window.innerHeight),
      });
    };
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('orientationchange', handleViewportChange);
    window.visualViewport?.addEventListener('resize', handleViewportChange);
    return () => {
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('orientationchange', handleViewportChange);
      window.visualViewport?.removeEventListener('resize', handleViewportChange);
    };
  }, []);

  const isLandscapeMode = viewportSize.w > viewportSize.h;
  const shouldShowWhiteboard = isLandscapeMode || isManualWhiteboardOpen;
  const isCompactLandscape = isLandscapeMode && viewportSize.h <= 520;
  const popupOrientationKey = isCompactLandscape ? 'otto-landscape' : 'otto-standard';
  const popupWidthPx = isCompactLandscape
    ? Math.min(420, Math.max(280, viewportSize.w - 16))
    : Math.min(380, Math.max(280, viewportSize.w - 24));
  const popupHeightPx = isCompactLandscape
    ? Math.max(210, viewportSize.h - 16)
    : Math.min(440, Math.max(280, viewportSize.h - 96));

  // Refs for Unified Gemini 3.8 Live Session & Barge-in neural audio tracking
  const [liveStatus, setLiveStatus] = useState<OttoLiveConnectionStatus>('idle');
  const isRecordingRef = useRef<boolean>(false);
  const liveSessionRef = useRef<OttoGeminiLiveSession | null>(null);
  const liveDraftInteractionIdRef = useRef<string | null>(null);
  const pendingLiveFallbackRef = useRef<{
    studentText: string;
    isProactiveResume?: boolean;
    whiteboardSnapshotPngBase64?: string;
    restoreDraftOnFail?: boolean;
    questionId: number;
  } | null>(null);
  const executeHttpOttoFallbackRef = useRef<
    | ((
        fullStudentText: string,
        opts?: {
          isProactiveResume?: boolean;
          whiteboardSnapshotPngBase64?: string;
          restoreDraftOnFail?: boolean;
        }
      ) => Promise<void>)
    | null
  >(null);
  const confirmedTextRef = useRef<string>('');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const whiteboardRef = useRef<OttoWhiteboardHandle | null>(null);
  const prevMarksWhileMutedRef = useRef<{ selected: string; strikes: string }>({
    selected: '',
    strikes: '',
  });

  const fullSpokenTextRef = useRef<string>('');
  const spokenCharIndexRef = useRef<number>(0);
  const activeAudioElementRef = useRef<HTMLAudioElement | null>(null);
  const activeAudioUrlRef = useRef<string | null>(null);
  const speakingSessionIdRef = useRef<number>(0);
  const spokenAudioCacheRef = useRef<Map<string, { audioBase64: string; mimeType: string }>>(
    new Map()
  );
  const activeInteractionIdRef = useRef<string | null>(null);
  const currentQuestionIdRef = useRef<number>(question.sequence_id);
  const historyEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    liveSessionRef.current?.updateQuestionVisualState(selectedLetter, eliminatedOptions);
  }, [selectedLetter, eliminatedOptions]);

  // Warm background thinking cache when Otto panel is opened on the current question
  useEffect(() => {
    if (!isHistoryExpanded) return;
    const activeQuestion = question;
    const targetQuestionId = activeQuestion.sequence_id;
    const profileId = LocalStorageManager.getUserAccount()?.id || 'user_main';

    void runOttoBackgroundThinking({
      profileId,
      question: activeQuestion,
    }).then((entry) => {
      if (!entry || currentQuestionIdRef.current !== targetQuestionId) return;
      const summary = formatThinkingEntryForLiveContext(entry);
      if (summary && liveSessionRef.current) {
        liveSessionRef.current.injectBackgroundContext(summary);
      }
    });
  }, [isHistoryExpanded, question]);

  const revokeActiveAudioUrl = useCallback(() => {
    if (activeAudioUrlRef.current) {
      try {
        URL.revokeObjectURL(activeAudioUrlRef.current);
      } catch {
        // Ignore
      }
      activeAudioUrlRef.current = null;
    }
  }, []);

  const stopSpeechCleanup = useCallback(() => {
    speakingSessionIdRef.current += 1;
    if (liveSessionRef.current) {
      try {
        liveSessionRef.current.interruptPlayback();
      } catch {
        // Ignore
      }
    }
    if (activeAudioElementRef.current) {
      try {
        activeAudioElementRef.current.onended = null;
        activeAudioElementRef.current.onerror = null;
        activeAudioElementRef.current.ontimeupdate = null;
        activeAudioElementRef.current.pause();
        activeAudioElementRef.current.src = '';
      } catch {
        // Ignore
      }
      activeAudioElementRef.current = null;
    }
    revokeActiveAudioUrl();
    setIsSpeaking(false);
    setIsSpeechPaused(false);
    setActiveSpeakingInteractionId(null);
    setSynthesizingInteractionId(null);
    activeInteractionIdRef.current = null;
  }, [revokeActiveAudioUrl]);

  const stopRecordingInternal = useCallback(() => {
    isRecordingRef.current = false;
    setIsRecording(false);
    setInterimTranscript('');
    if (liveSessionRef.current) {
      try {
        liveSessionRef.current.stopMicrophone();
      } catch {
        // Ignore
      }
    }
  }, []);

  const closeLiveSessionInternal = useCallback(() => {
    isRecordingRef.current = false;
    setIsRecording(false);
    setInterimTranscript('');
    setLiveStatus('idle');
    liveDraftInteractionIdRef.current = null;
    pendingLiveFallbackRef.current = null;
    if (liveSessionRef.current) {
      try {
        liveSessionRef.current.close();
      } catch {
        // Ignore
      }
      liveSessionRef.current = null;
    }
  }, []);

  const handleCancelRecording = useCallback(() => {
    stopRecordingInternal();
    setDraftTranscript('');
    setInterimTranscript('');
    confirmedTextRef.current = '';
    setErrorBanner(null);
  }, [stopRecordingInternal]);

  // Load isolated question thread from IndexedDB whenever question.sequence_id changes
  useEffect(() => {
    currentQuestionIdRef.current = question.sequence_id;
    closeLiveSessionInternal();
    stopSpeechCleanup();
    setDraftTranscript('');
    setInterimTranscript('');
    setPendingStudentText(null);
    confirmedTextRef.current = '';
    setErrorBanner(null);
    setIsHistoryExpanded(false);
    setIsManualWhiteboardOpen(false);
    setUnavailableAudioIds({});
    setSynthesizingInteractionId(null);
    setOttoHighlightedLetter(undefined);
    setHasDrawnWhileMuted(false);
    setActivePortraitGlossary(null);

    let cancelled = false;
    getQuestionThread(question.sequence_id).then((thread) => {
      if (cancelled) return;
      if (thread && Array.isArray(thread.interactions)) {
        setInteractions(thread.interactions);
        const lastWithHighlight = [...thread.interactions]
          .reverse()
          .find((it) => Boolean(it.highlightOption));
        setOttoHighlightedLetter(lastWithHighlight?.highlightOption);
      } else {
        setInteractions([]);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [question.sequence_id, closeLiveSessionInternal, stopSpeechCleanup]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      closeLiveSessionInternal();
      stopSpeechCleanup();
    };
  }, [closeLiveSessionInternal, stopSpeechCleanup]);

  // Play Gemini neural audio (zero fallback to robotic browser speechSynthesis)
  const speakResponseAloud = useCallback(
    async (
      fullText: string,
      interactionId: string,
      options?: {
        preloadedAudio?: { audioBase64: string; mimeType: string };
        forceRefresh?: boolean;
      }
    ) => {
      if (typeof window === 'undefined' || !fullText) return;

      stopSpeechCleanup();
      const sessionToken = speakingSessionIdRef.current;
      const questionIdAtStart = currentQuestionIdRef.current;

      setUnavailableAudioIds(prev => {
        if (!prev[interactionId]) return prev;
        const next = { ...prev };
        delete next[interactionId];
        return next;
      });

      const markAudioUnavailable = () => {
        if (currentQuestionIdRef.current !== questionIdAtStart) return;
        setIsSpeaking(false);
        setIsSpeechPaused(false);
        setActiveSpeakingInteractionId(null);
        setSynthesizingInteractionId(null);
        activeInteractionIdRef.current = null;
        setUnavailableAudioIds(prev => ({ ...prev, [interactionId]: true }));
      };

      let audioPayload = options?.forceRefresh
        ? undefined
        : options?.preloadedAudio || spokenAudioCacheRef.current.get(interactionId);

      if (audioPayload?.audioBase64) {
        spokenAudioCacheRef.current.set(interactionId, audioPayload);
      } else {
        const cleanSpeechText = sanitizeTextForSpeech(fullText) || fullText;
        const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
        if (!cleanSpeechText || !isOnline) {
          if (!isOnline) {
            setErrorBanner('Sem conexão de rede para sintetizar voz via WebSocket gemini-3.8-live.');
          }
          markAudioUnavailable();
          return;
        }

        setSynthesizingInteractionId(interactionId);
        const res = await notifyQuatNativeAudioDialog({
          action: 'speak',
          textToSpeak: cleanSpeechText,
        });

        if (
          speakingSessionIdRef.current !== sessionToken ||
          currentQuestionIdRef.current !== questionIdAtStart
        ) {
          return;
        }

        setSynthesizingInteractionId(null);

        if (res.error || !res.audioBase64) {
          setErrorBanner(
            res.error || 'Falha no WebSocket gemini-3.8-live: áudio neural não retornado.'
          );
          markAudioUnavailable();
          return;
        }

        audioPayload = {
          audioBase64: res.audioBase64,
          mimeType: res.mimeType || 'audio/wav',
        };
        spokenAudioCacheRef.current.set(interactionId, audioPayload);
      }

      if (
        speakingSessionIdRef.current !== sessionToken ||
        currentQuestionIdRef.current !== questionIdAtStart
      ) {
        return;
      }

      try {
        const blobUrl = base64AudioToBlobUrl(audioPayload.audioBase64, audioPayload.mimeType);
        if (
          speakingSessionIdRef.current !== sessionToken ||
          currentQuestionIdRef.current !== questionIdAtStart
        ) {
          URL.revokeObjectURL(blobUrl);
          return;
        }

        activeAudioUrlRef.current = blobUrl;
        const audio = new Audio(blobUrl);
        activeAudioElementRef.current = audio;

        fullSpokenTextRef.current = fullText;
        spokenCharIndexRef.current = 0;
        activeInteractionIdRef.current = interactionId;

        audio.ontimeupdate = () => {
          if (speakingSessionIdRef.current !== sessionToken) return;
          const totalText = fullSpokenTextRef.current;
          if (!totalText) return;
          const duration =
            Number.isFinite(audio.duration) && audio.duration > 0
              ? audio.duration
              : Math.max(1.5, totalText.length / 14.5);
          const ratio = Math.min(1, Math.max(0, audio.currentTime / duration));
          spokenCharIndexRef.current = Math.max(
            spokenCharIndexRef.current,
            Math.floor(ratio * totalText.length)
          );
        };

        audio.onended = () => {
          if (speakingSessionIdRef.current !== sessionToken) return;
          spokenCharIndexRef.current = fullText.length;
          revokeActiveAudioUrl();
          activeAudioElementRef.current = null;
          setIsSpeaking(false);
          setIsSpeechPaused(false);
          setActiveSpeakingInteractionId(null);
          activeInteractionIdRef.current = null;
        };

        audio.onerror = () => {
          if (speakingSessionIdRef.current !== sessionToken) return;
          revokeActiveAudioUrl();
          activeAudioElementRef.current = null;
          markAudioUnavailable();
        };

        setIsSpeaking(true);
        setIsSpeechPaused(false);
        setActiveSpeakingInteractionId(interactionId);

        await audio.play();
      } catch (err) {
        console.warn('[QuestionVoiceBar] Gemini neural audio playback error:', err);
        revokeActiveAudioUrl();
        activeAudioElementRef.current = null;
        markAudioUnavailable();
      }
    },
    [stopSpeechCleanup, revokeActiveAudioUrl]
  );

  // Snap partial text cleanly to a word boundary
  const computePartialSpokenText = (): string => {
    const fullText = fullSpokenTextRef.current;
    if (!fullText) return '';

    let charLimit = spokenCharIndexRef.current;
    if (charLimit <= 0) {
      charLimit = Math.min(fullText.length, 28);
    }

    if (charLimit >= fullText.length) {
      return fullText;
    }

    while (charLimit < fullText.length && !/\s/.test(fullText[charLimit])) {
      charLimit++;
    }

    return fullText.slice(0, charLimit).trim();
  };

  // Create or reuse the single continuous WebSocket session (models/gemini-3.8-live) for this question
  const getOrConnectLiveSession = useCallback(async (): Promise<OttoGeminiLiveSession> => {
    if (liveSessionRef.current && liveSessionRef.current.isConnected()) {
      return liveSessionRef.current;
    }

    if (liveSessionRef.current) {
      try {
        liveSessionRef.current.close();
      } catch {
        // Ignore
      }
      liveSessionRef.current = null;
    }

    const sessionQuestion = question;
    const session = new OttoGeminiLiveSession({
      question: sessionQuestion,
      selectedLetter,
      eliminatedOptions,
      callbacks: {
        onStatusChange: (status) => {
          setLiveStatus(status);
          setIsLoadingAI(status === 'conectando');
        },
        onInputTranscriptDelta: (liveText) => {
          setInterimTranscript(liveText);
        },
        onOutputTranscriptDelta: (liveSpokenText) => {
          fullSpokenTextRef.current = liveSpokenText;
        },
        onSpeakingChange: (speaking) => {
          setIsSpeaking(speaking);
          if (!speaking) {
            setIsSpeechPaused(false);
          }
        },
        onStrikeOption: (letter) => {
          onStrikeOption?.(letter);
        },
        onWhiteboardWrite: (markdown, glossary) => {
          if (currentQuestionIdRef.current !== sessionQuestion.sequence_id) return;
          pendingLiveFallbackRef.current = null;
          const draftId = liveDraftInteractionIdRef.current || `live_turn_${Date.now()}`;
          liveDraftInteractionIdRef.current = draftId;
          activeInteractionIdRef.current = draftId;
          setActiveSpeakingInteractionId(draftId);

          setInteractions((prev) => {
            const existingIdx = prev.findIndex((it) => it.id === draftId);
            if (existingIdx >= 0) {
              const current = prev[existingIdx];
              const mergedMarkdown = current.whiteboardMarkdown
                ? `${current.whiteboardMarkdown}\n\n${markdown}`
                : markdown;
              const updated: QuestionChatInteraction = {
                ...current,
                whiteboardMarkdown: mergedMarkdown,
                aiSpokenResponse: fullSpokenTextRef.current || mergedMarkdown,
                glossary: glossary ? { ...(current.glossary || {}), ...glossary } : current.glossary,
                updatedAt: Date.now(),
              };
              const copy = [...prev];
              copy[existingIdx] = updated;
              return copy;
            }

            const newItem: QuestionChatInteraction = {
              id: draftId,
              createdAt: Date.now(),
              updatedAt: Date.now(),
              analyzed: false,
              tags: Array.from(
                new Set([
                  sessionQuestion.metadata.subject,
                  ...(sessionQuestion.metadata.topics || []),
                ])
              ),
              questionStemAndAnswer: `Enunciado (#${sessionQuestion.sequence_id})`,
              studentTranscript:
                interimTranscript || draftTranscript || '[Interação ao vivo com o Otto]',
              aiInternalReasoning: 'Sessão contínua em tempo real via gemini-3.8-live.',
              aiSpokenResponse: fullSpokenTextRef.current || markdown,
              whiteboardMarkdown: markdown,
              glossary,
              responseType: 'fagulha',
              blockingTags: sessionQuestion.metadata.topics?.slice(0, 2) || [
                sessionQuestion.metadata.subject,
              ],
            };
            return [...prev, newItem];
          });
        },
        onTurnComplete: async (turn: OttoLiveTurnRecord) => {
          if (currentQuestionIdRef.current !== sessionQuestion.sequence_id) return;
          pendingLiveFallbackRef.current = null;
          const draftIdToRemove = liveDraftInteractionIdRef.current;
          liveDraftInteractionIdRef.current = null;
          setPendingStudentText(null);
          setInterimTranscript('');

          const stemSummary =
            sessionQuestion.stem.full_text.length > 260
              ? `${sessionQuestion.stem.full_text.slice(0, 260)}...`
              : sessionQuestion.stem.full_text;
          const questionStemAndAnswer = `Enunciado (#${sessionQuestion.sequence_id}): ${stemSummary} | Gabarito Oficial: Alternativa ${sessionQuestion.resolution.deduced_answer}`;
          const questionTags = Array.from(
            new Set([sessionQuestion.metadata.subject, ...(sessionQuestion.metadata.topics || [])])
          );

          const { thread, interaction } = await saveQuestionInteraction({
            questionId: sessionQuestion.sequence_id,
            subject: sessionQuestion.metadata.subject,
            questionTags,
            questionStemAndAnswer,
            studentTranscript: turn.studentTranscript,
            aiInternalReasoning: 'Sessão contínua bidirecional via gemini-3.8-live.',
            aiSpokenResponse: turn.spokenResponse,
            whiteboardMarkdown: turn.whiteboardMarkdown,
            strikeOptions: turn.strikeOptions,
            responseType: 'fagulha',
            blockingTags: sessionQuestion.metadata.topics?.slice(0, 2) || [
              sessionQuestion.metadata.subject,
            ],
            wasInterrupted: false,
          });

          if (currentQuestionIdRef.current !== sessionQuestion.sequence_id) return;

          if (turn.glossary && Object.keys(turn.glossary).length > 0) {
            await updateQuestionInteractionEnrichment(
              sessionQuestion.sequence_id,
              interaction.id,
              { glossary: turn.glossary }
            );
          }

          setInteractions(
            thread.interactions
              .filter((it) => it.id !== draftIdToRemove)
              .map((it) =>
                it.id === interaction.id && turn.glossary
                  ? { ...it, glossary: { ...(it.glossary || {}), ...turn.glossary } }
                  : it
              )
          );

          const stepTextForEnrichment =
            (turn.whiteboardMarkdown || '').trim() || turn.spokenResponse;
          const questionIdForEnrichment = sessionQuestion.sequence_id;
          void runSilentOttoStepEnrichment({
            question: sessionQuestion,
            stepText: stepTextForEnrichment,
          }).then(async (enrichment) => {
            if (currentQuestionIdRef.current !== questionIdForEnrichment) return;
            const mergedGlossary = {
              ...(turn.glossary || {}),
              ...(enrichment.glossary || {}),
            };
            const hasGlossary = Object.keys(mergedGlossary).length > 0;
            const hasDoubts =
              Array.isArray(enrichment.hiddenDoubts) && enrichment.hiddenDoubts.length > 0;
            if (!hasGlossary && !hasDoubts) return;

            setInteractions((prev) =>
              prev.map((item) =>
                item.id === interaction.id
                  ? {
                      ...item,
                      glossary: hasGlossary ? mergedGlossary : item.glossary,
                      hiddenDoubts: hasDoubts ? enrichment.hiddenDoubts : item.hiddenDoubts,
                    }
                  : item
              )
            );
            await updateQuestionInteractionEnrichment(questionIdForEnrichment, interaction.id, {
              glossary: hasGlossary ? mergedGlossary : undefined,
              hiddenDoubts: hasDoubts ? enrichment.hiddenDoubts : undefined,
            });
          });
        },
        onError: () => {
          setIsLoadingAI(false);
          const pending = pendingLiveFallbackRef.current;
          if (pending && pending.questionId === currentQuestionIdRef.current) {
            pendingLiveFallbackRef.current = null;
            if (liveSessionRef.current === session) {
              try {
                session.close();
              } catch {
                // Ignore
              }
              liveSessionRef.current = null;
            }
            void executeHttpOttoFallbackRef.current?.(pending.studentText, {
              isProactiveResume: pending.isProactiveResume,
              whiteboardSnapshotPngBase64: pending.whiteboardSnapshotPngBase64,
              restoreDraftOnFail: pending.restoreDraftOnFail,
            });
          }
        },
        onClose: () => {
          isRecordingRef.current = false;
          setIsRecording(false);
          setIsSpeaking(false);
          setIsLoadingAI(false);
          setInterimTranscript('');
          setLiveStatus('idle');
          if (liveSessionRef.current === session) {
            liveSessionRef.current = null;
          }
          const pending = pendingLiveFallbackRef.current;
          if (pending && pending.questionId === currentQuestionIdRef.current) {
            pendingLiveFallbackRef.current = null;
            void executeHttpOttoFallbackRef.current?.(pending.studentText, {
              isProactiveResume: pending.isProactiveResume,
              whiteboardSnapshotPngBase64: pending.whiteboardSnapshotPngBase64,
              restoreDraftOnFail: pending.restoreDraftOnFail,
            });
          }
        },
      },
    });

    liveSessionRef.current = session;
    const targetQuestionId = sessionQuestion.sequence_id;
    const profileId = LocalStorageManager.getUserAccount()?.id || 'user_main';
    void runOttoBackgroundThinking({
      profileId,
      question: sessionQuestion,
    }).then((entry) => {
      if (
        !entry ||
        currentQuestionIdRef.current !== targetQuestionId ||
        liveSessionRef.current !== session
      ) {
        return;
      }
      const summary = formatThinkingEntryForLiveContext(entry);
      if (summary) {
        session.injectBackgroundContext(summary);
      }
    });

    const opId = `otto_live_q${sessionQuestion.sequence_id}`;
    beginDebugOperation(opId, `OttoLiveSession: conectar Q#${sessionQuestion.sequence_id}`);
    try {
      await session.connect();
      return session;
    } finally {
      endDebugOperation(opId);
    }
  }, [
    question,
    selectedLetter,
    eliminatedOptions,
    onStrikeOption,
    interimTranscript,
    draftTranscript,
  ]);

  // Start continuous microphone session directly via gemini-3.8-live (no gemini-3.5-transcribe-live)
  const startMicrophoneSession = useCallback(async () => {
    setErrorBanner(null);
    setIsHistoryExpanded(true);
    setIsMuted(false);

    void trackTelemetryEvent('quat_used', `Questão #${question.sequence_id}`);

    try {
      const session = await getOrConnectLiveSession();
      session.setMuted(false);
      await session.startMicrophone();
      isRecordingRef.current = true;
      setIsRecording(true);
    } catch (err: any) {
      isRecordingRef.current = false;
      setIsRecording(false);
      setInterimTranscript('');
      if (liveSessionRef.current) {
        try {
          liveSessionRef.current.close();
        } catch {
          // Ignore
        }
        liveSessionRef.current = null;
      }
      const rawErr = String(err?.name || err?.message || '').toLowerCase();
      if (
        rawErr.includes('notallowed') ||
        rawErr.includes('permission') ||
        rawErr.includes('denied')
      ) {
        setErrorBanner('Microfone bloqueado no navegador.');
      } else if (draftTranscript.trim()) {
        const textToSubmit = draftTranscript.trim();
        setDraftTranscript('');
        confirmedTextRef.current = '';
        void executeHttpOttoFallbackRef.current?.(textToSubmit, {
          restoreDraftOnFail: true,
        });
      } else {
        setErrorBanner('Voz ao vivo indisponível agora. Use o campo de texto.');
        setTimeout(() => textareaRef.current?.focus(), 60);
      }
    }
  }, [getOrConnectLiveSession, question.sequence_id, draftTranscript]);

  // Handle Microphone button click (including Barge-in interruption or stopping active mic capture)
  const handleMicButtonClick = async () => {
    // 1. Check BYOK keys first
    if (!hasAnyAIKey()) {
      onRequireAPIKey();
      return;
    }

    // 2. BARGE-IN: If Otto is speaking, interrupt playback immediately and ensure microphone is listening
    if (isSpeaking) {
      const interruptedInteractionId = activeInteractionIdRef.current;
      const partialSpoken = computePartialSpokenText();

      stopSpeechCleanup();

      if (interruptedInteractionId && partialSpoken) {
        setInteractions((prev) =>
          prev.map((item) =>
            item.id === interruptedInteractionId
              ? {
                  ...item,
                  aiSpokenResponse: partialSpoken,
                  wasInterrupted: true,
                  updatedAt: Date.now(),
                }
              : item
          )
        );

        await truncateInteractionSpokenResponse(
          currentQuestionIdRef.current,
          interruptedInteractionId,
          partialSpoken
        );
      }

      confirmedTextRef.current = '';
      setDraftTranscript('');
      setInterimTranscript('');
      if (!isRecording) {
        void startMicrophoneSession();
      }
      return;
    }

    // 3. If currently recording ("Ouvindo..."), stop microphone capture while keeping WebSocket session ready
    if (isRecording) {
      stopRecordingInternal();
      return;
    }

    // 4. Check first-time Voice Onboarding
    if (!isVoiceOnboardingDone()) {
      setIsOnboardingOpen(true);
      return;
    }

    // 5. Start continuous live microphone session
    confirmedTextRef.current = draftTranscript.trim();
    void startMicrophoneSession();
  };

  // Pause / Resume Assistant Neural Audio (supports both live WebSocket playback and replay audio element)
  const handleTogglePauseSpeech = (e: React.MouseEvent) => {
    e.stopPropagation();
    const audio = activeAudioElementRef.current;
    if (audio) {
      if (isSpeechPaused) {
        audio
          .play()
          .then(() => {
            setIsSpeechPaused(false);
          })
          .catch(() => {
            stopSpeechCleanup();
          });
      } else {
        audio.pause();
        setIsSpeechPaused(true);
      }
      return;
    }

    if (liveSessionRef.current) {
      if (isSpeechPaused) {
        void liveSessionRef.current.resumePlayback().then(() => {
          setIsSpeechPaused(false);
        });
      } else {
        void liveSessionRef.current.pausePlayback().then(() => {
          setIsSpeechPaused(true);
        });
      }
    }
  };

  // Stop Assistant Speech (also truncating to what was spoken up to the stop click)
  const handleStopSpeech = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const interruptedInteractionId = activeInteractionIdRef.current;
    const partialSpoken = computePartialSpokenText();
    stopSpeechCleanup();

    if (interruptedInteractionId && partialSpoken) {
      setInteractions((prev) =>
        prev.map((item) =>
          item.id === interruptedInteractionId
            ? {
                ...item,
                aiSpokenResponse: partialSpoken,
                wasInterrupted: true,
                updatedAt: Date.now(),
              }
            : item
        )
      );
      await truncateInteractionSpokenResponse(
        currentQuestionIdRef.current,
        interruptedInteractionId,
        partialSpoken
      );
    }
  };

  // Resilient HTTP fallback (text + whiteboard) whenever Gemini Live is unavailable or drops
  const executeHttpOttoFallback = useCallback(
    async (
      fullStudentText: string,
      opts?: {
        isProactiveResume?: boolean;
        whiteboardSnapshotPngBase64?: string;
        restoreDraftOnFail?: boolean;
      }
    ) => {
      const targetQuestion = question;
      const targetQuestionId = targetQuestion.sequence_id;
      stopRecordingInternal();
      setErrorBanner(null);
      setPendingStudentText(fullStudentText);
      setIsLoadingAI(true);

      try {
        const result = await runSocraticQuestionAnalysis({
          question: targetQuestion,
          studentTranscript: fullStudentText,
          previousInteractions: interactions.map((i) => ({
            studentTranscript: i.studentTranscript,
            aiSpokenResponse: i.aiSpokenResponse,
          })),
          currentSelectedOption: selectedLetter,
          currentEliminatedOptions: eliminatedOptions,
          isProactiveResume: opts?.isProactiveResume,
          whiteboardSnapshotPngBase64: opts?.whiteboardSnapshotPngBase64 || undefined,
        });

        if (currentQuestionIdRef.current !== targetQuestionId) return;

        if (Array.isArray(result.strike_options) && result.strike_options.length > 0) {
          result.strike_options.forEach((letter) => {
            onStrikeOption?.(letter);
          });
        }
        if (result.highlight_option) {
          setOttoHighlightedLetter(result.highlight_option);
        }

        const stemSummary =
          targetQuestion.stem.full_text.length > 260
            ? `${targetQuestion.stem.full_text.slice(0, 260)}...`
            : targetQuestion.stem.full_text;
        const questionStemAndAnswer = `Enunciado (#${targetQuestion.sequence_id}): ${stemSummary} | Gabarito Oficial: Alternativa ${targetQuestion.resolution.deduced_answer}`;
        const questionTags = Array.from(
          new Set([targetQuestion.metadata.subject, ...(targetQuestion.metadata.topics || [])])
        );

        const { thread, interaction } = await saveQuestionInteraction({
          questionId: targetQuestion.sequence_id,
          subject: targetQuestion.metadata.subject,
          questionTags,
          questionStemAndAnswer,
          studentTranscript: fullStudentText,
          aiInternalReasoning: result.internal_reasoning,
          aiSpokenResponse: result.spoken_response,
          whiteboardMarkdown: result.whiteboard_markdown,
          strikeOptions: result.strike_options,
          highlightOption: result.highlight_option,
          responseType: result.response_type,
          blockingTags: result.blocking_tags,
          wasInterrupted: false,
        });

        if (currentQuestionIdRef.current !== targetQuestionId) return;

        setPendingStudentText(null);
        setInteractions(thread.interactions);
        setIsHistoryExpanded(true);

        const stepTextForEnrichment =
          (result.whiteboard_markdown || '').trim() || result.spoken_response;
        void runSilentOttoStepEnrichment({
          question: targetQuestion,
          stepText: stepTextForEnrichment,
        }).then(async (enrichment) => {
          if (currentQuestionIdRef.current !== targetQuestionId) return;
          const hasGlossary = Object.keys(enrichment.glossary || {}).length > 0;
          const hasDoubts =
            Array.isArray(enrichment.hiddenDoubts) && enrichment.hiddenDoubts.length > 0;
          if (!hasGlossary && !hasDoubts) return;

          setInteractions((prev) =>
            prev.map((item) =>
              item.id === interaction.id
                ? {
                    ...item,
                    glossary: hasGlossary ? enrichment.glossary : item.glossary,
                    hiddenDoubts: hasDoubts ? enrichment.hiddenDoubts : item.hiddenDoubts,
                  }
                : item
            )
          );
          await updateQuestionInteractionEnrichment(targetQuestionId, interaction.id, {
            glossary: hasGlossary ? enrichment.glossary : undefined,
            hiddenDoubts: hasDoubts ? enrichment.hiddenDoubts : undefined,
          });
        });

        if (!isMuted && result.audioBase64 && !result.audioError) {
          speakResponseAloud(result.spoken_response, interaction.id, {
            preloadedAudio: {
              audioBase64: result.audioBase64,
              mimeType: result.mimeType || 'audio/wav',
            },
          });
        } else if (!result.audioBase64 || result.audioError) {
          setUnavailableAudioIds((prev) => ({ ...prev, [interaction.id]: true }));
        }
      } catch (err: any) {
        console.error('[QuestionVoiceBar] HTTP fallback failed:', err);
        setPendingStudentText(null);
        if (opts?.restoreDraftOnFail) {
          setDraftTranscript((prev) => {
            if (prev.trim()) return prev;
            confirmedTextRef.current = fullStudentText;
            return fullStudentText;
          });
        }
        const friendly = mapToStudentFriendlyError(err);
        setErrorBanner(friendly.displayText);
      } finally {
        setIsLoadingAI(false);
      }
    },
    [
      question,
      interactions,
      selectedLetter,
      eliminatedOptions,
      isMuted,
      onStrikeOption,
      speakResponseAloud,
      stopRecordingInternal,
    ]
  );

  executeHttpOttoFallbackRef.current = executeHttpOttoFallback;

  // Submit student's reasoning to Otto (uses unified continuous gemini-3.8-live session when Gemini is available, with automatic silent HTTP fallback on any Live failure)
  const handleSubmitReasoning = async (
    customText?: string,
    resumeOpts?: {
      isProactiveResume?: boolean;
      whiteboardSnapshotPngBase64?: string;
    }
  ) => {
    if (isLoadingAI) return;
    const fullStudentText = (
      typeof customText === 'string'
        ? customText
        : interimTranscript
        ? joinCleanSpeech(draftTranscript, interimTranscript)
        : draftTranscript
    ).trim();

    if (!fullStudentText) {
      setErrorBanner('Fale ou digite seu raciocínio antes de enviar para o Otto.');
      return;
    }

    if (!hasAnyAIKey()) {
      onRequireAPIKey();
      return;
    }

    if (typeof customText !== 'string') {
      setDraftTranscript('');
      setInterimTranscript('');
      confirmedTextRef.current = '';
    }
    setErrorBanner(null);
    setIsHistoryExpanded(true);

    void trackTelemetryEvent('quat_used', `Questão #${question.sequence_id}`);

    const snapshotPng =
      resumeOpts?.whiteboardSnapshotPngBase64 ||
      (whiteboardRef.current?.hasUserStrokes()
        ? whiteboardRef.current?.captureSnapshotPngBase64()
        : '');

    const hasGeminiKey = Boolean((getAIKeys().geminiApiKey || '').trim());
    const canUseUnifiedLiveSession =
      hasGeminiKey || Boolean(liveSessionRef.current && liveSessionRef.current.isConnected());

    if (canUseUnifiedLiveSession) {
      try {
        setPendingStudentText(fullStudentText);
        pendingLiveFallbackRef.current = {
          studentText: fullStudentText,
          isProactiveResume: resumeOpts?.isProactiveResume,
          whiteboardSnapshotPngBase64: snapshotPng || undefined,
          restoreDraftOnFail: typeof customText !== 'string',
          questionId: question.sequence_id,
        };
        const session = await getOrConnectLiveSession();
        if (resumeOpts?.isProactiveResume && snapshotPng) {
          await session.sendWhiteboardSnapshot(snapshotPng, fullStudentText);
        } else {
          await session.sendTextMessage(fullStudentText, snapshotPng || undefined);
        }
        return;
      } catch (liveErr) {
        pendingLiveFallbackRef.current = null;
        if (liveSessionRef.current) {
          try {
            liveSessionRef.current.close();
          } catch {
            // Ignore
          }
          liveSessionRef.current = null;
        }
        console.warn(
          '[QuestionVoiceBar] Live session failed, switching silently to HTTP fallback:',
          liveErr
        );
      }
    }

    await executeHttpOttoFallback(fullStudentText, {
      isProactiveResume: resumeOpts?.isProactiveResume,
      whiteboardSnapshotPngBase64: snapshotPng || undefined,
      restoreDraftOnFail: typeof customText !== 'string',
    });
  };

  // Toggle Otto Mute/Unmute on Avatar Tap
  const handleToggleMute = async () => {
    if (!isMuted) {
      // Muting: pause/interrupt speech immediately on the live session and record current state snapshot
      const interruptedInteractionId = activeInteractionIdRef.current;
      const partialSpoken = isSpeaking ? computePartialSpokenText() : '';
      liveSessionRef.current?.setMuted(true);
      stopSpeechCleanup();
      stopRecordingInternal();

      if (interruptedInteractionId && partialSpoken) {
        setInteractions((prev) =>
          prev.map((item) =>
            item.id === interruptedInteractionId
              ? {
                  ...item,
                  aiSpokenResponse: partialSpoken,
                  wasInterrupted: true,
                  updatedAt: Date.now(),
                }
              : item
          )
        );
        await truncateInteractionSpokenResponse(
          currentQuestionIdRef.current,
          interruptedInteractionId,
          partialSpoken
        );
      }

      prevMarksWhileMutedRef.current = {
        selected: selectedLetter || '',
        strikes: [...eliminatedOptions].sort().join(','),
      };
      setHasDrawnWhileMuted(false);
      setIsMuted(true);
      return;
    }

    // Unmuting (Reactivating Otto): return to normal color and send snapshot on the same WebSocket connection
    setIsMuted(false);
    liveSessionRef.current?.setMuted(false);
    if (isLoadingAI || !hasAnyAIKey()) return;

    const currentSelected = selectedLetter || '';
    const currentStrikes = [...eliminatedOptions].sort().join(',');
    const marksChanged =
      prevMarksWhileMutedRef.current.selected !== currentSelected ||
      prevMarksWhileMutedRef.current.strikes !== currentStrikes;
    const drewOnBoard = hasDrawnWhileMuted || Boolean(whiteboardRef.current?.hasUserStrokes());

    if (drewOnBoard || marksChanged) {
      const snapshotPng = whiteboardRef.current?.captureSnapshotPngBase64() || '';
      const changeSummaryParts: string[] = [];
      if (drewOnBoard) {
        changeSummaryParts.push('rabiscou/anotou na lousa');
      }
      if (marksChanged) {
        changeSummaryParts.push(
          `atualizou marcações (marcada: ${currentSelected || 'nenhuma'}; riscadas: ${
            eliminatedOptions.length > 0 ? eliminatedOptions.join(', ') : 'nenhuma'
          })`
        );
      }
      const resumeNote = `[Retomada após pausa: o aluno ${changeSummaryParts.join(' e ')}. Continue direto do ponto atual comentando o que mudou.]`;
      setHasDrawnWhileMuted(false);

      await handleSubmitReasoning(resumeNote, {
        isProactiveResume: true,
        whiteboardSnapshotPngBase64: snapshotPng || undefined,
      });
    }
  };

  const handleClearWhiteboardNotes = async () => {
    stopSpeechCleanup();
    await clearQuestionThread(question.sequence_id);
    setInteractions([]);
    setOttoHighlightedLetter(undefined);
  };

  const speakInteractionAudio = useCallback(
    (text: string, interactionId: string, forceRefresh?: boolean) => {
      void speakResponseAloud(text, interactionId, { forceRefresh });
    },
    [speakResponseAloud]
  );

  const combinedLiveTranscript =
    isRecording && interimTranscript
      ? `${draftTranscript}${draftTranscript && !/\s$/.test(draftTranscript) ? ' ' : ''}${interimTranscript}`
      : draftTranscript;
  const liveSpokenSnippet = isSpeaking
    ? interactions.find((item) => item.id === activeSpeakingInteractionId)?.aiSpokenResponse ||
      fullSpokenTextRef.current ||
      ''
    : '';

  // Smooth auto-scroll inside 2-line textarea whenever dictation updates
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    if (typeof el.scrollTo === 'function') {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    } else {
      el.scrollTop = el.scrollHeight;
    }
  }, [combinedLiveTranscript]);

  const isFloatingPopupOpen = isHistoryExpanded || isRecording || isLoadingAI;

  // Keep conversation scrolled to newest exchange when popup is open
  useEffect(() => {
    if (!isFloatingPopupOpen || shouldShowWhiteboard) return;
    historyEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [isFloatingPopupOpen, shouldShowWhiteboard, interactions.length, pendingStudentText, isLoadingAI]);

  const handleCloseFloatingPopup = () => {
    if (isRecording && !combinedLiveTranscript.trim()) {
      handleCancelRecording();
    } else if (isRecording) {
      stopRecordingInternal();
    }
    setErrorBanner(null);
    setIsManualWhiteboardOpen(false);
    setIsHistoryExpanded(false);
  };

  const handleCloseWhiteboard = () => {
    if (isManualWhiteboardOpen && !isLandscapeMode) {
      setIsManualWhiteboardOpen(false);
    } else {
      handleCloseFloatingPopup();
    }
  };

  const renderMicControls = (compact: boolean = false) => (
    <motion.div
      layout
      transition={{ type: 'spring', stiffness: 360, damping: 28 }}
      className={`inline-flex items-center gap-1.5 p-1 rounded-xl border transition-all duration-300 ${
        isSpeaking
          ? 'bg-accent-subtle border-accent-subtle-border shadow-xs'
          : isRecording
          ? 'bg-danger-bg border-danger-border shadow-xs'
          : 'bg-surface border-border hover:border-border-hover'
      }`}
    >
      <button
        type="button"
        onClick={handleMicButtonClick}
        disabled={isLoadingAI}
        className={`inline-flex items-center gap-1.5 whitespace-nowrap ${
          compact ? 'px-2.5 py-1.5' : 'px-3 py-1.5'
        } rounded-lg text-xs font-semibold transition-all cursor-pointer ${
          isRecording
            ? 'bg-danger text-danger-contrast'
            : isSpeaking
            ? 'bg-accent text-accent-contrast'
            : 'theme-btn-accent'
        } disabled:opacity-50`}
        title={
          isSpeaking
            ? 'Interromper a fala do Otto no ponto atual e iniciar gravação'
            : isRecording
            ? 'Clique para cancelar a gravação'
            : 'Falar raciocínio com o Otto'
        }
      >
        {isLoadingAI ? (
          <>
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>{liveStatus === 'conectando' ? 'Conectando...' : 'Analisando...'}</span>
          </>
        ) : (
          <>
            <Mic className={`w-3.5 h-3.5 ${isRecording ? 'animate-pulse' : ''}`} />
            <span>
              {isSpeaking
                ? 'Interromper e Falar'
                : isRecording
                ? 'Ouvindo...'
                : 'Falar Raciocínio'}
            </span>
          </>
        )}
      </button>

      <AnimatePresence>
        {isSpeaking && (
          <>
            <motion.button
              key="voice-pause-resume-btn"
              type="button"
              initial={{ width: 1, height: 1, scale: 0.05, opacity: 0 }}
              animate={{ width: 30, height: 30, scale: 1, opacity: 1 }}
              exit={{ width: 1, height: 1, scale: 0.05, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 420, damping: 24 }}
              onClick={handleTogglePauseSpeech}
              className="flex items-center justify-center rounded-lg bg-surface hover:bg-surface-hover text-primary border border-border cursor-pointer overflow-hidden shrink-0"
              title={isSpeechPaused ? 'Retomar fala do Otto' : 'Pausar fala do Otto'}
              aria-label={isSpeechPaused ? 'Retomar fala' : 'Pausar fala'}
            >
              {isSpeechPaused ? (
                <Play className="w-3.5 h-3.5 fill-current text-accent" />
              ) : (
                <Pause className="w-3.5 h-3.5 text-primary" />
              )}
            </motion.button>

            <motion.button
              key="voice-stop-btn"
              type="button"
              initial={{ width: 1, height: 1, scale: 0.05, opacity: 0 }}
              animate={{ width: 30, height: 30, scale: 1, opacity: 1 }}
              exit={{ width: 1, height: 1, scale: 0.05, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 420, damping: 24, delay: 0.03 }}
              onClick={handleStopSpeech}
              className="flex items-center justify-center rounded-lg bg-danger-bg hover:opacity-90 text-danger border border-danger-border cursor-pointer overflow-hidden shrink-0"
              title="Parar fala do Otto (salva apenas até o trecho falado)"
              aria-label="Parar fala"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
            </motion.button>
          </>
        )}
      </AnimatePresence>
    </motion.div>
  );

  return (
    <div className="pt-3 border-t border-border select-none">
      {/* Compact Footer Bar inside QuestionCard */}
      <div
        className={`rounded-xl border border-border bg-surface-subtle transition-all ${
          isCompactLandscape ? 'px-3 py-2' : 'px-3.5 py-2.5'
        }`}
      >
        <div
          className={`flex ${
            isCompactLandscape
              ? 'flex-row items-center justify-between gap-2'
              : 'flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3'
          }`}
        >
          {/* Left: Clean Otto Identity, Interactive Minimalist Avatar & Status */}
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <OttoAvatar
              size={30}
              isSpeaking={(isSpeaking && !isSpeechPaused) || liveStatus === 'falando'}
              isListening={isRecording || liveStatus === 'ouvindo'}
              isLoading={isLoadingAI || liveStatus === 'conectando'}
              isMuted={isMuted || liveStatus === 'silenciado'}
              onClick={handleToggleMute}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-bold text-primary theme-text-primary leading-none">
                  Otto
                </span>
                {(isMuted || liveStatus === 'silenciado') && (
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-surface border border-border text-muted font-semibold">
                    Silenciado
                  </span>
                )}
                {interactions.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setIsHistoryExpanded((prev) => !prev)}
                    className="text-[10px] font-mono px-1.5 py-0.5 rounded-lg bg-surface hover:bg-surface-hover border border-border text-secondary font-semibold transition-colors cursor-pointer"
                  >
                    {interactions.length} {interactions.length === 1 ? 'passo' : 'passos'}
                  </button>
                )}
              </div>
              <p className="text-[11px] text-muted leading-snug mt-0.5 truncate">
                {isMuted || liveStatus === 'silenciado'
                  ? 'Otto silenciado — toque no rosto para retomar'
                  : liveStatus === 'conectando'
                  ? 'Conectando sessão ao vivo do Otto...'
                  : isSpeaking || liveStatus === 'falando'
                  ? isSpeechPaused
                    ? 'Fala pausada — toque no microfone para falar'
                    : isLandscapeMode
                    ? 'Otto explicando na Lousa ao Vivo'
                    : 'Otto falando na janela flutuante'
                  : isRecording || liveStatus === 'ouvindo'
                  ? 'Microfone aberto — explique seu raciocínio'
                  : isLandscapeMode
                  ? 'Lousa ao Vivo pronta em modo paisagem'
                  : 'Explique seu raciocínio em voz alta'}
              </p>
            </div>
          </div>

          {/* Right: Microphone Controls + Toggle Floating Window / Live Whiteboard Button */}
          <div className="flex items-center justify-end gap-2 shrink-0">
            {renderMicControls(isCompactLandscape)}

            <button
              type="button"
              onClick={() => setIsHistoryExpanded((prev) => !prev)}
              className={`inline-flex items-center gap-1 rounded-xl bg-surface hover:bg-surface-hover text-secondary hover:text-primary border border-border text-xs font-medium transition-colors cursor-pointer shrink-0 ${
                isCompactLandscape ? 'px-2 py-1.5' : 'px-2.5 py-2'
              }`}
              title={
                isFloatingPopupOpen
                  ? 'Minimizar Otto'
                  : isLandscapeMode
                  ? 'Abrir Lousa ao Vivo do Otto'
                  : 'Abrir painel do Otto'
              }
              aria-label={isFloatingPopupOpen ? 'Minimizar Otto' : 'Abrir Otto'}
            >
              <MessageSquare className="w-3.5 h-3.5 text-accent" />
              {isFloatingPopupOpen ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronUp className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Landscape Mode or Manual Open: Fullscreen Infinite Live Whiteboard with Otto */}
      {isFloatingPopupOpen && shouldShowWhiteboard && (() => {
        const whiteboardProps: OttoWhiteboardProps = {
          question,
          interactions,
          pendingStudentText,
          isLoadingAI: isLoadingAI || liveStatus === 'conectando',
          isRecording: isRecording || liveStatus === 'ouvindo',
          isSpeaking: (isSpeaking && !isSpeechPaused) || liveStatus === 'falando',
          isSpeechPaused,
          isMuted: isMuted || liveStatus === 'silenciado',
          activeSpeakingInteractionId,
          synthesizingInteractionId,
          unavailableAudioIds,
          liveSpokenSnippet: liveSpokenSnippet || '',
          draftTranscript: combinedLiveTranscript,
          errorBanner,
          selectedLetter,
          eliminatedOptions,
          ottoHighlightedLetter,
          onSelectOption,
          onToggleStrikeOption,
          onToggleMute: handleToggleMute,
          onMicButtonClick: handleMicButtonClick,
          onDraftChange: (val) => {
            confirmedTextRef.current = val;
            setDraftTranscript(val);
            setInterimTranscript('');
          },
          onSubmitReasoning: (customText) => {
            void handleSubmitReasoning(customText);
          },
          onSpeakInteraction: speakInteractionAudio,
          onClearBoardNotes: () => void handleClearWhiteboardNotes(),
          onUserDrawWhileMuted: () => {
            if (isMuted) {
              setHasDrawnWhileMuted(true);
            }
          },
          onAutoReadWhiteboard: (snapshotPng) => {
            if (!isMuted && !isLoadingAI && hasAnyAIKey()) {
              void handleSubmitReasoning('[Leitura da lousa]', {
                isProactiveResume: true,
                whiteboardSnapshotPngBase64: snapshotPng,
              });
            }
          },
          onClose: handleCloseWhiteboard,
        };
        return (
          <OttoWhiteboardErrorBoundary onClose={handleCloseWhiteboard}>
            <OttoWhiteboard ref={whiteboardRef} {...whiteboardProps} />
          </OttoWhiteboardErrorBoundary>
        );
      })()}

      {/* Portrait Mode: Draggable Compact Floating Panel via Portal (One-handed friendly) */}
      {isFloatingPopupOpen &&
        !shouldShowWhiteboard &&
        typeof document !== 'undefined' &&
        createPortal(
          <motion.div
            key={popupOrientationKey}
            drag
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
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ type: 'spring', stiffness: 360, damping: 28 }}
            style={{
              height: `${popupHeightPx}px`,
            }}
            className="fixed z-40 flex flex-col rounded-2xl border border-border bg-surface shadow-2xl overflow-hidden select-none bottom-20 lg:bottom-5 right-3 sm:right-5 w-[340px] sm:w-[380px] max-w-[calc(100vw-24px)] max-h-[calc(100dvh-32px)]"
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
                <OttoAvatar
                  size={26}
                  isSpeaking={isSpeaking && !isSpeechPaused}
                  isListening={isRecording}
                  isLoading={isLoadingAI}
                  isMuted={isMuted}
                  onClick={handleToggleMute}
                />
                <span className="text-xs font-bold text-primary theme-text-primary truncate">
                  Otto
                </span>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-lg bg-surface border border-border text-secondary font-semibold shrink-0">
                  #{question.sequence_id}
                </span>
                {isMuted && (
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-surface border border-border text-muted">
                    Mudo
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setIsHistoryExpanded(true);
                    setIsManualWhiteboardOpen(true);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-surface hover:bg-surface-hover text-secondary hover:text-primary border border-border text-[11px] font-medium transition-colors cursor-pointer"
                  title="Abrir Lousa ao Vivo"
                  aria-label="Abrir Lousa ao Vivo"
                >
                  <PenTool className="w-3 h-3 text-accent" />
                  <span>Lousa</span>
                </button>

                {isSpeaking && (
                  <>
                    <button
                      type="button"
                      onClick={handleTogglePauseSpeech}
                      className="p-1.5 rounded-lg bg-surface hover:bg-surface-hover text-primary border border-border transition-colors cursor-pointer"
                      title={isSpeechPaused ? 'Retomar fala do Otto' : 'Pausar fala do Otto'}
                      aria-label={isSpeechPaused ? 'Retomar fala' : 'Pausar fala'}
                    >
                      {isSpeechPaused ? (
                        <Play className="w-3 h-3 fill-current text-accent" />
                      ) : (
                        <Pause className="w-3 h-3" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={handleStopSpeech}
                      className="p-1.5 rounded-lg bg-danger-bg hover:opacity-90 text-danger border border-danger-border transition-colors cursor-pointer"
                      title="Parar fala do Otto"
                      aria-label="Parar fala"
                    >
                      <Square className="w-3 h-3 fill-current" />
                    </button>
                  </>
                )}

                <GripHorizontal className="w-3.5 h-3.5 text-muted pointer-events-none mx-0.5" />
                <button
                  type="button"
                  onClick={handleCloseFloatingPopup}
                  className="p-1 rounded-lg text-muted hover:text-primary hover:bg-surface-hover transition-colors cursor-pointer"
                  title="Minimizar janela do Otto"
                  aria-label="Fechar janela do Otto"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Single Scrollable Conversation History Area */}
            <div className="flex-1 min-h-0 overflow-y-auto px-3.5 py-3 space-y-4">
              {errorBanner && (
                <div className="px-2.5 py-1.5 rounded-xl bg-danger-bg border border-danger-border text-danger text-xs flex items-center gap-2">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{errorBanner}</span>
                </div>
              )}

              {interactions.length === 0 && !pendingStudentText && !isLoadingAI && (
                <p className="text-xs text-muted text-center py-6 px-2 leading-relaxed">
                  Explique como você pensou nesta questão falando no microfone ou digitando abaixo. Gire o aparelho na horizontal para abrir a Lousa ao Vivo.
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
                      <div className="max-w-[85%] rounded-2xl bg-surface-subtle px-3 py-2 text-primary theme-text-primary leading-relaxed select-text">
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
                                setActivePortraitGlossary(prev =>
                                  prev?.term === term ? null : { term, definition }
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
                              onClick={() => {
                                void handleSubmitReasoning(doubt);
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-surface-subtle hover:bg-surface-hover border border-border text-[11px] text-secondary hover:text-primary transition-colors cursor-pointer disabled:opacity-50"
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
                            speakResponseAloud(item.aiSpokenResponse, item.id, {
                              forceRefresh: isAudioUnavailable,
                            })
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
                          onClick={() =>
                            setExpandedReasoningIds(prev => ({
                              ...prev,
                              [item.id]: !prev[item.id],
                            }))
                          }
                          className="inline-flex items-center gap-1 font-medium text-accent hover:underline cursor-pointer"
                        >
                          <Brain className="w-3 h-3" />
                          <span>{isReasoningOpen ? 'Ocultar Análise' : 'Ver Análise'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            setExpandedContextIds(prev => ({
                              ...prev,
                              [item.id]: !prev[item.id],
                            }))
                          }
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
                <div className="p-2.5 rounded-xl bg-surface-subtle border border-accent-subtle-border text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-accent">{activePortraitGlossary.term}</span>
                    <button
                      type="button"
                      onClick={() => setActivePortraitGlossary(null)}
                      className="text-muted hover:text-primary cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <p className="text-secondary leading-relaxed">
                    {activePortraitGlossary.definition}
                  </p>
                </div>
              )}

              {pendingStudentText && (
                <div className="space-y-2 text-xs">
                  <div className="flex justify-end">
                    <div className="max-w-[85%] rounded-2xl bg-surface-subtle px-3 py-2 text-primary theme-text-primary leading-relaxed select-text">
                      {pendingStudentText}
                    </div>
                  </div>
                  {isLoadingAI && (
                    <div className="flex items-center gap-2 text-xs text-muted">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-accent" />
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
                    <span className="relative flex h-2 w-2 items-center justify-center shrink-0">
                      <span className="absolute inline-flex h-full w-full rounded-full bg-danger opacity-75 animate-ping" />
                      <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-danger" />
                    </span>
                    <span>Ouvindo...</span>
                  </span>
                  <button
                    type="button"
                    onClick={handleCancelRecording}
                    className="inline-flex items-center gap-1 text-muted hover:text-danger transition-colors cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                    <span>Cancelar</span>
                  </button>
                </div>
              )}

              <div className="flex items-stretch gap-1.5">
                <textarea
                  ref={textareaRef}
                  rows={2}
                  value={combinedLiveTranscript}
                  onChange={(e) => {
                    const val = e.target.value;
                    confirmedTextRef.current = val;
                    setDraftTranscript(val);
                    setInterimTranscript('');
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      if (!isLoadingAI && combinedLiveTranscript.trim()) {
                        void handleSubmitReasoning();
                      }
                    }
                  }}
                  placeholder="Digite ou fale seu raciocínio... (Enter para enviar)"
                  className="flex-1 min-w-0 rounded-xl px-2.5 text-xs bg-surface border border-border text-primary placeholder:text-muted focus:outline-none focus:border-accent resize-none leading-relaxed overflow-y-auto min-h-[52px] max-h-[52px] py-2"
                />

                <button
                  type="button"
                  onClick={handleMicButtonClick}
                  disabled={isLoadingAI}
                  className={`w-[52px] h-[52px] flex items-center justify-center rounded-xl border transition-colors cursor-pointer shrink-0 disabled:opacity-50 ${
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
                  <Mic className={`w-4 h-4 ${isRecording ? 'animate-pulse' : ''}`} />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    void handleSubmitReasoning();
                  }}
                  disabled={isLoadingAI || !combinedLiveTranscript.trim()}
                  className="w-[52px] h-[52px] flex items-center justify-center rounded-xl theme-btn-accent transition-all cursor-pointer shrink-0 shadow-xs disabled:opacity-40 disabled:cursor-not-allowed"
                  title="Enviar raciocínio (Enter)"
                  aria-label="Enviar mensagem para o Otto"
                >
                  {isLoadingAI ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Send className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>
          </motion.div>,
          document.body
        )}

      {/* First-Time Voice Onboarding Modal */}
      <VoiceOnboardingModal
        isOpen={isOnboardingOpen}
        onClose={() => setIsOnboardingOpen(false)}
        onAuthorized={() => {
          setIsOnboardingOpen(false);
          confirmedTextRef.current = draftTranscript.trim();
          void startMicrophoneSession();
        }}
      />
    </div>
  );
};
