// Ambient types for `opencv-bindings` (CommonJS, ships no types).
// Only the surface the pipeline uses; keep in sync with runtime usage.

declare module 'opencv-bindings' {
  export interface Mat {
    rows: number;
    cols: number;
    /** Raw pixels, row-major. For CV_8UC1 this is one byte per pixel. */
    data: Uint8Array;
    channels(): number;
    /** Free the underlying buffer. Do not use the Mat after calling this. */
    delete(): void;
  }

  export interface MatVector {
    size(): number;
    /** Returns a Mat owned by the caller (safe to .delete()). */
    get(index: number): Mat;
    delete(): void;
  }

  export interface Size {
    width: number;
    height: number;
  }

  export interface RotatedRect {
    center: { x: number; y: number };
    size: { width: number; height: number };
    /** Degrees, in [0, 90). */
    angle: number;
  }

  export interface CvApi {
    CV_8UC1: number;
    CV_8UC3: number;
    CV_32SC2: number;
    CV_64FC1: number;
    RETR_EXTERNAL: number;
    CHAIN_APPROX_SIMPLE: number;
    INTER_LINEAR: number;
    /** Present in this build; the classic `ADAPTIVE_THRESH_GAUSSIAN_TYPE` name is absent. */
    ADAPTIVE_THRESH_GAUSSIAN_C: number;
    ADAPTIVE_THRESH_MEAN_C: number;
    THRESH_BINARY: number;
    THRESH_BINARY_INV: number;

    Mat: new (rows?: number, cols?: number, type?: number) => Mat;
    MatVector: new () => MatVector;
    Size: new (width: number, height: number) => Size;

    matFromArray(rows: number, cols: number, type: number, data: Uint8Array | number[]): Mat;
    GaussianBlur(src: Mat, dst: Mat, ksize: Size, sigmaX: number): void;
    adaptiveThreshold(
      src: Mat,
      dst: Mat,
      maxValue: number,
      adaptiveMethod: number,
      thresholdType: number,
      blockSize: number,
      C: number,
    ): void;
    dilate(src: Mat, dst: Mat, kernel: Mat): void;
    findContours(image: Mat, contours: MatVector, hierarchy: Mat, mode: number, method: number): void;
    minAreaRect(pts: Mat): RotatedRect;
    warpPerspective(src: Mat, dst: Mat, M: Mat, dsize: Size, flags?: number): void;
    countNonZero(src: Mat): number;
    imread(filename: string, flags?: number): Mat | null;
    getBuildInformation(): string;
  }

  const cv: CvApi;
  export default cv;
}
