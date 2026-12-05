import { afterAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { preprocessImage } from '../src/preprocess.js';
import { detectGrid, DEFAULT_GRID_PARAMS, type GridResult } from '../src/grid.js';
import { extractCells, DEFAULT_CELL_PARAMS } from '../src/cells.js';
import { matFromBytes } from '../src/cv.js';
import { SudokuParseError } from '../src/errors.js';

const JPEG_PATH = fileURLToPath(new URL('../sudokuTest.jpg', import.meta.url));
const S = DEFAULT_GRID_PARAMS.outputSize; // 441

/** Ground truth of sudokuTest.jpg (0 = empty cell). */
const CLUES = [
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

describe('extractCells(sudokuTest.jpg)', () => {
  const bytes = readFileSync(JPEG_PATH);
  const pre = preprocessImage(bytes);
  const grid = detectGrid(pre);
  const res = extractCells(grid);

  afterAll(() => {
    grid.square.delete();
    grid.squareInk.delete();
    grid.linesWarped.delete();
    pre.gray.delete();
    pre.ink.delete();
  });

  it('finds exactly 10 horizontal and 10 vertical lattice line positions', () => {
    expect(res.rowLines).toHaveLength(10);
    expect(res.colLines).toHaveLength(10);
    for (const positions of [res.rowLines, res.colLines]) {
      for (let i = 0; i < positions.length; i++) {
        expect(positions[i]).toBeGreaterThanOrEqual(0);
        expect(positions[i]).toBeLessThan(S);
        if (i + 1 < positions.length) {
          // Ordered, with room for a cell between neighbouring lines.
          expect(positions[i]!).toBeLessThan(positions[i + 1]!);
        }
      }
    }
  });

  it('returns 81 cells in row-major order with matching row/col', () => {
    expect(res.cells).toHaveLength(81);
    for (const cell of res.cells) {
      expect(cell.index).toBe(cell.row * 9 + cell.col);
    }
  });

  it('places every cell box strictly between the adjacent line positions', () => {
    for (const cell of res.cells) {
      const { x0, y0, x1, y1 } = cell.box;
      expect(x0).toBeGreaterThan(res.colLines[cell.col]!);
      expect(x1).toBeLessThan(res.colLines[cell.col + 1]!);
      expect(y0).toBeGreaterThan(res.rowLines[cell.row]!);
      expect(y1).toBeLessThan(res.rowLines[cell.row + 1]!);
      expect(x0).toBeLessThan(x1);
      expect(y0).toBeLessThan(y1);
    }
  });

  it('counts the ink inside every box, matching squareInk', () => {
    const ink = grid.squareInk.data;
    for (const cell of res.cells) {
      let counted = 0;
      for (let y = cell.box.y0; y <= cell.box.y1; y++) {
        for (let x = cell.box.x0; x <= cell.box.x1; x++) {
          if (ink[y * S + x]! !== 0) counted++;
        }
      }
      expect(cell.inkCount).toBe(counted);
    }
  });

  it('keeps line bleed in every box (ink-count cannot classify a cell)', () => {
    // Calibrated anchor (Stage 9): boxes are inset 1 px from a ~2 px wide line,
    // so no box is ink-free. On sudokuTest.jpg the 51 empty cells measure
    // 145-420 px of bleed and the 30 clue cells 473-747 px; on sudokuTest2.jpeg
    // the lightest clue cell measures 271 px - inside the empty-cell range of
    // sample 1, so no single threshold separates the classes. Stage 5 separates
    // them geometrically, by component shape.
    const clueInk = res.cells.filter((c) => CLUES[c.row]![c.col]! > 0).map((c) => c.inkCount);
    const emptyInk = res.cells.filter((c) => CLUES[c.row]![c.col]! === 0).map((c) => c.inkCount);
    expect(clueInk).toHaveLength(30);
    expect(Math.min(...clueInk)).toBeGreaterThanOrEqual(473);
    expect(Math.max(...clueInk)).toBeLessThanOrEqual(747);
    expect(emptyInk).toHaveLength(51);
    for (const v of emptyInk) {
      expect(v).toBeGreaterThanOrEqual(145);
      expect(v).toBeLessThanOrEqual(420);
    }
  });
});

describe('extractCells(synthetic 441x441 grid)', () => {
  // 10 full-width horizontal lines and 10 full-height vertical lines at
  // 0, 49, ..., 392, 440 (last gap 48 px) -> 48 px cell interiors.
  const linePos = [0, 49, 98, 147, 196, 245, 294, 343, 392, 440];

  function drawLines(mask: Uint8Array): void {
    for (const y of linePos) for (let x = 0; x < S; x++) mask[y * S + x] = 255;
    for (const x of linePos) for (let y = 0; y < S; y++) mask[y * S + x] = 255;
  }

  function stampRect(mask: Uint8Array, x: number, y: number, w: number, h: number): void {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) mask[(y + j) * S + (x + i)] = 255;
  }

  function syntheticGrid(mask: Uint8Array): GridResult {
    return {
      square: matFromBytes(S, S, new Uint8Array(S * S)),
      squareInk: matFromBytes(S, S, mask),
      linesWarped: matFromBytes(S, S, new Uint8Array(S * S)),
      corners: {
        tl: { x: 0, y: 0 },
        tr: { x: S - 1, y: 0 },
        br: { x: S - 1, y: S - 1 },
        bl: { x: 0, y: S - 1 },
      },
    };
  }

  function deleteGrid(grid: GridResult): void {
    grid.square.delete();
    grid.squareInk.delete();
    grid.linesWarped.delete();
  }

  it('counts ink for stamped content, bleed for empty cells', () => {
    const mask = new Uint8Array(S * S);
    drawLines(mask);
    // Cell (0,0): 24x24 block = 576 px, plus line bleed.
    stampRect(mask, 10, 10, 24, 24);
    // Cell (4,6): 10x10 block = 100 px, plus line bleed.
    stampRect(mask, 6 * 49 + 10, 4 * 49 + 10, 10, 10);
    const grid = syntheticGrid(mask);
    try {
      const res = extractCells(grid);
      expect(res.rowLines).toHaveLength(10);
      expect(res.colLines).toHaveLength(10);
      for (let i = 0; i < 10; i++) {
        // The lattice is uniform, so fitted positions track the true lines to
        // within the refine window: line/line intersections add coverage rows
        // beside a line, skewing the refined peak by a few px at the edges.
        expect(Math.abs(res.rowLines[i]! - linePos[i]!)).toBeLessThanOrEqual(
          DEFAULT_CELL_PARAMS.refineWindow,
        );
        expect(Math.abs(res.colLines[i]! - linePos[i]!)).toBeLessThanOrEqual(
          DEFAULT_CELL_PARAMS.refineWindow,
        );
      }

      expect(res.cells[0]!.inkCount).toBeGreaterThanOrEqual(576);
      expect(res.cells[4 * 9 + 6]!.inkCount).toBeGreaterThanOrEqual(100);
      expect(res.cells[4 * 9 + 6]!.inkCount).toBeLessThan(450);

      // Cells without content hold line bleed only. The lattice fit refines
      // positions within +/-refineWindow, so a box can keep a full line inside
      // it (measured 94 px per box here); synthetic lines are 1 px wide, so
      // that bleed stays far below any real glyph (measured 271-747 px on the
      // two samples).
      for (const c of res.cells) {
        if (c.index !== 0 && c.index !== 4 * 9 + 6) {
          expect(c.inkCount).toBeGreaterThanOrEqual(0);
          expect(c.inkCount).toBeLessThan(450);
        }
      }
    } finally {
      deleteGrid(grid);
    }
  });

  it('throws GRID_NOT_FOUND for a border-only mask (2+2 bands)', () => {
    const mask = new Uint8Array(S * S);
    for (let x = 0; x < S; x++) {
      mask[0 * S + x] = 255;
      mask[(S - 1) * S + x] = 255;
    }
    for (let y = 0; y < S; y++) {
      mask[y * S + 0] = 255;
      mask[y * S + (S - 1)] = 255;
    }
    const grid = syntheticGrid(mask);
    let err: unknown;
    try {
      extractCells(grid);
    } catch (e) {
      err = e;
    } finally {
      deleteGrid(grid);
    }
    expect(err).toBeInstanceOf(SudokuParseError);
    expect((err as SudokuParseError).code).toBe('GRID_NOT_FOUND');
  });

  it('throws GRID_NOT_FOUND for a blank mask (0 bands)', () => {
    const grid = syntheticGrid(new Uint8Array(S * S));
    let err: unknown;
    try {
      extractCells(grid);
    } catch (e) {
      err = e;
    } finally {
      deleteGrid(grid);
    }
    expect(err).toBeInstanceOf(SudokuParseError);
    expect((err as SudokuParseError).code).toBe('GRID_NOT_FOUND');
  });
});
