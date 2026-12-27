// Dev helper: EXIF orientation reading + plane rotation geometry.
//
// Builds a synthetic APP1/Exif segment and checks the reader, and applies each
// orientation to a labelled plane so the mapping can be read off by eye.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

(async () => {
  const m = await import(pathToFileURL(path.resolve('dist/exif.js')).href);

  // 1. Reader: SOI + APP1 with an Exif block, 'II' byte order, one IFD entry
  // (tag 0x0112, type SHORT, count 1, value 6), then SOS.
  const tiff = [
    0x49, 0x49, // 'II'
    42, 0, // magic
    8, 0, 0, 0, // IFD0 at offset 8
    1, 0, // one entry
    0x12, 0x01, // tag 274
    3, 0, // type SHORT
    1, 0, 0, 0, // count 1
    6, 0, 0, 0, // value 6
    0, 0, 0, 0, // next IFD
  ];
  const payload = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  const seg = [0xff, 0xe1, (payload.length + 2) >> 8 & 0xff, (payload.length + 2) & 0xff, ...payload];
  const bytes = Uint8Array.from([0xff, 0xd8, ...seg, 0xff, 0xda, 0x00, 0x04, 0, 0, 0, 0]);
  console.log('orientation of synthetic APP1 (expect 6):', m.exifOrientation(bytes));
  console.log('orientation of no-EXIF jpeg (expect 1):', m.exifOrientation(Uint8Array.from([0xff, 0xd8, 0xff, 0xda, 0, 0])));

  // 2. Geometry: a 4x3 plane labelled by position, so the output shape shows
  // where each pixel landed. a b c d / e f g h / i j k l
  const src = {
    width: 4,
    height: 3,
    data: Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]),
  };
  const show = (p) => {
    const rows = [];
    for (let y = 0; y < p.height; y++) {
      rows.push(Array.from(p.data.slice(y * p.width, (y + 1) * p.width)).join(' '));
    }
    return `${p.width}x${p.height} ${rows.join(' | ')}`;
  };
  for (const o of [1, 2, 3, 4, 5, 6, 7, 8]) {
    console.log(`orientation ${o}: ${show(m.applyOrientation(src, o))}`);
  }

  // 3. Real samples.
  for (const n of ['test/fixtures/sample-1.jpg', 'test/fixtures/sample-2.jpg', 'test/fixtures/sample-3.jpg', 'test/fixtures/blank.jpg']) {
    const bytes = new Uint8Array(fs.readFileSync(n));
    console.log(n, m.exifOrientation(bytes));
  }
})();
