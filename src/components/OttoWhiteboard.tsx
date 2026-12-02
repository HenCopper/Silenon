import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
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
  StickyNote,
  GripHorizontal,
  Loader2,
  X,
  AlertCircle,
  ScanSearch,
} from 'lucide-react';
import { Question } from '../types/question';
import { QuestionChatInteraction } from '../lib/questionChatStorage';
import { sanitizeGeneratedSvg } from '../lib/striveSvgPipeline';
import { SilenonLogo } from './SilenonLogo';
import { OttoAvatar } from './OttoAvatar';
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
  text: string;
}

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

  const decoratePlainWithGlossary = (text: string, keyPrefix: string): React.ReactNode => {
    const entries = Object.entries(glossary || {}).filter(
      (entry): entry is [string, string] =>
        typeof entry[0] === 'string' &&
        typeof entry[1] === 'string' &&
        Boolean(entry[0].trim()) &&
        Boolean(entry[1].trim())
    );
    if (!text || entries.length === 0) return text;

    const sorted = [...entries].sort((a, b) => b[0].length - a[0].length);
    const pattern = sorted.map(([term]) => escapeRegExp(term.trim())).join('|');
    if (!pattern) return text;

    const regex = new RegExp(`(${pattern})`, 'gi');
    const parts = text.split(regex);
    if (parts.length <= 1) return text;

    return parts.map((part, idx) => {
      const matched = sorted.find(([term]) => term.trim().toLowerCase() === part.toLowerCase());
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
              className="fixed z-[71] w-64 rounded-xl border border-accent-subtle-border bg-surface p-3 shadow-xl space-y-1 text-xs"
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
  isSpeechPaused: boolean;
  isMuted: boolean;
  activeSpeakingInteractionId: string | null;
  synthesizingInteractionId: string | null;
  unavailableAudioIds: Record<string, boolean>;
  liveSpokenSnippet: string;
  draftTranscript: string;
  errorBanner: string | null;
  selectedLetter?: string;
  eliminatedOptions?: string[];
  ottoHighlightedLetter?: string;
  onSelectOption?: (letter: string) => void;
  onToggleStrikeOption?: (letter: string) => void;
  onToggleMute: () => void;
  onMicButtonClick: () => void;
  onDraftChange: (value: string) => void;
  onSubmitReasoning: (customText?: string) => void;
  onSpeakInteraction: (text: string, interactionId: string, forceRefresh?: boolean) => void;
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
      isSpeechPaused = false,
      isMuted = false,
      activeSpeakingInteractionId = null,
      synthesizingInteractionId = null,
      unavailableAudioIds = {},
      liveSpokenSnippet = '',
      draftTranscript = '',
      errorBanner = null,
      selectedLetter = '',
      eliminatedOptions = [],
      ottoHighlightedLetter,
      onSelectOption,
      onToggleStrikeOption,
      onToggleMute,
      onMicButtonClick,
      onDraftChange,
      onSubmitReasoning,
      onSpeakInteraction,
      onClearBoardNotes,
      onUserDrawWhileMuted,
      onAutoReadWhiteboard,
      onClose,
    },
    ref
  ) => {
    void isSpeechPaused;
    void activeSpeakingInteractionId;
    void synthesizingInteractionId;
    void unavailableAudioIds;
    void liveSpokenSnippet;
    void onSpeakInteraction;

    const [katexReady, setKatexReady] = useState(Boolean(katexCache));
    const [penOnlyMode, setPenOnlyMode] = useState<boolean>(false);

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
    const [extraBottomSpacePx, setExtraBottomSpacePx] = useState<number>(480);
    const [boardViewportHeight, setBoardViewportHeight] = useState<number>(480);

    const boardScrollRef = useRef<HTMLDivElement | null>(null);
    const boardContentRef = useRef<HTMLDivElement | null>(null);
    const stepsContainerRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const boardEndRef = useRef<HTMLDivElement | null>(null);

    const strokesRef = useRef<WhiteboardStroke[]>([]);
    strokesRef.current = strokes;

    const textNotesRef = useRef<WhiteboardTextNote[]>([]);
    textNotesRef.current = textNotes;

    const assignedStepIdsRef = useRef<Set<string>>(new Set());
    const lastKnownFlowHeightRef = useRef<number>(0);
    const lastExpandedScrollHeightRef = useRef<number>(0);

    const draggingNoteRef = useRef<{
      noteId: string;
      pointerId: number;
      startClientX: number;
      startClientY: number;
      initialX: number;
      initialY: number;
    } | null>(null);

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

    // Reset strokes/notes/margins/infinite-scroll space when switching questions
    useEffect(() => {
      setStrokes([]);
      setRedoStack([]);
      setTextNotes([]);
      setStepTopMargins({});
      setExtraBottomSpacePx(480);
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

    const redrawCanvas = useCallback(() => {
      const canvas = canvasRef.current;
      const contentEl = boardContentRef.current;
      if (!canvas || !contentEl) return;

      const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
      const width = Math.max(300, contentEl.clientWidth);
      let activeStrokeMaxY = 0;
      if (activeDrawingStrokeRef.current) {
        for (const pt of activeDrawingStrokeRef.current.points) {
          if (pt.y > activeStrokeMaxY) activeStrokeMaxY = pt.y;
        }
      }
      const height = Math.max(
        420,
        contentEl.scrollHeight,
        getMaxUserAnnotationY() + 180,
        activeStrokeMaxY + 180
      );

      if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
        canvas.width = Math.floor(width * dpr);
        canvas.height = Math.floor(height * dpr);
        canvas.style.width = `${width}px`;
        canvas.style.height = `${height}px`;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const strokeColor = getAccentColor();
      ctx.strokeStyle = strokeColor;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      const allStrokes = activeDrawingStrokeRef.current
        ? [...strokesRef.current, activeDrawingStrokeRef.current]
        : strokesRef.current;

      for (const stroke of allStrokes) {
        if (!stroke.points || stroke.points.length === 0) continue;
        if (stroke.points.length === 1) {
          const p = stroke.points[0];
          ctx.fillStyle = strokeColor;
          ctx.beginPath();
          ctx.arc(p.x, p.y, 1.8, 0, Math.PI * 2);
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
          ctx.lineWidth = Math.max(1.8, Math.min(4.5, 2.4 * (pt.pressure || 0.6)));
          ctx.quadraticCurveTo(prev.x, prev.y, midX, midY);
        }
        ctx.stroke();
      }
      ctx.restore();
    }, [getAccentColor, getMaxUserAnnotationY]);

    useEffect(() => {
      redrawCanvas();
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
      redrawCanvas,
    ]);

    useEffect(() => {
      if (typeof window === 'undefined') return;
      const syncViewportAndCanvas = () => {
        if (boardScrollRef.current && boardScrollRef.current.clientHeight > 0) {
          setBoardViewportHeight(boardScrollRef.current.clientHeight);
        }
        redrawCanvas();
      };
      syncViewportAndCanvas();
      window.addEventListener('resize', syncViewportAndCanvas);
      return () => window.removeEventListener('resize', syncViewportAndCanvas);
    }, [redrawCanvas]);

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
          const lines = note.text.split('\n').slice(0, 8);
          const noteW = 210;
          const noteH = 28 + lines.length * 18;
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
          ctx.font = 'bold 14px sans-serif';
          for (const note of nonEmptyNotes) {
            const lines = note.text.split('\n').slice(0, 8);
            const boxW = 200;
            const boxH = 16 + lines.length * 18;
            ctx.fillStyle = '#f8fafc';
            ctx.fillRect(note.x, note.y, boxW, boxH);
            ctx.strokeStyle = '#334155';
            ctx.lineWidth = 1.5;
            ctx.strokeRect(note.x, note.y, boxW, boxH);
            ctx.fillStyle = '#0f172a';
            lines.forEach((line, idx) => {
              ctx.fillText(line.slice(0, 36), note.x + 8, note.y + 18 + idx * 18);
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
        setExtraBottomSpacePx((prev) => prev + 400);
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
      redrawCanvas();
    }, [redrawCanvas]);

    const handleAddTextNote = useCallback(() => {
      const scrollEl = boardScrollRef.current;
      const contentEl = boardContentRef.current;
      const scrollTop = scrollEl?.scrollTop || 0;
      const clientW = contentEl?.clientWidth || 480;
      const maxAnnotationY = getMaxUserAnnotationY();
      const flowBottom = stepsContainerRef.current
        ? stepsContainerRef.current.offsetTop + stepsContainerRef.current.offsetHeight
        : 0;
      const baseTop = Math.max(scrollTop + 28, Math.min(scrollTop + 180, Math.max(flowBottom, maxAnnotationY) + 16));
      const newNote: WhiteboardTextNote = {
        id: `note_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        x: Math.max(16, Math.min(clientW - 220, 28 + (textNotesRef.current.length % 4) * 24)),
        y: Math.max(16, Math.round(baseTop)),
        text: '',
      };
      setTextNotes((prev) => [...prev, newNote]);
      setActiveNoteId(newNote.id);
      if (isMuted) {
        onUserDrawWhileMuted();
      }
    }, [getMaxUserAnnotationY, isMuted, onUserDrawWhileMuted]);

    // Support Ctrl+Z and Ctrl+Y on keyboard when not typing in an input/textarea
    useEffect(() => {
      const onKeyDown = (e: KeyboardEvent) => {
        const activeTag = (document.activeElement as HTMLElement | null)?.tagName?.toLowerCase();
        if (activeTag === 'input' || activeTag === 'textarea') return;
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
    }, [handleUndoStroke, handleRedoStroke]);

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

      // Multi-finger touch gesture (2 fingers scroll/undo, 3 fingers redo)
      if (pointerCount >= 2) {
        activeDrawingStrokeRef.current = null;
        redrawCanvas();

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
      redrawCanvas();
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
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
      const contentEl = boardContentRef.current;
      if (
        contentEl &&
        pt.y >= contentEl.scrollHeight - 160 &&
        contentEl.scrollHeight > lastExpandedScrollHeightRef.current
      ) {
        lastExpandedScrollHeightRef.current = contentEl.scrollHeight;
        setExtraBottomSpacePx((prev) => prev + 400);
      }
      redrawCanvas();
    };

    const handlePointerUpOrCancel = (e: React.PointerEvent<HTMLDivElement>) => {
      activePointersRef.current.delete(e.pointerId);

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
      : isSpeaking
      ? 'falando'
      : 'pronto';

    const cleanPendingText = pendingStudentText
      ? stripInternalBracketedNotes(pendingStudentText)
      : '';

    const hasBoardContent =
      strokes.length > 0 || textNotes.some((n) => n.text.trim().length > 0);

    const dynamicMinHeightPx = Math.max(
      480,
      Math.ceil(
        Math.max(boardViewportHeight, lastKnownFlowHeightRef.current, getMaxUserAnnotationY()) +
          extraBottomSpacePx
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
        {/* Minimalist Top Bar (44px) hiding default app header */}
        <header className="h-11 px-3 sm:px-3.5 border-b border-border bg-surface-subtle flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <SilenonLogo size={22} />
            <span className="text-xs font-semibold text-primary truncate">
              {examHeaderTitle} • Q{question.sequence_id}
            </span>
            <span className="hidden sm:inline-flex px-2 py-0.5 rounded-lg bg-surface border border-border text-[10px] font-medium text-secondary shrink-0">
              {question.metadata.subject}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 max-w-[65%] sm:max-w-none overflow-x-auto no-scrollbar">
            {onAutoReadWhiteboard && (
              <button
                type="button"
                disabled={isLoadingAI || !hasBoardContent}
                onClick={handleAnalyzeWhiteboard}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surface hover:bg-surface-hover text-secondary hover:text-primary border border-border text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                title="Enviar rabiscos e notas da lousa para o Otto analisar"
              >
                <ScanSearch className="w-3 h-3 text-accent" />
                <span>Analisar lousa</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleAddTextNote}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surface hover:bg-surface-hover text-secondary hover:text-primary border border-border text-[11px] font-medium transition-colors cursor-pointer"
              title="Adicionar nota de texto posicionável na lousa"
            >
              <StickyNote className="w-3 h-3 text-accent" />
              <span>Nota</span>
            </button>

            <button
              type="button"
              onClick={() => setPenOnlyMode((prev) => !prev)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer ${
                penOnlyMode
                  ? 'bg-accent-subtle text-accent border-accent-subtle-border font-semibold'
                  : 'bg-surface hover:bg-surface-hover text-secondary border-border'
              }`}
              title="Quando ativo, apenas S Pen / Apple Pencil desenha e 1 dedo rola a lousa"
            >
              <PenTool className="w-3 h-3" />
              <span>Só caneta</span>
            </button>

            {strokes.length > 0 && (
              <button
                type="button"
                onClick={handleClearStrokes}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surface hover:bg-surface-hover text-secondary hover:text-primary border border-border text-[11px] font-medium transition-colors cursor-pointer"
                title="Apagar apenas seus rabiscos feitos na lousa (2 dedos = desfazer)"
              >
                <Eraser className="w-3 h-3" />
                <span>Limpar rabiscos</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                handleClearStrokes();
                setTextNotes([]);
                setStepTopMargins({});
                setExtraBottomSpacePx(480);
                assignedStepIdsRef.current.clear();
                lastKnownFlowHeightRef.current = 0;
                lastExpandedScrollHeightRef.current = 0;
                onClearBoardNotes();
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surface hover:bg-surface-hover text-secondary hover:text-primary border border-border text-[11px] font-medium transition-colors cursor-pointer"
              title="Limpar anotações e rabiscos da lousa"
            >
              <Trash2 className="w-3 h-3" />
              <span>Limpar lousa</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-surface hover:bg-surface-hover text-primary border border-border text-[11px] font-semibold transition-colors cursor-pointer"
              title="Sair da Lousa ao Vivo"
            >
              <span>Sair</span>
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
                <div className="p-2.5 rounded-xl bg-surface-subtle border border-border text-xs text-secondary leading-relaxed whitespace-pre-line">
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
                    className="rounded-xl overflow-hidden border border-border bg-surface-subtle p-1.5"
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
                    className={`group flex items-start gap-2.5 p-2.5 rounded-xl border transition-all cursor-pointer ${
                      isStriked
                        ? 'border-dashed border-border bg-surface-subtle/50 opacity-55'
                        : isSelected || isHighlightedByOtto
                        ? 'border-accent bg-accent-subtle/40 shadow-2xs'
                        : 'border-border bg-surface-subtle hover:border-border-hover'
                    }`}
                  >
                    <span
                      className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0 mt-0.5 ${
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
                              className="rounded-lg overflow-hidden border border-border bg-surface p-1"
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
                        className={`p-1 rounded-lg transition-opacity cursor-pointer ${
                          isStriked
                            ? 'text-danger opacity-100'
                            : 'text-muted hover:text-danger opacity-0 group-hover:opacity-100'
                        }`}
                        title={isStriked ? 'Restaurar alternativa' : 'Riscar alternativa'}
                      >
                        <Scissors className="w-3 h-3" />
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
                className="relative min-h-full px-5 pt-4 pb-16 space-y-5"
              >
                {/* Transparent Drawing Canvas Overlay covering entire scrollable height */}
                <canvas
                  ref={canvasRef}
                  className="absolute inset-0 pointer-events-none z-10"
                />

                {/* Draggable / Positionable Student Text Notes on the Whiteboard */}
                {textNotes.map((note) => (
                  <div
                    key={note.id}
                    data-whiteboard-note="true"
                    style={{
                      left: `${note.x}px`,
                      top: `${note.y}px`,
                    }}
                    className="absolute z-20 w-52 rounded-xl border border-border bg-surface/95 shadow-md overflow-hidden"
                  >
                    <div
                      onPointerDown={(e) => {
                        if ((e.target as HTMLElement).closest('button')) return;
                        e.stopPropagation();
                        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                        draggingNoteRef.current = {
                          noteId: note.id,
                          pointerId: e.pointerId,
                          startClientX: e.clientX,
                          startClientY: e.clientY,
                          initialX: note.x,
                          initialY: note.y,
                        };
                      }}
                      onPointerMove={(e) => {
                        const drag = draggingNoteRef.current;
                        if (!drag || drag.noteId !== note.id || drag.pointerId !== e.pointerId) {
                          return;
                        }
                        e.stopPropagation();
                        const dx = e.clientX - drag.startClientX;
                        const dy = e.clientY - drag.startClientY;
                        const maxW = Math.max(240, (boardContentRef.current?.clientWidth || 520) - 180);
                        const nextX = Math.max(8, Math.min(maxW, Math.round(drag.initialX + dx)));
                        const nextY = Math.max(8, Math.round(drag.initialY + dy));
                        setTextNotes((prev) =>
                          prev.map((n) => (n.id === note.id ? { ...n, x: nextX, y: nextY } : n))
                        );
                      }}
                      onPointerUp={(e) => {
                        const drag = draggingNoteRef.current;
                        if (drag && drag.noteId === note.id && drag.pointerId === e.pointerId) {
                          e.stopPropagation();
                          draggingNoteRef.current = null;
                          if (isMuted) {
                            onUserDrawWhileMuted();
                          }
                        }
                      }}
                      onPointerCancel={() => {
                        draggingNoteRef.current = null;
                      }}
                      className="flex items-center justify-between px-2.5 py-1 bg-surface-subtle border-b border-border cursor-grab active:cursor-grabbing touch-none select-none"
                    >
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-secondary">
                        <GripHorizontal className="w-3 h-3 text-muted" />
                        <span>Nota</span>
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setTextNotes((prev) => prev.filter((n) => n.id !== note.id));
                        }}
                        className="p-0.5 rounded text-muted hover:text-danger transition-colors cursor-pointer"
                        title="Remover nota"
                        aria-label="Remover nota"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                    <textarea
                      rows={2}
                      autoFocus={activeNoteId === note.id}
                      value={note.text}
                      onFocus={() => setActiveNoteId(note.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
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
                          return prev.map((n) => (n.id === note.id ? { ...n, text: trimmed } : n));
                        });
                      }}
                      onChange={(e) => {
                        const val = e.target.value;
                        setTextNotes((prev) =>
                          prev.map((n) => (n.id === note.id ? { ...n, text: val } : n))
                        );
                        if (isMuted) {
                          onUserDrawWhileMuted();
                        }
                      }}
                      placeholder="Escreva sua anotação..."
                      className="w-full px-2.5 py-1.5 text-xs bg-transparent text-primary placeholder:text-muted focus:outline-none resize-y leading-snug select-text"
                    />
                  </div>
                ))}

                {errorBanner && (
                  <div className="relative z-20 px-2.5 py-1.5 rounded-xl bg-danger-bg border border-danger-border text-danger text-xs flex items-center gap-2">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{errorBanner}</span>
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
                          <div className="text-xs font-medium text-primary bg-surface-subtle/80 border border-border/60 rounded-lg px-2.5 py-1.5 w-fit max-w-full whitespace-pre-wrap select-text">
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
                      <div className="text-xs font-medium text-primary bg-surface-subtle/80 border border-border/60 rounded-lg px-2.5 py-1.5 w-fit max-w-full whitespace-pre-wrap select-text">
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
                  className="flex-1 min-w-0 px-3 py-1.5 rounded-xl bg-surface-subtle border border-border text-xs text-primary placeholder:text-muted focus:outline-none focus:border-accent"
                  autoFocus
                />
                <button
                  type="button"
                  disabled={isLoadingAI || !draftTranscript.trim()}
                  onClick={() => onSubmitReasoning()}
                  className="px-3 py-1.5 rounded-xl theme-btn-accent text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Enviar</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsTextInputOpen(false)}
                  className="p-1.5 rounded-lg text-muted hover:text-primary cursor-pointer"
                  aria-label="Fechar campo de texto"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* BOTTOM DOCK INSIDE BOARD: OTTO CHARACTER + LIVE STATE + VOICE/TEXT CONTROLS */}
            <div className="px-3.5 py-2 border-t border-border bg-surface-subtle flex items-center justify-between gap-3 shrink-0 z-30">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <OttoAvatar
                  size={42}
                  isSpeaking={isSpeaking}
                  isListening={isRecording}
                  isLoading={isLoadingAI}
                  isMuted={isMuted}
                  onClick={onToggleMute}
                />

                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="text-xs font-bold text-primary leading-none">Otto</span>

                  {/* 4 minimalist audio bars */}
                  <div className="flex items-end gap-0.5 h-3.5 shrink-0" aria-hidden="true">
                    {[10, 14, 8, 12].map((barH, i) => (
                      <span
                        key={i}
                        style={{
                          height:
                            !isMuted && (isSpeaking || isRecording)
                              ? `${barH}px`
                              : '4px',
                        }}
                        className={`w-[3px] rounded-full transition-all duration-150 ${
                          isMuted
                            ? 'bg-muted opacity-40'
                            : isRecording
                            ? 'bg-danger animate-pulse'
                            : isSpeaking
                            ? 'bg-accent animate-pulse'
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

              {/* Right Dock Controls: Texto & Mic */}
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsTextInputOpen((prev) => !prev)}
                  className={`px-3 h-9 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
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
                    className="px-3 h-9 rounded-xl theme-btn-accent text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                    title="Enviar fala captada para o Otto"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Enviar</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={isLoadingAI}
                  onClick={onMicButtonClick}
                  className={`w-11 h-9 rounded-xl flex items-center justify-center transition-all cursor-pointer shrink-0 disabled:opacity-50 ${
                    isRecording
                      ? 'bg-danger text-danger-contrast'
                      : 'theme-btn-accent shadow-xs'
                  }`}
                  title={
                    isRecording
                      ? 'Parar gravação de voz'
                      : isSpeaking
                      ? 'Interromper fala do Otto e falar'
                      : 'Falar com o Otto'
                  }
                  aria-label="Microfone do Otto"
                >
                  {isLoadingAI ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Mic className={`w-4 h-4 ${isRecording ? 'animate-pulse' : ''}`} />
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
