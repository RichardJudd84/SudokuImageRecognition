// Manual calibration tool for Stage 2 (grid detection + warp). NOT run by vitest
// (only `*.test.ts` files are). Build first, then run:
//   npm run build
//   node test/grid.dev.mjs                                        # default params
//   node test/grid.dev.mjs 5 0.8 1.25 0.01 0.6 441               # dilateKernel aspectMin aspectMax areaFracMin areaFracMax outputSize
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { preprocessImage } from '../dist/preprocess.js';
import { detectGrid } from '../dist/grid.js';
import { cv, matFromBytes } from '../oracle/dist/cv.js'; // the OpenCV-era build (test/oracle.dev.cjs)

const argv = process.argv.slice(2);
const params = argv.length
  ? {
      dilateKernel: Number(argv[0]),
      aspectMin: Number(argv[1]),
      aspectMax: Number(argv[2]),
      areaFracMin: Number(argv[3]),
      areaFracMax: Number(argv[4]),
      outputSize: Number(argv[5]),
    }
  : { dilateKernel: 5, aspectMin: 0.8, aspectMax: 1.25, areaFracMin: 0.01, areaFracMax: 0.6, outputSize: 441 };

const JPEG = fileURLToPath(new URL('fixtures/sample-1.jpg', import.meta.url));
const bytes = readFileSync(JPEG);

const { width, height, gray, ink } = preprocessImage(bytes);

// --- Per-candidate stats: replicate detectGrid's filter, print every contour.
{
  const k = params.dilateKernel;
  const kernel = matFromBytes(k, k, new Uint8Array(k * k).fill(1));
  const dilated = new cv.Mat(height, width, cv.CV_8UC1);
  cv.dilate(ink, dilated, kernel);
  kernel.delete();

  const contours = new cv.MatVector();
  const hierarchy = new cv.Mat();
  cv.findContours(dilated, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);

  const imgArea = width * height;
  console.log('--- candidates (dilate ' + k + 'x' + k + ') ---');
  console.log('idx  rows       area aspect   frac  PASS   center          size @angle');
  for (let i = 0; i < contours.size(); i++) {
    const pts = contours.get(i);
    let line = String(i).padStart(3) + '  ' + String(pts.rows).padStart(4);
    if (pts.rows >= 4) {
      const rect = cv.minAreaRect(pts);
      const area = rect.size.width * rect.size.height;
      const frac = area / imgArea;
      const aspect =
        Math.min(rect.size.width, rect.size.height) / Math.max(rect.size.width, rect.size.height);
      const pass =
        aspect >= params.aspectMin &&
        aspect <= params.aspectMax &&
        frac >= params.areaFracMin &&
        frac <= params.areaFracMax;
      line +=
        '  ' +
        String(Math.round(area)).padStart(8) +
        ' ' +
        aspect.toFixed(3).padStart(6) +
        ' ' +
        (100 * frac).toFixed(2).padStart(5) +
        '%  ' +
        (pass ? 'YES' : 'no ') +
        '   (' +
        rect.center.x.toFixed(0) +
        ',' +
        rect.center.y.toFixed(0) +
        ')    ' +
        rect.size.width.toFixed(1) +
        'x' +
        rect.size.height.toFixed(1) +
        ' @' +
        rect.angle.toFixed(1);
    } else {
      line += '  (skipped: <4 pts)';
    }
    console.log(line);
    pts.delete();
  }
  contours.delete();
  hierarchy.delete();
  dilated.delete();
}

// --- Detection result.
const result = detectGrid({ width, height, gray, ink }, params);
console.log('--- result ---');
console.log('corners:', JSON.stringify(result.corners));
console.log('square size:', result.square.rows + 'x' + result.square.cols);

// OR-pooled downsample so 1-2px strokes survive; '#' where toBit(pixel) is true.
function render(mat, ds, label, toBit) {
  const d = mat.data;
  const rows = Math.floor(mat.rows / ds);
  const cols = Math.floor(mat.cols / ds);
  const lines = [];
  for (let ry = 0; ry < rows; ry++) {
    let line = '';
    for (let cx = 0; cx < cols; cx++) {
      let hit = 0;
      for (let y = ry * ds; y < ry * ds + ds && y < mat.rows; y++) {
        for (let x = cx * ds; x < cx * ds + ds && x < mat.cols; x++) {
          if (toBit(d[y * mat.cols + x])) hit = 1;
        }
      }
      line += hit ? '#' : '.';
    }
    lines.push(line);
  }
  console.log('--- ' + label + ' (ds ' + ds + 'x, # = hit) ---');
  console.log(lines.join('\n'));
}

render(result.linesWarped, 21, 'LINES WARPED (dilated lines, warped)', (v) => (v >= 128 ? 1 : 0));
render(result.squareInk, 21, 'SQUARE INK (warped)', (v) => (v >= 128 ? 1 : 0));
render(result.square, 21, 'SQUARE GRAY (warped, dark)', (v) => (v < 128 ? 1 : 0));

result.square.delete();
result.squareInk.delete();
result.linesWarped.delete();
ink.delete();
gray.delete();
