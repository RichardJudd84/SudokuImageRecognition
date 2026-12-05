// Stage 3: cell extraction.
//
// Derives the 81 cells from the warped grid frame. Line detection is a
// **lattice fit** on the ink coverage profile, not a run-length threshold:
//
// 1. Dilate `squareInk` with a `dilateSize` square kernel. Photographed grids
//    have dashed / broken lines (the ink mask breaks a line into 2-5 px
//    segments), so raw longest-run thresholds only see a few of the 10 lines;
//    a 3x3 dilation bridges those gaps (calibrated: on sudokuTest2.jpeg raw
//    top runs were 439,438,388...360 then <300, dilated 441,441,441,440,440).
// 2. Coverage profile: ink pixels per row (horizontal lines) and per column
//    (vertical lines). A grid line row covers a large fraction of the square
//    side; a digit row covers ~a cell's worth.
// 3. Fit a 10-position lattice: spacing in [spacingMinFrac, spacingMaxFrac]
//    of the side, offset in [0, spacing), requiring every position's coverage
//    in a +/-`lineWindow` band to be >= `lineCoverageFrac` * side, maximizing
//    total coverage. A uniform lattice matches the grid geometry: perspective
//    makes cell size vary by a few px across the grid, so the lattice is
//    approximate - positions are then refined to the local coverage maximum in
//    +/-`refineWindow` (verified within 1-4 px of the true lines on both
//    samples - see PLAN.md, Stage 7).
// 4. Exactly 10 ordered positions in each direction are required, else
//    SudokuParseError(GRID_NOT_FOUND).
//
// Cell boxes are clipped between adjacent line positions, inset by
// `cellInset` on each side; cell ink is the `squareInk` content inside the
// box. The inset stays small (1 px). Each box therefore keeps line bleed,
// which Stage 4 rejects geometrically. A larger inset is worse, measured on
// both samples (inset 2,3,4): a glyph printed flush against a grid line gets
// clipped, and its trimmed bbox then touches the box edge, so the edge
// attaches again one pixel further in; inset 4 loses 9 of the 30 clues of
// sudokuTest.jpg and 2 of sudokuTest2.jpeg (see PLAN.md, Stage 9).
//
// NOTE (deviation from the originally planned formula): cell ink is NOT
// `squareInk AND NOT(linesWarped)`. `linesWarped` is actually the dilated
// ALL-ink (lines + digits + text, because Stage 2 dilates `pre.ink`), and
// it is a pointwise superset of `squareInk` (verified: ink & linesWarped
// == ink), so that formula yields empty cells. See PLAN.md, Stage 3
// checkpoint.

import { cv, matFromBytes } from './cv.js';
import type { GridResult } from './grid.js';
import { SudokuParseError } from './errors.js';

export interface CellParams {
  /**
   * Square kernel size used to dilate `squareInk` before line fitting,
   * bridging gaps in dashed / broken photographed lines. Calibrated 3.
   */
  dilateSize: number;
  /** Half-width in px of the coverage band evaluated at a lattice position. */
  lineWindow: number;
  /**
   * A lattice position must cover at least this fraction of the square side
   * (within `lineWindow`). Measured floor on the samples: 0.25 of the side
   * (weakest line coverage on sudokuTest2.jpeg: ~1000 px in a +/-3 band).
   */
  lineCoverageFrac: number;
  /** Cell spacing as a fraction of the square side, lower bound (1/13). */
  spacingMinFrac: number;
  /** Cell spacing as a fraction of the square side, upper bound (1/8). */
  spacingMaxFrac: number;
  /** Refine each lattice position by seeking the coverage max within +/- this many px. */
  refineWindow: number;
  /** Pixels trimmed from each line position when clipping a cell box. */
  cellInset: number;
}

export const DEFAULT_CELL_PARAMS: CellParams = {
  dilateSize: 3,
  lineWindow: 3,
  lineCoverageFrac: 0.25,
  spacingMinFrac: 1 / 13,
  spacingMaxFrac: 1 / 8,
  refineWindow: 6,
  cellInset: 1,
};

/** Inclusive box in canonical-frame coordinates. */
export interface CellBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * One of the 81 cells (row-major, `index = row * 9 + col`). Plain JS - no Mat
 * ownership to manage.
 *
 * A cell is NOT classified empty here: every box keeps grid-line bleed (it is
 * inset 1 px from a ~2 px wide line), and the bleed of a busy page
 * (sudokuTest.jpg: 145-420 px per empty box) overlaps the ink of a light
 * printed glyph (sudokuTest2.jpeg: 271-516 px per clue box), so no ink-count
 * threshold separates them. Stage 4 separates them geometrically, by
 * component shape, and reports the digit for each box.
 */
export interface Cell {
  index: number;
  row: number;
  col: number;
  box: CellBox;
  /** Number of non-zero `squareInk` pixels inside the box. */
  inkCount: number;
}

export interface CellsResult {
  /** The 10 fitted horizontal line positions (y, top to bottom). */
  rowLines: number[];
  /** The 10 fitted vertical line positions (x, left to right). */
  colLines: number[];
  /** 81 cells, row-major. */
  cells: Cell[];
}

/** Ink pixels per row (isRow) or per column of an s x s 0/255 mask. */
function coverage(ink: Uint8Array, s: number, isRow: boolean): number[] {
  const out = new Array<number>(s).fill(0);
  for (let i = 0; i < s; i++) {
    let count = 0;
    for (let j = 0; j < s; j++) {
      if (ink[isRow ? i * s + j : j * s + i] !== 0) count++;
    }
    out[i] = count;
  }
  return out;
}

/**
 * Fit the 10 line positions of one direction from a coverage profile, then
 * refine each position to the local coverage maximum. Returns null when no
 * lattice with 10 qualifying, strictly ordered positions exists.
 */
function fitLattice(profile: number[], s: number, params: CellParams): number[] | null {
  const cumulative = [0];
  for (let i = 0; i < s; i++) cumulative.push(cumulative[i]! + profile[i]!);
  const band = (from: number, to: number): number =>
    cumulative[Math.min(s, to + 1)]! - cumulative[Math.max(0, from)]!;

  const minSpacing = Math.max(2, Math.floor(s * params.spacingMinFrac));
  const maxSpacing = Math.ceil(s * params.spacingMaxFrac);
  const required = params.lineCoverageFrac * s;

  const candidates: Array<{ spacing: number; offset: number; score: number }> = [];
  for (let spacing = minSpacing; spacing <= maxSpacing; spacing++) {
    for (let offset = 0; offset <= spacing; offset++) {
      let score = 0;
      let ok = true;
      for (let k = 0; k < 10; k++) {
        // The last lattice position may run past the square edge; a grid
        // whose final line sits on the border is clamped, not rejected.
        const p = Math.min(offset + k * spacing, s - 1);
        const coverageBand = band(p - params.lineWindow, p + params.lineWindow);
        if (coverageBand < required) {
          ok = false;
          break;
        }
        // Score on the band, not the single row: a row-only score is won by
        // lattices parked on high-coverage rows away from the real lines.
        score += coverageBand;
      }
      if (ok) candidates.push({ spacing, offset, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);

  // Take the highest-scoring lattice whose refined positions are usable: the
  // top-scoring ones are often clamped to the square edge, where two
  // positions refine onto the same line (measured on sudokuTest2.jpeg: the
  // best lattices, sp=48 o=47 and sp=49 o=43, both put the last two
  // positions at 436; rank 6, sp=48 o=0, is the real grid).
  for (const candidate of candidates) {
    const positions = refine(candidate.spacing, candidate.offset, s, band, params);
    if (positions) return positions;
  }
  return null;
}

/**
 * Refine the 10 lattice positions of one direction to local coverage peaks.
 * Returns null when two positions collide (the lattice is not a usable grid).
 */
function refine(
  spacing: number,
  offset: number,
  s: number,
  band: (from: number, to: number) => number,
  params: CellParams,
): number[] | null {
  const positions: number[] = [];
  for (let k = 0; k < 10; k++) {
    const p = Math.min(offset + k * spacing, s - 1);
    let bestPosition = p;
    let bestBand = -1;
    // Scan outwards from the lattice position so ties resolve to the
    // position nearest to it (a dilated line gives a flat coverage plateau).
    for (let d = 0; d <= params.refineWindow; d++) {
      for (const q of d === 0 ? [p] : [p + d, p - d]) {
        if (q < 0 || q >= s) continue;
        const value = band(q - params.lineWindow, q + params.lineWindow);
        if (value > bestBand) {
          bestBand = value;
          bestPosition = q;
        }
      }
    }
    positions.push(bestPosition);
  }

  // Strictly ordered, with room for a cell between every pair of lines.
  for (let i = 1; i < 10; i++) {
    if (positions[i]! - positions[i - 1]! < params.cellInset * 2 + 2) return null;
  }
  return positions;
}

/** Number of non-zero ink pixels inside a box. */
function countInk(ink: Uint8Array, s: number, box: CellBox): number {
  let inkCount = 0;
  for (let y = box.y0; y <= box.y1; y++) {
    for (let x = box.x0; x <= box.x1; x++) {
      if (ink[y * s + x] !== 0) inkCount++;
    }
  }
  return inkCount;
}

/**
 * Extract the 81 cells from a detected grid.
 *
 * Borrows `grid`'s Mats read-only (the caller still owns and deletes them);
 * returns plain JS only, so there is nothing to clean up on the result.
 * The dilated mask it builds for line fitting is owned and deleted here.
 */
export function extractCells(
  grid: GridResult,
  params: CellParams = DEFAULT_CELL_PARAMS,
): CellsResult {
  const s = grid.square.cols;
  const ink = grid.squareInk.data;

  let rowLines: number[] | null;
  let colLines: number[] | null;
  if (params.dilateSize > 1) {
    const dilated = matFromBytes(s, s, new Uint8Array(s * s));
    const kernel = new cv.Mat(params.dilateSize, params.dilateSize, cv.CV_8UC1);
    kernel.data.fill(1);
    try {
      cv.dilate(grid.squareInk, dilated, kernel);
      rowLines = fitLattice(coverage(dilated.data, s, true), s, params);
      colLines = fitLattice(coverage(dilated.data, s, false), s, params);
    } finally {
      kernel.delete();
      dilated.delete();
    }
  } else {
    rowLines = fitLattice(coverage(ink, s, true), s, params);
    colLines = fitLattice(coverage(ink, s, false), s, params);
  }

  if (!rowLines || !colLines) {
    throw new SudokuParseError(
      'GRID_NOT_FOUND',
      `expected 10 horizontal and 10 vertical lattice lines, found ${rowLines ? 10 : 0} and ${colLines ? 10 : 0}`,
    );
  }

  const cells: Cell[] = [];
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const box: CellBox = {
        x0: colLines[c]! + params.cellInset,
        y0: rowLines[r]! + params.cellInset,
        x1: colLines[c + 1]! - params.cellInset,
        y1: rowLines[r + 1]! - params.cellInset,
      };
      cells.push({
        index: r * 9 + c,
        row: r,
        col: c,
        box,
        inkCount: countInk(ink, s, box),
      });
    }
  }
  return { rowLines, colLines, cells };
}
