// What is already on the NAS, plus safe file operations there.
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { parseEpisode, parseFolderName, parseRsyncProgress, VIDEO_EXT, type LibraryEntry, type RsyncProgress } from '../lib/media'
import { config } from './config'
import { assertInside, naturalCompare, run, runStreaming } from './util'

export type MovieEntry = LibraryEntry & { files: string[] }
export type ShowEntry = LibraryEntry & { seasons: { season: number; folder: string; episodes: { file: string; episode: number }[] }[] }

async function dirs(root: string) {
  try {
    return (await fs.readdir(root, { withFileTypes: true })).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort(naturalCompare)
  } catch {
    return []
  }
}

export async function scanMovies(): Promise<MovieEntry[]> {
  const out: MovieEntry[] = []
  for (const name of await dirs(config.moviesDir)) {
    let files: string[] = []
    try {
      files = (await fs.readdir(path.join(config.moviesDir, name))).filter((f) => VIDEO_EXT.has(path.extname(f).toLowerCase()))
    } catch {}
    out.push({ name, ...parseFolderName(name), files })
  }
  return out
}

export async function scanShows(): Promise<ShowEntry[]> {
  const out: ShowEntry[] = []
  for (const name of await dirs(config.tvDir)) {
    const seasons: ShowEntry['seasons'] = []
    for (const s of await dirs(path.join(config.tvDir, name))) {
      const m = s.match(/^season\s*(\d+)$/i) ?? (s.toLowerCase() === 'specials' ? ['', '0'] : null)
      if (!m) continue
      const files = (await fs.readdir(path.join(config.tvDir, name, s))).filter((f) => VIDEO_EXT.has(path.extname(f).toLowerCase()))
      const episodes = files.flatMap((file) => {
        const e = parseEpisode(file)
        return e ? [{ file, episode: e.episode }] : []
      })
      seasons.push({ season: Number(m[1]), folder: s, episodes: episodes.sort((a, b) => a.episode - b.episode) })
    }
    out.push({ name, ...parseFolderName(name), seasons: seasons.sort((a, b) => a.season - b.season) })
  }
  return out
}

/** Next free episode number in a show's season, so disc 2 continues where disc 1 stopped. */
export function nextEpisode(show: ShowEntry | undefined, season: number) {
  const eps = show?.seasons.find((s) => s.season === season)?.episodes ?? []
  return eps.length ? Math.max(...eps.map((e) => e.episode)) + 1 : 1
}

const NETWORK_FS = new Set(['nfs', 'nfs4', 'cifs', 'smb3'])

/** Problems with destination folders (not mounted, unreachable). Empty list = OK. */
export async function mountProblems(dests: string[]) {
  const problems: string[] = []
  for (const d of dests) {
    try {
      await fs.readdir(d)
    } catch (e: any) {
      problems.push(`${d} is not reachable (${e.code ?? e.message}).`)
      continue
    }
    if (!config.requireNetworkMount) continue
    const r = await run('findmnt', ['-n', '-o', 'FSTYPE', '--target', d], { timeoutMs: 10_000 })
    const fstype = r.stdout.trim().split('\n').pop() ?? ''
    if (!NETWORK_FS.has(fstype)) problems.push(`${d} is not a mounted NAS share (found: ${fstype || 'local disk'}). Check the NAS, then run "sudo mount -a" on the VM.`)
  }
  return problems
}

/** Copy one file to the NAS with progress, then delete the source. */
export async function moveFile(src: string, dest: string, onProgress: (p: RsyncProgress) => void) {
  await fs.mkdir(path.dirname(dest), { recursive: true })
  const r = await runStreaming('rsync', ['-t', '--info=progress2', '--remove-source-files', src, dest], (line) => {
    const p = parseRsyncProgress(line)
    if (p) onProgress(p)
  })
  if (r.code !== 0) throw new Error(`rsync failed (${r.code}): ${r.stderr.trim().slice(-500)}`)
}

/** Rename inside one library root (movies or tv), refusing to leave it or overwrite. */
export async function renameInLibrary(root: string, from: string, to: string) {
  assertInside(root, from)
  assertInside(root, to)
  if (path.resolve(from) === path.resolve(to)) return
  try {
    await fs.access(to)
    throw new Error(`${path.relative(root, to)} already exists.`)
  } catch (e: any) {
    if (e.code !== 'ENOENT') throw e
  }
  await fs.mkdir(path.dirname(to), { recursive: true })
  await fs.rename(from, to)
}
