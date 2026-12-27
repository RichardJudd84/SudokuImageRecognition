// Manual calibration tool for Stage 1 (decode + preprocess). NOT run by vitest
// (only `*.test.ts` files are). Build first, then run:
//   npm run build
//   node test/preprocess.dev.mjs                 # default params
//   node test/preprocess.dev.mjs 3 51 10        # blurKernel adaptBlockSize adaptC
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { preprocessImage } from '../dist/preprocess.js';
import { cv } from '../oracle/dist/cv.js'; // the OpenCV-era build (test/oracle.dev.cjs)

const argv = process.argv.slice(2);
const params = argv.length
  ? { blurKernel: Number(argv[0]), adaptBlockSize: Number(argv[1]), adaptC: Number(argv[2]) }
  : undefined;

const JPEG = fileURLToPath(new URL('fixtures/sample-1.jpg', import.meta.url));
const bytes = readFileSync(JPEG);

const { width, height, gray, ink } = preprocessImage(bytes, params);
const n = width * height;

function pixelAt(mat, x, y) {
  const d = mat.data;
  if (d && d.length === mat.rows * mat.cols * (mat.channels() || 1)) {
    return (d[y * mat.cols + x] ?? 0) | 0;
  }
  const v = mat.get(y, x);
  return ((Array.isArray(v) ? v[0] : v) ?? 0) | 0;
}

// OR-pooled downsample so 1-2px strokes survive; '#' where toBit(pixel) is true.
function render(mat, w, h, ds, label, toBit) {
  const rows = Math.floor(h / ds);
  const cols = Math.floor(w / ds);
  const lines = [];
  for (let ry = 0; ry < rows; ry++) {
    let line = '';
    for (let cx = 0; cx < cols; cx++) {
      let hit = 0;
      for (let y = ry * ds; y < ry * ds + ds; y++) {
        for (let x = cx * ds; x < cx * ds + ds; x++) {
          if (toBit(pixelAt(mat, x, y))) hit = 1;
        }
      }
      line += hit ? '#' : '.';
    }
    lines.push(line);
  }
  console.log('--- ' + label + ' (ds ' + ds + 'x, # = hit) ---');
  console.log(lines.join('\n'));
}

const inkCount = cv.countNonZero(ink);
console.log('params:', params ? JSON.stringify(params) : '(defaults)');
console.log('size:', width + 'x' + height);
console.log('ink countNonZero:', inkCount, '(' + (100 * inkCount / n).toFixed(2) + '% of pixels)');
console.log('ink.data:', ink.data ? ink.data.constructor.name + ' len ' + ink.data.length : 'n/a');

render(ink, width, height, 8, 'INK (255 = ink)', (v) => (v >= 128 ? 1 : 0));
render(gray, width, height, 8, 'GRAY (dark)', (v) => (v < 128 ? 1 : 0));

// cv.imread oracle (the "dev oracle" item from PLAN). We do NOT depend on it.
try {
  const m = cv.imread(JPEG);
  if (!m) {
    console.log('cv.imread: returned null (no imgcodecs backend)');
  } else {
    console.log('cv.imread: OK ' + m.rows + 'x' + m.cols + ' ch' + m.channels());
    m.delete();
  }
} catch (e) {
  console.log('cv.imread threw:', e && e.message ? e.message : String(e));
}

ink.delete();
gray.delete();
