// redump.org's list of verified PlayStation 2 disc images (a "datfile": every disc's name, size and
// checksums). A rip whose size and SHA-1 match an entry is a perfect copy of that disc, and gets its
// name. The list is downloaded once and kept in STATE_DIR/redump; it's refreshed after 30 days.
//
// About a quarter of PS2 games came on CD, and redump keeps those as raw BIN/CUE images: 2352 bytes
// per sector, where ARM's ISO copy has only the 2048 bytes of data in each. Their checksums can never
// match ARM's copy, but their length can: the same number of sectors.
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { config } from './config'

/** A DVD game's .iso, or a CD game's single data track (.bin + .cue). size and sha1 are the .iso's or the .bin's. */
export type RedumpEntry = { name: string; media: 'dvd' | 'cd'; size: number; sha1: string; md5: string }

const ISO_SECTOR = 2048
const RAW_SECTOR = 2352
export type RedumpList = { version: string; entries: RedumpEntry[]; fetchedAt: number }

const MAX_AGE_MS = 30 * 24 * 60 * 60_000

const XML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const unescapeXml = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))
    return XML_ENTITIES[e.toLowerCase()] ?? m
  })

function attrs(tag: string) {
  const out: Record<string, string> = {}
  for (const m of tag.matchAll(/([a-z0-9_]+)="([^"]*)"/gi)) out[m[1].toLowerCase()] = unescapeXml(m[2])
  return out
}

/**
 * The discs in a redump datfile (Logiqx XML) that ARM can copy whole: DVD games (one .iso) and CD games
 * with a single data track (one .bin and its .cue). CD games with audio tracks (several .bin files) are
 * left out: ARM rips a CD with audio tracks as a music CD.
 */
export function parseDat(xml: string): { version: string; entries: RedumpEntry[] } {
  const version = unescapeXml(xml.match(/<version>([^<]*)<\/version>/)?.[1] ?? '')
  const entries: RedumpEntry[] = []
  for (const g of xml.matchAll(/<game\b([^>]*)>([\s\S]*?)<\/game>/g)) {
    const roms = [...g[2].matchAll(/<rom\b[^>]*\/?>/g)].map((r) => attrs(r[0]))
    const isos = roms.filter((r) => /\.iso$/i.test(r.name ?? ''))
    const bins = roms.filter((r) => /\.bin$/i.test(r.name ?? ''))
    const cues = roms.filter((r) => /\.cue$/i.test(r.name ?? ''))
    const [rom, media] =
      roms.length === 1 && isos.length === 1 ? [isos[0], 'dvd' as const] : roms.length === 2 && bins.length === 1 && cues.length === 1 ? [bins[0], 'cd' as const] : [null, null]
    if (!rom || !media) continue
    const size = Number(rom.size)
    if (!Number.isFinite(size) || !rom.sha1) continue
    const name = attrs(g[1]).name ?? rom.name.replace(/\.(iso|bin)$/i, '')
    entries.push({ name, media, size, sha1: rom.sha1.toLowerCase(), md5: (rom.md5 ?? '').toLowerCase() })
  }
  return { version, entries }
}

/** The first file whose name ends in `ext` from a zip archive (stored or deflated), as redump serves its datfiles. */
export function unzipFile(zip: Buffer, ext: string): Buffer {
  // The end-of-central-directory record is in the last 64 KiB (it ends with a comment of up to 65535 bytes)
  let eocd = -1
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('Not a zip file.')
  const count = zip.readUInt16LE(eocd + 10)
  let pos = zip.readUInt32LE(eocd + 16)
  for (let n = 0; n < count; n++) {
    if (zip.readUInt32LE(pos) !== 0x02014b50) throw new Error('Damaged zip file.')
    const method = zip.readUInt16LE(pos + 10)
    const compressed = zip.readUInt32LE(pos + 20)
    const nameLen = zip.readUInt16LE(pos + 28)
    const extraLen = zip.readUInt16LE(pos + 30)
    const commentLen = zip.readUInt16LE(pos + 32)
    const local = zip.readUInt32LE(pos + 42)
    const name = zip.toString('utf8', pos + 46, pos + 46 + nameLen)
    pos += 46 + nameLen + extraLen + commentLen
    if (!name.toLowerCase().endsWith(ext.toLowerCase())) continue
    if (zip.readUInt32LE(local) !== 0x04034b50) throw new Error('Damaged zip file.')
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
    const data = zip.subarray(start, start + compressed)
    if (method === 0) return Buffer.from(data)
    if (method === 8) return inflateRawSync(data)
    throw new Error(`Unsupported zip compression (method ${method}).`)
  }
  throw new Error(`No ${ext} file in the zip.`)
}

const cacheFile = () => path.join(config.stateDir, 'redump', 'ps2.dat')

let memo: RedumpList | null = null

async function download(): Promise<string> {
  const res = await fetch(config.redumpPs2Url, { signal: AbortSignal.timeout(60_000) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const body = Buffer.from(await res.arrayBuffer())
  // redump serves a zip; a plain .dat (from a mirror or REDUMP_PS2_DAT_URL) is used as it is
  const xml = body.readUInt32LE(0) === 0x04034b50 ? unzipFile(body, '.dat').toString('utf8') : body.toString('utf8')
  if (!parseDat(xml).entries.length) throw new Error('the download has no PlayStation 2 discs in it')
  const file = cacheFile()
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(`${file}.tmp`, xml)
  await fs.rename(`${file}.tmp`, file)
  return xml
}

/**
 * The PlayStation 2 list: from the copy in STATE_DIR, downloaded first if there's none or it's over 30 days
 * old. If the download fails, an old copy is still used; with no copy at all, this throws.
 */
export async function ps2List(): Promise<RedumpList> {
  const file = cacheFile()
  const st = await fs.stat(file).catch(() => null)
  if (memo && st && memo.fetchedAt === st.mtimeMs && Date.now() - st.mtimeMs < MAX_AGE_MS) return memo
  if (!st || Date.now() - st.mtimeMs >= MAX_AGE_MS) {
    try {
      const xml = await download()
      const fresh = await fs.stat(file)
      memo = { ...parseDat(xml), fetchedAt: fresh.mtimeMs }
      return memo
    } catch (e) {
      if (!st) throw new Error(`Couldn't download redump.org's PlayStation 2 list from ${config.redumpPs2Url} (${(e as Error).message}).`)
    }
  }
  if (memo && memo.fetchedAt === st.mtimeMs) return memo
  memo = { ...parseDat(await fs.readFile(file, 'utf8')), fetchedAt: st.mtimeMs }
  return memo
}

/** True when an ISO of `isoSize` bytes holds the same disc length as the entry (for a CD: as many sectors). */
export function sameLength(entry: RedumpEntry, isoSize: number) {
  if (entry.media === 'dvd') return entry.size === isoSize
  return isoSize % ISO_SECTOR === 0 && entry.size % RAW_SECTOR === 0 && isoSize / ISO_SECTOR === entry.size / RAW_SECTOR
}

/** Entries the same length as a rip: likely the same disc. Only a matching SHA-1 (DVD games only) proves it. */
export const sameSize = (list: RedumpList, isoSize: number) => list.entries.filter((e) => sameLength(e, isoSize))

/** The DVD entry whose size and SHA-1 both match, if any. A CD game's raw image never matches an ISO's checksum. */
export const exactMatch = (list: RedumpList, size: number, sha1: string) =>
  list.entries.find((e) => e.media === 'dvd' && e.size === size && e.sha1 === sha1.toLowerCase()) ?? null
