// src/jpeg.ts
// JPEG decode, backed by jpeg-js (BSD-3-Clause). Thin project-specific surface:
// the rest of the pipeline (Stage 1+) imports decodeJpeg from here rather than
// depending on jpeg-js directly, so the dependency can be swapped without
// touching call sites.
// NOTE(license): jpeg-js is BSD-3-Clause - its copyright notice + license text
// must be carried in the README (Stage 8).

import { decode } from 'jpeg-js';
import { SudokuParseError } from './errors.js';

export interface DecodedJpeg {
  width: number;
  height: number;
  /** RGB, 3 bytes per pixel, row-major. data.length === width*height*3. */
  data: Uint8Array;
}

// JpegError IS a SudokuParseError (code IMAGE_DECODE_FAILED): the Stage 6 public
// API contract says parseSudokuImage throws SudokuParseError, and preprocessImage
// passes decoder failures straight through, so the translation happens here.
class JpegError extends SudokuParseError {
  constructor(message: string) {
    super('IMAGE_DECODE_FAILED', 'IMAGE_DECODE_FAILED: ' + message);
    this.name = 'JpegError';
  }
}

/**
 * Decode a JPEG byte stream into an RGB buffer (3 bytes per pixel).
 * Grayscale (1-channel) JPEGs are expanded to RGB.
 * Throws JpegError (message prefixed `IMAGE_DECODE_FAILED: `) on bad input.
 */
export function decodeJpeg(bytes: Uint8Array): DecodedJpeg {
  if (bytes.length < 2 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    throw new JpegError('missing SOI (FFD8)');
  }
  try {
    // formatAsRGBA:false -> 3 bytes/pixel (RGB); useTArray:true -> Uint8Array.
    const img = decode(bytes, { formatAsRGBA: false, useTArray: true });
    if (img.data.length === img.width * img.height) {
      // 1-channel (grayscale) -> replicate into RGB to honor the contract.
      const rgb = new Uint8Array(img.data.length * 3);
      for (let p = 0; p < img.data.length; p++) {
        const v = img.data[p]!;
        rgb[p * 3] = v;
        rgb[p * 3 + 1] = v;
        rgb[p * 3 + 2] = v;
      }
      img.data = rgb;
    } else if (img.data.length !== img.width * img.height * 3) {
      throw new JpegError('decoded buffer size mismatch');
    }
    return { width: img.width, height: img.height, data: img.data };
  } catch (e) {
    if (e instanceof JpegError) throw e;
    throw new JpegError(e instanceof Error ? e.message : String(e));
  }
}