// Stage 6 (continued): the Node-facing entry point.
//
// The browser-safe API lives in `src/parse.ts` (imported from
// `sudoku-image-recognition/browser`). This module re-exports it and adds the
// Node-only convenience `parseSudokuFile`.

import { readFileSync } from 'node:fs';
import { parseSudokuImage, type SudokuPuzzle } from './parse.js';

export { SudokuParseError, parseSudokuImage } from './parse.js';
export type { SudokuPuzzle, SudokuParseErrorCode, CellRecognition } from './parse.js';

/** Parse a JPEG file on disk. */
export function parseSudokuFile(path: string): SudokuPuzzle {
  return parseSudokuImage(readFileSync(path));
}
