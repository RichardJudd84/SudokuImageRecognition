// Shared OpenCV loader for the whole pipeline.
//
// opencv-bindings is CommonJS and attaches its `cv` API to module.exports
// *asynchronously* (see PLAN.md, Stage 0 checkpoint). The correct pattern is to
// grab the module and poll for readiness - DO NOT `await` the module itself
// (it is thenable-ish and never settles).
//
// Two load constraints, both verified empirically (see PLAN.md, Stage 1):
// 1. The module must be obtained with `createRequire` (plain CJS `require`);
//    a static ESM import of it is not usable here.
// 2. Readiness must be polled with a top-level `await` at module scope.
//    Wrapping the poll in an `async function` and awaiting THAT call from top
//    level makes Node spin synchronously (100% CPU, readiness never observed,
//    30 s timeout never reached) for this package.
//
// We load once at module scope (top-level await) so every downstream module
// gets a synchronously-ready `cv`.

import { createRequire } from 'node:module';
import type { CvApi, Mat, RotatedRect } from 'opencv-bindings';

const requireModule = createRequire(import.meta.url);
const opencv: any = requireModule('opencv-bindings');

const READY_TIMEOUT_MS = 30_000;
const POLL_MS = 25;
const startedAt = Date.now();
while (typeof opencv.getBuildInformation !== 'function') {
  if (Date.now() - startedAt > READY_TIMEOUT_MS) {
    throw new Error('opencv-bindings did not become ready within ' + READY_TIMEOUT_MS + ' ms');
  }
  await new Promise((resolve) => setTimeout(resolve, POLL_MS));
}

export const cv: CvApi = opencv;

/** Build a CV_8UC1 (single-channel 8-bit) Mat from a raw byte buffer. */
export function matFromBytes(rows: number, cols: number, data: Uint8Array): Mat {
  return cv.matFromArray(rows, cols, cv.CV_8UC1, data);
}

export type { Mat, RotatedRect };
