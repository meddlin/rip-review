// Just enough of ISO 9660 to read a file from a disc image's root folder (a game disc's SYSTEM.CNF)
// and the volume name, without mounting it or any outside program. PlayStation 2 DVDs carry an
// ISO 9660 file system (next to UDF), and PlayStation CDs only that.
import { promises as fs } from 'node:fs'

const SECTOR = 2048
const MAX_ROOT = 1024 * 1024 // a root folder listing bigger than this isn't a real disc
const MAX_FILE = 64 * 1024 // and we only read small text files

export type IsoEntry = { name: string; lba: number; size: number; dir: boolean }

async function readAt(fh: fs.FileHandle, position: number, length: number) {
  const buf = Buffer.alloc(length)
  const { bytesRead } = await fh.read(buf, 0, length, position)
  return buf.subarray(0, bytesRead)
}

/** The primary volume descriptor's volume name and the root folder's entries. Null if it's not an ISO 9660 image. */
export async function readIsoRoot(file: string): Promise<{ volumeId: string; entries: IsoEntry[] } | null> {
  const fh = await fs.open(file, 'r')
  try {
    // Volume descriptors start at sector 16; the primary one is type 1, the list ends at type 255
    for (let sector = 16; sector < 32; sector++) {
      const vd = await readAt(fh, sector * SECTOR, SECTOR)
      if (vd.length < SECTOR || vd.toString('latin1', 1, 6) !== 'CD001') return null
      if (vd[0] === 255) return null
      if (vd[0] !== 1) continue
      const volumeId = vd.toString('latin1', 40, 72).trim()
      const root = vd.subarray(156, 156 + 34)
      const lba = root.readUInt32LE(2)
      const size = root.readUInt32LE(10)
      if (size > MAX_ROOT) return null
      const listing = await readAt(fh, lba * SECTOR, size)
      return { volumeId, entries: parseDirectory(listing) }
    }
    return null
  } finally {
    await fh.close()
  }
}

/** The records in a folder's listing. A record never crosses a sector; the rest of a sector after the last one is zeros. */
function parseDirectory(buf: Buffer): IsoEntry[] {
  const out: IsoEntry[] = []
  let pos = 0
  while (pos < buf.length) {
    const len = buf[pos]
    if (len === 0) {
      pos = (Math.floor(pos / SECTOR) + 1) * SECTOR
      continue
    }
    if (len < 34 || pos + len > buf.length) break
    const nameLen = buf[pos + 32]
    const raw = buf.subarray(pos + 33, pos + 33 + nameLen)
    // "." and ".." are a single 0 or 1 byte
    if (!(nameLen === 1 && raw[0] <= 1)) {
      out.push({
        name: raw.toString('latin1').replace(/;\d+$/, '').replace(/\.$/, ''),
        lba: buf.readUInt32LE(pos + 2),
        size: buf.readUInt32LE(pos + 10),
        dir: (buf[pos + 25] & 0x02) !== 0,
      })
    }
    pos += len
  }
  return out
}

/** A small file from an ISO image's root folder (name matched without case), or null if it has none. */
export async function readIsoFile(file: string, name: string): Promise<{ volumeId: string; data: Buffer } | null> {
  const root = await readIsoRoot(file)
  const entry = root?.entries.find((e) => !e.dir && e.name.toUpperCase() === name.toUpperCase())
  if (!root || !entry || entry.size > MAX_FILE) return null
  const fh = await fs.open(file, 'r')
  try {
    return { volumeId: root.volumeId, data: await readAt(fh, entry.lba * SECTOR, entry.size) }
  } finally {
    await fh.close()
  }
}
