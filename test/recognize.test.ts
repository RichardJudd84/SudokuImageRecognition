import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { preprocessImage } from '../src/preprocess.js';
import { detectGrid, DEFAULT_GRID_PARAMS, type GridResult } from '../src/grid.js';
import { extractCells } from '../src/cells.js';
import {
  recognizeDigits,
  pickDigit,
  DEFAULT_RECOGNIZE_PARAMS,
  type RecognizeResult,
  type Component,
} from '../src/recognize.js';
import { digitTemplates, templateToBytes, TEMPLATE_HEIGHT, type DigitTemplate } from '../src/templates.js';
import { planeFromBytes } from '../src/img.js';

const JPEG_PATH = fileURLToPath(new URL('../sudokuTest.jpg', import.meta.url));
const JPEG2_PATH = fileURLToPath(new URL('../sudokuTest2.jpeg', import.meta.url));
const JPEG3_PATH = fileURLToPath(new URL('../sudokuTest3.jpeg', import.meta.url));
const S = DEFAULT_GRID_PARAMS.outputSize; // 441

/**
 * The 30 printed clues of sudokuTest.jpg, read cell by cell from the box
 * renders (no row, column or 3x3 box contains a duplicate). The boxes are
 * inset from the line centres, so a digit visually straddling a line belongs
 * to the box whose interior contains its component.
 */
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

describe('recognizeDigits(sudokuTest.jpg)', () => {
  const pre = preprocessImage(readFileSync(JPEG_PATH));
  const grid = detectGrid(pre);
  const cells = extractCells(grid);
  const res: RecognizeResult = recognizeDigits(grid, cells);

  it('reads the 30 printed clues and 51 empty cells exactly', () => {
    expect(res.grid).toEqual(GT);
    expect(res.grid.flat().filter((d) => d > 0)).toHaveLength(30);
    for (const row of res.grid) expect(row).toHaveLength(9);
  });

  it('returns 81 recognitions in row-major order, consistent with the grid', () => {
    expect(res.recognitions).toHaveLength(81);
    for (const rc of res.recognitions) {
      expect(rc.index).toBe(rc.row * 9 + rc.col);
      expect(res.grid[rc.row]![rc.col]).toBe(rc.digit);
    }
  });

  it('every recognized digit clears minScore with a minMargin lead', () => {
    const { minScore, minMargin } = DEFAULT_RECOGNIZE_PARAMS;
    for (const rc of res.recognitions) {
      if (rc.digit === 0) continue;
      expect(rc.digit).toBeGreaterThanOrEqual(1);
      expect(rc.digit).toBeLessThanOrEqual(9);
      expect(rc.score).toBeGreaterThanOrEqual(minScore);
      expect(rc.margin).toBeGreaterThanOrEqual(minMargin);
      expect(rc.runnerUp).not.toBe(rc.digit);
    }
  });

  it('recognizes every clue digit in at least one cell (all 9 shapes exercised)', () => {
    const digits = new Set(res.recognitions.map((rc) => rc.digit));
    for (let d = 1; d <= 9; d++) expect(digits.has(d)).toBe(true);
  });

  it('empty cells report no digit, no score and no component', () => {
    // Calibrated anchor: at the shipped threshold the geometric filter rejects
    // every grid-line bleed in the 51 empty boxes, so the matcher is never
    // reached there - `unrecognized` is 0 for this sample.
    for (const rc of res.recognitions) {
      if (GT[rc.row]![rc.col] !== 0) continue;
      expect(rc.digit).toBe(0);
      expect(rc.score).toBe(0);
      expect(rc.margin).toBe(0);
      expect(rc.componentArea).toBe(0);
      expect(rc.normalizedWidth).toBe(0);
    }
  });

  it('digit components are glyph-sized and normalized to the configured square', () => {
    // Calibrated anchor (re-measured at the shipped threshold and the shipped
    // connectivity by test/anchors.dev.mjs): on this sample the surviving
    // components are 210-415 ink px inside 41-45 x 40-43 px boxes, i.e. a
    // digit, never grid-line bleed: bleed reaches 359 ink px but spans a box
    // dimension, so `lineSpanFrac` rejects every one of it. (The 4-conn
    // measurement was 205-410; 8-conn links a few diagonal bleed pixels into
    // the components without changing any digit.)
    const { minComponentArea, normSize } = DEFAULT_RECOGNIZE_PARAMS;
    for (const rc of res.recognitions) {
      if (rc.componentArea === 0) continue;
      expect(rc.componentArea).toBeGreaterThanOrEqual(minComponentArea);
      expect(rc.componentArea).toBeLessThan(500);
      expect(rc.normalizedWidth).toBe(normSize);
      expect(rc.normalizedHeight).toBe(normSize);
    }
    const areas = res.recognitions.map((rc) => rc.componentArea).filter((a) => a > 0).sort((a, b) => a - b);
    expect(areas[0]).toBe(210);
    expect(areas[areas.length - 1]).toBe(415);
  });

  it('borrows the input planes read-only: a second pass gives identical output', () => {
    const again = recognizeDigits(grid, cells);
    expect(again.grid).toEqual(res.grid);
    expect(again.recognitions.map((rc) => rc.score)).toEqual(res.recognitions.map((rc) => rc.score));
  });
});

describe('recognizeDigits(sudokuTest2.jpeg)', () => {
  // A printed book page: the 26 clues read cell by cell, no duplicate in any
  // row, column or 3x3 box.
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

  const bytes = readFileSync(JPEG2_PATH);
  const pre = preprocessImage(bytes);
  const grid = detectGrid(pre);
  const cells = extractCells(grid);
  const res = recognizeDigits(grid, cells);

  it('reads the 26 printed clues and 55 empty cells exactly', () => {
    expect(res.grid).toEqual(GT2);
    expect(res.grid.flat().filter((d) => d > 0)).toHaveLength(26);
  });

  it('every recognized digit clears minScore with a minMargin lead', () => {
    const { minScore, minMargin } = DEFAULT_RECOGNIZE_PARAMS;
    for (const rc of res.recognitions) {
      if (rc.digit === 0) continue;
      expect(rc.score).toBeGreaterThanOrEqual(minScore);
      expect(rc.margin).toBeGreaterThanOrEqual(minMargin);
      expect(rc.runnerUp).not.toBe(rc.digit);
    }
  });

  it('finds no digit in any empty cell (zero spurious survivors)', () => {
    // Calibrated anchor: the geometric component filter rejects every
    // grid-line fragment in the 55 empty boxes, so nothing reaches the matcher.
    for (const rc of res.recognitions) {
      if (GT2[rc.row]![rc.col] !== 0) continue;
      expect(rc.digit).toBe(0);
      expect(rc.componentArea).toBe(0);
    }
  });

  it('keeps the digit printed flush against the grid line (r7c8)', () => {
    // Measured: its component bbox touches the box right edge (grid-line ink
    // fused with the glyph) and is kept because it fills like a glyph, not like
    // a ring: 278 ink px.
    const rc = res.recognitions[7 * 9 + 8]!;
    expect(rc.digit).toBe(3);
    expect(rc.componentArea).toBeGreaterThan(0);
  });

  it('recognizes the `5` at 0-based r3c2 over the `6` that beats it on ink overlap', () => {
    // Measured at the shipped threshold: the signed distance field ranks `5`
    // first (0.818) with `6` runner-up (0.695). Binary ink overlap ranks `6`
    // first, which is why the matcher compares boundaries, not ink areas.
    const rc = res.recognitions[3 * 9 + 2]!;
    expect(rc.digit).toBe(5);
    expect(rc.runnerUp).toBe(6);
    expect(rc.margin).toBeGreaterThanOrEqual(DEFAULT_RECOGNIZE_PARAMS.minMargin);
  });
});

describe('recognizeDigits(sudokuTest3.jpeg)', () => {
  // A book page (page 60) photographed at 1448x2573: the print is small - digits
  // are 19-21 px tall inside 46-48 px boxes, so their dilated strokes measure only
  // 71-152 ink px, the tightest print measured on any sample. The 36 clues read
  // cell by cell, no duplicate in any row, column or 3x3 box.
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

  const bytes = readFileSync(JPEG3_PATH);
  const pre = preprocessImage(bytes);
  const grid = detectGrid(pre);
  const cells = extractCells(grid);
  const res = recognizeDigits(grid, cells);

  it('reads the 36 printed clues and 45 empty cells exactly', () => {
    expect(res.grid).toEqual(GT3);
    expect(res.grid.flat().filter((d) => d > 0)).toHaveLength(36);
  });

  it('every recognized digit clears minScore with a minMargin lead', () => {
    const { minScore, minMargin } = DEFAULT_RECOGNIZE_PARAMS;
    for (const rc of res.recognitions) {
      if (rc.digit === 0) continue;
      expect(rc.score).toBeGreaterThanOrEqual(minScore);
      expect(rc.margin).toBeGreaterThanOrEqual(minMargin);
      expect(rc.runnerUp).not.toBe(rc.digit);
    }
  });

  it('finds no digit in any empty cell (zero spurious survivors)', () => {
    // Measured: every grid-line bleed in the 45 empty boxes spans a box dimension
    // (lineSpanFrac) or is a border-touching ring under minFillDensity, so the
    // matcher is never reached; empty cells score 0.
    for (const rc of res.recognitions) {
      if (GT3[rc.row]![rc.col] !== 0) continue;
      expect(rc.digit).toBe(0);
      expect(rc.componentArea).toBe(0);
      expect(rc.score).toBe(0);
    }
  });

  it('keeps the thinnest printed strokes (`1` at r7c5, `7` at r1c5)', () => {
    // Measured at the shipped threshold: the `1` at r7c5 is 71 ink px - the
    // smallest printed glyph on the three clean samples (the acceptance photo
    // sdk_fail_27-12-2026.jpeg has thinner `1`s down to 57 px). The `7` at
    // r1c5 is 91 ink px, its box holding several rejected line fragments.
    const one = res.recognitions[7 * 9 + 5]!;
    expect(one.digit).toBe(1);
    expect(one.componentArea).toBeGreaterThanOrEqual(DEFAULT_RECOGNIZE_PARAMS.minComponentArea);
    const seven = res.recognitions[1 * 9 + 5]!;
    expect(seven.digit).toBe(7);
    expect(seven.componentArea).toBeGreaterThanOrEqual(DEFAULT_RECOGNIZE_PARAMS.minComponentArea);
  });
});

describe('recognizeDigits(synthetic 441x441 grid)', () => {
  // Same line layout as the extractCells synthetic test: 10 full lines at
  // 0, 49, ..., 392, 440 -> 48x48 cell interiors (47x48 for the last column).
  const linePos = [0, 49, 98, 147, 196, 245, 294, 343, 392, 440];

  function syntheticMask(): Uint8Array {
    const mask = new Uint8Array(S * S);
    for (const y of linePos) for (let x = 0; x < S; x++) mask[y * S + x] = 255;
    for (const x of linePos) for (let y = 0; y < S; y++) mask[y * S + x] = 255;
    return mask;
  }

  function syntheticGrid(mask: Uint8Array): GridResult {
    return {
      square: planeFromBytes(S, S, new Uint8Array(S * S)),
      squareInk: planeFromBytes(S, S, mask),
      linesWarped: planeFromBytes(S, S, new Uint8Array(S * S)),
      corners: {
        tl: { x: 0, y: 0 },
        tr: { x: S - 1, y: 0 },
        br: { x: S - 1, y: S - 1 },
        bl: { x: 0, y: S - 1 },
      },
      outputSize: S,
    };
  }

  function boxOf(row: number, col: number): { x0: number; y0: number; w: number; h: number } {
    const x0 = linePos[col]! + 1;
    const x1 = linePos[col + 1]! - 1;
    const y0 = linePos[row]! + 1;
    const y1 = linePos[row + 1]! - 1;
    return { x0, y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  }

  /**
   * Nearest-neighbour stamp of a template, scaled to the size print occupies in a
   * cell. The template strokes are thickened by 1 px first: `squareInk` comes from
   * the dilated ink mask (Stage 1), so printed strokes are 2-3 px wide, while a
   * font render gives 1 px antialiased strokes - a serif `1` rendered thin has
   * ~47 ink px in the cell, below the area floor, while a printed one has 71-410
   * px. Scale 0.45 of the template height = 36 px, i.e. 0.81 of the detected cell
   * box height (44 px), the tallest digit/box ratio measured on the samples
   * (sudokuTest.jpg digits are 33 px tall in a 41-45 px box, sudokuTest2.jpeg
   * 25-30 in 44-50, sudokuTest3.jpeg 19-21 in 46-48): above 0.85 of a box
   * dimension the component is grid line geometry by `lineSpanFrac` and is rejected.
   */
  function stampTemplate(mask: Uint8Array, t: DigitTemplate, row: number, col: number): void {
    const raw = templateToBytes(t);
    const bytes = new Uint8Array(t.width * TEMPLATE_HEIGHT);
    for (let j = 0; j < TEMPLATE_HEIGHT; j++) {
      for (let i = 0; i < t.width; i++) {
        let v = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const x = i + dx, y = j + dy;
            if (x < 0 || y < 0 || x >= t.width || y >= TEMPLATE_HEIGHT) continue;
            if (raw[y * t.width + x]! > 127) {
              v = 255;
            }
          }
        }
        bytes[j * t.width + i] = v;
      }
    }
    const box = boxOf(row, col);
    const scale = 0.45;
    const w = Math.round(t.width * scale);
    const h = Math.round(TEMPLATE_HEIGHT * scale);
    const sx = t.width / w, sy = TEMPLATE_HEIGHT / h;
    const x = box.x0 + Math.floor((box.w - w) / 2);
    const y = box.y0 + Math.floor((box.h - h) / 2);
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const v = bytes[Math.floor(j * sy) * t.width + Math.floor(i * sx)]!;
        mask[(y + j) * S + (x + i)] = v;
      }
    }
  }

  function recognize(mask: Uint8Array): RecognizeResult {
    const grid = syntheticGrid(mask);
    return recognizeDigits(grid, extractCells(grid));
  }

  it('a grid with only lines recognizes 81 empty cells', () => {
    const res = recognize(syntheticMask());
    expect(res.grid.flat()).toEqual(new Array(81).fill(0));
    for (const rc of res.recognitions) {
      expect(rc.componentArea).toBe(0);
      expect(rc.score).toBe(0);
    }
  });

  it('recognizes every embedded template as its own digit', () => {
    for (const t of digitTemplates) {
      const mask = syntheticMask();
      stampTemplate(mask, t, 4, 4);
      const res = recognize(mask);
      const rc = res.recognitions[4 * 9 + 4]!;
      expect(rc.digit, `template ${t.digit} (${t.font}) -> ${rc.digit}, score ${rc.score}`).toBe(t.digit);
      expect(rc.score).toBeGreaterThan(0.7);
      // Only the stamped cell is a clue.
      expect(res.grid.flat().filter((d) => d > 0)).toHaveLength(1);
    }
  });

  it('reads a digit-sized blob no template matches as an empty cell', () => {
    // Solid 20x20 square: survives the component filter (area 400, not thin,
    // not edge-touching) but has zero variance, so the normalized correlation
    // scores 0 for every template -> below minScore. One unreadable cell must
    // not abort the scan: it stays 0, and keeps its component area so a caller
    // can count the cells to show the user.
    const mask = syntheticMask();
    const box = boxOf(2, 7);
    const x = box.x0 + 14, y = box.y0 + 14;
    for (let j = 0; j < 20; j++) for (let i = 0; i < 20; i++) mask[(y + j) * S + (x + i)] = 255;

    const res = recognize(mask);
    const rc = res.recognitions[2 * 9 + 7]!;
    expect(rc.digit).toBe(0);
    expect(rc.componentArea).toBeGreaterThanOrEqual(DEFAULT_RECOGNIZE_PARAMS.minComponentArea);
    expect(rc.score).toBeLessThan(DEFAULT_RECOGNIZE_PARAMS.minScore);
    expect(res.grid.flat().filter((d) => d > 0)).toHaveLength(0);
  });

  it('rejects thin, spanning components as grid-line bleed, not digits', () => {
    // 44x2 streak inside a cell: > minComponentArea, but thin and spanning.
    const mask = syntheticMask();
    const box = boxOf(6, 3);
    const x = box.x0 + 2, y = box.y0 + 20;
    for (let j = 0; j < 2; j++) for (let i = 0; i < 44; i++) mask[(y + j) * S + (x + i)] = 255;
    const res = recognize(mask);
    expect(res.grid[6]![3]).toBe(0);
    expect(res.grid.flat().filter((d) => d > 0)).toHaveLength(0);
  });

  it('rejects a sparse ring attached to the box edges (grid-line bleed)', () => {
    // Hollow 42x42 ring, 2 px thick, at the top-left of the box: area 320
    // (above minComponentArea), not thin (bbox min dimension 42), spanning, and
    // border-touching, so it is rejected by the fill-density rule:
    // 320 / (42*42) = 0.18, below minFillDensity 0.28. Real line bleed on both
    // samples measures 6-22 % of its bbox.
    const mask = syntheticMask();
    const box = boxOf(7, 5);
    const x = box.x0, y = box.y0, size = 42, thick = 2;
    for (let j = 0; j < size; j++) {
      for (let i = 0; i < size; i++) {
        if (i < thick || i >= size - thick || j < thick || j >= size - thick) {
          mask[(y + j) * S + (x + i)] = 255;
        }
      }
    }
    const res = recognize(mask);
    expect(res.grid[7]![5]).toBe(0);
    expect(res.grid.flat().filter((d) => d > 0)).toHaveLength(0);
  });

  it('rejects sub-threshold specks as noise', () => {
    // 6x6 stamp = 36 ink px, below the 50 px floor (measured grid-line specks
    // and short bars are 1-26 px of ink on the three samples).
    const mask = syntheticMask();
    const box = boxOf(1, 1);
    const x = box.x0 + 10, y = box.y0 + 10;
    for (let j = 0; j < 6; j++) for (let i = 0; i < 6; i++) mask[(y + j) * S + (x + i)] = 255;
    const res = recognize(mask);
    expect(res.grid[1]![1]).toBe(0);
  });
});

describe('pickDigit (component filter rules)', () => {
  const P = DEFAULT_RECOGNIZE_PARAMS;
  const boxW = 48;
  const boxH = 48;

  /** A component with the geometric flags, as `components()` computes them. */
  const mk = (left: number, top: number, width: number, height: number, area: number): Component => ({
    label: 1,
    left,
    top,
    width,
    height,
    area,
    border:
      left === 0 || top === 0 || left + width - 1 === boxW - 1 || top + height - 1 === boxH - 1,
    spans: width >= P.lineSpanFrac * boxW || height >= P.lineSpanFrac * boxH,
    density: area / (width * height),
  });

  it('keeps an inset glyph (measured r3c2 of sudokuTest2.jpeg)', () => {
    const glyph = mk(13, 11, 18, 27, 272); // density 0.56, no edge touched
    expect(pickDigit([glyph], P)).toBe(glyph);
  });

  it('keeps a glyph printed flush against a box edge (measured r7c8)', () => {
    // Grid-line ink fused with the glyph makes its bbox touch the box right
    // edge; density 304 / (18*30) = 0.56 is glyph-like, so it is kept.
    const glyph = mk(30, 9, 18, 30, 304);
    expect(pickDigit([glyph], P)?.area).toBe(304);
  });

  it('keeps thin printed glyphs (measured 1s and 7s of sudokuTest3.jpeg)', () => {
    // The book-page glyphs are light: the `1` at r7c5 is 8x21 with 71 ink px
    // and the `7` at r1c5 is 13x20 with 91 ink px. Both are inset in the box,
    // span 0.42-0.50 of a box dimension and are at least 7 px thick, so the
    // 50 px area floor and the 6 px stroke floor keep them (the 120 px floor
    // the newspaper sample allowed deleted every `1` and `7`).
    const one = mk(20, 12, 8, 21, 71);
    const seven = mk(17, 13, 13, 20, 91);
    expect(pickDigit([one], P)?.area).toBe(71);
    expect(pickDigit([seven], P)?.area).toBe(91);
  });

  it('keeps a thin `1` glyph with 57-59 ink px (sdk_fail_27-12-2026)', () => {
    // The three thin `1`s the 60 px floor used to delete: a 7x18 bbox with 59
    // ink px is above the 50 px area floor and 7 px thick, so minStrokeWidth
    // (6) keeps it. This is the glyph class the stroke floor was added for.
    const one = mk(20, 15, 7, 18, 59);
    expect(pickDigit([one], P)?.area).toBe(59);
  });

  it('rejects a thin grid-line fragment above the area floor (minStrokeWidth)', () => {
    // A 23x5 line-fragment bar (measured: sdk_fail_2.jpeg r1c1, sitting between
    // two genuine `1`s) with 58 ink px - above the 50 px area floor, not
    // spanning, not edge-touching, density 0.50 - is rejected by minStrokeWidth
    // (bbox min dimension 5 < 6). Area alone cannot exclude it: it sits right
    // in the thin `1`s' 57-59 px range, which is exactly why lowering the area
    // floor needs the stroke floor with it.
    const bar = mk(10, 10, 23, 5, 58);
    expect(pickDigit([bar], P)).toBeNull();
  });

  it('rejects noise, spanning line bars, short bars and sparse edge rings', () => {
    const speck = mk(10, 10, 10, 10, 40); // below the 50 px area floor
    const longBar = mk(2, 20, 44, 6, 264); // spans a box dimension (44 >= 40.8)
    const shortBar = mk(20, 0, 26, 1, 26); // dense, edge-touching, measured bar
    const ring = mk(0, 0, 42, 42, 320); // density 0.18, spans and border-touching
    const bleed = mk(0, 0, 46, 46, 250); // measured bleed ring: density 0.11
    expect(pickDigit([speck], P)).toBeNull();
    expect(pickDigit([longBar], P)).toBeNull();
    expect(pickDigit([shortBar], P)).toBeNull();
    expect(pickDigit([ring], P)).toBeNull();
    expect(pickDigit([bleed], P)).toBeNull();
    expect(pickDigit([speck, longBar, shortBar, ring, bleed], P)).toBeNull();
  });

  it('takes the largest surviving component', () => {
    const big = mk(12, 10, 20, 30, 400);
    const small = mk(14, 12, 10, 15, 150);
    const ring = mk(0, 0, 42, 42, 480); // density 0.27, border-touching bleed
    expect(pickDigit([small, ring, big], P)?.area).toBe(400);
  });
});
