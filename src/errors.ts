// Stage 2: shared parse-failure type for the whole pipeline.
//
// Every stage throws SudokuParseError with a fixed code so the public API
// (Stage 6 index.ts wiring) can document a stable contract. Stage 1's jpeg
// wrapper throws IMAGE_DECODE_FAILED; Stage 2 and Stage 3 throw
// GRID_NOT_FOUND. Those are the only failures: a scan result is data, not a
// verdict. A cell whose digit cannot be read is NOT an error — it stays empty
// and is counted in the result's `unrecognized` — and a grid whose givens
// repeat in a row, column or 3x3 block is returned as-is, because the
// duplicate is almost certainly one misread cell and the per-cell
// `recognitions` carry the confidence to flag it. Rejecting the whole photo
// over one cell throws away the other 80.

export type SudokuParseErrorCode = 'IMAGE_DECODE_FAILED' | 'GRID_NOT_FOUND';

export class SudokuParseError extends Error {
  readonly code: SudokuParseErrorCode;

  constructor(code: SudokuParseErrorCode, message: string) {
    super(message);
    this.name = 'SudokuParseError';
    this.code = code;
  }
}
