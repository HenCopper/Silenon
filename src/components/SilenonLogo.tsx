import React from 'react';

interface SilenonLogoProps {
  className?: string;
  size?: number;
}

export const SilenonLogo: React.FC<SilenonLogoProps> = ({
  className = '',
  size,
}) => {
  const dimensionProps = size
    ? { width: size, height: size }
    : {};

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 512 512"
      {...dimensionProps}
      className={`shrink-0 ${className}`}
      aria-label="Silenon"
      role="img"
    >
      {/* Background tile with subtle surface contrast & border stroke */}
      <rect
        className="silenon-mark-rect"
        x="0"
        y="0"
        width="512"
        height="512"
        rx="112"
        style={{ fill: 'var(--silenon-mark-bg, #080b12)' }}
      />

      {/* S — Top half & diagonal */}
      <path
        d="M 328 136 H 124 V 264 L 328 216 V 168 L 176 204 V 184 H 328 Z"
        style={{ fill: 'var(--silenon-mark-fg, #ffffff)' }}
      />

      {/* S — Bottom half */}
      <path
        d="M 124 292 L 328 244 V 376 H 124 V 328 H 276 V 304 L 124 340 Z"
        style={{ fill: 'var(--silenon-mark-fg, #ffffff)' }}
      />

      {/* i — Stem */}
      <path
        d="M 368 235 L 420 223 V 376 H 368 Z"
        style={{ fill: 'var(--silenon-mark-fg, #ffffff)' }}
      />

      {/* i — Accent Dot (follows active theme accent) */}
      <path
        d="M 382 136 H 434 L 420 195 L 368 207 Z"
        style={{ fill: 'var(--silenon-mark-dot, #ff2b00)' }}
      />
    </svg>
  );
};
