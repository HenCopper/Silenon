import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildTypingCurvedArmSpec,
  computeLimbEndpoint,
  getProtagonistRigAnimation,
  inverseRotatePointAroundPivot,
  MAX_TYPING_HAND_MICRO_AMPLITUDE,
  PROTAGONIST_ACTIONS,
  PROTAGONIST_ANATOMICAL_LIMITS,
  PROTAGONIST_KEYBOARD_X_BAND,
  PROTAGONIST_KEYBOARD_Y_BAND,
  PROTAGONIST_LIMB_BASE_VECTORS,
  PROTAGONIST_PIVOTS,
  PROTAGONIST_TYPING_LIMITS,
  ProtagonistArmsMode,
  solveLimbAngleFromTarget,
} from '../../components/characters/protagonistAnimations';
import { projectLaptopKeyboardTargets } from '../../components/Np370e4kOutline3D';

const ARMS_MODES: readonly ProtagonistArmsMode[] = ['default', 'typing', 'resting'] as const;

function extractAngles(rotate: unknown): number[] {
  if (typeof rotate === 'number') {
    return [rotate];
  }
  if (Array.isArray(rotate)) {
    return rotate.filter((value): value is number => typeof value === 'number');
  }
  return [0];
}

describe('Protagonist rigid SVG rig & continuous curved typing arms', () => {
  it('solves deterministic limb angles with strict anatomical clamping', () => {
    const pivot = { x: 83, y: 72 };
    const baseVector = { x: 11, y: 38 };

    // Target directly along base vector yields 0 deg
    const zeroAngle = solveLimbAngleFromTarget(pivot, { x: 94, y: 110 }, baseVector, -160, 25);
    expect(zeroAngle).toBe(0);

    // Target far above head gets strictly clamped to minDeg
    const clampedMin = solveLimbAngleFromTarget(pivot, { x: 83, y: 10 }, baseVector, -82, -42);
    expect(clampedMin).toBe(-82);

    // Target far behind back gets strictly clamped to maxDeg
    const clampedMax = solveLimbAngleFromTarget(pivot, { x: 20, y: 120 }, baseVector, -82, -42);
    expect(clampedMax).toBe(-42);

    // Degenerate zero-distance target falls back safely inside [minDeg, maxDeg]
    const degenerate = solveLimbAngleFromTarget(pivot, pivot, baseVector, -82, -42);
    expect(degenerate).toBe(-42);
  });

  it('keeps every bone rotation inside anatomical limits across all actions and armsModes', () => {
    for (const action of PROTAGONIST_ACTIONS) {
      for (const armsMode of ARMS_MODES) {
        for (const reducedMotion of [false, true]) {
          const rig = getProtagonistRigAnimation(action, {
            speed: 1,
            reducedMotion,
            armsMode,
          });

          const armLLimits =
            armsMode === 'typing'
              ? PROTAGONIST_TYPING_LIMITS['arm-l']
              : PROTAGONIST_ANATOMICAL_LIMITS['arm-l'];
          const armRLimits =
            armsMode === 'typing'
              ? PROTAGONIST_TYPING_LIMITS['arm-r']
              : PROTAGONIST_ANATOMICAL_LIMITS['arm-r'];
          const scarfLimits =
            armsMode === 'typing'
              ? PROTAGONIST_TYPING_LIMITS.scarf
              : PROTAGONIST_ANATOMICAL_LIMITS.scarf;

          const checks = [
            { angles: extractAngles(rig.body.animate.rotate), limits: PROTAGONIST_ANATOMICAL_LIMITS.body },
            { angles: extractAngles(rig.upperBody.animate.rotate), limits: PROTAGONIST_ANATOMICAL_LIMITS.upperBody },
            { angles: extractAngles(rig.head.animate.rotate), limits: PROTAGONIST_ANATOMICAL_LIMITS.head },
            { angles: extractAngles(rig.scarf.animate.rotate), limits: scarfLimits },
            { angles: extractAngles(rig.armL.animate.rotate), limits: armLLimits },
            { angles: extractAngles(rig.armR.animate.rotate), limits: armRLimits },
            { angles: extractAngles(rig.legL.animate.rotate), limits: PROTAGONIST_ANATOMICAL_LIMITS['leg-l'] },
            { angles: extractAngles(rig.legR.animate.rotate), limits: PROTAGONIST_ANATOMICAL_LIMITS['leg-r'] },
          ];

          for (const { angles, limits } of checks) {
            expect(angles.length).toBeGreaterThan(0);
            for (const angle of angles) {
              expect(Number.isFinite(angle)).toBe(true);
              expect(angle).toBeGreaterThanOrEqual(limits.minDeg);
              expect(angle).toBeLessThanOrEqual(limits.maxDeg);
            }
          }
        }
      }
    }
  });

  it('draws continuous curved Bezier typing arms (zero elbows) landing on the keyboard with <= 1.2 unit hand micro-motion', () => {
    const armLSpec = buildTypingCurvedArmSpec('arm-l');
    const armRSpec = buildTypingCurvedArmSpec('arm-r');

    for (const spec of [armLSpec, armRSpec]) {
      // Single continuous quadratic Bezier curve from shoulder (0, 0) — strictly zero elbow segments (no L commands)
      expect(spec.basePath).toMatch(/^M 0 0 Q -?\d+(\.\d+)? -?\d+(\.\d+)? -?\d+(\.\d+)? -?\d+(\.\d+)?$/);
      expect(spec.basePath).not.toContain('L');

      // Micro-motion at the hand tip stays subtle (<= 1.2 SVG units)
      expect(spec.maxTapAmplitude).toBeLessThanOrEqual(MAX_TYPING_HAND_MICRO_AMPLITUDE);
      expect(spec.maxTapAmplitude).toBeGreaterThan(0);

      for (const pathStr of spec.keyframes) {
        expect(pathStr).toMatch(/^M 0 0 Q -?\d+(\.\d+)? -?\d+(\.\d+)? -?\d+(\.\d+)? -?\d+(\.\d+)?$/);
        expect(pathStr).not.toContain('L');
      }

      // Every keyframe hand endpoint stays squarely over the laptop keyboard band and ahead of the shoulder
      for (const hand of spec.keyframeHands) {
        expect(hand.x).toBeGreaterThan(spec.shoulder.x);
        expect(hand.x).toBeGreaterThanOrEqual(PROTAGONIST_KEYBOARD_X_BAND.minX);
        expect(hand.x).toBeLessThanOrEqual(PROTAGONIST_KEYBOARD_X_BAND.maxX);
        expect(hand.y).toBeGreaterThanOrEqual(PROTAGONIST_KEYBOARD_Y_BAND.minY);
        expect(hand.y).toBeLessThanOrEqual(PROTAGONIST_KEYBOARD_Y_BAND.maxY);
      }

      // Crescent control point dips smoothly below the shoulder-hand chord (continuous downward arc)
      expect(spec.control.y).toBeGreaterThan(spec.shoulder.y);
      expect(spec.control.y).toBeGreaterThan(spec.hand.y);
    }

    // Shoulders remain steady (zero vertical shoulder dancing) in typing mode, and scarf stays tucked
    for (const reducedMotion of [false, true]) {
      const rig = getProtagonistRigAnimation('working', {
        speed: 1,
        reducedMotion,
        armsMode: 'typing',
      });

      expect(extractAngles(rig.armL.animate.rotate)).toEqual([0]);
      expect(extractAngles(rig.armR.animate.rotate)).toEqual([0]);

      const scarfAngles = extractAngles(rig.scarf.animate.rotate);
      for (const angle of scarfAngles) {
        const scarfTip = computeLimbEndpoint(
          PROTAGONIST_PIVOTS.scarf,
          PROTAGONIST_LIMB_BASE_VECTORS.scarf,
          angle,
          { scaleX: 0.76 }
        );
        expect(scarfTip.x).toBeLessThan(90);
        expect(scarfTip.y).toBeGreaterThan(85);
      }
    }
  });

  it('removes pixel-based originX/originY pivots from ProtagonistAvatar.tsx and uses native SVG translate pivots', () => {
    const avatarSourcePath = path.resolve(
      process.cwd(),
      'src/components/characters/ProtagonistAvatar.tsx'
    );
    const source = fs.readFileSync(avatarSourcePath, 'utf8');

    expect(source).not.toMatch(/originX\s*:\s*['"`][^'"`]*px['"`]/);
    expect(source).not.toMatch(/originY\s*:\s*['"`][^'"`]*px['"`]/);
    expect(source).not.toContain('viewBoxOrigin');

    // Verify native SVG translate wrappers surround articulated motion.g parts
    expect(source).toContain('translate(${armLPivot.x - HIP_PIVOT.x}, ${armLPivot.y - HIP_PIVOT.y})');
    expect(source).toContain('translate(${armRPivot.x - HIP_PIVOT.x}, ${armRPivot.y - HIP_PIVOT.y})');
    expect(source).toContain('translate(${legLPivot.x - BODY_PIVOT.x}, ${legLPivot.y - BODY_PIVOT.y})');
    expect(source).toContain('translate(${legRPivot.x - BODY_PIVOT.x}, ${legRPivot.y - BODY_PIVOT.y})');
    expect(source).toContain('translate(${scarfPivot.x - HIP_PIVOT.x}, ${scarfPivot.y - HIP_PIVOT.y})');
    expect(source).toContain('translate(${headPivot.x - HIP_PIVOT.x}, ${headPivot.y - HIP_PIVOT.y})');
  });

  it('lands both curved arms accurately on custom 3D-projected keyboard targets with smooth crescent arcs and <= 1.2 micro-motion', () => {
    const projected = projectLaptopKeyboardTargets(38, 20, 106, true);
    expect(projected.left.x).toBeGreaterThan(0);
    expect(projected.left.x).toBeLessThan(1);
    expect(projected.left.y).toBeGreaterThan(0);
    expect(projected.left.y).toBeLessThan(1);
    expect(projected.right.x).toBeGreaterThan(projected.left.x);
    expect(projected.right.x).toBeLessThan(1);
    expect(projected.right.y).toBeGreaterThan(0);
    expect(projected.right.y).toBeLessThan(1);

    const customLeft = { x: 112.37, y: 77.72 };
    const customRight = { x: 123.24, y: 79.98 };
    const armL = buildTypingCurvedArmSpec('arm-l', customLeft);
    const armR = buildTypingCurvedArmSpec('arm-r', customRight);

    expect(armL.hand).toEqual(customLeft);
    expect(armR.hand).toEqual(customRight);

    for (const [spec, target] of [
      [armL, customLeft],
      [armR, customRight],
    ] as const) {
      expect(spec.basePath).toMatch(/^M 0 0 Q -?\d+(\.\d+)? -?\d+(\.\d+)? -?\d+(\.\d+)? -?\d+(\.\d+)?$/);
      expect(spec.basePath).not.toContain('L');
      expect(spec.maxTapAmplitude).toBeGreaterThan(0);
      expect(spec.maxTapAmplitude).toBeLessThanOrEqual(MAX_TYPING_HAND_MICRO_AMPLITUDE);

      // Control point stays between shoulder and hand horizontally and forms a gentle downward crescent
      expect(spec.control.x).toBeGreaterThan(spec.shoulder.x);
      expect(spec.control.x).toBeLessThan(spec.hand.x);
      expect(spec.control.y).toBeGreaterThan(spec.shoulder.y);
      expect(spec.control.y).toBeGreaterThan(spec.hand.y);

      // Every micro-tap keyframe stays within <= 1.2 SVG units of the exact custom target
      for (const kfHand of spec.keyframeHands) {
        const dist = Math.hypot(kfHand.x - target.x, kfHand.y - target.y);
        expect(dist).toBeLessThanOrEqual(MAX_TYPING_HAND_MICRO_AMPLITUDE + 0.02);
      }
    }

    // Hip-bend inverse compensation round-trips accurately back to the exact viewBox target
    const hipPivot = { x: 60, y: 118 };
    const hipBendDeg = 4;
    const compensated = inverseRotatePointAroundPivot(customRight, hipPivot, hipBendDeg);
    const rad = (hipBendDeg * Math.PI) / 180;
    const dx = compensated.x - hipPivot.x;
    const dy = compensated.y - hipPivot.y;
    const finalX = hipPivot.x + dx * Math.cos(rad) - dy * Math.sin(rad);
    const finalY = hipPivot.y + dx * Math.sin(rad) + dy * Math.cos(rad);
    expect(Math.hypot(finalX - customRight.x, finalY - customRight.y)).toBeLessThan(0.05);
  });
});
