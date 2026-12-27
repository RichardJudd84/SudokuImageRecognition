// Stage 5+9 dev/calibration tool (digit recognition). NOT run by vitest.
//   npm run build
//   node test/recognize.dev.mjs                                   # test/fixtures/sample-1.jpg, defaults
//   node test/recognize.dev.mjs test/fixtures/sample-2.jpg        # other sample
//   node test/recognize.dev.mjs test/fixtures/sample-2.jpg 0.85 0.28 60 40 0.55 0.005 6   # all params
//
// Runs the real recognizeDigits with minScore/minMargin = 0 so every cell is
// scored (nothing throws), then reports the outcome against that sample's ground
// truth (read off the printed page cell by cell - no row, column or 3x3 box has
// a duplicate) plus the score/margin distributions used to pick minScore/minMargin.

// Ground truth, read cell by cell from the sample images. Boxes are inset from
// the line positions, so a digit visually straddling a line belongs to the box
// whose interior contains its component.
const GT = {
  'sample-1.jpg': [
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
  'sample-2.jpg': [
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
  'sample-3.jpg': [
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
  // Phone photos (skew, uneven light, glare). sample-4 r4c6 is a 6 fused
  // with a glare slash; with the gates off (this tool's default) it scores
  // ~0.35 and reads as a wrong digit - that is the cell the shipped
  // minScore/minMargin gates deliberately turn into empty + unrecognized.
  'sample-4.jpg': [
    [7, 1, 0, 4, 0, 0, 0, 0, 0],
    [0, 4, 0, 6, 0, 0, 0, 1, 5],
    [0, 0, 3, 0, 5, 0, 8, 0, 0],
    [0, 0, 0, 0, 0, 0, 0, 8, 0],
    [0, 0, 7, 0, 0, 0, 6, 0, 0],
    [0, 6, 0, 0, 0, 0, 0, 0, 0],
    [0, 0, 9, 0, 3, 0, 7, 0, 0],
    [1, 7, 0, 0, 0, 8, 0, 2, 0],
    [0, 0, 0, 0, 0, 2, 0, 6, 4],
  ],
  'sample-5.jpg': [
    [0, 0, 9, 0, 2, 0, 0, 6, 0],
    [4, 0, 0, 0, 7, 0, 8, 0, 0],
    [0, 6, 0, 0, 0, 0, 7, 0, 5],
    [3, 0, 0, 0, 0, 8, 0, 0, 0],
    [0, 0, 0, 2, 0, 1, 0, 0, 0],
    [0, 0, 0, 5, 0, 0, 0, 0, 1],
    [7, 0, 3, 0, 0, 0, 0, 8, 0],
    [0, 0, 4, 0, 5, 0, 0, 0, 9],
    [0, 8, 0, 0, 9, 0, 2, 0, 0],
  ],
  // Curved, shadowed book page (27-12-2026). The thin typewriter `1`s measure
  // 57-59 ink px (r0c0, r6c4, r8c7) - just under the old 60 area floor - while
  // the `1` at r3c6 measures 62 and was always read. Ground truth read cell by
  // cell from source-resolution crops (no row/col/box duplicate).
  'sample-6.jpg': [
    [1, 8, 0, 0, 0, 0, 5, 0, 2],
    [0, 5, 0, 0, 6, 0, 4, 0, 7],
    [0, 0, 0, 3, 8, 0, 6, 9, 0],
    [4, 0, 0, 0, 0, 7, 1, 0, 0],
    [7, 9, 0, 6, 0, 8, 0, 5, 4],
    [0, 0, 2, 9, 0, 0, 0, 0, 3],
    [0, 7, 5, 0, 1, 3, 0, 0, 0],
    [6, 0, 4, 0, 7, 0, 0, 2, 0],
    [9, 0, 3, 0, 0, 0, 0, 1, 8],
  ],
};

import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { preprocessImage } from '../dist/preprocess.js';
import { detectGrid } from '../dist/grid.js';
import { extractCells, DEFAULT_CELL_PARAMS } from '../dist/cells.js';
import { recognizeDigits, DEFAULT_RECOGNIZE_PARAMS } from '../dist/recognize.js';

const argv = process.argv.slice(2);
const fileArg = argv[0] && /\.(jpg|jpeg|png)$/i.test(argv[0]) ? argv[0] : 'test/fixtures/sample-1.jpg';
if (fileArg && !GT[basename(fileArg)]) {
  console.error(`no ground truth for ${basename(fileArg)} - add it to GT in test/recognize.dev.mjs`);
  process.exit(1);
}
const rest = argv[0] && /\.(jpg|jpeg|png)$/i.test(argv[0]) ? argv.slice(1) : argv;
const params = rest.length
  ? {
      lineSpanFrac: Number(rest[0]),
      minFillDensity: Number(rest[1]),
      minComponentArea: Number(rest[2]),
      normSize: Number(rest[3]),
      minScore: Number(rest[4]),
      minMargin: Number(rest[5]),
      sdfClip: rest[6] === undefined ? DEFAULT_RECOGNIZE_PARAMS.sdfClip : Number(rest[6]),
    }
  : { ...DEFAULT_RECOGNIZE_PARAMS, minScore: 0, minMargin: 0 };

const GT_MAP = GT[basename(fileArg)];
const JPEG = resolve(process.cwd(), fileArg);
const t0 = Date.now();
const pre = preprocessImage(readFileSync(JPEG));
const grid = detectGrid(pre);
const cells = extractCells(grid, DEFAULT_CELL_PARAMS);
const t1 = Date.now();
const rec = recognizeDigits(grid, cells, params);
const t2 = Date.now();

const digitCells = rec.recognitions.filter((rc) => GT_MAP[rc.row][rc.col] > 0);
const emptyCells = rec.recognitions.filter((rc) => GT_MAP[rc.row][rc.col] === 0);
console.log('params:', JSON.stringify(params));
console.log(`timing: pre+grid+cells ${t1 - t0} ms, recognize ${t2 - t1} ms (${digitCells.length} digit cells, ${emptyCells.length} empty)`);

let correct = 0, wrong = 0, missed = 0, spurious = 0;
const rowsOut = [];
for (let r = 0; r < 9; r++) {
  const parts = [];
  for (let c = 0; c < 9; c++) {
    const rc = rec.recognitions[r * 9 + c];
    const gt = GT_MAP[r][c];
    let mark = ' ';
    if (gt === 0 && rc.digit === 0) { correct++; mark = '.'; }
    else if (gt > 0 && rc.digit === gt) { correct++; mark = 'K'; }
    else if (gt > 0 && rc.digit === 0) { missed++; mark = 'M'; }
    else if (gt === 0 && rc.digit > 0) { spurious++; mark = 'X'; }
    else { wrong++; mark = 'W'; }
    parts.push(
      `${rc.digit}${mark}${rc.score.toFixed(2).slice(1)}/${rc.margin < 0 ? '-' : '+'}${rc.margin.toFixed(2).slice(1)}` +
        (rc.componentArea ? '' : 'E'),
    );
  }
  rowsOut.push(parts.join('  '));
}
console.log(rowsOut.join('\n'));
console.log(`correct=${correct} wrong=${wrong} missed=${missed} spurious=${spurious} (target 81/0/0/0)`);

const byScore = [...digitCells].sort((a, b) => a.score - b.score);
console.log('digit-cell scores: ' + byScore.map((rc) => rc.score.toFixed(3) + '(d' + rc.digit + ')').join(' '));
const byMargin = [...digitCells].sort((a, b) => a.margin - b.margin);
console.log('digit-cell margins: ' + byMargin.map((rc) => rc.margin.toFixed(3) + '(d' + rc.digit + ')').join(' '));

const empties = emptyCells.filter((rc) => rc.digit !== 0);
console.log(
  'empty-cell scores (nonzero only): ' +
    empties.map((rc) => rc.score.toFixed(3) + '->d' + rc.digit + '/r' + rc.row + 'c' + rc.col + ' area=' + rc.componentArea).join(' '),
);
const digitAreas = digitCells.map((rc) => rc.componentArea).sort((a, b) => a - b);
console.log('digit-cell component areas: ' + digitAreas.join(' '));
const emptyAreas = emptyCells.map((rc) => rc.componentArea).sort((a, b) => a - b);
console.log('empty-cell component areas: ' + emptyAreas.join(' '));
console.log('normalized sizes: ' + rec.recognitions.filter((rc) => rc.componentArea).map((rc) => rc.normalizedWidth + 'x' + rc.normalizedHeight).join(' '));
