import React, { useId, useMemo } from 'react';

export interface Np370e4kOutline3DProps {
  lines: readonly string[];
  fileName?: string;
  showCursor?: boolean;
  isTyping?: boolean;
  cursorLineIndex?: number;
  cursorColIndex?: number;
  prefersReducedMotion?: boolean;
  showTable?: boolean;
  azimuthDeg?: number;
  elevationDeg?: number;
  lidAngleDeg?: number;
  className?: string;
  ariaLabel?: string;
}

type Vec2 = readonly [number, number];
type Vec3 = readonly [number, number, number];

interface RawFace {
  idx: number[];
  tag?: string;
}

interface SolidFace {
  id: number;
  idx: number[];
  center: Vec3;
  normal: Vec3;
  tag: string;
}

interface EdgeOverride {
  forceCrease?: boolean;
  suppressCrease?: boolean;
  weight?: 'crease' | 'detail';
}

interface SolidEdge {
  a: number;
  b: number;
  f1: SolidFace;
  f2: SolidFace | null;
  forceCrease: boolean;
  suppressCrease: boolean;
  weight: 'crease' | 'detail';
}

interface ConvexSolid {
  verts: Vec3[];
  faces: SolidFace[];
  edges: SolidEdge[];
  centroid: Vec3;
}

interface KeyboardKey3D {
  type: 'rect' | 'isoEnter';
  poly2D: Vec2[];
  cx: number;
  cz: number;
  h: number;
}

interface RubberFoot {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  r: number;
}

interface LidBasis {
  ex: Vec3;
  ev: Vec3;
  et: Vec3;
  frontNormal: Vec3;
  backNormal: Vec3;
  origin: Vec3;
  toWorld: (lx: number, lv: number, lt: number) => Vec3;
}

interface ProjectedSolidPaths {
  occlude: string;
  detail: string;
  crease: string;
  sil: string;
}

interface ProjectedKeyPaths {
  walls: string;
  top: string;
}

interface ProjectedTableDrawStep {
  occlude: string;
  crease: string;
  sil: string;
  isCap?: boolean;
}

interface ProjectedTableItem {
  id: string;
  steps: ProjectedTableDrawStep[];
}

type ProjectedSceneLayer =
  | { kind: 'table'; item: ProjectedTableItem }
  | { kind: 'laptop' };

interface ProjectedLaptopScene {
  viewBoxWidth: number;
  viewBoxHeight: number;
  cameraAboveDeck: boolean;
  rearClosed: boolean;
  orderedLayers: ProjectedSceneLayer[];
  baseSolid: ProjectedSolidPaths;
  topDeckFine: string;
  topDeckDetail: string;
  keys: ProjectedKeyPaths[];
  bottomFine: string;
  bottomMed: string;
  feet: ProjectedKeyPaths[];
  sideFine: string;
  sideMed: string;
  hinges: ProjectedSolidPaths[];
  lidSolid: ProjectedSolidPaths;
  lidFine: string;
  lidMed: string;
  lidLogo: string;
  screenVisible: boolean;
  screenQuad: ScreenQuad2D | null;
  screenQuadPoints: string;
  codeViewportQuadPoints: string;
  headerQuadPoints: string;
  headerBorderLine: readonly [Vec2, Vec2] | null;
  keyboardTargets: ProjectedKeyboardTargets;
}

export interface NormalizedPoint2D {
  readonly x: number;
  readonly y: number;
}

export interface ProjectedKeyboardTargets {
  readonly left: NormalizedPoint2D;
  readonly right: NormalizedPoint2D;
  readonly viewBoxWidth: number;
  readonly viewBoxHeight: number;
}

export interface ScreenQuad2D {
  readonly tl: Vec2;
  readonly tr: Vec2;
  readonly br: Vec2;
  readonly bl: Vec2;
}

export interface ScreenStripMatrix {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  readonly e: number;
  readonly f: number;
  readonly transform: string;
}

// Physical dimensions of the Samsung NP370E4K / NP370E3K chassis (mm)
const DIM = {
  W: 336.0,
  D: 236.0,
  HW: 168.0,
  HD: 118.0,
  Y_BOT: 2.0,
  Y_SEAM_REAR: 10.5,
  Y_SEAM_FRONT: 14.5,
  Y_WALL_TOP: 18.7,
  Y_DECK: 19.5,
  Z_TAPER: 65.0,
  Z_BOT_FRONT: 78.0,
  HINGE_Y: 25.0,
  HINGE_Z: -111.5,
  LID_H: 229.5,
  LID_T_FRONT: -5.0,
  LID_T_BACK: 2.5,
  SCREEN_W: 309.9,
  SCREEN_H: 174.3,
  SCREEN_V0: 32.2,
} as const;

// Physical dimensions of the turned tripod round table (mm), Y-up with feet resting at y = 0
const TABLE_DIM = {
  DIAMETER: 385.0,
  RADIUS: 192.5,
  TOP_THICKNESS: 20.0,
  HEIGHT: 500.0,
  LEG_SPAN_R: 168.0,
  RADIAL_TOP: 32,
  RADIAL_LATHE: 24,
} as const;

const TABLE_Y_TOP_UNDERSIDE = TABLE_DIM.HEIGHT - TABLE_DIM.TOP_THICKNESS;
const TABLE_SY = TABLE_Y_TOP_UNDERSIDE / 480.0;

type LatheProfileStation = readonly [radius: number, y: number, sharp: boolean];
type LegProfileStation = readonly [r: number, yTop: number, yBot: number, halfWidth: number];

const TABLE_HUB_PROFILE: readonly LatheProfileStation[] = [
  [13.0, 40.0 * TABLE_SY, true],
  [24.0, 46.0 * TABLE_SY, false],
  [33.0, 51.0 * TABLE_SY, true],
  [35.0, 154.0 * TABLE_SY, true],
];

const TABLE_UPPER_LATHE_PROFILE: readonly LatheProfileStation[] = [
  [35.0, 154.0 * TABLE_SY, true],
  [40.5, 159.0 * TABLE_SY, false],
  [42.5, 169.0 * TABLE_SY, false],
  [39.0, 180.0 * TABLE_SY, false],
  [29.0, 186.0 * TABLE_SY, true],
  [40.5, 195.0 * TABLE_SY, false],
  [47.5, 209.0 * TABLE_SY, false],
  [47.5, 224.0 * TABLE_SY, false],
  [38.5, 238.0 * TABLE_SY, false],
  [24.5, 248.0 * TABLE_SY, true],
  [41.0, 256.0 * TABLE_SY, false],
  [45.5, 263.0 * TABLE_SY, true],
  [38.0, 272.0 * TABLE_SY, false],
  [27.5, 279.0 * TABLE_SY, true],
  [43.0, 287.0 * TABLE_SY, false],
  [47.5, 294.0 * TABLE_SY, true],
  [39.0, 303.0 * TABLE_SY, false],
  [27.0, 313.0 * TABLE_SY, true],
  [25.0, 333.0 * TABLE_SY, false],
  [29.5, 353.0 * TABLE_SY, false],
  [46.0, 366.0 * TABLE_SY, false],
  [49.5, 375.0 * TABLE_SY, true],
  [44.0, 389.0 * TABLE_SY, false],
  [31.5, 402.0 * TABLE_SY, true],
  [37.0, 422.0 * TABLE_SY, false],
  [47.0, 452.0 * TABLE_SY, false],
  [51.5, 474.0 * TABLE_SY, false],
  [55.0, 480.0 * TABLE_SY, true],
];

const TABLE_LEG_STATIONS: readonly LegProfileStation[] = [
  [31.5, 150.0 * TABLE_SY, 62.0 * TABLE_SY, 11.5],
  [48.0, 144.0 * TABLE_SY, 56.0 * TABLE_SY, 11.5],
  [66.0, 128.0 * TABLE_SY, 46.0 * TABLE_SY, 11.2],
  [84.0, 100.0 * TABLE_SY, 32.0 * TABLE_SY, 10.8],
  [104.0, 64.0 * TABLE_SY, 18.0 * TABLE_SY, 10.2],
  [124.0, 38.0 * TABLE_SY, 7.0 * TABLE_SY, 9.6],
  [144.0, 24.0 * TABLE_SY, 0.0, 9.0],
  [160.0, 14.0 * TABLE_SY, 0.0, 8.2],
  [TABLE_DIM.LEG_SPAN_R, 5.5, 0.0, 6.6],
];

const DEG = Math.PI / 180;
const TARGET_VIEWBOX_WIDTH = 640;
const VIEWBOX_PAD = 10;

// Virtual 16:9 coordinate space inside the projected 14" screen
export const SCREEN_VIRTUAL_W = 310;
export const SCREEN_VIRTUAL_H = 174;
const SCREEN_HEADER_H = 17;
const CODE_FONT_SIZE = 7.2;
const CODE_LINE_HEIGHT = 10.1;
const CODE_CHAR_ADVANCE = CODE_FONT_SIZE * 0.585;
const CODE_MAX_VISIBLE_LINES = 14;
const CODE_GUTTER_X = 12.5;
const CODE_START_X = 15.5;
const CODE_TOP_Y = SCREEN_HEADER_H + 11.5;

const lerpVec2 = (p0: Vec2, p1: Vec2, t: number): Vec2 => [
  p0[0] + (p1[0] - p0[0]) * t,
  p0[1] + (p1[1] - p0[1]) * t,
];

/**
 * Pure perspective strip projection: computes the exact local SVG affine matrix for a
 * horizontal band at normalized vertical coordinate `v` in [0, 1] by interpolating all
 * four true perspective corners (tl, tr, br, bl).
 *
 * At local y = 0:
 *   x = 0            maps exactly to lerp(tl, bl, v)
 *   x = virtualWidth maps exactly to lerp(tr, br, v)
 * so every horizontal line smoothly tracks the true perspective convergence from the
 * top bezel (v = 0) down to the bottom bezel (v = 1) without parallelogram skew.
 */
export function computeScreenStripMatrix(
  quad: ScreenQuad2D,
  v: number,
  virtualWidth: number = SCREEN_VIRTUAL_W,
  virtualHeight: number = SCREEN_VIRTUAL_H
): ScreenStripMatrix {
  const left = lerpVec2(quad.tl, quad.bl, v);
  const right = lerpVec2(quad.tr, quad.br, v);

  const a = (right[0] - left[0]) / virtualWidth;
  const b = (right[1] - left[1]) / virtualWidth;
  const c = (quad.bl[0] - quad.tl[0]) / virtualHeight;
  const d = (quad.bl[1] - quad.tl[1]) / virtualHeight;
  const e = left[0];
  const f = left[1];

  return {
    a,
    b,
    c,
    d,
    e,
    f,
    transform: `matrix(${fmt(a)} ${fmt(b)} ${fmt(c)} ${fmt(d)} ${fmt(e)} ${fmt(f)})`,
  };
}

export function applyScreenStripMatrix(m: ScreenStripMatrix, x: number, y: number): Vec2 {
  return [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];
}

export function computeProjectedScreenQuad(options?: {
  azimuthDeg?: number;
  elevationDeg?: number;
  lidAngleDeg?: number;
  showTable?: boolean;
}): {
  screenVisible: boolean;
  screenQuad: ScreenQuad2D | null;
  screenQuadPoints: string;
} {
  const scene = projectLaptopScene(
    options?.azimuthDeg ?? 30,
    options?.elevationDeg ?? 20,
    options?.lidAngleDeg ?? 106,
    options?.showTable ?? true
  );
  return {
    screenVisible: scene.screenVisible,
    screenQuad: scene.screenQuad,
    screenQuadPoints: scene.screenQuadPoints,
  };
}

export function projectLaptopKeyboardTargets(
  azimuthDeg = 30,
  elevationDeg = 20,
  lidAngleDeg = 106,
  showTable = true
): ProjectedKeyboardTargets {
  return projectLaptopScene(azimuthDeg, elevationDeg, lidAngleDeg, showTable).keyboardTargets;
}

const vSub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vScale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const vDot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vCross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const vLen = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const vNorm = (a: Vec3): Vec3 => {
  const l = vLen(a);
  return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};
const fmt = (n: number): string => (Math.abs(n) < 1e-5 ? '0' : Number(n.toFixed(2)).toString());

function createSolid(
  verts: Vec3[],
  rawFaces: RawFace[],
  edgeOverrides: Map<string, EdgeOverride> = new Map()
): ConvexSolid {
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (const p of verts) {
    cx += p[0];
    cy += p[1];
    cz += p[2];
  }
  const invN = 1 / Math.max(1, verts.length);
  const centroid: Vec3 = [cx * invN, cy * invN, cz * invN];

  const faces: SolidFace[] = rawFaces.map((rf, fi) => {
    const idx = rf.idx.slice();
    let fcx = 0;
    let fcy = 0;
    let fcz = 0;
    for (const id of idx) {
      fcx += verts[id][0];
      fcy += verts[id][1];
      fcz += verts[id][2];
    }
    const center: Vec3 = [fcx / idx.length, fcy / idx.length, fcz / idx.length];

    let nx = 0;
    let ny = 0;
    let nz = 0;
    for (let i = 0; i < idx.length; i += 1) {
      const a = verts[idx[i]];
      const b = verts[idx[(i + 1) % idx.length]];
      nx += (a[1] - b[1]) * (a[2] + b[2]);
      ny += (a[2] - b[2]) * (a[0] + b[0]);
      nz += (a[0] - b[0]) * (a[1] + b[1]);
    }
    let normal = vNorm([nx, ny, nz]);
    if (vDot(normal, vSub(center, centroid)) < 0) {
      idx.reverse();
      normal = vScale(normal, -1);
    }
    return { id: fi, idx, center, normal, tag: rf.tag || '' };
  });

  const edgeMap = new Map<string, SolidEdge>();
  for (const face of faces) {
    const m = face.idx.length;
    for (let i = 0; i < m; i += 1) {
      const a = face.idx[i];
      const b = face.idx[(i + 1) % m];
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      const existing = edgeMap.get(key);
      if (!existing) {
        const ov = edgeOverrides.get(key);
        edgeMap.set(key, {
          a: Math.min(a, b),
          b: Math.max(a, b),
          f1: face,
          f2: null,
          forceCrease: Boolean(ov?.forceCrease),
          suppressCrease: Boolean(ov?.suppressCrease),
          weight: ov?.weight ?? 'crease',
        });
      } else {
        existing.f2 = face;
      }
    }
  }

  return { verts, faces, edges: Array.from(edgeMap.values()), centroid };
}

function buildBaseRing2D(
  halfW: number,
  zRear: number,
  zFront: number,
  rRear: number,
  rFront: number,
  zTaper: number
): Vec2[] {
  const pts: Vec2[] = [];
  const segs = 5;

  const cx0 = halfW - rFront;
  const cz0 = zFront - rFront;
  for (let i = 0; i <= segs; i += 1) {
    const a = (90 - (90 * i) / segs) * DEG;
    pts.push([cx0 + rFront * Math.cos(a), cz0 + rFront * Math.sin(a)]);
  }

  pts.push([halfW, zTaper]);

  const cx1 = halfW - rRear;
  const cz1 = zRear + rRear;
  for (let i = 0; i <= segs; i += 1) {
    const a = (-(90 * i) / segs) * DEG;
    pts.push([cx1 + rRear * Math.cos(a), cz1 + rRear * Math.sin(a)]);
  }

  const cx2 = -halfW + rRear;
  const cz2 = zRear + rRear;
  for (let i = 0; i <= segs; i += 1) {
    const a = (-90 - (90 * i) / segs) * DEG;
    pts.push([cx2 + rRear * Math.cos(a), cz2 + rRear * Math.sin(a)]);
  }

  pts.push([-halfW, zTaper]);

  const cx3 = -halfW + rFront;
  const cz3 = zFront - rFront;
  for (let i = 0; i <= segs; i += 1) {
    const a = (-180 - (90 * i) / segs) * DEG;
    pts.push([cx3 + rFront * Math.cos(a), cz3 + rFront * Math.sin(a)]);
  }

  return pts;
}

function buildBaseSolid(): ConvexSolid {
  const r0 = buildBaseRing2D(158.0, -111.0, DIM.Z_BOT_FRONT, 8.5, 9.0, DIM.Z_TAPER);
  const r1 = buildBaseRing2D(DIM.HW, -DIM.HD, DIM.HD, 9.5, 9.5, DIM.Z_TAPER);
  const r2 = buildBaseRing2D(DIM.HW, -DIM.HD, DIM.HD, 9.5, 9.5, DIM.Z_TAPER);
  const r3 = buildBaseRing2D(DIM.HW - 1.2, -DIM.HD + 1.2, DIM.HD - 1.2, 8.6, 8.6, DIM.Z_TAPER);

  const N = r0.length;
  const verts: Vec3[] = [];
  const rings = [r0, r1, r2, r3];

  for (let k = 0; k < 4; k += 1) {
    for (let i = 0; i < N; i += 1) {
      const [x, z] = rings[k][i];
      let y: number;
      if (k === 0) {
        y = DIM.Y_BOT;
      } else if (k === 1) {
        const t = Math.max(0, Math.min(1, (z - DIM.Z_TAPER) / (DIM.HD - DIM.Z_TAPER)));
        y = DIM.Y_SEAM_REAR + (DIM.Y_SEAM_FRONT - DIM.Y_SEAM_REAR) * t;
      } else if (k === 2) {
        y = DIM.Y_WALL_TOP;
      } else {
        y = DIM.Y_DECK;
      }
      verts.push([x, y, z]);
    }
  }

  const faces: RawFace[] = [];
  const overrides = new Map<string, EdgeOverride>();
  const keyOf = (a: number, b: number) => (a < b ? `${a}_${b}` : `${b}_${a}`);

  const botIdx: number[] = [];
  const topIdx: number[] = [];
  for (let i = 0; i < N; i += 1) {
    botIdx.push(N - 1 - i);
    topIdx.push(3 * N + i);
  }
  faces.push({ idx: botIdx, tag: 'bottom' });
  faces.push({ idx: topIdx, tag: 'top' });

  for (let k = 0; k < 3; k += 1) {
    const offA = k * N;
    const offB = (k + 1) * N;
    for (let i = 0; i < N; i += 1) {
      const j = (i + 1) % N;
      faces.push({
        idx: [offA + i, offA + j, offB + j, offB + i],
        tag: k === 0 ? 'lowerBevel' : k === 1 ? 'sideWall' : 'topChamfer',
      });
    }
  }

  for (let i = 0; i < N; i += 1) {
    const j = (i + 1) % N;
    overrides.set(keyOf(i, j), { forceCrease: true, weight: 'crease' });
    overrides.set(keyOf(N + i, N + j), { forceCrease: true, weight: 'crease' });
    overrides.set(keyOf(2 * N + i, 2 * N + j), { suppressCrease: true });
    overrides.set(keyOf(3 * N + i, 3 * N + j), { forceCrease: true, weight: 'crease' });
  }

  return createSolid(verts, faces, overrides);
}

function buildHingeSolid(x0: number, x1: number): ConvexSolid {
  const segs = 14;
  const cy = 21.8;
  const cz = DIM.HINGE_Z;
  const rad = 3.7;
  const verts: Vec3[] = [];

  for (const x of [x0, x1]) {
    for (let i = 0; i < segs; i += 1) {
      const a = (2 * Math.PI * i) / segs;
      const y = Math.max(DIM.Y_DECK - 0.1, cy + rad * Math.sin(a));
      const z = cz + rad * Math.cos(a);
      verts.push([x, y, z]);
    }
  }

  const faces: RawFace[] = [];
  const capL: number[] = [];
  const capR: number[] = [];
  for (let i = 0; i < segs; i += 1) {
    capL.push(i);
    capR.push(segs + (segs - 1 - i));
  }
  faces.push({ idx: capL, tag: 'hingeCap' });
  faces.push({ idx: capR, tag: 'hingeCap' });

  for (let i = 0; i < segs; i += 1) {
    const j = (i + 1) % segs;
    faces.push({ idx: [i, j, segs + j, segs + i], tag: 'hingeBarrel' });
  }

  return createSolid(verts, faces);
}

function getLidBasis(thetaDeg: number, yOffset = 0): LidBasis {
  const th = thetaDeg * DEG;
  const ex: Vec3 = [1, 0, 0];
  const ev: Vec3 = [0, Math.sin(th), Math.cos(th)];
  const et: Vec3 = [0, Math.cos(th), -Math.sin(th)];
  const frontNormal = vScale(et, -1);
  const backNormal = et;
  const origin: Vec3 = [0, DIM.HINGE_Y + yOffset, DIM.HINGE_Z];
  const toWorld = (lx: number, lv: number, lt: number): Vec3 => [
    origin[0] + lx * ex[0] + lv * ev[0] + lt * et[0],
    origin[1] + lx * ex[1] + lv * ev[1] + lt * et[1],
    origin[2] + lx * ex[2] + lv * ev[2] + lt * et[2],
  ];
  return { ex, ev, et, frontNormal, backNormal, origin, toWorld };
}

function buildLidRing2D(
  halfW: number,
  vBot: number,
  vTop: number,
  rBot: number,
  rTop: number
): Vec2[] {
  const pts: Vec2[] = [];
  const segs = 5;
  for (let i = 0; i <= segs; i += 1) {
    const a = (-90 + (90 * i) / segs) * DEG;
    pts.push([halfW - rBot + rBot * Math.cos(a), vBot + rBot + rBot * Math.sin(a)]);
  }
  for (let i = 0; i <= segs; i += 1) {
    const a = ((90 * i) / segs) * DEG;
    pts.push([halfW - rTop + rTop * Math.cos(a), vTop - rTop + rTop * Math.sin(a)]);
  }
  for (let i = 0; i <= segs; i += 1) {
    const a = (90 + (90 * i) / segs) * DEG;
    pts.push([-halfW + rTop + rTop * Math.cos(a), vTop - rTop + rTop * Math.sin(a)]);
  }
  for (let i = 0; i <= segs; i += 1) {
    const a = (180 + (90 * i) / segs) * DEG;
    pts.push([-halfW + rBot + rBot * Math.cos(a), vBot + rBot + rBot * Math.sin(a)]);
  }
  return pts;
}

function buildLidSolid(basis: LidBasis): ConvexSolid {
  const r0 = buildLidRing2D(167.2, 0.8, DIM.LID_H - 0.8, 4.5, 9.0);
  const r1 = buildLidRing2D(168.0, 0.0, DIM.LID_H, 5.0, 9.5);
  const r2 = buildLidRing2D(168.0, 0.0, DIM.LID_H, 5.0, 9.5);
  const r3 = buildLidRing2D(164.5, 2.8, DIM.LID_H - 2.8, 3.5, 7.6);

  const tVals = [DIM.LID_T_FRONT, DIM.LID_T_FRONT + 0.8, DIM.LID_T_BACK - 1.7, DIM.LID_T_BACK];
  const rings = [r0, r1, r2, r3];
  const N = r0.length;
  const verts: Vec3[] = [];

  for (let k = 0; k < 4; k += 1) {
    for (let i = 0; i < N; i += 1) {
      const [lx, lv] = rings[k][i];
      verts.push(basis.toWorld(lx, lv, tVals[k]));
    }
  }

  const faces: RawFace[] = [];
  const overrides = new Map<string, EdgeOverride>();
  const keyOf = (a: number, b: number) => (a < b ? `${a}_${b}` : `${b}_${a}`);

  const frontIdx: number[] = [];
  const backIdx: number[] = [];
  for (let i = 0; i < N; i += 1) {
    frontIdx.push(i);
    backIdx.push(3 * N + (N - 1 - i));
  }
  faces.push({ idx: frontIdx, tag: 'lidFront' });
  faces.push({ idx: backIdx, tag: 'lidBack' });

  for (let k = 0; k < 3; k += 1) {
    const offA = k * N;
    const offB = (k + 1) * N;
    for (let i = 0; i < N; i += 1) {
      const j = (i + 1) % N;
      faces.push({
        idx: [offA + i, offB + i, offB + j, offA + j],
        tag: k === 1 ? 'lidEdge' : 'lidBevel',
      });
    }
  }

  for (let i = 0; i < N; i += 1) {
    const j = (i + 1) % N;
    overrides.set(keyOf(i, j), { forceCrease: true, weight: 'crease' });
    overrides.set(keyOf(N + i, N + j), { suppressCrease: true });
    overrides.set(keyOf(2 * N + i, 2 * N + j), { forceCrease: true, weight: 'detail' });
    overrides.set(keyOf(3 * N + i, 3 * N + j), { forceCrease: true, weight: 'detail' });
  }

  return createSolid(verts, faces, overrides);
}

const SAMSUNG_GLYPHS: Record<string, readonly Vec2[]> = {
  S: [
    [0.92, 0.84], [0.76, 0.98], [0.24, 0.98], [0.08, 0.82], [0.08, 0.62], [0.24, 0.52],
    [0.76, 0.48], [0.92, 0.36], [0.92, 0.16], [0.76, 0.02], [0.24, 0.02], [0.08, 0.16],
  ],
  A: [[0.06, 0.0], [0.5, 1.0], [0.94, 0.0]],
  M: [[0.04, 0.0], [0.04, 1.0], [0.5, 0.22], [0.96, 1.0], [0.96, 0.0]],
  U: [[0.08, 1.0], [0.08, 0.22], [0.24, 0.02], [0.76, 0.02], [0.92, 0.22], [0.92, 1.0]],
  N: [[0.08, 0.0], [0.08, 1.0], [0.92, 0.0], [0.92, 1.0]],
  G: [
    [0.9, 0.82], [0.76, 0.98], [0.26, 0.98], [0.08, 0.8], [0.08, 0.2],
    [0.26, 0.02], [0.76, 0.02], [0.92, 0.2], [0.92, 0.48], [0.52, 0.48],
  ],
};

function buildWordmarkPolylines(
  word: string,
  mapUV: (u: number, v: number) => Vec3,
  width: number,
  height: number
): Vec3[][] {
  const letters = word.split('');
  const gap = 0.28;
  const totalUnits = letters.length + (letters.length - 1) * gap;
  const unitW = width / totalUnits;
  const polylines: Vec3[][] = [];

  letters.forEach((ch, idx) => {
    const g = SAMSUNG_GLYPHS[ch];
    if (!g) return;
    const u0 = idx * (1 + gap) * unitW;
    polylines.push(g.map(([gu, gv]) => mapUV(u0 + gu * unitW, gv * height)));
  });

  return polylines;
}

function buildABNT2KeyboardData(): KeyboardKey3D[] {
  const keys: KeyboardKey3D[] = [];
  const xStart = -144.0;
  const uW = 18.0;
  const zStart = -74.5;
  const row0H = 11.4;
  const rowH = 18.0;
  const gap = 1.15;
  const keyH = 1.35;

  const addRectKey = (u0: number, u1: number, z0: number, z1: number) => {
    const x0 = xStart + u0 * uW + gap;
    const x1 = xStart + u1 * uW - gap;
    const za = z0 + gap;
    const zb = z1 - gap;
    keys.push({
      type: 'rect',
      poly2D: [[x0, za], [x1, za], [x1, zb], [x0, zb]],
      cx: (x0 + x1) * 0.5,
      cz: (za + zb) * 0.5,
      h: keyH,
    });
  };

  const fW = 16.0 / 17.0;
  for (let i = 0; i < 17; i += 1) {
    addRectKey(i * fW, (i + 1) * fW, zStart, zStart + row0H);
  }

  const z1 = zStart + row0H;
  const r1Widths = [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2.0, 1.0];
  let cur = 0;
  for (const w of r1Widths) {
    addRectKey(cur, cur + w, z1, z1 + rowH);
    cur += w;
  }

  const z2 = z1 + rowH;
  const r2Left = [1.5, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1];
  cur = 0;
  for (const w of r2Left) {
    addRectKey(cur, cur + w, z2, z2 + rowH);
    cur += w;
  }
  addRectKey(15.0, 16.0, z2, z2 + rowH);

  const z3 = z2 + rowH;
  const r3Left = [1.75, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1];
  cur = 0;
  for (const w of r3Left) {
    addRectKey(cur, cur + w, z3, z3 + rowH);
    cur += w;
  }
  addRectKey(15.0, 16.0, z3, z3 + rowH);

  const ex0 = xStart + 13.5 * uW + gap;
  const exIn = xStart + 13.75 * uW + gap;
  const ex1 = xStart + 15.0 * uW - gap;
  const ez0 = z2 + gap;
  const ezMid = z3 + gap;
  const ez1 = z3 + rowH - gap;
  keys.push({
    type: 'isoEnter',
    poly2D: [
      [ex0, ez0],
      [ex1, ez0],
      [ex1, ez1],
      [exIn, ez1],
      [exIn, ezMid],
      [ex0, ezMid],
    ],
    cx: (ex0 + ex1) * 0.5,
    cz: (ez0 + ez1) * 0.5,
    h: keyH,
  });

  const z4 = z3 + rowH;
  const r4Widths = [1.25, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2.75, 1.0];
  cur = 0;
  for (const w of r4Widths) {
    addRectKey(cur, cur + w, z4, z4 + rowH);
    cur += w;
  }

  const z5 = z4 + rowH;
  const r5Widths = [1.2, 1.05, 1.05, 1.15, 5.3, 1.1, 1.05, 1.1];
  cur = 0;
  for (const w of r5Widths) {
    addRectKey(cur, cur + w, z5, z5 + rowH);
    cur += w;
  }

  const halfH = rowH * 0.5;
  addRectKey(13.0, 14.0, z5 + halfH, z5 + rowH);
  addRectKey(14.0, 15.0, z5, z5 + halfH);
  addRectKey(14.0, 15.0, z5 + halfH, z5 + rowH);
  addRectKey(15.0, 16.0, z5 + halfH, z5 + rowH);

  return keys;
}

function makeRoundedRect2D(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  r: number,
  segs = 4
): Vec2[] {
  const rr = Math.min(r, (x1 - x0) * 0.45, (y1 - y0) * 0.45);
  const pts: Vec2[] = [];
  const corners: readonly [number, number, number, number][] = [
    [x1 - rr, y0 + rr, -90, 0],
    [x1 - rr, y1 - rr, 0, 90],
    [x0 + rr, y1 - rr, 90, 180],
    [x0 + rr, y0 + rr, 180, 270],
  ];
  for (const [cx, cy, a0, a1] of corners) {
    for (let i = 0; i <= segs; i += 1) {
      const a = (a0 + ((a1 - a0) * i) / segs) * DEG;
      pts.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]);
    }
  }
  return pts;
}

function makeCircle2D(cx: number, cy: number, r: number, segs = 16): Vec2[] {
  const pts: Vec2[] = [];
  for (let i = 0; i < segs; i += 1) {
    const a = (2 * Math.PI * i) / segs;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts;
}

interface TableFace {
  idx: number[];
  center: Vec3;
  normal: Vec3;
}

interface TableLatheBand {
  b: number;
  center: Vec3;
  quads: TableFace[];
}

interface TableLatheMesh {
  kind: 'lathe';
  id: string;
  verts: Vec3[];
  profile: readonly LatheProfileStation[];
  radSegs: number;
  bands: TableLatheBand[];
  botCap: TableFace | null;
  topCap: TableFace | null;
  yMin: number;
  yMax: number;
  sortPoint: Vec3;
}

interface TableLegEdge {
  a: number;
  b: number;
  f1: number;
  f2: number;
  isCurve: boolean;
}

interface TableLegMesh {
  kind: 'leg';
  id: string;
  verts: Vec3[];
  faces: TableFace[];
  edges: TableLegEdge[];
  yMin: number;
  yMax: number;
  sortPoint: Vec3;
}

type TableRenderMesh = TableLatheMesh | TableLegMesh;

function computeNewellNormal(verts: readonly Vec3[], idx: readonly number[]): Vec3 {
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < idx.length; i += 1) {
    const a = verts[idx[i]];
    const b = verts[idx[(i + 1) % idx.length]];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return vNorm([nx, ny, nz]);
}

function computePolygonCenter(verts: readonly Vec3[], idx: readonly number[]): Vec3 {
  let x = 0;
  let y = 0;
  let z = 0;
  for (const id of idx) {
    x += verts[id][0];
    y += verts[id][1];
    z += verts[id][2];
  }
  const inv = 1 / Math.max(1, idx.length);
  return [x * inv, y * inv, z * inv];
}

function buildTableLatheMesh(
  id: string,
  profile: readonly LatheProfileStation[],
  radSegs: number,
  capBottom: boolean,
  capTop: boolean
): TableLatheMesh {
  const R = profile.length;
  const S = radSegs;
  const verts: Vec3[] = [];

  for (let k = 0; k < R; k += 1) {
    const [rad, y] = profile[k];
    for (let i = 0; i < S; i += 1) {
      const a = (2 * Math.PI * i) / S;
      verts.push([rad * Math.cos(a), y, rad * Math.sin(a)]);
    }
  }

  const numBands = R - 1;
  const bands: TableLatheBand[] = [];
  for (let b = 0; b < numBands; b += 1) {
    const quads: TableFace[] = [];
    const yMid = (profile[b][1] + profile[b + 1][1]) * 0.5;
    for (let i = 0; i < S; i += 1) {
      const j = (i + 1) % S;
      const idx = [b * S + i, (b + 1) * S + i, (b + 1) * S + j, b * S + j];
      quads.push({
        idx,
        center: computePolygonCenter(verts, idx),
        normal: computeNewellNormal(verts, idx),
      });
    }
    bands.push({ b, center: [0, yMid, 0], quads });
  }

  let botCap: TableFace | null = null;
  if (capBottom) {
    const idx: number[] = [];
    for (let i = 0; i < S; i += 1) idx.push(i);
    botCap = {
      idx,
      center: computePolygonCenter(verts, idx),
      normal: computeNewellNormal(verts, idx),
    };
  }

  let topCap: TableFace | null = null;
  if (capTop) {
    const idx: number[] = [];
    const off = (R - 1) * S;
    for (let i = S - 1; i >= 0; i -= 1) idx.push(off + i);
    topCap = {
      idx,
      center: computePolygonCenter(verts, idx),
      normal: computeNewellNormal(verts, idx),
    };
  }

  const yMin = profile[0][1];
  const yMax = profile[R - 1][1];

  return {
    kind: 'lathe',
    id,
    verts,
    profile,
    radSegs: S,
    bands,
    botCap,
    topCap,
    yMin,
    yMax,
    sortPoint: [0, (yMin + yMax) * 0.5, 0],
  };
}

function buildTableLegMeshes(legIndex: number, angleDeg: number): TableLegMesh[] {
  const a = angleDeg * DEG;
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  const toLocal = (r: number, y: number, w: number): Vec3 => [
    r * ca - w * sa,
    y,
    r * sa + w * ca,
  ];

  const items: TableLegMesh[] = [];
  const M = TABLE_LEG_STATIONS.length - 1;

  for (let s = 0; s < M; s += 1) {
    const [r0, yt0, yb0, w0] = TABLE_LEG_STATIONS[s];
    const [r1, yt1, yb1, w1] = TABLE_LEG_STATIONS[s + 1];

    const verts: Vec3[] = [
      toLocal(r0, yt0, w0),
      toLocal(r0, yt0, -w0),
      toLocal(r0, yb0, -w0),
      toLocal(r0, yb0, w0),
      toLocal(r1, yt1, w1),
      toLocal(r1, yt1, -w1),
      toLocal(r1, yb1, -w1),
      toLocal(r1, yb1, w1),
    ];

    const rawFaces: number[][] = [
      [0, 4, 5, 1],
      [3, 2, 6, 7],
      [0, 3, 7, 4],
      [1, 5, 6, 2],
    ];
    if (s === M - 1) {
      rawFaces.push([4, 7, 6, 5]);
    }
    if (s === 0) {
      rawFaces.push([0, 1, 2, 3]);
    }

    const faces: TableFace[] = rawFaces.map((idx) => ({
      idx,
      center: computePolygonCenter(verts, idx),
      normal: computeNewellNormal(verts, idx),
    }));

    const edges: TableLegEdge[] = [
      { a: 0, b: 4, f1: 0, f2: 2, isCurve: true },
      { a: 1, b: 5, f1: 0, f2: 3, isCurve: true },
      { a: 3, b: 7, f1: 1, f2: 2, isCurve: true },
      { a: 2, b: 6, f1: 1, f2: 3, isCurve: true },
    ];

    if (s === M - 1) {
      const capId = 4;
      edges.push(
        { a: 4, b: 5, f1: 0, f2: capId, isCurve: true },
        { a: 6, b: 7, f1: 1, f2: capId, isCurve: true },
        { a: 4, b: 7, f1: 2, f2: capId, isCurve: true },
        { a: 5, b: 6, f1: 3, f2: capId, isCurve: true }
      );
    }
    if (s === 0) {
      const rootId = faces.length - 1;
      edges.push(
        { a: 0, b: 1, f1: 0, f2: rootId, isCurve: true },
        { a: 2, b: 3, f1: 1, f2: rootId, isCurve: true },
        { a: 0, b: 3, f1: 2, f2: rootId, isCurve: true },
        { a: 1, b: 2, f1: 3, f2: rootId, isCurve: true }
      );
    }

    const yMin = Math.min(yb0, yb1);
    const yMax = Math.max(yt0, yt1);
    const rMid = (r0 + r1) * 0.5;
    const yMid = (yt0 + yb0 + yt1 + yb1) * 0.25;

    items.push({
      kind: 'leg',
      id: `leg_${legIndex}_seg_${s}`,
      verts,
      faces,
      edges,
      yMin,
      yMax,
      sortPoint: toLocal(rMid, yMid, 0),
    });
  }

  return items;
}

function buildRoundTableGeometry(): {
  boundsVerts: Vec3[];
  items: TableRenderMesh[];
} {
  const y0 = TABLE_Y_TOP_UNDERSIDE;
  const y1 = TABLE_DIM.HEIGHT;
  const R = TABLE_DIM.RADIUS;
  const topProfile: readonly LatheProfileStation[] = [
    [R - 2.8, y0, true],
    [R, y0 + 3.0, false],
    [R, y1 - 3.0, false],
    [R - 2.8, y1, true],
  ];

  const topItem = buildTableLatheMesh('mesa_tampo', topProfile, TABLE_DIM.RADIAL_TOP, true, true);
  const upperColItem = buildTableLatheMesh(
    'mesa_coluna_sup',
    TABLE_UPPER_LATHE_PROFILE,
    TABLE_DIM.RADIAL_LATHE,
    false,
    false
  );
  const hubItem = buildTableLatheMesh(
    'mesa_cubo_inf',
    TABLE_HUB_PROFILE,
    TABLE_DIM.RADIAL_LATHE,
    true,
    false
  );
  const legItems = [
    ...buildTableLegMeshes(0, 90),
    ...buildTableLegMeshes(1, 210),
    ...buildTableLegMeshes(2, 330),
  ];

  return {
    boundsVerts: [...topItem.verts, ...legItems.flatMap((it) => it.verts)],
    items: [...legItems, hubItem, upperColItem, topItem],
  };
}

function translateSolidY(solid: ConvexSolid, dy: number): ConvexSolid {
  if (Math.abs(dy) < 1e-6) return solid;
  const verts = solid.verts.map(([x, y, z]): Vec3 => [x, y + dy, z]);
  const faces = solid.faces.map((f) => ({
    ...f,
    center: [f.center[0], f.center[1] + dy, f.center[2]] as Vec3,
  }));
  const edges = solid.edges.map((e) => ({
    ...e,
    f1: faces[e.f1.id],
    f2: e.f2 ? faces[e.f2.id] : null,
  }));
  const centroid: Vec3 = [solid.centroid[0], solid.centroid[1] + dy, solid.centroid[2]];
  return { verts, faces, edges, centroid };
}

// Static geometry built once at module load
const BASE_SOLID = buildBaseSolid();
const HINGE_L = buildHingeSolid(-142.0, -110.0);
const HINGE_R = buildHingeSolid(110.0, 142.0);
const BASE_SOLID_ON_TABLE = translateSolidY(BASE_SOLID, TABLE_DIM.HEIGHT);
const HINGE_L_ON_TABLE = translateSolidY(HINGE_L, TABLE_DIM.HEIGHT);
const HINGE_R_ON_TABLE = translateSolidY(HINGE_R, TABLE_DIM.HEIGHT);
const TABLE_GEOMETRY = buildRoundTableGeometry();
const KEYBOARD_KEYS = buildABNT2KeyboardData();
const RUBBER_FEET: readonly RubberFoot[] = [
  { x0: 126, x1: 138, z0: -102, z1: -74, r: 5.5 },
  { x0: -134, x1: -122, z0: -102, z1: -74, r: 5.5 },
  { x0: 113, x1: 139, z0: 54, z1: 67, r: 5.5 },
  { x0: -137, x1: -111, z0: 54, z1: 67, r: 5.5 },
];

function makeCamera(azDeg: number, elDeg: number, showTable: boolean) {
  const az = azDeg * DEG;
  const el = elDeg * DEG;
  const dist = showTable ? 1680.0 : 1050.0;
  const target: Vec3 = showTable ? [0, 365.0, -6.0] : [0, 62.0, -8.0];

  const pos: Vec3 = [
    target[0] + dist * Math.cos(el) * Math.sin(az),
    target[1] + dist * Math.sin(el),
    target[2] + dist * Math.cos(el) * Math.cos(az),
  ];

  const forward = vNorm(vSub(target, pos));
  const worldUp: Vec3 = [0, 1, 0];
  const right = vNorm(vCross(forward, worldUp));
  const up = vCross(right, forward);
  const focal = dist;

  const projectRaw = (p: Vec3): Vec3 => {
    const rel = vSub(p, pos);
    const x = vDot(rel, right);
    const y = vDot(rel, up);
    const z = vDot(rel, forward);
    const s = focal / Math.max(50.0, z);
    return [x * s, y * s, z];
  };

  const isFacing = (point: Vec3, normal: Vec3): boolean =>
    vDot(normal, vSub(pos, point)) > 1e-4;

  const depthOf = (p: Vec3): number => vDot(vSub(p, pos), forward);

  return { pos, forward, right, up, projectRaw, isFacing, depthOf };
}

function polyPath(pts2d: readonly Vec2[]): string {
  if (pts2d.length < 2) return '';
  let d = `M${fmt(pts2d[0][0])} ${fmt(pts2d[0][1])}`;
  for (let i = 1; i < pts2d.length; i += 1) {
    d += `L${fmt(pts2d[i][0])} ${fmt(pts2d[i][1])}`;
  }
  return `${d}Z`;
}

function openPolyPath(pts2d: readonly Vec2[]): string {
  if (pts2d.length < 2) return '';
  let d = `M${fmt(pts2d[0][0])} ${fmt(pts2d[0][1])}`;
  for (let i = 1; i < pts2d.length; i += 1) {
    d += `L${fmt(pts2d[i][0])} ${fmt(pts2d[i][1])}`;
  }
  return d;
}

function segPath(a2: Vec2, b2: Vec2): string {
  return `M${fmt(a2[0])} ${fmt(a2[1])}L${fmt(b2[0])} ${fmt(b2[1])}`;
}

function projectLaptopScene(
  azimuthDeg: number,
  elevationDeg: number,
  lidAngleDeg: number,
  showTable: boolean
): ProjectedLaptopScene {
  const yOffset = showTable ? TABLE_DIM.HEIGHT : 0;
  const activeBaseSolid = showTable ? BASE_SOLID_ON_TABLE : BASE_SOLID;
  const activeHingeL = showTable ? HINGE_L_ON_TABLE : HINGE_L;
  const activeHingeR = showTable ? HINGE_R_ON_TABLE : HINGE_R;
  const basis = getLidBasis(lidAngleDeg, yOffset);
  const lidSolid = buildLidSolid(basis);
  const cam = makeCamera(azimuthDeg, elevationDeg, showTable);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const scanVerts = (arr: readonly Vec3[]) => {
    for (const p of arr) {
      const pr = cam.projectRaw(p);
      if (pr[0] < minX) minX = pr[0];
      if (pr[0] > maxX) maxX = pr[0];
      if (pr[1] < minY) minY = pr[1];
      if (pr[1] > maxY) maxY = pr[1];
    }
  };
  if (showTable) {
    scanVerts(TABLE_GEOMETRY.boundsVerts);
  }
  scanVerts(activeBaseSolid.verts);
  scanVerts(lidSolid.verts);
  scanVerts(activeHingeL.verts);
  scanVerts(activeHingeR.verts);

  const spanX = Math.max(1e-3, maxX - minX);
  const spanY = Math.max(1e-3, maxY - minY);
  const viewBoxWidth = TARGET_VIEWBOX_WIDTH;
  const scale = (viewBoxWidth - VIEWBOX_PAD * 2) / spanX;
  const viewBoxHeight = Math.ceil(spanY * scale + VIEWBOX_PAD * 2);
  const midX = (minX + maxX) * 0.5;
  const midY = (minY + maxY) * 0.5;

  const proj = (p: Vec3): Vec2 => {
    const r = cam.projectRaw(p);
    return [
      viewBoxWidth * 0.5 + (r[0] - midX) * scale,
      viewBoxHeight * 0.5 - (r[1] - midY) * scale,
    ];
  };

  const projectNormalized = (p: Vec3): NormalizedPoint2D => {
    const r = cam.projectRaw(p);
    const px = viewBoxWidth * 0.5 + (r[0] - midX) * scale;
    const py = viewBoxHeight * 0.5 - (r[1] - midY) * scale;
    return {
      x: Number((px / viewBoxWidth).toFixed(5)),
      y: Number((py / viewBoxHeight).toFixed(5)),
    };
  };

  // True 3D points on the top surface of the QWERTY / home-row keys (above tabletop & palmrest)
  const yKeyTop = DIM.Y_DECK + yOffset + 1.37;
  const keyboardTargets: ProjectedKeyboardTargets = {
    left: projectNormalized([-62, yKeyTop, -22]),
    right: projectNormalized([26, yKeyTop, -20]),
    viewBoxWidth,
    viewBoxHeight,
  };

  const projectConvexSolid = (solid: ConvexSolid): ProjectedSolidPaths => {
    const p2 = solid.verts.map(proj);
    const vis = solid.faces.map((f) => cam.isFacing(f.center, f.normal));

    const occludePaths: string[] = [];
    for (let i = 0; i < solid.faces.length; i += 1) {
      if (!vis[i]) continue;
      occludePaths.push(polyPath(solid.faces[i].idx.map((id) => p2[id])));
    }

    const sil: string[] = [];
    const crease: string[] = [];
    const detail: string[] = [];

    for (const e of solid.edges) {
      const v1 = vis[e.f1.id];
      const v2 = e.f2 ? vis[e.f2.id] : false;
      const cosAng = e.f2 ? vDot(e.f1.normal, e.f2.normal) : -1;
      const isSharp = e.forceCrease || (!e.suppressCrease && cosAng < 0.87);

      if (v1 !== v2) {
        sil.push(segPath(p2[e.a], p2[e.b]));
      } else if (v1 && v2 && isSharp) {
        (e.weight === 'detail' ? detail : crease).push(segPath(p2[e.a], p2[e.b]));
      }
    }

    return {
      occlude: occludePaths.join(''),
      detail: detail.join(''),
      crease: crease.join(''),
      sil: sil.join(''),
    };
  };

  const projectTableMesh = (mesh: TableRenderMesh): ProjectedTableItem => {
    const p2 = mesh.verts.map(proj);

    if (mesh.kind === 'leg') {
      const vis = mesh.faces.map((f) => cam.isFacing(f.center, f.normal));
      const occ: string[] = [];
      for (let i = 0; i < mesh.faces.length; i += 1) {
        if (!vis[i]) continue;
        occ.push(polyPath(mesh.faces[i].idx.map((id) => p2[id])));
      }

      const sil: string[] = [];
      const crease: string[] = [];
      for (const e of mesh.edges) {
        const v1 = vis[e.f1];
        const v2 = vis[e.f2];
        if (v1 !== v2) {
          sil.push(segPath(p2[e.a], p2[e.b]));
        } else if (v1 && v2 && e.isCurve) {
          crease.push(segPath(p2[e.a], p2[e.b]));
        }
      }

      return {
        id: mesh.id,
        steps: [{ occlude: occ.join(''), crease: crease.join(''), sil: sil.join('') }],
      };
    }

    // Solid of revolution (tabletop, upper turned column, lower hub) with band-by-band HLR
    const R = mesh.profile.length;
    const S = mesh.radSegs;
    const numBands = mesh.bands.length;
    const visBand = mesh.bands.map((band) =>
      band.quads.map((q) => cam.isFacing(q.center, q.normal))
    );
    const visBot = mesh.botCap ? cam.isFacing(mesh.botCap.center, mesh.botCap.normal) : false;
    const visTop = mesh.topCap ? cam.isFacing(mesh.topCap.center, mesh.topCap.normal) : false;

    const order = mesh.bands
      .map((band, bi) => ({
        bi,
        dist: vLen(vSub(band.center, cam.pos)),
      }))
      .sort((a, b) => b.dist - a.dist)
      .map((o) => o.bi);

    const drawRank = new Array<number>(numBands);
    order.forEach((bi, rank) => {
      drawRank[bi] = rank;
    });

    const ringOwners: number[][] = Array.from({ length: numBands }, () => []);
    for (let r = 0; r < R; r += 1) {
      let owner: number;
      if (r === 0) owner = 0;
      else if (r === R - 1) owner = numBands - 1;
      else owner = drawRank[r] >= drawRank[r - 1] ? r : r - 1;
      ringOwners[owner].push(r);
    }

    const steps: ProjectedTableDrawStep[] = [];
    const pushCap = (cap: TableFace | null, isVis: boolean) => {
      if (!cap || !isVis) return;
      steps.push({
        occlude: polyPath(cap.idx.map((id) => p2[id])),
        crease: '',
        sil: '',
        isCap: true,
      });
    };

    const botFirst =
      mesh.botCap !== null &&
      vLen(vSub(mesh.botCap.center, cam.pos)) >= vLen(vSub(mesh.bands[0].center, cam.pos));
    const topFirst =
      mesh.topCap !== null &&
      vLen(vSub(mesh.topCap.center, cam.pos)) >=
        vLen(vSub(mesh.bands[numBands - 1].center, cam.pos));

    if (botFirst) pushCap(mesh.botCap, visBot);
    if (topFirst) pushCap(mesh.topCap, visTop);

    for (const bi of order) {
      const band = mesh.bands[bi];
      const vb = visBand[bi];

      const occ: string[] = [];
      for (let i = 0; i < S; i += 1) {
        if (!vb[i]) continue;
        occ.push(polyPath(band.quads[i].idx.map((id) => p2[id])));
      }
      if (occ.length > 0) {
        steps.push({ occlude: occ.join(''), crease: '', sil: '' });
      }

      if (bi === 0 && !botFirst) pushCap(mesh.botCap, visBot);
      if (bi === numBands - 1 && !topFirst) pushCap(mesh.topCap, visTop);

      const sil: string[] = [];
      const crease: string[] = [];

      // Vertical edges: draw ONLY real left/right silhouettes (zero vertical striping)
      for (let i = 0; i < S; i += 1) {
        const prev = (i - 1 + S) % S;
        if (vb[prev] !== vb[i]) {
          sil.push(segPath(p2[bi * S + i], p2[(bi + 1) * S + i]));
        }
      }

      // Horizontal rings owned by this band
      for (const r of ringOwners[bi]) {
        const sharp = mesh.profile[r][2];
        for (let i = 0; i < S; i += 1) {
          const j = (i + 1) % S;
          const idA = r * S + i;
          const idB = r * S + j;
          const v1 = r > 0 ? visBand[r - 1][i] : visBot;
          const v2 = r < numBands ? visBand[r][i] : visTop;

          if (v1 !== v2) {
            sil.push(segPath(p2[idA], p2[idB]));
          } else if (v1 && v2 && sharp) {
            crease.push(segPath(p2[idA], p2[idB]));
          }
        }
      }

      if (crease.length > 0 || sil.length > 0) {
        steps.push({ occlude: '', crease: crease.join(''), sil: sil.join('') });
      }
    }

    return { id: mesh.id, steps };
  };

  // Top deck details + 87 extruded 3D ABNT2 keys
  const topFine: string[] = [];
  const topDetail: string[] = [];
  const keys: ProjectedKeyPaths[] = [];

  if (cam.isFacing([0, DIM.Y_DECK + yOffset, 0], [0, 1, 0])) {
    const y = DIM.Y_DECK + yOffset + 0.02;
    const pushClosed = (pts3: Vec3[], target: string[]) => {
      target.push(polyPath(pts3.map(proj)));
    };
    const pushSeg = (a3: Vec3, b3: Vec3, target: string[]) => {
      target.push(segPath(proj(a3), proj(b3)));
    };

    const spkOutline = makeRoundedRect2D(-104, -95.5, 104, -89.5, 2.5, 3).map(
      ([x, z]): Vec3 => [x, y, z]
    );
    pushClosed(spkOutline, topFine);
    for (let sx = -98; sx <= 98; sx += 5.0) {
      pushSeg([sx, y, -94.0], [sx, y, -91.0], topFine);
    }

    const pwrBtn = makeRoundedRect2D(132, -95.0, 146, -89.5, 2.6, 4).map(
      ([x, z]): Vec3 => [x, y, z]
    );
    pushClosed(pwrBtn, topDetail);
    const pwrLed = makeCircle2D(139, -92.25, 1.1, 10).map(([x, z]): Vec3 => [x, y, z]);
    pushClosed(pwrLed, topFine);

    const kbRecess = makeRoundedRect2D(-147.2, -77.5, 147.2, 29.8, 3.0, 4).map(
      ([x, z]): Vec3 => [x, y, z]
    );
    pushClosed(kbRecess, topDetail);

    const tpMain = makeRoundedRect2D(-64.0, 42.0, 28.0, 93.0, 2.8, 4).map(
      ([x, z]): Vec3 => [x, y, z]
    );
    pushClosed(tpMain, topDetail);
    const tpBtnL = makeRoundedRect2D(-64.0, 94.8, -19.0, 107.2, 2.2, 3).map(
      ([x, z]): Vec3 => [x, y, z]
    );
    const tpBtnR = makeRoundedRect2D(-17.0, 94.8, 28.0, 107.2, 2.2, 3).map(
      ([x, z]): Vec3 => [x, y, z]
    );
    pushClosed(tpBtnL, topDetail);
    pushClosed(tpBtnR, topDetail);

    const sortedKeys = KEYBOARD_KEYS.map((k) => ({
      k,
      depth: cam.depthOf([k.cx, y + k.h * 0.5, k.cz]),
    })).sort((a, b) => b.depth - a.depth);

    for (const { k } of sortedKeys) {
      const n = k.poly2D.length;
      const bot3 = k.poly2D.map(([x, z]): Vec3 => [x, y, z]);
      const top3 = k.poly2D.map(([x, z]): Vec3 => [x, y + k.h, z]);
      const bot2 = bot3.map(proj);
      const top2 = top3.map(proj);

      const wallPaths: string[] = [];
      for (let i = 0; i < n; i += 1) {
        const j = (i + 1) % n;
        const a = bot3[i];
        const b = bot3[j];
        const dx = b[0] - a[0];
        const dz = b[2] - a[2];
        const wn = vNorm([dz, 0, -dx]);
        const wc: Vec3 = [(a[0] + b[0]) * 0.5, y + k.h * 0.5, (a[2] + b[2]) * 0.5];
        if (cam.isFacing(wc, wn)) {
          wallPaths.push(polyPath([bot2[i], bot2[j], top2[j], top2[i]]));
        }
      }

      keys.push({
        walls: wallPaths.join(''),
        top: polyPath(top2),
      });
    }
  }

  // Bottom details (rendered only if bottom is visible)
  const bottomFine: string[] = [];
  const bottomMed: string[] = [];
  const feet: ProjectedKeyPaths[] = [];

  if (cam.isFacing([0, DIM.Y_BOT + yOffset, 0], [0, -1, 0])) {
    const y = DIM.Y_BOT + yOffset - 0.02;
    const pushClosed = (pts2: Vec2[], target: string[]) => {
      target.push(polyPath(pts2.map(([x, z]) => proj([x, y, z]))));
    };
    const pushOpen = (pts2: Vec2[], target: string[]) => {
      target.push(openPolyPath(pts2.map(([x, z]) => proj([x, y, z]))));
    };

    pushOpen(
      [
        [116, -111], [116, -64], [70, -64], [70, -60],
        [-46, -60], [-46, -64], [-88, -64], [-88, -111],
      ],
      bottomMed
    );
    pushOpen([[144, -111], [144, -55], [-142, -55], [-142, -111]], bottomFine);
    pushClosed(makeRoundedRect2D(76, -64, 108, -56.5, 1.5, 2), bottomFine);
    pushClosed(makeRoundedRect2D(-82, -64, -50, -56.5, 1.5, 2), bottomFine);
    pushClosed(makeRoundedRect2D(101, -62.8, 106.5, -57.7, 0.8, 2), bottomMed);
    pushClosed(makeRoundedRect2D(-80.5, -62.8, -75, -57.7, 0.8, 2), bottomMed);
    pushOpen([[158, -36], [144, -36], [144, 72], [158, 72]], bottomMed);

    for (let z = -64; z <= 10; z += 3.5) {
      const xEnd = z < -54 || z > 2 ? -149 : -144;
      pushOpen([[-157.5, z], [xEnd, z]], bottomFine);
    }

    pushClosed(makeRoundedRect2D(-122, -36, -56, 4, 2.0, 2), bottomFine);
    pushClosed(makeRoundedRect2D(-122, 20, -54, 32, 1.5, 2), bottomFine);
    for (let x = -119.5; x <= -56.5; x += 3.2) {
      pushOpen([[x, 21.2], [x, 30.8]], bottomFine);
    }
    pushClosed(makeRoundedRect2D(-106, 54, -54, 66, 1.5, 2), bottomFine);
    for (let x = -103.5; x <= -56.5; x += 3.2) {
      pushOpen([[x, 55.2], [x, 64.8]], bottomFine);
    }

    const screws: readonly Vec2[] = [
      [152, -104], [-152, -104], [-98, -100],
      [145, -52], [-4, -52], [-150, 22], [28, 18],
      [150, 72], [58, 72], [-54, 72], [-150, 72],
    ];
    for (const [sx, sz] of screws) {
      pushClosed(makeCircle2D(sx, sz, 2.3, 12), bottomMed);
      pushClosed(makeCircle2D(sx, sz, 0.9, 8), bottomFine);
    }

    const sortedFeet = RUBBER_FEET.map((f) => ({
      f,
      depth: cam.depthOf([(f.x0 + f.x1) * 0.5, 1.2 + yOffset, (f.z0 + f.z1) * 0.5]),
    })).sort((a, b) => b.depth - a.depth);

    for (const { f } of sortedFeet) {
      const ring2D = makeRoundedRect2D(f.x0, f.z0, f.x1, f.z1, f.r, 3);
      const top2 = ring2D.map(([x, z]) => proj([x, DIM.Y_BOT + yOffset, z]));
      const bot2 = ring2D.map(([x, z]) => proj([x, DIM.Y_BOT + yOffset - 1.6, z]));
      const walls: string[] = [];
      for (let i = 0; i < ring2D.length; i += 1) {
        const j = (i + 1) % ring2D.length;
        walls.push(polyPath([top2[i], top2[j], bot2[j], bot2[i]]));
      }
      feet.push({ walls: walls.join(''), top: polyPath(bot2) });
    }
  }

  // Side ports, front LEDs, SD reader, rear battery seams
  const sideFine: string[] = [];
  const sideMed: string[] = [];
  const pushClosed3 = (pts3: Vec3[], target: string[]) => {
    target.push(polyPath(pts3.map(proj)));
  };
  const pushOpen3 = (pts3: Vec3[], target: string[]) => {
    target.push(openPolyPath(pts3.map(proj)));
  };

  // Left side (x = -168): DC-In, RJ-45, Exhaust, VGA, HDMI, USB 3.0, P2
  if (cam.isFacing([-DIM.HW, 14.5 + yOffset, 0], [-1, 0, 0])) {
    const x = -DIM.HW - 0.03;
    const mapL = (z: number, y: number): Vec3 => [x, y + yOffset, z];

    pushClosed3(makeCircle2D(-98, 14.5, 2.7, 14).map(([z, y]) => mapL(z, y)), sideMed);
    pushClosed3(makeCircle2D(-98, 14.5, 1.0, 10).map(([z, y]) => mapL(z, y)), sideFine);

    pushClosed3(
      [
        [-88, 11.4], [-73, 11.4], [-73, 16.5], [-76.5, 16.5],
        [-76.5, 17.8], [-84.5, 17.8], [-84.5, 16.5], [-88, 16.5],
      ].map(([z, y]) => mapL(z, y)),
      sideMed
    );

    pushClosed3(makeRoundedRect2D(-64, 11.4, -14, 17.4, 1.2, 2).map(([z, y]) => mapL(z, y)), sideFine);
    for (let z = -61; z <= -17; z += 3.4) {
      pushOpen3([mapL(z, 11.8), mapL(z, 17.0)], sideFine);
    }

    pushClosed3(
      [[-3, 17.3], [19, 17.3], [17.4, 11.7], [-1.4, 11.7]].map(([z, y]) => mapL(z, y)),
      sideMed
    );
    pushClosed3(makeCircle2D(-6.2, 14.5, 1.2, 10).map(([z, y]) => mapL(z, y)), sideFine);
    pushClosed3(makeCircle2D(22.2, 14.5, 1.2, 10).map(([z, y]) => mapL(z, y)), sideFine);

    pushClosed3(
      [[29, 16.6], [43, 16.6], [43, 13.7], [41.2, 12.2], [30.8, 12.2], [29, 13.7]].map(
        ([z, y]) => mapL(z, y)
      ),
      sideMed
    );
    pushOpen3([mapL(31.2, 14.5), mapL(40.8, 14.5)], sideFine);

    pushClosed3(makeRoundedRect2D(50, 12.1, 63.5, 17.1, 0.6, 2).map(([z, y]) => mapL(z, y)), sideMed);
    pushClosed3(makeRoundedRect2D(51.4, 15.0, 62.1, 16.3, 0.3, 1).map(([z, y]) => mapL(z, y)), sideFine);

    pushClosed3(makeCircle2D(73, 15.2, 2.0, 12).map(([z, y]) => mapL(z, y)), sideMed);
    pushClosed3(makeCircle2D(73, 15.2, 0.8, 8).map(([z, y]) => mapL(z, y)), sideFine);
  }

  // Right side (x = +168): Kensington, 2x USB 2.0, DVD-RW
  if (cam.isFacing([DIM.HW, 14.5 + yOffset, 0], [1, 0, 0])) {
    const x = DIM.HW + 0.03;
    const mapR = (z: number, y: number): Vec3 => [x, y + yOffset, z];

    pushClosed3(makeRoundedRect2D(-103, 13.1, -96, 16.1, 1.3, 3).map(([z, y]) => mapR(z, y)), sideMed);
    for (const z0 of [-86, -65]) {
      pushClosed3(makeRoundedRect2D(z0, 12.1, z0 + 13.5, 17.1, 0.6, 2).map(([z, y]) => mapR(z, y)), sideMed);
      pushClosed3(makeRoundedRect2D(z0 + 1.4, 15.0, z0 + 12.1, 16.3, 0.3, 1).map(([z, y]) => mapR(z, y)), sideFine);
    }

    const oddYBot = (z: number) => {
      const t = Math.max(0, Math.min(1, (z - DIM.Z_TAPER) / (DIM.HD - DIM.Z_TAPER)));
      return DIM.Y_SEAM_REAR + (DIM.Y_SEAM_FRONT - DIM.Y_SEAM_REAR) * t + 0.4;
    };
    pushClosed3(
      [
        mapR(-38, 17.6),
        mapR(82, 17.6),
        mapR(82, oddYBot(82)),
        mapR(65, oddYBot(65)),
        mapR(-38, oddYBot(-38)),
      ],
      sideMed
    );
    pushClosed3(makeRoundedRect2D(26, 13.2, 40, 15.6, 0.8, 2).map(([z, y]) => mapR(z, y)), sideFine);
    pushClosed3(makeCircle2D(19, 14.4, 0.7, 8).map(([z, y]) => mapR(z, y)), sideFine);
    pushClosed3(makeCircle2D(46, 14.4, 0.6, 8).map(([z, y]) => mapR(z, y)), sideFine);
  }

  // Front LEDs & SD slot
  if (cam.isFacing([0, 16.5 + yOffset, DIM.HD], [0, 0, 1])) {
    const z = DIM.HD + 0.03;
    pushClosed3(
      makeCircle2D(-68, 16.5, 0.85, 8).map(([x, y]): Vec3 => [x, y + yOffset, z]),
      sideFine
    );
    pushClosed3(
      makeCircle2D(-59, 16.5, 0.85, 8).map(([x, y]): Vec3 => [x, y + yOffset, z]),
      sideFine
    );
  }

  const wedgeN = vNorm([0, -(DIM.HD - DIM.Z_BOT_FRONT), DIM.Y_SEAM_FRONT - DIM.Y_BOT]);
  if (cam.isFacing([-96, 11.5 + yOffset, 108], wedgeN)) {
    const mapWedge = (x: number, t: number): Vec3 => [
      x,
      DIM.Y_BOT + yOffset + (DIM.Y_SEAM_FRONT - DIM.Y_BOT) * t - 0.04,
      DIM.Z_BOT_FRONT + (DIM.HD - DIM.Z_BOT_FRONT) * t + 0.04,
    ];
    pushClosed3(
      [mapWedge(-112, 0.68), mapWedge(-82, 0.68), mapWedge(-82, 0.9), mapWedge(-112, 0.9)],
      sideMed
    );
  }

  if (cam.isFacing([0, 12.0 + yOffset, -DIM.HD], [0, 0, -1])) {
    const z = -DIM.HD - 0.03;
    for (const bx of [-88, 116]) {
      pushOpen3(
        [
          [bx, DIM.Y_SEAM_REAR + yOffset, z],
          [bx, DIM.Y_WALL_TOP + yOffset, z],
        ],
        sideMed
      );
    }
  }

  // Lid details & projected 14" 16:9 screen quad
  const lidFine: string[] = [];
  const lidMed: string[] = [];
  const lidLogo: string[] = [];
  let screenVisible = false;
  let screenQuad: ScreenQuad2D | null = null;
  let screenQuadPoints = '';
  let codeViewportQuadPoints = '';
  let headerQuadPoints = '';
  let headerBorderLine: readonly [Vec2, Vec2] | null = null;

  const frontCenter = basis.toWorld(0, DIM.LID_H * 0.5, DIM.LID_T_FRONT);
  if (cam.isFacing(frontCenter, basis.frontNormal)) {
    screenVisible = true;
    const t = DIM.LID_T_FRONT - 0.03;
    const sw = DIM.SCREEN_W * 0.5;
    const sv0 = DIM.SCREEN_V0;
    const sv1 = sv0 + DIM.SCREEN_H;

    const tl = proj(basis.toWorld(-sw, sv1, t));
    const tr = proj(basis.toWorld(sw, sv1, t));
    const br = proj(basis.toWorld(sw, sv0, t));
    const bl = proj(basis.toWorld(-sw, sv0, t));

    screenQuad = { tl, tr, br, bl };
    screenQuadPoints = `${fmt(tl[0])},${fmt(tl[1])} ${fmt(tr[0])},${fmt(tr[1])} ${fmt(br[0])},${fmt(br[1])} ${fmt(bl[0])},${fmt(bl[1])}`;

    const vHeader = SCREEN_HEADER_H / SCREEN_VIRTUAL_H;
    const hdrL = lerpVec2(tl, bl, vHeader);
    const hdrR = lerpVec2(tr, br, vHeader);
    headerQuadPoints = `${fmt(tl[0])},${fmt(tl[1])} ${fmt(tr[0])},${fmt(tr[1])} ${fmt(hdrR[0])},${fmt(hdrR[1])} ${fmt(hdrL[0])},${fmt(hdrL[1])}`;
    headerBorderLine = [hdrL, hdrR];

    const vCodeTop = (SCREEN_HEADER_H + 1) / SCREEN_VIRTUAL_H;
    const vCodeBot = (SCREEN_VIRTUAL_H - 1) / SCREEN_VIRTUAL_H;
    const codeTL = lerpVec2(tl, bl, vCodeTop);
    const codeTR = lerpVec2(tr, br, vCodeTop);
    const codeBR = lerpVec2(tr, br, vCodeBot);
    const codeBL = lerpVec2(tl, bl, vCodeBot);
    codeViewportQuadPoints = `${fmt(codeTL[0])},${fmt(codeTL[1])} ${fmt(codeTR[0])},${fmt(codeTR[1])} ${fmt(codeBR[0])},${fmt(codeBR[1])} ${fmt(codeBL[0])},${fmt(codeBL[1])}`;

    pushClosed3(
      [
        basis.toWorld(-sw, sv0, t),
        basis.toWorld(sw, sv0, t),
        basis.toWorld(sw, sv1, t),
        basis.toWorld(-sw, sv1, t),
      ],
      lidMed
    );

    pushClosed3(
      [
        basis.toWorld(-sw - 2.2, sv0 - 2.2, t),
        basis.toWorld(sw + 2.2, sv0 - 2.2, t),
        basis.toWorld(sw + 2.2, sv1 + 2.2, t),
        basis.toWorld(-sw - 2.2, sv1 + 2.2, t),
      ],
      lidFine
    );

    const camV = sv1 + (DIM.LID_H - sv1) * 0.52;
    pushClosed3(makeCircle2D(0, camV, 3.0, 14).map(([lx, lv]) => basis.toWorld(lx, lv, t)), lidMed);
    pushClosed3(makeCircle2D(0, camV, 1.3, 10).map(([lx, lv]) => basis.toWorld(lx, lv, t)), lidFine);
    pushClosed3(makeCircle2D(8.5, camV, 0.85, 8).map(([lx, lv]) => basis.toWorld(lx, lv, t)), lidFine);
    pushClosed3(makeCircle2D(-9.5, camV, 0.7, 8).map(([lx, lv]) => basis.toWorld(lx, lv, t)), lidFine);

    for (const sx of [-138, 138]) {
      pushClosed3(
        makeRoundedRect2D(sx - 5.5, DIM.LID_H - 9.5, sx + 5.5, DIM.LID_H - 6.8, 1.2, 2).map(
          ([lx, lv]) => basis.toWorld(lx, lv, t)
        ),
        lidFine
      );
      pushClosed3(makeCircle2D(sx, 14.0, 1.4, 8).map(([lx, lv]) => basis.toWorld(lx, lv, t)), lidFine);
    }

    const frontLogo = buildWordmarkPolylines(
      'SAMSUNG',
      (u, v) => basis.toWorld(-21.0 + u, 12.2 + v, t),
      42.0,
      5.0
    );
    for (const poly of frontLogo) pushOpen3(poly, lidLogo);
  }

  const backCenter = basis.toWorld(0, DIM.LID_H * 0.5, DIM.LID_T_BACK);
  if (cam.isFacing(backCenter, basis.backNormal)) {
    const t = DIM.LID_T_BACK + 0.04;
    const backLogo = buildWordmarkPolylines(
      'SAMSUNG',
      (u, v) => basis.toWorld(126.0 - u, 110.0 + v, t),
      74.0,
      10.5
    );
    for (const poly of backLogo) pushOpen3(poly, lidLogo);
  }

  // Exact BSP hinge order
  const dL = cam.depthOf(activeHingeL.centroid);
  const dR = cam.depthOf(activeHingeR.centroid);
  const hinges =
    dL > dR
      ? [projectConvexSolid(activeHingeL), projectConvexSolid(activeHingeR)]
      : [projectConvexSolid(activeHingeR), projectConvexSolid(activeHingeL)];

  const cameraAboveDeck = cam.pos[1] >= yOffset + 19.75;
  const rearClosed = lidAngleDeg < 20 && cam.pos[2] < DIM.HINGE_Z;

  // Unified HLR sorting across table + laptop by vertical height bands (yMin/yMax) and camera distance
  let orderedLayers: ProjectedSceneLayer[];
  if (showTable) {
    let laptopYMax = yOffset + DIM.Y_DECK;
    for (const v of lidSolid.verts) {
      if (v[1] > laptopYMax) laptopYMax = v[1];
    }

    interface SortableSceneEntry {
      yMin: number;
      yMax: number;
      sortPoint: Vec3;
      layer: ProjectedSceneLayer;
    }

    const entries: SortableSceneEntry[] = [
      ...TABLE_GEOMETRY.items.map((mesh) => ({
        yMin: mesh.yMin,
        yMax: mesh.yMax,
        sortPoint: mesh.sortPoint,
        layer: { kind: 'table' as const, item: projectTableMesh(mesh) },
      })),
      {
        yMin: yOffset,
        yMax: laptopYMax,
        sortPoint: [0, (yOffset + laptopYMax) * 0.5, -10],
        layer: { kind: 'laptop' as const },
      },
    ];

    entries.sort((a, b) => {
      if (a.yMax <= b.yMin + 1e-3) {
        const sepY = (a.yMax + b.yMin) * 0.5;
        return cam.pos[1] >= sepY ? -1 : 1;
      }
      if (b.yMax <= a.yMin + 1e-3) {
        const sepY = (b.yMax + a.yMin) * 0.5;
        return cam.pos[1] >= sepY ? 1 : -1;
      }
      const distA = vLen(vSub(a.sortPoint, cam.pos));
      const distB = vLen(vSub(b.sortPoint, cam.pos));
      return distB - distA;
    });

    orderedLayers = entries.map((entry) => entry.layer);
  } else {
    orderedLayers = [{ kind: 'laptop' }];
  }

  return {
    viewBoxWidth,
    viewBoxHeight,
    cameraAboveDeck,
    rearClosed,
    orderedLayers,
    baseSolid: projectConvexSolid(activeBaseSolid),
    topDeckFine: topFine.join(''),
    topDeckDetail: topDetail.join(''),
    keys,
    bottomFine: bottomFine.join(''),
    bottomMed: bottomMed.join(''),
    feet,
    sideFine: sideFine.join(''),
    sideMed: sideMed.join(''),
    hinges,
    lidSolid: projectConvexSolid(lidSolid),
    lidFine: lidFine.join(''),
    lidMed: lidMed.join(''),
    lidLogo: lidLogo.join(''),
    screenVisible,
    screenQuad,
    screenQuadPoints,
    codeViewportQuadPoints,
    headerQuadPoints,
    headerBorderLine,
    keyboardTargets,
  };
}

interface CodeToken {
  text: string;
  tone: 'comment' | 'keyword' | 'string' | 'normal';
}

const TS_KEYWORD_REGEX =
  /^(export|interface|type|const|let|function|return|for|if|else|of|readonly|new|true|false)$/;

function tokenizeCodeLine(line: string): CodeToken[] {
  const trimmed = line.trimStart();
  if (trimmed.startsWith('//')) {
    return [{ text: line, tone: 'comment' }];
  }

  const tokens: CodeToken[] = [];
  const matcher = /("[^"]*"|'[^']*')|\b([A-Za-z_][A-Za-z0-9_]*)\b|([^"'A-Za-z_]+)/g;
  let match: RegExpExecArray | null = matcher.exec(line);
  while (match !== null) {
    if (match[1] !== undefined) {
      tokens.push({ text: match[1], tone: 'string' });
    } else if (match[2] !== undefined) {
      tokens.push({
        text: match[2],
        tone: TS_KEYWORD_REGEX.test(match[2]) ? 'keyword' : 'normal',
      });
    } else if (match[3] !== undefined) {
      tokens.push({ text: match[3], tone: 'normal' });
    }
    match = matcher.exec(line);
  }
  return tokens;
}

function getTokenFill(tone: CodeToken['tone']): string {
  switch (tone) {
    case 'keyword':
      return 'var(--theme-accent)';
    case 'comment':
    case 'string':
      return 'var(--theme-text-secondary)';
    case 'normal':
    default:
      return 'var(--theme-text-primary)';
  }
}

const SolidSvgGroup: React.FC<{ solid: ProjectedSolidPaths }> = ({ solid }) => (
  <>
    {solid.occlude && (
      <path
        d={solid.occlude}
        strokeWidth="0.45"
        strokeLinejoin="round"
        style={{
          fill: 'var(--theme-surface)',
          stroke: 'var(--theme-surface)',
        }}
      />
    )}
    {solid.detail && (
      <path
        d={solid.detail}
        fill="none"
        strokeWidth="0.65"
        strokeLinecap="round"
        strokeOpacity="0.68"
        style={{ stroke: 'var(--theme-text-secondary)' }}
      />
    )}
    {solid.crease && (
      <path
        d={solid.crease}
        fill="none"
        strokeWidth="0.98"
        strokeLinecap="round"
        strokeOpacity="0.86"
        style={{ stroke: 'var(--theme-text-primary)' }}
      />
    )}
    {solid.sil && (
      <path
        d={solid.sil}
        fill="none"
        strokeWidth="1.52"
        strokeLinecap="round"
        style={{ stroke: 'var(--theme-text-primary)' }}
      />
    )}
  </>
);

const TableItemSvgGroup: React.FC<{ item: ProjectedTableItem }> = ({ item }) => (
  <g data-layer="table" data-table-part={item.id}>
    {item.steps.map((step, idx) => (
      <React.Fragment key={`${item.id}-${idx}`}>
        {step.occlude && (
          <path
            d={step.occlude}
            strokeWidth="0.45"
            strokeLinejoin="round"
            style={{
              fill: 'var(--theme-surface)',
              stroke: step.isCap ? 'var(--theme-border)' : 'var(--theme-surface)',
              strokeOpacity: step.isCap ? 0.35 : 1,
            }}
          />
        )}
        {step.crease && (
          <path
            d={step.crease}
            fill="none"
            strokeWidth="0.92"
            strokeLinecap="round"
            strokeOpacity="0.82"
            style={{ stroke: 'var(--theme-text-primary)' }}
          />
        )}
        {step.sil && (
          <path
            d={step.sil}
            fill="none"
            strokeWidth="1.5"
            strokeLinecap="round"
            style={{ stroke: 'var(--theme-text-primary)' }}
          />
        )}
      </React.Fragment>
    ))}
  </g>
);

export const Np370e4kOutline3D: React.FC<Np370e4kOutline3DProps> = ({
  lines,
  fileName = 'studyMapGraph.ts',
  showCursor = true,
  isTyping = false,
  cursorLineIndex,
  cursorColIndex,
  prefersReducedMotion = false,
  showTable = true,
  azimuthDeg = 30,
  elevationDeg = 20,
  lidAngleDeg = 106,
  className = '',
  ariaLabel = 'Notebook Samsung NP370E4K sobre mesa redonda torneada em 3D exibindo o codigo do Mapa de Estudos',
}) => {
  const uniqueId = useId().replace(/:/g, '');
  const screenClipId = `np370-screen-clip-${uniqueId}`;
  const codeViewportClipId = `np370-code-viewport-${uniqueId}`;

  const scene = useMemo(
    () => projectLaptopScene(azimuthDeg, elevationDeg, lidAngleDeg, showTable),
    [azimuthDeg, elevationDeg, lidAngleDeg, showTable]
  );

  const effectiveCursorLine =
    typeof cursorLineIndex === 'number'
      ? Math.max(0, Math.min(Math.max(0, lines.length - 1), cursorLineIndex))
      : Math.max(0, lines.length - 1);
  const activeLineText = lines[effectiveCursorLine] ?? '';
  const effectiveCursorCol =
    typeof cursorColIndex === 'number'
      ? Math.max(0, Math.min(activeLineText.length, cursorColIndex))
      : activeLineText.length;

  const overflowLines = Math.max(0, lines.length - CODE_MAX_VISIBLE_LINES);
  const scrollY = overflowLines * CODE_LINE_HEIGHT;

  const renderBaseGroup = () => (
    <g data-layer="base">
      <SolidSvgGroup solid={scene.baseSolid} />
      {scene.topDeckFine && (
        <path
          d={scene.topDeckFine}
          fill="none"
          strokeWidth="0.52"
          strokeLinejoin="round"
          strokeOpacity="0.65"
          style={{ stroke: 'var(--theme-text-secondary)' }}
        />
      )}
      {scene.topDeckDetail && (
        <path
          d={scene.topDeckDetail}
          fill="none"
          strokeWidth="0.78"
          strokeLinejoin="round"
          strokeOpacity="0.82"
          style={{ stroke: 'var(--theme-text-secondary)' }}
        />
      )}
      {scene.keys.map((keyPaths, idx) => (
        <g key={`k-${idx}`}>
          {keyPaths.walls && (
            <path
              d={keyPaths.walls}
              strokeWidth="0.44"
              strokeLinejoin="round"
              strokeOpacity="0.85"
              style={{
                fill: 'var(--theme-surface)',
                stroke: 'var(--theme-border)',
              }}
            />
          )}
          <path
            d={keyPaths.top}
            strokeWidth="0.54"
            strokeLinejoin="round"
            strokeOpacity="0.75"
            style={{
              fill: 'var(--theme-surface)',
              stroke: 'var(--theme-text-secondary)',
            }}
          />
        </g>
      ))}
      {scene.bottomFine && (
        <path
          d={scene.bottomFine}
          fill="none"
          strokeWidth="0.55"
          strokeLinejoin="round"
          strokeOpacity="0.65"
          style={{ stroke: 'var(--theme-text-secondary)' }}
        />
      )}
      {scene.bottomMed && (
        <path
          d={scene.bottomMed}
          fill="none"
          strokeWidth="0.82"
          strokeLinejoin="round"
          strokeOpacity="0.85"
          style={{ stroke: 'var(--theme-text-primary)' }}
        />
      )}
      {scene.feet.map((foot, idx) => (
        <g key={`f-${idx}`}>
          <path
            d={foot.walls}
            strokeWidth="0.45"
            style={{
              fill: 'var(--theme-surface)',
              stroke: 'var(--theme-border)',
            }}
          />
          <path
            d={foot.top}
            strokeWidth="0.78"
            strokeLinejoin="round"
            style={{
              fill: 'var(--theme-surface)',
              stroke: 'var(--theme-text-secondary)',
            }}
          />
        </g>
      ))}
      {scene.sideFine && (
        <path
          d={scene.sideFine}
          fill="none"
          strokeWidth="0.55"
          strokeLinejoin="round"
          strokeOpacity="0.68"
          style={{ stroke: 'var(--theme-text-secondary)' }}
        />
      )}
      {scene.sideMed && (
        <path
          d={scene.sideMed}
          fill="none"
          strokeWidth="0.82"
          strokeLinejoin="round"
          strokeOpacity="0.85"
          style={{ stroke: 'var(--theme-text-primary)' }}
        />
      )}
    </g>
  );

  const renderHingesGroup = () => (
    <g data-layer="hinges">
      {scene.hinges.map((hinge, idx) => (
        <SolidSvgGroup key={`h-${idx}`} solid={hinge} />
      ))}
    </g>
  );

  const renderLidGroup = () => (
    <g data-layer="lid">
      <SolidSvgGroup solid={scene.lidSolid} />

      {/* Projected live Study Map code inside the 14" 16:9 screen polygon using true 4-corner perspective strips */}
      {scene.screenVisible && scene.screenQuad && (
        <g data-layer="screen-code" clipPath={`url(#${screenClipId})`}>
          <polygon
            points={scene.screenQuadPoints}
            style={{ fill: 'var(--theme-surface-subtle)' }}
          />
          {/* Minimal editor top tab bar in true 4-corner perspective */}
          <polygon
            points={scene.headerQuadPoints}
            style={{ fill: 'var(--theme-surface)' }}
          />
          {scene.headerBorderLine && (
            <line
              x1={fmt(scene.headerBorderLine[0][0])}
              y1={fmt(scene.headerBorderLine[0][1])}
              x2={fmt(scene.headerBorderLine[1][0])}
              y2={fmt(scene.headerBorderLine[1][1])}
              strokeWidth="0.65"
              style={{ stroke: 'var(--theme-border)' }}
            />
          )}
          <g
            data-screen-strip="header"
            transform={
              computeScreenStripMatrix(
                scene.screenQuad,
                11.2 / SCREEN_VIRTUAL_H,
                SCREEN_VIRTUAL_W,
                SCREEN_VIRTUAL_H
              ).transform
            }
          >
            <rect
              x="9"
              y="-5.2"
              width="4.5"
              height="4.5"
              rx="1"
              style={{ fill: 'var(--theme-accent)' }}
            />
            <text
              x="18"
              y="0"
              fontSize="7.4"
              fontWeight="600"
              style={{
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                fill: 'var(--theme-text-secondary)',
              }}
            >
              {fileName}
            </text>
          </g>

          {/* Clipped code viewport with per-line perspective matrices */}
          <g clipPath={`url(#${codeViewportClipId})`}>
            {(lines.length > 0 ? lines : ['']).map((line, lineIdx) => {
              const yPos = CODE_TOP_Y + lineIdx * CODE_LINE_HEIGHT - scrollY;
              if (
                yPos < SCREEN_HEADER_H - CODE_LINE_HEIGHT ||
                yPos > SCREEN_VIRTUAL_H + CODE_LINE_HEIGHT
              ) {
                return null;
              }
              const v = yPos / SCREEN_VIRTUAL_H;
              const strip = computeScreenStripMatrix(
                scene.screenQuad as ScreenQuad2D,
                v,
                SCREEN_VIRTUAL_W,
                SCREEN_VIRTUAL_H
              );
              const tokens = tokenizeCodeLine(line);
              const isCursorLine = showCursor && lineIdx === effectiveCursorLine;

              return (
                <g
                  key={`code-line-${lineIdx}`}
                  data-screen-strip={`line-${lineIdx}`}
                  transform={strip.transform}
                >
                  <text
                    x={CODE_GUTTER_X}
                    y={0}
                    textAnchor="end"
                    fontSize="6.2"
                    style={{
                      fontFamily:
                        'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                      fill: 'var(--theme-text-secondary)',
                      opacity: 0.48,
                    }}
                  >
                    {lineIdx + 1}
                  </text>
                  <text
                    x={CODE_START_X}
                    y={0}
                    fontSize={CODE_FONT_SIZE}
                    letterSpacing="-0.02em"
                    xmlSpace="preserve"
                    style={{
                      fontFamily:
                        'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                    }}
                  >
                    {tokens.map((tok, tokIdx) => (
                      <tspan
                        key={`t-${tokIdx}`}
                        style={{
                          fill: getTokenFill(tok.tone),
                          opacity: tok.tone === 'comment' ? 0.72 : 1,
                        }}
                      >
                        {tok.text}
                      </tspan>
                    ))}
                  </text>
                  {isCursorLine && (
                    <rect
                      data-screen-cursor="true"
                      x={CODE_START_X + effectiveCursorCol * CODE_CHAR_ADVANCE + 0.6}
                      y={-CODE_FONT_SIZE + 1.2}
                      width="3.8"
                      height={CODE_FONT_SIZE + 0.7}
                      rx="0.5"
                      className={!isTyping && !prefersReducedMotion ? 'animate-pulse' : undefined}
                      style={{ fill: 'var(--theme-accent)' }}
                    />
                  )}
                </g>
              );
            })}
          </g>
        </g>
      )}

      {scene.lidFine && (
        <path
          d={scene.lidFine}
          fill="none"
          strokeWidth="0.52"
          strokeLinejoin="round"
          strokeOpacity="0.65"
          style={{ stroke: 'var(--theme-border)' }}
        />
      )}
      {scene.lidMed && (
        <path
          d={scene.lidMed}
          fill="none"
          strokeWidth="0.88"
          strokeLinejoin="round"
          strokeOpacity="0.88"
          style={{ stroke: 'var(--theme-text-primary)' }}
        />
      )}
      {scene.lidLogo && (
        <path
          d={scene.lidLogo}
          fill="none"
          strokeWidth="0.92"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeOpacity="0.82"
          style={{ stroke: 'var(--theme-text-primary)' }}
        />
      )}
    </g>
  );

  const renderLaptopGroup = () => (
    <g data-layer="laptop">
      {scene.cameraAboveDeck ? (
        scene.rearClosed ? (
          <>
            {renderBaseGroup()}
            {renderLidGroup()}
            {renderHingesGroup()}
          </>
        ) : (
          <>
            {renderBaseGroup()}
            {renderHingesGroup()}
            {renderLidGroup()}
          </>
        )
      ) : (
        <>
          {renderLidGroup()}
          {renderHingesGroup()}
          {renderBaseGroup()}
        </>
      )}
    </g>
  );

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${scene.viewBoxWidth} ${scene.viewBoxHeight}`}
      className={`block w-full h-auto select-none ${className}`}
      role="img"
      aria-label={ariaLabel}
      data-np370-outline="true"
      data-has-table={showTable ? 'true' : 'false'}
    >
      <defs>
        <clipPath id={screenClipId}>
          <polygon points={scene.screenQuadPoints} />
        </clipPath>
        <clipPath id={codeViewportClipId}>
          <polygon points={scene.codeViewportQuadPoints} />
        </clipPath>
      </defs>

      {scene.orderedLayers.map((layer, idx) =>
        layer.kind === 'table' ? (
          <TableItemSvgGroup key={layer.item.id} item={layer.item} />
        ) : (
          <React.Fragment key={`laptop-${idx}`}>{renderLaptopGroup()}</React.Fragment>
        )
      )}
    </svg>
  );
};
