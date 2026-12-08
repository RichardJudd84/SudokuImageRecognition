// Dev harness: parameter calibration for the pure-JS pipeline.
//
// The pure-JS adaptive threshold uses the plain window mean, not OpenCV's
// gaussian-weighted mean, so the preprocess parameters must be re-calibrated
// against this implementation. This sweeps (adaptBlockSize, adaptC) and reports,
// for each setting, how far each sample gets: ink count, lattice lines, boxes,
// clues, and whether the resulting grid matches ground truth.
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

  const rows = rec.grid.map((row) => row.join(''));
  const clues = rec.grid.flat().filter((v) => v !== 0).length;
  const expected = GT[name].flat().join('');
  const got = rows.join('');

  let wrong = 0;
  for (let i = 0; i < expected.length; i++) {
    if (expected[i] !== got[i]) wrong++;
  }

  return {
    inkCount,
    lines: cells.rowLines.length + cells.colLines.length,
    boxes: cells.cells.length,
    clues,
    wrong,
    exact: got === expected,
  };
};

const BLOCKS = [25, 31, 41, 51, 61, 81, 101];
const CS = [4, 6, 8, 10, 12, 15, 20];

const cache = new Map();
for (const name of SAMPLES) {
  const path = fileURLToPath(new URL('../' + name, import.meta.url));
  cache.set(name, new Uint8Array(readFileSync(path)));
}

for (const block of BLOCKS) {
  for (const c of CS) {
    const parts = [];
    for (const name of SAMPLES) {
      const short = name.replace('sudokuTest', '').replace('.jpg', '').replace('.jpeg', '');
      try {
        const r = run(cache.get(name), block, c, name);
        parts.push(`${short}:${r.inkCount} L${r.lines} B${r.boxes} K${r.clues} W${r.wrong}${r.exact ? ' EXACT' : ''}`);
      } catch (e) {
        parts.push(`${short}:FAIL ${(e.code || e.message) + ''}`);
      }
    }
    console.log(`block ${block} C ${c} -> ${parts.join(' | ')}`);
  }
}
