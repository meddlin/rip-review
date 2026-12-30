// Server functions used by the pages. Every one (except login/state) requires a session.
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { createMiddleware, createServerFn } from '@tanstack/react-start'
import { AUDIO_EXT, cleanName, findDuplicates, folderName, formatSize, guessRoles, parseFolderName, parseMbid, type VideoRole } from '../lib/media'
import { rankDiscs, type RipFile } from '../lib/discdb'
import { destKey, planVideoSave, type PlannedMove, type VideoSaveInput } from '../lib/plan'
import { alignVersions, renamesForFolder } from '../lib/versions'
import type { NasShow } from '../lib/nas'
import type { ScanStatus } from '../lib/barcode'
import type { TrackerInput } from '../lib/tracker'
import { armJobs } from './arm'
import { armJobForFolder } from './armdb'
import { audioCheck } from './commentary'
import { searchDiscDb } from './discdb'
import { gameDest, gameSource, hashIso, knownSha1, listGameRips } from './games'
import { isAuthed, login, logout, requireAuth } from './auth'
import * as beets from './beets'
import { config, publicConfig } from './config'
import { recentSaves, recordSave, savesForLabel } from './history'
import { inPlaceConflicts, libraryIndex, moveFile, moveKeepingAudio, movieFolderFiles, mountProblems, nextEpisode, renameInLibrary, reorganizeInPlace, scanMovies, scanShows, showExtras } from './library'
import { getRelease, searchReleases } from './musicbrainz'
import { probe } from './probe'
import { previewInfo } from './preview'
import { exactMatch, ps2List, sameSize, type RedumpList } from './redump'
import { libraryMovieId, videoSource } from './sources'
import { deleteWorkItem, listAlbumRips, listVideoRips, listWorkItems, readAlbum, settleMs, stagingDisk, videoFiles } from './staging'
import { addTask, listTasks, lockedPaths } from './tasks'
import * as tracker from './tracker'
import { searchTmdb, tmdbSeason } from './tmdb'
import { assertInside, dirSize, exists, fromId, removeEmptyDirs } from './util'

const authed = createMiddleware({ type: 'function' }).server(({ next }) => {
  requireAuth()
  return next()
})
// (Each server function calls createServerFn directly: Start's compiler only recognizes that form.)

// ------------------------------------------------------------------ auth --

export const getSessionState = createServerFn({ method: 'GET' }).handler(async () => ({
  authed: isAuthed(),
  config: publicConfig(),
}))

export const signIn = createServerFn({ method: 'POST' })
  .validator((d: { password: string }) => d)
  .handler(async ({ data }) => ({ ok: login(String(data.password ?? '')) }))

export const signOut = createServerFn({ method: 'POST' }).handler(async () => {
  logout()
  return { ok: true }
})

// ----------------------------------------------------------------- queue --

async function duplicateHints(title: string, year: string, label: string, videoType: string) {
  const hints: string[] = []
  if (title) {
    if (videoType !== 'series') for (const m of findDuplicates(await scanMovies(), { title, year, tmdbId: null })) hints.push(`Movies: ${m.name}`)
    if (videoType !== 'movie') for (const s of findDuplicates(await scanShows(), { title, year: '', tmdbId: null })) hints.push(`TV: ${s.name}`)
  }
  for (const s of savesForLabel(label)) hints.push(`Disc "${label}" was saved before as ${s.title}${s.year ? ` (${s.year})` : ''} on ${s.saved_at.slice(0, 10)}`)
  return [...new Set(hints)]
}

export const getQueue = createServerFn({ method: 'GET' }).middleware([authed]).handler(async () => {
  const locked = lockedPaths()
  const [albums, videos, games, arm, work, disk] = await Promise.all([listAlbumRips(), listVideoRips(), listGameRips(), armJobs(), listWorkItems(), stagingDisk()])
  const gameFolders = new Set(games.map((g) => g.folder))
  const armActive = await Promise.all(
    arm.jobs.map(async (j) => ({ ...j, duplicates: j.discType === 'music' ? [] : await duplicateHints(j.title, j.year, j.label, j.videoType) })),
  )
  let rejectedCount = 0
  try {
    rejectedCount = (await fs.readdir(config.rejected)).filter((n) => !n.startsWith('.')).length
  } catch {}
  return {
    albums: albums.filter((a) => !locked.has(a.dir)),
    // A game's folder is also a folder of the unidentified kind: it's listed once, as a game
    videos: videos.filter((v) => !locked.has(v.folder) && !gameFolders.has(v.folder)),
    games: games.filter((g) => !locked.has(g.folder)),
    arm: { jobs: armActive, error: arm.error },
    armBusy: work.length > 0,
    work: work.map(({ path: _, ...w }) => w),
    disk,
    settleMs: settleMs(),
    tasks: listTasks(),
    rejectedCount,
  }
})

/** Permanently delete a leftover (e.g. from an abandoned rip) in ARM's raw or transcode folder. */
export const deleteArmLeftover = createServerFn({ method: 'POST' }).middleware([authed])
  .validator((d: { id: string }) => d)
  .handler(async ({ data }) => deleteWorkItem(String(data.id ?? '')))

export const getTasks = createServerFn({ method: 'GET' }).middleware([authed]).handler(async () => listTasks())

// ------------------------------------------------------------- video rip --

/** A rip in staging (not a library folder): for rejecting. */
function videoRipPath(id: string) {
  const src = videoSource(id)
  if (src.origin !== 'staging') throw new Error('Unknown rip')
  return src
}

/** Movies on the NAS, minus the library folder being reviewed again (it isn't a duplicate of itself). */
const otherMovies = async (exclude: string | null | undefined) => (await scanMovies()).filter((m) => m.name !== exclude)

export const getVideoRip = createServerFn({ method: 'GET' }).middleware([authed])
  .validator((d: { id: string }) => d)
  .handler(async ({ data }) => {
    const src = videoSource(data.id)
    const { folder, kind } = src
    if (!(await exists(folder))) throw new Error(src.origin === 'library' ? 'This folder is no longer in the library.' : 'This rip is no longer in staging.')
    const rels = await videoFiles(folder)
    const files = await Promise.all(
      rels.map(async (rel) => {
        const p = path.join(folder, rel)
        const st = await fs.stat(p)
        const { duration, audio } = await probe(p)
        return { rel, size: st.size, modified: Math.round(st.mtimeMs), length: duration, audio }
      }),
    )
    const armJob = src.origin === 'staging' ? armJobForFolder(folder) : null
    const parsed = kind === 'unidentified' ? { title: '', year: '', tmdbId: null } : parseFolderName(path.basename(folder))
    const type: 'movie' | 'tv' = kind === 'tv' || armJob?.videoType === 'series' ? 'tv' : 'movie'
    return {
      id: data.id,
      origin: src.origin,
      kind,
      name: path.basename(folder),
      label: armJob?.label ?? '',
      imdbId: armJob?.imdbId ?? '',
      title: parsed.title,
      year: parsed.year,
      type,
      files,
      guessed: { movie: guessRoles(files.map((f) => f.length), 'movie'), tv: guessRoles(files.map((f) => f.length), 'tv') },
    }
  })

/** Which audio tracks of one title are commentaries (src/server/commentary.ts). Takes a few seconds the first time. */
export const checkAudio = createServerFn({ method: 'GET' }).middleware([authed])
  .validator((d: { id: string; rel: string }) => d)
  .handler(async ({ data }) => {
    const { folder } = videoSource(data.id)
    if (!(await videoFiles(folder)).includes(data.rel)) throw new Error(`Unknown file ${data.rel}`)
    return audioCheck(path.join(folder, data.rel))
  })

/** Duplicates and existing-show info for the title currently typed in the review form. */
export const checkVideoTarget = createServerFn({ method: 'GET' }).middleware([authed])
  .validator((d: { type: 'movie' | 'tv'; title: string; year: string; tmdbId: string | null; label: string; season: number; exclude?: string | null }) => d)
  .handler(async ({ data }) => {
    if (data.type === 'movie') {
      const dups = findDuplicates(await otherMovies(data.exclude), data)
      return {
        duplicates: dups.map((d) => ({ name: d.name, files: d.files })),
        history: savesForLabel(data.label),
        existingShowFolder: null,
        show: null as NasShow | null,
        nextEpisode: 1,
      }
    }
    const shows = findDuplicates(await scanShows(), { ...data, year: data.tmdbId ? data.year : '' })
    const show = shows[0]
    return {
      duplicates: [],
      history: savesForLabel(data.label),
      existingShowFolder: show?.name ?? null,
      // The show as it is on the NAS, for the review page's "Already on the NAS" panel
      show: show ? ({ name: show.name, seasons: show.seasons.map(({ season, episodes }) => ({ season, episodes })), extras: await showExtras(show.name) } satisfies NasShow) : null,
      nextEpisode: nextEpisode(show, data.season),
      seasons: show?.seasons.map((s) => ({ season: s.season, episodes: s.episodes.map((e) => e.episode) })) ?? [],
    }
  })

/** Match this rip against TheDiscDB: names, types and episode numbers for its titles. */
export const discdbLookup = createServerFn({ method: 'POST' })
  .middleware([authed])
  .validator((d: { type: 'movie' | 'tv'; title: string; year: string; files: RipFile[] }) => d)
  .handler(async ({ data }) => {
    if (!data.title.trim()) return { matches: [] }
    const media = await searchDiscDb(data.title, data.year)
    return { matches: rankDiscs(data.files, media, data.type) }
  })

export const tmdbSearch = createServerFn({ method: 'GET' }).middleware([authed])
  .validator((d: { type: 'movie' | 'tv'; query: string; year: string }) => d)
  .handler(async ({ data }) => searchTmdb(data.type, data.query, data.year))

export const tmdbEpisodes = createServerFn({ method: 'GET' }).middleware([authed])
  .validator((d: { tvId: string; season: number }) => d)
  .handler(async ({ data }) => tmdbSeason(data.tvId, data.season))

type SaveVideoData = Omit<VideoSaveInput, 'existingShowFolder' | 'existingMovieFolder' | 'existingFiles'> & { id: string; label: string }

async function prepareVideoSave(data: SaveVideoData) {
  const src = videoSource(data.id)
  const { folder, kind } = src
  const actual = new Set(await videoFiles(folder))
  for (const f of data.files) if (!actual.has(f.rel)) throw new Error(`Unknown file ${f.rel}`)
  const audioErrors: string[] = []
  const files = await Promise.all(data.files.map(async (f) => {
    if (f.role === 'ignore' || f.role === 'playall') return f
    if (f.commentary?.length && src.origin === 'library')
      audioErrors.push(`Saving a commentary as its own file only works for a new rip, not a title already in the library: keep audio ${f.commentary.map((a) => a + 1).join(', ')} of ${f.rel} in the file, or leave it out.`)
    if (!f.audio && !f.commentary?.length) return f
    const count = (await previewInfo(path.join(folder, f.rel))).audio.length
    const all = Array.from({ length: count }, (_, i) => i)
    const missing = [...new Set([...(f.audio ?? []), ...(f.commentary ?? [])])].filter((a) => a >= count)
    if (missing.length) audioErrors.push(`${f.rel} has no audio track ${missing.map((a) => a + 1).join(', ')}.`)
    // The title's own copy keeps the ticked tracks, minus the commentaries saved on their own
    const audio = (f.audio ?? all).filter((a) => !f.commentary?.includes(a))
    // Every track kept: nothing to leave out, so the file is moved as it is
    const keepsAll = count > 0 && all.every((i) => audio.includes(i))
    return { ...f, audio: keepsAll ? undefined : audio }
  }))
  let existingShowFolder: string | null = null
  let existingMovieFolder: string | null = null
  if (data.type === 'tv') existingShowFolder = findDuplicates(await scanShows(), { title: data.title, year: data.tmdbId ? data.year : '', tmdbId: data.tmdbId })[0]?.name ?? null
  else if (data.versionLabel?.trim() || data.part) existingMovieFolder = findDuplicates(await otherMovies(src.origin === 'library' ? src.name : null), data)[0]?.name ?? null
  const existingFiles = existingMovieFolder ? await movieFolderFiles(existingMovieFolder) : []
  const plan = planVideoSave({ ...data, files, existingShowFolder, existingMovieFolder, existingFiles })
  plan.errors.push(...audioErrors)
  const root = data.type === 'movie' ? config.moviesDir : config.tvDir
  const conflicts: string[] = []
  if (src.origin === 'library') conflicts.push(...(await inPlaceConflicts({ src: folder, root, plan })))
  else for (const m of plan.moves) if (await exists(path.join(root, m.dest))) conflicts.push(m.dest)
  // A copy that's about to be renamed can end up with the name this rip would get
  for (const m of plan.moves) if (plan.renames.some((r) => destKey(`${plan.folder}/${r.to}`) === destKey(m.dest)) && !conflicts.includes(m.dest)) conflicts.push(m.dest)
  return { src, folder, kind, plan, root, conflicts, problems: await mountProblems(src.origin === 'library' ? [...new Set([root, config.moviesDir])] : [root]) }
}

export const previewVideoSave = createServerFn({ method: 'POST' }).middleware([authed])
  .validator((d: SaveVideoData) => d)
  .handler(async ({ data }) => {
    const p = await prepareVideoSave(data)
    return { plan: p.plan, conflicts: p.conflicts, problems: p.problems }
  })

export const saveVideo = createServerFn({ method: 'POST' }).middleware([authed])
  .validator((d: SaveVideoData) => d)
  .handler(async ({ data }) => {
    const p = await prepareVideoSave(data)
    if (p.plan.errors.length) throw new Error(p.plan.errors.join(' '))
    if (p.problems.length) throw new Error(p.problems.join(' '))
    if (p.conflicts.length) throw new Error(`Already on the NAS: ${p.conflicts.join(', ')}`)
    if (p.src.origin === 'library') return { taskId: reorganizeLibraryMovie(p.src.name, p, data).id }
    // Commentaries saved on their own are written from their title before the title itself is moved
    const moves = [...p.plan.moves.filter((m) => m.copy), ...p.plan.moves.filter((m) => !m.copy)]
    const sizes = await Promise.all(moves.map(async (m) => (await fs.stat(path.join(p.folder, m.rel))).size))
    const total = sizes.reduce((a, b) => a + b, 0)
    const task = addTask(`Save ${p.plan.folder}`, [p.folder], async (update) => {
      let done = 0
      const copies: PlannedMove[] = [] // written so far
      const moved = new Set<string>() // titles that have left staging
      // First, so nothing has been copied if it fails
      if (p.plan.renames.length) await renameVersions(p.plan.folder, data.existingLabel, update)
      try {
        for (const [i, m] of moves.entries()) {
          const [src, dest] = [path.join(p.folder, m.rel), path.join(p.root, m.dest)]
          update({ message: `Copying ${m.dest}${m.audio ? ` with ${tracksText(m.audio)} only` : ''}`, transfer: { done, total, rate: null } })
          const copied = (bytes: number, rate: number | null) => {
            const sofar = done + Math.min(bytes, sizes[i])
            update({ progress: Math.round((sofar / (total || 1)) * 100), transfer: { done: sofar, total, rate } })
          }
          if (m.audio) {
            // ffmpeg reports how far into the title it is; the speed is the source read so far
            const started = Date.now()
            await moveKeepingAudio(src, dest, m.audio, (fraction) => {
              const bytes = fraction * sizes[i]
              const seconds = (Date.now() - started) / 1000
              copied(bytes, seconds > 1 ? bytes / seconds : null)
            }, { keepSource: m.copy })
          } else await moveFile(src, dest, (r) => copied(r.bytes, r.rate))
          if (m.copy) copies.push(m)
          else moved.add(m.rel)
          done += sizes[i]
        }
      } catch (e) {
        // A commentary whose title is still in staging goes too, so saving again doesn't find it already on the NAS
        for (const c of copies) if (!moved.has(c.rel)) await fs.rm(path.join(p.root, c.dest), { force: true }).catch(() => {})
        throw e
      }
      await removeEmptyDirs(p.folder)
      const leftovers = await fs.readdir(p.folder).catch(() => [] as string[])
      if (leftovers.length) await moveToRejected(p.folder, p.kind)
      else await fs.rmdir(p.folder).catch(() => {})
      recordSave({ kind: data.type, label: data.label || null, title: data.title, year: data.year, tmdb_id: data.tmdbId, mb_albumid: null, nas_path: path.join(p.root, p.plan.folder) })
      return `Saved ${p.plan.moves.length} file(s) to ${path.join(p.root, p.plan.folder)}${leftovers.length ? '; the rest moved to Rejected' : ''}.`
    })
    return { taskId: task.id }
  })

/** "audio track 12" / "audio tracks 1, 2": 0-based track numbers as the review page shows them. */
const tracksText = (audio: number[]) => `audio track${audio.length === 1 ? '' : 's'} ${audio.map((a) => a + 1).join(', ')}`

/**
 * Rename the copies already in a movie folder so Jellyfin groups them with a new version. The folder is read
 * again, since an earlier save in the queue (the movie's other disc) may have renamed them already.
 */
async function renameVersions(folder: string, existingLabel: string | undefined, update: (u: { message: string }) => void) {
  const dir = path.join(config.moviesDir, folder)
  for (const r of alignVersions(await movieFolderFiles(folder), folder, cleanName(existingLabel ?? ''))) {
    update({ message: `Renaming ${r.from} to ${r.to}` })
    await renameInLibrary(config.moviesDir, path.join(dir, r.from), path.join(dir, r.to))
  }
}

/** Sort out a movie folder already in the library: rename its files in place, move unwanted titles to Rejected. */
function reorganizeLibraryMovie(name: string, p: Awaited<ReturnType<typeof prepareVideoSave>>, data: SaveVideoData) {
  return addTask(`Sort out ${name}`, [p.folder], async (update) => {
    if (p.plan.renames.length) await renameVersions(p.plan.folder, data.existingLabel, update)
    if (p.plan.reject.length) {
      // Same as a rip's leftovers: Restore sends them to the review queue
      const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)
      const dest = path.join(config.rejected, `library-${name}-${stamp}`)
      await fs.mkdir(dest, { recursive: true })
      await fs.writeFile(path.join(dest, ORIGIN), path.join(config.completed, 'movies', name))
      try {
        for (const [i, rel] of p.plan.reject.entries()) {
          update({ message: `Moving ${rel} to Rejected`, progress: Math.round((i / p.plan.reject.length) * 90) })
          await moveFile(path.join(p.folder, rel), path.join(dest, rel), () => {})
        }
      } catch (e) {
        // nothing moved yet: don't leave an empty entry on the Rejected page
        await removeEmptyDirs(dest)
        if ((await fs.readdir(dest)).every((n) => n === ORIGIN)) await fs.rm(dest, { recursive: true, force: true })
        throw e
      }
    }
    const trimmed = p.plan.moves.filter((m) => m.audio)
    for (const [i, m] of trimmed.entries()) {
      update({ message: `Rewriting ${m.rel} with ${tracksText(m.audio!)} only`, progress: 0 })
      const file = path.join(p.folder, m.rel)
      await moveKeepingAudio(file, file, m.audio!, (f) => update({ progress: Math.round(((i + f) / trimmed.length) * 100) }))
    }
    const { folder } = await reorganizeInPlace({ src: p.folder, root: p.root, plan: p.plan }, (message) => update({ message }))
    recordSave({ kind: data.type, label: null, title: data.title, year: data.year, tmdb_id: data.tmdbId, mb_albumid: null, nas_path: folder })
    return `Renamed ${p.plan.moves.length} file(s) in ${folder}${trimmed.length ? `; ${trimmed.length} rewritten with fewer audio tracks` : ''}${p.plan.reject.length ? `; ${p.plan.reject.length} moved to Rejected` : ''}.`
  })
}

// ----------------------------------------------------------------- games --
// PlayStation 2 discs that ARM copied whole as an ISO (src/server/games.ts). Rejecting one goes through
// rejectRip with kind 'video': it's a staging folder like any other rip.

/** Problems with the games share, with a pointer to setting one up when there's none at all. */
async function gamesShareProblems() {
  const problems = await mountProblems([config.gamesDir])
  if (problems.length && !(await exists(config.gamesDir))) {
    problems.push('No games share is set up yet: add one as games under nas_shares in host/settings.yml and run ./setup.sh again (or mount a share at GAMES_DIR).')
  }
  return problems
}

export const getGameRip = createServerFn({ method: 'GET' }).middleware([authed])
  .validator((d: { id: string }) => d)
  .handler(async ({ data }) => {
    const g = await gameSource(data.id)
    const st = await fs.stat(g.iso)
    const label = armJobForFolder(g.folder)?.label ?? ''
    let list: RedumpList | null = null
    let listError = ''
    if (g.disc.platform === 'ps2') {
      try {
        list = await ps2List()
      } catch (e) {
        listError = (e as Error).message
      }
    }
    const sha1 = await knownSha1(g.iso)
    const match = list && sha1 ? exactMatch(list, st.size, sha1) : null
    return {
      id: data.id,
      name: path.basename(g.folder),
      iso: path.basename(g.iso),
      size: st.size,
      disc: g.disc,
      label,
      list: list && { version: list.version, count: list.entries.length },
      listError,
      sha1,
      match: match?.name ?? null,
      sameSize: list ? sameSize(list, st.size).slice(0, 20).map((e) => ({ name: e.name, media: e.media })) : [],
      busy: lockedPaths().has(g.folder),
      history: savesForLabel(label),
      gamesDir: config.gamesDir,
    }
  })

/** Read the whole image for its SHA-1 and look it up in redump's list (a background task: it reads 4-8 GB). */
export const checkGameRip = createServerFn({ method: 'POST' }).middleware([authed])
  .validator((d: { id: string }) => d)
  .handler(async ({ data }) => {
    const g = await gameSource(data.id)
    if (g.disc.platform !== 'ps2') throw new Error('Only PlayStation 2 images can be checked.')
    const task = addTask(`Check ${path.basename(g.folder)} against redump`, [g.folder], async (update) => {
      const list = await ps2List()
      const total = (await fs.stat(g.iso)).size
      const started = Date.now()
      update({ message: `Reading ${path.basename(g.iso)}`, transfer: { done: 0, total, rate: null } })
      const sha1 = await hashIso(g.iso, (fraction, bytes) => {
        const seconds = (Date.now() - started) / 1000
        update({ progress: Math.round(fraction * 100), transfer: { done: bytes, total, rate: seconds > 1 ? bytes / seconds : null } })
      })
      update({ transfer: null })
      const match = exactMatch(list, total, sha1)
      if (match) return `Perfect copy: matches redump's ${match.name}.`
      const alike = sameSize(list, total)
      if (alike.length && alike.every((e) => e.media === 'cd')) return `${alike[0].name} is a CD game: redump's copy is a raw BIN/CUE image, so its checksum can't be compared with an ISO.`
      return alike.some((e) => e.media === 'dvd')
        ? `No match: redump lists a disc of this size, but with a different checksum. The copy probably has read errors: clean the disc and rip it again.`
        : `No match: no disc in redump's list has this size and checksum (${formatSize(total)}). It may be missing from the list, or the copy is incomplete.`
    })
    return { taskId: task.id }
  })

/** Where a game would be filed under the name typed so far, and whether that's possible. */
export const checkGameTarget = createServerFn({ method: 'GET' }).middleware([authed])
  .validator((d: { id: string; name: string }) => d)
  .handler(async ({ data }) => {
    const g = await gameSource(data.id)
    const problems = await gamesShareProblems()
    try {
      const { dest, rel } = gameDest(g.disc.platform, data.name)
      return { rel, dest, exists: problems.length ? false : await exists(dest), problems, error: '' }
    } catch (e) {
      return { rel: '', dest: '', exists: false, problems, error: (e as Error).message }
    }
  })

export const saveGame = createServerFn({ method: 'POST' }).middleware([authed])
  .validator((d: { id: string; name: string }) => d)
  .handler(async ({ data }) => {
    const g = await gameSource(data.id)
    if (g.disc.platform !== 'ps2') throw new Error("PlayStation (PS1) discs can't be saved yet: ARM's copy of them is incomplete.")
    const { dest } = gameDest(g.disc.platform, data.name)
    const problems = await gamesShareProblems()
    if (problems.length) throw new Error(problems.join(' '))
    if (await exists(dest)) throw new Error(`${dest} is already in the games library.`)
    const label = armJobForFolder(g.folder)?.label ?? ''
    const total = (await fs.stat(g.iso)).size
    const task = addTask(`Save ${path.basename(dest)}`, [g.folder], async (update) => {
      update({ message: `Copying ${path.basename(dest)}`, transfer: { done: 0, total, rate: null } })
      await moveFile(g.iso, dest, (r) => update({ progress: Math.round((Math.min(r.bytes, total) / (total || 1)) * 100), transfer: { done: Math.min(r.bytes, total), total, rate: r.rate } }))
      await removeEmptyDirs(g.folder)
      const leftovers = await fs.readdir(g.folder).catch(() => [] as string[])
      if (leftovers.length) await moveToRejected(g.folder, g.kind)
      else await fs.rmdir(g.folder).catch(() => {})
      recordSave({ kind: 'game', label: label || null, title: data.name.trim(), year: '', tmdb_id: null, mb_albumid: null, nas_path: dest })
      return `Saved to ${dest}${leftovers.length ? '; the rest of the folder moved to Rejected' : ''}.`
    })
    return { taskId: task.id }
  })

// -------------------------------------------------------------- rejected --

const ORIGIN = '.rip-review-origin'

async function moveToRejected(src: string, kind: string) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)
  const dest = path.join(config.rejected, `${kind}-${path.basename(src)}-${stamp}`)
  await fs.mkdir(config.rejected, { recursive: true })
  await fs.rename(src, dest)
  await fs.writeFile(path.join(dest, ORIGIN), src)
  return dest
}

export const rejectRip = createServerFn({ method: 'POST' }).middleware([authed])
  .validator((d: { kind: 'video' | 'album'; id: string }) => d)
  .handler(async ({ data }) => {
    if (data.kind === 'video') {
      const { folder, kind } = videoRipPath(data.id)
      if (lockedPaths().has(folder)) throw new Error('This rip is being saved.')
      return { dest: await moveToRejected(folder, kind) }
    }
    const dir = fromId(config.musicStaging, data.id)
    if (lockedPaths().has(dir)) throw new Error('This album is being imported.')
    const dest = await moveToRejected(dir, 'music')
    await removeEmptyDirs(config.musicStaging)
    return { dest }
  })

export const listRejected = createServerFn({ method: 'GET' }).middleware([authed]).handler(async () => {
  let names: string[] = []
  try {
    names = (await fs.readdir(config.rejected)).filter((n) => !n.startsWith('.'))
  } catch {}
  return Promise.all(
    names.sort().map(async (name) => {
      const p = path.join(config.rejected, name)
      const origin = await fs.readFile(path.join(p, ORIGIN), 'utf8').catch(() => null)
      const st = await fs.stat(p)
      return { name, size: st.isDirectory() ? await dirSize(p) : st.size, origin, modified: st.mtimeMs }
    }),
  )
})

export const restoreRejected = createServerFn({ method: 'POST' }).middleware([authed])
  .validator((d: { name: string }) => d)
  .handler(async ({ data }) => {
    const src = path.join(config.rejected, data.name)
    assertInside(config.rejected, src)
    const origin = (await fs.readFile(path.join(src, ORIGIN), 'utf8').catch(() => '')).trim()
    const dest = origin || path.join(config.completed, 'unidentified', data.name)
    if (!dest.startsWith(config.completed + path.sep) && !dest.startsWith(config.musicStaging + path.sep)) throw new Error('Unknown origin')
    if (await exists(dest)) throw new Error(`${dest} already exists in staging.`)
    await fs.mkdir(path.dirname(dest), { recursive: true })
    await fs.rm(path.join(src, ORIGIN), { force: true })
    await fs.rename(src, dest)
    return { dest }
  })

export const deleteRejected = createServerFn({ method: 'POST' }).middleware([authed])
  .validator((d: { name: string }) => d)
  .handler(async ({ data }) => {
    const target = path.join(config.rejected, data.name)
    assertInside(config.rejected, target)
    await fs.rm(target, { recursive: true, force: true })
    return { ok: true }
  })

// ----------------------------------------------------------------- music --

export const getAlbumRip = createServerFn({ method: 'GET' }).middleware([authed])
  .validator((d: { id: string }) => d)
  .handler(async ({ data }) => {
    const dir = fromId(config.musicStaging, data.id)
    if (!(await exists(dir))) throw new Error('This album is no longer in staging.')
    const album = await readAlbum(dir)
    return { id: data.id, rel: path.relative(config.musicStaging, dir), ...album }
  })

export const mbSearch = createServerFn({ method: 'GET' }).middleware([authed])
  .validator((d: { artist: string; album: string; tracks?: number }) => d)
  .handler(async ({ data }) => searchReleases(data))

export const mbRelease = createServerFn({ method: 'GET' }).middleware([authed])
  .validator((d: { idOrUrl: string }) => d)
  .handler(async ({ data }) => {
    const id = parseMbid(data.idOrUrl)
    if (!id) throw new Error('Not a MusicBrainz release ID or URL.')
    const [release, inLibrary] = await Promise.all([getRelease(id), beets.albumsByMbid(id)])
    return { release, inLibrary }
  })

export const importAlbum = createServerFn({ method: 'POST' }).middleware([authed])
  .validator((d: { id: string; mbid: string | null; title: string; year: string }) => d)
  .handler(async ({ data }) => {
    const dir = fromId(config.musicStaging, data.id)
    const problems = await mountProblems([config.musicFlacDir, config.musicMp3Dir])
    if (problems.length) throw new Error(problems.join(' '))
    if (data.mbid && (await beets.albumsByMbid(data.mbid)).length) throw new Error('This release is already in the music library.')
    const task = addTask(`Import ${data.title || path.basename(dir)}`, [dir], async (update) => {
      update({ message: 'Tagging and filing with beets (cover art, genre)...' })
      await beets.importAlbum(dir, data.mbid)
      update({ progress: 60, message: 'Making the MP3 copy for Navidrome...' })
      await beets.syncMp3(data.mbid ? [`mb_albumid:${data.mbid}`] : [])
      // abcde leaves cover art and similar files behind
      for (const f of await fs.readdir(dir).catch(() => [] as string[])) {
        if (!AUDIO_EXT.has(path.extname(f).toLowerCase())) await fs.rm(path.join(dir, f), { force: true, recursive: true })
      }
      await removeEmptyDirs(config.musicStaging)
      recordSave({ kind: 'music', label: null, title: data.title, year: data.year, tmdb_id: null, mb_albumid: data.mbid, nas_path: config.musicFlacDir })
      return 'Imported to the FLAC library and MP3 copy made.'
    })
    return { taskId: task.id }
  })

// --------------------------------------------------------------- library --

export const getLibrary = createServerFn({ method: 'GET' }).middleware([authed])
  .validator((d: { type: 'movies' | 'tv' | 'music'; search: string }) => d)
  .handler(async ({ data }) => {
    const q = data.search.trim().toLowerCase()
    const movies =
      data.type === 'movies' ? (await scanMovies()).filter((m) => !q || m.name.toLowerCase().includes(q)).map((m) => ({ ...m, reviewId: libraryMovieId(m.name) })) : []
    const shows = data.type === 'tv' ? (await scanShows()).filter((s) => !q || s.name.toLowerCase().includes(q)) : []
    const albums = data.type === 'music' ? await beets.libraryAlbums(data.search) : []
    return { type: data.type, movies, shows, albums }
  })

export const renameMovie = createServerFn({ method: 'POST' }).middleware([authed])
  .validator((d: { name: string; title: string; year: string; tmdbId: string | null; includeTmdbId: boolean }) => d)
  .handler(async ({ data }) => {
    const from = path.join(config.moviesDir, data.name)
    assertInside(config.moviesDir, from)
    if (!data.title.trim()) throw new Error('Title is required.')
    const to = path.join(config.moviesDir, folderName(data.title.trim(), data.year, data.tmdbId, data.includeTmdbId))
    // Rename the files named after the folder first ("Old (Year).mkv", "Old (Year) - 4K.mkv")
    for (const r of renamesForFolder(await movieFolderFiles(data.name), data.name, path.basename(to)))
      await renameInLibrary(config.moviesDir, path.join(from, r.from), path.join(from, r.to))
    await renameInLibrary(config.moviesDir, from, to)
    return { name: path.basename(to) }
  })

export const renameShow = createServerFn({ method: 'POST' }).middleware([authed])
  .validator((d: { name: string; title: string; year: string; tmdbId: string | null; includeTmdbId: boolean }) => d)
  .handler(async ({ data }) => {
    const from = path.join(config.tvDir, data.name)
    assertInside(config.tvDir, from)
    const oldTitle = parseFolderName(data.name).title
    const title = data.title.trim()
    if (!title) throw new Error('Title is required.')
    if (oldTitle !== title) {
      for (const s of await fs.readdir(from, { withFileTypes: true })) {
        if (!s.isDirectory()) continue
        for (const f of await fs.readdir(path.join(from, s.name))) {
          if (f.startsWith(`${oldTitle} - `)) await renameInLibrary(config.tvDir, path.join(from, s.name, f), path.join(from, s.name, title + f.slice(oldTitle.length)))
        }
      }
    }
    const to = path.join(config.tvDir, folderName(title, data.year, data.tmdbId, data.includeTmdbId))
    await renameInLibrary(config.tvDir, from, to)
    return { name: path.basename(to) }
  })

/** Rename a season's episode files to new numbers/names, safely (via temporary names). */
export const renumberSeason = createServerFn({ method: 'POST' }).middleware([authed])
  .validator((d: { show: string; seasonFolder: string; season: number; episodes: { file: string; episode: number; name: string }[] }) => d)
  .handler(async ({ data }) => {
    const dir = path.join(config.tvDir, data.show, data.seasonFolder)
    assertInside(config.tvDir, dir)
    const showTitle = parseFolderName(data.show).title
    const width = Math.max(2, String(Math.max(...data.episodes.map((e) => e.episode))).length)
    const targets = data.episodes.map((e) => {
      const ext = path.extname(e.file)
      const name = e.name.trim() ? ` - ${e.name.trim().replace(/[\\/:*?"<>|]/g, '')}` : ''
      return { from: e.file, to: `${showTitle} - S${String(data.season).padStart(2, '0')}E${String(e.episode).padStart(width, '0')}${name}${ext}` }
    })
    if (new Set(targets.map((t) => t.to.toLowerCase())).size !== targets.length) throw new Error('Two episodes would get the same name.')
    const existing = new Set(await fs.readdir(dir))
    for (const t of targets) if (!existing.has(t.from)) throw new Error(`${t.from} is not in this season.`)
    const temp = targets.map((t, i) => ({ ...t, tmp: `.renumber-${Date.now()}-${i}${path.extname(t.from)}` }))
    for (const t of temp) await fs.rename(path.join(dir, t.from), path.join(dir, t.tmp))
    for (const t of temp) await fs.rename(path.join(dir, t.tmp), path.join(dir, t.to))
    return { renamed: targets.filter((t) => t.from !== t.to).length }
  })

export const editAlbum = createServerFn({ method: 'POST' }).middleware([authed])
  .validator((d: { id: string; fields: Record<string, string> }) => d)
  .handler(async ({ data }) => {
    const album = await beets.albumById(data.id)
    const task = addTask(`Edit ${album.albumartist} - ${album.album}`, [], async (update) => {
      update({ message: 'Updating tags...' })
      // the MP3 folder is named after the current tags, so remove it before they change
      await beets.removeMp3Copy(album.path)
      await beets.modifyAlbum(data.id, data.fields)
      update({ progress: 50, message: 'Rebuilding the MP3 copy...' })
      await beets.syncMp3([`id:${data.id}`])
      return 'Album updated and MP3 copy rebuilt.'
    })
    return { taskId: task.id }
  })

export const rematchAlbum = createServerFn({ method: 'POST' }).middleware([authed])
  .validator((d: { id: string; mbid: string }) => d)
  .handler(async ({ data }) => {
    const mbid = parseMbid(data.mbid)
    if (!mbid) throw new Error('Not a MusicBrainz release ID or URL.')
    const album = await beets.albumById(data.id)
    const task = addTask(`Re-match ${album.albumartist} - ${album.album}`, [], async (update) => {
      update({ message: 'Re-tagging with the chosen release...' })
      // the old MP3 folder is named after the old tags, so remove it before re-tagging
      await beets.removeMp3Copy(album.path)
      await beets.rematchAlbum(data.id, mbid)
      update({ progress: 60, message: 'Rebuilding the MP3 copy...' })
      await beets.syncMp3([`mb_albumid:${mbid}`])
      return 'Album re-matched and MP3 copy rebuilt.'
    })
    return { taskId: task.id }
  })

export const rebuildAlbumMp3 = createServerFn({ method: 'POST' }).middleware([authed])
  .validator((d: { id: string }) => d)
  .handler(async ({ data }) => {
    const album = await beets.albumById(data.id)
    const task = addTask(`Rebuild MP3s: ${album.albumartist} - ${album.album}`, [], async () => {
      await beets.rebuildMp3(data.id)
      return 'MP3 copy rebuilt.'
    })
    return { taskId: task.id }
  })

// --------------------------------------------------------------- tracker --
// The hand-kept list of discs to buy, rip and check again (src/server/tracker.ts checks every input).

export const getTracker = createServerFn({ method: 'GET' }).middleware([authed]).handler(async () => tracker.listTracker())

export const addToTracker = createServerFn({ method: 'POST' }).middleware([authed])
  .validator((d: { items: TrackerInput[] }) => d)
  .handler(async ({ data }) => tracker.addTrackerItems(data?.items))

export const updateTrackerItem = createServerFn({ method: 'POST' }).middleware([authed])
  .validator((d: { id: number; changes: Partial<TrackerInput> }) => d)
  .handler(async ({ data }) => tracker.updateTrackerItem(data?.id, data?.changes))

/** What's in the movie and TV libraries, for the "In library" column. The page matches its rows against it. */
export const getTrackerLibrary = createServerFn({ method: 'GET' }).middleware([authed]).handler(async () => libraryIndex())

export const deleteTrackerItem = createServerFn({ method: 'POST' }).middleware([authed])
  .validator((d: { id: number }) => d)
  .handler(async ({ data }) => tracker.deleteTrackerItem(data?.id))

/** A barcode scanned on the Tracker page: look the disc up in TheDiscDB and add what it finds. */
export const scanBarcode = createServerFn({ method: 'POST' }).middleware([authed])
  .validator((d: { code: string; status: ScanStatus }) => d)
  .handler(async ({ data }) => tracker.addByBarcode(data?.code, data?.status))

export const getRecentSaves = createServerFn({ method: 'GET' }).middleware([authed]).handler(async () => recentSaves(50))

export type VideoRoleT = VideoRole
