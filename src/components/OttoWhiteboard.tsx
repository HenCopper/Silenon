import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
  useImperativeHandle,
  forwardRef,
} from 'react';
import { createPortal } from 'react-dom';
import {
  Mic,
  Send,
  Scissors,
  Eraser,
  Trash2,
  PenTool,
  Type,
  LogOut,
  Loader2,
  X,
  AlertCircle,
  ScanSearch,
  Pause,
  Play,
  Square,
} from 'lucide-react';
import { Question } from '../types/question';
import { QuestionChatInteraction } from '../lib/questionChatStorage';
import { sanitizeGeneratedSvg } from '../lib/striveSvgPipeline';
import { SilenonLogo } from './SilenonLogo';
import { ProtagonistAvatar } from './characters/ProtagonistAvatar';
import { QuestionMediaRenderer } from './QuestionMediaRenderer';

type KatexModule = typeof import('katex');
let katexCache: KatexModule | null = null;
let katexPromise: Promise<KatexModule | null> | null = null;

function ensureKatexLoaded(): Promise<KatexModule | null> {
  if (katexCache) return Promise.resolve(katexCache);
  if (!katexPromise) {
    katexPromise = Promise.all([
      import('katex'),
      import('katex/dist/katex.min.css'),
    ])
      .then(([mod]) => {
        katexCache = (mod as unknown as { default?: KatexModule })?.default || mod;
        return katexCache;
      })
      .catch(() => {
        katexPromise = null;
        return null;
      });
  }
  return katexPromise;
}

function renderKatexFormula(formula: string, displayMode: boolean): string | null {
  const clean = (formula || '').trim();
  if (!clean || !katexCache) return null;
  try {
    const api = (katexCache as unknown as { default?: KatexModule })?.default || katexCache;
    return api.renderToString(clean, {
      displayMode,
      throwOnError: false,
      strict: 'ignore',
      output: 'html',
      trust: false,
      maxSize: 500,
      maxExpand: 1000,
    });
  } catch {
    return null;
  }
}

export interface WhiteboardPoint {
  x: number;
  y: number;
  pressure: number;
}

export interface WhiteboardStroke {
  id: string;
  points: WhiteboardPoint[];
  pointerType: string;
}

export interface WhiteboardTextNote {
  id: string;
  x: number;
  y: number;
  width: number;
  text: string;
}

const INITIAL_EXTRA_BOTTOM_SPACE_PX = 480;
const MAX_EXTRA_BOTTOM_SPACE_PX = 2000;
const MAX_CANVAS_HEIGHT_PX = 4096;
const MAX_CANVAS_DPR = 2;

export interface OttoWhiteboardHandle {
  captureSnapshotPngBase64: () => string | undefined;
  hasUserStrokes: () => boolean;
  clearStrokes: () => void;
}

interface ActiveGlossaryTerm {
  term: string;
  definition: string;
  rect: { top: number; left: number };
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripInternalBracketedNotes(raw: string): string {
  return (raw || '')
    .replace(/\[Retomada após pausa:[^\]]*\]/gi, '')
    .replace(/\[RETOMADA PROATIVA[^\]]*\]/gi, '')
    .replace(/\[Leitura automática da lousa[^\]]*\]/gi, '')
    .replace(/\\\[([\s\S]+?)\\\]/g, '$$$$$1$$$$')
    .replace(/\\\(([\s\S]+?)\\\)/g, '$$$1$$')
    .trim();
}

interface WhiteboardNoteContentProps {
  markdown: string;
  glossary?: Record<string, string>;
}

const WhiteboardNoteContent: React.FC<WhiteboardNoteContentProps> = ({
  markdown,
  glossary,
}) => {
  const [katexReady, setKatexReady] = useState(Boolean(katexCache));
  const [activeTerm, setActiveTerm] = useState<ActiveGlossaryTerm | null>(null);

  const cleanMarkdown = stripInternalBracketedNotes(markdown);

  useEffect(() => {
    if (katexReady && katexCache) return;
    let mounted = true;
    ensureKatexLoaded().then((mod) => {
      if (mounted && mod) setKatexReady(true);
    });
    return () => {
      mounted = false;
    };
  }, [cleanMarkdown, katexReady]);

  const compiledGlossary = useMemo(() => {
    const entries = Object.entries(glossary || {}).filter(
      (entry): entry is [string, string] =>
        typeof entry[0] === 'string' &&
        typeof entry[1] === 'string' &&
        Boolean(entry[0].trim()) &&
        Boolean(entry[1].trim())
    );
    if (entries.length === 0) return null;
    const sorted = [...entries].sort((a, b) => b[0].length - a[0].length);
    const pattern = sorted.map(([term]) => escapeRegExp(term.trim())).join('|');
    if (!pattern) return null;
    const map = new Map<string, [string, string]>();
    for (const pair of sorted) {
      map.set(pair[0].trim().toLowerCase(), pair);
    }
    return { regex: new RegExp(`(${pattern})`, 'gi'), map };
  }, [glossary]);

  const decoratePlainWithGlossary = (text: string, keyPrefix: string): React.ReactNode => {
    if (!text || !compiledGlossary) return text;
    const parts = text.split(compiledGlossary.regex);
    if (parts.length <= 1) return text;

    return parts.map((part, idx) => {
      const matched = compiledGlossary.map.get(part.toLowerCase());
      if (matched) {
        return (
          <button
            key={`${keyPrefix}-g-${idx}`}
            type="button"
            data-glossary-term="true"
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
              setActiveTerm((prev) =>
                prev && prev.term.toLowerCase() === matched[0].toLowerCase()
                  ? null
                  : {
                      term: matched[0],
                      definition: matched[1],
                      rect: {
                        top: Math.min(window.innerHeight - 110, r.bottom + 6),
                        left: Math.min(window.innerWidth - 260, Math.max(12, r.left)),
                      },
                    }
              );
            }}
            className="inline border-b border-dotted border-accent text-primary hover:text-accent font-medium transition-colors cursor-pointer"
            title={matched[1]}
          >
            {part}
          </button>
        );
      }
      return <React.Fragment key={`${keyPrefix}-t-${idx}`}>{part}</React.Fragment>;
    });
  };

  const renderInlineTokens = (line: string, keyPrefix: string): React.ReactNode[] => {
    const tokenRegex = /(\$\$[\s\S]+?\$\$|\$[^$\n]+\$|\*\*[^*\n]+\*\*)/g;
    const segments = line.split(tokenRegex);

    return segments.map((seg, idx) => {
      if (!seg) return null;
      const key = `${keyPrefix}-${idx}`;

      if (seg.startsWith('$$') && seg.endsWith('$$') && seg.length > 4) {
        const expr = seg.slice(2, -2);
        const html = renderKatexFormula(expr, true);
        if (html) {
          return (
            <span
              key={key}
              className="block my-2 max-w-full overflow-x-auto text-primary"
              dangerouslySetInnerHTML={{ __html: html }}
            />
          );
        }
        return (
          <code key={key} className="block my-1.5 max-w-full overflow-x-auto font-mono text-xs text-accent">
            {expr}
          </code>
        );
      }

      if (seg.startsWith('$') && seg.endsWith('$') && seg.length > 2) {
        const expr = seg.slice(1, -1);
        const html = renderKatexFormula(expr, false);
        if (html) {
          return (
            <span
              key={key}
              className="inline-block align-middle max-w-full overflow-x-auto mx-0.5 text-primary"
              dangerouslySetInnerHTML={{ __html: html }}
            />
          );
        }
        return (
          <code key={key} className="inline-block align-middle max-w-full overflow-x-auto font-mono text-xs text-accent mx-0.5">
            {expr}
          </code>
        );
      }

      if (seg.startsWith('**') && seg.endsWith('**') && seg.length > 4) {
        const inner = seg.slice(2, -2);
        return (
          <strong key={key} className="font-bold text-primary">
            {decoratePlainWithGlossary(inner, `${key}-b`)}
          </strong>
        );
      }

      return (
        <React.Fragment key={key}>
          {decoratePlainWithGlossary(seg, `${key}-p`)}
        </React.Fragment>
      );
    });
  };

  const chunks = cleanMarkdown.split(/(<svg[\s\S]*?<\/svg>)/gi);

  return (
    <div className="space-y-2 text-xs sm:text-sm text-primary leading-relaxed select-text">
      {chunks.map((chunk, cIdx) => {
        const trimmed = chunk.trim();
        if (!trimmed) return null;

        if (/^<svg[\s\S]*<\/svg>$/i.test(trimmed)) {
          const safeSvg = sanitizeGeneratedSvg(trimmed);
          if (safeSvg) {
            return (
              <div
                key={`svg-${cIdx}`}
                className="my-2 inline-block max-w-full overflow-x-auto text-primary"
                dangerouslySetInnerHTML={{ __html: safeSvg }}
              />
            );
          }
          return null;
        }

        const blockMathSplit = chunk.split(/(\$\$[\s\S]+?\$\$)/g);
        return (
          <div key={`txt-${cIdx}`} className="space-y-1.5">
            {blockMathSplit.map((part, pIdx) => {
              if (!part) return null;
              if (part.startsWith('$$') && part.endsWith('$$') && part.length > 4) {
                const expr = part.slice(2, -2);
                const html = renderKatexFormula(expr, true);
                if (html) {
                  return (
                    <div
                      key={`bm-${cIdx}-${pIdx}`}
                      className="my-2 py-1 max-w-full overflow-x-auto text-primary"
                      dangerouslySetInnerHTML={{ __html: html }}
                    />
                  );
                }
                return (
                  <pre
                    key={`bm-${cIdx}-${pIdx}`}
                    className="my-2 max-w-full font-mono text-xs text-accent overflow-x-auto"
                  >
                    {expr}
                  </pre>
                );
              }

              const lines = part.split('\n');
              return lines.map((line, lIdx) => {
                const cleanLine = line.trim();
                if (!cleanLine) return null;
                return (
                  <div key={`line-${cIdx}-${pIdx}-${lIdx}`} className="leading-relaxed">
                    {renderInlineTokens(cleanLine, `l-${cIdx}-${pIdx}-${lIdx}`)}
                  </div>
                );
              });
            })}
          </div>
        );
      })}

      {activeTerm &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            onClick={() => setActiveTerm(null)}
            className="fixed inset-0 z-[70]"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                top: `${activeTerm.rect.top}px`,
                left: `${activeTerm.rect.left}px`,
              }}
              className="fixed z-[71] w-64 max-w-[calc(100vw-24px)] rounded-card border border-accent-subtle-border bg-surface p-3 shadow-xl space-y-1 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-accent">{activeTerm.term}</span>
                <button
                  type="button"
                  onClick={() => setActiveTerm(null)}
                  className="text-muted hover:text-primary cursor-pointer"
                  aria-label="Fechar definição"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <p className="text-secondary leading-relaxed">{activeTerm.definition}</p>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};

export interface OttoWhiteboardProps {
  question: Question;
  interactions: QuestionChatInteraction[];
  pendingStudentText: string | null;
  isLoadingAI: boolean;
  isRecording: boolean;
  isSpeaking: boolean;
  isSpeechPaused?: boolean;
  isMuted: boolean;
  draftTranscript: string;
  errorBanner: string | null;
  selectedLetter?: string;
  eliminatedOptions?: string[];
  ottoHighlightedLetter?: string;
  onSelectOption?: (letter: string) => void;
  onToggleStrikeOption?: (letter: string) => void;
  onToggleMute: () => void;
  onMicButtonClick: () => void;
  onTogglePauseSpeech?: () => void;
  onStopSpeech?: () => void;
  onDraftChange: (value: string) => void;
  onSubmitReasoning: (customText?: string) => void;
  onClearBoardNotes: () => void;
  onUserDrawWhileMuted: () => void;
  onAutoReadWhiteboard?: (snapshotPngBase64: string) => void;
  onClose: () => void;
}

export const OttoWhiteboard = forwardRef<OttoWhiteboardHandle, OttoWhiteboardProps>(
  (
    {
      question,
      interactions = [],
      pendingStudentText = null,
      isLoadingAI = false,
      isRecording = false,
      isSpeaking = false,
      isSpeechPaused,
      isMuted = false,
      draftTranscript = '',
      errorBanner = null,
      selectedLetter = '',
      eliminatedOptions = [],
      ottoHighlightedLetter,
      onSelectOption,
      onToggleStrikeOption,
      onToggleMute,
      onMicButtonClick,
      onTogglePauseSpeech,
      onStopSpeech,
      onDraftChange,
      onSubmitReasoning,
      onClearBoardNotes,
      onUserDrawWhileMuted,
      onAutoReadWhiteboard,
      onClose,
    },
    ref
  ) => {
    const [katexReady, setKatexReady] = useState(Boolean(katexCache));
    const [penOnlyMode, setPenOnlyMode] = useState<boolean>(false);
    const [textToolMode, setTextToolMode] = useState<boolean>(false);
    const [localSpeechPaused, setLocalSpeechPaused] = useState<boolean>(false);
    const [localSpeechStopped, setLocalSpeechStopped] = useState<boolean>(false);

    useEffect(() => {
      if (!isSpeaking) {
        setLocalSpeechPaused(false);
        setLocalSpeechStopped(false);
      }
    }, [isSpeaking]);

    useEffect(() => {
      if (typeof isSpeechPaused === 'boolean') {
        setLocalSpeechPaused(isSpeechPaused);
      }
    }, [isSpeechPaused]);

    const effectiveSpeechPaused =
      typeof isSpeechPaused === 'boolean' ? isSpeechPaused || localSpeechPaused : localSpeechPaused;
    const isSpeechSessionActive = isSpeaking && !localSpeechStopped;
    const effectiveIsSpeaking = isSpeechSessionActive && !effectiveSpeechPaused;

    const handlePauseResumeSpeech = useCallback(() => {
      setLocalSpeechPaused((prev) => !prev);
      onTogglePauseSpeech?.();
    }, [onTogglePauseSpeech]);

    const handleStopSpeechClick = useCallback(() => {
      setLocalSpeechStopped(true);
      setLocalSpeechPaused(false);
      onStopSpeech?.();
    }, [onStopSpeech]);
    const [draftTextBox, setDraftTextBox] = useState<{
      startX: number;
      startY: number;
      currentX: number;
      currentY: number;
      pointerId: number;
    } | null>(null);

    useEffect(() => {
      if (katexReady && katexCache) return;
      let mounted = true;
      ensureKatexLoaded().then((mod) => {
        if (mounted && mod) setKatexReady(true);
      });
      return () => {
        mounted = false;
      };
    }, [katexReady]);
    const [isTextInputOpen, setIsTextInputOpen] = useState<boolean>(false);
    const [strokes, setStrokes] = useState<WhiteboardStroke[]>([]);
    const [, setRedoStack] = useState<WhiteboardStroke[]>([]);
    const [textNotes, setTextNotes] = useState<WhiteboardTextNote[]>([]);
    const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
    const [stepTopMargins, setStepTopMargins] = useState<Record<string, number>>({});
    const [extraBottomSpacePx, setExtraBottomSpacePx] = useState<number>(INITIAL_EXTRA_BOTTOM_SPACE_PX);
    const [boardViewportHeight, setBoardViewportHeight] = useState<number>(480);

    const boardScrollRef = useRef<HTMLDivElement | null>(null);
    const boardContentRef = useRef<HTMLDivElement | null>(null);
    const stepsContainerRef = useRef<HTMLDivElement | null>(null);
    const staticCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const activeCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const boardEndRef = useRef<HTMLDivElement | null>(null);

    const strokesRef = useRef<WhiteboardStroke[]>([]);
    strokesRef.current = strokes;

    const textNotesRef = useRef<WhiteboardTextNote[]>([]);
    textNotesRef.current = textNotes;

    const assignedStepIdsRef = useRef<Set<string>>(new Set());
    const lastKnownFlowHeightRef = useRef<number>(0);
    const lastExpandedScrollHeightRef = useRef<number>(0);
    const draftTextBoxRef = useRef<{
      startX: number;
      startY: number;
      currentX: number;
      currentY: number;
      pointerId: number;
    } | null>(null);
    draftTextBoxRef.current = draftTextBox;

    const hasDetectedPenRef = useRef<boolean>(false);
    const activeDrawingStrokeRef = useRef<WhiteboardStroke | null>(null);
    const activePointersRef = useRef<
      Map<
        number,
        {
          pointerType: string;
          startX: number;
          startY: number;
          lastX: number;
          lastY: number;
          startTime: number;
        }
      >
    >(new Map());
    const multiTouchGestureRef = useRef<{
      maxCount: number;
      startTime: number;
      maxMoveDistance: number;
      lastAvgY: number;
    } | null>(null);

    const getAccentColor = useCallback(() => {
      if (typeof window === 'undefined') return 'currentColor';
      const val = getComputedStyle(document.documentElement)
        .getPropertyValue('--theme-accent')
        .trim();
      return val || 'currentColor';
    }, []);

    // Compute highest Y occupied by user strokes or positioned text notes
    const getMaxUserAnnotationY = useCallback((): number => {
      let maxY = 0;
      for (const stroke of strokesRef.current) {
        for (const pt of stroke.points) {
          if (pt.y > maxY) maxY = pt.y;
        }
      }
      for (const note of textNotesRef.current) {
        const linesCount = Math.max(1, (note.text || '').split('\n').length);
        const estimatedNoteBottom = note.y + 44 + linesCount * 20;
        if (estimatedNoteBottom > maxY) maxY = estimatedNoteBottom;
      }
      return maxY;
    }, []);

    const cachedBoardMetricsRef = useRef<{ width: number; scrollHeight: number }>({
      width: 520,
      scrollHeight: 480,
    });

    // Reset strokes/notes/margins/infinite-scroll space and active pointers when switching questions
    useEffect(() => {
      activePointersRef.current.clear();
      activeDrawingStrokeRef.current = null;
      multiTouchGestureRef.current = null;
      setStrokes([]);
      setRedoStack([]);
      setTextNotes([]);
      setTextToolMode(false);
      setDraftTextBox(null);
      setStepTopMargins({});
      setExtraBottomSpacePx(INITIAL_EXTRA_BOTTOM_SPACE_PX);
      assignedStepIdsRef.current.clear();
      lastKnownFlowHeightRef.current = 0;
      lastExpandedScrollHeightRef.current = 0;
    }, [question.sequence_id]);

    // Ensure every newly added Otto block starts BELOW any existing drawings or positioned text notes
    useEffect(() => {
      if (interactions.length === 0) {
        assignedStepIdsRef.current.clear();
        lastKnownFlowHeightRef.current = 0;
        return;
      }

      const maxUserY = getMaxUserAnnotationY();
      const currentFlowBottom = lastKnownFlowHeightRef.current;

      setStepTopMargins((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const item of interactions) {
          if (!assignedStepIdsRef.current.has(item.id)) {
            assignedStepIdsRef.current.add(item.id);
            if (maxUserY > currentFlowBottom + 12) {
              next[item.id] = Math.ceil(maxUserY - currentFlowBottom + 32);
              changed = true;
            }
          }
        }
        return changed ? next : prev;
      });

      requestAnimationFrame(() => {
        if (stepsContainerRef.current) {
          lastKnownFlowHeightRef.current =
            stepsContainerRef.current.offsetTop + stepsContainerRef.current.offsetHeight;
        }
      });
    }, [interactions, getMaxUserAnnotationY]);

    const drawSingleStroke = useCallback(
      (ctx: CanvasRenderingContext2D, stroke: WhiteboardStroke, strokeColor: string) => {
        if (!stroke.points || stroke.points.length === 0) return;
        ctx.strokeStyle = strokeColor;
        ctx.fillStyle = strokeColor;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        if (stroke.points.length === 1) {
          const p = stroke.points[0];
          ctx.beginPath();
          ctx.arc(p.x, p.y, 1.8, 0, Math.PI * 2);
          ctx.fill();
          return;
        }
        ctx.beginPath();
        ctx.moveTo(stroke.points[0].x, stroke.points[0].y);
        for (let i = 1; i < stroke.points.length; i++) {
          const pt = stroke.points[i];
          const prev = stroke.points[i - 1];
          const midX = (prev.x + pt.x) / 2;
          const midY = (prev.y + pt.y) / 2;
          ctx.lineWidth = Math.max(1.8, Math.min(4.5, 2.4 * (pt.pressure || 0.6)));
          ctx.quadraticCurveTo(prev.x, prev.y, midX, midY);
        }
        ctx.stroke();
      },
      []
    );

    const getBoundedCanvasMetrics = useCallback(() => {
      const contentEl = boardContentRef.current;
      if (!contentEl) return null;

      const dpr =
        typeof window !== 'undefined'
          ? Math.min(window.devicePixelRatio || 1, MAX_CANVAS_DPR)
          : 1;
      const width = Math.max(300, cachedBoardMetricsRef.current.width || 520);
      let activeStrokeMaxY = 0;
      if (activeDrawingStrokeRef.current) {
        for (const pt of activeDrawingStrokeRef.current.points) {
          if (pt.y > activeStrokeMaxY) activeStrokeMaxY = pt.y;
        }
      }
      const height = Math.min(
        MAX_CANVAS_HEIGHT_PX,
        Math.max(
          420,
          cachedBoardMetricsRef.current.scrollHeight || 480,
          getMaxUserAnnotationY() + 180,
          activeStrokeMaxY + 180
        )
      );
      return { width, height, dpr };
    }, [getMaxUserAnnotationY]);

    const syncCanvasElementSize = useCallback(
      (canvas: HTMLCanvasElement, width: number, height: number, dpr: number) => {
        const targetW = Math.floor(width * dpr);
        const targetH = Math.floor(height * dpr);
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
          canvas.style.width = `${width}px`;
          canvas.style.height = `${height}px`;
        }
      },
      []
    );

    // Layer 1: Static finalized strokes (redrawn only when finalized strokes or dimensions change)
    const redrawStaticCanvas = useCallback(() => {
      const canvas = staticCanvasRef.current;
      const metrics = getBoundedCanvasMetrics();
      if (!canvas || !metrics) return;

      const { width, height, dpr } = metrics;
      syncCanvasElementSize(canvas, width, height, dpr);

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const strokeColor = getAccentColor();
      for (const stroke of strokesRef.current) {
        drawSingleStroke(ctx, stroke, strokeColor);
      }
      ctx.restore();
    }, [drawSingleStroke, getAccentColor, getBoundedCanvasMetrics, syncCanvasElementSize]);

    // Layer 2: Lightweight active stroke overlay (redrawn only during pointer drag)
    const redrawActiveCanvas = useCallback(() => {
      const canvas = activeCanvasRef.current;
      const metrics = getBoundedCanvasMetrics();
      if (!canvas || !metrics) return;

      const { width, height, dpr } = metrics;
      syncCanvasElementSize(canvas, width, height, dpr);

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const activeStroke = activeDrawingStrokeRef.current;
      if (activeStroke) {
        drawSingleStroke(ctx, activeStroke, getAccentColor());
      }
      ctx.restore();
    }, [drawSingleStroke, getAccentColor, getBoundedCanvasMetrics, syncCanvasElementSize]);

    useEffect(() => {
      redrawStaticCanvas();
      redrawActiveCanvas();
      if (stepsContainerRef.current) {
        lastKnownFlowHeightRef.current =
          stepsContainerRef.current.offsetTop + stepsContainerRef.current.offsetHeight;
      }
    }, [
      strokes,
      textNotes,
      interactions.length,
      pendingStudentText,
      stepTopMargins,
      extraBottomSpacePx,
      boardViewportHeight,
      redrawStaticCanvas,
      redrawActiveCanvas,
    ]);

    useEffect(() => {
      if (typeof window === 'undefined') return;
      const syncViewportAndCanvas = () => {
        if (boardScrollRef.current && boardScrollRef.current.clientHeight > 0) {
          setBoardViewportHeight(boardScrollRef.current.clientHeight);
        }
        if (boardContentRef.current) {
          cachedBoardMetricsRef.current = {
            width: Math.max(300, boardContentRef.current.clientWidth),
            scrollHeight: Math.max(420, boardContentRef.current.scrollHeight),
          };
        }
        redrawStaticCanvas();
        redrawActiveCanvas();
      };
      syncViewportAndCanvas();
      let ro: ResizeObserver | null = null;
      if (typeof ResizeObserver !== 'undefined' && boardContentRef.current) {
        ro = new ResizeObserver(() => {
          syncViewportAndCanvas();
        });
        ro.observe(boardContentRef.current);
      }
      window.addEventListener('resize', syncViewportAndCanvas);
      return () => {
        ro?.disconnect();
        window.removeEventListener('resize', syncViewportAndCanvas);
      };
    }, [redrawStaticCanvas, redrawActiveCanvas]);

    // Smoothly scroll to new content as the whiteboard grows
    useEffect(() => {
      if (interactions.length === 0 && !pendingStudentText && !isLoadingAI) return;
      const timer = requestAnimationFrame(() => {
        boardEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
      });
      return () => cancelAnimationFrame(timer);
    }, [interactions.length, pendingStudentText, isLoadingAI]);

    // High-contrast cropped bounding-box snapshot so handwritten letters (e.g. "TESTE") are 100% legible in gemini-3.5-flash-lite
    const captureSnapshotInternal = useCallback((): string | undefined => {
      const currentStrokes = strokesRef.current;
      const nonEmptyNotes = textNotesRef.current.filter((n) => n.text.trim().length > 0);
      if (currentStrokes.length === 0 && nonEmptyNotes.length === 0) return undefined;

      try {
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;

        for (const stroke of currentStrokes) {
          for (const pt of stroke.points) {
            if (pt.x < minX) minX = pt.x;
            if (pt.y < minY) minY = pt.y;
            if (pt.x > maxX) maxX = pt.x;
            if (pt.y > maxY) maxY = pt.y;
          }
        }

        for (const note of nonEmptyNotes) {
          const noteW = Math.max(100, note.width || 220);
          const lines = note.text.split('\n').slice(0, 12);
          const noteH = 18 + lines.length * 18;
          if (note.x < minX) minX = note.x;
          if (note.y < minY) minY = note.y;
          if (note.x + noteW > maxX) maxX = note.x + noteW;
          if (note.y + noteH > maxY) maxY = note.y + noteH;
        }

        if (!Number.isFinite(minX) || !Number.isFinite(minY)) return undefined;

        const pad = 36;
        const cropX = Math.max(0, Math.floor(minX - pad));
        const cropY = Math.max(0, Math.floor(minY - pad));
        const rawCropW = Math.max(160, Math.ceil(maxX - minX + pad * 2));
        const rawCropH = Math.max(100, Math.ceil(maxY - minY + pad * 2));

        const maxDim = Math.max(rawCropW, rawCropH);
        const scale = maxDim < 360 ? 1.6 : maxDim > 900 ? 900 / maxDim : 1.2;
        const targetW = Math.max(240, Math.round(rawCropW * scale));
        const targetH = Math.max(150, Math.round(rawCropH * scale));

        const offscreen = document.createElement('canvas');
        offscreen.width = targetW;
        offscreen.height = targetH;
        const ctx = offscreen.getContext('2d');
        if (!ctx) return undefined;

        // Solid high-contrast white background with dark ink for accurate visual recognition
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, targetW, targetH);

        ctx.save();
        ctx.scale(scale, scale);
        ctx.translate(-cropX, -cropY);

        ctx.strokeStyle = '#0f172a';
        ctx.fillStyle = '#0f172a';
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        for (const stroke of currentStrokes) {
          if (!stroke.points || stroke.points.length === 0) continue;
          if (stroke.points.length === 1) {
            const p = stroke.points[0];
            ctx.beginPath();
            ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2);
            ctx.fill();
            continue;
          }
          ctx.beginPath();
          ctx.moveTo(stroke.points[0].x, stroke.points[0].y);
          for (let i = 1; i < stroke.points.length; i++) {
            const pt = stroke.points[i];
            const prev = stroke.points[i - 1];
            const midX = (prev.x + pt.x) / 2;
            const midY = (prev.y + pt.y) / 2;
            ctx.lineWidth = Math.max(2.8, Math.min(5.5, 3.4 * (pt.pressure || 0.7)));
            ctx.quadraticCurveTo(prev.x, prev.y, midX, midY);
          }
          ctx.stroke();
        }

        if (nonEmptyNotes.length > 0) {
          ctx.font = '600 14px sans-serif';
          ctx.fillStyle = '#0f172a';
          for (const note of nonEmptyNotes) {
            const maxLineW = Math.max(80, (note.width || 220) - 8);
            const paragraphs = note.text.split('\n');
            const wrappedLines: string[] = [];
            for (const para of paragraphs) {
              const words = para.split(/\s+/);
              let currentLine = '';
              for (const word of words) {
                const candidate = currentLine ? `${currentLine} ${word}` : word;
                if (currentLine && ctx.measureText(candidate).width > maxLineW) {
                  wrappedLines.push(currentLine);
                  currentLine = word;
                } else {
                  currentLine = candidate;
                }
              }
              wrappedLines.push(currentLine);
            }
            wrappedLines.slice(0, 14).forEach((line, idx) => {
              ctx.fillText(line, note.x + 4, note.y + 16 + idx * 18);
            });
          }
        }

        ctx.restore();
        return offscreen.toDataURL('image/png');
      } catch {
        return undefined;
      }
    }, []);

    const handleAnalyzeWhiteboard = useCallback(() => {
      if (isLoadingAI || !onAutoReadWhiteboard) return;
      const snap = captureSnapshotInternal();
      if (snap) {
        onAutoReadWhiteboard(snap);
      }
    }, [isLoadingAI, onAutoReadWhiteboard, captureSnapshotInternal]);

    const handleBoardScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
      const el = e.currentTarget;
      if (
        el.scrollTop > 0 &&
        el.scrollTop + el.clientHeight >= el.scrollHeight - 160 &&
        el.scrollHeight > lastExpandedScrollHeightRef.current
      ) {
        lastExpandedScrollHeightRef.current = el.scrollHeight;
        setExtraBottomSpacePx((prev) => Math.min(MAX_EXTRA_BOTTOM_SPACE_PX, prev + 400));
      }
    }, []);

    const handleUndoStroke = useCallback(() => {
      setStrokes((prev) => {
        if (prev.length === 0) return prev;
        const last = prev[prev.length - 1];
        setRedoStack((r) => [...r, last]);
        return prev.slice(0, -1);
      });
    }, []);

    const handleRedoStroke = useCallback(() => {
      setRedoStack((prevRedo) => {
        if (prevRedo.length === 0) return prevRedo;
        const restored = prevRedo[prevRedo.length - 1];
        setStrokes((s) => [...s, restored]);
        return prevRedo.slice(0, -1);
      });
    }, []);

    const handleClearStrokes = useCallback(() => {
      activeDrawingStrokeRef.current = null;
      setStrokes([]);
      setRedoStack([]);
      redrawStaticCanvas();
      redrawActiveCanvas();
    }, [redrawStaticCanvas, redrawActiveCanvas]);

    // Support Ctrl+Z, Ctrl+Y and Escape (exit text tool) when not typing in an input/textarea
    useEffect(() => {
      const onKeyDown = (e: KeyboardEvent) => {
        const activeTag = (document.activeElement as HTMLElement | null)?.tagName?.toLowerCase();
        if (activeTag === 'input' || activeTag === 'textarea') return;
        if (e.key === 'Escape' && textToolMode) {
          setTextToolMode(false);
          setDraftTextBox(null);
          return;
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
          if (e.shiftKey) {
            e.preventDefault();
            handleRedoStroke();
          } else {
            e.preventDefault();
            handleUndoStroke();
          }
        } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
          e.preventDefault();
          handleRedoStroke();
        }
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [handleUndoStroke, handleRedoStroke, textToolMode]);

    useImperativeHandle(
      ref,
      () => ({
        hasUserStrokes: () =>
          strokesRef.current.length > 0 ||
          textNotesRef.current.some((n) => n.text.trim().length > 0),
        clearStrokes: () => handleClearStrokes(),
        captureSnapshotPngBase64: () => captureSnapshotInternal(),
      }),
      [handleClearStrokes, captureSnapshotInternal]
    );

    const getCanvasRelativePoint = (e: React.PointerEvent<HTMLDivElement>): WhiteboardPoint => {
      const contentEl = boardContentRef.current;
      if (!contentEl) {
        return { x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY, pressure: e.pressure || 0.5 };
      }
      const rect = contentEl.getBoundingClientRect();
      return {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
        pressure: e.pressure && e.pressure > 0 ? e.pressure : 0.6,
      };
    };

    const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement;
      if (
        target.closest('button') ||
        target.closest('textarea') ||
        target.closest('input') ||
        target.closest('[data-whiteboard-note="true"]') ||
        target.closest('[data-glossary-term="true"]')
      ) {
        return;
      }

      if (e.pointerType === 'pen') {
        hasDetectedPenRef.current = true;
      }

      activePointersRef.current.set(e.pointerId, {
        pointerType: e.pointerType,
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        startTime: Date.now(),
      });

      const pointerCount = activePointersRef.current.size;

      // Illustrator-style Text Tool: click or drag a box directly on the board
      if (textToolMode) {
        const pt = getCanvasRelativePoint(e);
        setDraftTextBox({
          startX: pt.x,
          startY: pt.y,
          currentX: pt.x,
          currentY: pt.y,
          pointerId: e.pointerId,
        });
        return;
      }

      // Multi-finger touch gesture (2 fingers scroll/undo, 3 fingers redo)
      if (pointerCount >= 2) {
        activeDrawingStrokeRef.current = null;
        redrawActiveCanvas();

        const ys = Array.from(activePointersRef.current.values()).map(
          (p: { lastY: number }) => p.lastY
        );
        const avgY = ys.reduce((a, b) => a + b, 0) / ys.length;

        if (!multiTouchGestureRef.current) {
          multiTouchGestureRef.current = {
            maxCount: pointerCount,
            startTime: Date.now(),
            maxMoveDistance: 0,
            lastAvgY: avgY,
          };
        } else {
          multiTouchGestureRef.current.maxCount = Math.max(
            multiTouchGestureRef.current.maxCount,
            pointerCount
          );
          multiTouchGestureRef.current.lastAvgY = avgY;
        }
        return;
      }

      multiTouchGestureRef.current = null;

      // Palm rejection / Pen-only check
      const isRejectedTouch =
        e.pointerType === 'touch' && (penOnlyMode || hasDetectedPenRef.current);
      if (isRejectedTouch) {
        return;
      }

      const pt = getCanvasRelativePoint(e);
      activeDrawingStrokeRef.current = {
        id: `stk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        points: [pt],
        pointerType: e.pointerType,
      };
      redrawActiveCanvas();
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      if (draftTextBoxRef.current && draftTextBoxRef.current.pointerId === e.pointerId) {
        const pt = getCanvasRelativePoint(e);
        setDraftTextBox((prev) =>
          prev && prev.pointerId === e.pointerId
            ? { ...prev, currentX: pt.x, currentY: pt.y }
            : prev
        );
        return;
      }

      const tracked = activePointersRef.current.get(e.pointerId);
      if (tracked) {
        const moveDist = Math.hypot(e.clientX - tracked.startX, e.clientY - tracked.startY);
        tracked.lastX = e.clientX;
        tracked.lastY = e.clientY;
        if (multiTouchGestureRef.current) {
          multiTouchGestureRef.current.maxMoveDistance = Math.max(
            multiTouchGestureRef.current.maxMoveDistance,
            moveDist
          );
        }
      }

      const pointerCount = activePointersRef.current.size;

      // 2-finger drag scrolls the whiteboard vertically
      if (pointerCount >= 2 && multiTouchGestureRef.current) {
        const ys = Array.from(activePointersRef.current.values()).map(
          (p: { lastY: number }) => p.lastY
        );
        const avgY = ys.reduce((a, b) => a + b, 0) / ys.length;
        const deltaY = multiTouchGestureRef.current.lastAvgY - avgY;
        multiTouchGestureRef.current.lastAvgY = avgY;
        if (boardScrollRef.current && Math.abs(deltaY) > 0.5) {
          boardScrollRef.current.scrollTop += deltaY;
        }
        return;
      }

      // 1-finger touch scroll when penOnlyMode (or automatic palm rejection after pen detected) is active
      if (
        pointerCount === 1 &&
        e.pointerType === 'touch' &&
        (penOnlyMode || hasDetectedPenRef.current) &&
        tracked
      ) {
        const dy = tracked.startY - e.clientY;
        tracked.startY = e.clientY;
        if (boardScrollRef.current) {
          boardScrollRef.current.scrollTop += dy;
        }
        return;
      }

      if (!activeDrawingStrokeRef.current) return;
      const pt = getCanvasRelativePoint(e);
      activeDrawingStrokeRef.current.points.push(pt);
      const cachedScrollH = cachedBoardMetricsRef.current.scrollHeight;
      if (
        cachedScrollH > 0 &&
        pt.y >= cachedScrollH - 160 &&
        cachedScrollH > lastExpandedScrollHeightRef.current
      ) {
        lastExpandedScrollHeightRef.current = cachedScrollH;
        setExtraBottomSpacePx((prev) => Math.min(MAX_EXTRA_BOTTOM_SPACE_PX, prev + 400));
      }
      redrawActiveCanvas();
    };

    const handlePointerUpOrCancel = (e: React.PointerEvent<HTMLDivElement>) => {
      activePointersRef.current.delete(e.pointerId);

      if (draftTextBoxRef.current && draftTextBoxRef.current.pointerId === e.pointerId) {
        const box = draftTextBoxRef.current;
        setDraftTextBox(null);
        const contentW = boardContentRef.current?.clientWidth || 520;
        const dragW = Math.abs(box.currentX - box.startX);
        const rawX = dragW >= 24 ? Math.min(box.startX, box.currentX) : box.startX;
        const rawY = dragW >= 24 ? Math.min(box.startY, box.currentY) : box.startY;
        const clampedX = Math.max(8, Math.min(contentW - 116, Math.round(rawX)));
        const clampedY = Math.max(8, Math.round(rawY));
        const maxAvailableW = Math.max(110, contentW - clampedX - 12);
        const computedW =
          dragW >= 24
            ? Math.max(110, Math.min(maxAvailableW, Math.round(dragW)))
            : Math.min(240, maxAvailableW);

        const newNote: WhiteboardTextNote = {
          id: `note_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          x: clampedX,
          y: clampedY,
          width: computedW,
          text: '',
        };
        setTextNotes((prev) => [...prev, newNote]);
        setActiveNoteId(newNote.id);
        if (isMuted) {
          onUserDrawWhileMuted();
        }
        return;
      }

      if (activePointersRef.current.size === 0 && multiTouchGestureRef.current) {
        const gesture = multiTouchGestureRef.current;
        multiTouchGestureRef.current = null;
        const elapsed = Date.now() - gesture.startTime;
        if (elapsed < 280 && gesture.maxMoveDistance < 18) {
          if (gesture.maxCount === 2) {
            handleUndoStroke();
          } else if (gesture.maxCount >= 3) {
            handleRedoStroke();
          }
        }
        return;
      }

      if (activeDrawingStrokeRef.current) {
        const finishedStroke = activeDrawingStrokeRef.current;
        activeDrawingStrokeRef.current = null;
        redrawActiveCanvas();
        if (finishedStroke.points.length > 0) {
          setStrokes((prev) => [...prev, finishedStroke]);
          setRedoStack([]);
          if (isMuted) {
            onUserDrawWhileMuted();
          }
        }
      }
    };

    // Filter stem media not attached to options
    const optionMediaUrls = new Set<string>();
    for (const opt of question.options || []) {
      if (opt.media_url) optionMediaUrls.add(opt.media_url);
      if (Array.isArray(opt.media)) {
        for (const m of opt.media) {
          if (m?.url) optionMediaUrls.add(m.url);
        }
      }
    }
    const stemMedia = (question.media || []).filter(
      (item) => item?.url && !optionMediaUrls.has(item.url)
    );

    const examHeaderTitle = [
      question.metadata.exam_board || question.database_name || 'ENEM',
      question.metadata.year ? String(question.metadata.year) : '',
    ]
      .filter(Boolean)
      .join(' ');

    const ottoStatusLabel = isMuted
      ? 'silenciado'
      : isLoadingAI
      ? 'escrevendo'
      : isRecording
      ? 'ouvindo'
      : effectiveIsSpeaking
      ? 'falando'
      : isSpeechSessionActive && effectiveSpeechPaused
      ? 'pausado'
      : 'pronto';

    const cleanPendingText = pendingStudentText
      ? stripInternalBracketedNotes(pendingStudentText)
      : '';

    const hasBoardContent =
      strokes.length > 0 || textNotes.some((n) => n.text.trim().length > 0);

    const dynamicMinHeightPx = Math.min(
      MAX_CANVAS_HEIGHT_PX,
      Math.max(
        480,
        Math.ceil(
          Math.max(boardViewportHeight, lastKnownFlowHeightRef.current, getMaxUserAnnotationY()) +
            extraBottomSpacePx
        )
      )
    );

    if (typeof document === 'undefined') return null;

    return createPortal(
      <div
        className="fixed inset-0 z-[52] flex flex-col bg-canvas text-primary select-none overflow-hidden"
        style={{ height: '100dvh' }}
        role="dialog"
        aria-modal="true"
        aria-label="Otto e Lousa ao Vivo em Modo Paisagem"
      >
        {/* Minimalist Top Bar (48px) hiding default app header */}
        <header className="h-12 px-2.5 sm:px-3.5 border-b border-border bg-surface-subtle flex items-center justify-between gap-1.5 sm:gap-2 shrink-0">
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
            <SilenonLogo size={22} />
            <span className="text-xs font-semibold text-primary truncate">
              {examHeaderTitle} • Q{question.sequence_id}
            </span>
            <span className="hidden sm:inline-flex px-2 py-0.5 rounded-pill bg-surface border border-border text-[10px] font-medium text-secondary shrink-0">
              {question.metadata.subject}
            </span>
          </div>

          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            {onAutoReadWhiteboard && (
              <button
                type="button"
                disabled={isLoadingAI || !hasBoardContent}
                onClick={handleAnalyzeWhiteboard}
                className="w-9 h-9 inline-flex items-center justify-center rounded-control bg-surface hover:bg-surface-hover text-secondary hover:text-primary border border-border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                title="Analisar lousa: enviar rabiscos e textos para o Otto"
                aria-label="Analisar lousa"
              >
                <ScanSearch className="w-4 h-4 text-accent" aria-hidden="true" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setTextToolMode((prev) => !prev)}
              aria-pressed={textToolMode}
              className={`w-9 h-9 inline-flex items-center justify-center rounded-control border transition-colors cursor-pointer ${
                textToolMode
                  ? 'bg-accent-subtle text-accent border-accent-subtle-border'
                  : 'bg-surface hover:bg-surface-hover text-secondary hover:text-primary border-border'
              }`}
              title="Ferramenta Texto: clique ou arraste na lousa para escrever no local"
              aria-label="Ferramenta Texto"
            >
              <Type className="w-4 h-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => {
                setPenOnlyMode((prev) => !prev);
                setTextToolMode(false);
              }}
              aria-pressed={penOnlyMode}
              className={`w-9 h-9 inline-flex items-center justify-center rounded-control border transition-colors cursor-pointer ${
                penOnlyMode
                  ? 'bg-accent-subtle text-accent border-accent-subtle-border'
                  : 'bg-surface hover:bg-surface-hover text-secondary hover:text-primary border-border'
              }`}
              title="Somente caneta: apenas S Pen / Apple Pencil desenha e 1 dedo rola a lousa"
              aria-label="Modo somente caneta"
            >
              <PenTool className="w-4 h-4" aria-hidden="true" />
            </button>

            {strokes.length > 0 && (
              <button
                type="button"
                onClick={handleClearStrokes}
                className="w-9 h-9 inline-flex items-center justify-center rounded-control bg-surface hover:bg-surface-hover text-secondary hover:text-primary border border-border transition-colors cursor-pointer"
                title="Limpar rabiscos da lousa"
                aria-label="Limpar rabiscos"
              >
                <Eraser className="w-4 h-4" aria-hidden="true" />
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                handleClearStrokes();
                setTextNotes([]);
                setDraftTextBox(null);
                setStepTopMargins({});
                setExtraBottomSpacePx(INITIAL_EXTRA_BOTTOM_SPACE_PX);
                assignedStepIdsRef.current.clear();
                lastKnownFlowHeightRef.current = 0;
                lastExpandedScrollHeightRef.current = 0;
                onClearBoardNotes();
              }}
              className="w-9 h-9 inline-flex items-center justify-center rounded-control bg-surface hover:bg-surface-hover text-secondary hover:text-primary border border-border transition-colors cursor-pointer"
              title="Limpar lousa (anotações, textos e rabiscos)"
              aria-label="Limpar lousa"
            >
              <Trash2 className="w-4 h-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 inline-flex items-center justify-center rounded-control bg-surface hover:bg-surface-hover text-primary border border-border transition-colors cursor-pointer"
              title="Sair da Lousa ao Vivo"
              aria-label="Sair da Lousa ao Vivo"
            >
              <LogOut className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* Main Split Layout: Responsive vertical stack in portrait | Left 42% Question / Right 58% Whiteboard in landscape */}
        <div className="flex-1 min-h-0 flex flex-col sm:flex-row overflow-hidden">
          {/* LEFT / TOP COLUMN: Scrollable Question & Options A-E */}
          <div className="w-full h-[38%] sm:h-full sm:w-[42%] shrink-0 overflow-y-auto border-b sm:border-b-0 sm:border-r border-border bg-surface p-3.5 sm:p-4 space-y-3 select-text">
            <div className="text-[10px] font-bold tracking-wider uppercase text-muted">
              ENUNCIADO
            </div>

            {question.associated_context?.has_associated_context &&
              question.associated_context?.content && (
                <div className="p-2.5 rounded-card bg-surface-subtle border border-border text-xs text-secondary leading-relaxed whitespace-pre-line">
                  {question.associated_context.content}
                </div>
              )}

            <div className="text-xs sm:text-sm text-primary leading-relaxed whitespace-pre-line font-medium">
              {question.stem.full_text}
            </div>

            {stemMedia.length > 0 && (
              <div className="space-y-2">
                {stemMedia.map((item, idx) => (
                  <div
                    key={idx}
                    className="rounded-card overflow-hidden border border-border bg-surface-subtle p-1.5"
                  >
                    <QuestionMediaRenderer
                      url={item.url}
                      alt={item.alt_text}
                      type={item.type}
                    />
                  </div>
                ))}
              </div>
            )}

            {/* Options A-E synced with Otto & Student strikes */}
            <div className="space-y-2 pt-1 select-none">
              {(question.options || []).map((opt) => {
                const isStriked = eliminatedOptions.includes(opt.letter);
                const isSelected = selectedLetter === opt.letter;
                const isHighlightedByOtto = ottoHighlightedLetter === opt.letter;

                return (
                  <div
                    key={opt.letter}
                    onClick={() => onSelectOption?.(opt.letter)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      onToggleStrikeOption?.(opt.letter);
                    }}
                    className={`group flex items-start gap-2.5 p-2.5 rounded-control border transition-all cursor-pointer ${
                      isStriked
                        ? 'border-dashed border-border bg-surface-subtle/50 opacity-55'
                        : isSelected || isHighlightedByOtto
                        ? 'border-accent bg-accent-subtle/40 shadow-2xs'
                        : 'border-border bg-surface-subtle hover:border-border-hover'
                    }`}
                  >
                    <span
                      className={`w-6 h-6 rounded-pill flex items-center justify-center text-[11px] font-bold shrink-0 mt-0.5 ${
                        isSelected || isHighlightedByOtto
                          ? 'bg-accent text-accent-contrast'
                          : 'bg-surface border border-border text-secondary'
                      }`}
                    >
                      {opt.letter}
                    </span>

                    <div
                      className={`flex-1 min-w-0 text-xs leading-relaxed pt-0.5 ${
                        isStriked ? 'line-through text-muted decoration-danger' : 'text-primary'
                      }`}
                    >
                      {opt.text && <div>{opt.text}</div>}
                      {opt.media && opt.media.length > 0 && (
                        <div className="pt-1 space-y-1.5">
                          {opt.media.map((m, mIdx) => (
                            <div
                              key={mIdx}
                              className="rounded-control overflow-hidden border border-border bg-surface p-1"
                            >
                              <QuestionMediaRenderer
                                url={m.url}
                                alt={m.alt_text || `Alternativa ${opt.letter}`}
                                type={m.type}
                              />
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-1 shrink-0 pt-0.5">
                      {isStriked && (
                        <span className="text-[10px] font-medium text-danger">eliminada</span>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleStrikeOption?.(opt.letter);
                        }}
                        aria-pressed={isStriked}
                        aria-label={
                          isStriked
                            ? `Restaurar alternativa ${opt.letter}`
                            : `Riscar alternativa ${opt.letter}`
                        }
                        className={`w-9 h-9 inline-flex items-center justify-center rounded-control transition-colors transition-opacity cursor-pointer ${
                          isStriked
                            ? 'text-danger bg-danger-bg/60 opacity-100'
                            : 'text-muted hover:text-danger hover:bg-surface-hover opacity-100 sm:opacity-65 sm:group-hover:opacity-100 focus-visible:opacity-100'
                        }`}
                        title={isStriked ? 'Restaurar alternativa' : 'Riscar alternativa'}
                      >
                        <Scissors className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* RIGHT COLUMN (58%): OTTO'S INFINITE LIVE WHITEBOARD (Clean smooth background) */}
          <div className="flex-1 min-w-0 h-full flex flex-col bg-surface-inset relative overflow-hidden">
            {/* Scrollable Continuous Whiteboard Roll */}
            <div
              ref={boardScrollRef}
              onScroll={handleBoardScroll}
              className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain relative"
              style={{
                touchAction: penOnlyMode ? 'pan-y' : 'none',
              }}
            >
              <div
                ref={boardContentRef}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUpOrCancel}
                onPointerCancel={handlePointerUpOrCancel}
                style={{ minHeight: `${dynamicMinHeightPx}px` }}
                className={`relative min-h-full px-5 pt-4 pb-16 space-y-5 ${
                  textToolMode ? 'cursor-crosshair' : ''
                }`}
              >
                {/* Layered Transparent Drawing Canvases: Static finalized strokes + Lightweight active stroke */}
                <canvas
                  ref={staticCanvasRef}
                  className="absolute inset-0 pointer-events-none z-10"
                />
                <canvas
                  ref={activeCanvasRef}
                  className="absolute inset-0 pointer-events-none z-10"
                />

                {/* Live Illustrator-style drag preview box while placing inline text */}
                {draftTextBox && (
                  <div
                    style={{
                      left: `${Math.min(draftTextBox.startX, draftTextBox.currentX)}px`,
                      top: `${Math.min(draftTextBox.startY, draftTextBox.currentY)}px`,
                      width: `${Math.max(24, Math.abs(draftTextBox.currentX - draftTextBox.startX))}px`,
                      height: `${Math.max(28, Math.abs(draftTextBox.currentY - draftTextBox.startY))}px`,
                    }}
                    className="absolute z-20 pointer-events-none rounded-control border border-dashed border-accent bg-accent-subtle/20"
                  />
                )}

                {/* Direct Inline Transparent Text Boxes (Illustrator-style) with explicit delete control */}
                {textNotes.map((note) => {
                  const isEditing = activeNoteId === note.id;
                  return (
                    <div
                      key={note.id}
                      data-whiteboard-note="true"
                      style={{
                        left: `${note.x}px`,
                        top: `${note.y}px`,
                        width: `${note.width}px`,
                      }}
                      className="group/note absolute z-20"
                    >
                      <button
                        type="button"
                        onPointerDown={(e) => e.stopPropagation()}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveNoteId((prev) => (prev === note.id ? null : prev));
                          setTextNotes((prev) => prev.filter((n) => n.id !== note.id));
                        }}
                        aria-label="Excluir anotação de texto"
                        title="Excluir anotação"
                        className={`absolute -top-4 -right-4 z-30 w-9 h-9 rounded-pill border border-border bg-surface text-muted hover:text-danger hover:border-danger-border shadow-xs inline-flex items-center justify-center transition-opacity cursor-pointer ${
                          isEditing
                            ? 'opacity-100'
                            : 'opacity-90 sm:opacity-65 sm:group-hover/note:opacity-100 focus-visible:opacity-100'
                        }`}
                      >
                        <X className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                      <textarea
                        rows={1}
                        autoFocus={isEditing}
                        value={note.text}
                        ref={(el) => {
                          if (!el) return;
                          el.style.height = 'auto';
                          el.style.height = `${Math.max(28, el.scrollHeight)}px`;
                        }}
                        onFocus={() => setActiveNoteId(note.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.preventDefault();
                            e.currentTarget.blur();
                          }
                        }}
                        onBlur={() => {
                          setActiveNoteId((prev) => (prev === note.id ? null : prev));
                          setTextNotes((prev) => {
                            const target = prev.find((n) => n.id === note.id);
                            if (!target) return prev;
                            const trimmed = target.text.trim();
                            if (!trimmed) {
                              return prev.filter((n) => n.id !== note.id);
                            }
                            return prev.map((n) =>
                              n.id === note.id ? { ...n, text: trimmed } : n
                            );
                          });
                        }}
                        onChange={(e) => {
                          const el = e.currentTarget;
                          el.style.height = 'auto';
                          el.style.height = `${Math.max(28, el.scrollHeight)}px`;
                          const val = e.target.value;
                          setTextNotes((prev) =>
                            prev.map((n) => (n.id === note.id ? { ...n, text: val } : n))
                          );
                          if (isMuted) {
                            onUserDrawWhileMuted();
                          }
                        }}
                        placeholder="Texto..."
                        aria-label="Caixa de texto na lousa"
                        className={`w-full px-1.5 py-1 pr-5 rounded-control text-xs sm:text-sm font-medium text-primary placeholder:text-muted/70 focus:outline-none resize-none overflow-hidden leading-snug select-text transition-colors ${
                          isEditing
                            ? 'bg-surface/45 border border-dashed border-accent/70'
                            : 'bg-transparent border border-transparent hover:border-border/60'
                        }`}
                      />
                    </div>
                  );
                })}

                {errorBanner && (
                  <div className="relative z-20 px-2.5 py-2 rounded-card bg-danger-bg border border-danger-border text-danger text-xs flex items-start gap-2">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                    <span className="break-words leading-snug">{errorBanner}</span>
                  </div>
                )}

                {interactions.length === 0 &&
                  !cleanPendingText &&
                  !isLoadingAI &&
                  textNotes.length === 0 &&
                  strokes.length === 0 && (
                    <div className="py-10 space-y-1.5 text-secondary max-w-md">
                      <p className="text-sm font-semibold text-primary">
                        Fale seu raciocínio ou desenhe na lousa.
                      </p>
                    </div>
                  )}

                {/* Continuous Flow of Otto's Notes Directly on the Whiteboard */}
                <div ref={stepsContainerRef} className="space-y-4">
                  {interactions.map((item) => {
                    const noteContent = stripInternalBracketedNotes(
                      item.whiteboardMarkdown || item.aiSpokenResponse
                    );
                    if (!noteContent) return null;
                    const extraTopMargin = stepTopMargins[item.id] || 0;
                    const rawStudentTranscript = stripInternalBracketedNotes(
                      item.studentTranscript || ''
                    );
                    const visibleStudentTranscript =
                      rawStudentTranscript && !/^\[[^\]]+\]$/.test(rawStudentTranscript)
                        ? rawStudentTranscript
                        : '';

                    return (
                      <div
                        key={item.id}
                        style={extraTopMargin > 0 ? { marginTop: `${extraTopMargin}px` } : undefined}
                        className="pb-3 border-b border-border/30 last:border-b-0 space-y-2"
                      >
                        {visibleStudentTranscript && (
                          <div className="text-xs font-medium text-primary bg-surface-subtle/80 border border-border/60 rounded-card px-2.5 py-1.5 w-fit max-w-full whitespace-pre-wrap select-text">
                            {visibleStudentTranscript}
                          </div>
                        )}
                        <WhiteboardNoteContent
                          markdown={noteContent}
                          glossary={item.glossary}
                        />
                      </div>
                    );
                  })}
                </div>

                {(cleanPendingText || isLoadingAI) && (
                  <div className="space-y-2 text-xs text-secondary">
                    {cleanPendingText && (
                      <div className="text-xs font-medium text-primary bg-surface-subtle/80 border border-border/60 rounded-card px-2.5 py-1.5 w-fit max-w-full whitespace-pre-wrap select-text">
                        {cleanPendingText}
                      </div>
                    )}
                    {isLoadingAI && (
                      <div className="inline-flex items-center gap-2 text-xs text-accent font-medium">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Otto escrevendo na lousa...</span>
                      </div>
                    )}
                  </div>
                )}

                <div ref={boardEndRef} />
              </div>
            </div>

            {/* Optional Quick Text Input Bar above Dock */}
            {isTextInputOpen && (
              <div className="px-3.5 py-2 border-t border-border bg-surface flex items-center gap-2 shrink-0 z-30">
                <input
                  type="text"
                  value={draftTranscript}
                  onChange={(e) => onDraftChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && draftTranscript.trim() && !isLoadingAI) {
                      e.preventDefault();
                      onSubmitReasoning();
                    }
                  }}
                  placeholder="Digite sua dúvida ou passo para o Otto... (Enter)"
                  className="flex-1 min-w-0 px-3 py-1.5 rounded-control bg-surface-subtle border border-border text-xs text-primary placeholder:text-muted focus:outline-none focus:border-accent"
                  autoFocus
                />
                <button
                  type="button"
                  disabled={isLoadingAI || !draftTranscript.trim()}
                  onClick={() => onSubmitReasoning()}
                  className="h-9 px-3 rounded-control theme-btn-accent text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                >
                  <Send className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Enviar</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsTextInputOpen(false)}
                  className="w-9 h-9 inline-flex items-center justify-center rounded-control text-muted hover:text-primary hover:bg-surface-hover cursor-pointer"
                  aria-label="Fechar campo de texto"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            )}

            {/* BOTTOM DOCK INSIDE BOARD: OTTO CHARACTER + LIVE STATE + VOICE/TEXT CONTROLS */}
            <div className="px-2.5 sm:px-3.5 py-2 border-t border-border bg-surface-subtle flex flex-wrap items-center justify-between gap-x-2.5 gap-y-2 shrink-0 z-30">
              <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                <ProtagonistAvatar
                  size={42}
                  isSpeaking={effectiveIsSpeaking}
                  isListening={isRecording}
                  isLoading={isLoadingAI}
                  isMuted={isMuted}
                  onClick={onToggleMute}
                />

                <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
                  <span className="text-xs font-bold text-primary leading-none">Otto</span>

                  {/* 4 minimalist audio bars */}
                  <div className="flex items-end gap-0.5 h-3.5 shrink-0" aria-hidden="true">
                    {[10, 14, 8, 12].map((barH, i) => (
                      <span
                        key={i}
                        style={{
                          height:
                            !isMuted && (effectiveIsSpeaking || isRecording)
                              ? `${barH}px`
                              : '4px',
                        }}
                        className={`w-[3px] rounded-pill transition-all duration-150 ${
                          isMuted
                            ? 'bg-muted opacity-40'
                            : isRecording
                            ? 'bg-danger motion-safe:animate-pulse'
                            : effectiveIsSpeaking
                            ? 'bg-accent motion-safe:animate-pulse'
                            : 'bg-border-strong'
                        }`}
                      />
                    ))}
                  </div>

                  <span className="text-[11px] font-semibold text-accent leading-none whitespace-nowrap">
                    {ottoStatusLabel}
                  </span>
                </div>
              </div>

              {/* Right Dock Controls: Speech Pause/Stop, Texto & Mic */}
              <div className="flex flex-wrap items-center justify-end gap-1.5 sm:gap-2 ml-auto max-w-full">
                {isSpeechSessionActive && (
                  <>
                    <button
                      type="button"
                      onClick={handlePauseResumeSpeech}
                      className="w-9 h-9 rounded-control border border-border bg-surface hover:bg-surface-hover text-secondary hover:text-primary flex items-center justify-center transition-colors cursor-pointer shrink-0"
                      title={
                        effectiveSpeechPaused
                          ? 'Retomar fala do Otto'
                          : 'Pausar fala do Otto'
                      }
                      aria-label={effectiveSpeechPaused ? 'Retomar fala' : 'Pausar fala'}
                    >
                      {effectiveSpeechPaused ? (
                        <Play className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={handleStopSpeechClick}
                      className="w-9 h-9 rounded-control border border-border bg-surface hover:bg-surface-hover text-secondary hover:text-danger flex items-center justify-center transition-colors cursor-pointer shrink-0"
                      title="Parar fala do Otto"
                      aria-label="Parar fala"
                    >
                      <Square className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </>
                )}

                <button
                  type="button"
                  onClick={() => setIsTextInputOpen((prev) => !prev)}
                  className={`px-3 h-9 rounded-control border text-xs font-semibold transition-colors cursor-pointer ${
                    isTextInputOpen
                      ? 'bg-accent-subtle text-accent border-accent-subtle-border'
                      : 'bg-surface hover:bg-surface-hover text-secondary hover:text-primary border-border'
                  }`}
                >
                  Texto
                </button>

                {isRecording && draftTranscript.trim() && (
                  <button
                    type="button"
                    disabled={isLoadingAI}
                    onClick={() => onSubmitReasoning()}
                    className="px-3 h-9 rounded-control theme-btn-accent text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                    title="Enviar fala captada para o Otto"
                  >
                    <Send className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Enviar</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={isLoadingAI}
                  onClick={onMicButtonClick}
                  className={`w-11 h-9 rounded-control flex items-center justify-center transition-all cursor-pointer shrink-0 disabled:opacity-50 ${
                    isRecording
                      ? 'bg-danger text-danger-contrast'
                      : 'theme-btn-accent shadow-xs'
                  }`}
                  title={
                    isRecording
                      ? 'Parar gravação de voz'
                      : effectiveIsSpeaking
                      ? 'Interromper fala do Otto e falar'
                      : 'Falar com o Otto'
                  }
                  aria-label="Microfone do Otto"
                >
                  {isLoadingAI ? (
                    <Loader2 className="w-4 h-4 motion-safe:animate-spin" aria-hidden="true" />
                  ) : (
                    <Mic
                      className={`w-4 h-4 ${isRecording ? 'motion-safe:animate-pulse' : ''}`}
                      aria-hidden="true"
                    />
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>,
      document.body
    );
  }
);
