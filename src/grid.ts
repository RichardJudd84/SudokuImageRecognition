// Stage 2: grid detection + perspective warp.
//
// From the Stage 1 ink mask: dilate the lines (close small gaps in the grid
// border), take the 4-connected ink components, wrap each in a convex hull,
// and keep the min-area rects that look like a 9x9 grid outer border (aspect
// near 1:1, sane area fraction of the image). The largest survivor wins - it
// must beat newspaper text and any partial second puzzle. The winning rect's
// corners are warped to a canonical outputSize x outputSize square
// (441 = 49 px/cell at default).
//
// `linesWarped` (the dilated lines in the warped frame) is returned for
// dev/debug; the cell stage works on the raw warped ink.
//
// The old build used cv.findContours(RETR_EXTERNAL) + cv.minAreaRect on each
// contour. An external contour is exactly the boundary of one 4-connected
// component, and a min-area rect over a component's pixels equals the rect
// over its hull, so the pure-JS scan below is equivalent: verified
// pixel-for-pixel against OpenCV by test/parity.dev.mjs (largest component
// 117/117, hull + min-area rect, corners, warp). See PLAN.md, Stage 2
// checkpoint.

import { SudokuParseError } from './errors.js';
import type { Preprocessed } from './preprocess.js';
import {
  connectedComponents,
  convexHull,
  dilate,
  minAreaRect,
  warpPerspective,
  type MinRect,
  type Plane,
  type Point,
} from './img.js';

export interface GridCorners {
  /** Outer-border corners in source image coordinates, y-down. */
  tl: { x: number; y: number };
  tr: { x: number; y: number };
  br: { x: number; y: number };
  bl: { x: number; y: number };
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

export interface GridResult {
  /** Warped grayscale (the source `gray` plane in the canonical frame). */
  square: Plane;
  /** Warped ink mask, strictly 0/255. */
  squareInk: Plane;
  /** Warped dilated lines, strictly 0/255. */
  linesWarped: Plane;
  /** Outer-border corners of the detected grid, source coords (y-down). */
  corners: GridCorners;
  /** Canonical square side the result is warped to. */
  outputSize: number;
}

/** A plain JS corner point (y-down image coordinates). */
interface Pt {
  x: number;
  y: number;
}

/**
 * The four corners of a minAreaRect, in cyclic order (C0..C3). Convention
 * runtime-probed for the old build and verified against the pure-JS rect:
 * `angle` is in degrees in [0, 90) and `width` lies along u = (cos, sin) in
 * image (y-down) coordinates.
 */
function cornersOfRect(center: { x: number; y: number }, width: number, height: number, angleDeg: number): Pt[] {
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
  a00: number,
  a01: number,
  a02: number,
  a10: number,
  a11: number,
  a12: number,
  a20: number,
  a21: number,
  a22: number,
): number {
  return (
    a00 * (a11 * a22 - a12 * a21) - a01 * (a10 * a22 - a12 * a20) + a02 * (a10 * a21 - a11 * a20)
  );
}

/**
 * The 3x3 row-major M (third row [0,0,1]) mapping the source corners tl/tr/bl
 * exactly onto the canonical square corners (0,0) / (S-1,0) / (0,S-1).
 *
 * The minAreaRect corners form an exact parallelogram and the destination is
 * a square, so the warp is exactly affine and a 3-point Cramer solve per row
 * is exact (the 4th corner is determined by construction). Direction verified
 * by probe: `dst(p) = src(M^-1 p)`, i.e. M maps source -> destination.
 */
function affineFromCorners(c: GridCorners, s: number): number[] {
  const x0 = c.tl.x,
    y0 = c.tl.y;
  const x1 = c.tr.x,
    y1 = c.tr.y;
  const x2 = c.bl.x,
    y2 = c.bl.y;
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

/** INTER_LINEAR warping a binary plane leaves 0..255 fringe values; snap back
 *  to strict 0/255 in place so downstream masks stay binary. */
function rebinarize(p: Plane): Plane {
  const d = p.data;
  for (let i = 0; i < d.length; i++) {
    d[i] = d[i]! > 127 ? 255 : 0;
  }
  return p;
}

/**
 * Pixels of one component, in row-major order, from the label array.
 * `minAreaRect` needs the component's points; its hull is computed from
 * them, which is exactly the contour OpenCV's findContours produced.
 */
function componentPoints(labels: Int32Array, width: number, comp: { x: number; y: number; w: number; h: number; label: number }): Point[] {
  const pts: Point[] = [];
  for (let y = comp.y; y < comp.y + comp.h; y++) {
    const row = y * width;
    for (let x = comp.x; x < comp.x + comp.w; x++) {
      if (labels[row + x] === comp.label) pts.push({ x, y });
    }
  }
  return pts;
}

/**
 * Detect the 9x9 grid in a preprocessed image and warp it to a canonical
 * square. Borrows `pre` read-only; the planes it returns are owned by the
 * caller.
 */
export function detectGrid(pre: Preprocessed, params: GridParams = DEFAULT_GRID_PARAMS): GridResult {
  // 1) Dilate the ink so the grid border becomes one connected ring. A k x k
  //    square structuring element is (k-1)/2 iterations of the 3x3 square.
  //
  //    Fallback: on a busy background (a puzzle printed on a patterned cover,
  //    sdk_fail_1.jpeg) the default dilation can fuse the grid with nearby
  //    decoration into one component whose rect fails the aspect filter. If no
  //    candidate survives, retry with progressively smaller kernels - less
  //    dilation separates touching shapes, at the cost of leaving genuinely
  //    broken borders unbridged. The retries only run when the configured
  //    kernel found nothing, so photos that already work are unaffected.
  const imgArea = pre.width * pre.height;
  const kernels = [params.dilateKernel, 3, 1].filter(
    (k, i, all) => k >= 1 && all.indexOf(k) === i,
  );

  let dilated: Plane = pre.ink;
  let best: { area: number; rect: MinRect } | null = null;
  for (const k of kernels) {
    // 2) 4-connected components of the dilated ink. An external contour of a
    //    component is its boundary, so scanning components is the contour scan.
    const mask = k > 1 ? dilate(pre.ink, (k - 1) / 2) : pre.ink;
    const { labels, components } = connectedComponents(mask, 4);

    // 3) Filter candidates: minAreaRect aspect + area fraction. The largest
    //    survivor is the grid (must beat newspaper text, a partial second
    //    puzzle, page-edge folds, ...).
    best = null;
    for (const comp of components) {
      if (comp.area < 4) continue;
      const rect = minAreaRect(convexHull(componentPoints(labels, mask.width, comp)));
      const area = rect.w * rect.h;
      const frac = area / imgArea;
      const aspect = Math.min(rect.w, rect.h) / Math.max(rect.w, rect.h);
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
    if (best) {
      dilated = mask;
      break;
    }
  }

  if (!best) {
    throw new SudokuParseError(
      'GRID_NOT_FOUND',
      'no component plausibly matches a 9x9 grid outer border (aspect/area filters)',
    );
  }

  // 4) Corners + exact affine warp onto the canonical square.
  const corners = labeledCorners(
    cornersOfRect(best.rect.center, best.rect.w, best.rect.h, best.rect.angle),
  );
  const s = params.outputSize;
  const M = affineFromCorners(corners, s);

  const square = warpPerspective(pre.gray, M, s, s, 'constant0');
  const squareInk = rebinarize(warpPerspective(pre.ink, M, s, s, 'constant0'));
  const linesWarped = rebinarize(warpPerspective(dilated, M, s, s, 'constant0'));

  return { square, squareInk, linesWarped, corners, outputSize: s };
}
