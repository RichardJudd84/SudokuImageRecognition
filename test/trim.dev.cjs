const fs = require('fs');
const f = 'src/img.ts';
const t = fs.readFileSync(f, 'utf8');
const marker = '// ---------------------------------------------------------------- correlation';
const i = t.indexOf(marker);
if (i < 0) {
  console.log('marker not found');
  process.exit(1);
}
fs.writeFileSync(f, t.slice(0, i).replace(/\s+$/, '\n'));
console.log('trimmed at ' + i);
