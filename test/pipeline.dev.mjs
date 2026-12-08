// Dev harness: end-to-end comparison of the pure-JS pipeline against the
// OpenCV oracle (HEAD sources built into oracle/dist), on the three
// ground-truth samples. Prints the stage-1 ink agreement, the fitted lattice
// positions, the 9x9 answer for both models, and the exact match against the
// ground truth in the test suite.
//
// Run: node test/pipeline.dev.mjs   (after npm run build and
//      node test/oracle.dev.cjs + the oracle build)
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { preprocessImage as jsPre } from '../dist/preprocess.js';
import { detectGrid as jsGrid } from '../dist/grid.js';
import { extractCells as jsCells } from '../dist/cells.js';
import { recognizeDigits as jsRec } from '../dist/recognize.js';

import { preprocessImage as cvPre } from '../oracle/dist/preprocess.js';
import { detectGrid as cvGrid } from '../oracle/dist/grid.js';
import { extractCells as cvCells } from '../oracle/dist/cells.js';
import { recognizeDigits as cvRec } from '../oracle/dist/recognize.js';

const SAMPLES = ['sudokuTest.jpg', 'sudokuTest2.jpeg', 'sudokuTest3.jpeg'];

// Ground truth, copied cell by cell from the box renders in the test suite.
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

const countInk = (d) => {
  let n = 0;
  for (let i = 0; i < d.length; i++) if (d[i] !== 0) n++;
  return n;
};

const gridStr = (g) => g.map((r) => r.join('')).join('\n');

const jsRun = (bytes) => {
  const pre = jsPre(bytes);
  const grid = jsGrid(pre);
  const cells = jsCells(grid);
  const rec = jsRec(grid, cells);
  return {
    width: pre.width,
    height: pre.height,
    gray: pre.gray.data,
    ink: pre.ink.data,
    cells,
    rec,
  };
};

// The cv Mats must be deleted, so plain JS copies of everything the harness
// compares are taken before the Mats go away.
const cvRun = (bytes) => {
  const pre = cvPre(bytes);
  const grid = cvGrid(pre);
  const cells = cvCells(grid);
  const rec = cvRec(grid, cells);
  const out = {
    width: pre.width,
    height: pre.height,
    gray: pre.gray.data.slice(),
    ink: pre.ink.data.slice(),
    cells,
    rec,
  };
  pre.gray.delete();
  pre.ink.delete();
  grid.square.delete();
  grid.squareInk.delete();
  grid.linesWarped.delete();
  return out;
};

const run = (fn) => {
  try {
    return { ok: true, res: fn() };
  } catch (e) {
    return { ok: false, err: `${e.code || ''} ${e.message}`.trim() };
  }
};

for (const name of SAMPLES) {
  const path = fileURLToPath(new URL('../' + name, import.meta.url));
  const bytes = new Uint8Array(readFileSync(path));

  const a = run(() => jsRun(bytes));
  const b = run(() => cvRun(bytes));
  if (!a.ok) {
    console.log(`\n${name} JS FAILED: ${a.err}`);
    continue;
  }
  if (!b.ok) {
    console.log(`\n${name} CV FAILED: ${b.err}`);
    continue;
  }
  const A = a.res;
  const B = b.res;

  let inkPixDiff = 0;
  for (let i = 0; i < A.ink.length; i++) {
    if (A.ink[i] !== B.ink[i]) inkPixDiff++;
  }
  let grayPixDiff = 0;
  for (let i = 0; i < A.gray.length; i++) {
    if (A.gray[i] !== B.gray[i]) grayPixDiff++;
  }

  console.log(`\n${name} ${A.width}x${A.height}`);
  console.log(
    `  stage1: ink js ${countInk(A.ink)} vs cv ${countInk(B.ink)} ` +
      `(pixels differing ${inkPixDiff}), gray differing ${grayPixDiff}`,
  );

  const sameLines = (x, y) => x.length === y.length && x.every((v, i) => v === y[i]);
  console.log(`  js rows [${A.cells.rowLines}] cols [${A.cells.colLines}]`);
  console.log(`  cv rows [${B.cells.rowLines}] cols [${B.cells.colLines}]`);
  console.log(
    `  lattice equal: rows ${sameLines(A.cells.rowLines, B.cells.rowLines)} ` +
      `cols ${sameLines(A.cells.colLines, B.cells.colLines)}`,
  );

  // Cell boxes and ink counts.
  let boxDiff = 0;
  let inkCountDiff = 0;
  for (let i = 0; i < 81; i++) {
    const ca = A.cells.cells[i];
    const cb = B.cells.cells[i];
    const same = ca.box.x0 === cb.box.x0 && ca.box.y0 === cb.box.y0 && ca.box.x1 === cb.box.x1 && ca.box.y1 === cb.box.y1;
    if (!same) boxDiff++;
    if (ca.inkCount !== cb.inkCount) inkCountDiff++;
  }
  console.log(`  boxes differing ${boxDiff}, inkCount differing ${inkCountDiff}`);

  const clueCells = (g) => {
    const out = [];
    for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) if (g[r][c] > 0) out.push(`r${r}c${c}:${g[r][c]}`);
    return out;
  };

  const diffCells = [];
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      if (A.rec.grid[r][c] !== B.rec.grid[r][c]) diffCells.push(`r${r}c${c} js ${A.rec.grid[r][c]} cv ${B.rec.grid[r][c]}`);
    }
  }
  console.log(`  js vs cv grid equal: ${diffCells.length === 0}${diffCells.length ? ' ' + diffCells.join(' ') : ''}`);

  const gt = GT[name];
  const gtOk = A.rec.grid.every((row, r) => row.every((d, c) => d === gt[r][c]));
  const gtCells = [];
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      if (A.rec.grid[r][c] !== gt[r][c]) gtCells.push(`r${r}c${c} got ${A.rec.grid[r][c]} want ${gt[r][c]}`);
    }
  }
  console.log(`  js vs ground truth: ${gtOk}${gtCells.length ? ' ' + gtCells.join(' ') : ''}`);
  console.log(`  clues ${countInk(new Uint8Array(A.rec.grid.flat()))} expected ${gt.flat().filter((d) => d > 0).length}`);

  const best = A.rec.recognitions.filter((x) => x.digit > 0);
  console.log(
    `  js scores: min ${Math.min(...best.map((x) => x.score)).toFixed(3)} ` +
      `min margin ${Math.min(...best.map((x) => x.margin)).toFixed(3)} ` +
      `min area ${Math.min(...best.map((x) => x.componentArea))}`,
  );
  const cvBest = B.rec.recognitions.filter((x) => x.digit > 0);
  console.log(
    `  cv scores: min ${Math.min(...cvBest.map((x) => x.score)).toFixed(3)} ` +
      `min margin ${Math.min(...cvBest.map((x) => x.margin)).toFixed(3)} ` +
      `min area ${Math.min(...cvBest.map((x) => x.componentArea))}`,
  );

  console.log(gridStr(A.rec.grid));
  console.log('---');
  console.log(gridStr(B.rec.grid));
}
