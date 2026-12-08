// Strips TypeScript non-null assertions from the .mjs harness (they are not
// valid JavaScript). Run once after editing the harness.
const f = 'test/parity.dev.mjs';
const s = require('fs').readFileSync(f, 'utf8');
require('fs').writeFileSync(f, s.replace(/\]!/g, ']'));
