// What is waiting in staging on the VM.
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { AUDIO_EXT, VIDEO_EXT } from '../lib/media'
import { config } from './config'
import { probe } from './probe'
import { naturalCompare, toId, walkFiles } from './util'

export type RipKind = 'movies' | 'tv' | 'unidentified'

/** What is on disk in a folder that may still be growing. */
export type Activity = {
  size: number // bytes in all its files
  fileCount: number
  latest: { rel: string; size: number } | null // the file changed most recently
  quietMs: number // how long since anything in it changed
}

export type VideoRip = Activity & {
  id: string // base64url of "<kind>/<folder>" under the completed folder
  kind: RipKind
  folder: string
  name: string
  settled: boolean
  videoCount: number
  modified: number
}

export type AlbumRip = Activity & {
  id: string // base64url of the album folder relative to music staging
  rel: string
  dir: string
  settled: boolean
  trackCount: number
  modified: number
}

/** One pass over a folder: its files, total size, newest change and the file that changed last. */
export async function scanFolder(dir: string) {
  let modified = 0
  try {
    modified = (await fs.stat(dir)).mtimeMs
  } catch {}
  const files = await walkFiles(dir)
  let size = 0
  let latest: { rel: string; size: number; mtime: number } | null = null
  for (const f of files) {
    try {
      const st = await fs.stat(f)
      size += st.size
      modified = Math.max(modified, st.mtimeMs)
      if (!latest || st.mtimeMs >= latest.mtime) latest = { rel: path.relative(dir, f).split(path.sep).join('/'), size: st.size, mtime: st.mtimeMs }
    } catch {
      modified = Date.now() // file vanished mid-scan: something is still writing
    }
  }
  const activity: Activity = {
    size,
    fileCount: files.length,
    latest: latest && { rel: latest.rel, size: latest.size },
    quietMs: Math.max(0, Date.now() - modified),
  }
  return { files, modified, activity }
}

export const settleMs = () => config.settleMinutes * 60_000
export const isSettled = (mtime: number) => Date.now() - mtime > settleMs()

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
      const { files, modified, activity } = await scanFolder(folder)
      out.push({
        ...activity,
        id: toId(`${kind}/${e.name}`),
        kind,
        folder,
        name: e.name,
        settled: isSettled(modified),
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
      const { modified, activity } = await scanFolder(dir)
      out.push({ ...activity, id: toId(rel), rel, dir, settled: isSettled(modified), trackCount: tracks.length, modified })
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

/** Free and total bytes on the filesystem that holds ARM's staging (raw/ and completed/ share it). */
export async function stagingDisk(): Promise<{ free: number; total: number } | null> {
  try {
    const s = await fs.statfs(config.completed)
    // bavail, not bfree: ARM and rip-review run as UID 1001, which can't use ext4's root reserve
    return { free: s.bavail * s.bsize, total: s.blocks * s.bsize }
  } catch {
    return null
  }
}

/** True while ARM is ripping or transcoding a video disc. */
export async function armBusyOnDisk() {
  for (const d of config.busyDirs) if ((await walkFiles(d)).length) return true
  return false
}

// ------------------------------------------------- ARM's working folders --
// ARM rips into raw/ (and transcodes into transcode/) before moving the result to completed/.
// While it works, these show what it's writing and how fast. A rip abandoned partway leaves its
// files there for good; these also let the user delete them.

export type WorkItem = Activity & {
  id: string // base64url of the item's full path
  area: string // the working folder's name, e.g. "raw"
  name: string
  path: string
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
      let scan: { modified: number; activity: Activity }
      if (e.isDirectory()) {
        scan = await scanFolder(p)
        if (!scan.activity.fileCount) continue // empty folders don't make ARM look busy
      } else if (e.isFile()) {
        const st = await fs.stat(p).catch(() => null)
        const size = st?.size ?? 0
        const modified = st?.mtimeMs ?? 0
        scan = { modified, activity: { size, fileCount: 1, latest: { rel: e.name, size }, quietMs: Math.max(0, Date.now() - modified) } }
      } else continue
      out.push({ ...scan.activity, id: toId(p), area: path.basename(dir), name: e.name, path: p, modified: scan.modified, settled: isSettled(scan.modified) })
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
