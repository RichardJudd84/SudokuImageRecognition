import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { decodeJpeg, type DecodedJpeg } from '../src/jpeg.js';

const JPEG_PATH = fileURLToPath(new URL('fixtures/sample-1.jpg', import.meta.url));

/** Read the pixel at (x, y) from a decoded RGB buffer. */
function refPixel(d: DecodedJpeg, x: number, y: number): { r: number; g: number; b: number } {
  const o = (y * d.width + x) * 3;
  return { r: d.data[o]!, g: d.data[o + 1]!, b: d.data[o + 2]! };
}

// Reference pixels verified with Windows PowerShell + System.Drawing (zero-dependency oracle).
const REFERENCE: { x: number; y: number; rgb: [number, number, number] }[] = [
  { x: 5, y: 5, rgb: [128, 76, 19] },
  { x: 240, y: 320, rgb: [207, 192, 171] },
  { x: 475, y: 630, rgb: [218, 207, 187] },
];

const TOLERANCE = 4;

describe('decodeJpeg(sample-1.jpg)', () => {
  const bytes = readFileSync(JPEG_PATH);
  const dec = decodeJpeg(bytes);

  it('decodes to the reference dimensions with a full RGB buffer', () => {
    expect(dec.width).toBe(481);
    expect(dec.height).toBe(640);
    expect(dec.data.length).toBe(481 * 640 * 3);
  });

  it('matches the System.Drawing reference pixels within tolerance', () => {
    for (const ref of REFERENCE) {
      const p = refPixel(dec, ref.x, ref.y);
      expect(Math.abs(p.r - ref.rgb[0]!)).toBeLessThanOrEqual(TOLERANCE);
      expect(Math.abs(p.g - ref.rgb[1]!)).toBeLessThanOrEqual(TOLERANCE);
      expect(Math.abs(p.b - ref.rgb[2]!)).toBeLessThanOrEqual(TOLERANCE);
    }
  });
});