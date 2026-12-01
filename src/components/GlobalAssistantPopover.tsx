import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { motion, AnimatePresence, useDragControls } from 'motion/react';
import {
  X,
  KeyRound,
  MessageSquareText,
  ScanSearch,
  Send,
  Mic,
  MicOff,
  Loader2,
  TrendingUp,
  CheckCircle2,
  AlertCircle,
  Volume2,
  Square,
  Activity,
  ShieldCheck,
  ChevronsUp,
  Paperclip,
  Trash2,
  Pencil,
  Info,
} from 'lucide-react';
import { Question, UserAnswerRecord, UserStatistics } from '../types/question';
import { GeminiIcon } from './icons/BrandIcons';
import { MarkdownRenderer } from './MarkdownRenderer';
import { DraggableModeSwitcher, SwitcherTabItem } from './DraggableModeSwitcher';
import { LiveSwitch } from './ui/LiveSwitch';
import {
  getAccumulatedTokens,
  syncQuatTokensFromThreads,
  LEARNING_IMPROVEMENT_TOKEN_GOAL,
  formatRelativeTime,
  formatMessageTimestampPrefix,
  generateLearningImprovementDiagnosis,
  getSavedLearningDiagnosis,
  LearningDiagnosisResult,
  runGlobalChat,
  extractFlatAnswers,
  getHighModelsQuotaState,
  setHighModelsEnabled,
  HighModelsQuotaState,
  HIGH_MODELS_DAILY_TOTAL_QUOTA,
  HIGH_GEMINI_MODEL_4_HYDROGEN,
  HIGH_GEMINI_MODEL_38,
  HIGH_GEMINI_MODEL_36,
  DEFAULT_GEMINI_MODEL,
  recordOrchestratorRuntimeError,
  generateDynamicStriveSuggestions,
  getCachedStriveSuggestions,
  StriveGeneratedGraph,
  extractGraphMarkersFromText,
  generateAndValidateStriveGraphSVG,
  sanitizeTextForSpeech,
  notifyQuatNativeAudioDialog,
  AIAttachmentPayload,
  mapToStudentFriendlyError,
  formatQuestionTRILine,
} from '../lib/aiOrchestrator';
import {
  getUnanalyzedQuestionThreads,
  getAllQuestionThreads,
  markQuestionThreadsAnalyzed,
  QuestionChatThreadRecord,
} from '../lib/questionChatStorage';
import { GeminiLiveTranscriber } from '../lib/geminiLiveTranscribe';
import { CURATED_LOADING_TIPS } from '../data/loadingTips';
import { trackTelemetryEvent } from '../lib/telemetry';

interface GlobalAssistantPopoverProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenBYOKModal: () => void;
  stats: UserStatistics;
  answers: Record<number, UserAnswerRecord[]> | UserAnswerRecord[];
  questions: Question[];
  currentQuestion?: Question | null;
  unansweredTimes?: Record<number, number>;
  lastViewedQuestionId?: number | null;
  pendingQuote?: { text: string; timestamp: number } | null;
  onConsumePendingQuote?: () => void;
}

function formatDurationMinSec(seconds?: number): string {
  const sec = Math.max(0, Math.round(Number(seconds) || 0));
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return s > 0 ? `${m}m ${s}s` : `${m}m`;
}

interface PendingAttachmentItem {
  id: string;
  name: string;
  mimeType: string;
  data: string;
  previewUrl?: string;
}

interface GlobalChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
  modelUsed?: string;
  generatedGraphs?: Record<string, StriveGeneratedGraph>;
}

const GLOBAL_CHAT_STORAGE_KEY = 'memoriz_global_chat_history_v1';
const ENEM_SECOND_DAY_START_MS = new Date('2026-11-15T13:00:00-03:00').getTime();

export const GlobalAssistantPopover: React.FC<GlobalAssistantPopoverProps> = ({
  isOpen,
  onClose,
  onOpenBYOKModal,
  stats,
  answers,
  questions,
  currentQuestion,
  unansweredTimes,
  lastViewedQuestionId,
  pendingQuote,
  onConsumePendingQuote,
}) => {
  const [activeTab, setActiveTab] = useState<'chat' | 'diagnosis' | 'improve'>('chat');
  const [accumulatedTokens, setAccumulatedTokens] = useState<number>(0);
  const [unanalyzedThreads, setUnanalyzedThreads] = useState<QuestionChatThreadRecord[]>([]);
  const [allThreads, setAllThreads] = useState<QuestionChatThreadRecord[]>([]);
  const [diagnosis, setDiagnosis] = useState<LearningDiagnosisResult | null>(() =>
    getSavedLearningDiagnosis()
  );
  const [isGeneratingDiagnosis, setIsGeneratingDiagnosis] = useState<boolean>(false);
  const [loadingTipIdx, setLoadingTipIdx] = useState<number>(0);

  // High-capacity models quota state (40 RPD: 20 x 3.8 Flash + 20 x 3.6 Flash, enabled by default until 0/40)
  const [highQuota, setHighQuota] = useState<HighModelsQuotaState>(() =>
    getHighModelsQuotaState()
  );
  const [isLiquidPopoverOpen, setIsLiquidPopoverOpen] = useState<boolean>(false);

  // Chat states
  const [chatMessages, setChatMessages] = useState<GlobalChatMessage[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const raw = localStorage.getItem(GLOBAL_CHAT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // Ignore
    }
    return [];
  });
  const [inputText, setInputText] = useState<string>('');
  const [quotedSelection, setQuotedSelection] = useState<string | null>(null);
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachmentItem[]>([]);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editingMessageText, setEditingMessageText] = useState<string>('');
  const [openInfoMessageId, setOpenInfoMessageId] = useState<string | null>(null);
  const [isConfirmingClearChat, setIsConfirmingClearChat] = useState<boolean>(false);
  const [isDraggingFiles, setIsDraggingFiles] = useState<boolean>(false);
  const [visibleChatCount, setVisibleChatCount] = useState<number>(30);
  const [isSendingChat, setIsSendingChat] = useState<boolean>(false);
  const [isListeningVoice, setIsListeningVoice] = useState<boolean>(false);
  const [rpmStatusNotice, setRpmStatusNotice] = useState<string | null>(null);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [striveSuggestions, setStriveSuggestions] = useState<string[]>(() =>
    getCachedStriveSuggestions(answers)
  );

  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const chatScrollContainerRef = useRef<HTMLDivElement | null>(null);
  const skipNextAutoScrollRef = useRef<boolean>(false);
  const transcriberRef = useRef<GeminiLiveTranscriber | null>(null);
  const confirmedTextRef = useRef<string>('');
  const liquidPopoverRef = useRef<HTMLDivElement | null>(null);
  const liquidPopoverMenuRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const chatInputRef = useRef<HTMLTextAreaElement | null>(null);
  const dragDepthRef = useRef<number>(0);
  const spokenAudioCacheRef = useRef<Map<string, { audioBase64: string; mimeType: string }>>(
    new Map()
  );
  const activeAudioElementRef = useRef<HTMLAudioElement | null>(null);
  const speakingAbortIdRef = useRef<string | null>(null);
  const dragControls = useDragControls();

  const stopVoiceListening = useCallback(() => {
    if (transcriberRef.current) {
      try {
        transcriberRef.current.stop();
      } catch {
        // Ignore
      }
      transcriberRef.current = null;
    }
    setIsListeningVoice(false);
  }, []);

  useEffect(() => {
    return () => {
      stopVoiceListening();
    };
  }, [stopVoiceListening]);

  // Smooth auto-scroll inside 2-line input textarea whenever text or voice dictation changes
  useEffect(() => {
    const el = chatInputRef.current;
    if (!el) return;
    if (typeof el.scrollTo === 'function') {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    } else {
      el.scrollTop = el.scrollHeight;
    }
  }, [inputText]);

  // Store quoted snippet in a compact chip when user clicks "Perguntar ao Strive" on a text selection
  useEffect(() => {
    if (!pendingQuote || !pendingQuote.text) return;
    setActiveTab('chat');
    const cleanQuote = pendingQuote.text.replace(/\s+/g, ' ').trim();
    if (cleanQuote) {
      setQuotedSelection(cleanQuote);
    }
    onConsumePendingQuote?.();
    const timer = window.setTimeout(() => {
      const el = chatInputRef.current;
      if (el) {
        el.focus();
      }
    }, 120);
    return () => window.clearTimeout(timer);
  }, [pendingQuote, onConsumePendingQuote]);

  // Dynamic header title accompanying the active tab + "• Enem" before 15/11/2026 13:00 BRT
  const baseTabTitle =
    activeTab === 'chat'
      ? 'Strive'
      : activeTab === 'diagnosis'
      ? 'Diagnóstico'
      : 'Melhore meu Aprendizado';
  const isPostEnemSecondDay = Date.now() >= ENEM_SECOND_DAY_START_MS;
  const headerTitle = isPostEnemSecondDay ? baseTabTitle : `${baseTabTitle} • Enem`;

  // Rotate curated ENEM tips every 3.8s while diagnosis is generating
  useEffect(() => {
    if (!isGeneratingDiagnosis || CURATED_LOADING_TIPS.length === 0) return;
    setLoadingTipIdx((prev) => (prev + 1) % CURATED_LOADING_TIPS.length);
    const interval = window.setInterval(() => {
      setLoadingTipIdx((prev) => (prev + 1) % CURATED_LOADING_TIPS.length);
    }, 3800);
    return () => window.clearInterval(interval);
  }, [isGeneratingDiagnosis]);

  const curtainDismissedByDragRef = useRef<boolean>(false);

  // Refresh token count, quota & unanalyzed question threads whenever popover opens
  useEffect(() => {
    if (!isOpen) {
      stopVoiceListening();
      setIsLiquidPopoverOpen(false);
      setEditingMessageId(null);
      setEditingMessageText('');
      setOpenInfoMessageId(null);
      setIsConfirmingClearChat(false);
      setIsDraggingFiles(false);
      dragDepthRef.current = 0;
      setVisibleChatCount(30);
      return;
    }

    curtainDismissedByDragRef.current = false;
    setDiagnosis(getSavedLearningDiagnosis());
    setHighQuota(getHighModelsQuotaState());

    getUnanalyzedQuestionThreads().then((unanalyzed) => {
      setUnanalyzedThreads(unanalyzed);
      setAccumulatedTokens(syncQuatTokensFromThreads(unanalyzed));
    });
    getAllQuestionThreads().then(setAllThreads);
  }, [isOpen]);

  // Carrega sugestões do cache local imediatamente e atualiza em segundo plano via Groq quando houver novas respostas
  useEffect(() => {
    setStriveSuggestions(getCachedStriveSuggestions(answers));
    if (!isOpen || chatMessages.length > 0) return;

    let cancelled = false;
    generateDynamicStriveSuggestions(answers, questions, stats)
      .then((fresh) => {
        if (!cancelled && Array.isArray(fresh) && fresh.length === 3) {
          setStriveSuggestions(fresh);
        }
      })
      .catch(() => {
        // Mantém sugestões do cache/fallback silenciosamente
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, chatMessages.length, answers, questions, stats.total_answered]);

  // Close liquid popover on click outside
  useEffect(() => {
    if (!isLiquidPopoverOpen) return;
    const handlePointerDownOutside = (e: MouseEvent) => {
      if (
        liquidPopoverRef.current &&
        !liquidPopoverRef.current.contains(e.target as Node) &&
        (!liquidPopoverMenuRef.current || !liquidPopoverMenuRef.current.contains(e.target as Node))
      ) {
        setIsLiquidPopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDownOutside);
    return () => document.removeEventListener('mousedown', handlePointerDownOutside);
  }, [isLiquidPopoverOpen]);

  // Close message info popover or clear chat confirmation on click outside
  useEffect(() => {
    if (!openInfoMessageId && !isConfirmingClearChat) return;
    const handlePointerDownOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (openInfoMessageId && !target?.closest('[data-msg-info-area="true"]')) {
        setOpenInfoMessageId(null);
      }
      if (isConfirmingClearChat && !target?.closest('[data-clear-chat-area="true"]')) {
        setIsConfirmingClearChat(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDownOutside);
    return () => document.removeEventListener('mousedown', handlePointerDownOutside);
  }, [openInfoMessageId, isConfirmingClearChat]);

  // Close full-screen panel with Escape key in capture phase (priority: Graph Modal -> Liquid Popover -> Info Popover -> Editing Message -> Strive)
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (
          typeof document !== 'undefined' &&
          document.querySelector('[data-strive-graph-modal="true"]')
        ) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        if (isLiquidPopoverOpen) {
          setIsLiquidPopoverOpen(false);
        } else if (openInfoMessageId) {
          setOpenInfoMessageId(null);
        } else if (isConfirmingClearChat) {
          setIsConfirmingClearChat(false);
        } else if (editingMessageId) {
          setEditingMessageId(null);
          setEditingMessageText('');
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [isOpen, isLiquidPopoverOpen, editingMessageId, onClose]);

  const inFlightGraphKeysRef = useRef<Set<string>>(new Set());

  // Processa em segundo plano marcadores [[GRAFICO: ...]] nas respostas do Strive sem travar o chat
  useEffect(() => {
    if (isSendingChat) return;
    for (const msg of chatMessages) {
      if (msg.role !== 'assistant' || !msg.content) continue;
      const markers = extractGraphMarkersFromText(msg.content);
      if (markers.length === 0) continue;

      for (const marker of markers) {
        const existing = msg.generatedGraphs?.[marker.key];
        if (existing && existing.status === 'ready' && existing.svg) continue;

        const flightId = `${msg.id}::${marker.key}`;
        if (inFlightGraphKeysRef.current.has(flightId)) continue;
        inFlightGraphKeysRef.current.add(flightId);

        generateAndValidateStriveGraphSVG({
          title: marker.title,
          description: marker.description,
          contextSummary: msg.content.slice(0, 600),
        })
          .then((svg) => {
            setChatMessages((prev) =>
              prev.map((item) =>
                item.id === msg.id
                  ? {
                      ...item,
                      generatedGraphs: {
                        ...(item.generatedGraphs || {}),
                        [marker.key]: {
                          key: marker.key,
                          title: marker.title,
                          description: marker.description,
                          svg,
                          status: 'ready',
                        },
                      },
                    }
                  : item
              )
            );
          })
          .catch(() => {
            inFlightGraphKeysRef.current.delete(flightId);
          });
      }
    }
  }, [chatMessages, isSendingChat]);

  // Persist global chat history (up to 120 messages so "Carregar anteriores" can page beyond the initial 30)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      localStorage.setItem(GLOBAL_CHAT_STORAGE_KEY, JSON.stringify(chatMessages.slice(-120)));
    } catch {
      // Ignore
    }
  }, [chatMessages]);

  const displayedChatMessages = useMemo(
    () => chatMessages.slice(-visibleChatCount),
    [chatMessages, visibleChatCount]
  );
  const hiddenEarlierMessagesCount = Math.max(0, chatMessages.length - displayedChatMessages.length);

  // Scroll leve em 2 estágios: posiciona instantaneamente ('auto') até ~10 mensagens antes da última
  // e realiza a rolagem suave ('smooth') apenas nas últimas ~10 mensagens até o final
  useEffect(() => {
    if (!isOpen || activeTab !== 'chat') return;
    if (skipNextAutoScrollRef.current) {
      skipNextAutoScrollRef.current = false;
      return;
    }

    const container = chatScrollContainerRef.current;
    if (!container) {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      return;
    }

    const msgNodes = container.querySelectorAll<HTMLElement>('[data-chat-msg-item="true"]');
    if (msgNodes.length > 10) {
      const anchorNode = msgNodes[msgNodes.length - 10];
      if (anchorNode) {
        const targetAnchorTop = Math.max(0, anchorNode.offsetTop - 24);
        if (container.scrollTop < targetAnchorTop) {
          container.scrollTo({ top: targetAnchorTop, behavior: 'auto' });
        }
      }
    }

    const rafId = window.requestAnimationFrame(() => {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    });

    return () => window.cancelAnimationFrame(rafId);
  }, [chatMessages.length, isSendingChat, isOpen, activeTab]);

  const formatChatBubbleTimestamp = (timestampMs: number): string => {
    const safeTs =
      typeof timestampMs === 'number' && Number.isFinite(timestampMs) && timestampMs > 0
        ? timestampMs
        : Date.now();
    const d = new Date(safeTs);
    const now = new Date();
    const hh = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    const isSameDay =
      d.getDate() === now.getDate() &&
      d.getMonth() === now.getMonth() &&
      d.getFullYear() === now.getFullYear();
    if (isSameDay) {
      return `${formatRelativeTime(safeTs)} • ${hh}:${min}`;
    }
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    return `${dd}/${mm} • ${hh}:${min}`;
  };

  const questionMap = useMemo(() => {
    const map = new Map<number, Question>();
    for (const q of questions) {
      map.set(q.sequence_id, q);
    }
    return map;
  }, [questions]);

  const statsSummary = useMemo(() => {
    const accuracy =
      stats.total_answered > 0
        ? Math.round((stats.total_correct / stats.total_answered) * 100)
        : 0;
    return `Total de questões resolvidas: ${stats.total_answered} | Acertos: ${stats.total_correct} (${accuracy}% de aproveitamento) | Ofensiva atual: ${stats.streak_days} dias | XP acumulado: ${stats.xp_points} XP.`;
  }, [stats]);

  const formatGroupedQuestionLine = useCallback(
    (qId: number, attemptsDesc: UserAnswerRecord[]): string => {
      const q = questionMap.get(qId);
      const subj = q?.metadata?.subject || 'Geral';
      const topics = q?.metadata?.topics?.slice(0, 3).join(', ') || 'Geral';
      const triLine = formatQuestionTRILine(q);
      const triSegment = triLine ? ` • ${triLine}` : '';

      // Ordem cronológica das tentativas na questão para leitura clara da evolução
      const attemptsChronological = [...attemptsDesc].sort(
        (a, b) => (a.timestamp || 0) - (b.timestamp || 0)
      );
      const distinctLetters = new Set<string>();
      const attemptSummaries = attemptsChronological.map((ans) => {
        if (ans.selected_letter) {
          distinctLetters.add(ans.selected_letter);
        }
        const dtStr = ans.timestamp
          ? new Date(ans.timestamp).toLocaleString('pt-BR', {
              day: '2-digit',
              month: '2-digit',
              hour: '2-digit',
              minute: '2-digit',
            })
          : 'recente';
        const statusStr = ans.is_correct ? 'ACERTOU' : 'ERROU';
        const letterStr = ans.selected_letter ? `marcou ${ans.selected_letter}` : 'sem letra';
        const timeStr = formatDurationMinSec(ans.time_spent_seconds);
        return `[${dtStr}: ${statusStr}, ${letterStr}, tempo ${timeStr}]`;
      });

      // Comentários de bastidor e tipos de distrator apenas uma única vez por letra distinta marcada
      const distinctBackstageNotes: string[] = [];
      for (const letter of distinctLetters) {
        const opt = q?.options?.find((o) => o.letter === letter);
        if (!opt) continue;
        const parts: string[] = [];
        if (opt.distractor_type?.trim()) {
          parts.push(`Distrator: ${opt.distractor_type.trim()}`);
        }
        if (opt.why_wrong_or_right?.trim()) {
          parts.push(`Bastidor: ${opt.why_wrong_or_right.trim()}`);
        }
        if (parts.length > 0) {
          distinctBackstageNotes.push(`Opção ${letter} (${parts.join(' | ')})`);
        }
      }

      const backstageSegment =
        distinctBackstageNotes.length > 0
          ? ` | Bastidores das opções marcadas: ${distinctBackstageNotes.join('; ')}`
          : '';

      return `- Questão #${qId} [${subj} • ${topics}${triSegment}]: Tentativas (${attemptsChronological.length}): ${attemptSummaries.join(' -> ')}${backstageSegment}`;
    },
    [questionMap]
  );

  const groupedRecentQuestions = useMemo(() => {
    const flatAnswers: UserAnswerRecord[] = extractFlatAnswers<UserAnswerRecord>(answers);
    const byQuestion = new Map<number, UserAnswerRecord[]>();
    for (const ans of flatAnswers) {
      if (typeof ans?.question_id !== 'number') continue;
      const list = byQuestion.get(ans.question_id);
      if (list) {
        list.push(ans);
      } else {
        byQuestion.set(ans.question_id, [ans]);
      }
    }

    const groups = Array.from(byQuestion.entries()).map(([questionId, list]) => {
      const sortedDesc = [...list].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
      const latestTs = sortedDesc[0]?.timestamp || 0;
      return { questionId, attemptsDesc: sortedDesc, latestTs };
    });

    groups.sort((a, b) => b.latestTs - a.latestTs);
    return groups;
  }, [answers]);

  const viewingContextSummary = useMemo(() => {
    const parts: string[] = [];
    const currentId = currentQuestion?.sequence_id ?? null;

    if (currentId !== null) {
      const currentElapsed = Number(unansweredTimes?.[currentId] || 0);
      if (currentElapsed > 0) {
        parts.push(
          `Tempo já decorrido na questão atual (#${currentId}): ${formatDurationMinSec(currentElapsed)}`
        );
      }
    }

    if (
      typeof lastViewedQuestionId === 'number' &&
      lastViewedQuestionId !== currentId
    ) {
      const lastQ = questionMap.get(lastViewedQuestionId);
      const lastSubj = lastQ?.metadata?.subject || 'Geral';
      const lastTopics = lastQ?.metadata?.topics?.slice(0, 2).join(', ') || 'Geral';
      const lastTime = Number(unansweredTimes?.[lastViewedQuestionId] || 0);
      const timeNote = lastTime > 0 ? `, tempo visualizado: ${formatDurationMinSec(lastTime)}` : '';
      parts.push(
        `Última questão vista antes da atual: #${lastViewedQuestionId} [${lastSubj} • ${lastTopics}${timeNote}]`
      );
    }

    if (unansweredTimes) {
      const answeredIds = new Set<number>(groupedRecentQuestions.map((g) => g.questionId));
      const viewedOnlyEntries = Object.entries(unansweredTimes)
        .map(([k, v]) => ({ qId: Number(k), sec: Number(v || 0) }))
        .filter(
          (item) =>
            Number.isFinite(item.qId) &&
            item.sec > 5 &&
            !answeredIds.has(item.qId) &&
            item.qId !== currentId
        )
        .sort((a, b) => b.sec - a.sec)
        .slice(0, 5);

      if (viewedOnlyEntries.length > 0) {
        const compactViewed = viewedOnlyEntries
          .map((item) => {
            const q = questionMap.get(item.qId);
            const subj = q?.metadata?.subject || 'Geral';
            return `#${item.qId} (${subj}, ${formatDurationMinSec(item.sec)})`;
          })
          .join(', ');
        parts.push(`Questões recentes apenas visualizadas sem resposta (>5s): ${compactViewed}`);
      }
    }

    return parts.join('\n');
  }, [currentQuestion?.sequence_id, unansweredTimes, lastViewedQuestionId, questionMap, groupedRecentQuestions]);

  // Build recent activity summary with grouped attempts by question_id (up to 8 most recently answered questions)
  const recentActivitySummary = useMemo(() => {
    if (!isOpen) return '';
    try {
      const lines: string[] = [];

      const top8Groups = groupedRecentQuestions.slice(0, 8);
      if (top8Groups.length > 0) {
        lines.push('Questões respondidas recentemente (agrupadas por questão):');
        for (const group of top8Groups) {
          lines.push(formatGroupedQuestionLine(group.questionId, group.attemptsDesc));
        }
      }

      if (viewingContextSummary) {
        lines.push(viewingContextSummary);
      }

      if (allThreads.length > 0) {
        lines.push('\nDúvidas socráticas recentes nas questões:');
        for (const t of allThreads.slice(0, 5)) {
          const lastInt = t.interactions[t.interactions.length - 1];
          if (lastInt) {
            const relTime = formatRelativeTime(t.updatedAt || Date.now());
            lines.push(
              `- Questão #${t.question_id} (${t.subject}, ${relTime}): Aluno disse "${lastInt.studentTranscript.slice(0, 120)}" | Lacunas: ${(t.blockingTags || []).join(', ') || 'N/A'}`
            );
          }
        }
      }

      return lines.join('\n');
    } catch (err) {
      console.warn('[GlobalAssistantPopover] Erro ao extrair histórico recente:', err);
      return '';
    }
  }, [groupedRecentQuestions, formatGroupedQuestionLine, viewingContextSummary, allThreads, isOpen]);

  // Controle de delta na conversa do Strive: rastreia o que já foi enviado nesta sessão
  const sentDeltaStateRef = useRef<{
    initialized: boolean;
    lastSentQuestionId: number | null;
    lastSentAnswerTs: number;
    lastSentViewsSignature: string;
    lastSentStatsSummary: string;
    lastSentDiagnosisTs: number;
  }>({
    initialized: false,
    lastSentQuestionId: null,
    lastSentAnswerTs: 0,
    lastSentViewsSignature: '',
    lastSentStatsSummary: '',
    lastSentDiagnosisTs: 0,
  });

  useEffect(() => {
    if (chatMessages.length === 0) {
      sentDeltaStateRef.current = {
        initialized: false,
        lastSentQuestionId: null,
        lastSentAnswerTs: 0,
        lastSentViewsSignature: '',
        lastSentStatsSummary: '',
        lastSentDiagnosisTs: 0,
      };
    }
  }, [chatMessages.length]);

  const computeAndAdvanceContextDelta = useCallback(
    (forceFullContext = false): string => {
      const prev = sentDeltaStateRef.current;
      const isInitialTurn = !prev.initialized || forceFullContext;

      const currentQId = currentQuestion?.sequence_id ?? null;
      const maxAnswerTs = groupedRecentQuestions[0]?.latestTs || 0;
      const diagTs = diagnosis?.generatedAt || 0;
      const currentQElapsed =
        currentQId !== null ? Math.floor(Number(unansweredTimes?.[currentQId] || 0) / 10) * 10 : 0;
      const viewsSignature = `${lastViewedQuestionId ?? 'none'}|${currentQId ?? 'none'}:${currentQElapsed}|${viewingContextSummary}`;

      const deltaSections: string[] = [];

      if (isInitialTurn || statsSummary !== prev.lastSentStatsSummary) {
        deltaSections.push(`Resumo geral: ${statsSummary}`);
      }

      if (currentQuestion && (isInitialTurn || currentQId !== prev.lastSentQuestionId)) {
        const optsWithBackstage = (currentQuestion.options || [])
          .map((o) => {
            const backstageParts: string[] = [];
            if (o.distractor_type?.trim()) {
              backstageParts.push(`Tipo de distrator: ${o.distractor_type.trim()}`);
            }
            if (o.why_wrong_or_right?.trim()) {
              backstageParts.push(`Comentário de bastidor: ${o.why_wrong_or_right.trim()}`);
            }
            const suffix =
              backstageParts.length > 0 ? ` [Bastidor IA: ${backstageParts.join(' | ')}]` : '';
            return `${o.letter}) ${o.text}${suffix}`;
          })
          .join('\n');
        const triLine = formatQuestionTRILine(currentQuestion);
        const ctxSupport =
          currentQuestion.associated_context?.has_associated_context &&
          currentQuestion.associated_context?.content
            ? `Texto de Apoio: ${currentQuestion.associated_context.content.slice(0, 600)}\n`
            : '';
        const elapsedSec = Number(unansweredTimes?.[currentQuestion.sequence_id] || 0);
        const elapsedLine =
          elapsedSec > 0 ? `Tempo já gasto nesta questão: ${formatDurationMinSec(elapsedSec)}\n` : '';
        deltaSections.push(
          `Questão atual aberta na tela (#${currentQuestion.sequence_id} - ${currentQuestion.metadata.subject} • ${(currentQuestion.metadata.topics || []).join(', ') || 'Geral'}):\n${triLine ? `${triLine}\n` : ''}${elapsedLine}${ctxSupport}Enunciado: ${currentQuestion.stem.full_text}\nAlternativas e Bastidores:\n${optsWithBackstage}\nGabarito interno: Alternativa ${currentQuestion.resolution.deduced_answer}.`
        );
      }

      if (isInitialTurn) {
        const top8 = groupedRecentQuestions.slice(0, 8);
        if (top8.length > 0) {
          deltaSections.push(
            `Questões respondidas recentemente (agrupadas por questão):\n${top8
              .map((g) => formatGroupedQuestionLine(g.questionId, g.attemptsDesc))
              .join('\n')}`
          );
        }
      } else if (maxAnswerTs > prev.lastSentAnswerTs) {
        const updatedGroups = groupedRecentQuestions
          .filter((g) => g.latestTs > prev.lastSentAnswerTs)
          .slice(0, 8);
        if (updatedGroups.length > 0) {
          deltaSections.push(
            `Novas tentativas registradas:\n${updatedGroups
              .map((g) => formatGroupedQuestionLine(g.questionId, g.attemptsDesc))
              .join('\n')}`
          );
        }
      }

      if (viewingContextSummary && (isInitialTurn || viewsSignature !== prev.lastSentViewsSignature)) {
        deltaSections.push(viewingContextSummary);
      }

      if (diagnosis && (isInitialTurn || diagTs !== prev.lastSentDiagnosisTs)) {
        deltaSections.push(
          `Último diagnóstico (${formatRelativeTime(diagnosis.generatedAt)}): ${diagnosis.summary} | Prioridades: ${diagnosis.priorityList
            .map((p) => `${p.topic} (${p.subject})`)
            .join(', ')}`
        );
      }

      sentDeltaStateRef.current = {
        initialized: true,
        lastSentQuestionId: currentQId,
        lastSentAnswerTs: maxAnswerTs,
        lastSentViewsSignature: viewsSignature,
        lastSentStatsSummary: statsSummary,
        lastSentDiagnosisTs: diagTs,
      };

      if (deltaSections.length === 0) return '';
      return `<contexto_estudo_delta>\n${deltaSections.join('\n\n')}\n</contexto_estudo_delta>`;
    },
    [
      currentQuestion,
      groupedRecentQuestions,
      diagnosis,
      unansweredTimes,
      lastViewedQuestionId,
      viewingContextSummary,
      statsSummary,
      formatGroupedQuestionLine,
    ]
  );

  const processedDataMB = useMemo(() => {
    try {
      let totalBytes = 0;
      const measure = (val: unknown) => {
        if (!val) return 0;
        const str = typeof val === 'string' ? val : JSON.stringify(val);
        return typeof Blob !== 'undefined' ? new Blob([str]).size : str.length * 2;
      };
      totalBytes += measure(answers);
      totalBytes += measure(allThreads);
      totalBytes += measure(chatMessages);
      totalBytes += measure(diagnosis);
      if (typeof window !== 'undefined') {
        try {
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k && k.startsWith('memoriz_')) {
              const v = localStorage.getItem(k);
              if (v) totalBytes += k.length + v.length;
            }
          }
        } catch {
          // Ignore storage access errors
        }
      }
      return (totalBytes / (1024 * 1024)).toFixed(2);
    } catch {
      return '0.00';
    }
  }, [answers, allThreads, chatMessages, diagnosis]);

  const tokenProgressPercent = Math.min(
    100,
    Math.round((accumulatedTokens / LEARNING_IMPROVEMENT_TOKEN_GOAL) * 100)
  );
  const hasReachedTokenGoal = accumulatedTokens >= LEARNING_IMPROVEMENT_TOKEN_GOAL;
  const hasUnanalyzedInteractions = unanalyzedThreads.length > 0;
  const canHighlightLearningImprovement = hasReachedTokenGoal && hasUnanalyzedInteractions;

  const liquidPercent = Math.min(
    100,
    Math.max(0, Math.round((highQuota.remainingTotal / HIGH_MODELS_DAILY_TOTAL_QUOTA) * 100))
  );
  const isQuotaExhausted = highQuota.remainingTotal <= 0;
  const isHighModelEffective = highQuota.enabled && !isQuotaExhausted;

  // Determine the expected primary model name for live status guarantee
  const expectedActiveModelName = isHighModelEffective
    ? HIGH_GEMINI_MODEL_4_HYDROGEN
    : DEFAULT_GEMINI_MODEL;

  // Guaranteed live status text that ALWAYS includes the active model name
  const liveStatusWithModel = useMemo(() => {
    if (!isSendingChat && !isGeneratingDiagnosis) return null;
    if (rpmStatusNotice && rpmStatusNotice.trim().length > 0) {
      return rpmStatusNotice;
    }
    return `Conectando ao ${expectedActiveModelName}...`;
  }, [isSendingChat, isGeneratingDiagnosis, rpmStatusNotice, expectedActiveModelName]);

  const handleToggleHighModels = (nextChecked: boolean) => {
    if (highQuota.remainingTotal <= 0) return;
    const updated = setHighModelsEnabled(nextChecked);
    setHighQuota(updated);
  };

  // Handle "Melhore meu Aprendizado" click
  const handleImproveMyLearning = async () => {
    setErrorBanner(null);
    setIsGeneratingDiagnosis(true);
    setActiveTab('diagnosis');
    setRpmStatusNotice(`Conectando ao ${expectedActiveModelName}...`);

    try {
      const threadsToAnalyze =
        unanalyzedThreads.length > 0 ? unanalyzedThreads : allThreads.slice(0, 6);

      const unanalyzedSummaries = threadsToAnalyze.map((t) => ({
        questionId: t.question_id,
        subject: t.subject,
        tags: t.tags || [],
        blockingTags: t.blockingTags || [],
        studentTranscripts: (t.interactions || []).map((i) => i.studentTranscript),
        aiReasonings: (t.interactions || []).map((i) => i.aiInternalReasoning),
        updatedAt: t.updatedAt || Date.now(),
      }));

      const result = await generateLearningImprovementDiagnosis({
        unanalyzedSummaries,
        recentAnswersSummary: `${statsSummary}\n${recentActivitySummary}`,
        onStatusChange: (status) => {
          setRpmStatusNotice(status);
          setHighQuota(getHighModelsQuotaState());
        },
      });

      if (threadsToAnalyze.length > 0) {
        await markQuestionThreadsAnalyzed(threadsToAnalyze.map((t) => t.question_id));
      }

      setDiagnosis(result);
      setHighQuota(getHighModelsQuotaState());
      const remainingUnanalyzed = await getUnanalyzedQuestionThreads();
      setUnanalyzedThreads(remainingUnanalyzed);
      setAccumulatedTokens(syncQuatTokensFromThreads(remainingUnanalyzed));
    } catch (err: any) {
      const friendly = mapToStudentFriendlyError(
        err?.message || 'Não foi possível gerar o diagnóstico agora.'
      );
      setErrorBanner(friendly.displayText);
      setHighQuota(getHighModelsQuotaState());
    } finally {
      setIsGeneratingDiagnosis(false);
      setRpmStatusNotice(null);
    }
  };

  const processAttachedFiles = async (filesInput: FileList | File[]) => {
    const files: File[] = Array.from(filesInput || []);
    if (files.length === 0) return;

    const loadedItems: PendingAttachmentItem[] = [];
    for (const file of files) {
      if (!file.type.startsWith('image/') && !file.type.startsWith('audio/')) {
        continue;
      }
      try {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(reader.error || new Error('Erro ao ler arquivo'));
          reader.readAsDataURL(file);
        });
        const base64Data = dataUrl.replace(/^data:[^;]+;base64,/i, '').trim();
        if (!base64Data) continue;
        loadedItems.push({
          id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          name: file.name || (file.type.startsWith('image/') ? 'imagem.jpg' : 'audio.mp3'),
          mimeType: file.type || 'application/octet-stream',
          data: base64Data,
          previewUrl: file.type.startsWith('image/') ? dataUrl : undefined,
        });
      } catch {
        // Ignore unreadable file
      }
    }

    if (loadedItems.length > 0) {
      setPendingAttachments((prev) => [...prev, ...loadedItems].slice(0, 6));
    }
  };

  const handleSelectAttachments = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const files: File[] = Array.from(fileList);
    e.target.value = '';
    await processAttachedFiles(files);
  };

  const handleRemoveAttachment = (id: string) => {
    setPendingAttachments((prev) => prev.filter((item) => item.id !== id));
  };

  const hasFilesInDataTransfer = (dt: React.DragEvent['dataTransfer'] | null): boolean => {
    if (!dt) return false;
    if (dt.types && Array.from(dt.types).includes('Files')) return true;
    return Boolean(dt.files && dt.files.length > 0);
  };

  const handleChatDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (!hasFilesInDataTransfer(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    if (!isDraggingFiles) {
      setIsDraggingFiles(true);
    }
  };

  const handleChatDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!hasFilesInDataTransfer(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
    if (!isDraggingFiles) {
      setIsDraggingFiles(true);
    }
  };

  const handleChatDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!hasFilesInDataTransfer(e.dataTransfer) && !isDraggingFiles) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDraggingFiles(false);
    }
  };

  const handleChatDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsDraggingFiles(false);
    if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
      await processAttachedFiles(e.dataTransfer.files);
    }
  };

  const handlePasteAttachment = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const clipboardData = e.clipboardData;
    if (!clipboardData) return;

    const pastedFiles: File[] = [];
    if (clipboardData.files && clipboardData.files.length > 0) {
      for (let i = 0; i < clipboardData.files.length; i++) {
        const file = clipboardData.files[i];
        if (file && (file.type.startsWith('image/') || file.type.startsWith('audio/'))) {
          pastedFiles.push(file);
        }
      }
    }
    if (pastedFiles.length === 0 && clipboardData.items && clipboardData.items.length > 0) {
      for (let i = 0; i < clipboardData.items.length; i++) {
        const item = clipboardData.items[i];
        if (
          item &&
          item.kind === 'file' &&
          (item.type.startsWith('image/') || item.type.startsWith('audio/'))
        ) {
          const f = item.getAsFile();
          if (f) pastedFiles.push(f);
        }
      }
    }

    if (pastedFiles.length > 0) {
      await processAttachedFiles(pastedFiles);
    }
  };

  const handleClearAllChat = () => {
    if (speakingMessageId) {
      stopActiveSpeechPlayback();
      setSpeakingMessageId(null);
    }
    spokenAudioCacheRef.current.clear();
    setEditingMessageId(null);
    setEditingMessageText('');
    setOpenInfoMessageId(null);
    setIsConfirmingClearChat(false);
    setVisibleChatCount(30);
    sentDeltaStateRef.current = {
      initialized: false,
      lastSentQuestionId: null,
      lastSentAnswerTs: 0,
      lastSentViewsSignature: '',
      lastSentStatsSummary: '',
      lastSentDiagnosisTs: 0,
    };
    setChatMessages([]);
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem(GLOBAL_CHAT_STORAGE_KEY);
      } catch {
        // Ignore
      }
    }
  };

  const handleStartEditMessage = (msg: GlobalChatMessage) => {
    if (msg.role !== 'user') return;
    setEditingMessageId(msg.id);
    setEditingMessageText(msg.content);
  };

  const handleCancelEditMessage = () => {
    setEditingMessageId(null);
    setEditingMessageText('');
  };

  const handleSaveEditedMessage = async (msgId: string) => {
    if (isSendingChat) return;
    const trimmedText = editingMessageText.trim();
    if (!trimmedText) return;

    const targetIdx = chatMessages.findIndex((m) => m.id === msgId && m.role === 'user');
    if (targetIdx === -1) return;

    if (isListeningVoice || transcriberRef.current) {
      stopVoiceListening();
    }

    if (speakingMessageId) {
      stopActiveSpeechPlayback();
      setSpeakingMessageId(null);
    }

    for (let i = targetIdx; i < chatMessages.length; i++) {
      spokenAudioCacheRef.current.delete(chatMessages[i].id);
    }

    const previousMessages = chatMessages;
    const nowMs = Date.now();
    const editedUserMsg: GlobalChatMessage = {
      ...chatMessages[targetIdx],
      content: trimmedText,
      timestamp: nowMs,
    };

    const updatedHistory = [...chatMessages.slice(0, targetIdx), editedUserMsg];
    setChatMessages(updatedHistory);
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(GLOBAL_CHAT_STORAGE_KEY, JSON.stringify(updatedHistory.slice(-120)));
      } catch {
        // Ignore
      }
    }
    setEditingMessageId(null);
    setEditingMessageText('');
    setIsSendingChat(true);
    setErrorBanner(null);
    setIsLiquidPopoverOpen(false);

    const currentQuota = getHighModelsQuotaState();
    const boostForThisMessage = currentQuota.enabled && currentQuota.remainingTotal > 0;
    const initialModelForThisMessage = boostForThisMessage
      ? HIGH_GEMINI_MODEL_4_HYDROGEN
      : DEFAULT_GEMINI_MODEL;

    setRpmStatusNotice(`Conectando ao ${initialModelForThisMessage}...`);

    const conversationHistory = updatedHistory.map((msg) => ({
      role: msg.role,
      timestamp: msg.timestamp,
      content: `${formatMessageTimestampPrefix(msg.timestamp, nowMs)} \n${msg.content}`,
    }));

    const streamingMsgId = `msg_${nowMs}_a`;

    const contextDelta = computeAndAdvanceContextDelta(targetIdx === 0);

    try {
      void trackTelemetryEvent('strive_used', 'Edição de mensagem no Strive');
      const { reply, modelUsed } = await runGlobalChat({
        chatHistory: conversationHistory,
        userMessage: trimmedText,
        recentActivitySummary,
        statsSummary,
        currentQuestion,
        latestDiagnosis: diagnosis,
        contextDelta,
        isBoostActive: boostForThisMessage,
        onStatusChange: (status) => {
          setRpmStatusNotice(status);
          setHighQuota(getHighModelsQuotaState());
        },
        onStreamChunk: (accumulatedText, _delta, activeModel) => {
          const cleanPartial = accumulatedText
            .replace(/^\[Horário da mensagem:[^\]]*\]\s*/i, '')
            .replace(/\s*—\s*/g, ', ')
            .trimStart();
          if (!cleanPartial) return;
          setChatMessages((prev) => {
            const idx = prev.findIndex((m) => m.id === streamingMsgId);
            if (idx === -1) {
              return [
                ...prev,
                {
                  id: streamingMsgId,
                  role: 'assistant',
                  content: cleanPartial,
                  timestamp: Date.now(),
                  modelUsed: activeModel,
                },
              ];
            }
            const next = [...prev];
            next[idx] = {
              ...next[idx],
              content: cleanPartial,
              modelUsed: activeModel,
            };
            return next;
          });
        },
      });

      const detectedMarkers = extractGraphMarkersFromText(reply);
      const initialGraphs: Record<string, StriveGeneratedGraph> | undefined =
        detectedMarkers.length > 0
          ? Object.fromEntries(
              detectedMarkers.map((m) => [
                m.key,
                {
                  key: m.key,
                  title: m.title,
                  description: m.description,
                  svg: '',
                  status: 'loading' as const,
                },
              ])
            )
          : undefined;

      const assistantMsg: GlobalChatMessage = {
        id: streamingMsgId,
        role: 'assistant',
        content: reply,
        timestamp: Date.now(),
        modelUsed,
        ...(initialGraphs ? { generatedGraphs: initialGraphs } : {}),
      };

      setChatMessages((prev) => {
        const idx = prev.findIndex((m) => m.id === streamingMsgId);
        if (idx === -1) {
          return [...prev, assistantMsg];
        }
        const next = [...prev];
        next[idx] = assistantMsg;
        return next;
      });
      setAccumulatedTokens(getAccumulatedTokens());
      setHighQuota(getHighModelsQuotaState());
    } catch (err: any) {
      setChatMessages(previousMessages);
      const friendly = mapToStudentFriendlyError(
        err?.message || 'Erro ao conversar com o assistente global.'
      );
      setErrorBanner(friendly.displayText);
      setHighQuota(getHighModelsQuotaState());
    } finally {
      setIsSendingChat(false);
      setRpmStatusNotice(null);
    }
  };

  // Handle sending a message in Global Chat
  const handleSendChatMessage = async (e?: React.FormEvent, customMessage?: string) => {
    if (e) e.preventDefault();
    const rawMessage = (customMessage ?? inputText).trim();
    const activeQuote = customMessage ? null : quotedSelection;
    const attachmentsSnapshot = customMessage ? [] : [...pendingAttachments];
    if ((!rawMessage && !activeQuote && attachmentsSnapshot.length === 0) || isSendingChat) return;

    if (isListeningVoice || transcriberRef.current) {
      stopVoiceListening();
    }

    const attachmentMetaSuffix =
      attachmentsSnapshot.length > 0
        ? attachmentsSnapshot.map((a) => `[Anexo: ${a.name}]`).join(' ')
        : '';
    const quoteBlock = activeQuote ? `> “${activeQuote}”` : '';
    const userQuestionText =
      rawMessage || (activeQuote ? 'Explique este trecho selecionado.' : '');
    const displayUserContent = [quoteBlock, userQuestionText, attachmentMetaSuffix]
      .filter(Boolean)
      .join('\n\n');
    const promptForModel = activeQuote
      ? `Trecho citado pelo aluno:\n"${activeQuote}"\n\nPergunta do aluno: ${
          rawMessage || 'Explique este trecho selecionado de forma clara no contexto da questão atual.'
        }`
      : rawMessage || 'Analise o arquivo enviado em relação aos meus estudos.';

    const nowMs = Date.now();
    const userMsg: GlobalChatMessage = {
      id: `msg_${nowMs}_u`,
      role: 'user',
      content: displayUserContent,
      timestamp: nowMs,
    };

    const updatedHistory = [...chatMessages, userMsg];
    setChatMessages(updatedHistory);
    confirmedTextRef.current = '';
    setInputText('');
    if (!customMessage) {
      setPendingAttachments([]);
      setQuotedSelection(null);
    }
    setIsSendingChat(true);
    setErrorBanner(null);
    setIsLiquidPopoverOpen(false);
    void trackTelemetryEvent('strive_used', promptForModel.slice(0, 80));

    const currentQuota = getHighModelsQuotaState();
    const boostForThisMessage = currentQuota.enabled && currentQuota.remainingTotal > 0;
    const initialModelForThisMessage = boostForThisMessage
      ? HIGH_GEMINI_MODEL_4_HYDROGEN
      : DEFAULT_GEMINI_MODEL;

    setRpmStatusNotice(`Conectando ao ${initialModelForThisMessage}...`);

    const conversationHistory = updatedHistory.map((msg) => ({
      role: msg.role,
      timestamp: msg.timestamp,
      content: `${formatMessageTimestampPrefix(msg.timestamp, nowMs)} \n${msg.content}`,
    }));

    const apiAttachments: AIAttachmentPayload[] | undefined =
      attachmentsSnapshot.length > 0
        ? attachmentsSnapshot.map((a) => ({
            mimeType: a.mimeType,
            data: a.data,
            name: a.name,
          }))
        : undefined;

    const streamingMsgId = `msg_${nowMs}_a`;

    const contextDelta = computeAndAdvanceContextDelta(chatMessages.length === 0);

    try {
      const { reply, modelUsed } = await runGlobalChat({
        chatHistory: conversationHistory,
        userMessage: promptForModel,
        attachments: apiAttachments,
        recentActivitySummary,
        statsSummary,
        currentQuestion,
        latestDiagnosis: diagnosis,
        contextDelta,
        isBoostActive: boostForThisMessage,
        onStatusChange: (status) => {
          setRpmStatusNotice(status);
          setHighQuota(getHighModelsQuotaState());
        },
        onStreamChunk: (accumulatedText, _delta, activeModel) => {
          const cleanPartial = accumulatedText
            .replace(/^\[Horário da mensagem:[^\]]*\]\s*/i, '')
            .replace(/\s*—\s*/g, ', ')
            .trimStart();
          if (!cleanPartial) return;
          setChatMessages((prev) => {
            const idx = prev.findIndex((m) => m.id === streamingMsgId);
            if (idx === -1) {
              return [
                ...prev,
                {
                  id: streamingMsgId,
                  role: 'assistant',
                  content: cleanPartial,
                  timestamp: Date.now(),
                  modelUsed: activeModel,
                },
              ];
            }
            const next = [...prev];
            next[idx] = {
              ...next[idx],
              content: cleanPartial,
              modelUsed: activeModel,
            };
            return next;
          });
        },
      });

      const detectedMarkers = extractGraphMarkersFromText(reply);
      const initialGraphs: Record<string, StriveGeneratedGraph> | undefined =
        detectedMarkers.length > 0
          ? Object.fromEntries(
              detectedMarkers.map((m) => [
                m.key,
                {
                  key: m.key,
                  title: m.title,
                  description: m.description,
                  svg: '',
                  status: 'loading' as const,
                },
              ])
            )
          : undefined;

      const assistantMsg: GlobalChatMessage = {
        id: streamingMsgId,
        role: 'assistant',
        content: reply,
        timestamp: Date.now(),
        modelUsed,
        ...(initialGraphs ? { generatedGraphs: initialGraphs } : {}),
      };

      setChatMessages((prev) => {
        const idx = prev.findIndex((m) => m.id === streamingMsgId);
        if (idx === -1) {
          return [...prev, assistantMsg];
        }
        const next = [...prev];
        next[idx] = assistantMsg;
        return next;
      });
      setAccumulatedTokens(getAccumulatedTokens());
      setHighQuota(getHighModelsQuotaState());
    } catch (err: any) {
      setChatMessages(chatMessages);
      setInputText(rawMessage);
      if (!customMessage && activeQuote) {
        setQuotedSelection(activeQuote);
      }
      if (!customMessage && attachmentsSnapshot.length > 0) {
        setPendingAttachments(attachmentsSnapshot);
      }
      const friendly = mapToStudentFriendlyError(
        err?.message || 'Erro ao conversar com o assistente global.'
      );
      setErrorBanner(friendly.displayText);
      setHighQuota(getHighModelsQuotaState());
    } finally {
      setIsSendingChat(false);
      setRpmStatusNotice(null);
    }
  };

  const joinCleanSpeech = (baseText: string, newSegment: string): string => {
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
  };

  // Voice Dictation 100% via Gemini Live API (models/gemini-3.8-live)
  const handleToggleVoiceInput = async () => {
    if (isListeningVoice || transcriberRef.current) {
      stopVoiceListening();
      return;
    }

    setErrorBanner(null);
    confirmedTextRef.current = inputText.trim();
    setIsListeningVoice(true);

    const transcriber = new GeminiLiveTranscriber({
      onTranscriptDelta: (liveDelta) => {
        setInputText(joinCleanSpeech(confirmedTextRef.current, liveDelta));
      },
      onTurnCommitted: (committed) => {
        confirmedTextRef.current = joinCleanSpeech(confirmedTextRef.current, committed);
        setInputText(confirmedTextRef.current);
      },
      onError: (msg) => {
        stopVoiceListening();
        recordOrchestratorRuntimeError(`[GeminiLiveTranscribe Error] ${msg}`);
        const friendly = mapToStudentFriendlyError(msg);
        setErrorBanner(friendly.displayText);
      },
      onClose: () => {
        transcriberRef.current = null;
        setIsListeningVoice(false);
      },
    });

    transcriberRef.current = transcriber;

    try {
      await transcriber.start();
    } catch (startErr: any) {
      if (transcriberRef.current === transcriber) {
        transcriberRef.current = null;
      }
      setIsListeningVoice(false);
      const rawErr = String(startErr?.name || startErr?.message || '').toLowerCase();
      if (
        rawErr.includes('notallowed') ||
        rawErr.includes('not-allowed') ||
        rawErr.includes('permission') ||
        rawErr.includes('denied') ||
        rawErr.includes('security')
      ) {
        setErrorBanner(
          'Permissão do microfone negada ou bloqueada pelo navegador. Libere o acesso ou digite sua mensagem.'
        );
      } else {
        const friendly = mapToStudentFriendlyError(
          startErr?.message || 'Não foi possível iniciar a transcrição via Gemini Live API.'
        );
        setErrorBanner(friendly.displayText);
      }
      recordOrchestratorRuntimeError(
        `[GeminiLiveTranscribe Start Exception] ${startErr?.message || String(startErr)}`,
        startErr?.stack
      );
    }
  };

  const stopActiveSpeechPlayback = () => {
    speakingAbortIdRef.current = null;
    if (activeAudioElementRef.current) {
      try {
        activeAudioElementRef.current.pause();
        activeAudioElementRef.current.currentTime = 0;
      } catch {
        // Ignore
      }
      activeAudioElementRef.current = null;
    }
  };

  const handleSpeakMessage = async (msg: GlobalChatMessage) => {
    if (typeof window === 'undefined') return;
    if (speakingMessageId === msg.id) {
      stopActiveSpeechPlayback();
      setSpeakingMessageId(null);
      return;
    }

    stopActiveSpeechPlayback();
    speakingAbortIdRef.current = msg.id;
    setSpeakingMessageId(msg.id);

    const cleanSpeechText = sanitizeTextForSpeech(msg.content);
    if (!cleanSpeechText) {
      speakingAbortIdRef.current = null;
      setSpeakingMessageId(null);
      return;
    }

    const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
    let cachedAudio = spokenAudioCacheRef.current.get(msg.id);

    if (!cachedAudio) {
      if (!isOnline) {
        speakingAbortIdRef.current = null;
        setSpeakingMessageId(null);
        const offlineErr = 'Sem conexão com a internet para sintetizar a voz via Gemini Live API.';
        const friendly = mapToStudentFriendlyError(offlineErr);
        setErrorBanner(friendly.displayText);
        return;
      }

      const res = await notifyQuatNativeAudioDialog({
        action: 'speak',
        textToSpeak: cleanSpeechText,
      });

      if (speakingAbortIdRef.current !== msg.id) return;

      if (res.error || !res.audioBase64) {
        speakingAbortIdRef.current = null;
        setSpeakingMessageId(null);
        const realErr =
          res.error || 'Falha ao gerar áudio na Gemini Live API (nenhum dado de áudio retornado).';
        const friendly = mapToStudentFriendlyError(
          `${realErr}${res.attempts ? ` | attempts=${JSON.stringify(res.attempts)}` : ''}`
        );
        setErrorBanner(friendly.displayText);
        return;
      }

      cachedAudio = {
        audioBase64: res.audioBase64,
        mimeType: res.mimeType || 'audio/wav',
      };
      spokenAudioCacheRef.current.set(msg.id, cachedAudio);
    }

    if (speakingAbortIdRef.current !== msg.id) return;

    try {
      const audio = new Audio(
        `data:${cachedAudio.mimeType || 'audio/wav'};base64,${cachedAudio.audioBase64}`
      );
      activeAudioElementRef.current = audio;
      audio.onended = () => {
        if (speakingAbortIdRef.current === msg.id) {
          speakingAbortIdRef.current = null;
          activeAudioElementRef.current = null;
          setSpeakingMessageId(null);
        }
      };
      audio.onerror = () => {
        if (speakingAbortIdRef.current === msg.id) {
          speakingAbortIdRef.current = null;
          activeAudioElementRef.current = null;
          setSpeakingMessageId(null);
          const mediaErr = 'Erro ao reproduzir o fluxo de áudio retornado pela Gemini Live API.';
          const friendly = mapToStudentFriendlyError(mediaErr);
          setErrorBanner(friendly.displayText);
        }
      };
      await audio.play();
    } catch (playErr: any) {
      speakingAbortIdRef.current = null;
      activeAudioElementRef.current = null;
      setSpeakingMessageId(null);
      const errMsg = `Não foi possível reproduzir o áudio da Live API: ${
        playErr?.message || String(playErr)
      }`;
      const friendly = mapToStudentFriendlyError(errMsg);
      setErrorBanner(friendly.displayText);
    }
  };

  // Reused DraggableModeSwitcher tabs (Zero duplicate tab-switcher code)
  const switcherTabs: SwitcherTabItem[] = useMemo(
    () => [
      { id: 'chat', label: 'Modo Strive', icon: MessageSquareText },
      { id: 'diagnosis', label: 'Diagnóstico', icon: Activity, badgeDot: Boolean(diagnosis) },
      {
        id: 'improve',
        label: 'Melhore meu Aprendizado',
        icon: TrendingUp,
        badgeDot: canHighlightLearningImprovement,
      },
    ],
    [diagnosis, canHighlightLearningImprovement]
  );

  return (
    <>
      <AnimatePresence>
        {isOpen && (
          <motion.div
            key="global-assistant-curtain"
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', stiffness: 320, damping: 32 }}
            drag="y"
            dragControls={dragControls}
            dragListener={false}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 1.5 }}
            onDrag={(_e, info) => {
              if (
                !curtainDismissedByDragRef.current &&
                typeof window !== 'undefined' &&
                info.offset.y * 1.5 >= window.innerHeight * 0.6
              ) {
                curtainDismissedByDragRef.current = true;
                onClose();
              }
            }}
            onDragEnd={(_e, info) => {
              if (curtainDismissedByDragRef.current) return;
              if (info.offset.y > 110 || info.velocity.y > 450) {
                curtainDismissedByDragRef.current = true;
                onClose();
              }
            }}
            className="fixed inset-0 z-50 w-screen h-[100dvh] flex flex-col bg-canvas overflow-hidden"
          >
            {/* Smart Header with Mobile Drag-to-Close & Reused DraggableModeSwitcher */}
            <header
              onPointerDown={(e) => {
                if (!(e.target as HTMLElement).closest('button, [data-no-curtain-drag="true"]')) {
                  dragControls.start(e);
                }
              }}
              className="w-full bg-surface border-b border-border shrink-0 shadow-2xs touch-none select-none cursor-grab active:cursor-grabbing overflow-y-auto"
              style={{ scrollbarGutter: 'stable' }}
            >
              <div className="max-w-4xl mx-auto w-full px-4 pt-2 pb-2.5 space-y-2">
                {/* Subtle drag handle indicator on mobile */}
                <div className="w-10 h-1 rounded-full bg-border mx-auto sm:hidden" />

                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-xl bg-surface border border-border flex items-center justify-center shrink-0 shadow-2xs">
                      <GeminiIcon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <h2 className="text-sm sm:text-base font-bold text-primary theme-text-primary truncate">
                        {headerTitle}
                      </h2>
                      <p className="text-[11px] text-muted truncate">
                        {activeTab === 'improve'
                          ? `${processedDataMB} MB de dados processados`
                          : `${stats.total_answered} questões resolvidas`}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {activeTab === 'chat' && chatMessages.length > 0 && (
                      <div data-clear-chat-area="true" className="flex items-center gap-1">
                        {isConfirmingClearChat ? (
                          <div className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-surface-elevated border border-border text-xs">
                            <span className="text-secondary text-[11px]">Apagar tudo?</span>
                            <button
                              type="button"
                              onClick={handleClearAllChat}
                              disabled={isSendingChat}
                              className="px-2 py-0.5 rounded-md bg-danger-bg text-danger hover:opacity-90 font-semibold text-[11px] transition-opacity cursor-pointer disabled:opacity-40"
                            >
                              Confirmar
                            </button>
                            <button
                              type="button"
                              onClick={() => setIsConfirmingClearChat(false)}
                              className="px-1.5 py-0.5 rounded-md text-muted hover:text-primary text-[11px] transition-colors cursor-pointer"
                            >
                              Cancelar
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setIsConfirmingClearChat(true)}
                            disabled={isSendingChat}
                            title="Apagar histórico do chat"
                            aria-label="Limpar chat"
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-surface hover:bg-surface-hover text-secondary hover:text-danger border border-border text-xs font-medium transition-colors cursor-pointer disabled:opacity-40"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">Limpar chat</span>
                          </button>
                        )}
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenBYOKModal();
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-surface hover:bg-surface-hover text-secondary hover:text-primary border border-border text-xs font-medium transition-colors cursor-pointer"
                      aria-label="Chaves de acesso gratuitas (Google e Groq)"
                    >
                      <KeyRound className="w-3.5 h-3.5 text-accent" />
                      <span className="hidden sm:inline">Chaves de Acesso</span>
                    </button>

                    <button
                      type="button"
                      onClick={onClose}
                      className="p-1.5 rounded-lg text-muted hover:text-primary hover:bg-surface-hover transition-colors cursor-pointer"
                      aria-label="Fechar"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Reused DraggableModeSwitcher with identical pointer drag physics & sliding pill */}
                <div data-no-curtain-drag="true" className="w-full">
                  <DraggableModeSwitcher
                    currentMode={activeTab}
                    onSelectMode={(mode) => setActiveTab(mode as 'chat' | 'diagnosis' | 'improve')}
                    tabs={switcherTabs}
                  />
                </div>
              </div>
            </header>

            {/* Error Banner */}
            {errorBanner && (
              <div className="w-full bg-danger-bg border-b border-border text-danger text-xs px-4 py-2 shrink-0">
                <div className="max-w-4xl mx-auto flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{errorBanner}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setErrorBanner(null)}
                    className="p-1 hover:opacity-75 cursor-pointer"
                    aria-label="Fechar aviso"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* TAB 1: MODO STRIVE (ÁREA MÁXIMA DEDICADA AO CHAT GERAL COM ALINHAMENTO EXATO) */}
            {activeTab === 'chat' && (
              <div
                onDragEnter={handleChatDragEnter}
                onDragOver={handleChatDragOver}
                onDragLeave={handleChatDragLeave}
                onDrop={handleChatDrop}
                className="relative flex-1 flex flex-col min-h-0 overflow-hidden"
              >
                {isDraggingFiles && (
                  <div className="absolute inset-3 z-40 rounded-2xl bg-surface/90 border-2 border-dashed border-accent text-primary flex flex-col items-center justify-center gap-2 pointer-events-none select-none shadow-sm">
                    <Paperclip className="w-6 h-6 text-accent" />
                    <span className="text-xs sm:text-sm font-semibold text-primary">
                      Solte a imagem ou arquivo aqui para anexar
                    </span>
                  </div>
                )}

                <div
                  ref={chatScrollContainerRef}
                  className="flex-1 overflow-y-auto"
                  style={{ scrollbarGutter: 'stable' }}
                >
                  <div className="max-w-4xl mx-auto w-full px-4 py-4 sm:py-6 space-y-4">
                    {hiddenEarlierMessagesCount > 0 && (
                      <div className="flex justify-center">
                        <button
                          type="button"
                          onClick={() => {
                            skipNextAutoScrollRef.current = true;
                            setVisibleChatCount((prev) => prev + 30);
                          }}
                          className="px-3 py-1.5 rounded-xl bg-surface hover:bg-surface-hover text-secondary hover:text-primary border border-border text-xs font-medium transition-colors cursor-pointer shadow-2xs"
                        >
                          Carregar anteriores ({hiddenEarlierMessagesCount})
                        </button>
                      </div>
                    )}
                    {chatMessages.length === 0 ? (
                      <div className="w-[calc(100%-6rem)] sm:w-[calc(100%-7rem)] p-5 sm:p-6 rounded-2xl bg-surface border border-border space-y-3.5 shadow-xs">
                        <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-primary">
                          <span>Bem-vindo ao Modo Strive!</span>
                        </div>
                        <p className="text-xs sm:text-sm text-secondary leading-relaxed">
                          Estou acompanhando seu histórico em tempo real ({stats.total_answered} questões resolvidas). Pergunte sobre estratégias de tempo para Matemática e Ciências da Natureza, revisão rápida de fórmulas ou converse comigo para organizar seus estudos.
                        </p>
                        <div className="flex flex-wrap gap-2 pt-1">
                          {striveSuggestions.map((suggestion, idx) => (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => handleSendChatMessage(undefined, suggestion)}
                              className="text-left text-xs px-3 py-2 rounded-xl bg-surface-subtle hover:bg-surface-hover text-primary border border-border transition-colors cursor-pointer"
                            >
                              “{suggestion}”
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : (
                      displayedChatMessages.map((msg) => {
                        const isEditingThisMessage =
                          msg.role === 'user' && editingMessageId === msg.id;

                        return (
                          <div
                            key={msg.id}
                            data-chat-msg-item="true"
                            className={`group flex flex-col w-full ${
                              msg.role === 'user' ? 'items-end' : 'items-start'
                            }`}
                          >
                            <div
                              className={`rounded-2xl text-xs sm:text-sm leading-relaxed shadow-xs ${
                                msg.role === 'user'
                                  ? `${
                                      isEditingThisMessage
                                        ? 'w-full p-4 sm:p-5 space-y-2'
                                        : 'w-fit px-4 py-2.5 sm:px-4 sm:py-3'
                                    } max-w-[calc(100%-6rem)] sm:max-w-[calc(100%-7rem)] bg-accent text-accent-contrast`
                                  : 'w-[calc(100%-6rem)] sm:w-[calc(100%-7rem)] p-4 sm:p-5 space-y-2 bg-surface text-primary border border-border'
                              }`}
                            >
                              {msg.role === 'user' ? (
                                isEditingThisMessage ? (
                                  <div className="space-y-2.5">
                                    <textarea
                                      value={editingMessageText}
                                      onChange={(e) => setEditingMessageText(e.target.value)}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Escape') {
                                          e.preventDefault();
                                          e.stopPropagation();
                                          handleCancelEditMessage();
                                        } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                                          e.preventDefault();
                                          e.stopPropagation();
                                          handleSaveEditedMessage(msg.id);
                                        }
                                      }}
                                      rows={3}
                                      autoFocus
                                      aria-label="Editar mensagem"
                                      className="w-full p-2.5 rounded-xl bg-surface text-primary border border-border text-xs sm:text-sm leading-relaxed focus:outline-none focus:border-accent resize-y"
                                    />
                                    <div className="flex items-center justify-end gap-2">
                                      <button
                                        type="button"
                                        onClick={handleCancelEditMessage}
                                        className="px-2.5 py-1 rounded-lg bg-surface hover:bg-surface-hover text-secondary hover:text-primary border border-border text-xs font-medium transition-colors cursor-pointer"
                                      >
                                        Cancelar
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleSaveEditedMessage(msg.id)}
                                        disabled={isSendingChat || !editingMessageText.trim()}
                                        className="px-3 py-1 rounded-lg bg-surface-elevated hover:bg-surface-hover text-primary border border-border text-xs font-semibold transition-colors cursor-pointer disabled:opacity-40"
                                      >
                                        Salvar e reenviar
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  <div className="whitespace-pre-wrap select-text">
                                    {msg.content}
                                  </div>
                                )
                              ) : (
                                <>
                                  <MarkdownRenderer
                                    content={msg.content}
                                    graphsByKey={msg.generatedGraphs}
                                  />
                                  <div className="flex items-center justify-end gap-1.5 pt-1.5 text-[10px] text-muted">
                                    <div
                                      data-msg-info-area="true"
                                      className="relative flex items-center gap-1.5 mr-auto"
                                    >
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setOpenInfoMessageId((prev) =>
                                            prev === msg.id ? null : msg.id
                                          )
                                        }
                                        aria-label="Detalhes da mensagem"
                                        aria-expanded={openInfoMessageId === msg.id}
                                        className={`inline-flex items-center justify-center p-1 rounded-lg hover:bg-surface-hover text-muted hover:text-primary group-hover:opacity-100 group-focus-within:opacity-100 opacity-70 sm:opacity-0 focus:opacity-100 transition-opacity cursor-pointer ${
                                          openInfoMessageId === msg.id ? '!opacity-100' : ''
                                        }`}
                                      >
                                        <Info className="w-3 h-3" />
                                      </button>
                                      {openInfoMessageId === msg.id && (
                                        <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg border border-border bg-surface-subtle text-secondary text-[10px] leading-tight whitespace-nowrap shadow-2xs">
                                          <span>{formatChatBubbleTimestamp(msg.timestamp)}</span>
                                          {msg.modelUsed && (
                                            <>
                                              <span>•</span>
                                              <span className="font-mono text-[9px]">
                                                {msg.modelUsed}
                                              </span>
                                            </>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-1 shrink-0">
                                      <button
                                        type="button"
                                        onClick={() => handleSpeakMessage(msg)}
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-surface hover:bg-surface-hover text-secondary border border-border cursor-pointer shrink-0"
                                      >
                                        {speakingMessageId === msg.id ? (
                                          <>
                                            <Square className="w-2.5 h-2.5 fill-current text-danger" />
                                            <span>Parar</span>
                                          </>
                                        ) : (
                                          <>
                                            <Volume2 className="w-2.5 h-2.5 text-accent" />
                                            <span>Ouvir</span>
                                          </>
                                        )}
                                      </button>
                                    </div>
                                  </div>
                                </>
                              )}
                            </div>

                            {msg.role === 'user' && !isEditingThisMessage && (
                              <div
                                className={`flex items-center justify-end gap-1.5 mt-1 pr-0.5 text-[10px] text-muted transition-opacity ${
                                  openInfoMessageId === msg.id
                                    ? 'opacity-100'
                                    : 'opacity-70 sm:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
                                }`}
                              >
                                <div
                                  data-msg-info-area="true"
                                  className="relative flex items-center gap-1.5"
                                >
                                  {openInfoMessageId === msg.id && (
                                    <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg border border-border bg-surface-subtle text-secondary text-[10px] leading-tight whitespace-nowrap shadow-2xs">
                                      <span>{formatChatBubbleTimestamp(msg.timestamp)}</span>
                                      {msg.modelUsed && (
                                        <>
                                          <span>•</span>
                                          <span className="font-mono text-[9px]">
                                            {msg.modelUsed}
                                          </span>
                                        </>
                                      )}
                                    </div>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setOpenInfoMessageId((prev) =>
                                        prev === msg.id ? null : msg.id
                                      )
                                    }
                                    aria-label="Detalhes da mensagem"
                                    aria-expanded={openInfoMessageId === msg.id}
                                    className="inline-flex items-center justify-center p-1 rounded-lg hover:bg-surface-hover text-muted hover:text-primary transition-colors cursor-pointer"
                                  >
                                    <Info className="w-3 h-3" />
                                  </button>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleStartEditMessage(msg)}
                                  disabled={isSendingChat}
                                  aria-label="Editar mensagem"
                                  className="inline-flex items-center justify-center p-1 rounded-lg hover:bg-surface-hover text-muted hover:text-primary transition-colors cursor-pointer disabled:opacity-40"
                                >
                                  <Pencil className="w-3 h-3" />
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}

                    {/* Live Loading Bubble with Mandatory Active Model Name (shown before first visible chunk creates the assistant bubble) */}
                    {isSendingChat &&
                      liveStatusWithModel &&
                      displayedChatMessages[displayedChatMessages.length - 1]?.role !==
                        'assistant' && (
                        <div className="flex flex-col items-start w-full">
                          <div className="w-[calc(100%-6rem)] sm:w-[calc(100%-7rem)] rounded-2xl p-4 bg-surface border border-border shadow-xs flex items-center gap-2.5 text-xs text-secondary">
                            <Loader2 className="w-4 h-4 animate-spin text-accent shrink-0" />
                            <span className="font-mono font-medium text-primary">
                              {liveStatusWithModel}
                            </span>
                          </div>
                        </div>
                      )}

                    <div ref={chatEndRef} />
                  </div>
                </div>

                {/* Barra de Envio Fixa no Rodapé Alinhada sob max-w-4xl mx-auto w-full px-4 */}
                <div className="relative w-full shrink-0">
                  <AnimatePresence>
                    {isLiquidPopoverOpen && (
                      <div
                        className="absolute bottom-full inset-x-0 mb-2.5 z-30 pointer-events-none overflow-y-auto"
                        style={{ scrollbarGutter: 'stable' }}
                      >
                        <div className="max-w-4xl mx-auto w-full px-4">
                          <motion.div
                            ref={liquidPopoverMenuRef}
                            initial={{ opacity: 0, y: 8, scale: 0.96 }}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            exit={{ opacity: 0, y: 8, scale: 0.96 }}
                            transition={{ duration: 0.16 }}
                            className="ml-12 w-76 sm:w-84 p-4 rounded-2xl bg-surface border border-border shadow-md pointer-events-auto flex items-stretch gap-3.5"
                          >
                            {/* Left: Vertical Flask with Animated SVG Wave Liquid divided in 2 bands */}
                            <div className="flex items-center gap-2 shrink-0">
                              <div className="relative w-8 h-36 rounded-xl bg-surface-subtle border border-border overflow-hidden flex flex-col justify-end">
                                {/* Animated Fluid Liquid Body */}
                                <div
                                  className={`relative w-full bg-accent transition-all duration-500 ease-out ${
                                    isHighModelEffective ? 'opacity-90' : 'opacity-30'
                                  }`}
                                  style={{ height: `${liquidPercent}%` }}
                                >
                                  {/* Smooth Animated SVG Wave at Liquid Surface */}
                                  {liquidPercent > 0 && liquidPercent < 100 && (
                                    <motion.svg
                                      viewBox="0 0 120 12"
                                      preserveAspectRatio="none"
                                      animate={{ x: ['0%', '-50%'] }}
                                      transition={{
                                        repeat: Infinity,
                                        duration: 2.8,
                                        ease: 'linear',
                                      }}
                                      className="absolute -top-2 left-0 w-[200%] h-2.5 pointer-events-none"
                                      style={{ fill: 'var(--theme-accent)' }}
                                    >
                                      <path d="M0,6 Q15,0 30,6 T60,6 T90,6 T120,6 L120,12 L0,12 Z" />
                                    </motion.svg>
                                  )}
                                </div>

                                {/* Horizontal Divider Marks for 3.8 Flash (Top 20) and 3.6 Flash (Bottom 20) */}
                                <div className="absolute inset-x-0 top-1/2 -translate-y-px border-t-2 border-dashed border-border z-10" />
                                <div className="absolute left-0 top-1/4 w-2 border-t border-border/80 z-10" />
                                <div className="absolute right-0 top-1/4 w-2 border-t border-border/80 z-10" />
                                <div className="absolute left-0 top-3/4 w-2 border-t border-border/80 z-10" />
                                <div className="absolute right-0 top-3/4 w-2 border-t border-border/80 z-10" />
                              </div>

                              {/* Band Labels (3.8 Flash & 3.6 Flash) */}
                              <div className="h-36 flex flex-col justify-between py-1.5 text-[10px] font-mono text-secondary select-none">
                                <div className="space-y-0.5">
                                  <div className="font-bold text-primary">3.8 Flash</div>
                                  <div className="text-muted">{highQuota.remaining38}/20</div>
                                </div>
                                <div className="w-full border-t border-border" />
                                <div className="space-y-0.5">
                                  <div className="font-bold text-primary">3.6 Flash</div>
                                  <div className="text-muted">{highQuota.remaining36}/20</div>
                                </div>
                              </div>
                            </div>

                            {/* Right: Message, Balance (XX / 40) & Reused <LiveSwitch /> */}
                            <div className="flex-1 flex flex-col justify-between min-w-0">
                              <div className="space-y-1.5">
                                <p className="text-xs font-bold text-primary leading-snug">
                                  {isQuotaExhausted
                                    ? 'Limite diário dos modelos avançados esgotado'
                                    : 'Limite diário dos modelos avançados'}
                                </p>
                                <div className="flex items-center justify-between gap-1">
                                  <span className="text-[11px] text-secondary">Saldo diário:</span>
                                  <span className="text-xs font-mono font-bold text-accent px-1.5 py-0.5 rounded-lg bg-accent-subtle border border-accent-subtle-border">
                                    {highQuota.remainingTotal} / {HIGH_MODELS_DAILY_TOTAL_QUOTA}
                                  </span>
                                </div>
                                <p className="text-[10px] font-mono text-muted truncate">
                                  Ativo: {expectedActiveModelName}
                                </p>
                              </div>

                              <div className="pt-2 border-t border-border flex items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="text-xs font-semibold text-primary truncate">
                                    Modo Boost
                                  </div>
                                  <div className="text-[10px] text-muted truncate">
                                    {isQuotaExhausted ? 'Bloqueado hoje (0/40)' : 'Modelos avançados'}
                                  </div>
                                </div>
                                <LiveSwitch
                                  checked={isHighModelEffective}
                                  onChange={handleToggleHighModels}
                                  disabled={isQuotaExhausted}
                                  ariaLabel="Alternar Modo Boost"
                                />
                              </div>
                            </div>
                          </motion.div>
                        </div>
                      </div>
                    )}
                  </AnimatePresence>

                  <footer
                    className="w-full bg-surface border-t border-border shrink-0 shadow-xs overflow-y-auto"
                    style={{ scrollbarGutter: 'stable' }}
                  >
                    <div className="max-w-4xl mx-auto w-full px-4">
                      {/* Live Status Bar Above Input (Always showing active model name) */}
                      {liveStatusWithModel && (
                        <div className="pt-2 pb-1 flex items-center gap-2 text-[11px] font-mono text-accent">
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-accent shrink-0" />
                          <span>{liveStatusWithModel}</span>
                        </div>
                      )}

                      {/* Compact Quote Citation Chip (Gemini / AI-Search style) */}
                      {quotedSelection && (
                        <div className="pt-2.5 pb-0.5 flex items-center">
                          <div
                            title={quotedSelection}
                            className="inline-flex items-center gap-2 pl-2.5 pr-1.5 py-1.5 rounded-xl bg-surface-subtle border border-border text-xs text-secondary max-w-full shadow-2xs"
                          >
                            <span
                              className="text-accent font-semibold shrink-0 leading-none"
                              aria-hidden="true"
                            >
                              ↳
                            </span>
                            <span className="truncate text-[11px] font-medium text-primary max-w-[min(560px,calc(100vw-110px))]">
                              {quotedSelection}
                            </span>
                            <button
                              type="button"
                              onClick={() => setQuotedSelection(null)}
                              className="p-0.5 rounded-lg hover:bg-surface-hover text-muted hover:text-primary transition-colors cursor-pointer shrink-0"
                              aria-label="Remover citação selecionada"
                              title="Remover trecho citado"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Compact Preview Chips for Pending Image/Audio Attachments */}
                      {pendingAttachments.length > 0 && (
                        <div className="pt-2.5 pb-0.5 flex flex-wrap items-center gap-2">
                          {pendingAttachments.map((att) => (
                            <div
                              key={att.id}
                              className="inline-flex items-center gap-2 pl-2 pr-1.5 py-1 rounded-xl bg-surface-subtle border border-border text-xs text-primary max-w-[220px]"
                            >
                              {att.previewUrl ? (
                                  <img
                                    src={att.previewUrl}
                                    alt={att.name}
                                    className="w-6 h-6 rounded-lg object-cover border border-border shrink-0"
                                  />
                                ) : (
                                  <Volume2 className="w-3.5 h-3.5 text-accent shrink-0" />
                                )}
                                <span className="truncate text-[11px] font-medium text-secondary">
                                  {att.name}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveAttachment(att.id)}
                                  className="p-0.5 rounded-lg hover:bg-surface-hover text-muted hover:text-primary transition-colors cursor-pointer shrink-0"
                                  aria-label={`Remover ${att.name}`}
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            ))}
                          </div>
                        )}

                      {/* Chat Input Bar Aligned with 2-line auto-scrolling textarea and uniform h-[52px] controls */}
                      <form
                        onSubmit={(e) => handleSendChatMessage(e)}
                        className="py-3 flex items-stretch gap-2 w-full"
                      >
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept="image/*,audio/*"
                          multiple
                          className="hidden"
                          onChange={handleSelectAttachments}
                        />

                        <button
                          type="button"
                          onClick={handleToggleVoiceInput}
                          className={`w-[52px] h-[52px] rounded-xl border transition-colors cursor-pointer shrink-0 flex items-center justify-center ${
                            isListeningVoice
                              ? 'bg-danger text-danger-contrast border-transparent animate-pulse'
                              : 'bg-surface hover:bg-surface-hover text-secondary border-border'
                          }`}
                          aria-label={
                            isListeningVoice ? 'Parar ditado por voz' : 'Falar no Chat Geral'
                          }
                        >
                          {isListeningVoice ? (
                            <MicOff className="w-4 h-4" />
                          ) : (
                            <Mic className="w-4 h-4" />
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="w-[52px] h-[52px] rounded-xl border border-border bg-surface hover:bg-surface-hover text-secondary hover:text-primary transition-colors cursor-pointer shrink-0 flex items-center justify-center"
                          aria-label="Anexar imagem ou arquivo de áudio"
                        >
                          <Paperclip className="w-4 h-4" />
                        </button>

                        {/* Compact Square <ChevronsUp /> Button with Fluid Fill & Popover */}
                        <div className="relative shrink-0" ref={liquidPopoverRef}>
                          <button
                            type="button"
                            onClick={() => setIsLiquidPopoverOpen((prev) => !prev)}
                            className={`w-[52px] h-[52px] rounded-xl border transition-all cursor-pointer relative overflow-hidden flex items-center justify-center ${
                              isHighModelEffective
                                ? 'border-accent text-accent shadow-2xs bg-surface'
                                : 'bg-surface hover:bg-surface-hover text-secondary border-border'
                            }`}
                            aria-label="Limite diário dos modelos avançados"
                          >
                            <div
                              className={`absolute bottom-0 inset-x-0 transition-all duration-500 ease-out pointer-events-none ${
                                isHighModelEffective ? 'bg-accent/25' : 'bg-accent/10'
                              }`}
                              style={{ height: `${liquidPercent}%` }}
                            >
                              {liquidPercent > 0 && liquidPercent < 100 && (
                                <motion.svg
                                  viewBox="0 0 120 12"
                                  preserveAspectRatio="none"
                                  animate={{ x: ['0%', '-50%'] }}
                                  transition={{
                                    repeat: Infinity,
                                    duration: 2.8,
                                    ease: 'linear',
                                  }}
                                  className="absolute -top-1 left-0 w-[200%] h-1.5 pointer-events-none opacity-25"
                                  style={{ fill: 'var(--theme-accent)' }}
                                >
                                  <path d="M0,6 Q15,0 30,6 T60,6 T90,6 T120,6 L120,12 L0,12 Z" />
                                </motion.svg>
                              )}
                            </div>
                            <ChevronsUp className="w-4 h-4 relative z-10" />
                          </button>
                        </div>

                        <textarea
                          ref={chatInputRef}
                          rows={2}
                          value={inputText}
                          onChange={(e) => {
                            const val = e.target.value;
                            setInputText(val);
                            confirmedTextRef.current = val;
                          }}
                          onPaste={handlePasteAttachment}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault();
                              handleSendChatMessage();
                            }
                          }}
                          placeholder="Tire dúvidas sobre suas questões ou peça um plano de estudo..."
                          className="flex-1 min-w-0 min-h-[52px] max-h-[52px] px-3.5 py-2 text-xs sm:text-sm rounded-xl theme-input bg-surface border border-border text-primary placeholder:text-muted focus:outline-none focus:border-accent resize-none leading-relaxed overflow-y-auto"
                        />

                        <button
                          type="submit"
                          disabled={
                            isSendingChat ||
                            (!inputText.trim() && !quotedSelection && pendingAttachments.length === 0)
                          }
                          className="w-[5.5rem] sm:w-[6.5rem] h-[52px] inline-flex items-center justify-center gap-1.5 rounded-xl theme-btn-accent text-xs font-semibold transition-all cursor-pointer disabled:opacity-40 shrink-0"
                        >
                          {isSendingChat ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Send className="w-3.5 h-3.5" />
                          )}
                          <span>Enviar</span>
                        </button>
                      </form>
                    </div>
                  </footer>
                </div>
              </div>
            )}

            {/* TAB 2: DIAGNÓSTICO (LISTA DE PRIORIDADES & LISTA DE REFORÇO) */}
            {activeTab === 'diagnosis' && (
              <div
                className="flex-1 overflow-y-auto"
                style={{ scrollbarGutter: 'stable' }}
              >
                <div className="max-w-4xl mx-auto w-full px-4 py-4 sm:py-6 space-y-4">
                  {isGeneratingDiagnosis ? (
                    <div className="py-12 text-center space-y-4">
                      <Loader2 className="w-8 h-8 animate-spin text-accent mx-auto" />
                      <p className="text-sm font-semibold text-primary">
                        Cruzando suas interações com a matriz do 2º Dia do ENEM...
                      </p>
                      {liveStatusWithModel && (
                        <p className="text-xs font-mono text-accent">{liveStatusWithModel}</p>
                      )}
                      {CURATED_LOADING_TIPS[loadingTipIdx] && (
                        <div className="max-w-md mx-auto p-3.5 rounded-2xl bg-surface border border-border text-xs text-secondary leading-relaxed shadow-2xs">
                          <span className="font-semibold text-accent block mb-1">
                            Dica rápida ENEM
                          </span>
                          {CURATED_LOADING_TIPS[loadingTipIdx].text}
                        </div>
                      )}
                    </div>
                  ) : diagnosis ? (
                    <div className="space-y-4">
                      <div className="p-4 sm:p-5 rounded-2xl bg-surface border border-border space-y-2 shadow-xs">
                        <div className="flex items-center justify-between text-[11px] text-muted">
                          <span className="font-semibold text-accent uppercase tracking-wider">
                            Síntese do Desempenho
                          </span>
                          <span>Atualizado {formatRelativeTime(diagnosis.generatedAt)}</span>
                        </div>
                        <p className="text-xs sm:text-sm text-primary leading-relaxed font-medium">
                          {diagnosis.summary}
                        </p>
                      </div>

                      {/* Lista 1: Lista de Prioridades (Dia 2 ENEM) */}
                      <div className="space-y-3">
                        <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-primary">
                          <Activity className="w-4 h-4 text-accent" />
                          <h3>Lista de Prioridades (Dia 2 ENEM)</h3>
                        </div>

                        <div className="space-y-2.5">
                          {diagnosis.priorityList.map((item, idx) => (
                            <div
                              key={idx}
                              className="p-4 rounded-xl bg-surface border border-border space-y-2 shadow-2xs"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-xs sm:text-sm font-bold text-primary">
                                  {idx + 1}. {item.topic}
                                </span>
                                <span className="px-2 py-0.5 rounded-lg bg-accent-subtle text-accent border border-border text-[10px] font-semibold">
                                  {item.subject}
                                </span>
                              </div>
                              <p className="text-xs text-secondary leading-relaxed">
                                {item.reason}
                              </p>
                              <div className="pt-1 text-[11px] font-medium text-accent flex items-center gap-1.5">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                <span>Ação recomendada: {item.action}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* Lista 2: Lista de Reforço */}
                      <div className="space-y-3">
                        <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-primary">
                          <ShieldCheck className="w-4 h-4 text-success" />
                          <h3>Lista de Reforço</h3>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          {diagnosis.reinforcementList.map((item, idx) => (
                            <div
                              key={idx}
                              className="p-3.5 rounded-xl bg-surface border border-border space-y-1.5 shadow-2xs"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-bold text-primary">
                                  {item.topic}
                                </span>
                                <span className="text-[10px] px-1.5 py-0.5 rounded-lg bg-surface-subtle border border-border text-muted">
                                  {item.subject}
                                </span>
                              </div>
                              <p className="text-[11px] text-secondary leading-relaxed">
                                {item.tip}
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="py-12 text-center space-y-3">
                      <div className="w-12 h-12 rounded-2xl bg-accent-subtle border border-border text-accent flex items-center justify-center mx-auto">
                        <TrendingUp className="w-6 h-6" />
                      </div>
                      <div className="space-y-2 max-w-md mx-auto">
                        <h3 className="text-sm font-bold text-primary">
                          Nenhum diagnóstico gerado ainda
                        </h3>
                        <p className="text-xs text-muted leading-relaxed">
                          Acesse a aba <strong>“Melhore meu Aprendizado”</strong> para cruzar suas interações no Otto com os assuntos mais recorrentes de Matemática e Ciências da Natureza.
                        </p>
                        <button
                          type="button"
                          onClick={() => setActiveTab('improve')}
                          className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl theme-btn-accent text-xs font-semibold cursor-pointer"
                        >
                          <TrendingUp className="w-3.5 h-3.5" />
                          <span>Ir para Melhore meu Aprendizado</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 3: MELHORE MEU APRENDIZADO (ABA DEDICADA COM PROGRESSO DE TOKENS DO OTTO) */}
            {activeTab === 'improve' && (
              <div
                className="flex-1 overflow-y-auto"
                style={{ scrollbarGutter: 'stable' }}
              >
                <div className="max-w-4xl mx-auto w-full px-4 py-4 sm:py-6 space-y-4">
                  <div className="p-5 sm:p-6 rounded-2xl bg-surface border border-border space-y-4 shadow-xs">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 text-sm sm:text-base font-bold text-primary">
                          <TrendingUp className="w-4 h-4 text-accent" />
                          <span>Melhore meu Aprendizado</span>
                          <span className="text-xs font-mono text-muted">
                            ({tokenProgressPercent}% concluído)
                          </span>
                        </div>
                        {canHighlightLearningImprovement ? (
                          <p className="text-xs font-semibold text-accent">
                            Você pode ajudar a melhorar o aplicativo por aqui. As respostas ficam melhores e você analisa o seu desempenho
                          </p>
                        ) : (
                          <p className="text-xs text-secondary leading-relaxed">
                            {unanalyzedThreads.length > 0
                              ? `${unanalyzedThreads.length} ${
                                  unanalyzedThreads.length === 1
                                    ? 'questão com raciocínio pronto'
                                    : 'questões com raciocínios prontos'
                                } no Otto para cruzamento com o 2º Dia do ENEM.`
                              : 'Pratique questões com o Otto para alimentar e desbloquear seu diagnóstico de prioridades.'}
                          </p>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={handleImproveMyLearning}
                        disabled={isGeneratingDiagnosis}
                        className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition-all cursor-pointer shrink-0 ${
                          canHighlightLearningImprovement
                            ? 'theme-btn-accent shadow-xs'
                            : 'bg-accent-subtle text-accent border border-accent-subtle-border hover:opacity-90'
                        } disabled:opacity-50`}
                      >
                        {isGeneratingDiagnosis ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Analisando...</span>
                          </>
                        ) : (
                          <>
                            <ScanSearch className="w-4 h-4" />
                            <span>Analisar Interações do Otto</span>
                          </>
                        )}
                      </button>
                    </div>

                    {/* Progress Bar based on getAccumulatedTokens() (goal: 2000 tokens) */}
                    <div className="space-y-1.5">
                      <div className="w-full h-2.5 rounded-full bg-surface-subtle border border-border overflow-hidden">
                        <div
                          className="h-full bg-accent transition-all duration-300"
                          style={{ width: `${tokenProgressPercent}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-muted">
                        <span>Progresso de raciocínios coletados pelo Otto</span>
                        <span className="font-mono font-semibold text-primary">
                          {tokenProgressPercent}%
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};


