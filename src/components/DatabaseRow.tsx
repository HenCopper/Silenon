import React from 'react';
import { 
  FileJson, 
  Trash2, 
  Edit2, 
  Download, 
  Check, 
  X 
} from 'lucide-react';
import { QuestionDatabase } from '../types/question';
import { LiveSwitch } from './ui/LiveSwitch';
import { useSwipeAction } from '../hooks/usePointerDrag';

interface DatabaseRowProps {
  db: QuestionDatabase;
  isActive: boolean;
  isEditing: boolean;
  editingName: string;
  setEditingName: (name: string) => void;
  onSaveRename: (id: string) => void;
  onCancelRename: () => void;
  onStartRename: (db: QuestionDatabase) => void;
  onExport: (db: QuestionDatabase) => void;
  onSelect: () => void;
  onTriggerDelete: (db: QuestionDatabase) => void;
}

/**
 * DatabaseRow - Linha do banco com:
 * 1. "Interruptor Vivo" posicionado na extrema direita (no lugar da antiga lixeira).
 * 2. "Arrasto para deletar": deslizar a linha horizontalmente (mouse ou toque)
 *    revela a camada de exclusão e, ao soltar após o limiar, aciona a exclusão do banco
 *    (exatamente como funciona o gesto de riscar/eliminar nas questões).
 */
export const DatabaseRow: React.FC<DatabaseRowProps> = ({
  db,
  isActive,
  isEditing,
  editingName,
  setEditingName,
  onSaveRename,
  onCancelRename,
  onStartRename,
  onExport,
  onSelect,
  onTriggerDelete,
}) => {
  const {
    isDragging,
    dragOffset,
    isThresholdReached,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handlePointerCancel,
  } = useSwipeAction({
    threshold: 50,
    minOffset: -110,
    maxOffset: 110,
    disabled: isEditing,
    onFilterPointerDown: (e) => {
      const target = e.target as HTMLElement;
      // Não iniciar arraste de exclusão se o usuário interagiu com botões, inputs ou o interruptor
      return !(target.closest('button') || target.closest('input') || target.closest('[role="switch"]'));
    },
    onSwipeTrigger: () => {
      onTriggerDelete(db);
    },
  });

  return (
    <div className="relative overflow-hidden rounded-card select-none">
      {/* Camada de fundo de exclusão (revelada durante o arrasto) */}
      <div
        className={`absolute inset-0 bg-danger-bg border border-danger-border rounded-card flex items-center px-4 transition-opacity duration-150 ${
          Math.abs(dragOffset) > 6 ? 'opacity-100' : 'opacity-0 pointer-events-none'
        } ${
          dragOffset < 0 ? 'justify-end' : 'justify-start'
        }`}
      >
        <div className="flex items-center gap-2 text-danger font-medium text-xs">
          <Trash2 className={`w-4 h-4 ${isThresholdReached ? 'scale-125' : ''} transition-transform`} />
          <span>{isThresholdReached ? 'Solte para excluir caderno' : 'Arrastar para excluir'}</span>
        </div>
      </div>

      {/* Cartão do Banco em primeiro plano com suporte a arrasto para deletar */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        style={{
          transform: `translateX(${dragOffset}px)`,
          transition: isDragging ? 'none' : 'transform 0.25s cubic-bezier(0.34, 1.56, 0.64, 1)',
        }}
        className={`relative p-3 rounded-card border transition-colors touch-pan-y ${
          isActive
            ? 'bg-accent-subtle border-accent/40'
            : 'bg-surface border-border hover:border-border-strong'
        }`}
      >
        <div className="flex items-center justify-between gap-2.5">
          <div className="flex items-start sm:items-center gap-2.5 flex-1 min-w-0">
            <FileJson className={`w-4 h-4 shrink-0 mt-0.5 sm:mt-0 ${isActive ? 'text-accent' : 'text-muted'}`} />

            {isEditing ? (
              <div className="flex items-center gap-1.5 flex-1">
                <input
                  type="text"
                  value={editingName}
                  onChange={(e) => setEditingName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') onSaveRename(db.id);
                    if (e.key === 'Escape') onCancelRename();
                  }}
                  className="px-2 py-1 theme-input rounded-control text-xs text-primary flex-1"
                  autoFocus
                />
                <button
                  onClick={() => onSaveRename(db.id)}
                  className="p-1 text-success hover:bg-success-bg rounded-control cursor-pointer"
                  title="Salvar nome"
                >
                  <Check className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={onCancelRename}
                  className="p-1 text-muted hover:bg-surface-subtle rounded-control cursor-pointer"
                  title="Cancelar"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-xs text-primary truncate max-w-[200px] sm:max-w-xs">
                    {db.name}
                  </span>
                  {db.is_default && (
                    <span className="px-2 py-0.5 rounded-pill text-[9px] font-medium bg-surface-subtle text-muted border border-border">
                      Padrão
                    </span>
                  )}
                </div>
                <div className="text-[10px] text-muted flex items-center gap-2 mt-0.5">
                  <span className="font-mono">{db.questions.length} questões</span>
                  {db.filename && <span className="truncate max-w-[140px] sm:max-w-[180px]">({db.filename})</span>}
                </div>
              </div>
            )}
          </div>

          {/* Botões de Ação por Banco */}
          {!isEditing && (
            <div className="flex items-center justify-end gap-1.5 sm:gap-2 shrink-0 ml-auto">
              <button
                type="button"
                onClick={() => onStartRename(db)}
                className="p-1.5 text-muted hover:text-primary hover:bg-surface-subtle rounded-control transition-colors cursor-pointer"
                title="Renomear caderno"
                aria-label={`Renomear caderno ${db.name}`}
              >
                <Edit2 className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => onExport(db)}
                className="p-1.5 text-muted hover:text-primary hover:bg-surface-subtle rounded-control transition-colors cursor-pointer"
                title="Baixar este caderno"
                aria-label={`Baixar caderno ${db.name}`}
              >
                <Download className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => onTriggerDelete(db)}
                className="p-1.5 text-muted hover:text-danger hover:bg-danger-bg rounded-control transition-colors cursor-pointer focus-visible:ring-2 focus-visible:ring-danger"
                title="Excluir caderno"
                aria-label={`Excluir caderno ${db.name}`}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>

              {/* Interruptor Vivo alinhado à extrema direita */}
              <LiveSwitch
                id={`switch-db-${db.id}`}
                checked={isActive}
                onChange={onSelect}
                title={isActive ? `Caderno "${db.name}" ativo (clique ou arraste para unificar)` : `Filtrar apenas questões de "${db.name}"`}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
