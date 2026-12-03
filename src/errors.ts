// Stage 2: shared parse-failure type for the whole pipeline.
//
// Every stage throws SudokuParseError with a fixed code so the public API
// (Stage 6 index.ts wiring) can document a stable contract. Stage 1's jpeg
// wrapper throws IMAGE_DECODE_FAILED; Stage 2 throws GRID_NOT_FOUND; Stage
// 3/5 will throw CELL_UNRECOGNIZED / INVALID_GRID.

export type SudokuParseErrorCode =
  | 'IMAGE_DECODE_FAILED'
  | 'GRID_NOT_FOUND'
  | 'CELL_UNRECOGNIZED'
  | 'INVALID_GRID';

export class SudokuParseError extends Error {
  readonly code: SudokuParseErrorCode;

  constructor(code: SudokuParseErrorCode, message: string) {
    super(message);
    this.name = 'SudokuParseError';
    this.code = code;
  }
}
