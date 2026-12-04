// Works out exactly where every file of a reviewed rip goes. Pure, so the UI can show
// a preview and the server can execute the same plan. Unit-tested.
import { cleanName, folderName, pad, type ExtraFolder, type VideoRole } from './media'

export type PlanFile = {
  rel: string // path inside the rip folder, e.g. "extras/title_t03.mkv"
  role: VideoRole
  extraFolder?: ExtraFolder
  order?: number // episode order (0-based) for TV
}

export type VideoSaveInput = {
  type: 'movie' | 'tv'
  title: string
  year: string
  tmdbId: string | null
  includeTmdbId: boolean
  files: PlanFile[]
  // movie
  versionLabel?: string // e.g. "4K": saved as "Heat (1995) - 4K.mkv" next to an existing copy
  existingMovieFolder?: string | null // with a version label: the folder of the copy already on the NAS
  // tv
  season?: number
  firstEpisode?: number
  episodeNames?: Record<number, string> // episode number -> name (from TMDb)
  existingShowFolder?: string | null // reuse the show's folder name already on the NAS
}

export type PlannedMove = { rel: string; dest: string } // dest is relative to the movies/tv root
export type VideoPlan = { moves: PlannedMove[]; reject: string[]; errors: string[]; folder: string }

const ext = (rel: string) => {
  const m = rel.match(/\.[^./]+$/)
  return m ? m[0].toLowerCase() : '.mkv'
}
const base = (rel: string) => rel.split('/').pop() ?? rel

export function planVideoSave(input: VideoSaveInput): VideoPlan {
  const errors: string[] = []
  const title = cleanName(input.title)
  if (!title) errors.push('Set a title.')
  if (input.year && !/^\d{4}$/.test(input.year)) errors.push('Year must be 4 digits.')
  const reject = input.files.filter((f) => f.role === 'playall' || f.role === 'ignore').map((f) => f.rel)
  const moves: PlannedMove[] = []

  if (input.type === 'movie') {
    const label = input.versionLabel ? cleanName(input.versionLabel) : ''
    const folder = (label && input.existingMovieFolder) || folderName(title, input.year, input.tmdbId, input.includeTmdbId)
    const mains = input.files.filter((f) => f.role === 'main')
    if (mains.length !== 1) errors.push('Choose exactly one main feature.')
    const stem = (input.year ? `${title} (${input.year})` : title) + (label ? ` - ${label}` : '')
    for (const f of mains) moves.push({ rel: f.rel, dest: `${folder}/${stem}${ext(f.rel)}` })
    // A second copy's extras would clash with the first copy's (ARM names titles title_t00, title_t01… on every disc)
    const extraPrefix = label ? `${label} - ` : ''
    for (const f of input.files.filter((x) => x.role === 'extra' || x.role === 'episode')) {
      moves.push({ rel: f.rel, dest: `${folder}/${f.extraFolder ?? 'extras'}/${extraPrefix}${base(f.rel)}` })
    }
    return finish(moves, reject, errors, folder)
  }

  // TV
  const season = input.season ?? 1
  const first = input.firstEpisode ?? 1
  if (!Number.isInteger(season) || season < 0) errors.push('Season must be 0 or more.')
  if (!Number.isInteger(first) || first < 1) errors.push('First episode must be 1 or more.')
  const folder = input.existingShowFolder || folderName(title, input.year, input.tmdbId, input.includeTmdbId)
  const episodes = input.files
    .filter((f) => f.role === 'episode')
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
  if (episodes.length === 0) errors.push('Mark at least one title as an episode.')
  const width = Math.max(2, String(first + episodes.length - 1).length)
  episodes.forEach((f, k) => {
    const n = first + k
    const name = input.episodeNames?.[n] ? ` - ${cleanName(input.episodeNames[n])}` : ''
    moves.push({ rel: f.rel, dest: `${folder}/Season ${pad(season)}/${title} - S${pad(season)}E${pad(n, width)}${name}${ext(f.rel)}` })
  })
  // Name extras after this disc's episodes: ARM restarts title numbers on every disc, so
  // "title_t04.mkv" from disc 1 and disc 2 would otherwise collide in the show's extras folder.
  const discTag = episodes.length ? ` (E${pad(first, width)}-E${pad(first + episodes.length - 1, width)})` : ''
  for (const f of input.files.filter((x) => x.role === 'extra' || x.role === 'main')) {
    moves.push({ rel: f.rel, dest: `${folder}/${f.extraFolder ?? 'extras'}/S${pad(season)}${discTag} ${base(f.rel)}` })
  }
  return finish(moves, reject, errors, folder)
}

function finish(moves: PlannedMove[], reject: string[], errors: string[], folder: string): VideoPlan {
  const dests = moves.map((m) => m.dest.toLowerCase())
  if (new Set(dests).size !== dests.length) errors.push('Two titles would be saved to the same file name.')
  return { moves, reject, errors, folder }
}
