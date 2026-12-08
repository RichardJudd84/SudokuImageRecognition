// Dev harness: recover OpenCV's blockSize-51 adaptive-threshold kernel.
//
// OpenCV's Gaussian-weighted adaptiveThreshold is `dst = maxValue where
// src <= mean - C`, where mean = (sum of w_dx*w_dy*src over the 51x51
// window) / sum(w). A uniform field of `base` with one pixel raised by Delta
// gives, at a pixel whose tap product is p = w_dx*w_dy:
//
//   mean = base + p*Delta/S   (S = sum(w))
//   ink = base <= base + p*Delta/S - C   ->  p*Delta >= C*S
//
// So sweeping Delta counts the window positions whose tap product clears
// C*S/Delta: the probe is a cumulative distribution of the tap products, and
// a fit recovers the 1D taps.
import { createRequire } from 'node:module';

const requireModule = createRequire(import.meta.url);
const cv = requireModule('opencv-bindings');
while (typeof cv.getBuildInformation !== 'function') {
  await new Promise((resolve) => setTimeout(resolve, 25));
}

const BLOCK = 51;
const R = (BLOCK - 1) >> 1;
const C = 10;
const BASE = 170;
const W = 110;
const H = 110;
const CX = 55;
const CY = 55;

// Interior = pixels whose 51x51 window is fully inside the image.
const interiorInk = (data) => {
  let n = 0;
  for (let y = R; y < H - R; y++) {
    for (let x = R; x < W - R; x++) {
      if (y === CY && x === CX) continue;
      if (data[y * W + x] !== 0) n++;
    }
  }
  return n;
};

const rows = [];
for (let delta = 1; delta <= 85; delta++) {
  const arr = new Uint8Array(W * H).fill(BASE);
  arr[CY * W + CX] = BASE + delta;
  const src = cv.matFromArray(H, W, cv.CV_8UC1, arr);
  const dst = new cv.Mat();
  cv.adaptiveThreshold(src, dst, 255, cv.ADAPTIVE_THRESH_GAUSSIAN_C, cv.THRESH_BINARY_INV, BLOCK, C);
  const out = dst.data.slice();
  rows.push([delta, interiorInk(out), out.length]);
  if (delta === 85) {
    const lines = [];
    for (let y = CY - 6; y <= CY + 6; y++) {
      let s = '';
      for (let x = CX - 6; x <= CX + 6; x++) s += (out[y * W + x] === 255 ? '#' : out[y * W + x] === 0 ? '.' : 'x');
      lines.push(s);
    }
    console.log('delta 85 neighborhood (x,y in +-6):');
    console.log(lines.join('\n'));
    let total = 0;
    for (let i = 0; i < out.length; i++) if (out[i] !== 0) total++;
    console.log(`delta 85 total ink ${total}, dst ${dst.rows}x${dst.cols}, impulse pixel ${out[CY * W + CX]}`);
  }
  src.delete();
  dst.delete();
}

for (const [d, n] of rows) {
  console.log(`delta ${d} ink ${n}`);
}
