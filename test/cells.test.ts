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

  it('finds exactly 10 horizontal and 10 vertical line bands', () => {
    expect(res.hBands).toHaveLength(10);
    expect(res.vBands).toHaveLength(10);
    for (const bands of [res.hBands, res.vBands]) {
      for (let i = 0; i < bands.length; i++) {
        expect(bands[i]!.start).toBeLessThanOrEqual(bands[i]!.end);
        if (i + 1 < bands.length) {
          // Disjoint, ordered: each band starts after the previous one ends.
          expect(bands[i]!.end).toBeLessThan(bands[i + 1]!.start);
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

  it('places every cell box strictly between the adjacent line bands', () => {
    for (const cell of res.cells) {
      const vb = res.vBands[cell.col]!;
      const vbn = res.vBands[cell.col + 1]!;
      const hb = res.hBands[cell.row]!;
      const hbn = res.hBands[cell.row + 1]!;
      const { x0, y0, x1, y1 } = cell.box;
      expect(x0).toBeGreaterThan(vb.end);
      expect(x1).toBeLessThan(vbn.start);
      expect(y0).toBeGreaterThan(hb.end);
      expect(y1).toBeLessThan(hbn.start);
      expect(x0).toBeLessThan(x1);
      expect(y0).toBeLessThan(y1);
    }
  });

  it('keeps crops strictly binary (0/255) and inkCount-consistent', () => {
    for (const cell of res.cells) {
      expect(cell.ink.length).toBe(cell.width * cell.height);
      let nz = 0;
      for (const v of cell.ink) {
        if (v === 255) nz++;
        else if (v !== 0) expect.fail('non-binary crop value: ' + v);
      }
      expect(nz).toBe(cell.inkCount);
      if (cell.inkCount === 0) {
        expect(cell.width).toBe(0);
        expect(cell.height).toBe(0);
      }
    }
  });

  it('marks a cell empty exactly when inkCount < emptyInkMin', () => {
    for (const cell of res.cells) {
      expect(cell.empty).toBe(cell.inkCount < DEFAULT_CELL_PARAMS.emptyInkMin);
    }
  });

  it('sample puzzle is essentially full: 80 non-empty, 1 empty', () => {
    // Calibrated anchor (Stage 3 checkpoint): 80 digit cells (60..648 px),
    // one 19-px line-remnant streak. Recalibrate if the pipeline changes.
    const nonEmpty = res.cells.filter((c) => !c.empty).length;
    expect(nonEmpty).toBe(80);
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

  it('flags exactly the cells with enough ink as non-empty', () => {
    const mask = new Uint8Array(S * S);
    drawLines(mask);
    // Cell (0,0), box x/y 1..48: 10x10 block at (5,5) -> 100 px >= emptyInkMin.
    stampRect(mask, 5, 5, 10, 10);
    // Cell (4,6): 10x2 block -> 20 px < emptyInkMin (30) -> still empty.
    stampRect(mask, 6 * 49 + 10, 4 * 49 + 10, 10, 2);
    const grid = syntheticGrid(mask);
    try {
      const res = extractCells(grid);
      expect(res.hBands).toHaveLength(10);
      expect(res.vBands).toHaveLength(10);

      expect(res.cells[0]!.empty).toBe(false);
      expect(res.cells[0]!.inkCount).toBe(100);
      expect(res.cells[0]!.width).toBe(10);
      expect(res.cells[0]!.height).toBe(10);
      for (const v of res.cells[0]!.ink) expect(v).toBe(255);

      expect(res.cells[4 * 9 + 6]!.empty).toBe(true);
      expect(res.cells[4 * 9 + 6]!.inkCount).toBe(20);

      for (const c of res.cells) {
        if (c.index !== 0 && c.index !== 4 * 9 + 6) {
          expect(c.empty).toBe(true);
          expect(c.inkCount).toBe(0);
          expect(c.width).toBe(0);
          expect(c.height).toBe(0);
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
