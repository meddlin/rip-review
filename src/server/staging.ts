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

/** A folder ARM is still working in (raw = MakeMKV's output, transcode = HandBrake's). */
export type ArmWork = Activity & { stage: string; name: string }

/** One pass over a folder: its files, total size, newest change and the file that changed last. */
async function scanFolder(dir: string) {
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
const isSettled = (mtime: number) => Date.now() - mtime > settleMs()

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

/** True while ARM is ripping or transcoding a video disc. */
export async function armBusyOnDisk() {
  for (const d of config.busyDirs) if ((await walkFiles(d)).length) return true
  return false
}

/** What ARM is writing in its work folders right now: one entry per folder (or loose file) in each. */
export async function armWork(): Promise<ArmWork[]> {
  const out: ArmWork[] = []
  for (const d of config.busyDirs) {
    let entries: import('node:fs').Dirent[] = []
    try {
      entries = await fs.readdir(d, { withFileTypes: true })
    } catch {
      continue
    }
    for (const e of entries.filter((x) => !x.name.startsWith('.')).sort((a, b) => naturalCompare(a.name, b.name))) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) {
        const { activity } = await scanFolder(p)
        if (activity.fileCount) out.push({ ...activity, stage: path.basename(d), name: e.name })
      } else if (e.isFile()) {
        try {
          const st = await fs.stat(p)
          out.push({ stage: path.basename(d), name: e.name, size: st.size, fileCount: 1, latest: { rel: e.name, size: st.size }, quietMs: Math.max(0, Date.now() - st.mtimeMs) })
        } catch {}
      }
    }
  }
  return out
}
