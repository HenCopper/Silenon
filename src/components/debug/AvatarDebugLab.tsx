import React, { useState } from 'react';
import { Crosshair, Gauge, Grid3x3, Maximize2, Sparkles } from 'lucide-react';
import { ProtagonistAvatar } from '../characters/ProtagonistAvatar';
import {
  PROTAGONIST_ACTIONS,
  PROTAGONIST_PIVOTS,
  ProtagonistAction,
} from '../characters/protagonistAnimations';
import { LiveSwitch } from '../ui/LiveSwitch';

const ACTION_LABELS: Record<ProtagonistAction, string> = {
  idle: 'Idle',
  working: 'Working',
  thinking: 'Thinking',
  celebrating: 'Celebrating',
  listening: 'Listening',
  speaking: 'Speaking',
  sleeping: 'Sleeping',
  muted: 'Muted',
};

const PREVIEW_SIZES = [48, 96, 160, 240] as const;
const PLAYBACK_SPEEDS = [0.5, 1, 1.5] as const;

type StageBackground = 'surface' | 'grid';

const GRID_STAGE_STYLE: React.CSSProperties = {
  backgroundColor: 'var(--theme-surface-subtle)',
  backgroundImage:
    'linear-gradient(to right, var(--theme-border) 1px, transparent 1px), linear-gradient(to bottom, var(--theme-border) 1px, transparent 1px)',
  backgroundSize: '20px 20px',
  backgroundPosition: 'center center',
};

export const AvatarDebugLab: React.FC = () => {
  const [selectedAction, setSelectedAction] = useState<ProtagonistAction>('working');
  const [previewSize, setPreviewSize] = useState<(typeof PREVIEW_SIZES)[number]>(160);
  const [speed, setSpeed] = useState<(typeof PLAYBACK_SPEEDS)[number]>(1);
  const [showPivots, setShowPivots] = useState<boolean>(false);
  const [stageBackground, setStageBackground] = useState<StageBackground>('surface');

  const pivotList = Object.values(PROTAGONIST_PIVOTS);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Inspection Stage */}
        <div className="lg:col-span-7 p-4 rounded-2xl bg-surface border border-border flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <Sparkles className="w-4 h-4 text-accent shrink-0" />
              <h3 className="text-xs font-bold text-primary truncate">
                ProtagonistAvatar 2.5D Lab
              </h3>
            </div>
            <div className="flex items-center gap-1.5 font-mono text-[11px] text-secondary">
              <span className="px-2 py-0.5 rounded-md bg-accent-subtle border border-accent-subtle-border text-accent font-semibold">
                {selectedAction}
              </span>
              <span className="px-2 py-0.5 rounded-md bg-surface-subtle border border-border">
                {previewSize}px
              </span>
              <span className="px-2 py-0.5 rounded-md bg-surface-subtle border border-border">
                {speed}x
              </span>
            </div>
          </div>

          <div
            style={stageBackground === 'grid' ? GRID_STAGE_STYLE : undefined}
            className={`relative min-h-[340px] sm:min-h-[380px] rounded-xl border border-border flex items-center justify-center p-6 overflow-hidden transition-colors ${
              stageBackground === 'surface' ? 'bg-surface-subtle' : ''
            }`}
          >
            <ProtagonistAvatar
              action={selectedAction}
              size={previewSize}
              speed={speed}
              showPivots={showPivots}
            />
          </div>

          {showPivots && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {pivotList.map((pivot) => (
                <span
                  key={pivot.id}
                  className="px-2 py-0.5 rounded-md bg-surface-subtle border border-border font-mono text-[10px] text-secondary"
                >
                  {pivot.label}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Controls Panel */}
        <div className="lg:col-span-5 space-y-4">
          {/* Action Selector (8 Actions) */}
          <div className="p-4 rounded-2xl bg-surface border border-border space-y-2.5">
            <div className="text-xs font-bold text-primary">Ação</div>
            <div className="grid grid-cols-2 gap-2">
              {PROTAGONIST_ACTIONS.map((action) => {
                const isSelected = selectedAction === action;
                return (
                  <button
                    key={action}
                    type="button"
                    onClick={() => setSelectedAction(action)}
                    aria-pressed={isSelected}
                    className={`px-3 py-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                      isSelected
                        ? 'bg-accent text-accent-contrast border-transparent'
                        : 'bg-surface-subtle text-secondary hover:text-primary hover:bg-surface-hover border-border'
                    }`}
                  >
                    <span>{ACTION_LABELS[action]}</span>
                    <span
                      className={`font-mono text-[10px] ${
                        isSelected ? 'opacity-85' : 'text-muted'
                      }`}
                    >
                      {action}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Size & Speed Controls */}
          <div className="p-4 rounded-2xl bg-surface border border-border space-y-4">
            <div className="space-y-2">
              <div className="text-xs font-bold text-primary flex items-center gap-1.5">
                <Maximize2 className="w-3.5 h-3.5 text-accent" />
                <span>Tamanho</span>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {PREVIEW_SIZES.map((sz) => {
                  const isSelected = previewSize === sz;
                  return (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => setPreviewSize(sz)}
                      aria-pressed={isSelected}
                      className={`px-2 py-1.5 rounded-lg border font-mono text-xs font-semibold transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-accent text-accent-contrast border-transparent'
                          : 'bg-surface-subtle text-secondary hover:text-primary border-border'
                      }`}
                    >
                      {sz}px
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-bold text-primary flex items-center gap-1.5">
                <Gauge className="w-3.5 h-3.5 text-accent" />
                <span>Velocidade</span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {PLAYBACK_SPEEDS.map((sp) => {
                  const isSelected = speed === sp;
                  return (
                    <button
                      key={sp}
                      type="button"
                      onClick={() => setSpeed(sp)}
                      aria-pressed={isSelected}
                      className={`px-2 py-1.5 rounded-lg border font-mono text-xs font-semibold transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-accent text-accent-contrast border-transparent'
                          : 'bg-surface-subtle text-secondary hover:text-primary border-border'
                      }`}
                    >
                      {sp}x
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Technical Toggles */}
          <div className="p-4 rounded-2xl bg-surface border border-border space-y-3">
            <div className="flex items-center justify-between gap-3">
              <label
                htmlFor="avatar-lab-toggle-pivots"
                className="text-xs font-semibold text-primary flex items-center gap-2 cursor-pointer"
              >
                <Crosshair className="w-3.5 h-3.5 text-accent shrink-0" />
                <span>Pontos de pivô</span>
              </label>
              <LiveSwitch
                id="avatar-lab-toggle-pivots"
                checked={showPivots}
                onChange={setShowPivots}
                title="Exibir marcadores nos pontos de articulação"
              />
            </div>

            <div className="border-t border-border pt-3 flex items-center justify-between gap-3">
              <span className="text-xs font-semibold text-primary flex items-center gap-2">
                <Grid3x3 className="w-3.5 h-3.5 text-accent shrink-0" />
                <span>Fundo do palco</span>
              </span>
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setStageBackground('surface')}
                  aria-pressed={stageBackground === 'surface'}
                  className={`px-2.5 py-1 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                    stageBackground === 'surface'
                      ? 'bg-accent text-accent-contrast border-transparent'
                      : 'bg-surface-subtle text-secondary hover:text-primary border-border'
                  }`}
                >
                  Tema
                </button>
                <button
                  type="button"
                  onClick={() => setStageBackground('grid')}
                  aria-pressed={stageBackground === 'grid'}
                  className={`px-2.5 py-1 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                    stageBackground === 'grid'
                      ? 'bg-accent text-accent-contrast border-transparent'
                      : 'bg-surface-subtle text-secondary hover:text-primary border-border'
                  }`}
                >
                  Grade
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
