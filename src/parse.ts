// Stage 6: public API — bytes in, puzzle out, SudokuParseError out on failure.
//
// The pipeline is SYNC: every stage owns its planes, so a caller of
// `parseSudokuImage` gets plain JS back and has nothing to clean up.
//
// This module is browser-safe: no Node built-ins, no filesystem. It is the
// entry point the web app imports (`sudoku-image-recognition/browser`).
// `src/index.ts` adds the Node-only `parseSudokuFile` on top.

import { preprocessImage } from './preprocess.js';
import { detectGrid } from './grid.js';
import { extractCells } from './cells.js';
import { recognizeDigits, type CellRecognition } from './recognize.js';

export { SudokuParseError } from './errors.js';
export type { SudokuParseErrorCode } from './errors.js';
export type { CellRecognition } from './recognize.js';

/**
 * The parsed puzzle: 9x9 values, 0 = empty cell, plus the given-clue count,
 * the number of cells that had ink in them but matched no template (`digit` 0
 * with a `componentArea`) — the cells a user should check by eye — and the
 * per-cell recognitions behind the grid: every cell's `score` / `margin` /
 * `runnerUp` / `componentArea`, so a caller can flag the reads it is not
 * confident about instead of taking the grid at face value.
 */
export interface SudokuPuzzle {
  grid: number[][];
  /** Number of non-zero givens (the printed clues). */
  clues: number;
  /** Cells with a surviving component that no template matched. */
  unrecognized: number;
  /** The 81 per-cell recognitions behind `grid`, row-major. */
  recognitions: CellRecognition[];
}

/**
 * Parse Sudoku image bytes (currently JPEG) into a puzzle. Throws
 * SudokuParseError with IMAGE_DECODE_FAILED or GRID_NOT_FOUND. A cell that
 * cannot be read is not an error: it is left empty and counted in
 * `unrecognized`. Duplicate digits are not an error either: the grid is
 * returned as recognized, and `recognitions` carries the per-cell confidence
 * so the caller can flag the reads it should have the user check (a duplicate
 * usually means one of the two is a misread, and rejecting the whole photo
 * over it throws away the other 80 cells).
 */
export function parseSudokuImage(bytes: Uint8Array): SudokuPuzzle {
  const pre = preprocessImage(bytes);
  const grid = detectGrid(pre);
  const cells = extractCells(grid);
  const rec = recognizeDigits(grid, cells);
  return {
    grid: rec.grid,
    clues: rec.grid.flat().filter((d) => d > 0).length,
    unrecognized: rec.recognitions.filter((rc) => rc.digit === 0 && rc.componentArea > 0).length,
    recognitions: rec.recognitions,
  };
}
