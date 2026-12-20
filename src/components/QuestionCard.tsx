import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useReducedMotion } from 'motion/react';
import { 
  Question, 
  SRSItem, 
  SRSRating, 
  UserBookmark, 
  UserAnswerRecord 
} from '../types/question';
import { 
  Bookmark, 
  Clock, 
  Check, 
  XCircle,
  ArrowLeft, 
  ArrowRight, 
  Scissors, 
  FileCheck2,
  ChevronRight,
  Eye,
  EyeOff
} from 'lucide-react';
import { ResolutionSection } from './ResolutionSection';
import { QuestionMediaRenderer } from './QuestionMediaRenderer';
import { QuestionVoiceBar } from './QuestionVoiceBar';
import { DisableTipsModal, useTipsPreference } from './DisableTipsModal';
import {
  hasAnyAIKey,
  needsAutoResolutionGeneration,
  autoGenerateAndPersistQuestionResolution,
} from '../lib/aiOrchestrator';

const LazyBYOKModal = React.lazy(() =>
  import('./BYOKModal').then((m) => ({ default: m.BYOKModal }))
);

export const DEFAULT_ELIMINATED_OPTIONS_EXPIRATION_MS = 4 * 60 * 60 * 1000; // 4 horas em milissegundos

interface QuestionTimerBadgeProps {
  questionId: number;
  isPaused: boolean;
  isSolved: boolean;
  initialSeconds: number;
  onPersistSeconds?: (seconds: number) => void;
  timeRef: React.MutableRefObject<number>;
}

const QuestionTimerBadge: React.FC<QuestionTimerBadgeProps> = React.memo(({
  questionId,
  isPaused,
  isSolved,
  initialSeconds,
  onPersistSeconds,
  timeRef,
}) => {
  const [seconds, setSeconds] = useState<number>(initialSeconds);
  const onPersistRef = useRef(onPersistSeconds);
  const isSolvedRef = useRef(isSolved);
  const lastPersistedRef = useRef<number>(initialSeconds);
  const wasPausedRef = useRef<boolean>(isPaused);

  useEffect(() => {
    onPersistRef.current = onPersistSeconds;
  }, [onPersistSeconds]);

  useEffect(() => {
    isSolvedRef.current = isSolved;
  }, [isSolved]);

  // Reset local timer state when switching questions or receiving a new initial value
  useEffect(() => {
    setSeconds(initialSeconds);
    timeRef.current = initialSeconds;
    lastPersistedRef.current = initialSeconds;
  }, [questionId, initialSeconds, timeRef]);

  // Persist elapsed seconds on question change or unmount using the closure bound to this questionId
  useEffect(() => {
    const persistForCurrentQuestion = onPersistSeconds;
    return () => {
      if (!isSolvedRef.current && timeRef.current > lastPersistedRef.current) {
        lastPersistedRef.current = timeRef.current;
        persistForCurrentQuestion?.(timeRef.current);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [questionId]);

  // Persist elapsed seconds when pausing the timer
  useEffect(() => {
    if (isPaused && !wasPausedRef.current) {
      if (!isSolvedRef.current && timeRef.current > lastPersistedRef.current) {
        lastPersistedRef.current = timeRef.current;
        onPersistRef.current?.(timeRef.current);
      }
    }
    wasPausedRef.current = isPaused;
  }, [isPaused, timeRef]);

  useEffect(() => {
    if (isSolved || isPaused) return;

    let timer: NodeJS.Timeout | null = null;

    const startTimer = () => {
      if (timer) clearInterval(timer);
      timer = setInterval(() => {
        if (document.hidden) return;
        setSeconds(prev => {
          const next = prev + 1;
          timeRef.current = next;
          return next;
        });
      }, 1000);
    };

    const stopTimer = () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        stopTimer();
        if (!isSolvedRef.current && timeRef.current > lastPersistedRef.current) {
          lastPersistedRef.current = timeRef.current;
          onPersistRef.current?.(timeRef.current);
        }
      } else {
        startTimer();
      }
    };

    if (!document.hidden) {
      startTimer();
    }

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      stopTimer();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [isSolved, isPaused, timeRef]);

  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  const formatted = `${m}:${s < 10 ? '0' : ''}${s}`;

  return (
    <div 
      className="inline-flex items-center justify-center h-9 gap-1 sm:gap-1.5 px-2.5 rounded-control font-mono text-xs leading-none text-secondary theme-text-secondary bg-surface-subtle tabular-nums select-none shrink-0 whitespace-nowrap"
      title={isPaused ? "Cronômetro pausado (Pressione Espaço para retomar)" : "Tempo decorrido nesta questão (Pressione Espaço para pausar)"}
    >
      <Clock aria-hidden="true" className="w-3.5 h-3.5 text-muted shrink-0" />
      <span>{formatted}</span>
    </div>
  );
});

QuestionTimerBadge.displayName = 'QuestionTimerBadge';

/**
 * Verifica se as alternativas riscadas salvas no registro ultrapassaram o tempo limite definido (ex: 4 horas)
 */
export function isEliminatedOptionsExpired(
  record?: UserAnswerRecord | null,
  expirationMs: number = DEFAULT_ELIMINATED_OPTIONS_EXPIRATION_MS
): boolean {
  if (!record) return false;
  const strikeTime = record.eliminated_options_timestamp ?? record.timestamp ?? (record as any).timestamp_ms;
  if (!strikeTime || typeof strikeTime !== 'number') return false;
  return (Date.now() - strikeTime) > expirationMs;
}

const LIST_OR_ROMAN_PREFIX_REGEX =
  /^(?:[-•*]\s+|\d+[.)]\s+|(?:I{1,3}|IV|VI{0,3}|IX|X)(?:[.)]|\s*[-–—])\s+)/;

export function formatStemText(raw: string): string {
  if (!raw) return '';
  const normalized = String(raw).replace(/\r\n?/g, '\n').trim();
  if (!normalized) return '';

  const paragraphs = normalized.split(/\n\s*\n+/);

  const formattedParagraphs = paragraphs.map((paragraph) => {
    const lines = paragraph
      .split('\n')
      .map((line) => line.replace(/[ \t]{2,}/g, ' ').trim())
      .filter((line) => line.length > 0);

    if (lines.length <= 1) {
      return lines[0] || '';
    }

    const totalChars = lines.reduce((sum, line) => sum + line.length, 0);
    const avgLen = totalChars / lines.length;
    const hasListOrRomanLine = lines.some((line) => LIST_OR_ROMAN_PREFIX_REGEX.test(line));
    const linesEndingWithPeriod = lines.filter((line) => /[.!?]$/.test(line)).length;
    const isPoemOrStanza =
      lines.length >= 2 &&
      avgLen < 45 &&
      !hasListOrRomanLine &&
      linesEndingWithPeriod < lines.length;

    if (isPoemOrStanza) {
      return lines.join('\n');
    }

    let acc = lines[0];
    for (let i = 1; i < lines.length; i++) {
      const currentLine = lines[i];
      if (LIST_OR_ROMAN_PREFIX_REGEX.test(currentLine)) {
        acc += `\n${currentLine}`;
      } else {
        acc += ` ${currentLine}`;
      }
    }

    return acc.replace(/[ \t]{2,}/g, ' ');
  });

  return formattedParagraphs.join('\n\n');
}

interface QuestionCardProps {
  question: Question;
  currentIndex: number;
  totalFiltered: number;
  onPrev: () => void;
  onNext: () => void;
  onAnswer: (
    letter: string, 
    timeSpentSeconds: number, 
    answeredStrikes?: string[], 
    targetQuestionOverride?: Question,
    eliminatedOptionsTimestamp?: number
  ) => void;
  lastAnswer: UserAnswerRecord | undefined;
  srsItem: SRSItem | undefined;
  onRateSRS: (rating: SRSRating) => void;
  isBookmarked: boolean;
  bookmarkData: UserBookmark | undefined;
  onToggleBookmark: () => void;
  onSaveNote: (note: string) => void;
  strikes: string[];
  onToggleStrike: (letter: string) => void;
  onSetStrikes?: (letters: string[]) => void;
  isPaused?: boolean;
  initialElapsedSeconds?: number;
  onUpdateElapsedSeconds?: (seconds: number) => void;
  showQuestionNumber?: boolean;
  sequenceLabel?: string;
  eliminatedOptionsExpirationMs?: number;
  onOpenAIAssistant?: () => void;
  allowRetryWrong?: boolean;
  blindMode?: boolean;
  onToggleBlindMode?: () => void;
  blindSelectedLetter?: string;
  onBlindSelect?: (
    letter: string,
    timeSpentSeconds: number,
    answeredStrikes: string[],
    strikeTimestamp: number
  ) => void;
  onFinishBlindList?: () => void;
  blindAnsweredCount?: number;
}

export const QuestionCard: React.FC<QuestionCardProps> = ({
  question,
  currentIndex,
  totalFiltered,
  onPrev,
  onNext,
  onAnswer,
  lastAnswer,
  srsItem,
  onRateSRS,
  isBookmarked,
  bookmarkData,
  onToggleBookmark,
  onSaveNote,
  strikes,
  onToggleStrike,
  onSetStrikes,
  isPaused = false,
  initialElapsedSeconds = 0,
  onUpdateElapsedSeconds,
  showQuestionNumber = true,
  sequenceLabel,
  eliminatedOptionsExpirationMs = DEFAULT_ELIMINATED_OPTIONS_EXPIRATION_MS,
  onOpenAIAssistant,
  allowRetryWrong = false,
  blindMode = false,
  onToggleBlindMode,
  blindSelectedLetter,
  onBlindSelect,
  onFinishBlindList,
  blindAnsweredCount = 0,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [selectedLetter, setSelectedLetter] = useState<string>('');
  const [showResolution, setShowResolution] = useState<boolean>(false);
  const [showExtraMetadata, setShowExtraMetadata] = useState<boolean>(false);
  const [justSolvedCorrectKey, setJustSolvedCorrectKey] = useState<string | null>(null);
  const [isLocalBYOKOpen, setIsLocalBYOKOpen] = useState<boolean>(false);
  const [isDisableTipsModalOpen, setIsDisableTipsModalOpen] = useState<boolean>(false);
  const { showTips } = useTipsPreference();
  // Review strikes when gabarito is hidden on an already answered question
  const [reviewStrikes, setReviewStrikes] = useState<string[]>([]);
  const [isGeneratingResolution, setIsGeneratingResolution] = useState<boolean>(false);
  const [localResolutionPatch, setLocalResolutionPatch] = useState<{
    questionKey: string;
    cot_reasoning: string;
    pedagogical_explanation: string;
    option_comments: Record<string, string>;
  } | null>(null);

  // Ref estável para consulta e submissão do tempo gasto sem forçar re-renderização a cada segundo
  const activeTimeElapsedRef = useRef<number>(initialElapsedSeconds || 0);

  // Touch gesture & drag-to-strike state
  const [dragOffset, setDragOffset] = useState<{ letter: string; x: number } | null>(null);
  const touchStateRef = useRef<{
    startX: number;
    startY: number;
    letter: string;
    hasMovedHorizontal: boolean;
    hasMovedVertical: boolean;
    hasSwiped: boolean;
  } | null>(null);
  const swipedJustNowRef = useRef<boolean>(false);
  const swipedJustNowTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (swipedJustNowTimerRef.current !== null) {
        window.clearTimeout(swipedJustNowTimerRef.current);
        swipedJustNowTimerRef.current = null;
      }
    };
  }, []);

  // Indica se o usuário realizou novas marcações/desmarcações na sessão atual da questão
  const hasUserModifiedStrikesInSessionRef = useRef<boolean>(false);
  // Momento exato em que as marcações de alternativas riscadas foram feitas/modificadas
  const lastStrikeActionTimestampRef = useRef<number>(Date.now());

  // Snapshot of strikes at the moment the answer was given
  const answeredStrikes = useMemo(() => {
    if (!lastAnswer) return [];
    // Se a diferença de tempo ultrapassar o limite (ex: 4h), ignora as marcações salvas
    if (isEliminatedOptionsExpired(lastAnswer, eliminatedOptionsExpirationMs)) {
      return [];
    }
    if (lastAnswer.eliminated_options && Array.isArray(lastAnswer.eliminated_options)) {
      return lastAnswer.eliminated_options;
    }
    // Fallback for legacy answer records
    return strikes || [];
  }, [lastAnswer, strikes, eliminatedOptionsExpirationMs]);

  const isAnswered = !!lastAnswer;
  const isBlindActiveForQuestion = blindMode && !isAnswered;
  const isSolvedCorrectly = isAnswered && lastAnswer.is_correct === true;
  const isAnsweredWrong = isAnswered && lastAnswer.is_correct === false;
  const isLockedByAnswer = isSolvedCorrectly || (!allowRetryWrong && isAnsweredWrong);
  const isShowingOfficialResolution = !isBlindActiveForQuestion && isSolvedCorrectly && showResolution;
  const isShowingWrongPracticeResolution = !isBlindActiveForQuestion && !allowRetryWrong && isAnsweredWrong && showResolution;
  const isInteractionLocked = !isBlindActiveForQuestion && (isShowingOfficialResolution || (!allowRetryWrong && isAnswered));

  // Active strikes to display:
  // 1. When locked in Practice or official resolution is shown: immutable snapshot of strikes when answered
  // 2. When question is answered but resolution is hidden: independent review strikes
  // 3. When question is not yet answered: active strikes from parent
  const currentDisplayedStrikes = useMemo(() => {
    if (isShowingOfficialResolution || (!allowRetryWrong && isAnswered)) {
      return answeredStrikes;
    }
    if (isSolvedCorrectly && !showResolution) {
      return reviewStrikes;
    }
    // Se as marcações do registro anterior expiraram (> 4h) e o usuário ainda não interagiu nesta nova tentativa,
    // inicia a questão com todas as alternativas desmarcadas
    if (
      isEliminatedOptionsExpired(lastAnswer, eliminatedOptionsExpirationMs) && 
      !hasUserModifiedStrikesInSessionRef.current
    ) {
      return [];
    }
    return strikes;
  }, [
    isShowingOfficialResolution,
    allowRetryWrong,
    isAnswered,
    answeredStrikes, 
    isSolvedCorrectly, 
    showResolution, 
    reviewStrikes, 
    strikes, 
    lastAnswer, 
    eliminatedOptionsExpirationMs
  ]);

  // Filter stem media so any media URL already attached to an option is not duplicated in the stem
  const stemMediaItems = useMemo(() => {
    if (!question?.media || question.media.length === 0) return [];
    const optionMediaUrls = new Set<string>();
    for (const opt of question?.options || []) {
      if (opt?.media_url) optionMediaUrls.add(opt.media_url);
      if (Array.isArray(opt?.media)) {
        for (const m of opt.media) {
          if (m?.url) optionMediaUrls.add(m.url);
        }
      }
    }
    return question.media.filter((item) => item?.url && !optionMediaUrls.has(item.url));
  }, [question?.media, question?.options]);

  const prevQuestionIdRef = useRef<number | null>(null);
  const prevLastAnswerRef = useRef<UserAnswerRecord | undefined>(lastAnswer);
  const onUpdateElapsedSecondsRef = useRef(onUpdateElapsedSeconds);

  useEffect(() => {
    onUpdateElapsedSecondsRef.current = onUpdateElapsedSeconds;
  }, [onUpdateElapsedSeconds]);

  const activeQuestionKey = `${question?.content_hash || ''}::${question?.sequence_id ?? ''}`;
  const latestQuestionRef = useRef<Question>(question);
  latestQuestionRef.current = question;

  // Auto-generate Destrinchando & Comentário Pedagógico silently in background (debounced 700ms)
  useEffect(() => {
    const currentQ = latestQuestionRef.current;
    if (!currentQ) return;
    if (!needsAutoResolutionGeneration(currentQ)) {
      setIsGeneratingResolution(false);
      return;
    }
    if (!hasAnyAIKey()) {
      setIsGeneratingResolution(false);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    const debounceId = window.setTimeout(() => {
      if (cancelled) return;
      const targetQ = latestQuestionRef.current;
      if (!targetQ || !needsAutoResolutionGeneration(targetQ) || !hasAnyAIKey()) {
        return;
      }
      setIsGeneratingResolution(true);
      autoGenerateAndPersistQuestionResolution(targetQ, controller.signal)
        .then((result) => {
          if (cancelled) return;
          if (result) {
            setLocalResolutionPatch({
              questionKey: activeQuestionKey,
              cot_reasoning: result.cot_reasoning,
              pedagogical_explanation: result.pedagogical_explanation,
              option_comments: result.optionComments,
            });
          }
        })
        .finally(() => {
          if (!cancelled) {
            setIsGeneratingResolution(false);
          }
        });
    }, 700);

    return () => {
      cancelled = true;
      window.clearTimeout(debounceId);
      controller.abort();
    };
  }, [activeQuestionKey]);

  const effectiveResolution = useMemo(() => {
    if (localResolutionPatch && localResolutionPatch.questionKey === activeQuestionKey) {
      return {
        ...question.resolution,
        cot_reasoning: localResolutionPatch.cot_reasoning || question.resolution.cot_reasoning,
        pedagogical_explanation:
          localResolutionPatch.pedagogical_explanation || question.resolution.pedagogical_explanation,
      };
    }
    return question.resolution;
  }, [question.resolution, localResolutionPatch, activeQuestionKey]);

  const effectiveOptions = useMemo(() => {
    if (localResolutionPatch && localResolutionPatch.questionKey === activeQuestionKey) {
      return (question.options || []).map((opt) => {
        const key = String(opt.letter || '').trim().toUpperCase();
        const comment = localResolutionPatch.option_comments[key];
        return comment ? { ...opt, why_wrong_or_right: comment } : opt;
      });
    }
    return question.options;
  }, [question.options, localResolutionPatch, activeQuestionKey]);

  // Synchronize when question changes or answer is provided
  useEffect(() => {
    const isNewQuestion = prevQuestionIdRef.current !== question.sequence_id;
    // Only detect a genuine new answer submission when timestamp, status or selected letter changes
    const prevAns = prevLastAnswerRef.current;
    const isNewAnswerSubmission = Boolean(
      lastAnswer && (
        !prevAns ||
        prevAns.timestamp !== lastAnswer.timestamp ||
        prevAns.selected_letter !== lastAnswer.selected_letter ||
        prevAns.is_correct !== lastAnswer.is_correct
      )
    );

    prevQuestionIdRef.current = question.sequence_id;
    prevLastAnswerRef.current = lastAnswer;

    if (isNewQuestion) {
      hasUserModifiedStrikesInSessionRef.current = false;
      lastStrikeActionTimestampRef.current = Date.now();

      // Verifica expiração de tempo prolongado (ex: 4 horas)
      const isExpired = isEliminatedOptionsExpired(lastAnswer, eliminatedOptionsExpirationMs);
      if (isExpired) {
        // Se expirou, ignora as marcações salvas e inicia com todas alternativas desmarcadas
        if (onSetStrikes) {
          onSetStrikes([]);
        }
        setReviewStrikes([]);
      } else if (lastAnswer?.eliminated_options && Array.isArray(lastAnswer.eliminated_options)) {
        // Se dentro do limite (< 4h), mantém as marcações normalmente como já acontece hoje
        if (onSetStrikes && (!strikes || strikes.length === 0) && lastAnswer.eliminated_options.length > 0) {
          onSetStrikes(lastAnswer.eliminated_options);
        }
        setReviewStrikes(lastAnswer.eliminated_options);
      }

      if (lastAnswer && (lastAnswer.is_correct || !allowRetryWrong)) {
        setSelectedLetter(lastAnswer.selected_letter);
        setShowResolution(true);
        activeTimeElapsedRef.current = lastAnswer.time_spent_seconds || 0;
      } else if (blindMode && blindSelectedLetter) {
        setSelectedLetter(blindSelectedLetter);
        setShowResolution(false);
        activeTimeElapsedRef.current = initialElapsedSeconds ?? 0;
      } else {
        setSelectedLetter('');
        setShowResolution(false);
        activeTimeElapsedRef.current = initialElapsedSeconds ?? 0;
      }
      setDragOffset(null);
      setJustSolvedCorrectKey(null);
    } else if (isNewAnswerSubmission && lastAnswer) {
      if (lastAnswer.is_correct || !allowRetryWrong) {
        setSelectedLetter(lastAnswer.selected_letter);
        setShowResolution(true);
      }
      if (lastAnswer.is_correct) {
        setJustSolvedCorrectKey(activeQuestionKey);
      }
      activeTimeElapsedRef.current = lastAnswer.time_spent_seconds || 0;
    }
  }, [question.sequence_id, activeQuestionKey, lastAnswer, eliminatedOptionsExpirationMs, initialElapsedSeconds, allowRetryWrong, blindMode, blindSelectedLetter]);

  // Sync local selection when blindSelectedLetter updates for the active question
  useEffect(() => {
    if (isBlindActiveForQuestion) {
      setSelectedLetter(blindSelectedLetter || '');
      setShowResolution(false);
    }
  }, [isBlindActiveForQuestion, blindSelectedLetter]);

  const handleStrike = (letter: string) => {
    if (isInteractionLocked) return;
    hasUserModifiedStrikesInSessionRef.current = true;
    lastStrikeActionTimestampRef.current = Date.now();

    if (isAnswered && !showResolution) {
      setReviewStrikes(prev => (prev.includes(letter) ? prev : [...prev, letter]));
    } else {
      if (!strikes.includes(letter)) {
        onToggleStrike(letter);
      }
    }

    if (selectedLetter === letter) {
      setSelectedLetter('');
    }
  };

  const handleUnstrike = (letter: string) => {
    if (isInteractionLocked) return;
    hasUserModifiedStrikesInSessionRef.current = true;
    lastStrikeActionTimestampRef.current = Date.now();

    if (isAnswered && !showResolution) {
      setReviewStrikes(prev => prev.filter(l => l !== letter));
    } else {
      if (strikes.includes(letter)) {
        onToggleStrike(letter);
      }
    }
  };

  const handleToggleStrikeOption = (letter: string) => {
    if (isInteractionLocked) return;
    if (currentDisplayedStrikes.includes(letter)) {
      handleUnstrike(letter);
    } else {
      handleStrike(letter);
    }
  };

  const recordBlindChoice = (letter: string) => {
    if (!onBlindSelect) return;
    const finalTime = Math.max(1, activeTimeElapsedRef.current);
    onUpdateElapsedSecondsRef.current?.(finalTime);
    const strikeMoment = lastStrikeActionTimestampRef.current || Date.now();
    onBlindSelect(letter, finalTime, currentDisplayedStrikes, strikeMoment);
  };

  const handleSubmit = () => {
    if (isBlindActiveForQuestion) {
      if (selectedLetter) {
        recordBlindChoice(selectedLetter);
      }
      if (currentIndex < totalFiltered - 1) {
        onNext();
      } else if (onFinishBlindList && (blindAnsweredCount > 0 || Boolean(selectedLetter))) {
        onFinishBlindList();
      }
      return;
    }
    if (isLockedByAnswer) {
      if (lastAnswer) {
        setSelectedLetter(lastAnswer.selected_letter);
      }
      setShowResolution(true);
      return;
    }
    if (!selectedLetter) return;
    const finalTime = Math.max(1, activeTimeElapsedRef.current);
    onUpdateElapsedSecondsRef.current?.(finalTime);
    const isAnswerCorrect = selectedLetter === question.resolution.deduced_answer;
    if (isAnswerCorrect) {
      setJustSolvedCorrectKey(activeQuestionKey);
    }
    if (isAnswerCorrect || !allowRetryWrong) {
      setShowResolution(true);
    } else {
      setShowResolution(false);
    }
    const strikeMoment = lastStrikeActionTimestampRef.current || Date.now();
    // Pass currentDisplayedStrikes and timestamp to be saved into the answer record permanently
    onAnswer(selectedLetter, finalTime, currentDisplayedStrikes, undefined, strikeMoment);
  };

  const handleToggleResolution = () => {
    if (showResolution) {
      setShowResolution(false);
      if (allowRetryWrong) {
        setSelectedLetter('');
        setReviewStrikes([]);
      }
    } else {
      if (lastAnswer) {
        setSelectedLetter(lastAnswer.selected_letter);
      }
      setShowResolution(true);
    }
  };

  // Touch gesture handlers for drag-to-strike
  const handleTouchStart = (e: React.TouchEvent, letter: string) => {
    if (isInteractionLocked) return;
    const touch = e.touches[0];
    touchStateRef.current = {
      startX: touch.clientX,
      startY: touch.clientY,
      letter,
      hasMovedHorizontal: false,
      hasMovedVertical: false,
      hasSwiped: false,
    };
  };

  const handleTouchMove = (e: React.TouchEvent, letter: string) => {
    if (!touchStateRef.current || touchStateRef.current.letter !== letter) return;
    if (isInteractionLocked) return;

    const touch = e.touches[0];
    const diffX = touch.clientX - touchStateRef.current.startX;
    const diffY = touch.clientY - touchStateRef.current.startY;

    // Detect horizontal swipe vs vertical scroll
    if (!touchStateRef.current.hasMovedHorizontal && !touchStateRef.current.hasMovedVertical) {
      if (Math.abs(diffX) > 8 && Math.abs(diffX) > Math.abs(diffY)) {
        touchStateRef.current.hasMovedHorizontal = true;
      } else if (Math.abs(diffY) > 8) {
        touchStateRef.current.hasMovedVertical = true;
        touchStateRef.current = null;
        setDragOffset(null);
        return;
      }
    }

    if (touchStateRef.current?.hasMovedHorizontal) {
      const clampedX = Math.max(-80, Math.min(80, diffX));
      setDragOffset({ letter, x: clampedX });
      if (Math.abs(diffX) >= 30) {
        touchStateRef.current.hasSwiped = true;
      }
    }
  };

  const handleTouchEnd = (letter: string, isStriked: boolean) => {
    const state = touchStateRef.current;
    touchStateRef.current = null;
    setDragOffset(null);

    if (!state || state.letter !== letter) return;

    if (state.hasSwiped) {
      swipedJustNowRef.current = true;
      if (swipedJustNowTimerRef.current !== null) {
        window.clearTimeout(swipedJustNowTimerRef.current);
      }
      swipedJustNowTimerRef.current = window.setTimeout(() => {
        swipedJustNowRef.current = false;
        swipedJustNowTimerRef.current = null;
      }, 350);

      // Swiped sideways: strike the option!
      if (!isStriked) {
        handleStrike(letter);
      }
    }
  };

  const handleTouchCancel = () => {
    touchStateRef.current = null;
    setDragOffset(null);
  };

  // Mouse & Click handlers (Right-click: strike, Left-click: unstrike or select)
  const handleContextMenu = (e: React.MouseEvent, letter: string, isStriked: boolean) => {
    e.preventDefault();
    if (isInteractionLocked) return;

    if (!isStriked) {
      // Right click strikes
      handleStrike(letter);
    } else {
      // Right click on already striked unstrikes
      handleUnstrike(letter);
    }
  };

  const handleOptionClick = (letter: string, isStriked: boolean) => {
    if (swipedJustNowRef.current) return;
    if (isInteractionLocked) return;

    if (isStriked) {
      // Left click / tap on striked option unstrikes (returns to original state)
      handleUnstrike(letter);
    } else {
      // Left click / tap on unstriked option selects it
      setSelectedLetter(letter);
      if (isBlindActiveForQuestion) {
        recordBlindChoice(letter);
      }
    }
  };

  // Local card keyboard shortcuts (A-E to pick option, Enter to submit, G to toggle resolution)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isPaused) return;
      const target = e.target as HTMLElement | null;
      const activeElement =
        typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
      const interactiveSelector =
        'button, a, input, select, textarea, [role="button"], [role="tab"], [role="switch"], [role="menuitem"], summary';
      const isInteractiveOrEditable = (el: HTMLElement | null) =>
        Boolean(
          el &&
            (el.tagName === 'INPUT' ||
              el.tagName === 'TEXTAREA' ||
              el.tagName === 'SELECT' ||
              el.isContentEditable ||
              el.closest?.(interactiveSelector))
        );

      if (!target || isInteractiveOrEditable(target) || isInteractiveOrEditable(activeElement)) {
        return;
      }

      const key = e.key.toUpperCase();
      if (!isInteractionLocked && ['A', 'B', 'C', 'D', 'E'].includes(key)) {
        // Check if question has this option
        if (question.options.some(o => o.letter.toUpperCase() === key)) {
          e.preventDefault();
          setSelectedLetter(key);
          if (isBlindActiveForQuestion) {
            recordBlindChoice(key);
          }
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (isBlindActiveForQuestion) {
          if (selectedLetter || (currentIndex >= totalFiltered - 1 && blindAnsweredCount > 0)) {
            handleSubmit();
          }
        } else if (isSolvedCorrectly && !showResolution) {
          handleToggleResolution();
        } else if (!isLockedByAnswer && selectedLetter) {
          handleSubmit();
        }
      } else if (!isBlindActiveForQuestion && isSolvedCorrectly && (e.key.toLowerCase() === 'g')) {
        e.preventDefault();
        handleToggleResolution();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isAnswered, isBlindActiveForQuestion, isSolvedCorrectly, isLockedByAnswer, isInteractionLocked, showResolution, selectedLetter, question.options, isPaused, lastAnswer, currentIndex, totalFiltered, blindAnsweredCount]);

  return (
    <div className="theme-card rounded-card p-4 sm:p-8 space-y-6 shadow-xs">
      
      {/* Harmonized Top Metadata Header & Action Bar */}
      <div className="space-y-2">
        <div className="flex flex-nowrap items-center justify-between gap-1.5 min-w-0">
          {/* Left: Exclusively Question # badge + details toggle chevron */}
          <div className="flex items-center gap-1 sm:gap-1.5 text-xs min-w-0">
            {showQuestionNumber && (
              <span className="inline-flex items-center justify-center h-9 font-semibold text-primary theme-text-primary bg-surface-subtle px-2.5 rounded-control whitespace-nowrap leading-none">
                {sequenceLabel ? (
                  sequenceLabel
                ) : (
                  <>
                    <span className="hidden min-[400px]:inline">Questão&nbsp;</span>#{question.sequence_id}
                  </>
                )}
                {totalFiltered > 0 && (
                  <span className="text-secondary theme-text-secondary font-normal ml-1 opacity-90">
                    ({currentIndex + 1}/{totalFiltered})
                  </span>
                )}
              </span>
            )}

            <button
              type="button"
              onClick={() => setShowExtraMetadata((prev) => !prev)}
              aria-expanded={showExtraMetadata}
              aria-label={
                showExtraMetadata
                  ? 'Ocultar detalhes da questão'
                  : 'Ver detalhes da questão'
              }
              className="inline-flex items-center justify-center h-9 w-9 rounded-control text-xs text-muted hover:text-primary hover:bg-surface-subtle transition-colors cursor-pointer select-none shrink-0"
              title={
                showExtraMetadata
                  ? 'Ocultar detalhes da questão'
                  : 'Ver detalhes (Matéria, Banco, Banca, Cód, Origem, Área, Tópico)'
              }
            >
              <ChevronRight
                aria-hidden="true"
                className={`w-4 h-4 transition-transform duration-150 motion-reduce:transition-none ${showExtraMetadata ? 'rotate-90' : ''}`}
              />
            </button>
          </div>

          {/* Right: Standardized Timer, Ocultar Gabarito & Bookmark */}
          <div className="flex flex-nowrap items-center justify-end gap-1 sm:gap-1.5 text-xs ml-auto shrink-0">
            {onToggleBlindMode && (
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onToggleBlindMode();
                }}
                aria-pressed={blindMode}
                aria-label={
                  blindMode
                    ? 'Ocultar gabarito ativo, desativar'
                    : 'Ocultar gabarito'
                }
                className={`inline-flex items-center justify-center h-9 min-w-[36px] gap-1.5 px-2.5 rounded-control border text-xs leading-none transition-colors cursor-pointer select-none shrink-0 whitespace-nowrap ${
                  blindMode
                    ? 'bg-accent-subtle text-accent border-accent-subtle-border font-semibold'
                    : 'bg-surface-subtle hover:bg-surface-hover text-secondary hover:text-primary border-transparent font-medium'
                }`}
                title={
                  blindMode
                    ? 'Ocultar gabarito ativo, clique para desativar'
                    : 'Ocultar gabarito para responder sem revelar imediatamente'
                }
              >
                {blindMode ? (
                  <EyeOff aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <Eye aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="hidden sm:inline">Ocultar gabarito</span>
              </button>
            )}

            {/* Subcomponente isolado e memoizado: zero re-renderizações da questão a cada segundo */}
            <QuestionTimerBadge
              questionId={question.sequence_id}
              isPaused={isPaused}
              isSolved={isLockedByAnswer || showResolution}
              initialSeconds={isLockedByAnswer ? (lastAnswer?.time_spent_seconds || 0) : (initialElapsedSeconds || 0)}
              onPersistSeconds={onUpdateElapsedSeconds}
              timeRef={activeTimeElapsedRef}
            />

            {/* Bookmark Button */}
            <button
              id="toggle-bookmark-btn"
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onToggleBookmark();
              }}
              aria-pressed={isBookmarked}
              className={`inline-flex items-center justify-center h-9 w-9 rounded-control transition-colors cursor-pointer border shrink-0 ${
                isBookmarked
                  ? 'theme-badge-accent shadow-xs font-semibold'
                  : 'bg-surface-subtle hover:bg-surface-hover text-muted hover:text-primary border-transparent'
              }`}
              title="Marcar questão para revisar depois (M)"
              aria-label={isBookmarked ? 'Remover marcação da questão' : 'Marcar questão para revisar depois'}
            >
              <Bookmark aria-hidden="true" className={`w-4 h-4 ${isBookmarked ? 'fill-current text-accent' : ''}`} />
            </button>
          </div>
        </div>

        {/* Collapsible Extra Details (Matéria, Banco, Banca, Cód, Origem, Área, Tópico) */}
        {showExtraMetadata && (() => {
          const extraMetadataItems = [
            question.metadata.subject
              ? { key: 'subject', label: 'Matéria', value: question.metadata.subject }
              : null,
            question.database_name
              ? { key: 'database', label: 'Banco', value: question.database_name }
              : null,
            question.metadata.exam_board
              ? {
                  key: 'board',
                  label: 'Banca',
                  value: question.metadata.year
                    ? `${question.metadata.exam_board} (${question.metadata.year})`
                    : question.metadata.exam_board,
                }
              : null,
            question.metadata.reference_code
              ? { key: 'code', label: 'Cód', value: question.metadata.reference_code }
              : null,
            question.metadata.institution
              ? { key: 'institution', label: 'Origem', value: question.metadata.institution }
              : null,
            question.metadata.role
              ? { key: 'role', label: 'Área', value: question.metadata.role }
              : null,
            question.metadata.topics?.length > 0
              ? { key: 'topics', label: 'Tópico', value: question.metadata.topics.join(' • ') }
              : null,
          ].filter((item): item is { key: string; label: string; value: string } => item !== null);

          if (extraMetadataItems.length === 0) return null;

          return (
            <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 pt-1 text-[11px] text-muted theme-text-muted animate-in fade-in duration-150">
              {extraMetadataItems.map((item) => (
                <span key={item.key}>
                  {item.label}:{' '}
                  <span className="font-medium text-secondary theme-text-secondary">
                    {item.value}
                  </span>
                </span>
              ))}
            </div>
          );
        })()}
      </div>

      {/* Question Stem (Enunciado / Assertivas) - Clean, document-like typography */}
      <div 
        id="question-stem-text"
        data-question-selectable="true"
        className="text-primary theme-text-primary text-base leading-relaxed whitespace-pre-line font-medium"
      >
        {formatStemText(question.stem.full_text)}
      </div>

      {/* Bibliographic source below stem when there is no media */}
      {stemMediaItems.length === 0 && question.associated_context?.source?.trim() && (
        <p className="text-[11px] text-muted/80 mt-1 leading-snug">
          {question.associated_context.source.trim()}
        </p>
      )}

      {/* Media: Image, SVG, Audio, Video, chart or table if present (Schema v2) */}
      {stemMediaItems.length > 0 && (
        <div className="space-y-3 py-2">
          {stemMediaItems.map((item, idx) => {
            const mediaSource =
              item.source?.trim() ||
              (idx === stemMediaItems.length - 1 ? question.associated_context?.source?.trim() : '') ||
              '';
            return (
              <div key={idx} className="rounded-control overflow-hidden bg-surface-subtle p-2 max-w-2xl mx-auto">
                <QuestionMediaRenderer
                  url={item.url}
                  alt={item.alt_text}
                  source={mediaSource || undefined}
                  type={item.type}
                />
                {mediaSource && (
                  <p className="text-[11px] text-muted/80 text-center mt-1 leading-snug">
                    {mediaSource}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Options Header Hint */}
      {!isInteractionLocked && showTips && (
        <div className="flex items-center justify-end text-xs text-muted theme-text-muted pb-0.5 px-0.5">
          <span
            onClick={() => setIsDisableTipsModalOpen(true)}
            className="text-xs text-muted hover:text-secondary transition-colors cursor-pointer select-none"
            title="Clique para configurar a exibição de dicas"
          >
            <span className="hidden sm:inline">Botão direito: riscar • Botão esquerdo: selecionar / desriscar</span>
            <span className="sm:hidden">Arraste pro lado para riscar • Toque para desriscar</span>
          </span>
        </div>
      )}

      {/* Options List - Sleek, minimalist IDE / Document items with Touch Drag & Mouse elimination */}
      <div className="space-y-2.5 pt-0.5" data-question-selectable="true" data-question-options="true">
        {question.options.map((opt) => {
          const isSelected = selectedLetter === opt.letter;
          const isStriked = currentDisplayedStrikes.includes(opt.letter);
          const isCorrectOption = opt.letter === question.resolution.deduced_answer;
          const isBeingDragged = dragOffset?.letter === opt.letter;
          const currentDragX = isBeingDragged ? dragOffset.x : 0;
          const isAttemptedWrong = !isSolvedCorrectly && lastAnswer && !lastAnswer.is_correct && opt.letter === lastAnswer.selected_letter;
          
          let cardStyle = isInteractionLocked
            ? 'bg-surface-subtle border-[1.5px] border-transparent text-primary theme-text-primary'
            : 'theme-option-default';
          
          if (isShowingOfficialResolution) {
            if (isCorrectOption) {
              cardStyle =
                justSolvedCorrectKey === activeQuestionKey
                  ? 'theme-option-correct theme-option-correct-sweep font-medium'
                  : 'theme-option-correct font-medium';
            } else {
              cardStyle = 'opacity-45 bg-surface-subtle border-[1.5px] border-transparent text-muted';
            }
          } else if (!allowRetryWrong && isAnsweredWrong) {
            if (isAttemptedWrong) {
              cardStyle = 'theme-option-wrong font-medium';
            } else {
              cardStyle = 'opacity-60 bg-surface-subtle border-[1.5px] border-transparent text-muted';
            }
          } else if (isAttemptedWrong) {
            cardStyle = 'theme-option-wrong font-medium';
          } else if (isSelected) {
            cardStyle = 'theme-option-selected font-medium shadow-xs';
          }

          return (
            <div
              key={opt.letter}
              className="relative overflow-hidden rounded-control touch-pan-y select-none"
            >
              {/* Swipe-to-strike background indicator for touch screens */}
              {isBeingDragged && Math.abs(currentDragX) > 10 && !isInteractionLocked && (
                <div 
                  className={`absolute inset-0 flex items-center px-4 rounded-control transition-colors pointer-events-none ${
                    Math.abs(currentDragX) >= 30
                      ? 'bg-danger-bg text-danger'
                      : 'bg-surface-subtle text-muted'
                  } ${currentDragX > 0 ? 'justify-start' : 'justify-end'}`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    <Scissors className="w-4 h-4 animate-pulse motion-reduce:animate-none" aria-hidden="true" />
                    <span>{Math.abs(currentDragX) >= 30 ? 'Solte para riscar' : 'Arraste para riscar'}</span>
                  </div>
                </div>
              )}

              {/* Option Card Body */}
              <div
                onContextMenu={(e) => handleContextMenu(e, opt.letter, isStriked)}
                onClick={() => handleOptionClick(opt.letter, isStriked)}
                onTouchStart={(e) => handleTouchStart(e, opt.letter)}
                onTouchMove={(e) => handleTouchMove(e, opt.letter)}
                onTouchEnd={() => handleTouchEnd(opt.letter, isStriked)}
                onTouchCancel={handleTouchCancel}
                style={{
                  transform: currentDragX !== 0 ? `translateX(${currentDragX}px)` : undefined,
                  transition:
                    isBeingDragged || prefersReducedMotion
                      ? 'none'
                      : 'transform 0.22s cubic-bezier(0.2, 0.8, 0.2, 1)',
                }}
                className={`group flex items-start gap-3 p-3.5 sm:p-4 rounded-control transition-all relative ${cardStyle} ${
                  isStriked ? 'strikethrough-option' : ''
                } ${isInteractionLocked ? 'cursor-default' : 'cursor-pointer'}`}
                title={
                  isInteractionLocked 
                    ? undefined 
                    : isStriked 
                    ? 'Alternativa riscada. Clique com o botão esquerdo (ou toque) para desriscar e restaurar.' 
                    : 'Clique com o botão direito para riscar, ou clique para selecionar.'
                }
              >
                {/* Option Letter Badge */}
                <div
                  className={`w-6 h-6 rounded-control flex items-center justify-center font-bold text-xs leading-none shrink-0 transition-colors ${
                    isShowingOfficialResolution && isCorrectOption
                      ? 'bg-success text-success-contrast theme-badge-correct'
                      : isAttemptedWrong
                      ? 'bg-danger text-danger-contrast theme-badge-wrong'
                      : isSelected
                      ? 'bg-accent text-accent-contrast theme-badge-selected'
                      : isStriked
                      ? 'theme-badge-striked'
                      : 'theme-badge-default bg-surface text-secondary theme-text-secondary'
                  }`}
                >
                  {opt.letter}
                </div>

                {/* Option Text & Option Media */}
                <div className="flex-1 text-sm leading-6 option-text-content space-y-2">
                  {opt.text && <div>{opt.text}</div>}
                  {opt.media && opt.media.length > 0 ? (
                    <div className="space-y-2 pt-1">
                      {opt.media.map((m, mIdx) => (
                        <div key={mIdx} className="rounded-control overflow-hidden bg-surface p-1.5 max-w-md">
                          <QuestionMediaRenderer
                            url={m.url}
                            alt={m.alt_text || `Alternativa ${opt.letter}`}
                            type={m.type}
                          />
                        </div>
                      ))}
                    </div>
                  ) : opt.media_url ? (
                    <div className="pt-1">
                      <div className="rounded-control overflow-hidden bg-surface p-1.5 max-w-md">
                        <QuestionMediaRenderer
                          url={opt.media_url}
                          alt={`Alternativa ${opt.letter}`}
                        />
                      </div>
                    </div>
                  ) : null}
                </div>

                {/* Strikethrough Status Badge & Eliminator Button */}
                {!isInteractionLocked && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    {isStriked && (
                      <span className="text-[11px] font-medium px-1.5 py-0.5 rounded-control flex items-center gap-1 theme-pill-striked">
                        <span>Riscada</span>
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleToggleStrikeOption(opt.letter);
                      }}
                      aria-label={
                        isStriked
                          ? `Restaurar alternativa ${opt.letter}`
                          : `Riscar alternativa ${opt.letter}`
                      }
                      aria-pressed={isStriked}
                      className={`min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-control transition-all cursor-pointer theme-scissors-btn ${
                        isStriked
                          ? 'opacity-100 theme-scissors-active'
                          : 'opacity-65 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 text-muted hover:text-danger'
                      }`}
                      title={isStriked ? "Restaurar alternativa (desriscar)" : "Riscar alternativa (ou clique direito / arraste)"}
                    >
                      <Scissors aria-hidden="true" className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Wrong Answer Feedback Notice (Exclusively in Caderno de Erros retry mode) */}
      {allowRetryWrong && !isSolvedCorrectly && lastAnswer && !lastAnswer.is_correct && (
        <div className="p-3 rounded-control border border-danger-border bg-danger-bg text-danger text-xs flex items-center justify-between gap-2.5 animate-in fade-in duration-150">
          <div className="flex items-center gap-2">
            <XCircle className="w-4 h-4 shrink-0 text-danger" />
            <span>
              Alternativa <strong>{lastAnswer.selected_letter}</strong> incorreta. Analise o enunciado e tente outra alternativa!
            </span>
          </div>
        </div>
      )}

      {/* Control Navigation & Submit Row */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <div className="flex items-center gap-2">
          <button
            id="prev-question-btn"
            onClick={onPrev}
            disabled={currentIndex <= 0}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-surface-subtle hover:bg-surface-hover disabled:opacity-30 text-secondary theme-text-secondary rounded-control text-xs font-medium transition-colors cursor-pointer"
            title="Questão anterior (Seta Esquerda)"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Anterior</span>
          </button>

          <button
            id="next-question-btn"
            onClick={onNext}
            disabled={currentIndex >= totalFiltered - 1}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-surface-subtle hover:bg-surface-hover disabled:opacity-30 text-secondary theme-text-secondary rounded-control text-xs font-medium transition-colors cursor-pointer"
            title="Próxima questão (Seta Direita)"
          >
            <span>Próxima</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-2">
          {isBlindActiveForQuestion ? (
            currentIndex < totalFiltered - 1 ? (
              <button
                id="blind-next-question-btn"
                onClick={handleSubmit}
                disabled={!selectedLetter}
                className="flex items-center gap-2 px-4 py-2 theme-btn-accent disabled:opacity-40 disabled:cursor-not-allowed rounded-control text-xs sm:text-sm font-semibold transition-colors shadow-xs cursor-pointer"
                title="Confirmar escolha e avançar (Enter)"
              >
                <span>{selectedLetter ? `Marcada (${selectedLetter}) • Próxima` : 'Marque uma alternativa'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                id="blind-finish-list-btn"
                onClick={handleSubmit}
                disabled={!selectedLetter && blindAnsweredCount === 0}
                className="flex items-center gap-2 px-4 py-2 theme-btn-accent disabled:opacity-40 disabled:cursor-not-allowed rounded-control text-xs sm:text-sm font-semibold transition-colors shadow-xs cursor-pointer"
                title="Finalizar e revelar o gabarito das questões marcadas (Enter)"
              >
                <Check className="w-4 h-4" />
                <span>Finalizar e revelar gabarito</span>
              </button>
            )
          ) : isSolvedCorrectly ? (
            <button
              id="toggle-resolution-btn"
              onClick={handleToggleResolution}
              className="flex items-center gap-1.5 px-4 py-2 bg-accent-subtle text-accent border border-accent/20 hover:bg-accent/15 rounded-control text-xs font-semibold transition-colors cursor-pointer"
            >
              <FileCheck2 className="w-3.5 h-3.5" />
              <span>{showResolution ? 'Ocultar Gabarito (G)' : 'Ver Gabarito Comentado (G)'}</span>
            </button>
          ) : !allowRetryWrong && isAnsweredWrong ? (
            <span className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-control bg-danger-bg border border-danger-border text-danger text-xs font-semibold select-none">
              <XCircle className="w-3.5 h-3.5 shrink-0" />
              <span>Refaça no Caderno de Erros</span>
            </span>
          ) : (
            <button
              id="submit-answer-btn"
              onClick={handleSubmit}
              disabled={!selectedLetter || Boolean(lastAnswer && !lastAnswer.is_correct && selectedLetter === lastAnswer.selected_letter)}
              className="flex items-center gap-2 px-5 py-2 theme-btn-accent disabled:opacity-40 disabled:cursor-not-allowed rounded-control text-xs sm:text-sm font-semibold transition-colors shadow-xs cursor-pointer"
              title="Confirmar resposta (Enter)"
            >
              <Check className="w-4 h-4" />
              <span>Responder (Enter)</span>
            </button>
          )}
        </div>
      </div>

      {/* Resolution & Commentary Section */}
      {(isShowingOfficialResolution || isShowingWrongPracticeResolution) && (
        <ResolutionSection
          resolution={effectiveResolution}
          options={effectiveOptions}
          metadata={question.metadata}
          isCorrect={isSolvedCorrectly}
          selectedLetter={lastAnswer?.selected_letter || selectedLetter}
          srsItem={srsItem}
          onRateSRS={onRateSRS}
          note={bookmarkData?.note || ''}
          onSaveNote={onSaveNote}
          isGenerating={isGeneratingResolution}
        />
      )}

      {/* Socratic Voice & Reasoning Bar ("Otto") - Exclusively at the Bottom of QuestionCard */}
      <QuestionVoiceBar
        question={question}
        selectedLetter={selectedLetter}
        eliminatedOptions={currentDisplayedStrikes}
        onSelectOption={(letter) => handleOptionClick(letter, currentDisplayedStrikes.includes(letter))}
        onStrikeOption={(letter) => handleStrike(letter)}
        onToggleStrikeOption={(letter) => handleToggleStrikeOption(letter)}
        onRequireAPIKey={() => {
          if (onOpenAIAssistant) {
            onOpenAIAssistant();
          } else {
            setIsLocalBYOKOpen(true);
          }
        }}
      />

      {!onOpenAIAssistant && isLocalBYOKOpen && (
        <React.Suspense fallback={null}>
          <LazyBYOKModal
            isOpen={isLocalBYOKOpen}
            onClose={() => setIsLocalBYOKOpen(false)}
          />
        </React.Suspense>
      )}

      <DisableTipsModal
        isOpen={isDisableTipsModalOpen}
        onClose={() => setIsDisableTipsModalOpen(false)}
      />
    </div>
  );
};
