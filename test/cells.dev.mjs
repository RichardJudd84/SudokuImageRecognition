// Manual calibration tool for Stage 3 (cell extraction). NOT run by vitest
// (only `*.test.ts` files are). Build first, then run:
//   npm run build
//   node test/cells.dev.mjs                                   # defaults
//   node test/cells.dev.mjs 200 1 30 2                       # lineRunMin cellInset emptyInkMin mergeGap
//
// Line-band detector: longest consecutive ink run per row/col in squareInk
// (undilated). Real grid lines are long runs (>= 204 px); digit strokes
// never exceed ~35 px, header text ~202 px. linesWarped is dilated ink, so
// NOT(lines)&ink would be empty — cells are clipped geometrically instead.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { preprocessImage } from '../dist/preprocess.js';
import { detectGrid } from '../dist/grid.js';
import { cv } from '../dist/cv.js';
import { extractCells, DEFAULT_CELL_PARAMS } from '../dist/cells.js';

const argv = process.argv.slice(2);
const params = argv.length
  ? {
      lineRunMin: Number(argv[0]),
      cellInset: Number(argv[1]),
      emptyInkMin: Number(argv[2]),
      lineBandMergeGap: Number(argv[3]),
    }
  : DEFAULT_CELL_PARAMS;

const JPEG = fileURLToPath(new URL('../sudokuTest.jpg', import.meta.url));
const bytes = readFileSync(JPEG);
const pre = preprocessImage(bytes);
const grid = detectGrid(pre);
const S = grid.square.cols;
console.log('params:', JSON.stringify(params));

const lineData = grid.linesWarped.data;
const inkData = grid.squareInk.data;

// --- linesWarped vs squareInk containment check (dilated ink ⊇ ink?) ---
{
  let contained = 0;
  for (let i = 0; i < inkData.length; i++) {
    if (inkData[i] !== 0 && lineData[i] !== 0) contained++;
  }
  const inkNz = cv.countNonZero(grid.squareInk);
  const lineNz = cv.countNonZero(grid.linesWarped);
  console.log(
    'containment: ink=' + inkNz + ' linesWarped=' + lineNz +
      ' ink&lines=' + contained + ' -> ' +
      (contained === inkNz ? 'linesWarped ⊇ ink (NOT(lines)&ink = EMPTY)' : 'NOT a superset'),
  );
}

// --- longest ink run per row / per col in squareInk ---
const rowRun = new Array(S).fill(0);
const colRun = new Array(S).fill(0);
for (let y = 0; y < S; y++) {
  let run = 0, best = 0;
  for (let x = 0; x < S; x++) {
    if (inkData[y * S + x] !== 0) {
      run++;
      if (run > best) best = run;
    } else run = 0;
  }
  rowRun[y] = best;
}
for (let x = 0; x < S; x++) {
  let run = 0, best = 0;
  for (let y = 0; y < S; y++) {
    if (inkData[y * S + x] !== 0) {
      run++;
      if (run > best) best = run;
    } else run = 0;
  }
  colRun[x] = best;
}

function bandsOf(runArr, minRun, mergeGap) {
  const runs = [];
  let start = -1;
  for (let i = 0; i <= S; i++) {
    const ok = i < S && runArr[i] >= minRun;
    if (ok && start === -1) start = i;
    if (!ok && start !== -1) {
      runs.push([start, i - 1]);
      start = -1;
    }
  }
  const bands = [];
  for (const [a, b] of runs) {
    const prev = bands[bands.length - 1];
    if (prev && a - prev[1] - 1 <= mergeGap) prev[1] = b;
    else bands.push([a, b]);
  }
  return bands.map(([s, e]) => ({ start: s, end: e }));
}

// threshold sensitivity: band counts at several lineRunMin values
for (const t of [150, 180, 200, 220, 250, 300]) {
  const hb = bandsOf(rowRun, t, params.lineBandMergeGap);
  const vb = bandsOf(colRun, t, params.lineBandMergeGap);
  console.log(
    'minRun=' + t + '  H=' + hb.length + '  V=' + vb.length +
      (hb.length === 10 && vb.length === 10 ? '  * OK' : ''),
  );
}

let res = null;
try {
  res = extractCells(grid, params);
} catch (e) {
  console.log('extractCells threw:', e.name, '-', e.message);
}

if (res) {
  console.log(
    '--- H bands @lineRunMin=' + params.lineRunMin + ' (n=' + res.hBands.length + ') ---\n' +
      res.hBands.map((b) => '  y' + b.start + '..' + b.end + '  peakRun=' +
        Math.max(...rowRun.slice(b.start, b.end + 1))).join('\n') +
    '\n--- V bands (n=' + res.vBands.length + ') ---\n' +
      res.vBands.map((b) => '  x' + b.start + '..' + b.end + '  peakRun=' +
        Math.max(...colRun.slice(b.start, b.end + 1))).join('\n'),
  );

  const counts = res.cells.map((c) => c.inkCount);
  console.log('--- cells (# = non-empty @emptyInkMin=' + params.emptyInkMin + ') ---');
  for (let r = 0; r < 9; r++) {
    console.log('r' + r + '  ' + res.cells.slice(r * 9, r * 9 + 9).map((c) => (c.empty ? '.' : '#')).join(''));
  }
  console.log('--- inkCounts (9x9) ---');
  for (let r = 0; r < 9; r++) {
    console.log(
      'r' + r + '  ' +
        counts.slice(r * 9, r * 9 + 9).map((n) => String(n).padStart(4)).join(' '),
    );
  }
  // OR-pooled ASCII of squareInk (1 char per 10x10 block) to eyeball content
  {
    const W = Math.ceil(S / 10);
    console.log('--- ASCII of squareInk (1 char ~ 10px) ---');
    for (let by = 0; by < W; by++) {
      let line = '';
      for (let bx = 0; bx < W; bx++) {
        let on = false;
        for (let y = by * 10; y < Math.min(S, by * 10 + 10) && !on; y++) {
          for (let x = bx * 10; x < Math.min(S, bx * 10 + 10); x++) {
            if (inkData[y * S + x] !== 0) {
              on = true;
              break;
            }
          }
        }
        line += on ? '#' : ' ';
      }
      console.log(line);
    }
  }
  const sorted = [...counts].sort((a, b) => a - b);
  const zeros = counts.filter((n) => n === 0).length;
  const nz = counts.filter((n) => n > 0).sort((a, b) => a - b);
  const cropVals = new Set();
  for (const c of res.cells) for (const v of c.ink) cropVals.add(v);
  console.log(
    'inkCount sorted: ' + sorted.join(' ') +
      '\nzeros=' + zeros + '  minNonZero=' + (nz.length ? nz[0] : '-') +
      '  max=' + sorted[80] +
      '\ncrop values: ' + [...cropVals].sort((a, b) => a - b).join(',') +
      '  (expect 255 only)',
  );
} else {
  console.log('SKIP cell table: extractCells threw (need exactly 10 bands each)');
}

grid.square.delete();
grid.squareInk.delete();
grid.linesWarped.delete();
pre.gray.delete();
pre.ink.delete();
