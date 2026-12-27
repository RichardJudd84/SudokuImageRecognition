# sudoku-image-recognition

Recognize a printed Sudoku puzzle from a photo and return it as structured
data: a 9x9 grid of digits (0 = empty cell), the clue count, the number of
cells whose ink matched no template, and the per-cell confidence behind every
read. Synchronous, bytes-in / puzzle-out, and it throws `SudokuParseError`
only when it cannot read the image at all — a weak or contradictory read is
returned as data for the caller to flag, not an exception. Pure JavaScript —
no WASM, no font files, no network, no Web Worker — so it runs in the browser
as one lazy chunk and in Node the same way.

```js
import { parseSudokuFile } from 'sudoku-image-recognition';

const puzzle = parseSudokuFile('puzzle.jpg');
console.log(puzzle.grid);          // 9 rows x 9 columns, 0 = empty cell
console.log(puzzle.clues);         // number of printed givens
console.log(puzzle.unrecognized);  // cells with ink that no template matched
console.log(puzzle.recognitions);  // per-cell score / margin / runnerUp / area
```

In a browser, import the Node-free entry point (no `node:fs`), and dynamic
`import()` keeps the pipeline out of the initial bundle:

```ts
const { parseSudokuImage } = await import('sudoku-image-recognition/browser');
const puzzle = parseSudokuImage(new Uint8Array(await file.arrayBuffer()));
```

For the sample puzzle in this repo (`test/fixtures/sample-1.jpg`, a newspaper photo):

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

A second repo sample (`test/fixtures/sample-2.jpg`, a page from a printed book, thinner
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

A third repo sample (`test/fixtures/sample-3.jpg`, a book page photographed at 1448x2573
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

Two phone-photo samples (`test/fixtures/sample-4.jpg`, `test/fixtures/sample-5.jpg`) round out the
acceptance set: a skewed, unevenly lit puzzle printed on a patterned cover, and
a curved page whose row spacing drifts 43→52 px across the square. They drive
the grid-detection kernel fallback, the non-uniform chain fit, and the
confidence gates: sample-5 parses to its exact 24-clue grid, and sample-4
reads 23 of 24 clues — its 24th (r4c6, a `6` fused with a glare slash) is
reported empty + `unrecognized` rather than as a wrong digit.

## Install

```
npm install sudoku-image-recognition
```

Node >= 20, ESM only (`"type": "module"`), and the shipped runtime is
dependency-free apart from `jpeg-js`: no WASM, no font files, no network. There
are no promises anywhere in the public surface — every API is synchronous, so
dynamic `import()` is all you need to keep the pipeline out of an app's initial
bundle.

Measured in a fresh Node process (one parse, desktop CPU; timings from
`test/recognize.dev.mjs`):

| sample | pixels | preprocess + grid + cells | digit matching | total |
|--------|--------|---------------------------|----------------|-------|
| `sample-1.jpg` | 481x640 | 256 ms | 42 ms | ~300 ms |
| `sample-2.jpg` | 1500x2000 | 875 ms | 41 ms | ~920 ms |
| `sample-3.jpg` | 1448x2573 | 1196 ms | 66 ms | ~1260 ms |

Digit matching is 3-5 % of the total; the cost is the full-image work (decode,
blur, threshold, warp, connected components), so it scales with the decoded
pixels, not with the number of digits. Expect a few times these numbers on a
phone, which is why the app that uses it shows a busy indicator and runs the
parse behind a dynamic import.

## API

```ts
function parseSudokuImage(bytes: Uint8Array): SudokuPuzzle;  // browser-safe entry
function parseSudokuFile(path: string): SudokuPuzzle;        // Node only (uses node:fs)
```

- `parseSudokuImage` — parse JPEG bytes. Accepts a `Buffer` too. This is the
  entry point for browsers (`sudoku-image-recognition/browser`); it applies the
  image's EXIF `Orientation` before grid detection, so a photo stored in its
  sensor orientation is read in its display orientation.
- `parseSudokuFile` — read the file at `path` and parse it. Node only.

The stage functions are exported from the package root (`preprocessImage`,
`detectGrid`, `extractCells`, `recognizeDigits`) for calibration work; each
takes a plain `{ width, height, ... }` object and an optional params object, and
`src/img.ts` exports the primitives (planes, blur, threshold, components, warp,
distance transform, template score) so a stage can be re-implemented without
touching the rest.

```ts
interface SudokuPuzzle {
  grid: number[][];        // 9 rows x 9 columns, 0 = empty cell
  clues: number;           // number of non-zero givens
  unrecognized: number;    // cells with ink that no template matched
  recognitions: CellRecognition[];  // the 81 per-cell reads behind `grid`,
                                    // row-major: digit, score, margin,
                                    // runnerUp, componentArea
}
```

The result is plain JS, so it is cloneable, serializable and nothing needs
cleaning up.

### Errors

Every failure throws `SudokuParseError` (exported), with a stable `code`:

| code | meaning |
|------|---------|
| `IMAGE_DECODE_FAILED` | bytes are not a decodable JPEG |
| `GRID_NOT_FOUND` | no 9x9 grid in the image (or no chain of 10 line positions fits the ink) |

The parser throws only when the image itself cannot be read: no decodable
bytes, no grid. Everything a photo can get *wrong* is returned as data, not
an exception — a weak digit match reads as empty (0) and is counted in
`puzzle.unrecognized`, and a repeated digit in a row, column or 3x3 block is
returned as-is, because one bad cell must not throw away the other 80. The
score and margin floors in `RecognizeParams` are calibrated against the
acceptance set (the three calibration samples plus three skewed, glare-lit
phone photos); a match below them keeps its `score`, `margin` and `runnerUp`
in `recognitions`, so confidence is inspectable per cell — a caller can flag
the reads it is not sure about (a near-tie between two digits, a score near
the floor) and have the user confirm or correct them, instead of taking the
grid at face value or rejecting the photo.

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

## How it works

1. **Decode + ink mask** — JPEG decode (`jpeg-js`) -> EXIF orientation applied
   to the planes -> manual BT.601 luma grayscale -> Gaussian blur (binomial
   kernel, reflect border) -> integral-image window mean threshold
   (`ink = src > mean - C`), so dark ink becomes 255.
2. **Grid detection** — dilate the ink (constant border), take 4-connected
   components, keep the largest (the 10 grid lines are one component), compute
   its convex hull (Andrew monotone chain) and the hull's `minAreaRect`
   (rotating calipers), filter candidates by aspect and area fraction, and warp
   the outer square to a canonical 441x441 square (49 px per cell) with the
   OpenCV fixed-point `warpPerspective` inverse-affine mapping. If no candidate
   survives the configured dilation (a busy background — e.g. a puzzle printed
   on a patterned cover — can fuse the grid with nearby decoration into one
   failing component), the scan retries with progressively smaller kernels (3,
   then 1): less dilation separates touching shapes. The retries only run when
   the default found nothing, so photos that already work are unaffected.
3. **Cell extraction** — fit the 10 horizontal and 10 vertical line positions
   as a **dynamic program over non-uniform chains**: positions with gaps in
   `s/13..s/8`, each position's ±window band carrying enough dilated ink
   coverage, scored by coverage x straightness (the longest unbroken ink run in
   the band — a real line runs the square's width in one piece, a row of
   aligned digits or a caption band does not), with consecutive gaps required
   to differ by at most `gapTol` px so spacing jumps cannot be assembled into a
   chain. A uniform-lattice fit cannot handle a curved page (sample-5.jpg
   drifts its row spacing 43→52 px across the square) or a component inflated
   by fused decoration (sample-4.jpg), both of which the DP handles; the
   straightness and gap-regularity signals keep it off digit stacks and
   captions that merely look like lines in coverage. Each of the 81 cell boxes
   is then clipped geometrically between adjacent positions, inset 1 px. Cell
   ink is the box content, never `ink AND NOT(lines)` (the dilated line mask is
   a superset of all ink).
4. **Digit selection** — in each box, 8-connected components are filtered
   geometrically: components below the 50 px area floor, components whose
   narrowest bbox dimension is under 6 px (thin grid-line fragments - the
   printed `1`s are at least 7 px thick), components spanning at least 85 % of
   a box dimension (grid-line bars and full-box bleed rings), and components
   that touch a box edge while filling less than 28 % of their bounding box
   (sparse bleed rings) are rejected. The largest survivor is the digit; no
   survivor means the cell is empty. 8-connectivity is the default:
   a sparse ink mask can break a thin glyph stroke into 4-connected fragments
   that the area floor then drops or the largest-fragment rule splits (measured:
   sample-4.jpg r2c2 `3`, its two bowls split 61/78 px under 4-conn and read
   as `4`; 8-conn rejoins them into one component that reads `3`). Measured on
   the samples (`test/bleed.dev.mjs`): accepted glyphs carry 57-415 ink px and
   span 0.42-0.81 of a box dimension (the thinnest are sample-6's
   printed `1`s, 57-59 px); the area floor (50 px) is a **noise gate** for
   sub-floor specks (1-26 px), while the grid-line bleed inside empty boxes
   reaches 359 px and is killed by the span and density rules (accepted glyphs
   fill 34-64 % of their bbox, edge-attached bleed that survives the span rule
   fills 6-31 %); solid line-fragment bars reach 58 px of ink but are at most
   5 px thick (the worst is a 5x23 bar) and die on the stroke floor (6 px).
   Ink count is *not* used to classify a cell: line bleed inside an empty box
   overlaps the ink mass of the lightest printed digit.
5. **Digit matching** — the digit crop is downscaled (area-averaged) to a 40x40
   square frame and turned into a **signed distance field**: inside ink the
   distance to the nearest background, inside background the negative distance
   to the nearest ink, clipped to ±6 and mapped to 0..255. Every template is
   turned into the same field, and the score is zero-mean normalized
   cross-correlation over the aligned 40x40 frames (`nccNormed`, the
   `TM_CCOEFF_NORMED` value at the single alignment position), so matching compares
   shape *boundaries* rather than ink coverage: aspect ratio is discarded on both
   sides (a narrow `1` stays comparable with a wide serif template) and stroke
   weight does not have to match (a thin typewriter stroke scores with its
   thick serif twin). Binary mask matching ranks a fat `6` above the `5` it is
   supposed to be. The winner is the best score over all 36 templates, and its
   lead over the runner-up is the margin. A component that does not clear the
   `minScore` (0.40) / `minMargin` (0.005) gates reads as **empty and
   unrecognized** rather than as a wrong digit: absolute scores degrade under
   glare even for correct digits (a glare-washed `4` measures 0.456), while the
   margin measures identity certainty — the one cell the gates reject across
   the acceptance set is a glare-fused blob that is half an `8` and half a `6`
   (0.346 over 0.344). A wrong readonly clue is the worst failure mode for a
   puzzle; an empty cell the user is told to check is not.
6. **Confidence, not validation** — every cell's winning `score`, its `margin`
   over the runner-up digit and the runner-up itself are returned in
   `recognitions`, so the caller can flag the reads it is not sure about. The
   package deliberately does **not** check whether the givens repeat in a row,
   column or 3x3 block: sudoku validity is the app's concern, not the
   recognizer's, and a duplicate in a scan is almost certainly one misread
   cell — `recognitions` shows which read is the weak one, and rejecting the
   whole photo over it would throw away the other 80.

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

- **JPEG only.** PNG / BMP are not decoded — `jpeg-js` decodes JPEG.
- **Printed digits only**: the acceptance set is a low-contrast newspaper
  photo, two book pages, and two phone photos with page skew and glare
  (sample-4/5.jpg); the shipped preprocess params (`blurKernel` 3,
  `adaptBlockSize` 23, `adaptC` 13) are calibrated for those. Handwriting is
  not supported (out of scope by design), and very skewed shots, small prints
  outside the 34-55 px cell range, and multi-puzzle pages are not supported.
  A digit the glare destroys outright (sample-4.jpg r4c6) reads as empty +
  `unrecognized` rather than as a wrong digit — the user fixes it by hand.
- **EXIF orientation** is read from `APP1` and applied to the planes; a JPEG
  with no orientation tag is treated as upright. A photo rotated by more than a
  few degrees off-axis is not deskewed: the grid is detected by a rotated rect,
  so a *rotated* square is accepted, and the glyphs come out rotated — which
  reads as a plausible grid with wrong digits, not as an error.
- One Sudoku grid per image; the largest ink component's rotated rectangle wins.
- No solver, no solution checking, no single-solution verification.
- Requires the printed grid lines: a puzzle drawn without visible lines
  (`GRID_NOT_FOUND`) cannot be segmented.

## Development

```
npm run build      # tsc -> dist/
npm run typecheck  # tsc --noEmit, includes tests
npm test           # vitest (9 test files, 81 tests)
```

The `test/*.test.ts` suite asserts the exact grids read off **all three** sample
images, the parse error codes plus `unrecognized` counting and the per-cell
`recognitions`, template integrity,
the lattice fit and box geometry, the component filter rules (glyph kept,
flush-printed glyph kept, thin printed `1`/`7` kept, bleed bars/rings/specks
rejected), the synthetic cell cases (line-only grids, each embedded template
recognized as its own digit), the EXIF orientation tag (tag parsing in both
byte orders, all 8 transforms, their composition, and a rotated photo parsing to
the printed grid), and **browser portability**: `test/portability.test.ts` walks
the module graph reachable from `dist/parse.js` and fails if any module in it
imports a Node built-in, imports anything other than a relative module or
`jpeg-js`, or uses `require`, `__dirname`, `process`, or `Buffer`. Base64
template data is decoded with `atob` for this reason — `Buffer` is undefined in
a browser tab, while every jsdom test passes.

Calibration/dev tools are plain `.mjs` / `.cjs` scripts that run the built `dist/`
code and are not part of `npm test`; they print ASCII renders and distributions:

| tool | usage |
|------|-------|
| `test/preprocess.dev.mjs` | `node test/preprocess.dev.mjs [blurKernel adaptBlockSize adaptC]` — ink count + ASCII render |
| `test/grid.dev.mjs` | grid candidates, corners, warped square render |
| `test/cells.dev.mjs` | `node test/cells.dev.mjs [image] [dilateSize lineWindow lineCoverageFrac refineWindow cellInset]` — lattice positions, box sizes, per-cell ink counts, density ASCII |
| `test/recognize.dev.mjs` | `node test/recognize.dev.mjs [image] [lineSpanFrac minFillDensity minComponentArea normSize minScore minMargin sdfClip]` — per-cell digit/score/margin grid, correct/wrong/missed/spurious vs ground truth (ground truth for all six acceptance photos built in), timing |
| `test/templates.dev.mjs` | `node test/templates.dev.mjs [height]` — regenerate embedded templates from `assets/fonts` (needs the `opentype.js` devDependency) |
| `test/pipeline.dev.mjs` | the whole pure-JS pipeline against the OpenCV oracle **and** the ground truth, for all three samples |
| `test/parity.dev.mjs` | primitive-by-primitive parity with the oracle: blur, dilate, gray, warp (gray/ink/dilated + rebinarized), 4-connectivity components, convex hull + `minAreaRect` + corners, `resizeArea`, `distanceTransformL2`, `nccNormed` over all 36 templates |
| `test/oracle.dev.cjs` | extracts the OpenCV-era sources from git HEAD into `oracle/` and builds them to `oracle/dist` — the reference the parity harnesses run against |
| `test/bleed.dev.mjs` | component-filter gap: accepted areas / densities / spans per sample, and the edge-touching components rejected by `lineSpanFrac` / `minFillDensity` |
| `test/anchors.dev.mjs` | prints the numbers the test suite asserts (per-cell clue/empty ink, accepted areas, winning digit and runner-up) |
| `test/exif.dev.cjs` | runs the pipeline on a rotated sensor plane: what a `Orientation 6` photo reads as before and after orientation |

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
