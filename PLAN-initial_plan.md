docs.opencv.org is bot-blocked (403), so that last check has to happen at runtime. Here's where things stand:

## Verification status

| Question                                                                 | Status                                                                                                                            |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| Package exists, ISC license, zero deps, 8.4 MB bundled `opencv.js 4.5.4` | ✅ Confirmed via npm registry metadata                                                                                            |
| Loads synchronously in Node (`require()` → ready `cv`, no async init)    | ✅ Confirmed — maintainer's own test does `require('../index')` then uses `cv.Mat`, `cv.dilate`, `getBuildInformation()` directly |
| `core` + `imgproc` (Mat, dilate, morphology) present                     | ✅ Confirmed by their passing test suite                                                                                          |
| `imgcodecs` (`imdecode`) present                                         | ⏳ Unverifiable offline — **this is exactly what the checkpoint settles**                                                         |

The checkpoint itself requires creating files (`package.json`) and installing the package, which I'm not allowed to do in Plan mode. So the agreed flow is:

## Execution plan (once in Act mode)

1. **Checkpoint (first, before anything else):** scaffold a minimal `package.json` + `tsconfig.json`, `npm install opencv-bindings@4.5.5 opentype.js typescript vitest`, then run a small script that `imdecode`s `sudokuTest.jpg` and prints `getBuildInformation()` + decoded dimensions. **I report the result and pause before writing any pipeline code** — per your instruction. If `imdecode` isn't available, I switch to the zero-dependency fallback (own baseline-JPEG decoder; everything else unchanged) and report that instead.
2. On confirmation: build the pipeline in the order decode/preprocess → grid detection (line dilation → largest contour → `minAreaRect` → `warpPerspective` to square) → cell extraction (ink ∩ ¬dilated-lines, empty-cell threshold) → digit templates (dev-time render from OFL Liberation/DejaVu fonts via `opentype.js` + small scanline rasterizer, embedded as assets) → `matchTemplate` classification with confidence margin → row/col/block duplicate validation → `parseSudokuImage` / `parseSudokuFile` + `SudokuPuzzle` + `SudokuParseError`.
3. Vitest suite (happy path on `sudokuTest.jpg` with the expected grid I read off the image, non-Sudoku image → `GRID_NOT_FOUND`, corrupted bytes → `IMAGE_DECODE_FAILED`, duplicate givens → `INVALID_GRID`), run build + tests live, fix until green.
4. README + final review; no git commit unless you ask.

Everything else (API shape, `0` = empty cell, duplicate validation, package name `sudoku-image-recognition`, Vitest + `tsc` tooling) is as outlined in my plan above.

Please **toggle to Act mode** and I'll start with the checkpoint and report back before writing the rest of the code.
