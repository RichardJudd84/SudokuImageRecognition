// Prints the tail of a captured stderr file: the emscripten line is huge and
// only the abort message at the end matters.
const s = require('fs').readFileSync('parity-err.txt', 'utf8');
console.log(s.slice(-900));
