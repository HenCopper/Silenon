import React, { useMemo } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  buildTypingCurvedArmSpec,
  clampAngleDeg,
  getProtagonistRigAnimation,
  inverseRotatePointAroundPivot,
  LegacyProtagonistState,
  normalizeAnimationSpeed,
  Point2D,
  PROTAGONIST_ANATOMICAL_LIMITS,
  PROTAGONIST_EYE_CENTERS,
  PROTAGONIST_PIVOTS,
  ProtagonistAction,
  ProtagonistArmsMode,
  resolveProtagonistAction,
} from './protagonistAnimations';

export type ProtagonistAvatarState = LegacyProtagonistState;
export type { Point2D, ProtagonistAction, ProtagonistArmsMode };

export interface ProtagonistTypingHandTargets {
  readonly left?: Point2D;
  readonly right?: Point2D;
}

export interface ProtagonistAvatarProps {
  className?: string;
  size?: number;
  variant?: 'full' | 'head' | 'eyes';
  state?: ProtagonistAvatarState;
  action?: ProtagonistAction;
  speed?: number;
  showPivots?: boolean;
  isSpeaking?: boolean;
  isListening?: boolean;
  isLoading?: boolean;
  isMuted?: boolean;
  hipBendDeg?: number;
  chalkArmDeg?: number;
  armsMode?: ProtagonistArmsMode;
  typingHandTargets?: ProtagonistTypingHandTargets;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  title?: string;
}

const SHADOW_PIVOT = { x: 60, y: 161.5 } as const;
const BODY_PIVOT = { x: 60, y: 160 } as const;
const HIP_PIVOT = { x: 60, y: 118 } as const;

/**
 * Native local-origin style for <motion.g> elements wrapped inside `<g transform="translate(pivotX, pivotY)">`.
 * Every SVG variant normalizes its viewBox to `(0, 0, w, h)` so `(0, 0)` in view-box coordinates
 * maps deterministically to the joint's local origin across all browsers without pixel offsets.
 */
const SVG_LOCAL_ORIGIN_STYLE = {
  originX: 0,
  originY: 0,
  transformBox: 'view-box' as const,
};

const PivotMarker: React.FC<{ x: number; y: number; id: string }> = ({ x, y, id }) => (
  <g data-pivot-marker={id} pointerEvents="none" aria-hidden="true">
    <circle
      cx={x}
      cy={y}
      r="3.2"
      style={{
        fill: 'var(--theme-surface)',
        fillOpacity: 0.9,
        stroke: 'var(--theme-accent)',
      }}
      strokeWidth="1.1"
    />
    <path
      d={`M ${x - 5} ${y} H ${x + 5} M ${x} ${y - 5} V ${y + 5}`}
      style={{ stroke: 'var(--theme-accent)' }}
      strokeWidth="0.75"
      strokeOpacity="0.8"
    />
    <circle
      cx={x}
      cy={y}
      r="1.1"
      style={{ fill: 'var(--theme-accent)' }}
    />
  </g>
);

export const ProtagonistAvatar: React.FC<ProtagonistAvatarProps> = ({
  className = '',
  size,
  variant = 'full',
  state,
  action,
  speed = 1,
  showPivots = false,
  isSpeaking = false,
  isListening = false,
  isLoading = false,
  isMuted = false,
  hipBendDeg,
  chalkArmDeg,
  armsMode = 'default',
  typingHandTargets,
  onClick,
  title,
}) => {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const safeSpeed = normalizeAnimationSpeed(speed);
  const safeHipBendDeg =
    typeof hipBendDeg === 'number' && Number.isFinite(hipBendDeg)
      ? Math.min(35, Math.max(-20, hipBendDeg))
      : 0;
  const safeChalkArmDeg =
    typeof chalkArmDeg === 'number' && Number.isFinite(chalkArmDeg)
      ? clampAngleDeg(
          chalkArmDeg,
          PROTAGONIST_ANATOMICAL_LIMITS['arm-r'].minDeg,
          PROTAGONIST_ANATOMICAL_LIMITS['arm-r'].maxDeg
        )
      : null;
  const hasChalkArmOverride = safeChalkArmDeg !== null;

  const effectiveState: ProtagonistAvatarState =
    state ??
    (isMuted
      ? 'silenciado'
      : isListening
      ? 'ouvindo'
      : isSpeaking
      ? 'falando'
      : 'idle');

  const resolvedAction = resolveProtagonistAction({
    action,
    state,
    isMuted,
    isListening,
    isSpeaking,
    isLoading,
  });

  const effectiveMuted = resolvedAction === 'muted' || effectiveState === 'silenciado';
  const effectiveListening = resolvedAction === 'listening' || effectiveState === 'ouvindo';
  const effectiveSpeaking = resolvedAction === 'speaking' || effectiveState === 'falando';
  const effectiveLoading = !effectiveMuted && (isLoading || resolvedAction === 'thinking');

  const isInteractiveMode = Boolean(
    onClick || state !== undefined || isSpeaking || isListening || isLoading || isMuted
  );

  const rig = useMemo(
    () =>
      getProtagonistRigAnimation(resolvedAction, {
        speed: safeSpeed,
        reducedMotion: prefersReducedMotion,
        armsMode,
      }),
    [resolvedAction, safeSpeed, prefersReducedMotion, armsMode]
  );

  const isHeadVariant = variant === 'head';
  const isEyesVariant = variant === 'eyes';
  const frameSize = size || 40;
  const innerSvgHeight = isInteractiveMode
    ? isEyesVariant
      ? Math.max(14, Math.round(Math.max(20, frameSize - 2) * (22 / 34)))
      : isHeadVariant
      ? frameSize
      : Math.max(20, frameSize - 4)
    : undefined;
  const innerSvgWidth =
    isInteractiveMode && innerSvgHeight
      ? isEyesVariant
        ? Math.max(20, frameSize - 2)
        : isHeadVariant
        ? frameSize
        : Math.round(innerSvgHeight * (120 / 166))
      : size;
  const dimensionProps = isInteractiveMode
    ? { width: innerSvgWidth, height: innerSvgHeight }
    : size
    ? {
        width: size,
        height: isEyesVariant
          ? Math.round(size * (22 / 34))
          : isHeadVariant
          ? size
          : Math.round(size * (166 / 120)),
      }
    : {};

  const headPivot = PROTAGONIST_PIVOTS.head;
  const scarfPivot = PROTAGONIST_PIVOTS.scarf;
  const armLPivot = PROTAGONIST_PIVOTS['arm-l'];
  const armRPivot = PROTAGONIST_PIVOTS['arm-r'];
  const legLPivot = PROTAGONIST_PIVOTS['leg-l'];
  const legRPivot = PROTAGONIST_PIVOTS['leg-r'];

  const eyeLOffsetX = Number((PROTAGONIST_EYE_CENTERS.left.x - headPivot.x).toFixed(2));
  const eyeLOffsetY = Number((PROTAGONIST_EYE_CENTERS.left.y - headPivot.y).toFixed(2));
  const eyeROffsetX = Number((PROTAGONIST_EYE_CENTERS.right.x - headPivot.x).toFixed(2));
  const eyeROffsetY = Number((PROTAGONIST_EYE_CENTERS.right.y - headPivot.y).toFixed(2));

  const renderAnimatedEyes = () => (
    <>
      {/* Left eye anchored at local (0, 0) via native SVG translate */}
      <g transform={`translate(${eyeLOffsetX}, ${eyeLOffsetY})`}>
        <motion.g
          data-part="eye-l"
          style={SVG_LOCAL_ORIGIN_STYLE}
          animate={rig.eyeL.animate}
          transition={rig.eyeL.transition}
        >
          <motion.g
            style={SVG_LOCAL_ORIGIN_STYLE}
            animate={rig.blink.animate}
            transition={rig.blink.transition}
          >
            <g transform="translate(-4.3, -4.6) scale(0.13)">
              <path
                d="M 14 0 H 66 L 52 59 L 0 71 Z"
                style={{
                  fill: 'var(--silenon-mark-fg)',
                }}
              />
            </g>
          </motion.g>
        </motion.g>
      </g>

      {/* Right eye anchored at local (0, 0) via native SVG translate */}
      <g transform={`translate(${eyeROffsetX}, ${eyeROffsetY})`}>
        <motion.g
          data-part="eye-r"
          style={SVG_LOCAL_ORIGIN_STYLE}
          animate={rig.eyeR.animate}
          transition={rig.eyeR.transition}
        >
          <motion.g
            style={SVG_LOCAL_ORIGIN_STYLE}
            animate={rig.blink.animate}
            transition={rig.blink.transition}
          >
            <g transform="translate(-4.3, -4.6) scale(0.13)">
              <path
                d="M 14 0 H 66 L 52 59 L 0 71 Z"
                style={{
                  fill: 'var(--silenon-mark-dot)',
                }}
              />
            </g>
          </motion.g>
        </motion.g>
      </g>
    </>
  );

  const typingLeftX = typingHandTargets?.left?.x;
  const typingLeftY = typingHandTargets?.left?.y;
  const typingRightX = typingHandTargets?.right?.x;
  const typingRightY = typingHandTargets?.right?.y;

  const typingArmLSpec = useMemo(() => {
    const target =
      typeof typingLeftX === 'number' && typeof typingLeftY === 'number'
        ? inverseRotatePointAroundPivot(
            { x: typingLeftX, y: typingLeftY },
            HIP_PIVOT,
            safeHipBendDeg
          )
        : undefined;
    return buildTypingCurvedArmSpec('arm-l', target);
  }, [typingLeftX, typingLeftY, safeHipBendDeg]);

  const typingArmRSpec = useMemo(() => {
    const target =
      typeof typingRightX === 'number' && typeof typingRightY === 'number'
        ? inverseRotatePointAroundPivot(
            { x: typingRightX, y: typingRightY },
            HIP_PIVOT,
            safeHipBendDeg
          )
        : undefined;
    return buildTypingCurvedArmSpec('arm-r', target);
  }, [typingRightX, typingRightY, safeHipBendDeg]);

  const typingMicroTransitionL = prefersReducedMotion
    ? { duration: 0.14, ease: 'easeOut' as const }
    : { duration: 0.58 / safeSpeed, repeat: Infinity, ease: 'easeInOut' as const };
  const typingMicroTransitionR = prefersReducedMotion
    ? { duration: 0.14, ease: 'easeOut' as const }
    : {
        duration: 0.58 / safeSpeed,
        delay: 0.16 / safeSpeed,
        repeat: Infinity,
        ease: 'easeInOut' as const,
      };

  const renderArmL = (inFrontOfTorso: boolean) => (
    <g transform={`translate(${armLPivot.x - HIP_PIVOT.x}, ${armLPivot.y - HIP_PIVOT.y})`}>
      <motion.g
        data-part="arm-l"
        style={SVG_LOCAL_ORIGIN_STYLE}
        animate={rig.armL.animate}
        transition={rig.armL.transition}
      >
        {armsMode === 'typing' ? (
          <>
            {inFrontOfTorso && (
              <motion.path
                d={typingArmLSpec.basePath}
                animate={
                  prefersReducedMotion
                    ? { d: typingArmLSpec.basePath }
                    : { d: [...typingArmLSpec.keyframes] }
                }
                transition={typingMicroTransitionL}
                fill="none"
                strokeWidth="10.4"
                strokeLinecap="round"
                style={{ stroke: 'var(--theme-surface)' }}
              />
            )}
            <motion.path
              data-curved-arm="arm-l"
              d={typingArmLSpec.basePath}
              animate={
                prefersReducedMotion
                  ? { d: typingArmLSpec.basePath }
                  : { d: [...typingArmLSpec.keyframes] }
              }
              transition={typingMicroTransitionL}
              fill="none"
              strokeWidth="8"
              strokeLinecap="round"
              style={{ stroke: 'var(--theme-text-secondary)' }}
            />
          </>
        ) : (
          <>
            {inFrontOfTorso && (
              <path
                d="M 0 0 L -11 38"
                fill="none"
                strokeWidth="10.4"
                strokeLinecap="round"
                style={{ stroke: 'var(--theme-surface)' }}
              />
            )}
            <path
              d="M 0 0 L -11 38"
              fill="none"
              strokeWidth="8"
              strokeLinecap="round"
              style={{ stroke: 'var(--theme-text-secondary)' }}
            />
          </>
        )}
      </motion.g>
    </g>
  );

  const headSvgStateClass = effectiveMuted
    ? 'grayscale opacity-60'
    : effectiveListening
    ? 'ring-2 ring-danger/40 rounded-control'
    : effectiveSpeaking
    ? 'ring-2 ring-accent/40 rounded-control'
    : '';

  const svgElement = isEyesVariant ? (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 34 22"
      {...dimensionProps}
      data-avatar-action={resolvedAction}
      data-avatar-variant={variant}
      className={`shrink-0 overflow-hidden transition-all duration-200 ${
        effectiveMuted ? 'grayscale opacity-60' : ''
      } ${!isInteractiveMode ? className : ''}`}
      aria-label={isInteractiveMode ? undefined : 'Olhos do Otto'}
      aria-hidden={isInteractiveMode ? true : undefined}
      role={isInteractiveMode ? undefined : 'img'}
    >
      <rect
        x="0"
        y="0"
        width="34"
        height="22"
        style={{ fill: 'var(--silenon-mark-bg)' }}
      />
      <g
        key={`eyes-${safeSpeed}-${prefersReducedMotion ? 'rm' : 'anim'}`}
        transform={`translate(${headPivot.x - 43}, ${headPivot.y - 26})`}
      >
        {renderAnimatedEyes()}
      </g>
    </svg>
  ) : isHeadVariant ? (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 50 50"
      {...dimensionProps}
      data-avatar-action={resolvedAction}
      data-avatar-variant={variant}
      className={`shrink-0 overflow-visible transition-all duration-200 ${headSvgStateClass} ${
        !isInteractiveMode ? className : ''
      }`}
      aria-label={isInteractiveMode ? undefined : 'Rosto do Otto'}
      aria-hidden={isInteractiveMode ? true : undefined}
      role={isInteractiveMode ? undefined : 'img'}
    >
      <g transform={`translate(${headPivot.x - 35}, ${headPivot.y - 11})`}>
        <motion.g
          key={`head-only-${safeSpeed}-${prefersReducedMotion ? 'rm' : 'anim'}`}
          data-part="head"
          style={SVG_LOCAL_ORIGIN_STYLE}
          animate={rig.head.animate}
          transition={rig.head.transition}
        >
          <rect
            x="-21"
            y="-42"
            width="42"
            height="42"
            rx="9.2"
            strokeWidth="1"
            style={{
              fill: 'var(--silenon-mark-bg)',
              stroke: 'var(--theme-border)',
            }}
          />
          {renderAnimatedEyes()}
          {showPivots && <PivotMarker x={0} y={0} id={headPivot.id} />}
        </motion.g>
      </g>
    </svg>
  ) : (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 120 166"
      {...dimensionProps}
      data-avatar-action={resolvedAction}
      data-avatar-variant={variant}
      className={`shrink-0 overflow-visible transition-all duration-200 ${
        effectiveMuted ? 'grayscale opacity-60' : ''
      } ${!isInteractiveMode ? className : ''}`}
      aria-label={isInteractiveMode ? undefined : 'Protagonista do Silenon'}
      aria-hidden={isInteractiveMode ? true : undefined}
      role={isInteractiveMode ? undefined : 'img'}
    >
      {/* Dynamic ground shadow anchored natively at (60, 161.5) */}
      <g transform={`translate(${SHADOW_PIVOT.x}, ${SHADOW_PIVOT.y})`}>
        <motion.g
          key={`shadow-${safeSpeed}-${prefersReducedMotion ? 'rm' : 'anim'}`}
          data-part="shadow"
          style={SVG_LOCAL_ORIGIN_STYLE}
          animate={rig.shadow.animate}
          transition={rig.shadow.transition}
        >
          <ellipse
            cx="0"
            cy="0"
            rx="23"
            ry="3.2"
            style={{ fill: 'var(--theme-text-primary)' }}
          />
        </motion.g>
      </g>

      {/* Root articulated character body anchored natively at ground contact (60, 160) */}
      <g transform={`translate(${BODY_PIVOT.x}, ${BODY_PIVOT.y})`}>
        <motion.g
          key={`rig-${safeSpeed}-${prefersReducedMotion ? 'rm' : 'anim'}`}
          data-part="body"
          style={SVG_LOCAL_ORIGIN_STYLE}
          animate={rig.body.animate}
          transition={rig.body.transition}
        >
          {/* Legs anchored at hips (51, 118) and (69, 118) with geometry relative to (0, 0) */}
          <g transform={`translate(${legLPivot.x - BODY_PIVOT.x}, ${legLPivot.y - BODY_PIVOT.y})`}>
            <motion.g
              data-part="leg-l"
              style={SVG_LOCAL_ORIGIN_STYLE}
              animate={Math.abs(safeHipBendDeg) > 0.1 ? { rotate: 0 } : rig.legL.animate}
              transition={Math.abs(safeHipBendDeg) > 0.1 ? { duration: 0.14 } : rig.legL.transition}
            >
              <path
                d="M 0 0 V 40"
                strokeWidth="9"
                strokeLinecap="round"
                style={{ stroke: 'var(--theme-text-primary)' }}
              />
            </motion.g>
          </g>

          <g transform={`translate(${legRPivot.x - BODY_PIVOT.x}, ${legRPivot.y - BODY_PIVOT.y})`}>
            <motion.g
              data-part="leg-r"
              style={SVG_LOCAL_ORIGIN_STYLE}
              animate={Math.abs(safeHipBendDeg) > 0.1 ? { rotate: 0 } : rig.legR.animate}
              transition={Math.abs(safeHipBendDeg) > 0.1 ? { duration: 0.14 } : rig.legR.transition}
            >
              <path
                d="M 0 0 V 40"
                strokeWidth="9"
                strokeLinecap="round"
                style={{ stroke: 'var(--theme-text-primary)' }}
              />
            </motion.g>
          </g>

          {/* Real waist hinge at (60, 118): tilts torso, arms, scarf, and head cleanly while legs stay grounded */}
          <g transform={`translate(${HIP_PIVOT.x - BODY_PIVOT.x}, ${HIP_PIVOT.y - BODY_PIVOT.y})`}>
            <g
              data-part="hip-hinge"
              transform={
                Math.abs(safeHipBendDeg) > 0.05
                  ? `rotate(${safeHipBendDeg.toFixed(2)})`
                  : undefined
              }
            >
              <motion.g
                data-part="upper-body"
                style={SVG_LOCAL_ORIGIN_STYLE}
                animate={rig.upperBody.animate}
                transition={rig.upperBody.transition}
              >
                {/* Curved Bezier scarf tail anchored at (76, 65) in local coordinates */}
                <g transform={`translate(${scarfPivot.x - HIP_PIVOT.x}, ${scarfPivot.y - HIP_PIVOT.y})`}>
                  <motion.g
                    data-part="scarf"
                    style={SVG_LOCAL_ORIGIN_STYLE}
                    animate={rig.scarf.animate}
                    transition={rig.scarf.transition}
                  >
                    <path
                      d="M -2 -3 C 11 -3, 23 2, 29.5 10.5 C 31.5 13.2, 29.5 18.2, 25 17.8 C 17.5 17.2, 9 10.5, -2.5 5.5 Z"
                      style={{ fill: 'var(--theme-accent)' }}
                    />
                  </motion.g>
                </g>

                {/* Left arm sits behind torso in default/resting poses */}
                {armsMode !== 'typing' && renderArmL(false)}

                {/* Right arm anchored at shoulder (83, 72) in local coordinates */}
                <g transform={`translate(${armRPivot.x - HIP_PIVOT.x}, ${armRPivot.y - HIP_PIVOT.y})`}>
                  <g
                    transform={
                      armsMode === 'default' && hasChalkArmOverride
                        ? `rotate(${(safeChalkArmDeg as number).toFixed(2)})`
                        : undefined
                    }
                  >
                    <motion.g
                      data-part="arm-r"
                      style={SVG_LOCAL_ORIGIN_STYLE}
                      animate={
                        armsMode === 'default' && hasChalkArmOverride
                          ? resolvedAction === 'working' && !prefersReducedMotion
                            ? {
                                rotate: [-3.2, 3.2, -2.0, 2.6, -3.2],
                                x: [0, 0.7, 0.2, 0.6, 0],
                                y: [0, -0.6, -0.2, -0.5, 0],
                                scaleY: 0.98,
                              }
                            : { rotate: 0, x: 0, y: 0, scaleY: 0.98 }
                          : rig.armR.animate
                      }
                      transition={
                        armsMode === 'default' && hasChalkArmOverride
                          ? resolvedAction === 'working' && !prefersReducedMotion
                            ? {
                                duration: 0.7 / safeSpeed,
                                repeat: Infinity,
                                ease: 'easeInOut',
                              }
                            : { duration: 0.14, ease: 'easeOut' }
                          : rig.armR.transition
                      }
                    >
                      {armsMode === 'typing' ? (
                        <motion.path
                          data-curved-arm="arm-r"
                          d={typingArmRSpec.basePath}
                          animate={
                            prefersReducedMotion
                              ? { d: typingArmRSpec.basePath }
                              : { d: [...typingArmRSpec.keyframes] }
                          }
                          transition={typingMicroTransitionR}
                          fill="none"
                          strokeWidth="8"
                          strokeLinecap="round"
                          style={{ stroke: 'var(--theme-text-secondary)' }}
                        />
                      ) : (
                        <path
                          d="M 0 0 L 11 38"
                          fill="none"
                          strokeWidth="8"
                          strokeLinecap="round"
                          style={{ stroke: 'var(--theme-text-secondary)' }}
                        />
                      )}
                    </motion.g>
                  </g>
                </g>

                {/* Torso & collar in local coordinates relative to hip hinge (60, 118) */}
                <g data-part="torso">
                  <path
                    d="M -21 -54 H 21 V 2 C 21 5 18 7 15 7 H -15 C -18 7 -21 5 -21 2 Z"
                    strokeWidth="1"
                    style={{
                      fill: 'var(--theme-text-secondary)',
                      stroke: 'var(--theme-border, transparent)',
                    }}
                  />
                  <rect
                    x="-21"
                    y="-57"
                    width="42"
                    height="9"
                    rx="4.5"
                    style={{ fill: 'var(--theme-accent)' }}
                  />
                </g>

                {/* Left arm crosses in front of torso when reaching right toward the keyboard */}
                {armsMode === 'typing' && renderArmL(true)}

                {/* Head anchored natively at neck base (60, 57) in local coordinates */}
                <g transform={`translate(${headPivot.x - HIP_PIVOT.x}, ${headPivot.y - HIP_PIVOT.y})`}>
                  <motion.g
                    data-part="head"
                    style={SVG_LOCAL_ORIGIN_STYLE}
                    animate={rig.head.animate}
                    transition={rig.head.transition}
                  >
                    <rect
                      x="-21"
                      y="-42"
                      width="42"
                      height="42"
                      rx="9.2"
                      strokeWidth="1"
                      style={{
                        fill: 'var(--silenon-mark-bg)',
                        stroke: 'var(--theme-border)',
                      }}
                    />

                    {renderAnimatedEyes()}
                  </motion.g>
                </g>

                {/* Upper-body pivot markers (track live torso breathing & lean) */}
                {showPivots && (
                  <g data-part="pivots-upper">
                    <PivotMarker
                      x={headPivot.x - HIP_PIVOT.x}
                      y={headPivot.y - HIP_PIVOT.y}
                      id={headPivot.id}
                    />
                    <PivotMarker
                      x={scarfPivot.x - HIP_PIVOT.x}
                      y={scarfPivot.y - HIP_PIVOT.y}
                      id={scarfPivot.id}
                    />
                    <PivotMarker
                      x={armLPivot.x - HIP_PIVOT.x}
                      y={armLPivot.y - HIP_PIVOT.y}
                      id={armLPivot.id}
                    />
                    <PivotMarker
                      x={armRPivot.x - HIP_PIVOT.x}
                      y={armRPivot.y - HIP_PIVOT.y}
                      id={armRPivot.id}
                    />
                  </g>
                )}
              </motion.g>
            </g>
          </g>

          {/* Hip pivot markers */}
          {showPivots && (
            <g data-part="pivots-lower">
              <PivotMarker
                x={legLPivot.x - BODY_PIVOT.x}
                y={legLPivot.y - BODY_PIVOT.y}
                id={legLPivot.id}
              />
              <PivotMarker
                x={legRPivot.x - BODY_PIVOT.x}
                y={legRPivot.y - BODY_PIVOT.y}
                id={legRPivot.id}
              />
            </g>
          )}
        </motion.g>
      </g>
    </svg>
  );

  if (!isInteractiveMode) {
    return svgElement;
  }

  const stateFrameClass = isHeadVariant
    ? ''
    : isEyesVariant
    ? effectiveMuted
      ? 'border-border'
      : effectiveListening
      ? 'border-danger ring-2 ring-danger/30'
      : effectiveSpeaking
      ? 'border-accent ring-2 ring-accent/35'
      : effectiveLoading
      ? 'border-accent/75'
      : 'border-border-strong'
    : effectiveMuted
    ? 'border-border bg-surface-elevated'
    : effectiveListening
    ? 'border-danger ring-2 ring-danger/30 bg-danger-bg/30'
    : effectiveSpeaking
    ? 'border-accent ring-2 ring-accent/35 bg-accent-subtle/60'
    : effectiveLoading
    ? 'border-accent/75 bg-surface-elevated'
    : 'border-border-strong bg-surface-elevated';

  const frameStyle: React.CSSProperties = {
    width: `${frameSize}px`,
    height: `${frameSize}px`,
    ...(isEyesVariant ? { backgroundColor: 'var(--silenon-mark-bg)' } : {}),
  };

  const wrapperShapeClass = isHeadVariant
    ? 'rounded-control overflow-visible'
    : 'rounded-xl border overflow-hidden';

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        style={frameStyle}
        data-avatar-state={effectiveState}
        data-avatar-action={resolvedAction}
        title={
          title ||
          (effectiveMuted
            ? 'Otto silenciado, toque no rosto para reativar e continuar'
            : 'Toque no rosto do Otto para silenciar ou pausar')
        }
        aria-label={effectiveMuted ? 'Reativar Otto' : 'Silenciar Otto'}
        aria-pressed={effectiveMuted}
        className={`relative inline-flex items-center justify-center shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent cursor-pointer select-none transition-all duration-200 active:scale-95 ${wrapperShapeClass} ${stateFrameClass} ${className}`}
      >
        {svgElement}
      </button>
    );
  }

  return (
    <div
      style={frameStyle}
      data-avatar-state={effectiveState}
      data-avatar-action={resolvedAction}
      className={`relative inline-flex items-center justify-center shrink-0 select-none transition-all duration-200 ${wrapperShapeClass} ${stateFrameClass} ${className}`}
      title={title}
    >
      {svgElement}
    </div>
  );
};
