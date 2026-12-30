// Works out exactly where every file of a reviewed rip goes. Pure, so the UI can show
// a preview and the server can execute the same plan. Unit-tested.
import { cleanName, folderName, pad, type ExtraFolder, type VideoRole } from './media'
import { alignVersions, isVideo, splitPart, unlabelledCopies, versionOf, type FileRename } from './versions'

export type PlanFile = {
  rel: string // path inside the rip folder, e.g. "extras/title_t03.mkv"
  role: VideoRole
  extraFolder?: ExtraFolder
  name?: string // bonus feature or episode name (typed, or from TheDiscDB); empty = keep the file name
  episode?: number // TV: explicit episode number (otherwise firstEpisode + order)
  order?: number // TV: episode order (0-based), used when no explicit number is set
  audio?: number[] // audio tracks to keep (0-based, in the file's order); unset keeps them all
  // Commentary tracks (0-based): each is saved as its own bonus feature, "<name> - Commentary", with the
  // video and only that track, and left out of this file's own copy (audio must then list what it keeps).
  commentary?: number[]
  // TV: this bonus feature is the commentary version of that episode on this disc. It's named after the
  // episode like a commentary track saved on its own: "Show/extras/Show - S01E17 - Name - Commentary.mkv".
  commentaryFor?: number
}

export type VideoSaveInput = {
  type: 'movie' | 'tv'
  title: string
  year: string
  tmdbId: string | null
  includeTmdbId: boolean
  files: PlanFile[]
  // movie
  versionLabel?: string // e.g. "4K": saved as "<folder name> - 4K.mkv" next to an existing copy
  part?: number | null // a movie split over several discs: this disc's part, saved as "<folder name> - 4K - part1.mkv"
  existingMovieFolder?: string | null // with a version label or part: the folder of the copy already on the NAS
  existingFiles?: string[] // the files in that folder (not its subfolders)
  existingLabel?: string // a version label for the copy there that has none
  // tv
  season?: number
  firstEpisode?: number
  episodeNames?: Record<number, string> // episode number -> name (from TMDb)
  existingShowFolder?: string | null // reuse the show's folder name already on the NAS
}

// dest is relative to the movies/tv root. With audio, the saved file keeps only those audio tracks (sorted).
// A copy (a commentary saved on its own) is written from rel without moving it: copies go before rel's own move.
export type PlannedMove = { rel: string; dest: string; audio?: number[]; copy?: true }
// renames are files already in the folder on the NAS (names only) that change so Jellyfin groups the versions.
export type VideoPlan = { moves: PlannedMove[]; reject: string[]; errors: string[]; warnings: string[]; renames: FileRename[]; folder: string }

const ext = (rel: string) => {
  const m = rel.match(/\.[^./]+$/)
  return m ? m[0].toLowerCase() : '.mkv'
}
const base = (rel: string) => rel.split('/').pop() ?? rel
/** File name for a bonus feature: its name if it has one, otherwise ARM's file name. */
const extraFile = (f: PlanFile, prefix: string) => {
  const name = f.name ? cleanName(f.name) : ''
  return name ? `${prefix}${name}${ext(f.rel)}` : `${prefix}${base(f.rel)}`
}

export function planVideoSave(input: VideoSaveInput): VideoPlan {
  const errors: string[] = []
  const title = cleanName(input.title)
  if (!title) errors.push('Set a title.')
  if (input.year && !/^\d{4}$/.test(input.year)) errors.push('Year must be 4 digits.')
  const reject = input.files.filter((f) => f.role === 'playall' || f.role === 'ignore').map((f) => f.rel)
  const moves: PlannedMove[] = []

  if (input.type === 'movie') {
    const typed = input.versionLabel ? cleanName(input.versionLabel) : ''
    // "Extended - part1" typed as the label means the same as choosing part 1
    const { label, part } = input.part ? { label: typed, part: input.part } : splitPart(typed)
    if (part !== null && (!Number.isInteger(part) || part < 1)) errors.push('Part must be 1 or more.')
    if (input.part && splitPart(typed).part !== null) errors.push('Leave the part number out of the version label: it\'s added from "Split over discs".')
    const version = [label, part ? `part${part}` : ''].filter(Boolean).join(' - ')
    const folder = (version && input.existingMovieFolder) || folderName(title, input.year, input.tmdbId, input.includeTmdbId)
    const mains = input.files.filter((f) => f.role === 'main')
    if (mains.length !== 1) errors.push('Choose exactly one main feature.')
    // Jellyfin only groups versions and parts that start with the folder's exact name, [tmdbid-…] included
    const stem = version ? `${folder} - ${version}` : input.year ? `${title} (${input.year})` : title
    for (const f of mains) moves.push({ rel: f.rel, dest: `${folder}/${stem}${ext(f.rel)}` })
    // A second copy's extras would clash with the first copy's (ARM names titles title_t00, title_t01… on every disc)
    const extraPrefix = version ? `${version} - ` : ''
    for (const f of input.files.filter((x) => x.role === 'extra' || x.role === 'episode')) {
      moves.push({ rel: f.rel, dest: `${folder}/${f.extraFolder ?? 'extras'}/${extraFile(f, extraPrefix)}` })
    }
    const plan = finish(moves, reject, errors, folder, input.files)
    return version ? besideExisting(plan, input, label, part) : plan
  }

  // TV
  const season = input.season ?? 1
  const first = input.firstEpisode ?? 1
  if (!Number.isInteger(season) || season < 0) errors.push('Season must be 0 or more.')
  if (!Number.isInteger(first) || first < 1) errors.push('First episode must be 1 or more.')
  const folder = input.existingShowFolder || folderName(title, input.year, input.tmdbId, input.includeTmdbId)
  const episodes = input.files
    .filter((f) => f.role === 'episode')
    .sort((a, b) => (a.episode ?? first + (a.order ?? 0)) - (b.episode ?? first + (b.order ?? 0)))
  if (episodes.length === 0) errors.push('Mark at least one title as an episode.')
  const numbers = episodes.map((f, k) => f.episode ?? first + k)
  if (numbers.some((n) => !Number.isInteger(n) || n < 1)) errors.push('Episode numbers must be 1 or more.')
  if (new Set(numbers).size !== numbers.length) errors.push('Two titles have the same episode number.')
  const width = Math.max(2, String(Math.max(1, ...numbers)).length)
  const episodeDest = new Map<number, string>()
  episodes.forEach((f, k) => {
    const n = numbers[k]
    const rawName = f.name?.trim() || input.episodeNames?.[n] || ''
    const name = rawName ? ` - ${cleanName(rawName)}` : ''
    const dest = `${folder}/Season ${pad(season)}/${title} - S${pad(season)}E${pad(n, width)}${name}${ext(f.rel)}`
    episodeDest.set(n, dest)
    moves.push({ rel: f.rel, dest })
  })
  // Name extras after this disc's episodes: ARM restarts title numbers on every disc, so
  // "title_t04.mkv" from disc 1 and disc 2 would otherwise collide in the show's extras folder.
  const discTag = numbers.length ? ` (E${pad(Math.min(...numbers), width)}-E${pad(Math.max(...numbers), width)})` : ''
  for (const f of input.files.filter((x) => x.role === 'extra' || x.role === 'main')) {
    const of = f.role === 'extra' && f.commentaryFor !== undefined ? episodeDest.get(f.commentaryFor) : undefined
    const dest = of ? commentaryDest(of.replace(/\.[^./]+$/, ext(f.rel)), folder) : `${folder}/${f.extraFolder ?? 'extras'}/${extraFile(f, `S${pad(season)}${discTag} `)}`
    moves.push({ rel: f.rel, dest })
  }
  return finish(moves, reject, errors, folder, input.files)
}

function finish(moves: PlannedMove[], reject: string[], errors: string[], folder: string, files: PlanFile[]): VideoPlan {
  const byRel = new Map(files.map((f) => [f.rel, f]))
  const copies: PlannedMove[] = []
  for (const m of moves) {
    const f = byRel.get(m.rel)
    const commentary = f?.commentary?.length ? [...new Set(f.commentary)].sort((a, b) => a - b) : []
    if (commentary.some((n) => !Number.isInteger(n) || n < 0)) {
      errors.push(`Commentary track numbers in ${m.rel} must be whole numbers, 0 or more.`)
      continue
    }
    const audio = f?.audio?.filter((n) => !commentary.includes(n))
    if (audio) {
      if (!audio.length) errors.push(commentary.length ? `Every audio track kept in ${m.rel} is a commentary: keep one of its other tracks, or make it a bonus feature.` : `Keep at least one audio track in ${m.rel}.`)
      else if (audio.some((n) => !Number.isInteger(n) || n < 0)) errors.push(`Audio track numbers in ${m.rel} must be whole numbers, 0 or more.`)
      else m.audio = [...new Set(audio)].sort((a, b) => a - b)
    }
    commentary.forEach((track, k) => {
      copies.push({ rel: m.rel, dest: commentaryDest(m.dest, folder, commentary.length > 1 ? k + 1 : 0), audio: [track], copy: true })
    })
  }
  // Each commentary is listed right after the title it comes from
  const all = moves.flatMap((m) => [m, ...copies.filter((c) => c.rel === m.rel)])
  const clashes = clashingDests(all)
  const clashing = all.filter((m) => clashes.has(destKey(m.dest)))
  if (clashing.length) errors.push(`${clashing.length} titles would be saved to the same file name. They're marked below.`)
  return { moves: all, reject, errors, warnings: [], renames: [], folder }
}

/** Fit a version (or part) in with the copies already in its folder, so Jellyfin shows them all as one movie. */
function besideExisting(plan: VideoPlan, input: VideoSaveInput, label: string, part: number | null): VideoPlan {
  const { folder, errors, warnings } = plan
  const files = (input.existingMovieFolder && input.existingFiles) || []
  const existingLabel = input.existingLabel ? cleanName(input.existingLabel) : ''
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
  const versions = files.flatMap((f) => versionOf(f, folder) ?? [])
  const unlabelled = unlabelledCopies(files, folder)

  plan.renames = alignVersions(files, folder, existingLabel)
  const staying = new Set(files.filter((f) => !plan.renames.some((r) => r.from === f)).map((f) => f.toLowerCase()))
  const taken = plan.renames.filter((r) => staying.has(r.to.toLowerCase()))
  if (taken.length) errors.push(`Can't rename the copy on the NAS: ${taken.map((r) => r.to).join(', ')} already exists.`)
  if (unlabelled.length && existingLabel && same(existingLabel, label)) errors.push('Give this rip and the copy on the NAS different version labels.')
  // The unlabelled copy would be the version Jellyfin lists first, and it only plays every part of that one
  if (part && unlabelled.length && !existingLabel)
    errors.push(`Give the copy already on the NAS a version label too (e.g. "Theatrical"). Without one, Jellyfin plays only the first part of this version.`)

  for (const f of files) {
    if (isVideo(f) && !versions.some((v) => v.file === f))
      warnings.push(`${f} on the NAS isn't named after its folder, so Jellyfin will list these as separate movies. Rename it first with "Review titles" on the Library page.`)
  }
  if (part) {
    if (part > 1 && !versions.some((v) => v.part === part - 1 && same(v.label, label)))
      warnings.push(`Part ${part - 1} of this version isn't on the NAS yet. Every part needs the same title, year and version label.`)
    const otherSplit = versions.find((v) => v.part && !same(v.label, label))
    if (otherSplit)
      warnings.push(`Another version here is split into parts too (${otherSplit.file}). Jellyfin plays all the parts of only one version, so join one version's parts into a single file (e.g. with MKVToolNix).`)
  }
  return plan
}

/**
 * Where a title's commentary goes: next to it when the title is itself a bonus feature, otherwise in the
 * folder's extras/, named after the title: "Heat (1995)/extras/Heat (1995) - Commentary.mkv",
 * "Show/extras/Show - S01E03 - Name - Commentary.mkv". With several, they're numbered from 1.
 */
export function commentaryDest(dest: string, folder: string, number = 0): string {
  const slash = dest.lastIndexOf('/')
  const dir = dest.slice(0, slash)
  const file = dest.slice(slash + 1)
  const dot = file.lastIndexOf('.')
  const [stem, extension] = dot > 0 ? [file.slice(0, dot), file.slice(dot)] : [file, '.mkv']
  // The title's own folder is the movie's folder or a season's; anything else under it is a bonus-feature folder
  const inExtras = dir.startsWith(`${folder}/`) && !/\/Season \d+$/.test(dir)
  return `${inExtras ? dir : `${folder}/extras`}/${stem} - Commentary${number ? ` ${number}` : ''}${extension}`
}

/** Destinations are compared case-insensitively: the NAS share may not tell "X.mkv" from "x.mkv". */
export const destKey = (dest: string) => dest.toLowerCase()

/** The destinations (as destKey) that more than one move would be saved to. */
export function clashingDests(moves: PlannedMove[]): Set<string> {
  const seen = new Set<string>()
  const clashes = new Set<string>()
  for (const m of moves) {
    const key = destKey(m.dest)
    if (seen.has(key)) clashes.add(key)
    seen.add(key)
  }
  return clashes
}
