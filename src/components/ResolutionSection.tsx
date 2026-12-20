import React, { useState, useEffect } from 'react';
import { 
  CheckCircle2, 
  BookOpen, 
  ChevronDown, 
  ChevronUp, 
  BrainCircuit, 
  FileEdit, 
  Save,
  Loader2
} from 'lucide-react';
import { QuestionMetadata, QuestionOption, QuestionResolution, SRSRating, SRSItem } from '../types/question';
import { hasAnyAIKey, isGenericResolutionText } from '../lib/aiOrchestrator';
import { QuestionMediaRenderer } from './QuestionMediaRenderer';
import { MarkdownRenderer } from './MarkdownRenderer';

interface ResolutionSectionProps {
  resolution: QuestionResolution;
  options?: QuestionOption[];
  metadata?: QuestionMetadata;
  isCorrect: boolean;
  selectedLetter: string;
  srsItem?: SRSItem;
  onRateSRS?: (rating: SRSRating) => void;
  note: string;
  onSaveNote: (note: string) => void;
  isGenerating?: boolean;
}

export const ResolutionSection: React.FC<ResolutionSectionProps> = ({
  resolution,
  options,
  metadata,
  isCorrect,
  selectedLetter,
  note,
  onSaveNote,
  isGenerating = false,
}) => {
  const [showCoT, setShowCoT] = useState(false);
  const [editingNote, setEditingNote] = useState(false);
  const [currentNote, setCurrentNote] = useState(note);

  useEffect(() => {
    setShowCoT(false);
  }, [isCorrect, selectedLetter]);

  useEffect(() => {
    setCurrentNote(note);
  }, [note]);

  useEffect(() => {
    setEditingNote(false);
  }, [resolution]);

  const rawCotContent = resolution.cot_reasoning || (resolution as any).chain_of_thought || (resolution as any).raciocinio || (resolution as any).passo_a_passo || (resolution as any).resolucao || '';
  const cotContent = isGenericResolutionText(rawCotContent) ? '' : rawCotContent;
  const deducedAnswer = (resolution.deduced_answer || (resolution as any).gabarito || (resolution as any).correct_answer || '').toUpperCase();
  const hasConfiguredAIKey = hasAnyAIKey();
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

  const markedLetter = (selectedLetter || deducedAnswer || '').trim().toUpperCase();
  const selectedOption = Array.isArray(options)
    ? options.find((opt) => String(opt.letter || '').trim().toUpperCase() === markedLetter)
    : undefined;
  const selectedOptionComment =
    selectedOption && !isGenericResolutionText(selectedOption.why_wrong_or_right)
      ? selectedOption.why_wrong_or_right.trim()
      : '';
  const singlePedagogicalComment = selectedOptionComment;

  const habilidadeInep = metadata?.habilidade_inep?.trim() || '';
  const triSummary = (() => {
    if (!metadata) return '';
    if (metadata.in_item_aban) {
      return metadata.tx_motivo_aban?.trim() || metadata.tri?.difficulty_label?.trim() || 'Item não calibrado na TRI';
    }
    const label = metadata.tri?.difficulty_label?.trim() || metadata.difficulty?.trim() || '';
    const level = metadata.tri?.level_1_to_10 ?? metadata.difficulty_level ?? null;
    if (label && level !== null) {
      return `${label} (${level}/10)`;
    }
    if (label) {
      return label;
    }
    if (level !== null) {
      return `${level}/10`;
    }
    return '';
  })();

  const handleSaveNoteClick = () => {
    onSaveNote(currentNote);
    setEditingNote(false);
  };

  return (
    <div className="mt-6 space-y-4 pt-4 border-t border-border">
      {/* Feedback Banner (exibido apenas no acerto) */}
      {isCorrect && (
        <div
          id="question-feedback-banner"
          className="p-4 rounded-control border flex items-center justify-between gap-3 shadow-xs theme-feedback-success bg-success-bg border-success-border text-success"
        >
          <div className="flex items-center gap-3">
            <div className="shrink-0">
              <div className="w-8 h-8 rounded-full bg-success flex items-center justify-center text-success-contrast shadow-xs theme-feedback-icon-success">
                <CheckCircle2 className="w-5 h-5" />
              </div>
            </div>
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <span className="font-bold text-sm sm:text-base theme-text-primary">
                  Resposta Correta!
                </span>
                <span className="text-xs font-semibold text-success bg-success-bg border border-success-border px-2 py-0.5 rounded-pill theme-feedback-xp-pill">
                  +15 XP
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Discrete Post-Answer INEP Skill & TRI Metadata */}
      {(habilidadeInep || triSummary) && (
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs text-muted theme-text-muted px-0.5">
          {habilidadeInep && (
            <span>
              Habilidade INEP: <span className="font-medium text-secondary theme-text-secondary">{habilidadeInep}</span>
            </span>
          )}
          {triSummary && (
            <span>
              {metadata?.in_item_aban ? 'TRI:' : 'Nível TRI:'}{' '}
              <span className="font-medium text-secondary theme-text-secondary">{triSummary}</span>
            </span>
          )}
        </div>
      )}

      {/* Comentário Pedagógico */}
      {(singlePedagogicalComment || isGenerating || selectedOption) && (
        <div
          data-question-selectable="true"
          className="bg-surface-subtle rounded-control p-4 space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-accent text-xs font-semibold">
              <BookOpen className="w-3.5 h-3.5" />
              <span>{isCorrect ? 'Comentário Pedagógico' : 'Análise da alternativa marcada'}</span>
            </div>
            {isGenerating && !singlePedagogicalComment && (
              <span className="inline-flex items-center gap-1.5 text-[11px] text-muted">
                <Loader2 className="w-3 h-3 animate-spin text-accent" />
                <span>Gerando comentário...</span>
              </span>
            )}
          </div>

          {singlePedagogicalComment ? (
            <div
              className={`flex items-start gap-2.5 p-2.5 rounded-control border text-xs sm:text-sm leading-relaxed text-primary theme-text-primary ${
                isCorrect
                  ? 'bg-success-bg/60 border-success-border/60'
                  : 'bg-danger-bg/60 border-danger-border/60'
              }`}
            >
              {markedLetter && (
                <span
                  className={`w-5 h-5 rounded-control flex items-center justify-center font-bold text-[11px] shrink-0 mt-0.5 ${
                    isCorrect
                      ? 'bg-success text-success-contrast'
                      : 'bg-danger text-danger-contrast'
                  }`}
                >
                  {markedLetter}
                </span>
              )}
              <div className="flex-1 min-w-0">
                <MarkdownRenderer content={singlePedagogicalComment} />
              </div>
            </div>
          ) : !isGenerating ? (
            <p className="text-xs text-muted theme-text-muted italic">
              {!hasConfiguredAIKey
                ? 'Configure sua chave de IA para gerar o comentário específico desta alternativa.'
                : isOffline
                ? 'Comentário específico indisponível offline para esta alternativa.'
                : 'Comentário específico indisponível para esta alternativa.'}
            </p>
          ) : null}
        </div>
      )}

      {/* Resolution Media (Images, Diagrams, Audio/Video explanations) */}
      {resolution.media && resolution.media.length > 0 && (
        <div className="space-y-3">
          {resolution.media.map((item, idx) => (
            <div key={idx} className="rounded-control overflow-hidden bg-surface-subtle p-2 max-w-2xl mx-auto">
              <QuestionMediaRenderer
                url={item.url}
                alt={item.alt_text}
                type={item.type}
                lazy={true}
              />
              {item.alt_text && (
                <p className="text-center text-xs text-muted mt-1.5 italic">{item.alt_text}</p>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Destrinchando (disponível em acertos e erros, recolhido por padrão) */}
      <div className="rounded-control overflow-hidden bg-surface-subtle">
        <button
          type="button"
          aria-expanded={showCoT}
          onClick={() => setShowCoT(!showCoT)}
          className="w-full px-4 py-2.5 bg-surface-subtle flex items-center justify-between text-left text-xs font-medium text-secondary theme-text-secondary hover:bg-surface-hover transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2">
            <BrainCircuit className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
            <span>Destrinchando</span>
            {isGenerating && !cotContent && (
              <Loader2 className="w-3 h-3 animate-spin text-accent ml-1" aria-hidden="true" />
            )}
          </div>
          {showCoT ? (
            <ChevronUp className="w-4 h-4 text-muted" aria-hidden="true" />
          ) : (
            <ChevronDown className="w-4 h-4 text-muted" aria-hidden="true" />
          )}
        </button>

        {showCoT && (
          <div
            data-question-selectable="true"
            className="p-4 bg-surface-subtle border-t border-border/60 text-sm text-primary theme-text-primary leading-relaxed space-y-2"
          >
            {cotContent ? (
              <MarkdownRenderer content={cotContent} />
            ) : isGenerating ? (
              <span className="inline-flex items-center gap-2 text-xs text-muted theme-text-muted italic">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-accent" aria-hidden="true" />
                <span>Destrinchando os conceitos e o raciocínio desta questão...</span>
              </span>
            ) : (
              <span className="text-xs text-muted theme-text-muted italic">
                {!hasConfiguredAIKey
                  ? 'Configure sua chave de IA para gerar automaticamente o destrinchamento conceitual desta questão.'
                  : isOffline
                  ? 'Destrinchamento conceitual indisponível offline para esta questão.'
                  : 'Destrinchamento conceitual indisponível para esta questão.'}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Personal Notes Section */}
      <div className="rounded-control p-4 space-y-2 bg-surface-subtle">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-secondary theme-text-secondary text-xs font-medium">
            <FileEdit className="w-3.5 h-3.5 text-muted" aria-hidden="true" />
            <span>Anotações Pessoais</span>
          </div>
          {!editingNote && (
            <button
              type="button"
              onClick={() => setEditingNote(true)}
              aria-label={note ? 'Editar anotação pessoal' : 'Adicionar anotação pessoal'}
              className="min-h-[36px] px-2.5 inline-flex items-center justify-center rounded-control text-xs text-accent hover:bg-surface-hover font-medium transition-colors cursor-pointer"
            >
              {note ? 'Editar anotação' : '+ Adicionar nota'}
            </button>
          )}
        </div>

        {editingNote ? (
          <div className="space-y-2">
            <textarea
              value={currentNote}
              onChange={(e) => setCurrentNote(e.target.value)}
              placeholder="Digite seus mnemônicos, pegadinhas e observações pessoais sobre esta questão..."
              aria-label="Texto da anotação pessoal"
              className="w-full p-2.5 theme-input rounded-control text-xs"
              rows={3}
            />
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setCurrentNote(note);
                  setEditingNote(false);
                }}
                aria-label="Cancelar edição da anotação"
                className="min-h-[36px] px-3 inline-flex items-center justify-center rounded-control text-xs text-muted hover:text-primary hover:bg-surface-hover transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleSaveNoteClick}
                aria-label="Salvar anotação pessoal"
                className="min-h-[36px] inline-flex items-center justify-center gap-1.5 px-3.5 theme-btn-accent rounded-control text-xs font-medium cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Salvar</span>
              </button>
            </div>
          </div>
        ) : note ? (
          <div className="p-3 bg-surface rounded-control text-xs text-primary theme-text-primary leading-relaxed whitespace-pre-wrap break-words">
            {note}
          </div>
        ) : (
          <p className="text-[11px] text-muted theme-text-muted italic">
            Nenhuma anotação pessoal salva para esta questão.
          </p>
        )}
      </div>
    </div>
  );
};
