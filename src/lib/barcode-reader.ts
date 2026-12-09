// Reading disc barcodes from the camera in the browser, with zxing-cpp compiled to WebAssembly (zxing-wasm).
// Browser only, and loaded only when the Tracker page's Scan mode is opened. The .wasm file is served by
// the app itself (Vite bundles it), never fetched from a CDN, so scanning works without internet access.
import { prepareZXingModule, readBarcodes, type ReaderOptions } from 'zxing-wasm/reader'
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url'
import { upcEToUpcA } from './barcode'

// One object, so warmUp's call is seen as the same settings and doesn't load the reader a second time
const overrides = { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path) }
prepareZXingModule({ overrides })

// EAN/UPC covers the barcodes on disc cases: UPC-A in North America, EAN-13 elsewhere
const BASE: ReaderOptions = { formats: ['EANUPC'], tryHarder: true, tryRotate: true, tryInvert: false }

/** The barcode's digits, with a UPC-E written out as its UPC-A (the form the catalogues use). */
function digits(text: string, format: string) {
  if (format === 'UPCE') return upcEToUpcA(text) ?? text
  return text
}

/** Load the reader now (it's about 1 MB), so the first scan doesn't wait for it. */
export async function warmUp() {
  await prepareZXingModule({ overrides, fireImmediately: true })
}

/**
 * Every disc barcode in a photo. Large photos are scaled down first: a phone photo is 12 megapixels or
 * more, which is slow to search and not needed to read a barcode that fills part of the frame.
 */
export async function readPhoto(file: Blob): Promise<string[]> {
  const bitmap = await createImageBitmap(file)
  try {
    const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height))
    const width = Math.round(bitmap.width * scale)
    const height = Math.round(bitmap.height * scale)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) throw new Error("This browser can't read the photo.")
    ctx.drawImage(bitmap, 0, 0, width, height)
    const results = await readBarcodes(ctx.getImageData(0, 0, width, height), { ...BASE, maxNumberOfSymbols: 20, tryDownscale: true })
    return [...new Set(results.filter((r) => r.isValid).map((r) => digits(r.text, r.format)))]
  } finally {
    bitmap.close()
  }
}

/**
 * The barcode in the middle of a video frame, if there is one. Only the band across the middle (where the
 * page's guide box is) is searched, which keeps each try quick enough to run several times a second.
 */
export async function readFrame(video: HTMLVideoElement, canvas: HTMLCanvasElement): Promise<string | null> {
  const vw = video.videoWidth
  const vh = video.videoHeight
  if (!vw || !vh) return null
  // The same box as the guide drawn over the video (.camera .guide in styles.css)
  const sw = Math.round(vw * 0.9)
  const sh = Math.round(vh * 0.5)
  const scale = Math.min(1, 1280 / sw)
  canvas.width = Math.round(sw * scale)
  canvas.height = Math.round(sh * scale)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  ctx.drawImage(video, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, canvas.width, canvas.height)
  const [result] = await readBarcodes(ctx.getImageData(0, 0, canvas.width, canvas.height), { ...BASE, maxNumberOfSymbols: 1 })
  return result?.isValid ? digits(result.text, result.format) : null
}
