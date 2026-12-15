import type { TargetAndTransition, Transition } from 'motion/react';

export type ProtagonistAction =
  | 'idle'
  | 'working'
  | 'thinking'
  | 'celebrating'
  | 'listening'
  | 'speaking'
  | 'sleeping'
  | 'muted';

export type LegacyProtagonistState = 'idle' | 'ouvindo' | 'falando' | 'silenciado';

export const PROTAGONIST_ACTIONS: readonly ProtagonistAction[] = [
  'idle',
  'working',
  'thinking',
  'celebrating',
  'listening',
  'speaking',
  'sleeping',
  'muted',
] as const;

export const LEGACY_STATE_TO_ACTION: Record<LegacyProtagonistState, ProtagonistAction> = {
  idle: 'idle',
  ouvindo: 'listening',
  falando: 'speaking',
  silenciado: 'muted',
};

export interface ProtagonistPivotPoint {
  id: 'head' | 'scarf' | 'arm-l' | 'arm-r' | 'leg-l' | 'leg-r';
  label: string;
  x: number;
  y: number;
}

export const PROTAGONIST_PIVOTS: Record<ProtagonistPivotPoint['id'], ProtagonistPivotPoint> = {
  head: { id: 'head', label: 'head (60,57)', x: 60, y: 57 },
  scarf: { id: 'scarf', label: 'scarf (76,65)', x: 76, y: 65 },
  'arm-l': { id: 'arm-l', label: 'arm-l (37,72)', x: 37, y: 72 },
  'arm-r': { id: 'arm-r', label: 'arm-r (83,72)', x: 83, y: 72 },
  'leg-l': { id: 'leg-l', label: 'leg-l (51,118)', x: 51, y: 118 },
  'leg-r': { id: 'leg-r', label: 'leg-r (69,118)', x: 69, y: 118 },
};

export type ProtagonistArmsMode = 'default' | 'typing' | 'resting';

export interface Point2D {
  readonly x: number;
  readonly y: number;
}

export interface LimbAngleLimits {
  readonly minDeg: number;
  readonly maxDeg: number;
}

export const PROTAGONIST_EYE_CENTERS = {
  left: { x: 52.8, y: 36.1 },
  right: { x: 66.3, y: 36.1 },
} as const;

/** Local rest-pose vectors (rotate = 0) from each joint pivot to its limb tip */
export const PROTAGONIST_LIMB_BASE_VECTORS = {
  'arm-l': { x: -11, y: 38 } as Point2D,
  'arm-r': { x: 11, y: 38 } as Point2D,
  'leg-l': { x: 0, y: 40 } as Point2D,
  'leg-r': { x: 0, y: 40 } as Point2D,
  scarf: { x: 29.5, y: 13.2 } as Point2D,
} as const;

/** Strict anatomical rotation clamps (degrees) for every articulated bone */
export const PROTAGONIST_ANATOMICAL_LIMITS = {
  body: { minDeg: -8, maxDeg: 8 } as LimbAngleLimits,
  upperBody: { minDeg: -8, maxDeg: 8 } as LimbAngleLimits,
  head: { minDeg: -16, maxDeg: 18 } as LimbAngleLimits,
  scarf: { minDeg: -30, maxDeg: 55 } as LimbAngleLimits,
  'arm-l': { minDeg: -115, maxDeg: 160 } as LimbAngleLimits,
  'arm-r': { minDeg: -160, maxDeg: 25 } as LimbAngleLimits,
  'leg-l': { minDeg: -15, maxDeg: 18 } as LimbAngleLimits,
  'leg-r': { minDeg: -18, maxDeg: 15 } as LimbAngleLimits,
} as const;

/** Tighter anatomical clamps enforced while typing at the laptop keyboard */
export const PROTAGONIST_TYPING_LIMITS = {
  'arm-l': { minDeg: -4, maxDeg: 4 } as LimbAngleLimits,
  'arm-r': { minDeg: -4, maxDeg: 4 } as LimbAngleLimits,
  scarf: { minDeg: 36, maxDeg: 52 } as LimbAngleLimits,
} as const;

/** Vertical band (viewBox Y coordinates) spanning the laptop keyboard & tabletop in MapPreviewView */
export const PROTAGONIST_KEYBOARD_Y_BAND = {
  minY: 68,
  maxY: 92,
} as const;

/** Horizontal band (viewBox X coordinates) spanning the laptop keyboard in MapPreviewView */
export const PROTAGONIST_KEYBOARD_X_BAND = {
  minX: 90,
  maxX: 132,
} as const;

/** Explicit keyboard anchors in Otto's 0..120 x 0..166 viewBox for armsMode === 'typing' */
export const PROTAGONIST_TYPING_ANCHORS = {
  'arm-l': { x: 100, y: 81 } as Point2D,
  'arm-l-up': { x: 100.3, y: 80.1 } as Point2D,
  'arm-l-down': { x: 100, y: 81.2 } as Point2D,
  'arm-r': { x: 118, y: 82 } as Point2D,
  'arm-r-up': { x: 117.8, y: 81.1 } as Point2D,
  'arm-r-down': { x: 118.2, y: 82.2 } as Point2D,
} as const;

export const MAX_TYPING_HAND_MICRO_AMPLITUDE = 1.2;

export interface TypingCurvedArmSpec {
  readonly side: 'arm-l' | 'arm-r';
  readonly shoulder: Point2D;
  readonly control: Point2D;
  readonly hand: Point2D;
  readonly maxTapAmplitude: number;
  readonly basePath: string;
  readonly keyframes: readonly string[];
  readonly keyframeHands: readonly Point2D[];
}

function fmtArmCoord(n: number): string {
  return Number(n.toFixed(2)).toString();
}

export function inverseRotatePointAroundPivot(
  point: Point2D,
  pivot: Point2D,
  angleDeg: number
): Point2D {
  if (!Number.isFinite(angleDeg) || Math.abs(angleDeg) < 1e-4) {
    return point;
  }
  const rad = (-angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = point.x - pivot.x;
  const dy = point.y - pivot.y;
  return {
    x: Number((pivot.x + dx * cos - dy * sin).toFixed(2)),
    y: Number((pivot.y + dx * sin + dy * cos).toFixed(2)),
  };
}

/**
 * Builds a single continuous quadratic Bezier curve (half-moon arc, zero angular elbow)
 * in local shoulder coordinates `(0, 0)` reaching directly onto the laptop keyboard,
 * with a dynamic control point derived from the shoulder -> hand chord that dips gently
 * from the shoulder and curves smoothly upward to land on top of the keys, with subtle
 * hand-tip micro-motion (<= 1.2 units) and fixed shoulder origin.
 */
export function buildTypingCurvedArmSpec(
  side: 'arm-l' | 'arm-r',
  customHandTarget?: Point2D
): TypingCurvedArmSpec {
  const shoulder = PROTAGONIST_PIVOTS[side];
  const fallbackHand = PROTAGONIST_TYPING_ANCHORS[side];
  const hand: Point2D =
    customHandTarget &&
    Number.isFinite(customHandTarget.x) &&
    Number.isFinite(customHandTarget.y)
      ? {
          x: Number(customHandTarget.x.toFixed(2)),
          y: Number(customHandTarget.y.toFixed(2)),
        }
      : fallbackHand;

  const localEndX = hand.x - shoulder.x;
  const localEndY = hand.y - shoulder.y;
  const chordLen = Math.hypot(localEndX, localEndY);

  // Dynamic half-moon crescent: gentle downward drop from shoulder, rising smoothly to land on top of keys
  const horizRatio = side === 'arm-l' ? 0.42 : 0.36;
  const localCtrlX = localEndX * horizRatio;
  const crescentDip =
    side === 'arm-l'
      ? Math.min(14, Math.max(8, chordLen * 0.16))
      : Math.min(9.5, Math.max(5.5, chordLen * 0.16));
  const localCtrlY = Math.max(0, localEndY) + crescentDip;

  const tapOffsets: readonly Point2D[] =
    side === 'arm-l'
      ? [
          { x: 0, y: 0 },
          { x: 0.3, y: -0.95 },
          { x: 0, y: 0.2 },
          { x: -0.2, y: -0.75 },
          { x: 0, y: 0 },
        ]
      : [
          { x: 0, y: 0.2 },
          { x: -0.2, y: -0.85 },
          { x: 0.3, y: 0 },
          { x: 0, y: -0.95 },
          { x: 0, y: 0.2 },
        ];

  let maxTapAmplitude = 0;
  const keyframes: string[] = [];
  const keyframeHands: Point2D[] = [];

  for (const offset of tapOffsets) {
    const amp = Math.hypot(offset.x, offset.y);
    if (amp > maxTapAmplitude) {
      maxTapAmplitude = amp;
    }
    // Control point shifts gently (20%) so shoulder tangent stays anchored while hand micro-taps
    const cx = localCtrlX + offset.x * 0.2;
    const cy = localCtrlY + offset.y * 0.2;
    const ex = localEndX + offset.x;
    const ey = localEndY + offset.y;

    keyframes.push(
      `M 0 0 Q ${fmtArmCoord(cx)} ${fmtArmCoord(cy)} ${fmtArmCoord(ex)} ${fmtArmCoord(ey)}`
    );
    keyframeHands.push({
      x: Number((shoulder.x + ex).toFixed(2)),
      y: Number((shoulder.y + ey).toFixed(2)),
    });
  }

  return {
    side,
    shoulder,
    control: {
      x: Number((shoulder.x + localCtrlX).toFixed(2)),
      y: Number((shoulder.y + localCtrlY).toFixed(2)),
    },
    hand,
    maxTapAmplitude: Number(maxTapAmplitude.toFixed(3)),
    basePath: `M 0 0 Q ${fmtArmCoord(localCtrlX)} ${fmtArmCoord(localCtrlY)} ${fmtArmCoord(localEndX)} ${fmtArmCoord(localEndY)}`,
    keyframes,
    keyframeHands,
  };
}

function normalizeSignedDeg(deg: number): number {
  let wrapped = (((deg + 180) % 360) + 360) % 360 - 180;
  if (wrapped === -180) {
    wrapped = 180;
  }
  return wrapped;
}

export function clampAngleDeg(deg: number, minDeg: number, maxDeg: number): number {
  const low = Math.min(minDeg, maxDeg);
  const high = Math.max(minDeg, maxDeg);
  if (!Number.isFinite(deg)) {
    return Math.min(high, Math.max(low, 0));
  }
  return Math.min(high, Math.max(low, deg));
}

/**
 * Pure deterministic 2D IK angle solver: computes the exact SVG rotation (degrees)
 * required to aim `baseVector` from `pivot` toward `target`, strictly clamped to [minDeg, maxDeg].
 */
export function solveLimbAngleFromTarget(
  pivot: Point2D,
  target: Point2D,
  baseVector: Point2D,
  minDeg: number,
  maxDeg: number
): number {
  const dx = target.x - pivot.x;
  const dy = target.y - pivot.y;
  if (Math.hypot(dx, dy) < 1e-6 || Math.hypot(baseVector.x, baseVector.y) < 1e-6) {
    return Number(clampAngleDeg(0, minDeg, maxDeg).toFixed(2));
  }
  const baseAngleDeg = (Math.atan2(baseVector.y, baseVector.x) * 180) / Math.PI;
  const targetAngleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
  const deltaDeg = normalizeSignedDeg(targetAngleDeg - baseAngleDeg);
  return Number(clampAngleDeg(deltaDeg, minDeg, maxDeg).toFixed(2));
}

/**
 * Forward kinematics helper matching SVG/Motion transform order (`translate * scale * rotate`).
 */
export function computeLimbEndpoint(
  pivot: Point2D,
  baseVector: Point2D,
  angleDeg: number,
  options?: {
    scaleX?: number;
    scaleY?: number;
    offsetX?: number;
    offsetY?: number;
  }
): Point2D {
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const rx = baseVector.x * cos - baseVector.y * sin;
  const ry = baseVector.x * sin + baseVector.y * cos;
  const sx = options?.scaleX ?? 1;
  const sy = options?.scaleY ?? 1;
  const ox = options?.offsetX ?? 0;
  const oy = options?.offsetY ?? 0;
  return {
    x: Number((pivot.x + rx * sx + ox).toFixed(2)),
    y: Number((pivot.y + ry * sy + oy).toFixed(2)),
  };
}

export interface TypingArmPoseAngles {
  readonly armL: {
    readonly base: number;
    readonly up: number;
    readonly down: number;
  };
  readonly armR: {
    readonly base: number;
    readonly up: number;
    readonly down: number;
  };
}

export function solveTypingArmPose(): TypingArmPoseAngles {
  const armLPivot = PROTAGONIST_PIVOTS['arm-l'];
  const armRPivot = PROTAGONIST_PIVOTS['arm-r'];
  const armLBaseVec = PROTAGONIST_LIMB_BASE_VECTORS['arm-l'];
  const armRBaseVec = PROTAGONIST_LIMB_BASE_VECTORS['arm-r'];
  const armLLimits = PROTAGONIST_TYPING_LIMITS['arm-l'];
  const armRLimits = PROTAGONIST_TYPING_LIMITS['arm-r'];

  return {
    armL: {
      base: solveLimbAngleFromTarget(
        armLPivot,
        PROTAGONIST_TYPING_ANCHORS['arm-l'],
        armLBaseVec,
        armLLimits.minDeg,
        armLLimits.maxDeg
      ),
      up: solveLimbAngleFromTarget(
        armLPivot,
        PROTAGONIST_TYPING_ANCHORS['arm-l-up'],
        armLBaseVec,
        armLLimits.minDeg,
        armLLimits.maxDeg
      ),
      down: solveLimbAngleFromTarget(
        armLPivot,
        PROTAGONIST_TYPING_ANCHORS['arm-l-down'],
        armLBaseVec,
        armLLimits.minDeg,
        armLLimits.maxDeg
      ),
    },
    armR: {
      base: solveLimbAngleFromTarget(
        armRPivot,
        PROTAGONIST_TYPING_ANCHORS['arm-r'],
        armRBaseVec,
        armRLimits.minDeg,
        armRLimits.maxDeg
      ),
      up: solveLimbAngleFromTarget(
        armRPivot,
        PROTAGONIST_TYPING_ANCHORS['arm-r-up'],
        armRBaseVec,
        armRLimits.minDeg,
        armRLimits.maxDeg
      ),
      down: solveLimbAngleFromTarget(
        armRPivot,
        PROTAGONIST_TYPING_ANCHORS['arm-r-down'],
        armRBaseVec,
        armRLimits.minDeg,
        armRLimits.maxDeg
      ),
    },
  };
}

export interface BoneMotionSpec {
  animate: TargetAndTransition;
  transition: Transition;
}

export interface ProtagonistRigAnimation {
  shadow: BoneMotionSpec;
  body: BoneMotionSpec;
  upperBody: BoneMotionSpec;
  head: BoneMotionSpec;
  scarf: BoneMotionSpec;
  armL: BoneMotionSpec;
  armR: BoneMotionSpec;
  legL: BoneMotionSpec;
  legR: BoneMotionSpec;
  eyeL: BoneMotionSpec;
  eyeR: BoneMotionSpec;
  blink: BoneMotionSpec;
}

export function normalizeAnimationSpeed(speed?: number): number {
  if (typeof speed !== 'number' || !Number.isFinite(speed) || speed <= 0) {
    return 1;
  }
  return Math.min(4, Math.max(0.25, speed));
}

export function resolveProtagonistAction(params: {
  action?: ProtagonistAction;
  state?: LegacyProtagonistState;
  isMuted?: boolean;
  isListening?: boolean;
  isSpeaking?: boolean;
  isLoading?: boolean;
}): ProtagonistAction {
  if (params.action) {
    return params.action;
  }
  if (params.state) {
    return LEGACY_STATE_TO_ACTION[params.state];
  }
  if (params.isMuted) {
    return 'muted';
  }
  if (params.isListening) {
    return 'listening';
  }
  if (params.isSpeaking) {
    return 'speaking';
  }
  if (params.isLoading) {
    return 'thinking';
  }
  return 'idle';
}

function loopTransition(
  baseDuration: number,
  speed: number,
  extra?: Partial<Transition>
): Transition {
  return {
    duration: baseDuration / speed,
    repeat: Infinity,
    ease: 'easeInOut',
    ...extra,
  };
}

function settleTransition(baseDuration: number, speed: number): Transition {
  return {
    duration: baseDuration / speed,
    repeat: 0,
    ease: 'easeOut',
  };
}

function createOrganicBlink(
  speed: number,
  options?: {
    mode?: 'organic' | 'calm' | 'closed' | 'none';
    baseDuration?: number;
  }
): BoneMotionSpec {
  const mode = options?.mode ?? 'organic';

  if (mode === 'closed') {
    return {
      animate: { scaleY: 0.11 },
      transition: settleTransition(0.35, speed),
    };
  }

  if (mode === 'none') {
    return {
      animate: { scaleY: 1 },
      transition: settleTransition(0.25, speed),
    };
  }

  if (mode === 'calm') {
    return {
      animate: {
        scaleY: [1, 1, 0.12, 1, 1],
      },
      transition: {
        duration: (options?.baseDuration ?? 6.8) / speed,
        times: [0, 0.62, 0.65, 0.68, 1],
        repeat: Infinity,
        ease: 'easeInOut',
      },
    };
  }

  // Non-robotic irregular intervals with occasional natural double-blink
  return {
    animate: {
      scaleY: [1, 1, 0.08, 1, 1, 0.08, 1, 1, 0.1, 1, 1],
    },
    transition: {
      duration: (options?.baseDuration ?? 8.4) / speed,
      times: [0, 0.25, 0.27, 0.295, 0.69, 0.71, 0.735, 0.77, 0.788, 0.81, 1],
      repeat: Infinity,
      ease: 'easeInOut',
    },
  };
}

function createStaticPose(action: ProtagonistAction): ProtagonistRigAnimation {
  const still: Transition = { duration: 0.18, repeat: 0, ease: 'easeOut' };
  const base: ProtagonistRigAnimation = {
    shadow: { animate: { scaleX: 1, scaleY: 1, x: 0, opacity: 0.14 }, transition: still },
    body: { animate: { x: 0, y: 0, rotate: 0, scaleX: 1, scaleY: 1 }, transition: still },
    upperBody: { animate: { y: 0, rotate: 0 }, transition: still },
    head: { animate: { x: 0, y: 0, rotate: 0 }, transition: still },
    scarf: { animate: { rotate: 0, scaleX: 1 }, transition: still },
    armL: { animate: { rotate: 0, scaleY: 1 }, transition: still },
    armR: { animate: { rotate: 0, scaleY: 1 }, transition: still },
    legL: { animate: { rotate: 0 }, transition: still },
    legR: { animate: { rotate: 0 }, transition: still },
    eyeL: { animate: { x: 0, y: 0, scaleX: 1, scaleY: 1, opacity: 1 }, transition: still },
    eyeR: { animate: { x: 0, y: 0, scaleX: 1, scaleY: 1, opacity: 1 }, transition: still },
    blink: { animate: { scaleY: 1 }, transition: still },
  };

  switch (action) {
    case 'working':
      return {
        ...base,
        shadow: { animate: { scaleX: 1.02, scaleY: 1, x: 1.8, opacity: 0.15 }, transition: still },
        body: { animate: { x: 0, y: 0, rotate: 1.8, scaleX: 1, scaleY: 1 }, transition: still },
        upperBody: { animate: { y: -0.6, rotate: 2.4 }, transition: still },
        head: { animate: { x: 1.1, y: -1.4, rotate: -6.2 }, transition: still },
        scarf: { animate: { rotate: 5, scaleX: 1 }, transition: still },
        armL: { animate: { rotate: 8, scaleY: 1 }, transition: still },
        armR: { animate: { rotate: -128, x: 0.6, y: -1.0, scaleY: 0.98 }, transition: still },
        eyeL: { animate: { x: 3.2, y: -1.7, scaleX: 0.96, scaleY: 1, opacity: 1 }, transition: still },
        eyeR: { animate: { x: 2.4, y: -1.7, scaleX: 0.82, scaleY: 1, opacity: 1 }, transition: still },
      };
    case 'thinking':
      return {
        ...base,
        head: { animate: { x: 0, y: -1, rotate: -7.5 }, transition: still },
        armL: { animate: { rotate: 150, scaleY: 0.84 }, transition: still },
        armR: { animate: { rotate: 6, scaleY: 1 }, transition: still },
        eyeL: { animate: { x: 2.5, y: -2.2, scaleX: 0.98, scaleY: 1, opacity: 1 }, transition: still },
        eyeR: { animate: { x: 1.8, y: -2.2, scaleX: 0.85, scaleY: 1, opacity: 1 }, transition: still },
      };
    case 'celebrating':
      return {
        ...base,
        shadow: { animate: { scaleX: 0.84, scaleY: 0.9, x: 0, opacity: 0.1 }, transition: still },
        body: { animate: { x: 0, y: -6, rotate: 0, scaleX: 0.98, scaleY: 1.03 }, transition: still },
        scarf: { animate: { rotate: -14, scaleX: 1.04 }, transition: still },
        armL: { animate: { rotate: 140, scaleY: 0.96 }, transition: still },
        armR: { animate: { rotate: -140, scaleY: 0.96 }, transition: still },
        legL: { animate: { rotate: 6 }, transition: still },
        legR: { animate: { rotate: -6 }, transition: still },
      };
    case 'listening':
      return {
        ...base,
        upperBody: { animate: { y: -0.4, rotate: -1.8 }, transition: still },
        head: { animate: { x: -0.4, y: -0.5, rotate: -8 }, transition: still },
        armL: { animate: { rotate: 5, scaleY: 1 }, transition: still },
        armR: { animate: { rotate: -5, scaleY: 1 }, transition: still },
      };
    case 'speaking':
      return {
        ...base,
        head: { animate: { x: 0, y: -0.6, rotate: 3 }, transition: still },
        scarf: { animate: { rotate: -5, scaleX: 1.02 }, transition: still },
        armL: { animate: { rotate: 24, scaleY: 0.96 }, transition: still },
        armR: { animate: { rotate: -32, scaleY: 0.94 }, transition: still },
      };
    case 'sleeping':
      return {
        ...base,
        upperBody: { animate: { y: 1, rotate: 1.5 }, transition: still },
        head: { animate: { x: 0.5, y: 2.6, rotate: 12 }, transition: still },
        scarf: { animate: { rotate: 14, scaleX: 0.97 }, transition: still },
        armL: { animate: { rotate: -3, scaleY: 1 }, transition: still },
        armR: { animate: { rotate: 3, scaleY: 1 }, transition: still },
        eyeL: { animate: { x: 0, y: 2.1, scaleX: 1, scaleY: 1, opacity: 0.85 }, transition: still },
        eyeR: { animate: { x: 0, y: 2.1, scaleX: 1, scaleY: 1, opacity: 0.85 }, transition: still },
        blink: { animate: { scaleY: 0.11 }, transition: still },
      };
    case 'muted':
      return {
        ...base,
        upperBody: { animate: { y: 1.6, rotate: 0.8 }, transition: still },
        head: { animate: { x: 0, y: 1.4, rotate: 4 }, transition: still },
        scarf: { animate: { rotate: 10, scaleX: 0.98 }, transition: still },
        armL: { animate: { rotate: -5, scaleY: 1 }, transition: still },
        armR: { animate: { rotate: 5, scaleY: 1 }, transition: still },
        eyeL: { animate: { x: 0, y: 0.8, scaleX: 1, scaleY: 1, opacity: 0.45 }, transition: still },
        eyeR: { animate: { x: 0, y: 0.8, scaleX: 1, scaleY: 1, opacity: 0.45 }, transition: still },
      };
    case 'idle':
    default:
      return base;
  }
}

function clampRotationValue(
  rotate: TargetAndTransition['rotate'],
  limits: LimbAngleLimits
): TargetAndTransition['rotate'] {
  if (typeof rotate === 'number') {
    return Number(clampAngleDeg(rotate, limits.minDeg, limits.maxDeg).toFixed(2));
  }
  if (Array.isArray(rotate)) {
    return rotate.map((v) =>
      typeof v === 'number' ? Number(clampAngleDeg(v, limits.minDeg, limits.maxDeg).toFixed(2)) : v
    );
  }
  return rotate;
}

function clampBoneMotionSpec(spec: BoneMotionSpec, limits: LimbAngleLimits): BoneMotionSpec {
  if (spec.animate.rotate === undefined) {
    return spec;
  }
  return {
    ...spec,
    animate: {
      ...spec.animate,
      rotate: clampRotationValue(spec.animate.rotate, limits),
    },
  };
}

function clampRigRotations(
  rig: ProtagonistRigAnimation,
  armsMode: ProtagonistArmsMode
): ProtagonistRigAnimation {
  const armLLimits =
    armsMode === 'typing' ? PROTAGONIST_TYPING_LIMITS['arm-l'] : PROTAGONIST_ANATOMICAL_LIMITS['arm-l'];
  const armRLimits =
    armsMode === 'typing' ? PROTAGONIST_TYPING_LIMITS['arm-r'] : PROTAGONIST_ANATOMICAL_LIMITS['arm-r'];
  const scarfLimits =
    armsMode === 'typing' ? PROTAGONIST_TYPING_LIMITS.scarf : PROTAGONIST_ANATOMICAL_LIMITS.scarf;

  return {
    ...rig,
    body: clampBoneMotionSpec(rig.body, PROTAGONIST_ANATOMICAL_LIMITS.body),
    upperBody: clampBoneMotionSpec(rig.upperBody, PROTAGONIST_ANATOMICAL_LIMITS.upperBody),
    head: clampBoneMotionSpec(rig.head, PROTAGONIST_ANATOMICAL_LIMITS.head),
    scarf: clampBoneMotionSpec(rig.scarf, scarfLimits),
    armL: clampBoneMotionSpec(rig.armL, armLLimits),
    armR: clampBoneMotionSpec(rig.armR, armRLimits),
    legL: clampBoneMotionSpec(rig.legL, PROTAGONIST_ANATOMICAL_LIMITS['leg-l']),
    legR: clampBoneMotionSpec(rig.legR, PROTAGONIST_ANATOMICAL_LIMITS['leg-r']),
  };
}

function applyArmsModeOverrides(
  rig: ProtagonistRigAnimation,
  armsMode: ProtagonistArmsMode,
  speed: number,
  reducedMotion: boolean
): ProtagonistRigAnimation {
  if (armsMode === 'default') {
    return rig;
  }

  if (armsMode === 'resting') {
    const restTransition: Transition = reducedMotion
      ? { duration: 0.16, ease: 'easeOut' }
      : { duration: 4.2 / speed, repeat: Infinity, ease: 'easeInOut' };
    return {
      ...rig,
      armL: {
        animate: reducedMotion
          ? { rotate: 0, x: 0, y: 0, scaleY: 1 }
          : { rotate: [0, 2.2, 0, -1.2, 0], x: 0, y: 0, scaleY: 1 },
        transition: restTransition,
      },
      armR: {
        animate: reducedMotion
          ? { rotate: 0, x: 0, y: 0, scaleY: 1 }
          : { rotate: [0, -2.2, 0, 1.2, 0], x: 0, y: 0, scaleY: 1 },
        transition: restTransition,
      },
    };
  }

  // armsMode === 'typing': body & shoulders stay firmly anchored (rotate: 0, no arm "dancing" or chalkboard lean)
  // while the curved quadratic Bezier arms land cleanly on the projected 3D keys with <= 1.2 unit hand micro-motion.
  const settleTyping: Transition = { duration: 0.16, ease: 'easeOut' };

  return {
    ...rig,
    body: {
      animate: { x: 0, y: 0, rotate: 0, scaleX: 1, scaleY: 1 },
      transition: settleTyping,
    },
    upperBody: {
      animate: reducedMotion
        ? { y: 0, rotate: 0 }
        : { y: [0, -0.5, 0], rotate: 0 },
      transition: reducedMotion ? settleTyping : loopTransition(3.6, speed),
    },
    scarf: {
      animate: reducedMotion
        ? { rotate: 46, scaleX: 0.74 }
        : {
            rotate: [44, 48, 45, 47, 44],
            scaleX: [0.74, 0.76, 0.74, 0.75, 0.74],
          },
      transition: reducedMotion
        ? settleTyping
        : loopTransition(2.8, speed, { delay: 0.1 / speed }),
    },
    armL: {
      animate: { rotate: 0, x: 0, y: 0, scaleY: 1 },
      transition: settleTyping,
    },
    armR: {
      animate: { rotate: 0, x: 0, y: 0, scaleY: 1 },
      transition: settleTyping,
    },
  };
}

function buildActionRigAnimation(
  action: ProtagonistAction,
  speed: number
): ProtagonistRigAnimation {
  switch (action) {
    case 'working':
      return {
        shadow: {
          animate: {
            scaleX: [1.01, 1.04, 1.02, 1.03, 1.01],
            scaleY: [1, 1.02, 1, 1.02, 1],
            x: [1.2, 2.4, 1.5, 2.2, 1.2],
            opacity: [0.15, 0.17, 0.15, 0.16, 0.15],
          },
          transition: loopTransition(4.6, speed),
        },
        body: {
          animate: {
            x: [0, 0.8, 0.2, 0.6, 0],
            y: [0, -0.5, 0.2, -0.4, 0],
            rotate: [1.5, 2.8, 1.3, 2.5, 1.5],
            scaleX: [1, 1.008, 1, 1.006, 1],
            scaleY: [1, 0.994, 1, 0.996, 1],
          },
          transition: loopTransition(4.6, speed),
        },
        upperBody: {
          animate: {
            y: [-0.3, -1.4, 0.1, -1.1, -0.3],
            rotate: [1.8, 3.4, 1.5, 3.0, 1.8],
          },
          transition: loopTransition(3.2, speed),
        },
        // Tracks chalk writing up-right on the board with occasional glances toward the user
        head: {
          animate: {
            x: [1.0, 1.6, 1.1, 1.5, -0.2, 0.0, 1.0],
            y: [-1.2, -2.0, -1.0, -1.7, -0.4, -0.3, -1.2],
            rotate: [-5.4, -8.2, -4.6, -7.4, 1.6, 1.0, -5.4],
          },
          transition: loopTransition(6.8, speed, {
            times: [0, 0.18, 0.36, 0.54, 0.7, 0.86, 1],
          }),
        },
        scarf: {
          animate: {
            rotate: [4, 10, 3, -2, 6, 4],
            scaleX: [1, 1.03, 0.99, 0.97, 1.02, 1],
          },
          transition: loopTransition(3.2, speed, { delay: 0.16 / speed }),
        },
        armL: {
          animate: {
            rotate: [6, 12, 7, 11, 6],
            scaleY: [1, 0.98, 1, 0.98, 1],
          },
          transition: loopTransition(3.2, speed),
        },
        // Right arm stretched up-right (-120 to -135 deg) keeping chalk tip at ~86% width and ~24% from top
        armR: {
          animate: {
            rotate: [-122, -134, -125, -135, -120, -132, -122],
            x: [0.2, 1.4, 0.4, 1.3, 0.0, 1.1, 0.2],
            y: [-0.6, -1.4, -0.8, -1.3, -0.5, -1.2, -0.6],
            scaleY: [0.98, 0.96, 0.98, 0.96, 0.99, 0.97, 0.98],
          },
          transition: loopTransition(1.9, speed, {
            times: [0, 0.18, 0.36, 0.55, 0.72, 0.88, 1],
          }),
        },
        legL: {
          animate: { rotate: [-0.8, -1.8, -0.8] },
          transition: loopTransition(4.6, speed),
        },
        legR: {
          animate: { rotate: [1.2, 2.4, 1.2] },
          transition: loopTransition(4.6, speed),
        },
        // 2.5D parallax: follows elevated chalk strokes up-right, then occasionally checks in with user
        eyeL: {
          animate: {
            x: [3.2, 3.6, 3.0, 3.4, -0.3, -0.2, 3.2],
            y: [-1.6, -2.2, -1.2, -1.9, -0.2, -0.1, -1.6],
            scaleX: [0.97, 0.96, 0.97, 0.96, 1, 1, 0.97],
            scaleY: [1, 1, 1, 1, 1, 1, 1],
            opacity: [1, 1, 1, 1, 1, 1, 1],
          },
          transition: loopTransition(6.8, speed, {
            times: [0, 0.18, 0.36, 0.54, 0.7, 0.86, 1],
          }),
        },
        eyeR: {
          animate: {
            x: [2.4, 2.7, 2.2, 2.6, -0.2, -0.1, 2.4],
            y: [-1.6, -2.2, -1.2, -1.9, -0.2, -0.1, -1.6],
            scaleX: [0.82, 0.8, 0.83, 0.81, 1, 1, 0.82],
            scaleY: [1, 1, 1, 1, 1, 1, 1],
            opacity: [1, 1, 1, 1, 1, 1, 1],
          },
          transition: loopTransition(6.8, speed, {
            times: [0, 0.18, 0.36, 0.54, 0.7, 0.86, 1],
          }),
        },
        blink: createOrganicBlink(speed, { baseDuration: 7.6 }),
      };

    case 'thinking':
      return {
        shadow: {
          animate: {
            scaleX: [1, 0.97, 1],
            scaleY: [1, 0.98, 1],
            x: [-0.8, -1.4, -0.8],
            opacity: [0.14, 0.125, 0.14],
          },
          transition: loopTransition(4.8, speed),
        },
        body: {
          animate: {
            x: [-0.4, -0.9, -0.4],
            y: [0, -0.4, 0],
            rotate: [-1.2, -2, -1.2],
            scaleX: [1, 0.995, 1],
            scaleY: [1, 1.005, 1],
          },
          transition: loopTransition(4.8, speed),
        },
        upperBody: {
          animate: {
            y: [0, -1.5, -1.5, 0],
            rotate: [-1, -2.2, -2.2, -1],
          },
          transition: loopTransition(4.8, speed, { times: [0, 0.42, 0.58, 1] }),
        },
        head: {
          animate: {
            x: [0, 0.4, 0],
            y: [-0.8, -1.7, -0.8],
            rotate: [-6.5, -10, -7.2, -6.5],
          },
          transition: loopTransition(5.2, speed),
        },
        scarf: {
          animate: {
            rotate: [4, 8, 3, 4],
            scaleX: [0.99, 1.02, 0.99, 0.99],
          },
          transition: loopTransition(4.8, speed, { delay: 0.22 / speed }),
        },
        // Left arm elevated near the chin with subtle contemplative pulse
        armL: {
          animate: {
            rotate: [148, 155, 150, 154, 148],
            scaleY: [0.84, 0.82, 0.84, 0.83, 0.84],
          },
          transition: loopTransition(4.8, speed),
        },
        armR: {
          animate: {
            rotate: [6, 10, 6],
            scaleY: [1, 0.99, 1],
          },
          transition: loopTransition(4.8, speed),
        },
        legL: {
          animate: { rotate: [0, -1, 0] },
          transition: loopTransition(4.8, speed),
        },
        legR: {
          animate: { rotate: [0, 1, 0] },
          transition: loopTransition(4.8, speed),
        },
        // Eyes cast upward and to the right with cubic 2.5D foreshortening
        eyeL: {
          animate: {
            x: [2.4, 3.1, 2.7, 2.4],
            y: [-2.1, -2.7, -2.3, -2.1],
            scaleX: [0.98, 0.96, 0.97, 0.98],
            scaleY: [1, 0.96, 1, 1],
            opacity: [1, 1, 1, 1],
          },
          transition: loopTransition(5.2, speed),
        },
        eyeR: {
          animate: {
            x: [1.8, 2.3, 2, 1.8],
            y: [-2.1, -2.7, -2.3, -2.1],
            scaleX: [0.85, 0.82, 0.84, 0.85],
            scaleY: [1, 0.96, 1, 1],
            opacity: [1, 1, 1, 1],
          },
          transition: loopTransition(5.2, speed),
        },
        blink: createOrganicBlink(speed, { mode: 'calm', baseDuration: 6.2 }),
      };

    case 'celebrating':
      return {
        shadow: {
          animate: {
            scaleX: [1.06, 0.72, 0.66, 1.09, 1],
            scaleY: [1.05, 0.78, 0.74, 1.08, 1],
            x: [0, 0, 0, 0, 0],
            opacity: [0.18, 0.08, 0.065, 0.19, 0.15],
          },
          transition: loopTransition(1.35, speed, {
            times: [0, 0.28, 0.5, 0.76, 1],
          }),
        },
        // Squash-and-stretch vertical jump anchored at ground contact (60, 160)
        body: {
          animate: {
            x: [0, 0, 0, 0, 0],
            y: [2.2, -10.5, -11.8, 2.8, 0],
            rotate: [0, -2.5, 2.5, 0, 0],
            scaleX: [1.07, 0.93, 0.97, 1.08, 1],
            scaleY: [0.93, 1.07, 1.02, 0.92, 1],
          },
          transition: loopTransition(1.35, speed, {
            times: [0, 0.28, 0.5, 0.76, 1],
          }),
        },
        upperBody: {
          animate: {
            y: [0.8, -1.6, -1.2, 1.1, 0],
            rotate: [0, -2, 2, 0, 0],
          },
          transition: loopTransition(1.35, speed, {
            times: [0, 0.28, 0.5, 0.76, 1],
          }),
        },
        head: {
          animate: {
            x: [0, 0, 0, 0, 0],
            y: [0.6, -1.4, -1.2, 1, 0],
            rotate: [-2, -7, 7, -1, -2],
          },
          transition: loopTransition(1.35, speed, {
            times: [0, 0.28, 0.5, 0.76, 1],
          }),
        },
        // Secondary follow-through: scarf trails downward on launch, lifts high on landing
        scarf: {
          animate: {
            rotate: [4, 22, -4, -24, 4],
            scaleX: [1, 1.06, 1.02, 1.07, 1],
          },
          transition: loopTransition(1.35, speed, {
            times: [0, 0.26, 0.52, 0.78, 1],
          }),
        },
        armL: {
          animate: {
            rotate: [118, 148, 138, 126, 118],
            scaleY: [0.98, 0.95, 0.96, 0.98, 0.98],
          },
          transition: loopTransition(1.35, speed, {
            times: [0, 0.28, 0.5, 0.76, 1],
          }),
        },
        armR: {
          animate: {
            rotate: [-118, -148, -138, -126, -118],
            scaleY: [0.98, 0.95, 0.96, 0.98, 0.98],
          },
          transition: loopTransition(1.35, speed, {
            times: [0, 0.28, 0.5, 0.76, 1],
          }),
        },
        legL: {
          animate: {
            rotate: [-3, 9, 11, -4, -3],
          },
          transition: loopTransition(1.35, speed, {
            times: [0, 0.28, 0.5, 0.76, 1],
          }),
        },
        legR: {
          animate: {
            rotate: [3, -9, -11, 4, 3],
          },
          transition: loopTransition(1.35, speed, {
            times: [0, 0.28, 0.5, 0.76, 1],
          }),
        },
        eyeL: {
          animate: {
            x: [0, 0, 0],
            y: [0, -1.2, 0],
            scaleX: [1, 1.05, 1],
            scaleY: [1, 1.08, 1],
            opacity: [1, 1, 1],
          },
          transition: loopTransition(1.35, speed),
        },
        eyeR: {
          animate: {
            x: [0, 0, 0],
            y: [0, -1.2, 0],
            scaleX: [1, 1.05, 1],
            scaleY: [1, 1.08, 1],
            opacity: [1, 1, 1],
          },
          transition: loopTransition(1.35, speed),
        },
        blink: createOrganicBlink(speed, { baseDuration: 6.4 }),
      };

    case 'listening':
      return {
        shadow: {
          animate: {
            scaleX: [1, 1.02, 1],
            scaleY: [1, 1, 1],
            x: [-0.8, -1.2, -0.8],
            opacity: [0.14, 0.15, 0.14],
          },
          transition: loopTransition(2.6, speed),
        },
        body: {
          animate: {
            x: [-0.3, -0.6, -0.3],
            y: [0, -0.3, 0],
            rotate: [-1.2, -1.8, -1.2],
            scaleX: [1, 1, 1],
            scaleY: [1, 1, 1],
          },
          transition: loopTransition(2.6, speed),
        },
        upperBody: {
          animate: {
            y: [0, -1.1, 0],
            rotate: [-1.4, -2.4, -1.4],
          },
          transition: loopTransition(2.6, speed),
        },
        head: {
          animate: {
            x: [-0.5, -0.8, -0.5],
            y: [-0.4, -1.1, -0.4],
            rotate: [-7.5, -10.5, -7.5],
          },
          transition: loopTransition(2.6, speed),
        },
        scarf: {
          animate: {
            rotate: [-3, 3, -3],
            scaleX: [1, 1.03, 1],
          },
          transition: loopTransition(2.6, speed, { delay: 0.14 / speed }),
        },
        armL: {
          animate: {
            rotate: [5, 10, 5],
            scaleY: [1, 0.99, 1],
          },
          transition: loopTransition(2.6, speed),
        },
        armR: {
          animate: {
            rotate: [-5, -10, -5],
            scaleY: [1, 0.99, 1],
          },
          transition: loopTransition(2.6, speed),
        },
        legL: {
          animate: { rotate: [0, 0, 0] },
          transition: loopTransition(2.6, speed),
        },
        legR: {
          animate: { rotate: [0, 0, 0] },
          transition: loopTransition(2.6, speed),
        },
        // Attentive eye pulse toward the user
        eyeL: {
          animate: {
            x: [-0.6, -0.8, -0.6],
            y: [-0.2, -0.5, -0.2],
            scaleX: [0.96, 1.1, 0.96],
            scaleY: [0.96, 1.12, 0.96],
            opacity: [0.88, 1, 0.88],
          },
          transition: loopTransition(1.5, speed),
        },
        eyeR: {
          animate: {
            x: [-0.4, -0.6, -0.4],
            y: [-0.2, -0.5, -0.2],
            scaleX: [0.96, 1.12, 0.96],
            scaleY: [0.96, 1.14, 0.96],
            opacity: [0.88, 1, 0.88],
          },
          transition: loopTransition(1.5, speed),
        },
        blink: createOrganicBlink(speed, { baseDuration: 8.8 }),
      };

    case 'speaking':
      return {
        shadow: {
          animate: {
            scaleX: [1, 1.03, 0.98, 1.03, 1],
            scaleY: [1, 1.02, 0.99, 1.02, 1],
            x: [0, -1.2, 0.3, 1.2, 0],
            opacity: [0.14, 0.155, 0.135, 0.155, 0.14],
          },
          transition: loopTransition(1.8, speed),
        },
        body: {
          animate: {
            x: [0, -0.6, 0.2, 0.6, 0],
            y: [0, -0.9, 0.3, -0.7, 0],
            rotate: [0, -1.4, 0.6, 1.4, 0],
            scaleX: [1, 0.995, 1.01, 0.995, 1],
            scaleY: [1, 1.008, 0.992, 1.006, 1],
          },
          transition: loopTransition(1.8, speed),
        },
        upperBody: {
          animate: {
            y: [0, -1.3, 0.3, -1.1, 0],
            rotate: [-1, 1.6, -1.2, 1.4, -1],
          },
          transition: loopTransition(1.4, speed),
        },
        head: {
          animate: {
            x: [0, -0.4, 0.4, -0.3, 0],
            y: [0, -1.4, 0.4, -1.2, 0],
            rotate: [-3.2, 3.8, -2.5, 4.2, -3.2],
          },
          transition: loopTransition(1.6, speed),
        },
        scarf: {
          animate: {
            rotate: [-6, 11, -4, 13, -6],
            scaleX: [1, 1.04, 0.99, 1.05, 1],
          },
          transition: loopTransition(1.4, speed, { delay: 0.12 / speed }),
        },
        armL: {
          animate: {
            rotate: [10, 38, 16, 28, 10],
            scaleY: [0.98, 0.92, 0.97, 0.94, 0.98],
          },
          transition: loopTransition(1.6, speed),
        },
        armR: {
          animate: {
            rotate: [-14, -24, -44, -18, -14],
            scaleY: [0.97, 0.95, 0.9, 0.96, 0.97],
          },
          transition: loopTransition(1.6, speed),
        },
        legL: {
          animate: { rotate: [0, -1.5, 0.8, -1, 0] },
          transition: loopTransition(1.8, speed),
        },
        legR: {
          animate: { rotate: [0, 1.5, -0.8, 1, 0] },
          transition: loopTransition(1.8, speed),
        },
        eyeL: {
          animate: {
            x: [0, 0.8, -0.6, 0.5, 0],
            y: [0, -0.6, 0.2, -0.5, 0],
            scaleX: [1, 1.02, 0.97, 1.02, 1],
            scaleY: [1, 1.04, 0.98, 1.05, 1],
            opacity: [1, 1, 1, 1, 1],
          },
          transition: loopTransition(1.6, speed),
        },
        eyeR: {
          animate: {
            x: [0, 0.6, -0.8, 0.4, 0],
            y: [0, -0.6, 0.2, -0.5, 0],
            scaleX: [1, 0.98, 1.03, 0.98, 1],
            scaleY: [1, 1.06, 0.98, 1.08, 1],
            opacity: [1, 1, 1, 1, 1],
          },
          transition: loopTransition(1.6, speed),
        },
        blink: createOrganicBlink(speed, { baseDuration: 7.4 }),
      };

    case 'sleeping':
      return {
        shadow: {
          animate: {
            scaleX: [1.02, 1.05, 1.02],
            scaleY: [1, 1.02, 1],
            x: [0.4, 0.8, 0.4],
            opacity: [0.15, 0.16, 0.15],
          },
          transition: loopTransition(5.2, speed),
        },
        body: {
          animate: {
            x: [0, 0.3, 0],
            y: [0.6, 0, 0.6],
            rotate: [0.8, 1.6, 0.8],
            scaleX: [1.01, 0.995, 1.01],
            scaleY: [0.992, 1.008, 0.992],
          },
          transition: loopTransition(5.2, speed),
        },
        upperBody: {
          animate: {
            y: [1.2, -1.6, 1.2],
            rotate: [1.2, 2.2, 1.2],
          },
          transition: loopTransition(5.2, speed),
        },
        head: {
          animate: {
            x: [0.4, 0.9, 0.4],
            y: [2.2, 3.6, 2.2],
            rotate: [10, 15.5, 10],
          },
          transition: loopTransition(5.2, speed, { delay: 0.25 / speed }),
        },
        scarf: {
          animate: {
            rotate: [12, 18, 12],
            scaleX: [0.97, 0.99, 0.97],
          },
          transition: loopTransition(5.2, speed, { delay: 0.3 / speed }),
        },
        armL: {
          animate: {
            rotate: [-4, -0.5, -4],
            scaleY: [1, 1, 1],
          },
          transition: loopTransition(5.2, speed),
        },
        armR: {
          animate: {
            rotate: [4, 0.5, 4],
            scaleY: [1, 1, 1],
          },
          transition: loopTransition(5.2, speed),
        },
        legL: {
          animate: { rotate: [0, 0, 0] },
          transition: loopTransition(5.2, speed),
        },
        legR: {
          animate: { rotate: [0, 0, 0] },
          transition: loopTransition(5.2, speed),
        },
        eyeL: {
          animate: {
            x: 0,
            y: 2.2,
            scaleX: 1,
            scaleY: 1,
            opacity: 0.82,
          },
          transition: settleTransition(0.4, speed),
        },
        eyeR: {
          animate: {
            x: 0,
            y: 2.2,
            scaleX: 1,
            scaleY: 1,
            opacity: 0.82,
          },
          transition: settleTransition(0.4, speed),
        },
        blink: createOrganicBlink(speed, { mode: 'closed' }),
      };

    case 'muted':
      return {
        shadow: {
          animate: {
            scaleX: [1.01, 1.02, 1.01],
            scaleY: [1, 1, 1],
            x: 0,
            opacity: [0.12, 0.125, 0.12],
          },
          transition: loopTransition(5.6, speed),
        },
        body: {
          animate: {
            x: 0,
            y: 0.8,
            rotate: 0,
            scaleX: 1,
            scaleY: 0.99,
          },
          transition: settleTransition(0.35, speed),
        },
        upperBody: {
          animate: {
            y: [1.8, 1.2, 1.8],
            rotate: 0.8,
          },
          transition: loopTransition(5.6, speed),
        },
        head: {
          animate: {
            x: 0,
            y: [1.5, 1.2, 1.5],
            rotate: 4,
          },
          transition: loopTransition(5.6, speed),
        },
        scarf: {
          animate: {
            rotate: [10, 11.5, 10],
            scaleX: 0.98,
          },
          transition: loopTransition(5.6, speed),
        },
        armL: {
          animate: { rotate: -5, scaleY: 1 },
          transition: settleTransition(0.35, speed),
        },
        armR: {
          animate: { rotate: 5, scaleY: 1 },
          transition: settleTransition(0.35, speed),
        },
        legL: {
          animate: { rotate: 0 },
          transition: settleTransition(0.35, speed),
        },
        legR: {
          animate: { rotate: 0 },
          transition: settleTransition(0.35, speed),
        },
        // No lateral glances when muted
        eyeL: {
          animate: { x: 0, y: 0.8, scaleX: 1, scaleY: 1, opacity: 0.45 },
          transition: settleTransition(0.3, speed),
        },
        eyeR: {
          animate: { x: 0, y: 0.8, scaleX: 1, scaleY: 1, opacity: 0.45 },
          transition: settleTransition(0.3, speed),
        },
        blink: createOrganicBlink(speed, { mode: 'calm', baseDuration: 8.6 }),
      };

    case 'idle':
    default:
      return {
        shadow: {
          animate: {
            scaleX: [1, 0.98, 1],
            scaleY: [1, 0.99, 1],
            x: [0, 0.3, 0, -0.3, 0],
            opacity: [0.14, 0.13, 0.14],
          },
          transition: loopTransition(3.8, speed),
        },
        body: {
          animate: {
            x: 0,
            y: 0,
            rotate: [0, 0.4, 0, -0.4, 0],
            scaleX: 1,
            scaleY: 1,
          },
          transition: loopTransition(7.6, speed),
        },
        // Subtle breathing
        upperBody: {
          animate: {
            y: [0, -1.5, 0],
            rotate: [0, 0.5, 0, -0.5, 0],
          },
          transition: loopTransition(3.8, speed),
        },
        // Out-of-phase subtle head float & gentle curious tilt
        head: {
          animate: {
            x: [0, 0.25, 0, -0.25, 0],
            y: [-0.2, -1.2, 0.2, -0.9, -0.2],
            rotate: [0, 2.2, 0.4, -2.2, 0],
          },
          transition: loopTransition(5.4, speed, { delay: 0.35 / speed }),
        },
        // Soft secondary follow-through on scarf
        scarf: {
          animate: {
            rotate: [0, 4.5, -1.5, 2.5, 0],
            scaleX: [1, 1.02, 0.99, 1.01, 1],
          },
          transition: loopTransition(3.8, speed, { delay: 0.22 / speed }),
        },
        armL: {
          animate: {
            rotate: [0, 2.4, 0, -1.6, 0],
            scaleY: 1,
          },
          transition: loopTransition(3.8, speed, { delay: 0.12 / speed }),
        },
        armR: {
          animate: {
            rotate: [0, -2.4, 0, 1.6, 0],
            scaleY: 1,
          },
          transition: loopTransition(3.8, speed, { delay: 0.12 / speed }),
        },
        legL: {
          animate: { rotate: 0 },
          transition: settleTransition(0.3, speed),
        },
        legR: {
          animate: { rotate: 0 },
          transition: settleTransition(0.3, speed),
        },
        // Occasional curious glances with 2.5D cubic foreshortening on the farther eye
        eyeL: {
          animate: {
            x: [0, 0, 2.4, 2.4, 0, 0, -2.1, -2.1, 0],
            y: [0, 0, -0.4, -0.4, 0, 0, -0.3, -0.3, 0],
            scaleX: [1, 1, 0.98, 0.98, 1, 1, 0.85, 0.85, 1],
            scaleY: 1,
            opacity: 1,
          },
          transition: loopTransition(9.6, speed, {
            times: [0, 0.22, 0.28, 0.4, 0.46, 0.68, 0.74, 0.84, 0.92],
          }),
        },
        eyeR: {
          animate: {
            x: [0, 0, 1.8, 1.8, 0, 0, -2.5, -2.5, 0],
            y: [0, 0, -0.4, -0.4, 0, 0, -0.3, -0.3, 0],
            scaleX: [1, 1, 0.85, 0.85, 1, 1, 0.98, 0.98, 1],
            scaleY: 1,
            opacity: 1,
          },
          transition: loopTransition(9.6, speed, {
            times: [0, 0.22, 0.28, 0.4, 0.46, 0.68, 0.74, 0.84, 0.92],
          }),
        },
        blink: createOrganicBlink(speed, { baseDuration: 8.4 }),
      };
  }
}

export function getProtagonistRigAnimation(
  action: ProtagonistAction,
  options?: {
    speed?: number;
    reducedMotion?: boolean;
    armsMode?: ProtagonistArmsMode;
  }
): ProtagonistRigAnimation {
  const speed = normalizeAnimationSpeed(options?.speed);
  const reducedMotion = Boolean(options?.reducedMotion);
  const armsMode: ProtagonistArmsMode = options?.armsMode ?? 'default';

  const baseRig = reducedMotion
    ? createStaticPose(action)
    : buildActionRigAnimation(action, speed);
  const modeRig = applyArmsModeOverrides(baseRig, armsMode, speed, reducedMotion);

  return clampRigRotations(modeRig, armsMode);
}
