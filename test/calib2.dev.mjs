// Dev harness: fine parameter sweep around the sweet spot found by calib.dev.mjs.
// Reports per-sample: ink px, lattice lines, boxes, clues, wrong cells, exact.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { preprocessImage, DEFAULT_PREPROCESS_PARAMS } from '../dist/preprocess.js';
import { detectGrid } from '../dist/grid.js';
import { extractCells } from '../dist/cells.js';
import { recognizeDigits } from '../dist/recognize.js';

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

const run = (bytes, block, c, name) => {
  DEFAULT_PREPROCESS_PARAMS.adaptBlockSize = block;
  DEFAULT_PREPROCESS_PARAMS.adaptC = c;

  const pp = preprocessImage(bytes);
  const inkCount = pp.ink.data.reduce((n, v) => n + (v !== 0 ? 1 : 0), 0);
  const grid = detectGrid(pp);
  const cells = extractCells(grid);
  const rec = recognizeDigits(grid, cells);

  const got = rec.grid.map((row) => row.join('')).join('');
  const clues = rec.grid.flat().filter((v) => v !== 0).length;
  const expected = GT[name].flat().join('');

  let wrong = 0;
  for (let i = 0; i < expected.length; i++) {
    if (expected[i] !== got[i]) wrong++;
  }

  return { inkCount, clues, wrong, exact: got === expected };
};

const BLOCKS = [19, 23, 25, 27, 29, 31, 33, 35, 39];
const CS = [11, 12, 13, 14, 15, 16, 17, 18];

const cache = new Map();
for (const name of SAMPLES) {
  const path = fileURLToPath(new URL('../' + name, import.meta.url));
  cache.set(name, new Uint8Array(readFileSync(path)));
}

for (const block of BLOCKS) {
  for (const c of CS) {
    const parts = [];
    let all = true;
    for (let i = 0; i < SAMPLES.length; i++) {
      const name = SAMPLES[i];
      try {
        const r = run(cache.get(name), block, c, name);
        parts.push(`${i + 1}:${r.inkCount} K${r.clues} W${r.wrong}${r.exact ? 'E' : ''}`);
        all = all && r.exact;
      } catch (e) {
        parts.push(`${i + 1}:FAIL ${(e.code || e.message) + ''}`);
        all = false;
      }
    }
    console.log(`block ${block} C ${c} ${all ? '<< ALL EXACT' : ''} -> ${parts.join(' | ')}`);
  }
}
