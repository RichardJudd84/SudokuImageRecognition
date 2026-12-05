// Manual generator for the embedded digit templates (Stage 4). NOT run by
// vitest (only *.test.ts files are).
//
//   node test/templates.dev.mjs             # big render height 560 (= 7x 80)
//   node test/templates.dev.mjs 112         # other big render height (>= 160)
//
// Renders digits 1-9 from assets/fonts (Liberation Serif, Sans and Mono Regular
// and Noto Sans Regular, all SIL OFL 1.1, see assets/fonts/LICENSE) via
// opentype.js outline paths + a small scanline rasterizer (even-odd fill at ~7x
// scale, exact box downsample to exactly 80 px tight height), then rewrites
// src/templates.ts (committed; 255 = ink, 0 = background, tight crop).
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import opentype from 'opentype.js';

const TARGET_H = 80;
const DIGITS = [1, 2, 3, 4, 5, 6, 7, 8, 9];
const FONTS = [
  { id: 'liberation-serif', file: new URL('../assets/fonts/LiberationSerif-Regular.ttf', import.meta.url) },
  { id: 'liberation-sans', file: new URL('../assets/fonts/LiberationSans-Regular.ttf', import.meta.url) },
  { id: 'noto-sans', file: new URL('../assets/fonts/NotoSans-Regular.ttf', import.meta.url) },
  // Courier-metric typewriter face: sudokuTest2.jpeg (a printed book page) is
  // set in this style, and the serif/sans sets alone score only 0.47-0.78 on it.
  { id: 'liberation-mono', file: new URL('../assets/fonts/LiberationMono-Regular.ttf', import.meta.url) },
];
const OUT = fileURLToPath(new URL('../src/templates.ts', import.meta.url));

const bigH = Number(process.argv[2] || 560);
if (!Number.isInteger(bigH) || bigH < 160 || bigH % 80 !== 0) {
  console.error('big height must be a multiple of 80 >= 160 (default 560)');
  process.exit(1);
}
console.log(`big render height: ${bigH} (downsample factor ~${(bigH / TARGET_H).toFixed(2)})`);

function loadFont(url) {
  const bytes = new Uint8Array(readFileSync(url)); // copy: own ArrayBuffer
  return opentype.parse(bytes.buffer); // opentype.js needs an ArrayBuffer
}

// Flatten an opentype.js Path (CSS coords: y down, baseline y=0, up = -y)
// into closed subpaths of line segments, scaled by `scale`.
function flatten(path, scale) {
  const subs = [];
  let cx = 0, cy = 0;
  let sx = 0, sy = 0; // subpath start (for the closing segment at 'Z')
  const addSeg = (x0, y0, x1, y1) => {
    const s = subs[subs.length - 1];
    if (s !== undefined) s.push([x0 * scale, y0 * scale, x1 * scale, y1 * scale]);
  };
  for (const c of path.commands) {
    if (c.type === 'M') {
      cx = c.x; cy = c.y;
      sx = c.x; sy = c.y;
      subs.push([]);
    } else if (c.type === 'L') {
      addSeg(cx, cy, c.x, c.y);
      cx = c.x; cy = c.y;
    } else if (c.type === 'C') {
      let lx = cx, ly = cy;
      const N = 48;
      for (let i = 1; i <= N; i++) {
        const t = i / N, m = 1 - t;
        const x = lx * m ** 3 + c.x1 * 3 * m ** 2 * t + c.x2 * 3 * m * t ** 2 + c.x * t ** 3;
        const y = ly * m ** 3 + c.y1 * 3 * m ** 2 * t + c.y2 * 3 * m * t ** 2 + c.y * t ** 3;
        addSeg(lx, ly, x, y);
        lx = x; ly = y;
      }
      cx = c.x; cy = c.y;
    } else if (c.type === 'Q') {
      let lx = cx, ly = cy;
      const N = 24;
      for (let i = 1; i <= N; i++) {
        const t = i / N, m = 1 - t;
        const x = lx * m ** 2 + c.x1 * 2 * m * t + c.x * t ** 2;
        const y = ly * m ** 2 + c.y1 * 2 * m * t + c.y * t ** 2;
        addSeg(lx, ly, x, y);
        lx = x; ly = y;
      }
      cx = c.x; cy = c.y;
    } else if (c.type === 'Z') {
      if (cx !== sx || cy !== sy) addSeg(cx, cy, sx, sy); // close the subpath
      cx = sx; cy = sy;
    }
  }
  return subs.filter((s) => s.length > 0);
}

// Even-odd scanline fill. Canvas pixel (c, r) covers [c, c+1) x [r, r+1).
function raster(subs) {
  let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
  for (const s of subs) {
    for (const [x0, y0, x1, y1] of s) {
      for (const [x, y] of [[x0, y0], [x1, y1]]) {
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
  }
  const W = Math.max(1, Math.ceil(maxX - minX));
  const H = Math.max(1, Math.ceil(maxY - minY));
  const ox = minX, oy = minY;
  const segs = [];
  for (const s of subs) for (const [x0, y0, x1, y1] of s) segs.push([x0 - ox, y0 - oy, x1 - ox, y1 - oy]);
  const img = new Uint8Array(W * H);
  for (let r = 0; r < H; r++) {
    const y = r + 0.5; // row center
    const xs = [];
    for (const [x0, y0, x1, y1] of segs) {
      const crosses = y0 <= y && y < y1 ? y - y0 : y1 <= y && y < y0 ? y - y0 : NaN;
      if (!Number.isNaN(crosses)) {
        const inv = 1 / (y1 - y0);
        xs.push(x0 + crosses * inv * (x1 - x0));
      }
    }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const a = xs[i], b = xs[i + 1];
      const cmin = Math.max(0, Math.floor(a - 1) + 1);
      const cmax = Math.min(W - 1, Math.ceil(b) - 1);
      for (let c = cmin; c <= cmax; c++) img[r * W + c] = 1;
    }
  }
  return { img, W, H };
}

function tight(img, W, H) {
  let r0 = -1, r1 = -1, c0 = -1, c1 = -1;
  for (let r = 0; r < H; r++) {
    for (let c = 0; c < W; c++) {
      if (img[r * W + c] !== 0) {
        if (r0 < 0 || r < r0) r0 = r;
        if (r > r1) r1 = r;
        if (c0 < 0 || c < c0) c0 = c;
        if (c > c1) c1 = c;
      }
    }
  }
  if (r0 < 0) return null;
  const W2 = c1 - c0 + 1, H2 = r1 - r0 + 1;
  const out = new Uint8Array(W2 * H2);
  for (let r = 0; r < H2; r++) {
    for (let c = 0; c < W2; c++) out[r * W2 + c] = img[(r + r0) * W + (c + c0)];
  }
  return { img: out, W: W2, H: H2 };
}

// Exact box (area) downsample of a 0/1 image to exactly `targetH` rows;
// threshold 0.5 -> 0/255. Output width keeps the aspect ratio.
function boxDown(img, W, H, targetH) {
  const f = H / targetH;
  const targetW = Math.max(1, Math.round(W / f));
  const fc = W / targetW;
  const out = new Uint8Array(targetW * targetH);
  for (let i = 0; i < targetH; i++) {
    const y0 = i * f, y1 = (i + 1) * f;
    for (let j = 0; j < targetW; j++) {
      const x0 = j * fc, x1 = (j + 1) * fc;
      let s = 0;
      for (let r = Math.floor(y0); r < Math.ceil(y1); r++) {
        const wr = Math.min(r + 1, y1) - Math.max(r, y0);
        if (wr <= 0) continue;
        for (let c = Math.floor(x0); c < Math.ceil(x1); c++) {
          const wc = Math.min(c + 1, x1) - Math.max(c, x0);
          s += img[r * W + c] * wr * wc;
        }
      }
      out[i * targetW + j] = s / (f * fc) >= 0.5 ? 255 : 0;
    }
  }
  const t = tight(out, targetW, targetH);
  return t;
}

function renderDigit(font, ch, bigHeight) {
  const glyph = font.charToGlyph(ch);
  const path = glyph.getPath(0, 0, 1000); // baseline y=0, fontSize 1000
  const emBbox = bboxOf(flatten(path, 1));
  const scale = bigHeight / (emBbox.maxY - emBbox.minY);
  const big = raster(flatten(path, scale));
  const t0 = tight(big.img, big.W, big.H);
  return { big: t0, out: boxDown(t0.img, t0.W, t0.H, TARGET_H) };
}

function bboxOf(subs) {
  let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
  for (const s of subs) {
    for (const [x0, y0, x1, y1] of s) {
      for (const [x, y] of [[x0, y0], [x1, y1]]) {
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
  }
  return { minX, minY, maxX, maxY };
}

function ascii(img, W, H, pool = 4) {
  const rows = [];
  const ph = Math.ceil(H / pool);
  for (let pr = 0; pr < ph; pr++) {
    let line = '';
    for (let pc = 0; pc < W; pc++) {
      let on = false;
      for (let r = pr * pool; r < Math.min(H, (pr + 1) * pool) && !on; r++) {
        for (let c = pc; c < Math.min(W, pc + pool) && !on; c++) {
          if (img[r * W + c] !== 0) { on = true; break; }
        }
      }
      line += on ? '#' : '.';
    }
    rows.push(line);
  }
  return rows.join('\n');
}

// --- render all templates (twice each, to prove determinism) ---
const entries = [];
for (const d of DIGITS) {
  for (const f of FONTS) {
    const font = loadFont(f.file);
    const a = renderDigit(font, String(d), bigH);
    const b = renderDigit(font, String(d), bigH);
    if (!a.out || !b.out || a.out.img.length !== b.out.img.length ||
        a.out.img.some((v, i) => v !== b.out.img[i])) {
      console.error(`determinism FAILED for digit ${d} / ${f.id}`);
      process.exit(1);
    }
    const { img, W, H } = a.out;
    if (H !== TARGET_H) {
      console.error(`height ${H} != ${TARGET_H} for digit ${d} / ${f.id}`);
      process.exit(1);
    }
    const nz = img.filter((v) => v === 255).length;
    entries.push({
      digit: d, fontId: f.id, W, H, img, nz,
      sha: createHash('sha256').update(img).digest('hex').slice(0, 16),
    });
    console.log(`d${d} ${f.id}: big ${a.big.W}x${a.big.H} -> ${W}x${H}, ink=${nz} (${(100 * nz / (W * H)).toFixed(1)}%), sha=${entries.at(-1).sha}`);
  }
}

// --- ASCII eyeball (1 block per digit, all fonts side by side) ---
for (const d of DIGITS) {
  const cols = FONTS.map((f) => {
    const e = entries.find((x) => x.digit === d && x.fontId === f.id);
    return { id: f.id, rows: ascii(e.img, e.W, e.H).split('\n'), w: e.W };
  });
  const rows = Math.max(...cols.map((c) => c.rows.length));
  console.log(`--- digit ${d} (${cols.map((c) => `${c.id} w=${c.w}`).join(' / ')})`);
  for (let i = 0; i < rows; i++) {
    console.log(cols.map((c) => (c.rows[i] ?? '').padEnd(46).slice(0, 46)).join('  '));
  }
}

// --- write src/templates.ts ---
const lines = [];
lines.push('// GENERATED by test/templates.dev.mjs - do not edit by hand.');
lines.push('// Regenerate: node test/templates.dev.mjs');
lines.push('//');
lines.push('// Digit templates 1-9, rendered from Liberation Serif, Sans and Mono Regular');
lines.push('// and Noto Sans Regular (SIL OFL 1.1, see assets/fonts/LICENSE) via opentype.js');
lines.push('// scanline rasterizer, box-downsampled to exactly TEMPLATE_HEIGHT px');
lines.push('// tight height. Convention: 255 = ink, 0 = background, tight crop.');
lines.push('');
lines.push(`export const TEMPLATE_HEIGHT = ${TARGET_H};`);
lines.push('');
lines.push(
  `export type TemplateFont = ${FONTS.map((f) => `'${f.id}'`).join(' | ')};`,
);
lines.push('');
lines.push('export interface DigitTemplate {');
lines.push('  digit: number; // 1..9');
lines.push('  font: TemplateFont;');
lines.push('  /** tight crop width in px (height is TEMPLATE_HEIGHT) */');
lines.push('  width: number;');
lines.push('  /** base64 of width * TEMPLATE_HEIGHT bytes, row-major, 255 = ink */');
lines.push('  data: string;');
lines.push('}');
lines.push('');
lines.push('export const digitTemplates: DigitTemplate[] = [');
for (const e of entries) {
  lines.push(`  { digit: ${e.digit}, font: '${e.fontId}', width: ${e.W}, data: '${Buffer.from(e.img).toString('base64')}' },`);
}
lines.push('];');
lines.push('');
lines.push('/** Templates for one digit (all four faces), in `digitTemplates` order. */');
lines.push('export function templatesFor(digit: number): DigitTemplate[] {');
lines.push('  return digitTemplates.filter((t) => t.digit === digit);');
lines.push('}');
lines.push('');
lines.push('/** Decode `t.data` to row-major 0/255 bytes (width x TEMPLATE_HEIGHT). */');
lines.push('export function templateToBytes(t: DigitTemplate): Uint8Array {');
lines.push('  const buf = Buffer.from(t.data, \'base64\');');
lines.push('  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);');
lines.push('}');
lines.push('');
writeFileSync(OUT, lines.join('\n'));
console.log(`wrote ${OUT} (${(Buffer.from(lines.join('\n')).length / 1024).toFixed(1)} KB)`);
