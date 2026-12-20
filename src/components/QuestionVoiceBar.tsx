import React, { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence, useDragControls, useReducedMotion } from 'motion/react';
import {
  Mic,
  Pause,
  Play,
  Square,
  ChevronDown,
  ChevronUp,
  MessageSquare,
  Loader2,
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
  joinCleanSpeech,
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
import { ProtagonistAvatar } from './characters/ProtagonistAvatar';
import { OttoWhiteboard, OttoWhiteboardHandle, OttoWhiteboardProps } from './OttoWhiteboard';
import {
  base64AudioToBlobUrl,
  formatThinkingEntryForLiveContext,
} from './voice/voiceBarUtils';
import { OttoWhiteboardErrorBoundary } from './voice/OttoWhiteboardErrorBoundary';
import { OttoPortraitDialog } from './voice/OttoPortraitDialog';
import { DisableTipsModal, useTipsPreference } from './DisableTipsModal';

const MAX_SPOKEN_AUDIO_CACHE_ENTRIES = 6;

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

  // Onboarding & tips modal state
  const [isOnboardingOpen, setIsOnboardingOpen] = useState<boolean>(false);
  const [isDisableTipsModalOpen, setIsDisableTipsModalOpen] = useState<boolean>(false);
  const { showTips } = useTipsPreference();

  // Drag controls & viewport bounds for floating popup (responsive to resize, orientationchange & visualViewport)
  const dragControls = useDragControls();
  const prefersReducedMotion = Boolean(useReducedMotion());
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
  const bgThinkingAbortRef = useRef<AbortController | null>(null);
  const activeInteractionIdRef = useRef<string | null>(null);
  const currentQuestionIdRef = useRef<number>(question.sequence_id);
  const historyEndRef = useRef<HTMLDivElement | null>(null);
  const interimTranscriptRef = useRef<string>(interimTranscript);
  interimTranscriptRef.current = interimTranscript;
  const draftTranscriptRef = useRef<string>(draftTranscript);
  draftTranscriptRef.current = draftTranscript;
  const onStrikeOptionRef = useRef(onStrikeOption);
  onStrikeOptionRef.current = onStrikeOption;

  const setCachedSpokenAudio = useCallback(
    (interactionId: string, payload: { audioBase64: string; mimeType: string }) => {
      const cache = spokenAudioCacheRef.current;
      if (cache.has(interactionId)) {
        cache.delete(interactionId);
      }
      cache.set(interactionId, payload);
      while (cache.size > MAX_SPOKEN_AUDIO_CACHE_ENTRIES) {
        const oldestKey = cache.keys().next().value;
        if (oldestKey === undefined) break;
        cache.delete(oldestKey);
      }
    },
    []
  );

  useEffect(() => {
    liveSessionRef.current?.updateQuestionVisualState(selectedLetter, eliminatedOptions);
  }, [selectedLetter, eliminatedOptions]);

  // Warm background thinking cache when Otto panel is opened on the current question
  useEffect(() => {
    if (!isHistoryExpanded) return;
    const activeQuestion = question;
    const targetQuestionId = activeQuestion.sequence_id;
    const profileId = LocalStorageManager.getUserAccount()?.id || 'user_main';
    const controller = new AbortController();

    void runOttoBackgroundThinking({
      profileId,
      question: activeQuestion,
      signal: controller.signal,
    }).then((entry) => {
      if (controller.signal.aborted || !entry || currentQuestionIdRef.current !== targetQuestionId) {
        return;
      }
      const summary = formatThinkingEntryForLiveContext(entry);
      if (summary && liveSessionRef.current) {
        liveSessionRef.current.injectBackgroundContext(summary);
      }
    });

    return () => {
      controller.abort();
    };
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
    setLiveStatus((prev) => (prev === 'falando' ? 'idle' : prev));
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
    bgThinkingAbortRef.current?.abort();
    bgThinkingAbortRef.current = null;
    spokenAudioCacheRef.current.clear();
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
      bgThinkingAbortRef.current?.abort();
      bgThinkingAbortRef.current = null;
      spokenAudioCacheRef.current.clear();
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
        setCachedSpokenAudio(interactionId, audioPayload);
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
        setCachedSpokenAudio(interactionId, audioPayload);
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
    [stopSpeechCleanup, revokeActiveAudioUrl, setCachedSpokenAudio]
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
          onStrikeOptionRef.current?.(letter);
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
                interimTranscriptRef.current ||
                draftTranscriptRef.current ||
                '[Interação ao vivo com o Otto]',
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
    bgThinkingAbortRef.current?.abort();
    const liveBgController = new AbortController();
    bgThinkingAbortRef.current = liveBgController;
    void runOttoBackgroundThinking({
      profileId,
      question: sessionQuestion,
      signal: liveBgController.signal,
    }).then((entry) => {
      if (
        liveBgController.signal.aborted ||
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
  }, [question, selectedLetter, eliminatedOptions]);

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
  const handleTogglePauseSpeech = (e?: React.MouseEvent) => {
    e?.stopPropagation();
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
  const handleStopSpeech = async (e?: React.MouseEvent) => {
    e?.stopPropagation();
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

  const combinedLiveTranscript =
    isRecording && interimTranscript
      ? `${draftTranscript}${draftTranscript && !/\s$/.test(draftTranscript) ? ' ' : ''}${interimTranscript}`
      : draftTranscript;

  // Smooth auto-scroll inside 2-line textarea whenever dictation updates
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    if (typeof el.scrollTo === 'function') {
      el.scrollTo({ top: el.scrollHeight, behavior: prefersReducedMotion ? 'auto' : 'smooth' });
    } else {
      el.scrollTop = el.scrollHeight;
    }
  }, [combinedLiveTranscript, prefersReducedMotion]);

  const isFloatingPopupOpen = isHistoryExpanded || isRecording || isLoadingAI;

  // Keep conversation scrolled to newest exchange when popup is open
  useEffect(() => {
    if (!isFloatingPopupOpen || shouldShowWhiteboard) return;
    historyEndRef.current?.scrollIntoView({
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
      block: 'end',
    });
  }, [
    isFloatingPopupOpen,
    shouldShowWhiteboard,
    interactions.length,
    pendingStudentText,
    isLoadingAI,
    prefersReducedMotion,
  ]);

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
      layout={!prefersReducedMotion}
      transition={
        prefersReducedMotion
          ? { duration: 0 }
          : { type: 'spring', stiffness: 360, damping: 28 }
      }
      className={`inline-flex items-center gap-1.5 p-1 rounded-control border ${
        prefersReducedMotion ? '' : 'transition-colors duration-300'
      } ${
        isSpeaking
          ? 'bg-accent-subtle border-accent-subtle-border shadow-xs'
          : isRecording
          ? 'bg-danger-bg border-danger-border shadow-xs'
          : 'bg-surface border-transparent'
      }`}
    >
      <button
        type="button"
        onClick={handleMicButtonClick}
        disabled={isLoadingAI}
        className={`h-9 inline-flex items-center gap-1.5 whitespace-nowrap ${
          compact ? 'px-2.5' : 'px-3'
        } rounded-control text-xs font-semibold ${
          prefersReducedMotion ? '' : 'transition-colors'
        } cursor-pointer ${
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
            <Loader2
              className={`w-3.5 h-3.5 ${prefersReducedMotion ? '' : 'animate-spin'}`}
              aria-hidden="true"
            />
            <span>{liveStatus === 'conectando' ? 'Conectando...' : 'Analisando...'}</span>
          </>
        ) : (
          <>
            <Mic
              className={`w-3.5 h-3.5 ${
                isRecording && !prefersReducedMotion ? 'animate-pulse' : ''
              }`}
              aria-hidden="true"
            />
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
              initial={prefersReducedMotion ? false : { scale: 0.75, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { scale: 0.75, opacity: 0 }}
              transition={
                prefersReducedMotion
                  ? { duration: 0 }
                  : { type: 'spring', stiffness: 420, damping: 24 }
              }
              onClick={handleTogglePauseSpeech}
              className="w-9 h-9 flex items-center justify-center rounded-control bg-surface hover:bg-surface-hover text-primary border border-border cursor-pointer shrink-0"
              title={isSpeechPaused ? 'Retomar fala do Otto' : 'Pausar fala do Otto'}
              aria-label={isSpeechPaused ? 'Retomar fala' : 'Pausar fala'}
            >
              {isSpeechPaused ? (
                <Play className="w-3.5 h-3.5 fill-current text-accent" aria-hidden="true" />
              ) : (
                <Pause className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
              )}
            </motion.button>

            <motion.button
              key="voice-stop-btn"
              type="button"
              initial={prefersReducedMotion ? false : { scale: 0.75, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { scale: 0.75, opacity: 0 }}
              transition={
                prefersReducedMotion
                  ? { duration: 0 }
                  : { type: 'spring', stiffness: 420, damping: 24, delay: 0.03 }
              }
              onClick={handleStopSpeech}
              className="w-9 h-9 flex items-center justify-center rounded-control bg-danger-bg hover:opacity-90 text-danger border border-danger-border cursor-pointer shrink-0"
              title="Parar fala do Otto (salva apenas até o trecho falado)"
              aria-label="Parar fala"
            >
              <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
            </motion.button>
          </>
        )}
      </AnimatePresence>
    </motion.div>
  );

  const isOttoMuted = isMuted || liveStatus === 'silenciado';
  const isOttoConnecting = liveStatus === 'conectando';
  const isOttoSpeaking = isSpeaking || liveStatus === 'falando';
  const isOttoListening = isRecording || liveStatus === 'ouvindo';

  const statusLine: { text: string; isTip: boolean } | null = (() => {
    if (isOttoMuted) {
      return showTips
        ? { text: 'Otto silenciado, toque no rosto para retomar', isTip: true }
        : { text: 'Silenciado', isTip: false };
    }
    if (isOttoConnecting) {
      return { text: 'Conectando...', isTip: false };
    }
    if (isOttoSpeaking) {
      if (isSpeechPaused) {
        return showTips
          ? { text: 'Fala pausada, toque no microfone para falar', isTip: true }
          : { text: 'Fala pausada', isTip: false };
      }
      return {
        text: isLandscapeMode ? 'Otto explicando na Lousa ao Vivo' : 'Otto falando',
        isTip: false,
      };
    }
    if (isOttoListening) {
      return showTips
        ? { text: 'Microfone aberto, explique seu raciocínio', isTip: true }
        : { text: 'Microfone aberto', isTip: false };
    }
    if (!showTips) {
      return null;
    }
    return {
      text: isLandscapeMode
        ? 'Lousa ao Vivo pronta em modo paisagem'
        : 'Explique seu raciocínio em voz alta',
      isTip: true,
    };
  })();

  return (
    <div className="pt-3 border-t border-border select-none">
      {/* Compact Footer Bar inside QuestionCard */}
      <div
        className={`rounded-control border transition-colors ${
          isOttoMuted
            ? 'bg-surface-inset border-border-strong'
            : 'bg-surface-subtle border-transparent'
        } ${isCompactLandscape ? 'px-3 py-2' : 'px-3.5 py-2.5'}`}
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
            <ProtagonistAvatar
              size={32}
              variant="head"
              isSpeaking={(isSpeaking || liveStatus === 'falando') && !isSpeechPaused}
              isListening={isRecording || liveStatus === 'ouvindo'}
              isLoading={isLoadingAI || liveStatus === 'conectando'}
              isMuted={isOttoMuted}
              onClick={handleToggleMute}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-bold text-primary theme-text-primary leading-none">
                  Otto
                </span>
                {isOttoMuted && (
                  <span className="text-[11px] font-mono px-2 py-0.5 rounded-control bg-warning-bg border border-warning-border text-warning font-semibold">
                    Silenciado
                  </span>
                )}
                {interactions.length > 0 && (
                  <button
                    type="button"
                    aria-expanded={isFloatingPopupOpen}
                    onClick={() => setIsHistoryExpanded((prev) => !prev)}
                    className="min-h-[36px] inline-flex items-center text-[11px] font-mono px-2.5 rounded-control bg-surface hover:bg-surface-hover border border-border text-secondary font-semibold transition-colors cursor-pointer"
                  >
                    {interactions.length} {interactions.length === 1 ? 'passo' : 'passos'}
                  </button>
                )}
              </div>
              {statusLine && (
                statusLine.isTip ? (
                  <button
                    type="button"
                    aria-haspopup="dialog"
                    aria-expanded={isDisableTipsModalOpen}
                    onClick={() => setIsDisableTipsModalOpen(true)}
                    className="block max-w-full text-left text-[11px] text-muted hover:text-secondary leading-snug mt-0.5 line-clamp-2 transition-colors cursor-pointer"
                    title="Clique para configurar a exibição de dicas"
                  >
                    {statusLine.text}
                  </button>
                ) : (
                  <p className="text-[11px] text-muted leading-snug mt-0.5 line-clamp-2">
                    {statusLine.text}
                  </p>
                )
              )}
            </div>
          </div>

          {/* Right: Microphone Controls + Toggle Floating Window / Live Whiteboard Button */}
          <div className="flex items-center justify-end gap-2 shrink-0">
            {renderMicControls(isCompactLandscape)}

            <button
              type="button"
              aria-expanded={isFloatingPopupOpen}
              onClick={() => setIsHistoryExpanded((prev) => !prev)}
              className="h-9 min-w-[44px] px-2.5 inline-flex items-center justify-center gap-1 rounded-control bg-surface hover:bg-surface-hover border border-border text-secondary hover:text-primary text-xs font-medium transition-colors cursor-pointer shrink-0"
              title={
                isFloatingPopupOpen
                  ? 'Minimizar Otto'
                  : isLandscapeMode
                  ? 'Abrir Lousa ao Vivo do Otto'
                  : 'Abrir painel do Otto'
              }
              aria-label={isFloatingPopupOpen ? 'Minimizar Otto' : 'Abrir Otto'}
            >
              <MessageSquare className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
              {isFloatingPopupOpen ? (
                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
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
          isSpeaking: isSpeaking || liveStatus === 'falando',
          isSpeechPaused,
          isMuted: isMuted || liveStatus === 'silenciado',
          draftTranscript: combinedLiveTranscript,
          errorBanner,
          selectedLetter,
          eliminatedOptions,
          ottoHighlightedLetter,
          onSelectOption,
          onToggleStrikeOption,
          onToggleMute: handleToggleMute,
          onMicButtonClick: handleMicButtonClick,
          onTogglePauseSpeech: handleTogglePauseSpeech,
          onStopSpeech: handleStopSpeech,
          onDraftChange: (val) => {
            confirmedTextRef.current = val;
            setDraftTranscript(val);
            setInterimTranscript('');
          },
          onSubmitReasoning: (customText) => {
            void handleSubmitReasoning(customText);
          },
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
      {isFloatingPopupOpen && !shouldShowWhiteboard && (
        <OttoPortraitDialog
          popupOrientationKey={popupOrientationKey}
          dragControls={dragControls}
          viewportSize={viewportSize}
          popupWidthPx={popupWidthPx}
          popupHeightPx={popupHeightPx}
          questionSequenceId={question.sequence_id}
          isSpeaking={isSpeaking}
          isSpeechPaused={isSpeechPaused}
          isRecording={isRecording}
          isLoadingAI={isLoadingAI}
          isMuted={isMuted}
          errorBanner={errorBanner}
          interactions={interactions}
          pendingStudentText={pendingStudentText}
          expandedReasoningIds={expandedReasoningIds}
          expandedContextIds={expandedContextIds}
          activeSpeakingInteractionId={activeSpeakingInteractionId}
          synthesizingInteractionId={synthesizingInteractionId}
          unavailableAudioIds={unavailableAudioIds}
          activePortraitGlossary={activePortraitGlossary}
          combinedLiveTranscript={combinedLiveTranscript}
          historyEndRef={historyEndRef}
          textareaRef={textareaRef}
          onToggleMute={() => {
            void handleToggleMute();
          }}
          onOpenWhiteboard={() => {
            setIsHistoryExpanded(true);
            setIsManualWhiteboardOpen(true);
          }}
          onTogglePauseSpeech={handleTogglePauseSpeech}
          onStopSpeech={handleStopSpeech}
          onClose={handleCloseFloatingPopup}
          onSelectGlossary={setActivePortraitGlossary}
          onSubmitReasoning={(customText) => {
            void handleSubmitReasoning(customText);
          }}
          onSpeakResponse={(text, interactionId, forceRefresh) => {
            void speakResponseAloud(text, interactionId, { forceRefresh });
          }}
          onToggleReasoningExpanded={(id) =>
            setExpandedReasoningIds((prev) => ({ ...prev, [id]: !prev[id] }))
          }
          onToggleContextExpanded={(id) =>
            setExpandedContextIds((prev) => ({ ...prev, [id]: !prev[id] }))
          }
          onCancelRecording={handleCancelRecording}
          onDraftInputChange={(val) => {
            confirmedTextRef.current = val;
            setDraftTranscript(val);
            setInterimTranscript('');
          }}
          onMicButtonClick={handleMicButtonClick}
        />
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

      <DisableTipsModal
        isOpen={isDisableTipsModalOpen}
        onClose={() => setIsDisableTipsModalOpen(false)}
      />
    </div>
  );
};
