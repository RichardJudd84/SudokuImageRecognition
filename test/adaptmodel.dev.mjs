// Dev harness: the analytic adaptiveThreshold model, against OpenCV.
//
// OpenCV's Gaussian-weighted adaptive threshold is implemented as an integral
// (summed-area) filter over the blockSize x blockSize window, using Gaussian
// taps, with border folding: the row pass mirrors around the edge pixel
// (index -i), the column pass mirrors around the edge gap (-i - 1).
//
// This harness reads OpenCV's own blur of the sample, runs OpenCV's
// adaptiveThreshold on it, and compares that output with (a) the analytic
// model - a padded plane + summed-area table, mean = floor(S / blockSize^2),
// ink = src > mean - C - and (b) the shipped pure-JS adaptiveThreshold.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { preprocessImage as jsPre } from '../dist/preprocess.js';
import { preprocessImage as cvPre } from '../oracle/dist/preprocess.js';
import { adaptiveThreshold, gaussianBlur } from '../dist/img.js';

const requireModule = createRequire(import.meta.url);
const cv = requireModule('opencv-bindings');
while (typeof cv.getBuildInformation !== 'function') {
  await new Promise((resolve) => setTimeout(resolve, 25));
}

const SAMPLES = ['sudokuTest.jpg', 'sudokuTest2.jpeg', 'sudokuTest3.jpeg'];
const C = 10;
const BLOCK = 51;
const R = (BLOCK - 1) >> 1;
const AREA = BLOCK * BLOCK;

const rowFold = (i, w) => (i < 0 ? -i : i >= w ? 2 * w - i - 1 : i);
const colFold = (i, h) => (i < 0 ? -i - 1 : i >= h ? 2 * h - i - 1 : i);

const count = (d) => {
  let n = 0;
  for (let i = 0; i < d.length; i++) if (d[i] !== 0) n++;
  return n;
};

const mean = (d) => {
  let s = 0;
  for (let i = 0; i < d.length; i++) s += d[i];
  return (s / d.length).toFixed(2);
};

for (const name of SAMPLES) {
  const path = fileURLToPath(new URL('../' + name, import.meta.url));
  const bytes = new Uint8Array(readFileSync(path));

  const js = jsPre(bytes);
  const w = js.width;
  const h = js.height;

  // OpenCV's own gray + blur, read straight off the oracle Mat.
  const pre = cvPre(bytes);
  const blurMat = new cv.Mat();
  cv.GaussianBlur(pre.gray, blurMat, new cv.Size(3, 3), 0);
  const blur = blurMat.data.slice();

  const adaptMat = new cv.Mat();
  cv.adaptiveThreshold(blurMat, adaptMat, 255, cv.ADAPTIVE_THRESH_GAUSSIAN_C, cv.THRESH_BINARY_INV, BLOCK, C);
  const cvInk = adaptMat.data.slice();

  const oracleInk = pre.ink.data.slice();
  pre.gray.delete();
  pre.ink.delete();
  blurMat.delete();
  adaptMat.delete();

  // Padded plane: pad[py][px] is the pixel the window sees at offset
  // (px - R, py - R), i.e. the source pixel folded to the inside.
  const pw = w + 2 * R;
  const ph = h + 2 * R;
  const pad = new Float64Array(pw * ph);
  for (let py = 0; py < ph; py++) {
    const sy = colFold(py - R, h);
    for (let px = 0; px < pw; px++) {
      pad[py * pw + px] = blur[sy * w + rowFold(px - R, w)];
    }
  }

  const sat = new Float64Array((pw + 1) * (ph + 1));
  for (let py = 0; py < ph; py++) {
    let rowSum = 0;
    for (let px = 0; px < pw; px++) {
      rowSum += pad[py * pw + px];
      sat[(py + 1) * (pw + 1) + px + 1] = sat[py * (pw + 1) + px + 1] + rowSum;
    }
  }

  const model = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const s =
        sat[(y + 2 * R + 1) * (pw + 1) + x + 2 * R + 1] -
        sat[y * (pw + 1) + x + 2 * R + 1] -
        sat[(y + 2 * R + 1) * (pw + 1) + x] +
        sat[y * (pw + 1) + x];
      const m = Math.floor(s / AREA);
      model[y * w + x] = blur[y * w + x] > m - C ? 0 : 255;
    }
  }

  const jsBlur = gaussianBlur(js.gray, 3, 0);
  const jsInk = adaptiveThreshold(jsBlur, BLOCK, C).data;

  const diffOver = (a, b) => {
    let n = 0;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
    return n;
  };
  const interiorDiff = (a, b) => {
    let n = 0;
    for (let y = R; y < h - R; y++) {
      for (let x = R; x < w - R; x++) {
        if (a[y * w + x] !== b[y * w + x]) n++;
      }
    }
    return n;
  };

  console.log(`${name} ${w}x${h}`);
  console.log(`  gray mean ${mean(js.gray)} | js blur mean ${mean(jsBlur.data)} | cv blur mean ${mean(blur)}`);
  console.log(`  js blur vs cv blur: differ ${diffOver(jsBlur.data, blur)}`);
  console.log(`  oracle ink ${count(oracleInk)} | cv ink ${count(cvInk)} (oracle vs cv differ ${diffOver(oracleInk, cvInk)})`);
  console.log(
    `  model ink ${count(model)} | differ ${diffOver(cvInk, model)} | interior ${interiorDiff(cvInk, model)}`,
  );
  console.log(
    `  js ink ${count(js.ink)} | differ ${diffOver(cvInk, js.ink)} | interior ${interiorDiff(cvInk, js.ink)}`,
  );
}
