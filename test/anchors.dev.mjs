// Dev harness: the measured anchors the test suite asserts on, printed for the
// shipped parameters. Anchor ranges shift when the threshold changes, so they
// are re-measured here and written into the test files.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { preprocessImage } from '../dist/preprocess.js';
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

const rng = (xs) => `${Math.min(...xs)}..${Math.max(...xs)}`;

for (const name of Object.keys(GT)) {
  const path = fileURLToPath(new URL('../' + name, import.meta.url));
  const pp = preprocessImage(new Uint8Array(readFileSync(path)));
  const grid = detectGrid(pp);
  const cells = extractCells(grid);
  const rec = recognizeDigits(grid, cells);

  const clueInk = cells.cells.filter((c) => GT[name][c.row][c.col] > 0).map((c) => c.inkCount);
  const emptyInk = cells.cells.filter((c) => GT[name][c.row][c.col] === 0).map((c) => c.inkCount);
  const areas = rec.recognitions.filter((rc) => rc.componentArea > 0).map((rc) => rc.componentArea);

  console.log(name);
  console.log(`  clueInk ${clueInk.length} ${rng(clueInk)}`);
  console.log(`  emptyInk ${emptyInk.length} ${rng(emptyInk)}`);
  console.log(`  areas ${areas.length} ${rng(areas)}`);
  console.log(`  bboxes ${rng(rec.recognitions.filter((rc) => rc.componentArea > 0).map((rc) => rc.normalizedWidth))}`);
  console.log(`  rowLines [${cells.rowLines}]`);
  console.log(`  colLines [${cells.colLines}]`);
  const thin = rec.recognitions.filter((rc) => rc.componentArea > 0 && rc.componentArea < 100);
  console.log(`  thin glyphs ${thin.map((rc) => `r${rc.row}c${rc.col}:${rc.digit} area ${rc.componentArea} score ${rc.score.toFixed(3)} margin ${rc.margin.toFixed(3)}`).join(', ')}`);
  console.log(`  r7c8 ${JSON.stringify(rec.recognitions[7 * 9 + 8])}`);
  console.log(`  r3c2 ${JSON.stringify(rec.recognitions[3 * 9 + 2])}`);
  console.log('');
}
