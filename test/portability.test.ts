import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The package runs in a browser tab: the app lazy-imports the `./browser` entry
// (dist/parse.js). Node globals (Buffer, node:fs) do not exist there, and jsdom
// defines `Buffer`, so the rest of the suite cannot see a Node-only code path.
// This test walks the module graph reachable from dist/parse.js and checks every
// file in it. `dist/index.js` is the Node-facing entry and is deliberately not
// part of this graph. Run `npm run build` first; dist/ is gitignored.
const dist = join(process.cwd(), 'dist');
const entry = join(dist, 'parse.js');

function read(rel: string) {
  return readFileSync(join(dist, rel), 'utf8');
}

/** All specifiers a module imports (static, dynamic, and re-export forms). */
function specifiers(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) out.push(m[1]!);
  return out;
}

/** The transitive closure of relative imports from the browser entry. */
function browserFiles(): string[] {
  const seen = new Set<string>(['parse.js']);
  const queue = ['parse.js'];
  while (queue.length) {
    const rel = queue.shift()!;
    for (const spec of specifiers(read(rel))) {
      if (!spec.startsWith('./') && !spec.startsWith('../')) continue;
      const target = join(rel, '..', spec).replace(/\\/g, '/');
      if (!seen.has(target)) {
        seen.add(target);
        queue.push(target);
      }
    }
  }
  return [...seen];
}

const files = existsSync(entry) ? browserFiles() : [];

// base64 payloads in templates.js contain arbitrary letters, so a word-boundary
// test on the raw source is meaningless — drop the payloads before scanning.
function codeOnly(src: string): string {
  return src.replace(/data:\s*'[^']*'/g, "data: ''");
}

describe('browser portability of the parse.js module graph', { skip: files.length === 0 }, () => {
  it('the browser entry and its dependencies are built', () => {
    expect(files.length).toBeGreaterThan(1);
    expect(files).toContain('templates.js');
  });

  it('no module in the graph imports a Node built-in', () => {
    for (const f of files) {
      for (const spec of specifiers(read(f))) {
        expect(spec, `${f} -> ${spec}`).not.toMatch(/^node:/);
        expect(spec, `${f} -> ${spec}`).not.toBe('fs');
      }
    }
  });

  it('no module uses CommonJS interop or Node globals', () => {
    for (const f of files) {
      const src = codeOnly(read(f));
      expect(src, f).not.toMatch(/\brequire\(/);
      expect(src, f).not.toMatch(/\b__dirname\b/);
      expect(src, f).not.toMatch(/\bprocess\./);
      // a call/property access, not the word in a comment
      expect(src, f).not.toMatch(/\bBuffer\s*[.(\[]/);
    }
  });

  it('only relative modules and the bare jpeg-js dependency are imported', () => {
    for (const f of files) {
      for (const spec of specifiers(read(f))) {
        const ok = spec.startsWith('./') || spec.startsWith('../') || spec === 'jpeg-js';
        expect(ok, `${f} -> ${spec}`).toBe(true);
      }
    }
  });
});
