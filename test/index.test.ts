import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseSudokuFile, parseSudokuImage } from '../src/index.js';
import { SudokuParseError } from '../src/errors.js';

const JPEG_PATH = fileURLToPath(new URL('fixtures/sample-1.jpg', import.meta.url));
const JPEG2_PATH = fileURLToPath(new URL('fixtures/sample-2.jpg', import.meta.url));
const JPEG3_PATH = fileURLToPath(new URL('fixtures/sample-3.jpg', import.meta.url));
const BLANK_PATH = fileURLToPath(new URL('fixtures/blank.jpg', import.meta.url));

/** The 30 printed clues of sample-1.jpg (Stage 5 checkpoint). */
const GT = [
  [1, 8, 0, 0, 6, 2, 0, 0, 7],
  [0, 0, 2, 0, 0, 0, 0, 0, 3],
  [4, 5, 6, 0, 9, 0, 8, 0, 0],
  [0, 7, 0, 6, 0, 0, 1, 0, 8],
  [5, 0, 1, 0, 4, 0, 0, 0, 0],
  [0, 0, 0, 3, 0, 0, 5, 0, 0],
  [8, 0, 0, 0, 3, 0, 0, 0, 4],
  [2, 0, 0, 0, 0, 4, 0, 0, 5],
  [0, 3, 0, 0, 0, 7, 6, 0, 0],
];

/**
 * The 26 printed clues of sample-2.jpg - a printed book page, read cell by
 * cell (no row, column or 3x3 box contains a duplicate). Smaller, lighter glyphs
 * than sample-1.jpg, and one digit (r7c8) printed flush against the grid line.
 */
const GT2 = [
  [2, 0, 0, 6, 0, 7, 0, 0, 4],
  [0, 9, 6, 0, 0, 0, 2, 3, 0],
  [0, 0, 0, 0, 9, 0, 0, 0, 0],
  [0, 4, 5, 0, 0, 0, 7, 8, 0],
  [0, 3, 0, 0, 8, 0, 0, 4, 0],
  [9, 0, 0, 2, 0, 4, 0, 0, 5],
  [0, 0, 0, 0, 0, 0, 0, 0, 0],
  [7, 0, 9, 0, 0, 0, 4, 0, 3],
  [0, 0, 0, 4, 0, 1, 0, 0, 0],
];

/**
 * The 36 printed clues of sample-3.jpg - a book page photographed at
 * 1448x2573, read cell by cell (no row, column or 3x3 box contains a duplicate).
 * The smallest print of the three samples: digits are 19-21 px tall in
 * 46-48 px boxes.
 */
const GT3 = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0],
  [9, 8, 0, 2, 0, 7, 0, 4, 5],
  [0, 2, 0, 8, 6, 3, 0, 7, 0],
  [0, 5, 2, 1, 0, 6, 3, 9, 0],
  [0, 0, 6, 0, 0, 0, 4, 0, 0],
  [0, 9, 8, 4, 0, 2, 7, 6, 0],
  [0, 4, 0, 6, 3, 8, 0, 2, 0],
  [2, 6, 0, 7, 0, 1, 0, 3, 4],
  [0, 0, 0, 0, 0, 0, 0, 0, 0],
];

describe('parseSudokuFile(sample-1.jpg)', () => {
  const puzzle = parseSudokuFile(JPEG_PATH);

  it('reads the 30 printed clues and 51 empty cells exactly', () => {
    expect(puzzle.grid).toEqual(GT);
    expect(puzzle.clues).toBe(30);
    expect(puzzle.unrecognized).toBe(0);
    expect(puzzle.grid.flat().filter((d) => d === 0)).toHaveLength(51);
  });

  it('is repeatable: a second parse of the same bytes gives the same puzzle', () => {
    // Stages borrow their inputs read-only, so a re-parse rebuilds the same
    // planes and the same grid - nothing in the pipeline mutates its arguments.
    expect(parseSudokuImage(readFileSync(JPEG_PATH))).toEqual(puzzle);
    expect(parseSudokuFile(JPEG_PATH)).toEqual(puzzle);
  });

  it('exposes the per-cell recognitions behind the grid', () => {
    // Row-major: position r * 9 + c is the cell at row r, col c, and its digit
    // is the grid value - the confidence fields (score / margin / runnerUp /
    // componentArea) ride along so a caller can flag uncertain reads itself.
    expect(puzzle.recognitions).toHaveLength(81);
    for (let r = 0; r < 9; r++) {
      for (let c = 0; c < 9; c++) {
        const rc = puzzle.recognitions[r * 9 + c]!;
        expect(rc.row).toBe(r);
        expect(rc.col).toBe(c);
        expect(rc.digit).toBe(puzzle.grid[r]![c]);
      }
    }
    const clue = puzzle.recognitions.find((rc) => rc.digit > 0)!;
    expect(clue.score).toBeGreaterThan(0);
    expect(clue.componentArea).toBeGreaterThan(0);
  });
});

describe('parseSudokuFile(sample-2.jpg)', () => {
  const puzzle = parseSudokuFile(JPEG2_PATH);

  it('reads the 26 printed clues and 55 empty cells exactly', () => {
    // Stage 9 anchor: a printed book page with lighter, smaller glyphs than
    // sample-1.jpg, including r7c8, a digit printed flush against the grid
    // line, and r3c2, a `5` that binary ink metrics classify as `6`.
    expect(puzzle.grid).toEqual(GT2);
    expect(puzzle.clues).toBe(26);
    expect(puzzle.unrecognized).toBe(0);
    expect(puzzle.grid.flat().filter((d) => d === 0)).toHaveLength(55);
  });

  it('is repeatable', () => {
    expect(parseSudokuImage(readFileSync(JPEG2_PATH))).toEqual(puzzle);
    expect(parseSudokuFile(JPEG2_PATH)).toEqual(puzzle);
  });
});

describe('parseSudokuFile(sample-3.jpg)', () => {
  const puzzle = parseSudokuFile(JPEG3_PATH);

  it('reads the 36 printed clues and 45 empty cells exactly', () => {
    // Stage 10 anchor: the smallest print of the samples - thin `1` and `7`
    // strokes (77-92 ink px after dilation) survive the component filter, and
    // every grid-line bleed in the 45 empty boxes is rejected.
    expect(puzzle.grid).toEqual(GT3);
    expect(puzzle.clues).toBe(36);
    expect(puzzle.unrecognized).toBe(0);
    expect(puzzle.grid.flat().filter((d) => d === 0)).toHaveLength(45);
  });

  it('is repeatable', () => {
    expect(parseSudokuImage(readFileSync(JPEG3_PATH))).toEqual(puzzle);
    expect(parseSudokuFile(JPEG3_PATH)).toEqual(puzzle);
  });
});

describe('parseSudokuImage failure paths', () => {
  function codeOf(fn: () => unknown): string {
    try {
      fn();
    } catch (e) {
      if (e instanceof SudokuParseError) return e.code;
      throw new Error('not a SudokuParseError: ' + String(e));
    }
    return 'NO_THROW';
  }

  it('IMAGE_DECODE_FAILED for bytes that are not a JPEG', () => {
    expect(codeOf(() => parseSudokuImage(new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7])))).toBe('IMAGE_DECODE_FAILED');
    expect(codeOf(() => parseSudokuImage(new Uint8Array(0)))).toBe('IMAGE_DECODE_FAILED');
    expect(codeOf(() => parseSudokuImage(new Uint8Array(64 * 64)))).toBe('IMAGE_DECODE_FAILED');
  });

  it('GRID_NOT_FOUND for an image with no square grid (blank fixture)', () => {
    expect(codeOf(() => parseSudokuFile(BLANK_PATH))).toBe('GRID_NOT_FOUND');
  });
});
