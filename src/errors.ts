// Stage 2: shared parse-failure type for the whole pipeline.
//
// Every stage throws SudokuParseError with a fixed code so the public API
// (Stage 6 index.ts wiring) can document a stable contract. Stage 1's jpeg
// wrapper throws IMAGE_DECODE_FAILED; Stage 2 and Stage 3 throw
// GRID_NOT_FOUND; Stage 6 throws INVALID_GRID. A cell whose digit cannot be
// read is NOT an error: it stays empty and is counted in the result's
// `unrecognized`, because one unreadable cell must not abort a scan.

export type SudokuParseErrorCode = 'IMAGE_DECODE_FAILED' | 'GRID_NOT_FOUND' | 'INVALID_GRID';

export class SudokuParseError extends Error {
  readonly code: SudokuParseErrorCode;

  constructor(code: SudokuParseErrorCode, message: string) {
    super(message);
    this.name = 'SudokuParseError';
    this.code = code;
  }
}
