// Stage 2: grid detection + perspective warp.
//
// From the Stage 1 ink mask: dilate the lines (close small gaps in the grid
// border), take external contours, and keep minAreaRect candidates that look
// like a 9x9 grid outer border (aspect near 1:1, sane area fraction). The
// largest survivor wins - it must beat newspaper text and any partial second
// puzzle. The winning rect's corners are warped to a canonical
// outputSize x outputSize square (441 = 49 px/cell at default).
//
// `linesWarped` (the dilated lines in the warped frame) is returned because
// Stage 3 needs it for `cellInk = ink AND NOT(dilated lines)`.
//
// Every cv call shape here was runtime-probed against this build
// (see PLAN.md, Stage 2 checkpoint).

import { cv, matFromBytes, type Mat, type RotatedRect } from './cv.js';
import { SudokuParseError } from './errors.js';
import type { Preprocessed } from './preprocess.js';

export interface GridCorners {
  /** Outer-border corners in source image coordinates, y-down. */
  tl: { x: number; y: number };
  tr: { x: number; y: number };
  br: { x: number; y: number };
  bl: { x: number; y: number };
}

export interface GridResult {
  /** Warped grayscale (CV_8UC1), outputSize x outputSize. Caller-owned. */
  square: Mat;
  /** Warped ink mask (CV_8UC1), strictly 0/255. Caller-owned. */
  squareInk: Mat;
  /** Warped dilated lines (CV_8UC1), strictly 0/255. Caller-owned. */
  linesWarped: Mat;
  /** Outer-border corners of the detected grid, source coords (y-down). */
  corners: GridCorners;
}

export interface GridParams {
  /** Odd structuring-element size for the line dilation. */
  dilateKernel: number;
  /** minAreaRect aspect (min/max of w,h) the candidate must reach. */
  aspectMin: number;
  /** minAreaRect aspect the candidate must not exceed. */
  aspectMax: number;
  /** minAreaRect area as a fraction of the image area, lower bound. */
  areaFracMin: number;
  /** minAreaRect area as a fraction of the image area, upper bound. */
  areaFracMax: number;
  /** Canonical output square side in px (441 -> 49 px/cell). */
  outputSize: number;
}

export const DEFAULT_GRID_PARAMS: GridParams = {
  dilateKernel: 5,
  aspectMin: 0.8,
  aspectMax: 1.25,
  areaFracMin: 0.01,
  areaFracMax: 0.6,
  outputSize: 441,
};

/** A plain JS corner point (y-down image coordinates). */
interface Pt {
  x: number;
  y: number;
}

/**
 * The four corners of a minAreaRect, in cyclic order (C0..C3). Convention
 * runtime-probed for this build: `angle` is in degrees in [0, 90) and
 * `size.width` lies along u = (cos, sin) in image (y-down) coordinates.
 */
function cornersOfRect(
  center: { x: number; y: number },
  width: number,
  height: number,
  angleDeg: number,
): Pt[] {
  const a = width / 2;
  const b = height / 2;
  const t = (angleDeg * Math.PI) / 180;
  const ux = Math.cos(t);
  const uy = Math.sin(t);
  const vx = -Math.sin(t);
  const vy = Math.cos(t);
  return [
    { x: center.x + a * ux + b * vx, y: center.y + a * uy + b * vy },
    { x: center.x - a * ux + b * vx, y: center.y - a * uy + b * vy },
    { x: center.x - a * ux - b * vx, y: center.y - a * uy - b * vy },
    { x: center.x + a * ux - b * vx, y: center.y + a * uy - b * vy },
  ];
}

/**
 * The cyclic corners carry no orientation labels, so label them geometrically:
 * TL = min(x+y), BR = max(x+y), TR = max(x-y), BL = min(x-y) (y-down coords).
 * Verified against known corner sets for every angle except the measure-zero
 * 45-degree tie.
 */
function labeledCorners(pts: Pt[]): GridCorners {
  let tl = pts[0]!;
  let tr = pts[0]!;
  let br = pts[0]!;
  let bl = pts[0]!;
  for (const p of pts) {
    if (p.x + p.y < tl.x + tl.y) tl = p;
    if (p.x - p.y > tr.x - tr.y) tr = p;
    if (p.x + p.y > br.x + br.y) br = p;
    if (p.x - p.y < bl.x - bl.y) bl = p;
  }
  return { tl, tr, br, bl };
}

function det3(
  a00: number, a01: number, a02: number,
  a10: number, a11: number, a12: number,
  a20: number, a21: number, a22: number,
): number {
  return (
    a00 * (a11 * a22 - a12 * a21) -
    a01 * (a10 * a22 - a12 * a20) +
    a02 * (a10 * a21 - a11 * a20)
  );
}

/**
 * The 3x3 row-major M (third row [0,0,1]) mapping the source corners tl/tr/bl
 * exactly onto the canonical square corners (0,0) / (S-1,0) / (0,S-1).
 *
 * `cv.getPerspectiveTransform` throws in this build (all probed variants),
 * but the minAreaRect corners form an exact parallelogram and the
 * destination is a square, so the warp is exactly affine and a 3-point
 * Cramer solve per row is exact (the 4th corner is determined by
 * construction). Direction verified by probe: `dst(p) = src(M^-1 p)`, i.e.
 * M maps source -> destination.
 */
function affineFromCorners(c: GridCorners, s: number): number[] {
  const x0 = c.tl.x, y0 = c.tl.y;
  const x1 = c.tr.x, y1 = c.tr.y;
  const x2 = c.bl.x, y2 = c.bl.y;
  const s1 = s - 1;
  const det = det3(x0, y0, 1, x1, y1, 1, x2, y2, 1);
  // dst u-coords of tl/tr/bl: 0, s-1, 0; v-coords: 0, 0, s-1.
  const m00 = det3(0, y0, 1, s1, y1, 1, 0, y2, 1) / det;
  const m01 = det3(x0, 0, 1, x1, s1, 1, x2, 0, 1) / det;
  const m02 = det3(x0, y0, 0, x1, y1, s1, x2, y2, 0) / det;
  const m10 = det3(0, y0, 1, 0, y1, 1, s1, y2, 1) / det;
  const m11 = det3(x0, 0, 1, x1, 0, 1, x2, s1, 1) / det;
  const m12 = det3(x0, y0, 0, x1, y1, 0, x2, y2, s1) / det;
  return [m00, m01, m02, m10, m11, m12, 0, 0, 1];
}

/** INTER_LINEAR warping a binary Mat leaves 0..255 fringe values; snap back
 *  to strict 0/255 in place so downstream masks stay binary. */
function rebinarize(m: Mat): void {
  const d = m.data;
  for (let i = 0; i < d.length; i++) {
    d[i] = d[i]! > 127 ? 255 : 0;
  }
}

/**
 * Detect the 9x9 grid in a preprocessed image and warp it to a canonical
 * square. Does NOT take ownership of `pre` (the caller deletes
 * `pre.gray` / `pre.ink`, mirroring preprocessImage); all internal Mats
 * are deleted inside.
 */
export function detectGrid(
  pre: Preprocessed,
  params: GridParams = DEFAULT_GRID_PARAMS,
): GridResult {
  // 1) Dilate the ink so the grid border becomes one connected ring.
  const k = params.dilateKernel;
  const kernel = matFromBytes(k, k, new Uint8Array(k * k).fill(1));
  const dilated = new cv.Mat(pre.height, pre.width, cv.CV_8UC1);
  cv.dilate(pre.ink, dilated, kernel);
  kernel.delete();

  // 2) External contours of the dilated ink. findContours does not mutate
  //    its source, so `dilated` is warped later as-is.
  const contours = new cv.MatVector();
  const hierarchy = new cv.Mat();
  cv.findContours(dilated, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);

  // 3) Filter candidates: minAreaRect aspect + area fraction. The largest
  //    survivor is the grid (must beat newspaper text, a partial second
  //    puzzle, page-edge folds, ...).
  const imgArea = pre.width * pre.height;
  let best: { area: number; rect: RotatedRect } | null = null;
  for (let i = 0; i < contours.size(); i++) {
    const pts = contours.get(i); // owned copy (probe-verified) - delete below
    if (pts.rows >= 4) {
      const rect = cv.minAreaRect(pts);
      const area = rect.size.width * rect.size.height;
      const frac = area / imgArea;
      const aspect =
        Math.min(rect.size.width, rect.size.height) /
        Math.max(rect.size.width, rect.size.height);
      if (
        aspect >= params.aspectMin &&
        aspect <= params.aspectMax &&
        frac >= params.areaFracMin &&
        frac <= params.areaFracMax &&
        (!best || area > best.area)
      ) {
        best = { area, rect };
      }
    }
    pts.delete();
  }
  contours.delete();
  hierarchy.delete();

  if (!best) {
    dilated.delete();
    throw new SudokuParseError(
      'GRID_NOT_FOUND',
      'no contour plausibly matches a 9x9 grid outer border (aspect/area filters)',
    );
  }

  // 4) Corners + exact affine warp onto the canonical square.
  const corners = labeledCorners(
    cornersOfRect(best.rect.center, best.rect.size.width, best.rect.size.height, best.rect.angle),
  );
  const s = params.outputSize;
  const M = cv.matFromArray(3, 3, cv.CV_64FC1, affineFromCorners(corners, s));

  const square = new cv.Mat();
  const squareInk = new cv.Mat();
  const linesWarped = new cv.Mat();
  const dsize = new cv.Size(s, s);
  cv.warpPerspective(pre.gray, square, M, dsize, cv.INTER_LINEAR);
  cv.warpPerspective(pre.ink, squareInk, M, dsize, cv.INTER_LINEAR);
  cv.warpPerspective(dilated, linesWarped, M, dsize, cv.INTER_LINEAR);
  dilated.delete();
  M.delete();

  rebinarize(squareInk);
  rebinarize(linesWarped);

  return { square, squareInk, linesWarped, corners };
}

