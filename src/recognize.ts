// Stage 5: digit recognition.
//
// Each cell box from Stage 3 contains the printed digit (if any) plus grid-line
// bleed: the boxes are inset 1 px from the (~2 px wide) lines, so streaks of
// the lines remain inside the box (10-420 ink px per box). Ink COUNT cannot
// separate digits from that bleed (sudokuTest.jpg empty cells bleed 145-420 px,
// sudokuTest2.jpeg clue cells are as light as 271 px), so selection is
// geometric: connected components in the raw box, rejecting noise (area <
// `minComponentArea`), thin grid-line fragments (narrowest bbox dimension <
// `minStrokeWidth`: the line-fragment bars are 1-5 px thick while every glyph -
// even a thin `1` - is at least 7 px), grid line geometry (bbox spanning a box
// dimension, `lineSpanFrac`: line rings fill the box, bars are 1-2 px x up to
// 46 long, while a glyph spans 0.42-0.81 of a box dimension), and edge-attached
// bleed rings (touching a box edge AND filling less than `minFillDensity` of
// their tight bbox - bleed is a sparse ring/segment, a glyph is a dense shape).
// The largest survivor is the digit. Verified on all three samples: survivors in exactly the 30 clue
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
// template is turned into the same field, so the correlation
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
// else the cell reads as empty (0) with its scores recorded: a smudge, dirt, a
// pen mark or torn line fragment survives the geometric filter and cannot be
// matched, and one such cell must not abort the whole scan. Cells with no
// survivor are empty (0) as well. Every primitive here was verified against the
// OpenCV build it was calibrated on (test/parity.dev.mjs): INTER_AREA
// downsampling, the precise Euclidean distance transform, and the normalized
// cross-correlation.

import {
  connectedComponents,
  distanceTransformL2,
  nccNormed,
  plane,
  planeFromBytes,
  resizeArea,
  type Plane,
} from './img.js';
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
   * bbox is grid-line bleed, not a glyph. Measured at the shipped threshold
   * (test/bleed.dev.mjs): every accepted printed glyph fills 34-64 % of its
   * bbox (the glyph printed flush against a grid line, sudokuTest2.jpeg r7c8,
   * fills 58 %), and the edge-attached bleed that `lineSpanFrac` does not catch
   * fills 6-31 % (4 such components on the three samples). This rule is the "a
   * digit does not touch the edge" rule kept for the flush-printed case: the
   * edge-attached component is rejected unless it fills like a glyph. Most line
   * bleed is a spanning bar, so `lineSpanFrac` removes it first; 0.28 sits
   * 6 points below the weakest glyph.
   */
  minFillDensity: number;
  /**
   * Components with less ink than this are noise. Measured at the shipped
   * threshold: the smallest printed glyph is a thin `1` with 57 ink px
   * (sdk_fail_27-12-2026.jpeg r6c4; the other two thin `1`s in that photo
   * measure 59 px, and the smallest clean-sample glyph is the `1` at
   * sudokuTest3.jpeg r7c5 with 71 px), while sub-floor specks and short bars
   * run 1..26 px, so 50 sits below every glyph and above every speck. The
   * floor used to be 60, which deleted those three thin `1`s; lowering it
   * only works together with `minStrokeWidth`, because the line-fragment
   * bleed that survives `lineSpanFrac` / `minFillDensity` reaches 59 ink px
   * and overlaps the glyph range in area. The floor is a noise gate only:
   * grid-line bleed reaches 359 ink px and is removed by the geometric rules,
   * not by area.
   */
  minComponentArea: number;
  /**
   * A component whose tight bbox is narrower than this in either dimension is
   * a grid-line fragment, not a glyph. Measured at the shipped threshold:
   * every printed glyph - including the thin `1`s - is at least 7 px thick in
   * its narrowest bbox dimension (the thinnest is the 7x18 `1` at
   * sdk_fail_27-12-2026.jpeg r0c0), while the line-fragment bleed that
   * survives `lineSpanFrac` / `minFillDensity` is 1-5 px thick (the thickest
   * is the 5x23 bar at sdk_fail_2.jpeg r1c1, 58 ink px - between the thin
   * `1`s, so area alone cannot exclude it). 6 sits in the 5..7 gap with a
   * pixel of margin on each side, and is what lets `minComponentArea` drop to
   * 50 to recover the thin `1`s without admitting the fragments.
   */
  minStrokeWidth: number;
  /** Crop and templates are both normalized to a `normSize` x `normSize` frame. */
  normSize: number;
  /**
   * Distance clip of the signed distance field, in normalized-frame px. Values
   * 4-12 all recognize every digit of the three samples (measured); 6 is the
   * smallest that keeps the margin the same, so the field stays sharp.
   */
  sdfClip: number;
  /**
   * Winning score floor, below which the cell reads as empty. The floor is
   * calibrated against the *weakest correct digit*, not the strongest wrong
   * one: measured worst real digit on the three clean samples (block 23,
   * C 13) is 0.608-0.677, but a glare-washed print scores far lower while
   * still being the right digit - sdk_fail_2.jpeg r1c0 `4` measures 0.456
   * and sdk_fail_1.jpeg r0c1 `1` measures 0.503. The worst measured wrong
   * component (glare-fused blob, sdk_fail_1.jpeg r4c6) scores 0.346, so 0.40
   * sits below every correct digit and above every wrong one on the
   * acceptance set. (An earlier 0.55 floor was calibrated on the clean
   * samples only and would drop three correct clues on the glare photos.)
   */
  minScore: number;
  /**
   * Winning score must exceed the best competing digit by this much. A
   * near-tie between two digits means the component's identity is ambiguous
   * even when its best match is decent. Tightest measured lead on a correct
   * digit at the shipped settings: 0.011 (sudokuTest.jpeg r3c8, `8` over
   * `6`). The one cell the margin gate rejects across the acceptance set is
   * the glare-fused blob of sdk_fail_1.jpeg r4c6: `8` at 0.346 over `6` at
   * 0.344, margin 0.002 - the blob is half of each, and an empty cell the
   * user is told to check beats a wrong readonly clue.
   */
  minMargin: number;
  /**
   * Connectivity for the box component search. 8 is the default: a sparse
   * ink mask can break a thin glyph stroke into 4-connected fragments that
   * the area floor then drops or the largest-fragment rule splits (measured:
   * sdk_fail_1.jpeg r2c2 `3`, its two bowls split 61/78 px under 4-conn -
   * the bottom bowl alone was picked and read as `4`; 8-conn rejoins them
   * into one 140 px component that reads `3`). The cost is that grid-line
   * bleed can link through diagonal pixels, but the geometric filter
   * (`lineSpanFrac` / `minFillDensity`) removes the merged rings and bars,
   * and all five acceptance photos recognize identically or better under 8.
   */
  connectivity: 4 | 8;
}

export const DEFAULT_RECOGNIZE_PARAMS: RecognizeParams = {
  lineSpanFrac: 0.85,
  minFillDensity: 0.28,
  minComponentArea: 50,
  minStrokeWidth: 6,
  normSize: 40,
  sdfClip: 6,
  minScore: 0.4,
  minMargin: 0.005,
  connectivity: 8,
};

/** One connected component of a box (label >= 1, tight bbox). */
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
  /**
   * 0 = empty cell: no surviving component, or the winning component did not
   * clear the `minScore` / `minMargin` gates.
   */
  digit: number;
  /** Best field-correlation score of the winning digit (0 for a cell with no component). */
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

/**
 * 4-connected components of a box with the geometric flags precomputed
 * (`params.connectivity` switches to 8). `connectedComponentsWithStats(RETR 4)`
 * is what the old build used, and the pure-JS scan matches its component counts
 * on every box (parity harness).
 */
function components(
  mask: Plane,
  w: number,
  h: number,
  params: RecognizeParams,
): { comps: Component[]; labels: Int32Array } {
  const { labels, components: raw } = connectedComponents(mask, params.connectivity);
  const comps: Component[] = [];
  for (const c of raw) {
    comps.push({
      label: c.label,
      left: c.x,
      top: c.y,
      width: c.w,
      height: c.h,
      area: c.area,
      border: c.x === 0 || c.y === 0 || c.x + c.w - 1 === w - 1 || c.y + c.h - 1 === h - 1,
      spans: c.w >= params.lineSpanFrac * w || c.h >= params.lineSpanFrac * h,
      density: c.area / (c.w * c.h),
    });
  }
  return { comps, labels };
}

/**
 * The digit component: largest, not noise (area < `minComponentArea`), not a
 * thin grid-line fragment (narrowest bbox dimension < `minStrokeWidth`), not
 * grid line geometry (bbox spanning a box dimension), and not edge bleed
 * (touching a box edge AND filling less than `minFillDensity` of its bbox).
 * The printed glyph is inset in the cell, so it normally touches no edge at
 * all; when it is printed flush against a grid line it touches one edge and
 * is kept only because its ink fill is glyph-like.
 */
export function pickDigit(comps: Component[], params: RecognizeParams): Component | null {
  let best: Component | null = null;
  for (const p of comps) {
    if (p.area < params.minComponentArea) continue;
    if (Math.min(p.width, p.height) < params.minStrokeWidth) continue;
    if (p.spans) continue;
    if (p.border && p.density < params.minFillDensity) continue;
    if (!best || p.area > best.area) best = p;
  }
  return best;
}

/** Tight 0/255 crop of one component, from its label array. */
function componentCrop(labels: Int32Array, comp: Component, w: number): Uint8Array {
  const crop = new Uint8Array(comp.width * comp.height);
  for (let y = 0; y < comp.height; y++) {
    for (let x = 0; x < comp.width; x++) {
      crop[y * comp.width + x] = labels[(comp.top + y) * w + (comp.left + x)] === comp.label ? 255 : 0;
    }
  }
  return crop;
}

/**
 * Signed distance field of a binary square frame, as 0/255 bytes (127 = zero
 * distance, >127 inside ink, <127 in background). Distance is the exact
 * Euclidean distance to the nearest opposite-class pixel (`distanceTransform`
 * with DIST_MASK_PRECISE is reproduced by `distanceTransformL2`), clipped to
 * +/-`clip`.
 *
 * This is what the matcher compares: two shapes agree when their ink/background
 * *boundaries* coincide, so stroke weight does not have to match. Binary masks
 * compare ink area, and a fat `6` overlaps a `5`'s regions better than the
 * template `5` does (measured 0.763 vs 0.713 on sudokuTest2.jpeg r3c2).
 */
function signedDistanceField(bytes: Uint8Array, size: number, clip: number): Uint8Array {
  const ink = planeFromBytes(size, size, bytes);
  const bg = plane(size, size);
  for (let i = 0; i < bytes.length; i++) bg.data[i] = bytes[i]! === 0 ? 255 : 0;
  const di = distanceTransformL2(ink);
  const db = distanceTransformL2(bg);
  const out = new Uint8Array(size * size);
  for (let i = 0; i < size * size; i++) {
    const v = Math.max(-clip, Math.min(clip, di[i]! - db[i]!));
    out[i] = Math.round(127 + (v * 127) / clip);
  }
  return out;
}

/** Signed distance field of one template, normalized to the `normSize` frame, cached. */
function templateField(
  cache: Map<string, Uint8Array>,
  t: DigitTemplate,
  normSize: number,
  clip: number,
): Uint8Array {
  const key = `${t.font}:${t.digit}:${normSize}:${clip}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const src = planeFromBytes(t.width, TEMPLATE_HEIGHT, templateToBytes(t));
  const downscaled = resizeArea(src, normSize, normSize);
  const bin = new Uint8Array(normSize * normSize);
  for (let i = 0; i < normSize * normSize; i++) bin[i] = downscaled.data[i]! > 127 ? 255 : 0;
  const field = signedDistanceField(bin, normSize, clip);
  cache.set(key, field);
  return field;
}

/**
 * Recognize all 81 cells. Borrows `grid` and `cells` read-only; the result is
 * plain JS. A cell is `0` when no component survives the geometric filter (no
 * `componentArea`) or when the surviving component matches no template
 * confidently (score below `minScore`, or a lead below `minMargin` over the
 * runner-up digit) — the latter keeps its `componentArea` and scores so a
 * caller can count the cells it should show the user.
 */
export function recognizeDigits(
  grid: GridResult,
  cells: CellsResult,
  params: RecognizeParams = DEFAULT_RECOGNIZE_PARAMS,
): RecognizeResult {
  const s = grid.outputSize;
  const ink = grid.squareInk.data;
  const templateCache = new Map<string, Uint8Array>();
  const recognitions: CellRecognition[] = [];

  for (const cell of cells.cells) {
    const { bytes, w, h } = boxBytes(ink, s, cell);
    const boxPlane = planeFromBytes(w, h, bytes);
    const { comps, labels } = components(boxPlane, w, h, params);

    const comp = pickDigit(comps, params);

    if (!comp) {
      recognitions.push({
        index: cell.index,
        row: cell.row,
        col: cell.col,
        digit: 0,
        score: 0,
        margin: 0,
        runnerUp: 0,
        normalizedWidth: 0,
        normalizedHeight: 0,
        componentArea: 0,
      });
      continue;
    }

    const crop = componentCrop(labels, comp, w);
    const cropPlane = planeFromBytes(comp.width, comp.height, crop);
    const norm = resizeArea(cropPlane, params.normSize, params.normSize);
    const bin = new Uint8Array(params.normSize * params.normSize);
    for (let i = 0; i < bin.length; i++) bin[i] = norm.data[i]! > 127 ? 255 : 0;
    const field = signedDistanceField(bin, params.normSize, params.sdfClip);

    const bestByDigit = new Array<number>(10).fill(0);
    for (const t of digitTemplates) {
      const tField = templateField(templateCache, t, params.normSize, params.sdfClip);
      const score = nccNormed(field, tField);
      const value = Number.isFinite(score) ? score : 0;
      if (value > bestByDigit[t.digit]!) bestByDigit[t.digit] = value;
    }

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

    // The gates: a component that no template matches confidently - score
    // below `minScore`, or a lead below `minMargin` over the runner-up -
    // reads as empty, with its scores and area recorded so a caller can
    // count the cells it should show the user. A smudge, dirt, a pen mark or
    // a glare-fused blob passes the geometric filter but is not a digit, and
    // one such cell must not abort the whole scan; an empty cell the user is
    // told to check is a better answer than a wrong readonly clue.
    if (digit > 0 && (score < params.minScore || margin < params.minMargin)) {
      digit = 0;
    }

    // A surviving component that no template matches well is a blank cell, not
    // an error. Smudges, dirt, pen marks, torn line fragments and handwriting
    // pass the geometric filter but score below `minScore`; aborting the whole
    // scan on one of them is the wrong trade for a user photographing a page.
    // The cell is left empty, and `componentArea` > 0 with `digit` 0 identifies
    // exactly those cells so the app can report them to the user.
    recognitions.push({
      index: cell.index,
      row: cell.row,
      col: cell.col,
      digit,
      score,
      margin,
      runnerUp,
      normalizedWidth: params.normSize,
      normalizedHeight: params.normSize,
      componentArea: comp.area,
    });
  }

  templateCache.clear();

  const gridOut: number[][] = [];
  for (let r = 0; r < 9; r++) {
    gridOut.push(recognitions.slice(r * 9, r * 9 + 9).map((rc) => rc.digit));
  }
  return { grid: gridOut, recognitions };
}
