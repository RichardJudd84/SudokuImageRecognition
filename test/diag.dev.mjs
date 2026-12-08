// Dev harness: recognition diagnostics.
//
// Runs the pipeline with the score/margin gates switched off, so every cell's
// component is measured, and reports the distributions that the shipped
// thresholds have to separate: true glyphs (GT has a digit) versus empty cells
// (grid-line bleed picked as a component).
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

const CONFIGS = [
  { block: 27, C: 14, area: 60, span: 0.85, fill: 0.28 },
  { block: 25, C: 13, area: 60, span: 0.85, fill: 0.28 },
  { block: 23, C: 13, area: 60, span: 0.85, fill: 0.28 },
  { block: 31, C: 15, area: 60, span: 0.85, fill: 0.28 },
  { block: 35, C: 12, area: 60, span: 0.85, fill: 0.28 },
  { block: 39, C: 15, area: 60, span: 0.85, fill: 0.28 },
];

const fmt = (v, d = 3) => (typeof v === 'number' ? v.toFixed(d) : String(v));
const minOf = (xs) => (xs.length ? Math.min(...xs) : NaN);
const maxOf = (xs) => (xs.length ? Math.max(...xs) : NaN);

for (const name of SAMPLES) {
  const path = fileURLToPath(new URL('../' + name, import.meta.url));
  const bytes = new Uint8Array(readFileSync(path));

  for (const cfg of CONFIGS) {
    DEFAULT_PREPROCESS_PARAMS.adaptBlockSize = cfg.block;
    DEFAULT_PREPROCESS_PARAMS.adaptC = cfg.C;

    const pp = preprocessImage(bytes);
    const grid = detectGrid(pp);
    const cells = extractCells(grid);

    const params = {
      ...DEFAULT_RECOGNIZE_PARAMS,
      minScore: -1,
      minMargin: -1,
      minComponentArea: cfg.area,
      lineSpanFrac: cfg.span,
      minFillDensity: cfg.fill,
    };
    const rec = recognizeDigits(grid, cells, params);

    const trueCells = [];
    const emptyCells = [];
    for (const r of rec.recognitions) {
      const gt = GT[name][r.row][r.col];
      const entry = {
        r: r.row,
        c: r.col,
        gt,
        digit: r.digit,
        score: r.score,
        margin: r.margin,
        area: r.componentArea,
        runnerUp: r.runnerUp,
      };
      (gt !== 0 ? trueCells : emptyCells).push(entry);
    }

    const correct = trueCells.filter((e) => e.digit === e.gt);
    const readEmpty = emptyCells.filter((e) => e.digit !== 0);

    console.log(`${name} block ${cfg.block} C ${cfg.C} (area ${cfg.area} span ${cfg.span} fill ${cfg.fill})`);
    console.log(
      `  true cells ${correct.length}/${trueCells.length} | score min ${fmt(minOf(trueCells.map((e) => e.score)))} ` +
        `max ${fmt(maxOf(trueCells.map((e) => e.score)))} | margin min ${fmt(minOf(trueCells.map((e) => e.margin)))} ` +
        `| area min ${fmt(minOf(trueCells.map((e) => e.area)), 0)} max ${fmt(maxOf(trueCells.map((e) => e.area)), 0)}`,
    );
    console.log(
      `  empty cells ${readEmpty.length} read | score max ${fmt(maxOf(emptyCells.map((e) => e.score)))} ` +
        `| area max ${fmt(maxOf(emptyCells.map((e) => e.area)), 0)}`,
    );

    const bad = trueCells.filter((e) => e.digit !== e.gt);
    if (bad.length) {
      console.log(`  misreads: ${bad.map((e) => `r${e.r}c${e.c} gt${e.gt}->${e.digit} s${fmt(e.score)} a${e.area}`).join(' ')}`);
    }
    if (readEmpty.length) {
      console.log(`  false reads: ${readEmpty.map((e) => `r${e.r}c${e.c} ->${e.digit} s${fmt(e.score)} a${e.area} u${e.runnerUp}`).join(' ')}`);
    }
    console.log('  true-cell scores: ' + trueCells.map((e) => `${e.r}${e.c}:${fmt(e.score, 2)}`).join(' '));
    console.log('');
  }
}
