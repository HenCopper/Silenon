import { describe, expect, it } from 'vitest';
import {
  applyScreenStripMatrix,
  computeProjectedScreenQuad,
  computeScreenStripMatrix,
  SCREEN_VIRTUAL_H,
  SCREEN_VIRTUAL_W,
} from '../../components/Np370e4kOutline3D';

function parseQuadPoints(points: string): [number, number][] {
  return points
    .trim()
    .split(/\s+/)
    .map((pair) => {
      const [x, y] = pair.split(',').map(Number);
      return [x, y] as [number, number];
    });
}

function distance2D(a: readonly [number, number], b: readonly [number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

describe('Np370e4kOutline3D real perspective screen strip projection', () => {
  it('aligns all 4 projected code-area corners with screenQuadPoints within < 0.5px error', () => {
    const configs = [
      { azimuthDeg: 30, elevationDeg: 20, lidAngleDeg: 106, showTable: true },
      { azimuthDeg: -25, elevationDeg: 18, lidAngleDeg: 112, showTable: false },
      { azimuthDeg: 42, elevationDeg: 24, lidAngleDeg: 100, showTable: true },
    ];

    for (const cfg of configs) {
      const { screenVisible, screenQuad, screenQuadPoints } = computeProjectedScreenQuad(cfg);
      expect(screenVisible).toBe(true);
      expect(screenQuad).not.toBeNull();

      const parsed = parseQuadPoints(screenQuadPoints);
      expect(parsed).toHaveLength(4);
      const [quadTL, quadTR, quadBR, quadBL] = parsed;

      const topStrip = computeScreenStripMatrix(
        screenQuad!,
        0,
        SCREEN_VIRTUAL_W,
        SCREEN_VIRTUAL_H
      );
      const bottomStrip = computeScreenStripMatrix(
        screenQuad!,
        1,
        SCREEN_VIRTUAL_W,
        SCREEN_VIRTUAL_H
      );

      const projectedTL = applyScreenStripMatrix(topStrip, 0, 0);
      const projectedTR = applyScreenStripMatrix(topStrip, SCREEN_VIRTUAL_W, 0);
      const projectedBL = applyScreenStripMatrix(bottomStrip, 0, 0);
      const projectedBR = applyScreenStripMatrix(bottomStrip, SCREEN_VIRTUAL_W, 0);

      expect(distance2D(projectedTL, quadTL)).toBeLessThan(0.5);
      expect(distance2D(projectedTR, quadTR)).toBeLessThan(0.5);
      expect(distance2D(projectedBR, quadBR)).toBeLessThan(0.5);
      expect(distance2D(projectedBL, quadBL)).toBeLessThan(0.5);
    }
  });

  it('tracks the perspective convergence smoothly between top bezel (v=0) and bottom bezel (v=1)', () => {
    const { screenQuad } = computeProjectedScreenQuad({
      azimuthDeg: 30,
      elevationDeg: 20,
      lidAngleDeg: 106,
      showTable: true,
    });
    expect(screenQuad).not.toBeNull();

    const top = computeScreenStripMatrix(screenQuad!, 0);
    const mid = computeScreenStripMatrix(screenQuad!, 0.5);
    const bot = computeScreenStripMatrix(screenQuad!, 1);

    const topSlope = Math.atan2(top.b, top.a);
    const midSlope = Math.atan2(mid.b, mid.a);
    const botSlope = Math.atan2(bot.b, bot.a);

    // Midline slope must lie monotonically between top bezel slope and bottom bezel slope
    const minSlope = Math.min(topSlope, botSlope);
    const maxSlope = Math.max(topSlope, botSlope);
    expect(midSlope).toBeGreaterThanOrEqual(minSlope - 1e-6);
    expect(midSlope).toBeLessThanOrEqual(maxSlope + 1e-6);
  });
});
