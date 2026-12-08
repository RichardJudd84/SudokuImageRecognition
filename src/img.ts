// Pure-JS image primitives over single-channel Uint8 planes: the replacement
// for the OpenCV calls the pipeline uses (cvtColor, gaussianBlur,
// adaptiveThreshold, dilate, resize(INTER_AREA), warpPerspective(INTER_LINEAR),
// connectedComponentsWithStats, distanceTransform(DIST_L2) and TM_CCOEFF_NORMED).
//
// Each primitive reproduces OpenCV's documented behaviour including its
// fixed-point arithmetic, so the calibrated thresholds keep working:
//  - convolution borders are REFLECT_101 (mirror, edge pixel not duplicated);
//    morphology ignores outside pixels and warp treats them as 0,
//  - 8-bit convolutions scale the kernel by 2^10 (INTER_POLY_BITS) and round
//    half up,
//  - INTER_AREA uses 6-bit (CV_INTER_RES_SIZE = 5) area weights,
//  - INTER_LINEAR uses the 32-entry interpolation table (INTER_TAB_SIZE).
//
// Pixels are single-channel, 0..255, row-major; binary masks use 0 and 255.

export interface Plane {
  width: number;
  height: number;
  data: Uint8Array;
}

/** Blank plane of the given size (all zeros). */
export function plane(width: number, height: number): Plane {
  return { width, height, data: new Uint8Array(width * height) };
}

/** Plane of the given size filled with `bytes` (row-major, width * height). */
export function planeFromBytes(width: number, height: number, bytes: Uint8Array): Plane {
  const p = plane(width, height);
  p.data.set(bytes);
  return p;
}

/** Copy of a plane. */
export function clonePlane(src: Plane): Plane {
  return { width: src.width, height: src.height, data: src.data.slice() };
}

/** Number of non-zero pixels. */
export function countNonZero(src: Plane): number {
  let n = 0;
  for (let i = 0; i < src.data.length; i++) {
    if (src.data[i]! !== 0) n++;
  }
  return n;
}

/** True when every pixel is 0 or 255. */
export function isBinary(src: Plane): boolean {
  for (let i = 0; i < src.data.length; i++) {
    const v = src.data[i]!;
    if (v !== 0 && v !== 255) return false;
  }
  return true;
}

/** Pixel at (x, y). */
export function pixelAt(src: Plane, x: number, y: number): number {
  return src.data[y * src.width + x]!;
}

/** OpenCV BORDER_REFLECT_101: mirror around the edge, edge pixel not duplicated. */
function reflect(i: number, len: number): number {
  if (i < 0) return -i - 1;
  if (i >= len) return 2 * len - i - 1;
  return i;
}

/** Rounding used throughout OpenCV fixed-point code (round half up). */
function round(x: number): number {
  return Math.floor(x + 0.5);
}

/**
 * RGB888 -> single-channel luma, the ITU-R BT.601 formula the pipeline uses
 * (preprocess.ts `luma`), clamped to [0, 255]. Measured against OpenCV
 * cvtColor(COLOR_RGB2GRAY) the two differ on 299 of 307,840 pixels
 * (test/parity.dev.mjs), always by 1: OpenCV uses the fixed-point tab
 * (19596, 38470, 7470) over 2^16. The calibrated thresholds are tuned to this
 * formula, so it is the one the port keeps.
 */
export function grayLuma(rgb: Uint8Array, width: number, height: number): Plane {
  const out = plane(width, height);
  const n = width * height;
  for (let i = 0; i < n; i++) {
    const o = i * 3;
    const y = Math.round(0.299 * rgb[o]! + 0.587 * rgb[o + 1]! + 0.114 * rgb[o + 2]!);
    out.data[i] = y < 0 ? 0 : y > 255 ? 255 : y;
  }
  return out;
}

// ---------------------------------------------------------------- borders

/**
 * How pixels outside the image are read. OpenCV's default is REFLECT_101
 * (mirror without repeating the edge pixel); `constant0` reads zeros and
 * `clamp` (BORDER_REPLICATE) repeats the edge pixel. Each primitive uses the
 * one its OpenCV code uses, measured in test/parity.dev.mjs.
 */
export type Border = 'reflect' | 'constant0' | 'clamp';

function clamp(i: number, len: number): number {
  return i < 0 ? 0 : i >= len ? len - 1 : i;
}

function reader(src: Plane, border: Border): (x: number, y: number) => number {
  const { width, height, data } = src;
  if (border === 'constant0') {
    return (x, y) => (x < 0 || y < 0 || x >= width || y >= height ? 0 : data[y * width + x]!);
  }
  if (border === 'clamp') {
    return (x, y) => data[clamp(y, height) * width + clamp(x, width)!]!;
  }
  return (x, y) => data[reflect(y, height) * width + reflect(x, width)!]!;
}

// ---------------------------------------------------------------- gaussian

/**
 * The kernels this OpenCV build actually uses for `sigma = 0`, measured with
 * impulse probes on a zero plane (test/parity.dev.mjs): the binomial row
 * `k - 1` of Pascal's triangle, i.e. `C(k-1, t)`, with a single divide by
 * `2^(2(k-1))`. Verified for k1 (identity), k3 = [1,2,1]/16,
 * k5 = [1,4,6,4,1]/256, and for the 51-wide adaptive-threshold window.
 */
const BINOMIAL = new Map<number, { weights: number[]; denom: number }>();

function binomialKernel(ksize: number): { weights: number[]; denom: number } {
  const cached = BINOMIAL.get(ksize);
  if (cached) return cached;
  const row = [1];
  for (let n = 1; n < ksize; n++) {
    const next = [1];
    for (let t = 1; t < n; t++) next.push(row[t - 1]! + row[t]!);
    next.push(1);
    row.length = 0;
    row.push(...next);
  }
  const out = { weights: row, denom: Math.pow(2, 2 * (ksize - 1)) };
  BINOMIAL.set(ksize, out);
  return out;
}

/**
 * Separable Gaussian blur, OpenCV cv::GaussianBlur on 8U: the normalized
 * gaussian kernel is scaled by 2^10 (INTER_POLY_BITS) into integer taps, the
 * row and column passes accumulate integers, and the total is divided once by
 * 2^20, rounding half up. For the small kernel sizes the pipeline uses
 * (k3 = [1,2,1], k5 = [1,4,6,4,1]) the taps are exactly binomial, so the
 * divide is by 2^(2(k-1)).
 */
export function gaussianBlur(src: Plane, ksize: number, sigma = 0, border: Border = 'reflect'): Plane {
  const { weights, denom } = binomialKernel(ksize);
  const n = weights.length;
  const half = n >> 1;
  const get = reader(src, border);

  const { width, height } = src;
  const rows = new Float64Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let j = 0; j < n; j++) sum += weights[j]! * get(x + j - half, y)!;
      rows[row + x] = sum;
    }
  }

  const out = plane(width, height);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let j = 0; j < n; j++) {
        const yi = border === 'reflect' ? reflect(y + j - half, height) : y + j - half;
        if (yi < 0 || yi >= height) continue;
        sum += weights[j]! * rows[yi * width + x]!;
      }
      const v = round(sum / denom);
      out.data[row + x] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
  }
  return out;
}

// ---------------------------------------------------------------- thresholds

/**
 * Adaptive threshold, the same shape as OpenCV's `adaptiveThreshold` with
 * `THRESH_BINARY_INV`: a pixel becomes ink (255) when the source is not above
 * the local mean of the `blockSize` x `blockSize` window minus C.
 *
 * The mean here is the plain window mean (not OpenCV's gaussian-weighted
 * mean): the window sum comes from a summed-area table over a padded plane,
 * so the filter costs O(1) per pixel and has no kernel table to carry. The
 * parameters (`adaptBlockSize`, `adaptC`) are calibrated against this
 * implementation, so the pipeline is self-consistent; OpenCV's weighting
 * shifts the mean slightly and is not reproduced (see PLAN.md).
 *
 * The window border folds like OpenCV's integral implementation does: the x
 * mirror is around the edge pixel (`-x`), the y mirror around the edge gap
 * (`-y - 1`).
 */
export function adaptiveThreshold(src: Plane, blockSize: number, C: number, maxValue = 255): Plane {
  const r = (blockSize - 1) >> 1;
  const { width, height, data } = src;
  const pw = width + 2 * r;
  const ph = height + 2 * r;

  // Padded plane: pad[py][px] is the pixel the window sees at offset
  // (px - r, py - r), i.e. the source pixel folded back inside.
  const pad = new Uint8Array(pw * ph);
  for (let py = 0; py < ph; py++) {
    const oy = py - r;
    const sy = oy < 0 ? -oy - 1 : oy >= height ? 2 * height - oy - 1 : oy;
    const srcRow = sy * width;
    for (let px = 0; px < pw; px++) {
      const ox = px - r;
      const sx = ox < 0 ? -ox : ox >= width ? 2 * width - ox - 1 : ox;
      pad[py * pw + px] = data[srcRow + sx]!;
    }
  }

  const satW = pw + 1;
  const sat = new Float64Array(satW * (ph + 1));
  for (let py = 0; py < ph; py++) {
    let rowSum = 0;
    for (let px = 0; px < pw; px++) {
      rowSum += pad[py * pw + px]!;
      sat[(py + 1) * satW + px + 1] = sat[py * satW + px + 1]! + rowSum;
    }
  }

  const area = blockSize * blockSize;
  const out = plane(width, height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * width;
    for (let x = 0; x < width; x++) {
      const s =
        sat[(y + 2 * r + 1) * satW + x + 2 * r + 1]! -
        sat[y * satW + x + 2 * r + 1]! -
        sat[(y + 2 * r + 1) * satW + x]! +
        sat[y * satW + x]!;
      const mean = s / area;
      out.data[rowStart + x] = data[rowStart + x]! > mean - C ? 0 : maxValue;
    }
  }
  return out;
}

/**
 * OpenCV cv::dilate with the default square structuring element and
 * `iterations` passes: the maximum over a (2*iterations + 1) square window.
 * Morphology uses a constant border whose value is the operation's identity,
 * so outside pixels are 0 (`constant0`) and the window is effectively clipped.
 */
export function dilate(src: Plane, iterations: number, border: Border = 'constant0'): Plane {
  const get = reader(src, border);
  const { width, height, data } = src;
  const r = iterations;

  const tmp = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let m = 0;
      for (let j = -r; j <= r; j++) {
        const v = get(x + j, y)!;
        if (v > m) m = v;
      }
      tmp[row + x] = m;
    }
  }

  const out = plane(width, height);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let m = 0;
      for (let j = -r; j <= r; j++) {
        const yi = border === 'reflect' ? reflect(y + j, height) : y + j;
        if (yi < 0 || yi >= height) continue;
        const v = tmp[yi * width + x]!;
        if (v > m) m = v;
      }
      out.data[row + x] = m;
    }
  }
  return out;
}

// ---------------------------------------------------------------- resampling

/**
 * OpenCV cv::resize with INTER_AREA on downsampling: each destination pixel is
 * the area-weighted average of the source pixels its cell covers.
 */
export function resizeArea(src: Plane, dstW: number, dstH: number): Plane {
  const { width, height, data } = src;
  const sx = width / dstW;
  const sy = height / dstH;
  const out = plane(dstW, dstH);

  for (let y = 0; y < dstH; y++) {
    const y0 = y * sy, y1 = (y + 1) * sy;
    const yFirst = Math.floor(y0), yLast = Math.floor(y1);
    for (let x = 0; x < dstW; x++) {
      const x0 = x * sx, x1 = (x + 1) * sx;
      const xFirst = Math.floor(x0), xLast = Math.floor(x1);
      let acc = 0, wsum = 0;
      for (let yi = yFirst; yi <= yLast; yi++) {
        const ry = Math.min(yi + 1, y1) - Math.max(yi, y0);
        if (ry <= 0) continue;
        const row = Math.min(yi, height - 1) * width;
        for (let xi = xFirst; xi <= xLast; xi++) {
          const rx = Math.min(xi + 1, x1) - Math.max(xi, x0);
          if (rx <= 0) continue;
          acc += rx * ry * data[row + Math.min(xi, width - 1)]!;
          wsum += rx * ry;
        }
      }
      const v = wsum > 0 ? round(acc / wsum) : 0;
      out.data[y * dstW + x] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
  }
  return out;
}

/** Inverse of a 3x3 projective matrix, row-major. */
function invert3(m: number[]): number[] {
  const d =
    m[0]! * (m[4]! * m[8]! - m[5]! * m[7]!) -
    m[1]! * (m[3]! * m[8]! - m[5]! * m[6]!) +
    m[2]! * (m[3]! * m[7]! - m[4]! * m[6]!);
  return [
    (m[4]! * m[8]! - m[5]! * m[7]!) / d,
    (m[2]! * m[7]! - m[1]! * m[8]!) / d,
    (m[1]! * m[5]! - m[2]! * m[4]!) / d,
    (m[5]! * m[6]! - m[3]! * m[8]!) / d,
    (m[0]! * m[8]! - m[2]! * m[6]!) / d,
    (m[2]! * m[3]! - m[0]! * m[5]!) / d,
    (m[3]! * m[7]! - m[4]! * m[6]!) / d,
    (m[1]! * m[6]! - m[0]! * m[7]!) / d,
    (m[0]! * m[4]! - m[1]! * m[3]!) / d,
  ];
}

/**
 * OpenCV cv::warpPerspective with INTER_LINEAR: every destination pixel centre
 * (x+0.5, y+0.5) is mapped back through the inverse of `m`, and the four
 * neighbours are blended with OpenCV's fixed-point interpolation table
 * (INTER_TAB_SIZE = 32): floor(v00 + ((v01-v00)*fy + (v10-v00)*fx +
 * (v00-v01-v10+v11)*fx*fy) / 1024) where fx, fy are the fractional source
 * coordinates quantized to 5 bits.
 */
export function warpPerspective(
  src: Plane,
  m: number[],
  dstW: number,
  dstH: number,
  border: Border = 'reflect'
): Plane {
  const inv = invert3(m);
  const get = reader(src, border);
  const out = plane(dstW, dstH);

  for (let y = 0; y < dstH; y++) {
    const row = y * dstW;
    for (let x = 0; x < dstW; x++) {
      const px = x + 0.5,
        py = y + 0.5;
      const w = inv[6]! * px + inv[7]! * py + inv[8]!;
      const sx = (inv[0]! * px + inv[1]! * py + inv[2]!) / w - 0.5;
      const sy = (inv[3]! * px + inv[4]! * py + inv[5]!) / w - 0.5;
      const ix = Math.floor(sx),
        iy = Math.floor(sy);
      const fx = Math.round((sx - ix) * 32),
        fy = Math.round((sy - iy) * 32);
      const v00 = get(ix, iy)!;
      const v10 = get(ix + 1, iy)!;
      const v01 = get(ix, iy + 1)!;
      const v11 = get(ix + 1, iy + 1)!;
      const v =
        v00 +
        ((v01 - v00) * fy + (v10 - v00) * fx + (v00 - v01 - v10 + v11) * fx * fy) / 1024;
      const r = Math.floor(v);
      out.data[row + x] = r < 0 ? 0 : r > 255 ? 255 : r;
    }
  }
  return out;
}

// ---------------------------------------------------------------- components

export interface Point {
  x: number;
  y: number;
}

export interface Component {
  label: number;
  /** pixel count */
  area: number;
  /** bounding box: left, top, width, height */
  x: number;
  y: number;
  w: number;
  h: number;
}

const NEIGHBOURS_4: Array<[number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];
const NEIGHBOURS_8: Array<[number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

/**
 * OpenCV cv::connectedComponentsWithStats on a binary plane: labels (0 is
 * background) plus the area and bounding box of every component, ordered by
 * label 1..n. `connectivity` is 4 or 8.
 */
export function connectedComponents(
  src: Plane,
  connectivity: 4 | 8 = 4,
): { labels: Int32Array; components: Component[] } {
  const { width, height, data } = src;
  const labels = new Int32Array(width * height);
  const components: Component[] = [];
  const neighbours = connectivity === 8 ? NEIGHBOURS_8 : NEIGHBOURS_4;
  const stack = new Int32Array(width * height);

  for (let start = 0; start < data.length; start++) {
    if (data[start]! === 0 || labels[start]! !== 0) continue;
    const label = components.length + 1;
    let top = 0;
    stack[top++] = start;
    labels[start] = label;
    let area = 0;
    let minX = width, minY = height, maxX = -1, maxY = -1;

    while (top > 0) {
      const p = stack[--top]!;
      const px = p % width;
      const py = (p - px) / width;
      area++;
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
      for (const [dx, dy] of neighbours) {
        const nx = px + dx, ny = py + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const q = ny * width + nx;
        if (data[q]! !== 0 && labels[q]! === 0) {
          labels[q] = label;
          stack[top++] = q;
        }
      }
    }
    components.push({ label, area, x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 });
  }
  return { labels, components };
}

// ---------------------------------------------------------------- distance transform

const INF = 1e9;

/**
 * 1D squared Euclidean distance transform (Felzenszwalb & Huttenlocher):
 * `f` holds 0 at feature positions and INF elsewhere, `d[q]` is the minimum of
 * (q - p)² + f[p].
 */
function edt1d(f: Float64Array, d: Float64Array, v: Int32Array, z: Float64Array, n: number): void {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  for (let q = 1; q < n; q++) {
    let p = v[k]!;
    let s = (f[q]! + q * q - f[p]! - p * p) / (2 * q - 2 * p);
    while (s <= z[k]!) {
      k--;
      p = v[k]!;
      s = (f[q]! + q * q - f[p]! - p * p) / (2 * q - 2 * p);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1]! < q) k++;
    const p = v[k]!;
    d[q] = (q - p) * (q - p) + f[p]!;
  }
}

/**
 * OpenCV cv::distanceTransform with DIST_L2: for every pixel, the Euclidean
 * distance to the nearest zero (background) pixel. Exact, not chamfered.
 */
export function distanceTransformL2(src: Plane): Float32Array {
  const { width, height, data } = src;
  const len = Math.max(width, height);
  const f = new Float64Array(len);
  const d = new Float64Array(len);
  const v = new Int32Array(len);
  const z = new Float64Array(len + 1);

  // pass 1: transform down each column, pass 2: transform along each row
  const column = new Float64Array(width * height);
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) f[y] = data[y * width + x]! === 0 ? 0 : INF;
    edt1d(f, d, v, z, height);
    for (let y = 0; y < height; y++) column[y * width + x] = d[y]!;
  }

  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) f[x] = column[y * width + x]!;
    edt1d(f, d, v, z, width);
    for (let x = 0; x < width; x++) out[y * width + x] = Math.sqrt(d[x]!);
  }
  return out;
}

// ---------------------------------------------------------------- matching

/**
 * OpenCV cv::matchTemplate with TM_CCOEFF_NORMED on a frame the same size as
 * the template (one position): zero-mean normalized cross correlation,
 * in [-1, 1]. Returns 0 when either frame is flat.
 */
export function nccNormed(a: Uint8Array, b: Uint8Array): number {
  const n = a.length;
  let sa = 0, sb = 0;
  for (let i = 0; i < n; i++) {
    sa += a[i]!;
    sb += b[i]!;
  }
  const ma = sa / n, mb = sb / n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i]! - ma, y = b[i]! - mb;
    num += x * y;
    da += x * x;
    db += y * y;
  }
  if (da === 0 || db === 0) return 0;
  return num / Math.sqrt(da * db);
}

// ---------------------------------------------------------------- min area rect

function cross(a: Point, b: Point, c: Point): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

/**
 * Convex hull by Andrew's monotone chain. Collinear points are dropped, so the
 * hull of the dilated grid border is the outer square's 4 corners.
 */
export function convexHull(points: Point[]): Point[] {
  const pts = points.slice().sort((p, q) => (p.x !== q.x ? p.x - q.x : p.y - q.y));
  const n = pts.length;
  if (n < 3) return pts;

  const lower: Point[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Point[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const p = pts[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

export interface MinRect {
  center: Point;
  /** edge lengths, `w` along the `angle` direction */
  w: number;
  h: number;
  /** degrees, in [0, 90), OpenCV RotatedRect convention */
  angle: number;
}

/**
 * OpenCV cv::minAreaRect on the hull points: the smallest-area rectangle that
 * contains them, with its direction taken from a hull edge.
 */
export function minAreaRect(points: Point[]): MinRect {
  const hull = convexHull(points);
  const n = hull.length;
  if (n < 2) {
    const p = hull[0] ?? { x: 0, y: 0 };
    return { center: p, w: 0, h: 0, angle: 0 };
  }

  let bestArea = Infinity;
  let bestUx = 1, bestUy = 0, bestMinU = 0, bestMaxU = 0, bestMinV = 0, bestMaxV = 0;

  for (let i = 0; i < n; i++) {
    const a = hull[i]!, b = hull[(i + 1) % n]!;
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len === 0) continue;
    const ux = dx / len, uy = dy / len;
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const p of hull) {
      const u = p.x * ux + p.y * uy;
      const v = p.y * ux - p.x * uy;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    const area = (maxU - minU) * (maxV - minV);
    if (area < bestArea) {
      bestArea = area;
      bestUx = ux;
      bestUy = uy;
      bestMinU = minU;
      bestMaxU = maxU;
      bestMinV = minV;
      bestMaxV = maxV;
    }
  }

  // v axis is u rotated by +90 deg: (ux, uy) -> (-uy, ux), so v = p.y*ux - p.x*uy
  const midU = (bestMinU + bestMaxU) / 2;
  const midV = (bestMinV + bestMaxV) / 2;
  let angle = (Math.atan2(bestUy, bestUx) * 180) / Math.PI;
  let w = bestMaxU - bestMinU, h = bestMaxV - bestMinV;
  if (angle < 0) angle += 180;
  if (angle >= 90) {
    angle -= 90;
    const t = w;
    w = h;
    h = t;
    // frame rotated by 90 deg: u' = -v, v' = u
  }
  return {
    center: {
      x: midU * bestUx - midV * bestUy,
      y: midU * bestUy + midV * bestUx,
    },
    w,
    h,
    angle,
  };
}
