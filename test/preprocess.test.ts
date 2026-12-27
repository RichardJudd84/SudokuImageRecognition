import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { preprocessImage } from '../src/preprocess.js';
import { countNonZero } from '../src/img.js';

const JPEG_PATH = fileURLToPath(new URL('fixtures/sample-1.jpg', import.meta.url));
const W = 481;
const H = 640;
const N = W * H;

describe('preprocessImage(sample-1.jpg)', () => {
  const bytes = readFileSync(JPEG_PATH);
  const pp = preprocessImage(bytes);

  it('keeps the source dimensions as single-channel planes', () => {
    expect(pp.width).toBe(W);
    expect(pp.height).toBe(H);
    expect(pp.gray.width).toBe(W);
    expect(pp.gray.height).toBe(H);
    expect(pp.ink.width).toBe(W);
    expect(pp.ink.height).toBe(H);
    expect(pp.gray.data.length).toBe(N);
    expect(pp.ink.data.length).toBe(N);
  });

  it('produces a strictly-binary ink mask', () => {
    const data = pp.ink.data;
    expect(data.length).toBe(N);
    let nonBinary = 0;
    for (let i = 0; i < data.length; i++) {
      const v = data[i]!;
      if (v !== 0 && v !== 255) nonBinary++;
    }
    expect(nonBinary).toBe(0);
  });

  it('has a sane ink fraction (not empty, not saturated)', () => {
    const inkCount = countNonZero(pp.ink);
    expect(inkCount).toBeGreaterThan(0);
    expect(inkCount).toBeLessThan(N);
    const frac = inkCount / N;
    expect(frac).toBeGreaterThan(0.005); // > 0.5%
    expect(frac).toBeLessThan(0.6);      // < 60%
  });
});
