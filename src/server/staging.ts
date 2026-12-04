// What is waiting in staging on the VM.
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { AUDIO_EXT, VIDEO_EXT } from '../lib/media'
import { config } from './config'
import { probe } from './probe'
import { dirSize, naturalCompare, toId, walkFiles } from './util'

export type RipKind = 'movies' | 'tv' | 'unidentified'

export type VideoRip = {
  id: string // base64url of "<kind>/<folder>" under the completed folder
  kind: RipKind
  folder: string
  name: string
  settled: boolean
  size: number
  videoCount: number
  modified: number
}

export type AlbumRip = {
  id: string // base64url of the album folder relative to music staging
  rel: string
  dir: string
  settled: boolean
  trackCount: number
  modified: number
}

async function newestMtime(dir: string) {
  let newest = 0
  try {
    newest = (await fs.stat(dir)).mtimeMs
  } catch {}
  for (const f of await walkFiles(dir)) {
    try {
      newest = Math.max(newest, (await fs.stat(f)).mtimeMs)
    } catch {
      newest = Date.now() // file vanished mid-scan: something is still writing
    }
  }
  return newest
}

const isSettled = (mtime: number) => Date.now() - mtime > config.settleMinutes * 60_000

export async function listVideoRips(): Promise<VideoRip[]> {
  const out: VideoRip[] = []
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
      const files = await walkFiles(folder)
      const modified = await newestMtime(folder)
      out.push({
        id: toId(`${kind}/${e.name}`),
        kind,
        folder,
        name: e.name,
        settled: isSettled(modified),
        size: await dirSize(folder),
        videoCount: files.filter((f) => VIDEO_EXT.has(path.extname(f).toLowerCase())).length,
        modified,
      })
    }
  }
  return out
}

export async function videoFiles(folder: string) {
  const files = (await walkFiles(folder)).filter((f) => VIDEO_EXT.has(path.extname(f).toLowerCase()))
  return files.map((f) => path.relative(folder, f).split(path.sep).join('/')).sort(naturalCompare)
}

export async function listAlbumRips(): Promise<AlbumRip[]> {
  const out: AlbumRip[] = []
  async function walk(dir: string) {
    let entries: import('node:fs').Dirent[] = []
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    const tracks = entries.filter((e) => e.isFile() && AUDIO_EXT.has(path.extname(e.name).toLowerCase()))
    if (tracks.length && dir !== config.musicStaging) {
      const rel = path.relative(config.musicStaging, dir).split(path.sep).join('/')
      const modified = await newestMtime(dir)
      out.push({ id: toId(rel), rel, dir, settled: isSettled(modified), trackCount: tracks.length, modified })
    }
    for (const e of entries) {
      if (e.isDirectory() && !e.name.startsWith('.') && !e.name.startsWith('abcde.')) await walk(path.join(dir, e.name))
    }
  }
  await walk(config.musicStaging)
  return out.sort((a, b) => naturalCompare(a.rel, b.rel))
}

export type AlbumTrack = { file: string; title: string; track: number | null; disc: number | null; length: number | null }

export async function readAlbum(dir: string) {
  const entries = await fs.readdir(dir)
  const files = entries.filter((f) => AUDIO_EXT.has(path.extname(f).toLowerCase())).sort(naturalCompare)
  const tracks: AlbumTrack[] = []
  let tags: Record<string, string> = {}
  for (const f of files) {
    const p = await probe(path.join(dir, f))
    if (!Object.keys(tags).length) tags = p.tags
    const n = parseInt(p.tags.track ?? p.tags.tracknumber ?? '', 10)
    const d = parseInt(p.tags.disc ?? p.tags.discnumber ?? '', 10)
    tracks.push({ file: f, title: p.tags.title ?? f, track: Number.isNaN(n) ? null : n, disc: Number.isNaN(d) ? null : d, length: p.duration })
  }
  return {
    tracks,
    artist: tags.album_artist ?? tags.albumartist ?? tags.artist ?? '',
    album: tags.album ?? '',
    year: (tags.date ?? tags.year ?? '').slice(0, 4),
    mbAlbumId: tags.musicbrainz_albumid ?? tags['musicbrainz album id'] ?? null,
  }
}

/** True while ARM is ripping or transcoding a video disc. */
export async function armBusyOnDisk() {
  for (const d of config.busyDirs) if ((await walkFiles(d)).length) return true
  return false
}

// ------------------------------------------------- ARM's working folders --
// ARM rips into raw/ (and transcodes into transcode/) before moving the result to completed/.
// A rip abandoned partway leaves its files there for good; these let the user delete them.

export type WorkItem = {
  id: string // base64url of the item's full path
  area: string // the working folder's name, e.g. "raw"
  name: string
  path: string
  size: number
  modified: number
  settled: boolean
}

/** Everything in ARM's working folders that holds at least one file, one entry per top-level item. */
export async function listWorkItems(): Promise<WorkItem[]> {
  const out: WorkItem[] = []
  for (const dir of config.busyDirs) {
    let entries: import('node:fs').Dirent[] = []
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const e of entries.sort((a, b) => naturalCompare(a.name, b.name))) {
      const p = path.join(dir, e.name)
      let size: number
      if (e.isDirectory()) {
        if (!(await walkFiles(p)).length) continue // empty folders don't make ARM look busy
        size = await dirSize(p)
      } else if (e.isFile()) {
        size = (await fs.stat(p).catch(() => null))?.size ?? 0
      } else continue
      const modified = await newestMtime(p)
      out.push({ id: toId(p), area: path.basename(dir), name: e.name, path: p, size, modified, settled: isSettled(modified) })
    }
  }
  return out
}

/** Decode a work item id, accepting only a direct child of one of ARM's working folders. */
export function workItemPath(id: string): string {
  const full = path.resolve(Buffer.from(id, 'base64url').toString('utf8'))
  const parent = path.dirname(full)
  if (!config.busyDirs.some((d) => path.resolve(d) === parent) || ['', '.', '..'].includes(path.basename(full))) {
    throw new Error('Not in ARM\'s working folders')
  }
  return full
}

/**
 * Permanently delete a leftover from ARM's working folders. Refused while anything there is
 * still changing: ARM may be ripping, or transcoding from the very files being deleted.
 */
export async function deleteWorkItem(id: string) {
  const target = workItemPath(id)
  const items = await listWorkItems()
  const item = items.find((i) => i.path === target)
  if (!item) throw new Error(`${target} is no longer in ARM's working folders.`)
  const writing = items.filter((i) => !i.settled)
  if (writing.length) {
    throw new Error(`ARM is still writing ${writing.map((i) => `${i.area}/${i.name}`).join(', ')}. Try again once it has been unchanged for ${config.settleMinutes} minutes.`)
  }
  await fs.rm(target, { recursive: true, force: true })
  return { deleted: target }
}
