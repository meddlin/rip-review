// What is already on the NAS, plus safe file operations there.
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { EXTRA_FOLDERS, parseEpisode, parseFolderName, parseRsyncProgress, VIDEO_EXT, type LibraryEntry, type RsyncProgress } from '../lib/media'
import type { VideoPlan } from '../lib/plan'
import type { LibraryIndex } from '../lib/tracker'
import { config } from './config'
import { probe } from './probe'
import { keepAudio } from './remux'
import { assertInside, exists, naturalCompare, removeEmptyDirs, run, runStreaming } from './util'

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

/** Every file in a movie's folder, subtitles and artwork included, but not its subfolders. */
export async function movieFolderFiles(name: string): Promise<string[]> {
  const dir = path.join(config.moviesDir, name)
  assertInside(config.moviesDir, dir)
  return (await fs.readdir(dir, { withFileTypes: true })).filter((e) => e.isFile() && !e.name.startsWith('.')).map((e) => e.name).sort(naturalCompare)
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

/** A show's bonus features on the NAS: the videos in its own extras folders (extras/, featurettes/…). */
export async function showExtras(name: string): Promise<{ folder: string; files: string[] }[]> {
  const root = path.join(config.tvDir, name)
  assertInside(config.tvDir, root)
  const wanted = new Set<string>(EXTRA_FOLDERS)
  const out: { folder: string; files: string[] }[] = []
  for (const folder of await dirs(root)) {
    if (!wanted.has(folder.toLowerCase())) continue
    let files: string[] = []
    try {
      files = (await fs.readdir(path.join(root, folder))).filter((f) => VIDEO_EXT.has(path.extname(f).toLowerCase())).sort(naturalCompare)
    } catch {}
    if (files.length) out.push({ folder, files })
  }
  return out
}

/**
 * What's in the movie and TV libraries, for the Tracker's "In library" column: movies with at least one video
 * file, and shows with the seasons that have episodes. A share that can't be read (not mounted, stale) is null
 * rather than empty, so the page never shows a title as missing just because the NAS is away.
 */
export async function libraryIndex(): Promise<LibraryIndex> {
  // Both shares are read at once; each keeps its own problems so they're always listed movies first, then TV
  const read = async <T>(root: string, scan: () => Promise<T>): Promise<{ found: T | null; problems: string[] }> => {
    const problems = await mountProblems([root])
    if (problems.length) return { found: null, problems }
    try {
      return { found: await scan(), problems: [] }
    } catch (e) {
      return { found: null, problems: [isStale(e) ? staleMessage(root) : `Couldn't read ${root} (${(e as Error).message}).`] }
    }
  }
  const [m, t] = await Promise.all([read(config.moviesDir, scanMovies), read(config.tvDir, scanShows)])
  const [movies, shows, problems] = [m.found, t.found, [...m.problems, ...t.problems]]
  return {
    movies: movies && movies.filter((m) => m.files.length > 0).map(({ name, title, year, tmdbId }) => ({ name, title, year, tmdbId })),
    shows:
      shows &&
      shows
        .map(({ name, title, year, tmdbId, seasons }) => ({ name, title, year, tmdbId, seasons: seasons.filter((s) => s.episodes.length > 0).map((s) => s.season) }))
        .filter((s) => s.seasons.length > 0),
    problems,
  }
}

/** Next free episode number in a show's season, so disc 2 continues where disc 1 stopped. */
export function nextEpisode(show: ShowEntry | undefined, season: number) {
  const eps = show?.seasons.find((s) => s.season === season)?.episodes ?? []
  return eps.length ? Math.max(...eps.map((e) => e.episode)) + 1 : 1
}

const NETWORK_FS = new Set(['nfs', 'nfs4', 'cifs', 'smb3'])

// Linux's ESTALE. libuv has no name for it, so Node reports it as "Unknown system error -116".
const ESTALE = -116

/**
 * True when an error, or rsync's error output, says a NAS share has gone stale: the NAS no
 * longer recognises the share the VM mounted (it was recreated, restored or re-exported there).
 * Linux doesn't recover from that by itself; the share has to be mounted again.
 */
function isStale(e: unknown) {
  if (typeof e === 'string') return /stale file handle/i.test(e)
  const err = e as { code?: string; errno?: number; message?: string } | null
  return err?.code === 'ESTALE' || err?.errno === ESTALE || /stale file handle/i.test(err?.message ?? '')
}

function staleMessage(share: string) {
  return (
    `The NAS share ${share} has gone stale: it changed on the NAS, so the VM has to mount it again. ` +
    `On a VM set up with setup.sh this happens by itself within a minute; then try again. ` +
    `If it doesn't, run "sudo umount -f -l ${share} && sudo mount ${share}" on the VM.`
  )
}

/** The configured NAS share that holds a path (the folder itself if it's in none of them). */
function shareOf(p: string) {
  const shares = [config.musicFlacDir, config.musicMp3Dir, config.moviesDir, config.tvDir, config.gamesDir].filter(Boolean)
  const inside = shares.filter((s) => {
    const rel = path.relative(s, p)
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
  })
  return inside.sort((a, b) => b.length - a.length)[0] ?? path.dirname(p)
}

/** Problems with destination folders (not mounted, unreachable). Empty list = OK. */
export async function mountProblems(dests: string[]) {
  const problems: string[] = []
  for (const d of dests) {
    try {
      await fs.readdir(d)
    } catch (e: any) {
      problems.push(isStale(e) ? staleMessage(d) : `${d} is not reachable (${e.code ?? e.message}).`)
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
  try {
    await fs.mkdir(path.dirname(dest), { recursive: true })
  } catch (e) {
    if (isStale(e)) throw new Error(staleMessage(shareOf(dest)))
    throw e
  }
  const r = await runStreaming('rsync', ['-t', '--info=progress2', '--remove-source-files', src, dest], (line) => {
    const p = parseRsyncProgress(line)
    if (p) onProgress(p)
  })
  if (r.code === 0) return
  if (isStale(r.stderr)) throw new Error(staleMessage(shareOf(dest)))
  throw new Error(`rsync failed (${r.code}): ${r.stderr.trim().slice(-500)}`)
}

/**
 * Like moveFile, but the copy keeps only audio tracks `audio` (0-based). With dest = src the file is rewritten
 * in place (a title already in the library). ffmpeg writes a hidden file next to dest that only takes dest's
 * name once it's complete, so a failed copy never leaves a half-written title behind. Reports 0-1.
 * With keepSource, src stays where it is (a commentary saved on its own before the title itself is moved).
 */
export async function moveKeepingAudio(src: string, dest: string, audio: number[], onProgress: (fraction: number) => void, { keepSource = false } = {}) {
  const inPlace = path.resolve(src) === path.resolve(dest)
  const tmp = path.join(path.dirname(dest), `.rip-review-${Date.now()}-${path.basename(dest)}`)
  try {
    await fs.mkdir(path.dirname(dest), { recursive: true })
    await keepAudio(src, tmp, audio, (await probe(src)).duration, onProgress)
    if (!inPlace && (await exists(dest))) throw new Error(`${dest} already exists.`)
    await fs.rename(tmp, dest)
  } catch (e) {
    await fs.rm(tmp, { force: true }).catch(() => {})
    if (isStale(e)) throw new Error(staleMessage(shareOf(dest)))
    throw e
  }
  if (!inPlace && !keepSource) await fs.rm(src)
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

// ---- Sorting out a movie folder that is already in the library, in place ----

type InPlace = { src: string; root: string; plan: VideoPlan }

/** A movie folder whose name changes is renamed as a whole (keeping artwork and .nfo files), when the new name is free. */
async function inPlaceLayout({ src, root, plan }: InPlace) {
  const dest = path.join(root, plan.folder)
  const renameFolder = path.resolve(path.dirname(src)) === path.resolve(root) && path.resolve(dest) !== path.resolve(src) && !(await exists(dest))
  const work = renameFolder ? dest : src
  const moves = plan.moves
    .map((m) => ({ dest: m.dest, from: path.join(work, m.rel), to: path.join(root, m.dest) }))
    .filter((m) => path.resolve(m.from) !== path.resolve(m.to))
  return { dest, renameFolder, work, moves }
}

/** Destinations (relative to root) that already hold a file this plan does not move away. */
export async function inPlaceConflicts(input: InPlace) {
  const { renameFolder, moves } = await inPlaceLayout(input)
  if (renameFolder) return [] // the new folder doesn't exist yet
  const leaving = new Set(moves.map((m) => path.resolve(m.from)))
  const out: string[] = []
  for (const m of moves) if (!leaving.has(path.resolve(m.to)) && (await exists(m.to))) out.push(m.dest)
  return out
}

/** Rename a library folder's files to match a review plan. Never overwrites a file that stays. */
export async function reorganizeInPlace(input: InPlace, onMessage: (msg: string) => void = () => {}) {
  try {
    return await reorganize(input, onMessage)
  } catch (e) {
    if (isStale(e)) throw new Error(staleMessage(shareOf(input.src)))
    throw e
  }
}

async function reorganize(input: InPlace, onMessage: (msg: string) => void) {
  const conflicts = await inPlaceConflicts(input)
  if (conflicts.length) throw new Error(`Already on the NAS: ${conflicts.join(', ')}`)
  const { dest, renameFolder, work, moves } = await inPlaceLayout(input)
  for (const m of moves) assertInside(input.root, m.to)
  if (renameFolder) await renameInLibrary(input.root, input.src, dest)
  // A file whose new name is another file's old name goes through a temporary name first
  const sources = new Set(moves.map((m) => path.resolve(m.from)))
  const stamp = Date.now()
  const staged = []
  for (const [i, m] of moves.entries()) {
    if (!sources.has(path.resolve(m.to))) {
      staged.push(m)
      continue
    }
    const tmp = path.join(path.dirname(m.from), `.rip-review-${stamp}-${i}${path.extname(m.from)}`)
    await fs.rename(m.from, tmp)
    staged.push({ ...m, from: tmp })
  }
  for (const m of staged) {
    onMessage(`Renaming to ${m.dest}`)
    if (await exists(m.to)) throw new Error(`${m.dest} already exists.`)
    await fs.mkdir(path.dirname(m.to), { recursive: true })
    try {
      await fs.rename(m.from, m.to)
    } catch (e: any) {
      if (e.code !== 'EXDEV') throw e
      await moveFile(m.from, m.to, () => {}) // e.g. a movie folder re-filed as TV on another share
    }
  }
  await removeEmptyDirs(work)
  if (path.resolve(work) !== path.resolve(dest)) await fs.rmdir(work).catch(() => {})
  return { folder: dest }
}
