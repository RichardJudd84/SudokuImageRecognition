# sudoku-image-recognition

Recognize a printed Sudoku puzzle from a photo and return it as structured
data: a 9x9 grid of digits (0 = empty cell) plus the clue count. Synchronous,
bytes-in / puzzle-out, and it throws `SudokuParseError` instead of guessing
when it cannot read the image.

```js
import { parseSudokuFile } from 'sudoku-image-recognition';

const puzzle = parseSudokuFile('puzzle.jpg');
console.log(puzzle.grid);   // 9 rows x 9 columns, 0 = empty cell
console.log(puzzle.clues);   // number of printed givens
```

For the sample puzzle in this repo (`sudokuTest.jpg`, a newspaper photo):

```
1 8 0 0 6 2 0 0 7
0 0 2 0 0 0 0 0 3
4 5 6 0 9 0 8 0 0
0 7 0 6 0 0 1 0 8
5 0 1 0 4 0 0 0 0
0 0 0 3 0 0 5 0 0
8 0 0 0 3 0 0 0 4
2 0 0 0 0 4 0 0 5
0 3 0 0 0 7 6 0 0
```

A second repo sample (`sudokuTest2.jpeg`, a page from a printed book, thinner
typewriter-style digits) parses to:

```
2 0 0 6 0 7 0 0 4
0 9 6 0 0 0 2 3 0
0 0 0 0 9 0 0 0 0
0 4 5 0 0 0 7 8 0
0 3 0 0 8 0 0 4 0
9 0 0 2 0 4 0 0 5
0 0 0 0 0 0 0 0 0
7 0 9 0 0 0 4 0 3
0 0 0 4 0 1 0 0 0
```

A third repo sample (`sudokuTest3.jpeg`, a book page photographed at 1448x2573
with small, light digits — 19-21 px tall in 46-48 px boxes) parses to:

```
0 0 0 0 0 0 0 0 0
9 8 0 2 0 7 0 4 5
0 2 0 8 6 3 0 7 0
0 5 2 1 0 6 3 9 0
0 0 6 0 0 0 4 0 0
0 9 8 4 0 2 7 6 0
0 4 0 6 3 8 0 2 0
2 6 0 7 0 1 0 3 4
0 0 0 0 0 0 0 0 0
```

## Install

```
npm install sudoku-image-recognition
```

Node >= 20, ESM only (`"type": "module"`). OpenCV runs as a WASM module
through `opencv-bindings`; it is loaded once, at first import of the package
(~120 ms), which is why every API below is **synchronous** — no promises
anywhere in the public surface. Measured in a fresh process: the 481x640
newspaper sample parses in ~150 ms, the 1500x2000 book page in ~500 ms, the
1448x2573 book page in ~975 ms (digit matching is 100-600 ms of that; grid
warping of the large image dominates). Repeat parses of the same process stay at
the same speed.

## API

```ts
function parseSudokuImage(bytes: Uint8Array): SudokuPuzzle;
function parseSudokuFile(path: string): SudokuPuzzle;
function validateGrid(grid: number[][]): void;
```

- `parseSudokuImage` — parse image bytes (JPEG). Accepts a `Buffer` too.
- `parseSudokuFile` — read the file at `path` and parse it.
- `validateGrid` — rows, columns and 3x3 blocks must not repeat a digit
  (0 = empty is ignored); a malformed 9x9 shape or a value outside 0..9 is
  rejected too. Called by `parseSudokuImage` on the recognized grid, and
  exported for hand-built grids.

```ts
interface SudokuPuzzle {
  grid: number[][];  // 9 rows x 9 columns, 0 = empty cell
  clues: number;     // number of non-zero givens
}
```

The result is plain JS (no OpenCV objects), so it is cloneable, serializable
and nothing needs cleaning up.

### Errors

Every failure throws `SudokuParseError` (exported), with a stable `code`:

| code | meaning |
|------|---------|
| `IMAGE_DECODE_FAILED` | bytes are not a decodable JPEG |
| `GRID_NOT_FOUND` | no 9x9 grid in the image (or no lattice of 10 line positions fits the ink) |
| `CELL_UNRECOGNIZED` | a cell has a digit-sized shape that no template matches, or the best match is too weak/ambiguous; the message names the cell, e.g. `r2c7` |
| `INVALID_GRID` | recognized givens repeat in a row, column or 3x3 block |

```js
import { parseSudokuFile, SudokuParseError } from 'sudoku-image-recognition';

try {
  const puzzle = parseSudokuFile('puzzle.jpg');
} catch (e) {
  if (e instanceof SudokuParseError) {
    console.error(e.code, e.message);
  }
}
```

`CELL_UNRECOGNIZED` is deliberate: the parser refuses to output a grid it is
not confident about, rather than silently guessing a digit.

## How it works

1. **Decode + ink mask** — JPEG decode (`jpeg-js`) -> manual BT.601 luma
   grayscale -> Gaussian blur -> adaptive Gaussian threshold
   (`THRESH_BINARY_INV`), so dark ink becomes 255.
2. **Grid detection** — dilate the ink, take external contours, filter
   minAreaRect candidates by aspect and area fraction, keep the largest as the
   grid's outer border, and `warpPerspective` it to a canonical 441x441 square
   (49 px per cell).
3. **Cell extraction** — fit a lattice of 10 horizontal and 10 vertical line
   positions (spacing `s/13..s/8`, offset `0..spacing`, every position needing
   enough dilated ink coverage, then a ±6 px refinement on the coverage peak),
   and clip each of the 81 cell boxes geometrically between adjacent positions,
   inset 1 px. Cell ink is the box content, never `ink AND NOT(lines)` (the
   dilated line mask is a superset of all ink).
4. **Digit selection** — in each box, connected components are filtered
   geometrically: components below the 60 px area floor, components spanning at
   least 85 % of a box dimension (grid-line bars and full-box bleed rings), and
   components that touch a box edge while filling less than 28 % of their
   bounding box (sparse bleed rings) are rejected. The largest survivor is the
   digit; no survivor means the cell is empty. Measured on the three samples,
   printed glyphs carry 77-449 ink px and span 0.42-0.81 of a box dimension
   (the thinnest is a `1` at 8x21 px, 77 px), while every surviving grid-line
   fragment tops out at 58 px, so the floor sits in the gap. Ink count is *not*
   used to classify a cell: line bleed inside an empty box overlaps the ink
   mass of the lightest printed digit.
5. **Digit matching** — the digit crop is downscaled (area-averaged) to a 40x40
   square frame and turned into a **signed distance field**: inside ink the
   distance to the nearest background, inside background the negative distance
   to the nearest ink, clipped to ±6 and mapped to 0..255. Every template is
   turned into the same field, so `matchTemplate` with `TM_CCOEFF_NORMED`
   compares shape *boundaries* rather than ink coverage: aspect ratio is
   discarded on both sides (a narrow `1` stays comparable with a wide serif
   template) and stroke weight does not have to match (a thin typewriter stroke
   scores with its thick serif twin). Binary mask matching ranks a fat `6`
   above the `5` it is supposed to be. The winner must clear `minScore` and lead
   the runner-up digit by `minMargin`.
6. **Validation** — the recognized givens are checked for duplicates in every
   row, column and 3x3 block.

Templates are **embedded as base64 bitmaps** in the built package (36 = 9
digits x 4 fonts: Liberation Serif, Liberation Sans, Noto Sans, Liberation
Mono — the typewriter face is what printed book digits use). The shipped runtime
contains no font files and no `opentype.js`; templates are generated at dev
time by `test/templates.dev.mjs`.

Each internal stage takes an optional params object, so the calibrated
thresholds (blur/threshold, grid filters, lattice and inset sizes, component
and match thresholds) can be re-tuned for other photo qualities without
changing code. See `DEFAULT_*_PARAMS` exported from `src/preprocess.ts`,
`src/grid.ts`, `src/cells.ts`, `src/recognize.ts`.

## Scope and limits

- **JPEG only.** PNG / BMP are not decoded (`opencv-bindings` ships no
  `imdecode`).
- **Printed digits only**, photographed straight on: the three samples are a
  low-contrast newspaper photo and two book pages, and the thresholds are
  calibrated for those. Handwriting is not supported (out of scope by design),
  and very skewed shots, small prints outside the 34-55 px cell range, and
  multi-puzzle pages are not supported.
- One Sudoku grid per image; the largest plausible square contour wins.
- No solver, no solution checking, no single-solution verification.
- Requires the printed grid lines: a puzzle drawn without visible lines
  (`GRID_NOT_FOUND`) cannot be segmented.

## Development

```
npm run build      # tsc -> dist/
npm run typecheck  # tsc --noEmit, includes tests
npm test           # vitest (65 tests)
```

The `test/*.test.ts` suite asserts the exact grids read off **all three** sample
images, all four error codes, template integrity, the lattice fit and box
geometry, the component filter rules (glyph kept, flush-printed glyph kept, thin
printed `1`/`7` kept, bleed bars/rings/specks rejected), and the synthetic cell
cases (line-only grids, each embedded template recognized as its own digit).

Calibration/dev tools are plain `.mjs` scripts that run the built `dist/` code
and are not part of `npm test`; they print ASCII renders and distributions:

| tool | usage |
|------|-------|
| `test/preprocess.dev.mjs` | `node test/preprocess.dev.mjs [blurKernel adaptBlockSize adaptC]` — ink count + ASCII render |
| `test/grid.dev.mjs` | grid candidates, corners, warped square render |
| `test/cells.dev.mjs` | `node test/cells.dev.mjs [image] [dilateSize lineWindow lineCoverageFrac refineWindow cellInset]` — lattice positions, box sizes, per-cell ink counts, density ASCII |
| `test/recognize.dev.mjs` | `node test/recognize.dev.mjs [image] [lineSpanFrac minFillDensity minComponentArea normSize minScore minMargin sdfClip]` — per-cell digit/score/margin grid, correct/wrong/missed/spurious vs ground truth (ground truth for all three samples built in), timing |
| `test/templates.dev.mjs` | `node test/templates.dev.mjs [height]` — regenerate embedded templates from `assets/fonts` (needs the `opentype.js` devDependency) |

## License

MIT — see [LICENSE](LICENSE).

Third-party notices:

- **jpeg-js** (BSD-3-Clause) is used for JPEG decoding.
- Template glyphs are rendered from **Liberation Serif / Liberation Sans /
  Liberation Mono** (SIL Open Font License 1.1, copyright (c) 2010 Google
  Corporation with Reserved Font Arimo, Tinos and Cousine; copyright (c) 2012
  Red Hat, Inc. with Reserved Font Name Liberation) and **Noto Sans Regular**
  (SIL Open Font License 1.1, copyright (c) 2016-2026 Google LLC, Reserved Font
  Name Noto). The full OFL text is in [assets/fonts/LICENSE](assets/fonts/LICENSE).
- **opencv-bindings** (ISC) provides the OpenCV 4.5.4 WASM runtime.

### jpeg-js license (BSD-3-Clause)

```
Copyright (c) 2014, Eugene Ware
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright
   notice, this list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright
   notice, this list of conditions and the following disclaimer in the
   documentation and/or other materials provided with the distribution.
3. Neither the name of Eugene Ware nor the names of its contributors
   may be used to endorse or promote products derived from this software
   without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY EUGENE WARE ''AS IS'' AND ANY
EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL EUGENE WARE BE LIABLE FOR
ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS
OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION)
HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT,
STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING
IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
POSSIBILITY OF SUCH DAMAGE.
```
