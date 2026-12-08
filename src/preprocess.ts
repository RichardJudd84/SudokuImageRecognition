// Stage 1: decode + preprocess.
//
// bytes -> grayscale -> binary ink mask. Downstream stages (grid detection,
// cell extraction) operate on the returned `ink` plane. `gray` is returned for
// dev/debug (the parity harness cross-checks it against OpenCV) and can be
// dropped later if it turns out to be unused.

import { decodeJpeg } from './jpeg.js';
import { applyOrientation, exifOrientation } from './exif.js';
import { adaptiveThreshold, gaussianBlur, grayLuma, type Plane } from './img.js';

export interface Preprocessed {
  width: number;
  height: number;
  /** 8-bit grayscale, 0..255. */
  gray: Plane;
  /** 8-bit binary ink mask, 255 = ink. */
  ink: Plane;
}

export interface PreprocessParams {
  /** Odd Gaussian kernel size (1 = no blur). */
  blurKernel: number;
  /** Odd neighborhood size for the adaptive threshold. */
  adaptBlockSize: number;
  /** Constant subtracted from the local (weighted) mean. */
  adaptC: number;
}

/**
 * Calibrated against the three sample photos with this implementation (the plain
 * window mean, not OpenCV's gaussian-weighted one): `block 23, C 13` reads all
 * 92 printed clues of the three samples with zero spurious components in the
 * empty cells. Measured headroom at this pair — the weakest real digit scores
 * 0.608 (minScore 0.55 leaves 0.058), the tightest lead is 0.038 (minMargin
 * 0.005 leaves 0.033), and no empty cell produces a component at all. Neighbour
 * pairs `25 C 12` and `25 C 13` are also exact, with less headroom; blocks
 * 27..37 lose one clue on sudokuTest.jpg, and 21 leaks 2 spurious components.
 * Sweep harness: `test/region2.dev.mjs` and `test/region.dev.mjs`.
 */
export const DEFAULT_PREPROCESS_PARAMS: PreprocessParams = {
  blurKernel: 3,
  adaptBlockSize: 23,
  adaptC: 13,
};

/**
 * ITU-R BT.601 luma, computed in floating point on the decoded RGB.
 * `jpeg-js` returns `Uint8ClampedArray` RGBA, so bytes are already 0..255.
 *
 * The float weights (0.299/0.587/0.114, rounded per pixel) matter, not just
 * the channel mix. OpenCV's `BGR2GRAY` multiplies fixed-point tables that
 * truncate, so it lands 1 below the rounded luma on 299 of the 307,840 pixels
 * of sudokuTest.jpg - and adaptive thresholding turns a 1-unit mean shift
 * into an ink flip. The pipeline's grayscale is this rounded luma, so
 * everything downstream sees the same planes the calibrated parameters were
 * tuned against. The implementation lives in `img.grayLuma`; this is the
 * documented entry point.
 */

export function preprocessImage(
  bytes: Uint8Array,
  params: PreprocessParams = DEFAULT_PREPROCESS_PARAMS,
): Preprocessed {
  const dec = decodeJpeg(bytes);
  // `jpeg-js` ignores EXIF, so a portrait phone photo arrives rotated 90 degrees
  // and nothing downstream matches it. Fold the orientation into the luma plane
  // before anything looks at it, and report the display dimensions.
  const gray = applyOrientation(grayLuma(dec.data, dec.width, dec.height), exifOrientation(bytes));
  const blur = params.blurKernel > 1 ? gaussianBlur(gray, params.blurKernel, 0) : gray;
  const ink = adaptiveThreshold(blur, params.adaptBlockSize, params.adaptC);
  return { width: gray.width, height: gray.height, gray, ink };
}
