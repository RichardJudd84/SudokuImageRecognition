import { afterAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { detectGrid, DEFAULT_GRID_PARAMS } from '../src/grid.js';
import { preprocessImage } from '../src/preprocess.js';
import { cv, matFromBytes } from '../src/cv.js';
import { SudokuParseError } from '../src/errors.js';

const JPEG_PATH = fileURLToPath(new URL('../sudokuTest.jpg', import.meta.url));
const OUT = DEFAULT_GRID_PARAMS.outputSize;

describe('detectGrid(sudokuTest.jpg)', () => {
  const bytes = readFileSync(JPEG_PATH);
  const pre = preprocessImage(bytes);
  const out = detectGrid(pre);

  afterAll(() => {
    out.square.delete();
    out.squareInk.delete();
    out.linesWarped.delete();
    pre.gray.delete();
    pre.ink.delete();
  });

  it('warps to the canonical 441x441 square', () => {
    expect(out.square.rows).toBe(OUT);
    expect(out.square.cols).toBe(OUT);
    expect(out.squareInk.rows).toBe(OUT);
    expect(out.squareInk.cols).toBe(OUT);
    expect(out.linesWarped.rows).toBe(OUT);
    expect(out.linesWarped.cols).toBe(OUT);
  });

  it('keeps the warped masks strictly binary (0/255)', () => {
    for (const m of [out.squareInk, out.linesWarped]) {
      const d = m.data;
      expect(d.length).toBe(OUT * OUT);
      let nonBinary = 0;
      for (let i = 0; i < d.length; i++) {
        const v = d[i]!;
        if (v !== 0 && v !== 255) nonBinary++;
      }
      expect(nonBinary).toBe(0);
    }
  });

  it('has ink and lines inside the warped square', () => {
    expect(cv.countNonZero(out.squareInk)).toBeGreaterThan(0);
    expect(cv.countNonZero(out.linesWarped)).toBeGreaterThan(0);
  });

  it('reports a near-square outer border in source coordinates', () => {
    const { tl, tr, br, bl } = out.corners;
    // The sample puzzle sits center-left, away from the page edges.
    for (const p of [tl, tr, br, bl]) {
      expect(p.x).toBeGreaterThan(20);
      expect(p.x).toBeLessThan(461);
      expect(p.y).toBeGreaterThan(100);
      expect(p.y).toBeLessThan(620);
    }
    const w = Math.hypot(tr.x - tl.x, tr.y - tl.y);
    const h = Math.hypot(bl.x - tl.x, bl.y - tl.y);
    const aspect = Math.min(w, h) / Math.max(w, h);
    expect(aspect).toBeGreaterThanOrEqual(DEFAULT_GRID_PARAMS.aspectMin);
    expect(aspect).toBeLessThanOrEqual(DEFAULT_GRID_PARAMS.aspectMax);
    // The border is a substantial fraction of the page, not a speck or the whole frame.
    const frac = (w * h) / (pre.width * pre.height);
    expect(frac).toBeGreaterThanOrEqual(DEFAULT_GRID_PARAMS.areaFracMin);
    expect(frac).toBeLessThanOrEqual(DEFAULT_GRID_PARAMS.areaFracMax);
  });
});

describe('detectGrid negative cases', () => {
  it('throws GRID_NOT_FOUND for a blank image (no contours at all)', () => {
    const W = 200;
    const H = 200;
    const gray = matFromBytes(H, W, new Uint8Array(W * H)); // all 0
    const ink = matFromBytes(H, W, new Uint8Array(W * H)); // all 0
    let err: unknown;
    try {
      detectGrid({ width: W, height: H, gray, ink });
    } catch (e) {
      err = e;
    } finally {
      gray.delete();
      ink.delete();
    }
    expect(err).toBeInstanceOf(SudokuParseError);
    expect((err as SudokuParseError).code).toBe('GRID_NOT_FOUND');
  });

  it('throws GRID_NOT_FOUND when no contour passes the filters', () => {
    // Small ink blobs only: dilate + contour + minAreaRect all run, but
    // nothing reaches areaFracMin, so no candidate survives.
    const W = 400;
    const H = 300;
    const buf = new Uint8Array(W * H);
    const spots: Array<[number, number]> = [[40, 40], [200, 150], [350, 260]];
    for (const [cx, cy] of spots) {
      for (let y = cy - 4; y <= cy + 4; y++) {
        for (let x = cx - 4; x <= cx + 4; x++) {
          buf[y * W + x] = 255;
        }
      }
    }
    const gray = matFromBytes(H, W, buf);
    const ink = matFromBytes(H, W, new Uint8Array(buf));
    let err: unknown;
    try {
      detectGrid({ width: W, height: H, gray, ink });
    } catch (e) {
      err = e;
    } finally {
      gray.delete();
      ink.delete();
    }
    expect(err).toBeInstanceOf(SudokuParseError);
    expect((err as SudokuParseError).code).toBe('GRID_NOT_FOUND');
  });
});
