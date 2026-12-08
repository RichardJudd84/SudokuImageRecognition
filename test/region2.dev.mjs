// Dev harness: fine sweep of the neighbourhood around the chosen threshold,
// scored by the metric that gates a scan (see test/region.dev.mjs). Connectivity
// 4 only, the shipped cell connectivity.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { preprocessImage, DEFAULT_PREPROCESS_PARAMS } from '../dist/preprocess.js';
import { detectGrid } from '../dist/grid.js';
import { extractCells } from '../dist/cells.js';
import { recognizeDigits, DEFAULT_RECOGNIZE_PARAMS } from '../dist/recognize.js';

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

const SAMPLES = Object.keys(GT);
const f2 = (v) => (Number.isFinite(v) ? v.toFixed(3) : String(v));
const minOf = (xs) => (xs.length ? Math.min(...xs) : NaN);
const maxOf = (xs) => (xs.length ? Math.max(...xs) : NaN);

const cache = new Map();
for (const name of SAMPLES) {
  const path = fileURLToPath(new URL('../' + name, import.meta.url));
  cache.set(name, new Uint8Array(readFileSync(path)));
}

for (let block = 21; block <= 29; block += 2) {
  for (let c = 11; c <= 13; c++) {
    const parts = [];
    for (let i = 0; i < SAMPLES.length; i++) {
      const name = SAMPLES[i];
      DEFAULT_PREPROCESS_PARAMS.adaptBlockSize = block;
      DEFAULT_PREPROCESS_PARAMS.adaptC = c;
      try {
        const pp = preprocessImage(cache.get(name));
        const grid = detectGrid(pp);
        const cells = extractCells(grid);
        const rec = recognizeDigits(grid, cells, {
          ...DEFAULT_RECOGNIZE_PARAMS,
          minScore: -1,
          minMargin: -1,
        });

        const trues = rec.recognitions.filter((r) => GT[name][r.row][r.col] !== 0);
        const picked = rec.recognitions.filter(
          (r) => GT[name][r.row][r.col] === 0 && r.componentArea > 0,
        );
        const ok = trues.filter((r) => r.digit === GT[name][r.row][r.col]).length;

        parts.push(
          `${i + 1}[true ${f2(minOf(trues.map((r) => r.score)))} marg ${f2(minOf(trues.map((r) => r.margin)))} ` +
            `area ${minOf(trues.map((r) => r.componentArea))} ok ${ok}/${trues.length} ` +
            `picked ${picked.length} maxEmpty ${f2(maxOf(picked.map((r) => r.score)))}]`,
        );
      } catch (e) {
        parts.push(`${i + 1}:FAIL ${(e.code || e.message) + ''}`);
      }
    }
    console.log(`block ${block} C ${c} -> ${parts.join(' | ')}`);
  }
}
