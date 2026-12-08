// Dev helper: extract the OpenCV-era sources from git HEAD into oracle/src,
// so the pure-JS pipeline can be diffed against the oracle it was calibrated
// on. Run: node test/oracle.dev.cjs   (then build the oracle)
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');

const FILES = [
  'cv.ts',
  'opencv-bindings.d.ts',
  'errors.ts',
  'jpeg.ts',
  'preprocess.ts',
  'grid.ts',
  'cells.ts',
  'recognize.ts',
  'templates.ts',
];

fs.mkdirSync('oracle/src', { recursive: true });
for (const f of FILES) {
  const bytes = execFileSync('git', ['show', `HEAD:src/${f}`], { maxBuffer: 1 << 24 });
  fs.writeFileSync(`oracle/src/${f}`, bytes);
  console.log(`${f} -> oracle/src/${f} (${bytes.length} bytes)`);
}
