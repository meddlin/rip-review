// Game discs in staging. ARM has no idea what a game is: a PlayStation 2 DVD has no VIDEO_TS folder,
// so ARM calls it a data disc and copies it whole with dd, to completed/unidentified/<LABEL>/<LABEL>.iso.
// That copy is a complete PS2 image. Here such a folder is recognised by the SYSTEM.CNF on the disc,
// checked against redump.org's list, and filed in the games library on the NAS.
import { createHash } from 'node:crypto'
import { createReadStream, promises as fs } from 'node:fs'
import path from 'node:path'
import { gameFileName, parseSystemCnf, PLATFORM_FOLDER, type Platform, type SystemCnf } from '../lib/ps2'
import { config } from './config'
import { readIsoFile } from './iso9660'
import { isSettled, scanFolder, type Activity, type RipKind } from './staging'
import { assertInside, fromId, naturalCompare, toId } from './util'

export type GameDisc = SystemCnf & { volumeId: string }

export type GameRip = Activity & {
  id: string // base64url of "<kind>/<folder>" under the completed folder, like a video rip's
  kind: RipKind
  folder: string
  name: string
  iso: string // the image's file name in the folder
  isoSize: number
  platform: Platform
  serial: string | null
  settled: boolean
  modified: number
}

// Reading SYSTEM.CNF is quick, but the queue asks every few seconds: remember the answer per file version
const discCache = new Map<string, { key: string; disc: GameDisc | null }>()

/** What a disc image is, from its SYSTEM.CNF: a PS2 or PS1 game, or null for anything else. */
export async function gameDisc(iso: string): Promise<GameDisc | null> {
  const st = await fs.stat(iso).catch(() => null)
  if (!st) return null
  const key = `${st.size}:${st.mtimeMs}`
  const hit = discCache.get(iso)
  if (hit?.key === key) return hit.disc
  let disc: GameDisc | null = null
  try {
    const file = await readIsoFile(iso, 'SYSTEM.CNF')
    const cnf = file && parseSystemCnf(file.data.toString('latin1'))
    if (file && cnf) disc = { ...cnf, volumeId: file.volumeId }
  } catch {}
  discCache.set(iso, { key, disc })
  return disc
}

/** The game image in a staging folder: the first .iso directly in it that is a PlayStation disc. */
export async function findGameIso(folder: string): Promise<{ iso: string; disc: GameDisc } | null> {
  let names: string[] = []
  try {
    names = (await fs.readdir(folder)).filter((n) => /\.iso$/i.test(n) && !n.startsWith('.')).sort(naturalCompare)
  } catch {
    return null
  }
  for (const n of names) {
    const disc = await gameDisc(path.join(folder, n))
    if (disc) return { iso: n, disc }
  }
  return null
}

/** Game rips waiting in staging. ARM files them under unidentified/, but they're looked for in every kind's folder. */
export async function listGameRips(): Promise<GameRip[]> {
  const out: GameRip[] = []
  for (const kind of ['movies', 'tv', 'unidentified'] as RipKind[]) {
    const base = path.join(config.completed, kind)
    let entries: import('node:fs').Dirent[] = []
    try {
      entries = await fs.readdir(base, { withFileTypes: true })
    } catch {
      continue
    }
    for (const e of entries.filter((x) => x.isDirectory() && !x.name.startsWith('.')).sort((a, b) => naturalCompare(a.name, b.name))) {
      const folder = path.join(base, e.name)
      const found = await findGameIso(folder)
      if (!found) continue
      const { modified, activity } = await scanFolder(folder)
      const isoSize = (await fs.stat(path.join(folder, found.iso)).catch(() => null))?.size ?? 0
      out.push({
        ...activity,
        id: toId(`${kind}/${e.name}`),
        kind,
        folder,
        name: e.name,
        iso: found.iso,
        isoSize,
        platform: found.disc.platform,
        serial: found.disc.serial,
        settled: isSettled(modified),
        modified,
      })
    }
  }
  return out
}

/** A game rip by its id: the staging folder, its image and what the disc is. Throws if it isn't one. */
export async function gameSource(id: string) {
  const folder = fromId(config.completed, id)
  const kind = path.relative(config.completed, folder).split(path.sep)[0] as RipKind
  if (!['movies', 'tv', 'unidentified'].includes(kind) || path.dirname(folder) !== path.join(config.completed, kind)) throw new Error('Unknown rip')
  const found = await findGameIso(folder)
  if (!found) throw new Error('This game rip is no longer in staging.')
  return { folder, kind, iso: path.join(folder, found.iso), disc: found.disc }
}

// ------------------------------------------------------------- checksums --
// SHA-1 of a whole image, kept per file version for as long as the app runs (reading 4-8 GB takes a while)

const hashes = new Map<string, { key: string; sha1: string }>()

export async function knownSha1(iso: string): Promise<string | null> {
  const st = await fs.stat(iso).catch(() => null)
  const hit = hashes.get(iso)
  return st && hit?.key === `${st.size}:${st.mtimeMs}` ? hit.sha1 : null
}

/** Read the whole image once for its SHA-1, reporting 0-1 as it goes. */
export async function hashIso(iso: string, onProgress: (fraction: number, bytes: number) => void = () => {}): Promise<string> {
  const st = await fs.stat(iso)
  const hash = createHash('sha1')
  let done = 0
  let last = 0
  for await (const chunk of createReadStream(iso, { highWaterMark: 4 * 1024 * 1024 })) {
    hash.update(chunk as Buffer)
    done += (chunk as Buffer).length
    if (Date.now() - last > 500) {
      last = Date.now()
      onProgress(st.size ? done / st.size : 1, done)
    }
  }
  const after = await fs.stat(iso)
  if (after.size !== st.size || after.mtimeMs !== st.mtimeMs) throw new Error(`${path.basename(iso)} changed while it was being read.`)
  const sha1 = hash.digest('hex')
  hashes.set(iso, { key: `${st.size}:${st.mtimeMs}`, sha1 })
  return sha1
}

// ---------------------------------------------------------------- filing --

/** Where a game is filed: GAMES_DIR/<platform>/<name>.iso. Throws for an empty name. */
export function gameDest(platform: Platform, name: string) {
  const file = gameFileName(name)
  if (!file) throw new Error('Enter a name for the game.')
  const root = path.join(config.gamesDir, PLATFORM_FOLDER[platform])
  const dest = path.join(root, `${file}.iso`)
  assertInside(config.gamesDir, dest)
  return { root, dest, rel: path.relative(config.gamesDir, dest).split(path.sep).join('/') }
}
