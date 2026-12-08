// src/exif.ts
// EXIF orientation. `jpeg-js` ignores EXIF, so a phone photo arrives in its
// sensor orientation — usually rotated 90° — and no digit template matches it.
// This reads the `Orientation` tag from the JPEG bytes and maps the luma plane
// to the display orientation before the grid stage sees it.
//
// Browser-safe: plain byte scanning, no Node built-ins, no image library.

import { plane, type Plane } from './img.js';

/** The EXIF `Orientation` values 1..8. 1 = stored as displayed. */
export type Orientation = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

/**
 * The display orientation the image asks for: `1` when there is no EXIF
 * segment, no `Orientation` tag, or the tag value is out of range.
 */
export function exifOrientation(bytes: Uint8Array): Orientation {
  if (bytes.length < 2 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return 1;

  // Walk the marker segments before the start-of-scan: all EXIF lives in APP1.
  let i = 2;
  while (i + 8 < bytes.length) {
    if (bytes[i] !== 0xff) return 1; // not a marker segment
    let j = i + 1;
    while (bytes[j] === 0xff && j < bytes.length) j++; // fill bytes
    const marker = bytes[j]!;
    // Markers 0xD0..0xD9 (RSTn, SOI, EOI, DPT, DNL, DRI, SOS) carry no length
    // field, and everything from SOS on is entropy-coded data: nothing to read.
    if (marker >= 0xd0 && marker <= 0xd9) return 1;
    const length = (bytes[j + 1]! << 8) | bytes[j + 2]!; // counted from the size field
    const segStart = j + 1; // points at the size field
    const next = segStart + length;
    if (marker === 0xe1 && looksLikeExif(bytes, segStart + 2)) {
      const orientation = orientationInTiff(bytes, segStart + 2 + 6);
      if (orientation) return orientation;
    }
    if (next <= segStart) return 1; // malformed length, stop scanning
    i = next;
  }
  return 1;
}

/** The 6-byte `Exif\0\0` header that opens the TIFF block inside APP1. */
function looksLikeExif(bytes: Uint8Array, at: number): boolean {
  return (
    bytes[at] === 0x45 &&
    bytes[at + 1] === 0x78 &&
    bytes[at + 2] === 0x69 &&
    bytes[at + 3] === 0x66 &&
    bytes[at + 4] === 0 &&
    bytes[at + 5] === 0
  );
}

/**
 * Read `Orientation` (tag 0x0112) out of the TIFF block starting at `tiff`.
 * Returns 0 when the block is truncated, has an unknown byte order, has no
 * IFD0, or the tag is missing.
 */
function orientationInTiff(bytes: Uint8Array, tiff: number): Orientation | 0 {
  if (tiff + 8 > bytes.length) return 0;
  const little = bytes[tiff] === 0x49 && bytes[tiff + 1] === 0x49; // 'II'
  const big = bytes[tiff] === 0x4d && bytes[tiff + 1] === 0x4d; // 'MM'
  if (!little && !big) return 0;

  const u16 = (at: number) =>
    little ? (bytes[at]! | (bytes[at + 1]! << 8)) : ((bytes[at]! << 8) | bytes[at + 1]!);
  const u32 = (at: number) =>
    little
      ? (bytes[at]! | (bytes[at + 1]! << 8) | (bytes[at + 2]! << 16) | (bytes[at + 3]! << 24)) >>> 0
      : ((bytes[at]! << 24) | (bytes[at + 1]! << 16) | (bytes[at + 2]! << 8) | bytes[at + 3]!) >>> 0;

  const ifd = tiff + u32(tiff + 4);
  if (ifd + 2 > bytes.length) return 0;
  const count = u16(ifd);
  for (let k = 0; k < count; k++) {
    const entry = ifd + 2 + 12 * k;
    if (entry + 12 > bytes.length) return 0;
    if (u16(entry) !== 0x0112) continue;
    const type = u16(entry + 2);
    const n = u32(entry + 4); // the count field is 4 bytes: reading it as u16
    // gets 0 for a big-endian count of 1, so the tag is rejected.
    if (type !== 3 || n !== 1) return 0; // SHORT, single value
    const value = u16(entry + 8);
    return value >= 1 && value <= 8 ? (value as Orientation) : 0;
  }
  return 0;
}

/**
 * Map a luma plane to its display orientation. Returns the source unchanged for
 * orientation 1, and a new plane (width and height swapped for 5..8) otherwise.
 *
 * The mapping is where each source pixel lands in the displayed image:
 * 2 mirror left-right, 3 rotate 180, 4 mirror top-bottom, 5 mirror along the
 * top-left-to-bottom-right diagonal, 6 rotate 90° clockwise, 7 mirror along the
 * top-right-to-bottom-left diagonal, 8 rotate 270° clockwise.
 */
export function applyOrientation(src: Plane, orientation: Orientation): Plane {
  if (orientation === 1) return src;

  const w = src.width;
  const h = src.height;
  const swap = orientation >= 5;
  const out = plane(swap ? h : w, swap ? w : h);

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const v = src.data[row + x]!;
      let dx = x;
      let dy = y;
      switch (orientation) {
        case 2:
          dx = w - 1 - x;
          break;
        case 3:
          dx = w - 1 - x;
          dy = h - 1 - y;
          break;
        case 4:
          dy = h - 1 - y;
          break;
        case 5:
          dx = y;
          dy = x;
          break;
        case 6:
          dx = h - 1 - y;
          dy = x;
          break;
        case 7:
          dx = h - 1 - y;
          dy = w - 1 - x;
          break;
        case 8:
          dx = y;
          dy = w - 1 - x;
          break;
      }
      out.data[dy * out.width + dx] = v;
    }
  }
  return out;
}
