/** Clockwise from top-left: x0 y0 x1 y1 x2 y2 x3 y3. */
export type Quad = [number, number, number, number, number, number, number, number]

export interface OcrRegion {
  text: string
  confidence: number
  /** Source pixels after EXIF orientation; for PDFs, page units at scale 1 with a top-left origin. */
  quad: Quad
}

export interface OcrPage {
  page: number
  width: number
  height: number
  /** Reading order. */
  regions: OcrRegion[]
}

export interface OcrTask {
  path: string
  ext: string
  /** PDF pages to read; omitted = every page without a text layer. */
  pages?: number[]
}

export interface OcrResult {
  pages: OcrPage[]
  pageCount: number
  /** PDFs read without an explicit page list: how many pages have a text layer. */
  textPages?: number
}

export interface RenderTask {
  path: string
  ext: string
  page?: number
  /** Clamped to 64..2600. */
  maxSide: number
}

export interface LayoutTask {
  path: string
}

/** Each page of a PDF in its own units, so a reader can lay them out before drawing any. */
export interface LayoutResult {
  pages: [width: number, height: number][]
}

export interface RenderResult {
  /** Base64 JPEG. */
  data: string
  width: number
  height: number
  /** Rendered pixels per source unit: quad × scale lands on the preview. */
  scale: number
}

export interface Rgba {
  data: Uint8Array | Uint8ClampedArray
  width: number
  height: number
}

/** Directories holding inference.onnx and inference.yml. */
export interface OcrModels {
  det: string
  rec: string
}
