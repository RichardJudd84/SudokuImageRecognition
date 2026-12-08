// Dev harness: recognition headroom landscape.
//
// For each (adaptBlockSize, adaptC), runs the pipeline with the score/margin
// gates off and reports, per sample, the minimum true-cell score, the minimum
// margin, the minimum glyph component area, and the number of empty cells that
// produced a component. The shipped minScore must sit below the lowest score
// and above every false read, so this table shows where the safe region is.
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
const f2 = (v) => v.toFixed(3);
const minOf = (xs) => (xs.length ? Math.min(...xs) : NaN);

const cache = new Map();
for (const name of SAMPLES) {
  const path = fileURLToPath(new URL('../' + name, import.meta.url));
  cache.set(name, new Uint8Array(readFileSync(path)));
}

for (let block = 19; block <= 41; block += 4) {
  for (let c = 10; c <= 18; c++) {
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

        const trueRecs = rec.recognitions.filter((r) => GT[name][r.row][r.col] !== 0);
        const emptyRecs = rec.recognitions.filter((r) => GT[name][r.row][r.col] === 0);
        const correct = trueRecs.filter((r) => r.digit === GT[name][r.row][r.col]).length;
        const falseReads = emptyRecs.filter((r) => r.digit !== 0).length;
        parts.push(
          `${i + 1}[min ${f2(minOf(trueRecs.map((r) => r.score)))} marg ${f2(minOf(trueRecs.map((r) => r.margin)))} ` +
            `area ${minOf(trueRecs.map((r) => r.componentArea))} ok ${correct}/${trueRecs.length} false ${falseReads}]`,
        );
      } catch (e) {
        parts.push(`${i + 1}:FAIL ${(e.code || e.message) + ''}`);
      }
    }
    console.log(`block ${block} C ${c} -> ${parts.join(' | ')}`);
  }
}
