// Dev harness: the component-filter gap at the shipped parameters.
//
// The area floor (minComponentArea) has to sit above every grid-line bleed that
// the shape rules cannot reject, and below the thinnest printed glyph. This
// measures both sides of the gap per sample: the largest component REJECTED by
// pickDigit's rules, and the smallest ACCEPTED one, split by ground truth, plus
// the fill-density and bbox ranges the lineSpanFrac / minFillDensity comments
// quote.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { preprocessImage } from '../dist/preprocess.js';
import { detectGrid } from '../dist/grid.js';
import { extractCells } from '../dist/cells.js';
import { pickDigit, DEFAULT_RECOGNIZE_PARAMS } from '../dist/recognize.js';
import { connectedComponents, planeFromBytes } from '../dist/img.js';

const GT = {
  'sudokuTest.jpg': [
    [1, 8, 0, 0, 6, 2, 0, 0, 7],
    [0, 0, 2, 0, 0, 0, 0, 0, 3],
    [4, 5, 6, 0, 9, 0, 8, 0, 0],
    [0, 7, 0, 6, 0, 0, 1, 0, 8],
    [5, 0, 1, 0, 4, 0, 0, 0, 0],
    [0, 0, 0, 3, 0, 0, 5, 0, 0],
    [8, 0, 0, 0, 3, 0, 0, 0, 4],
    [2, 0, 0, 0, 0, 4, 0, 0, 5],
    [0, 3, 0, 0, 0, 7, 6, 0, 0],
  ],
  'sudokuTest2.jpeg': [
    [2, 0, 0, 6, 0, 7, 0, 0, 4],
    [0, 9, 6, 0, 0, 0, 2, 3, 0],
    [0, 0, 0, 0, 9, 0, 0, 0, 0],
    [0, 4, 5, 0, 0, 0, 7, 8, 0],
    [0, 3, 0, 0, 8, 0, 0, 4, 0],
    [9, 0, 0, 2, 0, 4, 0, 0, 5],
    [0, 0, 0, 0, 0, 0, 0, 0, 0],
    [7, 0, 9, 0, 0, 0, 4, 0, 3],
    [0, 0, 0, 4, 0, 1, 0, 0, 0],
  ],
  'sudokuTest3.jpeg': [
    [0, 0, 0, 0, 0, 0, 0, 0, 0],
    [9, 8, 0, 2, 0, 7, 0, 4, 5],
    [0, 2, 0, 8, 6, 3, 0, 7, 0],
    [0, 5, 2, 1, 0, 6, 3, 9, 0],
    [0, 0, 6, 0, 0, 0, 4, 0, 0],
    [0, 9, 8, 4, 0, 2, 7, 6, 0],
    [0, 4, 0, 6, 3, 8, 0, 2, 0],
    [2, 6, 0, 7, 0, 1, 0, 3, 4],
    [0, 0, 0, 0, 0, 0, 0, 0, 0],
  ],
};

const P = DEFAULT_RECOGNIZE_PARAMS;
const rng = (xs) => (xs.length ? `${Math.min(...xs)}..${Math.max(...xs)}` : 'none');
const pct = (x) => Math.round(x * 100);

for (const name of Object.keys(GT)) {
  const path = fileURLToPath(new URL('../' + name, import.meta.url));
  const pp = preprocessImage(new Uint8Array(readFileSync(path)));
  const grid = detectGrid(pp);
  const cells = extractCells(grid);
  const s = grid.outputSize;

  const all = [];
  const counts = [];

  for (const cell of cells.cells) {
    const w = cell.box.x1 - cell.box.x0 + 1;
    const h = cell.box.y1 - cell.box.y0 + 1;
    const bytes = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        bytes[y * w + x] = grid.squareInk.data[(cell.box.y0 + y) * s + cell.box.x0 + x];
      }
    }
    const mask = planeFromBytes(w, h, bytes);
    const raw = connectedComponents(mask, P.connectivity).components.filter((c) => c.label > 0);
    counts.push(raw.length);

    const flagged = raw.map((c) => ({
      row: cell.row,
      col: cell.col,
      left: c.x,
      top: c.y,
      width: c.w,
      height: c.h,
      area: c.area,
      border: c.x === 0 || c.y === 0 || c.x + c.w - 1 === w - 1 || c.y + c.h - 1 === h - 1,
      spans: c.w >= P.lineSpanFrac * w || c.h >= P.lineSpanFrac * h,
      density: c.area / (c.w * c.h),
      clue: GT[name][cell.row][cell.col] > 0,
    }));
    const keep = pickDigit(flagged, P);
    for (const c of flagged) c.keep = c === keep;
    all.push(...flagged);
  }

  const acc = all.filter((c) => c.keep);
  const accBorder = acc.filter((c) => c.border);
  const rej = all.filter((c) => !c.keep);
  const rej60 = rej.filter((c) => c.area >= 60);
  const rejBorder60 = rej60.filter((c) => c.border);
  const rejBorder60NS = rejBorder60.filter((c) => !c.spans);

  console.log(name);
  console.log(`  components per box ${rng(counts)} (total ${all.length})`);
  console.log(`  rejected ${rej.length} ${rng(rej.map((c) => c.area))} >=60: ${rej60.length} ${rng(rej60.map((c) => c.area))}`);
  console.log(`  accepted ${acc.length} ${rng(acc.map((c) => c.area))}`);
  console.log(`  accepted in GT-empty cells: ${acc.filter((c) => !c.clue).length} ${acc.filter((c) => !c.clue).map((c) => `r${c.row}c${c.col} ${c.area}`).join(', ')}`);
  console.log(`  accepted density % ${rng(acc.map((c) => pct(c.density)))} (edge-touching ${accBorder.length} ${rng(accBorder.map((c) => pct(c.density)))})`);
  console.log(`  accepted bbox w ${rng(acc.map((c) => c.width))} h ${rng(acc.map((c) => c.height))}, spans ${acc.filter((c) => c.spans).length} of ${acc.length}`);
  console.log(`  rejected edge-touching >=60 density % ${rng(rejBorder60.map((c) => pct(c.density)))} (n ${rejBorder60.length})`);
  console.log(`  rejected edge-touching >=60 NOT spanning density % ${rng(rejBorder60NS.map((c) => pct(c.density)))} (n ${rejBorder60NS.length}) area ${rng(rejBorder60NS.map((c) => c.area))} w ${rng(rejBorder60NS.map((c) => c.width))} h ${rng(rejBorder60NS.map((c) => c.height))}`);
  console.log('');
}
