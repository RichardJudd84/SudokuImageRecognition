import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseSudokuFile, parseSudokuImage, validateGrid } from '../src/index.js';
import { SudokuParseError } from '../src/errors.js';

const JPEG_PATH = fileURLToPath(new URL('../sudokuTest.jpg', import.meta.url));
const JPEG2_PATH = fileURLToPath(new URL('../sudokuTest2.jpeg', import.meta.url));
const JPEG3_PATH = fileURLToPath(new URL('../sudokuTest3.jpeg', import.meta.url));
const BLANK_PATH = fileURLToPath(new URL('fixtures/blank.jpg', import.meta.url));

/** The 30 printed clues of sudokuTest.jpg (Stage 5 checkpoint). */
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
 * The 26 printed clues of sudokuTest2.jpeg - a printed book page, read cell by
 * cell (no row, column or 3x3 box contains a duplicate). Smaller, lighter glyphs
 * than sudokuTest.jpg, and one digit (r7c8) printed flush against the grid line.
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
 * The 36 printed clues of sudokuTest3.jpeg - a book page photographed at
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

const copy = (grid: number[][]) => grid.map((row) => [...row]);
const set = (grid: number[][], row: number, col: number, v: number): void => {
  grid[row]![col] = v;
};

describe('parseSudokuFile(sudokuTest.jpg)', () => {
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
});

describe('parseSudokuFile(sudokuTest2.jpeg)', () => {
  const puzzle = parseSudokuFile(JPEG2_PATH);

  it('reads the 26 printed clues and 55 empty cells exactly', () => {
    // Stage 9 anchor: a printed book page with lighter, smaller glyphs than
    // sudokuTest.jpg, including r7c8, a digit printed flush against the grid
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

describe('parseSudokuFile(sudokuTest3.jpeg)', () => {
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

describe('validateGrid', () => {
  it('accepts the sample puzzle, an all-zero grid and a full solution', () => {
    expect(() => validateGrid(GT)).not.toThrow();
    expect(() => validateGrid(new Array(9).fill(0).map(() => new Array(9).fill(0)))).not.toThrow();
    expect(() =>
      validateGrid([
        [5, 3, 4, 6, 7, 8, 9, 1, 2],
        [6, 7, 2, 1, 9, 5, 3, 4, 8],
        [1, 9, 8, 3, 4, 2, 5, 6, 7],
        [8, 5, 9, 7, 6, 1, 4, 2, 3],
        [4, 2, 6, 8, 5, 3, 7, 9, 1],
        [7, 1, 3, 9, 2, 4, 8, 5, 6],
        [9, 6, 1, 5, 3, 7, 2, 8, 4],
        [2, 8, 7, 4, 1, 9, 6, 3, 5],
        [3, 4, 5, 2, 8, 6, 1, 7, 9],
      ]),
    ).not.toThrow();
  });

  it('flags a row duplicate', () => {
    const g = copy(GT);
    set(g, 0, 2, 1); // row 0 already has a 1 at col 0
    expect(() => validateGrid(g)).toThrow(/row 0: duplicate digit 1/);
  });

  it('flags a column duplicate', () => {
    const g = copy(GT);
    set(g, 3, 0, 1); // column 0 already has a 1 at row 0
    expect(() => validateGrid(g)).toThrow(/column 0: duplicate digit 1/);
  });

  it('flags a 3x3 block duplicate', () => {
    const g = copy(GT);
    set(g, 1, 1, 4); // block r0c0 already has a 4 at r2c1 (row 1 and column 1 stay clean)
    expect(() => validateGrid(g)).toThrow(/block r0c0: duplicate digit 4/);
  });

  it('rejects a malformed grid shape', () => {
    const short = copy(GT);
    short[4]!.push(0);
    expect(() => validateGrid(short)).toThrow(/row 4 has 10 cells/);
    expect(() => validateGrid(GT.slice(0, 8))).toThrow(/grid has 8 rows/);
  });

  it('rejects values outside 0..9', () => {
    const g = copy(GT);
    set(g, 0, 0, 10);
    expect(() => validateGrid(g)).toThrow(/row 0: value 10 is not a digit/);
    const h = copy(GT);
    set(h, 8, 8, -1);
    expect(() => validateGrid(h)).toThrow(/row 8: value -1 is not a digit/);
  });
});
