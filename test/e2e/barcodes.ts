// Pictures of disc barcodes for the browser tests, made with zxing-wasm's writer: PNG "photos" for the
// photo buttons, and a Y4M video Chromium plays as a fake camera (--use-file-for-fake-video-capture).
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { crc32, deflateSync } from 'node:zlib'
import { prepareZXingModule, writeBarcode } from 'zxing-wasm/writer'

const require = createRequire(import.meta.url)
prepareZXingModule({ overrides: { wasmBinary: readFileSync(require.resolve('zxing-wasm/writer/zxing_writer.wasm')).buffer as ArrayBuffer } })

/** A grey image, one byte a pixel: 0 black, 255 white. */
type Gray = { width: number; height: number; data: Uint8Array }

const blank = (width: number, height: number): Gray => ({ width, height, data: new Uint8Array(width * height).fill(255) })

/** Draw a UPC-A barcode into `img` with its top left corner at x, y, each module `scale` pixels. */
async function drawBarcode(img: Gray, code: string, x: number, y: number, scale: number) {
  const { symbol, error } = await writeBarcode(code, { format: 'UPCA' })
  if (error) throw new Error(`Couldn't draw ${code}: ${error}`)
  // The writer's symbol has one byte per module, 0 for a bar
  for (let row = 0; row < symbol.height * scale; row++)
    for (let col = 0; col < symbol.width * scale; col++) {
      const v = symbol.data[Math.floor(row / scale) * symbol.width + Math.floor(col / scale)]
      img.data[(y + row) * img.width + x + col] = v
    }
}

function png({ width, height, data }: Gray) {
  const chunk = (type: string, body: Buffer) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(body.length)
    const typed = Buffer.concat([Buffer.from(type, 'ascii'), body])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(typed))
    return Buffer.concat([len, typed, crc])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8 // bits per sample
  header[9] = 0 // greyscale
  const rows = Buffer.alloc((width + 1) * height)
  for (let y = 0; y < height; y++) Buffer.from(data.subarray(y * width, (y + 1) * width)).copy(rows, y * (width + 1) + 1)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}

/** One frame of 4:2:0 video, repeated by Chromium for as long as the camera runs. */
function y4m({ width, height, data }: Gray) {
  const luma = Buffer.from(data.map((v) => (v ? 235 : 16)))
  const chroma = Buffer.alloc((width / 2) * (height / 2) * 2, 128)
  return Buffer.concat([Buffer.from(`YUV4MPEG2 W${width} H${height} F30:1 Ip A1:1 C420jpeg\nFRAME\n`), luma, chroma])
}

/** A "photo" of several cases' barcodes, one above the other. */
export async function photoOf(codes: string[]) {
  const img = blank(600, 120 + codes.length * 260)
  for (const [i, code] of codes.entries()) await drawBarcode(img, code, 110, 80 + i * 260, 4)
  return png(img)
}

/** A photo with no barcode in it. */
export const photoOfNothing = () => png(blank(400, 300))

/** A camera pointed at one case's barcode. */
export async function cameraOn(code: string) {
  const img = blank(640, 480)
  await drawBarcode(img, code, (640 - 95 * 4) / 2, (480 - 55 * 4) / 2, 4)
  return y4m(img)
}
