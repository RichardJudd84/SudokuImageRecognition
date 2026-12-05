// Stage 6: public API — bytes in, puzzle out, SudokuParseError out on failure.
//
// The pipeline is SYNC: cv readiness is handled at module load by `src/cv.ts`
// (see the Stage 1 checkpoint), so callers never deal with async. Every stage
// owns its own Mats; this module deletes the Mats it is handed (preprocess +
// grid results) as it goes, so a caller of `parseSudokuImage` gets plain JS
// back and has nothing to clean up.

import { readFileSync } from 'node:fs';
import { preprocessImage } from './preprocess.js';
import { detectGrid } from './grid.js';
import { extractCells } from './cells.js';
import { recognizeDigits } from './recognize.js';
import { SudokuParseError } from './errors.js';

export { SudokuParseError } from './errors.js';
export type { SudokuParseErrorCode } from './errors.js';

/** The parsed puzzle: 9x9 values, 0 = empty cell, plus the given-clue count. */
export interface SudokuPuzzle {
  grid: number[][];
  /** Number of non-zero givens (the printed clues). */
  clues: number;
}

/**
 * Rows, columns and 3x3 blocks must not contain the same digit twice
 * (0 = empty is ignored). Throws SudokuParseError(INVALID_GRID) naming the
 * offending line; also rejects a malformed 9x9 shape. Exported for tests and
 * for callers that want to validate a hand-built grid.
 */
export function validateGrid(grid: number[][]): void {
  const check = (label: string, cells: number[]): void => {
    const seen = new Set<number>();
    for (const d of cells) {
      if (d === 0) continue;
      if (seen.has(d)) {
        throw new SudokuParseError('INVALID_GRID', `${label}: duplicate digit ${d}`);
      }
      seen.add(d);
    }
  };

  if (grid.length !== 9) {
    throw new SudokuParseError('INVALID_GRID', `grid has ${grid.length} rows, expected 9`);
  }
  for (let r = 0; r < 9; r++) {
    const row = grid[r]!;
    if (row.length !== 9) {
      throw new SudokuParseError('INVALID_GRID', `row ${r} has ${row.length} cells, expected 9`);
    }
    for (const d of row) {
      if (!Number.isInteger(d) || d < 0 || d > 9) {
        throw new SudokuParseError('INVALID_GRID', `row ${r}: value ${d} is not a digit 0..9`);
      }
    }
    check(`row ${r}`, row);
    if (r === 0) {
      for (let c = 0; c < 9; c++) check(`column ${c}`, grid.map((row2) => row2[c]!));
    }
    if (r % 3 === 0) {
      for (let cb = 0; cb < 3; cb++) {
        const block: number[] = [];
        for (let rr = r; rr < r + 3; rr++) {
          for (let cc = cb * 3; cc < cb * 3 + 3; cc++) block.push(grid[rr]![cc]!);
        }
        check(`block r${r / 3}c${cb}`, block);
      }
    }
  }
}

/**
 * Parse Sudoku image bytes (currently JPEG) into a puzzle. Throws
 * SudokuParseError with one of IMAGE_DECODE_FAILED, GRID_NOT_FOUND,
 * CELL_UNRECOGNIZED, INVALID_GRID.
 */
export function parseSudokuImage(bytes: Uint8Array): SudokuPuzzle {
  const pre = preprocessImage(bytes);
  try {
    const grid = detectGrid(pre);
    try {
      const cells = extractCells(grid);
      const rec = recognizeDigits(grid, cells);
      validateGrid(rec.grid);
      return {
        grid: rec.grid,
        clues: rec.grid.flat().filter((d) => d > 0).length,
      };
    } finally {
      grid.square.delete();
      grid.squareInk.delete();
      grid.linesWarped.delete();
    }
  } finally {
    pre.gray.delete();
    pre.ink.delete();
  }
}

/** Parse a JPEG file on disk. */
export function parseSudokuFile(path: string): SudokuPuzzle {
  return parseSudokuImage(readFileSync(path));
}
