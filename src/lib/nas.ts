// What a TV rip under review adds to the show already on the NAS: each episode of the season
// lined up with the file(s) already there and the title(s) this disc would save as it, plus bonus features.
// Pure, so the review page's season table is unit-tested.

/** A show as it is on the NAS: its season folders' episodes, and its own bonus-feature folders. */
export type NasShow = {
  name: string
  seasons: { season: number; episodes: { file: string; episode: number }[] }[]
  extras: { folder: string; files: string[] }[]
}

/**
 * nas: only on the NAS · incoming: only from this disc · both: on the NAS and from this disc
 * (saving adds a second file for it) · missing: on neither (known from TMDb).
 */
export type EpisodeStatus = 'nas' | 'incoming' | 'both' | 'missing'

export type EpisodeLine = {
  episode: number
  name: string | null // TMDb's name, when known
  nas: string[] // files already on the NAS for this episode
  incoming: string[] // this disc's titles (rel) that would be saved as it
  status: EpisodeStatus
}

type Move = { rel: string; dest: string }

const seasonOf = (folder: string) => {
  const m = folder.match(/^season\s*(\d+)$/i)
  return m ? Number(m[1]) : folder.toLowerCase() === 'specials' ? 0 : null
}

/** "Avatar (2005)/Season 01/x.mkv" -> its folder under the show and its file name. */
const split = (dest: string) => {
  const parts = dest.split('/')
  return { sub: parts.length > 2 ? parts[parts.length - 2] : '', file: parts[parts.length - 1] }
}

/**
 * Every episode of one season: on the NAS, from this disc, both, or missing (when TMDb lists it).
 * `incoming` is this disc's episodes, each with the number it would be saved as in this season.
 */
export function seasonOverview(input: {
  season: number
  show: NasShow | null
  incoming: { rel: string; episode: number }[]
  tmdb?: { number: number; name: string }[]
}): EpisodeLine[] {
  const lines = new Map<number, EpisodeLine>()
  const line = (n: number) => {
    let l = lines.get(n)
    if (!l) lines.set(n, (l = { episode: n, name: null, nas: [], incoming: [], status: 'missing' }))
    return l
  }
  for (const e of input.show?.seasons.find((s) => s.season === input.season)?.episodes ?? []) line(e.episode).nas.push(e.file)
  for (const t of input.incoming) if (Number.isInteger(t.episode) && t.episode > 0) line(t.episode).incoming.push(t.rel)
  for (const t of input.tmdb ?? []) line(t.number).name = t.name
  for (const l of lines.values()) {
    l.status = l.nas.length && l.incoming.length ? 'both' : l.nas.length ? 'nas' : l.incoming.length ? 'incoming' : 'missing'
  }
  return [...lines.values()].sort((a, b) => a.episode - b.episode)
}

/** This disc's bonus features (files going to a show folder that isn't a season). */
export function incomingExtras(moves: Move[]): { rel: string; folder: string; file: string }[] {
  return moves.flatMap((m) => {
    const { sub, file } = split(m.dest)
    return sub && seasonOf(sub) === null ? [{ rel: m.rel, folder: sub, file }] : []
  })
}

/** Whether a name typed for an episode (or TheDiscDB's) is TMDb's name for it, ignoring case and punctuation. */
export function sameEpisodeName(a: string, b: string) {
  const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
  return norm(a) === norm(b)
}

/** "E01–E16, E18" for a list of episode numbers. */
export function episodeRanges(numbers: number[], width = 2) {
  const pad = (n: number) => `E${String(n).padStart(width, '0')}`
  const sorted = [...new Set(numbers)].sort((a, b) => a - b)
  const out: string[] = []
  for (let i = 0; i < sorted.length; ) {
    let j = i
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++
    out.push(j > i ? `${pad(sorted[i])}–${pad(sorted[j])}` : pad(sorted[i]))
    i = j + 1
  }
  return out.join(', ')
}
