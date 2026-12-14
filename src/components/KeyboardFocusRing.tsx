import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

const RING_OFFSET_PX = 3;
const RECENT_POINTER_WINDOW_MS = 180;
const MORPH_TRANSITION =
  'transform 220ms cubic-bezier(0.22, 1, 0.36, 1), width 220ms cubic-bezier(0.22, 1, 0.36, 1), height 220ms cubic-bezier(0.22, 1, 0.36, 1), border-radius 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 140ms ease';

export interface FocusRingGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
  borderRadius: string;
}

function parseCornerRadius(raw: string | undefined, referenceSize: number): number {
  if (!raw) return 0;
  const firstToken = raw.trim().split(/\s+/)[0];
  if (!firstToken) return 0;
  if (firstToken.endsWith('%')) {
    const pct = parseFloat(firstToken);
    if (!Number.isFinite(pct) || pct <= 0) return 0;
    return (pct / 100) * referenceSize;
  }
  const px = parseFloat(firstToken);
  return Number.isFinite(px) && px > 0 ? px : 0;
}

export function computeFocusRingGeometry(
  rect: Pick<DOMRectReadOnly, 'left' | 'top' | 'width' | 'height'>,
  style: Pick<
    CSSStyleDeclaration,
    | 'borderTopLeftRadius'
    | 'borderTopRightRadius'
    | 'borderBottomRightRadius'
    | 'borderBottomLeftRadius'
  >,
  offset = RING_OFFSET_PX
): FocusRingGeometry {
  const width = Math.max(0, rect.width + offset * 2);
  const height = Math.max(0, rect.height + offset * 2);
  const refSize = Math.min(rect.width, rect.height);
  const maxRadius = Math.min(width, height) / 2;

  const corners = [
    style.borderTopLeftRadius,
    style.borderTopRightRadius,
    style.borderBottomRightRadius,
    style.borderBottomLeftRadius,
  ].map((raw) => {
    const base = parseCornerRadius(raw, refSize);
    const expanded = Math.min(maxRadius, base + offset);
    return `${Math.round(expanded * 100) / 100}px`;
  });

  return {
    x: rect.left - offset,
    y: rect.top - offset,
    width,
    height,
    borderRadius: corners.join(' '),
  };
}

function matchesFocusVisible(el: HTMLElement): boolean {
  try {
    if (typeof el.matches === 'function') {
      return el.matches(':focus-visible');
    }
  } catch {
    // Fallback when selector is unsupported
  }
  return false;
}

function isPureModifierKey(key: string): boolean {
  return key === 'Shift' || key === 'Control' || key === 'Alt' || key === 'Meta';
}

export const KeyboardFocusRing: React.FC = () => {
  const ringRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    document.body.classList.add('has-living-focus-ring');

    const reducedMotionQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;

    let prefersReducedMotion = Boolean(reducedMotionQuery?.matches);
    const handleReducedMotionChange = (event: MediaQueryListEvent) => {
      prefersReducedMotion = event.matches;
    };
    reducedMotionQuery?.addEventListener?.('change', handleReducedMotionChange);

    let isKeyboardModality = false;
    let lastPointerDownAt = -Infinity;
    let isVisible = false;
    let activeTarget: HTMLElement | null = null;
    let rafId: number | null = null;
    let focusOutRafId: number | null = null;
    let settleTimeoutId: number | null = null;
    let resizeObserver: ResizeObserver | null = null;

    const detachResizeObserver = () => {
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }
    };

    const clearSettleAnimation = () => {
      if (settleTimeoutId !== null) {
        window.clearTimeout(settleTimeoutId);
        settleTimeoutId = null;
      }
      innerRef.current?.classList.remove('living-focus-ring-settling');
    };

    const triggerSettleAnimation = () => {
      const inner = innerRef.current;
      if (!inner || prefersReducedMotion) return;
      clearSettleAnimation();
      // Force reflow so the subtle settle keyframe restarts cleanly on rapid Tab hops
      void inner.offsetWidth;
      inner.classList.add('living-focus-ring-settling');
      settleTimeoutId = window.setTimeout(() => {
        inner.classList.remove('living-focus-ring-settling');
        settleTimeoutId = null;
      }, 260);
    };

    const hideRing = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      detachResizeObserver();
      clearSettleAnimation();
      activeTarget = null;
      isVisible = false;
      const ring = ringRef.current;
      if (ring) {
        ring.style.opacity = '0';
      }
    };

    const applyGeometry = (target: HTMLElement, mode: 'snap' | 'morph' | 'track') => {
      const ring = ringRef.current;
      if (!ring) return;

      if (!target.isConnected) {
        hideRing();
        return;
      }

      const rect = target.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        hideRing();
        return;
      }

      const style = window.getComputedStyle(target);
      if (style.visibility === 'hidden' || style.display === 'none') {
        hideRing();
        return;
      }

      const geom = computeFocusRingGeometry(rect, style, RING_OFFSET_PX);

      if (mode === 'snap' || mode === 'track' || prefersReducedMotion) {
        ring.style.transition = prefersReducedMotion ? 'none' : 'opacity 140ms ease';
      } else {
        ring.style.transition = MORPH_TRANSITION;
      }

      ring.style.transform = `translate3d(${geom.x}px, ${geom.y}px, 0)`;
      ring.style.width = `${geom.width}px`;
      ring.style.height = `${geom.height}px`;
      ring.style.borderRadius = geom.borderRadius;

      if (mode === 'snap' && !prefersReducedMotion) {
        // Commit snapped geometry before showing so the ring never glides in from (0,0)
        void ring.offsetWidth;
        ring.style.opacity = '1';
      } else {
        ring.style.opacity = '1';
      }

      isVisible = true;
    };

    const scheduleTrackUpdate = () => {
      if (!activeTarget || !isVisible) return;
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (!activeTarget || !isVisible) return;
        applyGeometry(activeTarget, 'track');
      });
    };

    const observeTarget = (target: HTMLElement) => {
      detachResizeObserver();
      if (typeof ResizeObserver === 'undefined') return;
      resizeObserver = new ResizeObserver(() => {
        scheduleTrackUpdate();
      });
      resizeObserver.observe(target);
    };

    const focusTarget = (target: HTMLElement) => {
      const isRecentPointer = performance.now() - lastPointerDownAt < RECENT_POINTER_WINDOW_MS;
      const hasFocusVisible = matchesFocusVisible(target);
      const shouldShow = !isRecentPointer && (hasFocusVisible || isKeyboardModality);

      if (!shouldShow) {
        hideRing();
        return;
      }

      const wasVisible = isVisible;
      const previousTarget = activeTarget;
      activeTarget = target;
      observeTarget(target);

      if (!wasVisible) {
        applyGeometry(target, 'snap');
      } else if (previousTarget !== target) {
        applyGeometry(target, 'morph');
        triggerSettleAnimation();
      } else {
        applyGeometry(target, 'track');
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (isPureModifierKey(event.key)) return;
      isKeyboardModality = true;
    };

    const handlePointerDown = () => {
      isKeyboardModality = false;
      lastPointerDownAt = performance.now();
      hideRing();
    };

    const handleFocusIn = (event: FocusEvent) => {
      if (focusOutRafId !== null) {
        cancelAnimationFrame(focusOutRafId);
        focusOutRafId = null;
      }
      const target = event.target;
      if (!(target instanceof HTMLElement)) {
        hideRing();
        return;
      }
      if (target === document.body || target === document.documentElement) {
        hideRing();
        return;
      }
      focusTarget(target);
    };

    const handleFocusOut = () => {
      if (focusOutRafId !== null) {
        cancelAnimationFrame(focusOutRafId);
      }
      focusOutRafId = requestAnimationFrame(() => {
        focusOutRafId = null;
        const current = document.activeElement;
        if (
          !(current instanceof HTMLElement) ||
          current === document.body ||
          current === document.documentElement
        ) {
          hideRing();
        }
      });
    };

    const handleWindowBlur = () => {
      hideRing();
    };

    const handleWindowFocus = () => {
      const current = document.activeElement;
      if (
        current instanceof HTMLElement &&
        current !== document.body &&
        current !== document.documentElement &&
        matchesFocusVisible(current)
      ) {
        focusTarget(current);
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('focusin', handleFocusIn, true);
    document.addEventListener('focusout', handleFocusOut, true);
    window.addEventListener('scroll', scheduleTrackUpdate, true);
    window.addEventListener('resize', scheduleTrackUpdate);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('focus', handleWindowFocus);

    return () => {
      document.body.classList.remove('has-living-focus-ring');
      reducedMotionQuery?.removeEventListener?.('change', handleReducedMotionChange);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('focusin', handleFocusIn, true);
      document.removeEventListener('focusout', handleFocusOut, true);
      window.removeEventListener('scroll', scheduleTrackUpdate, true);
      window.removeEventListener('resize', scheduleTrackUpdate);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('focus', handleWindowFocus);
      if (focusOutRafId !== null) {
        cancelAnimationFrame(focusOutRafId);
      }
      hideRing();
    };
  }, []);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div className="living-focus-ring-overlay" aria-hidden="true">
      <div ref={ringRef} className="living-focus-ring">
        <div ref={innerRef} className="living-focus-ring-inner" />
      </div>
    </div>,
    document.body
  );
};
