// Stage 5: digit recognition.
//
// Each cell box from Stage 3 contains the printed digit (if any) plus grid-line
// bleed: the boxes are inset 1 px from the (~2 px wide) lines, so streaks of
// the lines remain inside the box (10-420 ink px per box). Ink COUNT cannot
// separate digits from that bleed (sudokuTest.jpg empty cells bleed 145-420 px,
// sudokuTest2.jpeg clue cells are as light as 271 px), so selection is
// geometric: connected components in the raw box, rejecting noise (area <
// `minComponentArea`), grid line geometry (bbox spanning a box dimension,
// `lineSpanFrac`: line rings fill the box, bars are 1-2 px x up to 46 long,
// while a glyph spans 0.42-0.81 of a box dimension), and edge-attached bleed rings (touching a
// box edge AND filling less than `minFillDensity` of their tight bbox - bleed
// is a sparse ring/segment, a glyph is a dense shape). The largest survivor is
// the digit. Verified on all three samples: survivors in exactly the 30 clue
// cells of sudokuTest.jpg, the 26 of sudokuTest2.jpeg and the 36 of
// sudokuTest3.jpeg, none in the empty cells. The `minFillDensity` rule keeps
// the glyph printed flush against a grid line (sudokuTest2.jpeg r7c8, 56 %
// fill, inset 1-4 all measured) - a plain "touch any edge, reject" rule loses
// it, and larger insets clip the glyph and lose clue cells on both samples.
// See PLAN.md, Stages 5, 9 and 10.
//
// The survivor is cropped tight, downscaled with INTER_AREA (area-averaged,
// then thresholded) to a `normSize` square frame and turned into a **signed
// distance field** (SDF): inside ink the field is the
// distance to the nearest background, inside background the negative distance
// to the nearest ink, clipped to +/-`sdfClip` and mapped to 0..255. INTER_LINEAR
// downsampling is not used for the crop: it thins the 1-2 px dilated strokes
// (measured: the r7c8 flush glyph goes from 51 ink px in the box to 0 in the
// normalized frame), while INTER_AREA and INTER_NEAREST both keep them. Every
// template is turned into the same field, so `matchTemplate`
// (TM_CCOEFF_NORMED) reduces to a single-value correlation of two
// shape-normalized fields: aspect ratio is discarded on both sides, which is
// what makes a narrow `1` glyph comparable with the (serif-widened) templates,
// and the field compares shape *boundaries* rather than ink coverage, so a thin
// typewriter stroke and a thick serif stroke of the same digit score together.
// Matching binary ink masks (measured on sudokuTest2.jpeg r3c2, a printed `5`):
// TM_CCOEFF_NORMED ranks `6` first (0.598 vs 0.558) and ink-overlap/IoU ranks
// `6` first (0.763 vs 0.713, best over dilated/eroded template variants) -
// coverage metrics reward filling area, and a fat `6` fills the `5`'s regions.
// Field correlation ranks `5` first (0.79 vs 0.66). With the field metric every
// printed digit of the three samples is recognized with plain templates: adding
// dilated/eroded stroke-weight variants is unnecessary and makes the margin
// worse. Matching a template at its natural size inside an aspect-preserving
// crop frame fails: a `1` glyph with a small base serif is then stretched to a
// serif template's wide frame and matches `4` instead (score 0.23 vs 0.7+).
// The winner must beat `minScore` and lead the runner-up digit by `minMargin`,
// else SudokuParseError(CELL_UNRECOGNIZED). Cells with no survivor are empty
// (0). Every cv call shape here is runtime-verified against this
// opencv-bindings build (PLAN.md Stage 5, Stage 9).

import { cv, matFromBytes, type Mat } from './cv.js';
import { SudokuParseError } from './errors.js';
import type { GridResult } from './grid.js';
import type { CellsResult, Cell } from './cells.js';
import { digitTemplates, templateToBytes, TEMPLATE_HEIGHT, type DigitTemplate } from './templates.js';

export interface RecognizeParams {
  /**
   * A component whose tight bbox spans this fraction of a box dimension is grid
   * line geometry, not a glyph. Measured on three samples: every grid-line
   * bleed spans a box dimension (rings fill the whole box, bars are 1-2 px
   * wide x up to 46 long in the 46 px canonical cell), and every printed glyph
   * spans 0.42-0.81 of it (bbox 8x21 .. 25x34). 0.85 leaves a wide margin.
   */
  lineSpanFrac: number;
  /**
   * An edge-touching component that fills less than this fraction of its tight
   * bbox is grid-line bleed, not a glyph. Bleed attached to a box edge is a
   * sparse ring/segment: measured fill densities on the three samples, every
   * bleed ring touching a box edge is 6-22 %, every printed glyph is 35-65 %
   * (the glyph printed flush against a grid line, sudokuTest2.jpeg r7c8, is
   * 56 %). This rule is the "a digit does not touch the edge" rule kept for
   * the flush-printed case: the edge-attached component is rejected unless it
   * fills like a glyph. A straight bar is caught by `lineSpanFrac`, so the
   * midpoint (0.28) leaves headroom on both sides.
   */
  minFillDensity: number;
  /**
   * Components with less ink than this are noise. Measured: grid-line specks
   * and short bars are 15-26 px of ink; the smallest printed glyph is the `1`
   * at sudokuTest3.jpeg r7c5 with 77 px (the thin `1`/`7` glyphs of that book
   * page measure 77-103 px, so 120 - the value the newspaper sample allowed -
   * deleted all of them). 60 sits in the gap.
   */
  minComponentArea: number;
  /** Crop and templates are both normalized to a `normSize` x `normSize` frame. */
  normSize: number;
  /**
   * Distance clip of the signed distance field, in normalized-frame px. Values
   * 4-12 all recognize every digit of the three samples (measured); 6 is the
   * smallest that keeps the margin the same, so the field stays sharp.
   */
  sdfClip: number;
  /**
   * Winning score floor, below which the cell is unrecognized. Measured worst
   * real digit on the three samples: 0.687 (newspaper) / 0.606 (book page) / 0.652 (sudokuTest3.jpeg);
   * grid-line bleed that survives the filter never reaches 0.55.
   */
  minScore: number;
  /**
   * Winning score must exceed the best competing digit by this much. Tightest
   * measured lead is 0.014 (the r3c2 `5` of sudokuTest2.jpeg, whose runner-up
   * is `6`).
   */
  minMargin: number;
}

export const DEFAULT_RECOGNIZE_PARAMS: RecognizeParams = {
  lineSpanFrac: 0.85,
  minFillDensity: 0.28,
  minComponentArea: 60,
  normSize: 40,
  sdfClip: 6,
  minScore: 0.55,
  minMargin: 0.005,
};

/** One connected component of a box (`connectedComponentsWithStats` row, label >= 1). */
export interface Component {
  label: number;
  left: number;
  top: number;
  width: number;
  height: number;
  area: number;
  /** Tight bbox touches a box edge. */
  border: boolean;
  /** bbox spans >= lineSpanFrac of a box dimension. */
  spans: boolean;
  /** area / (width * height) - ink fill of the tight bbox. */
  density: number;
}

export interface CellRecognition {
  index: number;
  row: number;
  col: number;
  /** 0 = empty cell (no surviving component). */
  digit: number;
  /** Best field-correlation score of the winning digit (0 for empty). */
  score: number;
  /** Winning score minus the best score of any other digit. */
  margin: number;
  /** Best competing digit (0 when there is no competition). */
  runnerUp: number;
  /** Square frame the crop and templates were normalized to (0 for empty). */
  normalizedWidth: number;
  normalizedHeight: number;
  /** Ink px of the surviving component (0 for empty). */
  componentArea: number;
}

export interface RecognizeResult {
  /** 9x9 grid of recognized values, 0 = empty. */
  grid: number[][];
  /** 81 recognitions, row-major. */
  recognitions: CellRecognition[];
}

/** Box content of one cell, row-major 0/255 bytes. */
function boxBytes(ink: Uint8Array, s: number, cell: Cell): { bytes: Uint8Array; w: number; h: number } {
  const w = cell.box.x1 - cell.box.x0 + 1;
  const h = cell.box.y1 - cell.box.y0 + 1;
  const bytes = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) bytes[y * w + x] = ink[(cell.box.y0 + y) * s + cell.box.x0 + x]!;
  }
  return { bytes, w, h };
}

/** Components of a box with the geometric flags precomputed. Borrows `mask` read-only. */
function components(mask: Mat, w: number, h: number, params: RecognizeParams): { comps: Component[]; labels: Mat } {
  const labels = new cv.Mat();
  const stats = new cv.Mat();
  const centroids = new cv.Mat();
  const n = cv.connectedComponentsWithStats(mask, labels, stats, centroids, 4);
  const si = new Int32Array(stats.data.buffer, stats.data.byteOffset, stats.data.byteLength / 4);
  const comps: Component[] = [];
  for (let l = 1; l < n; l++) {
    const left = si[l * 5]!;
    const top = si[l * 5 + 1]!;
    const width = si[l * 5 + 2]!;
    const height = si[l * 5 + 3]!;
    const area = si[l * 5 + 4]!;
    comps.push({
      label: l,
      left,
      top,
      width,
      height,
      area,
      border: left === 0 || top === 0 || left + width - 1 === w - 1 || top + height - 1 === h - 1,
      spans: width >= params.lineSpanFrac * w || height >= params.lineSpanFrac * h,
      density: area / (width * height),
    });
  }
  stats.delete();
  centroids.delete();
  return { comps, labels };
}

/**
 * The digit component: largest, not noise (area < `minComponentArea`), not grid
 * line geometry (bbox spanning a box dimension), and not edge bleed (touching a
 * box edge AND filling less than `minFillDensity` of its bbox). The printed
 * glyph is inset in the cell, so it normally touches no edge at all; when it is
 * printed flush against a grid line it touches one edge and is kept only
 * because its ink fill is glyph-like.
 */
export function pickDigit(comps: Component[], params: RecognizeParams): Component | null {
  let best: Component | null = null;
  for (const p of comps) {
    if (p.area < params.minComponentArea) continue;
    if (p.spans) continue;
    if (p.border && p.density < params.minFillDensity) continue;
    if (!best || p.area > best.area) best = p;
  }
  return best;
}

/** Tight 0/255 crop of one component, from its label mask. */
function componentCrop(labels: Mat, comp: Component, w: number): Uint8Array {
  const li = new Int32Array(labels.data.buffer, labels.data.byteOffset, labels.data.byteLength / 4);
  const crop = new Uint8Array(comp.width * comp.height);
  for (let y = 0; y < comp.height; y++) {
    for (let x = 0; x < comp.width; x++) {
      crop[y * comp.width + x] = li[(comp.top + y) * w + (comp.left + x)] === comp.label ? 255 : 0;
    }
  }
  return crop;
}

/**
 * Signed distance field of a binary square frame, as 0/255 bytes (127 = zero
 * distance, >127 inside ink, <127 in background). Distance is measured by
 * `distanceTransform` (Euclidean, precise mask), clipped to +/-`clip`.
 *
 * This is what the matcher compares: two shapes agree when their ink/background
 * *boundaries* coincide, so stroke weight does not have to match. Binary masks
 * compare ink area, and a fat `6` overlaps a `5`'s regions better than the
 * template `5` does (measured 0.763 vs 0.713 on sudokuTest2.jpeg r3c2).
 */
function signedDistanceField(bytes: Uint8Array, size: number, clip: number): Uint8Array {
  const ink = matFromBytes(size, size, bytes);
  const bg = new cv.Mat();
  cv.bitwise_not(ink, bg);
  const distInk = new cv.Mat();
  const distBg = new cv.Mat();
  cv.distanceTransform(ink, distInk, cv.DIST_L2, cv.DIST_MASK_PRECISE);
  cv.distanceTransform(bg, distBg, cv.DIST_L2, cv.DIST_MASK_PRECISE);
  const di = new Float32Array(distInk.data.buffer, distInk.data.byteOffset, size * size);
  const db = new Float32Array(distBg.data.buffer, distBg.data.byteOffset, size * size);
  const out = new Uint8Array(size * size);
  for (let i = 0; i < size * size; i++) {
    const v = Math.max(-clip, Math.min(clip, di[i]! - db[i]!));
    out[i] = Math.round(127 + (v * 127) / clip);
  }
  ink.delete();
  bg.delete();
  distInk.delete();
  distBg.delete();
  return out;
}

/** Signed distance field of one template, normalized to the `normSize` frame, cached. */
function templateField(cache: Map<string, Mat>, t: DigitTemplate, normSize: number, clip: number): Mat {
  const key = `${t.font}:${t.digit}:${normSize}:${clip}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const src = matFromBytes(TEMPLATE_HEIGHT, t.width, templateToBytes(t));
  const dst = new cv.Mat();
  cv.resize(src, dst, new cv.Size(normSize, normSize), 0, 0, cv.INTER_AREA);
  src.delete();
  const bin = new Uint8Array(normSize * normSize);
  for (let i = 0; i < normSize * normSize; i++) bin[i] = dst.data[i]! > 127 ? 255 : 0;
  dst.delete();
  const field = matFromBytes(normSize, normSize, signedDistanceField(bin, normSize, clip));
  cache.set(key, field);
  return field;
}

/**
 * Recognize all 81 cells. Borrows `grid` and `cells` read-only (the caller
 * owns the Mats); the result is plain JS. Throws
 * SudokuParseError(CELL_UNRECOGNIZED) for the first cell whose digit cannot be
 * read with sufficient confidence.
 */
export function recognizeDigits(
  grid: GridResult,
  cells: CellsResult,
  params: RecognizeParams = DEFAULT_RECOGNIZE_PARAMS,
): RecognizeResult {
  const s = grid.square.cols;
  const ink = grid.squareInk.data;
  const templateCache = new Map<string, Mat>();
  const recognitions: CellRecognition[] = [];

  for (const cell of cells.cells) {
    const { bytes, w, h } = boxBytes(ink, s, cell);
    const boxMat = matFromBytes(h, w, bytes);
    const { comps, labels } = components(boxMat, w, h, params);

    const comp = pickDigit(comps, params);

    if (!comp) {
      boxMat.delete();
      labels.delete();
      recognitions.push({
        index: cell.index, row: cell.row, col: cell.col,
        digit: 0, score: 0, margin: 0, runnerUp: 0,
        normalizedWidth: 0, normalizedHeight: 0, componentArea: 0,
      });
      continue;
    }

    const crop = componentCrop(labels, comp, w);
    const cropMat = matFromBytes(comp.height, comp.width, crop);
    const norm = new cv.Mat();
    cv.resize(cropMat, norm, new cv.Size(params.normSize, params.normSize), 0, 0, cv.INTER_AREA);
    const bin = new Uint8Array(params.normSize * params.normSize);
    for (let i = 0; i < bin.length; i++) bin[i] = norm.data[i]! > 127 ? 255 : 0;
    cropMat.delete();
    norm.delete();
    const field = matFromBytes(
      params.normSize,
      params.normSize,
      signedDistanceField(bin, params.normSize, params.sdfClip),
    );

    const bestByDigit = new Array<number>(10).fill(0);
    for (const t of digitTemplates) {
      const tField = templateField(templateCache, t, params.normSize, params.sdfClip);
      const res = new cv.Mat();
      cv.matchTemplate(field, tField, res, cv.TM_CCOEFF_NORMED);
      const loc = cv.minMaxLoc(res);
      res.delete();
      const s = Number.isFinite(loc.maxVal) ? loc.maxVal : 0;
      if (s > bestByDigit[t.digit]!) bestByDigit[t.digit] = s;
    }
    field.delete();

    let digit = 0;
    let score = 0;
    for (let d = 1; d <= 9; d++) {
      if (bestByDigit[d]! > score) {
        score = bestByDigit[d]!;
        digit = d;
      }
    }
    let runnerUp = 0;
    let runnerScore = 0;
    for (let d = 1; d <= 9; d++) {
      if (d !== digit && bestByDigit[d]! > runnerScore) {
        runnerScore = bestByDigit[d]!;
        runnerUp = d;
      }
    }
    const margin = score - runnerScore;

    if (score < params.minScore) {
      throw new SudokuParseError(
        'CELL_UNRECOGNIZED',
        `cell r${cell.row}c${cell.col}: best score ${score.toFixed(3)} below minScore ${params.minScore}`,
      );
    }
    if (margin < params.minMargin) {
      throw new SudokuParseError(
        'CELL_UNRECOGNIZED',
        `cell r${cell.row}c${cell.col}: digit ${digit} score ${score.toFixed(3)} margin ${margin.toFixed(3)} ` +
          `vs runner-up ${runnerUp} below minMargin ${params.minMargin}`,
      );
    }

    boxMat.delete();
    labels.delete();

    recognitions.push({
      index: cell.index, row: cell.row, col: cell.col,
      digit, score, margin, runnerUp,
      normalizedWidth: params.normSize, normalizedHeight: params.normSize,
      componentArea: comp.area,
    });
  }

  for (const m of templateCache.values()) m.delete();
  templateCache.clear();

  const gridOut: number[][] = [];
  for (let r = 0; r < 9; r++) gridOut.push(recognitions.slice(r * 9, r * 9 + 9).map((rc) => rc.digit));
  return { grid: gridOut, recognitions };
}
