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
// 3. Fit a 10-position line chain: gaps between consecutive positions in
//    [spacingMinFrac, spacingMaxFrac] of the side, every position's coverage
//    in a +/-`lineWindow` band >= `lineCoverageFrac` * side, maximizing total
//    coverage weighted by each position's longest ink run (straightness),
//    with consecutive gaps allowed to differ by at most `gapTol`. A dynamic
//    program (fitLines) walks the positions - not a uniform lattice - because
//    photographed pages are not uniform: a curved page drifts its spacing
//    across the square (sdk_fail_2.jpeg), and a cover title fused into the
//    detected component parks uniform fits a row above the real grid
//    (sdk_fail_1.jpeg). The run weighting and the gap tolerance are what keep
//    the fit off digit stacks and caption bands that out-score real lines on
//    coverage alone.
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

import { dilate } from './img.js';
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
  /**
   * Max change between two consecutive gaps of a line chain, in px. A real
   * lattice changes its spacing smoothly (measured worst step +5 px on
   * sdk_fail_1.jpeg's 34->39; the curved page of sdk_fail_2.jpeg drifts
   * +1..+3 per step), while
   * the chains that fool a pure-coverage fit jump discretely - the digit-stack
   * columns of sdk_fail_2.jpeg go 33,33,51,47,... (+18) and the caption band
   * under the grid of sdk_fail_1.jpeg ends with a +8 step. 5 keeps every true
   * lattice of the five acceptance photos inside the constraint (the DP then
   * bends a line by a pixel or two rather than hop) and rejects both fakes.
   */
  gapTol: number;
  /** Pixels trimmed from each line position when clipping a cell box. */
  cellInset: number;
}

export const DEFAULT_CELL_PARAMS: CellParams = {
  dilateSize: 3,
  lineWindow: 3,
  lineCoverageFrac: 0.25,
  spacingMinFrac: 1 / 13,
  spacingMaxFrac: 1 / 8,
  gapTol: 5,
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
 * One of the 81 cells (row-major, `index = row * 9 + col`). Plain JS.
 *
 * A cell is NOT classified empty here: every box keeps grid-line bleed (it is
 * inset 1 px from a ~2 px wide line), and the bleed of a busy page
 * (sudokuTest.jpg: 126-409 px per empty box, measured at the shipped
 * threshold) overlaps the ink of a light printed glyph (sudokuTest2.jpeg:
 * 285-521 px per clue box), so no ink-count threshold separates them. Stage 4
 * separates them geometrically, by component shape, and reports the digit for
 * each box.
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
 * Longest unbroken ink run per row (isRow) or per column of an s x s mask.
 * The straightness signal of the lattice fit: a dilated grid line is one run
 * of ~the square's side, a row of aligned digits is many short runs.
 */
function runs(ink: Uint8Array, s: number, isRow: boolean): number[] {
  const out = new Array<number>(s).fill(0);
  for (let i = 0; i < s; i++) {
    let best = 0;
    let cur = 0;
    for (let j = 0; j < s; j++) {
      cur = ink[isRow ? i * s + j : j * s + i] !== 0 ? cur + 1 : 0;
      if (cur > best) best = cur;
    }
    out[i] = best;
  }
  return out;
}

/**
 * Fit the 10 line positions of one direction from a coverage profile as a
 * chain of positions with gaps in [spacingMinFrac, spacingMaxFrac] * s, each
 * position's band coverage >= `lineCoverageFrac` * s, maximizing the total
 * coverage weighted by the line's own straightness. A dynamic program over
 * (line index, position, previous gap) with a `gapTol` limit on how much two
 * consecutive gaps may differ; returns null when no chain of 10 qualifying
 * positions exists.
 *
 * Why a DP and not a uniform lattice fit: photographed pages are not uniform.
 * A curved page (sdk_fail_2.jpeg) drifts its line spacing from ~43 to ~52 px
 * across the square, so no single (spacing, offset) pairs with all 10 lines;
 * the best uniform fit stopped at 421 and clipped the bottom border at 435,
 * shifting every row up by one. A cover title fused into the detected
 * component (sdk_fail_1.jpeg) parks high-scoring uniform lattices on the
 * title plateau one row above the real grid. The DP considers every non-
 * uniform chain, so both the curved spacing drift and the inflated component
 * fall out for free.
 *
 * Two extra signals keep the DP off chains that merely *look* like lines in
 * coverage alone. (1) Straightness: a position scores `band * (1 + run / s)`,
 * where `run` is the longest unbroken ink run inside its +/-`lineWindow`
 * band - a real grid line runs the width of the square in one piece (after
 * dilation), while a row of aligned clue digits (sdk_fail_2.jpeg's digit
 * stacks at x 33/66/99) or a caption band (sdk_fail_1.jpeg, y 429) is many
 * short runs at similar total coverage. (2) Gap regularity: the previous-gap
 * dimension plus `gapTol` rejects chains whose spacing jumps between steps -
 * digit stacks (33,33,51,...) and the caption band (+8 step) cannot be
 * assembled into a smooth chain, while a real lattice's smooth drift always
 * can. Measured on the five acceptance photos: both signals are necessary
 * (coverage alone mis-fits both sdk_fail photos) and together they are
 * sufficient without touching the three calibrated samples.
 */
function fitLines(
  profile: number[],
  runProfile: number[],
  s: number,
  params: CellParams,
): number[] | null {
  const cumulative = [0];
  for (let i = 0; i < s; i++) cumulative.push(cumulative[i]! + profile[i]!);
  const band = (from: number, to: number): number =>
    cumulative[Math.min(s, to + 1)]! - cumulative[Math.max(0, from)]!;

  const minGap = Math.max(2, Math.floor(s * params.spacingMinFrac));
  const maxGap = Math.max(minGap + 1, Math.ceil(s * params.spacingMaxFrac));
  const required = params.lineCoverageFrac * s;
  const LINES = 10;
  const NG = maxGap - minGap + 1; // gap values minGap..maxGap as slots

  // score[p]: coverage x straightness when a line sits at p; -1 below the floor.
  const score = new Float64Array(s).fill(-1);
  for (let p = 0; p < s; p++) {
    const v = band(p - params.lineWindow, p + params.lineWindow);
    if (v < required) continue;
    let run = 0;
    for (let q = Math.max(0, p - params.lineWindow); q <= Math.min(s - 1, p + params.lineWindow); q++) {
      if (runProfile[q]! > run) run = runProfile[q]!;
    }
    score[p] = v * (1 + run / s);
  }

  const NEG = -Infinity;
  // best[k][p * NG + slot]: best total for a chain of k+1 lines whose last
  // sits at p with previous gap minGap + slot. The k = 0 layer has a single
  // dummy slot per position (stride 1): no gap chosen yet.
  const best: Float64Array[] = [];
  const predP: Int32Array[] = [];
  const predSlot: Int32Array[] = [];
  let prev = new Float64Array(s).fill(NEG);
  for (let p = 0; p < s; p++) {
    const v = score[p]!;
    if (v >= 0) prev[p] = v;
  }
  best.push(prev);
  predP.push(new Int32Array(s).fill(-1));
  predSlot.push(new Int32Array(s).fill(-1));

  for (let k = 1; k < LINES; k++) {
    const cur = new Float64Array(s * NG).fill(NEG);
    const argP = new Int32Array(s * NG).fill(-1);
    const argSlot = new Int32Array(s * NG).fill(-1);
    for (let p = 0; p < s; p++) {
      const sc = score[p]!;
      // A position below the coverage floor cannot host a line.
      if (sc < 0) continue;
      for (let g = minGap; g <= maxGap; g++) {
        const pp = p - g;
        if (pp < 0) continue;
        // The first transition has no previous gap to be smooth about; later
        // ones only accept predecessor gaps within gapTol of g.
        const slotLo = k === 1 ? 0 : Math.max(0, g - params.gapTol - minGap);
        const slotHi = k === 1 ? NG - 1 : Math.min(NG - 1, g + params.gapTol - minGap);
        let bv = NEG;
        let bs = -1;
        for (let slot = slotLo; slot <= slotHi; slot++) {
          const v = prev[k === 1 ? pp : pp * NG + slot]!;
          if (v > bv) {
            bv = v;
            bs = slot;
          }
        }
        if (bv <= NEG) continue;
        const slot = g - minGap;
        const tot = bv + sc;
        if (tot > cur[p * NG + slot]!) {
          cur[p * NG + slot] = tot;
          argP[p * NG + slot] = pp;
          argSlot[p * NG + slot] = bs;
        }
      }
    }
    best.push(cur);
    predP.push(argP);
    predSlot.push(argSlot);
    prev = cur;
  }

  // Best chain end: the highest best[9][p, slot]; walk the predecessors back.
  let endP = -1;
  let endSlot = -1;
  let endScore = NEG;
  for (let p = 0; p < s; p++) {
    for (let slot = 0; slot < NG; slot++) {
      const v = best[LINES - 1]![p * NG + slot]!;
      if (v > endScore) {
        endScore = v;
        endP = p;
        endSlot = slot;
      }
    }
  }
  if (endP < 0) return null;

  const positions = new Array<number>(LINES);
  let p = endP;
  let slot = endSlot;
  for (let k = LINES - 1; k >= 1; k--) {
    positions[k] = p;
    const idx = p * NG + slot;
    p = predP[k]![idx]!;
    slot = predSlot[k]![idx]!;
  }
  positions[0] = p;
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
 * Extract the 81 cells from a detected grid. Borrows `grid` read-only and
 * returns plain JS; the dilated plane it builds for line fitting is
 * internal.
 */
export function extractCells(grid: GridResult, params: CellParams = DEFAULT_CELL_PARAMS): CellsResult {
  const s = grid.outputSize;
  const ink = grid.squareInk.data;

  let rowLines: number[] | null;
  let colLines: number[] | null;
  if (params.dilateSize > 1) {
    // A k x k square structuring element is (k-1)/2 iterations of 3x3.
    const dilated = dilate(grid.squareInk, (params.dilateSize - 1) / 2);
    rowLines = fitLines(
      coverage(dilated.data, s, true),
      runs(dilated.data, s, true),
      s,
      params,
    );
    colLines = fitLines(
      coverage(dilated.data, s, false),
      runs(dilated.data, s, false),
      s,
      params,
    );
  } else {
    rowLines = fitLines(coverage(ink, s, true), runs(ink, s, true), s, params);
    colLines = fitLines(coverage(ink, s, false), runs(ink, s, false), s, params);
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
