import React from 'react';

interface ProtagonistAvatarProps {
  className?: string;
  size?: number;
}

export const ProtagonistAvatar: React.FC<ProtagonistAvatarProps> = ({
  className = '',
  size,
}) => {
  const dimensionProps = size
    ? { width: size, height: Math.round(size * (166 / 120)) }
    : {};

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 120 166"
      {...dimensionProps}
      className={`shrink-0 ${className}`}
      aria-label="Protagonista do Silenon"
      role="img"
    >
      <g data-part="scarf">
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

      <g data-part="head">
        <rect
          x="39"
          y="15"
          width="42"
          height="42"
          rx="9.2"
          strokeWidth="1"
          style={{
            fill: 'var(--silenon-mark-bg, #080b12)',
            stroke: 'var(--theme-border, #2a323f)',
          }}
        />
        <g transform="translate(48.5, 31.5) scale(0.13)">
          <path
            d="M 14 0 H 66 L 52 59 L 0 71 Z"
            style={{ fill: 'var(--silenon-mark-fg, #ffffff)' }}
          />
        </g>
        <g transform="translate(62, 31.5) scale(0.13)">
          <path
            d="M 14 0 H 66 L 52 59 L 0 71 Z"
            style={{ fill: 'var(--theme-accent, #6e472b)' }}
          />
        </g>
      </g>
    </svg>
  );
};