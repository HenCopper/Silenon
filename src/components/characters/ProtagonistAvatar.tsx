import React from 'react';

export type ProtagonistAvatarState = 'idle' | 'ouvindo' | 'falando' | 'silenciado';

export interface ProtagonistAvatarProps {
  className?: string;
  size?: number;
  state?: ProtagonistAvatarState;
  isSpeaking?: boolean;
  isListening?: boolean;
  isLoading?: boolean;
  isMuted?: boolean;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  title?: string;
}

export const ProtagonistAvatar: React.FC<ProtagonistAvatarProps> = ({
  className = '',
  size,
  state,
  isSpeaking = false,
  isListening = false,
  isLoading = false,
  isMuted = false,
  onClick,
  title,
}) => {
  const effectiveState: ProtagonistAvatarState =
    state ??
    (isMuted
      ? 'silenciado'
      : isListening
      ? 'ouvindo'
      : isSpeaking
      ? 'falando'
      : 'idle');

  const effectiveMuted = effectiveState === 'silenciado';
  const effectiveListening = effectiveState === 'ouvindo';
  const effectiveSpeaking = effectiveState === 'falando';
  const effectiveLoading = !effectiveMuted && isLoading;
  const isInteractiveMode = Boolean(
    onClick || state !== undefined || isSpeaking || isListening || isLoading || isMuted
  );

  const frameSize = size || 40;
  const innerSvgHeight = isInteractiveMode ? Math.max(20, frameSize - 4) : undefined;
  const innerSvgWidth =
    isInteractiveMode && innerSvgHeight
      ? Math.round(innerSvgHeight * (120 / 166))
      : size;
  const dimensionProps = isInteractiveMode
    ? { width: innerSvgWidth, height: innerSvgHeight }
    : size
    ? { width: size, height: Math.round(size * (166 / 120)) }
    : {};

  const svgElement = (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 120 166"
      {...dimensionProps}
      className={`shrink-0 transition-all duration-200 ${
        effectiveMuted ? 'grayscale opacity-55' : ''
      } ${!isInteractiveMode ? className : ''}`}
      aria-label={isInteractiveMode ? undefined : 'Protagonista do Silenon'}
      aria-hidden={isInteractiveMode ? true : undefined}
      role={isInteractiveMode ? undefined : 'img'}
    >
      <g
        data-part="scarf"
        className={effectiveSpeaking || effectiveListening ? 'transition-transform duration-200' : undefined}
      >
        <path
          d="M 78 62 L 103 72 L 98 82 L 73 70 Z"
          style={{ fill: 'var(--theme-accent, #6e472b)' }}
        />
      </g>

      <g data-part="leg-l">
        <path
          d="M 51 118 V 158"
          strokeWidth="9"
          strokeLinecap="round"
          style={{ stroke: 'var(--theme-text-primary, #261b10)' }}
        />
      </g>

      <g data-part="leg-r">
        <path
          d="M 69 118 V 158"
          strokeWidth="9"
          strokeLinecap="round"
          style={{ stroke: 'var(--theme-text-primary, #261b10)' }}
        />
      </g>

      <g data-part="arm-l">
        <path
          d="M 37 72 L 26 110"
          strokeWidth="8"
          strokeLinecap="round"
          style={{ stroke: 'var(--theme-text-secondary, #5f4c37)' }}
        />
      </g>

      <g data-part="arm-r">
        <path
          d="M 83 72 L 94 110"
          strokeWidth="8"
          strokeLinecap="round"
          style={{ stroke: 'var(--theme-text-secondary, #5f4c37)' }}
        />
      </g>

      <g data-part="torso">
        <path
          d="M 39 64 H 81 V 120 C 81 123 78 125 75 125 H 45 C 42 125 39 123 39 120 Z"
          strokeWidth="1"
          style={{
            fill: 'var(--theme-text-secondary, #5f4c37)',
            stroke: 'var(--theme-border, transparent)',
          }}
        />
        <rect
          x="39"
          y="61"
          width="42"
          height="9"
          rx="4.5"
          style={{ fill: 'var(--theme-accent, #6e472b)' }}
        />
      </g>

      <g data-part="head" className={effectiveLoading ? 'animate-pulse' : undefined}>
        <rect
          x="39"
          y="15"
          width="42"
          height="42"
          rx="9.2"
          strokeWidth="1"
          style={{
            fill: 'var(--silenon-mark-bg)',
            stroke: 'var(--theme-border)',
          }}
        />
        <g
          transform="translate(48.5, 31.5) scale(0.13)"
          className={effectiveListening ? 'animate-pulse' : undefined}
        >
          <path
            d="M 14 0 H 66 L 52 59 L 0 71 Z"
            style={{
              fill: 'var(--silenon-mark-fg)',
              opacity: effectiveMuted ? 0.45 : 1,
            }}
          />
        </g>
        <g
          transform="translate(62, 31.5) scale(0.13)"
          className={effectiveSpeaking || effectiveListening ? 'animate-pulse' : undefined}
        >
          <path
            d="M 14 0 H 66 L 52 59 L 0 71 Z"
            style={{
              fill: 'var(--silenon-mark-dot)',
              opacity: effectiveMuted ? 0.45 : 1,
            }}
          />
        </g>
      </g>
    </svg>
  );

  if (!isInteractiveMode) {
    return svgElement;
  }

  const stateFrameClass = effectiveMuted
    ? 'border-border bg-surface-elevated'
    : effectiveListening
    ? 'border-danger ring-2 ring-danger/30 bg-danger-bg/30'
    : effectiveSpeaking
    ? 'border-accent ring-2 ring-accent/35 bg-accent-subtle/60'
    : effectiveLoading
    ? 'border-accent/75 bg-surface-elevated'
    : 'border-border-strong bg-surface-elevated';

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        style={{ width: `${frameSize}px`, height: `${frameSize}px` }}
        data-avatar-state={effectiveState}
        title={
          title ||
          (effectiveMuted
            ? 'Otto silenciado — toque no rosto para reativar e continuar'
            : 'Toque no rosto do Otto para silenciar/pausar')
        }
        aria-label={effectiveMuted ? 'Reativar Otto' : 'Silenciar Otto'}
        aria-pressed={effectiveMuted}
        className={`relative inline-flex items-center justify-center rounded-xl border overflow-hidden shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent cursor-pointer select-none transition-all duration-200 active:scale-95 ${stateFrameClass} ${className}`}
      >
        {svgElement}
      </button>
    );
  }

  return (
    <div
      style={{ width: `${frameSize}px`, height: `${frameSize}px` }}
      data-avatar-state={effectiveState}
      className={`relative inline-flex items-center justify-center rounded-xl border overflow-hidden shrink-0 select-none transition-all duration-200 ${stateFrameClass} ${className}`}
      title={title}
    >
      {svgElement}
    </div>
  );
};
