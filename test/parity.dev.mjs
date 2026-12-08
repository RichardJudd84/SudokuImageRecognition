// Parity harness: the pure-JS primitives in src/img.ts against OpenCV on the
// real sample data. NOT run by vitest (only `*.test.ts` files are). Build the
// package first, then:  node test/parity.dev.mjs [sample.jpg]
//
// Every stage reports the number of differing pixels / points and the maximum
// difference, so a rewrite regression is a number, not a grid failure. The
// border split reports differences inside a band of `band` pixels around the
// image edge separately from the interior: OpenCV's interior arithmetic is the
// part that must be exact, and its border handling is what is being probed.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { cv, matFromBytes } from '../oracle/dist/cv.js'; // the OpenCV-era build (test/oracle.dev.cjs)
import { decodeJpeg } from '../dist/jpeg.js';
import * as img from '../dist/img.js';

const SAMPLE = process.argv[2] ?? 'sudokuTest.jpg';
const PATH = fileURLToPath(new URL('../' + SAMPLE, import.meta.url));
const bytes = readFileSync(PATH);

const planeOf = (mat) => ({ width: mat.cols, height: mat.rows, data: Uint8Array.from(mat.data) });
const matOf = (p) => matFromBytes(p.height, p.width, p.data);

/** Pixel diff summary between two planes. */
function diff(a, b) {
  if (a.width !== b.width || a.height !== b.height) return { n: -1, max: -1 };
  let n = 0,
    max = 0;
  for (let i = 0; i < a.data.length; i++) {
    const d = Math.abs(a.data[i] - b.data[i]);
    if (d > 0) n++;
    if (d > max) max = d;
  }
  return { n, max };
}

/** Pixel diffs split into a border band of `band` px and the interior. */
function splitDiff(a, b, band) {
  const w = a.width,
    h = a.height;
  let edge = 0,
    inner = 0,
    edgeMax = 0,
    innerMax = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const d = Math.abs(a.data[y * w + x] - b.data[y * w + x]);
      if (d === 0) continue;
      const near = x < band || y < band || x >= w - band || y >= h - band;
      if (near) {
        edge++;
        if (d > edgeMax) edgeMax = d;
      } else {
        inner++;
        if (d > innerMax) innerMax = d;
      }
    }
  }
  return { edge, inner, edgeMax, innerMax };
}

/** Count of pixels that are not 0/255. */
function nonBinary(p) {
  let n = 0;
  for (let i = 0; i < p.data.length; i++) {
    const v = p.data[i];
    if (v !== 0 && v !== 255) n++;
  }
  return n;
}

const snap = (p) => {
  const out = { width: p.width, height: p.height, data: new Uint8Array(p.data.length) };
  for (let i = 0; i < p.data.length; i++) out.data[i] = p.data[i] > 127 ? 255 : 0;
  return out;
};

const line = (label, d) =>
  console.log(`${label}: pixels differing ${d.n}, max |diff| ${d.max}`);

const bandLine = (label, s, band) =>
  console.log(`${label}: band ${band}px ${s.edge} (max ${s.edgeMax}) | interior ${s.inner} (max ${s.innerMax})`);

// ---------------------------------------------------------------- Stage 1

const dec = decodeJpeg(bytes);

// The pipeline's grayscale is the manual ITU-R BT.601 luma (see preprocess.ts),
// so the comparison feeds OpenCV exactly the same plane the JS stage gets.
const gray = img.grayLuma(dec.data, dec.width, dec.height);
const cvGray = matOf(gray);

console.log(`sample ${SAMPLE} ${dec.width}x${dec.height}`);

// gaussianBlur, all border modes. Sizes 3 and 5 are the ones the pipeline can
// use; k7 is out of scope (measured probe shows its sigma=0 kernel is not the
// binomial row, so binomialKernel is only valid for the small sizes).
for (const ksz of [3, 5]) {
  const cvBlur = new cv.Mat();
  cv.GaussianBlur(cvGray, cvBlur, new cv.Size(ksz, ksz), 0);
  for (const border of ['reflect', 'constant0', 'clamp']) {
    const d = diff(planeOf(cvBlur), img.gaussianBlur(gray, ksz, 0, border));
    line(`blur k${ksz} ${border}`, d);
    bandLine(`  blur k${ksz} ${border}`, splitDiff(planeOf(cvBlur), img.gaussianBlur(gray, ksz, 0, border), ksz >> 1), ksz >> 1);
  }
  cvBlur.delete();
  // Impulse probe: the kernel this build uses for this ksize.
  const probe = matFromBytes(61, 61, new Uint8Array(61 * 61));
  probe.data[30 * 61 + 30] = 255;
  const probeBlur = new cv.Mat();
  cv.GaussianBlur(probe, probeBlur, new cv.Size(ksz, ksz), 0);
  const half = ksz >> 1;
  const rows = [];
  for (let y = 30 - half; y <= 30 + half; y++) {
    rows.push(Array.from(probeBlur.data.slice(y * 61 + 30 - half, y * 61 + 30 + half + 1)).join(','));
  }
  console.log(`  probe k${ksz}: ${rows.join(' | ')}`);
  // The taps that produce that response: round(sqrt(255 * value * 1024 / 255))
  // along the profile, i.e. value = round(k[a]*k[b]*255/2^20) for integer taps.
  const centre = probeBlur.data[30 * 61 + 30];
  const kc = Math.sqrt(centre * 1048576 / 255);
  const taps = [];
  for (let a = 0; a < ksz; a++) {
    const v = probeBlur.data[(30 - half + a) * 61 + 30];
    taps.push(v > 0 ? Math.round((v * 1048576) / (255 * kc)) : 0);
  }
  console.log(`  implied taps: centre ${kc.toFixed(2)} profile [${taps}] sum ${(2 * taps.reduce((s, v, i) => s + (i === half ? 0 : v), 0) + kc).toFixed(1)} (2^10 = 1024)`);
  probeBlur.delete();
}

// Border mode, decided by a uniform 255 plane: a constant 0 border loses the
// taps outside the image, so the corner reads 255*(256+512)^2/2^20 = 143;
// any mirror/replicate border sees 255 on all 9 taps and reads 255.
const flat = matFromBytes(15, 15, new Uint8Array(225).fill(255));
const flatBlur = new cv.Mat();
cv.GaussianBlur(flat, flatBlur, new cv.Size(3, 3), 0);
console.log(`blur k3 uniform-255: corner ${flatBlur.data[0]}, edge ${flatBlur.data[1]}, interior ${flatBlur.data[8 * 15 + 8]} (constant0 predicts corner 143, mirror 255)`);
flatBlur.delete();

// Adaptive-threshold probes on a 61x61 zero plane. With C=1, ink (255) appears
// exactly where the weighted mean reaches 1, so the ink contour maps the
// kernel profile. Corner impulse: a mirror border folds the impulse into two
// taps and the ink region near the corner is bigger than a constant-0 border's.
// The adaptive-threshold kernel, recovered directly: a vertical stripe of 255
// at x=50 in a 101x101 zero plane makes the mean at (x,50) equal to
// 255*g[x-25]*g[25]/isum^2, and (x,50) has src=0, so sweeping C reveals the
// mean as an integer: pixel x is ink exactly while C > mean. x=25..75 covers
// all 51 taps with the window fully inside the image.
const stripe = matFromBytes(101, 101, new Uint8Array(101 * 101));
for (let y = 0; y < 101; y++) stripe.data[y * 101 + 50] = 255;
const means = new Array(101).fill(0);
for (let C = 1; C <= 255; C++) {
  const out = new cv.Mat();
  cv.adaptiveThreshold(stripe, out, 255, cv.ADAPTIVE_THRESH_GAUSSIAN_C, cv.THRESH_BINARY_INV, 51, C);
  for (let x = 0; x < 101; x++) {
    if (out.data[50 * 101 + x] === 255) means[x] = C - 1;
  }
  out.delete();
}
console.log(`adapt profile: [${means.slice(25, 76)}]`);
// mean(x,50) = floor(255*g[k]/isum) with isum = sum(g), so g[k] lies in
// [p*isum/255, (p+1)*isum/255). The integer kernel is the one whose minimal
// choice sums to isum.
const prof = means.slice(25, 76);
prof[25] = -1; // x=50 is on the stripe (src=255), so the centre tap is not observed
const solved = [];
for (let isum = 1; isum <= 20000; isum++) {
  const g = [];
  let sum = 0;
  let ok = true;
  for (let k = 0; k < prof.length; k++) {
    if (k === 25) { g.push(0); continue; }
    const v = Math.round((prof[k] * isum) / 255);
    if (Math.floor((255 * v) / isum) !== prof[k]) { ok = false; break; }
    g.push(v);
    sum += v;
  }
  if (!ok) continue;
  const centre = isum - sum;
  if (centre < Math.max(...g)) continue;
  g[25] = centre;
  if (!g.every((v, k) => v === g[g.length - 1 - k])) continue;
  solved.push({ isum, g });
}
console.log(`adapt kernel candidates: ${solved.length}`);
// Each candidate (isum, g) predicts the three impulse probes analytically:
// the mean at (x, y) is 255 * Wx(x) * Wy(y) / isum^2, where Wx sums the taps
// whose folded row index lands on the impulse. Ink is where that mean reaches
// C = 1, so the ink count is a direct fit test. The measured counts are 96
// (center), 346 (corner), 404 (edge).
const rowFold = (o, len) => (o < 0 ? -o : o >= len ? 2 * len - o - 1 : o);
const colFold = (o, len) => (o < 0 ? -o - 1 : o >= len ? 2 * len - o - 1 : o);

const probeCount = (g, isum, ipx, ipy) => {
  const n = 61;
  const wx = new Int32Array(n);
  const wy = new Int32Array(n);
  for (let x = 0; x < n; x++) {
    let w = 0;
    for (let k = 0; k < 51; k++) if (rowFold(x - 25 + k, n) === ipx) w += g[k];
    wx[x] = w;
  }
  for (let y = 0; y < n; y++) {
    let w = 0;
    for (let k = 0; k < 51; k++) if (colFold(y - 25 + k, n) === ipy) w += g[k];
    wy[y] = w;
  }
  let count = 0;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (Math.floor((255 * wx[x] * wy[y]) / (isum * isum)) >= 1) count++;
    }
  }
  return count;
};

const targets = [
  [96, 30, 30],
  [346, 0, 0],
  [404, 0, 30],
];
const winners = [];
for (const s of solved) {
  if (targets.every(([t, px, py]) => probeCount(s.g, s.isum, px, py) === t)) winners.push(s);
}
console.log(`matching kernel candidates: ${winners.length}`);
for (const s of winners.slice(0, 4)) {
  console.log(`  isum ${s.isum}: [${s.g}]`);
}

const adaptProbe = (label, px, py) => {
  const p = matFromBytes(61, 61, new Uint8Array(61 * 61));
  p.data[py * 61 + px] = 255;
  const out = new cv.Mat();
  cv.adaptiveThreshold(p, out, 255, cv.ADAPTIVE_THRESH_GAUSSIAN_C, cv.THRESH_BINARY_INV, 51, 1);
  const rows = [];
  for (let y = 0; y < 8; y++) rows.push(Array.from(out.data.slice(y * 61, y * 61 + 8)).join(','));
  console.log(`adapt ${label}: ink in top-left 8x8:\n  ${rows.join('\n  ')} (non-zero total ${cv.countNonZero(out)})`);
  const myOut = img.adaptiveThreshold(planeOf(p), 51, 1);
  const myRows = [];
  for (let y = 0; y < 8; y++) myRows.push(Array.from(myOut.data.slice(y * 61, y * 61 + 8)).join(','));
  let nz = 0;
  for (let i = 0; i < myOut.data.length; i++) if (myOut.data[i] !== 0) nz++;
  let d = 0;
  for (let i = 0; i < out.data.length; i++) if (out.data[i] !== myOut.data[i]) d++;
  console.log(`  js:\n  ${myRows.join('\n  ')} (non-zero total ${nz}, pixels differing ${d})`);
  out.delete();
};
adaptProbe('center impulse', 30, 30);
adaptProbe('corner impulse', 0, 0);
adaptProbe('edge impulse', 0, 30);

const cvBlur3 = new cv.Mat();
cv.GaussianBlur(cvGray, cvBlur3, new cv.Size(3, 3), 0);

// adaptiveThreshold 51 / C 10 on the OpenCV-blurred plane: the border rule and
// the taps, isolated from the blur's own border behaviour.
const cvInk = new cv.Mat();
cv.adaptiveThreshold(cvBlur3, cvInk, 255, cv.ADAPTIVE_THRESH_GAUSSIAN_C, cv.THRESH_BINARY_INV, 51, 10);
bandLine('adapt cv-blur input', splitDiff(planeOf(cvInk), img.adaptiveThreshold(planeOf(cvBlur3), 51, 10), 25), 25);

// Full JS Stage 1, feeding my own blur.
const bestBlur = img.gaussianBlur(gray, 3, 0, 'reflect');
const myInk = img.adaptiveThreshold(bestBlur, 51, 10);
bandLine('stage1 chain, blur+adapt reflect', splitDiff(planeOf(cvInk), myInk, 25), 25);

// dilate on the ink: kernel 5 (iterations 2), kernel 3 (iterations 1).
const cvDilated = new cv.Mat();
{
  const k = 5;
  const kernel = matFromBytes(k, k, new Uint8Array(k * k).fill(1));
  cv.dilate(cvInk, cvDilated, kernel);
  kernel.delete();
}
for (const border of ['constant0', 'reflect']) {
  const mine = img.dilate(planeOf(cvInk), 2, border);
  bandLine(`dilate kernel5 (iter 2) ${border}`, splitDiff(planeOf(cvDilated), mine, 2), 2);
}
const cvDilated3 = new cv.Mat();
{
  const k = 3;
  const kernel = matFromBytes(k, k, new Uint8Array(k * k).fill(1));
  cv.dilate(cvInk, cvDilated3, kernel);
  kernel.delete();
}
for (const border of ['constant0', 'reflect']) {
  const mine = img.dilate(planeOf(cvInk), 1, border);
  bandLine(`dilate kernel3 (iter 1) ${border}`, splitDiff(planeOf(cvDilated3), mine, 1), 1);
}

// ---------------------------------------------------------------- Stage 2

// components on the dilated ink, 4-connectivity (the grid stage uses this).
const stats = new cv.Mat();
const labels = new cv.Mat();
const centroids = new cv.Mat();
const ccCount = cv.connectedComponentsWithStats(cvDilated, labels, stats, centroids, 4);
const statsI = new Int32Array(stats.data.buffer, stats.data.byteOffset, stats.data.byteLength / 4);
const cvComps = [];
for (let i = 1; i < ccCount; i++) {
  cvComps.push({
    label: i,
    area: statsI[i * 5 + 4],
    x: statsI[i * 5],
    y: statsI[i * 5 + 1],
    w: statsI[i * 5 + 2],
    h: statsI[i * 5 + 3],
  });
}
const my4 = img.connectedComponents(planeOf(cvDilated), 4);
const myComps = my4.components;
console.log(`components 4: cv ${ccCount - 1} components, js ${myComps.length}`);
const cvBig = cvComps.reduce((a, b) => (b.area > a.area ? b : a));
const myBig = myComps.reduce((a, b) => (b.area > a.area ? b : a));
console.log(`  biggest cv: area ${cvBig.area} box ${cvBig.x},${cvBig.y} ${cvBig.w}x${cvBig.h}`);
console.log(`  biggest js: area ${myBig.area} box ${myBig.x},${myBig.y} ${myBig.w}x${myBig.h}`);

// 8-connectivity on the same plane (the cells stage uses this).
const my8 = img.connectedComponents(planeOf(cvDilated), 8).components;
console.log(`components 8: js ${my8.length} components`);

// minAreaRect: cv's winning contour vs the convex hull of my biggest component.
const pixels = [];
const w4 = planeOf(cvDilated).width;
for (let i = 0; i < my4.labels.length; i++) {
  if (my4.labels[i] === myBig.label) pixels.push({ x: i % w4, y: Math.floor(i / w4) });
}
const hull = img.convexHull(pixels);
const myRect = img.minAreaRect(hull);
console.log(`  hull points ${hull.length}`);
console.log(`  js rect center ${myRect.center.x.toFixed(3)},${myRect.center.y.toFixed(3)} size ${myRect.w.toFixed(3)}x${myRect.h.toFixed(3)} angle ${myRect.angle.toFixed(3)}`);

const contours = new cv.MatVector();
const hierarchy = new cv.Mat();
cv.findContours(cvDilated, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
let best = null;
for (let i = 0; i < contours.size(); i++) {
  const pts = contours.get(i);
  if (pts.rows >= 4) {
    const rect = cv.minAreaRect(pts);
    const area = rect.size.width * rect.size.height;
    const frac = area / (dec.width * dec.height);
    const aspect = Math.min(rect.size.width, rect.size.height) / Math.max(rect.size.width, rect.size.height);
    if (aspect >= 0.8 && aspect <= 1.25 && frac >= 0.01 && frac <= 0.6 && (!best || area > best.area)) {
      best = { area, rect };
    }
  }
  pts.delete();
}
console.log(`  cv rect center ${best.rect.center.x.toFixed(3)},${best.rect.center.y.toFixed(3)} size ${best.rect.size.width.toFixed(3)}x${best.rect.size.height.toFixed(3)} angle ${best.rect.angle.toFixed(3)} (area ${best.area.toFixed(1)}, contours ${contours.size()})`);
contours.delete();
hierarchy.delete();

// Warps: the corners derived from each side, then the three warped planes.
const myCorners = cornersOfRectJS(myRect);
const cvCorners = cornersOfCV(best.rect);
console.log(`  corners js TL ${fmt(myCorners.tl)} TR ${fmt(myCorners.tr)} BR ${fmt(myCorners.br)} BL ${fmt(myCorners.bl)}`);
console.log(`  corners cv TL ${fmt(cvCorners.tl)} TR ${fmt(cvCorners.tr)} BR ${fmt(cvCorners.br)} BL ${fmt(cvCorners.bl)}`);

const S = 441;
const myM = affineFromCornersJS(myCorners, S);
const cvM = cv.matFromArray(3, 3, cv.CV_64FC1, affineFromCornersJS(cvCorners, S));

for (const [name, srcMat, srcPlane] of [['gray', cvGray, gray], ['ink', cvInk, planeOf(cvInk)], ['dilated', cvDilated, planeOf(cvDilated)]]) {
  const cvWarped = new cv.Mat();
  cv.warpPerspective(srcMat, cvWarped, cvM, new cv.Size(S, S), cv.INTER_LINEAR);
  for (const border of ['reflect', 'constant0', 'clamp']) {
    const d = diff(planeOf(cvWarped), img.warpPerspective(srcPlane, myM, S, S, border));
    bandLine(`warp ${name} ${border}`, splitDiff(planeOf(cvWarped), img.warpPerspective(srcPlane, myM, S, S, border), 1), 1);
  }
  console.log(`  warp ${name}: non-binary cv ${nonBinary(planeOf(cvWarped))}`);
  cvWarped.delete();
}

// Warped + rebinarized: what Stage 3 actually consumes.
const myInkWarped = snap(img.warpPerspective(planeOf(cvInk), myM, S, S, 'reflect'));
const myLinesWarped = snap(img.warpPerspective(planeOf(cvDilated), myM, S, S, 'reflect'));
const cvSquareInk = new cv.Mat();
const cvLinesWarped = new cv.Mat();
cv.warpPerspective(cvInk, cvSquareInk, cvM, new cv.Size(S, S), cv.INTER_LINEAR);
cv.warpPerspective(cvDilated, cvLinesWarped, cvM, new cv.Size(S, S), cv.INTER_LINEAR);
const rebin = (m) => {
  const d = m.data;
  for (let i = 0; i < d.length; i++) d[i] = d[i] > 127 ? 255 : 0;
  return planeOf(m);
};
line('stage2 squareInk (rebinarized)', diff(rebin(cvSquareInk), myInkWarped));
line('stage2 linesWarped (rebinarized)', diff(rebin(cvLinesWarped), myLinesWarped));
console.log(`  ink non-zero cv ${cv.countNonZero(cvSquareInk)}, js ${countNonZeroJS(myInkWarped)}`);
console.log(`  lines non-zero cv ${cv.countNonZero(cvLinesWarped)}, js ${countNonZeroJS(myLinesWarped)}`);

cvSquareInk.delete();
cvLinesWarped.delete();
cvM.delete();
cvGray.delete();
cvBlur3.delete();
cvInk.delete();
cvDilated.delete();
cvDilated3.delete();
labels.delete();
stats.delete();
centroids.delete();

function fmt(p) {
  return `${p.x.toFixed(2)},${p.y.toFixed(2)}`;
}

function cornersOfRectJS(rect) {
  const cx = rect.center.x,
    cy = rect.center.y;
  const a = rect.w / 2,
    b = rect.h / 2;
  const t = (rect.angle * Math.PI) / 180;
  const ux = Math.cos(t),
    uy = Math.sin(t),
    vx = -Math.sin(t),
    vy = Math.cos(t);
  const pts = [
    { x: cx + a * ux + b * vx, y: cy + a * uy + b * vy },
    { x: cx - a * ux + b * vx, y: cy - a * uy + b * vy },
    { x: cx - a * ux - b * vx, y: cy - a * uy - b * vy },
    { x: cx + a * ux - b * vx, y: cy + a * uy - b * vy },
  ];
  return labeled(pts);
}

function cornersOfCV(r) {
  const a = r.size.width / 2,
    b = r.size.height / 2;
  const t = (r.angle * Math.PI) / 180;
  const ux = Math.cos(t),
    uy = Math.sin(t),
    vx = -Math.sin(t),
    vy = Math.cos(t);
  const pts = [
    { x: r.center.x + a * ux + b * vx, y: r.center.y + a * uy + b * vy },
    { x: r.center.x - a * ux + b * vx, y: r.center.y - a * uy + b * vy },
    { x: r.center.x - a * ux - b * vx, y: r.center.y - a * uy - b * vy },
    { x: r.center.x + a * ux - b * vx, y: r.center.y + a * uy - b * vy },
  ];
  return labeled(pts);
}

function labeled(pts) {
  let tl = pts[0],
    tr = pts[0],
    br = pts[0],
    bl = pts[0];
  for (const p of pts) {
    if (p.x + p.y < tl.x + tl.y) tl = p;
    if (p.x - p.y > tr.x - tr.y) tr = p;
    if (p.x + p.y > br.x + br.y) br = p;
    if (p.x - p.y < bl.x - bl.y) bl = p;
  }
  return { tl, tr, br, bl };
}

function det3(a00, a01, a02, a10, a11, a12, a20, a21, a22) {
  return (
    a00 * (a11 * a22 - a12 * a21) -
    a01 * (a10 * a22 - a12 * a20) +
    a02 * (a10 * a21 - a11 * a20)
  );
}

function affineFromCornersJS(c, s) {
  const x0 = c.tl.x,
    y0 = c.tl.y,
    x1 = c.tr.x,
    y1 = c.tr.y,
    x2 = c.bl.x,
    y2 = c.bl.y;
  const s1 = s - 1;
  const det = det3(x0, y0, 1, x1, y1, 1, x2, y2, 1);
  return [
    det3(0, y0, 1, s1, y1, 1, 0, y2, 1) / det,
    det3(x0, 0, 1, x1, s1, 1, x2, 0, 1) / det,
    det3(x0, y0, 0, x1, y1, s1, x2, y2, 0) / det,
    det3(0, y0, 1, 0, y1, 1, s1, y2, 1) / det,
    det3(x0, 0, 1, x1, 0, 1, x2, s1, 1) / det,
    det3(x0, y0, 0, x1, y1, 0, x2, y2, s1) / det,
    0,
    0,
    1,
  ];
}

function countNonZeroJS(p) {
  return count(p);
}

function count(p) {
  let n = 0;
  for (let i = 0; i < p.data.length; i++) if (p.data[i] !== 0) n++;
  return n;
}

// ---------------------------------------------------------------- Stage 4 parity
// The three cv calls the digit stage replaces, on a real printed glyph: the thin
// `1` at r7c5 of sudokuTest.jpg. `resizeArea` vs INTER_AREA, the exact Euclidean
// distance transform vs DIST_L2 / DIST_MASK_PRECISE, and `nccNormed` vs
// TM_CCOEFF_NORMED.

import { preprocessImage } from '../dist/preprocess.js';
import { detectGrid } from '../dist/grid.js';
import { extractCells } from '../dist/cells.js';
import { digitTemplates, templateToBytes, TEMPLATE_HEIGHT } from '../dist/templates.js';

const N = 40;
const CLIP = 6;

const pre4 = preprocessImage(bytes);
const grid4 = detectGrid(pre4);
const cells4 = extractCells(grid4);
// r7c5 is the thinnest glyph in the sample set (a printed `1`, 8 px wide).
const cell4 = cells4.cells[7 * 9 + 5];
const cw = cell4.box.x1 - cell4.box.x0 + 1;
const ch = cell4.box.y1 - cell4.box.y0 + 1;
const cropBytes = new Uint8Array(cw * ch);
for (let y = 0; y < ch; y++) {
  for (let x = 0; x < cw; x++) {
    cropBytes[y * cw + x] = pre4.ink.data[(cell4.box.y0 + y) * pre4.width + (cell4.box.x0 + x)];
  }
}

const jsNorm = img.resizeArea(img.planeFromBytes(cw, ch, cropBytes), N, N);
const cvSrc = matFromBytes(cw, ch, cropBytes);
const cvNorm = new cv.Mat();
cv.resize(cvSrc, cvNorm, new cv.Size(N, N), 0, 0, cv.INTER_AREA);
let resizeD = 0;
let resizeMax = 0;
const resizeHist = {};
for (let i = 0; i < N * N; i++) {
  const v = Math.abs(jsNorm.data[i] - cvNorm.data[i]);
  if (v > 0) {
    resizeD++;
    const key = v <= 4 ? String(v) : '5+';
    resizeHist[key] = (resizeHist[key] || 0) + 1;
  }
  if (v > resizeMax) resizeMax = v;
}
const inkOf = (p) => {
  let n = 0;
  for (let i = 0; i < p.data.length; i++) if (p.data[i] > 127) n++;
  return n;
};
const sumOf = (d) => {
  let s = 0;
  for (let i = 0; i < d.length; i++) s += d[i];
  return s;
};
line(`resizeArea INTER_AREA, r7c5 crop ${cw}x${ch} -> ${N}x${N}`, { n: resizeD, max: resizeMax });
console.log(`  hist |diff|: ${JSON.stringify(resizeHist)}; ink px js ${inkOf(jsNorm)} cv ${inkOf(planeOf(cvNorm))}; byte sum js ${sumOf(jsNorm.data)} cv ${sumOf(cvNorm.data)}`);

// Signed distance fields, built from the primitives the recognizer uses.
const sdf = (bytes, size, clip) => {
  const ink = img.planeFromBytes(size, size, bytes);
  const bg = img.plane(size, size);
  for (let i = 0; i < bytes.length; i++) bg.data[i] = bytes[i] === 0 ? 255 : 0;
  const di = img.distanceTransformL2(ink);
  const db = img.distanceTransformL2(bg);
  const out = new Uint8Array(size * size);
  for (let i = 0; i < size * size; i++) {
    const v = Math.max(-clip, Math.min(clip, di[i] - db[i]));
    out[i] = Math.round(127 + (v * 127) / clip);
  }
  return out;
};

// A CV_32F Mat's bytes are a Uint8Array view, so the floats must be read as a
// Float32Array over the same buffer.
const f32 = (m) => new Float32Array(m.data.buffer, m.data.byteOffset, m.data.length / 4);

const binNorm = new Uint8Array(N * N);
const binBg = new Uint8Array(N * N);
for (let i = 0; i < N * N; i++) {
  binNorm[i] = jsNorm.data[i] > 127 ? 255 : 0;
  binBg[i] = jsNorm.data[i] > 127 ? 0 : 255;
}
const binMat = matFromBytes(N, N, binNorm);
const bgMat = matFromBytes(N, N, binBg);
const cvDi = new cv.Mat();
const cvDb = new cv.Mat();
cv.distanceTransform(binMat, cvDi, cv.DIST_L2, cv.DIST_MASK_PRECISE);
cv.distanceTransform(bgMat, cvDb, cv.DIST_L2, cv.DIST_MASK_PRECISE);
const cvDiF = f32(cvDi);
const cvDbF = f32(cvDb);
let distD = 0;
let distMax = 0;
let fieldD = 0;
const jsField = sdf(binNorm, N, CLIP);
const fieldMat = matFromBytes(N, N, jsField);
for (let i = 0; i < N * N; i++) {
  // cv's raw distances vs the distances the js field was built from (the byte
  // mapping is invertible only up to the rounding, so compare the clipped values).
  const cvv = Math.max(-CLIP, Math.min(CLIP, cvDiF[i] - cvDbF[i]));
  const jsRaw = jsField[i] - 127;
  const raw = Math.abs(cvv - Math.max(-CLIP, Math.min(CLIP, (jsRaw * CLIP) / 127)));
  if (raw > 1e-6) distD++;
  if (raw > distMax) distMax = raw;
  const mapped = Math.round(127 + (cvv * 127) / CLIP);
  if (mapped !== jsField[i]) fieldD++;
}
console.log(`distanceTransform DIST_L2 PRECISE, r7c5 field: clipped values differing ${distD} (max ${distMax.toFixed(4)}), mapped bytes differing ${fieldD}`);

// TM_CCOEFF_NORMED over every template, and the winning digit on both sides.
const jsScores = [];
const cvScores = [];
for (const t of digitTemplates) {
  const tmplPlane = img.planeFromBytes(t.width, TEMPLATE_HEIGHT, templateToBytes(t));
  const tmplNorm = img.resizeArea(tmplPlane, N, N);
  const tmplBin = new Uint8Array(N * N);
  for (let i = 0; i < N * N; i++) tmplBin[i] = tmplNorm.data[i] > 127 ? 255 : 0;
  const tField = sdf(tmplBin, N, CLIP);
  const myScore = img.nccNormed(jsField, tField);
  const tMat = matFromBytes(N, N, tField);
  const res = new cv.Mat();
  cv.matchTemplate(fieldMat, tMat, res, cv.TM_CCOEFF_NORMED);
  jsScores.push({ digit: t.digit, font: t.font, score: myScore });
  cvScores.push({ digit: t.digit, font: t.font, score: f32(res)[0] });
  res.delete();
  tMat.delete();
}
let scoreD = 0;
let scoreMax = 0;
for (let i = 0; i < jsScores.length; i++) {
  const v = Math.abs(jsScores[i].score - cvScores[i].score);
  if (v > 1e-9) scoreD++;
  if (v > scoreMax) scoreMax = v;
}
const bestJS = jsScores.reduce((a, b) => (b.score > a.score ? b : a));
const bestCV = cvScores.reduce((a, b) => (b.score > a.score ? b : a));
console.log(`nccNormed vs TM_CCOEFF_NORMED (36 templates): scores differing ${scoreD} (max ${scoreMax.toFixed(9)})`);
console.log(`  best js: digit ${bestJS.digit} font ${bestJS.font} ${bestJS.score.toFixed(6)}`);
console.log(`  best cv: digit ${bestCV.digit} font ${bestCV.font} ${bestCV.score.toFixed(6)}`);

fieldMat.delete();
binMat.delete();
bgMat.delete();
cvSrc.delete();
cvNorm.delete();
cvDi.delete();
cvDb.delete();
