import React from 'react';
import { Info, Pencil, Square, Volume2 } from 'lucide-react';
import { MarkdownRenderer } from '../MarkdownRenderer';
import { formatChatBubbleTimestamp, GlobalChatMessage } from './striveChatHelpers';

interface StriveChatMessageItemProps {
  msg: GlobalChatMessage;
  isEditing: boolean;
  editingMessageText: string;
  isSendingChat: boolean;
  isInfoOpen: boolean;
  isSpeaking: boolean;
  onChangeEditingText: (text: string) => void;
  onCancelEdit: () => void;
  onSaveEdit: (msgId: string) => void;
  onStartEdit: (msg: GlobalChatMessage) => void;
  onToggleInfo: (msgId: string) => void;
  onSpeak: (msg: GlobalChatMessage) => void;
}

export const StriveChatMessageItem: React.FC<StriveChatMessageItemProps> = React.memo(
  ({
    msg,
    isEditing,
    editingMessageText,
    isSendingChat,
    isInfoOpen,
    isSpeaking,
    onChangeEditingText,
    onCancelEdit,
    onSaveEdit,
    onStartEdit,
    onToggleInfo,
    onSpeak,
  }) => {
    const isEditingThisMessage = msg.role === 'user' && isEditing;

    return (
      <div
        data-chat-msg-item="true"
        className={`group flex flex-col w-full ${
          msg.role === 'user' ? 'items-end' : 'items-start'
        }`}
      >
        <div
          className={`rounded-card text-xs sm:text-sm leading-relaxed shadow-xs min-w-0 ${
            msg.role === 'user'
              ? `${
                  isEditingThisMessage
                    ? 'w-full p-3.5 sm:p-5 space-y-2'
                    : 'w-fit px-3.5 py-2.5 sm:px-4 sm:py-3'
                } max-w-[92%] sm:max-w-[82%] bg-accent text-accent-contrast`
              : 'w-full sm:max-w-[90%] p-3.5 sm:p-5 space-y-2 bg-surface text-primary border border-border'
          }`}
        >
          {msg.role === 'user' ? (
            isEditingThisMessage ? (
              <div className="space-y-2.5">
                <textarea
                  value={editingMessageText}
                  onChange={(e) => onChangeEditingText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      e.stopPropagation();
                      onCancelEdit();
                    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault();
                      e.stopPropagation();
                      onSaveEdit(msg.id);
                    }
                  }}
                  rows={3}
                  autoFocus
                  aria-label="Editar mensagem"
                  className="w-full p-2.5 rounded-control bg-surface text-primary border border-border text-xs sm:text-sm leading-relaxed focus:outline-none focus:border-accent resize-y"
                />
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={onCancelEdit}
                    className="min-h-[36px] px-3 py-1.5 rounded-control bg-surface hover:bg-surface-hover text-secondary hover:text-primary border border-border text-xs font-medium transition-colors cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={() => onSaveEdit(msg.id)}
                    disabled={isSendingChat || !editingMessageText.trim()}
                    className="min-h-[36px] px-3 py-1.5 rounded-control bg-surface-elevated hover:bg-surface-hover text-primary border border-border text-xs font-semibold transition-colors cursor-pointer disabled:opacity-40"
                  >
                    Salvar e reenviar
                  </button>
                </div>
              </div>
            ) : (
              <div className="whitespace-pre-wrap break-words select-text">{msg.content}</div>
            )
          ) : (
            <>
              <MarkdownRenderer content={msg.content} graphsByKey={msg.generatedGraphs} />
              <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1.5 text-[11px] text-muted">
                <div
                  data-msg-info-area="true"
                  className="relative flex flex-wrap items-center gap-1.5 mr-auto min-w-0 max-w-full"
                >
                  <button
                    type="button"
                    onClick={() => onToggleInfo(msg.id)}
                    aria-label="Detalhes da mensagem"
                    aria-expanded={isInfoOpen}
                    className={`min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-control hover:bg-surface-hover text-muted hover:text-primary group-hover:opacity-100 group-focus-within:opacity-100 opacity-70 sm:opacity-0 focus:opacity-100 transition-opacity cursor-pointer shrink-0 ${
                      isInfoOpen ? '!opacity-100' : ''
                    }`}
                  >
                    <Info className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                  {isInfoOpen && (
                    <div className="inline-flex flex-wrap items-center gap-1.5 px-2.5 py-1 rounded-control border border-border bg-surface-subtle text-secondary text-[11px] leading-tight max-w-full break-all shadow-2xs">
                      <span>{formatChatBubbleTimestamp(msg.timestamp)}</span>
                      {msg.modelUsed && (
                        <>
                          <span aria-hidden="true">•</span>
                          <span className="font-mono text-[10px]">{msg.modelUsed}</span>
                        </>
                      )}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => onSpeak(msg)}
                    className="min-h-[36px] inline-flex items-center gap-1.5 px-2.5 rounded-control bg-surface hover:bg-surface-hover text-secondary border border-border cursor-pointer shrink-0"
                  >
                    {isSpeaking ? (
                      <>
                        <Square className="w-3 h-3 fill-current text-danger" aria-hidden="true" />
                        <span>Parar</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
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
            className={`flex flex-wrap items-center justify-end gap-1.5 mt-1 pr-0.5 text-[11px] text-muted transition-opacity max-w-full ${
              isInfoOpen
                ? 'opacity-100'
                : 'opacity-70 sm:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
            }`}
          >
            <div data-msg-info-area="true" className="relative flex flex-wrap items-center justify-end gap-1.5 max-w-full">
              {isInfoOpen && (
                <div className="inline-flex flex-wrap items-center gap-1.5 px-2.5 py-1 rounded-control border border-border bg-surface-subtle text-secondary text-[11px] leading-tight max-w-full break-all shadow-2xs">
                  <span>{formatChatBubbleTimestamp(msg.timestamp)}</span>
                  {msg.modelUsed && (
                    <>
                      <span aria-hidden="true">•</span>
                      <span className="font-mono text-[10px]">{msg.modelUsed}</span>
                    </>
                  )}
                </div>
              )}
              <button
                type="button"
                onClick={() => onToggleInfo(msg.id)}
                aria-label="Detalhes da mensagem"
                aria-expanded={isInfoOpen}
                className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-control hover:bg-surface-hover text-muted hover:text-primary transition-colors cursor-pointer shrink-0"
              >
                <Info className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => onStartEdit(msg)}
              disabled={isSendingChat}
              aria-label="Editar mensagem"
              className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-control hover:bg-surface-hover text-muted hover:text-primary transition-colors cursor-pointer disabled:opacity-40 shrink-0"
            >
              <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    );
  }
);
StriveChatMessageItem.displayName = 'StriveChatMessageItem';
