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

  /** `minMaxLoc` result. Present in this build as a plain JS object. */
  export interface MinMaxLoc {
    minVal: number;
    maxVal: number;
    minLoc: Point;
    maxLoc: Point;
  }

  export interface Point {
    x: number;
    y: number;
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
    CV_32SC1: number;
    CV_32SC2: number;
    CV_32FC1: number;
    CV_64FC1: number;
    RETR_EXTERNAL: number;
    CHAIN_APPROX_SIMPLE: number;
    INTER_NEAREST: number;
    INTER_LINEAR: number;
    INTER_AREA: number;
    /** NOTE: this build's constant values are NOT the classic OpenCV numbers. */
    TM_CCOEFF_NORMED: number;
    MORPH_OPEN: number;
    MORPH_RECT: number;
    /** Present in this build; the classic `ADAPTIVE_THRESH_GAUSSIAN_TYPE` name is absent. */
    ADAPTIVE_THRESH_GAUSSIAN_C: number;
    ADAPTIVE_THRESH_MEAN_C: number;
    THRESH_BINARY: number;
    THRESH_BINARY_INV: number;
    /** Also NOT classic: classic DIST_L2 is 1, this build's is 2. */
    DIST_L2: number;
    /** Classic DIST_MASK_PRECISE is 3, this build's is 0. */
    DIST_MASK_PRECISE: number;

    Mat: new (rows?: number, cols?: number, type?: number) => Mat;
    MatVector: new () => MatVector;
    Size: new (width: number, height: number) => Size;

    matFromArray(rows: number, cols: number, type: number, data: Uint8Array | number[]): Mat;
    GaussianBlur(src: Mat, dst: Mat, ksize: Size, sigmaX: number): void;
    getStructuringElement(shape: number, ksize: Size): Mat;
    morphologyEx(src: Mat, dst: Mat, op: number, kernel: Mat): void;
    /** 4-arg + connectivity shape; returns the number of labels (incl. background label 0). */
    connectedComponentsWithStats(
      src: Mat,
      labels: Mat,
      stats: Mat,
      centroids: Mat,
      connectivity?: number,
    ): number;
    resize(src: Mat, dst: Mat, dsize: Size, fx?: number, fy?: number, interpolation?: number): void;
    /** `result` is CV_32FC1 (its `data` is a byte view of floats; read scores via minMaxLoc). */
    matchTemplate(src: Mat, template: Mat, result: Mat, method: number): void;
    minMaxLoc(src: Mat): MinMaxLoc;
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
    bitwise_not(src: Mat, dst: Mat): void;
    /**
     * Per-pixel distance to the nearest zero pixel of `src` (so non-zero pixels get
     * positive values, zero pixels get 0). `dst` is CV_32FC1; read it with a
     * Float32Array view over `dst.data.buffer`.
     */
    distanceTransform(src: Mat, dst: Mat, distType: number, maskSize: number): void;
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
