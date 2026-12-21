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

/**
 * A file name cut after its episode code and the " - " that follows, so a narrow column can shrink the
 * show's name first: "Show - S01E17 - Name.mkv" -> ["Show - S01E17 - ", "Name.mkv"]. A multi-episode
 * code stays whole ("S01E01-E02"). Null when there's no code or nothing after it. Plain loops rather
 * than one regex, so no pattern can backtrack badly (the CI scan flags those).
 */
export function splitAtEpisode(fileName: string): [string, string] | null {
  const code = /S\d{1,3}E\d{1,4}/i.exec(fileName)
  if (!code) return null
  let i = code.index + code[0].length
  const moreEpisodes = () => /^-?E\d{1,4}/i.exec(fileName.slice(i))
  for (let m = moreEpisodes(); m; m = moreEpisodes()) i += m[0].length
  while (i < fileName.length && /[\s-]/.test(fileName[i])) i++
  return i < fileName.length ? [fileName.slice(0, i), fileName.slice(i)] : null
}

export type RsyncProgress = { bytes: number; pct: number; rate: number | null }

const BINARY_UNIT: Record<string, number> = { '': 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 }

/** rsync --info=progress2 line -> bytes copied so far, percent (0-100) and speed in bytes/s, or null. */
export function parseRsyncProgress(line: string): RsyncProgress | null {
  const m = line.match(/^\s*([\d,.]+)([KMGT]?)\s+(\d{1,3})%(?:\s+([\d.]+)([kKMGT]?)B\/s)?/)
  if (!m) return null
  const bytes = Math.round(Number(m[1].replace(/,/g, '')) * BINARY_UNIT[m[2]])
  const rate = m[4] === undefined ? null : Number(m[4]) * BINARY_UNIT[m[5].toUpperCase()]
  return { bytes, pct: Math.min(100, Number(m[3])), rate }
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

/** Exact length as a player shows it ("1:32:07", "4:05"), for matching a file to a menu item. */
export function formatClock(seconds: number | null | undefined) {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return ''
  const s = Math.round(seconds)
  const mmss = `${String(Math.floor((s % 3600) / 60)).padStart(s >= 3600 ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mmss}` : mmss
}

/** A folder that changed this recently counts as being written, even before two samples give a rate. */
export const WRITING_QUIET_MS = 15_000

/** Growth in bytes/s between two samples of a folder's size, or null without an earlier sample to compare. */
export function bytesPerSecond(prev: { size: number; at: number } | undefined, size: number, at: number): number | null {
  if (!prev || at - prev.at < 1000) return null
  return Math.max(0, ((size - prev.size) * 1000) / (at - prev.at))
}

/** Where a rip that has not settled yet stands: still growing, or counting down to review. */
export function settleStatus(quietMs: number, settleMs: number, rate: number | null) {
  const writing = (rate !== null && rate > 0) || quietMs < WRITING_QUIET_MS
  return { writing, remainingMs: Math.max(0, settleMs - quietMs), fraction: settleMs > 0 ? Math.min(1, quietMs / settleMs) : 1 }
}

/** Seconds left at a steady rate, or null when the rate is unknown or zero. */
export function etaSeconds(remainingBytes: number, rate: number | null) {
  return rate && rate > 0 ? Math.max(0, remainingBytes) / rate : null
}

export const formatRate = (bytesPerSec: number) => `${formatSize(bytesPerSec)}/s`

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

/**
 * Each title's file name without the start they all share, for a compact list. ARM names every title of a
 * disc "<disc label>_t00.mkv", so "Avatar- The Last Airbender Book Two- Earth Disc 3_t00.mkv" becomes
 * "t00.mkv". The cut is after a separator, so whole words are kept, and short shared starts are left alone.
 */
export function shortTitleNames(rels: string[]): Map<string, string> {
  const out = new Map(rels.map((r) => [r, r]))
  if (rels.length < 2) return out
  let shared = rels[0]
  for (const r of rels) while (!r.startsWith(shared)) shared = shared.slice(0, -1)
  const cut = Math.max(...['/', '_', ' ', '-', '.'].map((c) => shared.lastIndexOf(c))) + 1
  if (cut < 8) return out
  for (const r of rels) out.set(r, r.slice(cut))
  return out
}
