// Builds tiny ISO 9660 images and zip files for the game tests, byte by byte, so the tests need no
// disc images or outside programs.
import { deflateRawSync } from 'node:zlib'

const SECTOR = 2048

function dirRecord(name: Buffer, lba: number, size: number, dir: boolean) {
  const len = 33 + name.length + (name.length % 2 === 0 ? 1 : 0) // padded to an even length
  const r = Buffer.alloc(len)
  r[0] = len
  r.writeUInt32LE(lba, 2)
  r.writeUInt32BE(lba, 6)
  r.writeUInt32LE(size, 10)
  r.writeUInt32BE(size, 14)
  r[25] = dir ? 0x02 : 0
  r[32] = name.length
  name.copy(r, 33)
  return r
}

/**
 * An ISO 9660 image with these files in its root folder (names get ISO's ";1" version suffix).
 * `rootSectors` spreads the root listing over more sectors, to test listings longer than one.
 */
export function buildIso(files: Record<string, string | Buffer>, opts: { volumeId?: string; rootSectors?: number; padTo?: number } = {}) {
  const rootSectors = opts.rootSectors ?? 1
  const rootLba = 18
  let next = rootLba + rootSectors
  const placed = Object.entries(files).map(([name, data]) => {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data, 'latin1')
    const lba = next
    next += Math.max(1, Math.ceil(buf.length / SECTOR))
    return { name, buf, lba }
  })
  const image = Buffer.alloc(Math.max(next * SECTOR, opts.padTo ?? 0))
  // Primary volume descriptor, then the terminator
  const pvd = image.subarray(16 * SECTOR, 17 * SECTOR)
  pvd[0] = 1
  pvd.write('CD001', 1, 'latin1')
  pvd[6] = 1
  pvd.write((opts.volumeId ?? 'TEST').padEnd(32, ' '), 40, 'latin1')
  dirRecord(Buffer.from([0]), rootLba, rootSectors * SECTOR, true).copy(pvd, 156)
  const term = image.subarray(17 * SECTOR, 18 * SECTOR)
  term[0] = 255
  term.write('CD001', 1, 'latin1')
  // Root listing: ".", "..", then one record per file, each in the next sector if it doesn't fit
  const records = [
    dirRecord(Buffer.from([0]), rootLba, rootSectors * SECTOR, true),
    dirRecord(Buffer.from([1]), rootLba, rootSectors * SECTOR, true),
    ...placed.map((f) => dirRecord(Buffer.from(`${f.name};1`, 'latin1'), f.lba, f.buf.length, false)),
  ]
  let pos = rootLba * SECTOR
  const perSector = rootSectors > 1 ? Math.ceil(records.length / rootSectors) : records.length
  records.forEach((r, i) => {
    if (i > 0 && i % perSector === 0) pos = (Math.floor(pos / SECTOR) + 1) * SECTOR
    r.copy(image, pos)
    pos += r.length
  })
  for (const f of placed) f.buf.copy(image, f.lba * SECTOR)
  return image
}

/** A zip archive holding these files, deflated (or stored, with `store`). */
export function buildZip(files: Record<string, string>, store = false) {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text, 'utf8')
    const data = store ? raw : deflateRawSync(raw)
    const n = Buffer.from(name, 'utf8')
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(store ? 0 : 8, 8)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(n.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(store ? 0 : 8, 10)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(raw.length, 24)
    central.writeUInt16LE(n.length, 28)
    central.writeUInt32LE(offset, 42)
    locals.push(local, n, data)
    centrals.push(central, n)
    offset += 30 + n.length + data.length
  }
  const cd = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(Object.keys(files).length, 8)
  eocd.writeUInt16LE(Object.keys(files).length, 10)
  eocd.writeUInt32LE(cd.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, cd, eocd])
}

/** A PlayStation 2 SYSTEM.CNF, as found on a real disc. */
export const PS2_CNF = 'BOOT2 = cdrom0:\\SCUS_971.13;1\r\nVER = 1.00\r\nVMODE = NTSC\r\n'
/** A PlayStation SYSTEM.CNF. */
export const PS1_CNF = 'BOOT = cdrom:\\SCUS_944.26;1\r\nTCB = 4\r\nEVENT = 10\r\nSTACK = 801FFFF0\r\n'
