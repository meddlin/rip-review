// Pure helpers for naming and matching. No I/O here, so it's all unit-tested.

export const VIDEO_EXT = new Set(['.mkv', '.mp4', '.m4v', '.avi', '.ts'])
export const AUDIO_EXT = new Set(['.flac', '.mp3', '.ogg', '.m4a', '.wav', '.opus'])

export type VideoRole = 'main' | 'episode' | 'extra' | 'playall' | 'ignore'

/** Jellyfin extras folders. https://jellyfin.org/docs/general/server/media/movies#extras */
export const EXTRA_FOLDERS = ['extras', 'featurettes', 'behind the scenes', 'deleted scenes', 'interviews', 'scenes', 'shorts', 'trailers'] as const
export type ExtraFolder = (typeof EXTRA_FOLDERS)[number]

/** Guess each title's role from its length compared with the typical (median) title. */
export function guessRoles(lengths: (number | null)[], kind: 'movie' | 'tv'): VideoRole[] {
  if (kind === 'movie') {
    let main = -1
    lengths.forEach((l, i) => {
      if (l !== null && (main < 0 || l > (lengths[main] ?? 0))) main = i
    })
    return lengths.map((_, i) => (i === main || main < 0 ? 'main' : 'extra'))
  }
  const known = lengths.filter((x): x is number => x !== null).sort((a, b) => a - b)
  if (known.length < 2) return lengths.map(() => 'episode')
  const typical = known[Math.floor(known.length / 2)]
  return lengths.map((x) => {
    if (x === null) return 'episode'
    if (x > 1.8 * typical) return 'playall'
    if (x < 0.6 * typical) return 'extra'
    return 'episode'
  })
}

/** Lower-case, accent-free, punctuation-free title for comparisons. */
export function normalizeTitle(title: string) {
  return title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/^(the|a|an)\s+/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export type ParsedFolder = { title: string; year: string; tmdbId: string | null }

/** "Heat (1995) [tmdbid-949]" -> { title: "Heat", year: "1995", tmdbId: "949" } */
export function parseFolderName(name: string): ParsedFolder {
  let rest = name.trim()
  let tmdbId: string | null = null
  const id = rest.match(/\s*\[tmdbid[-=](\d+)\]\s*/i)
  if (id) {
    tmdbId = id[1]
    rest = rest.replace(id[0], ' ').trim()
  }
  const m = rest.match(/^(.*?)\s*\((\d{4})\)\s*$/)
  return m ? { title: m[1].trim(), year: m[2], tmdbId } : { title: rest, year: '', tmdbId }
}

export function folderName(title: string, year: string, tmdbId: string | null, includeTmdbId: boolean) {
  let name = year ? `${title} (${year})` : title
  if (includeTmdbId && tmdbId) name += ` [tmdbid-${tmdbId}]`
  return name
}

export type LibraryEntry = { name: string; title: string; year: string; tmdbId: string | null }

/** Library entries that are probably the same movie/show. */
export function findDuplicates<T extends LibraryEntry>(entries: T[], want: { title: string; year: string; tmdbId: string | null }): T[] {
  const wantTitle = normalizeTitle(want.title)
  return entries.filter((e) => {
    if (want.tmdbId && e.tmdbId) return want.tmdbId === e.tmdbId
    if (!wantTitle || normalizeTitle(e.title) !== wantTitle) return false
    return !want.year || !e.year || want.year === e.year
  })
}

/** Season/episode in a file name: "Show - S01E05 - Name.mkv" -> { season: 1, episode: 5 } */
export function parseEpisode(fileName: string) {
  const m = fileName.match(/S(\d{1,3})E(\d{1,4})/i)
  return m ? { season: Number(m[1]), episode: Number(m[2]) } : null
}

/** rsync --info=progress2 line -> percent (0-100), or null. */
export function parseRsyncProgress(line: string): number | null {
  const m = line.match(/^\s*[\d,.]+[KMGT]?\s+(\d{1,3})%/)
  return m ? Math.min(100, Number(m[1])) : null
}

/** A MusicBrainz release id from a bare UUID or a musicbrainz.org URL. */
export function parseMbid(input: string): string | null {
  const m = input.trim().match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i)
  return m ? m[1].toLowerCase() : null
}

/** How well a release's track lengths fit the rip: lower is better. */
export function trackFit(ripSeconds: number[], releaseSeconds: (number | null)[]) {
  const countMatches = ripSeconds.length === releaseSeconds.length
  const diffs: number[] = []
  for (let i = 0; i < Math.min(ripSeconds.length, releaseSeconds.length); i++) {
    const r = releaseSeconds[i]
    if (r !== null) diffs.push(Math.abs(ripSeconds[i] - r))
  }
  const avgDiff = diffs.length ? diffs.reduce((a, b) => a + b, 0) / diffs.length : null
  return { countMatches, avgDiff }
}

export function formatLength(seconds: number | null | undefined) {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '?'
  const s = Math.round(seconds)
  if (s >= 3600) return `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function formatSize(bytes: number) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let n = bytes
  let i = 0
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024
    i++
  }
  return `${n.toFixed(i === 0 ? 0 : 1)} ${units[i]}`
}

/** Characters that are unsafe in file names on SMB/NFS shares. Colons become " -". */
export function cleanName(text: string) {
  return text
    .replace(/:/g, ' -')
    .replace(/[\\/*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export const pad = (n: number, width = 2) => String(n).padStart(width, '0')
