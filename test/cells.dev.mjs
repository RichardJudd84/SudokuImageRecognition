// Manual calibration tool for cell extraction. NOT run by vitest (only
// `*.test.ts` files are). Build first, then run:
//   npm run build
//   node test/cells.dev.mjs                                   # defaults, test/fixtures/sample-1.jpg
//   node test/cells.dev.mjs test/fixtures/sample-2.jpg
//   node test/cells.dev.mjs test/fixtures/sample-2.jpg 1 3 0.25 6       # cellInset lineWindow lineCoverageFrac refineWindow
//
// Reports the fitted lattice positions, box sizes, ink counts per cell and an
// ASCII map of ink density, so the lattice fit and the inset can be eyeballed.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { preprocessImage } from '../dist/preprocess.js';
import { detectGrid } from '../dist/grid.js';
import { cv } from '../oracle/dist/cv.js'; // the OpenCV-era build (test/oracle.dev.cjs)
import { extractCells, DEFAULT_CELL_PARAMS } from '../dist/cells.js';

const argv = process.argv.slice(2);
const image = argv[0] && !argv[0].startsWith('.') ? argv[0] : 'test/fixtures/sample-1.jpg';
const rest = argv[0] && !argv[0].startsWith('.') ? argv.slice(1) : argv;
const params = rest.length
  ? {
      dilateSize: Number(rest[0]),
      lineWindow: Number(rest[1]),
      lineCoverageFrac: Number(rest[2]),
      spacingMinFrac: DEFAULT_CELL_PARAMS.spacingMinFrac,
      spacingMaxFrac: DEFAULT_CELL_PARAMS.spacingMaxFrac,
      refineWindow: Number(rest[3]),
      cellInset: Number(rest[4]),
    }
  : DEFAULT_CELL_PARAMS;

const JPEG = fileURLToPath(new URL('../' + image, import.meta.url));
const bytes = readFileSync(JPEG);
const pre = preprocessImage(bytes);
const grid = detectGrid(pre);
const S = grid.square.cols;
console.log('image:', image, 'warped', S + 'x' + S);
console.log('params:', JSON.stringify(params));

const t0 = Date.now();
let res = null;
try {
  res = extractCells(grid, params);
} catch (e) {
  console.log('extractCells threw:', e.name, '-', e.message);
}
console.log('timing: cells', Date.now() - t0, 'ms');

if (res) {
  console.log('rowLines:', res.rowLines.join(','));
  console.log('colLines:', res.colLines.join(','));

  const boxW = res.cells.map((c) => c.box.x1 - c.box.x0 + 1);
  const boxH = res.cells.map((c) => c.box.y1 - c.box.y0 + 1);
  console.log(
    'box w: ' + Math.min(...boxW) + '..' + Math.max(...boxW) +
      '  h: ' + Math.min(...boxH) + '..' + Math.max(...boxH),
  );

  const counts = res.cells.map((c) => c.inkCount);
  console.log('--- inkCounts (9x9) ---');
  for (let r = 0; r < 9; r++) {
    console.log(
      'r' + r + '  ' + counts.slice(r * 9, r * 9 + 9).map((n) => String(n).padStart(4)).join(' '),
    );
  }
  const sorted = [...counts].sort((a, b) => a - b);
  console.log(
    'inkCount sorted: ' + sorted.join(' ') +
      '\nzeros=' + counts.filter((n) => n === 0).length +
      '  minNonZero=' + sorted.filter((n) => n > 0)[0] +
      '  max=' + sorted[80],
  );

  // ASCII of squareInk (1 char per 10x10 block, density 0-9) to eyeball content.
  const W = Math.ceil(S / 10);
  console.log('--- ASCII of squareInk (digit = ink px in a 10x10 block, cap 9) ---');
  for (let by = 0; by < W; by++) {
    let line = '';
    for (let bx = 0; bx < W; bx++) {
      let n = 0;
      for (let y = by * 10; y < Math.min(S, by * 10 + 10); y++) {
        for (let x = bx * 10; x < Math.min(S, bx * 10 + 10); x++) {
          if (grid.squareInk.data[y * S + x] !== 0) n++;
        }
      }
      line += String(Math.min(9, Math.round(n / 10)));
    }
    console.log(line);
  }
}

// Planes are plain { width, height, data } objects in the pure-JS pipeline -
// nothing to free (the OpenCV-era cv.Mat.delete() calls were removed with it).
