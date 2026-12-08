import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { exifOrientation, applyOrientation, type Orientation } from '../src/exif.js';
import { planeFromBytes, type Plane } from '../src/img.js';
import { preprocessImage } from '../src/preprocess.js';
import { detectGrid, DEFAULT_GRID_PARAMS } from '../src/grid.js';
import { extractCells } from '../src/cells.js';
import { recognizeDigits } from '../src/recognize.js';

const JPEG_PATH = fileURLToPath(new URL('../sudokuTest.jpg', import.meta.url));

/**
 * Builds the smallest JPEG that carries `Orientation` in APP1: SOI, an APP1
 * segment with the `Exif\0\0` header and a one-entry IFD0, then SOS. `big`
 * selects the TIFF byte order ('MM' = big-endian).
 */
function jpegWithOrientation(value: number, big = false): Uint8Array {
  const tiff = big
    ? [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, value, 0, 0, 0, 0, 0, 0]
    : [0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, value, 0, 0, 0, 0, 0, 0, 0];
  const payload = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  const seg = [0xff, 0xe1, (payload.length + 2) >> 8 & 0xff, (payload.length + 2) & 0xff, ...payload];
  return Uint8Array.from([0xff, 0xd8, ...seg, 0xff, 0xda, 0x00, 0x04, 0, 0, 0, 0]);
}

describe('exifOrientation', () => {
  it('reads Orientation from a little-endian APP1 Exif block', () => {
    for (const o of [1, 2, 3, 4, 5, 6, 7, 8]) {
      expect(exifOrientation(jpegWithOrientation(o))).toBe(o);
    }
  });

  it('reads Orientation in big-endian byte order too', () => {
    for (const o of [2, 6, 8]) {
      expect(exifOrientation(jpegWithOrientation(o, true))).toBe(o);
    }
  });

  it('returns 1 for a JPEG with no EXIF segment', () => {
    expect(exifOrientation(Uint8Array.from([0xff, 0xd8, 0xff, 0xda, 0, 0]))).toBe(1);
  });

  it('returns 1 for bytes that are not JPEG', () => {
    expect(exifOrientation(Uint8Array.from([0x89, 0x50, 0x4e, 0x47]))).toBe(1); // PNG signature
    expect(exifOrientation(new Uint8Array(0))).toBe(1);
  });

  it('returns 1 for an APP1 that is not Exif (XMP)', () => {
    // APP1 carrying "http://ns.adobe.com/xap/1.0/" instead of `Exif\0\0`.
    const xmp = [0x68, 0x74, 0x74, 0x70, 0x3a, 0x2f, 0x2f];
    const payload = [...xmp, 0x20, 0x01];
    const seg = [0xff, 0xe1, (payload.length + 2) >> 8 & 0xff, (payload.length + 2) & 0xff, ...payload];
    expect(exifOrientation(Uint8Array.from([0xff, 0xd8, ...seg, 0xff, 0xda, 0, 0]))).toBe(1);
  });

  it('returns 1 when the Orientation tag is absent', () => {
    // One entry, tag 0x010e (ImageDescription) - no 0x0112.
    const tiff = [0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, 0x0e, 0x01, 3, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0];
    const payload = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
    const seg = [0xff, 0xe1, (payload.length + 2) >> 8 & 0xff, (payload.length + 2) & 0xff, ...payload];
    expect(exifOrientation(Uint8Array.from([0xff, 0xd8, ...seg, 0xff, 0xda, 0, 0]))).toBe(1);
  });

  it('returns 1 for an out-of-range Orientation value', () => {
    expect(exifOrientation(jpegWithOrientation(9))).toBe(1);
    expect(exifOrientation(jpegWithOrientation(0))).toBe(1);
  });

  it('reports the three sample photos as orientation 1', () => {
    // Calibrated baseline: every sample needs no rotation, so the shipped
    // preprocess parameters were tuned on unrotated planes.
    for (const name of ['sudokuTest.jpg', 'sudokuTest2.jpeg', 'sudokuTest3.jpeg']) {
      const path = fileURLToPath(new URL('../' + name, import.meta.url));
      expect(exifOrientation(new Uint8Array(readFileSync(path))), name).toBe(1);
    }
    const blank = fileURLToPath(new URL('fixtures/blank.jpg', import.meta.url));
    expect(exifOrientation(new Uint8Array(readFileSync(blank)))).toBe(1);
  });
});

describe('applyOrientation', () => {
  // 4x3 plane labelled by position: 1 2 3 4 / 5 6 7 8 / 9 10 11 12.
  const src = planeFromBytes(4, 3, Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]));
  const rowsOf = (p: { width: number; height: number; data: Uint8Array }) => {
    const rows: number[][] = [];
    for (let y = 0; y < p.height; y++) {
      rows.push(Array.from(p.data.slice(y * p.width, (y + 1) * p.width)));
    }
    return rows;
  };

  it('orientation 1 is the identity and returns the same plane', () => {
    const out = applyOrientation(src, 1);
    expect(out).toBe(src);
    expect(rowsOf(out)).toEqual([[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12]]);
  });

  it('applies each of the 8 mappings exactly', () => {
    const expected: Record<Orientation, number[][]> = {
      1: [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12]],
      2: [[4, 3, 2, 1], [8, 7, 6, 5], [12, 11, 10, 9]], // mirror left-right
      3: [[12, 11, 10, 9], [8, 7, 6, 5], [4, 3, 2, 1]], // rotate 180
      4: [[9, 10, 11, 12], [5, 6, 7, 8], [1, 2, 3, 4]], // mirror top-bottom
      5: [[1, 5, 9], [2, 6, 10], [3, 7, 11], [4, 8, 12]], // transpose
      6: [[9, 5, 1], [10, 6, 2], [11, 7, 3], [12, 8, 4]], // rotate 90 clockwise
      7: [[12, 8, 4], [11, 7, 3], [10, 6, 2], [9, 5, 1]], // anti-transpose
      8: [[4, 8, 12], [3, 7, 11], [2, 6, 10], [1, 5, 9]], // rotate 270 clockwise
    };
    for (const o of [1, 2, 3, 4, 5, 6, 7, 8] as Orientation[]) {
      const out = applyOrientation(src, o);
      expect(rowsOf(out), `orientation ${o}`).toEqual(expected[o]);
    }
  });

  it('swaps width and height for orientations 5..8', () => {
    for (const o of [1, 2, 3, 4] as Orientation[]) {
      const out = applyOrientation(src, o);
      expect(out.width).toBe(4);
      expect(out.height).toBe(3);
    }
    for (const o of [5, 6, 7, 8] as Orientation[]) {
      const out = applyOrientation(src, o);
      expect(out.width).toBe(3);
      expect(out.height).toBe(4);
      expect(out.data.length).toBe(12);
    }
  });

  it('keeps every pixel exactly once (permutation, no loss)', () => {
    for (const o of [1, 2, 3, 4, 5, 6, 7, 8] as Orientation[]) {
      const out = applyOrientation(src, o);
      expect(Array.from(out.data).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    }
  });

  it('composes: two 90-degree rotations equal a 180 rotation', () => {
    const twice = applyOrientation(applyOrientation(src, 6), 6);
    expect(rowsOf(twice)).toEqual(rowsOf(applyOrientation(src, 3)));
    // Four 90-degree rotations return to the source.
    const four = applyOrientation(applyOrientation(twice, 6), 6);
    expect(rowsOf(four)).toEqual(rowsOf(src));
    // A mirror twice is the identity.
    expect(rowsOf(applyOrientation(applyOrientation(src, 2), 2))).toEqual(rowsOf(src));
    // Transpose then mirror left-right is a 90-degree clockwise rotation:
    // (x,y) -> (y,x) -> (h-1-y, x).
    expect(rowsOf(applyOrientation(applyOrientation(src, 5), 2))).toEqual(rowsOf(applyOrientation(src, 6)));
  });
});

describe('a photo stored rotated parses to the printed grid after compensation', () => {
  /**
   * `preprocessImage` applies `exifOrientation(bytes)` to the decoded planes, so
   * a phone photo saved in its sensor orientation reaches the grid stage in its
   * display orientation. This simulates that with the real sample: rotate the
   * decoded planes 90° counter-clockwise, which is the sensor plane of a photo
   * whose EXIF `Orientation` is 6 ("rotate 90° clockwise to display"), apply
   * orientation 6, and the pipeline reads the printed grid.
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

  const pre = preprocessImage(readFileSync(JPEG_PATH));
  const parsePlanes = (p: { width: number; height: number; gray: Plane; ink: Plane }) => {
    const grid = detectGrid(p);
    return recognizeDigits(grid, extractCells(grid)).grid;
  };

  // The sensor plane: width/height swapped, content rotated 90° counter-clockwise
  // (the inverse of orientation 6, which rotates the plane 90° clockwise).
  const sensor = {
    width: pre.height,
    height: pre.width,
    gray: applyOrientation(pre.gray, 8),
    ink: applyOrientation(pre.ink, 8),
  };

  it('a rotated grid is still detected, and its digits are read wrong', () => {
    // The square is rotation-symmetric, so detectGrid finds it and warps it to
    // the canonical frame - the glyphs come out rotated 90°. Measured: the grid
    // is detected and 31 clues are read, so the scan looks plausible and is
    // completely wrong (a quarter-turn makes many printed digits look like
    // other digits to the upright templates). This is why the EXIF orientation
    // has to be applied before the grid stage: nothing afterwards can detect
    // that the answer is garbage.
    const grid = detectGrid(sensor);
    expect(grid.outputSize).toBe(DEFAULT_GRID_PARAMS.outputSize);
    const rec = recognizeDigits(grid, extractCells(grid));
    expect(rec.grid).not.toEqual(GT);
    const sorted = (g: number[][]) => g.flat().filter((d) => d > 0).sort();
    expect(sorted(rec.grid)).not.toEqual(sorted(GT));
  });

  it('applying orientation 6 recovers the printed 30 clues exactly', () => {
    const display = {
      width: sensor.height,
      height: sensor.width,
      gray: applyOrientation(sensor.gray, 6),
      ink: applyOrientation(sensor.ink, 6),
    };
    expect(display.width).toBe(pre.width);
    expect(display.height).toBe(pre.height);
    expect(parsePlanes(display)).toEqual(GT);
  });
});
