import React from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { LiveSwitch } from '../ui/LiveSwitch';
import {
  HIGH_MODELS_DAILY_TOTAL_QUOTA,
  HighModelsQuotaState,
} from '../../lib/aiOrchestrator';

interface StriveQuotaPopoverProps {
  isOpen: boolean;
  menuRef: React.RefObject<HTMLDivElement | null>;
  highQuota: HighModelsQuotaState;
  liquidPercent: number;
  isHighModelEffective: boolean;
  isQuotaExhausted: boolean;
  expectedActiveModelName: string;
  onToggleHighModels: (enabled: boolean) => void;
}

export const StriveQuotaPopover: React.FC<StriveQuotaPopoverProps> = ({
  isOpen,
  menuRef,
  highQuota,
  liquidPercent,
  isHighModelEffective,
  isQuotaExhausted,
  expectedActiveModelName,
  onToggleHighModels,
}) => {
  const prefersReducedMotion = useReducedMotion();

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="absolute bottom-full inset-x-0 mb-2.5 z-30 pointer-events-none overflow-x-hidden overflow-y-auto"
          style={{ scrollbarGutter: 'stable' }}
        >
          <div className="max-w-4xl mx-auto w-full px-2.5 sm:px-4">
            <motion.div
              ref={menuRef}
              role="dialog"
              aria-label="Limite diário dos modelos avançados"
              initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.96 }}
              animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.96 }}
              transition={{ duration: prefersReducedMotion ? 0.01 : 0.16 }}
              className="ml-0 sm:ml-12 w-full max-w-[min(calc(100vw-1.25rem),21rem)] sm:w-84 sm:max-w-none p-2.5 sm:p-4 rounded-card bg-surface border border-border shadow-md pointer-events-auto flex items-stretch gap-2.5 sm:gap-3.5 overflow-hidden"
            >
              {/* Left: Vertical Flask with Animated SVG Wave Liquid divided in 2 bands */}
              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                <div className="relative w-7 sm:w-8 h-36 rounded-control bg-surface-subtle border border-border overflow-hidden flex flex-col justify-end">
                  <div
                    className={`relative w-full bg-accent transition-all duration-500 ease-out ${
                      isHighModelEffective ? 'opacity-90' : 'opacity-30'
                    }`}
                    style={{ height: `${liquidPercent}%` }}
                  >
                    {liquidPercent > 0 && liquidPercent < 100 && (
                      <motion.svg
                        viewBox="0 0 120 12"
                        preserveAspectRatio="none"
                        animate={prefersReducedMotion ? undefined : { x: ['0%', '-50%'] }}
                        transition={
                          prefersReducedMotion
                            ? undefined
                            : {
                                repeat: Infinity,
                                duration: 2.8,
                                ease: 'linear',
                              }
                        }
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
                    <div className="font-bold text-primary whitespace-nowrap">3.8 Flash</div>
                    <div className="text-muted">{highQuota.remaining38}/20</div>
                  </div>
                  <div className="w-full border-t border-border" />
                  <div className="space-y-0.5">
                    <div className="font-bold text-primary whitespace-nowrap">3.6 Flash</div>
                    <div className="text-muted">{highQuota.remaining36}/20</div>
                  </div>
                </div>
              </div>

              {/* Right: Message, Balance (XX / 40) & Reused <LiveSwitch /> */}
              <div className="flex-1 flex flex-col justify-between min-w-0">
                <div className="space-y-1.5 min-w-0">
                  <p className="text-xs font-bold text-primary leading-snug break-words">
                    {isQuotaExhausted
                      ? 'Limite diário dos modelos avançados esgotado'
                      : 'Limite diário dos modelos avançados'}
                  </p>
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="text-[11px] text-secondary">Saldo diário:</span>
                    <span className="text-xs font-mono font-bold text-accent px-1.5 py-0.5 rounded-control bg-accent-subtle border border-accent-subtle-border shrink-0">
                      {highQuota.remainingTotal} / {HIGH_MODELS_DAILY_TOTAL_QUOTA}
                    </span>
                  </div>
                  <p className="text-[10px] font-mono text-muted truncate">
                    Ativo: {expectedActiveModelName}
                  </p>
                </div>

                <div className="pt-2 border-t border-border flex items-center justify-between gap-2 min-w-0">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-primary truncate">Modo Boost</div>
                    <div className="text-[10px] text-muted truncate">
                      {isQuotaExhausted ? 'Bloqueado hoje (0/40)' : 'Modelos avançados'}
                    </div>
                  </div>
                  <LiveSwitch
                    checked={isHighModelEffective}
                    onChange={onToggleHighModels}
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
  );
};
