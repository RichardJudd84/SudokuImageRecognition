// Dev helper: dumps the synthetic APP1 bytes so the big-endian reader path can
// be inspected byte by byte.
const { pathToFileURL } = require('node:url');
const path = require('node:path');

(async () => {
  const m = await import(pathToFileURL(path.resolve('dist/exif.js')).href);

  const build = (value, big) => {
    const tiff = big
      ? [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, value, 0, 0, 0, 0, 0, 0]
      : [0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, value, 0, 0, 0, 0, 0, 0, 0];
    const payload = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
    const seg = [0xff, 0xe1, ((payload.length + 2) >> 8) & 0xff, (payload.length + 2) & 0xff, ...payload];
    return Uint8Array.from([0xff, 0xd8, ...seg, 0xff, 0xda, 0x00, 0x04, 0, 0, 0, 0]);
  };

  for (const big of [false, true]) {
    const b = build(6, big);
    console.log(big ? 'MM' : 'II', 'len', b.length, 'orientation', m.exifOrientation(b));
    console.log('  bytes:', Array.from(b).map((x) => x.toString(16).padStart(2, '0')).join(' '));
  }
})();
