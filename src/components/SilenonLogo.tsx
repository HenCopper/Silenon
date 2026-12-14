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
        style={{ fill: 'var(--silenon-mark-bg)' }}
      />

      {/* S — Top half & diagonal */}
      <path
        d="M 328 136 H 124 V 264 L 328 216 V 168 L 176 204 V 184 H 328 Z"
        style={{ fill: 'var(--silenon-mark-fg)' }}
      />

      {/* S — Bottom half */}
      <path
        d="M 124 292 L 328 244 V 376 H 124 V 328 H 276 V 304 L 124 340 Z"
        style={{ fill: 'var(--silenon-mark-fg)' }}
      />

      {/* i — Stem */}
      <path
        d="M 368 235 L 420 223 V 376 H 368 Z"
        style={{ fill: 'var(--silenon-mark-fg)' }}
      />

      {/* i — Accent Dot (follows active theme accent) */}
      <path
        d="M 382 136 H 434 L 420 195 L 368 207 Z"
        style={{ fill: 'var(--silenon-mark-dot)' }}
      />
    </svg>
  );
};

interface SilenonOutlineIconProps {
  className?: string;
}

export const SilenonOutlineIcon: React.FC<SilenonOutlineIconProps> = ({
  className = 'w-4 h-4',
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={`shrink-0 ${className}`}
    aria-hidden="true"
  >
    <rect x="2.5" y="2.5" width="19" height="19" rx="5" />
    <path d="M 13.1 7.5 H 7.4 V 12.5 L 13.1 11.1 V 16.5 H 7.4" />
    <path d="M 16.7 11.5 V 16.5" />
    <path d="M 16.9 7.4 L 16.5 8.5" />
  </svg>
);
