import React, { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useReducedMotion } from 'motion/react';
import { Question, SimuladoResult, UserAnswerRecord } from '../types/question';
import { deduplicateQuestions } from '../lib/duplicateEngine';
import { useTrackSnapDrag } from '../hooks/usePointerDrag';
import { syncWindow } from '../lib/mediaWindowCache';
import { QuestionMediaRenderer } from './QuestionMediaRenderer';
import { MarkdownRenderer } from './MarkdownRenderer';
import { ConfirmModal } from './ConfirmModal';
import { 
  Timer, 
  Play, 
  CheckCircle, 
  XCircle, 
  ArrowRight, 
  ArrowLeft, 
  Trophy, 
  Flag, 
  HelpCircle, 
  Eye, 
  Gauge, 
  AlertTriangle, 
  Hash, 
  Clock,
  Plus,
  Minus,
  ChevronDown
} from 'lucide-react';

interface SimuladoViewProps {
  questions: Question[];
  lastAnswers?: Record<number, UserAnswerRecord>;
  onRecordSimuladoResult: (result: SimuladoResult) => void;
  onExit: () => void;
  isPaused?: boolean;
  onActiveChange?: (isActive: boolean) => void;
}

// Interactive Sliding Selector with direct typing support
interface SliderSelectorProps {
  id: string;
  label: string;
  value: number;
  options: number[];
  unitSuffix?: string;
  min?: number;
  max?: number;
  onChange: (val: number) => void;
}

const SliderSelector: React.FC<SliderSelectorProps> = ({
  id,
  label,
  value,
  options,
  unitSuffix = '',
  min = 1,
  max = 999,
  onChange,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const indicatorRef = useRef<HTMLDivElement>(null);
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const prefersReducedMotion = useReducedMotion();
  const [isOverflowing, setIsOverflowing] = useState(false);

  // Track drag-to-scroll state for desktop (only when overflowing)
  const [isTrackDragging, setIsTrackDragging] = useState(false);
  const isTrackPointerDownRef = useRef(false);
  const hasTrackDraggedRef = useRef(false);
  const startTrackXRef = useRef(0);
  const startTrackScrollLeftRef = useRef(0);

  const matchedIndex = options.indexOf(value);
  const activeIndex = matchedIndex >= 0 ? matchedIndex : 0;

  // Track if previous value was outside options to prevent ghost sliding animation
  const prevWasOutsideRef = useRef(matchedIndex === -1);
  const [instantPillSnap, setInstantPillSnap] = useState(false);

  useEffect(() => {
    const isCurrentlyOutside = matchedIndex === -1;
    if (prevWasOutsideRef.current && !isCurrentlyOutside) {
      // Transitioned from outside (e.g. 89) to inside (e.g. 90) -> eliminate ghost slide
      setInstantPillSnap(true);
      const raf = requestAnimationFrame(() => {
        setInstantPillSnap(false);
      });
      prevWasOutsideRef.current = false;
      return () => cancelAnimationFrame(raf);
    }
    prevWasOutsideRef.current = isCurrentlyOutside;
  }, [matchedIndex]);

  // Press-and-hold continuous acceleration timers (5 units/s after 350ms delay)
  const valueRef = useRef(value);
  valueRef.current = value;

  const holdTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const holdIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const isHoldActiveRef = useRef(false);

  const clearHoldTimers = () => {
    if (holdTimeoutRef.current) {
      clearTimeout(holdTimeoutRef.current);
      holdTimeoutRef.current = null;
    }
    if (holdIntervalRef.current) {
      clearInterval(holdIntervalRef.current);
      holdIntervalRef.current = null;
    }
  };

  useEffect(() => {
    return () => clearHoldTimers();
  }, []);

  const startHold = (direction: 'inc' | 'dec') => {
    clearHoldTimers();
    isHoldActiveRef.current = false;

    holdTimeoutRef.current = setTimeout(() => {
      isHoldActiveRef.current = true;
      holdIntervalRef.current = setInterval(() => {
        const current = valueRef.current;
        const next = direction === 'inc' ? Math.min(max, current + 1) : Math.max(min, current - 1);
        if (next !== current) {
          onChange(next);
        }
      }, 200); // Taxa contínua de 5 unidades por segundo
    }, 350);
  };

  const handleButtonClick = (direction: 'inc' | 'dec') => {
    // Se veio de um pressionamento longo (hold), ignora o clique residual de soltura
    if (isHoldActiveRef.current) {
      isHoldActiveRef.current = false;
      return;
    }
    const current = valueRef.current;
    const next = direction === 'inc' ? Math.min(max, current + 1) : Math.max(min, current - 1);
    if (next !== current) {
      onChange(next);
    }
  };

  // Measure overflow synchronously before paint and keep updated with ResizeObserver
  useLayoutEffect(() => {
    const checkOverflow = () => {
      if (containerRef.current) {
        const hasOverflow = containerRef.current.scrollWidth > containerRef.current.clientWidth + 2;
        setIsOverflowing(hasOverflow);
      }
    };

    checkOverflow();
    const container = containerRef.current;
    if (!container) return;

    const observer = new ResizeObserver(() => {
      checkOverflow();
    });
    observer.observe(container);

    return () => observer.disconnect();
  }, [options]);

  const {
    isDragging: isPillDragging,
    pillGeometry,
    syncGeometry,
    handlePointerDown: handlePillPointerDown,
    handlePointerUp: handlePillPointerUp,
    handlePointerCancel: handlePillPointerCancel,
  } = useTrackSnapDrag({
    itemCount: options.length,
    activeIndex,
    containerRef,
    indicatorRef,
    indicatorAxis: 'x',
    getItemElement: (idx) => buttonRefs.current[idx],
    dragThreshold: 4,
    useContinuousInterpolation: false,
    onDragMove: (info) => {
      if (containerRef.current) {
        const container = containerRef.current;
        const w = info.itemWidth || 40;
        const pillRight = info.clampedLeft + w;
        if (pillRight > container.scrollLeft + container.clientWidth - 16) {
          container.scrollLeft = pillRight - container.clientWidth + 16;
        } else if (info.clampedLeft < container.scrollLeft + 16) {
          container.scrollLeft = info.clampedLeft - 16;
        }
      }
    },
    onSnap: (finalIdx) => {
      const rawOpt = options[finalIdx] ?? value;
      // Clampa o valor entre o mínimo e o máximo permitido
      const clampedVal = Math.min(max, Math.max(min, rawOpt));
      
      // Encontra o índice da opção permitida mais próxima
      let bestIdx = 0;
      let minDiff = Infinity;
      options.forEach((opt, i) => {
        if (opt <= max && opt >= min) {
          const diff = Math.abs(opt - clampedVal);
          if (diff < minDiff) {
            minDiff = diff;
            bestIdx = i;
          }
        }
      });

      onChange(clampedVal);
      // Sincroniza a pílula de volta elasticamente para o botão válido
      syncGeometry(bestIdx);
      buttonRefs.current[bestIdx]?.scrollIntoView({
        behavior: prefersReducedMotion ? 'auto' : 'smooth',
        block: 'nearest',
        inline: 'nearest',
      });
    },
  });

  // Recalcula offsetLeft e offsetWidth reais do botão ativo sempre que overflow, valor ou opções mudarem
  useLayoutEffect(() => {
    if (matchedIndex >= 0) {
      syncGeometry(activeIndex);
      const raf = requestAnimationFrame(() => {
        syncGeometry(activeIndex);
      });
      return () => cancelAnimationFrame(raf);
    }
  }, [isOverflowing, activeIndex, matchedIndex, value, max, options, syncGeometry]);

  // Track Background Drag-to-Scroll Handlers (active only when overflowing)
  const handleTrackPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isOverflowing || e.button !== 0) return;
    isTrackPointerDownRef.current = true;
    hasTrackDraggedRef.current = false;
    startTrackXRef.current = e.clientX;
    startTrackScrollLeftRef.current = containerRef.current ? containerRef.current.scrollLeft : 0;
  };

  const handleTrackPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isTrackPointerDownRef.current || isPillDragging) return;
    const delta = e.clientX - startTrackXRef.current;

    if (!hasTrackDraggedRef.current && Math.abs(delta) > 4) {
      hasTrackDraggedRef.current = true;
      setIsTrackDragging(true);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    }

    if (hasTrackDraggedRef.current && containerRef.current) {
      containerRef.current.scrollLeft = startTrackScrollLeftRef.current - delta;
    }
  };

  const handleTrackPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isTrackPointerDownRef.current) {
      isTrackPointerDownRef.current = false;
      if (hasTrackDraggedRef.current) {
        setTimeout(() => {
          hasTrackDraggedRef.current = false;
        }, 50);
      }
      setIsTrackDragging(false);
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
    }
  };

  const handleTrackPointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    isTrackPointerDownRef.current = false;
    hasTrackDraggedRef.current = false;
    setIsTrackDragging(false);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
  };

  return (
    <div className="space-y-1.5" id={`selector-group-${id}`}>
      <label htmlFor={`btn-decrement-${id}`} className="text-xs font-semibold text-secondary block cursor-pointer">
        {label}
      </label>

      <div className="flex items-center gap-2">
        {/* Scrollable / Swipeable Sliding Track */}
        <div 
          ref={containerRef}
          onPointerDown={handleTrackPointerDown}
          onPointerMove={handleTrackPointerMove}
          onPointerUp={handleTrackPointerUp}
          onPointerCancel={handleTrackPointerCancel}
          className={`relative flex-1 flex items-center p-1 rounded-control bg-surface-subtle overflow-x-auto scrollbar-none select-none touch-pan-x ${
            isOverflowing 
              ? (isTrackDragging ? 'cursor-grabbing' : 'cursor-grab')
              : 'cursor-default'
          }`}
        >
          {/* Active sliding pill - Existing highlight div becomes draggable */}
          {matchedIndex >= 0 && pillGeometry && (
            <div
              ref={indicatorRef}
              onPointerDown={handlePillPointerDown}
              onPointerUp={handlePillPointerUp}
              onPointerCancel={handlePillPointerCancel}
              className={`absolute top-1 bottom-1 left-0 rounded-control bg-surface shadow-xs border border-border/50 z-20 touch-none select-none will-change-transform ${
                isPillDragging || instantPillSnap || prefersReducedMotion
                  ? isPillDragging
                    ? 'cursor-grabbing transition-none shadow-md'
                    : 'cursor-grab transition-none'
                  : 'cursor-grab transition-[transform,width] duration-200 ease-out'
              }`}
              style={{
                transform: `translate3d(${pillGeometry.left}px, 0, 0)`,
                width: `${pillGeometry.width}px`,
                ...(instantPillSnap || prefersReducedMotion ? { transition: 'none' } : {}),
              }}
            />
          )}

          {options.map((opt, idx) => {
            const isSelected = value === opt;
            const isDisabled = opt > max;
            return (
              <button
                key={opt}
                ref={el => { buttonRefs.current[idx] = el; }}
                type="button"
                id={`btn-${id}-${opt}`}
                disabled={isDisabled}
                aria-pressed={isSelected}
                onClick={(e) => {
                  if (hasTrackDraggedRef.current || isPillDragging || isDisabled) {
                    e.preventDefault();
                    e.stopPropagation();
                    return;
                  }
                  onChange(opt);
                }}
                className={`relative inline-flex items-center justify-center px-3 py-1.5 text-xs font-semibold rounded-control transition-colors whitespace-nowrap text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  isOverflowing ? 'shrink-0' : 'flex-1'
                } ${
                  isDisabled
                    ? 'opacity-30 cursor-not-allowed pointer-events-none z-10'
                    : isSelected 
                    ? 'z-30 pointer-events-none text-primary theme-text-primary' 
                    : 'z-30 cursor-pointer text-secondary theme-text-secondary hover:text-primary'
                }`}
              >
                {opt}{unitSuffix}
              </button>
            );
          })}
        </div>

        {/* Compact split-pill control for fine value adjustment */}
        <div 
          className="relative inline-flex items-center h-8 rounded-control overflow-hidden bg-surface-subtle shrink-0 select-none min-w-[4.25rem] text-xs font-semibold"
          id={`pill-fine-control-${id}`}
        >
          {/* Left half: -1 unit with continuous acceleration */}
          <button
            type="button"
            id={`btn-decrement-${id}`}
            onClick={() => handleButtonClick('dec')}
            onPointerDown={(e) => {
              if (e.button === 0) startHold('dec');
            }}
            onPointerUp={clearHoldTimers}
            onPointerLeave={clearHoldTimers}
            onPointerCancel={clearHoldTimers}
            disabled={value <= min}
            aria-label={`Diminuir ${label}`}
            className="w-1/2 h-full pl-2 pr-3.5 bg-surface-elevated hover:bg-surface-inset active:bg-surface-inset disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer flex items-center justify-start text-secondary hover:text-primary"
          >
            <Minus className="w-3 h-3 shrink-0" />
          </button>

          {/* Right half: +1 unit with continuous acceleration */}
          <button
            type="button"
            id={`btn-increment-${id}`}
            onClick={() => handleButtonClick('inc')}
            onPointerDown={(e) => {
              if (e.button === 0) startHold('inc');
            }}
            onPointerUp={clearHoldTimers}
            onPointerLeave={clearHoldTimers}
            onPointerCancel={clearHoldTimers}
            disabled={value >= max}
            aria-label={`Aumentar ${label}`}
            className="w-1/2 h-full pr-2 pl-3.5 bg-surface-inset hover:bg-surface-elevated active:bg-surface-elevated disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer flex items-center justify-end text-secondary hover:text-primary"
          >
            <Plus className="w-3 h-3 shrink-0" />
          </button>

          {/* Center exact value display */}
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none px-4">
            <span className="text-xs font-semibold text-secondary whitespace-nowrap">
              {value}{unitSuffix}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};

export const SimuladoView: React.FC<SimuladoViewProps> = ({
  questions,
  lastAnswers,
  onRecordSimuladoResult,
  onExit,
  isPaused = false,
  onActiveChange,
}) => {
  const [step, setStep] = useState<'setup' | 'active' | 'results'>('setup');
  
  // Config
  const [selectedSubject, setSelectedSubject] = useState<string>('all');
  const [questionCount, setQuestionCount] = useState<number>(10);
  const [timeLimitMinutes, setTimeLimitMinutes] = useState<number>(20);

  // Active Simulado State
  const [simuladoQuestions, setSimuladoQuestions] = useState<Question[]>([]);
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [userAnswers, setUserAnswers] = useState<Record<number, string>>({});
  const [flaggedQuestions, setFlaggedQuestions] = useState<Set<number>>(new Set());
  const [secondsRemaining, setSecondsRemaining] = useState<number>(0);
  const [totalSecondsSpent, setTotalSecondsSpent] = useState<number>(0);
  const [simuladoResult, setSimuladoResult] = useState<SimuladoResult | null>(null);
  const [revealedUnanswered, setRevealedUnanswered] = useState<Record<number, boolean>>({});
  const [showFinishConfirm, setShowFinishConfirm] = useState<boolean>(false);

  const userAnswersRef = useRef<Record<number, string>>(userAnswers);
  userAnswersRef.current = userAnswers;
  const totalSecondsSpentRef = useRef<number>(totalSecondsSpent);
  totalSecondsSpentRef.current = totalSecondsSpent;
  const simuladoQuestionsRef = useRef<Question[]>(simuladoQuestions);
  simuladoQuestionsRef.current = simuladoQuestions;
  const finishTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasFinishedRef = useRef<boolean>(false);

  useEffect(() => {
    return () => {
      if (finishTimeoutRef.current !== null) {
        clearTimeout(finishTimeoutRef.current);
        finishTimeoutRef.current = null;
      }
    };
  }, []);

  // Garante explicitamente que o modal de confirmação seja desmontado imediatamente caso o step mude
  useEffect(() => {
    if (step !== 'active') {
      setShowFinishConfirm(false);
    }
    onActiveChange?.(step === 'active');
    return () => {
      onActiveChange?.(false);
    };
  }, [step, onActiveChange]);

  // Sincroniza o cache de mídia por janela deslizante enquanto o simulado estiver ativo
  useEffect(() => {
    if (step === 'active' && simuladoQuestions.length > 0) {
      syncWindow(simuladoQuestions, currentIndex);
    }
  }, [step, simuladoQuestions, currentIndex]);

  // Deduplicate and filter out already answered questions
  const uniqueQuestions = useMemo(() => deduplicateQuestions(questions), [questions]);
  
  const unansweredQuestions = useMemo(() => {
    if (!lastAnswers || Object.keys(lastAnswers).length === 0) {
      return uniqueQuestions;
    }
    return uniqueQuestions.filter(q => !lastAnswers[q.sequence_id]);
  }, [uniqueQuestions, lastAnswers]);

  const subjects = useMemo(() => {
    return (Array.from(new Set(unansweredQuestions.map(q => q.metadata.subject))) as string[]).sort((a, b) =>
      a.localeCompare(b, 'pt-BR', { sensitivity: 'base' })
    );
  }, [unansweredQuestions]);

  const availableCount = useMemo(() => {
    return selectedSubject === 'all' 
      ? unansweredQuestions.length 
      : unansweredQuestions.filter(q => q.metadata.subject === selectedSubject).length;
  }, [unansweredQuestions, selectedSubject]);

  // Difficulty estimation based on time requirements
  const difficultyEstimation = useMemo(() => {
    const pool = selectedSubject === 'all' 
      ? unansweredQuestions 
      : unansweredQuestions.filter(q => q.metadata.subject === selectedSubject);

    const effectiveCount = Math.min(questionCount, pool.length);
    if (effectiveCount === 0) {
      return {
        status: 'no_questions' as const,
        message: 'Nenhuma questão não resolvida disponível para o filtro atual.',
      };
    }

    let missingCount = 0;
    let totalEstimatedSeconds = 0;
    let countWithData = 0;

    for (const q of pool) {
      const t = q.estimated_time_seconds || (q as any).estimated_time || (q as any).time_limit_seconds;
      if (typeof t === 'number' && t > 0) {
        totalEstimatedSeconds += t;
        countWithData++;
      } else {
        missingCount++;
      }
    }

    const missingPercentage = (missingCount / pool.length) * 100;

    // Strict rule: if missing data for > 10% of questions
    if (missingPercentage > 10) {
      return {
        status: 'insufficient_data' as const,
        message: 'A dificuldade não pôde ser estimada ou aferida com precisão por falta de dados.',
        missingPercentage: Math.round(missingPercentage),
      };
    }

    const avgSecondsPerQuestion = countWithData > 0 ? (totalEstimatedSeconds / countWithData) : 120;
    const expectedTotalSeconds = effectiveCount * avgSecondsPerQuestion;
    const chosenTotalSeconds = timeLimitMinutes * 60;

    // delta: percentage difference between chosen time and expected time
    const deltaPercent = ((chosenTotalSeconds - expectedTotalSeconds) / expectedTotalSeconds) * 100;

    let level: 'Muito Fácil' | 'Fácil' | 'Média' | 'Difícil' | 'Muito Difícil';
    let levelBadgeClass: string;

    if (deltaPercent > 25) {
      level = 'Muito Fácil';
      levelBadgeClass = 'bg-success-bg text-success border-success-border';
    } else if (deltaPercent >= 11) {
      level = 'Fácil';
      levelBadgeClass = 'bg-success-bg text-success border-success-border';
    } else if (deltaPercent >= -10) {
      level = 'Média';
      levelBadgeClass = 'bg-accent-subtle text-accent border-accent/30';
    } else if (deltaPercent >= -25) {
      level = 'Difícil';
      levelBadgeClass = 'bg-warning-bg text-warning border-warning-border';
    } else {
      level = 'Muito Difícil';
      levelBadgeClass = 'bg-danger-bg text-danger border-danger-border';
    }

    return {
      status: 'calculated' as const,
      level,
      levelBadgeClass,
      avgPerQuestionSecs: Math.round(avgSecondsPerQuestion),
      expectedMinutes: Math.max(1, Math.round(expectedTotalSeconds / 60)),
      deltaPercent: Math.round(deltaPercent),
    };
  }, [unansweredQuestions, selectedSubject, questionCount, timeLimitMinutes]);

  const handleStartSimulado = () => {
    let pool = unansweredQuestions;
    if (selectedSubject !== 'all') {
      pool = pool.filter(q => q.metadata.subject === selectedSubject);
    }
    
    const countToTake = Math.min(questionCount, pool.length);
    if (countToTake === 0) return;

    // Fisher-Yates unbiased shuffle
    const shuffledPool = [...pool];
    for (let i = shuffledPool.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = shuffledPool[i];
      shuffledPool[i] = shuffledPool[j];
      shuffledPool[j] = tmp;
    }
    const shuffled = shuffledPool.slice(0, countToTake);
    
    hasFinishedRef.current = false;
    setSimuladoQuestions(shuffled);
    setCurrentIndex(0);
    setUserAnswers({});
    setFlaggedQuestions(new Set());
    setSecondsRemaining(timeLimitMinutes * 60);
    setTotalSecondsSpent(0);
    setStep('active');
  };

  useEffect(() => {
    if (step !== 'active' || isPaused) return;

    let timer: NodeJS.Timeout | null = null;

    const startTimer = () => {
      if (timer) clearInterval(timer);
      timer = setInterval(() => {
        setSecondsRemaining(prev => {
          if (prev <= 1) {
            if (timer) {
              clearInterval(timer);
              timer = null;
            }
            return 0;
          }
          return prev - 1;
        });
        setTotalSecondsSpent(s => s + 1);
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
  }, [step, isPaused]);

  // Dedicated effect to finish exam when countdown hits 0 (never inside setSecondsRemaining updater)
  useEffect(() => {
    if (
      step === 'active' &&
      secondsRemaining === 0 &&
      simuladoQuestions.length > 0 &&
      !hasFinishedRef.current
    ) {
      try {
        finishSimulado();
      } catch (err) {
        console.error('Erro ao finalizar simulado por tempo esgotado:', err);
      }
    }
  }, [step, secondsRemaining, simuladoQuestions.length]);

  const toggleFlag = (seqId: number) => {
    setFlaggedQuestions(prev => {
      const next = new Set(prev);
      if (next.has(seqId)) next.delete(seqId);
      else next.add(seqId);
      return next;
    });
  };

  const finishSimulado = () => {
    if (hasFinishedRef.current) return;
    hasFinishedRef.current = true;

    // Garante que qualquer modal pendente seja explicitamente desmontado
    setShowFinishConfirm(false);

    const latestAnswers = userAnswersRef.current;
    const latestSecondsSpent = totalSecondsSpentRef.current;
    const questionsList = Array.isArray(simuladoQuestionsRef.current)
      ? simuladoQuestionsRef.current
      : [];

    try {
      let correct = 0;
      let wrong = 0;
      let unanswered = 0;
      const answerBreakdown: SimuladoResult['answers'] = {};

      for (const q of questionsList) {
        if (!q) continue;
        const seqId = q.sequence_id;
        const chosen = latestAnswers?.[seqId] || '';
        const deduced = q.resolution?.deduced_answer || '';

        if (!chosen) {
          unanswered++;
          answerBreakdown[seqId] = {
            selected: '',
            correct: deduced,
            is_correct: false,
          };
        } else {
          const isRight = deduced ? chosen === deduced : false;
          if (isRight) {
            correct++;
          } else {
            wrong++;
          }
          answerBreakdown[seqId] = {
            selected: chosen,
            correct: deduced,
            is_correct: isRight,
          };
        }
      }

      const totalQ = questionsList.length;
      const result: SimuladoResult = {
        id: 'sim_' + Date.now(),
        date: new Date().toISOString().split('T')[0],
        time_spent_seconds: typeof latestSecondsSpent === 'number' ? latestSecondsSpent : 0,
        time_limit_seconds: (timeLimitMinutes || 0) * 60,
        total_questions: totalQ,
        correct_count: correct,
        wrong_count: wrong,
        unanswered_count: unanswered,
        score_percentage: totalQ > 0 ? Math.round((correct / totalQ) * 100) : 0,
        answers: answerBreakdown,
      };

      setSimuladoResult(result);
      try {
        onRecordSimuladoResult(result);
      } catch (recErr) {
        console.error('Erro ao registrar resultado do simulado nas métricas:', recErr);
      }
      setStep('results');
    } catch (err) {
      console.error('Erro crítico ao finalizar simulado:', err);
      // Fallback defensivo para garantir que a interface sempre transicione com segurança
      const totalQ = questionsList.length;
      const fallbackResult: SimuladoResult = {
        id: 'sim_err_' + Date.now(),
        date: new Date().toISOString().split('T')[0],
        time_spent_seconds: latestSecondsSpent || 0,
        time_limit_seconds: (timeLimitMinutes || 0) * 60,
        total_questions: totalQ,
        correct_count: 0,
        wrong_count: 0,
        unanswered_count: totalQ,
        score_percentage: 0,
        answers: {},
      };
      setSimuladoResult(fallbackResult);
      setStep('results');
    }
  };

  const formatTime = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
  };

  // 1. SETUP STEP
  if (step === 'setup') {
    return (
      <div className="max-w-xl mx-auto py-6 space-y-5" id="simulado-setup-view">
        <div className="text-center space-y-1">
          <div className="w-12 h-12 theme-badge-accent rounded-card flex items-center justify-center mx-auto mb-2">
            <Timer className="w-6 h-6" />
          </div>
          <h2 className="text-xl font-semibold text-primary">
            Modo Simulado Cronometrado
          </h2>
          <p className="text-secondary text-xs mt-1">
            Questões inéditas não resolvidas, cronômetro regressivo e gabarito ao final.
          </p>
        </div>

        {unansweredQuestions.length === 0 ? (
          <div className="theme-card rounded-card p-6 text-center space-y-3 shadow-xs">
            <div className="w-10 h-10 rounded-pill bg-success-bg text-success mx-auto flex items-center justify-center">
              <CheckCircle className="w-5 h-5" />
            </div>
            <h3 className="font-semibold text-sm text-primary">
              Todas as questões do banco já foram resolvidas!
            </h3>
            <p className="text-xs text-muted max-w-md mx-auto leading-relaxed">
              O modo Simulado seleciona apenas questões inéditas. Você pode revisar as questões já feitas no Modo Prática, no Caderno de Erros ou reiniciar seu histórico nas configurações.
            </p>
            <div className="pt-2">
              <button
                type="button"
                onClick={onExit}
                className="bg-surface-subtle hover:bg-surface-hover text-primary px-4 py-2 rounded-control text-xs font-medium transition-colors cursor-pointer"
              >
                Voltar para o Modo Prática
              </button>
            </div>
          </div>
        ) : (
          <div className="theme-card rounded-card p-6 space-y-5 shadow-xs">
            {/* Subject selection */}
            <div className="space-y-1.5" id="simulado-subject-picker">
              <label htmlFor="select-subject" className="text-xs font-semibold text-secondary block">
                Disciplina / Área
              </label>
              <div className="relative flex items-center">
                <select
                  id="select-subject"
                  value={selectedSubject}
                  onChange={(e) => setSelectedSubject(e.target.value)}
                  className="w-full p-2.5 pr-9 appearance-none theme-input rounded-control text-xs font-medium cursor-pointer"
                >
                  <option value="all">
                    Todas as Disciplinas ({unansweredQuestions.length} questões disponíveis)
                  </option>
                  {subjects.map(s => (
                    <option key={s} value={s}>
                      {s} ({unansweredQuestions.filter(q => q.metadata.subject === s).length} questões)
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-4 h-4 text-secondary pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2" />
              </div>
            </div>

            {/* Question count with sliding selector & direct typing */}
            <SliderSelector
              id="question-count"
              label="Quantidade de questões"
              value={Math.min(questionCount, Math.max(1, availableCount))}
              options={[5, 10, 15, 20, 25, 30, 40, 50, 75, 100]}
              min={1}
              max={Math.max(1, availableCount)}
              onChange={(val) => setQuestionCount(val)}
            />

            {/* Time limit with sliding selector & direct typing */}
            <SliderSelector
              id="time-limit"
              label="Tempo limite (min)"
              value={timeLimitMinutes}
              options={[5, 10, 15, 20, 30, 45, 60, 90, 120, 180]}
              min={1}
              max={300}
              onChange={(val) => setTimeLimitMinutes(val)}
            />

            {/* Difficulty Tag Estimation */}
            {difficultyEstimation.status === 'calculated' && (
              <div className="p-3.5 rounded-control bg-surface-subtle space-y-1.5" id="difficulty-estimation-card">
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span className="text-secondary flex items-center gap-1.5">
                    <Gauge className="w-3.5 h-3.5 text-accent" />
                    <span>Dificuldade Estimada da Prova</span>
                  </span>
                  <span className={`px-2 py-0.5 rounded-control text-[11px] font-bold border ${difficultyEstimation.levelBadgeClass}`}>
                    {difficultyEstimation.level}
                  </span>
                </div>

                <p className="text-[11px] text-muted leading-relaxed">
                  Tempo estimado previsto: <strong>{difficultyEstimation.expectedMinutes} min</strong> para {Math.min(questionCount, availableCount)} questões.
                </p>
              </div>
            )}

            {difficultyEstimation.status === 'insufficient_data' && (
              <p className="text-xs text-secondary leading-relaxed py-1 text-center font-medium block w-full" id="difficulty-insufficient-data-msg">
                {difficultyEstimation.message}
              </p>
            )}

            {/* Start button */}
            {(() => {
              const effQuestions = Math.min(questionCount, Math.max(1, availableCount));
              const totalSecs = timeLimitMinutes * 60;
              const avgSecsPerQ = Math.round(totalSecs / (effQuestions || 1));

              return (
                <button
                  id="btn-start-simulado"
                  onClick={handleStartSimulado}
                  disabled={availableCount === 0}
                  className="w-full py-2.5 theme-btn-accent disabled:opacity-40 font-medium rounded-control text-xs sm:text-sm inline-flex items-center justify-center gap-2 leading-none cursor-pointer shadow-xs"
                >
                  <Play className="w-4 h-4 fill-current shrink-0 block" />
                  <span className="leading-none">Iniciar Simulado ({avgSecsPerQ}s/questão)</span>
                </button>
              );
            })()}
          </div>
        )}
      </div>
    );
  }

  // 2. ACTIVE EXAM STEP
  if (step === 'active') {
    const currentQ = simuladoQuestions[currentIndex];
    if (!currentQ) return null;

    const answeredCount = Object.keys(userAnswers).length;
    const isFlagged = flaggedQuestions.has(currentQ.sequence_id);

    return (
      <div className="max-w-4xl mx-auto space-y-4 py-2" id="simulado-active-view">
        {/* Header with Timer */}
        <div className="theme-card rounded-card p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-2 shadow-xs">
          <div className="flex items-center gap-2 sm:gap-3">
            <span className="font-semibold text-xs sm:text-sm text-primary">
              Questão {currentIndex + 1} de {simuladoQuestions.length}
            </span>
            <span className="text-xs text-muted hidden sm:inline">
              ({answeredCount} respondidas)
            </span>
          </div>

          <div className="flex items-center gap-2">
            <div className={`min-h-[36px] flex items-center gap-1.5 px-2.5 py-1 rounded-control font-mono tabular-nums text-xs font-semibold ${
              secondsRemaining < 180 
                ? 'bg-danger-bg text-danger border border-danger-border' 
                : 'bg-surface-subtle text-primary'
            }`}>
              <Timer className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{formatTime(secondsRemaining)}</span>
            </div>

            <button
              type="button"
              id="btn-finish-simulado"
              onClick={() => setShowFinishConfirm(true)}
              className="min-h-[36px] px-3 py-1 bg-danger hover:opacity-90 text-danger-contrast font-medium rounded-control text-xs transition-colors cursor-pointer"
            >
              Finalizar Prova
            </button>
          </div>
        </div>

        {/* In-App Confirmation Modal for Finishing Simulado */}
        <ConfirmModal
          isOpen={showFinishConfirm && step === 'active'}
          title="Finalizar Simulado?"
          message={`Você respondeu ${answeredCount} de ${simuladoQuestions.length} questões. Deseja encerrar e ver seu resultado detalhado?`}
          confirmLabel="Sim, Finalizar"
          cancelLabel="Continuar Prova"
          variant="danger"
          onCancel={() => setShowFinishConfirm(false)}
          onConfirm={() => {
            setShowFinishConfirm(false);
            if (finishTimeoutRef.current !== null) {
              clearTimeout(finishTimeoutRef.current);
            }
            finishTimeoutRef.current = setTimeout(() => {
              finishTimeoutRef.current = null;
              try {
                finishSimulado();
              } catch (err) {
                console.error('Erro na chamada de finishSimulado:', err);
              }
            }, 0);
          }}
        />

        {/* Quick Question Grid Navigator */}
        <div
          role="navigation"
          aria-label="Navegação rápida das questões do simulado"
          className="flex items-center gap-1.5 overflow-x-auto p-2 bg-surface-subtle rounded-card scrollbar-none"
        >
          {simuladoQuestions.map((q, idx) => {
            const hasAns = !!userAnswers[q.sequence_id];
            const isFlg = flaggedQuestions.has(q.sequence_id);
            const isCur = idx === currentIndex;

            return (
              <button
                type="button"
                key={q.sequence_id}
                id={`grid-btn-q-${idx + 1}`}
                onClick={() => setCurrentIndex(idx)}
                aria-current={isCur ? 'step' : undefined}
                aria-label={`Ir para questão ${idx + 1}${hasAns ? ', respondida' : ', não respondida'}${isFlg ? ', marcada para rever' : ''}`}
                className={`min-w-[36px] min-h-[36px] w-9 h-9 inline-flex items-center justify-center rounded-control text-xs font-semibold shrink-0 transition-colors relative border cursor-pointer ${
                  isCur
                    ? 'border-accent bg-accent text-accent-contrast'
                    : hasAns
                    ? 'border-success-border bg-success-bg text-success'
                    : 'border-transparent bg-surface text-secondary hover:bg-surface-hover hover:text-primary'
                }`}
              >
                {idx + 1}
                {isFlg && (
                  <span
                    aria-hidden="true"
                    className="w-2 h-2 bg-warning rounded-pill absolute top-0.5 right-0.5"
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Question Area */}
        <div className="theme-card rounded-card p-4 sm:p-8 space-y-5 shadow-xs">
          
          <div className="flex items-center justify-between gap-2 text-xs min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className="px-2 py-0.5 bg-accent-subtle text-accent font-medium rounded-control truncate shrink-0 max-w-[130px] sm:max-w-none">
                {currentQ.metadata.subject}
              </span>
              <span className="text-muted truncate min-w-0">
                {currentQ.metadata.exam_board} {currentQ.metadata.year}
              </span>
            </div>

            <button
              type="button"
              id="btn-flag-question"
              aria-pressed={isFlagged}
              onClick={() => toggleFlag(currentQ.sequence_id)}
              className={`px-2.5 py-1 rounded-control border flex items-center gap-1 text-xs transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
                isFlagged
                  ? 'bg-warning-bg border-warning-border text-warning font-medium'
                  : 'bg-surface-subtle hover:bg-surface-hover border-transparent text-muted hover:text-primary'
              }`}
            >
              <Flag className={`w-3 h-3 shrink-0 ${isFlagged ? 'fill-warning text-warning' : ''}`} aria-hidden="true" />
              <span>{isFlagged ? 'Marcada' : 'Marcar para rever'}</span>
            </button>
          </div>

          {currentQ.associated_context?.has_associated_context && (
            <div
              data-question-selectable="true"
              className="p-3.5 bg-surface-subtle rounded-control text-xs text-secondary max-h-36 overflow-y-auto leading-relaxed"
            >
              <span className="font-semibold text-primary block mb-1">
                {currentQ.associated_context.title || 'Texto de Apoio'}
              </span>
              <p className="whitespace-pre-line">{currentQ.associated_context.content}</p>
            </div>
          )}

          <div
            data-question-selectable="true"
            className="text-primary font-medium text-base leading-relaxed whitespace-pre-line"
          >
            {currentQ.stem.full_text}
          </div>

          {currentQ.media && currentQ.media.length > 0 && (
            <div className="space-y-3 py-1">
              {currentQ.media
                .filter((item) => {
                  if (!item?.url) return false;
                  for (const opt of currentQ.options || []) {
                    if (opt.media_url === item.url) return false;
                    if (opt.media?.some((m) => m.url === item.url)) return false;
                  }
                  return true;
                })
                .map((item, idx) => (
                  <div key={idx} className="rounded-control overflow-hidden bg-surface-subtle p-2 max-w-2xl mx-auto">
                    <QuestionMediaRenderer
                      url={item.url}
                      alt={item.alt_text}
                      type={item.type}
                    />
                    {item.alt_text && (
                      <p className="text-center text-xs text-muted mt-1.5 italic">{item.alt_text}</p>
                    )}
                  </div>
                ))}
            </div>
          )}

          <div className="space-y-2.5" data-question-selectable="true">
            {currentQ.options.map((opt) => {
              const isSelected = userAnswers[currentQ.sequence_id] === opt.letter;
              return (
                <button
                  key={opt.letter}
                  id={`opt-${opt.letter}`}
                  onClick={() => {
                    setUserAnswers(prev => ({ ...prev, [currentQ.sequence_id]: opt.letter }));
                  }}
                  className={`w-full flex items-start gap-3 p-3.5 rounded-control text-left cursor-pointer transition-all ${
                    isSelected
                      ? 'theme-option-selected font-medium shadow-xs'
                      : 'theme-option-default'
                  }`}
                >
                  <div
                    className={`w-6 h-6 rounded-control flex items-center justify-center font-bold text-xs shrink-0 ${
                      isSelected ? 'bg-accent text-accent-contrast' : 'bg-surface text-secondary'
                    }`}
                  >
                    {opt.letter}
                  </div>
                  <div className="flex-1 text-sm leading-relaxed pt-0.5 space-y-2">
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
                </button>
              );
            })}
          </div>

          {/* Navigation Controls */}
          <div className="flex items-center justify-between pt-2">
            <button
              id="btn-prev-question"
              onClick={() => setCurrentIndex(i => Math.max(0, i - 1))}
              disabled={currentIndex === 0}
              className="bg-surface-subtle hover:bg-surface-hover text-secondary flex items-center gap-1 px-3 py-1.5 disabled:opacity-30 rounded-control text-xs font-medium transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Anterior</span>
            </button>

            <button
              id="btn-next-question"
              onClick={() => setCurrentIndex(i => Math.min(simuladoQuestions.length - 1, i + 1))}
              disabled={currentIndex === simuladoQuestions.length - 1}
              className="theme-btn-accent flex items-center gap-1 px-4 py-1.5 disabled:opacity-30 rounded-control text-xs font-medium cursor-pointer"
            >
              <span>Próxima</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 3. RESULTS REPORT STEP
  if (step === 'results') {
    const safeResult: SimuladoResult = simuladoResult || {
      id: 'sim_safe_' + Date.now(),
      date: new Date().toISOString().split('T')[0],
      time_spent_seconds: totalSecondsSpent || 0,
      time_limit_seconds: (timeLimitMinutes || 0) * 60,
      total_questions: simuladoQuestions?.length || 0,
      correct_count: 0,
      wrong_count: 0,
      unanswered_count: simuladoQuestions?.length || 0,
      score_percentage: 0,
      answers: {},
    };

    const answersMap = safeResult.answers || {};
    const questionsList = Array.isArray(simuladoQuestions) ? simuladoQuestions : [];

    return (
      <div className="max-w-3xl mx-auto py-6 space-y-6" id="simulado-results-view">
        <div className="text-center space-y-2">
          <div className="w-14 h-14 bg-accent-subtle text-accent rounded-card flex items-center justify-center mx-auto">
            <Trophy className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-semibold text-primary">
            Resultado do Simulado
          </h2>
          <p className="text-muted text-xs sm:text-sm">
            Tempo gasto: {formatTime(safeResult.time_spent_seconds || 0)}
          </p>
        </div>

        {/* Score Stats */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-4 theme-card rounded-card text-center shadow-xs">
            <div className="text-2xl font-bold text-accent">
              {typeof safeResult.score_percentage === 'number' ? safeResult.score_percentage : 0}%
            </div>
            <div className="text-xs text-muted mt-0.5 font-medium">Taxa de Acerto</div>
          </div>
          <div className="p-4 theme-card rounded-card text-center shadow-xs">
            <div className="text-2xl font-bold text-success">
              {safeResult.correct_count ?? 0}
            </div>
            <div className="text-xs text-muted mt-0.5 font-medium">Acertos</div>
          </div>
          <div className="p-4 theme-card rounded-card text-center shadow-xs">
            <div className="text-2xl font-bold text-danger">
              {safeResult.wrong_count ?? Math.max(0, (safeResult.total_questions || 0) - (safeResult.correct_count || 0) - (safeResult.unanswered_count || 0))}
            </div>
            <div className="text-xs text-muted mt-0.5 font-medium">Erros</div>
          </div>
          <div className="p-4 theme-card rounded-card text-center shadow-xs">
            <div className="text-2xl font-bold text-secondary">
              {safeResult.unanswered_count ?? 0}
            </div>
            <div className="text-xs text-muted mt-0.5 font-medium">Em Branco</div>
          </div>
        </div>

        {/* Question Review List */}
        <div className="space-y-3">
          <h3 className="font-semibold text-sm text-primary">
            Revisão das Questões
          </h3>
          
          {questionsList.map((q, idx) => {
            if (!q) return null;
            const seqId = q.sequence_id ?? idx;
            const ans = answersMap[seqId] || {
              selected: userAnswers?.[seqId] || '',
              correct: q.resolution?.deduced_answer || '',
              is_correct: false,
            };
            const wasAnswered = Boolean(ans?.selected);
            const isCorrect = wasAnswered && Boolean(ans?.is_correct);
            const isRevealed = Boolean(revealedUnanswered?.[seqId]);
            const deducedAnswer = q.resolution?.deduced_answer || ans?.correct || 'N/D';
            const subjectText = q.metadata?.subject || 'Geral';
            const examBoardText = q.metadata?.exam_board || '';
            const stemText = q.stem?.full_text || 'Enunciado não disponível.';
            const pedagogicalExplanation =
              q.resolution?.pedagogical_explanation ||
              (q.resolution as any)?.explanation ||
              (q.resolution as any)?.cot_reasoning ||
              (q.resolution as any)?.comentario ||
              'Gabarito oficial confirmado.';

            const stemMedia = Array.isArray(q.media)
              ? q.media.filter((item) => {
                  if (!item?.url) return false;
                  for (const opt of q.options || []) {
                    if (opt.media_url === item.url) return false;
                    if (opt.media?.some((m) => m.url === item.url)) return false;
                  }
                  return true;
                })
              : [];
            const resolutionMedia = Array.isArray(q.resolution?.media)
              ? q.resolution.media.filter((item) => Boolean(item?.url))
              : [];

            return (
              <div
                key={seqId}
                className="theme-card rounded-card p-4 sm:p-5 space-y-3 shadow-xs"
              >
                <div className="flex flex-wrap items-center justify-between text-xs gap-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="font-semibold text-primary">Item #{idx + 1}</span>
                    <span className="text-muted">• {subjectText}</span>
                    {examBoardText && <span className="text-muted">• {examBoardText}</span>}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {wasAnswered ? (
                      isCorrect ? (
                        <span className="text-success flex items-center gap-1 font-semibold">
                          <CheckCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> Acertou (Alternativa {ans?.selected || '?'})
                        </span>
                      ) : (
                        <span className="text-danger flex items-center gap-1 font-semibold">
                          <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> Errou (Você marcou {ans?.selected || '?'} → Gabarito {deducedAnswer})
                        </span>
                      )
                    ) : (
                      <span className="text-muted bg-surface-subtle px-2 py-0.5 rounded-control text-xs font-medium flex items-center gap-1">
                        <HelpCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> Em Branco (Não respondida)
                      </span>
                    )}
                  </div>
                </div>

                {q.associated_context?.has_associated_context && q.associated_context?.content && (
                  <div
                    data-question-selectable="true"
                    className="p-3 bg-surface-subtle rounded-control border border-border/60 text-xs text-secondary leading-relaxed space-y-1"
                  >
                    <span className="font-semibold text-primary block">
                      {q.associated_context.title || 'Texto de Apoio'}
                    </span>
                    <div className="whitespace-pre-line">{q.associated_context.content}</div>
                  </div>
                )}

                <div
                  data-question-selectable="true"
                  className="text-xs sm:text-sm text-primary leading-relaxed"
                >
                  <MarkdownRenderer content={stemText} />
                </div>

                {stemMedia.length > 0 && (
                  <div className="space-y-2.5 pt-1">
                    {stemMedia.map((item, mIdx) => (
                      <div
                        key={mIdx}
                        className="rounded-control overflow-hidden bg-surface-subtle p-2 max-w-2xl mx-auto"
                      >
                        <QuestionMediaRenderer
                          url={item.url}
                          alt={item.alt_text}
                          type={item.type}
                          lazy={true}
                        />
                        {item.alt_text && (
                          <p className="text-center text-xs text-muted mt-1.5 italic">
                            {item.alt_text}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Commentary & Solution display */}
                {wasAnswered || isRevealed ? (
                  <div className="space-y-2.5 pt-1">
                    {!wasAnswered && (
                      <div className="text-xs font-semibold text-accent">
                        Gabarito Oficial: Alternativa {deducedAnswer}
                      </div>
                    )}
                    <div
                      data-question-selectable="true"
                      className="p-3 bg-surface-subtle rounded-control text-xs sm:text-sm text-secondary leading-relaxed space-y-1.5"
                    >
                      <strong className="font-semibold text-primary block">
                        Comentário pedagógico:
                      </strong>
                      <MarkdownRenderer content={pedagogicalExplanation} />
                    </div>
                    {resolutionMedia.length > 0 && (
                      <div className="space-y-2">
                        {resolutionMedia.map((item, rIdx) => (
                          <div
                            key={rIdx}
                            className="rounded-control overflow-hidden bg-surface-subtle p-2 max-w-2xl mx-auto"
                          >
                            <QuestionMediaRenderer
                              url={item.url}
                              alt={item.alt_text}
                              type={item.type}
                              lazy={true}
                            />
                            {item.alt_text && (
                              <p className="text-center text-xs text-muted mt-1.5 italic">
                                {item.alt_text}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => setRevealedUnanswered(prev => ({ ...prev, [seqId]: true }))}
                      aria-label={`Ver gabarito e comentário da questão ${idx + 1}`}
                      className="min-h-[36px] inline-flex items-center gap-1.5 text-xs text-accent hover:opacity-90 font-medium py-1.5 px-3 rounded-control bg-accent-subtle border border-accent/30 transition-colors cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Ver Gabarito e Comentário desta questão</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap justify-center gap-3 pt-2">
          <button
            type="button"
            onClick={() => setStep('setup')}
            className="min-h-[36px] bg-surface-subtle hover:bg-surface-hover text-primary px-4 py-2 font-medium rounded-control text-xs transition-colors cursor-pointer"
          >
            Fazer Outro Simulado
          </button>
          <button
            type="button"
            onClick={onExit}
            className="min-h-[36px] theme-btn-accent px-4 py-2 font-medium rounded-control text-xs transition-colors cursor-pointer"
          >
            Voltar para o Menu Geral
          </button>
        </div>
      </div>
    );
  }

  return null;
};
