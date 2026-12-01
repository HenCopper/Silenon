import React from 'react';

export interface OttoAvatarProps {
  size?: number;
  isSpeaking?: boolean;
  isListening?: boolean;
  isLoading?: boolean;
  isMuted?: boolean;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  className?: string;
  title?: string;
}

export const OttoAvatar: React.FC<OttoAvatarProps> = ({
  size = 40,
  isSpeaking = false,
  isListening = false,
  isLoading = false,
  isMuted = false,
  onClick,
  className = '',
  title,
}) => {
  const isActiveVoice = !isMuted && (isSpeaking || isListening);

  const svgContent = (
    <svg
      width={size}
      height={size}
      viewBox="0 0 44 44"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={`shrink-0 transition-all duration-200 ${
        isMuted ? 'grayscale opacity-60' : ''
      }`}
    >
      {/* Subtle ambient glow when speaking/listening */}
      {isActiveVoice && (
        <rect
          x="1"
          y="1"
          width="42"
          height="42"
          rx="14"
          style={{
            fill: 'var(--theme-accent-subtle)',
          }}
        />
      )}

      {/* Outer squircle body inspired by Si mark */}
      <rect
        x="2"
        y="2"
        width="40"
        height="40"
        rx="13"
        style={{
          fill: 'var(--theme-surface-elevated)',
          stroke: isMuted
            ? 'var(--theme-border)'
            : isActiveVoice || isLoading
            ? 'var(--theme-accent)'
            : 'var(--theme-border-strong)',
          strokeWidth: isActiveVoice ? 1.8 : 1.4,
        }}
      />

      {/* Dark visor screen */}
      <rect
        x="8"
        y="10"
        width="28"
        height="19"
        rx="7"
        style={{
          fill: 'var(--silenon-mark-bg)',
        }}
      />

      {/* Two expressive geometric eyes */}
      <rect
        x="14"
        y={isMuted ? '18' : isLoading ? '16.5' : '15'}
        width="4.5"
        height={isMuted ? '3.5' : isLoading ? '6' : '9'}
        rx="2.25"
        className={!isMuted && isLoading ? 'animate-pulse' : 'transition-all duration-200'}
        style={{
          fill: 'var(--silenon-mark-fg)',
          opacity: isMuted ? 0.45 : 1,
        }}
      />
      <rect
        x="25.5"
        y={isMuted ? '18' : isLoading ? '16.5' : '15'}
        width="4.5"
        height={isMuted ? '3.5' : isLoading ? '6' : '9'}
        rx="2.25"
        className={!isMuted && isLoading ? 'animate-pulse' : 'transition-all duration-200'}
        style={{
          fill: 'var(--silenon-mark-fg)',
          opacity: isMuted ? 0.45 : 1,
        }}
      />

      {/* Micro-bar of accent (--theme-accent) that pulses when speaking */}
      <rect
        x={isSpeaking && !isMuted ? '15' : '18'}
        y="33.5"
        width={isSpeaking && !isMuted ? '14' : '8'}
        height="3"
        rx="1.5"
        className={isSpeaking && !isMuted ? 'animate-pulse transition-all duration-150' : 'transition-all duration-200'}
        style={{
          fill: isMuted ? 'var(--theme-text-muted)' : 'var(--theme-accent)',
          opacity: isMuted ? 0.5 : 1,
        }}
      />
    </svg>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        title={
          title ||
          (isMuted
            ? 'Otto silenciado — toque no rosto para reativar e continuar'
            : 'Toque no rosto do Otto para silenciar/pausar')
        }
        aria-label={isMuted ? 'Reativar Otto' : 'Silenciar Otto'}
        aria-pressed={isMuted}
        className={`relative inline-flex items-center justify-center rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-accent cursor-pointer select-none transition-transform active:scale-95 ${className}`}
      >
        {svgContent}
      </button>
    );
  }

  return (
    <div
      className={`relative inline-flex items-center justify-center select-none ${className}`}
      title={title}
    >
      {svgContent}
    </div>
  );
};
