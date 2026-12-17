// Match a rip's titles to a disc catalogued on TheDiscDB (thediscdb.com) by length and
// title order, and turn the matches into suggestions: main feature, named bonus features
// in the right Jellyfin folder, and TV episode numbers and names. Pure, so it's unit-tested
// against real TheDiscDB data. Ported from the matching ideas in discdb-renamer.
import type { ExtraFolder, VideoRole } from './media'

// --- TheDiscDB GraphQL shapes (only the fields we ask for) -------------------------------
export type DdbItem = { title: string; type: string; season?: string | number | null; episode?: string | number | null }
export type DdbTitle = { index: number; duration: string | null; size?: number | null; itemType?: string | null; item: DdbItem | null }
export type DdbDisc = { index?: number; name: string; format: string; titles: DdbTitle[] }
export type DdbRelease = { title: string; year?: number | null; upc?: string | null; discs: DdbDisc[] }
export type DdbMedia = { title: string; year: number | null; type: string; externalids?: { tmdb?: string | null; imdb?: string | null } | null; releases: DdbRelease[] }

/** One audio track of a rip file, as ffprobe reports it. */
export type AudioTrack = { language: string | null; codec: string; channels: number | null; title: string | null }

export type RipFile = { rel: string; length: number | null; audio?: AudioTrack[] }

export type Suggestion = {
  rel: string
  role: VideoRole
  extraFolder?: ExtraFolder
  name?: string
  season?: number
  episode?: number
  audio?: number[] // 0-based audio tracks to keep when saving; absent = all of them
  commentaryFor?: number // a bonus feature that is the commentary version of this episode
  note: string // shown under the file name, e.g. "TheDiscDB: Featurette · The Making of HEAT"
}

export type DiscMatch = {
  media: string
  year: number | null
  type: 'movie' | 'tv'
  tmdbId: string | null
  release: string
  disc: string
  format: string
  named: number // rip titles matched to a named title on the disc
  matched: number // rip titles matched to any title on the disc
  total: number // rip titles we could measure
  season: number | null // most common season among matched episodes
  suggestions: Suggestion[]
}

const TOLERANCE = 3 // seconds: HandBrake's re-encode keeps lengths within about a second

/** "2:50:27" / "23:18" / 1234 -> seconds */
export function parseDuration(v: string | number | null | undefined): number | null {
  if (v === null || v === undefined || v === '') return null
  if (typeof v === 'number') return v
  const parts = v.trim().split(':').map(Number)
  if (parts.some((n) => !Number.isFinite(n))) return null
  return parts.reduce((acc, n) => acc * 60 + n, 0)
}

const toInt = (v: unknown) => {
  const s = String(v ?? '').trim()
  return /^\d+$/.test(s) ? Number(s) : null
}

/** Jellyfin extras folder for a TheDiscDB item type. */
export function extraFolderFor(type: string): ExtraFolder {
  const t = type.toLowerCase().replace(/[\s_-]/g, '')
  if (t.includes('featurette')) return 'featurettes'
  if (t.includes('deleted')) return 'deleted scenes'
  if (t.includes('trailer') || t.includes('teaser')) return 'trailers'
  if (t.includes('interview')) return 'interviews'
  if (t.includes('behindthescenes') || t.includes('making')) return 'behind the scenes'
  if (t === 'scene' || t === 'scenes') return 'scenes'
  if (t.includes('short')) return 'shorts'
  return 'extras'
}

// " - With Commentary", " (Commentary and Regular Audio Tracks)": a suffix naming a commentary version
const COMMENTARY_SUFFIX = /\s*[-–(]\s*(?:with\s+)?(?:audio\s+)?commentary\b.*$/i

/** "Jet - No Intro" / "Jet - With Commentary" -> "Jet" (versions of the same episode share a name). */
export function cleanEpisodeName(title: string) {
  return title
    .trim()
    .replace(COMMENTARY_SUFFIX, '')
    .replace(/\s*[-–(]\s*(no|with|without)\s+intro\)?\s*$/i, '')
    .trim()
}

/**
 * How TheDiscDB's name says an episode's audio differs: a commentary version ("- With Commentary"),
 * which may also carry the regular soundtrack ("- With Commentary and Regular Audio Tracks").
 */
export function commentaryVariant(title: string): { commentary: boolean; regularToo: boolean } {
  const m = title.trim().match(COMMENTARY_SUFFIX)
  if (!m) return { commentary: false, regularToo: false }
  return { commentary: true, regularToo: /\b(regular|original|normal|standard|feature)\b/i.test(m[0]) }
}

const trackKey = (t: AudioTrack) => `${t.language ?? ''}|${t.codec}|${t.channels ?? ''}`

/**
 * The tracks of `more` that `fewer` doesn't have, when `more` has every track of `fewer` (matched by
 * language, codec and channels) and something besides; otherwise null. 0-based track numbers of `more`.
 * When a track of `fewer` matches more than one, the first is taken, or the last with `fromEnd`
 * (a commentary track usually comes after the regular soundtrack's).
 */
export function extraTracks(more: AudioTrack[], fewer: AudioTrack[], fromEnd = false): number[] | null {
  const left = more.map((t, i) => ({ i, key: trackKey(t) }))
  for (const t of fewer) {
    const at = fromEnd ? left.findLastIndex((x) => x.key === trackKey(t)) : left.findIndex((x) => x.key === trackKey(t))
    if (at < 0) return null
    left.splice(at, 1)
  }
  return left.length ? left.map((x) => x.i) : null
}

const ripIndex = (rel: string) => {
  const m = rel.match(/_t(\d+)\.[^.]+$/i)
  return m ? Number(m[1]) : null
}

type Pair = { file: number; title: number; diff: number }

/**
 * Pair rip files with disc titles by length. Files named title_tNN keep MakeMKV's disc
 * order, so they are aligned in order (like a diff) — this tells apart titles of the same
 * length. Other files (e.g. the main feature ARM already renamed) are matched by length.
 */
export function alignTitles(files: RipFile[], titles: DdbTitle[]): Pair[] {
  const lens = titles.map((t) => parseDuration(t.duration))
  const close = (fl: number | null, ti: number) => fl !== null && lens[ti] !== null && Math.abs(fl - (lens[ti] as number)) <= TOLERANCE
  const ordered = files.map((f, i) => ({ i, idx: ripIndex(f.rel) })).filter((x) => x.idx !== null).sort((a, b) => (a.idx as number) - (b.idx as number))
  const sortedTitles = titles.map((t, i) => ({ i, idx: t.index })).sort((a, b) => a.idx - b.idx)

  // Longest common subsequence where "equal" means "same length within tolerance";
  // ties broken by smaller total difference.
  const n = ordered.length
  const m = sortedTitles.length
  const best: { count: number; diff: number }[][] = Array.from({ length: n + 1 }, () => Array.from({ length: m + 1 }, () => ({ count: 0, diff: 0 })))
  const better = (a: { count: number; diff: number }, b: { count: number; diff: number }) => a.count > b.count || (a.count === b.count && a.diff < b.diff)
  for (let a = n - 1; a >= 0; a--) {
    for (let b = m - 1; b >= 0; b--) {
      let cell = better(best[a + 1][b], best[a][b + 1]) ? best[a + 1][b] : best[a][b + 1]
      const f = files[ordered[a].i]
      const t = sortedTitles[b].i
      if (close(f.length, t)) {
        const take = { count: best[a + 1][b + 1].count + 1, diff: best[a + 1][b + 1].diff + Math.abs((f.length as number) - (lens[t] as number)) }
        if (better(take, cell)) cell = take
      }
      best[a][b] = cell
    }
  }
  const pairs: Pair[] = []
  let a = 0
  let b = 0
  while (a < n && b < m) {
    const f = files[ordered[a].i]
    const t = sortedTitles[b].i
    if (close(f.length, t)) {
      const take = { count: best[a + 1][b + 1].count + 1, diff: best[a + 1][b + 1].diff + Math.abs((f.length as number) - (lens[t] as number)) }
      if (take.count === best[a][b].count && Math.abs(take.diff - best[a][b].diff) < 1e-9) {
        pairs.push({ file: ordered[a].i, title: t, diff: Math.abs((f.length as number) - (lens[t] as number)) })
        a++
        b++
        continue
      }
    }
    if (best[a + 1][b].count === best[a][b].count && Math.abs(best[a + 1][b].diff - best[a][b].diff) < 1e-9) a++
    else b++
  }

  // Files without a title number: closest unused title by length
  const used = new Set(pairs.map((p) => p.title))
  for (const [i, f] of files.entries()) {
    if (ripIndex(f.rel) !== null || f.length === null) continue
    let pick = -1
    for (let t = 0; t < titles.length; t++) {
      if (used.has(t) || !close(f.length, t)) continue
      if (pick < 0 || Math.abs(f.length - (lens[t] as number)) < Math.abs(f.length - (lens[pick] as number))) pick = t
    }
    if (pick >= 0) {
      used.add(pick)
      pairs.push({ file: i, title: pick, diff: Math.abs(f.length - (lens[pick] as number)) })
    }
  }
  return pairs
}

/** Suggestions for one disc. */
export function suggestFromDisc(files: RipFile[], disc: DdbDisc, kind: 'movie' | 'tv'): Omit<DiscMatch, 'media' | 'year' | 'type' | 'tmdbId' | 'release'> {
  const pairs = alignTitles(files, disc.titles)
  const suggestions: Suggestion[] = []
  const variants = new Map<string, { commentary: boolean; regularToo: boolean }>() // episode rel -> its commentary variant
  const seasons: number[] = []
  for (const p of pairs) {
    const f = files[p.file]
    const item = disc.titles[p.title].item
    if (!item) {
      suggestions.push({ rel: f.rel, role: kind === 'tv' ? 'extra' : 'extra', note: 'On this disc, but not named on TheDiscDB (often a logo or menu).' })
      continue
    }
    const type = item.type || disc.titles[p.title].itemType || ''
    const note = `TheDiscDB: ${type || 'item'} · ${item.title}`
    const lower = type.toLowerCase()
    if (lower === 'mainmovie' || lower === 'main movie') {
      suggestions.push({ rel: f.rel, role: 'main', name: item.title, note })
    } else if (lower === 'episode') {
      const season = toInt(item.season)
      const episode = toInt(item.episode)
      if (episode === null || /play\s*all/i.test(item.title)) {
        suggestions.push({ rel: f.rel, role: 'playall', note })
      } else {
        if (season !== null) seasons.push(season)
        variants.set(f.rel, commentaryVariant(item.title))
        suggestions.push({ rel: f.rel, role: 'episode', season: season ?? undefined, episode, name: cleanEpisodeName(item.title), note })
      }
    } else {
      suggestions.push({ rel: f.rel, role: 'extra', extraFolder: extraFolderFor(type), name: item.title, note })
    }
  }

  // A file the disc has no title for, as long as the main feature, is another copy of it:
  // ARM renames its main feature and can also rip the same title into extras as title_tNN.
  // The numbered copy takes the disc's title, so without this both would stay "main".
  const paired = new Set(pairs.map((p) => p.file))
  const mainLengths = suggestions.filter((s) => s.role === 'main').map((s) => files.find((f) => f.rel === s.rel)?.length ?? null)
  for (const [i, f] of files.entries()) {
    if (paired.has(i) || f.length === null) continue
    if (!mainLengths.some((l) => l !== null && Math.abs(l - (f.length as number)) <= TOLERANCE)) continue
    suggestions.push({ rel: f.rel, role: 'ignore', note: 'Same length as the main feature: another copy of the main feature, so it is set aside.' })
  }

  // The same episode more than once. Versions with different video ("With Intro" / "No Intro"):
  // keep the longest. Commentary versions (same video, other audio): the episode keeps the regular
  // soundtrack and the commentary is saved as its own bonus feature, never as the episode.
  const byEpisode = new Map<string, Suggestion[]>()
  for (const s of suggestions) {
    if (s.role !== 'episode') continue
    const key = `${s.season ?? ''}:${s.episode}`
    byEpisode.set(key, [...(byEpisode.get(key) ?? []), s])
  }
  const fileOf = (rel: string) => files.find((f) => f.rel === rel)
  const lengthOf = (rel: string) => fileOf(rel)?.length ?? 0
  const audioOf = (rel: string) => fileOf(rel)?.audio
  const longestFirst = (list: Suggestion[]) => [...list].sort((x, y) => lengthOf(y.rel) - lengthOf(x.rel))
  for (const group of byEpisode.values()) {
    const plain = longestFirst(group.filter((s) => !variants.get(s.rel)?.commentary))
    if (plain.length === group.length && group.length < 2) continue
    // A commentary version has only the commentary, or the regular soundtrack too: fewer or more audio
    // tracks than the regular version, when the tracks are known; otherwise what TheDiscDB's name says.
    const ref = plain[0] && audioOf(plain[0].rel)
    const carriesRegular = (s: Suggestion) => {
      const tracks = audioOf(s.rel)
      if (ref && tracks && tracks.length !== ref.length) return tracks.length > ref.length
      return variants.get(s.rel)?.regularToo ?? false
    }
    const comm = group.filter((s) => variants.get(s.rel)?.commentary)
    const both = longestFirst(comm.filter(carriesRegular))
    const only = longestFirst(comm.filter((s) => !carriesRegular(s)))

    const episode = plain[0] ?? both[0] ?? null
    const commentary = only[0] ?? (plain[0] ? both[0] : undefined) ?? null
    const n = `E${group[0].episode}`
    for (const s of plain.slice(1)) {
      s.role = 'ignore'
      s.note += ` (another version of ${n}; the longer one is kept)`
    }
    if (episode && episode !== plain[0]) {
      // No copy with only the regular soundtrack: the episode is the copy with both, minus the commentary
      const keep = only[0] && audioOf(episode.rel) && audioOf(only[0].rel) && extraTracks(audioOf(episode.rel)!, audioOf(only[0].rel)!, true)
      if (keep) {
        episode.audio = keep
        episode.note += ` (has the regular and commentary audio; saved with the regular audio only, the commentary is saved as a bonus feature)`
      } else {
        episode.note += ` (has the regular and commentary audio; the only copy of ${n} with the regular soundtrack, so it is kept with all its audio)`
      }
    }
    if (commentary) {
      const base = commentary.name || cleanEpisodeName(group[0].name ?? '')
      commentary.role = 'extra'
      commentary.extraFolder = 'extras'
      commentary.name = `${base} - Commentary`
      commentary.commentaryFor = group[0].episode
      if (commentary === both[0] && episode) {
        // Only a copy with both soundtracks: keep just the tracks the episode doesn't have
        const keep = audioOf(commentary.rel) && audioOf(episode.rel) && extraTracks(audioOf(commentary.rel)!, audioOf(episode.rel)!)
        if (keep) commentary.audio = keep
        commentary.note += keep
          ? ` (commentary for ${n}: saved as a bonus feature with only the commentary audio)`
          : ` (commentary for ${n}: saved as a bonus feature with all its audio; its commentary track could not be told apart)`
      } else {
        commentary.note += ` (commentary for ${n}: saved as a bonus feature${episode ? '' : `; this disc has no copy of ${n} with the regular soundtrack`})`
      }
    }
    for (const s of comm) {
      if (s === episode || s === commentary) continue
      s.role = 'ignore'
      s.note += carriesRegular(s)
        ? ` (has the regular and commentary audio together; ${n} and its commentary are saved separately)`
        : ` (another commentary copy of ${n}; the longer one is kept)`
    }
  }

  const named = pairs.filter((p) => disc.titles[p.title].item).length
  const counts = new Map<number, number>()
  for (const s of seasons) counts.set(s, (counts.get(s) ?? 0) + 1)
  const season = [...counts.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? null
  return {
    disc: disc.name,
    format: disc.format,
    named,
    matched: pairs.length,
    total: files.filter((f) => f.length !== null).length,
    season,
    suggestions,
  }
}

/** Rank every disc of every search result by how much of the rip it explains. */
export function rankDiscs(files: RipFile[], media: DdbMedia[], kind: 'movie' | 'tv', limit = 6): DiscMatch[] {
  const wanted = kind === 'tv' ? 'series' : 'movie'
  const out: DiscMatch[] = []
  for (const m of media) {
    if (m.type && m.type.toLowerCase() !== wanted) continue
    for (const r of m.releases ?? []) {
      for (const d of r.discs ?? []) {
        const s = suggestFromDisc(files, d, kind)
        if (s.named === 0) continue
        out.push({ media: m.title, year: m.year, type: kind, tmdbId: m.externalids?.tmdb ?? null, release: r.title, ...s })
      }
    }
  }
  return out.sort((a, b) => b.named - a.named || b.matched - a.matched).slice(0, limit)
}

/** Good enough to fill in automatically: most titles named, and more than a lone match. */
export function isConfident(m: DiscMatch) {
  return m.named >= Math.min(2, m.total) && m.named / Math.max(1, m.total) >= 0.5
}
