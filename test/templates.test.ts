import { describe, expect, it } from 'vitest';
import {
  TEMPLATE_HEIGHT,
  digitTemplates,
  templateToBytes,
  templatesFor,
} from '../src/templates.js';

describe('templates (generated assets)', () => {
  it('contains exactly digits 1-9 in all four fonts (36 templates)', () => {
    expect(digitTemplates).toHaveLength(36);
    const fonts = new Set(digitTemplates.map((t) => t.font));
    expect([...fonts]).toEqual([
      'liberation-serif',
      'liberation-sans',
      'noto-sans',
      'liberation-mono',
    ]);
    for (let d = 1; d <= 9; d++) {
      const got = digitTemplates.filter((t) => t.digit === d);
      expect(got).toHaveLength(4);
      expect(new Set(got.map((t) => t.font))).toEqual(fonts);
    }
  });

  it('decodes to width * TEMPLATE_HEIGHT bytes, values only 0 or 255', () => {
    for (const t of digitTemplates) {
      const bytes = templateToBytes(t);
      expect(bytes).toBeInstanceOf(Uint8Array);
      expect(bytes.length).toBe(t.width * TEMPLATE_HEIGHT);
      for (const v of bytes) {
        expect(v === 0 || v === 255).toBe(true);
      }
    }
  });

  it('is tight-cropped: every edge row and column contains ink', () => {
    for (const t of digitTemplates) {
      const bytes = templateToBytes(t);
      const inkAt = (r: number, c: number) => bytes[r * t.width + c] === 255;
      let top = false, bottom = false, left = false, right = false;
      for (let c = 0; c < t.width; c++) {
        if (inkAt(0, c)) top = true;
        if (inkAt(TEMPLATE_HEIGHT - 1, c)) bottom = true;
      }
      for (let r = 0; r < TEMPLATE_HEIGHT; r++) {
        if (inkAt(r, 0)) left = true;
        if (inkAt(r, t.width - 1)) right = true;
      }
      expect({ top, bottom, left, right }).toEqual({
        top: true,
        bottom: true,
        left: true,
        right: true,
      });
    }
  });

  it('has sane tight widths (guards against degenerate renders)', () => {
    for (const t of digitTemplates) {
      expect(t.width).toBeGreaterThanOrEqual(20);
      expect(t.width).toBeLessThanOrEqual(120);
    }
  });

  it('templatesFor returns every font for 1-9 and nothing else', () => {
    for (let d = 1; d <= 9; d++) expect(templatesFor(d)).toHaveLength(4);
    for (const d of [0, 10, 99, -1, -9]) expect(templatesFor(d)).toHaveLength(0);
  });
});
