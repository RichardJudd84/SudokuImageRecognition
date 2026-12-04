// Stage 3: cell extraction.
//
// Derives the 81 cells from the warped grid frame. Line detection is
// geometric: for every row (respectively column) of `squareInk` take the
// longest consecutive ink run; rows/cols whose run reaches `lineRunMin`
// are line rows/cols. Real grid lines are long continuous runs (>= 204 px
// on the canonical 441 square); digit strokes never exceed ~35 px and
// newspaper header text ~202 px (both calibrated on the sample - see
// PLAN.md, Stage 3 checkpoint). Consecutive line rows/cols are grouped
// into bands (gaps up to `lineBandMergeGap` merge into one band) and
// exactly 10 horizontal + 10 vertical bands are required, else
// SudokuParseError(GRID_NOT_FOUND).
//
// Cell boxes are clipped geometrically between adjacent line bands, inset
// by `cellInset` on each side; cell ink is the `squareInk` content inside
// the box.
//
// NOTE (deviation from the originally planned formula): cell ink is NOT
// `squareInk AND NOT(linesWarped)`. `linesWarped` is actually the dilated
// ALL-ink (lines + digits + text, because Stage 2 dilates `pre.ink`), and
// it is a pointwise superset of `squareInk` (verified: ink & linesWarped
// == ink), so that formula yields empty cells. See PLAN.md, Stage 3
// checkpoint.

import type { GridResult } from './grid.js';
import { SudokuParseError } from './errors.js';

export interface CellParams {
  /**
   * Minimum length in px of the longest ink run in a row/col of
   * `squareInk` for it to count as a grid line. Calibrated on the sample:
   * real line runs >= 204 px, all other ink (digit strokes, header text)
   * <= 202 px.
   */
  lineRunMin: number;
  /** Merge consecutive line rows/cols separated by a gap of at most this many px. */
  lineBandMergeGap: number;
  /** Pixels trimmed from each side of a line band when clipping a cell box. */
  cellInset: number;
  /** A cell with fewer ink pixels than this is considered empty. */
  emptyInkMin: number;
}

export const DEFAULT_CELL_PARAMS: CellParams = {
  lineRunMin: 200,
  lineBandMergeGap: 2,
  cellInset: 1,
  emptyInkMin: 30,
};

/** Inclusive [start, end] range of a line band (y for horizontal, x for vertical). */
export interface LineBand {
  start: number;
  end: number;
}

/** Inclusive box in canonical-frame coordinates. */
export interface CellBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * One of the 81 cells (row-major, `index = row * 9 + col`).
 *
 * `ink` is a tight 0/255 crop of the cell's digit content, row-major, of
 * length `width * height` (width/height are 0 for empty cells). Plain JS
 * - no Mat ownership to manage.
 */
export interface Cell {
  index: number;
  row: number;
  col: number;
  /** `inkCount < emptyInkMin`. */
  empty: boolean;
  /** Number of non-zero `squareInk` pixels inside the box. */
  inkCount: number;
  box: CellBox;
  width: number;
  height: number;
  ink: Uint8Array;
}

export interface CellsResult {
  /** The 10 horizontal line bands (y ranges), top to bottom. */
  hBands: LineBand[];
  /** The 10 vertical line bands (x ranges), left to right. */
  vBands: LineBand[];
  /** 81 cells, row-major. */
  cells: Cell[];
}

/**
 * Longest consecutive ink run in each row (isRow) or each column of an
 * s x s 0/255 mask.
 */
function longestRuns(ink: Uint8Array, s: number, isRow: boolean): number[] {
  const runs = new Array<number>(s).fill(0);
  for (let i = 0; i < s; i++) {
    let cur = 0;
    let best = 0;
    for (let j = 0; j < s; j++) {
      if (ink[isRow ? i * s + j : j * s + i] !== 0) {
        cur++;
        if (cur > best) best = cur;
      } else {
        cur = 0;
      }
    }
    runs[i] = best;
  }
  return runs;
}

/**
 * Group indices whose run is >= minRun into runs of consecutive indices,
 * then merge adjacent runs whose gap (in skipped indices) is <= mergeGap.
 */
function lineBands(runs: number[], minRun: number, mergeGap: number): LineBand[] {
  const groups: Array<[number, number]> = [];
  let start = -1;
  for (let i = 0; i <= runs.length; i++) {
    const ok = i < runs.length && runs[i]! >= minRun;
    if (ok && start === -1) start = i;
    if (!ok && start !== -1) {
      groups.push([start, i - 1]);
      start = -1;
    }
  }
  const bands: LineBand[] = [];
  for (const [a, b] of groups) {
    const prev = bands[bands.length - 1];
    if (prev && a - prev.end - 1 <= mergeGap) prev.end = b;
    else bands.push({ start: a, end: b });
  }
  return bands;
}

/**
 * Ink content of one cell box: count, tight-crop bounds and the tight
 * 0/255 crop itself. A degenerate (inverted or empty) box yields a zero
 * ink count and a 0x0 crop.
 */
function extractCellInk(
  ink: Uint8Array,
  s: number,
  box: CellBox,
  emptyInkMin: number,
): Pick<Cell, 'empty' | 'inkCount' | 'width' | 'height' | 'ink'> {
  let inkCount = 0;
  let minX = box.x1;
  let maxX = box.x0;
  let minY = box.y1;
  let maxY = box.y0;
  for (let y = box.y0; y <= box.y1; y++) {
    for (let x = box.x0; x <= box.x1; x++) {
      if (ink[y * s + x] !== 0) {
        inkCount++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (inkCount === 0) {
    return { empty: true, inkCount: 0, width: 0, height: 0, ink: new Uint8Array(0) };
  }
  const width = maxX - minX + 1;
  const height = maxY - minY + 1;
  const crop = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      crop[y * width + x] = ink[(minY + y) * s + (minX + x)]!;
    }
  }
  return { empty: inkCount < emptyInkMin, inkCount, width, height, ink: crop };
}

/**
 * Extract the 81 cells from a detected grid.
 *
 * Borrows `grid`'s Mats read-only (the caller still owns and deletes them);
 * returns plain JS only, so there is nothing to clean up on the result.
 */
export function extractCells(
  grid: GridResult,
  params: CellParams = DEFAULT_CELL_PARAMS,
): CellsResult {
  const s = grid.square.cols;
  const ink = grid.squareInk.data;

  const hBands = lineBands(longestRuns(ink, s, true), params.lineRunMin, params.lineBandMergeGap);
  const vBands = lineBands(longestRuns(ink, s, false), params.lineRunMin, params.lineBandMergeGap);
  if (hBands.length !== 10 || vBands.length !== 10) {
    throw new SudokuParseError(
      'GRID_NOT_FOUND',
      `expected 10 horizontal and 10 vertical line bands, found ${hBands.length} and ${vBands.length}`,
    );
  }

  const cells: Cell[] = [];
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const box: CellBox = {
        x0: vBands[c]!.end + params.cellInset,
        y0: hBands[r]!.end + params.cellInset,
        x1: vBands[c + 1]!.start - params.cellInset,
        y1: hBands[r + 1]!.start - params.cellInset,
      };
      cells.push({
        index: r * 9 + c,
        row: r,
        col: c,
        box,
        ...extractCellInk(ink, s, box, params.emptyInkMin),
      });
    }
  }
  return { hBands, vBands, cells };
}
