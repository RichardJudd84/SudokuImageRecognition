// Stage 1: decode + preprocess.
//
// bytes -> grayscale -> binary ink mask. Downstream stages (grid detection,
// cell extraction) operate on the returned `ink` Mat. `gray` is returned for
// dev/debug (and the imread oracle cross-check) and can be dropped later if it
// turns out to be unused.

import { cv, matFromBytes, type Mat } from './cv.js';
import { decodeJpeg } from './jpeg.js';

export interface Preprocessed {
  width: number;
  height: number;
  /** 8-bit grayscale (CV_8UC1). Owned by the caller; call .delete(). */
  gray: Mat;
  /** 8-bit binary ink mask (CV_8UC1), 255 = ink. Owned by the caller. */
  ink: Mat;
}

export interface PreprocessParams {
  /** Odd Gaussian kernel size (1 = no blur). */
  blurKernel: number;
  /** Odd neighborhood size for the adaptive threshold. */
  adaptBlockSize: number;
  /** Constant subtracted from the local (weighted) mean. */
  adaptC: number;
}

export const DEFAULT_PREPROCESS_PARAMS: PreprocessParams = {
  blurKernel: 3,
  adaptBlockSize: 51,
  adaptC: 10,
};

/** ITU-R BT.601 luma from an RGB triple, clamped to [0, 255]. */
function luma(r: number, g: number, b: number): number {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  return Math.max(0, Math.min(255, Math.round(y)));
}

/**
 * Decode a JPEG and reduce it to a binary ink mask.
 *
 * Pipeline: decodeJpeg -> manual-luma grayscale -> GaussianBlur ->
 * adaptiveThreshold (Gaussian, BINARY_INV) so dark ink becomes 255.
 */
export function preprocessImage(
  bytes: Uint8Array,
  params: PreprocessParams = DEFAULT_PREPROCESS_PARAMS,
): Preprocessed {
  const { width, height, data } = decodeJpeg(bytes);

  // RGB -> grayscale (manual luma; no cvtColor dependency).
  const n = width * height;
  const grayBytes = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 3;
    grayBytes[i] = luma(data[o]!, data[o + 1]!, data[o + 2]!);
  }

  const gray = matFromBytes(height, width, grayBytes);

  // Blur, then adaptive-threshold into an ink mask.
  const blurred = new cv.Mat(height, width, cv.CV_8UC1);
  // The embind binding exposes only 4/5/6-arg overloads of GaussianBlur
  // (src, dst, ksize, sigmaX[, sigmaY[, borderType]]); sigmaX = 0 lets
  // OpenCV derive the sigma from the kernel size.
  cv.GaussianBlur(gray, blurred, new cv.Size(params.blurKernel, params.blurKernel), 0);

  const ink = new cv.Mat(height, width, cv.CV_8UC1);
  // NOTE: this opencv-bindings build names the adaptive-method constants
  // `ADAPTIVE_THRESH_GAUSSIAN_C` / `ADAPTIVE_THRESH_MEAN_C` (the classic
  // `..._TYPE` names are absent); Gaussian = 1.
  cv.adaptiveThreshold(
    blurred,
    ink,
    255,
    cv.ADAPTIVE_THRESH_GAUSSIAN_C,
    cv.THRESH_BINARY_INV,
    params.adaptBlockSize,
    params.adaptC,
  );

  blurred.delete(); // temp; `gray` and `ink` are returned and caller-owned

  return { width, height, gray, ink };
}
